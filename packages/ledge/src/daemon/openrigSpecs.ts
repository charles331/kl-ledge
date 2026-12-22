import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdir, readdir, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, extname, isAbsolute, join, resolve, sep } from 'node:path';
import { parse as parseYaml, YAMLParseError } from 'yaml';
import { COORDINATOR_RIG, KERNEL_RIG, type Project, type SpecCheck, type SpecDetail, type SpecEntry, type SpecGroup, type SpecList } from '@ledge/protocol';
import { renameRetry } from '../fs-retry.js';
import { log } from '../log.js';
import { failure, specSource, type RigRun } from './openrig.js';
import { specPods } from './rigSpec.js';

/**
 * « OpenRig › Spécifications » (#164): every team spec of this machine, each one its file. Two specs may bear one name, so a spec is
 * known by an id made of its file's real path, and a front can only name an id of this list: it never makes the daemon read, check
 * or launch a path of its own. Each file is read again at every ask.
 */
export interface OpenRigSpecs {
  list(): Promise<SpecList>;
  /** Null when the id is not in the current list (never was, or its file is gone); so for `resolve` and `validate`. */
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
/** The biggest spec that is read. */
const SPEC_MAX_BYTES = 1024 * 1024;
/** How long the library's list serves the asks about one spec, which a front on show repeats every 2 s. */
const LIBRARY_TTL_MS = 10_000;
/** The most files and folders looked at under one library folder. */
const WALK_MAX = 20_000;
/** The folders OpenRig's own library does not enter. */
const SKIPPED = new Set(['.worktrees', 'node_modules', '.git', 'dist', 'build', '.turbo', '.next']);

export const specId = (realPath: string): string => createHash('sha256').update(realPath).digest('hex').slice(0, 16);
const under = (path: string, dir: string): boolean => path === dir || path.startsWith(dir.endsWith(sep) ? dir : dir + sep);

/** A file to show. `listed`: OpenRig's library names it a spec, so it is shown whatever it holds. `dir`: a link may not take it out of there. */
interface Source { file: string; group: SpecGroup; project?: string; name?: string; listed?: boolean; dir?: string }
interface Found { entry: SpecEntry; text: string; doc?: unknown }

/** The name written in a text that does not parse, or one after its file: `team.yaml` is `team`, `story-qa/rig.yaml` is `story-qa`,
 *  and a repository's `openrig/rig.yaml` has the repository folder's name. */
function nameOf(path: string, text: string): string {
  const written = /^name:[ \t]*(?:"([^"\n]+)"|'([^'\n]+)'|([^\s#"'][^#\n]*))/m.exec(text);
  const name = (written?.[1] ?? written?.[2] ?? written?.[3])?.trim();
  if (name) return name.slice(0, 200);
  const stem = basename(path, extname(path)), dir = dirname(path);
  return stem !== 'rig' ? stem : basename(dir) !== 'openrig' ? basename(dir) : basename(dirname(dir)) || stem;
}

/** Whether a file is meant as a team spec, so that it stays in the list when it cannot be read as one. */
const looksLikeRig = (path: string): boolean => /^rig\.ya?ml$/.test(basename(path)) || basename(dirname(path)) === 'openrig';

/** The file of `s` as it is now; null when it is gone, is no file, leaves its folder, or is a YAML that is no team spec. */
async function read(s: Source): Promise<Found | null> {
  const path = await realpath(s.file).catch(() => null);
  if (path === null || (s.dir !== undefined && !under(path, s.dir))) return null;
  const st = await stat(path).catch(() => null);
  if (!st?.isFile()) return null;
  const found = (name: string, text: string, more: { doc?: unknown; unreadable?: NonNullable<SpecEntry['unreadable']> } = {}): Found => ({
    entry: { id: specId(path), name, group: s.group, path, ...(s.project !== undefined ? { project: s.project } : {}), mtime: Math.trunc(st.mtimeMs), ...(more.unreadable ? { unreadable: more.unreadable } : {}) },
    text, ...(more.doc !== undefined ? { doc: more.doc } : {})
  });
  const unreadable = (text: string, why: NonNullable<SpecEntry['unreadable']>) => (s.listed || looksLikeRig(s.file) ? found(s.name ?? nameOf(path, text), text, { unreadable: why }) : null);
  if (st.size > SPEC_MAX_BYTES) return unreadable('', { message: 'too_large' });
  const text = await readFile(path, 'utf8').catch(() => null);
  if (text === null) return unreadable('', { message: 'no_access' });
  if (s.group === 'agent') return found(s.name ?? nameOf(path, text), text);
  let doc: unknown;
  try { doc = parseYaml(text, { logLevel: 'error' }); } catch (e) {
    const line = e instanceof YAMLParseError ? e.linePos?.[0].line : undefined;
    return unreadable(text, { ...(line !== undefined ? { line } : {}), message: ((e as Error).message ?? String(e)).split('\n')[0]!.slice(0, 300) });
  }
  if (specPods(doc).length > 0) return found(str(obj(doc).name) ?? nameOf(path, ''), text, { doc });
  // An `openrig/` folder may hold other YAML files; one with `pods`, named `rig.yaml` or listed by the library is a team spec gone wrong.
  return s.listed || 'pods' in obj(doc) || /^rig\.ya?ml$/.test(basename(s.file)) ? unreadable(text, { message: 'not_a_rig_spec' }) : null;
}

/** The main folder of the repository when `folder` is in a linked worktree of it (the same subfolder there), read from Git's own
 *  files; `folder` itself otherwise, for a submodule and for a bare repository too. */
async function mainFolder(folder: string): Promise<string> {
  for (let top = folder; ; top = dirname(top)) {
    const git = join(top, '.git'), st = await stat(git).catch(() => null);
    if (st?.isFile()) {
      const dir = /^gitdir: (.+)$/m.exec(await readFile(git, 'utf8').catch(() => ''))?.[1]?.trim();
      const common = dir === undefined ? null : await readFile(join(resolve(top, dir), 'commondir'), 'utf8').catch(() => null);
      const shared = common === null ? null : resolve(top, dir!, common.trim());
      return shared !== null && basename(shared) === '.git' ? join(dirname(shared), folder.slice(top.length)) : folder;
    }
    if (st || dirname(top) === top) return folder;
  }
}

/** Each repository of the projects' folders on this machine, once: its main folder first, then the worktrees the projects name. */
async function repositories(projects: readonly Project[]): Promise<Array<{ project: string; folders: string[] }>> {
  const out = new Map<string, { project: string; folders: string[] }>();
  for (const p of projects) for (const r of p.repos) {
    if (r.machine !== 'local') continue;
    const folder = await realpath(r.path).catch(() => null);
    if (folder === null) continue;
    const main = await mainFolder(folder), known = out.get(main);
    if (!known) out.set(main, { project: p.name, folders: [...new Set([main, folder])] });
    else if (folder !== main) known.folders.push(folder);
    else known.project = p.name;
  }
  return [...out.values()];
}

/** What `folder/openrig/*.yaml` holds, not deeper; nothing when the folder is missing or cannot be read. */
async function inFolder(folder: string, project: string): Promise<Found[]> {
  const dir = await realpath(folder).catch(() => null), at = join(folder, 'openrig');
  // Checked before it is listed: an `openrig` that is a link out of the folder is not even opened.
  const real = dir === null ? null : await realpath(at).catch(() => null);
  if (dir === null || real === null || !under(real, dir)) return [];
  const out: Found[] = [];
  for (const name of (await readdir(at).catch(() => [])).filter(n => n.endsWith('.yaml')).sort()) {
    const f = await read({ file: join(at, name), group: 'repo', project, dir });
    if (f) out.push(f);
  }
  return out;
}

/** The YAML files under a library folder, links not followed, as OpenRig walks it. */
async function yamlUnder(root: string): Promise<string[]> {
  const out: string[] = [], left = [root];
  for (let seen = 0, dir = left.pop(); dir !== undefined; dir = left.pop()) {
    for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      if (++seen > WALK_MAX) { log(`openrig: ${root} holds too many files, its specs were not all looked for`); return out; }
      if (e.isDirectory()) { if (!SKIPPED.has(e.name)) left.push(join(dir, e.name)); }
      else if (e.isFile() && /\.ya?ml$/.test(e.name)) out.push(join(dir, e.name));
    }
  }
  return out;
}

/** The folder a member starts in, as OpenRig resolves it from the spec's own; as written when it holds a variable, which only OpenRig knows. */
function folderOf(cwd: string, dir: string, home: string): string {
  if (cwd.includes('$')) return cwd;
  return cwd === '~' ? home : /^~[/\\]/.test(cwd) ? join(home, cwd.slice(2)) : resolve(dir, cwd);
}

export function createSpecs(deps: {
  run: RigRun; /** The projects as they are now. */ projects(): readonly Project[];
  /** Where the choice of `setSearch` is kept. */ settingsFile: string;
  home?: string; openrigHome?: string; /** Where Ledge writes its own rigs' specs. */ rigsDir?: string; now?: () => number;
}): OpenRigSpecs {
  const { run, settingsFile } = deps, now = deps.now ?? Date.now, home = deps.home ?? homedir();
  const openrigHome = deps.openrigHome ?? process.env.OPENRIG_HOME ?? join(home, '.openrig');
  const rigsDir = deps.rigsDir ?? join(home, '.ledge', 'rigs');
  let searchRepos = (() => { try { return obj(JSON.parse(readFileSync(settingsFile, 'utf8'))).searchRepos !== false; } catch { return true; } })();
  let writing: Promise<unknown> = Promise.resolve();
  const checks = new Map<string, SpecCheck>();

  type Library = { state: SpecList['library']; sources: Source[] };
  let last: { at: number; library: Library } | undefined, reading: Promise<Library> | undefined;

  async function readLibrary(): Promise<Library> {
    const [r, root] = await Promise.all([run(['specs', 'ls', '--json'], RIG_MS), run(['config', 'get', 'workspace.specs_root'], RIG_MS)]);
    if (r.code !== 0) {
      if (r.code !== null && /daemon not running/i.test(`${r.stdout}${r.stderr}`)) return { state: 'stopped', sources: [] };
      if (r.code !== null) log(`openrig: rig specs ls failed: ${failure(r)}`);
      return { state: 'failed', sources: [] };
    }
    const listed = json(r.stdout);
    if (!Array.isArray(listed)) { log('openrig: rig specs ls printed no list'); return { state: 'failed', sources: [] }; }
    const sources: Source[] = [{ file: join(rigsDir, COORDINATOR_RIG, 'rig.yaml'), group: 'ledge' }];
    for (const e of listed.map(obj)) {
      const file = str(e.resolvedSourcePath) ?? str(e.sourcePath), name = str(e.name), from = specSource(e.sourceType);
      if (!file || !name || !isAbsolute(file) || (from === 'builtin' && name === KERNEL_RIG)) continue;
      if (e.kind === 'agent') sources.push({ file, name, group: 'agent', listed: true });
      else if (e.kind === 'rig') sources.push({ file, name, group: from, listed: true });
    }
    // OpenRig says nothing of a file it cannot read, nor of those of its specs folder setting: Ledge looks for them itself.
    const set = root.code === 0 ? root.stdout.split('\n').map(l => l.trim()).find(Boolean) : undefined;
    for (const dir of new Set([join(openrigHome, 'specs'), ...(set && isAbsolute(set) ? [set] : [])])) {
      for (const file of await yamlUnder(dir)) sources.push({ file, group: 'user' });
    }
    return { state: 'ok', sources };
  }
  function library(fresh: boolean): Promise<Library> {
    if (!fresh && last && now() - last.at < LIBRARY_TTL_MS) return Promise.resolve(last.library);
    return reading ??= readLibrary()
      .then(l => { last = l.state === 'ok' ? { at: now(), library: l } : undefined; return l; })
      .finally(() => { reading = undefined; });
  }

  async function ofRepos(): Promise<Found[]> {
    const out: Found[] = [];
    if (!searchRepos) return out;
    for (const repo of await repositories(deps.projects())) {
      // The main folder's specs; those of a worktree only while the main folder has none, so that a new one is not hidden.
      for (const folder of repo.folders) {
        const found = await inFolder(folder, repo.project);
        out.push(...found);
        if (found.length > 0) break;
      }
    }
    return out;
  }

  /** `id`'s file as it is now, when the current list has it. The repositories' first, which need no OpenRig. */
  async function find(id: string): Promise<Found | null> {
    const repo = (await ofRepos()).find(f => f.entry.id === id);
    if (repo) return repo;
    for (const s of (await library(false)).sources) {
      const path = await realpath(s.file).catch(() => null);
      if (path === null || specId(path) !== id) continue;
      const f = await read(s);
      if (f) return f;
    }
    return null;
  }

  return {
    async list() {
      const [repos, lib] = await Promise.all([ofRepos(), library(true)]);
      const all = new Map<string, SpecEntry>();
      const add = (f: Found | null) => { if (f && !all.has(f.entry.id)) all.set(f.entry.id, f.entry); };
      repos.forEach(add);
      for (const s of lib.sources) add(await read(s));
      const groups: SpecGroup[] = ['repo', 'user', 'builtin', 'ledge', 'agent'], entries = [...all.values()];
      // The repositories stay in the projects' order.
      const specs = groups.flatMap(g => { const of = entries.filter(e => e.group === g); return g === 'repo' ? of : of.sort((a, b) => a.name.localeCompare(b.name) || a.path.localeCompare(b.path)); });
      return { specs, library: lib.state, searchRepos };
    },
    async resolve(id) { return (await find(id))?.entry ?? null; },
    async detail(id) {
      const f = await find(id);
      if (!f) return null;
      const pods = specPods(f.doc), policy = str(obj(f.doc).permission_policy), checked = checks.get(id), dir = dirname(f.entry.path);
      const folders = [...new Set(pods.flatMap(p => p.members).flatMap(m => (m.cwd === undefined ? [] : [folderOf(m.cwd, dir, home)])))];
      return { entry: f.entry, yaml: f.text, pods, ...(policy ? { policy } : {}), folders, ...(checked ? { checked } : {}) };
    },
    async validate(id) {
      const f = await find(id);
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
