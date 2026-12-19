import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, cleanup, render, renderHook } from '@testing-library/react';
import WebSocket from 'ws';
import type { Session } from '@ledge/protocol';
import { useSounds } from '../src/sounds/useSounds';
import { DEFAULT_SOUNDS, VOLUME_GAIN, resetSoundPrefsForTests } from '../src/sounds/preferences';
import { createMockDaemon, fakeSession } from './mockDaemon';
import { createDaemonClient } from '../src/daemon/client';
import { attachClient, daemonStore } from '../src/daemon/store';
import { Surface } from '../src/surface/Surface';

vi.mock('../src/tauri/bridge', async orig => ({ ...(await orig<typeof import('../src/tauri/bridge')>()), setFrame: vi.fn(async () => true), focusOverlay: vi.fn(async () => {}), releaseFocus: vi.fn(async () => {}), foregroundIsTerminal: vi.fn(async () => false) }));

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const recorder = () => { const played: Array<[string, number]> = []; return { played, player: { play: (c: string, g: number) => { played.push([c, g]); } } as never }; };
/** Desktop's settings window writing its sound settings: the island's window hears it only as a `storage` event. */
const desktopSets = (key: string, value: string) => { localStorage.setItem(key, value); window.dispatchEvent(new StorageEvent('storage', { key, newValue: value })); };

describe('useSounds().test', () => {
  beforeEach(() => { localStorage.clear(); resetSoundPrefsForTests(); });
  it('plays the question cue at the current volume, even with the switch off and DND on', () => {
    localStorage.setItem('desktop.sounds', JSON.stringify({ ...DEFAULT_SOUNDS, enabled: false, volume: 'loud' })); resetSoundPrefsForTests();
    const { played, player } = recorder();
    const { result } = renderHook(() => useSounds({ player, dnd: true, visible: true }));
    result.current.test();
    expect(played).toEqual([['question', VOLUME_GAIN.loud]]);
  });
});

describe('the island’s sounds follow Desktop’s settings', () => {
  beforeEach(() => { localStorage.clear(); resetSoundPrefsForTests(); });
  it('is silent while Desktop’s sounds are off (their default), whatever the island’s old key says', () => {
    localStorage.setItem('ledge.sounds', JSON.stringify({ ...DEFAULT_SOUNDS, enabled: true })); resetSoundPrefsForTests();
    const { played, player } = recorder();
    const { result } = renderHook(() => useSounds({ player, dnd: false, visible: true }));
    result.current.user('accept');
    expect(played).toEqual([]);
  });
  it('ticks an answer once Desktop’s sounds are on, and stops as soon as they are turned off there', () => {
    const { played, player } = recorder();
    const { result } = renderHook(() => useSounds({ player, dnd: false, visible: true }));
    act(() => desktopSets('desktop.sounds', JSON.stringify({ ...DEFAULT_SOUNDS, enabled: true, volume: 'quiet' })));
    result.current.user('accept');
    expect(played).toEqual([['accept', VOLUME_GAIN.quiet]]);
    act(() => desktopSets('desktop.sounds', JSON.stringify({ ...DEFAULT_SOUNDS, enabled: false })));
    result.current.user('deny');
    expect(played).toEqual([['accept', VOLUME_GAIN.quiet]]);
  });
  it('plays nothing while the island is hidden, even with Desktop’s sounds on', () => {
    localStorage.setItem('desktop.sounds', JSON.stringify({ ...DEFAULT_SOUNDS, enabled: true })); resetSoundPrefsForTests();
    const { played, player } = recorder();
    const { result } = renderHook(() => useSounds({ player, dnd: false, visible: false }));
    result.current.user('accept');
    expect(played).toEqual([]);
  });
});

/** The bug: with the island hidden or unused and the sounds off in Desktop, each request of an agent still rang. */
describe('the island never plays a session’s cue (Desktop does)', () => {
  let mock: Awaited<ReturnType<typeof createMockDaemon>>; let client: ReturnType<typeof createDaemonClient>; let detach: () => void;
  const pimAsks = (): Session => fakeSession('b', { name: 'Pim', tool: 'codex', project: 'speos-api', branch: 'chore/deps', state: 'waiting_permission', pending: { kind: 'permission', text: 'pnpm test', tool: 'Bash', source: 'hook' } });
  beforeEach(async () => {
    localStorage.clear(); resetSoundPrefsForTests();
    daemonStore.reset(); mock = await createMockDaemon();
    client = createDaemonClient({ url: mock.url, WebSocketImpl: WebSocket as never }); detach = attachClient(client); client.connect();
    await sleep(100);
  });
  afterEach(async () => { cleanup(); detach(); client.close(); await mock.close(); });

  for (const [what, visible, sounds] of [['hidden, sounds off', false, false], ['hidden, sounds on', false, true], ['shown, sounds on', true, true]] as const) {
    it(`a request, a finish and a lost daemon ring nothing on the island (${what})`, async () => {
      localStorage.setItem('desktop.sounds', JSON.stringify({ ...DEFAULT_SOUNDS, enabled: sounds, onlyWhenTerminalBehind: false })); resetSoundPrefsForTests();
      const { played, player } = recorder();
      render(<Surface screenH={1080} screenW={1920} client={client} dnd={false} visible={visible} soundPlayer={player} />);
      await act(async () => { mock.upsert(pimAsks()); await sleep(200); });
      await act(async () => { mock.upsert({ ...pimAsks(), state: 'idle', pending: undefined }); await sleep(200); });
      await act(async () => { await mock.close(); await sleep(300); });
      expect(played).toEqual([]);
      mock = await createMockDaemon();
    });
  }
});
