// @vitest-environment jsdom
// #164: a spec copied into OpenRig's library, or taken out of it, through the fleet: on the machine asked only, and a gesture that was
// sent and not answered is « uncertain », never « offline », which says nothing left.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ClientMessage, ServerMessage } from '@ledge/protocol';
import type { DaemonClient, DaemonStatus } from '../src/client';
import { createFleetClient } from '../src/fleet';
import { LOCAL_MACHINE } from '../src/machines';
import { duplicateOpenRigSpec, OPENRIG_SPEC_WRITE_WAIT_MS, removeOpenRigSpec } from '../src/openrigSpecs';
import { fakeSession } from './mockDaemon';

afterEach(() => { vi.useRealTimers(); });
const remote = { id: 'server', label: 'dev-server', url: 'ws://127.0.0.1:47832', ssh: 'dev-server' };
function peer() {
  let status: DaemonStatus = 'connecting';
  const messages = new Set<(m: ServerMessage) => void>(), statuses = new Set<(s: DaemonStatus) => void>(), sent: ClientMessage[] = [];
  const set = (s: DaemonStatus) => { status = s; statuses.forEach(f => f(s)); };
  const client: DaemonClient = { connect: () => set('open'), close: () => set('unreachable'), status: () => status, send: m => { sent.push(m); }, onMessage: f => { messages.add(f); return () => { messages.delete(f); }; }, onStatus: f => { statuses.add(f); return () => { statuses.delete(f); }; } };
  return { client, sent, set, listeners: messages, emit: (m: ServerMessage) => messages.forEach(f => f(m)) };
}
function setup(specs = true) {
  const local = peer(), server = peer();
  const client = createFleetClient([LOCAL_MACHINE, remote], o => (o.url === LOCAL_MACHINE.url ? local : server).client);
  client.connect();
  const daemon = (openrigSpecs: boolean) => ({ version: '0.85.0', install: 'npm' as const, systemd: true, openrig: true, ...(openrigSpecs ? { openrigSpecs } : {}) });
  local.emit({ type: 'snapshot', sessions: [fakeSession('l')], daemon: daemon(true) });
  server.emit({ type: 'snapshot', sessions: [fakeSession('s')], daemon: daemon(specs), sshAlias: remote.ssh } as ServerMessage);
  return { client, local, server };
}
const id = '0123456789abcdef', copy = 'f'.repeat(16);
const rid = (m: ClientMessage | undefined) => (m as { requestId: string }).requestId;
const gestures = [
  { what: 'duplicateOpenRigSpec', run: (c: DaemonClient, m: string) => duplicateOpenRigSpec(c, m, id, 'copy'), ask: { type: 'openrig.specDuplicate', id, name: 'copy' }, done: { type: 'openrig.specDuplicated' as const, ok: true, specId: copy, path: '/l/copy', depends: ['/p/shared'] } },
  { what: 'removeOpenRigSpec', run: (c: DaemonClient, m: string) => removeOpenRigSpec(c, m, id), ask: { type: 'openrig.specRemove', id }, done: { type: 'openrig.specRemoved' as const, ok: true, kept: '/l/rig.yaml.removed' } }
];

describe.each(gestures)('#164 $what', ({ run, ask, done }) => {
  it('goes to its machine, and gives that machine\'s answer', async () => {
    const { client, local, server } = setup();
    const end = run(client, 'server'), sent = server.sent.at(-1);
    expect(sent).toEqual({ ...ask, requestId: rid(sent) });
    expect(local.sent.filter(m => m.type.startsWith('openrig.'))).toEqual([]);
    local.emit({ type: done.type, requestId: rid(sent), ok: false, error: 'busy' }); // not the machine asked
    server.emit({ ...done, requestId: rid(sent) });
    expect(await end).toEqual({ ...done, requestId: rid(sent), machineId: 'server' });
  });
  it('an older daemon is outdated and is sent nothing', async () => {
    const { client, server } = setup(false);
    expect(await run(client, 'server')).toMatchObject({ ok: false, error: 'outdated' });
    expect(server.sent.filter(m => m.type.startsWith('openrig.'))).toEqual([]);
  });
  it('offline when nothing was sent; uncertain when the machine drops or stays silent after', async () => {
    const { client, server } = setup();
    const end = run(client, 'server'); server.set('unreachable');
    expect(await end).toMatchObject({ ok: false, error: 'uncertain' });
    expect(await run(client, 'server')).toMatchObject({ ok: false, error: 'offline' });
    const p = peer();
    expect(await run(p.client, 'local')).toMatchObject({ ok: false, error: 'offline' });
    p.set('open');
    const cut = run(p.client, 'local'); p.set('unreachable');
    expect(await cut).toMatchObject({ ok: false, error: 'uncertain' });
    vi.useFakeTimers(); p.set('open');
    const silent = run(p.client, 'local'); vi.advanceTimersByTime(OPENRIG_SPEC_WRITE_WAIT_MS);
    expect(await silent).toMatchObject({ ok: false, error: 'uncertain' });
    expect(p.listeners.size).toBe(0);
  });
});
