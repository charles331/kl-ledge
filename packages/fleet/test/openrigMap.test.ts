// @vitest-environment jsdom
// #164 lot 3: the map through the fleet and its hook. What the hook shares with useOpenRigInfra (views, late answers, a machine
// that drops) is proven in openrigInfra.test.ts, over the same code.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import type { ClientMessage, OpenRigMap, ServerMessage } from '@ledge/protocol';
import type { DaemonClient, DaemonStatus } from '../src/client';
import { createFleetClient } from '../src/fleet';
import { LOCAL_MACHINE } from '../src/machines';
import { useOpenRigInfra } from '../src/openrigInfra';
import { useOpenRigMap } from '../src/openrigMap';
import { fakeSession } from './mockDaemon';

afterEach(() => { cleanup(); vi.useRealTimers(); });
const remote = { id: 'server', label: 'dev-server', url: 'ws://127.0.0.1:47832', ssh: 'dev-server' };
function peer() {
  let status: DaemonStatus = 'connecting';
  const messages = new Set<(m: ServerMessage) => void>(), statuses = new Set<(s: DaemonStatus) => void>(), sent: ClientMessage[] = [];
  const set = (s: DaemonStatus) => { status = s; statuses.forEach(f => f(s)); };
  const client: DaemonClient = { connect: () => set('open'), close: () => set('unreachable'), status: () => status, send: m => { sent.push(m); }, onMessage: f => { messages.add(f); return () => { messages.delete(f); }; }, onStatus: f => { statuses.add(f); return () => { statuses.delete(f); }; } };
  return { client, sent, set, emit: (m: ServerMessage) => act(() => { messages.forEach(f => f(m)); }) };
}
function setup(capable = true) {
  const local = peer(), server = peer();
  const client = createFleetClient([LOCAL_MACHINE, remote], o => o.url === LOCAL_MACHINE.url ? local.client : o.url.endsWith('/ssh/dev-server') ? server.client : peer().client);
  const got: ServerMessage[] = []; client.onMessage(m => got.push(m)); client.connect();
  const daemon = { version: '0.85.0', install: 'npm' as const, systemd: true, openrig: true, openrigInfra: true };
  local.emit({ type: 'snapshot', sessions: [fakeSession('l')], daemon: { ...daemon, openrigMap: true } });
  server.emit({ type: 'snapshot', sessions: [fakeSession('s')], daemon: { ...daemon, ...(capable ? { openrigMap: true } : {}) }, sshAlias: remote.ssh } as ServerMessage);
  return { client, local, server, got: () => got.filter(m => m.type === 'openrig.mapState') };
}
const map: OpenRigMap = { at: 10, teams: [], tasks: [] };
const asks = (p: { sent: ClientMessage[] }) => p.sent.filter(m => m.type === 'openrig.map') as { requestId: string }[];

describe('#164 the map through the fleet', () => {
  it('goes to its machine, whose answer alone comes back, tagged', () => {
    const { client, local, server, got } = setup();
    client.send({ type: 'openrig.map', requestId: 'm1', machineId: 'server' });
    expect(asks(server)).toEqual([{ type: 'openrig.map', requestId: 'm1' }]);
    expect(asks(local)).toEqual([]);
    local.emit({ type: 'openrig.mapState', requestId: 'm1', map });
    server.emit({ type: 'openrig.mapState', requestId: 'm1', map });
    expect(got()).toEqual([{ type: 'openrig.mapState', requestId: 'm1', machineId: 'server', map }]);
  });

  it('an older Ledge is outdated and is sent nothing; one that refuses it by name fails only this ask', () => {
    const old = setup(false);
    old.client.send({ type: 'openrig.map', requestId: 'm1', machineId: 'server' });
    expect(asks(old.server)).toEqual([]);
    expect(old.got()).toEqual([{ type: 'openrig.mapState', requestId: 'm1', machineId: 'server', error: 'outdated' }]);
    const { client, server, got } = setup();
    const seen: ServerMessage[] = []; client.onMessage(m => seen.push(m));
    client.send({ type: 'openrig.asks', requestId: 'a1', machineId: 'server' });
    client.send({ type: 'openrig.map', requestId: 'm2', machineId: 'server' });
    server.emit({ type: 'error', message: 'invalid message', request: 'openrig.map' });
    expect(got()).toEqual([{ type: 'openrig.mapState', requestId: 'm2', machineId: 'server', error: 'outdated' }]);
    expect(seen.some(m => m.type === 'openrig.asksChanged')).toBe(false);
  });

  it('a machine that drops, or is offline, answers offline', () => {
    const { client, server, got } = setup();
    client.send({ type: 'openrig.map', requestId: 'm1', machineId: 'server' });
    act(() => server.set('unreachable'));
    client.send({ type: 'openrig.map', requestId: 'm2', machineId: 'server' });
    expect(got().map(m => [(m as { requestId: string }).requestId, (m as { error?: string }).error])).toEqual([['m1', 'offline'], ['m2', 'offline']]);
  });
});

describe('#164 useOpenRigMap', () => {
  it('asks at once and every pollMs, and gives the map', () => {
    vi.useFakeTimers();
    const { client, server } = setup();
    const { result } = renderHook(() => useOpenRigMap(client, 'server', 4_000));
    expect(result.current.map).toBeNull();
    server.emit({ type: 'openrig.mapState', requestId: asks(server)[0]!.requestId, map });
    expect(result.current).toMatchObject({ map });
    expect(result.current.error).toBeUndefined();
    act(() => { vi.advanceTimersByTime(4_000); });
    expect(asks(server)).toHaveLength(2);
  });

  it.each(['absent', 'stopped', 'unreachable', 'outdated', 'offline', 'failed'] as const)('keeps the last map beside « %s »; an error it does not know is failed', error => {
    const { client, server } = setup();
    const { result } = renderHook(() => useOpenRigMap(client, 'server', 4_000));
    server.emit({ type: 'openrig.mapState', requestId: asks(server)[0]!.requestId, map });
    act(() => result.current.reload());
    server.emit({ type: 'openrig.mapState', requestId: asks(server)[1]!.requestId, error });
    expect(result.current).toMatchObject({ map, error });
    act(() => result.current.reload());
    server.emit({ type: 'openrig.mapState', requestId: asks(server)[2]!.requestId, error: 'later' });
    expect(result.current).toMatchObject({ map, error: 'failed' });
  });

  it('takes the last map of a stopped OpenRig though it is older than the one shown', () => {
    const { client, server } = setup();
    const { result } = renderHook(() => useOpenRigMap(client, 'server', 4_000));
    server.emit({ type: 'openrig.mapState', requestId: asks(server)[0]!.requestId, map });
    act(() => result.current.reload());
    const last: OpenRigMap = { ...map, at: 5, stale: true };
    server.emit({ type: 'openrig.mapState', requestId: asks(server)[1]!.requestId, map: last });
    expect(result.current.map).toEqual(last);
  });

  it('and the infrastructure do not take each other\'s readings', () => {
    const { client, local } = setup();
    const m = renderHook(() => useOpenRigMap(client, 'local', 4_000)), i = renderHook(() => useOpenRigInfra(client, 'local', 4_000));
    local.emit({ type: 'openrig.mapState', requestId: asks(local)[0]!.requestId, map });
    expect(m.result.current.map).toEqual(map);
    expect(i.result.current.infra).toBeNull();
  });
});
