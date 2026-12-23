// #164 OpenRig's update in the daemon: the asker alone is answered, every local front is told the progress, a phone nothing; and
// neither Ledge nor OpenRig is updated while the other is.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { OpenRigUpdateAskSchema, parseServerMessage, type OpenRigUpdateAsk, type OpenRigUpdateRun, type OpenRigUpdateView, type ServerMessage } from '@ledge/protocol';
import { startDaemon } from '../src/daemon/index.js';
import type { InfraService } from '../src/daemon/openrigInfra.js';
import type { OpenRigBackups } from '../src/daemon/openrigBackups.js';
import type { OpenRigPackage } from '../src/daemon/openrigPackage.js';
import type { OpenRigUpdater } from '../src/daemon/openrigUpdate.js';
import { createOpenRigUpdates, openRigUpdatesOf, type OpenRigUpdatesFor } from '../src/daemon/openrigUpdates.js';
import { startServer } from '../src/daemon/server.js';
import { Store } from '../src/daemon/store.js';
import { log } from '../src/log.js';
import type { Tmux } from '../src/tmux.js';
import { authHeaders, until } from './helpers.js';
import { flush, setup, stopAll } from './helpers/gateway.js';

vi.mock('../src/log.js', async original => ({ ...await original<object>(), log: vi.fn() }));

const VIEW: OpenRigUpdateView = { installed: '0.8.1', notify: true, backups: [], bytes: 0 };
const later: OpenRigUpdateView = { ...VIEW, latest: '0.8.3', available: true };
const ID = 'ledge-20261222-100000', FOLDER = `/h/.openrig/backups/${ID}`;

/** An updater whose answers are values, and what was asked of it. */
function fakeUpdater(over: Partial<OpenRigUpdater> = {}) {
  const calls: unknown[][] = [], listeners = new Set<(v: OpenRigUpdateView) => void>();
  const say = <T>(name: string, answer: T) => async (...args: unknown[]): Promise<T> => { calls.push([name, ...args]); return answer; };
  const updater: OpenRigUpdater = {
    view: async () => VIEW, check: say('check', later), setNotify: say('setNotify', undefined), start: say('start', 'started' as const), retryStart: say('retryStart', 'refused' as const),
    comeBack: say('comeBack', 'busy' as const), backup: say('backup', { ok: true, id: ID } as const), removeBackup: say('removeBackup', 'kept' as const), recover: say('recover', undefined),
    running: () => false, onChange: l => { listeners.add(l); return () => { listeners.delete(l); }; }, close: () => { calls.push(['close']); }, ...over
  };
  return { updater, calls, listeners, tell: (v: OpenRigUpdateView) => listeners.forEach(l => l(v)) };
}
const backups = { folder: async (id: string) => (id === ID ? FOLDER : null) } as OpenRigBackups;

const tmux: Tmux = {
  async newSession() {}, async sendText() {}, async sendKeys() {}, async capture() { return ''; }, async hasSession() { return false; }, async listSessions() { return []; },
  async setOption() {}, async killSession() {}, attachArgs: n => ['attach', n]
};
const openrig = { async state() { return { installed: false, daemon: { state: 'unknown' }, kernel: { state: 'unknown' }, rigs: [], at: 'now' }; }, peek: () => undefined } as never;
const daemon = { version: '0.0.0', install: 'npm', systemd: false } as never;

const close: Array<() => Promise<void>> = [];
afterEach(async () => { for (const c of close.splice(0).reverse()) await c(); });
afterEach(stopAll);

async function front(port: number) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, { headers: authHeaders() });
  const got: ServerMessage[] = [];
  ws.on('message', d => got.push(parseServerMessage(JSON.parse(String(d)))));
  await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
  close.push(async () => { ws.close(); });
  await until(() => got.some(m => m.type === 'snapshot'));
  let n = 0;
  return {
    got, send: (m: unknown) => ws.send(JSON.stringify(m)),
    async ask(ask: OpenRigUpdateAsk) {
      const requestId = `u${++n}`;
      ws.send(JSON.stringify({ type: 'openrig.update', requestId, ask }));
      let found: ServerMessage | undefined;
      await until(() => (found = got.find(m => m.type === 'openrig.updateState' && m.requestId === requestId)) !== undefined);
      const { type: _t, requestId: _r, ...rest } = found as Extract<ServerMessage, { type: 'openrig.updateState' }>;
      return rest;
    }
  };
}
async function serve(f = fakeUpdater(), over: Partial<Parameters<typeof startServer>[0]> = {}) {
  const srv = await startServer({ store: new Store(), tmux, port: 0, openrig, daemon, openrigUpdates: () => openRigUpdatesOf(f.updater, backups), ...over });
  let up = true;
  const stop = async () => { if (up) { up = false; await srv.close(); } };
  close.push(stop);
  return { ...f, srv, stop, asker: await front(srv.port), other: await front(srv.port) };
}
const told = (got: ServerMessage[]) => got.filter(m => m.type === 'openrig.updateChanged' || m.type === 'openrig.updateState');

describe('#164 the daemon answers for OpenRig’s update', () => {
  it('each ask reaches the updater and is answered with its result and the view', async () => {
    const { asker, calls } = await serve();
    calls.length = 0;
    expect(await asker.ask({ kind: 'read' })).toEqual({ view: VIEW });
    expect(await asker.ask({ kind: 'check' })).toEqual({ view: later });
    expect(await asker.ask({ kind: 'notify', on: false })).toEqual({ result: 'saved', view: VIEW });
    expect(await asker.ask({ kind: 'start', to: '0.8.3', restore: 'none', noKernel: true })).toEqual({ result: 'started', view: VIEW });
    expect(await asker.ask({ kind: 'retryStart' })).toEqual({ result: 'refused', view: VIEW });
    expect(await asker.ask({ kind: 'comeBack' })).toEqual({ result: 'busy', view: VIEW });
    expect(await asker.ask({ kind: 'backup' })).toEqual({ result: 'made', view: VIEW });
    expect(await asker.ask({ kind: 'removeBackup', id: ID })).toEqual({ result: 'kept', view: VIEW });
    expect(calls).toEqual([
      ['check'], ['setNotify', false], ['start', { to: '0.8.3', start: { kind: 'daemon.start', restore: 'none', noKernel: true } }],
      ['retryStart'], ['comeBack'], ['backup'], ['removeBackup', ID]
    ]);
  });

  it('a backup that was not made says why', async () => {
    const { asker } = await serve(fakeUpdater({ backup: async () => ({ ok: false, reason: 'changing' }) }));
    expect(await asker.ask({ kind: 'backup' })).toEqual({ result: 'changing', view: VIEW });
  });

  it('answers the asker only, and a backup’s folder goes to nobody else', async () => {
    const { asker, other } = await serve();
    expect(await asker.ask({ kind: 'folder', id: ID })).toEqual({ folder: FOLDER });
    expect(await asker.ask({ kind: 'folder', id: 'gone' })).toEqual({ result: 'not_found' });
    await new Promise(r => setTimeout(r, 100));
    expect(JSON.stringify(other.got)).not.toContain(FOLDER);
    expect(told(other.got)).toEqual([]);
  });

  it('a failure says nothing of itself; what was done is still told when only the view cannot be read', async () => {
    const boom = async (): Promise<never> => { throw new Error('EACCES /home/someone/.openrig'); };
    const { asker } = await serve(fakeUpdater({ view: boom, retryStart: boom, setNotify: boom }));
    expect(await asker.ask({ kind: 'read' })).toEqual({ error: 'failed' });
    expect(await asker.ask({ kind: 'retryStart' })).toEqual({ error: 'failed' });
    expect(await asker.ask({ kind: 'notify', on: false })).toEqual({ error: 'failed' });
    expect(await asker.ask({ kind: 'start', to: '0.8.3', restore: 'last' })).toEqual({ result: 'started' });
  });

  it('a view read while a change was told is not sent after it: the change is', async () => {
    let release!: () => void;
    const f = fakeUpdater({ view: () => new Promise(r => { release = () => r(VIEW); }) });
    const { asker, tell } = await serve(f);
    const answer = asker.ask({ kind: 'read' });
    await until(() => release !== undefined);
    tell(later);
    release();
    expect(await answer).toEqual({ view: later });
  });

  it('each change goes to every front, and Infrastructure is read again', async () => {
    const forget = vi.fn(), infra = { read: async () => ({ at: 'now', failed: [] }), log: async () => ({ text: '' }), forget } as InfraService;
    const { asker, other, tell } = await serve(undefined, { infra });
    tell(later);
    await until(() => told(asker.got).length > 0 && told(other.got).length > 0);
    expect(told(other.got)).toEqual([{ type: 'openrig.updateChanged', view: later }]);
    expect(forget).toHaveBeenCalledTimes(1);
  });

  it('every front gets OpenRig\'s state again when a run ends, and once more when OpenRig is free', async () => {
    let reads = 0, busy = true;
    const states = { state: async (fresh?: boolean) => { if (fresh) reads++; return { installed: true, version: `read ${reads}`, daemon: { state: 'running' }, kernel: { state: 'ready' }, rigs: [], at: 'now' }; }, peek: () => undefined } as never;
    const { asker, other, tell } = await serve(fakeUpdater({ running: () => busy }), { openrig: states });
    const at = (phase: OpenRigUpdateRun['phase']): OpenRigUpdateView => ({ ...VIEW, run: { from: '0.8.1', to: '0.8.3', startedAt: 1, phase, steps: [] } });
    const got = (f: typeof asker) => f.got.flatMap(m => (m.type === 'openrig.state' ? [m.state?.version] : []));
    tell(at('running')); tell(at('running'));
    await until(() => told(other.got).length === 2);
    expect(got(other)).toEqual([]);
    tell(at('done'));
    await until(() => got(asker).length === 1 && got(other).length === 1);
    tell(at('done'));
    busy = false; tell(at('done'));
    await until(() => got(asker).length === 2 && got(other).length === 2);
    tell(at('done'));
    await until(() => told(other.got).length === 6);
    await new Promise(r => setTimeout(r, 50));
    expect(got(other)).toEqual(['read 1', 'read 2']);
  });

  it('recovers once at start without being waited for, and closes with the server', async () => {
    const f = fakeUpdater();
    const recover = vi.fn(() => new Promise<void>(() => undefined));
    const { stop, calls } = await serve({ ...f, updater: { ...f.updater, recover } });
    expect(recover).toHaveBeenCalledTimes(1);
    expect(calls).toEqual([]);
    await stop();
    expect(calls).toEqual([['close']]);
  });

  it('a recovery that rejects is logged', async () => {
    await serve(fakeUpdater({ recover: async () => { throw new Error('no disk'); } }));
    await until(() => vi.mocked(log).mock.calls.some(([t]) => /openrig: .*no disk/.test(t)));
  });

  it('the snapshot says openrigUpdate, only where there is one', async () => {
    const { asker } = await serve();
    expect(asker.got.find(m => m.type === 'snapshot')).toMatchObject({ daemon: { openrigUpdate: true } });
    const none = await startServer({ store: new Store(), tmux, port: 0, openrig, daemon });
    close.push(() => none.close());
    const c = await front(none.port), snapshot = c.got.find(m => m.type === 'snapshot');
    expect(snapshot?.type === 'snapshot' && snapshot.daemon?.openrigUpdate).toBeUndefined();
    expect(await c.ask({ kind: 'read' })).toEqual({ error: 'failed' });
  });
});

describe('#164 native Windows, where OpenRig does not run', () => {
  /** A server of `platform` with the real updates, over an OpenRig that would be there; what was asked of the machine. */
  async function on(platform: NodeJS.Platform) {
    const dir = mkdtempSync(join(tmpdir(), 'ledge-openrig-native-')), touched: string[] = [];
    const spy = <T extends object>(what: string, answer: () => unknown) => new Proxy({} as T, { get: (_t, name) => async () => { touched.push(`${what}.${String(name)}`); return answer(); } });
    const exclusive = async (): Promise<null> => { touched.push('exclusive'); return null; };
    const updates: OpenRigUpdatesFor = o => createOpenRigUpdates(o, {
      package: spy<OpenRigPackage>('package', () => ({ refused: 'not_installed' })), backups: () => spy<OpenRigBackups>('backups', () => []),
      daemons: async () => { touched.push('daemons'); return []; }, health: async () => [], openrigHome: join(dir, '.openrig'), dir: join(dir, 'openrig'), unitPath: join(dir, 'unit')
    });
    const { asker } = await serve(undefined, { platform, openrigUpdates: updates, openrig: { state: async () => ({ installed: false, daemon: { state: 'unknown' }, kernel: { state: 'unknown' }, rigs: [], at: 'now' }), peek: () => undefined, exclusive } as never });
    const snapshot = asker.got.find(m => m.type === 'snapshot');
    return { asker, touched, dir, offered: snapshot?.type === 'snapshot' && snapshot.daemon?.openrigUpdate };
  }
  const asks: OpenRigUpdateAsk[] = [
    { kind: 'read' }, { kind: 'check' }, { kind: 'start', to: '0.8.3', restore: 'last' }, { kind: 'retryStart' }, { kind: 'comeBack' }, { kind: 'backup' },
    { kind: 'removeBackup', id: ID }, { kind: 'folder', id: ID }, { kind: 'notify', on: true }
  ];

  it('nothing of the update is offered, every ask is refused, and nothing is run, read nor written', async () => {
    expect(asks.map(a => a.kind).sort()).toEqual(OpenRigUpdateAskSchema.options.map(o => o.shape.kind.value).sort());
    const { asker, touched, dir, offered } = await on('win32');
    expect(offered).toBeUndefined();
    for (const ask of asks) expect(await asker.ask(ask), ask.kind).toEqual({ error: 'failed' });
    expect(touched).toEqual([]);
    expect(readdirSync(dir)).toEqual([]);
  });

  it('elsewhere the same daemon offers it and asks npm by itself', async () => {
    const { touched, offered } = await on('linux');
    expect(offered).toBe(true);
    await until(() => touched.includes('package.locate'));
  });
});

describe('#164 the phone', () => {
  it('its gateway refuses the ask', async () => {
    const g = setup();
    g.send('dev1', { type: 'openrig.update', requestId: 'u1', ask: { kind: 'read' } });
    g.send('dev1', { type: 'openrig.update', requestId: 'u2', ask: { kind: 'start', to: '0.8.3', restore: 'last' } });
    await flush();
    expect(g.got('dev1')).toEqual([{ type: 'error', code: 'invalid', request: 'openrig.update' }, { type: 'error', code: 'invalid', request: 'openrig.update' }]);
    expect(g.dispatched).toEqual([]);
  });

  it('its gateway passes no change on', async () => {
    const g = setup();
    g.gw.forward({ type: 'openrig.updateChanged', view: later });
    await flush();
    expect(g.got('dev1')).toEqual([]);
  });
});

describe('#164 one update at a time', () => {
  it('OpenRig’s does not begin while Ledge updates itself', async () => {
    const home = mkdtempSync(join(tmpdir(), 'ledge-openrig-updates-')), exclusive = vi.fn(async () => null);
    const pkg = { locate: async () => ({ refused: 'not_installed' }), latest: async () => null } as unknown as OpenRigPackage;
    let busy = true;
    const updates: OpenRigUpdatesFor = o => createOpenRigUpdates({ ...o, platform: 'linux' }, { package: pkg, openrigHome: join(home, '.openrig'), dir: join(home, 'openrig'), unitPath: join(home, 'unit'), daemons: async () => [], health: async () => [] });
    const { asker } = await serve(undefined, { openrigUpdates: updates, openrig: { state: async () => ({ installed: false, daemon: { state: 'unknown' }, kernel: { state: 'unknown' }, rigs: [], at: 'now' }), peek: () => undefined, exclusive } as never, updater: { running: () => busy } as never });
    expect(await asker.ask({ kind: 'start', to: '0.8.3', restore: 'last' })).toMatchObject({ result: 'busy' });
    expect(exclusive).not.toHaveBeenCalled();
    busy = false;
    await asker.ask({ kind: 'start', to: '0.8.3', restore: 'last' });
    expect(exclusive).toHaveBeenCalledTimes(1);
  });

  it('Ledge’s does not begin while OpenRig is updated: update and restart are refused, busy', async () => {
    process.env.LEDGE_HOME = mkdtempSync(join(tmpdir(), 'ledge-'));
    const f = fakeUpdater({ running: () => true });
    const d = await startDaemon({ port: 0, tmux, openrigUpdates: () => openRigUpdatesOf(f.updater, backups) });
    close.push(() => d.stop());
    const c = await front(d.port);
    c.send({ type: 'update.daemon', version: '99.0.0' });
    await until(() => c.got.some(m => m.type === 'update.failed'));
    expect(c.got.find(m => m.type === 'update.failed')).toMatchObject({ version: '99.0.0', reason: 'busy' });
    expect(f.calls).toContainEqual(['recover']);
  });

  it('the daemon the CLI starts has the real one', async () => {
    const started = vi.fn(async () => ({ port: 0, stop: async () => undefined }));
    vi.doMock('../src/daemon/index.js', () => ({ startDaemon: started }));
    try {
      vi.resetModules();
      (await import('../src/cli/main.js')).runCli(['daemon']);
      await until(() => started.mock.calls.length > 0);
      const real = await import('../src/daemon/openrigUpdates.js');
      expect(started).toHaveBeenCalledWith({ exitOnStop: true, openrigUpdates: real.createOpenRigUpdates });
    } finally { vi.doUnmock('../src/daemon/index.js'); }
  });
});

it('nothing of these tests is where the real OpenRig’s update would be', () => { expect(existsSync(join(process.env.HOME!, '.openrig'))).toBe(false); });
