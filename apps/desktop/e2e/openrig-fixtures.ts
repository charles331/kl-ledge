import type { OpenRigState, RigGraph, RigRow, RigSeat, RigSeatPermission, RigSnapshot } from '@ledge/protocol';

/** OpenRig 0.7 answers as the daemon turns them into protocol types (lot 7a), taken from the sanitized survey in
 *  packages/ledge/test/fixtures/openrig-0.7/. They go to `fakeDaemon`'s `rigGraphs`, `rigSnapshots`, `rigPermissions` and `rigQueues`,
 *  keyed by rig name. A test that wants these answers must also give the daemon `openrigRig: true` in `extras.daemon`. */
const survey: RigGraph = {
  pods: [{ id: 'dev', label: 'Project' }],
  seats: [
    { logicalId: 'dev.build', pod: 'dev', role: 'implementer', runtime: 'claude-code', status: 'running', session: 'dev-build@ledge-survey', attention: false },
    { logicalId: 'dev.review', pod: 'dev', role: 'qa', runtime: 'codex', model: 'gpt-6-astra', status: 'running', session: 'dev-review@ledge-survey', attention: false }
  ],
  links: [{ from: 'dev.build', to: 'dev.review', kind: 'delegates_to' }]
};
const snapshots: RigSnapshot[] = [
  { id: '01M6XTDV03ZVK8BG4WYNVFRBPX', kind: 'auto-pre-down', status: 'complete', createdAt: '2026-11-08 14:54:01' },
  { id: '01M6XTDQFZAA76XGBJMYCHJH62', kind: 'auto-periodic', status: 'complete', createdAt: '2026-11-08 14:53:57' },
  { id: '01M6XTAV9KM2HVRS841K1FQ6RV', kind: 'manual', status: 'complete', createdAt: '2026-11-08 14:52:23' }
];
const advisor: RigSeatPermission = {
  logicalId: 'advisor.lead', session: 'advisor-lead@kernel', mode: 'acceptEdits', source: 'kernel_default', posture: 'floor', selection: 'inherit',
  summary: "Next launch: --permission-mode acceptEdits, from the kernel's operational default; OpenRig adds 50 allowances."
};
const row = (id: string, state: string, from: string, to: string, summary: string, createdAt: string, updatedAt: string, extra: Partial<RigRow> = {}): RigRow =>
  ({ id, state, summary, from, to, createdAt, updatedAt, at: '2026-11-08T15:01:00.000Z', ...extra });
const queue: RigRow[] = [
  row('qitem-20261108150012-1a2b3c4d5e6f7a8b', 'pending', 'operator-human@kernel', 'dev-build@ledge-survey', 'Run the build and report', '2026-11-08T15:00:12.101Z', '2026-11-08T15:00:12.101Z',
    { needsInput: { count: 1, reason: 'permission_prompt' } }),
  row('qitem-20261108143000-0f0e0d0c0b0a0908', 'blocked', 'dev-build@ledge-survey', 'operator-agent@kernel', 'Which branch should the build use?', '2026-11-08T14:30:00.000Z', '2026-11-08T14:40:00.000Z',
    { blockedOn: 'qitem-20261108150012-1a2b3c4d5e6f7a8b', claimedAt: '2026-11-08T14:31:00.000Z' }),
  row('qitem-20261108141500-1111222233334444', 'in-progress', 'operator-human@kernel', 'dev-build@ledge-survey', 'Tidy the survey rig', '2026-11-08T14:15:00.000Z', '2026-11-08T14:20:00.000Z',
    { claimedAt: '2026-11-08T14:16:00.000Z' })
];

/** Ready-made answers for `fakeDaemon`: `{ rigGraphs, rigSnapshots, rigPermissions, rigQueues }` spread into its extras. */
export const RIG_7A = {
  rigGraphs: { 'ledge-survey': survey },
  rigSnapshots: { 'ledge-survey': snapshots },
  rigPermissions: { kernel: { policy: 'builtin:auto', seats: [advisor] } },
  rigQueues: { 'ledge-survey': queue }
};

// #163: the coordinator in place of the kernel (docs/mockups/ledge-openrig-gate-board-flow.html §11).
const kseat = (logicalId: string, rig: string, o: Partial<RigSeat> = {}): RigSeat => ({ logicalId, session: `${logicalId.replace('.', '-')}@${rig}`, runtime: 'claude-code', model: null, sessionStatus: 'running', lifecycleState: 'running', activity: 'idle', stopped: false, work: 0, ...o });
const kernel = (running: boolean) => ({ id: 'k', name: 'kernel', status: running ? 'running' : 'stopped', lifecycleState: running ? 'running' : 'stopped', seats: 4, running: running ? 4 : 0, attention: 0, uptime: running ? '3d' : null, snapshot: null,
  nodes: running ? [kseat('operator.agent', 'kernel', { runtime: 'codex' }), kseat('advisor.lead', 'kernel'), kseat('operator.human', 'kernel', { runtime: 'terminal' }), kseat('queue.worker', 'kernel')] : [] });
const ledgeDev = { id: 'd', name: 'ledge-dev', status: 'running', lifecycleState: 'running', seats: 2, running: 2, attention: 0, uptime: '2h', snapshot: '5m ago', nodes: [kseat('dev.build', 'ledge-dev'), kseat('dev.review', 'ledge-dev', { runtime: 'codex' })] };
/** OpenRig 0.8.1 with the kernel running, read by a Ledge daemon that can switch (it reports the coordinator, absent): the switch is offered. */
export const KERNEL_STATE: OpenRigState = {
  installed: true, version: '0.8.1', daemon: { state: 'running', pid: 255259, port: 7433 }, kernel: { state: 'ready' }, coordinator: { state: 'absent' }, at: '2026-12-21T10:00:00.000Z', rigs: [kernel(true), ledgeDev]
};
/** After the switch: the coordinator receives, the kernel is down. */
export const COORDINATOR_STATE: OpenRigState = {
  ...KERNEL_STATE, kernel: { state: 'stopped' }, receiver: 'coord-agent@ledge', coordinator: { state: 'ready', runtime: 'claude-code', model: 'claude-opus-5-5' },
  rigs: [{ id: 'l', name: 'ledge', status: 'running', lifecycleState: 'running', seats: 1, running: 1, attention: 0, uptime: '1m', snapshot: null, nodes: [kseat('coord.agent', 'ledge', { model: 'claude-opus-5-5' })] }, kernel(false), ledgeDev]
};
/** A switch left half done: the coordinator receives while the kernel still runs (its stop failed, or it was brought back by hand). */
export const HALF_STATE: OpenRigState = { ...COORDINATOR_STATE, kernel: { state: 'ready' }, rigs: COORDINATOR_STATE.rigs.map(r => (r.name === 'kernel' ? kernel(true) : r)) };
const maxRow = (n: number): RigRow => row(`qitem-20261221090${n}00-aaaabbbbcccc000${n}`, 'pending', 'ledge@external', 'operator-agent@kernel', `Demande ${n}`, '2026-12-21T09:00:00.000Z', '2026-12-21T09:00:00.000Z');
/** Max's four open rows (the mockup's « 4 lignes ouvertes de Max »). */
export const KERNEL_QUEUE = { kernel: [1, 2, 3, 4].map(maxRow) };
