// @vitest-environment jsdom
// #164 lot 3: the gestures on a seat through the fleet: to their machine only, refused here for an older Ledge, and always settled.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ClientMessage, ServerMessage } from '@ledge/protocol';
import type { DaemonClient, DaemonStatus } from '../src/client';
import { createFleetClient } from '../src/fleet';
import { LOCAL_MACHINE } from '../src/machines';
import { askSeat, SEAT_READ_WAIT_MS, SEAT_WAIT_MS } from '../src/openrigSeat';
import { fakeSession } from './mockDaemon';

afterEach(() => { vi.useRealTimers(); });
const remote = { id: 'server', label: 'dev-server', url: 'ws://127.0.0.1:47832', ssh: 'dev-server' };
function peer() {
  let status: DaemonStatus = 'connecting';
  const messages = new Set<(m: ServerMessage) => void>(), statuses = new Set<(s: DaemonStatus) => void>(), sent: ClientMessage[] = [];
  const set = (s: DaemonStatus) => { status = s; statuses.forEach(f => f(s)); };
  const client: DaemonClient = { connect: () => set('open'), close: () => set('unreachable'), status: () => status, send: m => { sent.push(m); }, onMessage: f => { messages.add(f); return () => { messages.delete(f); }; }, onStatus: f => { statuses.add(f); return () => { statuses.delete(f); }; } };
  return { client, sent, set, emit: (m: ServerMessage) => { messages.forEach(f => f(m)); } };
}
function setup(seats = true) {
  const local = peer(), server = peer();
  const client = createFleetClient([LOCAL_MACHINE, remote], o => o.url === LOCAL_MACHINE.url ? local.client : o.url.endsWith('/ssh/dev-server') ? server.client : peer().client);
  client.connect();
  const daemon = { version: '0.84.0', install: 'npm' as const, systemd: true, openrig: true };
  local.emit({ type: 'snapshot', sessions: [fakeSession('l')], daemon: { ...daemon, openrigSeats: true } });
  server.emit({ type: 'snapshot', sessions: [fakeSession('s')], daemon: { ...daemon, ...(seats ? { openrigSeats: true } : {}) }, sshAlias: remote.ssh } as ServerMessage);
  const asked = (p: typeof server) => p.sent.filter(m => m.type === 'openrig.seatAsk');
  return { client, local, server, asked };
}

describe('#164 askSeat', () => {
  it('asks the seat\'s machine and gives its answer, not another machine\'s', async () => {
    const { client, local, server, asked } = setup();
    const got = askSeat(client, 'server', 'dev@team', { kind: 'stop', tasks: 'leave' });
    const requestId = (asked(server)[0] as { requestId: string }).requestId;
    expect(asked(server)).toEqual([{ type: 'openrig.seatAsk', requestId, seat: 'dev@team', ask: { kind: 'stop', tasks: 'leave' } }]);
    expect(asked(local)).toEqual([]);
    local.emit({ type: 'openrig.seatAnswer', requestId, answer: { ok: true } });
    server.emit({ type: 'openrig.seatAnswer', requestId, answer: { ok: false, reason: 'changed', stopped: false } });
    expect(await got).toEqual({ ok: false, reason: 'changed', stopped: false });
  });

  it('an older Ledge is outdated and is sent nothing', async () => {
    const { client, server, asked } = setup(false);
    expect(await askSeat(client, 'server', 'dev@team', { kind: 'launch' })).toEqual({ ok: false, error: 'outdated' });
    expect(asked(server)).toEqual([]);
  });

  it('a Ledge that refuses the message by name fails only this ask', async () => {
    const { client, server } = setup();
    const seen: ServerMessage[] = []; client.onMessage(m => seen.push(m));
    client.send({ type: 'openrig.asks', requestId: 'a1', machineId: 'server' });
    const got = askSeat(client, 'server', 'dev@team', { kind: 'capture' });
    server.emit({ type: 'error', message: 'invalid message', request: 'openrig.seatAsk' });
    expect(await got).toEqual({ ok: false, error: 'outdated' });
    expect(seen.some(m => m.type === 'openrig.asksChanged')).toBe(false);
  });

  it('a machine offline is offline; one that drops after the ask leaves a gesture uncertain, a read offline', async () => {
    const { client, server } = setup();
    const stop = askSeat(client, 'server', 'dev@team', { kind: 'stop', tasks: 'leave' }), read = askSeat(client, 'server', 'dev@team', { kind: 'capture' }), plan = askSeat(client, 'server', 'dev@team', { kind: 'plan', to: 'a@team' });
    server.set('unreachable');
    expect(await stop).toEqual({ ok: false, error: 'uncertain' });
    expect(await read).toEqual({ ok: false, error: 'offline' });
    expect(await plan).toEqual({ ok: false, error: 'offline' });
    expect(await askSeat(client, 'server', 'dev@team', { kind: 'launch' })).toEqual({ ok: false, error: 'offline' });
  });

  it('what a seat is, is a read: one that is cut leaves nothing uncertain', async () => {
    const { client, server } = setup();
    const read = askSeat(client, 'server', 'dev@team', { kind: 'read' });
    server.set('unreachable');
    expect(await read).toEqual({ ok: false, error: 'offline' });
  });

  it('without a fleet: the connection not open, dropped, or silent', async () => {
    vi.useFakeTimers();
    const p = peer();
    expect(await askSeat(p.client, 'local', 'dev@team', { kind: 'launch' })).toEqual({ ok: false, error: 'offline' });
    p.set('open');
    const dropped = askSeat(p.client, 'local', 'dev@team', { kind: 'launch' }), readDropped = askSeat(p.client, 'local', 'dev@team', { kind: 'capture' });
    p.set('unreachable');
    expect(await dropped).toEqual({ ok: false, error: 'uncertain' });
    expect(await readDropped).toEqual({ ok: false, error: 'offline' });
    p.set('open');
    const silent = askSeat(p.client, 'local', 'dev@team', { kind: 'launch' }), silentRead = askSeat(p.client, 'local', 'dev@team', { kind: 'capture' });
    await vi.advanceTimersByTimeAsync(SEAT_READ_WAIT_MS);
    expect(await silentRead).toEqual({ ok: false, error: 'timeout' });
    await vi.advanceTimersByTimeAsync(SEAT_WAIT_MS);
    expect(await silent).toEqual({ ok: false, error: 'uncertain' });
  });
});
