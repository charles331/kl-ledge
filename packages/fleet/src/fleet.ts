import { openRigUpdateActs, joinPath, samePath, broadcastLabel, broadcastRecipient, BROADCAST_LABEL_MAX, BROADCAST_SESSIONS_MAX, ClientMessageSchema, MESSAGE_MAX, ContextPrefsSchema, isArchived, projectOf, IslandPrefsSchema, UsagePrefsSchema, type UsagePrefs, type UsageStateMessage, type OperatorNotice, type OperatorResult, type ForgeAction, type ForgeStateMessage, type PrDetail, type RefusalCode, LEDGE_GIVER, ProjectsSchema, type Task, type IslandPrefs, type MobileState, type Projects, type ClientMessage, type Machine, type Routine, type ServerMessage, type Session, type Tool, type ImageUpload, type BrowserLive, type BrowserHand, type BrowserDialog } from '@ledge/protocol';
import { createDaemonClient, type DaemonClient, type DaemonStatus } from './client';
import { LOCAL_MACHINE, loadMachines, machineUrl, parseMachines, probeMachine, qualify, shellCommand, splitId, terminalCommand, type BroadcastResult, type MachineConfig, type MobileError, type MachineState } from './machines';
import type { TokenSource } from './token';
import type { FleetFollowedSession, FleetForgeStatus, FleetPullRequest } from './forge';
import { applyRoutineChange, fleetRoutines, type RoutineAsk, type RoutineFailure } from './routines';
import { qualifyRemote, seenClones, unqualifyRemote, withFoundClones, withoutUrls } from '@ledge/protocol';
import type { RemoteProjects } from './machines';

type Snapshot = Extract<ServerMessage, { type: 'snapshot' }>;
type Peer = { config: MachineConfig; client: DaemonClient; status: DaemonStatus; fresh: boolean; snapshot: Snapshot | null; previews: Map<string, string[]>;
  /** Its sessions' browser (browser.live), the ones not `none`: sent again after each snapshot the fleet publishes. */
  browsers: Map<string, BrowserLive>;
  /** Who has the hand on a session's page (browser.hand, held only) and the page's open dialog (browser.dialog), as its daemon
   *  told this front: sent again after each snapshot the fleet publishes, like `browsers`. */
  hands: Map<string, BrowserHand>; dialogs: Map<string, BrowserDialog>; off: (() => void)[]; error?: string; restarting?: boolean };
const toWire = (list: MachineConfig[]): Machine[] => list.map(({ id, label, ssh, disabled }) => ({ id, label, ...(ssh ? { ssh } : {}), ...(disabled ? { disabled: true } : {}) }));
/** The commands tracked as a machine's operation in flight (`operations`, set in `send`): their answer, their refusal or the machine's drop ends it. */
const OPERATIONS: ReadonlySet<string> = new Set(['session.launch']);
/** How long a machine's answer to a broadcast is waited for; past it, that machine is a refusal (« pas de réponse »). When
 *  every machine asked was silent, the result's `reason` is BROADCAST_SILENT: sent, its outcome unknown (a resend with the same
 *  rid is answered once by each daemon). */
export const BROADCAST_TIMEOUT_MS = 8000;
export const BROADCAST_SILENT = 'silent';
/** A silent machine's refusal ends with it (`<machine> : pas de réponse`): the request may have gone, a resend keeps its rid. */
export const BROADCAST_NO_ANSWER = 'pas de réponse';
let broadcastSeq = 0;
type Refusal = { name: string; reason: string };
/** One broadcast in flight across machines: each asked machine with its own rid (`parts`, `partRid`) and its timer, until
 *  every one has answered, refused or timed out; then the merged result goes out under `rid`. */
type PendingBroadcast = { rid: string; waiting: Map<string, ReturnType<typeof setTimeout>>; parts: Map<string, string>; sent: { id: string; name: string }[]; refused: Refusal[]; reasons: string[]; silent: number; asked: number; empty?: string };
type BroadcastMessage = Extract<ClientMessage, { type: 'session.broadcast' }>;
/** The longest rid a `session.broadcast` takes (its schema). */
const RID_MAX = 100;
/** FNV-1a, 64 bits, as 16 hex characters: a long part rid made short, the same each time (so a resend is deduped). */
function fnv1a64(text: string): string {
  let h = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(text)) h = BigInt.asUintN(64, (h ^ BigInt(byte)) * 0x100000001b3n);
  return h.toString(16).padStart(16, '0');
}
/** A machine's part rid: `${rid}:${machine}`, or its hash when that is longer than the schema takes. Never cut. */
const partRid = (rid: string, machine: string) => { const r = `${rid}:${machine}`; return r.length > RID_MAX ? fnv1a64(r) : r; };
/** Why the protocol refuses a part, in words: what the daemon would have refused, said before anything is sent. */
function partRefusal(part: BroadcastMessage): { why: string; whole: boolean } | null {
  const r = ClientMessageSchema.safeParse(part);
  if (r.success) return null;
  const issue = r.error.issues[0]!;
  if (issue.path[0] === 'text') {
    const n = part.text.length;
    return { why: n > MESSAGE_MAX ? `message trop long (${n} caractères, ${MESSAGE_MAX} au plus)` : 'message vide', whole: true };
  }
  if (issue.path[0] === 'to' && issue.code === 'too_big') return { why: `plus de ${BROADCAST_SESSIONS_MAX} sessions à la fois`, whole: false };
  return { why: 'requête invalide', whole: issue.path[0] !== 'to' };
}

export interface FleetOptions {
  /** Storage key prefix: `ledge` (island) or `desktop` (spec §7). */
  prefix?: string;
  /** Keep the last snapshot of a fallen peer (local or remote) published, sessions flagged `offline` (spec §6). Off: today's behaviour. */
  keepStale?: boolean;
  /** Trust the local daemon's `machines` list once it sends one (spec §5.3). Off: localStorage only. */
  machinesFromDaemon?: boolean;
  /** The daemon token every connection and probe presents (Ledge Desktop, the notch). Absent: no token, today's behaviour. */
  token?: TokenSource;
  /** Issue #160: keep in the local daemon's projects the clones their origin files (withFoundClones), sending `projects.set` when
   *  the sessions of any machine teach something new. One front does it (Ledge Desktop); off: the projects are only read. */
  recordClones?: boolean;
}

/** The first folder, rule, placement or exclusion of `next` (a project state of `machine`, qualified) on another machine that
 *  `before` (what that machine last sent) did not hold already; null when none. */
function foreignTo(machine: string, next: Projects, before: Projects | null): { machine: string; path: string } | null {
  const key = (x: { machine: string }, rest: string) => `${x.machine}\u0000${rest}`;
  const held = new Set<string>();
  for (const p of before?.projects ?? []) { for (const r of p.repos) held.add(key(r, r.path)); for (const e of p.excluded ?? []) held.add(key(e, e.path)); }
  for (const r of before?.rules ?? []) held.add(key(r, r.path));
  for (const x of before?.sessions ?? []) held.add(key(x, x.session));
  const entries = [
    ...next.projects.flatMap(p => [...p.repos.map(r => ({ x: r, k: r.path })), ...(p.excluded ?? []).map(e => ({ x: e, k: e.path }))]),
    ...next.rules.map(r => ({ x: r, k: r.path })),
    ...(next.sessions ?? []).map(x => ({ x, k: x.session }))
  ];
  const stray = entries.find(({ x, k }) => x.machine !== machine && !held.has(key(x, k)));
  return stray ? { machine: stray.x.machine, path: stray.k } : null;
}

/** An app-owned connection per host. No command is broadcast; a missing owner fails closed. */
export function createFleetClient(config: MachineConfig[], makeClient = createDaemonClient, opts: FleetOptions = {}): DaemonClient {
  const prefix = opts.prefix ?? 'ledge';
  const MACHINES_KEY = `${prefix}.machines`;
  let configs = parseMachines(config), selected = configs[0]!.id, connected = false, configuring = false, state: MachineState[] = [];
  const peers = new Map<string, Peer>();
  /** The machines the fleet connects to: a disabled one stays in `configs` (Settings lists it) but has no peer and no state. */
  const active = (): MachineConfig[] => configs.filter(c => !c.disabled);
  const machineMessages = new Set<(machine: string, m: ServerMessage) => void>();
  const messages = new Set<(m: ServerMessage) => void>(), statuses = new Set<(s: DaemonStatus) => void>(), listeners = new Set<() => void>();
  const documents = new Map<string, string>();
  /** `repos.inspect` requestId -> the machine asked, so only its `repos.info` answers it. */
  const inspections = new Map<string, string>();
  /** `folder.list` / `folder.create` requestId -> the machine asked and the path (the parent of a creation), so only its `folder.listing` answers it
   *  (and a drop or a refusal answers « offline » or « not found »). `created`: where a creation lands, which an older daemon's untagged answer is matched by. */
  const listings = new Map<string, { machine: string; path: string; created?: string }>();
  /** `agents.install` requestId -> the agent, while the local daemon installs it: a drop answers it (its outcome unknown). */
  const agentInstalls = new Map<string, 'claude' | 'codex'>();
  /** `repos.scan` requestId -> the machine asked, so only its `repos.found` answers it (and a drop or a refusal answers « offline » or « outdated »). */
  const scans = new Map<string, string>();
  /** `attachment.put` / `attachment.get` requestId -> the machine asked, so only its answer is emitted (a drop answers « offline »). */
  const attachmentAsks = new Map<string, string>();
  /** The broadcasts in flight, by the rid the front gave, in the order sent (an `error`, which names no rid, settles a machine's oldest). */
  const broadcasts = new Map<string, PendingBroadcast>();
  /** `models.list` requestId -> the machine asked and the agent, so only its `models.listing` answers it (and a drop or a refusal answers « offline » or « outdated »). */
  const modelLists = new Map<string, { machine: string; tool: Tool }>();
  /** `session.commands` requestId -> the machine asked and the session's qualified id, so only its listing answers it (a drop or a refusal answers « offline » or « outdated »). */
  const commandLists = new Map<string, { machine: string; id: string }>();
  /** `mockups.list` requestId -> the machine asked and the session's qualified id, as `commandLists`. */
  const mockupLists = new Map<string, { machine: string; id: string }>();
  type RigKind = 'status' | 'act' | 'specs' | 'launch' | 'seats' | 'roles' | 'role' | 'roleFile' | 'roleDuplicate' | 'roleWrite' | 'asks' | 'answer' | 'goals' | 'goalSend' | 'goalReply' | 'missions' | 'row' | 'graph' | 'snapshots' | 'permissions' | 'queue' | 'ping'
    | 'board' | 'card' | 'newsSeen' | 'resultSeen' | 'personClass' | 'request' | 'unblock' | 'note' | 'attach' | 'gateSetup' | 'archive' | 'archiveAfter' | 'infra' | 'log' | 'specList' | 'specDetail' | 'specValidate' | 'specSearch' | 'specDuplicate' | 'specRemove' | 'seat' | 'seatRead' | 'map' | 'update' | 'updateAct';
  type RigAsk = { machine: string; kind: RigKind; cardId?: string; roleId?: string; path?: string; qitemId?: string; goalId?: string; replyId?: string; qitem?: string; rig?: string };
  const rigFailure = (a: RigAsk, requestId: string, machineId: string, error: 'offline' | 'outdated'): ServerMessage =>
    a.kind === 'ping' ? { type: 'pong', requestId, machineId, error }
    : a.kind === 'act' ? { type: 'openrig.done', requestId, machineId, ok: false, commands: [], error }
    : a.kind === 'specs' ? { type: 'openrig.specList', requestId, machineId, specs: [], error }
    : a.kind === 'launch' ? { type: 'openrig.launched', requestId, machineId, ok: false, plan: false, commands: [], error }
    : a.kind === 'seats' ? { type: 'openrig.reseated', requestId, machineId, ok: false, commands: [], added: [], removed: [], error }
    : a.kind === 'roles' ? { type: 'openrig.roleList', requestId, machineId, roles: [], error }
    : a.kind === 'role' ? { type: 'openrig.roleDetail', requestId, machineId, roleId: a.roleId ?? '', error }
    : a.kind === 'roleFile' ? { type: 'openrig.roleFileContent', requestId, machineId, roleId: a.roleId ?? '', path: a.path ?? '', error }
    : a.kind === 'roleDuplicate' ? { type: 'openrig.roleDuplicated', requestId, machineId, ok: false, error }
    : a.kind === 'roleWrite' ? { type: 'openrig.role.written', requestId, machineId, ok: false, error }
    : a.kind === 'asks' ? { type: 'openrig.asksChanged', requestId, machineId, asks: [], error }
    : a.kind === 'answer' ? { type: 'openrig.answered', requestId, machineId, qitemId: a.qitemId ?? '', ok: false, error }
    : a.kind === 'goals' ? { type: 'openrig.goalsChanged', requestId, machineId, goals: [], error }
    : a.kind === 'missions' ? { type: 'openrig.missionsChanged', requestId, machineId, openrig: 'unreachable', operator: null, missions: [], error }
    : a.kind === 'goalSend' ? { type: 'openrig.goal.sent', requestId, machineId, goalId: a.goalId ?? '', ok: false, error }
    : a.kind === 'goalReply' ? { type: 'openrig.goal.replied', requestId, machineId, goalId: a.goalId ?? '', replyId: a.replyId ?? '', ok: false, error }
    : a.kind === 'graph' ? { type: 'openrig.graphState', requestId, machineId, rig: a.rig ?? '', error }
    : a.kind === 'permissions' ? { type: 'openrig.permissionList', requestId, machineId, rig: a.rig ?? '', seats: [], error }
    : a.kind === 'queue' ? { type: 'openrig.queueState', requestId, machineId, rig: a.rig ?? '', rows: [], truncated: false, error }
    : a.kind === 'snapshots' ? { type: 'openrig.snapshotList', requestId, machineId, rig: a.rig ?? '', snapshots: [], error }
    : a.kind === 'row' ? { type: 'openrig.rowState', requestId, machineId, qitem: a.qitem ?? '', error }
    : a.kind === 'board' ? { type: 'openrig.boardChanged', requestId, machineId, openrig: 'unreachable', gate: { state: 'unreachable', isDefault: false, appAnswers: false }, missions: [], cards: [], error }
    : a.kind === 'card' ? { type: 'openrig.cardDetail', requestId, machineId, id: a.cardId ?? '', thread: [], proofs: [], history: [], error }
    : a.kind === 'newsSeen' ? { type: 'openrig.newsSeenDone', requestId, machineId, card: a.cardId ?? '', ok: false, seen: [], already: [], refused: [], failed: [], error }
    : a.kind === 'resultSeen' ? { type: 'openrig.resultSeenDone', requestId, machineId, ok: false, error }
    : a.kind === 'personClass' ? { type: 'openrig.personClassSet', requestId, machineId, ok: false, error }
    : a.kind === 'request' ? { type: 'openrig.requested', requestId, machineId, ok: false, error }
    : a.kind === 'unblock' ? { type: 'openrig.unblocked', requestId, machineId, ok: false, error }
    : a.kind === 'note' ? { type: 'openrig.noted', requestId, machineId, ok: false, error }
    : a.kind === 'attach' ? { type: 'openrig.attached', requestId, machineId, ok: false, error }
    : a.kind === 'gateSetup' ? { type: 'openrig.gate.setupDone', requestId, machineId, ok: false, error }
    : a.kind === 'archive' ? { type: 'openrig.archived', requestId, machineId, cards: [], error }
    : a.kind === 'archiveAfter' ? { type: 'openrig.archiveAfterSet', requestId, machineId, ok: false, error }
    : a.kind === 'infra' ? { type: 'openrig.infraState', requestId, machineId, error }
    : a.kind === 'log' ? { type: 'openrig.logText', requestId, machineId, error }
    : a.kind === 'specList' ? { type: 'openrig.specListed', requestId, machineId, error }
    : a.kind === 'specDetail' ? { type: 'openrig.specDetailed', requestId, machineId, error }
    : a.kind === 'specValidate' ? { type: 'openrig.specValidated', requestId, machineId, error }
    : a.kind === 'specSearch' ? { type: 'openrig.specSearched', requestId, machineId, ok: false, error }
    : a.kind === 'specDuplicate' ? { type: 'openrig.specDuplicated', requestId, machineId, ok: false, error }
    : a.kind === 'specRemove' ? { type: 'openrig.specRemoved', requestId, machineId, ok: false, error }
    : a.kind === 'update' || a.kind === 'updateAct' ? { type: 'openrig.updateState', requestId, machineId, error }
    : a.kind === 'seat' || a.kind === 'seatRead' ? { type: 'openrig.seatAnswer', requestId, machineId, error }
    : a.kind === 'map' ? { type: 'openrig.mapState', requestId, machineId, error }
    : { type: 'openrig.state', requestId, machineId, error };
  /** The OpenRig writes whose end is told `uncertain` when their machine drops after they were sent (a refusal before sending stays `offline`). */
  const SENT_WRITES: ReadonlySet<RigKind> = new Set(['answer', 'goalSend', 'goalReply', 'roleDuplicate', 'roleWrite', 'request', 'unblock', 'note', 'attach', 'gateSetup', 'personClass', 'archiveAfter', 'specSearch', 'specDuplicate', 'specRemove', 'seat', 'updateAct']);
  /** #162: the Missions board's messages, all behind `daemon.openrigBoard`. */
  const BOARD_KINDS: readonly RigKind[] = ['board', 'card', 'request', 'unblock', 'note', 'attach', 'gateSetup'];
  /** The board's archive and its delay, behind `daemon.openrigArchive`. */
  const ARCHIVE_KINDS: readonly RigKind[] = ['archive', 'archiveAfter'];
  /** #164: the infrastructure read and the log, behind `daemon.openrigInfra`. */
  const INFRA_KINDS: readonly RigKind[] = ['infra', 'log'];
  /** #164: the specs by file and the search setting, behind `daemon.openrigSpecs`. */
  const SPEC_KINDS: readonly RigKind[] = ['specList', 'specDetail', 'specValidate', 'specSearch', 'specDuplicate', 'specRemove'];
  /** OpenRig's update and backups (what is read, what changes something), behind `daemon.openrigUpdate`. */
  const UPDATE_KINDS: readonly RigKind[] = ['update', 'updateAct'];
  /** #164: what a person does to one agent's seat, behind `daemon.openrigSeats`; `seatRead` changes nothing there. */
  const SEAT_KINDS: readonly RigKind[] = ['seat', 'seatRead'];
  const rigUncertain = (a: RigAsk, requestId: string, machineId: string): ServerMessage =>
    a.kind === 'answer' ? { type: 'openrig.answered', requestId, machineId, qitemId: a.qitemId ?? '', ok: false, error: 'uncertain', message: 'the machine dropped before the answer came back' }
    : a.kind === 'roleDuplicate' ? { type: 'openrig.roleDuplicated', requestId, machineId, ok: false, error: 'uncertain' }
    : a.kind === 'roleWrite' ? { type: 'openrig.role.written', requestId, machineId, ok: false, error: 'uncertain' }
    : a.kind === 'request' ? { type: 'openrig.requested', requestId, machineId, ok: false, error: 'uncertain' }
    : a.kind === 'unblock' ? { type: 'openrig.unblocked', requestId, machineId, ok: false, error: 'uncertain' }
    : a.kind === 'note' ? { type: 'openrig.noted', requestId, machineId, ok: false, error: 'uncertain' }
    : a.kind === 'attach' ? { type: 'openrig.attached', requestId, machineId, ok: false, error: 'uncertain' }
    : a.kind === 'gateSetup' ? { type: 'openrig.gate.setupDone', requestId, machineId, ok: false, error: 'uncertain' }
    : a.kind === 'personClass' ? { type: 'openrig.personClassSet', requestId, machineId, ok: false, error: 'uncertain' }
    : a.kind === 'archiveAfter' ? { type: 'openrig.archiveAfterSet', requestId, machineId, ok: false, error: 'uncertain' }
    : a.kind === 'specSearch' ? { type: 'openrig.specSearched', requestId, machineId, ok: false, error: 'uncertain' }
    : a.kind === 'specDuplicate' ? { type: 'openrig.specDuplicated', requestId, machineId, ok: false, error: 'uncertain' }
    : a.kind === 'specRemove' ? { type: 'openrig.specRemoved', requestId, machineId, ok: false, error: 'uncertain' }
    : a.kind === 'updateAct' ? { type: 'openrig.updateState', requestId, machineId, error: 'uncertain' }
    : a.kind === 'seat' ? { type: 'openrig.seatAnswer', requestId, machineId, error: 'uncertain' }
    : a.kind === 'goalSend' ? { type: 'openrig.goal.sent', requestId, machineId, goalId: a.goalId ?? '', ok: false, error: 'uncertain', message: 'the machine dropped before the answer came back' }
    : { type: 'openrig.goal.replied', requestId, machineId, goalId: a.goalId ?? '', replyId: a.replyId ?? '', ok: false, error: 'uncertain', message: 'the machine dropped before the answer came back' };
  /** `openrig.status` / `openrig.act` requestId -> the machine asked, so only its answer is emitted (a drop or a refusal answers « offline » or « outdated »). */
  const rigAsks = new Map<string, RigAsk>();
  /** Each pending OpenRig ask of `machine` (of `kinds` only, when given) is answered with `error`: 'offline' when it dropped,
   *  'outdated' when its daemon does not know OpenRig, or its roles. */
  const answerFailedRigs = (machine: string, error: 'offline' | 'outdated', kinds?: readonly RigKind[]) => {
    for (const [requestId, a] of rigAsks) if (a.machine === machine && (!kinds || kinds.includes(a.kind))) {
      rigAsks.delete(requestId);
      // A write already handed to the machine (a goal, a word to Max, an answer) that drops before its end may have been done there:
      // `uncertain`, never `offline`, which says nothing left (sending it again with the same id is safe).
      emit(error === 'offline' && SENT_WRITES.has(a.kind) ? rigUncertain(a, requestId, machine) : rigFailure(a, requestId, machine, error));
    }
  };
  const operations = new Map<string, string>();
  /** A machine's close in flight: its raw qid, the rows asked for and each row's `error` at the send (a refusal is a new one, not the old). */
  const endOperation = (machine: string) => operations.delete(machine);
  /** The paths of a pending inspection, to answer « not found » for each if its machine drops. */
  const unfound = new Map<string, { path: string; exists: false; branch: null }[]>();
  /** Each pending inspection of `machine` is answered « not found » for every path (the machine dropped, or does not know repos.inspect). */
  const answerUnfoundInspections = (machine: string) => {
    for (const [requestId, owner] of inspections) if (owner === machine) { inspections.delete(requestId); const repos = unfound.get(requestId) ?? []; unfound.delete(requestId); emit({ type: 'repos.info', requestId, repos }); }
  };
  /** Each pending listing of `machine` is answered with `error` (offline when it dropped, the daemon's text or « not found » when it refused). */
  const answerUnfoundListings = (machine: string, error: string) => {
    for (const [requestId, l] of listings) if (l.machine === machine) { listings.delete(requestId); emit({ type: 'folder.listing', requestId, path: l.path, parent: null, entries: [], error }); }
  };
  /** Each pending scan of `machine` is answered empty with `error`: 'offline' when it dropped, 'outdated' when its daemon does not know repos.scan. */
  const answerFailedScans = (machine: string, error: 'offline' | 'outdated') => {
    for (const [requestId, owner] of scans) if (owner === machine) { scans.delete(requestId); emit({ type: 'repos.found', requestId, repos: [], truncated: false, error }); }
  };
  /** Each pending models.list of `machine` is answered empty with `error` (#58): 'offline' when it dropped, 'outdated' when its daemon does not know models.list. */
  const answerFailedModels = (machine: string, error: 'offline' | 'outdated') => {
    for (const [requestId, l] of modelLists) if (l.machine === machine) { modelLists.delete(requestId); emit({ type: 'models.listing', requestId, tool: l.tool, models: [], error }); }
  };
  /** Each pending session.commands of `machine` is answered empty with `error`: 'offline' when it dropped, 'outdated' when its daemon does not know session.commands. */
  const answerFailedCommands = (machine: string, error: 'offline' | 'outdated') => {
    for (const [requestId, l] of commandLists) if (l.machine === machine) { commandLists.delete(requestId); emit({ type: 'session.commands.listing', requestId, id: l.id, commands: [], error }); }
  };
  /** Each pending mockups.list of `machine` is answered empty with `error`, as `answerFailedCommands`. */
  const answerFailedMockups = (machine: string, error: 'offline' | 'outdated') => {
    for (const [requestId, l] of mockupLists) if (l.machine === machine) { mockupLists.delete(requestId); emit({ type: 'mockups.listing', requestId, id: l.id, items: [], more: 0, error }); }
  };
  let source: 'daemon' | 'local' = 'local';
  /** The local daemon's projects (build spec §5); the last ones stay while it is down. */
  let projects: Projects | null = null;
  /** The repositories recordClones last sent, and the projects it sent them against: it speaks again when the sessions change, or
   *  when new projects still miss what they show (an edit elsewhere dropped a found clone). */
  let clonesSent = '';
  let clonesSentFor: Projects | null = null;
  /** Projects of other machines (#160 follow-up, option A), by machine: the last ones each sent, qualified (kept while it is down,
   *  so that they come back at their place); `waiting` from its snapshot to its next message, which is `projects` (after `machines`)
   *  from a daemon that knows them; `outdated` when it was something else. */
  const remoteSeen = new Map<string, { projects: Projects | null; waiting: boolean; outdated: boolean }>();
  /** #185: the daemon's revision of each projects object this fleet handed out (projects(), remoteProjects()), for `base`. */
  const revs = new WeakMap<Projects, string>();
  const base = (from: Projects | null | undefined): { base?: string } => { const rev = from ? revs.get(from) : undefined; return rev ? { base: rev } : {}; };
  let remoteView: ReadonlyMap<string, RemoteProjects> = new Map();
  /** remoteView again from remoteSeen and who is connected; the same Map when nothing changed (useSyncExternalStore). */
  function viewRemote(): boolean {
    const next = new Map<string, RemoteProjects>();
    for (const [machine, r] of remoteSeen) {
      if (!peers.has(machine)) continue;
      const p = peers.get(machine);
      const status = !available(p) ? 'offline' : r.outdated ? 'outdated' : r.projects ? 'online' : 'unknown';
      // Through this PC's daemon, a machine's projects are dropped by a daemon from before #185, however recent that machine's Ledge.
      const local = status === 'outdated' && !!p?.config.ssh && peers.get('local')?.snapshot?.daemon?.sshProjects !== true;
      next.set(machine, { status, projects: r.projects, ...(local ? { outdated: 'local' as const } : {}) });
    }
    const same = next.size === remoteView.size && [...next].every(([k, v]) => remoteView.get(k)?.status === v.status && remoteView.get(k)?.projects === v.projects && remoteView.get(k)?.outdated === v.outdated);
    if (same) return false;
    remoteView = next;
    return true;
  }
  /** What a message of another machine says of its projects. */
  function noteRemote(machine: string, m: ServerMessage) {
    const r = remoteSeen.get(machine) ?? { projects: null, waiting: false, outdated: false };
    remoteSeen.set(machine, r);
    if (m.type === 'snapshot') { r.waiting = true; return; }
    if (m.type === 'projects') { r.projects = qualifyRemote(machine, m.projects); if (m.rev) revs.set(r.projects, m.rev); r.waiting = false; r.outdated = false; }
    else if (m.type === 'machines' || !r.waiting) return;
    // Its daemon sent something else first: it does not know projects (« Ledge trop ancien »).
    else { r.waiting = false; r.outdated = true; r.projects = null; }
    if (viewRemote()) listeners.forEach(fn => fn());
  }
  /** The local daemon's island settings: undefined until it sends them, null while none was set. */
  let island: IslandPrefs | null | undefined;
  /** The local daemon's context threshold: undefined until it sends it. */
  let contextNear: number | undefined;
  /** Each machine's last `usage.state` (harness limits, alerts, threshold), by machine id; a machine that goes away takes its own. */
  let usage: ReadonlyMap<string, UsageStateMessage> = new Map();
  /** Each machine's last `operator.state` notices, by machine id; a machine that goes away takes its own. */
  let operatorNotices: ReadonlyMap<string, OperatorNotice[]> = new Map();
  /** Each machine's last `operator.state` results (suivi des demandes 3A: a request delivered, said once), by machine id; a daemon
   *  that sends none has none. A machine that goes away takes its own. */
  let operatorResults: ReadonlyMap<string, OperatorResult[]> = new Map();
  /** Each machine's last `forge.state` (lot 8a), sessions qualified; a machine that falls takes its own out. */
  let forgeStates: ReadonlyMap<string, ForgeStateMessage> = new Map();
  const forgeListeners = new Set<() => void>();
  type ForgeFailure = { code: RefusalCode | 'offline' | 'outdated'; message: string };
  /** `forge.detail` / `forge.act` requestId -> the machine asked; `settle` when `prDetail` / `prAct` waits on it. */
  const forgeAsks = new Map<string, { machine: string; kind: 'detail' | 'act'; settle?: (ok: boolean, value: unknown) => void }>();
  let forgeSeq = 0;
  /** Each machine's routines (spec 2026-11-23), as its daemon last listed them: kept while it is down (the list « du dernier
   *  relevé »), taken out when the machine is removed. */
  let routineLists: ReadonlyMap<string, readonly Routine[]> = new Map();
  const routineListeners = new Set<() => void>();
  /** `routine.cmd` rid -> the machine asked and the promise `routineCmd` waits on. */
  const routineAsks = new Map<string, { machine: string; settle(ok: boolean, value: unknown): void }>();
  let routineSeq = 0;
  const routinesChanged = () => { routineListeners.forEach(fn => fn()); listeners.forEach(fn => fn()); };
  const setRoutines = (machine: string, list: readonly Routine[] | null) => {
    const next = new Map(routineLists);
    if (list) next.set(machine, list); else if (!next.delete(machine)) return;
    routineLists = next; routinesChanged();
  };
  /** Each pending `routine.cmd` of `machine` fails with `code`: offline when it fell, outdated when its daemon does not know
   *  routines, invalid when it knows them and refused a message's content (`reason`, its words). */
  const answerFailedRoutines = (machine: string, code: 'offline' | 'outdated' | 'invalid', reason?: string) => {
    const message = code === 'offline' ? 'hors ligne' : code === 'outdated' ? 'version trop ancienne' : reason || 'message invalide';
    for (const [rid, a] of routineAsks) if (a.machine === machine) { routineAsks.delete(rid); a.settle(false, { code, message } satisfies RoutineFailure); }
  };
  const forgeChanged = () => { forgeListeners.forEach(fn => fn()); listeners.forEach(fn => fn()); };
  const dropForge = (machine: string) => { if (forgeStates.has(machine)) { const next = new Map(forgeStates); next.delete(machine); forgeStates = next; forgeChanged(); } };
  /** Each pending request of `machine` is answered `ok: false` with `code` (offline when it fell, outdated when its daemon does not know forge.*). */
  const answerFailedForge = (machine: string, code: 'offline' | 'outdated') => {
    const message = code === 'offline' ? 'hors ligne' : 'version trop ancienne';
    for (const [requestId, a] of forgeAsks) if (a.machine === machine) {
      forgeAsks.delete(requestId);
      if (a.settle) a.settle(false, { code, message } satisfies ForgeFailure);
      else emit(a.kind === 'detail' ? { type: 'forge.detail.reply', requestId, ok: false, message } : { type: 'forge.act.reply', requestId, ok: false, message });
    }
  };
  const qualifyPrs = (machine: string, m: ForgeStateMessage): ForgeStateMessage => ({ ...m, machineId: machine, prs: m.prs.map(p => ({ ...p, sessions: p.sessions.map(id => qualify(machine, id)) })),
    ...(m.followed ? { followed: m.followed.map(f => ({ ...f, session: qualify(machine, f.session) })) } : {}) });
  /** What a machine missed while it was away: the threshold set and the « Compris » given then, sent once it speaks again. */
  // Kept across the front's restarts (review of 975e508b): a threshold a machine has not received yet, by machine; and every
  // « Compris » given (an alert's id carries its window's reset, so an id never comes back after it): any machine that shows
  // one of them is told, an absent one when it comes back, one that raises it later when it does.
  const USAGE_KEY = `${prefix}.usage.owed`;
  /** A threshold owed to a machine: the value, when it was set, and what the machine had then (null: never heard from it).
   *  On its return a machine whose threshold is no longer `was` was set elsewhere since: the newer wins, this one is dropped. */
  type Owed = { prefs: UsagePrefs; at: number; was: number | null };
  const OWED_MAX_MS = 24 * 3600_000;
  const owedPrefs = new Map<string, Owed>();
  const acked: string[] = [];
  try {
    const saved = JSON.parse(localStorage.getItem(USAGE_KEY) ?? 'null') as { prefs?: Record<string, Owed>; acked?: string[] } | null;
    for (const [m, x] of Object.entries(saved?.prefs ?? {})) {
      const ok = UsagePrefsSchema.safeParse(x?.prefs);
      if (ok.success && typeof x.at === 'number') owedPrefs.set(m, { prefs: ok.data, at: x.at, was: typeof x.was === 'number' ? x.was : null });
    }
    for (const id of saved?.acked ?? []) if (typeof id === 'string') acked.push(id);
  } catch { /* none kept */ }
  const ACKED_MAX = 200;
  const keepOwed = () => { try { localStorage.setItem(USAGE_KEY, JSON.stringify({ prefs: Object.fromEntries(owedPrefs), acked })); } catch { /* memory still holds it */ } };
  /** The « Compris » already sent to a machine this run, so a state that crosses it is not answered twice. */
  const ackSent = new Set<string>();
  /** The local daemon's mobile access state: undefined until it sends it. */
  let mobile: MobileState | undefined;
  /** The local daemon's last refused mobile.* command: cleared by the next command and by every mobile broadcast. */
  let mobileError: MobileError | undefined;
  /** The local sessions a phone types into, qualified, by the device's label: a new map on each change. */
  let holders: ReadonlyMap<string, string> = new Map();
  /** The tasks known to the local daemon, by id, sessions qualified. */
  let tasks = new Map<string, Task>(); let taskList: Task[] = [];
  /** The `task.cmd list` this fleet sent after a local snapshot: their answers fill `tasks`. */
  const taskLists = new Set<string>(); let listSeq = 0;
  const local = (id: string) => (id === LEDGE_GIVER ? id : qualify('local', id));
  const taskOut = (t: Task): Task => ({ ...t, giver: local(t.giver), owner: local(t.owner),
    log: t.log.map(e => ({ ...e, ...(e.from ? { from: local(e.from) } : {}), ...(e.to ? { to: local(e.to) } : {}) })) });
  const putTasks = (list: Task[]) => { for (const t of list) tasks.set(t.id, taskOut(t)); taskList = [...tasks.values()].sort((a, b) => a.at.localeCompare(b.at)); listeners.forEach(fn => fn()); };
  /** Ledge's own tasks, asked again at each local snapshot (an `all` list: the ones closed this week too); a daemon before
   *  0.17.0 does not know them. */
  const knowsTasks = (version: string | undefined) => { const [major = 0, minor = 0] = (version ?? '').split('.').map(Number); return major > 0 || minor >= 17; };
  const askTasks = (p: Peer) => { if (!knowsTasks(p.snapshot?.daemon?.version)) return; const rid = `fleet-tasks-${++listSeq}`; taskLists.add(rid); p.client.send({ type: 'task.cmd', rid, by: LEDGE_GIVER, op: 'list', all: true }); };
  let lastStatus: DaemonStatus = 'connecting';
  const emit = (m: ServerMessage) => messages.forEach(fn => fn(m));
  const available = (p: Peer | undefined): boolean => !!p && p.status === 'open' && p.fresh && !!p.snapshot;
  const status = (): DaemonStatus => [...peers.values()].some(available) ? 'open' : [...peers.values()].some(p => p.status === 'connecting') ? 'connecting' : 'unreachable';
  /** keepStale: a fallen peer, the local one included, keeps its last snapshot, flagged offline (spec §6). */
  const stale = (p: Peer | undefined): boolean => !!opts.keepStale && !!p && !available(p) && !!p.snapshot;
  const session = (p: Peer, s: Session): Session => ({ ...s, id: qualify(p.config.id, s.id), machineId: p.config.id, machineName: p.config.label, ...(stale(p) ? { offline: true } : {}),
    // A relief and the one it relieves are on the same machine (context handover spec §3.3).
    ...(s.handover?.to ? { handover: { ...s.handover, to: qualify(p.config.id, s.handover.to) } } : {}),
    ...(s.relieves ? { relieves: { ...s.relieves, id: qualify(p.config.id, s.relieves.id) } } : {}) });
  /** What the overlay shows of a peer: its live sessions, its frozen ones, or none. */
  const shows = (p: Peer): 'live' | 'stale' | 'none' => (available(p) ? 'live' : stale(p) ? 'stale' : 'none');
  const stateSessions = (p: Peer): Session[] => (stale(p) ? p.snapshot!.sessions.map(s => ({ ...s, offline: true })) : p.snapshot?.sessions ?? []).filter(s => !isArchived(s));
  /** The fleet's own inventory and status follow every change. Only `publish` tells the overlay the whole picture again:
   *  a (re)connection, a host joining or leaving, another host selected. A session's own update is relayed as itself
   *  (see `receive`): to the overlay a snapshot is a reconnection, which empties the threads and rebuilds the open view. */
  function refresh() {
    // Mid-`apply` a closing client may speak (« connecting », at once) while `configs` and the peers disagree: the final
    // `publish` tells it all.
    if (configuring) return;
    state = active().map(c => { const p = peers.get(c.id)!; return { ...c, status: p.status, ready: available(p), recents: p.snapshot?.recents ?? [], sessions: stateSessions(p), launcher: p.snapshot?.launcher ?? null, version: p.snapshot?.daemon?.version, daemon: p.snapshot?.daemon, error: p.error }; });
    const next = status(); if (next !== lastStatus) { lastStatus = next; statuses.forEach(fn => fn(next)); }
    viewRemote();
    listeners.forEach(fn => fn());
    recordClones();
  }
  /** Issue #160: the repositories the sessions of every machine shown point at, sent to the local daemon, which merges them into
   *  its projects as they are (`projects.clones`): never a whole set, which could undo an edit on its way. Only to a daemon that
   *  says `clones`, and only when they changed. */
  function recordClones() {
    if (!opts.recordClones || projects === null) return;
    const local = peers.get('local');
    if (!local || local.client.status() !== 'open' || !local.snapshot?.daemon?.clones) return;
    const clones = seenClones([...peers.values()].filter(p => available(p) || stale(p)).flatMap(p => p.snapshot!.sessions.filter(s => !isArchived(s))
      .map(s => ({ machineId: p.config.id, ...(s.repoId ? { repoId: s.repoId } : {}), ...(s.repoPath ? { repoPath: s.repoPath } : {}) }))));
    // Nothing the projects do not know already: no message.
    if (withFoundClones(projects, clones) === projects) return;
    const key = JSON.stringify(clones);
    if (key === clonesSent && projects === clonesSentFor) return;
    clonesSent = key; clonesSentFor = projects;
    local.client.send({ type: 'projects.clones', clones });
  }
  function publish() {
    if (configuring) return;
    state = active().map(c => { const p = peers.get(c.id)!; return { ...c, status: p.status, ready: available(p), recents: p.snapshot?.recents ?? [], sessions: stateSessions(p), launcher: p.snapshot?.launcher ?? null, version: p.snapshot?.daemon?.version, daemon: p.snapshot?.daemon, error: p.error }; });
    const primary = peers.get('local')?.snapshot;
    emit({ type: 'snapshot', sessions: [...peers.values()].filter(p => available(p) || stale(p)).flatMap(p => p.snapshot!.sessions.map(s => session(p, s))), recents: available(peers.get(selected)) ? peers.get(selected)!.snapshot!.recents : [], launcher: primary?.launcher, daemon: primary?.daemon });
    for (const p of peers.values()) if (available(p) || stale(p)) for (const [id, lines] of p.previews) emit({ type: 'session.preview', id: qualify(p.config.id, id), lines });
    for (const p of peers.values()) if (available(p)) for (const b of p.browsers.values()) emit({ ...b, id: qualify(p.config.id, b.id) });
    for (const p of peers.values()) if (available(p)) { for (const h of p.hands.values()) emit({ ...h, id: qualify(p.config.id, h.id) }); for (const d of p.dialogs.values()) emit({ ...d, id: qualify(p.config.id, d.id) }); }
    const next = status(); if (next !== lastStatus) { lastStatus = next; statuses.forEach(fn => fn(next)); }
    listeners.forEach(fn => fn());
    recordClones();
  }
  /** Applies a confirmed list to the peers: no storage write, nothing for the overlay until `publish`. */
  function apply(next: MachineConfig[]) {
    configuring = true;
    const before = [...peers.values()].map(p => ({ p, label: p.config.label })), selectedBefore = selected;
    for (const [id, p] of peers) if (!next.some(c => !c.disabled && c.id === id && c.url === p.config.url && c.ssh === p.config.ssh)) { p.client.close(); p.off.forEach(off => off()); peers.delete(id); answerFailedForge(id, 'offline'); dropForge(id); answerFailedRoutines(id, 'offline'); setRoutines(id, null); if (usage.has(id)) { const next = new Map(usage); next.delete(id); usage = next; } if (operatorNotices.has(id)) { const next = new Map(operatorNotices); next.delete(id); operatorNotices = next; } if (operatorResults.has(id)) { const next = new Map(operatorResults); next.delete(id); operatorResults = next; } if (owedPrefs.delete(id)) keepOwed(); }
    configs = next;
    for (const id of [...remoteSeen.keys()]) if (!next.some(c => !c.disabled && c.id === id)) remoteSeen.delete(id);
    for (const c of active()) { const p = peers.get(c.id); if (p) p.config = c; else add(c); }
    if (!peers.has(selected)) selected = 'local';
    configuring = false;
    // The same hosts (the daemon sends its list after every snapshot): no new snapshot, which the overlay would take for another
    // reconnection and ask every thread again.
    // A host renamed is a new snapshot too: a session's machineName travels only in it.
    const same = peers.size === before.length && before.every(({ p, label }) => peers.get(p.config.id) === p && p.config.label === label);
    if (same && selected === selectedBefore) refresh(); else publish();
  }
  function receive(p: Peer, m: ServerMessage) {
    const machine = p.config.id;
    if (machine !== 'local') noteRemote(machine, m);
    // The daemon's machine list is consumed here, never relayed; from anyone else (or with the option off) it is ignored.
    if (m.type === 'machines') {
      if (machine !== 'local' || !opts.machinesFromDaemon) return;
      let next: MachineConfig[]; try { next = parseMachines(m.machines); } catch { return; }
      const mine = next.length === 1 ? loadMachines(prefix) : [];
      source = 'daemon';
      // First front connected wins: only a daemon list reduced to `local` takes the richer local one. Nothing is applied and the
      // stored list is kept until the daemon broadcasts the confirmed list, so peers and bindings stay put and a failed write is retried on reconnect.
      if (next.length === 1 && mine.length > 1) { p.client.send({ type: 'machines.set', machines: toWire(mine) }); return; }
      try { localStorage.removeItem(MACHINES_KEY); } catch { /* ignore */ }
      apply(next);
      return;
    }
    // The local daemon's projects are consumed here, never relayed; another machine's were noted by noteRemote.
    if (m.type === 'projects') {
      if (machine !== 'local') return;
      projects = m.projects; if (m.rev) revs.set(projects, m.rev); listeners.forEach(fn => fn());
      recordClones();
      return;
    }
    // So is the context threshold (context handover spec §3.2).
    if (m.type === 'context.prefs') {
      if (machine !== 'local') return;
      contextNear = m.prefs.near; listeners.forEach(fn => fn());
      return;
    }
    // So are the island's settings: one copy per host, set from Desktop and applied by the island.
    if (m.type === 'island') {
      if (machine !== 'local') return;
      island = m.prefs; listeners.forEach(fn => fn());
      return;
    }
    // Tasks are the local daemon's: a remote machine's are ignored.
    if (m.type === 'task.updated') { if (machine === 'local') putTasks([m.task]); return; }
    if (m.type === 'task.result' && taskLists.has(m.rid)) { taskLists.delete(m.rid); if (machine === 'local' && m.tasks) putTasks(m.tasks); return; }
    // Mobile access is the local daemon's alone (its relay session and approved devices): a remote machine's is ignored.
    if (m.type === 'terminal.holders') {
      if (machine !== 'local') return;
      holders = new Map(m.holds.map(h => [qualify('local', h.id), h.device]));
      listeners.forEach(fn => fn());
      return;
    }
    if (m.type === 'mobile') {
      if (machine !== 'local') return;
      mobile = m.state; mobileError = undefined; listeners.forEach(fn => fn());
      return;
    }
    machineMessages.forEach(fn => fn(machine, m));
    // A daemon restarting for an update closes its SSH bridge: that error is the restart, not a failure to show.
    if (m.type === 'update.progress') p.restarting = m.step === 'restarting';
    if (m.type === 'update.failed') p.restarting = false;
    if (m.type === 'snapshot') {
      if (p.config.ssh && m.sshAlias !== p.config.ssh) { p.error = 'Update the local Ledge daemon: SSH transport is unavailable'; p.client.close(); publish(); return; }
      p.snapshot = m; p.fresh = true; p.error = undefined; p.restarting = false; p.previews.clear(); p.browsers.clear(); p.hands.clear(); p.dialogs.clear(); publish();
      if (machine === 'local') askTasks(p);
      // Its routines, asked again at each snapshot (a reconnection), from a daemon that announces them only.
      if (m.daemon?.routines) p.client.send({ type: 'routine.list', rid: `routines-${++routineSeq}` });
      return;
    }
    // A session's traffic is relayed as it came, qualified; a peer without a snapshot yet has nothing to relay against.
    if (m.type === 'session.updated') { if (p.snapshot) p.snapshot = { ...p.snapshot, sessions: [...p.snapshot.sessions.filter(s => s.id !== m.session.id), m.session] }; if (available(p)) emit({ type: 'session.updated', session: session(p, m.session) }); refresh(); return; }
    if (m.type === 'session.removed') { if (p.snapshot) p.snapshot = { ...p.snapshot, sessions: p.snapshot.sessions.filter(s => s.id !== m.id) }; p.previews.delete(m.id); p.browsers.delete(m.id); p.hands.delete(m.id); p.dialogs.delete(m.id); emit({ ...m, id: qualify(machine, m.id) }); refresh(); return; }
    if (m.type === 'recents') { if (p.snapshot) p.snapshot = { ...p.snapshot, recents: m.recents }; if (machine === selected && available(p)) emit(m); refresh(); return; }
    // The agent's browser (docs/mockups/ledge-browser-live.html): its state kept to send again after a snapshot, its frames relayed as they come.
    if (m.type === 'browser.live') { if (m.state === 'none') p.browsers.delete(m.id); else p.browsers.set(m.id, m); if (available(p)) emit({ ...m, id: qualify(machine, m.id) }); return; }
    if (m.type === 'browser.frame') { if (available(p)) emit({ ...m, id: qualify(machine, m.id) }); return; }
    // The hand on the agent's page (docs/mockups/ledge-browser-take-control.html): a held hand and an open dialog kept to send
    // again after a snapshot; a dialog goes with the hand.
    if (m.type === 'browser.hand') { if (m.holder === 'none') p.hands.delete(m.id); else p.hands.set(m.id, m); if (m.holder !== 'you') p.dialogs.delete(m.id); if (available(p)) emit({ ...m, id: qualify(machine, m.id) }); return; }
    if (m.type === 'browser.dialog') { if (m.closed) p.dialogs.delete(m.id); else p.dialogs.set(m.id, m); if (available(p)) emit({ ...m, id: qualify(machine, m.id) }); return; }
    // The agent screen (spec 2026-11-04): the same bytes, with the session qualified, from whichever machine runs it.
    if (m.type === 'term.opened' || m.type === 'term.output' || m.type === 'term.size' || m.type === 'term.exit') { if (available(p)) emit({ ...m, id: qualify(machine, m.id) }); return; }
    if (m.type === 'session.preview') { p.previews.set(m.id, m.lines); if (available(p)) emit({ ...m, id: qualify(machine, m.id) }); return; }
    if (m.type === 'session.thread' || m.type === 'session.thread.item' || m.type === 'session.queue.restored' || m.type === 'session.aside') { if (available(p)) emit({ ...m, id: qualify(machine, m.id) }); return; }
    // The answer to a mode switch (issue #64 lot 3) names the session: the front that asked compares it with the session's fleet id.
    if (m.type === 'session.mode.changed') { if (available(p)) emit({ ...m, id: qualify(machine, m.id) }); return; }
    if (m.type === 'session.launched') { operations.delete(machine); emit({ ...m, id: qualify(machine, m.id) }); return; }
    // « Rattacher à Ledge » done (spec 2026-12-01 rattacher §3.1): every front hears it, qualified like the session it names.
    if (m.type === 'session.adopted') { emit({ ...m, id: qualify(machine, m.id) }); return; }
    // Agents on demand are the local daemon's (native Windows): only its answers reach the fronts.
    if (m.type === 'agents.listing' || m.type === 'agents.installed') { if (machine !== 'local') return; if (m.type === 'agents.installed') agentInstalls.delete(m.requestId); emit(m); return; }
    if (m.type === 'folder.listing') {
      if (m.requestId !== undefined && listings.has(m.requestId)) { if (listings.get(m.requestId)!.machine === machine) { listings.delete(m.requestId); emit(m); } return; }
      // A daemon before 0.9.1 answers folder.create without its requestId: the listing of the new folder, or of the parent with the refusal.
      const creation = m.requestId === undefined ? [...listings].find(([, l]) => l.machine === machine && l.created !== undefined && (m.error === undefined ? samePath(m.path, l.created!) : samePath(m.path, l.path))) : undefined;
      if (creation) { listings.delete(creation[0]); emit({ ...m, requestId: creation[0] }); return; }
      if (m.requestId === undefined && machine === selected) emit(m);
      return;
    }
    if (m.type === 'document.content' || m.type === 'document.error') { if (documents.get(m.requestId) === machine) { documents.delete(m.requestId); emit(m); } return; }
    if (m.type === 'repos.info') { if (inspections.get(m.requestId) === machine) { inspections.delete(m.requestId); unfound.delete(m.requestId); emit(m); } return; }
    if (m.type === 'attachment.stored' || m.type === 'attachment.data' || m.type === 'attachment.error') { if (attachmentAsks.get(m.requestId) === machine) { attachmentAsks.delete(m.requestId); emit(m); } return; }
    if (m.type === 'repos.found') { if (scans.get(m.requestId) === machine) { scans.delete(m.requestId); emit(m); } return; }
    if (m.type === 'openrig.state' || m.type === 'openrig.done' || m.type === 'openrig.specList' || m.type === 'openrig.launched' || m.type === 'openrig.reseated'
      || m.type === 'openrig.roleList' || m.type === 'openrig.roleDetail' || m.type === 'openrig.roleFileContent' || m.type === 'openrig.roleDuplicated' || m.type === 'openrig.role.written' || m.type === 'openrig.asksChanged' || m.type === 'openrig.answered'
      || m.type === 'openrig.goalsChanged' || m.type === 'openrig.missionsChanged' || m.type === 'openrig.goal.sent' || m.type === 'openrig.goal.replied' || m.type === 'openrig.rowState' || m.type === 'openrig.graphState' || m.type === 'openrig.snapshotList' || m.type === 'openrig.permissionList' || m.type === 'openrig.queueState' || m.type === 'pong'
      || m.type === 'openrig.boardChanged' || m.type === 'openrig.cardDetail' || m.type === 'openrig.newsSeenDone' || m.type === 'openrig.resultSeenDone' || m.type === 'openrig.personClassSet' || m.type === 'openrig.requested' || m.type === 'openrig.unblocked' || m.type === 'openrig.noted' || m.type === 'openrig.attached' || m.type === 'openrig.gate.setupDone'
      || m.type === 'openrig.archived' || m.type === 'openrig.archiveAfterSet'
      || m.type === 'openrig.infraState' || m.type === 'openrig.logText'
      || m.type === 'openrig.specListed' || m.type === 'openrig.specDetailed' || m.type === 'openrig.specValidated' || m.type === 'openrig.specSearched' || m.type === 'openrig.specDuplicated' || m.type === 'openrig.specRemoved'
      || m.type === 'openrig.seatAnswer' || m.type === 'openrig.mapState' || m.type === 'openrig.updateState') {
      // An answer goes out once, from the machine asked; a state that follows an action goes out from any machine.
      if (m.requestId !== undefined) { if (rigAsks.get(m.requestId)?.machine !== machine) return; rigAsks.delete(m.requestId); }
      // A card's mockups from another machine keep their paths, not their URLs.
      if (m.type === 'openrig.cardDetail' && m.mockups && machine !== LOCAL_MACHINE.id) { emit({ ...m, mockups: m.mockups.map(withoutUrls), machineId: machine }); return; }
      emit({ ...m, machineId: machine }); return;
    }
    if (m.type === 'openrig.updateChanged') { emit({ ...m, machineId: machine }); return; }
    // Each machine's harness limits, tagged with it: a front groups machines by account and drops a machine that went away.
    if (m.type === 'usage.state') {
      if (available(p)) {
        const owed = owedPrefs.get(machine);
        if (owed) {
          owedPrefs.delete(machine); keepOwed();
          // Set elsewhere since (it no longer has what it had), or owed too long to a machine never heard from: not sent.
          const changed = owed.was !== null && m.prefs.alert !== owed.was;
          const tooOld = owed.was === null && Date.now() - owed.at > OWED_MAX_MS;
          if (!changed && !tooOld && owed.prefs.alert !== m.prefs.alert) p.client.send({ type: 'usage.set', prefs: owed.prefs });
        }
        for (const a of m.alerts) {
          if (!acked.includes(a.id) || ackSent.has(`${machine}|${a.id}`)) continue;
          ackSent.add(`${machine}|${a.id}`);
          p.client.send({ type: 'usage.ack', id: a.id });
        }
      }
      const tagged = { ...m, machineId: machine };
      usage = new Map(usage).set(machine, tagged); listeners.forEach(fn => fn());
      emit(tagged); return;
    }
    // The notch's notices from each machine's operator, kept per machine like the usage.
    if (m.type === 'operator.state') {
      // Not emitted: the message names no machine, so a front reads `operator()` instead of a mix of machines' notices.
      operatorNotices = new Map(operatorNotices).set(machine, m.notices);
      operatorResults = new Map(operatorResults).set(machine, m.results ?? []);
      listeners.forEach(fn => fn()); return;
    }
    // The pull and merge requests (lot 8a): kept per machine, sessions qualified; an answer goes out once, from the machine asked.
    if (m.type === 'forge.state') {
      const tagged = qualifyPrs(machine, m);
      forgeStates = new Map(forgeStates).set(machine, tagged); forgeChanged();
      emit(tagged); return;
    }
    // The routines: the list per machine, each change from any front, and the answer to a command, from the machine asked.
    if (m.type === 'routine.listed') { setRoutines(machine, m.routines); return; }
    if (m.type === 'routine.changed') { setRoutines(machine, applyRoutineChange(routineLists.get(machine) ?? [], m)); return; }
    if (m.type === 'routine.previewed') {
      const a = routineAsks.get(m.rid);
      if (a?.machine !== machine) return;
      routineAsks.delete(m.rid); a.settle(true, m); return;
    }
    if (m.type === 'routine.result') {
      const a = routineAsks.get(m.rid);
      if (a?.machine !== machine) return;
      routineAsks.delete(m.rid);
      if (m.code) a.settle(false, { code: m.code, message: m.reason ?? '', ...(m.field ? { field: m.field } : {}) } satisfies RoutineFailure);
      else {
        if (m.routine) setRoutines(machine, applyRoutineChange(routineLists.get(machine) ?? [], { routine: m.routine }));
        else if (m.removed) setRoutines(machine, applyRoutineChange(routineLists.get(machine) ?? [], { removed: m.removed }));
        a.settle(true, m);
      }
      return;
    }
    if (m.type === 'forge.detail.reply' || m.type === 'forge.act.reply') {
      const a = forgeAsks.get(m.requestId);
      if (a?.machine !== machine) return;
      forgeAsks.delete(m.requestId);
      const reply = m.type === 'forge.detail.reply' && m.detail ? { ...m, detail: { ...m.detail, pr: { ...m.detail.pr, sessions: m.detail.pr.sessions.map(id => qualify(machine, id)) } } } : m;
      if (a.settle) {
        if (!reply.ok) a.settle(false, { code: reply.code ?? 'unavailable', message: reply.message ?? '' } satisfies ForgeFailure);
        else a.settle(true, reply.type === 'forge.detail.reply' ? reply.detail : { command: reply.command ?? '' });
      } else emit(reply);
      return;
    }
    if (m.type === 'models.listing') { if (modelLists.get(m.requestId)?.machine === machine) { modelLists.delete(m.requestId); emit(m); } return; }
    // Another machine's 127.0.0.1 is not this one's: its mockups keep their paths, not their URLs.
    if (m.type === 'mockups.listing') { const l = mockupLists.get(m.requestId); if (l?.machine === machine) { mockupLists.delete(m.requestId); emit({ ...m, id: l.id, items: machine === LOCAL_MACHINE.id ? m.items : m.items.map(withoutUrls) }); } return; }
    if (m.type === 'session.commands.listing') { const l = commandLists.get(m.requestId); if (l?.machine === machine) { commandLists.delete(m.requestId); emit({ ...m, id: l.id }); } return; }
    if (m.type === 'error') {
      // An `error` names no rid: it answers this machine's oldest broadcast still waiting (an older daemon does not know the message).
      if (m.request === 'session.broadcast') {
        const b = [...broadcasts.values()].find(x => x.waiting.has(machine));
        // Only a daemon (or the gateway before it) that does not know the message refuses it for its version; one that knows it refused this request.
        if (b) { b.refused.push(machineRefusal(machine, knowsBroadcast(machine) ? 'requête refusée' : 'version trop ancienne')); settleBroadcast(b, machine); }
        return;
      }
      if (p.restarting) return;
      // A mobile.* refusal belongs to the Mobile access settings (the local daemon's alone), never to a session.
      if (m.request?.startsWith('mobile.')) {
        if (machine === 'local') { mobileError = { request: m.request, message: m.message, ...(m.code ? { code: m.code } : {}) }; listeners.forEach(fn => fn()); }
        return;
      }
      if (!p.fresh) { p.error = m.message; publish(); return; }
      // An older daemon does not know repos.inspect (« invalid message »): its pending inspections find nothing, as when it drops.
      if (m.request === 'repos.inspect') { answerUnfoundInspections(machine); return; }
      // Likewise for repos.scan (lot 11): the new daemon answers every scan with repos.found, so a refusal means an older daemon.
      if (m.request === 'repos.scan') { answerFailedScans(machine, 'outdated'); return; }
      if (m.request === 'models.list') { answerFailedModels(machine, 'outdated'); return; }
      // A daemon that drives OpenRig but predates its roles refuses only those: its other pending OpenRig asks stay.
      if (m.request === 'session.commands') { answerFailedCommands(machine, 'outdated'); return; }
      if (m.request === 'mockups.list') { answerFailedMockups(machine, 'outdated'); return; }
      if (m.request === 'openrig.roles' || m.request === 'openrig.role' || m.request === 'openrig.roleFile') { answerFailedRigs(machine, 'outdated', ['roles', 'role', 'roleFile']); return; }
      if (m.request === 'openrig.role.duplicate') { answerFailedRigs(machine, 'outdated', ['roleDuplicate']); return; }
      if (m.request === 'openrig.role.write') { answerFailedRigs(machine, 'outdated', ['roleWrite']); return; }
      // Likewise a daemon that predates « À toi » refuses only its asks and answers.
      if (m.request === 'openrig.asks' || m.request === 'openrig.answer') { answerFailedRigs(machine, 'outdated', ['asks', 'answer']); return; }
      if (m.request === 'openrig.goals' || m.request === 'openrig.goal.send' || m.request === 'openrig.goal.reply') { answerFailedRigs(machine, 'outdated', ['goals', 'goalSend', 'goalReply']); return; }
      if (m.request === 'openrig.missions') { answerFailedRigs(machine, 'outdated', ['missions']); return; }
      if (m.request === 'openrig.newsSeen' || m.request === 'openrig.resultSeen') { answerFailedRigs(machine, 'outdated', ['newsSeen', 'resultSeen']); return; }
      if (m.request === 'openrig.personClass') { answerFailedRigs(machine, 'outdated', ['personClass']); return; }
      if (m.request === 'openrig.board' || m.request === 'openrig.card' || m.request === 'openrig.request' || m.request === 'openrig.unblock' || m.request === 'openrig.note' || m.request === 'openrig.attach' || m.request === 'openrig.gate.setup') { answerFailedRigs(machine, 'outdated', BOARD_KINDS); return; }
      if (m.request === 'openrig.archive' || m.request === 'openrig.archiveAfter') { answerFailedRigs(machine, 'outdated', ARCHIVE_KINDS); return; }
      if (m.request === 'openrig.infra' || m.request === 'openrig.log') { answerFailedRigs(machine, 'outdated', INFRA_KINDS); return; }
      if (m.request === 'openrig.specList' || m.request === 'openrig.specDetail' || m.request === 'openrig.specValidate' || m.request === 'openrig.specSearch' || m.request === 'openrig.specDuplicate' || m.request === 'openrig.specRemove') { answerFailedRigs(machine, 'outdated', SPEC_KINDS); return; }
      if (m.request === 'openrig.update') { answerFailedRigs(machine, 'outdated', UPDATE_KINDS); return; }
      if (m.request === 'openrig.seatAsk') { answerFailedRigs(machine, 'outdated', SEAT_KINDS); return; }
      if (m.request === 'openrig.map') { answerFailedRigs(machine, 'outdated', ['map']); return; }
      // Likewise a daemon that predates the rows of the task cards (docs/mockups/ledge-openrig-messages.html).
      if (m.request === 'openrig.graph') { answerFailedRigs(machine, 'outdated', ['graph']); return; }
      if (m.request === 'openrig.snapshots') { answerFailedRigs(machine, 'outdated', ['snapshots']); return; }
      if (m.request === 'openrig.permissions') { answerFailedRigs(machine, 'outdated', ['permissions']); return; }
      if (m.request === 'openrig.queue') { answerFailedRigs(machine, 'outdated', ['queue']); return; }
      if (m.request === 'openrig.row') { answerFailedRigs(machine, 'outdated', ['row']); return; }
      if (m.request?.startsWith('openrig.')) { answerFailedRigs(machine, 'outdated'); return; }
      if (m.request === 'forge.detail' || m.request === 'forge.act') { answerFailedForge(machine, 'outdated'); return; }
      if (m.request === 'routine.list') return;
      // Only a daemon that does not announce routines is too old for them; one that does refused this message's content (an
      // older one of those answers a schema failure this way, issue #22): a refusal of the form, not a version problem.
      if (m.request === 'routine.cmd' || m.request === 'routine.preview') { answerFailedRoutines(machine, p.snapshot?.daemon?.routines ? 'invalid' : 'outdated', m.message); return; }
      if ((m.request === 'folder.list' || m.request === 'folder.create') && [...listings.values()].some(l => l.machine === machine)) { answerUnfoundListings(machine, m.message || 'not found'); return; }
      // Only the in-flight operation's own refusal ends it: another refused command leaves it waiting for its answer or the machine's drop.
      if (m.request !== undefined && OPERATIONS.has(m.request)) endOperation(machine);
      emit({ ...m, ...(m.id ? { id: qualify(machine, m.id) } : {}), message: active().length > 1 ? `${p.config.label}: ${m.message}` : m.message });
      return;
    }
    // A relief's answer comes from the machine the session runs on (context handover spec §3.3).
    if (m.type === 'session.handover.result') { emit(m); return; }
    // A machine's part of a broadcast (the rid it was sent): merged, its recipients qualified; a stray or late one is dropped.
    if (m.type === 'session.broadcast.result') {
      const b = [...broadcasts.values()].find(x => x.waiting.has(machine) && x.parts.get(machine) === m.rid);
      if (!b) return;
      b.sent.push(...m.sent.map(x => ({ ...x, id: qualify(machine, x.id) }))); b.refused.push(...m.refused);
      if (m.reason) b.reasons.push(m.reason);
      settleBroadcast(b, machine); return;
    }
    if (machine === 'local') emit(m);
  }
  /** The machine's daemon announces `session.broadcast`; a remote one is reached through the local daemon's SSH gateway, which must know it too. */
  const announces = (machine: string) => !!peers.get(machine)?.snapshot?.daemon?.broadcast;
  const knowsBroadcast = (machine: string) => announces(machine) && (machine === 'local' || announces('local'));
  const labelOf = (machine: string) => peers.get(machine)?.config.label ?? configs.find(c => c.id === machine)?.label ?? machine;
  const machineRefusal = (machine: string, why: string): Refusal => ({ name: labelOf(machine), reason: `${labelOf(machine)} : ${why}` });
  /** A machine's part is over (answered, refused, timed out or dropped); the last one sends the merged result. */
  function settleBroadcast(b: PendingBroadcast, machine: string) {
    const timer = b.waiting.get(machine); if (timer === undefined) return;
    clearTimeout(timer); b.waiting.delete(machine);
    if (!b.waiting.size) finishBroadcast(b);
  }
  function finishBroadcast(b: PendingBroadcast) {
    if (broadcasts.get(b.rid) === b) broadcasts.delete(b.rid);
    // A reason only when nothing went anywhere: every machine silent, else the first daemon's own reason.
    const reason = b.sent.length ? undefined : b.asked > 0 && b.silent === b.asked ? BROADCAST_SILENT : b.reasons[0] ?? b.empty ?? 'personne à qui écrire';
    emit({ type: 'session.broadcast.result', rid: b.rid, sent: b.sent, refused: b.refused, ...(reason ? { reason } : {}) });
  }
  /**
   * A broadcast reaches every machine that holds its sessions, each daemon writing to its own (broadcast spec):
   * - sessions: grouped by machine (a qualified id), each machine sent its own ids; an unqualified entry is a name, the local daemon's;
   * - a project: the local daemon by the project (its registry is the app's); each other machine where the registry places the
   *   project (its repos and rules), by the ids of its sessions that the registry files there and that a broadcast can reach.
   * An unavailable machine is one refusal naming it, a machine that does not announce `broadcast` too (never sent: C-1), a part the
   * protocol refuses too (its reason said). Each part has its own rid (`partRid`), so each daemon's dedupe holds.
   */
  function sendBroadcast(msg: BroadcastMessage) {
    const parts = new Map<string, { to: BroadcastMessage['to']; label?: string }>();
    const b: PendingBroadcast = { rid: msg.rid, waiting: new Map(), parts: new Map(), sent: [], refused: [], reasons: [], silent: 0, asked: 0 };
    const offline = new Set<string>();
    if ('sessions' in msg.to) {
      const byMachine = new Map<string, string[]>();
      for (const raw of msg.to.sessions) {
        const o = splitId(raw), known = o && peers.has(o.machine);
        // A machine in the list but not connected to (disabled): offline, as one whose connection is down.
        if (o && !known && configs.some(c => c.id === o.machine)) { offline.add(o.machine); continue; }
        const [m, id] = known ? [o!.machine, o!.id] : ['local', raw];
        byMachine.set(m, [...(byMachine.get(m) ?? []), id]);
      }
      for (const [m, ids] of byMachine) parts.set(m, { to: { sessions: ids } });
    } else {
      const reg = projects, q = msg.to.project;
      const project = reg?.projects.find(x => x.id === q) ?? reg?.projects.find(x => x.name.toLowerCase() === q.toLowerCase());
      if (!reg || !project) parts.set('local', { to: msg.to });   // the local daemon finds it (a folder its sessions work in) or says it knows none
      else {
        b.empty = `personne à qui écrire dans le projet ${project.name}`;
        const where = new Set([...project.repos.map(r => r.machine), ...reg.rules.filter(r => r.project === project.id).map(r => r.machine)]);
        for (const m of where) {
          if (m === 'local') { parts.set('local', { to: { project: project.id } }); continue; }
          const p = peers.get(m); if (!p) continue;   // not a machine connected to (disabled, or gone from the list)
          if (!available(p)) { offline.add(m); continue; }
          const ids = p.snapshot!.sessions.filter(s => broadcastRecipient(s) && projectOf({ id: s.id, machineId: m, cwd: s.cwd }, reg) === project.id).map(s => s.id);
          if (ids.length > BROADCAST_SESSIONS_MAX) b.refused.push(machineRefusal(m, `${ids.length - BROADCAST_SESSIONS_MAX} session(s) de plus non atteintes (${BROADCAST_SESSIONS_MAX} au plus)`));
          // Its recipients are told the project, not each other's names.
          if (ids.length) parts.set(m, { to: { sessions: ids.slice(0, BROADCAST_SESSIONS_MAX) }, label: broadcastLabel({ project: project.name }).slice(0, BROADCAST_LABEL_MAX) });
        }
      }
    }
    // The same rid sent again while still in flight replaces it: the older parts' timers are dropped.
    for (const t of broadcasts.get(msg.rid)?.waiting.values() ?? []) clearTimeout(t);
    broadcasts.set(msg.rid, b);
    const partOf = (m: string, to: BroadcastMessage['to'], label?: string): BroadcastMessage =>
      ({ type: 'session.broadcast', rid: partRid(msg.rid, m), to, text: msg.text, ...(msg.summary !== undefined ? { summary: msg.summary } : {}), ...(label ? { label } : {}) });
    // The text itself refused (too long, empty): nothing goes anywhere, and the result says why.
    const whole = partRefusal(partOf('local', { sessions: ['-'] }));
    if (whole?.whole) { b.reasons.push(whole.why); finishBroadcast(b); return; }
    for (const [m, { to, label }] of parts) {
      if (!available(peers.get(m))) { offline.add(m); continue; }
      // An old daemon, or an old bridge behind it, does not know the message: its SSH link would drop on it. Never sent.
      if (!knowsBroadcast(m)) { b.refused.push(machineRefusal(m, 'version trop ancienne')); b.reasons.push('version trop ancienne'); continue; }
      const part = partOf(m, to, label);
      const bad = partRefusal(part);
      if (bad) { b.refused.push(machineRefusal(m, bad.why)); b.reasons.push(bad.why); continue; }
      b.asked++; b.parts.set(m, part.rid);
      b.waiting.set(m, setTimeout(() => { b.silent++; b.refused.push(machineRefusal(m, BROADCAST_NO_ANSWER)); settleBroadcast(b, m); }, BROADCAST_TIMEOUT_MS));
      peers.get(m)!.client.send(part);
    }
    for (const m of offline) b.refused.push(machineRefusal(m, 'hors ligne'));
    if (!b.waiting.size) finishBroadcast(b);
  }
  function add(c: MachineConfig) {
    const client = makeClient({ url: machineUrl(c, configs[0]!), token: opts.token });
    const p: Peer = { config: c, client, status: 'connecting', fresh: false, snapshot: null, previews: new Map(), browsers: new Map(), hands: new Map(), dialogs: new Map(), off: [] }; peers.set(c.id, p);
    p.off.push(client.onMessage(m => receive(p, m)), client.onStatus(s => {
      const shown = shows(p);
      p.status = s;
      if (s !== 'open') {
        p.fresh = false;
        // A launch in flight names its request, as the daemon's refusal does, so the form that sent it hears it.
        if (endOperation(c.id)) emit({ type: 'error', message: `${c.label} is offline`, request: 'session.launch' });
        for (const [requestId, owner] of attachmentAsks) if (owner === c.id) { attachmentAsks.delete(requestId); emit({ type: 'attachment.error', requestId, reason: 'offline' }); }
        for (const b of [...broadcasts.values()]) if (b.waiting.has(c.id)) { b.refused.push(machineRefusal(c.id, 'hors ligne')); settleBroadcast(b, c.id); }
        if (c.id === 'local') for (const [requestId, tool] of agentInstalls) { agentInstalls.delete(requestId); emit({ type: 'agents.installed', requestId, tool, ok: false, code: null, output: 'The local Ledge daemon dropped during the install: its outcome is unknown.', error: 'failed' }); }
        answerUnfoundInspections(c.id); answerUnfoundListings(c.id, 'offline'); answerFailedScans(c.id, 'offline'); answerFailedModels(c.id, 'offline'); answerFailedCommands(c.id, 'offline'); answerFailedMockups(c.id, 'offline'); answerFailedRigs(c.id, 'offline'); answerFailedForge(c.id, 'offline'); dropForge(c.id); answerFailedRoutines(c.id, 'offline');
        for (const [requestId, owner] of documents) if (owner === c.id) { documents.delete(requestId); emit({ type: 'document.error', requestId, path: '', code: 'read_failed' }); }
      }
      // A fallen peer retrying (connecting, unreachable, again) changes nothing the overlay shows: a snapshot would drop the
      // threads on screen and ask them again, the whole thread blinking at each retry.
      if (shows(p) === shown) refresh(); else publish();
    }));
    if (connected) client.connect();
  }
  for (const c of active()) add(c);
  /** `routineCmd` / `routinePreview`: the message sent to the machine that holds the routine, settled by its answer (or « hors ligne »). */
  function routineAsk<T>(machine: string, make: (rid: string) => Extract<ClientMessage, { type: 'routine.cmd' | 'routine.preview' }>): Promise<T> {
    const p = peers.get(machine);
    if (!p || !available(p)) return Promise.reject({ code: 'offline', message: 'hors ligne' } satisfies RoutineFailure);
    const rid = `routine-${Date.now()}-${++routineSeq}`;
    return new Promise<T>((resolve, reject) => {
      routineAsks.set(rid, { machine, settle: (ok, v) => (ok ? resolve(v as T) : reject(v)) });
      p.client.send(make(rid));
    });
  }
  /** `prDetail` / `prAct`: the request sent through `send`, its answer (or « hors ligne ») settling the promise. */
  function forgeAsk<T>(msg: Extract<ClientMessage, { type: 'forge.detail' | 'forge.act' }>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      forgeAsks.set(msg.requestId, { machine: msg.machineId ?? 'local', kind: msg.type === 'forge.detail' ? 'detail' : 'act', settle: (ok, v) => (ok ? resolve(v as T) : reject(v)) });
      api.send(msg);
    });
  }
  const api: DaemonClient = {
    connect() { connected = true; peers.forEach(p => p.client.connect()); publish(); },
    close() { connected = false; peers.forEach(p => p.client.close()); }, status,
    onMessage(fn) { messages.add(fn); return () => { messages.delete(fn); }; },
    onStatus(fn) { statuses.add(fn); return () => { statuses.delete(fn); }; },
    send(msg) {
      // The usage threshold and « Compris » go to the machine named (local by default); a front sends them to each machine it
      // means. Before the session routing below: an alert's `id` is not a session's. An offline machine: nothing to send.
      // A request's detail and actions go to the machine that read it (`machineId`, local by default); a daemon without `forge` is too old.
      if (msg.type === 'forge.detail' || msg.type === 'forge.act') {
        const machine = msg.machineId ?? 'local', target = peers.get(machine);
        const kind = msg.type === 'forge.detail' ? 'detail' as const : 'act' as const;
        forgeAsks.set(msg.requestId, { machine, kind, settle: forgeAsks.get(msg.requestId)?.settle });
        if (!available(target)) { answerFailedForge(machine, 'offline'); return; }
        if (!target!.snapshot?.daemon?.forge) { answerFailedForge(machine, 'outdated'); return; }
        const { machineId: _m, ...rest } = msg;
        target!.client.send(rest); return;
      }
      if (msg.type === 'usage.set' || msg.type === 'usage.ack') {
        const target = peers.get(msg.machineId ?? 'local');
        if (!available(target)) return;
        const { machineId: _m, ...rest } = msg;
        target!.client.send(rest); return;
      }
      let machine = selected; let outgoing: ClientMessage = msg;
      if (msg.type === 'session.commands') {
        const origin = splitId(msg.id);
        if (!origin || !available(peers.get(origin.machine))) { emit({ type: 'session.commands.listing', requestId: msg.requestId, id: msg.id, commands: [], error: 'offline' }); return; }
        commandLists.set(msg.requestId, { machine: origin.machine, id: msg.id });
      }
      if (msg.type === 'mockups.list') {
        const origin = splitId(msg.id);
        if (!origin || !available(peers.get(origin.machine))) { emit({ type: 'mockups.listing', requestId: msg.requestId, id: msg.id, items: [], more: 0, error: 'offline' }); return; }
        mockupLists.set(msg.requestId, { machine: origin.machine, id: msg.id });
      }
      // #162: a board card's id, a request's and a spec's (#164) are not a session's: routed by `machineId` below.
      if ('id' in msg && msg.id !== undefined && msg.type !== 'openrig.card' && msg.type !== 'openrig.request' && msg.type !== 'openrig.specDetail' && msg.type !== 'openrig.specValidate' && msg.type !== 'openrig.specDuplicate' && msg.type !== 'openrig.specRemove') { const origin = splitId(msg.id); if (!origin) { if (msg.type === 'attachment.put' || msg.type === 'attachment.get') emit({ type: 'attachment.error', requestId: msg.requestId, reason: 'offline' }); else emit({ type: 'error', id: msg.id, message: 'Unknown machine', request: msg.type }); return; } machine = origin.machine; outgoing = { ...msg, id: origin.id }; }
      if (msg.type === 'attachment.put' || msg.type === 'attachment.get') {
        // A session's id routes (qualified above); a chat turn's image names its `machine`; neither is the local machine, never the selected one.
        if (msg.id === undefined) machine = (msg.type === 'attachment.get' && msg.machine) || LOCAL_MACHINE.id;
        if (outgoing.type === 'attachment.get') { const { machine: _m, ...rest } = outgoing; outgoing = rest; }
        if (!available(peers.get(machine))) { emit({ type: 'attachment.error', requestId: msg.requestId, reason: 'offline' }); return; }
        attachmentAsks.set(msg.requestId, machine);
      }
      if (msg.type === 'document.read') {
        if (active().length > 1 && !msg.machineId && !msg.sessionId) { emit({ type: 'document.error', requestId: msg.requestId, path: msg.path, code: 'read_failed' }); return; }
        if (msg.machineId) machine = msg.machineId;
        const origin = msg.sessionId ? splitId(msg.sessionId) : null;
        if (origin) { machine = origin.machine; outgoing = { ...msg, sessionId: origin.id }; }
        documents.set(msg.requestId, machine);
      }
      if (msg.type === 'session.launch' && msg.machineId) { machine = msg.machineId; const { machineId: _m, ...rest } = msg; outgoing = rest; }
      if (msg.type === 'repos.inspect') {
        machine = msg.machineId ?? 'local';
        const { machineId: _m, ...rest } = msg; outgoing = rest;
        const none = msg.paths.map(path => ({ path, exists: false as const, branch: null }));
        if (!available(peers.get(machine))) { emit({ type: 'repos.info', requestId: msg.requestId, repos: none }); return; }
        inspections.set(msg.requestId, machine); unfound.set(msg.requestId, none);
      }
      if (msg.type === 'repos.scan') {
        machine = msg.machineId ?? 'local';
        const { machineId: _m, ...rest } = msg; outgoing = rest;
        if (!available(peers.get(machine))) { emit({ type: 'repos.found', requestId: msg.requestId, repos: [], truncated: false, error: 'offline' }); return; }
        scans.set(msg.requestId, machine);
      }
      if (msg.type === 'models.list') {
        machine = msg.machineId ?? 'local';
        const { machineId: _m, ...rest } = msg; outgoing = rest;
        if (!available(peers.get(machine))) { emit({ type: 'models.listing', requestId: msg.requestId, tool: msg.tool, models: [], error: 'offline' }); return; }
        modelLists.set(msg.requestId, { machine, tool: msg.tool });
      }
      if (msg.type === 'openrig.status' || msg.type === 'openrig.act' || msg.type === 'openrig.specs' || msg.type === 'openrig.launch' || msg.type === 'openrig.seats'
        || msg.type === 'openrig.roles' || msg.type === 'openrig.role' || msg.type === 'openrig.roleFile' || msg.type === 'openrig.role.duplicate' || msg.type === 'openrig.role.write' || msg.type === 'openrig.asks' || msg.type === 'openrig.answer'
        || msg.type === 'openrig.goals' || msg.type === 'openrig.goal.send' || msg.type === 'openrig.goal.reply' || msg.type === 'openrig.missions' || msg.type === 'openrig.row' || msg.type === 'openrig.graph' || msg.type === 'openrig.snapshots' || msg.type === 'openrig.permissions' || msg.type === 'openrig.queue' || msg.type === 'ping'
        || msg.type === 'openrig.board' || msg.type === 'openrig.card' || msg.type === 'openrig.newsSeen' || msg.type === 'openrig.resultSeen' || msg.type === 'openrig.personClass' || msg.type === 'openrig.request' || msg.type === 'openrig.unblock' || msg.type === 'openrig.note' || msg.type === 'openrig.attach' || msg.type === 'openrig.gate.setup'
        || msg.type === 'openrig.archive' || msg.type === 'openrig.archiveAfter'
        || msg.type === 'openrig.infra' || msg.type === 'openrig.log'
        || msg.type === 'openrig.specList' || msg.type === 'openrig.specDetail' || msg.type === 'openrig.specValidate' || msg.type === 'openrig.specSearch' || msg.type === 'openrig.specDuplicate' || msg.type === 'openrig.specRemove'
        || msg.type === 'openrig.seatAsk' || msg.type === 'openrig.map' || msg.type === 'openrig.update') {
        machine = msg.machineId ?? 'local';
        const { machineId: _m, ...rest } = msg; outgoing = rest;
        const kind: RigKind = msg.type === 'openrig.status' ? 'status' : msg.type === 'openrig.act' ? 'act' : msg.type === 'openrig.specs' ? 'specs' : msg.type === 'openrig.seats' ? 'seats'
          : msg.type === 'openrig.roles' ? 'roles' : msg.type === 'openrig.role' ? 'role' : msg.type === 'openrig.roleFile' ? 'roleFile' : msg.type === 'openrig.role.duplicate' ? 'roleDuplicate' : msg.type === 'openrig.role.write' ? 'roleWrite'
          : msg.type === 'openrig.asks' ? 'asks' : msg.type === 'openrig.answer' ? 'answer'
          : msg.type === 'openrig.goals' ? 'goals' : msg.type === 'openrig.goal.send' ? 'goalSend' : msg.type === 'openrig.goal.reply' ? 'goalReply' : msg.type === 'openrig.missions' ? 'missions' : msg.type === 'openrig.row' ? 'row' : msg.type === 'openrig.graph' ? 'graph' : msg.type === 'openrig.snapshots' ? 'snapshots' : msg.type === 'openrig.permissions' ? 'permissions' : msg.type === 'openrig.queue' ? 'queue' : msg.type === 'ping' ? 'ping'
          : msg.type === 'openrig.board' ? 'board' : msg.type === 'openrig.card' ? 'card' : msg.type === 'openrig.newsSeen' ? 'newsSeen' : msg.type === 'openrig.resultSeen' ? 'resultSeen' : msg.type === 'openrig.personClass' ? 'personClass' : msg.type === 'openrig.request' ? 'request' : msg.type === 'openrig.unblock' ? 'unblock' : msg.type === 'openrig.note' ? 'note' : msg.type === 'openrig.attach' ? 'attach' : msg.type === 'openrig.gate.setup' ? 'gateSetup'
          : msg.type === 'openrig.archive' ? 'archive' : msg.type === 'openrig.archiveAfter' ? 'archiveAfter'
          : msg.type === 'openrig.infra' ? 'infra' : msg.type === 'openrig.log' ? 'log'
          : msg.type === 'openrig.specList' ? 'specList' : msg.type === 'openrig.specDetail' ? 'specDetail' : msg.type === 'openrig.specValidate' ? 'specValidate' : msg.type === 'openrig.specSearch' ? 'specSearch' : msg.type === 'openrig.specDuplicate' ? 'specDuplicate' : msg.type === 'openrig.specRemove' ? 'specRemove'
          : msg.type === 'openrig.map' ? 'map'
          : msg.type === 'openrig.seatAsk' ? (msg.ask.kind === 'read' || msg.ask.kind === 'capture' || msg.ask.kind === 'plan' ? 'seatRead' : 'seat')
          : msg.type === 'openrig.update' ? (openRigUpdateActs(msg.ask) ? 'updateAct' : 'update') : 'launch';
        const ask: RigAsk = { machine, kind, ...(msg.type === 'openrig.card' ? { cardId: msg.id } : {}), ...(msg.type === 'openrig.newsSeen' ? { cardId: msg.card } : {}), ...(msg.type === 'openrig.role' || msg.type === 'openrig.roleFile' || msg.type === 'openrig.role.duplicate' ? { roleId: msg.roleId } : {}), ...(msg.type === 'openrig.roleFile' ? { path: msg.path } : {}), ...(msg.type === 'openrig.answer' ? { qitemId: msg.qitemId } : {}),
          ...(msg.type === 'openrig.goal.send' || msg.type === 'openrig.goal.reply' ? { goalId: msg.goalId } : {}), ...(msg.type === 'openrig.goal.reply' ? { replyId: msg.replyId } : {}), ...(msg.type === 'openrig.row' ? { qitem: msg.qitem } : {}), ...(msg.type === 'openrig.graph' || msg.type === 'openrig.snapshots' || msg.type === 'openrig.permissions' || msg.type === 'openrig.queue' ? { rig: msg.rig } : {}) };
        if (!available(peers.get(machine))) { emit(rigFailure(ask, msg.requestId, machine, 'offline')); return; }
        // What lot 7a added: a daemon without `openrigRig` would strip `rig.start`'s snapshot (and restore the wrong one), refuse the others, and
        // its refusal would fail every pending OpenRig ask of the machine. Answered here, outdated, nothing sent.
        const needsRig = msg.type === 'openrig.graph' || msg.type === 'openrig.snapshots' || msg.type === 'openrig.permissions' || msg.type === 'openrig.queue' || msg.type === 'openrig.role.duplicate'
          || (msg.type === 'openrig.act' && (msg.action.kind === 'rig.snapshot' || msg.action.kind === 'rig.permissions' || (msg.action.kind === 'rig.start' && msg.action.snapshot !== undefined)));
        if (needsRig && peers.get(machine)?.snapshot?.daemon?.openrigRig !== true) { emit(rigFailure(ask, msg.requestId, machine, 'outdated')); return; }
        // #54: a daemon without the operator thread's cards would refuse them, failing every pending OpenRig ask of the machine.
        if (msg.type === 'openrig.missions' && peers.get(machine)?.snapshot?.daemon?.openrigMissions !== true) { emit(rigFailure(ask, msg.requestId, machine, 'outdated')); return; }
        // #162: likewise the Missions board and its gestures (an older daemon would refuse them, failing every pending OpenRig ask).
        if (BOARD_KINDS.includes(kind) && peers.get(machine)?.snapshot?.daemon?.openrigBoard !== true) { emit(rigFailure(ask, msg.requestId, machine, 'outdated')); return; }
        // Suivi des demandes (2A/3A): a daemon without `openrigNews` would refuse them, failing every pending OpenRig ask of the machine.
        if ((kind === 'newsSeen' || kind === 'resultSeen') && peers.get(machine)?.snapshot?.daemon?.openrigNews !== true) { emit(rigFailure(ask, msg.requestId, machine, 'outdated')); return; }
        // 8B: likewise the switch of the person's delivery class.
        if (kind === 'personClass' && peers.get(machine)?.snapshot?.daemon?.openrigPersonClass !== true) { emit(rigFailure(ask, msg.requestId, machine, 'outdated')); return; }
        // #217: an older board daemon refuses an attach, and would drop `row` and `to` from a gesture, which would then act on the whole card.
        const needsTasks = msg.type === 'openrig.attach' || (msg.type === 'openrig.unblock' && msg.row !== undefined) || (msg.type === 'openrig.note' && (msg.row !== undefined || msg.to !== undefined));
        if (needsTasks && peers.get(machine)?.snapshot?.daemon?.openrigTasks !== true) { emit(rigFailure(ask, msg.requestId, machine, 'outdated')); return; }
        // The archive and its delay likewise have their own flag: a board daemon without them would refuse them.
        if (ARCHIVE_KINDS.includes(kind) && peers.get(machine)?.snapshot?.daemon?.openrigArchive !== true) { emit(rigFailure(ask, msg.requestId, machine, 'outdated')); return; }
        // #164: likewise the infrastructure read and the log, then the specs by file.
        if (INFRA_KINDS.includes(kind) && peers.get(machine)?.snapshot?.daemon?.openrigInfra !== true) { emit(rigFailure(ask, msg.requestId, machine, 'outdated')); return; }
        if (SPEC_KINDS.includes(kind) && peers.get(machine)?.snapshot?.daemon?.openrigSpecs !== true) { emit(rigFailure(ask, msg.requestId, machine, 'outdated')); return; }
        if (UPDATE_KINDS.includes(kind) && peers.get(machine)?.snapshot?.daemon?.openrigUpdate !== true) { emit(rigFailure(ask, msg.requestId, machine, 'outdated')); return; }
        if (SEAT_KINDS.includes(kind) && peers.get(machine)?.snapshot?.daemon?.openrigSeats !== true) { emit(rigFailure(ask, msg.requestId, machine, 'outdated')); return; }
        if (kind === 'map' && peers.get(machine)?.snapshot?.daemon?.openrigMap !== true) { emit(rigFailure(ask, msg.requestId, machine, 'outdated')); return; }
        // #163: likewise the coordinator's role write (an older daemon would refuse it, failing every pending OpenRig ask of the machine).
        if (msg.type === 'openrig.role.write' && peers.get(machine)?.snapshot?.daemon?.openrigRoleWrite !== true) { emit(rigFailure(ask, msg.requestId, machine, 'outdated')); return; }
        // Lot 7c: `rig.policy` has its own flag (a lot-7a daemon has `openrigRig` but would refuse the action, failing every pending ask).
        if (msg.type === 'openrig.act' && msg.action.kind === 'rig.policy' && peers.get(machine)?.snapshot?.daemon?.openrigPolicy !== true) { emit(rigFailure(ask, msg.requestId, machine, 'outdated')); return; }
        // Lot 7d: `rig.start` with `fresh` and `ping` each have their own flag; an older daemon would drop `fresh` (and resume every seat) or not answer.
        if ((msg.type === 'openrig.act' && msg.action.kind === 'rig.start' && msg.action.fresh !== undefined && peers.get(machine)?.snapshot?.daemon?.openrigFresh !== true)
          || (msg.type === 'ping' && peers.get(machine)?.snapshot?.daemon?.ping !== true)) { emit(rigFailure(ask, msg.requestId, machine, 'outdated')); return; }
        rigAsks.set(msg.requestId, ask);
      }
      // Agents on demand are the local daemon's (native Windows): asked of it, answered by it only.
      if (msg.type === 'agents.status' || msg.type === 'agents.install') {
        machine = 'local';
        if (!available(peers.get(machine))) {
          emit(msg.type === 'agents.status' ? { type: 'agents.listing', requestId: msg.requestId, agents: [] } : { type: 'agents.installed', requestId: msg.requestId, tool: msg.tool, ok: false, code: null, output: 'The local Ledge daemon is not connected.', error: 'failed' });
          return;
        }
        if (msg.type === 'agents.install') agentInstalls.set(msg.requestId, msg.tool);
      }
      if (msg.type === 'folder.list') {
        if (msg.machineId) machine = msg.machineId;
        else if (msg.requestId !== undefined) machine = 'local';
        const { machineId: _m, ...rest } = msg; outgoing = rest;
        if (msg.requestId !== undefined) {
          if (!available(peers.get(machine))) { emit({ type: 'folder.listing', requestId: msg.requestId, path: msg.path || '~', parent: null, entries: [], error: 'offline' }); return; }
          listings.set(msg.requestId, { machine, path: msg.path || '~' });
        }
      }
      if (msg.type === 'folder.create') {
        if (msg.machineId) machine = msg.machineId;
        else if (msg.requestId !== undefined) machine = 'local';
        const { machineId: _m, ...rest } = msg; outgoing = rest;
        if (msg.requestId !== undefined) {
          if (!available(peers.get(machine))) { emit({ type: 'folder.listing', requestId: msg.requestId, path: msg.parent, parent: null, entries: [], error: 'offline' }); return; }
          listings.set(msg.requestId, { machine, path: msg.parent, created: joinPath(msg.parent, msg.name.trim()) });
        }
      }
      // « Activer le direct… » changes this machine's Playwright config: the local daemon's.
      if (msg.type === 'update.daemon' || msg.type === 'browser.enable') machine = 'local';
      if (msg.type === 'session.broadcast') { sendBroadcast(msg); return; }
      // Ledge's tasks are the local daemon's: its sessions are named there without their machine.
      if ((msg.type === 'task.cmd' && !msg.qid) || msg.type === 'action.run') machine = 'local';
      if (outgoing.type === 'task.cmd') { const o = outgoing.to ? splitId(outgoing.to) : null; if (o) outgoing = { ...outgoing, to: o.id }; const b = splitId(outgoing.by); if (b && outgoing.by !== LEDGE_GIVER) outgoing = { ...outgoing, by: b.id }; }
      if (msg.type === 'snapshot.request') { publish(); return; }
      const target = peers.get(machine);
      if (!available(target)) {
        if (msg.type === 'document.read') { documents.delete(msg.requestId); emit({ type: 'document.error', requestId: msg.requestId, path: msg.path, code: 'read_failed' }); }
        else emit({ type: 'error', ...('id' in msg ? { id: msg.id } : {}), message: `${target?.config.label ?? machine} is offline`, request: msg.type });
        return;
      }
      if (outgoing.type === 'session.launch') operations.set(machine, 'launch');
      target!.client.send(outgoing);
    },
    fleet: {
      primary: peers.get('local')!.client,
      subscribe(fn) { listeners.add(fn); return () => { listeners.delete(fn); }; }, machines: () => state, selected: () => selected,
      select(id) { if (!peers.has(id)) return; selected = id; publish(); },
      configure(raw) {
        const next = parseMachines(raw);
        // (parseMachines pins the local url, so the permanent local client, also used by the app updater, cannot change.)
        // Daemon-sourced: ask the daemon and wait for its broadcast, which `receive` applies. A closed socket would drop the request silently.
        if (source === 'daemon') {
          const local = peers.get('local')!.client;
          if (local.status() !== 'open') throw Object.assign(new Error('The local daemon is not connected'), { name: 'DaemonOffline' });
          local.send({ type: 'machines.set', machines: toWire(next) }); return;
        }
        localStorage.setItem(MACHINES_KEY, JSON.stringify(next));
        apply(next);
      },
      configured: () => configs,
      machinesSource: () => source,
      probe: ssh => probeMachine(configs[0]!.url!, ssh, { token: opts.token }),
      // The last try's error is forgotten: the machine is « connecting » until its next answer (a snapshot, or an error again).
      retry(id) { const p = peers.get(id); if (!p || !connected) return; p.error = undefined; p.client.connect(); publish(); },
      terminal(id, opts) { const origin = splitId(id); const m = state.find(x => x.id === origin?.machine); return origin && m ? terminalCommand(m, origin.id, opts) : null; },
      shell(id) {
        const origin = splitId(id); const m = state.find(x => x.id === origin?.machine);
        const s = m?.sessions.find(x => x.id === origin?.id);
        return m && s ? shellCommand(m, s.workdir ?? s.cwd) : null;
      },
      documentMachine(id) { return splitId(id)?.machine; },
      localSnapshot: () => peers.get('local')?.snapshot ?? null,
      sendTo(machine, msg) { const p = peers.get(machine); if (!available(p)) return false; p!.client.send(msg); return true; },
      onMachineMessage(fn) { machineMessages.add(fn); return () => { machineMessages.delete(fn); }; },
      projects: () => projects,
      setProjects(next, opts) {
        const valid = ProjectsSchema.parse(next);
        const local = peers.get('local')!.client;
        if (local.status() !== 'open') throw Object.assign(new Error('The local daemon is not connected'), { name: 'DaemonOffline' });
        // A daemon that knows projects sends them after its snapshot; one that never did would refuse projects.set as invalid.
        if (projects === null) throw Object.assign(new Error('Update the local Ledge daemon: it does not know projects'), { name: 'DaemonOutdated' });
        local.send({ type: 'projects.set', projects: valid, ...base(opts?.from) });
      },
      // Read again on each call (who is connected changes on paths that do not publish), the same Map while nothing changed.
      remoteProjects: () => { viewRemote(); return remoteView; },
      setRemoteProjects(machine, next, opts) {
        const valid = ProjectsSchema.parse(unqualifyRemote(machine, next));
        const p = peers.get(machine);
        if (machine === 'local' || !p || !available(p)) throw Object.assign(new Error(`${machine} is not connected`), { name: 'DaemonOffline' });
        const seen = remoteView.get(machine);
        if (seen?.status !== 'online') throw Object.assign(new Error(seen?.outdated === 'local' ? `Update the local Ledge daemon: it does not carry ${machine}'s projects over SSH` : `Update the Ledge daemon of ${machine}: it does not know projects`), { name: 'DaemonOutdated' });
        // Only that machine's folders, rules and placements may be added there: another machine's (this PC's `local` above all)
        // would come back to it as its own. What it already held on its own other machines stays.
        const stray = foreignTo(machine, next, remoteSeen.get(machine)?.projects ?? null);
        if (stray) throw Object.assign(new Error(`${stray.path} is not on ${machine}: a project of ${machine} only takes its folders`), { name: 'ForeignFolder' });
        p.client.send({ type: 'projects.set', projects: valid, ...base(opts?.from) });
      },
      orderSessions(project, ids) {
        const local = peers.get('local')!.client;
        if (local.status() !== 'open') throw Object.assign(new Error('The local daemon is not connected'), { name: 'DaemonOffline' });
        if (projects === null) throw Object.assign(new Error('Update the local Ledge daemon: it does not know projects'), { name: 'DaemonOutdated' });
        local.send({ type: 'sessions.order', project, ids: [...ids] });
      },
      island: () => island,
      setIsland(next) {
        const valid = IslandPrefsSchema.parse(next);
        const local = peers.get('local')!.client;
        if (local.status() !== 'open') throw Object.assign(new Error('The local daemon is not connected'), { name: 'DaemonOffline' });
        if (island === undefined) throw Object.assign(new Error('Update the local Ledge daemon: it does not know the island settings'), { name: 'DaemonOutdated' });
        local.send({ type: 'island.set', prefs: valid });
      },
      mobile: () => mobile,
      mobileError: () => mobileError,
      terminalHolders: () => holders,
      releaseTerminal(id) {
        const local = peers.get('local')!.client;
        if (local.status() !== 'open') throw Object.assign(new Error('The local daemon is not connected'), { name: 'DaemonOffline' });
        const origin = splitId(id);
        if (origin?.machine !== 'local') return;
        local.send({ type: 'terminal.release', id: origin.id });
      },
      tasks: () => taskList,
      usage: () => usage,
      operator: () => operatorNotices,
      operatorResults: () => operatorResults,
      prs: () => [...forgeStates].flatMap(([machine, st]) => st.prs.map(p => ({ ...p, machineId: machine }) as FleetPullRequest)),
      mine: () => [...forgeStates].flatMap(([machine, st]) => (st.mine ?? []).map(p => ({ ...p, machineId: machine }) as FleetPullRequest)),
      forges: () => [...forgeStates].flatMap(([machine, st]) => st.forges.map(f => ({ ...f, machineId: machine }) as FleetForgeStatus)),
      followed: () => [...forgeStates].flatMap(([machine, st]) => (st.followed ?? []).map(f => ({ ...f, machineId: machine }) as FleetFollowedSession)),
      onForge(cb) { forgeListeners.add(cb); return () => { forgeListeners.delete(cb); }; },
      routines: () => fleetRoutines(routineLists),
      onRoutines(cb) { routineListeners.add(cb); return () => { routineListeners.delete(cb); }; },
      routineCmd: (machineId, ask) => routineAsk(machineId, rid => ({ type: 'routine.cmd', rid, ...ask })),
      rereadRoutines(machineId) { const p = peers.get(machineId); if (p && available(p)) p.client.send({ type: 'routine.list', rid: `routines-${++routineSeq}` }); },
      routinePreview: (machineId, schedule) => routineAsk(machineId, rid => ({ type: 'routine.preview', rid, schedule })),
      prDetail(prId, machineId, opts = {}) {
        return forgeAsk<PrDetail>({ type: 'forge.detail', requestId: `forge-${Date.now()}-${++forgeSeq}`, prId, machineId, ...(opts.log ? { log: opts.log } : {}) });
      },
      prAct(prId, machineId, action) {
        return forgeAsk<{ command: string }>({ type: 'forge.act', requestId: `forge-${Date.now()}-${++forgeSeq}`, prId, machineId, action });
      },
      setUsageAlert(alert) {
        const prefs = UsagePrefsSchema.parse({ alert });
        // One threshold for every machine (M7): each daemon keeps its own copy, so each is told.
        // A machine away gets it when it comes back.
        // Every machine configured, heard from this run or not: one away gets it when it comes back.
        for (const [id, peer] of peers) {
          if (available(peer)) { peer.client.send({ type: 'usage.set', prefs }); owedPrefs.delete(id); }
          else owedPrefs.set(id, { prefs, at: Date.now(), was: usage.get(id)?.prefs.alert ?? owedPrefs.get(id)?.was ?? null });
        }
        keepOwed();
      },
      ackUsage(id) {
        // The same account on two machines: the same alert on both, put away on both.
        if (!acked.includes(id)) { acked.push(id); if (acked.length > ACKED_MAX) acked.splice(0, acked.length - ACKED_MAX); keepOwed(); }
        for (const [machine, u] of usage) {
          if (!u.alerts.some(a => a.id === id) || !available(peers.get(machine))) continue;
          ackSent.add(`${machine}|${id}`);
          peers.get(machine)!.client.send({ type: 'usage.ack', id });
        }
      },
      contextNear: () => contextNear,
      setContextNear(near) {
        const valid = ContextPrefsSchema.parse({ near });
        const local = peers.get('local')!.client;
        if (local.status() !== 'open') throw Object.assign(new Error('The local daemon is not connected'), { name: 'DaemonOffline' });
        if (contextNear === undefined) throw Object.assign(new Error('Update the local Ledge daemon: it does not know the context threshold'), { name: 'DaemonOutdated' });
        local.send({ type: 'context.set', prefs: valid });
      },
      // `send` always answers a broadcast, merged, within BROADCAST_TIMEOUT_MS: nothing more to wait for here.
      broadcast(to, text, rid = `broadcast-${Date.now()}-${++broadcastSeq}`) {
        return new Promise<BroadcastResult>(resolve => {
          const listen = (m: ServerMessage) => { if (m.type === 'session.broadcast.result' && m.rid === rid) { messages.delete(listen); resolve(m); } };
          messages.add(listen);
          api.send({ type: 'session.broadcast', rid, to, text });
        });
      },
      sendMobile(msg) {
        const local = peers.get('local')!.client;
        if (local.status() !== 'open') throw Object.assign(new Error('The local daemon is not connected'), { name: 'DaemonOffline' });
        if (mobile === undefined) throw Object.assign(new Error('Update the local Ledge daemon: it does not know mobile access'), { name: 'DaemonOutdated' });
        if (mobileError) { mobileError = undefined; listeners.forEach(fn => fn()); }
        local.send(msg);
      }
    }
  };
  publish();
  return api;
}
