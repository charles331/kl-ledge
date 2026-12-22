// @vitest-environment jsdom
// #164: OpenRig's update through the fleet: asked of its machine, refused here for an older daemon, and the hook that shows one
// machine's view, whoever asked for it or whatever told it.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import type { ClientMessage, OpenRigUpdateState, OpenRigUpdateView, ServerMessage } from '@ledge/protocol';
import type { DaemonClient, DaemonStatus } from '../src/client';
import { createFleetClient } from '../src/fleet';
import { LOCAL_MACHINE } from '../src/machines';
import { fakeSession } from './mockDaemon';
import { openRigUpdateWait, useOpenRigUpdate } from '../src/openrigUpdate';

afterEach(() => { cleanup(); vi.useRealTimers(); });

const VIEW: OpenRigUpdateView = { installed: '0.8.1', notify: true, backups: [], bytes: 0 };
const v = (installed: string): OpenRigUpdateView => ({ ...VIEW, installed });
const START = { kind: 'start', to: '0.8.3', restore: 'last' } as const;

const remote = { id: 'server', label: 'dev-server', url: 'ws://127.0.0.1:47832', ssh: 'dev-server' };
function peer() {
  let status: DaemonStatus = 'connecting';
  const messages = new Set<(m: ServerMessage) => void>(), statuses = new Set<(s: DaemonStatus) => void>(), sent: ClientMessage[] = [];
  const set = (s: DaemonStatus) => { status = s; statuses.forEach(f => f(s)); };
  const client: DaemonClient = {
    connect: () => set('open'), close: () => set('unreachable'), status: () => status, send: m => { sent.push(m); },
    onMessage: f => { messages.add(f); return () => { messages.delete(f); }; }, onStatus: f => { statuses.add(f); return () => { statuses.delete(f); }; }
  };
  return { client, sent, set: (s: DaemonStatus) => act(() => set(s)), emit: (m: ServerMessage) => act(() => { messages.forEach(f => f(m)); }) };
}
const snapshot = (update: boolean, sshAlias?: string) => ({
  type: 'snapshot', sessions: [fakeSession(sshAlias ? 's' : 'l')], daemon: { version: '0.84.0', install: 'npm', systemd: true, openrig: true, ...(update ? { openrigUpdate: true } : {}) },
  ...(sshAlias ? { sshAlias } : {})
}) as ServerMessage;
function setup(server = true) {
  const a = peer(), b = peer(), extra = peer();
  const client = createFleetClient([LOCAL_MACHINE, remote], o => o.url === LOCAL_MACHINE.url ? a.client : o.url.endsWith('/ssh/dev-server') ? b.client : extra.client);
  const got: ServerMessage[] = []; client.onMessage(m => got.push(m)); client.connect();
  a.emit(snapshot(true)); b.emit(snapshot(server, remote.ssh));
  return { client, local: a, server: b, got, states: () => got.filter(m => m.type === 'openrig.updateState') };
}
const asks = (p: { sent: ClientMessage[] }) => p.sent.filter(m => m.type === 'openrig.update');
const rid = (m: ClientMessage | undefined) => (m as { requestId: string }).requestId;

describe('#164 fleet routing', () => {
  it('asks the machine named, and tags its answer and its changes', () => {
    const { client, local, server, got } = setup();
    client.send({ type: 'openrig.update', requestId: 'u1', machineId: 'server', ask: START });
    expect(asks(server)).toEqual([{ type: 'openrig.update', requestId: 'u1', ask: START }]);
    expect(asks(local)).toEqual([]);
    local.emit({ type: 'openrig.updateState', requestId: 'u1', result: 'refused' }); // not the machine asked
    server.emit({ type: 'openrig.updateState', requestId: 'u1', result: 'started', view: VIEW });
    server.emit({ type: 'openrig.updateChanged', view: v('0.8.3') });
    expect(got.filter(m => m.type.startsWith('openrig.update'))).toEqual([
      { type: 'openrig.updateState', requestId: 'u1', machineId: 'server', result: 'started', view: VIEW },
      { type: 'openrig.updateChanged', machineId: 'server', view: v('0.8.3') }
    ]);
  });

  it('a daemon without openrigUpdate answers outdated and is sent nothing', () => {
    const { client, server, states } = setup(false);
    client.send({ type: 'openrig.update', requestId: 'u1', machineId: 'server', ask: { kind: 'read' } });
    client.send({ type: 'openrig.update', requestId: 'u2', machineId: 'server', ask: START });
    expect(asks(server)).toEqual([]);
    expect(states()).toEqual(['u1', 'u2'].map(requestId => ({ type: 'openrig.updateState', requestId, machineId: 'server', error: 'outdated' })));
  });

  it('a closed machine answers offline; an action sent before it dropped is uncertain, a read offline', () => {
    const { client, server, states } = setup();
    client.send({ type: 'openrig.update', requestId: 'u1', machineId: 'server', ask: { kind: 'read' } });
    client.send({ type: 'openrig.update', requestId: 'u2', machineId: 'server', ask: START });
    server.set('unreachable');
    client.send({ type: 'openrig.update', requestId: 'u3', machineId: 'server', ask: START });
    expect(states().map(m => [(m as OpenRigUpdateState).requestId, (m as OpenRigUpdateState).error])).toEqual([['u1', 'offline'], ['u2', 'uncertain'], ['u3', 'offline']]);
  });

  it('a daemon that refuses the ask by name fails only these, outdated', () => {
    const { client, server, got, states } = setup();
    client.send({ type: 'openrig.asks', requestId: 'a1', machineId: 'server' });
    client.send({ type: 'openrig.update', requestId: 'u1', machineId: 'server', ask: { kind: 'read' } });
    server.emit({ type: 'error', message: 'invalid message', request: 'openrig.update' });
    expect(states()).toEqual([{ type: 'openrig.updateState', requestId: 'u1', machineId: 'server', error: 'outdated' }]);
    expect(got.some(m => m.type === 'openrig.asksChanged')).toBe(false);
  });
});

const answer = (p: ReturnType<typeof peer>, over: Partial<OpenRigUpdateState>, at = -1) => p.emit({ type: 'openrig.updateState', requestId: rid(asks(p).at(at)), ...over });

describe('#164 useOpenRigUpdate', () => {
  it('reads when shown, then follows what the machine tells', () => {
    const { client, local } = setup();
    const { result } = renderHook(() => useOpenRigUpdate(client, 'local'));
    expect(asks(local)).toMatchObject([{ ask: { kind: 'read' } }]);
    expect(result.current).toMatchObject({ view: null });
    answer(local, { view: VIEW });
    expect(result.current.view).toEqual(VIEW);
    local.emit({ type: 'openrig.updateChanged', view: v('0.8.3') });
    expect(result.current.view).toEqual(v('0.8.3'));
    expect(asks(local)).toHaveLength(1);
  });

  it('asks nothing without a machine, and an ask is then offline', async () => {
    const { client, local, server } = setup();
    const { result } = renderHook(() => useOpenRigUpdate(client, null));
    expect(await result.current.ask(START)).toMatchObject({ error: 'offline' });
    expect([...asks(local), ...asks(server)]).toEqual([]);
    expect(result.current.view).toBeNull();
  });

  it('a change of one machine never fills another', () => {
    const { client, local, server } = setup();
    const { result } = renderHook(() => useOpenRigUpdate(client, 'server'));
    local.emit({ type: 'openrig.updateChanged', view: v('9.9.9') });
    expect(result.current.view).toBeNull();
    answer(server, { view: VIEW });
    local.emit({ type: 'openrig.updateChanged', view: v('9.9.9') });
    expect(result.current.view).toEqual(VIEW);
  });

  it('a late answer after a change of machine is dropped, and never shown for the new one', () => {
    const { client, local, server } = setup();
    const renders: Array<[string, string | undefined]> = [];
    const { result, rerender } = renderHook(({ m }) => { const r = useOpenRigUpdate(client, m); renders.push([m, r.view?.installed]); return r; }, { initialProps: { m: 'local' } });
    answer(local, { view: v('1.0.0') });
    act(() => { void result.current.ask({ kind: 'check' }); });
    rerender({ m: 'server' });
    answer(local, { view: v('1.0.1') });
    expect(result.current.view).toBeNull();
    answer(server, { view: v('2.0.0') });
    rerender({ m: 'local' });
    expect(result.current.view?.installed).toMatch(/^1\.0/);
    expect(renders.filter(([m, i]) => i !== undefined && i.startsWith('1.') !== (m === 'local'))).toEqual([]);
  });

  it('keeps the last view while the machine is away, reads again when it is back, and takes that reading', () => {
    const { client, server } = setup();
    const { result } = renderHook(() => useOpenRigUpdate(client, 'server'));
    answer(server, { view: VIEW });
    server.set('unreachable');
    expect(result.current).toMatchObject({ view: VIEW, error: 'offline' });
    server.set('open');
    server.emit(snapshot(true, remote.ssh));
    expect(asks(server)).toHaveLength(2);
    expect(result.current.view).toEqual(VIEW);
    answer(server, { view: v('0.8.3') });
    expect(result.current.view).toEqual(v('0.8.3'));
    expect(result.current.error).toBeUndefined();
  });

  it('a second view has the last one at once, even offline', () => {
    const { client, server } = setup();
    const first = renderHook(() => useOpenRigUpdate(client, 'server'));
    answer(server, { view: VIEW });
    first.unmount();
    server.set('unreachable');
    expect(renderHook(() => useOpenRigUpdate(client, 'server')).result.current).toMatchObject({ view: VIEW, error: 'offline' });
  });

  it('says outdated, and failed, until a view comes', async () => {
    const old = setup(false);
    expect(renderHook(() => useOpenRigUpdate(old.client, 'server')).result.current).toMatchObject({ view: null, error: 'outdated' });
    const { client, local } = setup();
    const { result } = renderHook(() => useOpenRigUpdate(client, 'local'));
    answer(local, { error: 'failed' });
    await act(async () => undefined);
    expect(result.current).toMatchObject({ view: null, error: 'failed' });
    local.emit({ type: 'openrig.updateChanged', view: VIEW });
    expect(result.current.error).toBeUndefined();
  });

  it('a read without an answer says timeout, unless something was told meanwhile', async () => {
    vi.useFakeTimers();
    const silent = setup(), told = setup();
    const a = renderHook(() => useOpenRigUpdate(silent.client, 'local')), b = renderHook(() => useOpenRigUpdate(told.client, 'local'));
    told.local.emit({ type: 'openrig.updateChanged', view: VIEW });
    await act(async () => { vi.advanceTimersByTime(openRigUpdateWait({ kind: 'read' })); });
    expect(a.result.current.error).toBe('timeout');
    expect(b.result.current.error).toBeUndefined();
  });

  it('ask resolves with its own answer, whose view is shown; its failure leaves the view and its error alone', async () => {
    const { client, local } = setup();
    const { result } = renderHook(() => useOpenRigUpdate(client, 'local'));
    answer(local, { view: VIEW });
    const start = result.current.ask(START);
    local.emit({ type: 'openrig.updateState', requestId: 'elsewhere', result: 'refused' });
    answer(local, { result: 'started', view: v('0.8.2') });
    expect(await start).toMatchObject({ result: 'started', machineId: 'local' });
    expect(result.current.view).toEqual(v('0.8.2'));
    const folder = result.current.ask({ kind: 'folder', id: 'x' });
    answer(local, { error: 'failed' });
    expect(await folder).toMatchObject({ error: 'failed' });
    expect(result.current).toMatchObject({ view: v('0.8.2') });
    expect(result.current.error).toBeUndefined();
  });

  it('an ask always settles: the machine drops, or says nothing; and an action is waited for as long as it takes', async () => {
    const { client, local } = setup();
    const { result } = renderHook(() => useOpenRigUpdate(client, 'local'));
    const start = result.current.ask(START);
    local.set('unreachable');
    expect(await start).toMatchObject({ error: 'uncertain' });
    expect(await result.current.ask(START)).toMatchObject({ error: 'offline' });
    vi.useFakeTimers();
    const other = setup(), hook = renderHook(() => useOpenRigUpdate(other.client, 'local'));
    const check = hook.result.current.ask({ kind: 'check' });
    act(() => { vi.advanceTimersByTime(openRigUpdateWait({ kind: 'check' })); });
    expect(await check).toMatchObject({ error: 'timeout' });
    expect(openRigUpdateWait({ kind: 'check' })).toBeGreaterThan(45_000);
    expect(openRigUpdateWait({ kind: 'backup' })).toBeGreaterThanOrEqual(10 * 60_000);
  });
});
