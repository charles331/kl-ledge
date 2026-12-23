import { createHash } from 'node:crypto';
import { constants, readFileSync } from 'node:fs';
import { copyFile, lstat, mkdir, open, readdir, readFile, readlink, realpath, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, extname, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path';
import { isAlias, isMap, isScalar, isSeq, parse as parseYaml, parseDocument, visit, YAMLParseError, type Document, type Scalar } from 'yaml';
import { COORDINATOR_RIG, KERNEL_RIG, RigNameSchema, type OpenRigSpecDuplicated, type OpenRigSpecRemoved, type Project, type SpecCheck, type SpecDetail, type SpecEntry, type SpecGroup, type SpecList, type SpecPod } from '@ledge/protocol';
import { renameRetry } from '../fs-retry.js';
import { log } from '../log.js';
import { DUPLICATE_MAX_BYTES, DUPLICATE_MAX_FILES, failure, specSource, type RigRun } from './openrig.js';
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
  /** Copies a team spec, whichever it is, with its folder into the owner's library (`~/.openrig/specs/<name>`) under a name no spec has. */
  duplicate(id: string, name: string): Promise<SpecDuplicated>;
  /** Takes one of the owner's own specs (under `~/.openrig/specs`) out of the library. OpenRig deletes the spec's YAML file for that and
   *  leaves the rest of its folder: Ledge keeps a copy of it first, beside it, under a name no library reads (`kept`). */
  remove(id: string): Promise<SpecRemoved>;
}
export type SpecDuplicated = Omit<OpenRigSpecDuplicated, 'type' | 'requestId' | 'machineId'>;
export type SpecRemoved = Omit<OpenRigSpecRemoved, 'type' | 'requestId' | 'machineId'>;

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

/** How long the reading of one folder is waited for, and of one that is copied, 5 MB at most. */
const FOLDER_MS = 2000, COPY_MS = 10_000;
/** The folders read at once. A read that never answers keeps one of libuv's 4 threads for good (scan.ts), so they have three lanes:
 *  the other mounts (a drive, a share), which may no longer answer, one place each and two in all; the folders on the mount of `/` or
 *  of the home folder, which the first never hold; and OpenRig's own library, which neither hides. Where the system does not tell its
 *  mounts, every folder but the library is in the first lane, under its own name. */
const FAR_AT_ONCE = 2, HERE_AT_ONCE = 1, NEAR_AT_ONCE = 1;
/** How long the mount points are kept: the time of one ask. */
const MOUNTS_TTL_MS = 1000;

type FileEntry = { name: string; isDirectory(): boolean; isFile(): boolean };
export interface SpecFile { size: number; mtimeMs: number; ctimeMs: number; mode: number; /** Null when it holds more than `max` bytes. */ bytes(max: number): Promise<Buffer | null>; text(max: number): Promise<string | null>; close(): Promise<void> }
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
    const bytes = async (max: number): Promise<Buffer | null> => {
      const all = Buffer.alloc(Math.min(st.size, max) + 1);
      let length = 0;
      while (length < all.length) { const { bytesRead } = await file.read(all, length, all.length - length, length); if (bytesRead === 0) break; length += bytesRead; }
      return length > max ? null : all.subarray(0, length);
    };
    return { size: st.size, mtimeMs: st.mtimeMs, ctimeMs: st.ctimeMs, mode: st.mode, close: () => file.close(), bytes, text: async max => (await bytes(max))?.toString('utf8') ?? null };
  }
};

/** `stalled`: the folder did not answer in time, now or before; `starved`: it was not tried, folders that do not answer hold every place. */
type Outcome<T> = { ok: true; value: T; /** False when the read stopped for want of time. */ whole: boolean } | { ok: false; why: 'stalled' | 'starved' };
interface Lane { /** `folder`: a folder or a whole mount; `expired`: time to stop and give what was found so far. */ run<T>(folder: string, read: (expired: () => boolean) => Promise<T>, waitMs?: number): Promise<Outcome<T>> }

/** Reads `max` folders at once, one read at a time in each. A read that does not end within `ms` is no longer waited for but keeps
 *  its place, and its folder is not entered again, until it ends. */
function createLane(max: number, ms: number): Lane {
  const places = new Map<string, { stalled: boolean }>(), told = new Set<string>();
  let waiting: Array<() => void> = [];
  const wake = () => { const all = waiting; waiting = []; for (const go of all) go(); };
  return {
    async run(folder, read, waitMs = ms) {
      for (;;) {
        const same = places.get(folder);
        if (same?.stalled) return { ok: false, why: 'stalled' };
        if (!same && places.size < max) break;
        if (!same && [...places.values()].every(p => p.stalled)) return { ok: false, why: 'starved' };
        await new Promise<void>(go => { waiting.push(go); });
      }
      const place = { stalled: false }, stopAt = Date.now() + waitMs * 0.75;
      let whole = true;
      places.set(folder, place);
      const work = read(() => { if (Date.now() < stopAt) return false; whole = false; return true; }).finally(() => { places.delete(folder); told.delete(folder); wake(); });
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<null>(res => { timer = setTimeout(() => res(null), waitMs); });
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

/** Whether the parser would hold the daemon for long with this text. */
function tooDense(text: string): boolean {
  MARK.lastIndex = 0;
  for (let n = 0; MARK.exec(text) !== null;) if (++n > MARKS_MAX) return true;
  return false;
}
/** What a text holds, parsed only when that cannot hold the daemon for long. */
function parseText(text: string): Omit<Parsed, 'mtimeMs' | 'ctimeMs' | 'size'> {
  const bad = (message: string, line?: number) => { const name = writtenName(text); return { ...(name ? { name } : {}), pods: [], team: true, unreadable: { ...(line !== undefined ? { line } : {}), message } }; };
  if (tooDense(text)) return bad('too_large');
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

/** Why a duplicate or a removal did not happen: a code of `OpenRigSpecDuplicatedSchema` or `OpenRigSpecRemovedSchema`. */
class Refused extends Error {}
const isYaml = (name: string): boolean => /\.ya?ml$/.test(name);
/** Folders a copy leaves out: Git's, whose history is the original's, and packages, which are installed again. */
const NOT_COPIED = new Set(['.git', 'node_modules']);

interface Copied { /** Its path in the folder. */ rel: string; bytes: Buffer; mode: number }
/** What a copy of the spec `file` holds, all of it read before anything is written: its folder's files, or the file alone when it lies
 *  loose in a library. The spec itself comes first. */
async function readCopy(io: SpecIo, file: string, alone: boolean, expired: () => boolean): Promise<Copied[]> {
  const dir = dirname(file), out: Copied[] = [], folders = alone ? [] : [''];
  let size = 0;
  const take = async (rel: string): Promise<void> => {
    if (expired()) throw new Refused('not_read');
    const f = await io.open(join(dir, rel));
    if (!f) throw new Refused('link');
    try {
      const bytes = await f.bytes(DUPLICATE_MAX_BYTES - size);
      if (bytes === null) throw new Refused('too_large');
      size += bytes.length;
      out.push({ rel, bytes, mode: f.mode & 0o777 });
      if (out.length > DUPLICATE_MAX_FILES) throw new Refused('too_large');
    } finally { await f.close().catch(() => undefined); }
  };
  await take(basename(file));
  for (let seen = 0, at = folders.pop(); at !== undefined; at = folders.pop()) {
    if (++seen > DUPLICATE_MAX_FILES) throw new Refused('too_large');
    for (const e of await io.readdir(join(dir, at))) {
      const rel = join(at, e.name);
      if (rel === basename(file)) continue;
      if (e.isDirectory()) { if (!NOT_COPIED.has(e.name)) folders.push(rel); }
      else if (e.isFile()) await take(rel);
      else throw new Refused('link'); // or a pipe, a socket: nothing that can be copied
    }
  }
  return out;
}

/** The keys of a rig spec that name a file beside it. */
const BESIDE = new Set(['path', 'culture_file', 'compose_file']);
/** The folders a spec's members start in, as written: the scalars of their `cwd`, one shared by several once. */
function cwdsOf(doc: Document): Set<Scalar> {
  const at = (v: unknown, key: string): unknown => { const x = isMap(v) ? v.get(key, true) : undefined; return isAlias(x) ? x.resolve(doc) : x; };
  const items = (v: unknown): unknown[] => (isSeq(v) ? v.items.map(x => (isAlias(x) ? x.resolve(doc) : x)) : []);
  return new Set(items(at(doc.contents, 'pods')).flatMap(p => items(at(p, 'members'))).map(m => at(m, 'cwd')).filter((c): c is Scalar => isScalar(c)));
}
/** A YAML of the copy, changed where it must be and nowhere else, so that its comments and its order stay. A `local:` path that leaves
 *  `root` (any one, when the spec is copied alone: null) becomes a `path:` one, absolute from `from`, the original's folder; one that leaves
 *  it and comes back is written without that detour, which names the original's folder. With `name`, the text is the spec's own: it gets
 *  that name, and its members' `cwd` follow the same rule, but for those only OpenRig resolves (`~`, `$VAR`, `${project:…}`). `depends`: the files and folders it names outside the copy. */
function rewrite(text: string, from: string, root: string | null, name?: string): { text: string; depends: string[] } {
  if (tooDense(text)) throw new Refused('too_large');
  const doc = parseDocument(text, { logLevel: 'error', prettyErrors: false }), depends: string[] = [], edits: Array<{ at: number; end: number; by: string }> = [];
  // A block's range holds its last line end.
  const put = (node: { type?: string; range?: [number, number, number] | null }, by: string) => { edits.push({ at: node.range![0], end: node.range![1], by: `${by}${node.type?.startsWith('BLOCK') ? '\n' : ''}` }); };
  /** Where `path` leads when it is outside the copy, or how to write it from inside when it needs to be; null when it stays as it is. */
  const moved = (path: string): { out: string } | { inside: string } | null => {
    const target = resolve(from, path);
    if (root === null ? target !== from : !under(target, root)) return { out: target };
    const inside = relative(from, target) || '.';
    return normalize(path).replace(/(?<=.)\/$/, '') === inside ? null : { inside };
  };
  // One of the folder's other files that does not parse is copied as it is: OpenRig does not read it either.
  if (doc.errors.length > 0) { if (name === undefined) return { text, depends }; throw new Refused('unreadable'); }
  visit(doc, {
    Pair(_at, pair) {
      const v = isAlias(pair.value) ? pair.value.resolve(doc) : pair.value;
      if (root === null && isScalar(pair.key) && BESIDE.has(String(pair.key.value)) && isScalar(v) && typeof v.value === 'string' && !isAbsolute(v.value)) throw new Refused('needs_files');
    },
    Scalar(key, node) {
      const [, kind, path] = key !== 'key' && node.range && typeof node.value === 'string' ? /^(local|path):(\S.*)$/.exec(node.value) ?? [] : [];
      if (!path) return;
      const to = kind === 'path' ? { out: path } : moved(path);
      if (!to) return;
      if ('out' in to) depends.push(to.out);
      if (kind === 'local') put(node, JSON.stringify('out' in to ? `path:${to.out}` : `local:${to.inside}`));
    }
  });
  if (name !== undefined) {
    for (const node of cwdsOf(doc)) {
      const cwd = node.value;
      if (typeof cwd !== 'string' || !node.range || !cwd.trim() || isAbsolute(cwd) || cwd.startsWith('~') || cwd.includes('$')) continue;
      const to = moved(cwd);
      if (!to) continue;
      if ('out' in to) depends.push(to.out);
      put(node, JSON.stringify('out' in to ? to.out : to.inside));
    }
    const map = doc.contents, written = isMap(map) ? map.items.find(p => isScalar(p.key) && p.key.value === 'name')?.value as { type?: string; range?: [number, number, number] } | null | undefined : undefined;
    if (!isMap(map) || !map.range) throw new Refused('unreadable');
    const by = JSON.stringify(name), at = map.range[0];
    if (written?.range) put(written, text[written.range[0] - 1] === ':' ? ` ${by}` : by);
    else if (map.flow) edits.push({ at: at + 1, end: at + 1, by: `name: ${by}, ` });
    else edits.push({ at, end: at, by: `name: ${by}\n` });
  }
  let out = text;
  for (const e of edits.sort((a, b) => b.at - a.at)) out = out.slice(0, e.at) + e.by + out.slice(e.end);
  if (name !== undefined) { const read = parseText(out); if (read.unreadable || read.name !== name) throw new Refused('unreadable'); }
  return { text: out, depends };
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

/** Native Windows has no OpenRig (`findRig`): every ask is refused, before a repository, a folder of OpenRig's or the setting is looked at. */
const NO_SPECS: OpenRigSpecs = (() => {
  const refuse = async (): Promise<never> => { throw new Error('not_installed'); }, no = async () => ({ ok: false as const, error: 'not_installed' });
  return { list: refuse, detail: refuse, resolve: refuse, validate: refuse, setSearch: refuse, duplicate: no, remove: no };
})();

export function createSpecs(deps: {
  /** The daemon's platform: nothing is offered on `win32`. */ platform?: NodeJS.Platform;
  run: RigRun; /** The projects as they are now. */ projects(): readonly Project[];
  /** Where the choice of `setSearch` is kept. */ settingsFile: string;
  /** Tests: the files, and how long a folder is waited for. */ io?: Partial<SpecIo>; ms?: number;
  home?: string; openrigHome?: string; /** Where Ledge writes its own rigs' specs. */ rigsDir?: string; now?: () => number;
  /** Runs `work` while nothing else acts on OpenRig (`OpenRig.exclusive`); null, and nothing run, when something does. */ exclusive?<T>(work: () => Promise<T>): Promise<T | null>;
}): OpenRigSpecs {
  if ((deps.platform ?? process.platform) === 'win32') return NO_SPECS;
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
  async function readIn<T>(folder: string, library: boolean, read: (io: SpecIo, expired: () => boolean) => Promise<T>, waitMs = ms): Promise<Outcome<T>> {
    const m = await mounts(), own = library ? near : m ? here : far;
    if (!m) return own.run(folder, expired => read(io, expired), waitMs);
    const known = new Set(m.own), links = new Map<string, string | null>();
    for (let mount = await otherMount(io, m.points, known, folder, links); ;) {
      if (mount !== null) known.add(mount);
      let other = null as string | null;
      const within = <R>(call: (path: string) => Promise<R>) => async (path: string): Promise<R> => {
        const met = await otherMount(io, m.points, known, path, links);
        if (met === null) return call(path);
        other = met;
        throw new Error('on another mount');
      };
      const guarded: SpecIo = { mounts: io.mounts, realpath: within(io.realpath), readlink: within(io.readlink), lstat: within(io.lstat), readdir: within(io.readdir), open: within(io.open) };
      const got: Outcome<T> | null = await (mount === null ? own : far).run(mount ?? folder, expired => read(guarded, expired), waitMs).catch(e => { if (other === null) throw e; return null; });
      if (got && (!got.ok || other === null)) return got;
      mount = other;
    }
  }

  type Library = { state: SpecList['library']; batches: Batch[]; /** OpenRig's specs folder setting. */ set?: string };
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
    return { state: whole ? 'ok' : 'failed', batches, ...(set && isAbsolute(set) ? { set } : {}) };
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
  const exclusive = deps.exclusive ?? (<T>(work: () => Promise<T>): Promise<T | null> => work());
  const ownDir = join(openrigHome, 'specs');
  /** `read` in OpenRig's own folder; refused `not_read` when that folder does not answer. */
  async function inOwn<T>(read: (io: SpecIo) => Promise<T>): Promise<T> {
    const got = await readIn(openrigHome, true, read);
    if (!got.ok) throw new Refused('not_read');
    return got.value;
  }
  const isThere = (path: string): Promise<boolean> => inOwn(files => files.lstat(path).then(() => true, e => { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false; throw e; }));
  /** The team spec `id` names, or why there is none to act on. */
  async function teamSpec(id: string): Promise<Found> {
    const f = await find(id, false).catch(() => { throw new Refused('not_read'); });
    if (!f) throw new Refused('unknown_spec');
    if (f.entry.group === 'agent') throw new Refused('not_a_rig_spec');
    return f;
  }
  /** One gesture on the library, alone: its result, or the code of its refusal. */
  async function gesture<T extends { ok: boolean }>(what: string, work: () => Promise<T>): Promise<T | { ok: false; error: string }> {
    const done = await exclusive(async () => {
      try { return await work(); } catch (e) {
        if (e instanceof Refused) return { ok: false as const, error: e.message };
        log(`openrig: ${what} failed: ${(e as Error).message}`);
        return { ok: false as const, error: 'failed' };
      } finally { last = undefined; }
    });
    return done ?? { ok: false, error: 'busy' };
  }
  /** What `rig` said of a command that failed, as one of our codes when it is one. */
  const said = (r: Awaited<ReturnType<RigRun>>): string => (r.code === null ? 'not_installed' : /daemon not running/i.test(`${r.stdout}${r.stderr}`) ? 'daemon_stopped' : failure(r));

  /** Where a copy is made before `rig specs add` takes it: one at a time, emptied before each and when Ledge starts, so that a Ledge that
   *  died midway leaves nothing for good. */
  const copies = join(dirname(settingsFile), 'copies');
  const sweep = () => rm(copies, { recursive: true, force: true }).catch(e => log(`openrig: ${copies} could not be emptied: ${(e as Error).message}`));
  const swept = sweep();
  /** The half-made folders `rig specs add` leaves in the library for `name` when it is killed. */
  const halves = (name: string): Promise<string[]> => inOwn(async files => {
    const out: string[] = [];
    for (const e of await files.readdir(ownDir).catch(() => [])) if (e.name.startsWith('.spec-add-') && await files.lstat(join(ownDir, e.name, name)).then(() => true, () => false)) out.push(join(ownDir, e.name));
    return out;
  });

  async function duplicate(id: string, name: string): Promise<SpecDuplicated> {
    const known = await list(searchRepos);
    if (known.library === 'stopped') throw new Refused('daemon_stopped');
    const { entry } = await teamSpec(id), file = entry.path, dir = dirname(file), dest = join(ownDir, name);
    if (entry.unreadable) throw new Refused(entry.unreadable.message === 'not_a_rig_spec' || entry.unreadable.message === 'too_large' ? entry.unreadable.message : 'unreadable');
    if (name === COORDINATOR_RIG || name === KERNEL_RIG || known.specs.some(e => e.group !== 'agent' && e.name === name) || await isThere(dest)) throw new Refused('exists');
    // A file added alone (`rig specs add team.yaml`) lies among the other specs: its folder is the whole library.
    const own = await inOwn(files => files.realpath(ownDir).catch(() => null)), set = last?.library.set;
    const alone = dir === own || (set !== undefined && last?.library.batches.some(b => b.folder === set && b.files.some(s => s.path === file)) === true && dir === await readIn(set, false, files => files.realpath(set)).then(r => (r.ok ? r.value : null)));
    const read = await readIn(dir, false, (files, expired) => readCopy(files, file, alone, expired), deps.ms ?? COPY_MS).catch(e => { if (e instanceof Refused) throw e; log(`openrig: ${dir} could not be copied: ${(e as Error).message}`); throw new Refused('not_read'); });
    if (!read.ok) throw new Refused('not_read');
    const depends: string[] = [], work = join(copies, name);
    await swept; await sweep();
    try {
      for (const [i, { rel, bytes, mode }] of read.value.entries()) {
        let out: Buffer | string = bytes;
        if (i === 0 || (isYaml(rel) && bytes.length <= SPEC_MAX_BYTES)) {
          if (bytes.length > SPEC_MAX_BYTES) throw new Refused('too_large');
          const text = bytes.toString('utf8');
          // Another team of the same folder is not part of this one, and OpenRig would list it twice.
          if (i > 0 && dirname(rel) === '.' && (isRig(rel) || /^pods:/m.test(text))) continue;
          if (i === 0 || /\b(local|path):/.test(text)) { const done = rewrite(text, dirname(join(dir, rel)), alone ? null : dir, i === 0 ? name : undefined); out = done.text; depends.push(...done.depends); }
        }
        const to = join(work, i === 0 ? 'rig.yaml' : rel);
        await mkdir(dirname(to), { recursive: true, mode: 0o700 });
        await writeFile(to, out, { mode, flag: 'wx' });
      }
      const before = await halves(name), r = await run(['specs', 'add', work, '--json'], RIG_MS);
      const added = r.code === 0 ? str(obj(json(r.stdout.trim().split('\n').at(-1) ?? '')).path) : undefined, path = added && isAbsolute(added) ? added : dest;
      if (r.code !== 0) {
        log(`openrig: rig specs add ${name} failed: ${failure(r)}`);
        for (const half of (await halves(name)).filter(h => !before.includes(h))) await rm(half, { recursive: true, force: true });
        if (/already exists/i.test(`${r.stdout}${r.stderr}`)) throw new Refused('exists');
        // OpenRig puts the whole folder in place at once, then lists it again: failing at that, it has added the spec all the same.
        if (!await isThere(dest)) throw new Refused(said(r));
      }
      const real = await inOwn(files => files.realpath(join(path, 'rig.yaml')).catch(() => null));
      log(`openrig: spec ${entry.name} duplicated as ${name}`);
      return { ok: true, ...(real ? { specId: specId(real) } : {}), path, depends: [...new Set(depends)] };
    } finally { await sweep(); }
  }

  async function remove(id: string): Promise<SpecRemoved> {
    if ((await library(true)).state === 'stopped') throw new Refused('daemon_stopped');
    const { entry: { path, name } } = await teamSpec(id);
    const own = await inOwn(files => files.realpath(ownDir).catch(() => null));
    if (own === null || !under(path, own)) throw new Refused('not_yours');
    const ls = await run(['specs', 'ls', '--json'], RIG_MS);
    if (ls.code !== 0) throw new Refused(said(ls));
    // By its library id: `rig specs remove` takes a name too, which another spec may have.
    const all = json(ls.stdout), entry = (Array.isArray(all) ? all : []).map(obj).find(e => e.kind === 'rig' && e.resolvedSourcePath === path && specSource(e.sourceType) === 'user'), listed = str(entry?.id);
    if (!listed || !/^[0-9a-f]{16}$/.test(listed)) throw new Refused('not_listed');
    const kept = await inOwn(async () => {
      for (let n = 1; ; n++) {
        const to = `${path}.removed${n > 1 ? `-${n}` : ''}`;
        try { await copyFile(path, to, constants.COPYFILE_EXCL); return to; } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST' || n >= 100) throw e; }
      }
    });
    const same = await inOwn(async files => {
      const f = await files.open(path).catch(() => null);
      try { return (await f?.bytes(DUPLICATE_MAX_BYTES))?.equals(await readFile(kept)) === true; } finally { await f?.close().catch(() => undefined); }
    });
    if (!same) { await rm(kept, { force: true }); throw new Refused('changed'); }
    const r = await run(['specs', 'remove', listed, '--json'], RIG_MS), there = await isThere(path).catch(() => null);
    if (there === false) { checks.delete(id); log(`openrig: spec ${name} taken out of the library, kept as ${kept}`); return { ok: true, kept }; }
    log(`openrig: rig specs remove ${name} failed: ${failure(r)}`);
    // The copy goes only when OpenRig surely deleted nothing and will not: it refused, or was not asked. `rig` itself gives up after 5 s,
    // with a plain failure, while OpenRig may still do what it received.
    // A refusal is the library's own answer, `{ ok: false, code, error }`: `rig` prints an `ok: false` of its own for an answer it did not get.
    const answer = obj(json(r.stdout)), refused = answer.ok === false && typeof answer.code === 'string' && typeof answer.error === 'string';
    const nothing = refused || r.code === null || (!r.timedOut && /daemon not running/i.test(`${r.stdout}${r.stderr}`));
    if (there === null || !nothing) return { ok: false, error: 'uncertain', kept };
    await rm(kept, { force: true });
    return { ok: false, error: said(r) };
  }

  /** The list under way, shared by those who ask for it meanwhile with the same setting. */
  let listing: { search: boolean; list: Promise<SpecList> } | undefined;

  return {
    // A folder of one of the `SKIPPED` names is never entered by OpenRig's library, nor by Ledge's list.
    duplicate: async (id, name) => (RigNameSchema.safeParse(name).success && !SKIPPED.has(name) ? gesture(`the copy as ${name}`, () => duplicate(id, name)) : { ok: false, error: 'invalid_name' }),
    remove: id => gesture('a removal', () => remove(id)),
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
