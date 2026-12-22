// Projects of other machines as the tree shows them (#160 follow-up, option A, docs/mockups/ledge-remote-projects.html).
import { describe, expect, it } from 'vitest';
import type { RemoteProjects } from '@ledge/fleet';
import { fakeSession } from '@ledge/fleet/test/mockDaemon';
import type { Project, Projects } from '@ledge/protocol';
import { fleetProjectIdOf, fleetProjects, orderAfterMove } from '../src/fleet/remoteProjects';

const project = (id: string, name: string, machine: string, path: string, origin?: string): Project =>
  ({ id, name, color: 'blue', description: '', repos: [{ machine, path, ...(origin ? { origin } : {}) }] });
const O = 'github.com/kl-ledge/ledge';
const pc: Projects = { projects: [project('ledge', 'ledge', 'local', '/w/ledge', O)], rules: [] };
// The VM's projects as the fleet gives them: qualified, its own folders on `vm`.
const vm: Projects = { projects: [project('paper', 'Paper', 'vm', '/home/c/paper'), project('atlas', 'Atlas', 'vm', '/home/c/atlas')], rules: [] };
const online = (projects: Projects): RemoteProjects => ({ status: 'online', projects });

describe('the tree\'s projects with those of other machines', () => {
  it('shows a connected machine\'s projects after this PC\'s, named by their key, and keeps where they come from', () => {
    const f = fleetProjects(pc, new Map([['vm', online(vm)]]));
    expect(f.view!.projects.map(p => [p.id, p.name])).toEqual([['ledge', 'ledge'], ['vm:paper', 'Paper'], ['vm:atlas', 'Atlas']]);
    expect(f.remoteOf.get('vm:paper')).toMatchObject({ machine: 'vm', id: 'paper', project: { name: 'Paper' } });
    expect(f.remoteOf.has('ledge')).toBe(false);
    expect(f.hidden).toBe(0);
    expect(f.notes).toEqual([]);
  });

  it('follows this PC\'s order, other machines\' projects among its own', () => {
    const f = fleetProjects({ ...pc, projectOrder: ['vm:atlas', 'ledge'] }, new Map([['vm', online(vm)]]));
    expect(f.view!.projects.map(p => p.id)).toEqual(['vm:atlas', 'ledge', 'vm:paper']);
  });

  it('leaves out and counts the projects this PC hides', () => {
    const f = fleetProjects({ ...pc, hiddenRemote: [{ machine: 'vm', id: 'paper' }] }, new Map([['vm', online(vm)]]));
    expect(f.view!.projects.map(p => p.id)).toEqual(['ledge', 'vm:atlas']);
    expect(f.hidden).toBe(1);
  });

  it('hides a disconnected machine\'s projects and says so, and says when a machine\'s Ledge is too old', () => {
    const f = fleetProjects(pc, new Map<string, RemoteProjects>([['vm', { status: 'offline', projects: vm }], ['nas', { status: 'outdated', projects: null }], ['box', { status: 'unknown', projects: null }]]));
    expect(f.view!.projects.map(p => p.id)).toEqual(['ledge']);
    expect(f.notes).toEqual([{ machine: 'vm', kind: 'offline' }, { machine: 'nas', kind: 'outdated' }]);
    // #185 over SSH: this PC's daemon is the one too old to carry that machine's projects.
    const here = fleetProjects(pc, new Map<string, RemoteProjects>([['nas', { status: 'outdated', projects: null, outdated: 'local' }]]));
    expect(here.notes).toEqual([{ machine: 'nas', kind: 'outdated', local: true }]);
    // A disconnected machine's projects still file its sessions (hidden anyway): they keep their place when it is back.
    expect(f.remotes.get('vm')).toBe(vm);
  });

  it('says nothing of a disconnected machine that had no project to show', () => {
    const f = fleetProjects(pc, new Map<string, RemoteProjects>([['vm', { status: 'offline', projects: null }], ['nas', { status: 'offline', projects: { projects: [], rules: [] } }]]));
    expect(f.notes).toEqual([]);
  });

  it('files a VM session in the VM\'s project first, else in this PC\'s', () => {
    const remotes = new Map([['vm', vm]]);
    expect(fleetProjectIdOf({ ...fakeSession('vm:otto', { cwd: '/home/c/paper' }), machineId: 'vm' }, pc, remotes)).toBe('vm:paper');
    expect(fleetProjectIdOf({ ...fakeSession('pim', { cwd: '/w/ledge' }), machineId: 'local' }, pc, remotes)).toBe('ledge');
    expect(fleetProjectIdOf({ ...fakeSession('vm:max', { cwd: '/home/c/other' }), machineId: 'vm', repoId: O }, pc, remotes)).toBe('ledge');
    expect(fleetProjectIdOf({ ...fakeSession('vm:ida', { cwd: '/tmp' }), machineId: 'vm' }, pc, remotes)).toBeNull();
  });

  it('puts the shown projects in their new order, the hidden ones keeping their places', () => {
    const state: Projects = { ...pc, hiddenRemote: [{ machine: 'vm', id: 'paper' }] };
    const remotes = new Map([['vm', vm]]);
    // The tree shows ledge and vm:atlas; vm:paper, hidden, sits between them.
    expect(orderAfterMove(state, remotes, ['vm:atlas', 'ledge'])).toEqual(['vm:atlas', 'vm:paper', 'ledge']);
  });
});
