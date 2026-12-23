import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { createFleetClient, LOCAL_MACHINE, type DaemonClient, type DaemonStatus } from '@ledge/fleet';
import { useOpenRig } from '@ledge/fleet/openrig';
import { duplicateOpenRigSpec, removeOpenRigSpec } from '@ledge/fleet/openrigSpecs';
import { fakeSession } from '@ledge/fleet/test/mockDaemon';
import type { ClientMessage, ServerMessage } from '@ledge/protocol';
import { askAct, askLaunch, askReseat, askRoleCopy } from '../../src/ide/openrig/specs/acting';

// What « Spécifications » asks (#164), through the real fleet: a machine that drops once a gesture was sent may have done it.

afterEach(() => { cleanup(); vi.useRealTimers(); });
const remote = { id: 'server', label: 'dev-server', url: 'ws://127.0.0.1:47832', ssh: 'dev-server' };
function peer() {
  let status: DaemonStatus = 'connecting';
  const messages = new Set<(m: ServerMessage) => void>(), statuses = new Set<(s: DaemonStatus) => void>(), sent: ClientMessage[] = [];
  const set = (s: DaemonStatus) => { status = s; statuses.forEach(f => f(s)); };
  const client: DaemonClient = { connect: () => set('open'), close: () => set('unreachable'), status: () => status, send: m => { sent.push(m); }, onMessage: f => { messages.add(f); return () => { messages.delete(f); }; }, onStatus: f => { statuses.add(f); return () => { statuses.delete(f); }; } };
  return { client, sent, set, emit: (m: ServerMessage) => messages.forEach(f => f(m)) };
}
function setup() {
  const local = peer(), server = peer();
  const client = createFleetClient([LOCAL_MACHINE, remote], o => (o.url === LOCAL_MACHINE.url ? local : server).client);
  client.connect();
  const daemon = { version: '0.85.0', install: 'npm' as const, systemd: true, openrig: true, openrigSpecs: true, openrigRig: true };
  local.emit({ type: 'snapshot', sessions: [fakeSession('l')], daemon });
  server.emit({ type: 'snapshot', sessions: [fakeSession('s')], daemon, sshAlias: remote.ssh } as ServerMessage);
  const hook = renderHook(() => useOpenRig(client, 'server'));
  return { client, server, act: (kind: 'rig.resumeTeam') => askAct(client, 'server', hook.result.current.act, { kind, rig: 'dev' }) };
}
const launch = { spec: 'dev', name: 'dev', cwd: '/w' }, id = '0123456789abcdef';
type Bench = ReturnType<typeof setup>;
const gestures: [string, string, (b: Bench) => Promise<{ ok: boolean; error?: string }>][] = [
  ['a launch', 'openrig.launch', b => askLaunch(b.client, 'server', launch)],
  ['seats', 'openrig.seats', b => askReseat(b.client, 'server', 'dev', { 'dev.back': 2 }, { remove: [], add: ['dev.back-2'] })],
  ['an action', 'openrig.act', b => b.act('rig.resumeTeam')],
  ['a role’s copy', 'openrig.role.duplicate', b => askRoleCopy(b.client, 'server', id, 'copy')],
  ['a spec’s copy', 'openrig.specDuplicate', b => duplicateOpenRigSpec(b.client, 'server', id, 'copy')],
  ['a removal', 'openrig.specRemove', b => removeOpenRigSpec(b.client, 'server', id)]
];

describe.each(gestures)('%s', (_name, type, ask) => {
  it('is uncertain when its machine drops after it was sent, offline when it was not sent', async () => {
    const b = setup(), sent = () => b.server.sent.filter(m => m.type === type).length;
    let end!: ReturnType<typeof ask>;
    act(() => { end = ask(b); });
    expect(sent()).toBe(1);
    act(() => b.server.set('unreachable'));
    expect(await end).toMatchObject({ ok: false, error: 'uncertain' });
    act(() => { end = ask(b); });
    expect(await end).toMatchObject({ ok: false, error: 'offline' });
    expect(sent()).toBe(1);
  });
});

it('a check changes nothing: its machine that drops is offline, one that stays silent is timed out', async () => {
  const b = setup();
  const end = askLaunch(b.client, 'server', { ...launch, plan: true });
  act(() => b.server.set('unreachable'));
  expect(await end).toMatchObject({ ok: false, plan: true, error: 'offline' });
  const c = setup();
  vi.useFakeTimers();
  const plan = askLaunch(c.client, 'server', { ...launch, plan: true }), real = askLaunch(c.client, 'server', launch);
  vi.advanceTimersByTime(600_000);
  expect(await plan).toMatchObject({ error: 'timeout' });
  expect(await real).toMatchObject({ error: 'launch_slow' });
});
