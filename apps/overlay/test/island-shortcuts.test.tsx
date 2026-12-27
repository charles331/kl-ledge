import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, fireEvent, act, cleanup } from '@testing-library/react';
import WebSocket from 'ws';
import type { Session } from '@ledge/protocol';
import { parseShortcutsStatus, parseShortcutTried, SHORTCUT_TRIED_KEY, SHORTCUT_TRY_KEY, SHORTCUTS_STATUS_KEY } from '@ledge/ui/globalShortcuts';
import { createMockDaemon, fakeSession } from './mockDaemon';
import { createDaemonClient } from '../src/daemon/client';
import { attachClient, daemonStore } from '../src/daemon/store';
import { Surface } from '../src/surface/Surface';
import { resetSoundPrefsForTests } from '../src/sounds/preferences';
import { loadDnd, saveDnd } from '../src/shared';

vi.mock('../src/tauri/bridge', async orig => ({ ...(await orig<typeof import('../src/tauri/bridge')>()), setFrame: vi.fn(async () => true), focusOverlay: vi.fn(async () => {}), releaseFocus: vi.fn(async () => {}) }));

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const island = () => document.querySelector('.di-island') as HTMLElement | null;
const phase = () => document.querySelector('[data-surface]')?.getAttribute('data-phase');

/** The mockup docs/mockups/ledge-shortcuts.md, on the island's side: its shortcuts across Windows (the browser stands in with window
 *  keys), D on an open card, and Ledge Desktop's tries through the shared storage. */
describe('the island’s shortcuts', () => {
  let mock: Awaited<ReturnType<typeof createMockDaemon>>; let client: ReturnType<typeof createDaemonClient>; let detach: () => void;
  const pimAsks = (): Session => fakeSession('b', { name: 'Pim', tool: 'codex', project: 'speos-api', branch: 'chore/deps', state: 'waiting_permission', pending: { kind: 'permission', text: 'pnpm test', tool: 'Bash', source: 'hook' } });
  const say = async (s: Session) => { await act(async () => { mock.upsert(s); await sleep(50); }); await act(async () => { vi.advanceTimersByTime(300); await sleep(10); }); };
  const key = async (o: Parameters<typeof fireEvent.keyDown>[1]) => { await act(async () => { fireEvent.keyDown(window, o); await sleep(20); vi.advanceTimersByTime(400); await sleep(10); }); };
  beforeEach(async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    localStorage.clear(); resetSoundPrefsForTests();
    daemonStore.reset(); mock = await createMockDaemon();
    client = createDaemonClient({ url: mock.url, WebSocketImpl: WebSocket as never }); detach = attachClient(client); client.connect();
    await sleep(100);
  });
  afterEach(async () => { cleanup(); detach(); client.close(); await mock.close(); vi.useRealTimers(); });

  it('D on an open card asks for Do not disturb; once it is on, the island folds and the request keeps waiting', async () => {
    const onDnd = vi.fn();
    const view = render(<Surface screenH={1080} screenW={1920} client={client} dnd={false} onDnd={onDnd} />);
    await say(pimAsks());
    expect(island()).toHaveAttribute('data-phase', 'open');
    await key({ key: 'd' });
    expect(onDnd).toHaveBeenCalledOnce();
    view.rerender(<Surface screenH={1080} screenW={1920} client={client} dnd onDnd={onDnd} />);
    await act(async () => { vi.advanceTimersByTime(600); await sleep(10); });
    expect(phase()).toBe('gone');
    expect(mock.received.filter(m => m.type === 'session.decide')).toEqual([]);
  });

  it('a request Ledge did not read whole: said, never answered here; O opens it in Ledge (docs/mockups/ledge-agy-waiting.html)', async () => {
    render(<Surface screenH={1080} screenW={1920} client={client} dnd={false} />);
    const unread = (text: string, asks: 'permission' | 'question') => fakeSession('b', { name: 'Nova', tool: 'agy', state: asks === 'question' ? 'waiting_input' : 'waiting_permission', pending: { kind: 'question', text, source: 'pane', terminal: { why: 'unread', asks, alert: 'a1' } } });
    await say(unread('Approve McpTool', 'permission'));
    const card = () => document.querySelector('.di-card') as HTMLElement;
    expect(card().textContent).toContain('needs your approval');
    expect(card().textContent).toContain('agy says');
    expect(card().textContent).toContain('Ledge could not read the whole request. Answer in the terminal.');
    expect([...card().querySelectorAll('button')].map(b => b.textContent).join('|')).not.toMatch(/Allow|Deny|Hide/);
    for (const k of ['y', 'n', '1']) await key({ key: k });
    await say(unread('', 'question'));
    expect(card().textContent).toContain('Ledge could not read the question. Answer in the terminal.');
    expect(card().querySelector('.di-body')).toBeNull();
    expect(mock.received.filter(m => m.type === 'session.decide' || m.type === 'session.reply')).toEqual([]);
  });

  it('a cut command shows its lines and what agy hides, and is not refused from the island', async () => {
    render(<Surface screenH={1080} screenW={1920} client={client} dnd={false} />);
    await say(fakeSession('b', { name: 'Hugo', tool: 'agy', state: 'waiting_permission', pending: { kind: 'permission', text: 'date\n⋯ (26 lines hidden)', source: 'pane', terminal: { why: 'cut', asks: 'permission', hidden: 26 } } }));
    const text = document.querySelector('.di-card')!.textContent!;
    expect(text).toContain('⋯ 26 hidden lines');
    expect(text).toContain('agy hides 26 lines. Read all of it in the terminal before you allow it.');
    expect(text).not.toContain('Deny');
    await key({ key: 'n' });
    expect(mock.received.filter(m => m.type === 'session.decide')).toEqual([]);
  });

  it('D typed in the answer field is a letter, not Do not disturb', async () => {
    const onDnd = vi.fn();
    render(<Surface screenH={1080} screenW={1920} client={client} dnd={false} onDnd={onDnd} />);
    await say(fakeSession('b', { name: 'Pim', state: 'waiting_input', pending: { kind: 'question', text: 'Which?', options: ['A', 'B'], source: 'hook' } }));
    const field = document.querySelector('.di-card input, .di-card textarea') as HTMLElement;
    field.focus();
    fireEvent.keyDown(field, { key: 'd' });
    expect(onDnd).not.toHaveBeenCalled();
  });

  it('the reopen shortcut is the setting’s: Ctrl Alt K reopens a request set aside, Ctrl Alt L no longer does', async () => {
    render(<Surface screenH={1080} screenW={1920} client={client} dnd={false} reopenKeys="Ctrl Alt K" />);
    await say(pimAsks());
    await key({ key: 'Escape' });
    expect(phase()).toBe('gone');
    await key({ key: 'l', ctrlKey: true, altKey: true });
    expect(phase()).toBe('gone');
    await key({ key: 'k', code: 'KeyK', ctrlKey: true, altKey: true });
    expect(island()).toHaveAttribute('data-phase', 'open');
  });

  it('Ctrl Alt T switches the theme it is given, across Windows (a window key in the browser)', async () => {
    const onTheme = vi.fn();
    render(<Surface screenH={1080} screenW={1920} client={client} dnd={false} onTheme={onTheme} />);
    await key({ key: 't', ctrlKey: true, altKey: true });
    expect(onTheme).toHaveBeenCalledOnce();
  });

  it('publishes what it holds, and answers Ledge Desktop’s try through the shared storage', async () => {
    render(<Surface screenH={1080} screenW={1920} client={client} dnd={false} reopenKeys="Ctrl Alt L" />);
    await act(async () => { await sleep(20); });
    expect(parseShortcutsStatus(localStorage.getItem(SHORTCUTS_STATUS_KEY))).toEqual({
      reopen: { keys: 'Ctrl Alt L', active: true }, newSession: { keys: 'Ctrl Alt N', active: true }, theme: { keys: 'Ctrl Alt T', active: true }
    });
    const ask = (id: string, keys: string) => act(async () => {
      window.dispatchEvent(new StorageEvent('storage', { key: SHORTCUT_TRY_KEY, newValue: JSON.stringify({ id, keys }) }));
      await sleep(20);
    });
    await ask('t1', 'Ctrl Alt K');
    expect(parseShortcutTried(localStorage.getItem(SHORTCUT_TRIED_KEY))).toEqual({ id: 't1', keys: 'Ctrl Alt K', ok: true });
    await ask('t2', 'Ctrl Alt é');
    expect(parseShortcutTried(localStorage.getItem(SHORTCUT_TRIED_KEY))).toEqual({ id: 't2', keys: 'Ctrl Alt é', ok: false });
  });
});

describe('Do not disturb from the island', () => {
  it('writes Desktop’s own switch, which Desktop follows', () => {
    localStorage.clear();
    saveDnd(true);
    expect(localStorage.getItem('desktop.dnd')).toBe('1');
    expect(loadDnd()).toBe(true);
  });
});
