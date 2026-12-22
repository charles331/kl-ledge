// #164 « OpenRig › Spécifications » in the daemon: every spec by its file. Temporary folders and a fake `rig`, never the real ones.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { SpecDetailSchema, SpecListSchema, type Project } from '@ledge/protocol';
import type { RigRun } from '../src/daemon/openrig.js';
import { createSpecs } from '../src/daemon/openrigSpecs.js';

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

function make(o: { projects?: Project[]; listed?: Listed[]; stopped?: boolean; specsRoot?: string; rig?: RigRun; now?: () => number } = {}) {
  const asked: string[][] = [], on = { stopped: o.stopped === true };
  const run: RigRun = async (args, ms) => {
    asked.push(args);
    if (args[0] === 'config') return o.specsRoot ? { code: 0, stdout: `${o.specsRoot}\n`, stderr: '' } : { code: 1, stdout: '', stderr: 'Unknown config key' };
    if (args[0] === 'specs') return on.stopped ? { code: 1, stdout: '', stderr: 'Daemon not running. Start it with: rig daemon start' } : { code: 0, stdout: JSON.stringify(o.listed ?? []), stderr: '' };
    return o.rig ? o.rig(args, ms) : { code: 1, stdout: '', stderr: 'not expected' };
  };
  const settingsFile = join(home, '.ledge', 'openrig', 'specs.json');
  const specs = createSpecs({ run, projects: () => o.projects ?? [], home, openrigHome: join(home, '.openrig'), settingsFile, ...(o.now ? { now: o.now } : {}) });
  return { specs, asked, on, settingsFile };
}
const names = async (m: ReturnType<typeof make>) => (await m.specs.list()).specs.map(s => `${s.group}:${s.name}`);

describe('the list', () => {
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

  /** A linked worktree as Git writes it. */
  function worktree(main: string, name: string): string {
    const dir = join(root, name), git = join(main, '.git', 'worktrees', name);
    put(join(git, 'commondir'), '../..\n'); put(join(dir, '.git'), `gitdir: ${git}\n`);
    return dir;
  }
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

  it('over 1 MB, a spec is unreadable and its text is not sent', async () => {
    const big = put(join(root, 'app', 'openrig', 'rig.yaml'), `${rigYaml('big')}# ${'x'.repeat(1024 * 1024)}\n`);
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

describe('one spec', () => {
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

describe('rig spec validate', () => {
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
