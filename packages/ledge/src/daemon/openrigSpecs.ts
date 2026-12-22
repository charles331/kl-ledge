import { createHash } from 'node:crypto';
import { constants, readFileSync } from 'node:fs';
import { lstat, mkdir, open, readdir, readFile, readlink, realpath, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, extname, isAbsolute, join, resolve, sep } from 'node:path';
import { parse as parseYaml, YAMLParseError } from 'yaml';
import { COORDINATOR_RIG, KERNEL_RIG, type Project, type SpecCheck, type SpecDetail, type SpecEntry, type SpecGroup, type SpecList, type SpecPod } from '@ledge/protocol';
import { renameRetry } from '../fs-retry.js';
import { log } from '../log.js';
import { failure, specSource, type RigRun } from './openrig.js';
import { specPods } from './rigSpec.js';

/**
 * « OpenRig › Spécifications » (#164): every team spec of this machine, each one its file. Two specs may bear one name, so a spec is
 * known by an id made of its file's real path, and a front can only name an id of this list: it never makes the daemon read, check
 * or launch a path of its own. Each file is looked at again at every ask, and parsed again once it has changed.
 */
export interface OpenRigSpecs {
  list(): Promise<SpecList>;
  /** Null when the id is not in the current list (never was, or its file is gone), rejects when a folder that could hold it was not
   *  read; so for `resolve` and `validate`. */
  detail(id: string): Promise<SpecDetail | null>;
  resolve(id: string): Promise<SpecEntry | null>;
  /** Rejects with `not_a_rig_spec`, `not_installed` or `failed` when OpenRig gave no verdict: that is neither a good nor a bad spec. */
  validate(id: string): Promise<SpecCheck | null>;
  /** Whether the projects' folders are read; rejects, and changes nothing, when the choice cannot be kept. */
  setSearch(on: boolean): Promise<void>;
}

/** The code a failed `validate` is answered with: one of its own, or `failed` for any other error, whose words may name a path. */
export const specErrorCode = (e: unknown): string => (e instanceof Error && (e.message === 'not_a_rig_spec' || e.message === 'not_installed') ? e.message : 'failed');

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? v as Json : {});
const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
const json = (text: string): unknown => { try { return JSON.parse(text); } catch { return undefined; } };

const RIG_MS = 15_000;
/** The biggest spec that is read. A real one is a few KB. */
const SPEC_MAX_BYTES = 256 * 1024;
/** The most YAML marks (line ends, brackets, commas, quotes…) of a spec that is parsed: six times the biggest real one's.
 *  The parser holds the daemon while it works, and its time grows with the square of these, not with the text between them. */
const MARKS_MAX = 3000;
const MARK = /[\n\r[\]{},&*!|>%@"'`\\]|[-?:](?=\s)|#/g;
/** The most pods and seats of a spec, which aliases could multiply far beyond what its text says. */
const PODS_MAX = 100, SEATS_MAX = 500;
/** The most files read in one `openrig/` folder. */
const FOLDER_FILES_MAX = 200;
/** How long the library's list serves the asks about one spec, which a front on show repeats every 2 s. */
const LIBRARY_TTL_MS = 10_000;
/** The most files and folders looked at under one library folder. */
const WALK_MAX = 20_000;
/** The most parsed files kept. */
const PARSED_MAX = 2000;
/** The folders OpenRig's own library does not enter. */
const SKIPPED = new Set(['.worktrees', 'node_modules', '.git', 'dist', 'build', '.turbo', '.next']);

/** How long the reading of one folder is waited for. */
const FOLDER_MS = 2000;
/** The folders read at once. A read that never answers keeps one of libuv's 4 threads for good (scan.ts), so they have three lanes:
 *  the other mounts (a drive, a share), which may no longer answer, one place each and two in all; the folders on the mount of `/` or
 *  of the home folder, which the first never hold; and OpenRig's own library, which neither hides. Where the system does not tell its
 *  mounts, every folder but the library is in the first lane, under its own name. */
const FAR_AT_ONCE = 2, HERE_AT_ONCE = 1, NEAR_AT_ONCE = 1;
/** How long the mount points are kept: the time of one ask. */
const MOUNTS_TTL_MS = 1000;

type FileEntry = { name: string; isDirectory(): boolean; isFile(): boolean };
export interface SpecFile { size: number; mtimeMs: number; ctimeMs: number; /** Null when it holds more than `max` bytes. */ text(max: number): Promise<string | null>; close(): Promise<void> }
/** The files as they are read, one call at a time in each folder; tests give their own. */
export interface SpecIo {
  /** The mount points, read without touching them; null when the system does not tell them. */ mounts(): Promise<string[] | null>;
  realpath(path: string): Promise<string>; readlink(path: string): Promise<string>; lstat(path: string): Promise<{ isFile(): boolean; isDirectory(): boolean }>; readdir(path: string): Promise<FileEntry[]>;
  /** A regular file, never through a link, and without waiting for a pipe's other end; null when it is anything else. */ open(path: string): Promise<SpecFile | null>;
}
/** The mount points in the text of `/proc/self/mountinfo`, where a space, a tab, a line end and a backslash are written in octal. */
export const mountPoints = (text: string): string[] => text.split('\n').map(l => l.split(' ')[4]).filter(m => m !== undefined).map(m => m.replace(/\\([0-7]{3})/g, (_, o: string) => String.fromCharCode(parseInt(o, 8))));
export const realIo: SpecIo = {
  mounts: () => readFile('/proc/self/mountinfo', 'utf8').then(text => { const all = mountPoints(text); return all.includes('/') ? all : null; }, () => null),
  realpath: path => realpath(path), readlink: path => readlink(path), lstat: path => lstat(path), readdir: path => readdir(path, { withFileTypes: true }),
  async open(path) {
    // Neither flag exists on Windows.
    const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    const st = await file.stat().catch(async e => { await file.close(); throw e; });
    if (!st.isFile()) { await file.close(); return null; }
    return {
      size: st.size, mtimeMs: st.mtimeMs, ctimeMs: st.ctimeMs, close: () => file.close(),
      async text(max) {
        const bytes = Buffer.alloc(Math.min(st.size, max) + 1);
        let length = 0;
        while (length < bytes.length) { const { bytesRead } = await file.read(bytes, length, bytes.length - length, length); if (bytesRead === 0) break; length += bytesRead; }
        return length > max ? null : bytes.toString('utf8', 0, length);
      }
    };
  }
};

/** `stalled`: the folder did not answer in time, now or before; `starved`: it was not tried, folders that do not answer hold every place. */
type Outcome<T> = { ok: true; value: T; /** False when the read stopped for want of time. */ whole: boolean } | { ok: false; why: 'stalled' | 'starved' };
interface Lane { /** `folder`: a folder or a whole mount; `expired`: time to stop and give what was found so far. */ run<T>(folder: string, read: (expired: () => boolean) => Promise<T>): Promise<Outcome<T>> }

/** Reads `max` folders at once, one read at a time in each. A read that does not end within `ms` is no longer waited for but keeps
 *  its place, and its folder is not entered again, until it ends. */
function createLane(max: number, ms: number): Lane {
  const places = new Map<string, { stalled: boolean }>(), told = new Set<string>();
  let waiting: Array<() => void> = [];
  const wake = () => { const all = waiting; waiting = []; for (const go of all) go(); };
  return {
    async run(folder, read) {
      for (;;) {
        const same = places.get(folder);
        if (same?.stalled) return { ok: false, why: 'stalled' };
        if (!same && places.size < max) break;
        if (!same && [...places.values()].every(p => p.stalled)) return { ok: false, why: 'starved' };
        await new Promise<void>(go => { waiting.push(go); });
      }
      const place = { stalled: false }, stopAt = Date.now() + ms * 0.75;
      let whole = true;
      places.set(folder, place);
      const work = read(() => { if (Date.now() < stopAt) return false; whole = false; return true; }).finally(() => { places.delete(folder); told.delete(folder); wake(); });
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<null>(res => { timer = setTimeout(() => res(null), ms); });
      try {
        const value = await Promise.race([work.then(v => ({ v })), late]);
        if (value) return { ok: true, value: value.v, whole };
      } finally { clearTimeout(timer); }
      place.stalled = true;
      work.catch(() => undefined);
      if (!told.has(folder)) { told.add(folder); log(`openrig: ${folder} does not answer, its specs are left out until it does`); }
      wake();
      return { ok: false, why: 'stalled' };
    }
  };
}

export const specId = (realPath: string): string => createHash('sha256').update(realPath).digest('hex').slice(0, 16);
const under = (path: string, dir: string): boolean => path === dir || path.startsWith(dir.endsWith(sep) ? dir : dir + sep);
const mountOf = (points: readonly string[], path: string): string => points.reduce((best, m) => (m.length > best.length && under(path, m) ? m : best), '/');
/** The first mount on the way to `path` that is not in `known`, links followed as far as there; null when there is none. Nothing on
 *  that mount is touched. `links`: those already looked at. */
async function otherMount(io: SpecIo, points: readonly string[], known: ReadonlySet<string>, path: string, links: Map<string, string | null>): Promise<string | null> {
  let at = '/', hops = 0;
  for (const parts = resolve(path).split('/').filter(Boolean); parts.length > 0;) {
    const part = parts.shift()!, next = join(at, part), mount = mountOf(points, next);
    if (!known.has(mount)) return mount;
    let link = part === '..' ? null : links.get(next);
    if (link === undefined) { link = await io.readlink(next).catch(() => null); links.set(next, link); }
    if (link === null) { at = next; continue; }
    if (++hops > 40) return null; // a loop, which the system refuses too
    parts.unshift(...link.split('/').filter(x => x !== '' && x !== '.'));
    if (link.startsWith('/')) at = '/';
  }
  return null;
}

/** A file to show, by its real path. `listed`: OpenRig's library names it a spec, so it is shown whatever it holds. `like`: its name
 *  or its folder's says a team spec (before links were followed); `rig`: it is named `rig.yaml`. */
interface Source { path: string; group: SpecGroup; name?: string; listed?: boolean; like: boolean; rig: boolean }
interface Found { entry: SpecEntry; text: string; pods: SpecPod[]; policy?: string }
/** What a file held when it had these dates and this size. `ctimeMs` cannot be set back, unlike `mtimeMs`. */
interface Parsed { mtimeMs: number; ctimeMs: number; size: number; name?: string; pods: SpecPod[]; policy?: string; /** It has a `pods` key. */ team: boolean; unreadable?: NonNullable<SpecEntry['unreadable']> }

/** The name written in a text that does not parse. */
function writtenName(text: string): string | undefined {
  const written = /^name:[ \t]*(?:"([^"\n]+)"|'([^'\n]+)'|([^\s#"'][^#\n]*))/m.exec(text);
  return (written?.[1] ?? written?.[2] ?? written?.[3])?.trim().slice(0, 200) || undefined;
}
/** A spec without a name is named after its file: `team.yaml` is `team`, `story-qa/rig.yaml` is `story-qa`, and a repository's
 *  `openrig/rig.yaml` has the repository folder's name. */
function fileName(path: string): string {
  const stem = basename(path, extname(path)), dir = dirname(path);
  return stem !== 'rig' ? stem : basename(dir) !== 'openrig' ? basename(dir) : basename(dirname(dir)) || stem;
}

const isRig = (file: string): boolean => /^rig\.ya?ml$/.test(basename(file));
/** The source `file` is, before its links are followed: one that looks like a team spec stays in the list when it cannot be read as one. */
const sourceOf = (file: string, path: string, group: SpecGroup, more: { name?: string; listed?: boolean } = {}): Source =>
  ({ path, group, ...more, rig: isRig(file), like: isRig(file) || basename(dirname(file)) === 'openrig' });

/** What a text holds, parsed only when that cannot hold the daemon for long. */
function parseText(text: string): Omit<Parsed, 'mtimeMs' | 'ctimeMs' | 'size'> {
  const bad = (message: string, line?: number) => { const name = writtenName(text); return { ...(name ? { name } : {}), pods: [], team: true, unreadable: { ...(line !== undefined ? { line } : {}), message } }; };
  MARK.lastIndex = 0;
  for (let n = 0; MARK.exec(text) !== null;) if (++n > MARKS_MAX) return bad('too_large');
  let doc: Json;
  // Without `prettyErrors`: it goes through the whole line for each error.
  try { doc = obj(parseYaml(text, { logLevel: 'error', prettyErrors: false })); } catch (e) {
    const line = e instanceof YAMLParseError ? text.slice(0, e.pos[0]).split('\n').length : undefined;
    return bad(((e as Error).message ?? String(e)).split('\n')[0]!.slice(0, 300), line);
  }
  const listed = Array.isArray(doc.pods) ? doc.pods : [];
  const seats = listed.reduce((n: number, p) => { const m = obj(p).members; return n + (Array.isArray(m) ? m.length : 0); }, 0);
  if (listed.length > PODS_MAX || seats > SEATS_MAX) return bad('too_large');
  const pods = specPods(doc), name = str(doc.name)?.slice(0, 200), policy = str(doc.permission_policy);
  // Written once each, these cannot be longer than the text they come from: only aliases repeat them.
  let length = 0;
  for (const p of pods) { length += p.id.length + (p.label?.length ?? 0); for (const m of p.members) length += m.id.length + (m.model?.length ?? 0) + (m.ref?.length ?? 0) + (m.policy?.length ?? 0) + (m.cwd?.length ?? 0); }
  if (length > text.length) return bad('too_large');
  return { ...(name ? { name } : {}), pods, ...(policy ? { policy } : {}), team: 'pods' in doc };
}

type Reader = ReturnType<typeof createReader>;
/** Reads one file at a time, keeping what each held for as long as its dates and size stay. */
function createReader() {
  const kept = new Map<string, Parsed>();
  const keep = (path: string, p: Parsed): Parsed => {
    kept.delete(path); kept.set(path, p);
    while (kept.size > PARSED_MAX) kept.delete(kept.keys().next().value!);
    return p;
  };
  const found = (s: Source, p: Parsed, text: string): Found | null => {
    // An `openrig/` folder may hold other YAML files; one with `pods`, named `rig.yaml` or listed by the library is a team spec gone wrong.
    const wrong = p.unreadable ?? (s.group === 'agent' || p.pods.length > 0 ? undefined : s.listed || s.rig || p.team ? { message: 'not_a_rig_spec' } : null);
    if (wrong === null || (wrong && !s.listed && !s.like)) return null;
    const name = p.unreadable || s.group === 'agent' ? s.name ?? p.name ?? fileName(s.path) : p.name ?? s.name ?? fileName(s.path);
    return {
      entry: { id: specId(s.path), name, group: s.group, path: s.path, ...(p.size >= 0 ? { mtime: Math.trunc(p.mtimeMs) } : {}), ...(wrong ? { unreadable: wrong } : {}) },
      text, pods: wrong ? [] : p.pods, ...(!wrong && p.policy ? { policy: p.policy } : {})
    };
  };
  return {
    /** The file as it is now, with its text when asked; null when it is gone, is no plain file, or is a YAML that is no team spec. */
    async read(io: SpecIo, s: Source, withText: boolean): Promise<Found | null> {
      const none = { pods: [], team: true };
      let file: SpecFile | null;
      try { file = await io.open(s.path); } catch (e) {
        const code = (e as NodeJS.ErrnoException).code;
        return code === 'EACCES' || code === 'EPERM' ? found(s, { mtimeMs: 0, ctimeMs: 0, size: -1, ...none, unreadable: { message: 'no_access' } }, '') : null;
      }
      if (!file) return null;
      try {
        const { mtimeMs, ctimeMs, size } = file, stamp = { mtimeMs, ctimeMs, size }, old = kept.get(s.path), same = old?.mtimeMs === mtimeMs && old.ctimeMs === ctimeMs && old.size === size ? old : undefined;
        const tooLarge: Parsed = { ...stamp, ...none, unreadable: { message: 'too_large' } };
        if (size > SPEC_MAX_BYTES) return found(s, tooLarge, '');
        if (s.group === 'agent' ? !withText : same && !withText) return found(s, same ?? { ...stamp, ...none }, '');
        const text = await file.text(SPEC_MAX_BYTES);
        if (text === null) return found(s, tooLarge, '');
        if (s.group === 'agent') return found(s, { ...stamp, ...none }, text);
        return found(s, same ?? keep(s.path, { ...stamp, ...parseText(text) }), text);
      } catch { return found(s, { mtimeMs: 0, ctimeMs: 0, size: -1, ...none, unreadable: { message: 'no_access' } }, ''); } finally { await file.close().catch(() => undefined); }
    },
    /** What was last read of it, without its text; null when nothing was. */
    last(s: Source): Found | null { const p = kept.get(s.path); return p ? found(s, p, '') : null; }
  };
}

/** The text of one of Git's own small files; null when it is none. */
async function gitFile(io: SpecIo, path: string): Promise<string | null> {
  const file = await io.open(path).catch(() => null);
  if (!file) return null;
  try { return await file.text(4096); } catch { return null; } finally { await file.close().catch(() => undefined); }
}

/** The main folder of the repository when `folder` is in a linked worktree of it (the same subfolder there), read from Git's own
 *  files; `folder` itself otherwise, for a submodule and for a bare repository too. The repository must name this worktree as its
 *  own: a `.git` file that only claims one does not make another folder be read. */
async function mainFolder(io: SpecIo, folder: string): Promise<string> {
  for (let top = folder; ; top = dirname(top)) {
    const git = join(top, '.git'), st = await io.lstat(git).catch(() => null);
    if (st?.isFile()) {
      const named = /^gitdir: (.+)$/m.exec(await gitFile(io, git) ?? '')?.[1]?.trim(), dir = named === undefined ? null : resolve(top, named);
      const common = dir === null ? null : await gitFile(io, join(dir, 'commondir'));
      if (dir === null || common === null) return folder;
      const shared = resolve(dir, common.trim()), back = (await gitFile(io, join(dir, 'gitdir')))?.trim();
      const mine = back ? await io.realpath(resolve(dir, back)).catch(() => null) : null;
      return mine === git && basename(shared) === '.git' ? join(dirname(shared), folder.slice(top.length)) : folder;
    }
    if (st || dirname(top) === top) return folder;
  }
}

/** The files of `folder/openrig/*.yaml`, not deeper, those that a link takes out of the folder left out; none when it is missing or
 *  cannot be read. */
async function inFolder(io: SpecIo, folder: string, expired: () => boolean): Promise<Source[]> {
  const dir = await io.realpath(folder).catch(() => null), at = join(folder, 'openrig');
  // Checked before it is listed: an `openrig` that is a link out of the folder is not even opened.
  const real = dir === null ? null : await io.realpath(at).catch(() => null);
  if (dir === null || real === null || !under(real, dir)) return [];
  const names = (await io.readdir(at).catch(() => [])).map(e => e.name).filter(n => n.endsWith('.yaml')).sort(), out: Source[] = [];
  if (names.length > FOLDER_FILES_MAX) log(`openrig: ${at} holds ${names.length} YAML files, only the first ${FOLDER_FILES_MAX} are read`);
  for (const name of names.slice(0, FOLDER_FILES_MAX)) {
    if (expired()) { log(`openrig: ${at} is slow, only its first files are read`); break; }
    const file = join(at, name), path = await io.realpath(file).catch(() => null);
    if (path !== null && under(path, dir)) out.push(sourceOf(file, path, 'repo'));
  }
  return out;
}

/** The YAML files under a library folder, links not followed, as OpenRig walks it. */
async function yamlUnder(io: SpecIo, root: string, expired: () => boolean): Promise<Source[]> {
  const top = await io.realpath(root).catch(() => null), out: Source[] = [], left = top === null ? [] : [top];
  for (let seen = 0, dir = left.pop(); dir !== undefined; dir = left.pop()) {
    for (const e of await io.readdir(dir).catch(() => [])) {
      if (++seen > WALK_MAX || expired()) { log(`openrig: ${root} is slow or holds too many files, its specs were not all looked for`); return out; }
      const path = join(dir, e.name);
      if (e.isDirectory()) { if (!SKIPPED.has(e.name)) left.push(path); }
      else if (e.isFile() && /\.ya?ml$/.test(e.name)) out.push(sourceOf(path, path, 'user'));
    }
  }
  return out;
}

/** Files read together, all under `folder` or on its mount; `library`: they are in OpenRig's own lane. */
interface Batch { folder: string; library?: boolean; files: Source[] }
/** What was read of a batch or of a folder; `whole` when nothing of it was left out or taken from an earlier read. */
interface Read<T> { value: T; whole: boolean }
/** A repository of the projects' folders: its main folder's files, then those of each worktree the projects name. */
interface Repo { project: string; batches: Batch[] }

/** The folder a member starts in, as OpenRig resolves it from the spec's own; as written when it holds a variable, which only OpenRig knows. */
function folderOf(cwd: string, dir: string, home: string): string {
  if (cwd.includes('$')) return cwd;
  return cwd === '~' ? home : /^~[/\\]/.test(cwd) ? join(home, cwd.slice(2)) : resolve(dir, cwd);
}

export function createSpecs(deps: {
  run: RigRun; /** The projects as they are now. */ projects(): readonly Project[];
  /** Where the choice of `setSearch` is kept. */ settingsFile: string;
  /** Tests: the files, and how long a folder is waited for. */ io?: Partial<SpecIo>; ms?: number;
  home?: string; openrigHome?: string; /** Where Ledge writes its own rigs' specs. */ rigsDir?: string; now?: () => number;
}): OpenRigSpecs {
  const { run, settingsFile } = deps, now = deps.now ?? Date.now, home = deps.home ?? homedir();
  const openrigHome = deps.openrigHome ?? process.env.OPENRIG_HOME ?? join(home, '.openrig');
  const rigsDir = deps.rigsDir ?? join(home, '.ledge', 'rigs');
  let searchRepos = (() => { try { return obj(JSON.parse(readFileSync(settingsFile, 'utf8'))).searchRepos !== false; } catch { return true; } })();
  let writing: Promise<unknown> = Promise.resolve();
  const io: SpecIo = { ...realIo, ...deps.io }, ms = deps.ms ?? FOLDER_MS;
  const far = createLane(FAR_AT_ONCE, ms), here = createLane(HERE_AT_ONCE, ms), near = createLane(NEAR_AT_ONCE, ms);
  const reader: Reader = createReader();
  const checks = new Map<string, SpecCheck>();

  let mounted: { at: number; points: Promise<string[] | null> } | undefined;
  /** The mount points, and those Ledge itself lives on; null when the system does not tell them. */
  async function mounts(): Promise<{ points: string[]; own: Set<string> } | null> {
    if (!mounted || Date.now() - mounted.at >= MOUNTS_TTL_MS) mounted = { at: Date.now(), points: io.mounts() };
    const points = await mounted.points;
    return points && { points, own: new Set(['/', mountOf(points, home)]) };
  }
  /** Reads `folder` in its lane. The files `read` is given stop before a mount it was not started for (a link, a worktree's
   *  repository): it is then started again in that mount's place, so that no other place is ever held by it. */
  async function readIn<T>(folder: string, library: boolean, read: (io: SpecIo, expired: () => boolean) => Promise<T>): Promise<Outcome<T>> {
    const m = await mounts(), own = library ? near : m ? here : far;
    if (!m) return own.run(folder, expired => read(io, expired));
    const known = new Set(m.own), links = new Map<string, string | null>();
    for (let mount = await otherMount(io, m.points, known, folder, links); ;) {
      if (mount !== null) known.add(mount);
      let other: string | null = null;
      const within = <R>(call: (path: string) => Promise<R>) => async (path: string): Promise<R> => {
        const met = await otherMount(io, m.points, known, path, links);
        if (met === null) return call(path);
        other = met;
        throw new Error('on another mount');
      };
      const guarded: SpecIo = { mounts: io.mounts, realpath: within(io.realpath), readlink: within(io.readlink), lstat: within(io.lstat), readdir: within(io.readdir), open: within(io.open) };
      const got: Outcome<T> = await (mount === null ? own : far).run(mount ?? folder, expired => read(guarded, expired));
      if (!got.ok || other === null) return got;
      mount = other;
    }
  }

  type Library = { state: SpecList['library']; batches: Batch[] };
  let last: { at: number; library: Library } | undefined, reading: Promise<Library> | undefined;

  async function readLibrary(): Promise<Library> {
    const [r, root] = await Promise.all([run(['specs', 'ls', '--json'], RIG_MS), run(['config', 'get', 'workspace.specs_root'], RIG_MS)]);
    if (r.code !== 0) {
      if (r.code !== null && /daemon not running/i.test(`${r.stdout}${r.stderr}`)) return { state: 'stopped', batches: [] };
      if (r.code !== null) log(`openrig: rig specs ls failed: ${failure(r)}`);
      return { state: 'failed', batches: [] };
    }
    const listed = json(r.stdout);
    if (!Array.isArray(listed)) { log('openrig: rig specs ls printed no list'); return { state: 'failed', batches: [] }; }
    type Listed = { file: string; group: SpecGroup; name?: string; listed?: boolean };
    const files: Listed[] = [{ file: join(rigsDir, COORDINATOR_RIG, 'rig.yaml'), group: 'ledge' }];
    for (const e of listed.map(obj)) {
      const file = str(e.resolvedSourcePath) ?? str(e.sourcePath), name = str(e.name)?.slice(0, 200), from = specSource(e.sourceType);
      if (!file || !name || !isAbsolute(file) || (from === 'builtin' && name === KERNEL_RIG)) continue;
      if (e.kind === 'agent') files.push({ file, name, group: 'agent', listed: true });
      else if (e.kind === 'rig') files.push({ file, name, group: from, listed: true });
    }
    // OpenRig says nothing of a file it cannot read, nor of those of its specs folder setting: Ledge looks for them itself.
    const own = join(openrigHome, 'specs'), set = root.code === 0 ? root.stdout.split('\n').map(l => l.trim()).find(Boolean) : undefined;
    const m = await mounts(), links = new Map<string, string | null>(), by = new Map<string, Listed[]>([[openrigHome, []]]);
    // Each file in the place of the mount it is on: one on a dead drive does not take the library with it.
    for (const f of files) {
      const folder = set && under(f.file, set) ? set : (m && await otherMount(io, m.points, m.own, f.file, links)) ?? openrigHome;
      by.set(folder, [...by.get(folder) ?? [], f]);
    }
    if (set && isAbsolute(set) && !by.has(set)) by.set(set, []);
    let whole = true;
    const batches = await Promise.all([...by].map(async ([folder, listed]): Promise<Batch> => {
      const mine = folder === openrigHome, found = await readIn(folder, mine, async (files, expired) => {
        const out: Source[] = [];
        for (const { file, group, ...more } of listed) {
          if (expired()) { log(`openrig: ${folder} is slow, only the library's first specs there are read`); return out; }
          const path = await files.realpath(file).catch(() => null);
          if (path !== null) out.push(sourceOf(file, path, group, more));
        }
        const walked = [...mine ? [own] : [], ...folder === set && set !== own ? [set] : []];
        for (const dir of walked) out.push(...await yamlUnder(files, dir, expired));
        return out;
      });
      if (!found.ok || !found.whole) whole = false;
      return { folder, library: mine, files: found.ok ? found.value : [] };
    }));
    // A part of it that was not read is never said to be a whole library.
    return { state: whole ? 'ok' : 'failed', batches };
  }
  function library(fresh: boolean): Promise<Library> {
    if (!fresh && last && now() - last.at < LIBRARY_TTL_MS) return Promise.resolve(last.library);
    return reading ??= readLibrary()
      .then(l => { last = l.batches.length > 0 ? { at: now(), library: l } : undefined; return l; })
      .finally(() => { reading = undefined; });
  }

  /** Where each project folder is and what it holds, as last found. */
  type Place = { folder: string; main: string; files: Source[]; own: Source[] } | null;
  const places = new Map<string, Place>();
  async function locate(path: string): Promise<Read<Place>> {
    const found = await readIn(path, false, async (files, expired): Promise<Place> => {
      const folder = await files.realpath(path).catch(() => null);
      if (folder === null) return null;
      const main = await mainFolder(files, folder);
      return { folder, main, files: await inFolder(files, main, expired), own: folder === main ? [] : await inFolder(files, folder, expired) };
    });
    // Not tried for want of a place: what it last held. Not answering: nothing.
    if (!found.ok) return { value: found.why === 'starved' ? places.get(path) ?? null : null, whole: false };
    places.set(path, found.value);
    return found;
  }

  /** Each repository of the projects' folders on this machine, once, in the projects' order; `unread`: the projects with a folder
   *  that was not read whole. */
  async function repositories(search: boolean): Promise<{ repos: Repo[]; unread: Set<string> }> {
    const folders = search ? deps.projects().flatMap(p => p.repos.filter(x => x.machine === 'local').map(x => ({ project: p.name, path: x.path }))) : [];
    const known = await Promise.all(folders.map(f => locate(f.path))), out = new Map<string, Repo>(), unread = new Set<string>();
    folders.forEach(({ project, path }, i) => {
      const { value: place, whole } = known[i]!;
      if (!whole) unread.add(project);
      if (!place) return;
      const repo = out.get(place.main) ?? { project, batches: [{ folder: place.main, files: place.files }] };
      out.set(place.main, repo);
      // The project that holds the main folder itself names it.
      if (place.folder === place.main) repo.project = project; else repo.batches.push({ folder: place.folder, files: place.own });
    });
    return { repos: [...out.values()], unread };
  }

  /** What a batch's files hold now; as last read when there was no place to read them. */
  async function readAll(b: Batch): Promise<Read<Found[]>> {
    if (b.files.length === 0) return { value: [], whole: true };
    const got = await readIn(b.folder, b.library === true, async (files, expired) => {
      const out: Found[] = [];
      for (const s of b.files) {
        if (expired()) { log(`openrig: ${b.folder} is slow, its last specs are left for the next read`); break; }
        const f = await reader.read(files, s, false);
        if (f) out.push(f);
      }
      return out;
    });
    return got.ok ? got : { value: got.why === 'starved' ? b.files.map(s => reader.last(s)).filter(f => f !== null) : [], whole: false };
  }
  /** The main folder's specs; those of a worktree only while the main folder has none, so that a new one is not hidden. */
  async function readRepo(repo: Repo): Promise<Read<Found[]>> {
    let whole = true;
    for (const b of repo.batches) {
      const got = await readAll(b);
      whole &&= got.whole;
      if (got.value.length > 0) return { value: got.value.map(f => ({ ...f, entry: named(f.entry, repo.project) })), whole };
    }
    return { value: [], whole };
  }
  const named = ({ id, name, group, path, ...rest }: SpecEntry, project: string): SpecEntry => ({ id, name, group, path, project, ...rest });

  /** `id`'s file as it is now, when the current list has it; no other file is read. The repositories' first, which need no OpenRig.
   *  Rejects when it could not be read, or looked for everywhere: that is not an unknown spec, and an old answer is not given for it. */
  async function find(id: string, withText: boolean): Promise<Found | null> {
    const notRead = () => new Error('not read: a folder does not answer, or not in time');
    const one = async (b: Batch): Promise<Found | null> => {
      const s = b.files.find(x => specId(x.path) === id);
      if (!s) return null;
      const got = await readIn(b.folder, b.library === true, files => reader.read(files, s, withText));
      if (!got.ok) throw notRead();
      return got.value;
    };
    const { repos, unread } = await repositories(searchRepos);
    for (const repo of repos) {
      const at = repo.batches.findIndex(b => b.files.some(s => specId(s.path) === id));
      if (at < 0) continue;
      // A worktree's spec is in the list only while the folders before it have none.
      for (const b of repo.batches.slice(0, at)) {
        const before = await readAll(b);
        if (before.value.length > 0) return null;
        if (!before.whole) throw notRead();
      }
      const f = await one(repo.batches[at]!);
      return f && { ...f, entry: named(f.entry, repo.project) };
    }
    const lib = await library(false);
    for (const b of lib.batches) {
      const f = await one(b);
      if (f) return f;
    }
    if (unread.size > 0 || lib.state === 'failed') throw notRead();
    return null;
  }

  async function list(search: boolean): Promise<SpecList> {
    const [{ repos, unread }, lib] = await Promise.all([
      repositories(search).then(async ({ repos, unread }) => ({ unread, repos: await Promise.all(repos.map(async repo => { const got = await readRepo(repo); if (!got.whole) unread.add(repo.project); return got.value; })) })),
      library(true).then(async l => { const got = await Promise.all(l.batches.map(readAll)); return { state: l.state === 'ok' && !got.every(g => g.whole) ? 'failed' as const : l.state, found: got.flatMap(g => g.value) }; })
    ]);
    const all = new Map<string, SpecEntry>();
    for (const f of [...repos.flat(), ...lib.found]) if (!all.has(f.entry.id)) all.set(f.entry.id, f.entry);
    const groups: SpecGroup[] = ['repo', 'user', 'builtin', 'ledge', 'agent'], entries = [...all.values()];
    // The repositories stay in the projects' order.
    const specs = groups.flatMap(g => { const of = entries.filter(e => e.group === g); return g === 'repo' ? of : of.sort((a, b) => a.name.localeCompare(b.name) || a.path.localeCompare(b.path)); });
    return { specs, library: lib.state, searchRepos: search, ...(unread.size > 0 ? { unread: [...new Set(deps.projects().map(p => p.name))].filter(n => unread.has(n)) } : {}) };
  }
  /** The list under way, shared by those who ask for it meanwhile with the same setting. */
  let listing: { search: boolean; list: Promise<SpecList> } | undefined;

  return {
    list() {
      const search = searchRepos;
      if (listing?.search === search) return listing.list;
      const mine = { search, list: list(search).finally(() => { if (listing === mine) listing = undefined; }) };
      listing = mine;
      return mine.list;
    },
    async resolve(id) { return (await find(id, false))?.entry ?? null; },
    async detail(id) {
      const f = await find(id, true);
      if (!f) return null;
      const checked = checks.get(id), dir = dirname(f.entry.path);
      const folders = [...new Set(f.pods.flatMap(p => p.members).flatMap(m => (m.cwd === undefined ? [] : [folderOf(m.cwd, dir, home)])))];
      return { entry: f.entry, yaml: f.text, pods: f.pods, ...(f.policy ? { policy: f.policy } : {}), folders, ...(checked ? { checked } : {}) };
    },
    async validate(id) {
      const f = await find(id, false);
      if (!f) return null;
      if (f.entry.group === 'agent') throw new Error('not_a_rig_spec');
      const at = now(); // before the file is read: a change during the check makes it older than the file
      const r = await run(['spec', 'validate', f.entry.path, '--json'], RIG_MS);
      if (r.code === null) throw new Error('not_installed');
      const said = obj(json(r.stdout));
      if (typeof said.valid !== 'boolean' || (said.valid && r.code !== 0)) { log(`openrig: rig spec validate gave no verdict: ${failure(r)}`); throw new Error('failed'); }
      const lines = (v: unknown) => (Array.isArray(v) ? v : []).filter((x): x is string => typeof x === 'string');
      const check: SpecCheck = { kind: 'validate', at, ok: said.valid, stages: [], errors: lines(said.errors), warnings: lines(said.warnings) };
      checks.set(id, check);
      return check;
    },
    setSearch(on) {
      const write = async () => {
        await mkdir(dirname(settingsFile), { recursive: true, mode: 0o700 });
        const tmp = `${settingsFile}.tmp`;
        await writeFile(tmp, JSON.stringify({ searchRepos: on }), { mode: 0o600 });
        await renameRetry(tmp, settingsFile);
        searchRepos = on;
      };
      const next = writing.then(write, write);
      writing = next.catch(() => undefined);
      return next;
    }
  };
}
