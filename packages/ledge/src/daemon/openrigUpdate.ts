import { existsSync } from 'node:fs';
import { lstat, mkdir, open, readdir, readFile, realpath, rename, rm, statfs } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { OPENRIG_UPDATE_STEPS, OpenRigUpdateRunSchema, type OpenRigAction, type OpenRigUpdateRun, type OpenRigUpdateView } from '@ledge/protocol';
import { z } from 'zod';
import { log } from '../log.js';
import { paths } from '../paths.js';
import { lastLines, withNode } from '../update/run-update.js';
import { localGet, type HeldAct, type OpenRig } from './openrig.js';
import type { MoveJournal, OpenRigBackups } from './openrigBackups.js';
import { isNewer, OPENRIG_PACKAGE, type OpenRigInstall, type OpenRigPackage } from './openrigPackage.js';
import { END_SIGNALS, openrigDaemons, OPENRIG_PORT, OPENRIG_UNIT, pidsOf, runsFrom, signalDaemon, updatingCondition, type OpenRigProcess } from './openrigService.js';

/*
 * OpenRig's update (#164, spec 2026-12-22 openrig-update §6): prepared while OpenRig works, then stop, backup, install, start.
 * Everything a dead Ledge must know is in `update.json`, on the disk before the act it announces. Two facts of it decide what
 * a recovery does: `replacing` (npm may have touched the package) and `ready` (package and data are whole and belong together:
 * only a start is left). While they do not, the file `updating` is there, and neither systemd nor Ledge's own start (its
 * `DaemonControl`) starts OpenRig. It goes just before Ledge's start, after `ready` is written: a PC that restarts right then
 * finds an OpenRig that can start, and the recovery only has to look whether it did.
 *
 * The old version never runs on a database the new one opened: once the new one may have, only a return, which puts the saved
 * data back, leads to the old one. A process seen while the package is npm's half work may be the new one, whatever it says;
 * one that came and went shows in the database's files (`data`).
 */

/** How long a start has to answer: OpenRig gives itself 180 s. */
export const START_WAIT_MS = 240_000;
export const MIN_FREE_BYTES = 500 * 1024 * 1024;
export const CHECK_EVERY_MS = 24 * 3600_000;
/** How long a stopped daemon has to be gone, once the stop command is over. */
const GONE_MS = 30_000;
const POLL_MS = 1_000;
/** What a return's copy needs beside the backup's own size, and what its moves need. */
const COPY_ROOM = 32 * 1024 * 1024, MOVE_ROOM = 1024 * 1024;
/** How often an OpenRig that did not answer is looked at again. */
const WATCH_MS = 30_000;
/** How often Ledge looks whether the daily check is due; one that got no answer is due again. */
const DUE_MS = 3600_000;
const HEALTH_MS = 5_000;
const OUTPUT_LINES = 200;

export type DaemonStart = Extract<OpenRigAction, { kind: 'daemon.start' }>;
/** `no_space`, `failed`: Ledge could not write the run down, so nothing was done. */
type Answer = 'started' | 'busy' | 'refused' | 'no_space' | 'failed';
export interface OpenRigUpdater {
  /** Never waits for npm. */
  view(): Promise<OpenRigUpdateView>;
  /** Asks the registry now; up to 45 s. */
  check(): Promise<OpenRigUpdateView>;
  /** Rejects when the choice could not be written: the former one stays. */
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
  /** Whether Ledge is at work on OpenRig, a backup by hand included: it must not restart meanwhile. */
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
  /** For tests. */ signal?: typeof signalDaemon;
  /** Every OpenRig that answers where this one may listen, for tests. */ health?: (port?: number) => Promise<Health[]>;
  /** For tests. */ dataMark?: typeof readDataMark;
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
  /** The old version's database as it was left (`readDataMark`), written with `replacing` and once a return has put it back; absent when it could not be told. */ data: z.string().optional(),
  /** Package and data are whole and belong together. */ ready: z.boolean(),
  /** How it ends once the version `ready` leads to answers. */ then: z.enum(['done', 'failed', 'returned']),
  /** A return's moves, until they are all made. */ moves: z.array(z.object({ from: z.string(), to: z.string() })),
  /** A return's data are back. */ restored: z.boolean(),
  /** The first reason, while `reason` says that npm is still at work, or while the data of an update that failed go back. */ cause: z.string().optional(),
  /** A process lived beside npm's half work: only a return, data included, leads to the old version. */ mustReturn: z.boolean().optional(),
  /** Since the old package could not go back, something ran from the one in place: the old one is not to be installed on these data. */ opened: z.boolean().optional()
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
/** The entry of the backups that a return's moves fill with what they take away. */
const asideIn = (moves: Journal['moves']): string | undefined => moves.flatMap(m => m.to.split(/[\\/]/)).find(name => /^ledge-aside-\d/.test(name));
/** A system's message as a cause a reader can say, else as it is. */
const causeOf = (said: string): string => (/ENOSPC|EDQUOT|no space left/i.test(said) ? 'no_space' : /EACCES|EPERM|EROFS/.test(said) ? 'not_writable' : said);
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

/** What changes as soon as something writes in the database at `db`, its journal (`-wal`) included; null when that cannot be told. A linked database is what it leads to. */
async function readDataMark(db: string): Promise<string | null> {
  const of = async (path: string) => { const s = await lstat(path, { bigint: true }); return `${s.size} ${s.mtimeNs} ${s.ctimeNs}`; };
  try { const real = await realpath(db); return `${await of(real)}, ${await of(`${real}-wal`).catch(e => { if (missing(e)) return 'none'; throw e; })}`; } catch { return null; }
}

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
  const daemons = deps.daemons ?? (() => openrigDaemons()), free = deps.free ?? freeAt, signal = deps.signal ?? signalDaemon, dataMark = deps.dataMark ?? readDataMark;
  const health = deps.health ?? ((port?: number) => readHealth(openrigHome, port));
  const pkg = deps.package;

  let run: Journal | undefined;
  /** Ledge is at work: a run, its recovery, or the end of its start. */
  let working = false, closed = false;
  /** A backup by hand is being made. */
  let saving = false;
  const check: { latest?: string; checkedAt?: number; notify: boolean; failed?: boolean } = { notify: true };

  // ---- The files -------------------------------------------------------------------------------------------------------

  /** Why `update.json` cannot be read for now (a disk's error, no file left to open): nothing is known, so nothing is done, until it can. */
  let unread: string | undefined;
  let tried!: () => void;
  /** Resolves once the file was read, or could not be a first time: nobody waits longer than that but the recovery. */
  const firstTry = new Promise<void>(r => { tried = r; });
  /** What a dead Ledge left; `unreadable` when its file says nothing sure: it is then set aside. */
  const loading: Promise<{ unreadable: boolean }> = (async () => {
    const kept = obj(await json(files.check));
    if (typeof kept.latest === 'string') check.latest = kept.latest;
    if (typeof kept.checkedAt === 'number') check.checkedAt = kept.checkedAt;
    if (kept.notify === false) check.notify = false;
    let text: string;
    for (;; await sleep(POLL_MS)) {
      if (closed) return { unreadable: false };
      try { text = await readFile(files.run, 'utf8'); break; } catch (e) {
        if (missing(e)) { unread = undefined; return { unreadable: false }; }
        if (unread === undefined) log(`openrig: ${files.run} cannot be read for now: ${messageOf(e)}`);
        unread = messageOf(e);
        tried();
      }
    }
    unread = undefined;
    try {
      run = JournalSchema.parse(JSON.parse(text));
      return { unreadable: false };
    } catch (e) {
      const aside = `${files.run}.unreadable-${now()}`;
      log(`openrig: ${files.run} says nothing sure (${messageOf(e)}), set aside as ${aside}`);
      await rename(files.run, aside).catch(err => log(`openrig: not set aside: ${messageOf(err)}`));
      return { unreadable: true };
    }
  })().finally(() => tried());

  let writes: Promise<void> = Promise.resolve();
  const inOrder = (path: string, text: string): Promise<void> => {
    const mine = writes.then(() => writeSynced(path, text));
    writes = mine.catch(() => undefined);
    return mine;
  };
  /** Puts the run on the disk; what it announces must wait for this. */
  const save = (over: Partial<Journal> = {}): Promise<void> => { emit(); return inOrder(files.run, JSON.stringify({ ...run, ...over }, null, 2)); };
  /** The same where the work must go on whatever happens (bringing OpenRig back): a recovery would only do it again. */
  const note = (): Promise<void> => save().catch(e => log(`openrig: ${files.run} not written: ${messageOf(e)}`));
  const saveCheck = (): Promise<void> => inOrder(files.check, JSON.stringify({ latest: check.latest, checkedAt: check.checkedAt, notify: check.notify }));
  const mark = (): Promise<void> => inOrder(files.updating, '');
  const unmark = async (): Promise<void> => {
    try { await rm(files.updating, { force: true }); await syncFolder(dir); } catch (e) { log(`openrig: ${files.updating} not removed: ${messageOf(e)}`); }
  };

  // ---- What is there ---------------------------------------------------------------------------------------------------

  const backups = deps.backups(async () => { await firstTry; return run && !['done', 'failed', 'returned'].includes(run.phase) ? run.backupId ?? null : null; });

  /** The processes that use this package or this home, or may (an unreadable home): not another OpenRig of the machine. */
  const living = async (packageDir = run?.at.packageDir): Promise<OpenRigProcess[]> =>
    (await daemons()).filter(p => p.home === undefined || p.home === openrigHome || (packageDir !== undefined && runsFrom(p, packageDir)));
  /** The OpenRig that answers, among those: `/healthz` names its own process. */
  const answering = async (packageDir?: string): Promise<Health | undefined> => {
    const said = await health(run?.port);
    if (!said.length) return undefined;
    const pids = new Set((await living(packageDir)).map(p => p.pid));
    return said.find(h => pids.has(String(h.pid)));
  };

  /** A return that has begun to move data, or that nothing can replace, and is not at its end. */
  const halfReturned = (r: Journal): boolean => !r.ready && (r.moves.length > 0 || r.restored || r.mustReturn === true);
  /** What a recovery has to go on with. */
  const unfinished = (r: Journal): boolean => ['running', 'returning'].includes(r.phase) || halfReturned(r) || (r.phase === 'stuck' && r.reason === 'npm_running');

  /** What the person may ask of a run that waits for them. Not a return from a new version that works after all. */
  const offered = (r: Journal, up: Health | undefined, installed: string | undefined): Array<'retryStart' | 'comeBack'> => {
    if (r.phase !== 'start_failed') return [];
    const back = r.backupId ? ['comeBack' as const] : [];
    if (halfReturned(r)) return back;
    // On another package, a start would put another version on the converted database.
    return installed !== r.to ? back : up?.version === r.to ? [] : ['retryStart', ...back];
  };
  const markData = async (r: Journal): Promise<void> => {
    const mark = r.db === undefined ? null : await dataMark(r.db);
    if (mark === null) delete r.data; else r.data = mark;
  };
  /** Whether something wrote in the database since `data`: the new version may have converted it. */
  const written = async (r: Journal): Promise<'no' | 'yes' | 'unknown'> => {
    const mark = r.db === undefined || r.data === undefined ? null : await dataMark(r.db);
    return mark === null ? 'unknown' : mark === r.data ? 'no' : 'yes';
  };
  /** Whether the new version runs or ran on the data. */
  const mayBeNew = async (r: Journal): Promise<boolean> => (await living()).length > 0 || await written(r) !== 'no';
  /** What an OpenRig needs to start at all and is not there. */
  const lacking = async (): Promise<'no_package' | 'no_database' | undefined> =>
    ((await pkg.locate()).version === undefined ? 'no_package' : await backups.databasePath() === null ? 'no_database' : undefined);

  /** What a person who has to repair a half made return needs. */
  const keptBy = (r: Journal): { backup?: string; aside?: string } => {
    const aside = asideIn(r.moves) ?? r.dataReturned?.aside;
    return { ...(r.backupId ? { backup: r.backupId } : {}), ...(aside ? { aside } : {}) };
  };

  /** Why Ledge cannot update this OpenRig, or null. */
  async function refusal(located: Awaited<ReturnType<OpenRigPackage['locate']>>): Promise<{ refused: string; command?: string } | null> {
    if ('refused' in located) return { refused: located.refused, ...(located.command ? { command: located.command } : {}) };
    // Without its condition, the unit would start OpenRig on half a package after a restart of the PC. `ledge setup` writes it.
    const unit = await readFile(unitPath, 'utf8').catch(e => (missing(e) ? null : ''));
    if (unit !== null && !unit.split('\n').includes(updatingCondition(files.updating))) return { refused: 'unit_outdated', command: 'ledge setup' };
    if ((await living(located.packageDir)).some(p => !runsFrom(p, located.packageDir))) return { refused: 'other_install' };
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
    await firstTry;
    const failed = <T>(what: string, instead: T) => (e: unknown): T => { log(`openrig: ${what} not read: ${messageOf(e)}`); return instead; };
    const located = await pkg.locate();
    const packageDir = 'packageDir' in located ? located.packageDir : undefined;
    const atWork = run !== undefined && unfinished(run);
    const putBackFailed = run?.phase === 'stuck' && run.reason === 'put_back_failed' && run.at.npm !== '';
    const [up, isNew, list, kept, no] = await Promise.all([
      answering(packageDir).catch(failed('running version', undefined)), putBackFailed ? mayBeNew(run!).catch(() => true) : false, backups.list().catch(failed('backups', [])), keptBytes(),
      atWork ? null : refusal(located).catch(failed('what an update needs', null))
    ]);
    // npm takes the package away for a moment.
    const installed = located.version ?? (atWork ? run!.from : undefined);
    // Never the old version on data the new one may have opened.
    const repair = putBackFailed ? withNode(run!.at.node, { file: run!.at.npm, args: ['i', '-g', '--prefix', run!.at.prefix, `${OPENRIG_PACKAGE}@${run!.opened || (isNew && installed !== run!.from) ? run!.to : run!.from}`] }) : no?.command;
    const told = run ? { ...OpenRigUpdateRunSchema.parse(run), allowed: working ? [] : offered(run, up, located.version), ...(halfReturned(run) ? { halfReturned: true as const, kept: keptBy(run) } : {}) }
      : unread !== undefined ? { from: installed ?? 'unknown', to: installed ?? 'unknown', startedAt: now(), phase: 'stuck' as const, reason: 'journal_unreadable', detail: unread, steps: [], allowed: [] } : undefined;
    return {
      ...(installed ? { installed } : {}), ...(up ? { running: up.version } : {}),
      ...(check.latest ? { latest: check.latest } : {}), ...(check.latest && installed ? { available: isNewer(check.latest, installed) } : {}),
      ...(check.checkedAt !== undefined ? { checkedAt: check.checkedAt } : {}), ...(check.failed ? { checkFailed: true } : {}), notify: check.notify,
      ...(no ? { refused: no.refused } : {}), ...(repair ? { command: repair } : {}),
      backups: list, bytes: list.reduce((sum, b) => sum + b.bytes, kept), ...(told ? { run: told } : {})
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
    delete s.detail; delete s.ms;
    if (detail) s.detail = detail;
  };
  const keepOutput = (r: Journal, said: { output?: string }): void => { if (said.output) r.output = lastLines(r.output ? `${r.output}\n${said.output}` : said.output, OUTPUT_LINES); };

  async function gone(ms = GONE_MS): Promise<boolean> {
    for (const until = now() + ms; ; await sleep(POLL_MS)) {
      if (!(await living()).length) return true;
      if (now() >= until) return false;
    }
  }
  /**
   * Stops OpenRig if it lives; what outlives it. The command's own word is not used: only the processes say whether it is gone.
   * A new version whose start hangs outlives the unit's stop, and may outlive `rig daemon stop`: once npm was at work, a process
   * of our package and our home is then ended by signals. Before, it is a whole OpenRig that will not stop, and it is left alone.
   */
  async function stopped(r: Journal, act: HeldAct): Promise<OpenRigProcess[]> {
    if (!(await living()).length) return [];
    await act({ kind: 'daemon.stop' });
    if (await gone()) return [];
    if (r.replacing) for (const [name, ms] of END_SIGNALS) {
      const ours = (await living()).filter(p => p.home === openrigHome && runsFrom(p, r.at.packageDir));
      for (const p of ours) await signal(p, name);
      if (ours.length && await gone(ms)) return [];
    }
    return living();
  }
  async function mustStop(r: Journal, act: HeldAct): Promise<void> {
    const left = await stopped(r, act);
    if (left.length) throw new Stop('not_stopped', pidsOf(left));
  }
  /** Before each step that needs OpenRig stopped: something else (`rig up` in a terminal, a seat) may have started it. Once is forgiven. Whether it was so. */
  async function alone(r: Journal, act: HeldAct): Promise<boolean> {
    if (!(await living()).length) return false;
    if (r.intruded) throw new Stop('started_meanwhile');
    r.intruded = true;
    await save();
    await mustStop(r, act);
    return true;
  }

  /**
   * Waits for `version` to answer, from a process that is not in `former`. `start`: starts OpenRig first, with the person's
   * choice. `again`: once more if no process is left meanwhile (a former one that was still ending kept the first start from
   * starting anything). A start that is over and left no process is a failure at once: nobody is left to wait for. `ended`: the start
   * command is over, which can be minutes after OpenRig answered (the rigs come back), and whether it went well.
   */
  async function comesUp(r: Journal, act: HeldAct, version: string, o: { start: boolean; again?: boolean; former?: string[] }): Promise<{ up: boolean; ended: Promise<boolean> }> {
    let ended = Promise.resolve(true), over = true, again = o.again ?? false;
    const launch = () => {
      over = false;
      ended = act({ kind: 'daemon.start', ...r.start }).then(
        done => { if (!done.ok) log(`openrig: the start said: ${done.error}`); return done.ok; }, e => { log(`openrig: start failed: ${messageOf(e)}`); return false; }
      ).finally(() => { over = true; });
    };
    const until = now() + START_WAIT_MS;
    let empty = 0;
    if (o.start) launch();
    for (;; await sleep(POLL_MS)) {
      const h = await answering();
      if (h?.version === version && !o.former?.includes(String(h.pid))) return { up: true, ended };
      if (now() >= until) return { up: false, ended };
      // Seen twice: one look may fall between two processes.
      empty = over && !(await living()).length ? empty + 1 : 0;
      if (again && empty) { again = false; empty = 0; launch(); }
      if (empty > 1) return { up: false, ended };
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
    delete r.rigsNotBack;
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
    if (await ended || r.start.restore !== 'last') return;
    // The start may have failed before it asked for the rigs (OpenRig took longer than its unit allows): asked once more, now that
    // it runs. OpenRig itself refuses a rig that is up or on its way.
    if (up && (await act({ kind: 'daemon.start', ...r.start }).catch((e: unknown) => ({ ok: false, error: messageOf(e) }))).ok) return;
    log('openrig: the last rigs may not all be back');
    r.rigsNotBack = true;
    await note();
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
      const backUp = async (): Promise<void> => {
        const made = await backups.make({ from: r.from, to: r.to, db });
        if (!made.ok) throw new Stop('backup_failed', made.reason);
        r.backupId = made.id;
        await markData(r);
      };
      await step('stop', async () => {
        await mark();
        await mustStop(r, act);
      });
      await step('backup', async () => {
        await alone(r, act);
        await backUp();
      });
      await step('install', async () => {
        // The old version worked on its data since the backup, in a seat's hands perhaps: a return to that backup would lose it.
        if (await alone(r, act) || await written(r) === 'yes') {
          await backUp();
          // Not a third time: whoever does it is at work.
          if (await alone(r, act) || await written(r) === 'yes') throw new Stop('started_meanwhile');
        }
        await markData(r);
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
      if (!r.intruded) await stopped(r, act);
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
    if (resumed && stopping && !r.replacing && r.wasRunning) await stopped(r, act);
    if (r.replacing) {
      // Nothing is moved nor started beside an npm that still writes; the next recovery, or the watch, tries again.
      if (r.reason === 'npm_running') return hold(r, r.detail);
      try { await pkg.endScope(r.scope); } catch (e) { return hold(r, messageOf(e)); }
      const lives = (await living()).length > 0;
      // Started by something else beside npm's work: it may be the new version, even if it says nothing.
      if (lives && (await pkg.locate()).version === r.to) {
        r.ready = true;
        return finish(r, 'start_failed', r.reason, r.detail);
      }
      // One that is gone again has left its writes: the old package never goes back on them.
      if (lives || await written(r) !== 'no') {
        Object.assign(r, { mustReturn: true, then: 'failed', cause: r.reason, phase: 'returning' } satisfies Partial<Journal>);
        await note();
        return giveBack(r, act);
      }
      const back = await putBack(r);
      if (!back.ok) { r.then = 'failed'; return finish(r, 'stuck', 'put_back_failed', causeOf(back.detail)); }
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
      if (!halfReturned(r)) { r.ready = true; r.then = 'done'; }
      return finish(r, 'start_failed', reason, detail);
    };
    /** The backups' own word for a disk that is full is `failed`. */
    const whyNot = async (reason: string): Promise<string> => {
      if (reason !== 'failed') return reason;
      const need = r.moves.length ? MOVE_ROOM : COPY_ROOM + ((await backups.list().catch(() => [])).find(b => b.id === r.backupId)?.bytes ?? 0);
      return await backups.freeBytes().catch(() => Infinity) < need ? 'no_space' : reason;
    };
    // An update that failed ends with the reason it failed for.
    if (r.then === 'failed' && r.cause) { r.reason = r.cause; delete r.detail; }
    try {
      if (!r.ready) {
        await mark();
        let left = await stopped(r, act);
        if (left.length) return await notReturned('not_stopped', pidsOf(left));
        // A new version started by hand since the data went back: it may have converted them. From here only the whole return is right.
        if (r.restored && await written(r) !== 'no') { r.restored = false; r.mustReturn = true; }
        if (!r.restored) {
          const moves: MoveJournal = { read: async () => r.moves, plan: async list => { await save({ moves: list }); r.moves = list; } };
          let back = await backups.restore(r.backupId!, moves);
          if (!back.ok && r.moves.length) back = await backups.restore(r.backupId!, moves);
          if (!back.ok) return await notReturned('return_failed', await whyNot(back.reason));
          // Never run again: what OpenRig writes from now on is the person's.
          const aside = asideIn(r.moves);
          r.dataReturned = aside ? { aside } : {};
          r.moves = [];
          r.restored = true;
          await markData(r);
          await save();
        }
        await pkg.endScope(r.scope);
        left = await stopped(r, act);
        if (left.length) return await notReturned('not_stopped', pidsOf(left));
        if (await written(r) === 'yes') return await notReturned('started_meanwhile');
        const back = await putBack(r);
        if (!back.ok) return await notReturned('put_back_failed', causeOf(back.detail));
        r.ready = true;
        await save();
      }
    } catch (e) { r.ready = false; return notReturned('return_failed', causeOf(messageOf(e))); }
    await conclude(r, act, { resumed });
  }

  // ---- Who may begin ---------------------------------------------------------------------------------------------------

  /** Runs `work` alone; the answer comes once `admit` has let it in (and written it), the work goes on after it. */
  async function begin(admit: () => Promise<Journal | null>, work: (r: Journal, act: HeldAct) => Promise<void>): Promise<Answer> {
    await firstTry;
    if (working || unread !== undefined || deps.ledgeUpdating?.()) return 'busy';
    working = true;
    return new Promise(resolve => {
      let answer: Answer = 'busy';
      deps.openrig.exclusive(async act => {
        answer = 'failed';
        const r = await admit(), former = run;
        if (!r) { answer = 'refused'; return true; }
        run = r;
        try { await save(); } catch (e) {
          run = former;
          if (causeOf(messageOf(e)) === 'no_space') answer = 'no_space';
          log(`openrig: ${files.run} not written, nothing done: ${messageOf(e)}`);
          return true;
        }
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

  /** The run that waits for the person, if `what` may be asked of it now. A new version found to answer is the end they hoped for. */
  async function waiting(what: 'retryStart' | 'comeBack'): Promise<Journal | null> {
    if (run?.phase !== 'start_failed') return null;
    const up = await answering(), installed = (await pkg.locate()).version;
    if (offered(run, up, installed).includes(what)) return structuredClone(run);
    if (!halfReturned(run) && installed === run.to && up?.version === run.to) await worksAfterAll(run);
    return null;
  }
  async function worksAfterAll(r: Journal): Promise<void> {
    setStep(r, 'start', 'done');
    r.ready = true;
    await finish(r, 'done');
  }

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
    if (r.reason === 'journal_unreadable') return lookUnreadable(r);
    const up = await answering(), located = await pkg.locate();
    if (working || run !== r) return;
    if (!up) {
      if (r.reason !== 'put_back_failed' || r.opened || located.version === r.from || !await mayBeNew(r) || run !== r) return;
      r.opened = true;
      return note();
    }
    // The process that answers and the package on the disk must agree, or the next start would be another version's.
    if (located.version !== up.version) return;
    if (up.version === r.to) return worksAfterAll(r);
    if (r.phase === 'stuck' && up.version === r.from) return finish(r, r.then === 'returned' ? 'returned' : 'failed', r.then === 'returned' ? undefined : r.reason, r.detail);
    await finish(r, 'failed', 'changed_by_hand', up.version);
  }

  /**
   * An update whose file says nothing sure: said, nothing guessed. The marker stays while there is no whole package or no database:
   * OpenRig would start on half a package, or make itself an empty database.
   */
  async function tellUnreadable(): Promise<void> {
    const detail = await lacking();
    if (!detail && (await living()).length) return unmark();
    const located = await pkg.locate(), version = located.version ?? 'unknown';
    run = {
      from: version, to: version, startedAt: now(), phase: 'stuck', reason: 'journal_unreadable', ...(detail ? { detail } : {}), steps: [],
      at: 'packageDir' in located ? located : { version, packageDir: openrigHome, prefix: '', node: '', npm: '' }, start: {}, scope: '',
      wasRunning: true, intruded: false, replacing: false, ready: true, then: 'failed', moves: [], restored: false
    };
    await note();
    if (!detail) await unmark();
  }
  /** Whether the person has put back what was missing, then whether OpenRig runs. */
  async function lookUnreadable(r: Journal): Promise<void> {
    const detail = await lacking();
    // Another update may have begun meanwhile, with a marker of its own.
    if (run !== r) return;
    if (detail !== r.detail) {
      if (detail) r.detail = detail; else delete r.detail;
      await note();
    }
    if (detail) return;
    const up = await answering();
    if (run !== r) return;
    await (up ? finish(r, 'failed', r.reason) : unmark());
  }

  // ---- The daily check -------------------------------------------------------------------------------------------------

  let checking: Promise<void> | undefined;
  const ask = (): Promise<void> => checking ??= (async () => {
    const at = await pkg.locate();
    if ('refused' in at) return;
    const latest = await pkg.latest(at);
    check.failed = latest === null;
    if (latest !== null) { check.latest = latest; check.checkedAt = now(); await saveCheck().catch(e => log(`openrig: ${files.check} not written: ${messageOf(e)}`)); }
    emit();
  })().catch(e => { check.failed = true; log(`openrig: latest version not read: ${messageOf(e)}`); }).finally(() => { checking = undefined; });
  const askIfDue = (): void => {
    // A date in the future comes from a clock that was wrong: due.
    const since = check.checkedAt === undefined ? Infinity : now() - check.checkedAt;
    if (!closed && check.notify && (since < 0 || since >= CHECK_EVERY_MS)) void ask();
  };
  let daily: NodeJS.Timeout | undefined;

  return {
    view,
    async check() { await firstTry; await ask(); return view(); },
    async setNotify(on) {
      await firstTry;
      const former = check.notify;
      check.notify = on;
      try { await saveCheck(); } catch (e) { check.notify = former; throw e; }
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
      const r = await waiting('retryStart');
      if (!r) return null;
      setStep(r, 'start', 'running');
      delete r.reason; delete r.detail;
      return Object.assign(r, { phase: 'running', ready: true, then: 'done' } as const);
    }, async (r, act) => {
      try {
        const left = await stopped(r, act);
        await (left.length ? finish(r, 'start_failed', 'not_stopped', pidsOf(left)) : conclude(r, act, { again: true }));
      } catch (e) { await finish(r, 'start_failed', 'failed', messageOf(e)); }
    }),
    comeBack: () => begin(async () => {
      const r = await waiting('comeBack');
      if (!r) return null;
      delete r.reason; delete r.detail; delete r.cause;
      return Object.assign(r, { phase: 'returning', then: 'returned' } as const, halfReturned(r) ? {} : { ready: false, moves: [], restored: false });
    }, (r, act) => giveBack(r, act)),
    async backup() {
      await firstTry;
      if (working || unread !== undefined || deps.ledgeUpdating?.()) return 'busy';
      const made = await deps.openrig.exclusive(async () => {
        saving = true;
        try {
          const { version } = await pkg.locate();
          return await backups.make(version ? { from: version } : {});
        } finally { saving = false; }
      });
      emit();
      return made ?? 'busy';
    },
    async removeBackup(id) {
      await firstTry;
      if (working || unread !== undefined) return 'busy';
      const done = await backups.remove(id);
      emit();
      return done;
    },
    async recover() {
      working = true;
      try {
        const { unreadable } = await loading;
        if (closed) return;
        if (run && unfinished(run)) await finishLeft();
        else if (unreadable && existsSync(files.updating)) await tellUnreadable();
        else if (run?.phase === 'stuck' && run.reason === 'journal_unreadable') await lookUnreadable(run);
        else await unmark();
      } catch (e) { await broke(e); }
      finally { working = false; watch(); emit(); }
      if (closed) return;
      askIfDue();
      daily = setInterval(askIfDue, DUE_MS);
      daily.unref();
    },
    running: () => saving || (working && unread === undefined),
    onChange(l) { listeners.add(l); return () => { listeners.delete(l); }; },
    close() { closed = true; clearTimeout(watching); clearInterval(daily); listeners.clear(); }
  };
}
