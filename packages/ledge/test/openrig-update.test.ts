import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { appendFile, mkdir, mkdtemp, readdir, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { OpenRigUpdateRunSchema, OpenRigUpdateViewSchema, type OpenRigUpdateRun, type OpenRigUpdateView } from '@ledge/protocol';
import { CHECK_EVERY_MS, createOpenRigUpdater, MIN_FREE_BYTES, START_WAIT_MS, type OpenRigUpdater } from '../src/daemon/openrigUpdate.js';
import type { OpenRigInstall, OpenRigPackage } from '../src/daemon/openrigPackage.js';
import { createOpenRigBackups, type MoveJournal, type OpenRigBackups } from '../src/daemon/openrigBackups.js';
import type { HeldAct } from '../src/daemon/openrig.js';
import { OPENRIG_UNIT, updatingCondition } from '../src/daemon/openrigService.js';
import { linuxOnlySuite } from './platform.js';

// #164: OpenRig's update on a made-up machine: its package, its database and its process are values; only Ledge's files are real.

const FROM = '0.8.1', TO = '0.8.3', PKG = '/n/lib/node_modules/@openrig/cli', HOME = '/h/.openrig', ID = 'ledge-20261222-100000', DB = `${HOME}/openrig.sqlite`;
const AT: OpenRigInstall = { version: FROM, packageDir: PKG, prefix: '/n', node: '/n/bin/node', npm: '/n/bin/npm' };
const START = { kind: 'daemon.start', restore: 'last', noKernel: true } as const;
type Proc = { pid: string; version: string; script: string; home?: string; started: string };
type Told = NonNullable<OpenRigUpdateView['run']>;

let dir: string;
let open: OpenRigUpdater[] = [];
beforeEach(async () => { dir = join(await mkdtemp(join(tmpdir(), 'ledge-openrig-update-')), 'openrig'); });
afterEach(async () => { for (const u of open) u.close(); open = []; await rm(join(dir, '..'), { recursive: true, force: true, maxRetries: 3 }); });

const file = async (name: string) => JSON.parse(await readFile(join(dir, name), 'utf8')) as Record<string, unknown>;
const journal = async () => await file('update.json') as unknown as OpenRigUpdateRun;
const marker = () => existsSync(join(dir, 'updating'));
const never = () => new Promise<never>(() => undefined);

/** A machine: what is on its disk, what runs, and what each call to it does. Ledge's death is a call that never comes back. */
function machine() {
  const s = {
    calls: [] as string[], time: 1_000_000, pid: 100,
    /** The package: a version, or `half`. */ disk: FROM as string, previous: null as string | null,
    /** The version whose schema the database has; null: it is not there. */ db: FROM as string | null, saved: null as string | null, /** Counts what OpenRig writes. */ writes: 0,
    living: [] as Proc[],
    /** The versions that never answer. */ broken: new Set<string>(), /** The process outlives a stop and a SIGTERM. */ sticky: false, /** And a SIGKILL. */ immortal: false, /** `/healthz` says nothing. */ silent: false, /** How many start commands fail although OpenRig runs. */ late: 0,
    /** What a call answers instead of having its effect. */ fail: {} as Record<string, unknown>,
    free: MIN_FREE_BYTES * 2, latest: TO as string | null, refused: null as Record<string, unknown> | null, dbPath: DB as string | null, npmAlive: false,
    /** How many `on` are at work: time waits for them, or a slow disk would count as minutes. */ busy: 0,
    /** Runs at each call, before its effect. */ on: undefined as undefined | ((name: string) => void | Promise<void>),
    /** The place where Ledge dies, counted from `count`. */ dieAt: Infinity, count: 0, dead: undefined as undefined | (() => void),
    /** What must never happen. */ harm: [] as string[]
  };
  const proc = (version: string): Proc => ({ pid: String(++s.pid), version, script: `${PKG}/daemon/dist/index.js`, home: HOME, started: String(s.pid) });
  const boot = (version = s.disk): void => {
    if (version === 'half') { s.harm.push('started on half a package'); return; }
    if (s.db === null) s.harm.push('started without a database');
    if (version === FROM && s.db === TO) s.harm.push('old version on a converted database');
    if (version === TO) s.db = TO;
    s.writes++;
    if (!s.broken.has(version)) s.living = [proc(version)];
  };
  const place = async (): Promise<void> => { if (++s.count >= s.dieAt) { s.dead?.(); await never(); } };
  const at = async (name: string, log = true): Promise<void> => { if (log) s.calls.push(name); s.busy++; try { await s.on?.(name); } finally { s.busy--; } await place(); };
  const m = Object.assign(s, { proc, boot, place, at });
  /** Ledge can die on both sides of each effect. */
  const call = async <T>(name: string, effect: () => T | Promise<T>): Promise<T> => {
    await m.at(name);
    if (name in m.fail) return m.fail[name] as T;
    const r = await effect();
    await m.place();
    return r;
  };
  const pkg: OpenRigPackage = {
    locate: async () => (m.refused ?? (m.disk === 'half' ? { refused: 'not_installed' } : { ...AT, version: m.disk })) as Awaited<ReturnType<OpenRigPackage['locate']>>,
    latest: async () => { m.calls.push('latest'); return m.latest; },
    prepare: (_at, v, d) => call('prepare', async () => { await mkdir(join(d, 'previous'), { recursive: true }); m.previous = m.disk; return { ok: true, output: `added ${v}` }; }),
    install: (_at, v) => call('install', async () => { m.disk = 'half'; await m.at('npm', false); m.disk = v; return { ok: true }; }),
    putBack: () => call('putBack', () => { if (m.living.length) m.harm.push('package replaced under a living OpenRig'); m.disk = m.previous!; return { ok: true }; }),
    endScope: async () => { m.calls.push('endScope'); if (m.npmAlive) throw new Error('npm is still alive'); }
  };
  const backups = (): OpenRigBackups => ({
    databasePath: async () => m.dbPath,
    list: async () => (m.saved ? [{ id: ID, at: 1, bytes: 10, by: 'ledge', deletable: true }] : []),
    make: o => call('backup', () => { if (o.db !== undefined) m.calls.push(`db ${o.db}`); m.saved = m.db; return { ok: true, id: ID }; }),
    restore: (_id, j: MoveJournal) => call('restore', async () => {
      if (m.living.length) m.harm.push('database replaced under a living OpenRig');
      if (!(await j.read()).length) await j.plan([{ from: 'live', to: 'aside' }, { from: 'saved', to: 'live' }]);
      m.db = null; await m.at('moved', false); m.db = m.saved;
      return { ok: true };
    }),
    remove: async () => 'removed', folder: async () => null, freeBytes: async () => m.free
  });
  let held = false;
  const act: HeldAct = action => action.kind === 'daemon.stop'
    ? call('stop', () => { if (!m.sticky) m.living = []; return { ok: true, commands: [] }; })
    : call('start', () => { m.calls.push(`${action.restore}/${action.noKernel}`); if (!m.living.length) m.boot(); return m.late-- > 0 ? { ok: false, commands: [], error: 'Studio is late' } : { ok: true, commands: [] }; });
  const signal = (p: { pid: string }, sig: string) => call(sig, () => { if (!m.immortal && (sig === 'SIGKILL' || !m.sticky)) m.living = m.living.filter(x => x.pid !== p.pid); return true; });
  const exclusive = async <T>(work: (a: HeldAct) => Promise<T>): Promise<T | null> => {
    if (held) return null;
    held = true;
    try { return await work(act); } finally { held = false; }
  };
  return Object.assign(m, {
    exclusive, hold: (on: boolean) => { held = on; }, pkg, backups,
    updater(over: Partial<Parameters<typeof createOpenRigUpdater>[0]> = {}): OpenRigUpdater {
      const u = createOpenRigUpdater({
        openrig: { exclusive }, package: pkg, backups, dir, openrigHome: HOME, unitPath: join(dir, 'no-unit'),
        daemons: async () => { await m.at('daemons', false); return m.living; },
        health: async () => { await m.at('health', false); return m.silent ? [] : m.living.map(p => ({ pid: Number(p.pid), version: p.version })); },
        signal, dataMark: async () => (m.db === null ? null : `${m.db} ${m.writes}`), free: async () => m.free, now: () => m.time, sleep: async ms => { m.time += ms; do await new Promise(r => setImmediate(r)); while (m.busy); }, watchMs: 5, ...over
      });
      open.push(u);
      return u;
    }
  });
}
type Machine = ReturnType<typeof machine>;

const idle = (u: OpenRigUpdater) => vi.waitFor(() => { if (u.running()) throw new Error('still running'); }, { timeout: 4000, interval: 2 });
const runOf = async (u: OpenRigUpdater) => (await u.view()).run!;
const begin = (u: OpenRigUpdater) => u.start({ to: TO, start: START });
const go = async (u: OpenRigUpdater) => { expect(await begin(u)).toBe('started'); await idle(u); return runOf(u); };
const running = () => { const m = machine(); m.boot(); return m; };
const steps = (r: Told) => r.steps.map(s => `${s.id}:${s.state}`).join(' ');
const count = (m: Machine, name: string) => m.calls.filter(c => c === name).length;
const worked = (m: Machine) => m.calls.filter(c => c !== 'latest');
/** What must hold once Ledge has said its last word. */
function sound(m: Machine): void { expect(m.harm).toEqual([]); expect(marker()).toBe(false); }
/** An update whose new version does not answer. */
async function startFailed(): Promise<{ m: Machine; u: OpenRigUpdater }> {
  const m = running(); m.broken.add(TO);
  const u = m.updater();
  expect((await go(u)).phase).toBe('start_failed');
  m.calls.length = 0;
  return { m, u };
}

linuxOnlySuite('linux-flow')('OpenRig\'s update', () => {
  describe('that works', () => {
    it('goes prepare, stop, backup, install, start; each step is in the file as running before its work begins', async () => {
      const m = running(), seen: string[] = [];
      m.on = async name => {
        if (!['prepare', 'stop', 'backup', 'install', 'start'].includes(name)) return;
        seen.push(`${(await journal()).steps.find(s => s.state === 'running')?.id} ${marker()}`);
      };
      const run = await go(m.updater());
      expect(m.calls).toEqual(['prepare', 'stop', 'backup', `db ${DB}`, 'install', 'start', 'last/true']);
      expect(seen).toEqual(['prepare false', 'stop true', 'backup true', 'install true', 'start false']);
      expect(run).toMatchObject({ from: FROM, to: TO, phase: 'done', backupId: ID, output: `added ${TO}` });
      expect(run.dataReturned).toBeUndefined();
      expect(run.reason).toBeUndefined();
      expect(steps(run)).toBe('prepare:done stop:done backup:done install:done start:done');
      expect(await journal()).toMatchObject({ phase: 'done' });
      sound(m);
    });
    it('keeps the whole install and the database\'s path in the file before the stop: a stop and a killed npm take both away', async () => {
      const m = running();
      m.on = async name => { if (name === 'stop') { expect(await file('update.json')).toMatchObject({ at: AT, db: DB }); m.dbPath = null; } };
      expect((await go(m.updater())).phase).toBe('done');
      expect(m.calls).toContain(`db ${DB}`);
    });
    it('is not proven by the old version, nor by the former process', async () => {
      const old = running(); old.on = name => { if (name === 'start') old.disk = FROM; };
      expect((await go(old.updater({ watchMs: 1e6 }))).phase).toBe('start_failed');
      await rm(dir, { recursive: true });
      const same = running(), pid = Number(same.living[0]!.pid); same.on = name => { if (name === 'start') same.pid = pid - 1; };
      expect((await go(same.updater())).phase).toBe('start_failed');
    });
    it('an OpenRig that was stopped is updated, then started', async () => {
      const m = machine();
      expect((await go(m.updater())).phase).toBe('done');
      expect(m.calls).not.toContain('stop');
      expect(m.living[0]!.version).toBe(TO);
    });
    it('whose start command fails although the version answers: the rigs are asked for once more, then said to be missing, if they were wanted', async () => {
      const m = running(); m.late = 2;
      const u = m.updater();
      expect(await go(u)).toMatchObject({ phase: 'done', rigsNotBack: true });
      expect(await journal()).toMatchObject({ phase: 'done', rigsNotBack: true });
      expect(count(m, 'start')).toBe(2);
      expect(OpenRigUpdateViewSchema.parse(await u.view()).run!.rigsNotBack).toBe(true);
      await rm(dir, { recursive: true });
      const once = running(); once.late = 1;
      expect((await go(once.updater())).rigsNotBack).toBeUndefined();
      expect(count(once, 'start')).toBe(2);
      await rm(dir, { recursive: true });
      const none = running(); none.late = 2;
      const v = none.updater();
      await v.start({ to: TO, start: { ...START, restore: 'none' } }); await idle(v);
      expect((await runOf(v)).phase).toBe('done');
      expect((await runOf(v)).rigsNotBack).toBeUndefined();
      expect(count(none, 'start')).toBe(1);
    });
    it('the old version started again says it too, and so does a version that answers too late', async () => {
      const m = running(); m.late = 2; m.fail.install = { ok: false, detail: 'E404' };
      expect(await go(m.updater())).toMatchObject({ phase: 'failed', reason: 'install_failed', rigsNotBack: true });
      await rm(dir, { recursive: true });
      const slow = running(); slow.late = 1; slow.on = name => { if (name === 'start') slow.silent = true; };
      const u = slow.updater();
      expect((await go(u)).phase).toBe('start_failed');
      slow.silent = false;
      await vi.waitFor(async () => expect(await runOf(u)).toMatchObject({ phase: 'done', rigsNotBack: true }));
    });
    it('tells each step, in a shape the wire accepts', async () => {
      const m = running(), u = m.updater(), told: string[] = [];
      u.onChange(v => { OpenRigUpdateViewSchema.parse(v); told.push(v.run!.phase); });
      await go(u);
      await vi.waitFor(() => expect(told.at(-1)).toBe('done'));
      expect(told).toContain('running');
    });
    it('knows the running version by its /healthz, on the port of its record', async () => {
      const m = running(), pid = Number(m.living[0]!.pid);
      const server = createServer((req, res) => res.end(req.url === '/healthz' ? JSON.stringify({ status: 'ok', semver: FROM, pid }) : ''));
      await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
      const openrigHome = join(dir, 'home'); await mkdir(openrigHome, { recursive: true });
      await writeFile(join(openrigHome, 'daemon.json'), JSON.stringify({ port: (server.address() as AddressInfo).port }));
      expect((await m.updater({ health: undefined, openrigHome }).view()).running).toBe(FROM);
      server.close();
    });
    it('leaves another OpenRig, with its own home and package, out of it', async () => {
      const m = running(), other = { pid: '9', version: '0.7.0', script: '/x/daemon/dist/index.js', home: '/x' };
      const u = m.updater({ daemons: async () => [...m.living, other], health: async () => [{ pid: 9, version: TO }, ...m.living.map(p => ({ pid: Number(p.pid), version: p.version }))] });
      expect((await u.view()).running).toBe(FROM);
      expect((await go(u)).phase).toBe('done');
    });
  });

  describe('that fails', () => {
    it('to prepare: OpenRig was never stopped', async () => {
      const m = running(); m.fail.prepare = { ok: false, detail: 'ENOTFOUND', output: 'npm error' };
      const run = await go(m.updater());
      expect(run).toMatchObject({ phase: 'failed', reason: 'prepare_failed', output: 'npm error' });
      expect(run.steps[0]).toMatchObject({ state: 'failed', detail: 'ENOTFOUND' });
      expect(m.calls).toEqual(['prepare']);
      sound(m);
    });
    it('to be allowed: nothing is done, and the view says why', async () => {
      const refused = async (m: Machine, reason: string, over = {}) => {
        const u = m.updater(over);
        expect(await begin(u)).toBe('refused');
        expect(u.running()).toBe(false);
        expect(m.calls).toEqual([]);
        expect(existsSync(join(dir, 'update.json'))).toBe(false);
        const view = await u.view();
        expect(view.refused).toBe(reason);
        return view;
      };
      const full = running(); full.free = MIN_FREE_BYTES - 1; await refused(full, 'no_space');
      const pnpm = running(); pnpm.refused = { refused: 'not_npm', version: FROM, command: 'pnpm add -g x' };
      expect(await refused(pnpm, 'not_npm')).toMatchObject({ installed: FROM, command: 'pnpm add -g x' });
      const root = running(); root.refused = { refused: 'not_writable', version: FROM }; await refused(root, 'not_writable');
      const other = running(); other.living[0]!.script = '/other/lib/node_modules/@openrig/cli/daemon/dist/index.js'; await refused(other, 'other_install');
      const none = running(); none.dbPath = null; await refused(none, 'no_database');
    });
    it('a unit that systemd would start in the middle: refused, with the command that brings it up to date', async () => {
      await mkdir(dir, { recursive: true });
      const unitPath = join(dir, OPENRIG_UNIT);
      await writeFile(unitPath, '[Unit]\nDescription=x\n');
      const u = running().updater({ unitPath });
      expect(await begin(u)).toBe('refused');
      expect(await u.view()).toMatchObject({ refused: 'unit_outdated', command: 'ledge setup' });
      await writeFile(unitPath, `[Unit]\n${updatingCondition(join(dir, 'updating'))}\n`);
      expect(await begin(u)).toBe('started');
      await idle(u);
    });
    it('for a version that is not newer: refused', async () => {
      for (const to of [FROM, '0.8.0', '0.9.0-rc.1', '--x']) expect(await running().updater().start({ to, start: START })).toBe('refused');
    });
    it('because the database\'s path is lost before the stop: OpenRig is left alone', async () => {
      const m = running(); m.on = name => { if (name === 'prepare') m.dbPath = null; };
      expect(await go(m.updater())).toMatchObject({ phase: 'failed', reason: 'no_database' });
      expect(m.calls).toEqual(['prepare']);
      sound(m);
    });
    it('to stop: nothing is copied, OpenRig is started again', async () => {
      const m = running(); m.sticky = true;
      expect(await go(m.updater())).toMatchObject({ phase: 'failed', reason: 'not_stopped', detail: `pid ${m.living[0]!.pid}` });
      expect(m.calls).toEqual(['prepare', 'stop', 'start', 'last/true']);
      sound(m);
    });
    it('to stop in time: a process that ends late is started again', async () => {
      const m = running(); m.sticky = true;
      let since = 0;
      m.on = name => { if (name === 'start' && !since) { since = m.time; m.silent = true; } if (since && m.time > since + 5000 && m.silent) { m.living = []; m.silent = false; m.sticky = false; } };
      expect((await go(m.updater())).phase).toBe('failed');
      expect(count(m, 'start')).toBe(2);
      expect(m.living).toHaveLength(1);
    });
    it.each(['not_whole', 'changing', 'no_space'])('to save (%s): nothing is installed, OpenRig is started again', async reason => {
      const m = running(); m.fail.backup = { ok: false, reason };
      const run = await go(m.updater());
      expect(run).toMatchObject({ phase: 'failed', reason: 'backup_failed' });
      expect(run.steps[2]).toMatchObject({ state: 'failed', detail: reason });
      expect(m.calls).toEqual(['prepare', 'stop', 'backup', 'start', 'last/true']);
      expect(m.living[0]!.version).toBe(FROM);
      sound(m);
    });
    it('to install: npm is ended, the old package goes back, OpenRig is started again', async () => {
      const m = running(); m.fail.install = { ok: false, detail: 'EACCES' };
      expect(await go(m.updater())).toMatchObject({ phase: 'failed', reason: 'install_failed' });
      expect(m.calls.slice(-5)).toEqual(['install', 'endScope', 'putBack', 'start', 'last/true']);
      expect(m.living[0]!.version).toBe(FROM);
      sound(m);
    });
    it('beside an npm that cannot be ended: nothing is moved nor started, it is said, and tried again later', async () => {
      const m = running(); m.fail.install = { ok: false, detail: 'x' }; m.npmAlive = true;
      const u = m.updater({ watchMs: 1e6 });
      expect(await go(u)).toMatchObject({ phase: 'stuck', reason: 'npm_running' });
      expect(m.calls).not.toContain('putBack');
      expect(m.calls).not.toContain('start');
      expect(marker()).toBe(true);
      expect(await begin(u)).toBe('refused');
      u.close();
      const still = m.updater({ watchMs: 1e6 }); await still.recover();
      expect(await runOf(still)).toMatchObject({ phase: 'stuck', reason: 'npm_running' });
      still.close(); m.npmAlive = false;
      const next = m.updater(); await next.recover();
      expect(await runOf(next)).toMatchObject({ phase: 'failed', reason: 'install_failed' });
      expect(m.living[0]!.version).toBe(FROM);
      sound(m);
    });
    it('beside an npm that ends by itself a little later: finished without a restart of Ledge', async () => {
      const m = running(); m.fail.install = { ok: false, detail: 'x' }; m.npmAlive = true;
      const u = m.updater(); await go(u); m.npmAlive = false;
      await vi.waitFor(async () => expect((await runOf(u)).phase).toBe('failed'));
      expect(m.living[0]!.version).toBe(FROM);
      sound(m);
    });
    it('to put the old package back: stuck, with the command that repairs it', async () => {
      const m = running(); m.fail.install = { ok: false, detail: 'x' }; m.fail.putBack = { ok: false, detail: 'ENOSPC' };
      m.on = name => { if (name === 'install') m.disk = 'half'; };
      const u = m.updater();
      expect(await go(u)).toMatchObject({ phase: 'stuck', reason: 'put_back_failed' });
      expect((await u.view()).command).toContain(`@openrig/cli@${FROM}`);
      expect(m.calls).not.toContain('start');
      sound(m);
    });
    it('to put the old package back, the new one in place: once it has run, the old one is never proposed; once it answers, it is a success', async () => {
      const m = running(); m.fail.install = { ok: false, detail: 'x' }; m.fail.putBack = { ok: false, detail: 'ENOSPC: no space left' };
      m.on = name => { if (name === 'install') m.disk = TO; };
      const u = m.updater();
      expect(await go(u)).toMatchObject({ phase: 'stuck', reason: 'put_back_failed', detail: 'no_space', allowed: [] });
      expect((await u.view()).command).toContain(`@openrig/cli@${FROM}`);
      m.silent = true; m.boot();
      expect((await u.view()).command).toContain(`@openrig/cli@${TO}`);
      await vi.waitFor(async () => expect(await file('update.json')).toMatchObject({ opened: true }));
      m.living = [];
      expect((await u.view()).command).toContain(`@openrig/cli@${TO}`);
      m.silent = false; m.boot();
      await vi.waitFor(async () => expect((await runOf(u)).phase).toBe('done'));
      expect((await u.view()).command).toBeUndefined();
    });
    it('before the start leaves an OpenRig that was stopped as it was', async () => {
      const m = machine(); m.fail.install = { ok: false, detail: 'x' };
      expect((await go(m.updater())).phase).toBe('failed');
      expect(m.disk).toBe(FROM);
      expect(m.calls).not.toContain('start');
      sound(m);
    });
    it('and the old version does not start either: stuck, one attempt; said over once it answers', async () => {
      const m = running(); m.fail.install = { ok: false, detail: 'x' }; m.broken.add(FROM);
      const u = m.updater();
      expect((await go(u)).phase).toBe('stuck');
      expect(count(m, 'start')).toBe(1);
      sound(m);
      m.broken.clear(); m.boot();
      await vi.waitFor(async () => expect((await runOf(u)).phase).toBe('failed'));
    });
    it('to say so, but the old package is in place (the kept copy was moved in): it counts, and OpenRig is started', async () => {
      const m = running(); m.fail.install = { ok: false, detail: 'x' }; m.fail.putBack = { ok: false, detail: 'no package kept' };
      expect(await go(m.updater())).toMatchObject({ phase: 'failed', reason: 'install_failed' });
      expect(m.living[0]!.version).toBe(FROM);
      sound(m);
    });
    it('to end npm past its limit: the install rejects, nothing is moved nor started until npm is gone', async () => {
      const m = running(), u = m.updater({ watchMs: 1e6, package: { ...m.pkg, install: async () => { m.disk = 'half'; throw new Error('still running'); } } });
      expect(await go(u)).toMatchObject({ phase: 'stuck', reason: 'npm_running', detail: 'still running' });
      expect(m.calls.slice(-2)).toEqual(['backup', `db ${DB}`]);
      expect(marker()).toBe(true);
      u.close();
      const next = m.updater(); await next.recover();
      expect(await runOf(next)).toMatchObject({ phase: 'failed', reason: 'install_failed' });
      expect(m.living[0]!.version).toBe(FROM);
      sound(m);
    });
    it('beyond what is expected: said, not left as if it went on', async () => {
      const m = running(); m.fail.install = { ok: false, detail: 'x' };
      const u = m.updater({ package: { ...m.pkg, putBack: async () => { throw new Error('EIO'); } } });
      expect(await go(u)).toMatchObject({ phase: 'stuck', reason: 'failed', detail: 'EIO' });
      expect(marker()).toBe(false);
    });
    it('to begin, because Ledge\'s file cannot be written: said why, nothing is done', async () => {
      const m = running(), u = m.updater(); await u.view();
      await mkdir(join(dir, 'update.json'), { recursive: true });
      expect(await begin(u)).toBe('failed');
      await rm(join(dir, 'update.json'), { recursive: true });
      await rm(join(dir, 'update.json.tmp'), { force: true }); await symlink('/dev/full', join(dir, 'update.json.tmp'));
      expect(await begin(u)).toBe('no_space');
      expect(m.calls).toEqual([]);
      expect((await u.view()).run).toBeUndefined();
      expect(u.running()).toBe(false);
    });
    it('because Ledge\'s file cannot be written: OpenRig is started again', async () => {
      const m = running();
      m.on = async name => { if (name === 'backup') { await rm(join(dir, 'update.json')); await mkdir(join(dir, 'update.json')); } };
      expect(await go(m.updater())).toMatchObject({ phase: 'failed' });
      expect(m.living[0]!.version).toBe(FROM);
      expect(m.calls).not.toContain('install');
      sound(m);
    });
  });

  describe('whose new version does not answer', () => {
    it('waits 240 s, then leaves the process alone; a late answer is a success', async () => {
      const m = running(); m.on = name => { if (name === 'start') m.silent = true; };
      const u = m.updater(), from = m.time;
      expect(await go(u)).toMatchObject({ phase: 'start_failed', reason: 'no_answer' });
      expect(m.time - from).toBeGreaterThanOrEqual(START_WAIT_MS);
      expect(m.living).toHaveLength(1);
      expect(count(m, 'stop')).toBe(1);
      expect(await begin(u)).toBe('refused');
      m.silent = false;
      await vi.waitFor(async () => expect((await runOf(u)).phase).toBe('done'));
      expect((await runOf(u)).reason).toBeUndefined();
      expect(steps(await runOf(u))).toContain('start:done');
      expect(await u.comeBack()).toBe('refused');
      sound(m);
    });
    it('and whose process is gone: said at once, not after 240 s of waiting for nobody', async () => {
      const m = running(); m.broken.add(TO);
      const u = m.updater(), from = m.time;
      expect(await go(u)).toMatchObject({ phase: 'start_failed', reason: 'no_answer', allowed: ['retryStart', 'comeBack'] });
      expect(m.time - from).toBeLessThan(START_WAIT_MS / 4);
      sound(m);
    });
    it('a second start does not show the first one\'s duration while it runs', async () => {
      const { m, u } = await startFailed(), seen: unknown[] = [];
      expect((await runOf(u)).steps.at(-1)!.ms).toBeGreaterThan(0);
      m.broken.clear();
      m.on = async name => { if (name === 'start') seen.push((await runOf(u)).steps.at(-1)); };
      await u.retryStart(); await idle(u);
      expect(seen).toEqual([{ id: 'start', state: 'running' }]);
    });
    it('can be started again', async () => {
      const { m, u } = await startFailed();
      m.broken.clear();
      expect(await u.retryStart()).toBe('started');
      await idle(u);
      expect((await runOf(u)).phase).toBe('done');
      expect(m.calls).toEqual(['start', 'last/true']);
      expect(await u.retryStart()).toBe('refused');
      sound(m);
    });
    it('comes back: no process, the data, the package, the start', async () => {
      const m = running(); m.on = name => { if (name === 'start') m.silent = true; };
      const u = m.updater(); await go(u);
      m.calls.length = 0;
      const marked: string[] = [];
      m.on = name => { if (['restore', 'putBack', 'start'].includes(name)) marked.push(`${name} ${marker()}`); if (name === 'start') m.silent = false; };
      expect(await u.comeBack()).toBe('started');
      expect(u.running()).toBe(true);
      await idle(u);
      expect(m.calls).toEqual(['stop', 'restore', 'endScope', 'putBack', 'start', 'last/true']);
      expect(marked).toEqual(['restore true', 'putBack true', 'start false']);
      expect((await runOf(u)).phase).toBe('returned');
      expect(m.living[0]!.version).toBe(FROM);
      sound(m);
    });
    it('clears the return\'s journal before the package goes back: a finished return is never run again', async () => {
      const { m, u } = await startFailed();
      m.on = async name => { if (name === 'putBack') expect(await file('update.json')).toMatchObject({ moves: [], restored: true }); };
      await u.comeBack(); await idle(u);
      expect((await runOf(u)).phase).toBe('returned');
    });
    it('comes back only from there', async () => {
      const u = running().updater();
      expect(await u.comeBack()).toBe('refused');
      await go(u);
      expect(await u.comeBack()).toBe('refused');
    });
    it('comes back to a version that does not start: stuck, no further attempt', async () => {
      const { m, u } = await startFailed();
      m.broken.add(FROM);
      await u.comeBack(); await idle(u);
      expect((await runOf(u)).phase).toBe('stuck');
      expect(count(m, 'start')).toBe(1);
      expect(await u.comeBack()).toBe('refused');
      sound(m);
    });
    it.each([[FROM, 'returned', undefined], [TO, 'done', undefined], ['0.8.2', 'failed', 'changed_by_hand']] as const)('a stuck return, then %s started by hand: %s', async (version, phase, reason) => {
      const { m, u } = await startFailed();
      m.broken.add(FROM);
      await u.comeBack(); await idle(u);
      m.broken.clear(); m.disk = version; m.boot();
      await vi.waitFor(async () => expect((await runOf(u)).phase).toBe(phase));
      expect((await runOf(u)).reason).toBe(reason);
    });
    it('does not come back over a living process', async () => {
      const m = running(); m.on = name => { if (name === 'start') { m.silent = true; m.sticky = m.immortal = true; } };
      const u = m.updater(); await go(u);
      for (const ask of [() => u.comeBack(), () => u.retryStart()]) {
        m.calls.length = 0;
        await ask(); await idle(u);
        expect(m.calls).toEqual(['stop', 'SIGTERM', 'SIGKILL']);
        expect(await runOf(u)).toMatchObject({ phase: 'start_failed', reason: 'not_stopped', detail: `pid ${m.living[0]!.pid}`, allowed: ['retryStart', 'comeBack'] });
        sound(m);
      }
    });
    it('a start that hangs, which the unit\'s stop does not end: its process is ended, then the return, or another start, is made', async () => {
      for (const [ask, phase, version] of [['comeBack', 'returned', FROM], ['retryStart', 'done', TO]] as const) {
        await rm(dir, { recursive: true, force: true, maxRetries: 3 });
        const m = running(); m.on = name => { if (name === 'start') m.silent = m.sticky = true; };
        const u = m.updater({ watchMs: 1e6 }); await go(u);
        m.on = name => { if (name === 'start') m.silent = false; };
        m.calls.length = 0;
        expect(await u[ask]()).toBe('started'); await idle(u);
        expect(m.calls.slice(0, 3)).toEqual(['stop', 'SIGTERM', 'SIGKILL']);
        expect(await runOf(u)).toMatchObject({ phase, allowed: [] });
        expect(m.living.map(p => p.version)).toEqual([version]);
        sound(m);
      }
    });
    it('a process whose home cannot be read is never signalled: said, with its pid', async () => {
      const m = running(); m.on = name => { if (name === 'start') m.silent = m.sticky = true; };
      const u = m.updater({ watchMs: 1e6 }); await go(u);
      delete m.living[0]!.home; m.calls.length = 0;
      await u.comeBack(); await idle(u);
      expect(m.calls).toEqual(['stop']);
      expect(await runOf(u)).toMatchObject({ reason: 'not_stopped', detail: `pid ${m.living[0]!.pid}` });
    });
    it('that answers at last just before the yes: no return, it is a success', async () => {
      const m = running(); m.on = name => { if (name === 'start') m.silent = true; };
      const u = m.updater({ watchMs: 1e6 }); await go(u);
      m.silent = false; m.calls.length = 0;
      expect((await runOf(u)).allowed).toEqual([]);
      expect(await u.comeBack()).toBe('refused');
      expect(m.calls).toEqual([]);
      expect((await runOf(u)).phase).toBe('done');
    });
    it('a return that moved nothing and one that is half made are told apart, each with what may be asked and its cause', async () => {
      for (const half of [false, true]) {
        await rm(dir, { recursive: true, force: true, maxRetries: 3 });
        const { m, u } = await startFailed(); u.close();
        const a = m.updater({ watchMs: 1e6, backups: () => ({ ...m.backups(), restore: async (_id, j) => { if (half && !(await j.read()).length) await j.plan([{ from: 'a', to: 'b' }]); m.free = 5; return { ok: false, reason: 'failed' }; } }) });
        await a.comeBack(); await idle(a);
        const run = await runOf(a);
        expect(run).toMatchObject({ phase: 'start_failed', reason: 'return_failed', detail: 'no_space', allowed: half ? ['comeBack'] : ['retryStart', 'comeBack'] });
        expect(run.halfReturned).toBe(half ? true : undefined);
        expect(marker()).toBe(half);
        expect(await a.retryStart()).toBe(half ? 'refused' : 'started'); await idle(a);
      }
    });
    it('a half made return whose backup is gone names it, and where the data are kept; a finished one says that they went back', async () => {
      const { m, u } = await startFailed(); u.close();
      let gone = true;
      const a = m.updater({ watchMs: 1e6, backups: () => ({ ...m.backups(), restore: async (_id, j) => {
        await j.plan([{ from: '/h/db', to: '/h/backups/ledge-aside-20261222-110000/other-1/openrig.sqlite' }, { from: '/h/backups/x.restoring/openrig.sqlite', to: '/h/db' }]);
        if (gone) return { ok: false, reason: 'not_found' };
        m.db = FROM; return { ok: true };
      } }) });
      await a.comeBack(); await idle(a);
      const half = await runOf(a);
      expect(half).toMatchObject({ halfReturned: true, detail: 'not_found', kept: { backup: ID, aside: 'ledge-aside-20261222-110000' } });
      expect(half.dataReturned).toBeUndefined();
      gone = false;
      await a.comeBack(); await idle(a);
      const done = await runOf(a);
      expect(done).toMatchObject({ phase: 'returned', dataReturned: { aside: 'ledge-aside-20261222-110000' } });
      expect(done.kept).toBeUndefined();
    });
    it('moves that could not be written down are not taken for made', async () => {
      const { m, u } = await startFailed(); u.close();
      const seen: number[] = [];
      const a = m.updater({ watchMs: 1e6, backups: () => ({ ...m.backups(), restore: async (_id, j) => {
        seen.push((await j.read()).length);
        if (seen.length === 1) { await rm(join(dir, 'update.json')); await mkdir(join(dir, 'update.json')); }
        try { await j.plan([{ from: 'a', to: 'b' }]); } catch { seen.push((await j.read()).length); return { ok: false, reason: 'failed' }; }
        return { ok: true };
      } }) });
      await a.comeBack(); await idle(a);
      expect(seen).toEqual([0, 0]);
      expect((await runOf(a)).halfReturned).toBeUndefined();
    });
    it('a return cut in half is made again, and nothing starts OpenRig meanwhile', async () => {
      const { m, u } = await startFailed();
      m.fail.putBack = { ok: false, detail: 'ENOSPC' };
      await u.comeBack(); await idle(u);
      expect(await runOf(u)).toMatchObject({ phase: 'start_failed', reason: 'put_back_failed', detail: 'no_space', allowed: ['comeBack'], halfReturned: true });
      expect(marker()).toBe(true);
      expect(await u.retryStart()).toBe('refused');
      delete m.fail.putBack; m.calls.length = 0;
      expect(await u.comeBack()).toBe('started'); await idle(u);
      expect(m.calls).toEqual(['endScope', 'putBack', 'start', 'last/true']);
      expect((await runOf(u)).phase).toBe('returned');
      sound(m);
    });
    it('a restore that failed half way is run again with the same journal before anything else', async () => {
      const { m, u } = await startFailed(); u.close();
      const journals: number[] = [];
      const again = m.updater({ backups: () => ({ ...m.backups(), restore: async (_id, j) => {
        journals.push((await j.read()).length);
        if (journals.length > 1) { m.db = FROM; return { ok: true }; }
        await j.plan([{ from: 'a', to: 'b' }]); m.db = null;
        expect(await file('update.json')).toMatchObject({ moves: [{ from: 'a', to: 'b' }] });
        return { ok: false, reason: 'failed' };
      } }) });
      expect(await again.comeBack()).toBe('started'); await idle(again);
      expect(journals).toEqual([0, 1]);
      expect((await runOf(again)).phase).toBe('returned');
      sound(m);
    });
    it('a restore that moved nothing: the question is asked again', async () => {
      const { m, u } = await startFailed(); m.fail.restore = { ok: false, reason: 'not_found' };
      await u.comeBack(); await idle(u);
      expect(await runOf(u)).toMatchObject({ phase: 'start_failed', reason: 'return_failed' });
      expect(count(m, 'putBack')).toBe(0);
      sound(m);
    });
    it('repaired by hand with another version: another update can begin', async () => {
      const { m, u } = await startFailed();
      m.disk = '0.8.2'; m.boot();
      await vi.waitFor(async () => expect(await runOf(u)).toMatchObject({ phase: 'failed', reason: 'changed_by_hand' }));
    });
  });

  describe('and the others', () => {
    it('a second one, an action of Infrastructure, a backup, a removal: busy', async () => {
      const m = running(), u = m.updater();
      let inside: unknown[] = [];
      m.on = async name => { if (name === 'backup') inside = [await begin(u), await u.comeBack(), await u.backup(), await u.removeBackup(ID), await m.exclusive(async () => 'ran')]; };
      await go(u);
      expect(inside).toEqual(['busy', 'busy', 'busy', 'busy', null]);
      m.on = undefined; m.disk = FROM; m.hold(true);
      expect(await u.backup()).toBe('busy');
      expect(await begin(u)).toBe('busy');
      m.hold(false);
      expect(await running().updater({ ledgeUpdating: () => true }).start({ to: TO, start: START })).toBe('busy');
      expect(await u.backup()).toMatchObject({ ok: true });
      expect(await u.removeBackup(ID)).toBe('removed');
    });
    it('a backup by hand is work that Ledge must not cut: running, and none begins while Ledge updates itself', async () => {
      const m = running(), u = m.updater(), seen: unknown[] = [];
      m.on = async name => { if (name === 'backup') seen.push(u.running(), await u.backup(), u.running()); };
      expect(await u.backup()).toMatchObject({ ok: true });
      expect(seen).toEqual([true, 'busy', true]);
      expect(u.running()).toBe(false);
      await expect(m.updater({ backups: () => ({ ...m.backups(), make: async () => { throw new Error('EIO'); } }) }).backup()).rejects.toThrow('EIO');
      expect(await m.updater({ ledgeUpdating: () => true }).backup()).toBe('busy');
    });
    /** Something starts OpenRig as the given steps begin. */
    const intrude = (m: Machine, at: string[]) => { m.on = async name => {
      if (name !== 'daemons' || m.living.length) return;
      const step = (await journal()).steps.find(s => s.state === 'running')?.id;
      if (step && at.includes(step)) { at.splice(at.indexOf(step), 1); m.living = [m.proc(FROM)]; }
    }; };
    it('something else starts OpenRig once: stopped once more, the update goes on', async () => {
      const m = running(); intrude(m, ['backup']);
      expect((await go(m.updater())).phase).toBe('done');
      expect(count(m, 'stop')).toBe(2);
      sound(m);
    });
    it('the old version started once the backup is made, or come and gone since: the backup is made again before npm, nothing of its work is lost', async () => {
      for (const stays of [true, false]) {
        await rm(dir, { recursive: true, force: true, maxRetries: 3 });
        const m = running(); let made = 0, came = false;
        m.on = async name => {
          if (name === 'backup') made++;
          // The first look at the processes once the install step is written down; without `stays`, it is gone before that look.
          if (name === 'daemons' && made === 1 && !came && (await journal()).steps.find(s => s.id === 'install')?.state === 'running') { came = true; m.writes++; if (stays) m.living = [m.proc(FROM)]; }
        };
        m.fail.install = { ok: false, detail: 'x' };
        const ids = [ID, `${ID}-2`], saved: number[] = [];
        const u = m.updater({ watchMs: 1e6, backups: () => ({ ...m.backups(), make: async () => { await m.at('backup'); saved.push(m.writes); m.saved = m.db; return { ok: true, id: ids[saved.length - 1]! }; } }) });
        const run = await go(u);
        expect(run).toMatchObject({ phase: 'failed', reason: 'install_failed', backupId: `${ID}-2` });
        expect(saved).toEqual([1, 2]);
        expect(run.dataReturned).toBeUndefined();
        expect(m.calls).not.toContain('restore');
        sound(m);
      }
    });
    it('written again once the backup was made again, whether somebody is still there or not: failed, nothing installed', async () => {
      for (const stays of [true, false]) {
        await rm(dir, { recursive: true, force: true, maxRetries: 3 });
        const m = running(); let made = 0, came = 0;
        m.on = async name => {
          if (name === 'backup') made++;
          // At the first look at the processes after each backup: the first time gone before that look, the second time as `stays` says.
          if (name === 'daemons' && made > came && (await journal()).steps.find(s => s.id === 'install')?.state === 'running') { came = made; m.writes++; if (stays && made === 2) m.living = [m.proc(FROM)]; }
        };
        const run = await go(m.updater({ watchMs: 1e6 }));
        expect(run).toMatchObject({ phase: 'failed', reason: 'started_meanwhile' });
        expect(made).toBe(2);
        expect(m.calls).not.toContain('install');
        expect(m.living[0]!.version).toBe(FROM);
        sound(m);
      }
    });
    it('and it cannot be made again: failed, nothing installed', async () => {
      const m = running(); intrude(m, ['install']);
      let n = 0;
      const u = m.updater({ backups: () => ({ ...m.backups(), make: async () => (n++ ? { ok: false, reason: 'no_space' } : { ok: true, id: ID }) }) });
      const run = await go(u);
      expect(run).toMatchObject({ phase: 'failed', reason: 'backup_failed', detail: 'no_space' });
      expect(m.calls).not.toContain('install');
      expect(m.living[0]!.version).toBe(FROM);
      sound(m);
    });
    it('twice: failed, the old package in place and OpenRig running', async () => {
      const m = running(); intrude(m, ['backup', 'install']);
      expect(await go(m.updater())).toMatchObject({ phase: 'failed', reason: 'started_meanwhile' });
      expect(m.disk).toBe(FROM);
      expect(m.living[0]!.version).toBe(FROM);
      sound(m);
    });
    it('the new version, started by something else, has converted the database: the old one is not put on it', async () => {
      const m = running(); m.fail.install = { ok: false, detail: 'x' };
      m.on = name => { if (name === 'install') { m.disk = TO; m.boot(TO); } };
      const u = m.updater({ watchMs: 1e6 }); await go(u);
      expect((await runOf(u)).phase).toBe('start_failed');
      expect(m.calls).not.toContain('putBack');
      sound(m);
    });
    /** An npm that fails half way, after something started what it had written: it may be the new version, and says nothing yet. */
    const started = () => { const m = running(); m.fail.install = { ok: false, detail: 'x' }; m.on = name => { if (name === 'install') { m.disk = 'half'; m.living = [m.proc(TO)]; m.db = TO; m.silent = true; } if (name === 'stop' && m.db === TO) m.silent = false; }; return m; };
    it('a process that says nothing, on a package that is not the new one: the data go back before the package', async () => {
      const m = started();
      const run = await go(m.updater({ watchMs: 1e6 }));
      expect(run).toMatchObject({ phase: 'failed', reason: 'install_failed' });
      expect(m.calls.slice(m.calls.indexOf('install'))).toEqual(['install', 'endScope', 'stop', 'restore', 'endScope', 'putBack', 'start', 'last/true']);
      expect([m.db, m.disk, m.living[0]!.version]).toEqual([FROM, FROM, FROM]);
      sound(m);
    });
    it('a process that came and went, or data that cannot be looked at: the data go back before the package too', async () => {
      for (const told of [true, false]) {
        await rm(dir, { recursive: true, force: true, maxRetries: 3 });
        const m = running(); m.fail.install = { ok: false, detail: 'x' };
        m.on = name => { if (name === 'install') { m.disk = 'half'; if (told) { m.db = TO; m.writes++; } } };
        const run = await go(m.updater({ watchMs: 1e6, ...(told ? {} : { dataMark: async () => null }) }));
        expect(run).toMatchObject({ phase: 'failed', reason: 'install_failed' });
        expect(m.calls.slice(m.calls.indexOf('install'))).toEqual(['install', 'endScope', 'restore', 'endScope', 'putBack', 'start', 'last/true']);
        expect([m.db, m.living[0]!.version]).toEqual([FROM, FROM]);
        sound(m);
      }
    });
    it('the new version started by hand in a half made return: the data it opened go back again before the package', async () => {
      const { m, u } = await startFailed();
      m.fail.putBack = { ok: false, detail: 'x' };
      await u.comeBack(); await idle(u);
      expect(await runOf(u)).toMatchObject({ halfReturned: true, reason: 'put_back_failed' });
      m.broken.clear(); m.boot(); expect(m.db).toBe(TO);
      delete m.fail.putBack; m.calls.length = 0;
      expect(await u.comeBack()).toBe('started'); await idle(u);
      expect(m.calls).toEqual(['stop', 'restore', 'endScope', 'putBack', 'start', 'last/true']);
      expect((await runOf(u)).phase).toBe('returned');
      expect([m.db, m.living[0]!.version]).toEqual([FROM, FROM]);
      sound(m);
    });
    it('the same, and the data cannot go back: nothing starts, only the return can be asked, and it ends well', async () => {
      const m = started(); m.fail.restore = { ok: false, reason: 'failed' };
      const u = m.updater({ watchMs: 1e6 });
      expect(await go(u)).toMatchObject({ phase: 'start_failed', reason: 'return_failed', allowed: ['comeBack'], halfReturned: true });
      expect(marker()).toBe(true);
      expect(m.calls).not.toContain('putBack'); expect(m.calls).not.toContain('start');
      expect(await u.retryStart()).toBe('refused');
      delete m.fail.restore; m.on = undefined; m.silent = false;
      expect(await u.comeBack()).toBe('started'); await idle(u);
      expect((await runOf(u)).phase).toBe('returned');
      expect([m.db, m.living[0]!.version]).toEqual([FROM, FROM]);
      sound(m);
    });
  });

  describe('interrupted', () => {
    /** Ledge dies at the `k`th place; with `pc`, the machine restarts: systemd then starts OpenRig unless the marker says no. */
    async function die(m: Machine, first: (u: OpenRigUpdater) => Promise<unknown>, k: number, pc: boolean): Promise<boolean> {
      const u = m.updater({ watchMs: 1e6 });
      const died = new Promise<boolean>(r => { m.dead = () => r(true); });
      m.count = 0; m.dieAt = k;
      const dead = await Promise.race([died, first(u).then(() => idle(u)).then(() => false, () => never())]);
      u.close();
      m.dieAt = Infinity; m.on = undefined; m.hold(false); m.calls.length = 0;
      if (dead && pc) { m.living = []; if (!marker()) m.boot(); }
      return dead;
    }
    async function sweep(make: () => Promise<Machine>, first: (u: OpenRigUpdater) => Promise<unknown>, pc: boolean, check: (m: Machine, run: Told, where: string) => void): Promise<void> {
      let k = 1;
      for (; k < 400; k++) {
        await rm(dir, { recursive: true, force: true, maxRetries: 5 });
        const m = await make();
        if (!await die(m, first, k, pc)) break;
        const u = m.updater({ watchMs: 1e6 }), where = `death ${k}`;
        await u.recover();
        const { run } = await u.view();
        if (run) check(m, run, where);
        else expect(m.living.every(p => p.version === FROM) && m.disk === FROM, where).toBe(true);
        expect(m.harm, where).toEqual([]);
        expect(marker(), where).toBe(false);
        // The next start of Ledge finds nothing left to do.
        m.calls.length = 0;
        const again = m.updater({ watchMs: 1e6 }); await again.recover();
        expect(worked(m), where).toEqual([]);
        u.close(); again.close();
      }
      expect(k).toBeGreaterThan(10);
      expect(k).toBeLessThan(400);
    }
    for (const pc of [false, true]) {
      const how = pc ? 'the PC restarts' : 'Ledge dies';
      it(`${how} anywhere in an update: the old or the new version, whole, running, and said`, async () => {
        const ends = new Set<string>();
        await sweep(async () => running(), begin, pc, (m, run, where) => {
          ends.add(run.phase);
          expect(['done', 'failed'], where).toContain(run.phase);
          expect(m.living.map(p => p.version), where).toEqual([run.phase === 'done' ? TO : FROM]);
        });
        expect([...ends].sort()).toEqual(['done', 'failed']);
      }, 60_000);
      it(`${how} anywhere in an update of an OpenRig that was stopped`, async () => {
        await sweep(async () => machine(), begin, pc, (m, run, where) => {
          if (run.phase === 'done') return expect(m.living.map(p => p.version), where).toEqual([TO]);
          expect(run.phase, where).toBe('failed');
          expect(m.disk, where).toBe(FROM);
          if (!pc) expect(m.living, where).toEqual([]);
        });
      }, 60_000);
      it(`${how} anywhere in an install that fails`, async () => {
        await sweep(async () => { const m = running(); m.fail.install = { ok: false, detail: 'x' }; return m; }, begin, pc, (m, run, where) => {
          expect(run.phase, where).toBe('failed');
          expect(m.living.map(p => p.version), where).toEqual([FROM]);
        });
      }, 60_000);
      it(`${how} anywhere in an install that fails beside a process that may be the new version`, async () => {
        await sweep(async () => { const m = running(); m.fail.install = { ok: false, detail: 'x' }; m.on = name => { if (name === 'install') { m.disk = 'half'; m.living = [m.proc(TO)]; m.db = TO; } }; return m; }, begin, pc, (m, run, where) => {
          expect(run.phase, where).toBe('failed');
          expect([m.db, ...m.living.map(p => p.version)], where).toEqual([FROM, FROM]);
        });
      }, 60_000);
      it(`${how} anywhere in a return: it is finished`, async () => {
        await sweep(async () => { const { m, u } = await startFailed(); u.close(); return m; }, u => u.comeBack(), pc, (m, run, where) => {
          // Before the yes was written, the question is still open.
          if (run.phase === 'start_failed') return expect(count(m, 'restore'), where).toBe(0);
          expect(run.phase, where).toBe('returned');
          expect(m.living.map(p => p.version), where).toEqual([FROM]);
        });
      }, 60_000);
    }
    it('in the download: the temporary folder goes, OpenRig is left alone', async () => {
      const m = running();
      m.on = async name => { if (name === 'prepare') { await mkdir(join(dir, 'update', 'next'), { recursive: true }); m.dieAt = 0; } };
      expect(await die(m, begin, Infinity, false)).toBe(true);
      const u = m.updater(); await u.recover();
      expect(await runOf(u)).toMatchObject({ phase: 'failed', reason: 'interrupted' });
      expect(existsSync(join(dir, 'update'))).toBe(false);
      expect(worked(m)).toEqual([]);
    });
    it('in the stop, which systemd goes on with alone: the stop is finished first, then OpenRig is started', async () => {
      const m = running(); m.on = name => { if (name === 'stop') m.dieAt = 0; };
      expect(await die(m, begin, Infinity, false)).toBe(true);
      expect(m.living).toHaveLength(1);
      const u = m.updater(); await u.recover();
      expect(worked(m)).toEqual(['stop', 'start', 'last/true']);
      expect((await runOf(u)).phase).toBe('failed');
      sound(m);
    });
    it('in the install: npm is ended before a file is touched', async () => {
      const m = running(); m.on = name => { if (name === 'npm') m.dieAt = 0; };
      expect(await die(m, begin, Infinity, false)).toBe(true);
      const u = m.updater(); await u.recover();
      expect(worked(m)).toEqual(['endScope', 'putBack', 'start', 'last/true']);
      expect(await runOf(u)).toMatchObject({ phase: 'failed', reason: 'interrupted' });
    });
    it('in the start of a version that never answers: start_failed, as if Ledge had never left', async () => {
      const m = running(); m.broken.add(TO); m.on = name => { if (name === 'start') m.dieAt = 0; };
      expect(await die(m, begin, Infinity, false)).toBe(true);
      const u = m.updater(); await u.recover();
      expect((await runOf(u)).phase).toBe('start_failed');
      sound(m);
    });
    it('waits for an action already under way, and is running meanwhile', async () => {
      const m = running(); m.on = name => { if (name === 'npm') m.dieAt = 0; };
      await die(m, begin, Infinity, false);
      m.hold(true);
      const u = m.updater(), done = u.recover();
      expect(u.running()).toBe(true);
      expect(await begin(u)).toBe('busy');
      m.hold(false); await done;
      expect(m.living[0]!.version).toBe(FROM);
    });
    it.each([['{"phase":', true, 'stuck'], ['{"phase":"running"}', false, undefined]] as const)('an unreadable file is set aside, never guessed; an OpenRig left stopped is said (%s)', async (text, mark, phase) => {
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, 'update.json'), text);
      if (mark) await writeFile(join(dir, 'updating'), '');
      const m = machine(), u = m.updater();
      await u.recover();
      expect((await u.view()).run?.phase).toBe(phase);
      expect(marker()).toBe(false);
      expect(worked(m)).toEqual([]);
      const aside = (await readdir(dir)).filter(n => n.startsWith('update.json.unreadable-'));
      expect(await readFile(join(dir, aside[0]!), 'utf8')).toBe(text);
    });
    it('an unreadable file, and no database or no whole package: the marker stays until both are there, and it is said', async () => {
      for (const [what, lose, mend] of [['no_database', (m: Machine) => { m.dbPath = null; m.db = null; }, (m: Machine) => { m.dbPath = DB; m.db = FROM; }], ['no_package', (m: Machine) => { m.disk = 'half'; }, (m: Machine) => { m.disk = FROM; }]] as const) {
        await rm(dir, { recursive: true, force: true, maxRetries: 3 });
        await mkdir(dir, { recursive: true }); await writeFile(join(dir, 'update.json'), '{'); await writeFile(join(dir, 'updating'), '');
        const m = machine(); lose(m);
        for (let ledge = 0; ledge < 2; ledge++) {
          const u = m.updater({ watchMs: 1e6 }); await u.recover();
          expect(await runOf(u)).toMatchObject({ phase: 'stuck', reason: 'journal_unreadable', detail: what, allowed: [] });
          expect(marker()).toBe(true);
          u.close();
        }
        const u = m.updater(); await u.recover(); expect(marker()).toBe(true);
        mend(m);
        await vi.waitFor(() => expect(marker()).toBe(false));
        expect((await runOf(u)).detail).toBeUndefined();
        m.boot();
        await vi.waitFor(async () => expect((await runOf(u)).phase).toBe('failed'));
        expect(m.harm).toEqual([]);
        u.close();
      }
    });
    it('a file that cannot be read for now is not unreadable: nothing is done, it is said, then the recovery is made', async () => {
      const m = running(); m.on = name => { if (name === 'npm') m.dieAt = 0; };
      await die(m, begin, Infinity, false);
      const path = join(dir, 'update.json'), text = await readFile(path, 'utf8');
      await rm(path); await symlink(dir, path);
      const u = m.updater({ sleep: async ms => { m.time += ms; await new Promise(r => setTimeout(r, 2)); } }), done = u.recover();
      expect(await u.view()).toMatchObject({ run: { phase: 'stuck', reason: 'journal_unreadable', allowed: [] } });
      expect((await runOf(u)).detail).toContain('EISDIR');
      expect(await begin(u)).toBe('busy'); expect(await u.removeBackup(ID)).toBe('busy'); expect(await u.backup()).toBe('busy');
      expect(u.running()).toBe(false);
      await new Promise(r => setTimeout(r, 30));
      expect(marker()).toBe(true); expect(worked(m)).toEqual([]);
      expect((await readdir(dir)).some(n => n.includes('unreadable'))).toBe(false);
      await writeFile(`${path}.new`, text); await rename(`${path}.new`, path); // at once: a moment without a file would say that there was no update
      await done;
      expect((await runOf(u)).phase).toBe('failed');
      expect(m.living[0]!.version).toBe(FROM);
      sound(m);
    });
    it('closed while its file cannot be read: the marker stays', async () => {
      await mkdir(join(dir, 'update.json'), { recursive: true }); await writeFile(join(dir, 'updating'), '');
      const u = machine().updater({ sleep: () => new Promise(r => setTimeout(r, 2)) }), done = u.recover();
      await u.view(); u.close(); await done;
      expect(marker()).toBe(true);
    });
    it('the marker alone is removed', async () => {
      await mkdir(dir, { recursive: true }); await writeFile(join(dir, 'updating'), '');
      await running().updater().recover();
      expect(marker()).toBe(false);
    });
  });

  describe('the version check', () => {
    it('is made once a day across restarts', async () => {
      const m = running(), first = m.updater(); await first.recover();
      await vi.waitFor(async () => expect(await first.view()).toMatchObject({ latest: TO, available: true, checkedAt: m.time, installed: FROM, running: FROM }));
      await vi.waitFor(() => file('update-check.json'));
      const second = m.updater(); await second.recover(); await second.view();
      expect(count(m, 'latest')).toBe(1);
      m.time += CHECK_EVERY_MS;
      const third = m.updater(); await third.recover();
      await vi.waitFor(async () => expect(await file('update-check.json')).toEqual({ latest: TO, checkedAt: m.time, notify: true }));
      expect(count(m, 'latest')).toBe(2);
    });
    it('is not made when the person does not want it, but on demand', async () => {
      const m = running(), u = m.updater();
      await u.setNotify(false);
      await u.recover(); await new Promise(r => setTimeout(r, 20));
      expect(count(m, 'latest')).toBe(0);
      expect(await u.check()).toMatchObject({ latest: TO, notify: false });
      expect((await m.updater().view()).notify).toBe(false);
    });
    it('a date in the future, from a clock since put right, counts as due', async () => {
      const m = running();
      await mkdir(dir, { recursive: true }); await writeFile(join(dir, 'update-check.json'), JSON.stringify({ latest: FROM, checkedAt: m.time + CHECK_EVERY_MS * 30, notify: true }));
      await m.updater().recover();
      await vi.waitFor(async () => expect(await file('update-check.json')).toMatchObject({ latest: TO, checkedAt: m.time }));
    });
    it('a choice that cannot be written is not said kept', async () => {
      await mkdir(join(dir, 'update-check.json'), { recursive: true });
      const u = running().updater();
      await expect(u.setNotify(false)).rejects.toThrow();
      expect((await u.view()).notify).toBe(true);
    });
    it('a silent npm: said, the former answer and its date kept', async () => {
      const m = running(), u = m.updater(), at = m.time;
      await u.check(); m.time += 5; m.latest = null;
      expect(await u.check()).toMatchObject({ latest: TO, checkedAt: at, checkFailed: true });
      m.latest = TO;
      expect((await u.check()).checkFailed).toBeUndefined();
    });
    it('offers nothing older, nor a pre-release', async () => {
      const m = running(), u = m.updater();
      for (const v of ['0.8.0', FROM, '0.9.0-rc.1']) { m.latest = v; expect((await u.check()).available).toBe(false); }
    });
    it('is never waited for by the view', async () => {
      const m = running(), u = m.updater({ package: { ...m.pkg, latest: never } });
      void u.check();
      expect((await u.view()).notify).toBe(true);
    });
  });

  it('with the real backups: the return gives back the rows of before, and keeps those written since', async () => {
    const home = join(dir, 'home'), db = join(home, 'openrig.sqlite');
    await mkdir(home, { recursive: true });
    const sql = (text: string) => { const d = new DatabaseSync(db); try { d.exec(text); } finally { d.close(); } };
    const rows = (path: string) => { const d = new DatabaseSync(path, { readOnly: true }); try { return d.prepare('select v from t').all().map(x => x.v); } finally { d.close(); } };
    sql("pragma journal_mode=wal; create table t (v text); insert into t values ('before');");
    const m = running(); m.broken.add(TO);
    m.on = name => { if (name === 'start' && m.disk === TO) sql("insert into t values ('since')"); };
    const u = m.updater({ openrigHome: home, backups: keep => createOpenRigBackups({ openrigHome: home, keep }) });
    expect((await go(u)).phase).toBe('start_failed');
    expect(rows(db)).toEqual(['before', 'since']);
    const { backupId } = await runOf(u);
    expect(await u.removeBackup(backupId!)).toBe('kept');
    expect(await u.comeBack()).toBe('started'); await idle(u);
    const view = await u.view();
    expect(view.run!.phase).toBe('returned');
    expect(rows(db)).toEqual(['before']);
    const aside = view.backups.find(b => b.by === 'aside')!;
    expect(rows(join(home, 'backups', aside.id, 'openrig.sqlite'))).toEqual(['before', 'since']);
    expect(await u.removeBackup(backupId!)).toBe('removed');
  }, 20_000);

  it.each([['openrig.sqlite', false], ['openrig.sqlite-wal', false], ['openrig.sqlite', true], ['openrig.sqlite-wal', true]] as const)('with real files, %s written during npm\'s work and nobody left to tell (a linked database: %s): the data of before go back', async (name, linked) => {
    const home = join(dir, 'home'), real = linked ? join(dir, 'elsewhere') : home, db = join(home, 'openrig.sqlite');
    await mkdir(home, { recursive: true }); await mkdir(real, { recursive: true });
    if (linked) await symlink(join(real, 'openrig.sqlite'), db);
    const d = new DatabaseSync(db); d.exec("create table t (v text); insert into t values ('before')"); d.close();
    for (const touched of [false, true]) {
      const m = running(); m.fail.install = { ok: false, detail: 'x' };
      m.on = async at => { if (at === 'install' && touched) await appendFile(join(real, name), 'x'); };
      const u = m.updater({ watchMs: 1e6, dataMark: undefined, openrigHome: home, backups: keep => createOpenRigBackups({ openrigHome: home, keep }) });
      expect(await go(u)).toMatchObject({ phase: 'failed', reason: 'install_failed' });
      const view = await u.view(), aside = view.backups.find(b => b.by === 'aside');
      expect(aside !== undefined).toBe(touched);
      expect(view.run!.dataReturned).toEqual(touched ? { aside: aside!.id } : undefined);
      u.close();
    }
    const back = new DatabaseSync(db, { readOnly: true });
    expect(back.prepare('select v from t').all().map(x => x.v)).toEqual(['before']); back.close();
  }, 20_000);

  it('a run with an unknown step is read, one with an unknown phase does not lose the view', () => {
    const view = { notify: true, backups: [], bytes: 0 }, run = { from: FROM, to: TO, startedAt: 1, phase: 'done', steps: [{ id: 'dance', state: 'done' }] };
    expect(OpenRigUpdateViewSchema.parse({ ...view, run }).run).toEqual(OpenRigUpdateRunSchema.parse(run));
    const later = OpenRigUpdateViewSchema.parse({ ...view, run: { ...run, phase: 'later' } });
    expect(later).toMatchObject(view);
  });
});
