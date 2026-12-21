import { describe, it, expect } from 'vitest';
import { ProjectsSchema, type Project, type Projects, type Repo } from '@ledge/protocol';
import { withFoundClones } from '../src/projects';

// Issue #160 (docs/mockups/ledge-same-repo-machines.html, option B): the clones found by their origin are kept in the project.
const ORIGIN = 'github.com/kl-ledge/ledge';
const pc: Repo = { machine: 'local', path: '/home/me/ledge', origin: ORIGIN };
const p = (repos: Repo[], extra: Partial<Project> = {}): Project => ({ id: 'ledge', name: 'Ledge', color: 'blue', description: '', repos, ...extra });
const state = (...projects: Project[]): Projects => ({ projects, rules: [] });
const on = (machineId: string, cwd: string, repoPath: string, repoId: string | null = ORIGIN) => ({ machineId, cwd, repoPath, ...(repoId ? { repoId } : {}) });

describe('withFoundClones', () => {
  it('adds the clone of another machine as found by its origin, valid for the daemon', () => {
    const next = withFoundClones(state(p([pc])), [on('vm', '/srv/ledge/packages/x', '/srv/ledge')]);
    expect(next.projects[0]!.repos).toEqual([pc, { machine: 'vm', path: '/srv/ledge', origin: ORIGIN, auto: true }]);
    expect(ProjectsSchema.safeParse(next).success).toBe(true);
  });
  it('adds a clone once, whatever the number of its sessions and worktrees', () => {
    const next = withFoundClones(state(p([pc])), [on('vm', '/srv/ledge', '/srv/ledge'), on('vm', '/tmp/wt/a', '/srv/ledge'), on('vm', '/tmp/wt/b', '/srv/ledge')]);
    expect(next.projects[0]!.repos).toHaveLength(2);
    expect(withFoundClones(next, [on('vm', '/srv/ledge', '/srv/ledge')])).toBe(next);
  });
  it('gives a repository without an origin the one of a session in that repository', () => {
    const bare = { machine: 'local', path: '/home/me/ledge' };
    const next = withFoundClones(state(p([bare])), [on('local', '/home/me/ledge/src', '/home/me/ledge')]);
    expect(next.projects[0]!.repos).toEqual([pc]);
    // A session in a nested repository of another origin teaches nothing about the folder.
    expect(withFoundClones(state(p([bare])), [on('local', '/home/me/ledge/vendor/x', '/home/me/ledge/vendor/x', 'github.com/x/y')]).projects[0]!.repos).toEqual([bare]);
  });
  it('learns the origin and finds the clone in the same pass', () => {
    const next = withFoundClones(state(p([{ machine: 'local', path: '/home/me/ledge' }])), [on('local', '/home/me/ledge', '/home/me/ledge'), on('vm', '/srv/ledge', '/srv/ledge')]);
    expect(next.projects[0]!.repos.map(r => [r.machine, r.path, r.auto ?? false])).toEqual([['local', '/home/me/ledge', false], ['vm', '/srv/ledge', true]]);
  });
  it('finds nothing for a fork, a session without an origin, an excluded clone or a project switched off', () => {
    const s = state(p([pc]));
    expect(withFoundClones(s, [on('vm', '/srv/fork', '/srv/fork', 'github.com/dev/ledge')])).toBe(s);
    expect(withFoundClones(s, [on('vm', '/srv/ledge', '/srv/ledge', null)])).toBe(s);
    const excluded = state(p([pc], { excluded: [{ machine: 'vm', path: '/srv/ledge' }] }));
    expect(withFoundClones(excluded, [on('vm', '/srv/ledge', '/srv/ledge')])).toBe(excluded);
    const off = state(p([pc], { autoClones: false }));
    expect(withFoundClones(off, [on('vm', '/srv/ledge', '/srv/ledge')])).toBe(off);
  });
  it('leaves a clone another project holds by its folder or a rule where it is', () => {
    const other: Project = { id: 'other', name: 'Other', color: 'green', description: '', repos: [{ machine: 'vm', path: '/srv' }] };
    const s = state(p([pc]), other);
    expect(withFoundClones(s, [on('vm', '/srv/ledge', '/srv/ledge')])).toBe(s);
    const ruled: Projects = { projects: [p([pc])], rules: [{ machine: 'vm', path: '/srv/ledge', project: 'ledge' }] };
    expect(withFoundClones(ruled, [on('vm', '/srv/ledge', '/srv/ledge')])).toBe(ruled);
  });
  it('removes nothing when a machine goes away', () => {
    const found = withFoundClones(state(p([pc])), [on('vm', '/srv/ledge', '/srv/ledge')]);
    expect(withFoundClones(found, [])).toBe(found);
  });
  it('stops at the most repositories a project holds', () => {
    const full = state(p([pc, ...Array.from({ length: 49 }, (_, i) => ({ machine: 'local', path: `/w/r${i}` }))]));
    expect(withFoundClones(full, [on('vm', '/srv/ledge', '/srv/ledge')])).toBe(full);
  });
});
