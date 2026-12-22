// #164 lot 3: openrig.map in the daemon answers the asker only, and never a phone.
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { parseServerMessage, type OpenRigMap, type ServerMessage } from '@ledge/protocol';
import type { MapService } from '../src/daemon/openrigMap.js';
import { startServer } from '../src/daemon/server.js';
import { Store } from '../src/daemon/store.js';
import type { Tmux } from '../src/tmux.js';
import { authHeaders, until } from './helpers.js';
import { flush, setup, stopAll } from './helpers/gateway.js';

const tmux: Tmux = {
  async newSession() {}, async sendText() {}, async sendKeys() {}, async capture() { return ''; }, async hasSession() { return false; }, async listSessions() { return []; },
  async setOption() {}, async killSession() {}, attachArgs: n => ['attach', n]
};
const openrig = { async state() { return { installed: false, daemon: { state: 'unknown' }, rigs: [] }; }, peek: () => undefined } as never;
const MAP: OpenRigMap = { at: 1, stale: true, teams: [], tasks: [{ id: 'q1', title: 'Wire it', from: 'lead@team', to: 'dev@team', state: 'pending', since: 1 }] };

const close: Array<() => Promise<void>> = [];
afterEach(async () => { for (const c of close.splice(0).reverse()) await c(); });
afterEach(stopAll);

async function serve(map?: Partial<MapService>) {
  const srv = await startServer({ store: new Store(), tmux, port: 0, openrig, ...(map ? { map: { saw: st => st, settled: async () => {}, ...map } as MapService } : {}), daemon: { version: '0.0.0', install: 'npm', systemd: false } as never });
  close.push(() => srv.close());
  const front = async () => {
    const got: ServerMessage[] = [], ws = new WebSocket(`ws://127.0.0.1:${srv.port}`, { headers: authHeaders() });
    ws.on('message', d => got.push(parseServerMessage(JSON.parse(String(d)))));
    await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
    close.push(async () => { ws.close(); });
    await until(() => got.some(m => m.type === 'snapshot'));
    return { got, send: (m: unknown) => ws.send(JSON.stringify(m)) };
  };
  return { asker: await front(), other: await front() };
}
const answers = (got: ServerMessage[]) => got.filter(m => m.type === 'openrig.mapState');

describe('#164 the daemon gives the map', () => {
  it('answers the asker only, and says openrigMap', async () => {
    const { asker, other } = await serve({ read: async () => ({ map: MAP }) });
    asker.send({ type: 'openrig.map', requestId: 'm1' });
    await until(() => answers(asker.got).length > 0);
    expect(answers(asker.got)).toEqual([{ type: 'openrig.mapState', requestId: 'm1', map: MAP }]);
    await new Promise(r => setTimeout(r, 100));
    expect(answers(other.got)).toEqual([]);
    const snapshot = asker.got.find(m => m.type === 'snapshot');
    expect(snapshot?.type === 'snapshot' && snapshot.daemon?.openrigMap).toBe(true);
  });

  it('without OpenRig says absent; a read that throws says failed and nothing of why', async () => {
    const real = await serve();
    real.asker.send({ type: 'openrig.map', requestId: 'm2' });
    await until(() => answers(real.asker.got).length > 0);
    expect(answers(real.asker.got)).toEqual([{ type: 'openrig.mapState', requestId: 'm2', error: 'absent' }]);
    const { asker } = await serve({ read: async () => { throw new Error('EACCES /home/someone/.ledge/openrig/last-map.json'); } });
    asker.send({ type: 'openrig.map', requestId: 'm3' });
    await until(() => answers(asker.got).length > 0);
    expect(answers(asker.got)).toEqual([{ type: 'openrig.mapState', requestId: 'm3', error: 'failed' }]);
  });

  it('the phone\'s gateway refuses it', async () => {
    const g = setup();
    g.send('dev1', { type: 'openrig.map', requestId: 'm1' });
    await flush();
    expect(g.got('dev1')).toEqual([{ type: 'error', code: 'invalid', request: 'openrig.map' }]);
    expect(g.dispatched).toEqual([]);
  });
});
