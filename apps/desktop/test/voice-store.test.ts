import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, renderHook } from '@testing-library/react';
import { createElement } from 'react';
import type { Projects, Session } from '@ledge/protocol';
import { fakeSession } from '@ledge/fleet/test/mockDaemon';
import type { VoiceStatus } from '../src/voice/types';

const bridge = vi.hoisted(() => {
  const handlers = new Map<string, (p: never) => void>();
  return {
    handlers,
    voiceStatus: vi.fn(), voiceConfigure: vi.fn(), voiceLoad: vi.fn(), voiceUnload: vi.fn(), voiceDownload: vi.fn(),
    onVoice: vi.fn((event: string, cb: (p: never) => void) => { handlers.set(event, cb); return () => { handlers.delete(event); }; }),
  };
});
vi.mock('../src/tauri/bridge', () => bridge);
import { cancelVoiceDownload, resetVoiceStoreForTests, useVoice } from '../src/voice/store';
import { VoiceSync } from '../src/voice/VoiceSync';
import { resetDictationPrefsForTests, setDictationPrefs, loadDictationPrefs } from '../src/voice/prefs';

const status = (over: Partial<VoiceStatus> = {}): VoiceStatus => ({
  available: true, models: { turbo: true, small: false }, loaded: null, accel: null, accelReason: null, download: null, ...over,
});
const emit = (event: string, payload: unknown) => act(() => { bridge.handlers.get(event)!(payload as never); });
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

beforeEach(() => {
  vi.clearAllMocks(); bridge.handlers.clear(); localStorage.clear();
  resetVoiceStoreForTests(); resetDictationPrefsForTests();
  bridge.voiceStatus.mockResolvedValue(status());
  bridge.voiceDownload.mockResolvedValue(null);
});

describe('voice store', () => {
  it('applies state, level and download events and refreshes on done', async () => {
    const { result } = renderHook(() => useVoice());
    await flush();
    expect(result.current.status).toEqual(status());
    expect(result.current.phase).toBe('idle');
    emit('state', { phase: 'error', error: 'mic-blocked' });
    expect(result.current).toMatchObject({ phase: 'error', error: 'mic-blocked' });
    emit('level', { rms: 0.4 });
    expect(result.current.level).toBe(0.4);
    const calls = bridge.voiceStatus.mock.calls.length;
    emit('download', { model: 'small', done: 5, total: 10, bps: 1, state: 'running' });
    expect(result.current.download).toMatchObject({ done: 5 });
    expect(bridge.voiceStatus.mock.calls.length).toBe(calls);
    bridge.voiceStatus.mockResolvedValue(status({ models: { turbo: true, small: true }, download: null }));
    emit('download', { model: 'small', done: 10, total: 10, bps: 0, state: 'done' });
    await flush();
    expect(result.current.status?.models.small).toBe(true);
    expect(result.current.download).toBeNull();
  });

  it('shares one subscription per window', () => {
    renderHook(() => useVoice()); renderHook(() => useVoice());
    expect(bridge.onVoice.mock.calls.filter(c => c[0] === 'state')).toHaveLength(1);
  });

  it('a cancelled download is refreshed, as the shell emits no event', async () => {
    bridge.voiceStatus.mockResolvedValue(status({ download: { model: 'small', done: 1, total: 10, bps: 1, state: 'running' } }));
    const { result } = renderHook(() => useVoice());
    await flush();
    expect(result.current.status?.download).not.toBeNull();
    bridge.voiceStatus.mockResolvedValue(status());
    await act(async () => { await cancelVoiceDownload(); });
    expect(bridge.voiceDownload).toHaveBeenCalledWith('cancel');
    expect(result.current.status?.download).toBeNull();
    expect(result.current.download).toBeNull();
  });
});

describe('status reads race', () => {
  const deferred = () => { let resolve!: (s: VoiceStatus | null) => void; const p = new Promise<VoiceStatus | null>(r => { resolve = r; }); return { p, resolve }; };

  it('a null read keeps the known status', async () => {
    const { result } = renderHook(() => useVoice());
    await flush();
    bridge.voiceStatus.mockResolvedValue(null);
    act(() => result.current.refresh());
    await flush();
    expect(result.current.status).toEqual(status());
  });

  it('an older read resolving after a newer one is dropped', async () => {
    const old = deferred();
    bridge.voiceStatus.mockReturnValueOnce(old.p).mockResolvedValueOnce(status({ loaded: 'small' }));
    const { result } = renderHook(() => useVoice());
    act(() => result.current.refresh());
    await flush();
    expect(result.current.status?.loaded).toBe('small');
    old.resolve(status({ loaded: 'turbo' }));
    await flush();
    expect(result.current.status?.loaded).toBe('small');
  });

  it('after done, a stale read landing first does not make VoiceSync re-send the old model', async () => {
    const stale = deferred(); const fresh = deferred();
    bridge.voiceStatus.mockResolvedValueOnce(status({ loaded: 'turbo', models: { turbo: true, small: false } }));
    setDictationPrefs({ enabled: true });
    mount(); await flush();
    bridge.voiceConfigure.mockClear();
    // A read issued before the done event, still in flight, resolves first with the old picture.
    bridge.voiceStatus.mockReturnValueOnce(stale.p).mockReturnValueOnce(fresh.p);
    emit('state', { phase: 'loading' });
    emit('state', { phase: 'idle' });
    emit('download', { model: 'small', done: 1, total: 1, bps: 0, state: 'done' });
    stale.resolve(status({ loaded: 'turbo', models: { turbo: true, small: false } }));
    await flush();
    expect(bridge.voiceConfigure).not.toHaveBeenCalled();
    fresh.resolve(status({ loaded: 'small', models: { turbo: false, small: true } }));
    await flush();
    expect(loadDictationPrefs().model).toBe('small');
    expect(bridge.voiceConfigure.mock.calls.every(c => c[0].model === 'small')).toBe(true);
    expect(bridge.voiceLoad).not.toHaveBeenCalled();
  });
});

const sess = (name: string, title: string, at: string, extra: Partial<Session> = {}): Session => fakeSession(name, { name, title, lastActivityAt: at, ...extra });
const mount = (sessions: Session[] = [], projects: Projects | null = null) => render(createElement(VoiceSync, { sessions, projects }));
const lastConfig = () => bridge.voiceConfigure.mock.calls.at(-1)![0];

describe('VoiceSync', () => {
  it('configures then loads when enabled and unloads when disabled', async () => {
    setDictationPrefs({ enabled: true, lang: 'fr' });
    mount();
    await flush();
    expect(lastConfig()).toMatchObject({ model: 'turbo', accel: 'gpu', lang: 'fr', deviceId: null, vocabulary: [], names: [] });
    expect(bridge.voiceLoad).toHaveBeenCalledTimes(1);
    expect(bridge.voiceConfigure.mock.invocationCallOrder[0]).toBeLessThan(bridge.voiceLoad.mock.invocationCallOrder[0]!);
    act(() => setDictationPrefs({ enabled: false }));
    expect(bridge.voiceUnload).toHaveBeenCalledTimes(1);
  });

  it('does nothing while disabled', async () => {
    mount(); await flush();
    expect(bridge.voiceConfigure).not.toHaveBeenCalled();
    expect(bridge.voiceLoad).not.toHaveBeenCalled();
    expect(bridge.voiceUnload).not.toHaveBeenCalled();
  });

  it('changing accel reloads the model', async () => {
    setDictationPrefs({ enabled: true });
    mount(); await flush();
    act(() => setDictationPrefs({ accel: 'cpu' }));
    await flush();
    expect(lastConfig()).toMatchObject({ accel: 'cpu' });
    expect(bridge.voiceLoad).toHaveBeenCalledTimes(2);
  });

  it('waits for the model file, and loads once its download is done', async () => {
    bridge.voiceStatus.mockResolvedValue(status({ models: { turbo: false, small: false } }));
    setDictationPrefs({ enabled: true });
    mount(); await flush();
    expect(bridge.voiceConfigure).toHaveBeenCalled();
    expect(bridge.voiceLoad).not.toHaveBeenCalled();
    bridge.voiceStatus.mockResolvedValue(status({ models: { turbo: true, small: false } }));
    emit('download', { model: 'turbo', done: 1, total: 1, bps: 0, state: 'done' });
    await flush();
    expect(bridge.voiceLoad).toHaveBeenCalledTimes(1);
  });

  it('follows the shell after a model switch without reloading or re-sending the old model', async () => {
    bridge.voiceStatus.mockResolvedValue(status({ loaded: 'turbo', models: { turbo: true, small: false } }));
    setDictationPrefs({ enabled: true });
    mount(); await flush();
    expect(bridge.voiceLoad).not.toHaveBeenCalled();
    bridge.voiceConfigure.mockClear();
    bridge.voiceStatus.mockResolvedValue(status({ loaded: 'small', models: { turbo: false, small: true } }));
    emit('download', { model: 'small', done: 1, total: 1, bps: 0, state: 'done' });
    await flush();
    expect(loadDictationPrefs().model).toBe('small');
    expect(bridge.voiceLoad).not.toHaveBeenCalled();
    expect(bridge.voiceConfigure.mock.calls.every(c => c[0].model === 'small')).toBe(true);
    expect(lastConfig()).toMatchObject({ model: 'small' });
  });

  it('loads again after being turned off and on', async () => {
    bridge.voiceStatus.mockResolvedValue(status({ loaded: 'turbo' }));
    setDictationPrefs({ enabled: true });
    mount(); await flush();
    act(() => setDictationPrefs({ enabled: false }));
    act(() => setDictationPrefs({ enabled: true }));
    await flush();
    expect(bridge.voiceLoad).toHaveBeenCalledTimes(1);
  });

  it('names are session nicknames and names most recent first, then projects, de-duplicated and capped at 50', async () => {
    setDictationPrefs({ enabled: true });
    const sessions = [
      sess('Otto', 'old title', '2026-01-01T00:00:00Z'),
      sess('Pim', 'new title', '2026-03-01T00:00:00Z', { label: 'KB Projet 1' }),
      sess('shared', 'a title', '2026-02-01T00:00:00Z'),
      ...Array.from({ length: 60 }, (_, i) => sess(`s${i}`, `t${i}`, '2025-01-01T00:00:00Z')),
    ];
    const projects = { projects: [{ id: 'p', name: 'shared' }, { id: 'q', name: 'Ledge' }] } as unknown as Projects;
    mount(sessions, projects); await flush();
    const names = lastConfig().names as string[];
    expect(names.slice(0, 4)).toEqual(['KB Projet 1', 'Pim', 'shared', 'Otto']);
    expect(names).toHaveLength(50);
    expect(new Set(names).size).toBe(50);
    mount([sess('x', 'title', '2026-01-01T00:00:00Z')], projects); await flush();
    expect(lastConfig().names).toEqual(['x', 'shared', 'Ledge']);
  });

  it('never hands the engine a session title or topic: whole sentences make Whisper borrow their words', async () => {
    setDictationPrefs({ enabled: true });
    mount([sess('Leader', 'Assure-toi que tout les agents est terminé leurs tâches.', '2026-01-01T00:00:00Z', { topic: 'Peux-tu analyser les issues ouvertes ?' })]);
    await flush();
    expect(lastConfig().names).toEqual(['Leader']);
  });
});
