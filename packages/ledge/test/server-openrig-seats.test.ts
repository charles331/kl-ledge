// #164 lot 3: openrig.seatAsk in the daemon answers the asker only, and never a phone.
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { parseServerMessage, type SeatAsk, type ServerMessage } from '@ledge/protocol';
import type { SeatsService } from '../src/daemon/openrigSeats.js';
import { startServer } from '../src/daemon/server.js';
import { Store } from '../src/daemon/store.js';
import type { Tmux } from '../src/tmux.js';
import { authHeaders, until } from './helpers.js';
import { flush, setup, stopAll } from './helpers/gateway.js';
import { linuxOnly } from './platform.js';

const tmux: Tmux = {
  async newSession() {}, async sendText() {}, async sendKeys() {}, async capture() { return ''; }, async hasSession() { return false; }, async listSessions() { return []; },
  async setOption() {}, async killSession() {}, attachArgs: n => ['attach', n]
};
const openrig = { exclusive: async (work: () => Promise<unknown>) => work(), async state() { return { installed: false, daemon: { state: 'unknown' }, rigs: [] }; }, peek: () => undefined } as never;

const close: Array<() => Promise<void>> = [];
afterEach(async () => { for (const c of close.splice(0).reverse()) await c(); });
afterEach(stopAll);

async function serve(seats?: SeatsService, more: object = {}) {
  const srv = await startServer({ store: new Store(), tmux, port: 0, openrig, ...more, ...(seats ? { seats } : {}), daemon: { version: '0.0.0', install: 'npm', systemd: false } as never });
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
const answers = (got: ServerMessage[]) => got.filter(m => m.type === 'openrig.seatAnswer');

describe('#164 the daemon takes the gestures on a seat', () => {
  it('answers the asker only, and says openrigSeats', async () => {
    const asked: Array<[string, SeatAsk]> = [];
    const { asker, other } = await serve({ async ask(seat, a) { asked.push([seat, a]); return { ok: true, text: 'a screen', at: 1 }; } });
    asker.send({ type: 'openrig.seatAsk', requestId: 's1', seat: 'dev@team', ask: { kind: 'capture' } });
    await until(() => answers(asker.got).length > 0);
    expect(answers(asker.got)).toEqual([{ type: 'openrig.seatAnswer', requestId: 's1', answer: { ok: true, text: 'a screen', at: 1 } }]);
    expect(asked).toEqual([['dev@team', { kind: 'capture' }]]);
    await new Promise(r => setTimeout(r, 100));
    expect(answers(other.got)).toEqual([]);
    const snapshot = asker.got.find(m => m.type === 'snapshot');
    expect(snapshot?.type === 'snapshot' && snapshot.daemon?.openrigSeats).toBe(true);
  });

  it('with no OpenRig on the machine, a gesture fails and is answered', async () => {
    const { asker } = await serve();
    asker.send({ type: 'openrig.seatAsk', requestId: 's2', seat: 'dev@team', ask: { kind: 'capture' } });
    await until(() => answers(asker.got).length > 0);
    expect(answers(asker.got)).toEqual([{ type: 'openrig.seatAnswer', requestId: 's2', answer: { ok: false, reason: 'failed' } }]);
  });

  linuxOnly('shebang')('runs `rig` on this machine, whatever host the person selected for the command line', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ledge-rig-')), said = join(dir, 'said');
    mkdirSync(join(dir, 'bin'));
    writeFileSync(join(dir, 'bin', 'rig'), `#!/bin/sh\nprintf '%s' "$OPENRIG_HOST_SELECTED" > '${said}'\necho '{"content":"a screen"}'\n`);
    chmodSync(join(dir, 'bin', 'rig'), 0o755);
    const rigs = [{ id: 'r1', name: 'team', nodes: [{ logicalId: 'dev', session: 'dev@team', runtime: 'claude-code' }] }];
    const { asker } = await serve(undefined, {
      openrig: { exclusive: async (work: () => Promise<unknown>) => work(), async state() { return { installed: true, daemon: { state: 'running', port: 1 }, rigs }; }, peek: () => undefined },
      agentEnv: async () => ({ PATH: [join(dir, 'bin'), process.env.PATH].join(delimiter), OPENRIG_HOST_SELECTED: 'elsewhere' })
    });
    asker.send({ type: 'openrig.seatAsk', requestId: 's3', seat: 'dev@team', ask: { kind: 'capture' } });
    await until(() => answers(asker.got).length > 0);
    expect(answers(asker.got)).toMatchObject([{ answer: { ok: true, text: 'a screen' } }]);
    expect(readFileSync(said, 'utf8')).toBe('local');
  });

  it('the phone\'s gateway refuses it', async () => {
    const g = setup();
    g.send('dev1', { type: 'openrig.seatAsk', requestId: 's1', seat: 'dev@team', ask: { kind: 'stop', tasks: 'leave' } });
    await flush();
    expect(g.got('dev1')).toEqual([{ type: 'error', code: 'invalid' }]);
    expect(g.dispatched).toEqual([]);
  });
});
