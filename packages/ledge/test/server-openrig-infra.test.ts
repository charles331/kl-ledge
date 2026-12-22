// #164 « OpenRig › Infrastructure » in the daemon: openrig.infra and openrig.log answer the asker only, and never a phone.
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { parseServerMessage, type OpenRigInfra, type ServerMessage } from '@ledge/protocol';
import type { InfraService } from '../src/daemon/openrigInfra.js';
import { startServer } from '../src/daemon/server.js';
import { Store } from '../src/daemon/store.js';
import type { Tmux } from '../src/tmux.js';
import { authHeaders, until } from './helpers.js';
import { flush, setup, stopAll } from './helpers/gateway.js';

const INFRA: OpenRigInfra = { at: '2026-12-22T10:00:00.000Z', failed: ['tmux'] };
const fake: InfraService = { async read() { return INFRA; }, async log() { return { text: 'line 1\nline 2' }; } };

const tmux: Tmux = {
  async newSession() {}, async sendText() {}, async sendKeys() {}, async capture() { return ''; }, async hasSession() { return false; }, async listSessions() { return []; },
  async setOption() {}, async killSession() {}, attachArgs: n => ['attach', n]
};
const openrig = { async state() { return { installed: false, daemon: { state: 'unknown' }, rigs: [] }; }, peek: () => undefined } as never;

function open(port: number): Promise<{ ws: WebSocket; got: ServerMessage[]; send: (m: unknown) => void }> {
  return new Promise((res, rej) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`, { headers: authHeaders() });
    const got: ServerMessage[] = [];
    ws.on('message', d => got.push(parseServerMessage(JSON.parse(String(d)))));
    ws.once('open', () => res({ ws, got, send: m => ws.send(JSON.stringify(m)) })); ws.once('error', rej);
  });
}

const close: Array<() => Promise<void>> = [];
afterEach(async () => { for (const c of close.splice(0).reverse()) await c(); });
afterEach(stopAll);

/** A server with two fronts on it: the asker and another one. */
async function serve(infra: InfraService = fake) {
  const srv = await startServer({ store: new Store(), tmux, port: 0, openrig, infra, daemon: { version: '0.0.0', install: 'npm', systemd: false } as never });
  close.push(() => srv.close());
  const front = async () => {
    const c = await open(srv.port);
    close.push(async () => { c.ws.close(); });
    await until(() => c.got.some(m => m.type === 'snapshot'));
    return c;
  };
  return { asker: await front(), other: await front() };
}
const answers = (got: ServerMessage[]) => got.filter(m => m.type === 'openrig.infraState' || m.type === 'openrig.logText');

describe('#164 the daemon answers for OpenRig › Infrastructure', () => {
  it('openrig.infra answers the asker only', async () => {
    const { asker, other } = await serve();
    asker.send({ type: 'openrig.infra', requestId: 'i1' });
    await until(() => answers(asker.got).length > 0);
    expect(answers(asker.got)).toEqual([{ type: 'openrig.infraState', requestId: 'i1', infra: INFRA }]);
    await new Promise(r => setTimeout(r, 100));
    expect(answers(other.got)).toEqual([]);
  });

  it('openrig.log answers the asker only', async () => {
    const { asker, other } = await serve();
    asker.send({ type: 'openrig.log', requestId: 'l1' });
    await until(() => answers(asker.got).length > 0);
    expect(answers(asker.got)).toEqual([{ type: 'openrig.logText', requestId: 'l1', text: 'line 1\nline 2' }]);
    await new Promise(r => setTimeout(r, 100));
    expect(answers(other.got)).toEqual([]);
  });

  it('a read that throws is answered with an error that says nothing of it', async () => {
    const boom = async (): Promise<never> => { throw new Error('EACCES /home/someone/.openrig/daemon.log orapp_abcdef123456'); };
    const { asker } = await serve({ read: boom, log: boom });
    asker.send({ type: 'openrig.infra', requestId: 'i2' });
    asker.send({ type: 'openrig.log', requestId: 'l2' });
    await until(() => answers(asker.got).length > 1);
    expect(answers(asker.got)).toEqual(expect.arrayContaining([
      { type: 'openrig.infraState', requestId: 'i2', error: 'failed' },
      { type: 'openrig.logText', requestId: 'l2', error: 'failed' }
    ]));
  });

  it('the snapshot says openrigInfra', async () => {
    const { asker } = await serve();
    const snapshot = asker.got.find(m => m.type === 'snapshot');
    expect(snapshot?.type === 'snapshot' && snapshot.daemon?.openrigInfra).toBe(true);
  });

  it('the phone\'s gateway refuses both messages', async () => {
    const g = setup();
    g.send('dev1', { type: 'openrig.infra', requestId: 'i1' });
    g.send('dev1', { type: 'openrig.log', requestId: 'l1' });
    await flush();
    expect(g.got('dev1')).toEqual([{ type: 'error', code: 'invalid', request: 'openrig.infra' }, { type: 'error', code: 'invalid', request: 'openrig.log' }]);
    expect(g.dispatched).toEqual([]);
  });
});
