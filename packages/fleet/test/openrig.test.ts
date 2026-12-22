// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import type { ClientMessage, OpenRigAction, OpenRigDone, OpenRigState, ServerMessage } from '@ledge/protocol';
import type { DaemonClient } from '../src/client';
import { readOpenRigOnce, rigGone, SETTLE_MS, useOpenRig, useOpenRigActivity } from '../src/openrig';

function fake() {
  const listeners = new Set<(m: ServerMessage) => void>(), sent: ClientMessage[] = [];
  const client = { send: (m: ClientMessage) => { sent.push(m); }, onMessage: (f: (m: ServerMessage) => void) => { listeners.add(f); return () => { listeners.delete(f); }; } } as unknown as DaemonClient;
  return { client, sent, emit: (m: ServerMessage) => act(() => listeners.forEach(f => f(m))), listeners };
}
const state = (s: 'running' | 'stopped'): OpenRigState => ({ installed: true, daemon: { state: s }, kernel: { state: 'stopped' }, rigs: [], at: '2026-11-02T09:00:00.000Z' });
const rid = (m: ClientMessage | undefined) => (m as { requestId: string }).requestId;

describe('useOpenRig', () => {
  it('asks the machine at once and every poll; takes only its own latest answer and any broadcast of that machine', () => {
    vi.useFakeTimers();
    try {
      const { client, sent, emit, listeners } = fake();
      const { result, unmount } = renderHook(() => useOpenRig(client, 'server', 1000));
      expect(sent).toEqual([{ type: 'openrig.status', requestId: rid(sent[0]), machineId: 'server' }]);
      act(() => { vi.advanceTimersByTime(1000); });
      expect(sent).toHaveLength(2);
      emit({ type: 'openrig.state', requestId: rid(sent[0]), machineId: 'server', state: state('running') }); // superseded by the poll
      expect(result.current.state).toBeNull();
      emit({ type: 'openrig.state', requestId: rid(sent[1]), machineId: 'local', state: state('running') }); // another machine
      expect(result.current.state).toBeNull();
      emit({ type: 'openrig.state', requestId: rid(sent[1]), machineId: 'server', state: state('running') });
      expect(result.current.state?.daemon.state).toBe('running');
      emit({ type: 'openrig.state', machineId: 'server', state: state('stopped') });
      expect(result.current.state?.daemon.state).toBe('stopped');
      emit({ type: 'openrig.state', requestId: rid(sent[1]), machineId: 'server', error: 'outdated' });
      expect(result.current).toMatchObject({ state: null, error: 'outdated' });
      unmount();
      expect(listeners.size).toBe(0);
      act(() => { vi.advanceTimersByTime(5000); });
      expect(sent).toHaveLength(2);
    } finally { vi.useRealTimers(); }
  });
  it('an action is pending until its end, which it resolves with', async () => {
    const { client, sent, emit } = fake();
    const { result } = renderHook(() => useOpenRig(client, 'local', 60_000));
    let p!: Promise<unknown>;
    act(() => { p = result.current.act({ kind: 'rig.stop', rig: 'starter', snapshot: true }); });
    const ask = sent.at(-1)!;
    expect(ask).toMatchObject({ type: 'openrig.act', machineId: 'local', action: { kind: 'rig.stop', rig: 'starter', snapshot: true } });
    expect(result.current.pending).toEqual({ kind: 'rig.stop', rig: 'starter', snapshot: true });
    emit({ type: 'openrig.done', requestId: rid(ask), machineId: 'local', ok: true, commands: ['rig down starter --snapshot'] });
    await expect(p).resolves.toMatchObject({ ok: true });
    expect(result.current.pending).toBeNull();
    expect(result.current.last).toMatchObject({ ok: true, commands: ['rig down starter --snapshot'] });
  });
  it('no machine: nothing is asked', () => {
    const { client, sent } = fake();
    const { result } = renderHook(() => useOpenRig(client, null));
    expect(sent).toEqual([]);
    expect(result.current.state).toBeNull();
  });
});

describe('useOpenRigActivity', () => {
  afterEach(() => { cleanup(); vi.useRealTimers(); });
  const START = { kind: 'daemon.start', restore: 'last' } as const;
  /** Two views of `local`, one that acts and one that only watches, and a view of `server`, all with OpenRig stopped. */
  function views() {
    vi.useFakeTimers();
    const f = fake(), statuses = new Set<() => void>();
    let status = 'open';
    Object.assign(f.client, { status: () => status, onStatus: (l: () => void) => { statuses.add(l); return () => { statuses.delete(l); }; } });
    const asker = renderHook(({ m }) => useOpenRig(f.client, m, 1000), { initialProps: { m: 'local' as string | null } });
    const watcher = renderHook(() => ({ view: useOpenRig(f.client, 'local', 1000), activity: useOpenRigActivity(f.client, 'local') }));
    const other = renderHook(() => ({ view: useOpenRig(f.client, 'server', 1000), activity: useOpenRigActivity(f.client, 'server') }));
    const say = (s: 'running' | 'stopped', machineId = 'local') => f.emit({ type: 'openrig.state', machineId, state: state(s) });
    say('stopped'); say('stopped', 'server');
    const run = (action: OpenRigAction) => {
      let p!: Promise<OpenRigDone>;
      act(() => { p = asker.result.current.act(action); });
      const id = rid(f.sent.filter(m => m.type === 'openrig.act').at(-1));
      return { p, done: (o: { ok: boolean; error?: string } = { ok: true }) => f.emit({ type: 'openrig.done', requestId: id, machineId: 'local', commands: [], ...o }) };
    };
    return { ...f, asker, watcher, say, run, other, running: () => watcher.result.current.activity.running,
      drop: () => act(() => { status = 'unreachable'; statuses.forEach(l => l()); }) };
  }

  it('a start is under way until a state says OpenRig runs, not until its end alone', () => {
    const v = views(), a = v.run(START);
    expect(v.running()).toEqual(START);
    a.done();
    expect(v.asker.result.current.pending).toBeNull();
    expect(v.watcher.result.current.activity.ended).toMatchObject({ ok: true });
    expect(v.running()).toEqual(START);
    v.say('stopped'); // a state read before the start
    expect(v.running()).toEqual(START);
    v.say('running');
    expect(v.running()).toBeNull();
    v.say('stopped');
    expect(v.running()).toBeNull();
  });
  it('a stop, a restart: the same, each until the state it brings', () => {
    const v = views(); v.say('running');
    const stop = v.run({ kind: 'daemon.stop' }); stop.done();
    expect(v.running()).toEqual({ kind: 'daemon.stop' });
    v.say('stopped');
    expect(v.running()).toBeNull();
    v.say('running');
    const again = v.run({ kind: 'daemon.restart' }); v.say('stopped'); again.done();
    expect(v.running()).toEqual({ kind: 'daemon.restart' });
    v.say('running');
    expect(v.running()).toBeNull();
  });
  it('a restart from a known running state waits for a state that comes after its end: a late one read while OpenRig was down does not end it', () => {
    const v = views(); v.say('running');
    const again = v.run({ kind: 'daemon.restart' }); again.done();
    expect(v.running()).toEqual({ kind: 'daemon.restart' }); // the known state is the old daemon's
    v.say('stopped');
    expect(v.running()).toEqual({ kind: 'daemon.restart' });
    v.say('running');
    expect(v.running()).toBeNull();
  });
  it('a restart is held no longer than SETTLE_MS, and one that failed ends at once', () => {
    let v = views(); v.say('running'); v.run({ kind: 'daemon.restart' }).done();
    act(() => { vi.advanceTimersByTime(SETTLE_MS - 1); });
    expect(v.running()).toEqual({ kind: 'daemon.restart' });
    act(() => { vi.advanceTimersByTime(1); });
    expect(v.running()).toBeNull();
    cleanup();
    v = views(); v.say('running'); v.run({ kind: 'daemon.restart' }).done({ ok: false, error: 'boom' });
    expect(v.running()).toBeNull();
  });
  it('a state still stopped, or none, holds the start for SETTLE_MS after its end, then the machine is read again', () => {
    for (const late of [true, false]) {
      const v = views(); v.run(START).done();
      act(() => { vi.advanceTimersByTime(SETTLE_MS - 1); });
      if (late) v.say('stopped');
      expect(v.running()).toEqual(START);
      const asked = v.sent.length;
      act(() => { vi.advanceTimersByTime(1); });
      expect(v.running()).toBeNull();
      expect(v.sent.slice(asked)).toContainEqual(expect.objectContaining({ type: 'openrig.status', machineId: 'local' }));
      cleanup();
    }
  });
  it('a start that failed ends at once', () => {
    const v = views(); v.run(START).done({ ok: false, error: 'boom' });
    expect(v.running()).toBeNull();
    expect(v.watcher.result.current.activity.ended).toMatchObject({ error: 'boom' });
  });
  it('the connection lost, or the machine no longer answering, ends it: before its end and after', () => {
    let v = views(); v.run(START); v.drop();
    expect(v.running()).toBeNull();
    cleanup();
    v = views(); v.run(START).done(); v.drop();
    expect(v.running()).toBeNull();
    cleanup();
    v = views(); v.run(START).done();
    v.emit({ type: 'openrig.state', machineId: 'local', error: 'offline' });
    expect(v.running()).toBeNull();
  });
  it('outlives the view that asked, closed or gone to another machine; its own promise is cancelled', async () => {
    for (const leave of ['unmount', 'move'] as const) {
      const v = views(), a = v.run(START);
      if (leave === 'unmount') v.asker.unmount(); else v.asker.rerender({ m: 'server' });
      await expect(a.p).resolves.toMatchObject({ ok: false, error: 'cancelled' });
      expect(v.running()).toEqual(START);
      a.done();
      expect(v.running()).toEqual(START);
      expect(v.watcher.result.current.activity.ended).toMatchObject({ ok: true });
      v.say('running');
      expect(v.running()).toBeNull();
      cleanup();
    }
  });
  it('is its machine’s alone', () => {
    const v = views(); v.run(START).done();
    expect(v.other.result.current.activity).toEqual({ running: null, ended: null });
    v.say('running', 'server');
    expect(v.running()).toEqual(START);
  });
  it('leaves nothing listening once settled', () => {
    const v = views(), a = v.run(START);
    a.done(); v.say('running');
    cleanup();
    expect(v.listeners.size).toBe(0);
  });
});

describe('useOpenRigRoles / useOpenRigRole / readRoleFile', () => {
  it('the roles: asked once per machine, its own answer only', async () => {
    const { useOpenRigRoles } = await import('../src/openrig');
    const { client, sent, emit } = fake();
    const { result } = renderHook(() => useOpenRigRoles(client, 'local'));
    expect(result.current.status).toBe('loading');
    expect(sent).toEqual([{ type: 'openrig.roles', requestId: rid(sent[0]), machineId: 'local' }]);
    emit({ type: 'openrig.roleList', requestId: 'other', roles: [] });
    expect(result.current.status).toBe('loading');
    emit({ type: 'openrig.roleList', requestId: rid(sent[0]), machineId: 'local', roles: [], openrigVersion: '0.7.7', error: 'daemon_stopped' });
    expect(result.current).toMatchObject({ status: 'ready', roles: [], openrigVersion: '0.7.7', error: 'daemon_stopped' });
    act(() => result.current.reload());
    expect(sent).toHaveLength(2);
  });
  it('a role: asked again when the id changes, the previous one not shown for another id', async () => {
    const { useOpenRigRole } = await import('../src/openrig');
    const { client, sent, emit } = fake();
    const { result, rerender } = renderHook(({ id }) => useOpenRigRole(client, 'local', id), { initialProps: { id: 'a' as string | null } });
    expect(sent.at(-1)).toMatchObject({ type: 'openrig.role', roleId: 'a' });
    emit({ type: 'openrig.roleDetail', requestId: rid(sent.at(-1)), roleId: 'a', error: 'role_not_found' });
    expect(result.current).toMatchObject({ status: 'ready', role: null, error: 'role_not_found' });
    rerender({ id: 'b' });
    expect(result.current.status).toBe('loading');
    expect(sent.at(-1)).toMatchObject({ type: 'openrig.role', roleId: 'b' });
    rerender({ id: null });
    expect(result.current.status).toBe('idle');
  });
  it('a role file resolves with its answer', async () => {
    const { readRoleFile } = await import('../src/openrig');
    const { client, sent, emit } = fake();
    const p = readRoleFile(client, 'local', 'a', '/s/role.md');
    expect(sent.at(-1)).toMatchObject({ type: 'openrig.roleFile', machineId: 'local', roleId: 'a', path: '/s/role.md' });
    emit({ type: 'openrig.roleFileContent', requestId: rid(sent.at(-1)), roleId: 'a', path: '/s/role.md', content: '# Rôle', size: 7 });
    await expect(p).resolves.toMatchObject({ content: '# Rôle' });
  });
});

describe('duplicateRole', () => {
  it('asks one machine to copy a role and resolves with its own answer only', async () => {
    const { duplicateRole } = await import('../src/openrig');
    const { client, sent, emit } = fake();
    const p = duplicateRole(client, 'server', 'f95e', 'mine');
    expect(sent.at(-1)).toMatchObject({ type: 'openrig.role.duplicate', machineId: 'server', roleId: 'f95e', name: 'mine' });
    emit({ type: 'openrig.roleDuplicated', requestId: 'other', ok: false, error: 'x' });
    emit({ type: 'openrig.roleDuplicated', requestId: rid(sent.at(-1)), ok: true, roleId: 'abc1', path: '/p/mine' });
    await expect(p).resolves.toMatchObject({ ok: true, roleId: 'abc1', path: '/p/mine' });
  });
});

describe('writeRole', () => {
  it('asks one machine to write the coordinator\'s role and resolves with its own answer only', async () => {
    const { writeRole } = await import('../src/openrig');
    const { client, sent, emit } = fake();
    const p = writeRole(client, 'server', '# Ledge\n');
    expect(sent.at(-1)).toMatchObject({ type: 'openrig.role.write', machineId: 'server', text: '# Ledge\n' });
    emit({ type: 'openrig.role.written', requestId: 'other', ok: false, error: 'failed' });
    emit({ type: 'openrig.role.written', requestId: rid(sent.at(-1)), ok: true });
    await expect(p).resolves.toMatchObject({ ok: true });
  });
});

describe('useRigSnapshots', () => {
  const snapshots = [{ id: '01M6XTAV9KM2HVRS841K1FQ6RV', kind: 'manual', status: 'complete', createdAt: '2026-11-08 14:52:23' }];
  it('asks once per machine and rig, its own answer only; another rig is not shown the previous list', async () => {
    const { useRigSnapshots } = await import('../src/openrig');
    const { client, sent, emit } = fake();
    const { result, rerender } = renderHook(({ rig }) => useRigSnapshots(client, 'server', rig), { initialProps: { rig: 'a' as string | null } });
    expect(result.current).toMatchObject({ status: 'loading', snapshots: [] });
    expect(sent).toEqual([{ type: 'openrig.snapshots', requestId: rid(sent[0]), machineId: 'server', rig: 'a' }]);
    emit({ type: 'openrig.snapshotList', requestId: 'other', rig: 'a', snapshots });
    expect(result.current.status).toBe('loading');
    emit({ type: 'openrig.snapshotList', requestId: rid(sent[0]), machineId: 'server', rig: 'a', snapshots });
    expect(result.current).toMatchObject({ status: 'ready', snapshots });
    rerender({ rig: 'b' });
    expect(result.current).toMatchObject({ status: 'loading', snapshots: [] });
    emit({ type: 'openrig.snapshotList', requestId: rid(sent.at(-1)), rig: 'b', snapshots: [], error: 'unknown_rig' });
    expect(result.current).toMatchObject({ status: 'ready', snapshots: [], error: 'unknown_rig' });
    act(() => result.current.reload());
    expect(sent).toHaveLength(3);
    rerender({ rig: null });
    expect(result.current.status).toBe('idle');
  });
});

describe('useRigPermissions', () => {
  const seats = [{ logicalId: 'dev.build', session: 'dev-build@a', mode: 'acceptEdits', source: 'kernel_default', posture: 'floor', selection: 'inherit', summary: 's' }];
  it('asks once per machine and rig, its own answer only; another rig is not shown the previous seats', async () => {
    const { useRigPermissions } = await import('../src/openrig');
    const { client, sent, emit } = fake();
    const { result, rerender } = renderHook(({ rig }) => useRigPermissions(client, 'server', rig), { initialProps: { rig: 'a' as string | null } });
    expect(result.current).toMatchObject({ status: 'loading', seats: [] });
    expect(sent).toEqual([{ type: 'openrig.permissions', requestId: rid(sent[0]), machineId: 'server', rig: 'a' }]);
    emit({ type: 'openrig.permissionList', requestId: 'other', rig: 'a', seats });
    expect(result.current.status).toBe('loading');
    emit({ type: 'openrig.permissionList', requestId: rid(sent[0]), machineId: 'server', rig: 'a', policy: 'builtin:auto', seats });
    expect(result.current).toMatchObject({ status: 'ready', policy: 'builtin:auto', seats });
    rerender({ rig: 'b' });
    expect(result.current).toMatchObject({ status: 'loading', seats: [] });
    emit({ type: 'openrig.permissionList', requestId: rid(sent.at(-1)), rig: 'b', seats: [], error: 'unknown_rig' });
    expect(result.current).toMatchObject({ status: 'ready', seats: [], error: 'unknown_rig' });
    expect(result.current.policy).toBeUndefined();
    act(() => result.current.reload());
    expect(sent).toHaveLength(3);
    rerender({ rig: null });
    expect(result.current.status).toBe('idle');
  });
});

describe('useRigQueue', () => {
  const row = { id: 'qitem-1', state: 'pending', from: 'a@kernel', to: 'dev-build@a', createdAt: 'a', updatedAt: 'b', at: 'c', needsInput: { count: 1, reason: 'permission_prompt' } };
  it('asks once per machine and rig and again every RIG_QUEUE_REFRESH_MS while mounted; its latest answer only; another rig is not shown the previous rows', async () => {
    vi.useFakeTimers();
    try {
      const { useRigQueue } = await import('../src/openrig');
      const { RIG_QUEUE_REFRESH_MS } = await import('@ledge/protocol');
      expect(RIG_QUEUE_REFRESH_MS).toBe(15_000);
      const { client, sent, emit, listeners } = fake();
      const { result, rerender, unmount } = renderHook(({ rig }) => useRigQueue(client, 'server', rig), { initialProps: { rig: 'a' as string | null } });
      expect(result.current).toMatchObject({ status: 'loading', rows: [], truncated: false });
      expect(sent).toEqual([{ type: 'openrig.queue', requestId: rid(sent[0]), machineId: 'server', rig: 'a' }]);
      emit({ type: 'openrig.queueState', requestId: 'other', rig: 'a', rows: [], truncated: false });
      expect(result.current.status).toBe('loading');
      emit({ type: 'openrig.queueState', requestId: rid(sent[0]), machineId: 'server', rig: 'a', rows: [row], truncated: true });
      expect(result.current).toMatchObject({ status: 'ready', rows: [row], truncated: true });
      act(() => { vi.advanceTimersByTime(RIG_QUEUE_REFRESH_MS - 1); });
      expect(sent).toHaveLength(1);
      act(() => { vi.advanceTimersByTime(1); });
      expect(sent).toHaveLength(2);
      emit({ type: 'openrig.queueState', requestId: rid(sent[0]), rig: 'a', rows: [], truncated: false }); // superseded
      expect(result.current.rows).toEqual([row]);
      emit({ type: 'openrig.queueState', requestId: rid(sent[1]), rig: 'a', rows: [], truncated: false });
      expect(result.current).toMatchObject({ status: 'ready', rows: [] });
      rerender({ rig: 'b' });
      expect(result.current).toMatchObject({ status: 'loading', rows: [] });
      expect(sent).toHaveLength(3);
      emit({ type: 'openrig.queueState', requestId: rid(sent[2]), rig: 'b', rows: [], truncated: false, error: 'unknown_rig' });
      expect(result.current).toMatchObject({ status: 'ready', rows: [], error: 'unknown_rig' });
      act(() => result.current.reload());
      expect(sent).toHaveLength(4);
      rerender({ rig: null });
      expect(result.current.status).toBe('idle');
      act(() => { vi.advanceTimersByTime(60_000); });
      expect(sent).toHaveLength(4);
      rerender({ rig: 'a' });
      unmount();
      expect(listeners.size).toBe(0);
      act(() => { vi.advanceTimersByTime(60_000); });
      expect(sent).toHaveLength(5);
    } finally { vi.useRealTimers(); }
  });
});

describe('useRigQueue offline', () => {
  it('keeps the last rows when a later ask answers offline, and shows the error', async () => {
    vi.useFakeTimers();
    try {
      const { useRigQueue } = await import('../src/openrig');
      const { client, sent, emit } = fake();
      const row = { id: 'qitem-1', state: 'pending', from: 'a@k', to: 'b@a', createdAt: 'a', updatedAt: 'b', at: 'c' };
      const { result } = renderHook(() => useRigQueue(client, 'server', 'a'));
      emit({ type: 'openrig.queueState', requestId: rid(sent[0]), rig: 'a', rows: [row], truncated: false });
      act(() => { vi.advanceTimersByTime(15_000); });
      emit({ type: 'openrig.queueState', requestId: rid(sent[1]), rig: 'a', rows: [], truncated: false, error: 'offline' });
      expect(result.current).toMatchObject({ status: 'ready', rows: [row], error: 'offline' });
    } finally { vi.useRealTimers(); }
  });
});

describe('useRigGraph', () => {
  const graph = { pods: [{ id: 'dev', label: 'Project' }], seats: [{ logicalId: 'dev.build', pod: 'dev', runtime: 'codex', status: 'exited', attention: false }], links: [] };
  it('asks once per machine and rig, its own answer only; another rig is not shown the previous graph', async () => {
    const { useRigGraph } = await import('../src/openrig');
    const { client, sent, emit } = fake();
    const { result, rerender } = renderHook(({ rig }) => useRigGraph(client, 'server', rig), { initialProps: { rig: 'a' as string | null } });
    expect(result.current.status).toBe('loading');
    expect(sent).toEqual([{ type: 'openrig.graph', requestId: rid(sent[0]), machineId: 'server', rig: 'a' }]);
    emit({ type: 'openrig.graphState', requestId: 'other', rig: 'a', graph });
    expect(result.current.status).toBe('loading');
    emit({ type: 'openrig.graphState', requestId: rid(sent[0]), machineId: 'server', rig: 'a', graph });
    expect(result.current).toMatchObject({ status: 'ready', graph });
    rerender({ rig: 'b' });
    expect(result.current).toMatchObject({ status: 'loading', graph: null });
    emit({ type: 'openrig.graphState', requestId: rid(sent.at(-1)), rig: 'b', error: 'unknown_rig' });
    expect(result.current).toMatchObject({ status: 'ready', graph: null, error: 'unknown_rig' });
    act(() => result.current.reload());
    expect(sent).toHaveLength(3);
    rerender({ rig: null });
    expect(result.current.status).toBe('idle');
  });
});

describe('useRigRow', () => {
  const row = { id: 'qitem-1-a', state: 'in-progress', from: 'a@r', to: 'b@r', createdAt: 'x', updatedAt: 'y', at: 'z' };
  it('asks while the card is visible, again every 30 s, its own answer only; nothing while hidden', async () => {
    const { useRigRow } = await import('../src/openrig');
    vi.useFakeTimers();
    try {
      const { client, sent, emit, listeners } = fake();
      const { result, rerender, unmount } = renderHook(({ visible }) => useRigRow(client, 'server', 'qitem-1-a', visible), { initialProps: { visible: false } });
      expect(sent).toEqual([]);
      rerender({ visible: true });
      expect(sent).toEqual([{ type: 'openrig.row', requestId: rid(sent[0]), machineId: 'server', qitem: 'qitem-1-a' }]);
      expect(result.current).toEqual({ row: null });
      emit({ type: 'openrig.rowState', requestId: 'other', qitem: 'qitem-1-a', row: { ...row, state: 'done' } });
      expect(result.current).toEqual({ row: null });
      emit({ type: 'openrig.rowState', requestId: rid(sent[0]), qitem: 'qitem-1-a', row });
      expect(result.current).toEqual({ row });
      act(() => { vi.advanceTimersByTime(30_000); });
      expect(sent).toHaveLength(2);
      emit({ type: 'openrig.rowState', requestId: rid(sent[1]), qitem: 'qitem-1-a', error: 'offline' }); // the last state stays, marked
      expect(result.current).toEqual({ row, error: 'offline' });
      emit({ type: 'openrig.rowState', requestId: rid(sent[1]), qitem: 'qitem-1-a', error: 'not_found' });
      expect(result.current).toEqual({ row: null, error: 'not_found' });
      rerender({ visible: false });
      act(() => { vi.advanceTimersByTime(90_000); });
      expect(sent).toHaveLength(2);
      unmount();
      expect(listeners.size).toBe(0);
    } finally { vi.useRealTimers(); }
  });
  it('no row named: nothing is asked', async () => {
    const { useRigRow } = await import('../src/openrig');
    const { client, sent } = fake();
    expect(renderHook(() => useRigRow(client, 'local', null, true)).result.current).toEqual({ row: null });
    expect(sent).toEqual([]);
  });
});

describe('readOpenRigOnce and rigGone (applying a disposition, lot 10)', () => {
  const rig = (name: string) => ({ id: name, name, status: 'stopped', lifecycleState: 'stopped', seats: 0, running: 0, attention: 0, uptime: null, snapshot: null, nodes: [] });
  it('asks once, resolves with the answer and leaves no loop; nothing heard by the timeout: what is known', async () => {
    vi.useFakeTimers();
    try {
      const { client, sent, emit, listeners } = fake();
      const p = readOpenRigOnce(client, 'srv', 3000);
      expect(sent).toEqual([{ type: 'openrig.status', requestId: rid(sent[0]), machineId: 'srv' }]);
      emit({ type: 'openrig.state', requestId: rid(sent[0]), machineId: 'srv', state: { ...state('running'), rigs: [rig('kept')] } });
      expect((await p).state?.rigs.map(r => r.name)).toEqual(['kept']);
      expect(listeners.size).toBe(0);
      act(() => { vi.advanceTimersByTime(120_000); });
      expect(sent).toHaveLength(1);
      const q = readOpenRigOnce(client, 'mute', 3000);
      act(() => { vi.advanceTimersByTime(3000); });
      expect(await q).toEqual({ state: null });
      expect(listeners.size).toBe(0);
    } finally { vi.useRealTimers(); }
  });
  it('rigGone only when OpenRig runs there and does not list the rig (a stopped rig is listed)', () => {
    const on = { state: { ...state('running'), rigs: [rig('kept')] } };
    expect(rigGone(on, 'deleted')).toBe(true);
    expect(rigGone(on, 'kept')).toBe(false);
    expect(rigGone({ state: state('stopped') }, 'deleted')).toBe(false);
    expect(rigGone({ state: null }, 'deleted')).toBe(false);
    expect(rigGone({ state: null, error: 'offline' }, 'deleted')).toBe(false);
    expect(rigGone({ state: { ...state('running'), installed: false } }, 'deleted')).toBe(false);
  });
});
