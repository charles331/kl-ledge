import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import { peerBridge } from '../src/cli/bridge.js';
import { startServer } from '../src/daemon/server.js';
import { Store } from '../src/daemon/store.js';
import { createPeerState } from '../src/daemon/remote/state.js';
import { createOutbox } from '../src/daemon/remote/outbox.js';
import { createSeen } from '../src/daemon/remote/seen.js';
import type { Tmux } from '../src/tmux.js';
import { authHeaders, until } from './helpers.js';

const cleanup: (() => void | Promise<void>)[] = [];
afterEach(async () => { for (const fn of cleanup.splice(0).reverse()) await fn(); });
const hello = { type: 'peer.hello', daemonId: 'a'.repeat(32), name: 'PC', version: '0.73.0', caps: ['peer-1'] };

async function daemon() {
  const dir = mkdtempSync(join(tmpdir(), 'peer-server-'));
  const tmux = { setOption: async () => {} } as unknown as Tmux;
  const remote = { state: createPeerState({ idFile: join(dir, 'daemon-id'), hostname: 'VM' }), outbox: createOutbox(), seen: createSeen() };
  const srv = await startServer({ store: new Store({ journalPath: join(dir, 's.json') }), tmux, port: 0, machinesFile: join(dir, 'machines.json'), remote,
    daemon: { version: '0.73.0', install: 'npm', systemd: false } });
  cleanup.push(() => srv.close());
  return { srv, remote };
}
function client(url: string) {
  const ws = new WebSocket(url, { headers: authHeaders() }); const got: Array<{ type: string } & Record<string, unknown>> = [];
  ws.on('message', b => got.push(JSON.parse(String(b))));
  cleanup.push(() => { ws.terminate(); });
  return { ws, got };
}

describe('the daemon\'s /peer link and peer.status', () => {
  it('welcomes a peer on /peer with its directory, never a snapshot or a broadcast', async () => {
    const { srv, remote } = await daemon();
    const { ws, got } = client(`ws://127.0.0.1:${srv.port}/peer`);
    await once(ws, 'open');
    ws.send(JSON.stringify(hello));
    await until(() => got.length >= 2);
    expect(got[0]).toMatchObject({ type: 'peer.welcome', name: 'VM', daemonId: remote.state.daemonId });
    expect(got[1]).toMatchObject({ type: 'peer.directory', rows: [] });
    srv.broadcast({ type: 'error', message: 'local-only' });
    await new Promise(r => setTimeout(r, 40));
    expect(got.map(m => m.type)).toEqual(['peer.welcome', 'peer.directory']);
    expect(remote.state.inbound().map(p => p.name)).toEqual(['PC']);
  });

  it('answers peer.status with this machine\'s name and the machines it is linked with', async () => {
    const { srv } = await daemon();
    const local = client(`ws://127.0.0.1:${srv.port}/`);
    const peer = client(`ws://127.0.0.1:${srv.port}/peer`);
    await Promise.all([once(local.ws, 'open'), once(peer.ws, 'open')]);
    peer.ws.send(JSON.stringify(hello));
    await until(() => peer.got.length >= 1);
    local.ws.send(JSON.stringify({ type: 'peer.status', requestId: 'w1' }));
    await until(() => local.got.some(m => m.type === 'peer.status.result'));
    expect(local.got.find(m => m.type === 'peer.status.result')).toMatchObject({ requestId: 'w1', name: 'VM', machines: [{ address: 'PC', direction: 'in', state: 'linked' }] });
  });

  it('sets « Nom de cette machine » at once, refuses a name an address cannot hold, and tells every front', async () => {
    const { srv } = await daemon();
    const local = client(`ws://127.0.0.1:${srv.port}/`);
    await once(local.ws, 'open');
    await until(() => local.got.some(m => m.type === 'snapshot'));
    expect((local.got.find(m => m.type === 'snapshot') as { daemon?: { peer?: boolean } }).daemon?.peer).toBe(true);
    local.ws.send(JSON.stringify({ type: 'peer.name.set', requestId: 'n1', name: 'mon pc' }));
    local.ws.send(JSON.stringify({ type: 'peer.name.set', requestId: 'n2', name: 'Atelier' }));
    await until(() => local.got.filter(m => m.type === 'peer.name.result').length === 2 && local.got.some(m => m.type === 'peer.state'));
    const results = local.got.filter(m => m.type === 'peer.name.result');
    expect(results[0]).toMatchObject({ requestId: 'n1', ok: false, code: 'name_invalid', name: 'VM' });
    expect(results[1]).toMatchObject({ requestId: 'n2', ok: true, name: 'Atelier' });
    expect(local.got.find(m => m.type === 'peer.state')).toMatchObject({ name: 'Atelier', hostname: expect.any(String) });
    local.ws.send(JSON.stringify({ type: 'peer.name.set', requestId: 'n3', name: null }));
    await until(() => local.got.some(m => m.type === 'peer.name.result' && m.requestId === 'n3'));
    expect(local.got.find(m => m.requestId === 'n3')).toMatchObject({ ok: true, name: 'VM' });
  });

  it('refuses a send to an unknown machine by its code, and keeps unqualified names local', async () => {
    const { srv } = await daemon();
    const local = client(`ws://127.0.0.1:${srv.port}/`);
    await once(local.ws, 'open');
    local.ws.send(JSON.stringify({ type: 'session.message', rid: 'r1', from: 's1', to: 'NAS:Otto', text: 'x' }));
    local.ws.send(JSON.stringify({ type: 'session.message', rid: 'r2', from: 's1', to: 'Otto', text: 'x' }));
    await until(() => local.got.filter(m => m.type === 'message.ack').length === 2);
    const acks = local.got.filter(m => m.type === 'message.ack');
    expect(acks[0]).toMatchObject({ rid: 'r1', outcome: 'refused', code: 'machine_unknown', args: { machine: 'NAS', known: '' } });
    expect(acks[1]).toMatchObject({ rid: 'r2', outcome: 'refused' });
    expect(acks[1]!.code).toBeUndefined();
  });
});

describe('ledge bridge --peer', () => {
  async function run(port: number, lines: unknown[] = []) {
    const input = new PassThrough(), output = new PassThrough(); let text = '';
    output.on('data', b => { text += String(b); });
    const done = peerBridge({ input, output, port, log: () => {} });
    for (const l of lines) input.write(`${JSON.stringify(l)}\n`);
    return { input, done, frames: () => text.split('\n').filter(Boolean).map(l => JSON.parse(l) as { type: string; reason?: string }) };
  }

  it('carries peer frames to a daemon that takes links', async () => {
    const { srv } = await daemon();
    const b = await run(srv.port, [hello]);
    await until(() => b.frames().length >= 2);
    expect(b.frames().map(f => f.type)).toEqual(['peer.welcome', 'peer.directory']);
    b.input.end(); await b.done;
  });

  it('says daemon-old when the daemon refuses /peer, daemon-down when none listens', async () => {
    const wss = new WebSocketServer({ host: '127.0.0.1', port: 0, verifyClient: () => false }); await once(wss, 'listening');
    cleanup.push(() => new Promise<void>(r => wss.close(() => r())));
    const old = await run((wss.address() as { port: number }).port, [hello]);
    await old.done;
    expect(old.frames()).toEqual([{ type: 'peer.refused', reason: 'daemon-old' }]);
    const free = createServer(); free.listen(0, '127.0.0.1'); await once(free, 'listening');
    const port = (free.address() as { port: number }).port; await new Promise(r => free.close(r));
    const down = await run(port, [hello]);
    await down.done;
    expect(down.frames()).toEqual([{ type: 'peer.refused', reason: 'daemon-down' }]);
  });
});
