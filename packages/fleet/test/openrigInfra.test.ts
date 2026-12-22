// @vitest-environment jsdom
// #164: OpenRig's infrastructure read and log through the fleet: routed to their machine, refused here for an older daemon, and
// the hook keeping its last reading when the machine cannot give a fresh one.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import type { ClientMessage, OpenRigInfra, ServerMessage } from '@ledge/protocol';
import type { DaemonClient, DaemonStatus } from '../src/client';
import { createFleetClient } from '../src/fleet';
import { LOCAL_MACHINE } from '../src/machines';
import { fakeSession } from './mockDaemon';
import { longestGap, OPENRIG_LOG_WAIT_MS, readOpenRigLog, useOpenRigInfra } from '../src/openrigInfra';

afterEach(() => { cleanup(); vi.useRealTimers(); });

const remote = { id: 'server', label: 'dev-server', url: 'ws://127.0.0.1:47832', ssh: 'dev-server' };
function peer() {
  let status: DaemonStatus = 'connecting';
  const messages = new Set<(m: ServerMessage) => void>(), statuses = new Set<(s: DaemonStatus) => void>();
  const sent: ClientMessage[] = [];
  const set = (s: DaemonStatus) => { status = s; statuses.forEach(f => f(s)); };
  const client: DaemonClient = { connect: () => set('open'), close: () => set('unreachable'), status: () => status, send: m => { sent.push(m); }, onMessage: f => { messages.add(f); return () => { messages.delete(f); }; }, onStatus: f => { statuses.add(f); return () => { statuses.delete(f); }; } };
  return { client, sent, set, emit: (m: ServerMessage) => act(() => { messages.forEach(f => f(m)); }) };
}
const daemon = (infra: boolean) => ({ version: '0.83.0', install: 'npm' as const, systemd: true, openrig: true, ...(infra ? { openrigInfra: true } : {}) });
function setup(infra = { local: true, server: true }) {
  const local = peer(), server = peer(), extra = peer();
  const client = createFleetClient([LOCAL_MACHINE, remote], o => o.url === LOCAL_MACHINE.url ? local.client : o.url.endsWith('/ssh/dev-server') ? server.client : extra.client);
  const got: ServerMessage[] = []; client.onMessage(m => got.push(m)); client.connect();
  local.emit({ type: 'snapshot', sessions: [fakeSession('l')], daemon: daemon(infra.local) });
  server.emit({ type: 'snapshot', sessions: [fakeSession('s')], daemon: daemon(infra.server), sshAlias: remote.ssh } as ServerMessage);
  return { client, local, server, got };
}
const info: OpenRigInfra = { at: '2026-12-22T10:00:00Z', failed: [] };
const rid = (m: ClientMessage | undefined) => (m as { requestId: string }).requestId;
const asks = (p: { sent: ClientMessage[] }) => p.sent.filter(m => m.type === 'openrig.infra');

describe('#164 fleet routing', () => {
  it('routes openrig.infra to its machine and tags the answer', () => {
    const { client, local, server, got } = setup();
    client.send({ type: 'openrig.infra', requestId: 'i1', machineId: 'server' });
    client.send({ type: 'openrig.log', requestId: 'l1', machineId: 'server' });
    expect(server.sent.slice(-2)).toEqual([{ type: 'openrig.infra', requestId: 'i1' }, { type: 'openrig.log', requestId: 'l1' }]);
    expect(asks(local)).toEqual([]);
    local.emit({ type: 'openrig.infraState', requestId: 'i1', infra: info }); // not the machine asked
    server.emit({ type: 'openrig.infraState', requestId: 'i1', infra: info });
    server.emit({ type: 'openrig.logText', requestId: 'l1', text: 'a line' });
    expect(got.filter(m => m.type === 'openrig.infraState' || m.type === 'openrig.logText')).toEqual([
      { type: 'openrig.infraState', requestId: 'i1', machineId: 'server', infra: info },
      { type: 'openrig.logText', requestId: 'l1', machineId: 'server', text: 'a line' }
    ]);
  });

  it('a daemon without openrigInfra answers outdated and is sent nothing', () => {
    const { client, server, got } = setup({ local: true, server: false });
    client.send({ type: 'openrig.infra', requestId: 'i1', machineId: 'server' });
    client.send({ type: 'openrig.log', requestId: 'l1', machineId: 'server' });
    expect(server.sent.filter(m => m.type.startsWith('openrig.'))).toEqual([]);
    expect(got.filter(m => m.type === 'openrig.infraState' || m.type === 'openrig.logText')).toEqual([
      { type: 'openrig.infraState', requestId: 'i1', machineId: 'server', error: 'outdated' },
      { type: 'openrig.logText', requestId: 'l1', machineId: 'server', error: 'outdated' }
    ]);
  });

  it('a machine offline answers offline', () => {
    const { client, server, got } = setup();
    client.send({ type: 'openrig.infra', requestId: 'i1', machineId: 'server' }); // sent, then dropped
    act(() => server.set('unreachable'));
    client.send({ type: 'openrig.log', requestId: 'l1', machineId: 'server' }); // refused before sending
    expect(got.filter(m => m.type === 'openrig.infraState' || m.type === 'openrig.logText')).toEqual([
      { type: 'openrig.infraState', requestId: 'i1', machineId: 'server', error: 'offline' },
      { type: 'openrig.logText', requestId: 'l1', machineId: 'server', error: 'offline' }
    ]);
  });

  it('a daemon that refuses the request by name fails only these asks, outdated', () => {
    const { client, server, got } = setup();
    client.send({ type: 'openrig.asks', requestId: 'a1', machineId: 'server' });
    client.send({ type: 'openrig.infra', requestId: 'i1', machineId: 'server' });
    server.emit({ type: 'error', message: 'invalid message', request: 'openrig.infra' });
    expect(got.at(-1)).toEqual({ type: 'openrig.infraState', requestId: 'i1', machineId: 'server', error: 'outdated' });
    expect(got.some(m => m.type === 'openrig.asksChanged')).toBe(false);
  });
});

/** A client whose messages the test answers, without a fleet. */
function fake() {
  const listeners = new Set<(m: ServerMessage) => void>(), statuses = new Set<(s: DaemonStatus) => void>(), sent: ClientMessage[] = [];
  let status: DaemonStatus = 'open';
  const client = {
    send: (m: ClientMessage) => { sent.push(m); }, status: () => status,
    onMessage: (f: (m: ServerMessage) => void) => { listeners.add(f); return () => { listeners.delete(f); }; },
    onStatus: (f: (s: DaemonStatus) => void) => { statuses.add(f); return () => { statuses.delete(f); }; }
  } as unknown as DaemonClient;
  return { client, sent, listeners, emit: (m: ServerMessage) => act(() => listeners.forEach(f => f(m))), set: (s: DaemonStatus) => act(() => { status = s; statuses.forEach(f => f(s)); }) };
}
const answer = (requestId: string, over: Record<string, unknown> = { infra: info }, machineId = 'local') =>
  ({ type: 'openrig.infraState', requestId, machineId, ...over }) as ServerMessage;

describe('#164 useOpenRigInfra', () => {
  it('asks at once, every pollMs and on reload, and takes only the answer to its last ask', () => {
    vi.useFakeTimers();
    const { client, sent, emit } = fake();
    const { result } = renderHook(() => useOpenRigInfra(client, 'local', 15_000));
    expect(sent).toEqual([{ type: 'openrig.infra', requestId: rid(sent[0]), machineId: 'local' }]);
    expect(result.current.infra).toBeNull();
    act(() => { vi.advanceTimersByTime(15_000); });
    expect(sent).toHaveLength(2);
    emit(answer(rid(sent[0])));
    expect(result.current.infra).toBeNull();
    emit(answer(rid(sent[1])));
    expect(result.current.infra).toEqual(info);
    act(() => result.current.reload());
    expect(sent).toHaveLength(3);
  });

  it('two views of one machine share their answers, and the slower one leaves the asking to the faster', () => {
    vi.useFakeTimers();
    const { client, sent, emit } = fake();
    const menu = renderHook(() => useOpenRigInfra(client, 'local', 60_000));
    emit(answer(rid(sent[0])));
    const screen = renderHook(() => useOpenRigInfra(client, 'local', 15_000));
    const later: OpenRigInfra = { ...info, at: '2026-12-22T10:01:00Z' };
    for (let i = 0; i < 8; i++) { emit(answer(rid(sent.at(-1)), { infra: later })); act(() => { vi.advanceTimersByTime(15_000); }); }
    expect(menu.result.current.infra).toEqual(later);
    expect(sent).toHaveLength(10); // the menu's first ask, the screen's own nine
    emit(answer('elsewhere', { infra: info }, 'server'));
    expect(menu.result.current.infra).toEqual(later);
    screen.unmount();
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(sent).toHaveLength(11);
  });

  it('an older reading that comes late, from another view’s ask, does not replace the one kept', () => {
    const { client, sent, emit } = fake();
    const menu = renderHook(() => useOpenRigInfra(client, 'local', 60_000));
    const screen = renderHook(() => useOpenRigInfra(client, 'local', 15_000));
    act(() => screen.result.current.reload()); // the screen's first ask is superseded
    const later: OpenRigInfra = { ...info, at: '2026-12-22T10:00:05Z' };
    emit(answer(rid(sent[2]), { infra: later }));
    emit(answer(rid(sent[1])));
    emit(answer(rid(sent[0]))); // nor does the menu's own, asked before the kept one came
    expect(menu.result.current.infra).toEqual(later);
    expect(screen.result.current.infra).toEqual(later);
    expect(renderHook(() => useOpenRigInfra(client, 'local', 60_000)).result.current.infra).toEqual(later);
  });

  it('a machine whose clock went back is followed in every view, from the first ask made since', () => {
    const { client, sent, emit } = fake();
    const menu = renderHook(() => useOpenRigInfra(client, 'local', 60_000));
    const screen = renderHook(() => useOpenRigInfra(client, 'local', 15_000));
    emit(answer(rid(sent[1])));
    act(() => screen.result.current.reload());
    const back: OpenRigInfra = { ...info, at: '2026-12-22T09:00:00Z' };
    emit(answer(rid(sent[2]), { infra: back }));
    expect(screen.result.current.infra).toEqual(back);
    expect(menu.result.current.infra).toEqual(back);
  });

  it('readings are compared within a machine only: another one’s clock says nothing', () => {
    const { client, sent, emit } = fake();
    renderHook(() => useOpenRigInfra(client, 'local', 60_000));
    const other = renderHook(() => useOpenRigInfra(client, 'server', 60_000));
    emit(answer(rid(sent[0])));
    const behind: OpenRigInfra = { ...info, at: '2026-12-22T08:00:00Z' };
    emit(answer(rid(sent[1]), { infra: behind }, 'server'));
    expect(other.result.current.infra).toEqual(behind);
  });

  it('never goes longer between two answers than longestGap, whoever asked last', () => {
    vi.useFakeTimers();
    const { client, sent, emit } = fake();
    renderHook(() => useOpenRigInfra(client, 'local', 60_000));
    const screen = renderHook(() => useOpenRigInfra(client, 'local', 15_000));
    act(() => { vi.advanceTimersByTime(45_000); });
    emit(answer(rid(sent.at(-1))));
    const from = sent.length;
    screen.unmount();
    act(() => { vi.advanceTimersByTime(longestGap(60_000) - 16_000); });
    expect(sent).toHaveLength(from); // the menu's turn at 60 s was skipped
    act(() => { vi.advanceTimersByTime(16_000); });
    expect(sent).toHaveLength(from + 1);
  });

  it('asks nothing without a machine', () => {
    const { client, sent } = fake();
    const { result } = renderHook(() => useOpenRigInfra(client, null, 15_000));
    act(() => result.current.reload());
    expect(sent).toEqual([]);
    expect(result.current).toMatchObject({ infra: null });
  });

  it('keeps the last infra when the machine goes offline', () => {
    const { client, sent, emit, set } = fake();
    const { result } = renderHook(() => useOpenRigInfra(client, 'local', 15_000));
    emit(answer(rid(sent[0])));
    set('unreachable');
    expect(result.current).toMatchObject({ infra: info, error: 'offline' });
    set('open'); // asked again when the machine comes back
    expect(sent).toHaveLength(2);
    emit(answer(rid(sent[1])));
    expect(result.current.infra).toEqual(info);
    expect(result.current.error).toBeUndefined();
  });

  it('keeps the last infra and says why when the answer is offline or outdated', () => {
    const { client, sent, emit } = fake();
    const { result } = renderHook(() => useOpenRigInfra(client, 'local', 15_000));
    emit(answer(rid(sent[0])));
    act(() => result.current.reload());
    emit(answer(rid(sent[1]), { error: 'outdated' }));
    expect(result.current).toMatchObject({ infra: info, error: 'outdated' });
  });

  it('through a fleet, the machine dropping is said and it is asked again when back', () => {
    const { client, server } = setup();
    const { result } = renderHook(() => useOpenRigInfra(client, 'server', 15_000));
    server.emit({ type: 'openrig.infraState', requestId: rid(asks(server).at(-1)), infra: info });
    act(() => server.set('unreachable'));
    expect(result.current).toMatchObject({ infra: info, error: 'offline' });
    act(() => server.set('open'));
    server.emit({ type: 'snapshot', sessions: [fakeSession('s')], daemon: daemon(true), sshAlias: remote.ssh } as ServerMessage);
    expect(asks(server)).toHaveLength(2);
  });

  it('keeps the reading in memory: unmounted then shown again while offline', () => {
    const { client, sent, emit, set } = fake();
    const first = renderHook(() => useOpenRigInfra(client, 'local', 15_000));
    emit(answer(rid(sent[0])));
    first.unmount();
    set('unreachable');
    const { result } = renderHook(() => useOpenRigInfra(client, 'local', 15_000));
    expect(result.current).toMatchObject({ infra: info, error: 'offline' });
  });

  it('shows A again after A, B, A with A offline, and never shows the reading of A for B', () => {
    const { client, local } = setup();
    const renders: { m: string; infra: OpenRigInfra | null }[] = [];
    const { result, rerender } = renderHook(({ m }) => {
      const r = useOpenRigInfra(client, m, 15_000);
      renders.push({ m, infra: r.infra });
      return r;
    }, { initialProps: { m: 'local' } });
    local.emit({ type: 'openrig.infraState', requestId: rid(asks(local).at(-1)), infra: info });
    rerender({ m: 'server' });
    act(() => local.set('unreachable'));
    rerender({ m: 'local' });
    expect(result.current).toMatchObject({ infra: info, error: 'offline' });
    expect(renders.filter(r => r.m === 'server' && r.infra !== null)).toEqual([]);
  });

  it('keeps the reading when pollMs changes', () => {
    const { client, sent, emit } = fake();
    const { result, rerender } = renderHook(({ ms }) => useOpenRigInfra(client, 'local', ms), { initialProps: { ms: 15_000 } });
    emit(answer(rid(sent[0])));
    rerender({ ms: 60_000 });
    expect(result.current.infra).toEqual(info);
  });

  it('says failed for an unknown error or an empty answer, keeping the old reading, until a good answer', () => {
    const { client, sent, emit } = fake();
    const { result } = renderHook(() => useOpenRigInfra(client, 'local', 15_000));
    const next = (over: Record<string, unknown>) => { act(() => result.current.reload()); emit(answer(rid(sent.at(-1)), over)); };
    emit(answer(rid(sent[0])));
    next({ error: 'offline' });
    next({ error: 'boom' });
    expect(result.current).toMatchObject({ infra: info, error: 'failed' });
    next({ infra: info });
    expect(result.current.error).toBeUndefined();
    next({});
    expect(result.current).toMatchObject({ infra: info, error: 'failed' });
  });

  it('says failed when nothing was ever read', () => {
    const { client, sent, emit } = fake();
    const { result } = renderHook(() => useOpenRigInfra(client, 'local', 15_000));
    emit(answer(rid(sent[0]), { error: 'boom' }));
    expect(result.current).toMatchObject({ infra: null, error: 'failed' });
  });

  it('a late answer for the previous machine is dropped', () => {
    const { client, sent, emit } = fake();
    const { result, rerender } = renderHook(({ m }) => useOpenRigInfra(client, m, 15_000), { initialProps: { m: 'local' } });
    rerender({ m: 'server' });
    emit(answer(rid(sent[0])));
    expect(result.current.infra).toBeNull();
  });

  it('stops asking once unmounted', () => {
    vi.useFakeTimers();
    const { client, sent, listeners } = fake();
    const { unmount } = renderHook(() => useOpenRigInfra(client, 'local', 15_000));
    unmount();
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(sent).toHaveLength(1);
    expect(listeners.size).toBe(0);
  });
});

describe('#164 readOpenRigLog', () => {
  it('asks its machine and resolves with its own answer only', async () => {
    const { client, sent, emit, listeners } = fake();
    const p = readOpenRigLog(client, 'server');
    expect(sent).toEqual([{ type: 'openrig.log', requestId: rid(sent[0]), machineId: 'server' }]);
    emit({ type: 'openrig.logText', requestId: 'other', text: 'no' });
    emit({ type: 'openrig.logText', requestId: rid(sent[0]), machineId: 'server', text: 'a line' });
    await expect(p).resolves.toMatchObject({ text: 'a line' });
    expect(listeners.size).toBe(0);
  });

  it('settles offline when the client is not open or drops, and on timeout', async () => {
    vi.useFakeTimers();
    const { client, sent, set, listeners } = fake();
    const dropped = readOpenRigLog(client, 'local');
    set('unreachable');
    await expect(dropped).resolves.toMatchObject({ type: 'openrig.logText', machineId: 'local', error: 'offline' });
    await expect(readOpenRigLog(client, 'local')).resolves.toMatchObject({ error: 'offline' });
    expect(sent).toHaveLength(1);
    set('open');
    const silent = readOpenRigLog(client, 'local');
    act(() => { vi.advanceTimersByTime(OPENRIG_LOG_WAIT_MS); });
    await expect(silent).resolves.toMatchObject({ error: 'timeout' });
    expect(listeners.size).toBe(0);
  });
});
