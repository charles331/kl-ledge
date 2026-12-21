import { describe, it, expect } from 'vitest';
import { fleetProjectOf, isHiddenRemote, isRemoteProjectKey, orderedProjects, ProjectsSchema, qualifyRemote, remoteProjectKey, sameRepository, sessionOrderFor, takenOverName, unqualifyRemote, type Project, type Projects } from '../src/index.js';

// Projects of other machines (#160 follow-up, option A, docs/mockups/ledge-remote-projects.html).
const ORIGIN = 'github.com/kl/ledge';
const LEDGE: Project = { id: 'ledge', name: 'ledge', color: 'blue', description: '', repos: [{ machine: 'local', path: '/w/ledge', origin: ORIGIN }] };
const pc: Projects = { projects: [LEDGE], rules: [] };
const vmRaw: Projects = {
  projects: [
    { id: 'ledge', name: 'ledge', color: 'pink', description: '', repos: [{ machine: 'local', path: '/srv/ledge', origin: ORIGIN }] },
    { id: 'paper', name: 'Paper', color: 'green', description: '', repos: [{ machine: 'local', path: '/srv/paper' }] }
  ],
  rules: [{ machine: 'local', path: '/srv/tmp', project: 'paper' }],
  sessions: [{ machine: 'local', session: 'otto', project: 'paper' }]
};
const vm = qualifyRemote('vm', vmRaw);
const remotes = new Map([['vm', vm]]);
const on = (cwd: string, extra: object = {}) => ({ machineId: 'vm', cwd, ...extra });

describe('projects of other machines', () => {
  it('qualifies a machine\'s projects (its `local` named by its id) and back', () => {
    expect(vm.projects[0]!.repos[0]!.machine).toBe('vm');
    expect(vm.rules[0]!.machine).toBe('vm');
    expect(vm.sessions![0]!.machine).toBe('vm');
    expect(unqualifyRemote('vm', vm)).toEqual(vmRaw);
  });
  it('files a session first in a project of its own machine, as that machine does', () => {
    expect(fleetProjectOf(on('/srv/paper/src'), pc, remotes)).toEqual({ machine: 'vm', project: 'paper' });
    expect(fleetProjectOf(on('/srv/tmp/a'), pc, remotes)).toEqual({ machine: 'vm', project: 'paper' });
    // Placed on its own there (#127), by its id on its daemon.
    expect(fleetProjectOf(on('/home', { id: 'vm:otto' }), pc, remotes)).toEqual({ machine: 'vm', project: 'paper' });
    // Same repository on both: the VM's project, not the PC's by origin (never twice).
    expect(fleetProjectOf(on('/srv/ledge', { repoId: ORIGIN, repoPath: '/srv/ledge' }), pc, remotes)).toEqual({ machine: 'vm', project: 'ledge' });
  });
  it('then in a project of this PC (its folders there, #160 by origin) when its machine has none, or hides it', () => {
    // The VM files a clone of its own repository by origin, as it does itself (#160 there).
    expect(fleetProjectOf(on('/opt/ledge', { repoId: ORIGIN, repoPath: '/opt/ledge' }), pc, remotes)).toEqual({ machine: 'vm', project: 'ledge' });
    const ATLAS = 'github.com/kl/atlas';
    const withAtlas = { ...pc, projects: [...pc.projects, { id: 'atlas', name: 'Atlas', color: 'teal' as const, description: '', repos: [{ machine: 'local', path: '/w/atlas', origin: ATLAS }] }] };
    expect(fleetProjectOf(on('/opt/atlas', { repoId: ATLAS, repoPath: '/opt/atlas' }), withAtlas, remotes)).toEqual({ machine: 'local', project: 'atlas' });
    const clone = on('/opt/ledge', { repoId: ORIGIN, repoPath: '/opt/ledge' });
    const hidden = { ...pc, hiddenRemote: [{ machine: 'vm', id: 'ledge' }] };
    expect(isHiddenRemote(hidden, 'vm', 'ledge')).toBe(true);
    expect(fleetProjectOf(on('/srv/ledge', { repoId: ORIGIN, repoPath: '/srv/ledge' }), hidden, remotes)).toEqual({ machine: 'local', project: 'ledge' });
    expect(fleetProjectOf(clone, hidden, remotes)).toEqual({ machine: 'local', project: 'ledge' });
    // A machine that sent no projects (outdated) leaves this PC's; a session of this PC never looks at another machine's.
    expect(fleetProjectOf(clone, pc, new Map([['vm', null]]))).toEqual({ machine: 'local', project: 'ledge' });
    expect(fleetProjectOf({ machineId: 'local', cwd: '/srv/paper' }, pc, remotes)).toBeNull();
    expect(fleetProjectOf({ machineId: 'local', cwd: '/w/ledge' }, null, remotes)).toBeNull();
  });
  it('files a session of the VM put in one of this PC\'s projects on this PC there first (review, design-ux)', () => {
    const placed = { ...pc, sessions: [{ machine: 'vm', session: 'pim', project: 'ledge' }] };
    expect(fleetProjectOf(on('/srv/paper', { id: 'vm:pim' }), placed, remotes)).toEqual({ machine: 'local', project: 'ledge' });
    expect(fleetProjectOf(on('/srv/paper', { id: 'vm:other' }), placed, remotes)).toEqual({ machine: 'vm', project: 'paper' });
    // A placement to a project gone counts for nothing.
    expect(fleetProjectOf(on('/srv/paper', { id: 'vm:pim' }), { ...placed, sessions: [{ machine: 'vm', session: 'pim', project: 'gone' }] }, remotes)).toEqual({ machine: 'vm', project: 'paper' });
  });
  it('offers « Réunir » for the same repository, unless that pair was kept apart', () => {
    expect(sameRepository(pc, 'vm', vm.projects[0]!)).toBe('ledge');
    expect(sameRepository(pc, 'vm', vm.projects[1]!)).toBeNull();
    expect(sameRepository({ ...pc, keptApart: [{ machine: 'vm', id: 'ledge', project: 'ledge' }] }, 'vm', vm.projects[0]!)).toBeNull();
    expect(sameRepository(null, 'vm', vm.projects[0]!)).toBeNull();
  });
  it('orders the tree: the keys this PC placed, then its own, then each machine\'s in its order', () => {
    const keys = (p: Projects) => orderedProjects(p, remotes).map(x => x.key);
    expect(keys(pc)).toEqual(['ledge', 'vm:ledge', 'vm:paper']);
    expect(keys({ ...pc, projectOrder: ['vm:paper', 'gone', 'ledge'] })).toEqual(['vm:paper', 'ledge', 'vm:ledge']);
    expect(orderedProjects(pc, remotes)[2]).toEqual({ machine: 'vm', key: 'vm:paper', project: vm.projects[1] });
    expect(remoteProjectKey('vm', 'paper')).toBe('vm:paper');
    expect(isRemoteProjectKey('vm:paper')).toBe(true);
    expect(isRemoteProjectKey('paper')).toBe(false);
  });
  it('names a project taken over « name (label) » only when this PC has that name', () => {
    expect(takenOverName(pc, 'Ledge', 'VM')).toBe('Ledge (VM)');
    expect(takenOverName(pc, 'Paper', 'VM')).toBe('Paper');
  });
  it('keeps the session order of another machine\'s project when this PC\'s projects change, and reads the new fields', () => {
    expect(sessionOrderFor(pc, { 'vm:paper': ['vm:otto'], gone: ['x'], ledge: ['local:a'] })).toEqual({ 'vm:paper': ['vm:otto'], ledge: ['local:a'] });
    const held = { ...pc, projectOrder: ['vm:paper', 'ledge'], hiddenRemote: [{ machine: 'vm', id: 'ledge' }], keptApart: [{ machine: 'vm', id: 'ledge', project: 'ledge' }] };
    expect(ProjectsSchema.parse(held)).toEqual(held);
    expect(ProjectsSchema.safeParse({ ...pc, hiddenRemote: [{ machine: 'vm', id: 'Bad Id' }] }).success).toBe(false);
  });
});
