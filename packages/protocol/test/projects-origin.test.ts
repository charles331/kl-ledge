import { describe, it, expect } from 'vitest';
import { normalizeOrigin, parseClientMessage, projectOf, ProjectsSchema, repoCounts, sameOrigin, seenClones, withFoundClones, type Project, type Projects, type Repo } from '../src/index.js';

// Issue #160 (docs/mockups/ledge-same-repo-machines.html, option B): a project takes the sessions of the clones of its
// repositories on every machine, by their normalized Git origin.
const ORIGIN = 'github.com/kl-ledge/ledge';
const r = (machine: string, path: string, extra: Partial<Repo> = {}): Repo => ({ machine, path, ...extra });
const p = (id: string, repos: Repo[], extra: Partial<Project> = {}): Project => ({ id, name: id, color: 'blue', description: '', repos, ...extra });
const state = (...projects: Project[]): Projects => ({ projects, rules: [] });
const vm = (cwd: string, repoId?: string, repoPath?: string) => ({ machineId: 'vm', cwd, ...(repoId ? { repoId } : {}), ...(repoPath ? { repoPath } : {}) });

describe('normalizeOrigin', () => {
  it('gives the same repository for ssh, scp-like and https remotes', () => {
    for (const remote of ['git@github.com:kl-ledge/ledge.git', 'https://github.com/kl-ledge/ledge', 'https://github.com/kl-ledge/ledge.git', 'ssh://git@github.com/kl-ledge/ledge.git', 'https://user:secret@github.com/kl-ledge/ledge/', '  git@GitHub.com:kl-ledge/ledge  '])
      expect(normalizeOrigin(remote)).toBe(ORIGIN);
  });
  it('drops the port, the query and the credentials', () => {
    expect(normalizeOrigin('https://tok:x@gitlab.example.com:8443/team/app.git?ref=1')).toBe('gitlab.example.com/team/app');
  });
  it('is undefined for what is not a remote', () => {
    for (const remote of ['/srv/git/ledge.git', 'file:///srv/git/ledge.git', '', 'not a remote']) expect(normalizeOrigin(remote)).toBeUndefined();
  });
  it('compares origins case aside, never an absent one', () => {
    expect(sameOrigin('github.com/KL-Ledge/Ledge', ORIGIN)).toBe(true);
    expect(sameOrigin('github.com/dev/ledge', ORIGIN)).toBe(false);
    expect(sameOrigin(undefined, undefined)).toBe(false);
    expect(sameOrigin('', '')).toBe(false);
  });
});

describe('projectOf by origin (#160 option B)', () => {
  const ledge = p('ledge', [r('local', '/home/me/ledge', { origin: ORIGIN })]);

  it('files a session of a clone on another machine in the project of its repository', () => {
    expect(projectOf(vm('/srv/ledge', ORIGIN, '/srv/ledge'), state(ledge))).toBe('ledge');
    // A worktree of that clone, anywhere on the machine, follows.
    expect(projectOf(vm('/tmp/wt/feat-x', ORIGIN, '/srv/ledge'), state(ledge))).toBe('ledge');
    // On the same machine too: a worktree outside the project's folder.
    expect(projectOf({ machineId: 'local', cwd: '/home/me/wt/ledge-fix', repoId: ORIGIN }, state(ledge))).toBe('ledge');
  });
  it('compares the origins case aside', () => {
    expect(projectOf(vm('/srv/ledge', 'github.com/KL-Ledge/Ledge'), state(ledge))).toBe('ledge');
  });
  it('never takes a fork (another origin)', () => {
    expect(projectOf(vm('/srv/ledge-fork', 'github.com/dev/ledge'), state(ledge))).toBeNull();
  });
  it('takes nothing without an origin: no remote, or a remote daemon from before the field', () => {
    expect(projectOf(vm('/srv/ledge'), state(ledge))).toBeNull();
    expect(projectOf({ machineId: 'vm', cwd: '/srv/ledge' }, state(ledge))).toBeNull();
  });
  it('takes nothing from a project whose repositories have no origin yet', () => {
    expect(projectOf(vm('/srv/ledge', ORIGIN), state(p('ledge', [r('local', '/home/me/ledge')])))).toBeNull();
  });
  it('leaves out an excluded clone, by its folder or by its repository', () => {
    const excluding = p('ledge', ledge.repos, { excluded: [{ machine: 'vm', path: '/srv/ledge' }] });
    expect(projectOf(vm('/srv/ledge/packages/x', ORIGIN, '/srv/ledge'), state(excluding))).toBeNull();
    expect(projectOf(vm('/tmp/wt/feat-x', ORIGIN, '/srv/ledge'), state(excluding))).toBeNull();
    // The same folder on another machine is another clone.
    expect(projectOf({ machineId: 'box', cwd: '/srv/ledge', repoId: ORIGIN }, state(excluding))).toBe('ledge');
  });
  it('takes nothing by origin when the project is switched off', () => {
    expect(projectOf(vm('/srv/ledge', ORIGIN), state(p('ledge', ledge.repos, { autoClones: false })))).toBeNull();
    expect(projectOf(vm('/srv/ledge', ORIGIN), state(p('ledge', ledge.repos, { autoClones: true })))).toBe('ledge');
  });
  it('keeps the machine and folder first: a folder, a rule or a placement wins over the origin', () => {
    const other = p('other', [r('vm', '/srv')]);
    expect(projectOf(vm('/srv/ledge', ORIGIN), state(ledge, other))).toBe('other');
    expect(projectOf(vm('/srv/ledge', ORIGIN), { projects: [ledge, p('other', [])], rules: [{ machine: 'vm', path: '/srv/ledge', project: 'other' }] })).toBe('other');
    expect(projectOf({ ...vm('/srv/ledge', ORIGIN), id: 'vm:s1' }, { projects: [ledge, p('other', [])], rules: [], sessions: [{ machine: 'vm', session: 's1', project: 'other' }] })).toBe('other');
  });
  it('gives the first project in order when two hold the same repository', () => {
    expect(projectOf(vm('/srv/ledge', ORIGIN), state(p('a', [r('local', '/x', { origin: ORIGIN })]), ledge))).toBe('a');
  });
});

describe('projects schema (#160)', () => {
  it('carries origins, found clones, exclusions and the switch, and stays valid without them', () => {
    const full = { projects: [p('ledge', [r('local', '/home/me/ledge', { origin: ORIGIN }), r('vm', '/srv/ledge', { origin: ORIGIN, auto: true })], { autoClones: false, excluded: [{ machine: 'vm', path: '/tmp/test-clone', origin: ORIGIN }, { machine: 'box', path: '/srv/x' }] })], rules: [] };
    expect(ProjectsSchema.parse(full)).toEqual(full);
    expect(ProjectsSchema.parse({ projects: [p('ledge', [r('local', '/home/me/ledge')])], rules: [] }).projects[0]).toEqual(p('ledge', [r('local', '/home/me/ledge')]));
  });
  it('refuses an excluded folder that is not an absolute, normalized path', () => {
    expect(ProjectsSchema.safeParse({ projects: [p('ledge', [], { excluded: [{ machine: 'vm', path: 'srv/x' }] })], rules: [] }).success).toBe(false);
  });
});

// Issue #160 review: a found clone (`auto`) counts only while the project takes clones and its repository keeps that origin;
// the daemon merges what the sessions show into the projects as they are.
describe('found clones (#160 review)', () => {
  const ledge = p('ledge', [r('local', '/home/me/ledge', { origin: ORIGIN }), r('vm', '/srv/ledge', { origin: ORIGIN, auto: true })]);

  it('switched off, a found clone files nothing: back to option A', () => {
    expect(projectOf(vm('/srv/ledge/x', ORIGIN, '/srv/ledge'), state(ledge))).toBe('ledge');
    expect(projectOf(vm('/srv/ledge/x', ORIGIN, '/srv/ledge'), state({ ...ledge, autoClones: false }))).toBeNull();
    // A folder the user added still counts.
    expect(projectOf({ machineId: 'local', cwd: '/home/me/ledge/src' }, state({ ...ledge, autoClones: false }))).toBe('ledge');
  });
  it('a found clone of an origin the project no longer has files nothing', () => {
    const moved = p('ledge', [r('local', '/home/me/ledge', { origin: 'github.com/kl-ledge/new' }), r('vm', '/srv/ledge', { origin: ORIGIN, auto: true })]);
    expect(projectOf(vm('/srv/ledge/x', ORIGIN, '/srv/ledge'), state(moved))).toBeNull();
    expect(repoCounts(moved, moved.repos[1]!)).toBe(false);
  });
  it('withFoundClones follows a changed remote, then finds the clones of the new origin and not of the old one', () => {
    const s = state(p('ledge', [r('local', '/home/me/ledge', { origin: 'github.com/kl-ledge/old' })]));
    const next = withFoundClones(s, [{ machine: 'local', path: '/home/me/ledge', origin: ORIGIN }, { machine: 'vm', path: '/srv/old', origin: 'github.com/kl-ledge/old' }, { machine: 'vm', path: '/srv/ledge', origin: ORIGIN }]);
    expect(next.projects[0]!.repos).toEqual([r('local', '/home/me/ledge', { origin: ORIGIN }), r('vm', '/srv/ledge', { origin: ORIGIN, auto: true })]);
  });
  it('withFoundClones finds no clone from a found clone, nor for a project switched off', () => {
    expect(withFoundClones(state({ ...ledge, autoClones: false }), [{ machine: 'box', path: '/x', origin: ORIGIN }])).toEqual(state({ ...ledge, autoClones: false }));
    const onlyAuto = state(p('ledge', [r('vm', '/srv/ledge', { origin: ORIGIN, auto: true })]));
    expect(withFoundClones(onlyAuto, [{ machine: 'box', path: '/x', origin: ORIGIN }])).toBe(onlyAuto);
  });
  it('seenClones keeps each repository once, with an origin and an absolute folder', () => {
    expect(seenClones([
      { machineId: 'vm', repoId: ORIGIN, repoPath: '/srv/ledge/' }, { machineId: 'vm', repoId: ORIGIN, repoPath: '/srv/ledge' },
      { machineId: 'vm', repoPath: '/srv/x' }, { machineId: 'vm', repoId: ORIGIN, repoPath: 'rel' }, { repoId: ORIGIN, repoPath: '/w/ledge' }
    ])).toEqual([{ machine: 'vm', path: '/srv/ledge', origin: ORIGIN }, { machine: 'local', path: '/w/ledge', origin: ORIGIN }]);
  });
  it('withFoundClones never forgets an origin from a session: one without an origin teaches nothing (re-review 3)', () => {
    const s = state(p('ledge', [r('local', '/home/me/ledge', { origin: ORIGIN })]));
    expect(withFoundClones(s, [{ machine: 'local', path: '/home/me/ledge' }])).toBe(s);
    // The session that carries an origin counts, whichever comes first.
    const next = withFoundClones(s, [{ machine: 'local', path: '/home/me/ledge' }, { machine: 'local', path: '/home/me/ledge', origin: 'github.com/kl-ledge/new' }]);
    expect(next.projects[0]!.repos).toEqual([r('local', '/home/me/ledge', { origin: 'github.com/kl-ledge/new' })]);
  });
  it('carries projects.clones', () => {
    const m = { type: 'projects.clones', clones: [{ machine: 'vm', path: '/srv/ledge', origin: ORIGIN }] };
    expect(parseClientMessage(m)).toEqual(m);
    expect(() => parseClientMessage({ type: 'projects.clones', clones: [{ machine: 'vm', path: 'srv', origin: ORIGIN }] })).toThrow();
  });
});
