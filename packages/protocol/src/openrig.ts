import { MockupSchema, MOCKUPS_MAX } from './mockups.js';
import { z } from 'zod';
import { EffortSchema, ModelIdSchema } from './models.js';

/**
 * OpenRig on a machine (mvschwarz/openrig): its daemon, its kernel (the rig named `kernel`, whose operator helps start a
 * team) and its rigs, read from `rig status --json` and `rig ps --json` by that machine's Ledge daemon, and driven by the
 * `rig` commands it runs there. Design: docs/mockups/ledge-openrig.html.
 */

/** A rig's name as `rig up` / `rig down` take it: never a leading `-`, which `rig` would read as a flag. */
export const RigNameSchema = z.string().min(1).max(100).regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, 'not a rig name');

/** An OpenRig seat's session name, `pod-member@rig` (`dev-build@starter`). */
export const RigSeatNameSchema = z.string().min(3).max(200).regex(/^[A-Za-z0-9][A-Za-z0-9._-]*@[A-Za-z0-9][A-Za-z0-9._-]*$/, 'not a seat');

/** A seat's permissions at its next launch (`rig seat set-permissions --mode`): `inherit` its rig's, `floor` the default posture,
 *  `auto` Claude's auto mode, `full_bypass` no prompt at all. */
export const SeatPermissionsSchema = z.enum(['inherit', 'floor', 'auto', 'full_bypass']);
export type SeatPermissions = z.infer<typeof SeatPermissionsSchema>;

/** The kernel's own rig, which OpenRig starts with its daemon unless told `--no-kernel`. */
export const KERNEL_RIG = 'kernel';
/** Max's session: the kernel's `operator.agent` seat, as OpenRig names it when Ledge cannot read the kernel's seats. */
export const KERNEL_OPERATOR = 'operator-agent@kernel';

/** The harness a seat runs on. */
const RuntimeSchema = z.enum(['claude-code', 'codex']);
export type Runtime = z.infer<typeof RuntimeSchema>;

/** The coordinator replaces the kernel as the OpenRig agent that answers Ledge (#163): the rig it lives in, its seat, its logical id, and
 *  the OpenRig config key that names the seat receiving the operator's messages. */
export const COORDINATOR_RIG = 'ledge';
/** Whether a team may not be launched under a name: Ledge's own rig, whose folder a composed launch would write over, or OpenRig's kernel. */
export const isReservedRig = (name: string): boolean => [COORDINATOR_RIG, KERNEL_RIG].includes(name.toLowerCase());
export const COORDINATOR_SEAT = 'coord-agent@ledge';
export const COORDINATOR_ID = 'coord.agent';
export const RECEIVER_KEY = 'agents.operator_session';

/** An OpenRig snapshot's id: a ULID, as `rig restore` takes it (never a leading `-`, which `rig` would read as a flag). */
export const RigSnapshotIdSchema = z.string().regex(/^[0-9A-Z]{26}$/, 'not a snapshot id');

/** A seat of a rig, as `rig ps --nodes --json` reports it. `activity`: `agentActivity.state` (running, idle, unknown…). */
export const RigSeatSchema = z.object({
  logicalId: z.string(), session: z.string(), runtime: z.string(), model: z.string().nullable(),
  sessionStatus: z.string(), lifecycleState: z.string(), activity: z.string(),
  stopped: z.boolean(), work: z.number().int().min(0),
  /** The model its agent was last seen on, only when it is another than `model`, the one saved for its next start. */ runningModel: z.string().optional(),
  /** OpenRig's `needsAttention` for the seat, when it says. */ attention: z.boolean().optional()
});
export type RigSeat = z.infer<typeof RigSeatSchema>;

/** What a person can change of a spec when launching it: the models (a changed harness too), the permissions, how many seats. */
export const RigChoiceSchema = z.enum(['model', 'access', 'seats']);
export type RigChoice = z.infer<typeof RigChoiceSchema>;
/** A rig of the machine. `status`: running, stopped, partial… as OpenRig says; `uptime` and `snapshot` are its own words. */
export const RigSchema = z.object({
  id: z.string(), name: z.string(), status: z.string(), lifecycleState: z.string(),
  seats: z.number().int().min(0), running: z.number().int().min(0), attention: z.number().int().min(0),
  uptime: z.string().nullable(), snapshot: z.string().nullable(), nodes: z.array(RigSeatSchema),
  /** The spec file of a rig Ledge launched, when it is on the machine. */ specPath: z.string().optional(),
  /** The spec that `specPath` was composed from, when the launch changed it (seats, models, policies…) and it is still on the machine (#164). */ origin: z.string().optional(),
  /** With `origin`: what the person changed from it at the launch, so that a team that differs from it there is as they chose. A kind this reader does
   *  not know is left out. */
  chosen: z.array(RigChoiceSchema.nullable().catch(null)).transform(all => all.filter((c): c is RigChoice => c !== null)).optional()
});
export type Rig = z.infer<typeof RigSchema>;

export const RigDaemonStateSchema = z.enum(['running', 'stopped', 'stale', 'unknown']);
/** Whether OpenRig confirms its daemon is down: `stale` is its record of a PID that no longer runs (« Daemon not running. »), a stop
 *  as sure as `stopped` (`rig up` starts the daemon again for both); only `unknown` is not knowing. */
export const daemonDown = (state: z.infer<typeof RigDaemonStateSchema>): boolean => state === 'stopped' || state === 'stale';
/** The kernel: `ready` its rig runs, `stopped` it does not, `skipped` the daemon was started without it, `absent` no such rig. */
export const RigKernelStateSchema = z.enum(['ready', 'starting', 'stopped', 'skipped', 'absent', 'unknown']);

/** OpenRig on one machine. `installed` false: no `rig` command there, and nothing else is known. */
export const OpenRigStateSchema = z.object({
  installed: z.boolean(), version: z.string().optional(),
  daemon: z.object({ state: RigDaemonStateSchema, pid: z.number().int().optional(), port: z.number().int().optional(), message: z.string().optional(),
    /** When the running daemon started (ISO), from OpenRig's `daemon.json`. */ startedAt: z.string().optional() }),
  kernel: z.object({ state: RigKernelStateSchema }),
  rigs: z.array(RigSchema),
  /** The seat OpenRig sends the operator's messages to (the value of `agents.operator_session`), when one is set. */ receiver: z.string().min(1).optional(),
  /** The coordinator's rig, when the daemon reports it. */
  coordinator: z.object({ state: RigKernelStateSchema, runtime: RuntimeSchema.optional(), model: z.string().nullable().optional() }).optional(),
  /** When it was read (ISO). */ at: z.string()
});
export type OpenRigState = z.infer<typeof OpenRigStateSchema>;

/** The seat Ledge's requests go to (#163): the receiver OpenRig is configured with (the coordinator once it is enabled), else the kernel's
 *  `operator.agent` seat (Max); null when there is neither. Goals, missions and every front follow this one rule. */
export function operatorOf(state: OpenRigState): string | null {
  return state.receiver ?? state.rigs.find(r => r.name === KERNEL_RIG)?.nodes.find(n => n.logicalId === 'operator.agent')?.session ?? null;
}

/** What Ledge can do to OpenRig on a machine. The rig ones name it in `rig`. */
/** OpenRig's built-in permission policies (`builtin:<name>`): `auto` Claude's auto mode, `yolo` no prompt at all, `open` / `standard`
 *  / `locked` recorded rules (applied once translated into the harness's settings). */
export const RigPolicySchema = z.enum(['auto', 'standard', 'open', 'yolo', 'locked']);
export type RigPolicy = z.infer<typeof RigPolicySchema>;
export const RIG_POLICIES: readonly RigPolicy[] = RigPolicySchema.options;
/** A seat's logical id as `rig up --fresh` takes it: `pod.member` (never a leading `-`, which `rig` would read as a flag). */
const RigLogicalIdSchema = z.string().min(3).max(201).regex(/^[A-Za-z0-9][A-Za-z0-9_-]*\.[A-Za-z0-9][A-Za-z0-9._-]*$/, 'not a seat logical id');
const OpenRigActionUnion = z.discriminatedUnion('kind', [
  /** `restore` `last`: `rig start --last` (the rigs that were running come back); `none`: `rig daemon start`. */
  z.object({ kind: z.literal('daemon.start'), restore: z.enum(['last', 'none']).optional(), noKernel: z.boolean().optional() }),
  z.object({ kind: z.literal('daemon.stop') }),
  z.object({ kind: z.literal('daemon.restart'), restore: z.enum(['last', 'none']).optional() }),
  z.object({ kind: z.literal('kernel.start') }),
  z.object({ kind: z.literal('kernel.stop') }),
  z.object({ kind: z.literal('kernel.restart') }),
  /** The coordinator replaces the kernel: `enable` brings its rig up and hands the operator's messages to it, `disable` gives them back to the kernel. */
  z.object({ kind: z.literal('coordinator.enable'), runtime: RuntimeSchema, model: ModelIdSchema.optional(), cwd: z.string().min(1).max(4096).optional() }),
  z.object({ kind: z.literal('coordinator.disable') }),
  z.object({ kind: z.literal('coordinator.start') }),
  z.object({ kind: z.literal('coordinator.stop') }),
  z.object({ kind: z.literal('coordinator.restart') }),
  /** `snapshot`: brings the rig back from that snapshot (`rig restore <id> --rig <rig>`); without it, from the last usable one (`rig up --existing`). */
  z.object({ kind: z.literal('rig.start'), rig: RigNameSchema, snapshot: RigSnapshotIdSchema.optional(),
    /** Seats (`pod.member`, logical ids) that start fresh instead of resuming their session (`rig up --existing --fresh …`, lot 7d); not with `snapshot`. */
    fresh: z.array(RigLogicalIdSchema).min(1).max(200).optional() }),
  /** Takes a snapshot of the rig now (`rig snapshot <rig>`, kind `manual`). */
  z.object({ kind: z.literal('rig.snapshot'), rig: RigNameSchema }),
  /** « Reprendre cette équipe » (#164): brings the stopped team of that name back with its conversations, in place of a launch that would
   *  archive it. Not a phone's (`PHONE_RIG_ACTIONS`). Its `error` may be `launch_slow`, as a launch's. */
  z.object({ kind: z.literal('rig.resumeTeam'), rig: RigNameSchema }),
  z.object({ kind: z.literal('rig.stop'), rig: RigNameSchema, snapshot: z.boolean().optional(), force: z.boolean().optional(), delete: z.boolean().optional() }),
  z.object({ kind: z.literal('rig.restart'), rig: RigNameSchema }),
  /** A seat's settings (docs/mockups/ledge-openrig-groups.html, view 2). `runtime`: moves it now to the other harness (a successor
   *  takes its context, `rig seat set-runtime`), `model` and `effort` going with it; without it, `model`, `effort` and `permissions`
   *  apply at its next resume. `dryRun`: the move's plan only. */
  z.object({ kind: z.literal('seat.set'), seat: RigSeatNameSchema, runtime: z.enum(['claude-code', 'codex']).optional(), model: ModelIdSchema.optional(),
    effort: EffortSchema.optional(), permissions: SeatPermissionsSchema.optional(), dryRun: z.boolean().optional() }),
  /** Every listed seat's permissions, at its next launch (`rig seat set-permissions` one by one, stopping at the first failure): OpenRig
   *  has no permission of the rig itself to change. Each seat belongs to `rig` (`...@<rig>`: checked below). */
  z.object({ kind: z.literal('rig.permissions'), rig: RigNameSchema, mode: SeatPermissionsSchema, seats: z.array(RigSeatNameSchema).min(1).max(200) }),
  /** One of the six permission levels on every listed seat, at its next launch: per seat, the explicit mode goes back to `inherit`
   *  (`rig seat set-permissions`, else it would win over the policy), then `rig policy apply <policy> --seat` stores the policy on it.
   *  `spec`: what the rig's spec gives each seat (its member's `permission_policy`, else the rig's), resolved by the daemon (OpenRig
   *  cannot clear a seat's stored policy); refused (`spec_unknown`, `spec_no_policy`, `spec_policy_unsupported`) before anything runs.
   *  Stops at the first failure. Each seat belongs to `rig`. */
  z.object({ kind: z.literal('rig.policy'), rig: RigNameSchema, policy: z.union([RigPolicySchema, z.literal('spec')]), seats: z.array(RigSeatNameSchema).min(1).max(200) })
]);
export const OpenRigActionSchema = OpenRigActionUnion.superRefine((a, ctx) => {
  if (a.kind === 'rig.start' && a.fresh && a.snapshot) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['fresh'], message: 'fresh and snapshot are exclusive' });
  if (a.kind !== 'rig.permissions' && a.kind !== 'rig.policy') return;
  a.seats.forEach((s, i) => { if (!s.endsWith(`@${a.rig}`)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['seats', i], message: `not a seat of ${a.rig}` }); });
});
export type OpenRigAction = z.infer<typeof OpenRigActionSchema>;

/** A front asks a machine for its OpenRig. */
export const OpenRigStatusSchema = z.object({ type: z.literal('openrig.status'), requestId: z.string().min(1).max(100), machineId: z.string().optional() });
/** A front asks a machine to act on its OpenRig. */
export const OpenRigActSchema = z.object({ type: z.literal('openrig.act'), requestId: z.string().min(1).max(100), action: OpenRigActionSchema, machineId: z.string().optional(),
  /** The answer's `commands` without the PC's paths (`showRigCommandWithoutPaths`): the phone's gateway asks it. */ noPaths: z.literal(true).optional() });

/** Why a machine could not answer: `offline` it dropped, `outdated` its daemon does not know OpenRig. */
export const OpenRigUnreachableSchema = z.enum(['offline', 'outdated']);
/** A machine's OpenRig. `requestId` answers a status; absent, it follows an action and goes to every front. `machineId`
 *  is set by the fleet. `error`: the machine could not answer, and `state` is then absent. */
export const OpenRigStateMessageSchema = z.object({
  type: z.literal('openrig.state'), requestId: z.string().optional(), machineId: z.string().optional(),
  state: OpenRigStateSchema.optional(), error: OpenRigUnreachableSchema.optional()
});
/** An action ended. `commands`: what was run, in order. `error`: why it failed (the last line `rig` printed, `busy` when
 *  another action runs on that machine, `not_installed`), plus the fleet's `offline` / `outdated`. */
export const OpenRigDoneSchema = z.object({
  type: z.literal('openrig.done'), requestId: z.string(), machineId: z.string().optional(), ok: z.boolean(),
  commands: z.array(z.string()), output: z.string().optional(), error: z.string().optional(),
  /** On a failed `rig.permissions` or `rig.policy`: how many seats (in order) went through before the one that failed. For `rig.policy`,
   *  the failed seat may already have lost its explicit selection (`--mode inherit` ran, `policy apply` did not). */
  completed: z.number().int().min(0).optional(),
  /** On a coordinator switch: the check that followed it. `failed` names the step that did not hold, `step` the command that was running. */
  check: z.object({ ok: z.boolean(), failed: z.enum(['coordinator', 'receiver', 'kernel', 'round_trip']).optional(), step: z.number().int().min(0).optional() }).optional()
});
/** A rig's topology (lot 7a): one seat of a pod, keyed by `logicalId` (`dev.build`). `status` is OpenRig's own word (`running`,
 *  `exited`…; `unknown` when only the spec could be read); `attention` is its `needsAttention`; `role` the agent spec it runs
 *  (`resolvedSpecName`), `session` its canonical session name, `context` the used share of its context window (percent). */
export const RigGraphSeatSchema = z.object({
  logicalId: z.string(), pod: z.string(), role: z.string().optional(), runtime: z.string(), model: z.string().optional(),
  status: z.string(), session: z.string().optional(), attention: z.boolean(), context: z.number().optional()
});
/** A typed link between two seats, both as `logicalId`; `kind` is the edge's label (`delegates_to`, `escalates_to`, `collaborates_with`…). */
export const RigLinkSchema = z.object({ from: z.string(), to: z.string(), kind: z.string() });
/** A rig's pods, seats and links, for a running rig and a stopped one. */
export const RigGraphSchema = z.object({
  pods: z.array(z.object({ id: z.string(), label: z.string() })), seats: z.array(RigGraphSeatSchema), links: z.array(RigLinkSchema)
});
export type RigGraphSeat = z.infer<typeof RigGraphSeatSchema>;
export type RigLink = z.infer<typeof RigLinkSchema>;
export type RigGraph = z.infer<typeof RigGraphSchema>;

/** One step of the queue's routing on the machine (OpenRig's `GET /api/queue/recent-transitions?scope=instance`, 0.7.10): a row
 *  claimed, handed off, blocked, resumed, completed… `change` is OpenRig's own words (`claimed`, `handed off to <seat>`, `blocked on
 *  <row>`, `completed`, `canceled`…), `seat` who made it (the actor), `rig` the rig it belongs to; oldest first, as OpenRig lists them. */
export const RigRoutingEntrySchema = z.object({
  qitem: z.string(), at: z.string(), seat: z.string(), change: z.string(), rig: z.string(), summary: z.string().optional()
});
export type RigRoutingEntry = z.infer<typeof RigRoutingEntrySchema>;
/** The most routing steps OpenRig gives in one read. */
export const RIG_ROUTING_MAX = 20;

/** A front asks a machine for a rig's topology. */
export const OpenRigGraphSchema = z.object({ type: z.literal('openrig.graph'), requestId: z.string().min(1).max(100), machineId: z.string().optional(), rig: RigNameSchema });
/** The topology, or why not: `unknown_rig`, `not_installed`, `daemon_stopped`, or the fleet's `offline` / `outdated`. */
export const OpenRigGraphStateSchema = z.object({
  type: z.literal('openrig.graphState'), requestId: z.string(), machineId: z.string().optional(), rig: z.string(),
  graph: RigGraphSchema.optional(), error: z.string().optional()
});
export type OpenRigGraph = z.infer<typeof OpenRigGraphSchema>;
export type OpenRigGraphState = z.infer<typeof OpenRigGraphStateSchema>;

/** One snapshot of a rig, as the list tells it (never its `data`, which is heavy). `kind`: `manual`, `auto-pre-down`, `auto-periodic`,
 *  `pre_restore`… and `createdAt`, as OpenRig writes it (`2026-11-08 14:54:01`, UTC). */
export const RigSnapshotSchema = z.object({ id: z.string(), kind: z.string(), status: z.string(), createdAt: z.string() });
export type RigSnapshot = z.infer<typeof RigSnapshotSchema>;
/** How many snapshots a list carries: the most recent. */
export const RIG_SNAPSHOTS_MAX = 20;

/** A front asks a machine for a rig's snapshots. */
export const OpenRigSnapshotsSchema = z.object({ type: z.literal('openrig.snapshots'), requestId: z.string().min(1).max(100), machineId: z.string().optional(), rig: RigNameSchema });
/** The snapshots, newest first (`RIG_SNAPSHOTS_MAX` at most), or why not: `unknown_rig`, `not_installed`, `daemon_stopped`, what `rig` said, or the fleet's `offline` / `outdated`. */
export const OpenRigSnapshotListSchema = z.object({
  type: z.literal('openrig.snapshotList'), requestId: z.string(), machineId: z.string().optional(), rig: z.string(),
  snapshots: z.array(RigSnapshotSchema), error: z.string().optional()
});
/** One seat's permissions as OpenRig tells them (`rig seat status`): `mode` the effective mode (`acceptEdits`…), `source` where it comes from
 *  (`kernel_default`, `team_default`, `seat`…), `posture` the launch posture (`floor`…), `selection` the seat's own choice (`inherit`…),
 *  `summary` one sentence. What OpenRig does not say is absent; `error`: this seat's status could not be read (the others are). */
export const RigSeatPermissionSchema = z.object({
  logicalId: z.string(), session: z.string(), mode: z.string().optional(), source: z.string().optional(), posture: z.string().optional(),
  selection: z.string().optional(), summary: z.string().optional(), error: z.string().optional(),
  /** The member policy OpenRig's summary names (`builtin:<name>` or `none`): read from its sentence, not a contract; absent otherwise. */
  policy: z.string().optional(),
  /** OpenRig's `permissions.account.source` (`member_policy`, `rig_policy`, `team_default`, `floor`, `explicit`, `kernel_default`). */
  policySource: z.string().optional()
});
export type RigSeatPermission = z.infer<typeof RigSeatPermissionSchema>;

/** A front asks a machine for a rig's permissions: the spec's policy and each seat's effective mode. */
export const OpenRigPermissionsSchema = z.object({ type: z.literal('openrig.permissions'), requestId: z.string().min(1).max(100), machineId: z.string().optional(), rig: RigNameSchema });
/** `policy`: the rig's `permission_policy` when its spec is known to the machine's Ledge; absent otherwise. `error`: `unknown_rig`, `not_installed`,
 *  `daemon_stopped`, what `rig` said, or the fleet's `offline` / `outdated`. */
export const OpenRigPermissionListSchema = z.object({
  type: z.literal('openrig.permissionList'), requestId: z.string(), machineId: z.string().optional(), rig: z.string(),
  policy: z.string().optional(), seats: z.array(RigSeatPermissionSchema), error: z.string().optional()
});
export type OpenRigPermissions = z.infer<typeof OpenRigPermissionsSchema>;
export type OpenRigPermissionList = z.infer<typeof OpenRigPermissionListSchema>;

export type OpenRigSnapshots = z.infer<typeof OpenRigSnapshotsSchema>;
export type OpenRigSnapshotList = z.infer<typeof OpenRigSnapshotListSchema>;

export type OpenRigStatus = z.infer<typeof OpenRigStatusSchema>;
export type OpenRigAct = z.infer<typeof OpenRigActSchema>;
export type OpenRigStateMessage = z.infer<typeof OpenRigStateMessageSchema>;
export type OpenRigDone = z.infer<typeof OpenRigDoneSchema>;

/** The `rig` commands an action runs, in order; the first that fails stops the rest. `specPolicies`: per seat, the policy its spec gives it (`builtin:x`), for `rig.policy` with `spec`; without it the preview shows `<spec>`. */
export function rigCommands(a: OpenRigAction, specPolicies?: Record<string, string>): string[][] {
  // OpenRig 0.7 refuses a seat change from outside a managed seat without an operator (400 « Sender identity is required »).
  const who = ['--reason', 'Ledge', '--operator', 'ledge@external'];
  const start = (restore?: 'last' | 'none', noKernel?: boolean): string[] =>
    restore === 'last' ? ['start', '--last', '--json'] : ['daemon', 'start', ...(noKernel ? ['--no-kernel'] : [])];
  const up = (rig: string) => ['up', rig, '--existing', '--yes', '--json'];
  const down = (rig: string, o: { snapshot?: boolean; force?: boolean; delete?: boolean } = {}) =>
    ['down', rig, ...(o.snapshot ? ['--snapshot'] : []), ...(o.force ? ['--force'] : []), ...(o.delete ? ['--delete'] : []), '--json'];
  switch (a.kind) {
    case 'daemon.start': return [start(a.restore, a.noKernel)];
    case 'daemon.stop': return [['daemon', 'stop']];
    case 'daemon.restart': return [['daemon', 'stop'], start(a.restore)];
    case 'kernel.start': return [up(KERNEL_RIG)];
    case 'kernel.stop': return [down(KERNEL_RIG)];
    case 'kernel.restart': return [down(KERNEL_RIG, { snapshot: true }), up(KERNEL_RIG)];
    case 'coordinator.start': return [up(COORDINATOR_RIG)];
    case 'coordinator.stop': return [down(COORDINATOR_RIG)];
    case 'coordinator.restart': return [down(COORDINATOR_RIG, { snapshot: true }), up(COORDINATOR_RIG)];
    // The daemon plans these with context (`coordinatorSwitchCommands`).
    case 'coordinator.enable': case 'coordinator.disable': return [];
    case 'rig.start': return [a.snapshot ? ['restore', a.snapshot, '--rig', a.rig] : a.fresh ? ['up', a.rig, '--existing', '--fresh', ...a.fresh, '--yes', '--json'] : up(a.rig)];
    case 'rig.snapshot': return [['snapshot', a.rig]];
    case 'rig.resumeTeam': return [up(a.rig)];
    case 'rig.stop': return [down(a.rig, a)];
    case 'rig.restart': return [down(a.rig, { snapshot: true }), up(a.rig)];
    case 'rig.permissions': return a.seats.map(seat => ['seat', 'set-permissions', seat, '--mode', a.mode, ...who, '--json']);
    case 'rig.policy': return a.seats.flatMap(seat => {
      const name = a.policy === 'spec' ? (specPolicies?.[seat]?.replace(/^builtin:/, '') ?? '<spec>') : a.policy;
      return [['seat', 'set-permissions', seat, '--mode', 'inherit', ...who, '--json'], ['policy', 'apply', name, '--seat', seat, ...who, '--json']];
    });
    case 'seat.set': {
      const why = ['--reason', 'Ledge'];
      // `set-runtime` has no `--operator` in OpenRig 0.7; the other three do.
      if (a.runtime) return [['seat', 'set-runtime', a.seat, '--runtime', a.runtime, ...(a.model ? ['--model', a.model] : []), ...(a.effort ? ['--effort', a.effort] : []),
        ...(a.permissions && a.permissions !== 'inherit' ? ['--permission-mode', a.permissions] : []), ...(a.dryRun ? ['--dry-run'] : []), ...why]];
      return [
        ...(a.model ? [['seat', 'set-model', a.seat, '--model', a.model, ...who, '--json']] : []),
        ...(a.effort ? [['seat', 'set-effort', a.seat, '--effort', a.effort, ...who, '--json']] : []),
        ...(a.permissions ? [['seat', 'set-permissions', a.seat, '--mode', a.permissions, ...who, '--json']] : [])
      ];
    }
  }
}

/**
 * The commands of a switch to or from the coordinator. `enable`: the coordinator's rig comes up from `ctx.specPath`, the receiver is declared,
 * the kernel's open operator rows (`ctx.rows`) go to the coordinator, then the kernel stops. `disable` does the reverse, the kernel first:
 * the coordinator's open rows (`ctx.rows`) go back to Max (`ctx.operator`, else `operator-agent@kernel`) before its rig stops.
 */
export function coordinatorSwitchCommands(a: { kind: 'coordinator.enable' | 'coordinator.disable' }, ctx: { specPath: string; rows: string[]; operator?: string }): string[][] {
  if (a.kind === 'coordinator.disable') return [
    ['up', KERNEL_RIG, '--existing', '--yes', '--json'],
    ['config', 'reset', RECEIVER_KEY],
    ...ctx.rows.map(row => ['queue', 'fallback', row, '--destination', ctx.operator ?? KERNEL_OPERATOR, '--reason', 'back to the kernel']),
    ['down', COORDINATOR_RIG, '--snapshot', '--json']
  ];
  return [
    ['up', ctx.specPath, '--yes', '--json'],
    ['config', 'set', RECEIVER_KEY, COORDINATOR_SEAT],
    ...ctx.rows.map(row => ['queue', 'fallback', row, '--destination', COORDINATOR_SEAT, '--reason', 'coordinator replaces the kernel']),
    ['down', KERNEL_RIG, '--snapshot', '--json']
  ];
}

/** How a command reads in a front: `rig down starter --snapshot`, without the `--json` Ledge adds for itself. */
export const showRigCommand = (args: string[]): string => ['rig', ...args.filter(x => x !== '--json')].join(' ');

/** Whether one argument of a `rig` command names a place on the PC: it holds `/` or `\`, or starts with `~`. */
const isPathArg = (a: string): boolean => /[/\\]/.test(a) || a.startsWith('~');
/**
 * A command as `showRigCommand` reads it, with each argument that is a path replaced by `…` (`--flag=/a/path` keeps its flag), for a
 * device that must not learn the PC's folders. Masked argument by argument before they are joined: a folder with spaces or dashes is
 * one argument, never a guess on the joined line.
 */
export const showRigCommandWithoutPaths = (args: string[]): string => showRigCommand(args.map(a => {
  const eq = a.startsWith('-') ? a.indexOf('=') : -1;
  return eq > 0 ? (isPathArg(a.slice(eq + 1)) ? `${a.slice(0, eq + 1)}…` : a) : isPathArg(a) ? '…' : a;
}));


// ── Lot 2: launching a rig (docs/mockups/ledge-openrig.html, view 6) ──

/** A seat of a spec, as the launch form shows it: its role (`pod.member`), its harness, its model when the spec sets one, the agent it runs. */
export const RigSpecMemberSchema = z.object({ id: z.string(), runtime: z.string(), model: z.string().optional(), agent: z.string(), /** Its `permission_policy`, as written. */ policy: z.string().optional() });
export const RigSpecPodSchema = z.object({ id: z.string(), label: z.string().optional(), members: z.array(RigSpecMemberSchema) });
/** A rig spec of the machine's library: `source` `builtin` (shipped with OpenRig) or `user` (the person's own). */
export const RigSpecSchema = z.object({
  name: z.string(), source: z.string(), summary: z.string().optional(), path: z.string(),
  /** The rig's `permission_policy`, as written (`builtin:auto`, a file…). */ policy: z.string().optional(),
  pods: z.array(RigSpecPodSchema), edges: z.number().int().min(0),
  /** The spec's links between its seats as `pod.member` (a pod's edges, then the top-level ones), `kind` as written. */ links: z.array(RigLinkSchema).optional()
});
export type RigSpec = z.infer<typeof RigSpecSchema>;

/** A front asks a machine for its rig specs. */
export const OpenRigSpecsSchema = z.object({ type: z.literal('openrig.specs'), requestId: z.string().min(1).max(100), machineId: z.string().optional() });
/** The machine's rig specs; `error`: `daemon_stopped` (OpenRig must run to list them), `not_installed`, or the fleet's `offline` / `outdated`. */
export const OpenRigSpecListSchema = z.object({
  type: z.literal('openrig.specList'), requestId: z.string(), machineId: z.string().optional(), specs: z.array(RigSpecSchema), error: z.string().optional()
});

/** A role as `pod.member`. */
export const RigRoleSchema = z.string().min(3).max(201).regex(/^[A-Za-z0-9][A-Za-z0-9_-]*\.[A-Za-z0-9][A-Za-z0-9_-]*$/, 'not a role');
/** What the launch form asks for. `seats`: how many of each role (1 when absent, 0 drops it); `runtimes` / `models` replace the spec's
 *  for a role; `delegation`: how added seats delegate (`pairs`: build-2 → review-2, `all`: each to each); `save`: keep the composed
 *  spec in the person's OpenRig library; `plan`: check only (`rig up --plan`). */
export const RigLaunchSchema = z.object({
  spec: RigNameSchema, cwd: z.string().min(1).max(4096), name: RigNameSchema,
  seats: z.record(RigRoleSchema, z.number().int().min(0).max(9)).optional(),
  runtimes: z.record(RigRoleSchema, RuntimeSchema).optional(),
  models: z.record(RigRoleSchema, z.string().min(1).max(200).regex(/^[A-Za-z0-9][A-Za-z0-9._:/@[\]=,+-]*$/)).optional(),
  delegation: z.enum(['pairs', 'all']).optional(), save: z.boolean().optional(), plan: z.boolean().optional(),
  /** The rig's permission policy, in place of the spec's; `policies`: a role's, over the rig's. */
  policy: RigPolicySchema.optional(), policies: z.record(RigRoleSchema, RigPolicySchema).optional(),
  /** Accept the harnesses' first-launch warnings (`rig up --non-interruptive`), so a bypassing seat does not stop on Claude's dialog. */
  nonInterruptive: z.boolean().optional(),
  /** The spec's id in `openrig.specList` (#164): that very file is launched or checked, whatever other spec bears the name `spec`. Without
   *  it, the library's first spec of that name. Sent only to a daemon that has `openrigSpecs`: an older one drops it. */
  specId: z.string().min(1).max(100).optional(),
  /** The `mtime` the front showed that spec with: a file with another one is refused (`spec_changed`). */ mtime: z.number().optional()
});
export type RigLaunch = z.infer<typeof RigLaunchSchema>;

/** Whether the launch changes the spec (counts, harnesses, models or permissions): if not, the library spec launches as it is. */
export function changesSpec(l: RigLaunch): boolean {
  return Object.values(l.seats ?? {}).some(n => n !== 1) || Object.keys(l.runtimes ?? {}).length > 0 || Object.keys(l.models ?? {}).length > 0
    || l.policy !== undefined || Object.keys(l.policies ?? {}).length > 0;
}

/** Whether a launch runs a composed spec (`<rigsDir>/<name>/rig.yaml`) rather than the library's: it changes the spec, keeps it, or is renamed on a
 *  `rig` without `--name` (`o.name`: before 0.7 another name was a composed copy too). The daemon and the front both decide by this. */
export const composes = (l: RigLaunch, spec: RigSpec, o: { name: boolean }): boolean => changesSpec(l) || l.save === true || (l.name !== spec.name && !o.name);

/** The `rig` commands a launch runs, as a front shows them before it. The daemon may write them otherwise: a spec chosen by its id goes by its file's
 *  path, and `rig up` gets a `--timeout` where it knows one. What really ran is the answer's `commands` (`OpenRigLaunchedSchema`). `rigsDir`: where Ledge keeps the specs it composes;
 *  `name`: whether this `rig` knows `rig up --name` (0.7). A composed spec (changed, kept, or renamed on a `rig` without `--name`) launches from
 *  `<rigsDir>/<name>/rig.yaml`; `save` then adds it to the library. */
export function launchCommands(l: RigLaunch, spec: RigSpec, o: { rigsDir: string; name: boolean }): string[][] {
  const rename = l.name !== spec.name;
  const composed = composes(l, spec, o);
  const dir = `${o.rigsDir.replace(/\/$/, '')}/${l.name}`;
  const commands: string[][] = [['up', composed ? `${dir}/rig.yaml` : spec.name, ...(!composed && rename ? ['--name', l.name] : []), '--cwd', l.cwd, ...(l.nonInterruptive ? ['--non-interruptive'] : []), ...(l.plan ? ['--plan'] : ['--yes']), '--json']];
  if (!l.plan && l.save && composed) commands.push(['specs', 'add', dir, '--json']);
  return commands;
}
export const OpenRigLaunchSchema = z.object({ type: z.literal('openrig.launch'), requestId: z.string().min(1).max(100), launch: RigLaunchSchema, machineId: z.string().optional() });
/** A launch (or its check) ended. `yaml`: the spec launched (composed or the library's); `seats`: how many; `output`: what `rig` printed
 *  (the plan, for a check); `commands`: what was run; `error`: why it failed: `busy`, `cwd_missing`, `spec_not_found`, `not_installed`,
 *  `daemon_stopped`, `reserved_name` (`isReservedRig`), or (#164) `rig_exists_running` / `rig_exists_stopped` (a team has that name: nothing was launched), `spec_changed` (the file
 *  is not what was shown or checked), `launch_slow` (longer than its limit and maybe still going on: look at the team, it did not
 *  fail), else what `rig` said. */
export const OpenRigLaunchedSchema = z.object({
  type: z.literal('openrig.launched'), requestId: z.string(), machineId: z.string().optional(), ok: z.boolean(), plan: z.boolean(),
  commands: z.array(z.string()), yaml: z.string().optional(), seats: z.number().int().optional(), output: z.string().optional(), error: z.string().optional(),
  /** What `rig up --plan` concluded: its status (`planned`…), its errors and its warnings (one per seat without a permission policy…). */
  check: z.object({ status: z.string(), errors: z.array(z.string()), warnings: z.array(z.string()) }).optional()
});
export type OpenRigLaunched = z.infer<typeof OpenRigLaunchedSchema>;
export type OpenRigSpecList = z.infer<typeof OpenRigSpecListSchema>;

// ── Lot 3: changing a running rig's seats (docs/mockups/ledge-openrig.html, view 7) ──

/** A seat's role, `pod.member` without the copy's number: `dev.build-3` is `dev.build`. */
export const roleOf = (logicalId: string): string => logicalId.replace(/-\d+$/, '');
/** A copy's number: 1 for the role's first seat (`build`), 3 for `build-3`. */
const copyOf = (logicalId: string): number => { const m = /-(\d+)$/.exec(logicalId); return m ? Number(m[1]) : 1; };

/** A running rig's seats by role, each role's seats in copy order. */
export function seatsByRole(nodes: readonly { logicalId: string }[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const n of nodes) out.set(roleOf(n.logicalId), [...(out.get(roleOf(n.logicalId)) ?? []), n.logicalId]);
  for (const [role, ids] of out) out.set(role, ids.sort((a, b) => copyOf(a) - copyOf(b)));
  return out;
}

/** What reaching `seats` (role -> count) does to a rig: the seats to add (each a copy of its role's first, under the next free
 *  number) and those to remove (the last copies first; the first seat only when its role goes to 0). A role not named keeps its count. */
export function seatPlan(nodes: readonly { logicalId: string }[], seats: Record<string, number>): { add: Array<{ role: string; pod: string; id: string; from: string }>; remove: string[] } {
  const by = seatsByRole(nodes);
  const add: Array<{ role: string; pod: string; id: string; from: string }> = [], remove: string[] = [];
  for (const [role, want] of Object.entries(seats)) {
    const have = by.get(role) ?? [];
    if (have.length === 0) continue;
    if (want < have.length) { remove.push(...have.slice(want).reverse()); continue; }
    const [pod, member] = role.split('.') as [string, string];
    let next = Math.max(...have.map(copyOf));
    for (let i = have.length; i < want; i++) add.push({ role, pod, id: `${member}-${++next}`, from: have[0]! });
  }
  return { add, remove };
}

/** A front asks a machine to change a running rig's seats. */
export const OpenRigSeatsSchema = z.object({
  type: z.literal('openrig.seats'), requestId: z.string().min(1).max(100), machineId: z.string().optional(),
  rig: RigNameSchema, seats: z.record(RigRoleSchema, z.number().int().min(0).max(9)),
  /** How the added seats are linked, where OpenRig can add links to a running rig (0.7+): like a launch's. */ delegation: z.enum(['pairs', 'all']).optional(),
  /** Refuse, before anything runs, a change whose plan (computed on the rig as read then) removes a seat: `remove_unconfirmed`. The phone
   *  sends it when it has no passkey for the change, so the check holds on the plan actually run, not on an earlier read. */
  noRemove: z.literal(true).optional(),
  /** The very seats the person was shown leaving and coming (`pod.member`), an empty list for none (#164): refused as `changed`, before
   *  anything runs, when the plan, computed on the rig as read then, holds others. An older daemon ignores both; one that has
   *  `openrigSpecs` never does. */
  remove: z.array(z.string().min(1).max(201)).max(200).optional(), add: z.array(z.string().min(1).max(201)).max(200).optional(),
  /** The running seat that takes the open tasks of the removed ones (#164). Without it the daemon picks one: the coordinator first. */
  fallback: RigSeatNameSchema.optional(),
  /** The answer's `commands` without the PC's paths, as `openrig.act`'s. */ noPaths: z.literal(true).optional()
});
/** The seats changed (or not). `added` / `removed`: the seats, as `pod.member`; `error`: `rig_not_running`, `remove_unconfirmed` (`noRemove` and the plan removes one), `changed` (the plan is not `remove` and `add`: nothing ran), `rig_root_unknown` (its
 *  agents cannot be found to copy a seat), `no_fallback` (no running seat, or not the one named, can take the removed ones' tasks: nothing ran), `openrig_too_old` (it cannot move them: nothing ran), `busy`, the fleet's `offline` / `outdated`, or what `rig` said. */
export const OpenRigReseatedSchema = z.object({
  type: z.literal('openrig.reseated'), requestId: z.string(), machineId: z.string().optional(), ok: z.boolean(),
  commands: z.array(z.string()), added: z.array(z.string()), removed: z.array(z.string()), output: z.string().optional(), error: z.string().optional(),
  /** The links ensured between the seats; `linksUnsupported`: this OpenRig cannot add links to a running rig (before 0.7). */
  links: z.number().int().optional(), linksUnsupported: z.boolean().optional(),
  /** The open tasks of the removed seats and the seat each went to (#164), said even when the change then failed; absent when none moved. */
  rerouted: z.array(z.object({ to: z.string(), qitems: z.array(z.string()) })).optional()
});
export type OpenRigReseated = z.infer<typeof OpenRigReseatedSchema>;

// ── « À toi » : what OpenRig asks or tells the person (docs/vision/ledge-human-channel-contract.md, docs/mockups/ledge-human-operator-ab.html) ──

/** The longest request text a front receives; a longer one is cut and says so. */
export const HUMAN_ASK_BODY_MAX = 16_000;
/** At most this many open requests are sent, the most recent first. */
export const HUMAN_ASKS_MAX = 200;

/** A question's answer: the option chosen (`option`, its id), or the person's own words (`words`, OpenRig's typed reply); null while it waits. */
export const HumanQuestionAnswerSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('option'), id: z.string() }),
  z.object({ kind: z.literal('words'), text: z.string() })
]);
export type HumanQuestionAnswer = z.infer<typeof HumanQuestionAnswerSchema>;
/** A question with buttons (`--human-questions-file`). */
export const HumanQuestionSchema = z.object({
  id: z.string(), question: z.string(),
  options: z.array(z.object({ id: z.string(), label: z.string(), recommended: z.boolean() })),
  answer: HumanQuestionAnswerSchema.nullable()
});
/** A team Max proposes for a goal (the ```ledge-team``` block of his ask, docs/vision/ledge-goal-contract.md). */
export const TeamProposalSchema = z.object({
  /** `existing`: the goal goes to a team that exists; `launch`: a new rig is launched, with what that does in `launch`. */
  kind: z.enum(['existing', 'launch']),
  rig: z.string(), running: z.boolean().nullable(), folder: z.string().nullable(),
  seats: z.array(z.object({ seat: z.string(), name: z.string().nullable(), role: z.string().nullable(), note: z.string().nullable() })),
  reason: z.string().nullable(),
  /** For a launch, before any yes: agents, runtimes, `rig up --plan`'s summary, what it writes in the folder, the seats' permissions. */
  launch: z.object({ agents: z.number().int().nullable(), runtimes: z.array(z.string()), plan: z.string().nullable(), writes: z.array(z.string()), permissions: z.string().nullable() }).nullable()
});
export type TeamProposal = z.infer<typeof TeamProposalSchema>;

/** One open OpenRig row for the person. `decision`: an ask addressed to them; `update`: a piece of news, closed by « Vu »;
 *  `parked`: a seat's own row blocked on them, settled with their words. `from.seat`: who asked (the parked row's owner). */
export const HumanAskSchema = z.object({
  id: z.string(), kind: z.enum(['decision', 'update', 'parked']), alert: z.boolean(), priority: z.enum(['routine', 'urgent', 'critical']),
  from: z.object({ seat: z.string(), rig: z.string().nullable(), role: z.string().nullable() }),
  summary: z.string(), body: z.string(), bodyTruncated: z.boolean(), detail: z.string().nullable(),
  /** The detail was cut (on the phone, to fit its message): its end, which may decide, is not shown. */ detailTruncated: z.literal(true).optional(),
  evidenceRef: z.string().nullable(),
  questions: z.array(HumanQuestionSchema), createdAt: z.string(), updatedAt: z.string(),
  /** Max's proposal for this goal (the ask's `ledge-goal:<id>` tag), and the team it names when its block reads. */
  goalId: z.string().optional(), team: TeamProposalSchema.optional(),
  /** « Peut-être réglée » (docs/mockups/ledge-openrig-board-asks.md, 6): the ask was last listed by a read at this time (ISO), and the
   *  partial or failed reads since did not bring it back, so it may have been settled meanwhile. Absent: listed by the last read, or an
   *  older daemon. */
  keptSince: z.string().optional()
});
export type HumanAsk = z.infer<typeof HumanAskSchema>;

/** Whether the rigs can reach the person through Ledge: `ready` OpenRig runs and a person is registered; `no_person` none is (Ledge is
 *  not OpenRig's human channel yet); `openrig_stopped`; `not_installed`; `unreachable` its daemon runs but its API does not answer. */
export const HumanChannelSchema = z.object({
  /** `no_default`: several people are registered and none is the default, so whose asks they are is unknown (nothing is shown). */
  state: z.enum(['ready', 'no_person', 'no_default', 'openrig_stopped', 'not_installed', 'unreachable']),
  person: z.object({ address: z.string(), name: z.string() }).nullable(),
  /** Slack still posts the person's asks too. */ slack: z.boolean(),
  message: z.string().optional()
});
export type HumanChannel = z.infer<typeof HumanChannelSchema>;

/** A front asks a machine for what waits on the person. */
export const OpenRigAsksSchema = z.object({ type: z.literal('openrig.asks'), requestId: z.string().min(1).max(100), machineId: z.string().optional() });
/** What waits on the person, whole: the answer to `openrig.asks` (`requestId`), or pushed to every front when it changes. `error`: the
 *  fleet's `offline` / `outdated`, and then nothing else is known. */
export const OpenRigAsksChangedSchema = z.object({
  type: z.literal('openrig.asksChanged'), requestId: z.string().optional(), machineId: z.string().optional(),
  channel: HumanChannelSchema.optional(), asks: z.array(HumanAskSchema), truncated: z.boolean().optional(),
  /** A read failed (OpenRig unreachable, a row or a source not read): the asks known before are kept; none missing is settled. */
  partial: z.boolean().optional(),
  error: z.enum(['offline', 'outdated']).optional()
});

/** The person's answer: a button (`choice`, once per question), their words on an ask (`words`), « Vu » on a piece of news (`seen`),
 *  or their decision on a row parked on them (`resolve`). */
export const HumanAnswerSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('choice'), questionId: z.string().min(1).max(200), optionId: z.string().min(1).max(200) }),
  z.object({ kind: z.literal('words'), text: z.string().trim().min(1).max(8000) }),
  z.object({ kind: z.literal('seen') }),
  z.object({ kind: z.literal('resolve'), text: z.string().trim().min(1).max(8000) })
]);
export type HumanAnswer = z.infer<typeof HumanAnswerSchema>;
export const OpenRigAnswerSchema = z.object({
  type: z.literal('openrig.answer'), requestId: z.string().min(1).max(100), machineId: z.string().optional(),
  qitemId: z.string().min(1).max(200), answer: HumanAnswerSchema
});
/** Why an answer was not taken. `closed`: the row is already closed (drop it, no retry); `not_closed`: the answer went back but the
 *  row changed meanwhile (retry is safe); `refused`: OpenRig refused it (`message` says why); `unreachable` / `openrig_stopped`: not
 *  sent, retry; `uncertain`: it may have gone (OpenRig's answer was lost or unreadable): sending it again is safe and says what became
 *  of it; `offline` / `outdated`: the fleet's. */
export const HumanAnswerErrorSchema = z.enum(['not_found', 'closed', 'refused', 'not_closed', 'unreachable', 'openrig_stopped', 'uncertain', 'offline', 'outdated']);
export type HumanAnswerError = z.infer<typeof HumanAnswerErrorSchema>;
/** An answer's end. `recorded`: a choice kept, other questions wait (`remaining`, their ids; absent when they could not be told); `answered`: returned to the seat as `replyId`, which
 *  is woken, and the row closed; `already`: answered before, nothing new went. Retrying is sending the same answer again. */
export const OpenRigAnsweredSchema = z.object({
  type: z.literal('openrig.answered'), requestId: z.string(), machineId: z.string().optional(), qitemId: z.string(), ok: z.boolean(),
  outcome: z.enum(['recorded', 'answered', 'already']).optional(), remaining: z.array(z.string()).optional(), replyId: z.string().optional(),
  error: HumanAnswerErrorSchema.optional(), message: z.string().optional()
});
export type OpenRigAsks = z.infer<typeof OpenRigAsksSchema>;
export type OpenRigAsksChanged = z.infer<typeof OpenRigAsksChangedSchema>;
export type OpenRigAnswer = z.infer<typeof OpenRigAnswerSchema>;
export type OpenRigAnswered = z.infer<typeof OpenRigAnsweredSchema>;


// ── Lot 2 : the goal written to Ledge, Max proposes the team (docs/vision/ledge-goal-contract.md) ──

/** Why a goal (or a word to Max about it) did not go: `no_operator` there is no one to receive it (no receiver configured, and the kernel
 *  does not run or has no operator.agent: `operatorOf` is null);
 *  `uncertain` it may have gone (sending the same id again is safe); the others as for an answer. */
export const GoalErrorSchema = z.enum(['no_operator', 'openrig_stopped', 'unreachable', 'uncertain', 'refused', 'offline', 'outdated']);
export type GoalError = z.infer<typeof GoalErrorSchema>;
const GoalIdSchema = z.string().regex(/^[A-Za-z0-9-]{8,64}$/, 'not a goal id');

export const GoalSchema = z.object({
  goalId: z.string(), qitemId: z.string(), text: z.string(), folder: z.string().nullable(), sentAt: z.string(), to: z.string(),
  state: z.enum(['sent', 'taken', 'asking', 'proposed', 'running', 'done', 'closed']),
  /** The latest proposal: after « Changer d'équipe » Max makes a new one. */
  proposal: z.object({
    askId: z.string(), team: TeamProposalSchema.nullable(), text: z.string(),
    answer: HumanQuestionAnswerSchema.nullable(), answeredAt: z.string().nullable()
  }).nullable(),
  /** Max's question still open (no folder, no fitting team): it waits in « À toi ». */
  question: z.object({ askId: z.string(), text: z.string() }).nullable(),
  trail: z.array(z.object({
    at: z.string(), kind: z.enum(['sent', 'taken', 'note', 'handed', 'closed']), seat: z.string(),
    to: z.string().optional(), text: z.string().optional(), qitemId: z.string()
  })),
  current: z.object({ qitemId: z.string(), seat: z.string(), state: z.string() }).nullable()
});
export type Goal = z.infer<typeof GoalSchema>;

/** The person gives Ledge a goal, which goes to Max as a queue row. `goalId`: the front's, the same for a retry. */
export const OpenRigGoalSendSchema = z.object({
  type: z.literal('openrig.goal.send'), requestId: z.string().min(1).max(100), machineId: z.string().optional(),
  goalId: GoalIdSchema, text: z.string().trim().min(1).max(8000), folder: z.string().min(1).max(4096).optional()
});
export const OpenRigGoalSentSchema = z.object({
  type: z.literal('openrig.goal.sent'), requestId: z.string(), machineId: z.string().optional(), goalId: z.string(), ok: z.boolean(),
  qitemId: z.string().optional(), error: GoalErrorSchema.optional(), message: z.string().optional()
});
/** A front asks for the goals given to Max; the answer is also pushed when they change. */
export const OpenRigGoalsSchema = z.object({ type: z.literal('openrig.goals'), requestId: z.string().min(1).max(100), machineId: z.string().optional() });
export const OpenRigGoalsChangedSchema = z.object({
  type: z.literal('openrig.goalsChanged'), requestId: z.string().optional(), machineId: z.string().optional(),
  goals: z.array(GoalSchema), partial: z.boolean().optional(), error: z.enum(['offline', 'outdated']).optional()
});
/** The person writes to Max about a goal: a new row to him (a note would wake no one). `replyId`: the front's, the same for a retry. */
export const OpenRigGoalReplySchema = z.object({
  type: z.literal('openrig.goal.reply'), requestId: z.string().min(1).max(100), machineId: z.string().optional(),
  goalId: GoalIdSchema, replyId: GoalIdSchema, text: z.string().trim().min(1).max(8000)
});
export const OpenRigGoalRepliedSchema = z.object({
  type: z.literal('openrig.goal.replied'), requestId: z.string(), machineId: z.string().optional(), goalId: z.string(),
  /** The reply's own id, always: sending it again after `uncertain` reuses it, and never wakes Max twice. */ replyId: z.string(), ok: z.boolean(),
  qitemId: z.string().optional(), error: GoalErrorSchema.optional(), message: z.string().optional()
});
export type OpenRigGoalSend = z.infer<typeof OpenRigGoalSendSchema>;
export type OpenRigGoalSent = z.infer<typeof OpenRigGoalSentSchema>;
export type OpenRigGoalsChanged = z.infer<typeof OpenRigGoalsChangedSchema>;
export type OpenRigGoalReply = z.infer<typeof OpenRigGoalReplySchema>;
export type OpenRigGoalReplied = z.infer<typeof OpenRigGoalRepliedSchema>;

// ── #54: the operator's thread, « Missions » (docs/mockups/ledge-operator-rigs-panel.html, version C) ──

/** An open row's state. */
export const MissionRowStateSchema = z.enum(['pending', 'in-progress', 'blocked']);
export type MissionRowState = z.infer<typeof MissionRowStateSchema>;

/** A row linked to a mission, at the end of its own chain of handoffs: who holds it now and since when. Attached only by an explicit link
 *  (`by`), never by who made it when: `blocked_on` a `blockedOn` between it and the mission or one of the mission's rows (either way);
 *  `cited` its id is in the holder's notes on the mission; `cites_mission` the mission's id is in its summary, body or notes. */
export const MissionChildSchema = z.object({
  qitemId: z.string(), title: z.string(), holder: z.string(), state: MissionRowStateSchema, since: z.string(),
  by: z.enum(['blocked_on', 'cited', 'cites_mission'])
});
export type MissionChild = z.infer<typeof MissionChildSchema>;

/** What a blocked mission waits on: another row (its title, holder and state when it was read, null otherwise), or something outside
 *  OpenRig (`rig queue update --blocked-on external:<text>`). */
export const MissionWaitSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('row'), qitemId: z.string(), title: z.string().nullable(), holder: z.string().nullable(), state: z.string().nullable() }),
  z.object({ kind: z.literal('external'), text: z.string() })
]);
export type MissionWait = z.infer<typeof MissionWaitSchema>;

/** A mission: a row the operator gave a seat of another rig, followed down its handoffs to the open row at the end. Read as OpenRig keeps
 *  it, with no convention asked of the operator or the rigs. */
export const MissionSchema = z.object({
  /** The open row, at the end of the chain. */ qitemId: z.string(),
  /** The operator's own row, where the chain starts (`qitemId` when it was not handed on). */ rootQitemId: z.string(),
  rig: z.string(), state: MissionRowStateSchema,
  /** Since when it is in that state: the open row's last change of state. */ since: z.string(),
  /** The row's summary, else its body's first line. */ title: z.string(),
  /** Who gave the open row, who holds it. */ from: z.string(), to: z.string(),
  waitsOn: MissionWaitSchema.nullable(),
  /** The holder's last note on the open row (`rig queue update --note`, a block's note…), the queue's own notes left out. */
  lastNote: z.object({ at: z.string(), by: z.string(), text: z.string() }).nullable(),
  /** The rows linked to it still open, the oldest first. */ children: z.array(MissionChildSchema),
  /** The rows linked to it that ended: their count and titles, the most recent first. */
  closed: z.object({ count: z.number().int().nonnegative(), titles: z.array(z.string()) }),
  /** Part of this mission could not be read (its journal, a successor, the holder's rows): what is shown is what was read. */
  partial: z.boolean().optional()
});
export type Mission = z.infer<typeof MissionSchema>;

/** The operator's thread asks for « Missions »; the answer is pushed again when it changes, to every front that asked.
 *  An older Desktop's `exchanges` (the removed « Échanges » card, #65) is dropped by the parse. */
export const OpenRigMissionsSchema = z.object({
  type: z.literal('openrig.missions'), requestId: z.string().min(1).max(100), machineId: z.string().optional()
});
/** `openrig`: `ok`, or why nothing could be read (`absent` not installed, `stopped`, `unreachable`); `operator`: the kernel's operator
 *  seat, null when none runs (missions are then not known). An empty list with `ok` and no `partial` is empty.
 *  `partial`: some read failed or was cut; what is shown is what was read.
 *  @deprecated `exchanges` / `exchangesMore`: the « Échanges » card is gone (#65). The daemon still sends them empty for one version, so
 *  that an older Desktop, which requires them, keeps its « Missions »; nothing reads them. Remove them in the next version. */
export const OpenRigMissionsChangedSchema = z.object({
  type: z.literal('openrig.missionsChanged'), requestId: z.string().optional(), machineId: z.string().optional(),
  openrig: z.enum(['ok', 'absent', 'stopped', 'unreachable']), operator: z.string().nullable(),
  missions: z.array(MissionSchema), exchanges: z.array(z.unknown()).optional(), exchangesMore: z.boolean().optional(),
  partial: z.boolean().optional(), error: z.enum(['offline', 'outdated']).optional()
});
export type OpenRigMissions = z.infer<typeof OpenRigMissionsSchema>;
export type OpenRigMissionsChanged = z.infer<typeof OpenRigMissionsChangedSchema>;

// ── #162: the gate and its Missions board (Ledge is OpenRig's gateway for the person `ledge@external`) ──
// The person `ledge@external` (handle `ledge`) and the agent `coord-agent@ledge` are never mixed. No field below carries a secret.

/** The board's columns, in the order the person reads them. */
export const BoardColumnSchema = z.enum(['mine', 'waiting', 'running', 'delivered']);
export type BoardColumn = z.infer<typeof BoardColumnSchema>;

/** Why a card is where it is. A reader that meets a kind it does not know drops that card only (`parseBoardCards`). */
export const BoardKindSchema = z.enum(['question', 'permission', 'team_choice', 'blocked', 'held', 'stalled', 'unclaimed', 'working', 'delivered', 'denied', 'canceled']);
export type BoardKind = z.infer<typeof BoardKindSchema>;

/** What a card waits on: a question, a row, a wake, or nobody. For `row`: the seat that holds that row and its state, from the row when it
 *  was read, else from OpenRig's `waiting.blocker` (`owner`, `state`); absent when neither is known. */
export const BoardWaitsOnSchema = z.object({
  kind: z.enum(['question', 'row', 'wake', 'nobody']), text: z.string(), qitemId: z.string().optional(), at: z.string().optional(),
  holder: z.string().optional(), state: z.string().optional()
});

/** #196: one action Claude Code's auto mode refused a seat (its PermissionDenied): the tool, the action as Ledge describes it
 *  (the whole command, never cut), the reason Claude Code gave as it gave it, and when. */
export const BoardDeniedActionSchema = z.object({ tool: z.string(), text: z.string(), reason: z.string().optional(), at: z.string() });
export type BoardDeniedAction = z.infer<typeof BoardDeniedActionSchema>;

/** #196 (docs/mockups/ledge-openrig-auto-denied.md): the seat's last turn stopped on this refusal and its row has not moved since.
 *  `earlier`: the refusals before it in that same turn, oldest first (the drawer folds them). */
export const BoardDeniedSchema = BoardDeniedActionSchema.extend({ earlier: z.array(BoardDeniedActionSchema).optional() });
export type BoardDenied = z.infer<typeof BoardDeniedSchema>;

/** The person's act the board remembers until its seat is seen back at work (#217): an answer, a permission given or refused, a wake, a
 *  wait lifted. */
export const BoardSentSchema = z.object({ at: z.string(), seat: z.string(), what: z.enum(['answered', 'allowed', 'refused', 'woken', 'lifted']) });
export type BoardSent = z.infer<typeof BoardSentSchema>;

/** One card of the board: a mission (#217), every row tagged with it or linked to its request, or a request with no mission, followed
 *  from its root row to where it is now. */
export const BoardCardSchema = z.object({
  /** The root row's qitem id, the first request's for a mission; `mission:<id>` for a mission the person made no request of. */ id: z.string(), column: BoardColumnSchema, kind: BoardKindSchema, since: z.string(), title: z.string().max(300),
  mission: z.string().optional(), waitsOn: BoardWaitsOnSchema.optional(),
  holder: z.object({ seat: z.string(), activity: z.string().optional(), step: z.string().optional() }).optional(),
  /** The `HumanAsk` ids that wait on the person for this card. */ asks: z.array(z.string()),
  /** Progress the person has not seen yet. */ updates: z.number().int().nonnegative(),
  stalledSince: z.string().optional(), partial: z.boolean().optional(),
  /** #217: an open task a seat created with no mission and no link to one. */ loose: z.literal(true).optional(),
  /** Who leads what the person asked for: the seat their request was given to, or the one an operator (Ledge's coordinator, Max) gave it to. */ lead: z.string().optional(),
  /** The row that decided the column: the one a gesture on the card acts on. */ row: z.string().optional(),
  /** #217: what the person last sent the seat at `at`, while the seat has not been seen back at work. The card then waits on that seat.
   *  Never on a card that waits on the person, nor on a delivered one. */ sent: BoardSentSchema.optional().catch(undefined),
  /** #217: the one fact of a running or a delivered card, in the queue's own words: the last note of its work, else the title of the task
   *  that decides its column, when that is not the card's. The other cards say theirs with `waitsOn`. */ fact: z.string().max(300).optional().catch(undefined),
  /** #217: an opaque mark that changes with any row of the card's work, so that its open panel reads its detail again. */ stamp: z.string().optional(),
  /** #196: the auto-mode refusal the holder's last turn stopped on. Alone it makes the card a `permission` in `mine`, whose `waitsOn`
   *  says `<tool> : <action>` (what an older reader shows); with the seat's own ask, the ask leads and this is the drawer's. */
  denied: BoardDeniedSchema.optional(),
  /** The card's latest piece of news the person has not seen: one that came after they last opened the card (`openrig.card`). Absent
   *  when every one was seen, and from an older daemon. `id` is the news row's. */
  news: z.object({ id: z.string(), by: z.string(), title: z.string().max(300), at: z.string() }).optional().catch(undefined),
  /** « ▣ n » (ouvrir les maquettes, 2A): the distinct mockup paths the card's rows give as evidence, missing ones too. Absent at 0. */
  mockups: z.number().int().positive().optional().catch(undefined)
});
export type BoardCard = z.infer<typeof BoardCardSchema>;

/** The board's reader: keeps the cards it understands and drops the others, so a newer daemon's card never blanks the board. */
export function parseBoardCards(raw: unknown): BoardCard[] {
  if (!Array.isArray(raw)) return [];
  const out: BoardCard[] = [];
  for (const item of raw) { const r = BoardCardSchema.safeParse(item); if (r.success) out.push(r.data); }
  return out;
}

/** Whether OpenRig will take the person's requests through Ledge. */
export const GateStatusSchema = z.object({
  state: z.enum(['ready', 'not_set_up', 'needs_restart', 'openrig_too_old', 'unreachable']).catch('unreachable'),
  isDefault: z.boolean(), appAnswers: z.boolean(), lastEventAt: z.string().optional(), message: z.string().optional(),
  /** 8B: the gate's person (`ledge`) as `rig gateway human show` reads it; `default`: OpenRig's default person. Absent when unknown. */
  person: z.object({ id: z.string(), deliveryClass: z.enum(['A', 'B', 'C', 'D']), default: z.boolean() }).optional().catch(undefined)
});
export type GateStatus = z.infer<typeof GateStatusSchema>;

const ReqIdSchema = z.string().min(1).max(100);
export const OpenRigBoardSchema = z.object({ type: z.literal('openrig.board'), requestId: ReqIdSchema, machineId: z.string().optional() });
/** Server→client enums here read an unknown value from a newer daemon as a neutral one (`.catch`), so the message still parses.
 *  The whole board: the answer to `openrig.board` (`requestId`), or pushed to every front that asked when it changes. */
export const OpenRigBoardChangedSchema = z.object({
  type: z.literal('openrig.boardChanged'), requestId: z.string().optional(), machineId: z.string().optional(),
  openrig: z.enum(['ok', 'absent', 'stopped', 'unreachable']).catch('unreachable'), gate: GateStatusSchema,
  coordinator: z.object({ seat: z.string(), state: RigKernelStateSchema.catch('unknown'), activity: z.string().optional(), handling: z.number().int().nonnegative() }).optional(),
  missions: z.array(z.object({ id: z.string(), title: z.string() })),
  /** Read with `parseBoardCards`, which drops a card this reader does not understand. */ cards: z.array(z.unknown()),
  /** How long a task stays in « Livré » after it ended, on this machine (`openrig.archiveAfter`). Absent: an older daemon, 24 h. */
  archiveAfterMs: z.number().int().positive().optional(),
  /** When this board was read (ISO), absent when OpenRig could not be read (docs/mockups/ledge-openrig-board-asks.md, 5: « lu à 07:42:15 »). */
  readAt: z.string().optional(),
  /** When this machine last read the board in full (ISO): « dernière lecture complète à 07:12 » while reads are partial. Absent: none yet,
   *  or an older daemon. */
  fullReadAt: z.string().optional(),
  partial: z.boolean().optional(), error: z.string().optional()
});

/** The delays « Livré » can keep a task for (docs/mockups/ledge-openrig-board-archive.md): 12 h, 1 day (the default), 3 days, 1 week. */
export const ARCHIVE_AFTER_MS = [43_200_000, 86_400_000, 259_200_000, 604_800_000] as const;
export const DEFAULT_ARCHIVE_AFTER_MS = 86_400_000;
/** Sets the machine's delay, one of `ARCHIVE_AFTER_MS` (another is refused, `invalid`). The board is then pushed again to every front. */
export const OpenRigArchiveAfterSchema = z.object({ type: z.literal('openrig.archiveAfter'), requestId: ReqIdSchema, machineId: z.string().optional(), ms: z.number().int() });
export const OpenRigArchiveAfterSetSchema = z.object({
  type: z.literal('openrig.archiveAfterSet'), requestId: z.string(), machineId: z.string().optional(), ok: z.boolean(),
  /** The machine's delay after the change (or as it stays, on a refusal). */ archiveAfterMs: z.number().int().positive().optional(),
  error: z.string().optional()
});
/** The archive: tasks that left « Livré » (ended before the delay), newest first, by pages. `before` is the previous page's `next`. */
export const ARCHIVE_PAGE = 50;
export const OpenRigArchiveSchema = z.object({
  type: z.literal('openrig.archive'), requestId: ReqIdSchema, machineId: z.string().optional(),
  before: z.string().max(400).optional(), limit: z.number().int().min(1).max(100).optional(),
  /** A row or a card's former id: the answer also says which card shows it (`shows`). */ showing: z.string().min(1).max(200).optional()
});
export const OpenRigArchivedSchema = z.object({
  type: z.literal('openrig.archived'), requestId: z.string(), machineId: z.string().optional(),
  /** Cards as « Livré » has them (`delivered`, `denied`, `canceled`); read with `parseBoardCards`. */ cards: z.array(z.unknown()),
  /** The missions these cards name, as the board lists its own. */ missions: z.array(z.object({ id: z.string(), title: z.string() })).optional(),
  /** How many tasks left « Livré » in all; with `partial`, at least that many. */ total: z.number().int().nonnegative().optional(),
  /** The cursor of the next page; absent on the last. */ next: z.string().optional(),
  /** The card that shows the row asked (`showing`), on the board or on any page of the archive. Absent when none does, and from an older daemon. */ shows: z.string().optional(),
  partial: z.boolean().optional(), error: z.string().optional()
});

export const OpenRigCardSchema = z.object({ type: z.literal('openrig.card'), requestId: ReqIdSchema, machineId: z.string().optional(), id: z.string().min(1) });
/** The longest title or line, and the longest whole text, a card's detail carries; longer ones are cut with an ellipsis. */
export const CARD_LINE_MAX = 300;
export const CARD_TEXT_MAX = 16_000;
/** One piece of a card's work (#217): a chain of handoffs is one task, and work a seat delegated is a task of its own. */
export const CardTaskSchema = z.object({
  /** The row a gesture on the task takes. */ id: z.string(), title: z.string().max(CARD_LINE_MAX), seat: z.string(),
  /** Where the board's own rules put it. */ state: z.enum(['mine', 'running', 'waiting', 'done', 'canceled']).catch('waiting'),
  /** Why, in the board's words. */ kind: BoardKindSchema.optional().catch(undefined),
  at: z.string(),
  /** What it waits on, its outcome, or its holder's last note. */ text: z.string().max(CARD_LINE_MAX).optional(),
  /** A task with no mission. */ loose: z.literal(true).optional()
});
export type CardTask = z.infer<typeof CardTaskSchema>;
/** A permission the person settled (#217), beside the words of their answer: what they gave, absent when it was neither « once » nor a
 *  refusal, and the action it was about, on a line of its own or several, cut to CARD_LINE_MAX. */
const SettledPermission = { permission: z.enum(['allowed', 'refused']).optional().catch(undefined), action: z.string().max(CARD_LINE_MAX).optional() };
/** What the person asked (#217): the mission's first request, the ones added later and the person's answers, each list oldest first. */
export const CardRequestSchema = z.object({
  at: z.string(), text: z.string().max(CARD_TEXT_MAX),
  followups: z.array(z.object({ at: z.string(), text: z.string().max(CARD_TEXT_MAX) })),
  answers: z.array(z.object({ at: z.string(), question: z.string().max(CARD_TEXT_MAX), text: z.string().max(CARD_TEXT_MAX), ...SettledPermission }))
});
export type CardRequest = z.infer<typeof CardRequestSchema>;
/** The longest text of a report, and how many reports, a card's detail carries. */
export const CARD_REPORT_MAX = 64_000;
export const CARD_REPORTS_MAX = 20;
/** What an agent reported to the person about the card's work (#217): a piece of news of OpenRig's queue, never a question. */
export const CardReportSchema = z.object({
  id: z.string(), at: z.string(), by: z.string(), title: z.string().max(CARD_LINE_MAX),
  /** The whole body, in Markdown. */ text: z.string().max(CARD_REPORT_MAX),
  /** The end of the text is missing. */ cut: z.literal(true).optional().catch(undefined),
  /** It came after the person last opened the card, before this opening: what `BoardCard.updates` counted. */ unseen: z.literal(true).optional().catch(undefined)
});
export type CardReport = z.infer<typeof CardReportSchema>;
/** A deliverable's state as the daemon knows it; `unverified` when nothing it holds says so. */
export const ProofStateSchema = z.enum(['open', 'merged', 'closed', 'passed', 'failed', 'unverified']);
export type ProofState = z.infer<typeof ProofStateSchema>;
export const OpenRigCardDetailSchema = z.object({
  type: z.literal('openrig.cardDetail'), requestId: z.string(), machineId: z.string().optional(), id: z.string(),
  thread: z.array(z.object({ at: z.string(), by: z.string(), text: z.string(), kind: z.enum(['note', 'ask', 'answer', 'handoff']).catch('note'), ...SettledPermission })),
  proofs: z.array(z.object({ kind: z.enum(['branch', 'pr', 'ci', 'review', 'evidence']).catch('evidence'), label: z.string(), ref: z.string(),
    state: ProofStateSchema.optional().catch(undefined) })),
  /** The rows of the card's work, `to` being who has each now. */
  history: z.array(z.object({ at: z.string(), from: z.string(), to: z.string(), state: z.string(), title: z.string().optional(),
    /** #217: only for a row given to another seat since (`rig queue fallback`): the moves its journal has, oldest first, with the reason someone typed… */
    moves: z.array(z.object({ at: z.string(), from: z.string(), to: z.string(), reason: z.string().optional() })).optional(),
    /** …and who it was first given to, absent when the journal does not say it. */ first: z.string().optional() })),
  /** #217: the tasks the person attached to this mission, and when: to it as it was, or as the one it was made from. */
  attached: z.array(z.object({ at: z.string(), title: z.string().max(CARD_LINE_MAX), as: z.enum(['existing', 'new']).catch('existing') })).optional(),
  /** #217: newest first. */ tasks: z.array(CardTaskSchema).optional(),
  /** #217: newest first. Absent from an older daemon, and when they could not be read. */ reports: z.array(CardReportSchema).optional(),
  /** #217: absent when the person made no request of the card's work. */ request: CardRequestSchema.optional(),
  /** The person's « Vu » on the card's news (`openrig.newsSeen`, or the phone's), read from OpenRig's journals: one entry per gesture, with
   *  the news it closed, oldest first. Absent from an older daemon and when there is none. */
  seen: z.array(z.object({ at: z.string(), ids: z.array(z.string()) })).optional(),
  /** The mockups the card's rows give as evidence (2A, first in Deliverables), in their order, then those their texts cite (no `ref`); their proofs stay in `proofs`. Absent when none. */
  mockups: z.array(MockupSchema).max(MOCKUPS_MAX).optional().catch(undefined),
  error: z.string().optional()
});

/** The person saw the news a card's panel shows: each is answered « Vu » in OpenRig (closed done, no follow-on, as the person), as
 *  the phone's « Vu ». Only news rows of that card to the person are; any other id is refused. */
export const OpenRigNewsSeenSchema = z.object({
  type: z.literal('openrig.newsSeen'), requestId: ReqIdSchema, machineId: z.string().optional(), card: z.string().min(1).max(200),
  ids: z.array(z.string().min(1).max(200)).min(1).max(CARD_REPORTS_MAX)
});
/** `seen`: closed now; `already`: closed before (by anyone); `refused`: not news of that card, or OpenRig refused; `failed`: not known
 *  to be closed (unreachable, uncertain: sending again is safe). */
export const OpenRigNewsSeenDoneSchema = z.object({
  type: z.literal('openrig.newsSeenDone'), requestId: z.string(), machineId: z.string().optional(), card: z.string(), ok: z.boolean(),
  seen: z.array(z.string()), already: z.array(z.string()), refused: z.array(z.string()), failed: z.array(z.string()), error: z.string().optional()
});
/** The island's « Voir le résultat » or « Plus tard » on a delivered request's result (`OperatorResult`): never told again. */
export const OpenRigResultSeenSchema = z.object({ type: z.literal('openrig.resultSeen'), requestId: ReqIdSchema, machineId: z.string().optional(), card: z.string().min(1).max(200) });
export const OpenRigResultSeenDoneSchema = z.object({ type: z.literal('openrig.resultSeenDone'), requestId: z.string(), machineId: z.string().optional(), ok: z.boolean(), error: z.string().optional() });

/** The person's request, given to the coordinator, a mission or a seat. `id` is the front's, the same for a retry. */
export const OpenRigRequestSchema = z.object({
  type: z.literal('openrig.request'), requestId: ReqIdSchema, machineId: z.string().optional(),
  id: z.string().regex(/^[A-Za-z0-9-]{8,64}$/, 'not a request id'), text: z.string().trim().min(1).max(8000),
  project: z.string().optional(), branch: z.string().optional(), mission: z.string().nullable().optional(),
  target: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('coordinator') }),
    z.object({ kind: z.literal('mission'), id: z.string().min(1) }),
    z.object({ kind: z.literal('seat'), seat: z.string().regex(/^[^@\s]+@[^@\s]+$/, 'not a seat') })
  ]),
  doneWhen: z.string().max(2000).optional(), urgency: z.enum(['routine', 'urgent']), askBeforeTeam: z.boolean()
});
export const OpenRigRequestedSchema = z.object({
  type: z.literal('openrig.requested'), requestId: z.string(), machineId: z.string().optional(), ok: z.boolean(),
  qitemId: z.string().optional(), wake: z.string().optional(), error: z.string().optional()
});

export const OpenRigUnblockSchema = z.object({
  type: z.literal('openrig.unblock'), requestId: ReqIdSchema, machineId: z.string().optional(), qitemId: z.string().min(1),
  gesture: z.enum(['wake', 'reassign', 'resume', 'cancel']), to: z.string().optional(), reason: z.string().max(2000).optional(),
  /** #217: the one task of the card the gesture acts on; with it, `cancel` drops that row alone. Sent only to `daemon.openrigTasks`. */ row: z.string().min(1).optional(),
  /** The seat the person saw holding this very row (« Topologie »): refused (`row_moved`) once the row is closed or another's. Absent, a
   *  card's id stands for its last row. */ seat: z.string().optional()
});
export const OpenRigUnblockedSchema = z.object({
  type: z.literal('openrig.unblocked'), requestId: z.string(), machineId: z.string().optional(), ok: z.boolean(), error: z.string().optional()
});

/** A note on a card; « Répondre » to a question stays `openrig.answer`. */
export const OpenRigNoteSchema = z.object({
  type: z.literal('openrig.note'), requestId: ReqIdSchema, machineId: z.string().optional(), qitemId: z.string().min(1),
  mode: z.enum(['comment', 'say_now', 'relaunch']), text: z.string().trim().min(1).max(8000),
  /** The front's id of a relaunch, the same for a retry, so that it makes one row; without it, each relaunch is a new row.
   *  Never `id`, which the fleet reads as a session's. */ relaunchId: z.string().regex(/^[A-Za-z0-9-]{8,64}$/, 'not a request id').optional(),
  /** #217: the one task of the card the note is about. Sent only to `daemon.openrigTasks`. */ row: z.string().min(1).optional(),
  /** #217: the seat `say_now` speaks to, instead of the row's holder. Sent only to `daemon.openrigTasks`. */ to: z.string().optional()
});
export const OpenRigNotedSchema = z.object({
  type: z.literal('openrig.noted'), requestId: z.string(), machineId: z.string().optional(), ok: z.boolean(), qitemId: z.string().optional(), error: z.string().optional()
});

/** #217: files the open row of a task without a mission under one, for good: OpenRig's tags are only ever added. `mission` null opens a
 *  new mission named from the task. Sent only to `daemon.openrigTasks`. */
export const OpenRigAttachSchema = z.object({
  type: z.literal('openrig.attach'), requestId: ReqIdSchema, machineId: z.string().optional(), qitemId: z.string().min(1), mission: z.string().nullable()
});
/** `error`: `already` (the task has a mission), `not_found`, `invalid`, `refused`, `unreachable`, `openrig_stopped`, or `uncertain` (the tag may have been written; sending again is safe). */
export const OpenRigAttachedSchema = z.object({
  type: z.literal('openrig.attached'), requestId: z.string(), machineId: z.string().optional(), ok: z.boolean(), mission: z.string().optional(), error: z.string().optional()
});

/** Sets the gate up on this machine (`connect`), then restarts OpenRig's daemon (`restart`). */
export const OpenRigGateSetupSchema = z.object({
  type: z.literal('openrig.gate.setup'), requestId: ReqIdSchema, machineId: z.string().optional(), step: z.enum(['connect', 'restart'])
});
export const OpenRigGateSetupDoneSchema = z.object({
  type: z.literal('openrig.gate.setupDone'), requestId: z.string(), machineId: z.string().optional(), ok: z.boolean(),
  failed: z.enum(['env', 'binding', 'default', 'credential', 'restart']).optional().catch(undefined), error: z.string().optional()
});
/** 8B: moves the machine's default person to delivery class B (« Recevoir tout de suite »), the only target the person validated.
 *  `person` must be the gate's person and OpenRig's default; anything else is refused. The board is pushed again after. */
export const OpenRigPersonClassSchema = z.object({
  type: z.literal('openrig.personClass'), requestId: ReqIdSchema, machineId: z.string().optional(), person: z.string().min(1).max(100),
  deliveryClass: z.enum(['A', 'B', 'C', 'D'])
});
/** `error`: `invalid` (a target other than B), `not_default_person`, `not_installed`, `unreachable`, or `refused` (`message`: what `rig` said). */
export const OpenRigPersonClassSetSchema = z.object({
  type: z.literal('openrig.personClassSet'), requestId: z.string(), machineId: z.string().optional(), ok: z.boolean(),
  error: z.string().optional(), message: z.string().optional()
});
export type OpenRigBoard = z.infer<typeof OpenRigBoardSchema>;
export type OpenRigBoardChanged = z.infer<typeof OpenRigBoardChangedSchema>;
export type OpenRigCard = z.infer<typeof OpenRigCardSchema>;
export type OpenRigArchiveAfter = z.infer<typeof OpenRigArchiveAfterSchema>;
export type OpenRigArchiveAfterSet = z.infer<typeof OpenRigArchiveAfterSetSchema>;
export type OpenRigArchive = z.infer<typeof OpenRigArchiveSchema>;
export type OpenRigArchived = z.infer<typeof OpenRigArchivedSchema>;
export type OpenRigCardDetail = z.infer<typeof OpenRigCardDetailSchema>;
export type OpenRigNewsSeen = z.infer<typeof OpenRigNewsSeenSchema>;
export type OpenRigNewsSeenDone = z.infer<typeof OpenRigNewsSeenDoneSchema>;
export type OpenRigResultSeen = z.infer<typeof OpenRigResultSeenSchema>;
export type OpenRigResultSeenDone = z.infer<typeof OpenRigResultSeenDoneSchema>;
export type OpenRigRequest = z.infer<typeof OpenRigRequestSchema>;
export type OpenRigRequested = z.infer<typeof OpenRigRequestedSchema>;
export type OpenRigUnblock = z.infer<typeof OpenRigUnblockSchema>;
export type OpenRigUnblocked = z.infer<typeof OpenRigUnblockedSchema>;
export type OpenRigNote = z.infer<typeof OpenRigNoteSchema>;
export type OpenRigNoted = z.infer<typeof OpenRigNotedSchema>;
export type OpenRigAttach = z.infer<typeof OpenRigAttachSchema>;
export type OpenRigAttached = z.infer<typeof OpenRigAttachedSchema>;
export type OpenRigGateSetup = z.infer<typeof OpenRigGateSetupSchema>;
export type OpenRigGateSetupDone = z.infer<typeof OpenRigGateSetupDoneSchema>;
export type OpenRigPersonClass = z.infer<typeof OpenRigPersonClassSchema>;
export type OpenRigPersonClassSet = z.infer<typeof OpenRigPersonClassSetSchema>;
