import { describe, it, expect, beforeEach } from 'vitest';
import type { Machines, Project, Projects, ServerMessage } from '@ledge/protocol';
import { createFleetClient } from '../src/fleet';
import type { DaemonClient, DaemonStatus } from '../src/client';
import { LOCAL_MACHINE } from '../src/machines';
import { remoteSessionPlaced, withKeptApart, withoutProject, withProjectOrder, withRemoteBroughtIn, withRemoteHidden, withRemoteShown, withRemoteTakenOver } from '../src/projects';

// Projects of other machines (#160 follow-up, option A, docs/mockups/ledge-remote-projects.html).
function peer() {
  const sent: unknown[] = []; let onMsg = (_: ServerMessage) => {}; let onSt = (_: DaemonStatus) => {}; let status: DaemonStatus = 'connecting';
  const client: DaemonClient = { connect() {}, close() {}, send(m) { sent.push(m); }, status: () => status, onMessage(fn) { onMsg = fn; return () => {}; }, onStatus(fn) { onSt = fn; return () => {}; } };
  return { client, sent, set(s: DaemonStatus) { status = s; onSt(s); }, emit(m: ServerMessage) { onMsg(m); } };
}
const snap = (sshAlias?: string, extra: { sshProjects?: boolean } = {}): ServerMessage => ({ type: 'snapshot', ...(sshAlias ? { sshAlias } : {}), sessions: [], recents: [], daemon: { version: '0.6.0', install: 'npm', systemd: true, ...extra } });
const machinesMsg = (machines: Machines): ServerMessage => ({ type: 'machines', machines });
const PAPER: Project = { id: 'paper', name: 'Paper', color: 'green', description: 'PDF', repos: [{ machine: 'local', path: '/home/c/paper', origin: 'github.com/c/paper' }] };
const vmState: Projects = { projects: [PAPER], rules: [{ machine: 'local', path: '/home/c/tmp', project: 'paper' }], sessions: [{ machine: 'local', session: 's1', project: 'paper' }] };
const sets = (p: { sent: unknown[] }) => p.sent.filter(m => (m as { type: string }).type === 'projects.set');

/** This PC's daemon carries projects over SSH (#185) unless `sshProjects: false`. */
function setup({ sshProjects = true }: { sshProjects?: boolean } = {}) {
  const local = peer(), vm = peer();
  const api = createFleetClient([LOCAL_MACHINE], o => (o.url === LOCAL_MACHINE.url ? local.client : vm.client), { machinesFromDaemon: true });
  api.connect(); local.set('open'); local.emit(snap(undefined, sshProjects ? { sshProjects: true } : {}));
  local.emit(machinesMsg([{ id: 'local', label: 'Local' }, { id: 'vm', label: 'VM', ssh: 'vm' }]));
  vm.set('open');
  return { api, local, vm };
}

beforeEach(() => localStorage.clear());

describe('the fleet reads and writes the projects of other machines', () => {
  it('keeps each machine\'s projects, qualified, apart from this PC\'s', () => {
    const { api, vm } = setup();
    vm.emit(snap('vm')); vm.emit(machinesMsg([{ id: 'local', label: 'VM' }]));
    expect(api.fleet!.remoteProjects().get('vm')).toEqual({ status: 'unknown', projects: null });
    vm.emit({ type: 'projects', projects: vmState });
    const r = api.fleet!.remoteProjects().get('vm')!;
    expect(r.status).toBe('online');
    expect(r.projects!.projects[0]!.repos).toEqual([{ machine: 'vm', path: '/home/c/paper', origin: 'github.com/c/paper' }]);
    expect(r.projects!.rules[0]!.machine).toBe('vm');
    expect(r.projects!.sessions![0]!.machine).toBe('vm');
    expect(api.fleet!.projects()).toBeNull();
    // The same Map while nothing changes (useSyncExternalStore).
    const view = api.fleet!.remoteProjects();
    vm.emit({ type: 'session.preview', id: 'x', lines: [] });
    expect(api.fleet!.remoteProjects()).toBe(view);
  });
  it('says « outdated » when the machine\'s daemon sends something else after its snapshot (it does not know projects)', () => {
    const { api, vm } = setup();
    vm.emit(snap('vm')); vm.emit(machinesMsg([{ id: 'local', label: 'VM' }])); vm.emit({ type: 'island', prefs: null });
    expect(api.fleet!.remoteProjects().get('vm')).toEqual({ status: 'outdated', projects: null });
    expect(() => api.fleet!.setRemoteProjects('vm', vmState)).toThrow(expect.objectContaining({ name: 'DaemonOutdated' }));
    expect(sets(vm)).toEqual([]);
  });
  it('blames this PC\'s daemon, not the machine, when this PC\'s daemon is from before #185 and the machine is reached over SSH', () => {
    const { api, vm } = setup({ sshProjects: false });
    vm.emit(snap('vm', { sshProjects: true })); vm.emit({ type: 'island', prefs: null });
    expect(api.fleet!.remoteProjects().get('vm')).toEqual({ status: 'outdated', projects: null, outdated: 'local' });
    expect(() => api.fleet!.setRemoteProjects('vm', vmState)).toThrow(expect.objectContaining({ name: 'DaemonOutdated', message: expect.stringContaining('local Ledge daemon') }));
    expect(sets(vm)).toEqual([]);
  });
  it('names the rev of the projects a save was built on as `base` (#185), and sends none when it does not know them', () => {
    const { api, local, vm } = setup();
    vm.emit(snap('vm')); vm.emit({ type: 'projects', projects: vmState, rev: 'r1' });
    const built = api.fleet!.remoteProjects().get('vm')!.projects!;
    api.fleet!.setRemoteProjects('vm', built, { from: built });
    api.fleet!.setRemoteProjects('vm', built);
    api.fleet!.setRemoteProjects('vm', built, { from: { projects: [], rules: [] } });
    expect(sets(vm).map(m => (m as { base?: string }).base)).toEqual(['r1', undefined, undefined]);
    local.emit({ type: 'projects', projects: { projects: [], rules: [] }, rev: 'p1' });
    const mine = api.fleet!.projects()!;
    api.fleet!.setProjects(mine, { from: mine });
    expect((sets(local).at(-1) as { base?: string }).base).toBe('p1');
  });
  it('keeps the last projects of a machine that went down, « offline », and drops a machine removed', () => {
    const { api, local, vm } = setup();
    vm.emit(snap('vm')); vm.emit({ type: 'projects', projects: vmState });
    vm.set('unreachable');
    const r = api.fleet!.remoteProjects().get('vm')!;
    expect(r.status).toBe('offline');
    expect(r.projects!.projects).toHaveLength(1);
    expect(() => api.fleet!.setRemoteProjects('vm', r.projects!)).toThrow(expect.objectContaining({ name: 'DaemonOffline' }));
    local.emit(machinesMsg([{ id: 'local', label: 'Local' }]));
    expect(api.fleet!.remoteProjects().has('vm')).toBe(false);
  });
  it('setRemoteProjects sends that machine\'s daemon its projects unqualified, and nothing to this PC\'s', () => {
    const { api, local, vm } = setup();
    vm.emit(snap('vm')); vm.emit({ type: 'projects', projects: vmState });
    const q = api.fleet!.remoteProjects().get('vm')!.projects!;
    api.fleet!.setRemoteProjects('vm', { ...q, projects: [{ ...q.projects[0]!, name: 'Papier' }] });
    expect(sets(vm)).toEqual([{ type: 'projects.set', projects: { ...vmState, projects: [{ ...PAPER, name: 'Papier' }] } }]);
    expect(sets(local)).toEqual([]);
    expect(() => api.fleet!.setRemoteProjects('vm', { projects: [{ ...PAPER, name: ' ' }], rules: [] })).toThrow();
    expect(() => api.fleet!.setRemoteProjects('local', q)).toThrow(expect.objectContaining({ name: 'DaemonOffline' }));
  });
  it('setRemoteProjects refuses a folder, rule or placement of another machine, keeping what that machine already held (review)', () => {
    const { api, vm } = setup();
    const own: Projects = { ...vmState, projects: [{ ...PAPER, repos: [...PAPER.repos, { machine: 'pc', path: '/its/pc' }] }] };
    vm.emit(snap('vm')); vm.emit({ type: 'projects', projects: own });
    const q = api.fleet!.remoteProjects().get('vm')!.projects!;
    const paper = q.projects[0]!;
    const refused = (next: Projects) => expect(() => api.fleet!.setRemoteProjects('vm', next)).toThrow(expect.objectContaining({ name: 'ForeignFolder' }));
    refused({ ...q, projects: [{ ...paper, repos: [...paper.repos, { machine: 'local', path: '/home/pc/app' }] }] });
    refused({ ...q, projects: [{ ...paper, repos: [...paper.repos, { machine: 'nas', path: '/srv' }] }] });
    refused({ ...q, rules: [...q.rules, { machine: 'local', path: '/home/pc/x', project: 'paper' }] });
    refused({ ...q, sessions: [...q.sessions!, { machine: 'local', session: 'pim', project: 'paper' }] });
    expect(sets(vm)).toEqual([]);
    // Its own folders, and the one it held on its own other machine, go.
    api.fleet!.setRemoteProjects('vm', { ...q, projects: [{ ...paper, repos: [...paper.repos, { machine: 'vm', path: '/home/c/new' }] }] });
    expect(sets(vm)).toHaveLength(1);
  });
});

const LEDGE: Project = { id: 'ledge', name: 'ledge', color: 'blue', description: '', repos: [{ machine: 'local', path: '/w/ledge', origin: 'github.com/kl/ledge' }] };
const pc: Projects = { projects: [LEDGE], rules: [] };
const vmLedge: Project = { id: 'ledge', name: 'ledge', color: 'pink', description: 'VM', repos: [{ machine: 'vm', path: '/srv/ledge', origin: 'github.com/kl/ledge' }, { machine: 'vm', path: '/srv/x', auto: true }, { machine: 'pc', path: '/elsewhere' }] };

describe('what this PC holds about other machines\' projects', () => {
  it('hides and shows again, an empty list once none is hidden', () => {
    const hidden = withRemoteHidden(pc, 'vm', 'paper');
    expect(hidden.hiddenRemote).toEqual([{ machine: 'vm', id: 'paper' }]);
    expect(withRemoteHidden(hidden, 'vm', 'paper')).toBe(hidden);
    const two = withRemoteHidden(hidden, 'nas', 'atlas');
    expect(withRemoteShown(two, 'vm').hiddenRemote).toEqual([{ machine: 'nas', id: 'atlas' }]);
    expect(withRemoteShown(two).hiddenRemote).toEqual([]);
    expect(withRemoteShown(pc)).toBe(pc);
  });
  it('keeps a pair apart once', () => {
    const kept = withKeptApart(pc, 'vm', 'ledge', 'ledge');
    expect(kept.keptApart).toEqual([{ machine: 'vm', id: 'ledge', project: 'ledge' }]);
    expect(withKeptApart(kept, 'vm', 'ledge', 'ledge')).toBe(kept);
  });
  it('brings a project of the VM into one of this PC: its own folders there join, then it is hidden', () => {
    const next = withRemoteBroughtIn(pc, 'vm', vmLedge, 'ledge')!;
    expect(next.projects[0]!.repos).toEqual([...LEDGE.repos, { machine: 'vm', path: '/srv/ledge', origin: 'github.com/kl/ledge' }]);
    expect(next.hiddenRemote).toEqual([{ machine: 'vm', id: 'ledge' }]);
    expect(withRemoteBroughtIn(pc, 'vm', vmLedge, 'gone')).toBeNull();
    const full = { ...pc, projects: [{ ...LEDGE, repos: Array.from({ length: 50 }, (_, i) => ({ machine: 'local', path: `/w/${i}` })) }] };
    expect(withRemoteBroughtIn(full, 'vm', vmLedge, 'ledge')).toBeNull();
  });
  it('takes a project of the VM over: a PC project with « (VM) » when the name is taken, at the original\'s place, the original hidden', () => {
    const ordered = { ...pc, projectOrder: ['vm:ledge', 'ledge'] };
    const { next, id } = withRemoteTakenOver(ordered, 'vm', 'VM', vmLedge)!;
    expect(id).toBe('ledge-vm');
    expect(next.projects[1]).toEqual({ id: 'ledge-vm', name: 'ledge (VM)', color: 'pink', description: 'VM', repos: [{ machine: 'vm', path: '/srv/ledge', origin: 'github.com/kl/ledge' }] });
    expect(next.projectOrder).toEqual(['ledge-vm', 'ledge']);
    expect(next.hiddenRemote).toEqual([{ machine: 'vm', id: 'ledge' }]);
    expect(withRemoteTakenOver(pc, 'vm', 'VM', { ...PAPER, repos: [{ machine: 'vm', path: '/p' }] })!.next.projects[1]!.name).toBe('Paper');
  });
  it('orders the tree and this PC\'s own list the same way', () => {
    const two = { ...pc, projects: [LEDGE, { ...LEDGE, id: 'b', name: 'B', repos: [{ machine: 'local', path: '/w/b' }] }] };
    const next = withProjectOrder(two, ['b', 'vm:paper', 'ledge']);
    expect(next.projectOrder).toEqual(['b', 'vm:paper', 'ledge']);
    expect(next.projects.map(p => p.id)).toEqual(['b', 'ledge']);
  });
  it('files a session of the VM by a placement: on this PC for its projects, on the VM for the VM\'s (review, design-ux)', () => {
    const otto = { id: 'vm:otto', machineId: 'vm' };
    const theirs: Projects = { projects: [{ ...PAPER, repos: [{ machine: 'vm', path: '/home/c/paper' }] }], rules: [] };
    const toPc = remoteSessionPlaced(otto, { machine: 'local', project: 'ledge' }, pc, theirs)!;
    expect(toPc).toEqual({ pc: { ...pc, sessions: [{ machine: 'vm', session: 'otto', project: 'ledge' }] } });
    const toVm = remoteSessionPlaced(otto, { machine: 'vm', project: 'paper' }, toPc.pc!, theirs)!;
    expect(toVm.theirs!.sessions).toEqual([{ machine: 'vm', session: 'otto', project: 'paper' }]);
    expect(toVm.pc!.sessions).toEqual([]);
    expect(remoteSessionPlaced(otto, { machine: 'vm', project: 'paper' }, pc, theirs)!.pc).toBeUndefined();
    expect(remoteSessionPlaced(otto, { machine: 'vm', project: 'paper' }, pc, null)).toBeNull();
    expect(remoteSessionPlaced(otto, { machine: 'nas', project: 'paper' }, pc, theirs)).toBeNull();
    expect(remoteSessionPlaced(otto, { machine: 'local', project: 'gone' }, pc, theirs)).toBeNull();
  });
  it('deleting a PC project keeps what this PC holds about other machines', () => {
    const held = { ...pc, hiddenRemote: [{ machine: 'vm', id: 'paper' }], keptApart: [{ machine: 'vm', id: 'ledge', project: 'ledge' }], projectOrder: ['vm:paper'] };
    const next = withoutProject(held, 'ledge', null);
    expect(next.hiddenRemote).toEqual(held.hiddenRemote);
    expect(next.projectOrder).toEqual(['vm:paper']);
  });
});
