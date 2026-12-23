// #164 lot 3: openrig.seatAsk in the daemon answers the asker only, and never a phone.
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { parseServerMessage, type SeatAsk, type ServerMessage } from '@ledge/protocol';
import { createOpenRig, type RigRun } from '../src/daemon/openrig.js';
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

  // The daemon's own seats and specs, and OpenRig's own lock, held as an update holds it: they were written apart.
  it('while OpenRig is updated, every gesture that acts is refused, busy, and nothing is asked of OpenRig', async () => {
    let asked = 0;
    const api = createServer((_req, res) => { asked++; res.statusCode = 404; res.end('{}'); });
    await new Promise<void>(res => { api.listen(0, '127.0.0.1', res); });
    close.push(() => new Promise(res => { api.close(() => res()); }));
    const port = (api.address() as AddressInfo).port, ran: string[] = [];
    const run: RigRun = async args => {
      ran.push(args.join(' '));
      const nodes = ['dev', 'lead'].map(n => ({ rigId: 'r1', rigName: 'team', logicalId: n, canonicalSessionName: `${n}@team`, runtime: 'claude-code', sessionStatus: 'running' }));
      return { code: 0, stdout: args[0] === '--version' ? '0.8.1' : args[0] === 'status' ? JSON.stringify({ daemon: { state: 'running', port, reachable: true } }) : args[0] === 'ps' ? JSON.stringify(args.includes('--nodes') ? nodes : [{ rigId: 'r1', name: 'team', status: 'running' }]) : '[]', stderr: '' };
    };
    const rig = createOpenRig({ run });
    const { asker } = await serve(undefined, { openrig: rig, platform: 'linux', agentEnv: async () => ({ PATH: '' }) });
    const gesture = async (ask: SeatAsk) => {
      const requestId = `u${answers(asker.got).length}`;
      asker.send({ type: 'openrig.seatAsk', requestId, seat: 'dev@team', ask });
      await until(() => answers(asker.got).some(m => 'requestId' in m && m.requestId === requestId));
      return answers(asker.got).find(m => 'requestId' in m && m.requestId === requestId);
    };
    /** What else the daemon takes that changes OpenRig: a launch and its check, the seats of a team, the specs and the roles. */
    const other = async (m: object) => {
      const requestId = `o${asker.got.length}`;
      asker.send({ ...m, requestId });
      await until(() => asker.got.some(x => 'requestId' in x && x.requestId === requestId));
      return asker.got.find(x => 'requestId' in x && x.requestId === requestId);
    };
    const id = '0123456789abcdef', copy = { type: 'openrig.specDuplicate', id, name: 'copy' }, start = { spec: 'team', cwd: '/', name: 'team' };
    const others = [
      { type: 'openrig.launch', launch: start }, { type: 'openrig.launch', launch: { ...start, specId: id } }, { type: 'openrig.launch', launch: { ...start, plan: true } },
      { type: 'openrig.seats', rig: 'team', seats: { 'dev.back': 2 }, add: ['dev.back2'], remove: [] }, copy, { type: 'openrig.specRemove', id }, { type: 'openrig.role.duplicate', roleId: id, name: 'copy' },
      ...['rig.resumeTeam', 'rig.restart', 'rig.stop'].map(kind => ({ type: 'openrig.act', action: { kind, rig: 'team' } }))
    ];
    let end = () => {};
    const update = rig.exclusive!(() => new Promise<void>(res => { end = res; }));
    const before = asked;
    for (const ask of [
      { kind: 'launch' }, { kind: 'stop', tasks: 'leave' }, { kind: 'stop', tasks: { to: 'lead@team', plan: 'p1' } }, { kind: 'plan', to: 'lead@team' }, { kind: 'fresh', recap: false },
      { kind: 'model', model: 'm', when: 'now' }, { kind: 'model', model: 'm', when: 'next' }
    ] satisfies SeatAsk[]) expect(await gesture(ask), JSON.stringify(ask)).toMatchObject({ answer: { ok: false, reason: 'busy' } });
    for (const m of others) expect(await other(m), JSON.stringify(m)).toMatchObject({ ok: false, error: 'busy' });
    expect(asked).toBe(before);
    expect(ran.filter(c => !/^(--version|status|ps|specs|whoami|config|queue|human)\b/.test(c))).toEqual([]);
    end(); await update;
    const after = await gesture({ kind: 'stop', tasks: 'leave' });
    expect(after).toMatchObject({ answer: { ok: false } });
    expect(after).not.toMatchObject({ answer: { reason: 'busy' } });
    expect(asked).toBeGreaterThan(before);
    expect(await other(copy)).not.toMatchObject({ error: 'busy' });
  });

  it('the phone\'s gateway refuses it', async () => {
    const g = setup();
    g.send('dev1', { type: 'openrig.seatAsk', requestId: 's1', seat: 'dev@team', ask: { kind: 'stop', tasks: 'leave' } });
    await flush();
    expect(g.got('dev1')).toEqual([{ type: 'error', code: 'invalid' }]);
    expect(g.dispatched).toEqual([]);
  });
});
