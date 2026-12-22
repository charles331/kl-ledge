import { existsSync } from 'node:fs';
import { lstat, mkdir, open, readdir, readFile, rename, rm, statfs } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import { OPENRIG_UPDATE_STEPS, OpenRigUpdateRunSchema, type OpenRigAction, type OpenRigUpdateRun, type OpenRigUpdateView } from '@ledge/protocol';
import { z } from 'zod';
import { log } from '../log.js';
import { paths } from '../paths.js';
import { lastLines, withNode } from '../update/run-update.js';
import { localGet, type HeldAct, type OpenRig } from './openrig.js';
import type { MoveJournal, OpenRigBackups } from './openrigBackups.js';
import { isNewer, OPENRIG_PACKAGE, type OpenRigInstall, type OpenRigPackage } from './openrigPackage.js';
import { openrigDaemons, OPENRIG_PORT, OPENRIG_UNIT, updatingCondition, type OpenRigProcess } from './openrigService.js';

/*
 * OpenRig's update (#164, spec 2026-12-22 openrig-update §6): prepared while OpenRig works, then stop, backup, install, start.
 * Everything a dead Ledge must know is in `update.json`, on the disk before the act it announces. Two facts of it decide what
 * a recovery does: `replacing` (npm may have touched the package) and `ready` (package and data are whole and belong together:
 * only a start is left). While they do not, the file `updating` is there, and neither systemd nor Ledge's own start (its
 * `DaemonControl`) starts OpenRig. It goes just before Ledge's start, after `ready` is written: a PC that restarts right then
 * finds an OpenRig that can start, and the recovery only has to look whether it did.
 *
 * The old version never runs on a database the new one opened: once the new one may have, only a return, which puts the saved
 * data back, leads to the old one.
 */

/** How long a start has to answer: OpenRig gives itself 180 s. */
export const START_WAIT_MS = 240_000;
export const MIN_FREE_BYTES = 500 * 1024 * 1024;
export const CHECK_EVERY_MS = 24 * 3600_000;
/** How long a stopped daemon has to be gone, once the stop command is over. */
const GONE_MS = 30_000;
const POLL_MS = 1_000;
/** How often an OpenRig that did not answer is looked at again. */
const WATCH_MS = 30_000;
/** How often Ledge looks whether the daily check is due; one that got no answer is due again. */
const DUE_MS = 3600_000;
const HEALTH_MS = 5_000;
const OUTPUT_LINES = 200;

export type DaemonStart = Extract<OpenRigAction, { kind: 'daemon.start' }>;
type Answer = 'started' | 'busy' | 'refused';
export interface OpenRigUpdater {
  /** Never waits for npm. */
  view(): Promise<OpenRigUpdateView>;
  /** Asks the registry now; up to 45 s. */
  check(): Promise<OpenRigUpdateView>;
  setNotify(on: boolean): Promise<void>;
  /** `started`: the run is written; it goes on by itself, `onChange` tells it. `refused`: `view().refused` says why, or `to` is not a newer release, or a former update waits for the person. */
  start(o: { to: string; start: DaemonStart }): Promise<Answer>;
  /** After `start_failed`: the new version once more. */
  retryStart(): Promise<Answer>;
  /** After `start_failed`: the old version and the data it had. */
  comeBack(): Promise<Answer>;
  backup(): Promise<Awaited<ReturnType<OpenRigBackups['make']>> | 'busy'>;
  removeBackup(id: string): Promise<'removed' | 'not_found' | 'kept' | 'busy'>;
  /**
   * To call once when Ledge starts, without waiting for it before serving: it finishes or undoes what a dead Ledge left, which
   * can take minutes, then begins the daily check. Never rejects.
   */
  recover(): Promise<void>;
  /** Whether Ledge is at work on OpenRig: it must not restart meanwhile. */
  running(): boolean;
  onChange(l: (v: OpenRigUpdateView) => void): () => void;
  /** Ends the timers. */
  close(): void;
}

type Health = { version: string; pid: number };
export interface OpenRigUpdaterDeps {
  openrig: { exclusive: NonNullable<OpenRig['exclusive']> };
  package: OpenRigPackage;
  /** The backups, given the one an unfinished update needs. */ backups: (keep: () => Promise<string | null>) => OpenRigBackups;
  /** Whether Ledge is updating itself: it will restart, so no update of OpenRig begins. */ ledgeUpdating?: () => boolean;
  /** `~/.ledge/openrig`. */ dir?: string;
  openrigHome?: string;
  unitPath?: string;
  /** For tests. */ daemons?: () => Promise<OpenRigProcess[]>;
  /** Every OpenRig that answers where this one may listen, for tests. */ health?: (port?: number) => Promise<Health[]>;
  /** The free bytes where `path` is, for tests. */ free?: (path: string) => Promise<number>;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  watchMs?: number;
}

/** `update.json`: the run as it is told, and what a recovery needs. */
const JournalSchema = OpenRigUpdateRunSchema.extend({
  at: z.object({ version: z.string(), packageDir: z.string(), prefix: z.string(), node: z.string(), npm: z.string() }),
  start: z.object({ restore: z.enum(['last', 'none']).optional(), noKernel: z.boolean().optional() }),
  /** npm's systemd scope. */ scope: z.string(),
  /** Whether OpenRig ran before the stop. */ wasRunning: z.boolean(),
  /** Read before the stop, which takes `daemon.json` away. */ db: z.string().optional(), port: z.number().optional(),
  /** Something else started OpenRig once already. */ intruded: z.boolean(),
  /** npm may have touched the package. */ replacing: z.boolean(),
  /** Package and data are whole and belong together. */ ready: z.boolean(),
  /** How it ends once the version `ready` leads to answers. */ then: z.enum(['done', 'failed', 'returned']),
  /** A return's moves, until they are all made. */ moves: z.array(z.object({ from: z.string(), to: z.string() })),
  /** A return's data are back. */ restored: z.boolean(),
  /** The first reason, while `reason` says that npm is still at work. */ cause: z.string().optional()
});
type Journal = z.infer<typeof JournalSchema>;
type StepId = (typeof OPENRIG_UPDATE_STEPS)[number];

/** What stops an update; anything else thrown is `failed`. */
class Stop extends Error {
  constructor(readonly reason: string, readonly detail?: string) { super(detail ?? reason); }
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {});
const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const missing = (e: unknown): boolean => (e as NodeJS.ErrnoException).code === 'ENOENT';
const json = async (path: string): Promise<unknown> => { try { return JSON.parse(await readFile(path, 'utf8')); } catch { return undefined; } };

async function syncFolder(path: string): Promise<void> {
  try { const h = await open(path, 'r'); try { await h.sync(); } finally { await h.close(); } } catch { /* a folder cannot be synced everywhere */ }
}

/** Writes a file whole, on the disk when this resolves. */
async function writeSynced(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const fresh = `${path}.tmp`;
  const h = await open(fresh, 'w', 0o600);
  try { await h.writeFile(text); await h.sync(); } finally { await h.close(); }
  await rename(fresh, path);
  await syncFolder(dirname(path));
}

async function sizeOf(path: string): Promise<number> {
  const s = await lstat(path).catch(() => null);
  if (!s?.isDirectory()) return s?.size ?? 0;
  let total = 0;
  for (const name of await readdir(path).catch(() => [])) total += await sizeOf(join(path, name));
  return total;
}

const freeAt = async (path: string): Promise<number> => {
  let at = path;
  while (!existsSync(at) && dirname(at) !== at) at = dirname(at);
  const s = await statfs(at);
  return s.bavail * s.bsize;
};

/** Every OpenRig that answers on the ports this one may use: its record's, the one it had, its settings', the default. */
async function readHealth(openrigHome: string, port?: number): Promise<Health[]> {
  const said = [obj(await json(join(openrigHome, 'daemon.json'))).port, port, obj(obj(await json(join(openrigHome, 'config.json'))).daemon).port, OPENRIG_PORT];
  const ports = [...new Set(said.filter((p): p is number => typeof p === 'number' && Number.isInteger(p) && p > 0 && p < 65536))];
  const answers = await Promise.all(ports.map(async p => obj(await localGet(p, '/healthz', HEALTH_MS))));
  return answers.flatMap(a => (typeof a.semver === 'string' && typeof a.pid === 'number' ? [{ version: a.semver, pid: a.pid }] : []));
}

export function createOpenRigUpdater(deps: OpenRigUpdaterDeps): OpenRigUpdater {
  const dir = deps.dir ?? join(paths().dir, 'openrig');
  const files = { run: join(dir, 'update.json'), updating: join(dir, 'updating'), check: join(dir, 'update-check.json'), work: join(dir, 'update') };
  const openrigHome = deps.openrigHome ?? process.env.OPENRIG_HOME ?? join(homedir(), '.openrig');
  const unitPath = deps.unitPath ?? join(homedir(), '.config', 'systemd', 'user', OPENRIG_UNIT);
  const now = deps.now ?? Date.now, sleep = deps.sleep ?? ((ms: number) => new Promise<void>(r => setTimeout(r, ms)));
  const daemons = deps.daemons ?? (() => openrigDaemons()), free = deps.free ?? freeAt;
  const health = deps.health ?? ((port?: number) => readHealth(openrigHome, port));
  const pkg = deps.package;

  let run: Journal | undefined;
  /** Ledge is at work: a run, its recovery, or the end of its start. */
  let working = false, closed = false;
  const check: { latest?: string; checkedAt?: number; notify: boolean; failed?: boolean } = { notify: true };

  // ---- The files -------------------------------------------------------------------------------------------------------

  /** What a dead Ledge left; `unreadable` when its file says nothing sure: it is then set aside. */
  const loading: Promise<{ unreadable: boolean }> = (async () => {
    const kept = obj(await json(files.check));
    if (typeof kept.latest === 'string') check.latest = kept.latest;
    if (typeof kept.checkedAt === 'number') check.checkedAt = kept.checkedAt;
    if (kept.notify === false) check.notify = false;
    try {
      run = JournalSchema.parse(JSON.parse(await readFile(files.run, 'utf8')));
      return { unreadable: false };
    } catch (e) {
      if (missing(e)) return { unreadable: false };
      const aside = `${files.run}.unreadable-${now()}`;
      log(`openrig: ${files.run} cannot be read (${messageOf(e)}), set aside as ${aside}`);
      await rename(files.run, aside).catch(err => log(`openrig: not set aside: ${messageOf(err)}`));
      return { unreadable: true };
    }
  })();

  let writes: Promise<void> = Promise.resolve();
  const inOrder = (path: string, text: string): Promise<void> => {
    const mine = writes.then(() => writeSynced(path, text));
    writes = mine.catch(() => undefined);
    return mine;
  };
  /** Puts the run on the disk; what it announces must wait for this. */
  const save = (): Promise<void> => { emit(); return inOrder(files.run, JSON.stringify(run, null, 2)); };
  /** The same where the work must go on whatever happens (bringing OpenRig back): a recovery would only do it again. */
  const note = (): Promise<void> => save().catch(e => log(`openrig: ${files.run} not written: ${messageOf(e)}`));
  const saveCheck = (): Promise<void> => inOrder(files.check, JSON.stringify({ latest: check.latest, checkedAt: check.checkedAt, notify: check.notify })).catch(e => log(`openrig: ${files.check} not written: ${messageOf(e)}`));
  const mark = (): Promise<void> => inOrder(files.updating, '');
  const unmark = async (): Promise<void> => {
    try { await rm(files.updating, { force: true }); await syncFolder(dir); } catch (e) { log(`openrig: ${files.updating} not removed: ${messageOf(e)}`); }
  };

  // ---- What is there ---------------------------------------------------------------------------------------------------

  const backups = deps.backups(async () => { await loading; return run && !['done', 'failed', 'returned'].includes(run.phase) ? run.backupId ?? null : null; });

  /** Whether the process runs from the package at `packageDir`. */
  const from = (p: OpenRigProcess, packageDir: string): boolean => p.script.startsWith(packageDir + sep);
  /** The processes that use this package or this home, or may (an unreadable home): not another OpenRig of the machine. */
  const living = async (packageDir = run?.at.packageDir): Promise<OpenRigProcess[]> =>
    (await daemons()).filter(p => p.home === undefined || p.home === openrigHome || (packageDir !== undefined && from(p, packageDir)));
  /** The OpenRig that answers, among those: `/healthz` names its own process. */
  const answering = async (packageDir?: string): Promise<Health | undefined> => {
    const said = await health(run?.port);
    if (!said.length) return undefined;
    const pids = new Set((await living(packageDir)).map(p => p.pid));
    return said.find(h => pids.has(String(h.pid)));
  };

  /** A return that has begun to move data and is not at its end. */
  const halfReturned = (r: Journal): boolean => !r.ready && (r.moves.length > 0 || r.restored);
  /** What a recovery has to go on with. */
  const unfinished = (r: Journal): boolean => ['running', 'returning'].includes(r.phase) || halfReturned(r) || (r.phase === 'stuck' && r.reason === 'npm_running');

  /** Why Ledge cannot update this OpenRig, or null. */
  async function refusal(located: Awaited<ReturnType<OpenRigPackage['locate']>>): Promise<{ refused: string; command?: string } | null> {
    if ('refused' in located) return { refused: located.refused, ...(located.command ? { command: located.command } : {}) };
    // Without its condition, the unit would start OpenRig on half a package after a restart of the PC. `ledge setup` writes it.
    const unit = await readFile(unitPath, 'utf8').catch(e => (missing(e) ? null : ''));
    if (unit !== null && !unit.split('\n').includes(updatingCondition(files.updating))) return { refused: 'unit_outdated', command: 'ledge setup' };
    if ((await living(located.packageDir)).some(p => !from(p, located.packageDir))) return { refused: 'other_install' };
    if (await backups.databasePath() === null) return { refused: 'no_database' };
    const room = Math.min(await backups.freeBytes(), await free(dir), await free(located.prefix));
    return room < MIN_FREE_BYTES ? { refused: 'no_space' } : null;
  }

  /** The kept package's size, counted once per copy: it holds thousands of files. */
  let keptSize: { of: string; bytes: Promise<number> } | undefined;
  async function keptBytes(): Promise<number> {
    const previous = join(files.work, 'previous');
    const s = await lstat(previous).catch(() => null);
    if (!s) return 0;
    const of = `${s.ino} ${s.ctimeMs}`;
    if (keptSize?.of !== of) keptSize = { of, bytes: sizeOf(previous) };
    return keptSize.bytes;
  }

  async function view(): Promise<OpenRigUpdateView> {
    await loading;
    const failed = <T>(what: string, instead: T) => (e: unknown): T => { log(`openrig: ${what} not read: ${messageOf(e)}`); return instead; };
    const located = await pkg.locate();
    const packageDir = 'packageDir' in located ? located.packageDir : undefined;
    const atWork = run !== undefined && unfinished(run);
    const [up, list, kept, no] = await Promise.all([
      answering(packageDir).catch(failed('running version', undefined)), backups.list().catch(failed('backups', [])), keptBytes(),
      atWork ? null : refusal(located).catch(failed('what an update needs', null))
    ]);
    // npm takes the package away for a moment.
    const installed = located.version ?? (atWork ? run!.from : undefined);
    const repair = run?.phase === 'stuck' && run.reason === 'put_back_failed' && run.at.npm
      ? withNode(run.at.node, { file: run.at.npm, args: ['i', '-g', '--prefix', run.at.prefix, `${OPENRIG_PACKAGE}@${run.from}`] }) : no?.command;
    return {
      ...(installed ? { installed } : {}), ...(up ? { running: up.version } : {}),
      ...(check.latest ? { latest: check.latest } : {}), ...(check.latest && installed ? { available: isNewer(check.latest, installed) } : {}),
      ...(check.checkedAt !== undefined ? { checkedAt: check.checkedAt } : {}), ...(check.failed ? { checkFailed: true } : {}), notify: check.notify,
      ...(no ? { refused: no.refused } : {}), ...(repair ? { command: repair } : {}),
      backups: list, bytes: list.reduce((sum, b) => sum + b.bytes, kept), ...(run ? { run: OpenRigUpdateRunSchema.parse(run) } : {})
    };
  }

  const listeners = new Set<(v: OpenRigUpdateView) => void>();
  let telling = false, tellAgain = false;
  /** Tells the listeners, one view at a time: what changed while one is read is told by the next. */
  function emit(): void {
    if (!listeners.size || closed) return;
    if (telling) { tellAgain = true; return; }
    telling = true;
    void view().then(v => { for (const l of listeners) { try { l(v); } catch (e) { log(`openrig: update not told: ${messageOf(e)}`); } } }, e => log(`openrig: update not read: ${messageOf(e)}`))
      .finally(() => { telling = false; if (tellAgain) { tellAgain = false; emit(); } });
  }

  // ---- The pieces of a run ---------------------------------------------------------------------------------------------

  const stepOf = (r: Journal, id: StepId) => r.steps.find(s => s.id === id)!;
  const setStep = (r: Journal, id: StepId, state: 'running' | 'done' | 'failed', detail?: string): void => {
    const s = stepOf(r, id);
    s.state = state;
    delete s.detail;
    if (detail) s.detail = detail;
  };
  const keepOutput = (r: Journal, said: { output?: string }): void => { if (said.output) r.output = lastLines(r.output ? `${r.output}\n${said.output}` : said.output, OUTPUT_LINES); };

  async function gone(): Promise<boolean> {
    for (const until = now() + GONE_MS; ; await sleep(POLL_MS)) {
      if (!(await living()).length) return true;
      if (now() >= until) return false;
    }
  }
  /** Stops OpenRig if it lives. The command's own word is not used: only the processes say whether it is gone. */
  async function stopped(act: HeldAct): Promise<boolean> {
    if (!(await living()).length) return true;
    await act({ kind: 'daemon.stop' });
    return gone();
  }
  /** Before each step that needs OpenRig stopped: something else (`rig up` in a terminal, a seat) may have started it. Once is forgiven. */
  async function alone(r: Journal, act: HeldAct): Promise<void> {
    if (!(await living()).length) return;
    if (r.intruded) throw new Stop('started_meanwhile');
    r.intruded = true;
    await save();
    if (!await stopped(act)) throw new Stop('not_stopped');
  }

  /**
   * Waits for `version` to answer, from a process that is not in `former`. `start`: starts OpenRig first, with the person's
   * choice. `again`: once more if no process is left meanwhile (a former one that was still ending kept the first start from
   * starting anything). `ended`: the start command is over, which can be minutes after OpenRig answered (the rigs come back).
   */
  async function comesUp(r: Journal, act: HeldAct, version: string, o: { start: boolean; again?: boolean; former?: string[] }): Promise<{ up: boolean; ended: Promise<void> }> {
    let ended = Promise.resolve(), over = true, again = o.again ?? false;
    const launch = () => {
      over = false;
      ended = act({ kind: 'daemon.start', ...r.start }).then(
        done => { if (!done.ok) log(`openrig: the start said: ${done.error}`); }, e => log(`openrig: start failed: ${messageOf(e)}`)
      ).finally(() => { over = true; });
    };
    const until = now() + START_WAIT_MS;
    if (o.start) launch();
    for (;; await sleep(POLL_MS)) {
      const h = await answering();
      if (h?.version === version && !o.former?.includes(String(h.pid))) return { up: true, ended };
      if (now() >= until) return { up: false, ended };
      if (again && over && !(await living()).length) { again = false; launch(); }
    }
  }

  /** The end of a run, or the wait for the person. The marker goes, except where OpenRig would start on half a return or beside an npm at work. */
  async function finish(r: Journal, phase: OpenRigUpdateRun['phase'], reason?: string, detail?: string): Promise<void> {
    r.phase = phase;
    delete r.reason; delete r.detail;
    if (reason) r.reason = reason;
    if (detail) r.detail = detail;
    log(`openrig: update ${r.from} -> ${r.to}: ${phase}${reason ? ` (${reason}${detail ? `: ${detail}` : ''})` : ''}`);
    await note();
    if (!unfinished(r)) await unmark();
  }

  /** The start of a package and data that are `ready`, and its verdict. `resumed`: Ledge died since; OpenRig may have started without it. */
  async function conclude(r: Journal, act: HeldAct, o: { resumed?: boolean; again?: boolean; former?: string[] } = {}): Promise<void> {
    await unmark();
    const { reason, detail } = r;
    // An OpenRig that was stopped, and whose update failed, stays so.
    if (r.then === 'failed' && !r.wasRunning) return finish(r, 'failed', reason, detail);
    const from = now(), isNew = r.then === 'done';
    const start = !o.resumed || !(await living()).length;
    const { up, ended } = await comesUp(r, act, isNew ? r.to : r.from, { start, again: o.again ?? o.resumed, former: o.former });
    if (isNew) {
      setStep(r, 'start', up ? 'done' : 'failed');
      stepOf(r, 'start').ms = now() - from;
      await (up ? finish(r, 'done') : finish(r, 'start_failed', 'no_answer'));
    } else await (up ? finish(r, r.then, r.then === 'failed' ? reason : undefined, detail) : finish(r, 'stuck', reason ?? 'no_answer', detail));
    await ended;
  }

  // ---- The update ------------------------------------------------------------------------------------------------------

  async function update(r: Journal, act: HeldAct): Promise<void> {
    const step = async (id: StepId, work: () => Promise<void>): Promise<void> => {
      const from = now();
      setStep(r, id, 'running');
      await save();
      await work();
      setStep(r, id, 'done');
      stepOf(r, id).ms = now() - from;
    };
    let former: string[] = [];
    try {
      await step('prepare', async () => {
        const done = await pkg.prepare(r.at, r.to, files.work);
        keepOutput(r, done);
        if (!done.ok) throw new Stop('prepare_failed', done.detail);
      });
      // As things are now: the download took minutes.
      former = (await living()).map(p => p.pid);
      r.wasRunning = former.length > 0;
      const port = obj(await json(join(openrigHome, 'daemon.json'))).port, db = await backups.databasePath();
      if (typeof port === 'number') r.port = port;
      if (db === null) throw new Stop('no_database');
      r.db = db;
      await step('stop', async () => {
        await mark();
        if (!await stopped(act)) throw new Stop('not_stopped');
      });
      await step('backup', async () => {
        await alone(r, act);
        const made = await backups.make({ from: r.from, to: r.to, db });
        if (!made.ok) throw new Stop('backup_failed', made.reason);
        r.backupId = made.id;
      });
      await step('install', async () => {
        await alone(r, act);
        r.replacing = true;
        await save();
        // It rejects when it had to end npm and could not.
        const done = await pkg.install(r.at, r.to, r.scope).catch(e => { throw new Stop('npm_running', messageOf(e)); });
        keepOutput(r, done);
        if (!done.ok) throw new Stop('install_failed', done.detail);
      });
      setStep(r, 'start', 'running');
      r.ready = true;
      await save();
    } catch (e) {
      const { reason, detail } = e instanceof Stop ? e : { reason: 'failed', detail: messageOf(e) };
      return undo(r, act, reason, detail);
    }
    // From here the new version may have opened the database: nothing puts the old package back but a return.
    try {
      // One that was started while npm wrote runs on a mix of files. If it does not go, the verdict says what it is worth.
      if (!r.intruded) await stopped(act);
      await conclude(r, act, { former });
    } catch (e) { await finish(r, 'start_failed', 'failed', messageOf(e)); }
  }

  /** Puts things back as they were before the update. `resumed`: Ledge died in it. */
  async function undo(r: Journal, act: HeldAct, reason: string, detail?: string, resumed = false): Promise<void> {
    const current = r.steps.find(s => s.state === 'running');
    const stopping = current?.id === 'stop' || stepOf(r, 'stop').state === 'failed';
    if (current) setStep(r, current.id as StepId, 'failed', detail);
    r.reason ??= reason;
    if (detail) r.detail ??= detail;
    r.ready = false;
    if (stepOf(r, 'stop').state === 'waiting') return finish(r, 'failed', r.reason, r.detail);
    await note();
    // A stop asked of systemd goes on without Ledge: finished first, or it would end the OpenRig started below.
    if (resumed && stopping && !r.replacing && r.wasRunning) await stopped(act);
    if (r.replacing) {
      // Nothing is moved nor started beside an npm that still writes; the next recovery, or the watch, tries again.
      if (r.reason === 'npm_running') return hold(r, r.detail);
      try { await pkg.endScope(r.scope); } catch (e) { return hold(r, messageOf(e)); }
      if ((await answering())?.version === r.to) {
        // Something else started the new version: it has converted the database, so the old one cannot be put on it.
        r.ready = true;
        return finish(r, 'start_failed', r.reason, r.detail);
      }
      if (!await stopped(act)) log('openrig: a process outlives the stop, the package goes back all the same');
      const back = await putBack(r);
      if (!back.ok) { r.then = 'failed'; return finish(r, 'stuck', 'put_back_failed', back.detail); }
    }
    r.ready = true;
    r.then = 'failed';
    await note();
    await conclude(r, act, { again: (await living()).length > 0 });
  }

  /** npm is still at work: OpenRig stays stopped and marked so, and the first reason is kept for the end. */
  const hold = (r: Journal, detail?: string): Promise<void> => { r.cause = r.reason === 'npm_running' ? 'install_failed' : r.reason; return finish(r, 'stuck', 'npm_running', detail); };

  async function putBack(r: Journal): Promise<Awaited<ReturnType<OpenRigPackage['putBack']>>> {
    let back = await pkg.putBack(r.at, files.work);
    for (let again = true; !back.ok; again = false) {
      keepOutput(r, back);
      // It may be in place all the same: a former try moved the kept copy in when it could not copy it. The start then says what it is worth.
      const there = await pkg.locate();
      if ('packageDir' in there && there.packageDir === r.at.packageDir && there.version === r.from) return { ok: true };
      if (!again) break;
      log(`openrig: package not put back (${back.detail}), once more`);
      back = await pkg.putBack(r.at, files.work);
    }
    return back;
  }

  /** The way back to the old version and its data. Every part can be done again after a death. */
  async function giveBack(r: Journal, act: HeldAct, resumed = false): Promise<void> {
    /** The question is asked again; if something moved already, only for the return itself, and nothing starts OpenRig. */
    const notReturned = (reason: string, detail?: string): Promise<void> => {
      if (!r.moves.length && !r.restored) { r.ready = true; r.then = 'done'; }
      return finish(r, 'start_failed', reason, detail);
    };
    try {
      if (!r.ready) {
        await mark();
        if (!await stopped(act)) return await notReturned('not_stopped');
        if (!r.restored) {
          const moves: MoveJournal = { read: async () => r.moves, plan: async list => { r.moves = list; await save(); } };
          let back = await backups.restore(r.backupId!, moves);
          if (!back.ok && r.moves.length) back = await backups.restore(r.backupId!, moves);
          if (!back.ok) return await notReturned('return_failed', back.reason);
          // Never run again: what OpenRig writes from now on is the person's.
          r.moves = [];
          r.restored = true;
          await save();
        }
        await pkg.endScope(r.scope);
        if (!await stopped(act)) return await notReturned('not_stopped');
        const back = await putBack(r);
        if (!back.ok) return await notReturned('put_back_failed', back.detail);
        r.ready = true;
        await save();
      }
    } catch (e) { r.ready = false; return notReturned('return_failed', messageOf(e)); }
    await conclude(r, act, { resumed });
  }

  // ---- Who may begin ---------------------------------------------------------------------------------------------------

  /** Runs `work` alone; the answer comes once `admit` has let it in (and written it), the work goes on after it. */
  async function begin(admit: () => Promise<Journal | null>, work: (r: Journal, act: HeldAct) => Promise<void>): Promise<Answer> {
    await loading;
    if (working || deps.ledgeUpdating?.()) return 'busy';
    working = true;
    return new Promise(resolve => {
      let answer: Answer = 'busy';
      deps.openrig.exclusive(async act => {
        answer = 'refused';
        const former = run, r = await admit();
        if (!r) return true;
        run = r;
        try { await save(); } catch (e) { run = former; throw e; }
        resolve('started');
        await work(r, act);
        return true;
      }).catch(broke).finally(() => { working = false; resolve(answer); watch(); emit(); });
    });
  }

  /** Something no step expects was thrown: the run still ends in a state that says so, never as if it went on. */
  async function broke(e: unknown): Promise<void> {
    log(`openrig: update: ${e instanceof Error ? e.stack : String(e)}`);
    if (run?.phase === 'running') { run.then = 'failed'; await finish(run, 'stuck', 'failed', messageOf(e)); }
    else if (run?.phase === 'returning') await finish(run, 'start_failed', 'return_failed', messageOf(e));
  }

  /** A run the person has to answer for: nothing half moved unless `half` is accepted. */
  const waiting = (half: boolean): Journal | null => (run?.phase === 'start_failed' && (half || !halfReturned(run)) ? structuredClone(run) : null);

  // ---- After a death, and after a start that failed ----------------------------------------------------------------------

  async function resume(act: HeldAct): Promise<void> {
    const r = run!;
    log(`openrig: update ${r.from} -> ${r.to} left at ${r.phase}, ${r.steps.find(s => s.state === 'running')?.id ?? 'no step'}: resumed`);
    if (r.phase === 'returning' || halfReturned(r)) { r.phase = 'returning'; return giveBack(r, act, true); }
    if (r.ready) return conclude(r, act, { resumed: true });
    if (stepOf(r, 'stop').state === 'waiting') await rm(files.work, { recursive: true, force: true, maxRetries: 3 }).catch(e => log(`openrig: ${files.work} not removed: ${messageOf(e)}`));
    if (r.phase === 'stuck') { r.phase = 'running'; r.reason = r.cause ?? 'interrupted'; delete r.cause; delete r.detail; }
    await undo(r, act, 'interrupted', undefined, true);
  }

  /** Resumes under the lock, once whatever holds it is over. */
  async function finishLeft(): Promise<void> {
    while (!closed && await deps.openrig.exclusive(async act => { await resume(act); return true; }) === null) await sleep(POLL_MS);
  }

  let watching: NodeJS.Timeout | undefined;
  /** While OpenRig did not answer, or npm did not end, looks again from time to time: a slow start that ends well is a success. */
  function watch(): void {
    clearTimeout(watching);
    if (closed || !run || !['start_failed', 'stuck'].includes(run.phase) || halfReturned(run)) return;
    watching = setTimeout(() => { void look().catch(e => log(`openrig: not looked at: ${messageOf(e)}`)).finally(watch); }, deps.watchMs ?? WATCH_MS);
    watching.unref();
  }
  async function look(): Promise<void> {
    const r = run!;
    if (working) return;
    if (unfinished(r)) {
      working = true;
      try { await finishLeft(); } catch (e) { await broke(e); } finally { working = false; emit(); }
      return;
    }
    const up = await answering();
    if (!up) return;
    const located = await pkg.locate();
    // The process that answers and the package on the disk must agree, or the next start would be another version's.
    if (working || run !== r || located.version !== up.version) return;
    if (r.phase === 'stuck') return finish(r, r.then, r.then === 'failed' ? r.reason : undefined, r.detail);
    if (up.version !== r.to) return finish(r, 'failed', 'changed_by_hand', up.version);
    setStep(r, 'start', 'done');
    await finish(r, 'done');
  }

  /** An OpenRig left stopped by an update whose file cannot be read: said, nothing guessed. */
  async function tellUnreadable(): Promise<void> {
    if ((await living()).length) return;
    const located = await pkg.locate(), version = located.version ?? 'unknown';
    run = {
      from: version, to: version, startedAt: now(), phase: 'stuck', reason: 'journal_unreadable', steps: [],
      at: 'packageDir' in located ? located : { version, packageDir: openrigHome, prefix: '', node: '', npm: '' }, start: {}, scope: '',
      wasRunning: true, intruded: false, replacing: false, ready: true, then: 'failed', moves: [], restored: false
    };
    await note();
  }

  // ---- The daily check -------------------------------------------------------------------------------------------------

  let checking: Promise<void> | undefined;
  const ask = (): Promise<void> => checking ??= (async () => {
    const at = await pkg.locate();
    if ('refused' in at) return;
    const latest = await pkg.latest(at);
    check.failed = latest === null;
    if (latest !== null) { check.latest = latest; check.checkedAt = now(); await saveCheck(); }
    emit();
  })().catch(e => { check.failed = true; log(`openrig: latest version not read: ${messageOf(e)}`); }).finally(() => { checking = undefined; });
  const askIfDue = (): void => { if (!closed && check.notify && (check.checkedAt === undefined || now() - check.checkedAt >= CHECK_EVERY_MS)) void ask(); };
  let daily: NodeJS.Timeout | undefined;

  return {
    view,
    async check() { await loading; await ask(); return view(); },
    async setNotify(on) {
      await loading;
      check.notify = on;
      await saveCheck();
      emit();
      if (daily) askIfDue();
    },
    start: ({ to, start }) => begin(async () => {
      if (run && (unfinished(run) || run.phase === 'start_failed')) return null;
      const at = await pkg.locate();
      if (await refusal(at) || 'refused' in at || !isNewer(to, at.version)) return null;
      const startedAt = now();
      return {
        from: at.version, to, startedAt, phase: 'running', steps: OPENRIG_UPDATE_STEPS.map(id => ({ id, state: 'waiting' as const })), at,
        start: { ...(start.restore ? { restore: start.restore } : {}), ...(start.noKernel !== undefined ? { noKernel: start.noKernel } : {}) },
        scope: `ledge-openrig-npm-${startedAt}`, wasRunning: false, intruded: false, replacing: false, ready: false, then: 'done', moves: [], restored: false
      };
    }, update),
    retryStart: () => begin(async () => {
      const r = waiting(false);
      // On another package, a start would put another version on the converted database.
      if (!r || (await pkg.locate()).version !== r.to) return null;
      setStep(r, 'start', 'running');
      delete r.reason; delete r.detail;
      return Object.assign(r, { phase: 'running', ready: true, then: 'done' } as const);
    }, async (r, act) => {
      try { await stopped(act); await conclude(r, act, { again: true }); } catch (e) { await finish(r, 'start_failed', 'failed', messageOf(e)); }
    }),
    comeBack: () => begin(async () => {
      const r = waiting(true);
      if (!r?.backupId) return null;
      delete r.reason; delete r.detail;
      return Object.assign(r, { phase: 'returning', then: 'returned' } as const, halfReturned(r) ? {} : { ready: false, moves: [], restored: false });
    }, (r, act) => giveBack(r, act)),
    async backup() {
      await loading;
      if (working) return 'busy';
      const version = (await pkg.locate()).version;
      const made = await deps.openrig.exclusive(() => backups.make(version ? { from: version } : {}));
      emit();
      return made ?? 'busy';
    },
    async removeBackup(id) {
      await loading;
      if (working) return 'busy';
      const done = await backups.remove(id);
      emit();
      return done;
    },
    async recover() {
      working = true;
      try {
        const { unreadable } = await loading;
        if (run && unfinished(run)) await finishLeft();
        else {
          if (unreadable && existsSync(files.updating)) await tellUnreadable();
          await unmark();
        }
      } catch (e) { await broke(e); }
      finally { working = false; watch(); emit(); }
      if (closed) return;
      askIfDue();
      daily = setInterval(askIfDue, DUE_MS);
      daily.unref();
    },
    running: () => working,
    onChange(l) { listeners.add(l); return () => { listeners.delete(l); }; },
    close() { closed = true; clearTimeout(watching); clearInterval(daily); listeners.clear(); }
  };
}
