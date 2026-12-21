import { describe, it, expect, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import WebSocket from 'ws';
import type { Machines, Project, Projects, ServerMessage } from '@ledge/protocol';
import { createFleetClient } from '../src/fleet';
import { createDaemonClient, type DaemonClient, type DaemonStatus } from '../src/client';
import { LOCAL_MACHINE, useProjects } from '../src/machines';
import { createMockDaemon } from './mockDaemon';

function peer() {
  const sent: unknown[] = []; let onMsg = (_: ServerMessage) => {}; let onSt = (_: DaemonStatus) => {}; let status: DaemonStatus = 'connecting';
  const client: DaemonClient = { connect() {}, close() {}, send(m) { sent.push(m); }, status: () => status, onMessage(fn) { onMsg = fn; return () => {}; }, onStatus(fn) { onSt = fn; return () => {}; } };
  return { client, sent, set(s: DaemonStatus) { status = s; onSt(s); }, emit(m: ServerMessage) { onMsg(m); } };
}
const snap = (sshAlias?: string): ServerMessage => ({ type: 'snapshot', ...(sshAlias ? { sshAlias } : {}), sessions: [], recents: [], daemon: { version: '0.6.0', install: 'npm', systemd: true } });
const machinesMsg = (machines: Machines): ServerMessage => ({ type: 'machines', machines });
function setup() {
  const local = peer(), server = peer();
  const api = createFleetClient([LOCAL_MACHINE], o => (o.url === LOCAL_MACHINE.url ? local.client : server.client), { machinesFromDaemon: true });
  api.connect(); local.set('open'); local.emit(snap());
  return { api, local, server };
}
const A: Project = { id: 'a', name: 'A', color: 'blue', description: '', repos: [{ machine: 'local', path: '/w/ledge' }] };
const state: Projects = { projects: [A], rules: [{ machine: 'local', path: '/tmp/x', project: 'a' }] };
const projectsSent = (p: { sent: unknown[] }) => p.sent.filter(m => (m as { type: string }).type === 'projects.set');

beforeEach(() => localStorage.clear());

describe('projects from the local daemon', () => {
  it('is null until the local daemon sends projects, then follows each broadcast', () => {
    const { api, local } = setup();
    expect(api.fleet!.projects()).toBeNull();
    local.emit({ type: 'projects', projects: state });
    expect(api.fleet!.projects()).toEqual(state);
    const first = api.fleet!.projects();
    local.emit(snap());
    expect(api.fleet!.projects()).toBe(first);   // stable reference for useSyncExternalStore
  });
  it('ignores projects from a remote machine', () => {
    const { api, local, server } = setup();
    local.emit(machinesMsg([{ id: 'local', label: 'Local' }, { id: 'server', label: 'dev-server', ssh: 'dev-server' }]));
    server.set('open'); server.emit(snap('dev-server'));
    server.emit({ type: 'projects', projects: state });
    expect(api.fleet!.projects()).toBeNull();
  });
  it('keeps the last projects while the local daemon is down', () => {
    const { api, local } = setup();
    local.emit({ type: 'projects', projects: state }); local.set('unreachable');
    expect(api.fleet!.projects()).toEqual(state);
  });
  it('setProjects refuses a local daemon that never sent projects (older than projects), sending nothing', () => {
    const { api, local } = setup();
    expect(() => api.fleet!.setProjects(state)).toThrow(expect.objectContaining({ name: 'DaemonOutdated' }));
    expect(projectsSent(local)).toEqual([]);
  });
  it('setProjects validates, refuses offline, and waits for the broadcast', () => {
    const { api, local } = setup();
    local.emit({ type: 'projects', projects: { projects: [], rules: [] } });
    expect(() => api.fleet!.setProjects({ projects: [{ ...A, name: ' ' }], rules: [] })).toThrow();
    api.fleet!.setProjects(state);
    expect(projectsSent(local)).toEqual([{ type: 'projects.set', projects: state }]);
    expect(api.fleet!.projects()).toEqual({ projects: [], rules: [] });   // not applied before the daemon answers
    local.set('unreachable');
    expect(() => api.fleet!.setProjects(state)).toThrow(expect.objectContaining({ name: 'DaemonOffline' }));
    expect(projectsSent(local)).toHaveLength(1);
  });
  it('notifies subscribers on a projects broadcast', () => {
    const { api, local } = setup();
    let calls = 0; api.fleet!.subscribe(() => { calls++; });
    local.emit({ type: 'projects', projects: state });
    expect(calls).toBeGreaterThan(0);
  });
  it('useProjects follows the fleet', () => {
    const { api, local } = setup();
    const { result } = renderHook(() => useProjects(api));
    expect(result.current).toBeNull();
    act(() => local.emit({ type: 'projects', projects: state }));
    expect(result.current).toEqual(state);
  });
  it('round-trips through a daemon: stored projects arrive, a set comes back broadcast', async () => {
    const d = await createMockDaemon(); d.projects(state);
    const api = createFleetClient([LOCAL_MACHINE], () => createDaemonClient({ url: d.url, WebSocketImpl: WebSocket as never }), { machinesFromDaemon: true });
    api.connect();
    await waitFor(() => expect(api.fleet!.projects()).toEqual(state));
    const next: Projects = { projects: [A, { ...A, id: 'b', name: 'B', repos: [] }], rules: [] };
    api.fleet!.setProjects(next);
    await waitFor(() => expect(api.fleet!.projects()).toEqual(next));
    api.close(); await d.close();
  });
});

// Issue #160 (option B): the fleet tells the local daemon the clones the sessions show; the daemon merges them (projects.clones).
describe('recordClones', () => {
  const ORIGIN = 'github.com/kl-ledge/ledge';
  const pc: Project = { id: 'ledge', name: 'Ledge', color: 'blue', description: '', repos: [{ machine: 'local', path: '/home/me/ledge', origin: ORIGIN }] };
  const otto = { id: 'otto', name: 'Otto', tool: 'claude', cwd: '/srv/ledge', project: 'ledge', title: 'Otto', tmuxSession: null, startedAt: '2026-12-21T10:00:00.000Z', status: 'working', repoId: ORIGIN, repoPath: '/srv/ledge' };
  const knowsClones = (): ServerMessage => ({ type: 'snapshot', sessions: [], recents: [], daemon: { version: '0.80.0', install: 'npm', systemd: true, clones: true } });
  function remote(recordClones: boolean, daemon: ServerMessage = knowsClones()) {
    const local = peer(), server = peer();
    const api = createFleetClient([LOCAL_MACHINE], o => (o.url === LOCAL_MACHINE.url ? local.client : server.client), { machinesFromDaemon: true, recordClones });
    api.connect(); local.set('open'); local.emit(daemon);
    local.emit(machinesMsg([{ id: 'local', label: 'Local' }, { id: 'vm', label: 'VM', ssh: 'vm' }]));
    local.emit({ type: 'projects', projects: { projects: [pc], rules: [] } });
    server.set('open');
    return { api, local, server };
  }
  const vmSnap = (sessions: unknown[]) => ({ ...snap('vm'), sessions } as ServerMessage);
  const clonesSent = (p: { sent: unknown[] }) => p.sent.filter(m => (m as { type: string }).type === 'projects.clones');

  it('sends the repositories the sessions show once, never a whole set of projects', () => {
    const { local, server } = remote(true);
    server.emit(vmSnap([otto]));
    expect(clonesSent(local)).toEqual([{ type: 'projects.clones', clones: [{ machine: 'vm', path: '/srv/ledge', origin: ORIGIN }] }]);
    expect(projectsSent(local)).toEqual([]);
    // The same again while the daemon's broadcast is on its way: nothing more.
    server.emit({ type: 'session.updated', session: { ...otto, title: 'Otto 2' } } as unknown as ServerMessage);
    expect(clonesSent(local)).toHaveLength(1);
    // The broadcast comes back with the clone: nothing new to send.
    local.emit({ type: 'projects', projects: { projects: [{ ...pc, repos: [...pc.repos, { machine: 'vm', path: '/srv/ledge', origin: ORIGIN, auto: true }] }], rules: [] } });
    expect(clonesSent(local)).toHaveLength(1);
  });
  it('a discovery while an edit is on its way sends no projects with the old edit (review of #160)', () => {
    const { api, local, server } = remote(true);
    api.fleet!.setProjects({ projects: [{ ...pc, name: 'Renamed' }], rules: [] });
    server.emit(vmSnap([otto]));
    expect(projectsSent(local).map(m => (m as { projects: Projects }).projects.projects[0]!.name)).toEqual(['Renamed']);
    expect(clonesSent(local)).toHaveLength(1);
  });
  it('sends the same repositories again when new projects drop a found clone, the sessions unchanged (re-review of #160)', () => {
    const { local, server } = remote(true);
    server.emit(vmSnap([otto]));
    const found = { projects: [{ ...pc, repos: [...pc.repos, { machine: 'vm', path: '/srv/ledge', origin: ORIGIN, auto: true }] }], rules: [] };
    local.emit({ type: 'projects', projects: found });
    expect(clonesSent(local)).toHaveLength(1);
    // Another front saves the project without it.
    local.emit({ type: 'projects', projects: { projects: [{ ...pc, name: 'Edited' }], rules: [] } });
    expect(clonesSent(local)).toHaveLength(2);
    expect(clonesSent(local)[1]).toEqual(clonesSent(local)[0]);
  });
  it('sends nothing without the option, to a daemon that does not know projects.clones, or for a session without an origin', () => {
    const off = remote(false);
    off.server.emit(vmSnap([otto]));
    expect(clonesSent(off.local)).toEqual([]);
    const old = remote(true, snap());
    old.server.emit(vmSnap([otto]));
    expect([...clonesSent(old.local), ...projectsSent(old.local)]).toEqual([]);
    const { local, server } = remote(true);
    const { repoId: _, ...bare } = otto;
    server.emit(vmSnap([bare]));
    expect(clonesSent(local)).toEqual([]);
  });
});
