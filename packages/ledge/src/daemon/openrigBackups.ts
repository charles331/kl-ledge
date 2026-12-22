import { existsSync } from 'node:fs';
import { chmod, copyFile, lstat, mkdir, open, readFile, readdir, readlink, realpath, rename, rm, stat, statfs, symlink, utimes, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import type { CopyResult } from './sqliteCopyWorker.js';

/*
 * Whole, checked backups of OpenRig's data, and their return (#164). A Ledge backup is `backups/ledge-<date>/`: the database
 * (copied through SQLite, its `-wal` included), Studio, the bundled plugins and `ledge.json`. It is written under another name
 * and renamed once checked, so a listed one is whole. What a return replaces is never deleted: it goes to `backups/ledge-aside-<date>/`.
 */

export interface BackupEntry { id: string; at: number; bytes: number; by: 'ledge' | 'hand' | 'aside'; from?: string; to?: string; deletable: boolean }
export interface OpenRigBackups {
  /** Newest first. */
  list(): Promise<BackupEntry[]>;
  make(o: { from?: string; to?: string }): Promise<{ ok: true; id: string } | { ok: false; reason: 'no_database' | 'no_space' | 'not_whole' | 'failed' }>;
  /**
   * Puts `id` back; what it replaces becomes an `aside` entry. Each move goes through `journal` before it is made; run again with
   * the same journal, it finishes. No OpenRig may live meanwhile. After a `failed`, an empty journal says that nothing moved;
   * otherwise the return is half made: run it again before OpenRig starts.
   */
  restore(id: string, journal: MoveJournal): Promise<{ ok: true } | { ok: false; reason: 'not_found' | 'not_ledge' | 'failed' }>;
  remove(id: string): Promise<'removed' | 'not_found' | 'kept'>;
  /** The folder of `id`, for the PC that holds it. */
  folder(id: string): Promise<string | null>;
  freeBytes(): Promise<number>;
}
type Move = { from: string; to: string };
export interface MoveJournal { read(): Promise<Move[]>; /** Replaces the whole list; it is on the disk when this resolves. */ plan(moves: Move[]): Promise<void> }

export interface BackupsDeps {
  openrigHome: string;
  /** The backup of an unfinished update, which cannot be removed. */ keep?: () => Promise<string | null>;
  now?: () => number;
  /** Copies and checks a database; for tests. By default in a worker thread (`sqliteCopyWorker.ts`). */ copy?: (source: string, dest: string) => Promise<CopyResult>;
}

/** What `ledge.json` says. `db`, `parts` and `executable` are what a return needs: where the database goes, what must be there, and which files run (all are saved 0600). */
interface Card { from?: string; to?: string; at: number; bytes: number; db: string; parts: string[]; executable: string[] }
interface Found { id: string; by: BackupEntry['by']; path: string; /** All that counts and goes with it. */ files: string[] }

const DB = 'openrig.sqlite';
const CARD = 'ledge.json';
const PARTS = ['studio', 'plugins'];
/** SQLite's files beside a database: one left beside another database would be read as its own. */
const SIDECARS = ['-wal', '-shm', '-journal'];
const LEDGE = /^ledge-(\d{8}-\d{6})(-\d+)?$/;
const ASIDE = /^ledge-aside-(\d{8}-\d{6})(-\d+)?$/;
const PARTIAL = /^ledge-.+\.partial$/;
const HAND_HOME = /^openrig\.sqlite\.before-/;
const HAND_BACKUPS = /^openrig-before-/;
const SIDECAR = /-(wal|shm|journal)$/;
/** Room left on the disk after a backup, so that it does not fill it. */
const MARGIN = 32 * 1024 * 1024;

const missing = (e: unknown) => (e as NodeJS.ErrnoException).code === 'ENOENT';
const orNull = <T>(p: Promise<T>): Promise<T | null> => p.catch(e => { if (missing(e)) return null; throw e; });
const exists = async (path: string) => (await orNull(lstat(path))) !== null;
const parse = async (path: string): Promise<unknown> => { try { return JSON.parse(await readFile(path, 'utf8')); } catch { return undefined; } };

const stamp = (at: number) => {
  const d = new Date(at), p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
};
const stamped = (s: string) => {
  const n = (from: number, to: number) => Number(s.slice(from, to));
  return new Date(n(0, 4), n(4, 6) - 1, n(6, 8), n(9, 11), n(11, 13), n(13, 15)).getTime();
};

/** Waits until `path` is on the disk: a backup must outlive a power cut. A folder cannot be synced everywhere. */
async function sync(path: string, folder = false): Promise<void> {
  try {
    const f = await open(path, 'r');
    try { await f.sync(); } finally { await f.close(); }
  } catch (e) { if (!folder) throw e; }
}

/** The bytes of a file or of all the files of a folder; links are not followed, and what is gone counts for nothing. */
async function sizeOf(path: string): Promise<number> {
  const s = await orNull(lstat(path));
  if (!s) return 0;
  if (!s.isDirectory()) return s.size;
  let total = 0;
  for (const name of await orNull(readdir(path)) ?? []) total += await sizeOf(join(path, name));
  return total;
}

/**
 * Copies a file or a folder, its links as links. `modeOf` gives each file's and folder's mode, from its path under the root
 * (`''` for the root) and its own mode. `live`: the source is in use, and what goes away during the copy is left out.
 */
async function copyTree(from: string, to: string, modeOf: (path: string, mode: number, folder: boolean) => number, live = false, path = ''): Promise<void> {
  const s = await lstat(from);
  if (s.isSymbolicLink()) return symlink(await readlink(from), to);
  if (s.isFile()) {
    await copyFile(from, to);
    await chmod(to, 0o600);
    await utimes(to, s.atime, s.mtime);
    await sync(to);
    return chmod(to, modeOf(path, s.mode & 0o777, false));
  }
  if (!s.isDirectory()) return; // a socket or a pipe: it belongs to a running process, and holds nothing
  await mkdir(to, { mode: 0o700 });
  for (const name of await readdir(from)) {
    const at = join(from, name);
    try {
      await copyTree(at, join(to, name), modeOf, live, path ? `${path}/${name}` : name);
    } catch (e) {
      if (!live || !missing(e) || await exists(at)) throw e;
    }
  }
  await sync(to, true);
  await chmod(to, modeOf(path, s.mode & 0o777, true));
}

/** Moves `from` to `to`, which does not exist. To another disk, `to` appears whole or not at all, and `from` goes last. */
async function move({ from, to }: Move): Promise<void> {
  await mkdir(dirname(to), { recursive: true, mode: 0o700 });
  try {
    await rename(from, to);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EXDEV') throw e;
    const partial = `${to}.ledge-partial`;
    await rm(partial, { recursive: true, force: true });
    await copyTree(from, partial, (_path, mode) => mode);
    await rename(partial, to);
    await sync(dirname(to), true);
    await rm(from, { recursive: true, force: true });
  }
  await sync(dirname(to), true);
  await sync(dirname(from), true);
}

/** The built daemon has `sqliteCopyWorker.js` beside its bundle (a tsup entry); from the sources, the `.ts` runs through tsx. */
function copyInWorker(source: string, dest: string): Promise<CopyResult> {
  const built = new URL('./sqliteCopyWorker.js', import.meta.url);
  const dev = !existsSync(fileURLToPath(built));
  return new Promise(resolve => {
    const w = new Worker(dev ? new URL('./sqliteCopyWorker.ts', import.meta.url) : built, { workerData: { sqliteCopy: { source, dest } }, ...(dev ? { execArgv: ['--import', 'tsx'] } : {}) });
    let answer: CopyResult = { ok: false, reason: 'failed', detail: 'the copy ended without an answer' };
    w.on('message', (r: CopyResult) => { answer = r; });
    w.on('error', e => { answer = { ok: false, reason: 'failed', detail: e.message }; });
    w.on('exit', () => resolve(answer)); // only then are its files closed
  });
}

export function createOpenRigBackups(deps: BackupsDeps): OpenRigBackups {
  const { openrigHome, keep = async () => null, now = Date.now, copy = copyInWorker } = deps;
  const root = join(openrigHome, 'backups');

  /** What writes goes one at a time: a backup made during a return would save a half of each. */
  let last: Promise<unknown> = Promise.resolve();
  const alone = <T>(job: () => Promise<T>): Promise<T> => {
    const run = last.then(job);
    last = run.catch(() => undefined);
    return run;
  };

  /**
   * The database OpenRig uses: the one `daemon.json` names. OpenRig may take that file away when it stops: then the one its
   * settings name, else its default.
   */
  async function databasePath(): Promise<string> {
    const running = (await parse(join(openrigHome, 'daemon.json')) as { db?: unknown } | null | undefined)?.db;
    const settings = (await parse(join(openrigHome, 'config.json')) as { db?: { path?: unknown } | null } | null | undefined)?.db?.path;
    return [running, settings].find((p): p is string => typeof p === 'string' && isAbsolute(p)) ?? join(openrigHome, DB);
  }

  /** The backups there are. An id is only ever compared with these names, so none leads elsewhere. */
  async function scan(): Promise<Found[]> {
    const found: Found[] = [];
    const inHome = await orNull(readdir(openrigHome, { withFileTypes: true })) ?? [];
    for (const { name } of inHome.filter(e => e.isFile() && HAND_HOME.test(e.name) && !SIDECAR.test(e.name))) {
      // Two ways to name a copy's `-wal`: after the whole name, or after `openrig.sqlite`.
      const files = [name, ...SIDECARS.flatMap(s => [name + s, DB + s + name.slice(DB.length)])];
      found.push({ id: name, by: 'hand', path: join(openrigHome, name), files: files.map(f => join(openrigHome, f)) });
    }
    for (const e of await orNull(readdir(root, { withFileTypes: true })) ?? []) {
      const path = join(root, e.name);
      if (e.isDirectory() && LEDGE.test(e.name)) found.push({ id: e.name, by: 'ledge', path, files: [path] });
      else if (e.isDirectory() && ASIDE.test(e.name)) found.push({ id: e.name, by: 'aside', path, files: [path] });
      else if ((e.isFile() || e.isDirectory()) && HAND_BACKUPS.test(e.name) && !SIDECAR.test(e.name)) found.push({ id: e.name, by: 'hand', path, files: ['', ...SIDECARS].map(s => path + s) });
    }
    return found;
  }
  const find = async (id: string) => (await scan()).find(f => f.id === id);

  async function card(f: Found): Promise<Card | null> {
    const c = await parse(join(f.path, CARD)) as Partial<Card> | null | undefined;
    const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every(s => typeof s === 'string');
    if (!c || typeof c.at !== 'number' || typeof c.bytes !== 'number' || typeof c.db !== 'string' || !isAbsolute(c.db) || !strings(c.parts) || !strings(c.executable)) return null;
    return { at: c.at, bytes: c.bytes, db: c.db, parts: c.parts, executable: c.executable, ...(typeof c.from === 'string' ? { from: c.from } : {}), ...(typeof c.to === 'string' ? { to: c.to } : {}) };
  }

  async function entry(f: Found, kept: string | null): Promise<BackupEntry | null> {
    const base = { id: f.id, by: f.by, deletable: f.id !== kept };
    const c = f.by === 'ledge' ? await card(f) : null;
    if (c) return { ...base, at: c.at, bytes: c.bytes, ...(c.from !== undefined ? { from: c.from } : {}), ...(c.to !== undefined ? { to: c.to } : {}) };
    const s = await orNull(lstat(f.path));
    if (!s) return null;
    const date = (LEDGE.exec(f.id) ?? ASIDE.exec(f.id))?.[1];
    let bytes = 0;
    for (const file of f.files) bytes += await sizeOf(file);
    return { ...base, at: date ? stamped(date) : Math.round(s.mtimeMs), bytes };
  }

  /** `<prefix><date>`, with a number when that second already has one. */
  async function freeName(prefix: string, at = now()): Promise<string> {
    const name = prefix + stamp(at);
    for (let n = 1; ; n++) {
      const id = n === 1 ? name : `${name}-${n}`;
      if (!await exists(join(root, id))) return id;
    }
  }

  async function make({ from, to }: { from?: string; to?: string }): ReturnType<OpenRigBackups['make']> {
    const at = now();
    let partial: string | undefined;
    try {
      const db = await orNull(realpath(await databasePath()));
      if (!db || !(await stat(db)).isFile()) return { ok: false, reason: 'no_database' };
      await mkdir(root, { recursive: true, mode: 0o700 });
      for (const name of await readdir(root)) if (PARTIAL.test(name)) await rm(join(root, name), { recursive: true, force: true }); // a dead Ledge's

      // The folder itself may be a link: it is what the link leads to that must be saved. Links inside are copied as links.
      const parts: Array<{ name: string; path: string }> = [];
      for (const name of PARTS) { const path = await orNull(realpath(join(openrigHome, name))); if (path) parts.push({ name, path }); }
      let needed = MARGIN;
      for (const path of [db, `${db}-wal`, ...parts.map(p => p.path)]) needed += await sizeOf(path);
      if (await freeBytes() < needed) return { ok: false, reason: 'no_space' };

      const id = await freeName('ledge-', at);
      partial = join(root, `${id}.partial`);
      await mkdir(partial, { mode: 0o700 });
      const copied = await copy(db, join(partial, DB));
      if (!copied.ok) {
        console.error(`openrig: database not saved: ${copied.reason}${copied.detail ? ` (${copied.detail})` : ''}`);
        return { ok: false, reason: copied.reason };
      }
      await chmod(join(partial, DB), 0o600);
      await sync(join(partial, DB));
      const executable: string[] = [];
      for (const { name, path } of parts) {
        await copyTree(path, join(partial, name), (inside, mode, folder) => {
          if (folder) return 0o700;
          if (mode & 0o100) executable.push(`${name}/${inside}`);
          return 0o600;
        }, true);
      }
      const about: Card = { ...(from !== undefined ? { from } : {}), ...(to !== undefined ? { to } : {}), at, bytes: await sizeOf(partial), db, parts: parts.map(p => p.name), executable };
      await writeFile(join(partial, CARD), JSON.stringify(about, null, 2), { mode: 0o600 });
      await sync(join(partial, CARD));
      await sync(partial, true);
      await rename(partial, join(root, id));
      partial = undefined;
      await sync(root, true);
      return { ok: true, id };
    } catch (e) {
      console.error(`openrig: backup not made: ${(e as Error).message}`);
      const { code } = e as NodeJS.ErrnoException;
      return { ok: false, reason: code === 'ENOSPC' || code === 'EDQUOT' ? 'no_space' : 'failed' };
    } finally {
      if (partial) await rm(partial, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  /** Copies the backup to `staging`, checked and with the modes it runs with, and lists the moves: everything current aside, then the copy in, the database last. */
  async function prepare(f: Found, staging: string): Promise<Move[] | null> {
    const about = await card(f);
    if (!about) return null;
    for (const name of about.parts) if (!PARTS.includes(name) || !(await orNull(lstat(join(f.path, name))))?.isDirectory()) return null;
    await mkdir(staging, { mode: 0o700 });
    const copied = await copy(join(f.path, DB), join(staging, DB));
    if (!copied.ok) return null;
    await sync(join(staging, DB));
    const executable = new Set(about.executable);
    for (const name of about.parts) await copyTree(join(f.path, name), join(staging, name), (inside, _mode, folder) => folder || executable.has(`${name}/${inside}`) ? 0o755 : 0o644);
    await sync(staging, true);
    await sync(root, true);

    const aside = join(root, await freeName('ledge-aside-'));
    const current = [...['', ...SIDECARS].map(s => ({ from: about.db + s, to: join(aside, DB + s) })), ...PARTS.map(name => ({ from: join(openrigHome, name), to: join(aside, name) }))];
    const moves: Move[] = [];
    for (const m of current) if (await exists(m.from)) moves.push(m);
    for (const name of about.parts) moves.push({ from: join(staging, name), to: join(openrigHome, name) });
    return [...moves, { from: join(staging, DB), to: about.db }];
  }

  /**
   * Makes the moves not made yet. A move in is made once its copy has left `staging`, a move aside once its place there is taken;
   * so a return that ended does nothing more, whatever OpenRig wrote since. What stands where a copy goes (something made it
   * after the current one was set aside) is set aside too, never written over.
   */
  async function finish(moves: Move[], staging: string, journal: MoveJournal): Promise<void> {
    const movesIn = (m: Move) => m.from.startsWith(staging + sep);
    for (let i = 0; i < moves.length;) {
      const m = moves[i]!;
      if (!await exists(m.from) || (!movesIn(m) && await exists(m.to))) { i++; continue; }
      if (movesIn(m)) {
        const name = basename(m.from);
        const standing: string[] = [];
        for (const s of name === DB ? ['', ...SIDECARS] : ['']) if (await exists(m.to + s)) standing.push(s);
        if (standing.length) {
          const known = moves.map(o => o.to).find(to => ASIDE.test(basename(dirname(to))) && dirname(dirname(to)) === root);
          const aside = known ? dirname(known) : join(root, await freeName('ledge-aside-'));
          let n = 1;
          while (await exists(join(aside, `other-${n}`)) || moves.some(o => o.to.startsWith(join(aside, `other-${n}`) + sep))) n++;
          moves.splice(i, 0, ...standing.map(s => ({ from: m.to + s, to: join(aside, `other-${n}`, name + s) })));
          await journal.plan(moves);
          continue;
        }
      }
      await move(m);
      i++;
    }
    for (const m of moves) if (!movesIn(m) && basename(m.to).startsWith(DB) && await exists(m.to)) await chmod(m.to, 0o600);
    await rm(staging, { recursive: true, force: true });
  }

  async function restore(id: string, journal: MoveJournal): ReturnType<OpenRigBackups['restore']> {
    try {
      const staging = join(root, `${id}.restoring`);
      let moves = await journal.read();
      if (moves.length) {
        if (!LEDGE.test(id) || !moves.some(m => m.from === join(staging, DB))) return { ok: false, reason: 'failed' };
      } else {
        const f = await find(id);
        if (!f) return { ok: false, reason: 'not_found' };
        if (f.by !== 'ledge') return { ok: false, reason: 'not_ledge' };
        await rm(staging, { recursive: true, force: true }); // of a return that died before its first move
        let planned: Move[] | null = null;
        try { planned = await prepare(f, staging); } finally { if (!planned) await rm(staging, { recursive: true, force: true }); }
        if (!planned) { console.error(`openrig: ${id} is damaged or incomplete, not put back`); return { ok: false, reason: 'failed' }; }
        moves = planned;
        await journal.plan(moves);
      }
      await finish([...moves], staging, journal);
      return { ok: true };
    } catch (e) {
      console.error(`openrig: return to ${id} not finished: ${(e as Error).message}`);
      return { ok: false, reason: 'failed' };
    }
  }

  async function remove(id: string): ReturnType<OpenRigBackups['remove']> {
    const f = await find(id);
    if (!f) return 'not_found';
    if (await keep() === id) return 'kept';
    if (f.by === 'hand') {
      for (const file of [...f.files].reverse()) await rm(file, { recursive: true, force: true }); // the copy itself last: it is what lists the others
    } else {
      // Renamed first: a removal cut short must not leave a half that is listed as good. The next backup clears it.
      const gone = join(root, `${id}.partial`);
      await rename(f.path, gone);
      await rm(gone, { recursive: true, force: true });
    }
    return 'removed';
  }

  async function freeBytes(): Promise<number> {
    const s = await statfs(openrigHome);
    return s.bavail * s.bsize;
  }

  return {
    async list() {
      const kept = await keep();
      const all = await Promise.all((await scan()).map(f => entry(f, kept)));
      return all.filter(e => e !== null).sort((a, b) => b.at - a.at);
    },
    make: o => alone(() => make(o)),
    restore: (id, journal) => alone(() => restore(id, journal)),
    remove: id => alone(() => remove(id)),
    async folder(id) {
      const f = await find(id);
      return f ? ((await orNull(lstat(f.path)))?.isDirectory() ? f.path : dirname(f.path)) : null;
    },
    freeBytes
  };
}
