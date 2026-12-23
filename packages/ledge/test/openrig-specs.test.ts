// #164 « OpenRig › Spécifications » in the daemon: every spec by its file. Temporary folders and a fake `rig`, never the real ones.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { SpecDetailSchema, SpecListSchema, type Project } from '@ledge/protocol';
import { createOpenRig, type RigRun } from '../src/daemon/openrig.js';
import { createSpecs, mountPoints, realIo, type SpecIo } from '../src/daemon/openrigSpecs.js';
import { linuxOnlySuite } from './platform.js';

/** What the specs do where OpenRig runs; on Windows every ask is refused, which has its own suite. */
const hidden = linuxOnlySuite('hidden-in-native');

let root: string, home: string;
beforeEach(() => { root = realpathSync(mkdtempSync(join(tmpdir(), 'ledge-specs-'))); home = join(root, 'home'); mkdirSync(home); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

const rigYaml = (name: string) => `version: "0.2"
name: ${name}
permission_policy: builtin:auto
pods:
  - id: dev
    label: Dev
    members:
      - { id: build, agent_ref: "local:agents/developer", runtime: claude-code, model: opus, permission_policy: "builtin:ask", cwd: ".." }
      - { id: review, agent_ref: "local:agents/reviewer", runtime: codex, cwd: "\${project:x}/api" }
      - { id: qa, agent_ref: "local:agents/qa", runtime: codex, cwd: "../" }
`;
const BROKEN = 'name: story-qa\npods:\n  - id: [\n  a: : b\n';
function put(path: string, text = rigYaml('x')): string { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); return path; }
const idOf = (path: string) => createHash('sha256').update(path).digest('hex').slice(0, 16);
const project = (name: string, ...paths: string[]): Project =>
  ({ id: name.toLowerCase(), name, color: 'blue', description: '', repos: paths.map(path => ({ machine: 'local', path })) });
type Listed = { kind: string; name: string; sourceType: string; resolvedSourcePath: string };
const lib = (kind: string, name: string, path: string, sourceType = 'user_file'): Listed => ({ kind, name, sourceType, resolvedSourcePath: path });

function make(o: { projects?: Project[]; listed?: Listed[]; stopped?: boolean; specsRoot?: string; rig?: RigRun; now?: () => number; io?: Partial<SpecIo>; ms?: number } = {}) {
  const asked: string[][] = [], on = { stopped: o.stopped === true };
  const run: RigRun = async (args, ms) => {
    asked.push(args);
    if (args[0] === 'config') return o.specsRoot ? { code: 0, stdout: `${o.specsRoot}\n`, stderr: '' } : { code: 1, stdout: '', stderr: 'Unknown config key' };
    if (args[0] === 'specs') return on.stopped ? { code: 1, stdout: '', stderr: 'Daemon not running. Start it with: rig daemon start' } : { code: 0, stdout: JSON.stringify(o.listed ?? []), stderr: '' };
    return o.rig ? o.rig(args, ms) : { code: 1, stdout: '', stderr: 'not expected' };
  };
  const settingsFile = join(home, '.ledge', 'openrig', 'specs.json');
  const specs = createSpecs({ run, projects: () => o.projects ?? [], home, openrigHome: join(home, '.openrig'), settingsFile, ...(o.now ? { now: o.now } : {}), ...(o.io ? { io: o.io } : {}), ...(o.ms ? { ms: o.ms } : {}) });
  return { specs, asked, on, settingsFile };
}
const names = async (m: ReturnType<typeof make>) => (await m.specs.list()).specs.map(s => `${s.group}:${s.name}`);

/** A linked worktree as Git writes it. */
function worktree(main: string, name: string): string {
  const dir = join(root, name), git = join(main, '.git', 'worktrees', name);
  put(join(git, 'commondir'), '../..\n'); put(join(git, 'gitdir'), `${join(dir, '.git')}\n`); put(join(dir, '.git'), `gitdir: ${git}\n`);
  return dir;
}

describe('on Windows, where there is no OpenRig', () => {
  it('every ask is refused, with nothing read, run or written', async () => {
    const app = join(root, 'app'); put(join(app, 'openrig', 'rig.yaml')); put(join(home, '.openrig', 'specs', 'mine', 'rig.yaml'));
    const settingsFile = join(home, '.ledge', 'openrig', 'specs.json'), run = vi.fn(), projects = vi.fn(() => [project('App', app)]);
    const io = Object.fromEntries(Object.keys(realIo).map(k => [k, vi.fn()])) as unknown as SpecIo;
    const s = createSpecs({ run, projects, home, openrigHome: join(home, '.openrig'), settingsFile, io, platform: 'win32' }), id = idOf(join(app, 'openrig', 'rig.yaml'));
    for (const ask of [s.list(), s.detail(id), s.resolve(id), s.validate(id), s.setSearch(false)]) await expect(ask).rejects.toThrow('not_installed');
    expect([await s.duplicate(id, 'copy'), await s.remove(id)]).toEqual([{ ok: false, error: 'not_installed' }, { ok: false, error: 'not_installed' }]);
    for (const f of [run, projects, ...Object.values(io)]) expect(f).not.toHaveBeenCalled();
    expect([existsSync(settingsFile), readdirSync(join(home, '.openrig', 'specs'))]).toEqual([false, ['mine']]);
  });
});

hidden('the list', () => {
  it('puts each file in its group, under an id made of its real path', async () => {
    const repo = put(join(root, 'app', 'openrig', 'rig.yaml'), rigYaml('ledge-dev'));
    const user = put(join(home, '.openrig', 'specs', 'bugfix', 'rig.yaml'), rigYaml('bugfix'));
    const shipped = put(join(root, 'pkg', 'factory', 'rig.yaml'), rigYaml('factory')), kernel = put(join(root, 'pkg', 'kernel', 'rig.yaml'), rigYaml('kernel'));
    const agent = put(join(root, 'pkg', 'qa', 'agent.yaml'), 'name: qa\n'), flow = put(join(root, 'pkg', 'loop.yaml'), 'name: loop\n');
    put(join(home, '.ledge', 'rigs', 'ledge', 'rig.yaml'), rigYaml('ledge'));
    const m = make({ projects: [project('Ledge', join(root, 'app'))], listed: [lib('agent', 'qa', agent, 'builtin'), lib('workflow', 'loop', flow, 'builtin'), lib('rig', 'factory', shipped, 'builtin'), lib('rig', 'kernel', kernel, 'builtin'), lib('rig', 'bugfix', user)] });
    const list = await m.specs.list();
    expect(list).toMatchObject({ library: 'ok', searchRepos: true });
    // The kernel is OpenRig's own rig, and a workflow is no team: neither is listed.
    expect(list.specs.map(s => `${s.group}:${s.name}`)).toEqual(['repo:ledge-dev', 'user:bugfix', 'builtin:factory', 'ledge:ledge', 'agent:qa']);
    expect(list.specs[0]).toEqual({ id: idOf(repo), name: 'ledge-dev', group: 'repo', path: repo, project: 'Ledge', mtime: expect.any(Number) });
    expect(list.specs[1]!.project).toBeUndefined();
    expect(SpecListSchema.parse(list)).toEqual(list);
  });

  it('two files of one name are two specs', async () => {
    const a = put(join(root, 'app', 'openrig', 'rig.yaml'), rigYaml('ledge-dev')), b = put(join(home, '.openrig', 'specs', 'openrig', 'rig.yaml'), rigYaml('ledge-dev'));
    const m = make({ projects: [project('Ledge', join(root, 'app'))], listed: [lib('rig', 'ledge-dev', b)] });
    const { specs } = await m.specs.list();
    expect(specs.map(s => [s.name, s.id])).toEqual([['ledge-dev', idOf(a)], ['ledge-dev', idOf(b)]]);
    expect((await m.specs.resolve(idOf(b)))?.path).toBe(b);
    expect((await m.specs.resolve(idOf(a)))?.path).toBe(a);
  });

  it('reads openrig/*.yaml, no deeper, and leaves a YAML that is no team', async () => {
    const app = join(root, 'app');
    put(join(app, 'openrig', 'rig.yaml'), rigYaml('one')); put(join(app, 'openrig', 'two.yaml'), rigYaml('two'));
    put(join(app, 'openrig', 'deep', 'rig.yaml'), rigYaml('deep')); put(join(app, 'sub', 'openrig', 'rig.yaml'), rigYaml('sub')); put(join(app, 'rig.yaml'), rigYaml('root'));
    put(join(app, 'openrig', 'notes.yaml'), 'a: 1\n'); put(join(app, 'openrig', 'draft.yaml'), 'name: draft\npods: []\n'); put(join(app, 'openrig', 'README.md'), '# x');
    expect(await names(make({ projects: [project('App', app)] }))).toEqual(['repo:draft', 'repo:one', 'repo:two']);
  });

  it('only this machine\'s folders are read', async () => {
    put(join(root, 'app', 'openrig', 'rig.yaml'));
    const p = project('App'); p.repos = [{ machine: 'server', path: join(root, 'app') }];
    expect(await names(make({ projects: [p] }))).toEqual([]);
  });

  it('the worktrees of one repository are one entry, the main folder\'s', async () => {
    const main = join(root, 'app'), file = put(join(main, 'openrig', 'rig.yaml'), rigYaml('team'));
    const a = worktree(main, 'wt-a'), b = worktree(main, 'wt-b');
    put(join(a, 'openrig', 'rig.yaml'), rigYaml('team-a')); put(join(b, 'openrig', 'rig.yaml'), rigYaml('team-b'));
    const { specs } = await make({ projects: [project('A', a, b)] }).specs.list();
    expect(specs.map(s => [s.name, s.path, s.project])).toEqual([['team', file, 'A']]);
    // The project that holds the main folder itself names it, whatever the order.
    expect((await make({ projects: [project('A', a), project('Main', main)] }).specs.list()).specs.map(s => s.project)).toEqual(['Main']);
  });
  it('a spec that only a worktree has so far is not hidden', async () => {
    const main = join(root, 'app'); mkdirSync(main);
    const a = worktree(main, 'wt-a'), b = worktree(main, 'wt-b');
    const file = put(join(a, 'openrig', 'rig.yaml'), rigYaml('new')); put(join(b, 'openrig', 'rig.yaml'), rigYaml('new'));
    expect((await make({ projects: [project('A', a, b)] }).specs.list()).specs.map(s => s.path)).toEqual([file]);
  });
  it('a submodule is its own repository', async () => {
    const app = join(root, 'app'), sub = join(app, 'lib'), file = put(join(sub, 'openrig', 'rig.yaml'), rigYaml('lib'));
    mkdirSync(join(app, '.git', 'modules', 'lib'), { recursive: true }); put(join(sub, '.git'), 'gitdir: ../.git/modules/lib\n');
    expect((await make({ projects: [project('A', sub)] }).specs.list()).specs.map(s => s.path)).toEqual([file]);
  });

  it('a .git file is followed only when that repository names the folder as its worktree', async () => {
    const main = join(root, 'app'); put(join(main, 'openrig', 'rig.yaml'), rigYaml('theirs'));
    const a = worktree(main, 'wt-a'), own = put(join(a, 'openrig', 'rig.yaml'), rigYaml('own'));
    put(join(main, '.git', 'worktrees', 'wt-a', 'gitdir'), `${join(root, 'other', '.git')}\n`);
    const { specs } = await make({ projects: [project('A', a)] }).specs.list();
    expect(specs.map(s => s.path)).toEqual([own]);
    // Git may also write that path relative to its own folder.
    put(join(main, '.git', 'worktrees', 'wt-a', 'gitdir'), '../../../../wt-a/.git\n');
    expect(await names(make({ projects: [project('A', a)] }))).toEqual(['repo:theirs']);
  });

  it('a link that leaves the project folder is not followed', async () => {
    const app = join(root, 'app'), inside = put(join(app, 'teams', 'in.yaml'), rigYaml('inside'));
    const out = put(join(root, 'elsewhere', 'rig.yaml'), rigYaml('outside'));
    mkdirSync(join(app, 'openrig')); symlinkSync(out, join(app, 'openrig', 'out.yaml')); symlinkSync(inside, join(app, 'openrig', 'in.yaml'));
    symlinkSync(join(app, 'gone'), join(app, 'openrig', 'dangling.yaml'));
    const other = join(root, 'other'); mkdirSync(other); symlinkSync(join(root, 'elsewhere'), join(other, 'openrig'));
    // A folder whose name only starts like the project's is outside too.
    const near = put(join(root, 'app-old', 'rig.yaml'), rigYaml('near')); symlinkSync(near, join(app, 'openrig', 'near.yaml'));
    const { specs } = await make({ projects: [project('A', app, other)] }).specs.list();
    expect(specs.map(s => s.path)).toEqual([inside]);
  });

  it('a file reached twice is listed once', async () => {
    const app = join(root, 'app'); put(join(app, 'openrig', 'rig.yaml')); symlinkSync(app, join(root, 'alias'));
    expect(await names(make({ projects: [project('A', app, join(root, 'alias'))] }))).toEqual(['repo:x']);
  });

  it('broken YAML stays, with its line; an unrelated one of the library is not called unreadable', async () => {
    const specsDir = join(home, '.openrig', 'specs'), repo = put(join(root, 'app', 'openrig', 'team.yaml'), 'pods: [\n a: : b\n');
    put(join(specsDir, 'story-qa', 'rig.yaml'), BROKEN); put(join(specsDir, 'nameless', 'rig.yaml'), 'pods: [\n');
    put(join(specsDir, 'story-qa', 'docker.yaml'), BROKEN); put(join(specsDir, 'empty', 'rig.yaml'), 'name: empty\npods: []\n');
    put(join(specsDir, 'node_modules', 'x', 'rig.yaml'), BROKEN);
    const { specs } = await make({ projects: [project('A', join(root, 'app'))] }).specs.list();
    expect(specs.map(s => `${s.group}:${s.name}`)).toEqual(['repo:team', 'user:empty', 'user:nameless', 'user:story-qa']);
    expect(specs[0]).toMatchObject({ path: repo, unreadable: { line: 2, message: expect.any(String) } });
    expect(specs[1]!.unreadable).toEqual({ message: 'not_a_rig_spec' });
    expect(specs[3]!.unreadable?.line).toBeGreaterThan(1);
    expect(specs[3]!.unreadable?.message).not.toContain('\n');
  });

  it('a spec OpenRig refuses for its content is listed, and so is one of the library\'s own folder setting', async () => {
    const seen = put(join(home, '.openrig', 'specs', 'no-version', 'rig.yaml'), rigYaml('no-version').replace(/^version.*\n/, ''));
    const set = put(join(root, 'catalog', 'epic', 'rig.yaml'), rigYaml('epic'));
    const { specs } = await make({ specsRoot: join(root, 'catalog') }).specs.list();
    expect(specs.map(s => [s.group, s.path, s.unreadable])).toEqual([['user', set, undefined], ['user', seen, undefined]]);
  });

  it('over 256 KB, a spec is unreadable and its text is not sent', async () => {
    const big = put(join(root, 'app', 'openrig', 'rig.yaml'), `${rigYaml('big')}# ${'x'.repeat(256 * 1024)}\n`);
    const { specs } = make({ projects: [project('A', join(root, 'app'))] });
    expect((await specs.list()).specs).toEqual([{ id: idOf(big), name: 'app', group: 'repo', path: big, project: 'A', mtime: expect.any(Number), unreadable: { message: 'too_large' } }]);
    expect(await specs.detail(idOf(big))).toMatchObject({ yaml: '', pods: [], folders: [] });
  });

  it('a project folder that is missing, or is a file, does not empty the list', async () => {
    put(join(root, 'app', 'openrig', 'rig.yaml')); put(join(root, 'file'), 'x'); put(join(root, 'odd', 'openrig'), 'x');
    expect(await names(make({ projects: [project('A', join(root, 'gone'), join(root, 'file'), join(root, 'odd'), join(root, 'app'))] }))).toEqual(['repo:x']);
  });

  it('OpenRig stopped: the repositories\' specs, and the library said stopped', async () => {
    put(join(root, 'app', 'openrig', 'rig.yaml'), rigYaml('team')); put(join(home, '.openrig', 'specs', 'mine', 'rig.yaml')); put(join(home, '.ledge', 'rigs', 'ledge', 'rig.yaml'));
    const list = await make({ projects: [project('A', join(root, 'app'))], stopped: true }).specs.list();
    expect(list).toMatchObject({ library: 'stopped', specs: [{ name: 'team', group: 'repo' }] });
    expect(list.specs).toHaveLength(1);
  });

  it.each([['not installed', { code: null, stdout: '', stderr: '' }], ['another failure', { code: 1, stdout: '', stderr: 'boom' }], ['no list', { code: 0, stdout: 'hello', stderr: '' }]])('%s: the library failed', async (_what, r) => {
    const specs = createSpecs({ run: async () => r, projects: () => [], home, openrigHome: join(home, '.openrig'), settingsFile: join(home, 's.json') });
    expect(await specs.list()).toEqual({ specs: [], library: 'failed', searchRepos: true });
  });

  it.skipIf(process.getuid?.() === 0)('a file that may not be read stays, with the reason', async () => {
    const file = put(join(root, 'app', 'openrig', 'rig.yaml')); chmodSync(file, 0);
    const m = make({ projects: [project('A', join(root, 'app'))] });
    expect((await m.specs.list()).specs).toEqual([{ id: idOf(file), name: 'app', group: 'repo', path: file, project: 'A', unreadable: { message: 'no_access' } }]);
    expect(await m.specs.detail(idOf(file))).toMatchObject({ yaml: '', pods: [] });
  });

  it('a link put in the place of a listed file is not followed', async () => {
    const mine = put(join(home, '.openrig', 'specs', 'mine', 'rig.yaml')), secret = put(join(root, 'secret.yaml'));
    const m = make({ listed: [lib('rig', 'x', mine)] });
    await m.specs.list();
    unlinkSync(mine); symlinkSync(secret, mine);
    expect(await m.specs.detail(idOf(mine))).toBeNull();
  });

  it('a list says the search setting it was made with', async () => {
    put(join(root, 'app', 'openrig', 'rig.yaml'));
    const m = make({ projects: [project('A', join(root, 'app'))] }), made = m.specs.list();
    await m.specs.setSearch(false);
    expect(await made).toMatchObject({ searchRepos: true, specs: [{ name: 'x' }] });
    expect(await m.specs.list()).toMatchObject({ searchRepos: false, specs: [] });
  });

  it('search off: no project folder is read, and the choice outlives a restart', async () => {
    const file = put(join(root, 'app', 'openrig', 'rig.yaml')), projects = [project('A', join(root, 'app'))];
    const m = make({ projects });
    await m.specs.setSearch(false);
    expect(await m.specs.list()).toEqual({ specs: [], library: 'ok', searchRepos: false });
    expect(await m.specs.resolve(idOf(file))).toBeNull();
    const again = make({ projects });
    expect((await again.specs.list()).searchRepos).toBe(false);
    await again.specs.setSearch(true);
    expect(await names(again)).toEqual(['repo:x']);
    expect(existsSync(`${again.settingsFile}.tmp`)).toBe(false);
  });

  it('a choice that cannot be written is refused and not applied', async () => {
    const m = make(); put(join(home, '.ledge', 'openrig'), 'a file where the folder goes');
    await expect(m.specs.setSearch(false)).rejects.toThrow();
    expect((await m.specs.list()).searchRepos).toBe(true);
  });
});

/** Nothing under the folders `dead` ever answers: every call there stays pending. `mounts`: the mount points besides `/`, or null when
 *  the system does not tell them. */
function deadIo(dead: string[], mounts: string[] | null = null) {
  const pending: string[] = [];
  const guard = <A extends unknown[], T>(real: (path: string, ...rest: A) => Promise<T>) => (path: string, ...rest: A): Promise<T> =>
    dead.some(d => path === d || path.startsWith(`${d}/`)) ? (pending.push(path), new Promise<T>(() => {})) : real(path, ...rest);
  const io: SpecIo = { mounts: async () => mounts && ['/', ...mounts], realpath: guard(realIo.realpath), readlink: guard(realIo.readlink), lstat: guard(realIo.lstat), readdir: guard(realIo.readdir), open: guard(realIo.open) };
  return { io, pending, dead };
}

describe('the mount points', () => {
  it('are read from mountinfo, spaces and all', () => {
    expect(mountPoints('75 80 0:29 / / rw - ext4 /dev/sdd rw\n76 80 0:32 / /mnt/My\\040Drive\\134x rw,relatime shared:1 - 9p C: rw\nodd\n')).toEqual(['/', '/mnt/My Drive\\x']);
  });
});

hidden('a folder that never answers', () => {
  it('the others are listed, detailed and resolved, and it is not entered again', async () => {
    const dead = join(root, 'dead'); mkdirSync(dead);
    const ok = put(join(root, 'ok', 'openrig', 'rig.yaml'), rigYaml('ok')), mine = put(join(home, '.openrig', 'specs', 'mine', 'rig.yaml'), rigYaml('mine'));
    const d = deadIo([dead]), m = make({ projects: [project('A', join(root, 'ok')), project('B', dead)], io: d.io, ms: 100 });
    // Asked together: one read of it is under way for all of them.
    const [list] = await Promise.all([m.specs.list(), m.specs.list(), m.specs.resolve(idOf(ok))]);
    expect(list.specs.map(s => s.path)).toEqual([ok, mine]);
    const from = Date.now();
    expect(await names(m)).toEqual(['repo:ok', 'user:mine']);
    expect((await m.specs.detail(idOf(ok)))?.entry.name).toBe('ok');
    expect((await m.specs.resolve(idOf(mine)))?.name).toBe('mine');
    // It may be a spec of the folder that does not answer: not said unknown.
    await expect(m.specs.resolve('0'.repeat(16))).rejects.toThrow();
    expect(list.unread).toEqual(['B']);
    expect(Date.now() - from).toBeLessThan(100);
    expect(d.pending).toHaveLength(1);
  });

  it('a dead drive takes one place, however many projects are on it, and the healthy ones are read from the first list', async () => {
    const drive = join(root, 'drive'), other = join(root, 'other drive'), projects = ['d1', 'd2', 'd3'].map(n => project(n, join(drive, n)));
    const ok = put(join(root, 'ok', 'openrig', 'rig.yaml'), rigYaml('ok')), alive = put(join(root, 'usb', 'app', 'openrig', 'rig.yaml'), rigYaml('alive'));
    symlinkSync(join(drive, 'd1'), join(root, 'link'));
    const d = deadIo([drive, other], [drive, join(root, 'usb'), other]);
    const m = make({ projects: [...projects, project('Linked', join(root, 'link')), project('Ok', join(root, 'ok')), project('Usb', join(root, 'usb', 'app'))], io: d.io, ms: 100 });
    for (let i = 0; i < 2; i++) {
      const list = await m.specs.list();
      expect(list.specs.map(s => s.path)).toEqual([ok, alive]);
      expect(list.unread).toEqual(['d1', 'd2', 'd3', 'Linked']);
      expect(SpecListSchema.parse(list)).toEqual(list);
    }
    expect(d.pending).toHaveLength(1);
    expect((await m.specs.detail(idOf(ok)))?.yaml).toBe(rigYaml('ok'));
  });
  it('two dead drives hold two reads, and never a folder of the root file system', async () => {
    const a = join(root, 'a'), b = join(root, 'b'), c = join(root, 'c'), ok = put(join(root, 'ok', 'openrig', 'rig.yaml'), rigYaml('ok'));
    const d = deadIo([a, b, c], [a, b, c]), m = make({ projects: [project('A', a), project('B', b), project('C', c), project('Ok', join(root, 'ok'))], io: d.io, ms: 100 });
    for (let i = 0; i < 2; i++) expect(await m.specs.list()).toMatchObject({ specs: [{ path: ok }], unread: ['A', 'B', 'C'] });
    expect(d.pending).toHaveLength(2);
    expect((await m.specs.resolve(idOf(ok)))?.name).toBe('ok');
  });

  it('a folder that leads to a dead drive is in the drive\'s place: a worktree of a repository there, a link, a file of the library', async () => {
    const drive = join(root, 'drive'), main = join(drive, 'app'), wt = join(root, 'wt'), linked = join(root, 'linked'); mkdirSync(linked);
    worktree(main, 'wt'); put(join(main, 'openrig', 'rig.yaml'), rigYaml('main')); symlinkSync(join(drive, 'app', 'openrig'), join(linked, 'openrig'));
    const ok = put(join(root, 'ok', 'openrig', 'rig.yaml'), rigYaml('ok')), mine = put(join(home, '.openrig', 'specs', 'mine', 'rig.yaml'), rigYaml('mine')), far = put(join(drive, 'far', 'rig.yaml'), rigYaml('far'));
    const dead: string[] = [], d = deadIo(dead, [drive]);
    const m = make({ projects: [project('W', wt), project('L', linked), project('Ok', join(root, 'ok'))], listed: [lib('rig', 'far', far), lib('rig', 'mine', mine)], io: d.io, ms: 100 });
    // While the drive answers, nothing of this shows.
    expect(await m.specs.list()).toEqual({ library: 'ok', searchRepos: true, specs: ['main', 'ok', 'far', 'mine'].map(name => expect.objectContaining({ name })) });
    dead.push(drive);
    for (let i = 0; i < 2; i++) expect(await m.specs.list()).toMatchObject({ library: 'failed', specs: [{ path: ok }, { path: mine }], unread: ['W', 'L'] });
    expect(d.pending).toHaveLength(1);
    expect((await m.specs.resolve(idOf(ok)))?.name).toBe('ok');
  });

  it('where the mounts are not told: two reads at most, and a folder already read keeps its specs, said not read again', async () => {
    const deads = ['d1', 'd2', 'd3', 'd4'].map(n => join(root, n)); deads.forEach(x => mkdirSync(x));
    const ok = put(join(root, 'ok', 'openrig', 'rig.yaml'), rigYaml('ok')), mine = put(join(home, '.openrig', 'specs', 'mine', 'rig.yaml'), rigYaml('mine'));
    const projects = [project('A', join(root, 'ok'))], d = deadIo(deads), m = make({ projects, io: d.io, ms: 100 });
    const first = await m.specs.list();
    expect(first.specs.map(s => s.name)).toEqual(['ok', 'mine']);
    expect('unread' in first).toBe(false);
    projects.unshift(project('B', ...deads));
    for (let i = 0; i < 3; i++) expect(await m.specs.list()).toMatchObject({ specs: [{ name: 'ok' }, { name: 'mine' }], unread: ['B', 'A'] });
    expect(d.pending).toHaveLength(2);
    // It cannot be read without a third read: a failure, never an old answer.
    await expect(m.specs.resolve(idOf(ok))).rejects.toThrow();
    await expect(m.specs.detail(idOf(ok))).rejects.toThrow();
    expect((await m.specs.detail(idOf(mine)))?.entry.name).toBe('mine');
  });

  it('one that stops answering once listed is a failure for its specs, not an unknown spec', async () => {
    const app = join(root, 'app'), file = put(join(app, 'openrig', 'rig.yaml')), dead: string[] = [], d = deadIo(dead), m = make({ projects: [project('A', app)], io: d.io, ms: 100 });
    await m.specs.list(); dead.push(app);
    for (let i = 0; i < 2; i++) for (const ask of [m.specs.resolve, m.specs.detail, m.specs.validate]) await expect(ask(idOf(file))).rejects.toThrow();
    expect(await m.specs.list()).toMatchObject({ specs: [], unread: ['A'] });
  });

  it('nor is one too slow to be read whole', async () => {
    const app = join(root, 'app'); for (let i = 0; i < 9; i++) put(join(app, 'openrig', `t${i}.yaml`), rigYaml(`t${i}`));
    const m = make({ projects: [project('A', app)], ms: 200, io: { realpath: async p => { if (p.endsWith('.yaml')) await new Promise(res => setTimeout(res, 40)); return realIo.realpath(p); } } });
    const { specs, unread } = await m.specs.list();
    expect(specs.length).toBeGreaterThan(0); expect(specs.length).toBeLessThan(9);
    expect(unread).toEqual(['A']);
    await expect(m.specs.resolve(idOf(join(app, 'openrig', 't8.yaml')))).rejects.toThrow();
  });

  it('the library\'s specs folder setting neither: the rest of the library stays, and is not said whole', async () => {
    const dead = join(root, 'catalog'), theirs = put(join(dead, 'epic', 'rig.yaml')), mine = put(join(home, '.openrig', 'specs', 'mine', 'rig.yaml'), rigYaml('mine'));
    // OpenRig names a file of that folder too: it is not looked at with the others.
    const d = deadIo([dead]), m = make({ specsRoot: dead, listed: [lib('rig', 'epic', theirs), lib('rig', 'mine', mine)], io: d.io, ms: 100 });
    for (let i = 0; i < 2; i++) expect(await m.specs.list()).toMatchObject({ library: 'failed', specs: [{ name: 'mine' }] });
    expect(d.pending).toHaveLength(1);
    expect((await m.specs.resolve(idOf(mine)))?.name).toBe('mine');
    await expect(m.specs.resolve(idOf(theirs))).rejects.toThrow();
  });
  it('OpenRig\'s own folder neither: the library failed, it is not empty', async () => {
    put(join(home, '.openrig', 'specs', 'mine', 'rig.yaml')); put(join(root, 'app', 'openrig', 'rig.yaml'), rigYaml('team'));
    const d = deadIo([join(home, '.openrig')]), m = make({ projects: [project('A', join(root, 'app'))], io: d.io, ms: 100 });
    for (let i = 0; i < 2; i++) expect(await m.specs.list()).toMatchObject({ library: 'failed', specs: [{ name: 'team' }] });
  });

  it('is read again once it has answered', async () => {
    const slow = join(root, 'slow'); put(join(slow, 'openrig', 'rig.yaml'), rigYaml('slow'));
    let release = () => {}; const gate = new Promise<void>(res => { release = res; });
    const m = make({ projects: [project('A', slow)], ms: 100, io: { realpath: async p => { if (p === slow) await gate; return realIo.realpath(p); } } });
    expect(await names(m)).toEqual([]);
    release(); await new Promise(res => setTimeout(res, 50));
    expect(await names(m)).toEqual(['repo:slow']);
  });

  it('a pipe is no spec, nor a Git file: it is not waited for', async () => {
    const app = join(root, 'app'); put(join(app, 'openrig', 'rig.yaml')); execFileSync('mkfifo', [join(app, 'openrig', 'pipe.yaml')]);
    put(join(app, '.git'), 'gitdir: g\n'); mkdirSync(join(app, 'g')); execFileSync('mkfifo', [join(app, 'g', 'commondir')]);
    const from = Date.now();
    expect(await names(make({ projects: [project('A', app)] }))).toEqual(['repo:x']);
    expect(Date.now() - from).toBeLessThan(1000);
  });
});

hidden('what an ask costs', () => {
  /** Every file opened, and every text read. */
  function counting() {
    const opened: string[] = [], texts: string[] = [];
    const open: SpecIo['open'] = async path => { opened.push(path); const f = (await realIo.open(path))!; return { ...f, text: max => { texts.push(path); return f.text(max); } }; };
    return { opened, texts, io: { open } };
  }
  it('an unchanged file is parsed once, and one spec is found without opening the others', async () => {
    const a = put(join(root, 'app', 'openrig', 'a.yaml'), rigYaml('a')), b = put(join(root, 'app', 'openrig', 'b.yaml'), rigYaml('b'));
    const c = counting(), m = make({ projects: [project('A', join(root, 'app'))], io: c.io });
    await m.specs.list(); await m.specs.list();
    expect(c.texts).toEqual([a, b]);
    writeFileSync(a, rigYaml('longer')); await m.specs.list();
    expect(c.texts).toEqual([a, b, a]);
    // The same size and the same date, set back: the text is another one all the same.
    utimesSync(b, 5, 5); await m.specs.list(); writeFileSync(b, rigYaml('c')); utimesSync(b, 5, 5);
    expect((await m.specs.list()).specs.map(x => x.name)).toEqual(['longer', 'c']);
    c.opened.length = 0;
    expect((await m.specs.detail(idOf(b)))?.yaml).toBe(rigYaml('c'));
    expect(c.opened).toEqual([b]);
    await m.specs.resolve('0'.repeat(16));
    expect(c.opened).toEqual([b]);
  });

  it('reads 200 files of an openrig/ folder at most', async () => {
    for (let i = 0; i < 230; i++) put(join(root, 'app', 'openrig', `t${String(i).padStart(3, '0')}.yaml`), `name: t${i}\npods: [{id: p}]\n`);
    const { specs } = await make({ projects: [project('A', join(root, 'app'))] }).specs.list();
    expect([specs.length, specs.at(-1)!.name]).toEqual([200, 't199']);
  });

  const members = (n: number) => `[${Array.from({ length: n }, (_, i) => `{id: m${i}}`).join(', ')}]`;
  it.each([
    ['aliases that repeat a big pod', `name: x\na: &a {id: p, members: ${members(90)}}\npods: [${Array(90).fill('*a').join(', ')}]\n`],
    ['aliases that repeat a long text', `name: x\na: &a "${'y'.repeat(9000)}"\npods:\n  - id: p\n    members: [${Array.from({ length: 90 }, (_, i) => `{id: m${i}, cwd: *a}`).join(', ')}]\n`],
    ['aliases of aliases', `name: x\na: &a [1,1,1,1,1,1,1,1,1]\n${'bcdefgh'.split('').map((k, i) => `${k}: &${k} [${Array(9).fill(`*${'abcdefg'[i]}`).join(',')}]`).join('\n')}\npods: *h\n`],
    ['more seats than a team has', `name: x\npods: [{id: p, members: ${members(501)}}]\n`],
    ['thousands of keys', `name: x\npods: [{id: p}]\nk: {${Array.from({ length: 20_000 }, (_, i) => i.toString(36)).join(',')}}\n`],
    ['a deep nesting', `pods: ${'['.repeat(200_000)}`],
    ['thousands of errors on a long line', `pods: ${'}'.repeat(100_000)}`]
  ])('%s: unreadable, soon and in few words', async (_what, text) => {
    const file = put(join(root, 'app', 'openrig', 'rig.yaml'), text), m = make({ projects: [project('A', join(root, 'app'))] });
    const from = Date.now(), detail = await m.specs.detail(idOf(file));
    expect(detail).toMatchObject({ entry: { unreadable: { message: expect.any(String) } }, pods: [], folders: [], yaml: text });
    expect(JSON.stringify(detail).length).toBeLessThan(text.length * 1.5 + 1000);
    expect(Date.now() - from).toBeLessThan(1500); // measured well under; a wide margin for a busy machine
  });
  it('a few aliases, as a person writes them, are fine', async () => {
    const file = put(join(root, 'app', 'openrig', 'rig.yaml'), 'name: x\npods:\n  - id: p\n    members:\n      - &m {id: a, runtime: codex, cwd: &c ..}\n      - {id: b, runtime: codex, cwd: *c}\n');
    expect((await make({ projects: [project('A', join(root, 'app'))] }).specs.detail(idOf(file)))?.pods[0]!.members).toHaveLength(2);
  });
});

hidden('one spec', () => {
  it('gives its text, its seats and the folders they start in', async () => {
    const app = join(root, 'app'), file = put(join(app, 'openrig', 'rig.yaml'), rigYaml('team'));
    const detail = await make({ projects: [project('A', app)] }).specs.detail(idOf(file));
    expect(detail).toEqual({
      entry: { id: idOf(file), name: 'team', group: 'repo', path: file, project: 'A', mtime: expect.any(Number) }, yaml: readFileSync(file, 'utf8'), policy: 'builtin:auto',
      pods: [{ id: 'dev', label: 'Dev', members: [
        { id: 'build', runtime: 'claude-code', model: 'opus', agent: 'developer', ref: 'local:agents/developer', policy: 'builtin:ask', cwd: '..' },
        { id: 'review', runtime: 'codex', agent: 'reviewer', ref: 'local:agents/reviewer', cwd: '${project:x}/api' },
        { id: 'qa', runtime: 'codex', agent: 'qa', ref: 'local:agents/qa', cwd: '../' }] }],
      folders: [app, '${project:x}/api']
    });
    expect(SpecDetailSchema.parse(detail)).toEqual(detail);
  });

  it('an unreadable one keeps its text, an agent has no seats', async () => {
    const bad = put(join(root, 'app', 'openrig', 'rig.yaml'), BROKEN), agent = put(join(root, 'pkg', 'qa', 'agent.yaml'), 'name: qa\n');
    const m = make({ projects: [project('A', join(root, 'app'))], listed: [lib('agent', 'qa', agent)] });
    expect(await m.specs.detail(idOf(bad))).toMatchObject({ yaml: BROKEN, pods: [], folders: [], entry: { unreadable: { message: expect.any(String) } } });
    expect(await m.specs.detail(idOf(agent))).toMatchObject({ yaml: 'name: qa\n', pods: [], folders: [], entry: { group: 'agent' } });
  });

  it('an unknown or a stale id is null, and nothing is run for it', async () => {
    const file = put(join(root, 'app', 'openrig', 'rig.yaml')), mine = put(join(home, '.openrig', 'specs', 'mine', 'rig.yaml')), hidden = put(join(root, 'hidden', 'rig.yaml'));
    const m = make({ projects: [project('A', join(root, 'app'))], listed: [lib('rig', 'mine', mine)] });
    await m.specs.list();
    unlinkSync(file); unlinkSync(mine);
    for (const id of [idOf(file), idOf(mine), idOf(hidden), '0'.repeat(16), hidden]) {
      expect(await m.specs.resolve(id)).toBeNull();
      expect(await m.specs.detail(id)).toBeNull();
      expect(await m.specs.validate(id)).toBeNull();
    }
    expect(m.asked.some(a => a[0] === 'spec')).toBe(false);
  });

  it('is read again each time: a change of its file shows', async () => {
    const file = put(join(home, '.openrig', 'specs', 'mine', 'rig.yaml'), rigYaml('before'));
    const m = make({ listed: [lib('rig', 'before', file)] });
    await m.specs.list();
    writeFileSync(file, rigYaml('after')); utimesSync(file, 5, 5);
    expect(await m.specs.resolve(idOf(file))).toMatchObject({ name: 'after', mtime: 5000 });
    // A spec on show is asked for every 2 s: OpenRig's library is not listed each time.
    expect(m.asked.filter(a => a[0] === 'specs')).toHaveLength(1);
  });

  it('the library kept from the last read ends with its few seconds', async () => {
    const file = put(join(home, '.openrig', 'specs', 'mine', 'rig.yaml'));
    let at = 0;
    const m = make({ listed: [lib('rig', 'x', file)], now: () => at });
    await m.specs.list();
    m.on.stopped = true; at = 60_000;
    expect(await m.specs.resolve(idOf(file))).toBeNull();
  });
});

hidden('rig spec validate', () => {
  const file = () => put(join(root, 'app', 'openrig', 'rig.yaml'));
  const projects = () => [project('A', join(root, 'app'))];
  it('checks that very file, dated from before it was asked, with no stage OpenRig did not report', async () => {
    const path = file(); let at = 100;
    const m = make({ projects: projects(), now: () => at, rig: async () => { at = 900; return { code: 0, stdout: '{"valid":true,"errors":[]}', stderr: '' }; } });
    const check = await m.specs.validate(idOf(path));
    expect(check).toEqual({ kind: 'validate', at: 100, ok: true, stages: [], errors: [], warnings: [] });
    expect(m.asked).toContainEqual(['spec', 'validate', path, '--json']);
    expect((await m.specs.detail(idOf(path)))?.checked).toEqual(check);
  });
  it('gives OpenRig\'s errors', async () => {
    const path = file(), m = make({ projects: projects(), rig: async () => ({ code: 1, stdout: '{"valid":false,"errors":["version: required",3]}', stderr: '' }) });
    expect(await m.specs.validate(idOf(path))).toMatchObject({ ok: false, errors: ['version: required'] });
  });
  it.each([['no verdict', { code: 0, stdout: 'ok', stderr: '' }, 'failed'], ['a verdict of an unknown shape', { code: 0, stdout: '{"valid":"yes"}', stderr: '' }, 'failed'],
    ['valid, yet ended in error', { code: 1, stdout: '{"valid":true,"errors":[]}', stderr: '' }, 'failed'], ['no rig', { code: null, stdout: '', stderr: '' }, 'not_installed']])('%s is no check, good or bad', async (_w, r, code) => {
    const path = file(), m = make({ projects: projects(), rig: vi.fn(async () => r) });
    await expect(m.specs.validate(idOf(path))).rejects.toThrow(code);
    expect((await m.specs.detail(idOf(path)))?.checked).toBeUndefined();
  });
  it('an agent spec is not checked as a team', async () => {
    const agent = put(join(root, 'pkg', 'agent.yaml'), 'name: qa\n'), m = make({ listed: [lib('agent', 'qa', agent)] });
    await expect(m.specs.validate(idOf(agent))).rejects.toThrow('not_a_rig_spec');
    expect(m.asked.some(a => a[0] === 'spec')).toBe(false);
  });
});

/** `rig specs` as OpenRig 0.8.1 does it: `add` copies the folder under its own name and refuses one that exists, `remove` deletes the
 *  spec's YAML and nothing else. `before`: what happens first; a result it gives is the command's. */
function library(o: Parameters<typeof make>[0] & { before?: (args: string[]) => Awaited<ReturnType<RigRun>> | void } = {}) {
  const specsDir = join(home, '.openrig', 'specs'), calls: string[][] = [], copies = join(home, '.ledge', 'openrig', 'copies');
  mkdirSync(specsDir, { recursive: true });
  const out = (code: number | null, stdout = '', stderr = '') => ({ code, stdout, stderr }), idOfFile = (path: string) => createHash('sha256').update(`user_file:${path}`).digest('hex').slice(0, 16);
  const rigs = () => readdirSync(specsDir).map(n => join(specsDir, n, 'rig.yaml')).filter(f => existsSync(f)).map(f => ({ ...lib('rig', basename(dirname(f)), f), id: idOfFile(f) }));
  const run: RigRun = async args => {
    calls.push(args);
    const said = o.before?.(args); if (said) return said;
    if (args[0] === 'config') return out(1, '', 'Unknown config key');
    if (args[1] === 'ls') return out(0, JSON.stringify([...(o.listed ?? []), ...rigs()]));
    if (args[1] === 'add') {
      const dest = join(specsDir, basename(args[2]!));
      if (existsSync(dest)) return out(1, '', `A spec directory already exists at ${dest}. Remove or rename it before adding this spec.`);
      cpSync(args[2]!, dest, { recursive: true });
      return out(0, JSON.stringify({ name: basename(dest), kind: 'rig', path: dest, id: null, entry: null }));
    }
    const it = rigs().find(e => e.id === args[2]);
    if (!it) return out(1, '', 'not found');
    unlinkSync(it.resolvedSourcePath);
    return out(0, '{"ok":true}');
  };
  const specs = createSpecs({ run, projects: () => o.projects ?? [], home, openrigHome: join(home, '.openrig'), settingsFile: join(home, '.ledge', 'openrig', 'specs.json'), ...(o.io ? { io: o.io } : {}), ...(o.ms ? { ms: o.ms } : {}) });
  const ran = (verb: string) => calls.filter(c => c[1] === verb);
  return { specs, specsDir, copies, ran, clean: () => !existsSync(copies) && readdirSync(specsDir).every(n => !n.startsWith('.')) };
}
const TEAM = `# The team. Keep this line.
version: "0.2"   # the format
name: 'team'  # its name
culture_file: CULTURE.md

pods:
  - id: dev
    members:
      - { id: build, agent_ref: "local:agents/dev", runtime: codex }  # inside
      - id: lead
        agent_ref: local:../shared/lead # outside
        runtime: claude-code
      - id: qa
        agent_ref: "path:/opt/agents/qa"
        runtime: codex
`;

hidden('duplicate', () => {
  function team(): { app: string; file: string } {
    const app = join(root, 'app'), file = put(join(app, 'openrig', 'rig.yaml'), TEAM);
    put(join(app, 'openrig', 'CULTURE.md'), 'Be kind: local:../shared/x\n'); put(join(app, 'shared', 'lead', 'agent.yaml'), 'name: lead\n');
    put(join(app, 'openrig', 'agents', 'dev', 'agent.yaml'), 'name: dev\nimports:\n  - ref: local:../common\n  - ref: local:../../../shared/lead # shared\n');
    chmodSync(put(join(app, 'openrig', 'agents', 'dev', 'run.sh'), '#!/bin/sh\n'), 0o755);
    return { app, file };
  }

  it('copies the folder under the new name, its comments and order kept, and tells what it still depends on', async () => {
    const { app, file } = team(), l = library({ projects: [project('A', app)] });
    put(join(app, 'openrig', 'other.yaml'), rigYaml('other')); put(join(app, 'openrig', '.git', 'config'), 'x'); put(join(app, 'openrig', 'node_modules', 'x', 'i.js'), 'x');
    const done = await l.specs.duplicate(idOf(file), 'team-two'), dir = join(l.specsDir, 'team-two'), shared = join(app, 'shared', 'lead');
    expect(done).toEqual({ ok: true, specId: idOf(join(dir, 'rig.yaml')), path: dir, depends: [shared, '/opt/agents/qa'] });
    expect(readFileSync(join(dir, 'rig.yaml'), 'utf8')).toBe(TEAM.replace("'team'", '"team-two"').replace('local:../shared/lead', `"path:${shared}"`));
    expect(readFileSync(join(dir, 'agents', 'dev', 'agent.yaml'), 'utf8')).toBe(`name: dev\nimports:\n  - ref: local:../common\n  - ref: "path:${shared}" # shared\n`);
    expect(readFileSync(join(dir, 'CULTURE.md'), 'utf8')).toBe('Be kind: local:../shared/x\n');
    expect(statSync(join(dir, 'agents', 'dev', 'run.sh')).mode & 0o777).toBe(0o755);
    // Another team of that folder is not copied with it, nor Git's folder and the installed packages.
    expect(readdirSync(dir).sort()).toEqual(['CULTURE.md', 'agents', 'rig.yaml']);
    expect(readFileSync(file, 'utf8')).toBe(TEAM);
    expect(l.clean()).toBe(true);
    // It can be read, and so launched, at once.
    expect((await l.specs.resolve(done.specId!))?.name).toBe('team-two');
  });

  it('a folder a seat starts in, outside the copy, stays the original\'s; the others are as written', async () => {
    const app = join(root, 'app'), cwds = ['..', '"../web/"', '.', './sub', '~', '~/x', '$HOME/x', '${project:web}/api', '/abs', '../openrig/sub', '""'];
    const text = (all: string[]) => `name: x\npods:\n  - id: p\n    members:\n${all.map((c, i) => `      - { id: m${i}, cwd: ${c} } # ${i}\n`).join('')}      - id: anchor\n        cwd: &out ../out\n      - id: alias\n        cwd: *out\n`;
    const file = put(join(app, 'openrig', 'rig.yaml'), text(cwds.map(c => (c.startsWith('$') || c.startsWith('~') ? `"${c}"` : c)))), l = library({ projects: [project('A', app)] });
    expect(await l.specs.duplicate(idOf(file), 'copy')).toMatchObject({ ok: true, depends: [app, join(app, 'web'), join(app, 'out')] });
    expect(readFileSync(join(l.specsDir, 'copy', 'rig.yaml'), 'utf8')).toBe(text([`"${app}"`, `"${join(app, 'web')}"`, '.', './sub', '"~"', '"~/x"', '"$HOME/x"', '"${project:web}/api"', '/abs', '"sub"', '""']).replace('name: x', 'name: "copy"').replace('&out ../out', `&out "${join(app, 'out')}"`));
    // A file alone leaves its folder with every path but `.`.
    const solo = put(join(l.specsDir, 'solo.yaml'), 'name: solo\npods: [{id: p, members: [{id: a, cwd: .}, {id: b, cwd: sub}]}]\n');
    expect(await l.specs.duplicate(idOf(solo), 'copy2')).toMatchObject({ ok: true, depends: [join(l.specsDir, 'sub')] });
  });

  it('a path that leaves the folder and comes back does not name the original\'s folder', async () => {
    const app = join(root, 'app'), file = put(join(app, 'openrig', 'rig.yaml'), 'name: x\npods: [{id: p, members: [{id: a, agent_ref: "local:../openrig/agents/a"}]}]\n');
    put(join(app, 'openrig', 'agents', 'a', 'agent.yaml'), 'name: a\nimports:\n  - ref: local:../../../openrig/agents/b\n  - ref: local:./../b/\n');
    const l = library({ projects: [project('A', app)] });
    expect(await l.specs.duplicate(idOf(file), 'copy')).toMatchObject({ ok: true, depends: [] });
    expect(readFileSync(join(l.specsDir, 'copy', 'rig.yaml'), 'utf8')).toBe('name: "copy"\npods: [{id: p, members: [{id: a, agent_ref: "local:agents/a"}]}]\n');
    expect(readFileSync(join(l.specsDir, 'copy', 'agents', 'a', 'agent.yaml'), 'utf8')).toBe('name: a\nimports:\n  - ref: "local:../b"\n  - ref: local:./../b/\n');
  });

  it.each(['>-\n  my\n  team', '|\n  team', '>+\n  team\n'])('a name written on lines of its own (%j) is replaced too', async written => {
    const app = join(root, 'app'), file = put(join(app, 'openrig', 'rig.yaml'), `version: "0.2"\nname: ${written}\npods: [{id: p}]\n`), l = library({ projects: [project('A', app)] });
    expect(await l.specs.duplicate(idOf(file), 'copy')).toMatchObject({ ok: true });
    expect(readFileSync(join(l.specsDir, 'copy', 'rig.yaml'), 'utf8')).toBe('version: "0.2"\nname: "copy"\npods: [{id: p}]\n');
  });

  it('a team deeper in the folder is copied under its own name', async () => {
    const l = library(), file = put(join(l.specsDir, 'mine', 'rig.yaml'), rigYaml('mine')); put(join(l.specsDir, 'mine', 'small', 'rig.yaml'), rigYaml('small'));
    expect(await l.specs.duplicate(idOf(file), 'copy')).toMatchObject({ ok: true });
    // Two files, two specs: OpenRig lists both as well.
    expect(await l.specs.list().then(x => x.specs.map(e => e.name))).toEqual(['copy', 'mine', 'small', 'small']);
  });

  it('a team that is not in a rig.yaml becomes one, beside no other', async () => {
    const app = join(root, 'app'), file = put(join(app, 'openrig', 'small.yaml'), rigYaml('small')); put(join(app, 'openrig', 'rig.yaml'), rigYaml('big'));
    const l = library({ projects: [project('A', app)] });
    expect(await l.specs.duplicate(idOf(file), 'copy')).toMatchObject({ ok: true });
    expect(readdirSync(join(l.specsDir, 'copy'))).toEqual(['rig.yaml']);
    expect(readFileSync(join(l.specsDir, 'copy', 'rig.yaml'), 'utf8')).toBe(rigYaml('small').replace('name: small', 'name: "copy"').replace('".."', `"${app}"`).replace('"../"', `"${app}"`));
  });

  it('a file alone in the library is copied without the rest of the library', async () => {
    const l = library(), file = put(join(l.specsDir, 'solo.yaml'), 'pods: [{id: p, members: [{id: a, agent_ref: "local:agents/a"}]}]\n'); put(join(l.specsDir, 'mine', 'rig.yaml'));
    const docs = put(join(l.specsDir, 'docs.yaml'), 'name: docs\nculture_file: C.md\npods: [{id: p}]\n');
    expect(await l.specs.duplicate(idOf(file), 'copy')).toMatchObject({ ok: true, depends: [join(l.specsDir, 'agents', 'a')] });
    expect(readdirSync(join(l.specsDir, 'copy'))).toEqual(['rig.yaml']);
    expect((await l.specs.list()).specs.map(x => x.name)).toContain('copy');
    // What it reads beside it would be missing.
    expect(await l.specs.duplicate(idOf(docs), 'copy2')).toEqual({ ok: false, error: 'needs_files' });
  });

  it('refuses a name that is taken or no name, before anything is added', async () => {
    const { app, file } = team(), l = library({ projects: [project('A', app)] }), id = idOf(file);
    put(join(l.specsDir, 'folder', 'other.yaml'), rigYaml('inside')); mkdirSync(join(l.specsDir, 'empty'));
    for (const name of ['team', 'inside', 'empty', 'ledge', 'kernel']) expect([name, await l.specs.duplicate(id, name)]).toEqual([name, { ok: false, error: 'exists' }]);
    // `build` and the like: folders OpenRig's library does not enter, so the copy would never be listed.
    for (const name of ['', '../x', '-x', 'a/b', 'build', 'dist', 'node_modules']) expect(await l.specs.duplicate(id, name)).toEqual({ ok: false, error: 'invalid_name' });
    expect(await l.specs.duplicate('0'.repeat(16), 'x')).toEqual({ ok: false, error: 'unknown_spec' });
    expect(l.ran('add')).toEqual([]);
    expect(l.clean()).toBe(true);
  });

  it.each<[string, string, (dir: string) => void]>([
    ['a link', 'link', dir => symlinkSync('/etc/hosts', join(dir, 'agents', 'hosts'))],
    ['a linked folder', 'link', dir => symlinkSync('/etc', join(dir, 'etc'))],
    ['a pipe', 'link', dir => execFileSync('mkfifo', [join(dir, 'pipe')])],
    ['more than 5 MB', 'too_large', dir => { for (let i = 0; i < 3; i++) writeFileSync(join(dir, `b${i}`), Buffer.alloc(2 * 1024 * 1024)); }],
    ['more than 500 files', 'too_large', dir => { for (let i = 0; i < 501; i++) writeFileSync(join(dir, `f${i}`), ''); }],
    ['more than 500 folders', 'too_large', dir => { for (let i = 0; i < 501; i++) mkdirSync(join(dir, `d${i}`)); }],
    ['a broken spec', 'unreadable', dir => writeFileSync(join(dir, 'rig.yaml'), BROKEN)]
  ])('refuses %s, and leaves nothing behind', async (_what, error, spoil) => {
    const { app, file } = team(), l = library({ projects: [project('A', app)] });
    spoil(join(app, 'openrig'));
    expect(await l.specs.duplicate(idOf(file), 'copy')).toEqual({ ok: false, error });
    expect(l.ran('add')).toEqual([]);
    expect(readdirSync(l.specsDir)).toEqual([]);
    expect(l.clean()).toBe(true);
  });

  it('OpenRig refuses, is stopped or dies midway: nothing stays, and what a dead Ledge left goes at the next start', async () => {
    const { app, file } = team(), id = idOf(file), projects = [project('A', app)];
    const answer = (code: number | null, stderr: string, more = {}) => (args: string[]) => (args[1] === 'add' ? { code, stdout: '', stderr, ...more } : undefined);
    const bad = library({ projects, before: answer(1, 'File is not a valid RigSpec or AgentSpec.') });
    expect(await bad.specs.duplicate(id, 'copy')).toEqual({ ok: false, error: 'File is not a valid RigSpec or AgentSpec.' });
    expect(bad.clean()).toBe(true);
    expect(await library({ projects, before: answer(null, '') }).specs.duplicate(id, 'copy')).toEqual({ ok: false, error: 'not_installed' });
    expect(await library({ projects, before: args => (args[1] === 'ls' ? { code: 1, stdout: '', stderr: 'Daemon not running' } : undefined) }).specs.duplicate(id, 'copy')).toEqual({ ok: false, error: 'daemon_stopped' });
    // Killed while it copied: its own half-made folder is removed, and only that one.
    const theirs = put(join(home, '.openrig', 'specs', '.spec-add-theirs', 'copy', 'rig.yaml'));
    const cut = library({ projects, before: args => { if (args[1] !== 'add') return; put(join(home, '.openrig', 'specs', '.spec-add-ours', 'copy', 'rig.yaml')); return { code: 1, stdout: '', stderr: '', timedOut: true }; } });
    expect(await cut.specs.duplicate(id, 'copy')).toMatchObject({ ok: false });
    expect(readdirSync(cut.specsDir)).toEqual(['.spec-add-theirs']);
    expect(existsSync(theirs)).toBe(true);
    put(join(cut.copies, 'half', 'rig.yaml')); library();
    await vi.waitFor(() => expect(existsSync(cut.copies)).toBe(false));
  });

  it('added although OpenRig then failed: the copy is there, and that is what is said', async () => {
    const { app, file } = team();
    const l = library({ projects: [project('A', app)], before: args => { if (args[1] !== 'add') return; cpSync(args[2]!, join(home, '.openrig', 'specs', 'copy'), { recursive: true }); return { code: 1, stdout: '', stderr: 'fetch failed' }; } });
    expect(await l.specs.duplicate(idOf(file), 'copy')).toMatchObject({ ok: true, path: join(l.specsDir, 'copy') });
  });

  it('a dead drive is not waited for, whether it holds the spec or not', async () => {
    const { app, file } = team(), dead: string[] = [], d = deadIo(dead, [app]), other = put(join(root, 'ok', 'openrig', 'rig.yaml'), rigYaml('ok'));
    const l = library({ projects: [project('A', app), project('B', join(root, 'ok'))], io: d.io, ms: 100 });
    await l.specs.list(); dead.push(app);
    const from = Date.now();
    expect(await l.specs.duplicate(idOf(file), 'copy')).toEqual({ ok: false, error: 'not_read' });
    expect(await l.specs.duplicate(idOf(other), 'copy')).toMatchObject({ ok: true });
    expect(Date.now() - from).toBeLessThan(1000);
    expect(d.pending).toHaveLength(1);
  });

  it('OpenRig\'s lock: nothing else acts on it meanwhile, and it is given back after a failure', async () => {
    const rig = createOpenRig({ run: async () => ({ code: 1, stdout: '', stderr: '' }), home, rigsDir: join(root, 'rigs'), openrigHome: join(home, '.openrig') });
    let end = () => {}; const held = rig.exclusive!(() => new Promise<string>(res => { end = () => res('done'); }));
    expect(await rig.exclusive!(async () => 'second')).toBeNull();
    expect(await rig.duplicateRole('x', 'copy')).toMatchObject({ error: 'busy' });
    end(); expect(await held).toBe('done');
    await expect(rig.exclusive!(async () => { throw new Error('no'); })).rejects.toThrow('no');
    expect(await rig.exclusive!(async () => 'free')).toBe('free');
  });

  it('one gesture at a time: busy, and nothing is read', async () => {
    const { app, file } = team(), ran: string[][] = [];
    const specs = createSpecs({ run: async a => { ran.push(a); return { code: 1, stdout: '', stderr: '' }; }, projects: () => [project('A', app)], home, openrigHome: join(home, '.openrig'), settingsFile: join(home, 's', 's.json'), exclusive: async () => null });
    expect(await specs.duplicate(idOf(file), 'copy')).toEqual({ ok: false, error: 'busy' });
    expect(await specs.remove(idOf(file))).toEqual({ ok: false, error: 'busy' });
    expect(ran).toEqual([]);
  });
});

hidden('remove', () => {
  it('takes one of the owner\'s own out of the library, and its files stay', async () => {
    const l = library(), dir = join(l.specsDir, 'mine'), file = put(join(dir, 'rig.yaml'), TEAM), role = put(join(dir, 'agents', 'dev', 'agent.yaml'), 'name: dev\n');
    expect((await l.specs.list()).specs.map(x => x.name)).toEqual(['team']);
    expect(await l.specs.remove(idOf(file))).toEqual({ ok: true, kept: `${file}.removed` });
    // OpenRig deletes the spec's file: Ledge kept it under a name no library reads.
    expect(existsSync(file)).toBe(false);
    expect(readFileSync(`${file}.removed`, 'utf8')).toBe(TEAM);
    expect(existsSync(role)).toBe(true);
    expect(l.ran('remove')).toEqual([['specs', 'remove', expect.stringMatching(/^[0-9a-f]{16}$/), '--json']]);
    expect((await l.specs.list()).specs).toEqual([]);
    expect(await l.specs.resolve(idOf(file))).toBeNull();
    // A second time, the first one's file is not written over.
    put(file, rigYaml('again'));
    expect(await l.specs.remove(idOf(file))).toEqual({ ok: true, kept: `${file}.removed-2` });
    expect(readFileSync(`${file}.removed`, 'utf8')).toBe(TEAM);
  });

  it('refuses any other: a repository\'s, a delivered one, an agent, one through a link, one OpenRig does not list', async () => {
    const repo = put(join(root, 'app', 'openrig', 'rig.yaml')), shipped = put(join(root, 'pkg', 'factory', 'rig.yaml')), agent = put(join(home, '.openrig', 'specs', 'x', 'agent.yaml'), 'name: x\n'), out = put(join(root, 'out', 'rig.yaml'));
    const l = library({ projects: [project('A', join(root, 'app'))], listed: [lib('rig', 'factory', shipped, 'builtin'), lib('agent', 'x', agent), lib('rig', 'out', out)] });
    const broken = put(join(l.specsDir, 'broken', 'rig.yaml'), BROKEN), ledge = put(join(home, '.ledge', 'rigs', 'ledge', 'rig.yaml'));
    for (const file of [repo, shipped, out, ledge]) expect(await l.specs.remove(idOf(file))).toEqual({ ok: false, error: 'not_yours' });
    expect(await l.specs.remove(idOf(agent))).toEqual({ ok: false, error: 'not_a_rig_spec' });
    expect(await l.specs.remove('0'.repeat(16))).toEqual({ ok: false, error: 'unknown_spec' });
    const hidden = library({ before: args => (args[1] === 'ls' ? { code: 0, stdout: '[]', stderr: '' } : undefined) });
    expect(await hidden.specs.remove(idOf(broken))).toEqual({ ok: false, error: 'not_listed' });
    expect([...l.ran('remove'), ...hidden.ran('remove')]).toEqual([]);
    for (const file of [repo, shipped, out, ledge, agent, broken]) expect(existsSync(file)).toBe(true);
    expect(readdirSync(join(l.specsDir, 'broken'))).toEqual(['rig.yaml']);
  });

  it('OpenRig stopped or silent about it: said so, never an unknown spec', async () => {
    const l = library({ before: args => (args[1] === 'ls' ? { code: 1, stdout: '', stderr: 'Daemon not running' } : undefined) }), file = put(join(l.specsDir, 'mine', 'rig.yaml'));
    expect(await l.specs.remove(idOf(file))).toEqual({ ok: false, error: 'daemon_stopped' });
    expect(readdirSync(dirname(file))).toEqual(['rig.yaml']);
  });
  // As `rig specs remove --json` prints the daemon's 409 (dist/commands/specs.js, exit code 1).
  const REFUSAL = JSON.stringify({ ok: false, code: 'read_only', error: "Spec 'mine' is built in and cannot be removed." }, null, 2);
  it.each([
    ['its own refusal', { code: 1, stdout: `${REFUSAL}\n`, stderr: '' }, "Spec 'mine' is built in and cannot be removed."],
    ['no rig to run', { code: null, stdout: '', stderr: 'rig: command not found' }, 'not_installed'],
    ['stopped before anything was asked', { code: 1, stdout: '', stderr: 'Daemon not running. Start it with: rig daemon start' }, 'daemon_stopped']
  ])('OpenRig surely did nothing (%s): the spec stays, without a second file', async (_what, answer, error) => {
    const l = library({ before: args => (args[1] === 'remove' ? answer : undefined) }), file = put(join(l.specsDir, 'mine', 'rig.yaml'));
    expect(await l.specs.remove(idOf(file))).toEqual({ ok: false, error });
    expect(readdirSync(dirname(file))).toEqual(['rig.yaml']);
  });

  it.each([
    ['rig gives up after 5 s', { code: 1, stdout: '', stderr: 'The OpenRig daemon is slow to answer.' }],
    ['Ledge gives up', { code: 1, stdout: '', stderr: '', timedOut: true }],
    // The shared JSON of a transport failure (dist/cli-error.js): `ok: false` too, and nothing refused.
    ['rig says so in its JSON', { code: 1, stdout: JSON.stringify({ ok: false, error: { code: 'daemon_timeout', outcome: 'unknown', message: 'The daemon is slow to answer.' } }), stderr: '' }],
    ['a JSON of another shape', { code: 1, stdout: '{"ok":false,"error":"timeout"}', stderr: '' }],
    ['a success that is not seen', { code: 0, stdout: '{"ok":true}', stderr: '' }]
  ])('%s and OpenRig deletes the file later: uncertain, and its text is kept', async (_what, answer) => {
    const l = library({ before: args => (args[1] === 'remove' ? answer : undefined) }), file = put(join(l.specsDir, 'mine', 'rig.yaml'), TEAM);
    expect(await l.specs.remove(idOf(file))).toEqual({ ok: false, error: 'uncertain', kept: `${file}.removed` });
    unlinkSync(file);
    expect(readFileSync(`${file}.removed`, 'utf8')).toBe(TEAM);
    expect((await l.specs.list()).specs).toEqual([]);
  });

  it('a file that changes while it is kept is not removed: what was kept is no longer it', async () => {
    let file = '', changed = false;
    // The write of an editor, right after the copy was made.
    const l = library({ io: { open: async path => { if (path === file && existsSync(`${file}.removed`) && !changed) { changed = true; writeFileSync(file, rigYaml('later')); } return realIo.open(path); } } });
    file = put(join(l.specsDir, 'mine', 'rig.yaml'));
    expect(await l.specs.remove(idOf(file))).toEqual({ ok: false, error: 'changed' });
    expect(l.ran('remove')).toEqual([]);
    expect(readdirSync(dirname(file))).toEqual(['rig.yaml']);
    expect(readFileSync(file, 'utf8')).toBe(rigYaml('later'));
  });
});
