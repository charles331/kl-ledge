import { z } from 'zod';
import { AskQuestionSchema, PendingSchema, TerminalAskSchema, SessionSchema, ToolSchema, OmpApprovalSchema, AgentWhereSchema, AdoptPathSchema } from './session.js';
import { ChatActionSchema } from './chat.js';
import { BROADCAST_LABEL_MAX, BROADCAST_SESSIONS_MAX } from './broadcast.js';
import { ExternalNameSchema } from './external.js';
import { OperatorNoticeSchema, OperatorResultSchema } from './operator.js';
import { ActionIdSchema } from './actions.js';
import { ATTACHMENTS_MAX, AttachmentCaptureSchema, AttachmentDataSchema, AttachmentErrorSchema, AttachmentGetSchema, AttachmentIdSchema, AttachmentPutSchema, AttachmentStoredSchema } from './attachments.js';
import { ReposInspectSchema, ReposInfoSchema } from './repos.js';
import { SessionCommandsSchema, SessionCommandsListingSchema } from './commands.js';
import { ModelsListSchema, ModelsListingSchema, ModelIdSchema, EffortSchema, SessionModelAcceptedSchema } from './models.js';
import { SessionModeSchema, SessionModeChangedSchema } from './modes.js';
import { ReposScanSchema, ReposFoundSchema } from './scan.js';
import { OpenRigBoardSchema, OpenRigBoardChangedSchema, OpenRigCardSchema, OpenRigCardDetailSchema, OpenRigNewsSeenSchema, OpenRigNewsSeenDoneSchema, OpenRigResultSeenSchema, OpenRigResultSeenDoneSchema, OpenRigArchiveAfterSchema, OpenRigArchiveAfterSetSchema, OpenRigArchiveSchema, OpenRigArchivedSchema, OpenRigRequestSchema, OpenRigRequestedSchema, OpenRigUnblockSchema, OpenRigUnblockedSchema, OpenRigNoteSchema, OpenRigNotedSchema, OpenRigAttachSchema, OpenRigAttachedSchema, OpenRigGateSetupSchema, OpenRigGateSetupDoneSchema, OpenRigPersonClassSchema, OpenRigPersonClassSetSchema, RigSeatNameSchema, OpenRigGraphSchema, OpenRigGraphStateSchema, OpenRigSnapshotsSchema, OpenRigSnapshotListSchema, OpenRigPermissionsSchema, OpenRigPermissionListSchema, OpenRigActSchema, OpenRigGoalRepliedSchema, OpenRigGoalReplySchema, OpenRigGoalSendSchema, OpenRigGoalSentSchema, OpenRigGoalsChangedSchema, OpenRigGoalsSchema, OpenRigMissionsChangedSchema, OpenRigMissionsSchema, OpenRigAnswerSchema, OpenRigAnsweredSchema, OpenRigAsksChangedSchema, OpenRigAsksSchema, OpenRigDoneSchema, OpenRigLaunchedSchema, OpenRigLaunchSchema, OpenRigReseatedSchema, OpenRigSeatsSchema, OpenRigSpecListSchema, OpenRigSpecsSchema, OpenRigStateMessageSchema, OpenRigStatusSchema } from './openrig.js';
import { OpenRigInfraAskSchema, OpenRigInfraStateSchema, OpenRigLogSchema, OpenRigLogTextSchema } from './openrigInfra.js';
import { OpenRigSpecDetailAskSchema, OpenRigSpecDetailedSchema, OpenRigSpecDuplicatedSchema, OpenRigSpecDuplicateSchema, OpenRigSpecListAskSchema, OpenRigSpecListedSchema, OpenRigSpecRemovedSchema, OpenRigSpecRemoveSchema, OpenRigSpecSearchedSchema, OpenRigSpecSearchSchema, OpenRigSpecValidatedSchema, OpenRigSpecValidateSchema } from './openrigSpecs.js';
import { OpenRigUpdateChangedSchema, OpenRigUpdateMessageSchema, OpenRigUpdateStateSchema } from './openrigUpdate.js';
import { OpenRigSeatAnswerSchema, OpenRigSeatAskSchema } from './openrigSeat.js';
import { OpenRigMapAskSchema, OpenRigMapStateSchema } from './openrigMap.js';
import { OpenRigRowSchema, OpenRigRowStateSchema, OpenRigQueueSchema, OpenRigQueueStateSchema } from './rigMessages.js';
import { OpenRigRoleDetailSchema, OpenRigRoleDuplicateSchema, OpenRigRoleDuplicatedSchema, OpenRigRoleFileContentSchema, OpenRigRoleFileSchema, OpenRigRoleListSchema, OpenRigRoleSchema, OpenRigRolesSchema, OpenRigRoleWriteSchema, OpenRigRoleWrittenSchema } from './openrigRoles.js';
import { DocumentReadSchema, DocumentContentSchema, DocumentErrorSchema } from './documents.js';
import { MockupsListSchema, MockupsListingSchema } from './mockups.js';
import { BrowserDialogAnswerSchema, BrowserDialogSchema, BrowserEnableSchema, BrowserEnabledSchema, BrowserFrameSchema, BrowserGiveSchema, BrowserHandSchema, BrowserInputSchema, BrowserLiveSchema, BrowserTakeSchema, BrowserUnwatchSchema, BrowserWatchSchema } from './browser.js';
import { TermExitSchema, TermInputSchema, TermOpenedSchema, TermOutputSchema, TermResizeSchema, TermShellSchema, TermSizeSchema, TermUnwatchSchema, TermWatchSchema } from './term.js';
import { SshAliasSchema } from './ssh.js';
import { MachinesSchema } from './machines.js';
import { PeerNameSchema, PeerStatusSchema } from './peer.js';
import { IslandPrefsSchema } from './island.js';
import { ProjectsSchema, SeenCloneSchema, SEEN_CLONES_MAX, SESSION_ORDER_MAX } from './projects.js';
import { ThreadItemSchema } from './thread.js';
import { DecidedBySchema, DecisionSchema, NOTE_MAX } from './decisions.js';
import { DeviceNameSchema, MobileRecoveryEventSchema, MobileStateSchema, RelayUrlSchema } from './mobile.js';
import { TaskCmdSchema, TaskResultSchema, TaskUpdatedSchema } from './tasks.js';
import { RoutineChangedSchema, RoutineCmdSchema, RoutineListedSchema, RoutineListSchema, RoutinePreviewedSchema, RoutinePreviewSchema, RoutineResultSchema } from './routines.js';
import { ReportAgentResultSchema, ReportAgentSchema, ReportCreatedSchema, ReportCreateSchema, ReportIgnoredSchema, ReportIgnoreSchema, ReportPreviewReplySchema, ReportPreviewSchema } from './report.js';
import { PacksDownloadSchema, PacksGalleryResultSchema, PacksShareSchema, PacksSharedSchema, PacksGallerySchema, PacksPreviewSchema, PacksExportedSchema, PacksExportSchema, PacksImageResultSchema, PacksImageSchema, PacksInspectedSchema, PacksInspectSchema, PacksInstalledSchema, PacksInstallSchema, PacksListedSchema, PacksListSchema, PacksRemovedSchema, PacksRemoveSchema, PacksUploadedSchema, PacksUploadSchema } from './packs.js';
import { BrainAddSchema, BrainAnswerSchema, BrainListSchema, BrainNoteSchema, BrainResultSchema } from './brain.js';
import { UsageAckSchema, UsageSetSchema, UsageStateMessageSchema } from './usage.js';
import { SessionAsideAskSchema, SessionAsideSchema } from './aside.js';
import { AgentsInstallSchema, AgentsInstalledSchema, AgentsListingSchema, AgentsStatusSchema } from './agents.js';
import { ForgeActReplySchema, ForgeActSchema, ForgeDetailReplySchema, ForgeDetailSchema, ForgeStateMessageSchema } from './forge.js';
import { ContextPrefsMessageSchema, ContextSetSchema, HandoverBriefSchema, HandoverResultSchema, HandoverShowSchema, SessionHandoverResultSchema, SessionHandoverSchema } from './handover.js';

export const PROTOCOL_PORT = 47831;

export { RefusalCodeSchema, type RefusalCode } from './refusal.js';

export const SessionEventSchema = z.object({
  name: z.enum(['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PermissionRequest', 'Notification', 'Stop', 'SessionEnd', 'PaneChanged', 'PaneGone', 'PanePrompt', 'PaneIdle', 'InjectFailed', 'Decided', 'PostToolUse', 'PostToolUseFailure', 'StopFailure', 'SubagentStart', 'SubagentStop', 'PaneTitle', 'Renamed', 'NativeRequest', 'AgentMessage', 'QueueUpdate', 'PaneUnreadable', 'PaneReadable', 'PaneMode',
    /** Claude Code: an MCP server's form or link (`tool` the server, `toolInput` its mode, link and fields), its answer (`text`: accept,
     *  decline or cancel, never what was typed), a call auto mode refused. */
    'Elicitation', 'ElicitationResult', 'PermissionDenied',
    /** The daemon's own: the agent waits on a window Ledge does not read (`text` what it announced, `terminal`), and no longer does. */
    'AgentWaits', 'AgentWaitOver']),
  at: z.string().datetime(),
  source: z.enum(['hook', 'pane', 'daemon']),
  tool: z.string().optional(),
  text: z.string().optional(),
  options: z.array(z.string()).optional(),
  /** Each option's description, by index ('' when it has none); left out when no option has one. */
  optionDetails: z.array(z.string()).optional(),
  kind: z.enum(['question', 'permission', 'plan', 'diff']).optional(),
  /** Notification: Claude Code's `notification_type` (permission_prompt, idle_prompt, elicitation_dialog, …), as it named it. */
  notice: z.string().max(60).optional(),
  /** PanePrompt: what to review in full before deciding (a plan read in the terminal), when `text` is its summary. */
  body: z.string().optional(),
  /** PanePrompt: per-request offer overrides when a specific dialog does not support `always` or a refusal `note`. */
  noAlways: z.literal(true).optional(),
  /** PanePrompt: the dialog offers to switch the session to auto mode (Pending `autoMode`). */
  autoMode: z.literal(true).optional(),
  /** Decided: an `accept` that switched the session to auto mode (`toAuto` on `session.decide`). */
  toAuto: z.literal(true).optional(),
  noNote: z.literal(true).optional(),
  /** AgentWaits, PanePrompt: only the terminal answers it (Pending `terminal`). */
  terminal: TerminalAskSchema.optional(),
  /** PanePrompt: the alert this same request was shown under while it was not read (Pending `announced`). */
  announced: z.string().optional(),
  /** AgentWaitOver: the agent is at its prompt. */
  atRest: z.literal(true).optional(),
  exitCode: z.number().int().nullable().optional(),
  /** SessionStart: the agent restarted from an empty conversation (Claude Code's `/clear`, `/new`), so what Ledge shows of the old one goes. */
  cleared: z.literal(true).optional(),
  /** SessionStart: the conversation begins empty, whether the agent was launched or left another one (Codex says the same of both). */
  fresh: z.literal(true).optional(),
  helperId: z.string().optional(),
  /** The helper's description, once known (Claude Code: its `.meta.json`, written after SubagentStart). */
  task: z.string().optional(),
  /** PostToolUseFailure: the user interrupted the turn (Esc); Claude then waits for input with no Stop. */
  interrupt: z.boolean().optional(),
  /** UserPromptSubmit, PostToolUse: the images the prompt or the tool result carried, by attachment id. */
  attachments: z.array(AttachmentIdSchema).max(ATTACHMENTS_MAX).optional(),
  /** PostToolUse: some of the result's images were not kept. */
  imagesDropped: z.boolean().optional(),
  /** QueueUpdate: OMP's queue as it stands. */
  queue: z.array(z.object({ text: z.string(), mode: z.enum(['steer', 'follow_up']) })).optional(),
  /** AgentMessage: the harness's own message, its text so far (`streaming`) or whole. `messageId` is unique for the session's life. */
  messageId: z.string().optional(), streaming: z.boolean().optional(),
  /** NativeRequest: the dialog's id, and OMP's `ask` questions when it is one. PreToolUse of a Claude Code AskUserQuestion that is
   *  a form (several questions, or one taking several answers): its tool call's id and its questions. */
  requestId: z.string().optional(), questions: z.array(AskQuestionSchema).optional(),
  /** Stop: its text is already in the thread as AgentMessage cards, which the reply card must not repeat. */
  streamed: z.boolean().optional(),
  /** Native tracking (spec 2026-10-13 §2): the harness's id of the tool call, so its result lands on the same row. */
  toolUseId: z.string().optional(),
  /** The tool's input as the harness gave it, every string capped by the hook. */
  toolInput: z.record(z.string(), z.unknown()).optional(),
  /** PostToolUse: the id the harness gave a call it left running in the background (Claude Code's `backgroundTaskId`, issue #1). */
  backgroundTaskId: z.string().optional(),
  /** PostToolUse: the result as text; SubagentStop: nothing (the report travels in `text`). */
  output: z.string().optional(),
  durationMs: z.number().nonnegative().optional(),
  /** PostToolUseFailure: the harness's error message. */
  error: z.string().optional(),
  /** The session's transcript, or the helper's on SubagentStop; the daemon reads its tail for the agent's messages. */
  transcriptPath: z.string().optional(),
  /** Decided: what was chosen when the daemon knows it. */
  decision: DecisionSchema.optional(),
  /** Decided: the request was refused by Ledge closing the session (its interrupt keys), not by the user's answer. */
  byClose: z.literal(true).optional(),
  /** Decided: who answered, when the daemon typed it (absent: answered in the terminal, or an older daemon). */
  by: DecidedBySchema.optional(),
  /** A hook's `permission_mode` (Claude Code, Codex); PaneMode: the mode the pane's mode line shows, in the same words. */
  permissionMode: z.string().max(40).optional(),
  /** Decided: the note the daemon typed with a `deny` (not set when it could not be typed). */
  note: z.string().max(NOTE_MAX).optional(),
  /** Decided: that note went to the agent as its next prompt, after the refusal (Claude Code's and Codex's key plans); a plan's
   *  note in Claude Code, Cursor's and agy's are typed in the dialog and make no prompt. */
  notePrompt: z.literal(true).optional(),
  /** The agent's own session id when the hook names it, so the daemon can resume that conversation. */
  agentSessionId: z.string().optional()
});
export type SessionEvent = z.infer<typeof SessionEventSchema>;

/** A folder a session ran in, for the launch form; `lastAt` is its latest session's start. */
export const RecentSchema = z.object({ cwd: z.string().min(1), project: z.string().min(1), lastAt: z.string().datetime() });
export type Recent = z.infer<typeof RecentSchema>;

/** A release version as the tag gives it, without the `v` and without a pre-release suffix. */
export const SEMVER = /^\d+\.\d+\.\d+$/;
/** A front asks a machine's daemon to answer at once (lot 7d): the round trip is the machine's latency. */
export const PingSchema = z.object({ type: z.literal('ping'), requestId: z.string().min(1).max(100), machineId: z.string().optional() });
/** The answer, with the same `requestId`; `machineId` is set by the fleet. `error`: the fleet's `offline` (it dropped) or `outdated` (its daemon has no `ping`), nothing sent. */
export const PongSchema = z.object({ type: z.literal('pong'), requestId: z.string(), machineId: z.string().optional(), error: z.enum(['offline', 'outdated']).optional() });
export type Ping = z.infer<typeof PingSchema>;
export type Pong = z.infer<typeof PongSchema>;

/** What the daemon knows of itself (spec 2026-10-12 auto-update §6): its version, how it was installed, whether it runs
 *  as the systemd service, and the command a person runs by hand when it cannot update itself. */
export const DaemonInfoSchema = z.object({ version: z.string(), install: z.enum(['npm', 'git', 'unknown']), systemd: z.boolean(), manual: z.string().optional(), archive: z.boolean().optional(),
  /** Takes `model` and `effort` on `session.launch` and answers `models.list` (#58). */ models: z.boolean().optional(),
  /** Drives OMP over its RPC: launching `omp` sessions is possible when the binary is there (`models.list` says so). */ omp: z.boolean().optional(),
  /** Takes `session.model`: a live session's model and effort changed (#58, lot 2). */ modelSwitch: z.boolean().optional(),
  /** Takes `session.adopt`: « Rattacher à Ledge » (spec 2026-12-01 rattacher). */ adopt: z.boolean().optional(),
  /** Answers `session.commands`: the slash commands a session's agent offers. */ commands: z.boolean().optional(),
  /** Takes `/peer` links and answers `peer.status` and `peer.name.set` (cross-machine sessions, spec 2026-12-02). */ peer: z.boolean().optional(),
  /** Takes `approval` on an OMP `session.launch` (auto mode). */ ompApproval: z.boolean().optional(),
  /** Takes `projects.clones` (#160): a client (the fleet) sends it only when this is set. */ clones: z.boolean().optional(),
  /** Its `/ssh/<alias>` link carries the other machine's `projects` and `projects.set` (#185). Without it, that machine's projects
   *  never arrive however recent its Ledge: the front then blames this daemon, not the other machine. */ sshProjects: z.boolean().optional(),
  /** Follows Antigravity CLI (`agy`) sessions: a `session.launch` with `tool: 'agy'` is understood (an older daemon refuses it). */ agy: z.boolean().optional(),
  /** Answers `packs.list` and `packs.image`: the packs of its `~/.ledge/packs`. */ packs: z.boolean().optional(),
  /** Answers `packs.upload`, `packs.inspect`, `packs.install`, `packs.export` and `packs.remove`, and reads `upload` on `packs.image`
   *  (packs, étape 1 « Fichier »); without it a front offers none of them and says this Ledge is too old. */ packsFile: z.boolean().optional(),
  /** Answers `packs.gallery`, `packs.preview` and `packs.download`, and says where a listed pack came from (packs, étape 2 « Galerie »). */
  packsGallery: z.boolean().optional(),
  /** Answers `packs.share` (packs, étape 3 « Partage »). */ packsShare: z.boolean().optional(),
  /** Node's `process.platform`: `win32` is native Windows, where a front hides what that mode does not offer yet (absent from older daemons). */ platform: z.string().optional(),
  /** Its home folder, so a client shows the folders under it as `~` (absent from older daemons). */ home: z.string().optional(), mobile: z.boolean().optional(),
  /** Answers `openrig.status` and `openrig.act`: drives OpenRig on its machine. */ openrig: z.boolean().optional(),
  /** Answers `openrig.roles`, `openrig.role` and `openrig.roleFile`: reads OpenRig's roles (agent specs). */ openrigRoles: z.boolean().optional(),
  /** Answers `openrig.graph`, `openrig.snapshots`, `openrig.permissions`, `openrig.queue` and `openrig.role.duplicate`, and takes the actions `rig.snapshot`, `rig.permissions` and `rig.start` with a `snapshot` (lot 7a):
   *  a client (the fleet) sends none of them to a daemon without it. */ openrigRig: z.boolean().optional(),
  /** Takes the action `rig.policy` (lot 7c): a client (the fleet) sends it only when this is set. */ openrigPolicy: z.boolean().optional(),
  /** Takes `rig.start` with `fresh` (lot 7d): a client (the fleet) sends it only when this is set. */ openrigFresh: z.boolean().optional(),
  /** Answers `ping` with `pong`: a client measures the round trip to this machine (lot 7d). */ ping: z.boolean().optional(),
  /** Answers `openrig.row`: a queue row's state, for the OpenRig task cards of a thread. */ openrigRows: z.boolean().optional(),
  /** Answers `openrig.asks` and `openrig.answer`: what OpenRig asks the person, and their answers (« À toi »). */ openrigAsks: z.boolean().optional(),
  /** Answers `openrig.goal.send`, `openrig.goals` and `openrig.goal.reply`: goals given to Max (lot 2). */ openrigGoals: z.boolean().optional(),
  /** Answers `openrig.missions`: the operator's thread's « Missions » card (#54). */ openrigMissions: z.boolean().optional(),
  /** Answers `openrig.board`, `openrig.card`, `openrig.request`, `openrig.unblock`, `openrig.note` and `openrig.gate.setup`: the Missions board and the gate (#162). */ openrigBoard: z.boolean().optional(),
  /** Answers `openrig.newsSeen` and `openrig.resultSeen`, and sends `operator.state.results` (suivi des demandes, 2A/3A); without it a front sends neither. */ openrigNews: z.boolean().optional(),
  /** Sends the gate's `person` (its delivery class) and answers `openrig.personClass` (8B); without it a front offers no switch to B. */ openrigPersonClass: z.boolean().optional(),
  /** Answers `mockups.list`, serves `/mockup/<key>/…`, and sends `BoardCard.mockups` and the card detail's `mockups`; without it a front shows no mockups. */ mockups: z.boolean().optional(),
  /** Answers `openrig.attach`, and reads `row` on `openrig.unblock` and `openrig.note` and `to` on the latter (#217); without it a front sends none of them. */ openrigTasks: z.boolean().optional(),
  /** Answers `openrig.archive` and `openrig.archiveAfter`, and says its delay in `openrig.boardChanged`: the board's archive. */ openrigArchive: z.boolean().optional(),
  /** Answers `openrig.infra` and `openrig.log`: « OpenRig › Infrastructure » (#164). */ openrigInfra: z.boolean().optional(),
  /** Answers `openrig.specList`, `openrig.specDetail`, `openrig.specValidate`, `openrig.specSearch`, `openrig.specDuplicate` and `openrig.specRemove`: « OpenRig › Spécifications » (#164). */ openrigSpecs: z.boolean().optional(),
  /** Answers `openrig.update` and sends `openrig.updateChanged`: OpenRig's update and the backups of its data (#164). */ openrigUpdate: z.boolean().optional(),
  /** Answers `openrig.seatAsk`: the gestures on one agent's seat, « OpenRig › Topologie » (#164). */ openrigSeats: z.boolean().optional(),
  /** Answers `openrig.map`: the teams, their links and the open tasks, « OpenRig › Topologie » (#164). */ openrigMap: z.boolean().optional(),
  /** Answers `openrig.role.write`: writes the coordinator's role (#163). */ openrigRoleWrite: z.boolean().optional(),
  /** Takes `session.broadcast` (its `ledge bridge` too, on this machine): a client sends it only when this is set. */ broadcast: z.boolean().optional(),
  /** Sends `browser.live` and answers `browser.watch`, `browser.unwatch` and `browser.enable`: the agent's browser, live. */ browserLive: z.boolean().optional(),
  /** Takes `browser.take`, `browser.give`, `browser.input` and `browser.dialog.answer`: the user's hand on the agent's page. */ browserHand: z.boolean().optional(),
  /** Answers `term.watch` and `term.shell`: the pane and the shells as a tmux control stream, xterm.js the only emulator. */ terminalStream: z.boolean().optional(),
  /** Sends `usage.state` (each harness's account limits, the alerts, the threshold) and takes `usage.set` and `usage.ack`. */ usage: z.boolean().optional(),
  /** `term.watch` also streams an OpenRig seat (`@` in its tmux name), through a control client on the seat's own tmux server.
   *  Without it, a front keeps a seat on the pseudo-terminal: an older daemon answers its watch `failed`. */ terminalStreamSeats: z.boolean().optional(),
  /** Sends `forge.state` and answers `forge.detail` and `forge.act`: the pull and merge requests of its sessions' branches (lot 8a). */ forge: z.boolean().optional(),
  /** Answers `routine.list`, `routine.cmd` and `routine.preview`, and sends `routine.changed` (spec 2026-11-23 routines). */ routines: z.boolean().optional(),
  /** Answers a grouped `routine.cmd` (`others`) all or nothing: a client sends one only to a daemon that says it. */ routineGroups: z.boolean().optional(),
  /** Takes `session.aside` (#41): a Claude Code session's `/btw`, answered as an aside, not a thread item. */ aside: z.boolean().optional(),
  /** Takes `session.label`: a session's nickname, kept with it. A client sends one only to a daemon that says it. */ sessionLabel: z.boolean().optional(),
  /** Takes `daemon.stop` (native Windows, which has no SIGTERM): Desktop sends it only to a daemon that says it. */ daemonStop: z.boolean().optional(),
  /** Answers `agents.status` and `agents.install`: native Windows installs Claude Code and Codex per user. */ agents: z.boolean().optional(),
  /** Its launcher answers `shell --nonce <N> <dir>` (#299): a free shell started through it gets the shell integration (OSC 633). */ freeShell: z.boolean().optional() });
export type DaemonInfo = z.infer<typeof DaemonInfoSchema>;
export const UpdateFailureSchema = z.enum(['git-install', 'no-systemd', 'sessions-at-risk', 'npm-failed', 'busy']);
/**
 * `setup` on a failed update: npm installed the version, then its `ledge setup` failed, and the daemon was not restarted
 * (run-update.ts). It rides on `reason: 'no-systemd'`, which a reader older than the field already shows with its command:
 * a new reason would make such a reader drop the whole message.
 */
export const SetupFailedSchema = z.literal(true).optional();
export type UpdateFailure = z.infer<typeof UpdateFailureSchema>;

export const ServerMessageSchema = z.discriminatedUnion('type', [
  AgentsListingSchema,
  AgentsInstalledSchema,
  BrowserLiveSchema,
  BrowserFrameSchema,
  BrowserEnabledSchema,
  BrowserHandSchema,
  BrowserDialogSchema,
  TermOpenedSchema,
  TermOutputSchema,
  TermSizeSchema,
  TermExitSchema,
  SessionModelAcceptedSchema,
  SessionModeChangedSchema,
  DocumentContentSchema,
  DocumentErrorSchema,
  MockupsListingSchema,
  AttachmentStoredSchema,
  AttachmentDataSchema,
  AttachmentErrorSchema,
  ReposInfoSchema,
  ReposFoundSchema,
  ModelsListingSchema,
  SessionCommandsListingSchema,
  PongSchema,
  OpenRigStateMessageSchema,
  OpenRigRowStateSchema,
  OpenRigGraphStateSchema,
  OpenRigSnapshotListSchema,
  OpenRigPermissionListSchema,
  OpenRigQueueStateSchema,
  OpenRigDoneSchema,
  OpenRigSpecListSchema,
  OpenRigLaunchedSchema,
  OpenRigReseatedSchema,
  OpenRigRoleListSchema,
  OpenRigRoleDetailSchema,
  OpenRigRoleFileContentSchema,
  OpenRigRoleDuplicatedSchema,
  OpenRigRoleWrittenSchema,
  OpenRigAsksChangedSchema,
  OpenRigAnsweredSchema,
  OpenRigGoalSentSchema,
  OpenRigGoalsChangedSchema,
  OpenRigMissionsChangedSchema,
  OpenRigBoardChangedSchema,
  OpenRigCardDetailSchema,
  OpenRigNewsSeenDoneSchema,
  OpenRigResultSeenDoneSchema,
  OpenRigArchiveAfterSetSchema,
  OpenRigArchivedSchema,
  OpenRigInfraStateSchema,
  OpenRigLogTextSchema,
  OpenRigSpecListedSchema,
  OpenRigSpecDetailedSchema,
  OpenRigSpecValidatedSchema,
  OpenRigSpecSearchedSchema,
  OpenRigSpecDuplicatedSchema,
  OpenRigSpecRemovedSchema,
  OpenRigUpdateStateSchema,
  OpenRigUpdateChangedSchema,
  OpenRigSeatAnswerSchema,
  OpenRigMapStateSchema,
  OpenRigRequestedSchema,
  OpenRigUnblockedSchema,
  OpenRigNotedSchema,
  OpenRigAttachedSchema,
  OpenRigGateSetupDoneSchema,
  OpenRigPersonClassSetSchema,
  OpenRigGoalRepliedSchema,
  /** `recents`: the folders of past sessions, most recent first. `launcher`: the command that runs `ledge` inside WSL
   *  (`[node, cli]`), so the overlay can attach a terminal to a session with `<launcher> attach <id>`. `daemon`: absent
   *  from daemons older than the auto-update. */
  z.object({ type: z.literal('snapshot'), sessions: z.array(SessionSchema), recents: z.array(RecentSchema).optional(), launcher: z.array(z.string()).optional(), daemon: DaemonInfoSchema.optional(), sshAlias: SshAliasSchema.optional() }),
  z.object({ type: z.literal('session.updated'), session: SessionSchema }),
  /** OMP: the instructions taken back from its queue by an interrupt that restores it; the asker puts them back in its draft. */
  z.object({ type: z.literal('session.queue.restored'), id: z.string(), texts: z.array(z.string()),
    /** The same instructions with the images they carried; `imagesDropped`: some images could not be put back. */
    entries: z.array(z.object({ text: z.string(), attachments: z.array(AttachmentIdSchema).optional() })).optional(), imagesDropped: z.boolean().optional() }),
  z.object({ type: z.literal('session.removed'), id: z.string() }),
  z.object({ type: z.literal('session.preview'), id: z.string(), lines: z.array(z.string()) }),
  /** A session's thread, on request (spec 2026-10-13 §5); then each created or updated item, broadcast. */
  z.object({ type: z.literal('session.thread'), id: z.string(), items: z.array(ThreadItemSchema) }),
  z.object({ type: z.literal('session.thread.item'), id: z.string(), item: ThreadItemSchema }),
  SessionAsideSchema,
  /** Answer to the requester of a `session.launch`: the session exists (its `session.updated` is broadcast as usual). */
  z.object({ type: z.literal('session.launched'), id: z.string() }),
  /** Answer to the requester of a `session.adopt`: the session is Ledge's now; on `resume` the requester opens its terminal. */
  z.object({ type: z.literal('session.adopted'), id: z.string(), path: AdoptPathSchema }),
  z.object({ type: z.literal('recents'), recents: z.array(RecentSchema) }),
  /** Answer to the requester of a `folder.list` or `folder.create`: `path` resolved (`~` expanded), `parent` null at the
   *  root, `entries` its subfolders by name (hidden ones left out). A failure keeps the asked path and says why in `error`,
   *  never in an `error` message, which the launch form reads as a failed launch. */
  z.object({ type: z.literal('folder.listing'), path: z.string(), parent: z.string().nullable(), entries: z.array(z.string()), error: z.string().optional(),
    /** The request this answers, when it carried one. */ requestId: z.string().optional(),
    /** Those `entries` that are Git repositories, with their branch (the short commit when HEAD is detached) and (#160) their
     *  origin normalised like `FoundRepo.remote`, absent without one or from an older daemon. */
    repos: z.array(z.object({ name: z.string(), branch: z.string(), remote: z.string().optional() })).optional() }),
  /** What an `action.run` came to: `row` the action as the daemon resolved it (its summary, its risk); `reason` why it was not
   *  done, with `code` (`refused`: not possible now; `agent`: a session may not run it; `confirm_required`: destructive, ask
   *  again; `failed`: the handler turned it down; a free string, as an `error`'s). */
  z.object({ type: z.literal('action.result'), rid: z.string(), action: z.string().min(1).max(40), row: ChatActionSchema.optional(), reason: z.string().optional(), code: z.string().optional() }),
  /** #40: the chat left Ledge. An older front's `chat.ask` or `chat.route` is answered with this, so it stops waiting (D12). */
  z.object({ type: z.literal('chat.error'), qid: z.string(), message: z.string() }),
  /** The daemon updating itself: npm is running, then the service restarts (the socket closes right after). */
  z.object({ type: z.literal('update.progress'), version: z.string(), step: z.enum(['installing', 'restarting']) }),
  /** Nothing was changed, unless `setup` (the version is installed, its setup failed). `detail`: the useful end of npm's or setup's output; `command`: what the person can run instead. */
  z.object({ type: z.literal('update.failed'), version: z.string(), reason: UpdateFailureSchema, detail: z.string().optional(), command: z.string().optional(), setup: SetupFailedSchema }),
  /** The shared machines list (spec 2026-10-14 §5), sent to local clients only. */
  z.object({ type: z.literal('machines'), machines: MachinesSchema }),
  /** The local daemon's projects and folder rules (spec 2026-10-16 build §5), sent to local clients only. */
  /** `rev`: this set's revision (absent from older daemons); a `projects.set` built on it names it as `base`. */
  z.object({ type: z.literal('projects'), projects: ProjectsSchema, rev: z.string().max(64).optional() }),
  /** The island's settings shared by the local fronts; null until a front sets them (the island then sends its own). Local clients only. */
  z.object({ type: z.literal('island'), prefs: IslandPrefsSchema.nullable() }),
  /** Mobile access (lot 3), after the island in each snapshot and on every change. Local clients only. */
  z.object({ type: z.literal('mobile'), state: MobileStateSchema }),
  /** A passkey recovery as it happens (docs/contracts/mobile-passkey-recover-contract.md), for the local fronts' toast; the lasting trace is in `mobile`. */
  z.object({ type: z.literal('mobile.recovery') }).merge(MobileRecoveryEventSchema),
  /** The sessions a phone types into (« Téléphone au clavier »), after each snapshot and each change; `device` is its label. */
  z.object({ type: z.literal('terminal.holders'), holds: z.array(z.object({ id: z.string(), device: z.string() })) }),
  /** The daemon's immediate answer to a `session.message`: delivered (`accepted`), held for later (`queued`), left to Claude's own SendMessage (`native`), or refused with a `reason`;
   *  `held`: for a session on another machine, kept in this daemon's outbox until that machine answers (`reason` says why it waits). */
  z.object({ type: z.literal('message.ack'), rid: z.string(), outcome: z.enum(['accepted', 'queued', 'native', 'refused', 'held']), reason: z.string().optional(),
    /** Why, for a refusal a sender reads in its own language (`key_reused`); a free string, so an older front ignores a new one. */ code: z.string().optional(),
    /** The values a `code`'s text is written with (`PEER_TEXT`: the machine, the known machines…). */ args: z.record(z.string(), z.string().max(300)).optional(),
    /** A broadcast's per-recipient outcome, by name. */ recipients: z.object({ sent: z.array(z.string()), refused: z.array(z.object({ name: z.string(), reason: z.string() })) }).optional() }),
  /** The answer to a `session.broadcast`: who got it (`sent`) and who did not; `reason`: the whole broadcast was refused. */
  z.object({ type: z.literal('session.broadcast.result'), rid: z.string(), sent: z.array(z.object({ id: z.string(), name: z.string() })), refused: z.array(z.object({ name: z.string(), reason: z.string() })), reason: z.string().optional() }),
  /** The answer to a `message.read`: the body with its sender, target and time, or the refusal's `reason`. */
  z.object({ type: z.literal('message.body'), id: z.string(), from: z.string().optional(), to: z.string().optional(), at: z.string().optional(), text: z.string().optional(), reason: z.string().optional() }),
  TaskResultSchema,
  ReportPreviewReplySchema, ReportCreatedSchema, ReportIgnoredSchema, ReportAgentResultSchema,
  SessionHandoverResultSchema,
  ContextPrefsMessageSchema,
  UsageStateMessageSchema,
  ForgeStateMessageSchema,
  ForgeDetailReplySchema,
  ForgeActReplySchema,
  HandoverResultSchema,
  TaskUpdatedSchema,
  BrainResultSchema,
  PacksListedSchema, PacksImageResultSchema, PacksUploadedSchema, PacksInspectedSchema, PacksInstalledSchema, PacksExportedSchema, PacksRemovedSchema, PacksGalleryResultSchema, PacksSharedSchema,
  /** Routines (spec 2026-11-23): the list, a command's answer, and every change to every front. */
  RoutineListedSchema, RoutineResultSchema, RoutineChangedSchema, RoutinePreviewedSchema,
  /** The answer to a `peer.status`: the other machines, their links and their sessions (spec 2026-12-02-cross-machine-sessions). */
  z.object({ type: z.literal('peer.status.result'), requestId: z.string(), name: PeerNameSchema, machines: z.array(PeerStatusSchema).max(100),
    /** The name this machine takes when none is set: its hostname, reduced. */ hostname: PeerNameSchema.optional() }),
  /** The same, to every local front, each time a link, an identity, the name or what waits changes. */
  z.object({ type: z.literal('peer.state'), name: PeerNameSchema, hostname: PeerNameSchema, machines: z.array(PeerStatusSchema).max(100) }),
  /** The answer to a `peer.name.set`: the name now in use, or why the one asked was refused (`name_invalid`). */
  z.object({ type: z.literal('peer.name.result'), requestId: z.string(), ok: z.boolean(), name: PeerNameSchema, code: z.string().optional() }),
  /** The answer to a `peer.identity.accept`: how many waiting items left for the new daemon or were dropped, or why nothing
   *  was done (`machine_unknown`, `identity_none`: that machine has no identity change waiting). */
  z.object({ type: z.literal('peer.identity.result'), requestId: z.string(), ok: z.boolean(), sent: z.number().int().min(0), dropped: z.number().int().min(0), code: z.string().optional() }),
  /** The operator's notices, broadcast on change and in the snapshot. */
  z.object({ type: z.literal('operator.state'), notices: z.array(OperatorNoticeSchema).max(50),
    /** 3A: the delivered requests the island says once; absent from an older daemon. */ results: z.array(OperatorResultSchema).max(20).optional() }),
  z.object({ type: z.literal('error'), message: z.string(), id: z.string().optional(), /** Le type du message client refusé. */ request: z.string().optional(),
    /** Le `requestId` du message refusé, quand il en portait un : le front qui l'attend sait que sa demande a échoué. */ requestId: z.string().optional(),
    /** Ce que le front doit reconnaître au-delà du texte (NOTE_NOT_TYPED) ; une chaîne libre, qu'un front plus ancien ignore. */ code: z.string().optional() })
]);
export type ServerMessage = z.infer<typeof ServerMessageSchema>;
export type MessageAck = Extract<ServerMessage, { type: 'message.ack' }>;

/** The longest text and summary a `session.message` may carry (as `chat.route` caps a routed text). */
export const MESSAGE_MAX = 20000;
export const SUMMARY_MAX = 500;

/** A card's rows to act on (#24), indexes into the turn's list, each once. */

export const ClientMessageSchema = z.discriminatedUnion('type', [
  AgentsStatusSchema,
  AgentsInstallSchema,
  BrowserWatchSchema,
  BrowserUnwatchSchema,
  BrowserEnableSchema,
  BrowserTakeSchema,
  BrowserGiveSchema,
  BrowserInputSchema,
  BrowserDialogAnswerSchema,
  TermWatchSchema,
  TermShellSchema,
  TermUnwatchSchema,
  TermInputSchema,
  TermResizeSchema,
  DocumentReadSchema,
  MockupsListSchema,
  AttachmentPutSchema,
  AttachmentCaptureSchema,
  AttachmentGetSchema,
  ReposInspectSchema,
  ReposScanSchema,
  ModelsListSchema,
  SessionCommandsSchema,
  PingSchema,
  OpenRigStatusSchema,
  OpenRigRowSchema,
  OpenRigActSchema,
  OpenRigSpecsSchema,
  OpenRigLaunchSchema,
  OpenRigSeatsSchema,
  OpenRigRolesSchema,
  OpenRigGraphSchema,
  OpenRigSnapshotsSchema,
  OpenRigPermissionsSchema,
  OpenRigQueueSchema,
  OpenRigRoleSchema,
  OpenRigRoleFileSchema,
  OpenRigRoleDuplicateSchema,
  OpenRigRoleWriteSchema,
  OpenRigAsksSchema,
  OpenRigAnswerSchema,
  OpenRigGoalSendSchema,
  OpenRigGoalsSchema,
  OpenRigMissionsSchema,
  OpenRigBoardSchema,
  OpenRigCardSchema,
  OpenRigNewsSeenSchema,
  OpenRigResultSeenSchema,
  OpenRigArchiveAfterSchema,
  OpenRigArchiveSchema,
  OpenRigInfraAskSchema,
  OpenRigLogSchema,
  OpenRigSpecListAskSchema,
  OpenRigSpecDetailAskSchema,
  OpenRigSpecValidateSchema,
  OpenRigSpecSearchSchema,
  OpenRigSpecDuplicateSchema,
  OpenRigSpecRemoveSchema,
  OpenRigUpdateMessageSchema,
  OpenRigSeatAskSchema,
  OpenRigMapAskSchema,
  OpenRigRequestSchema,
  OpenRigUnblockSchema,
  OpenRigNoteSchema,
  OpenRigAttachSchema,
  OpenRigGateSetupSchema,
  OpenRigPersonClassSchema,
  OpenRigGoalReplySchema,
  /** The overlay starts a session: `cwd` is a WSL path (`~` allowed), `name` a preferred bot name (the daemon picks a
   *  free one otherwise), `prompt` the agent's first instruction, `continue` resumes the folder's last conversation.
   *  `qid` named a chat card's turn: the chat left Ledge (#40), so the daemon refuses it (an older front, D12). */
  z.object({ type: z.literal('session.launch'), tool: ToolSchema, cwd: z.string().min(1), name: z.string().optional(), prompt: z.string().optional(), continue: z.boolean().optional(), qid: z.string().min(1).optional(),
    /** Folders in addition to `cwd` (Claude: `--add-dir`); resolved like `cwd`. */ dirs: z.array(z.string().min(1)).max(20).optional(),
    /** The agent's model and effort (#58), the agent's own default when left out. */
    model: ModelIdSchema.optional(), effort: EffortSchema.optional(),
    /** OMP only: its approval mode, `always-ask` when left out. */ approval: OmpApprovalSchema.optional(),
    /** Routing by the fleet, removed before the message reaches the daemon. */ machineId: z.string().optional() }),
  /** The launch form's folder browser: list a folder's subfolders (home when no `path`), or make `name` inside `parent`
   *  and list it. Both are answered with a `folder.listing`. */
  z.object({ type: z.literal('folder.list'), path: z.string().optional(),
    /** Routing by the fleet, removed before the message reaches the daemon. */ machineId: z.string().optional(),
    /** Copied into the `folder.listing` that answers; the fleet relays only that listing, from the machine asked. */ requestId: z.string().min(1).max(100).optional() }),
  z.object({ type: z.literal('folder.create'), parent: z.string().min(1), name: z.string().min(1),
    /** As for `folder.list`: routing by the fleet, and the request its `folder.listing` answers. */ machineId: z.string().optional(), requestId: z.string().min(1).max(100).optional() }),
  /** `steer`: OMP only, redirect the turn running now instead of queueing the text after it. */
  /** A form of questions (OMP's `ask`, a Claude Code AskUserQuestion of several questions or of one taking several answers): the
   *  answers to every question of the request `requestId`, in order (`selected` labels, and/or free `text`); `cancel` declines it.
   *  `by`: as session.decide's. */
  z.object({ type: z.literal('session.answer'), id: z.string(), requestId: z.string().min(1).max(200), answers: z.array(z.object({ id: z.string(), selected: z.array(z.string().max(2000)).max(100), text: z.string().max(20000).optional() })).max(50), cancel: z.boolean().optional(), by: DecidedBySchema.optional() }),
  /** `by`: as session.decide's, who answers when the reply answers a request (set by the phone gateway for a device; absent, the PC). */
  z.object({ type: z.literal('session.reply'), id: z.string(), text: z.string(), attachments: z.array(AttachmentIdSchema).max(ATTACHMENTS_MAX).optional(), steer: z.boolean().optional(), by: DecidedBySchema.optional() }),
  /** A registry action run outside the chat (#93, the CLI): the daemon resolves `args` as it does a generic card's row, then
   *  applies it through its own handler. `by` the session that asks, left out for the user; `confirmed` for a destructive one. */
  z.object({ type: z.literal('action.run'), rid: z.string().min(1).max(100), by: z.string().min(1).optional(), /** `by`'s key (LEDGE_SESSION_KEY) */ key: z.string().max(128).optional(), action: ActionIdSchema, args: z.record(z.unknown()), confirmed: z.literal(true).optional() }),
  /** `always` and `note` only where the harness offers them (`offers`); a note goes with `deny`, for the agent to read. */
  z.object({
    type: z.literal('session.decide'), id: z.string(), decision: DecisionSchema, note: z.string().trim().min(1).max(NOTE_MAX).optional(),
    /** With `accept`, where the request offers it (Pending `autoMode`): allow it and switch the session to auto mode. A marker,
     *  not a new decision: an older daemon or front reading the message whole still reads an `accept`. */
    toAuto: z.literal(true).optional(),
    /** The request the user saw when deciding: refused (the request changed) unless it is still the pending one. Left out by older fronts and the island.
     *  `key` (pendingKey) covers its whole content; older fronts send kind and text only. */
    expect: PendingSchema.pick({ kind: true, text: true }).extend({ key: z.string().max(64).optional() }).optional(),
    /** Who decides: set by the phone gateway for a device (over anything the device sent); left out by a local front, which means the PC. */
    by: DecidedBySchema.optional()
  }),
  /** « Masquer cette alerte » on an unread request (Pending `terminal.alert`): it leaves every front without a key typed; the agent's
   *  next request shows. Another alert since is refused (`stale`). Sent only where `alert` is there, so never to an older daemon. */
  z.object({ type: z.literal('session.alert.hide'), id: z.string(), alert: z.string().min(1).max(64) }),
  z.object({ type: z.literal('session.focus'), id: z.string() }),
  z.object({ type: z.literal('session.kill'), id: z.string() }),
  /** `restoreQueue` (OMP): also take back what waits in its queue, returned as `session.queue.restored` to put in the draft. */
  z.object({ type: z.literal('session.interrupt'), id: z.string(), restoreQueue: z.boolean().optional() }),
  SessionAsideAskSchema,
  /** Removes a finished (exited) or read-only (hook_only) session from the list; refused for a live launcher session. */
  z.object({ type: z.literal('session.dismiss'), id: z.string() }),
  /** Puts a session in the archive: it leaves the live list but is kept. */
  z.object({ type: z.literal('session.archive'), id: z.string() }),
  /** Takes an archived session back out of the archive, as it was. */
  z.object({ type: z.literal('session.restore'), id: z.string() }),
  /** Starts the agent again on an archived session's conversation. */
  z.object({ type: z.literal('session.resume'), id: z.string() }),
  /** Changes a live session's model and effort (#58, lot 2), `null` for the agent's own default: the daemon restarts the
   *  agent on the same conversation with them, at once when the session is free, else at its next free moment. */
  z.object({ type: z.literal('session.model'), id: z.string(), model: ModelIdSchema.nullable(), effort: EffortSchema.nullable() }),
  /** Issue #64 lot 3: switch a Claude Code session's permission mode (Shift+Tab in its terminal). */
  SessionModeSchema,
  /** Deletes a session for good, archived or not. */
  z.object({ type: z.literal('session.delete'), id: z.string() }),
  /** The user names the session's topic from the overlay (500 characters at most, the hook's prompt cap); an empty topic hands back to the automatic sources. */
  z.object({ type: z.literal('session.rename'), id: z.string(), topic: z.string().max(500) }),
  /** A session's nickname set from the sidebar (`sessionLabel` in the daemon's info), trimmed; empty removes it. Its name, its
   *  address, does not change. */
  z.object({ type: z.literal('session.label'), id: z.string(), label: z.string().max(200) }),
  z.object({ type: z.literal('session.thread'), id: z.string() }),
  /** A front's first message: the thread item kinds it knows among the late ones (LATE_THREAD_KINDS). Without it a front
   *  gets none of them. An older daemon refuses it by name (`error`, `request: 'client.hello'`), which the front ignores. */
  z.object({ type: z.literal('client.hello'), thread: z.array(z.string().max(40)).max(50) }),
  z.object({ type: z.literal('session.register'), session: SessionSchema }),
  /** `agent` and `cwd` describe the session when the daemon does not know it yet (a hook from an agent started without ledge). */
  z.object({ type: z.literal('session.event'), id: z.string(), event: SessionEventSchema, agent: ToolSchema.optional(), cwd: z.string().optional(),
    /** The OpenRig seat the agent runs in (`OPENRIG_SESSION_NAME`, `pod-member@rig`), when OpenRig launched it. */ rigSeat: RigSeatNameSchema.optional(),
    /** Where the agent runs, from an agent Ledge did not launch (spec 2026-12-01 rattacher §2). */ where: AgentWhereSchema.optional() }),
  /** « Rattacher à Ledge » on a read-only session (spec 2026-12-01 rattacher §3); `cancel` withdraws one still `waiting`. */
  z.object({ type: z.literal('session.adopt'), id: z.string(), cancel: z.literal(true).optional() }),
  z.object({ type: z.literal('session.unregister'), id: z.string(), exitCode: z.number().int().nullable() }),
  z.object({ type: z.literal('snapshot.request') }),
  /** #40: the chat, its cards and the operator's point left Ledge. An older front's message still parses, by its name only, so
   *  the daemon refuses it by name (D12); `chat.ask` and `chat.route` keep their `qid`, answered with a `chat.error`. */
  z.object({ type: z.literal('chat.ask'), qid: z.string().min(1).max(100) }),
  z.object({ type: z.literal('chat.route'), qid: z.string().min(1).max(100) }),
  ...(['chat.cancel', 'chat.reset', 'chat.act', 'chat.ignore', 'point.act', 'point.later', 'operator.read', 'session.relay', 'session.relay.cancel', 'session.close'] as const)
    .map(type => z.object({ type: z.literal(type) })),
  /** Installs `@paradow/ledge@version` and restarts the service (spec 2026-10-12 auto-update §6). */
  z.object({ type: z.literal('update.daemon'), version: z.string().regex(SEMVER) }),
  /** Stops the daemon (Windows has no SIGTERM to catch): Desktop on quit or before an update. The agents stay in the pane host. */
  z.object({ type: z.literal('daemon.stop') }),
  /** Replaces the daemon's machines list (first connected front wins); refused unless valid. */
  z.object({ type: z.literal('machines.set'), machines: MachinesSchema }),
  /** Replaces the local daemon's projects and rules as a whole; refused unless valid. `base`: the `rev` of the set it was built
   *  on; a daemon whose projects changed since refuses it with code `stale` (the sender's newer `projects` already went out), so an
   *  editor never undoes an edit made meanwhile by another front or machine. Without it, as before: the last set wins. */
  z.object({ type: z.literal('projects.set'), projects: ProjectsSchema, base: z.string().max(64).optional() }),
  /** Issue #160: the repositories the sessions of every machine show (seenClones), merged by the local daemon into its projects as
   *  they are (withFoundClones), never a whole set that could undo an edit; answered by `projects` when something changed. Sent
   *  only to a daemon whose snapshot says `clones`. */
  z.object({ type: z.literal('projects.clones'), clones: z.array(SeenCloneSchema).max(SEEN_CLONES_MAX) }),
  /** Issue #16: one project's sessions' order (its id, or NO_PROJECT ''), as session keys (placeSessions); answered by `projects`. */
  z.object({ type: z.literal('sessions.order'), project: z.string().max(64), ids: z.array(z.string().min(1).max(300)).max(SESSION_ORDER_MAX) }),
  /** Replaces the island's settings as a whole; refused unless valid. */
  z.object({ type: z.literal('island.set'), prefs: IslandPrefsSchema }),
  /** Mobile access (lot 3), local fronts only. A changed `relayUrl` drops the relay session. */
  z.object({ type: z.literal('mobile.set'), enabled: z.boolean(), relayUrl: RelayUrlSchema }),
  z.object({ type: z.literal('mobile.signin') }),
  z.object({ type: z.literal('mobile.signin.cancel') }),
  z.object({ type: z.literal('mobile.signout') }),
  /** While the link is offline: try again now. */
  z.object({ type: z.literal('mobile.retry') }),
  /** `replaces`: an approved device this one takes the place of (the same app reinstalled), revoked once this one is stored. */
  z.object({ type: z.literal('mobile.pairing.approve'), id: z.string().min(1).max(100), replaces: z.string().min(1).max(100).optional() }),
  z.object({ type: z.literal('mobile.pairing.deny'), id: z.string().min(1).max(100) }),
  /** `id`: the device's fingerprint. */
  z.object({ type: z.literal('mobile.device.revoke'), id: z.string().min(1).max(100) }),
  /** Names a device (`id`: its fingerprint); the device sees its new name in its next snapshot. */
  z.object({ type: z.literal('mobile.device.rename'), id: z.string().min(1).max(100), name: DeviceNameSchema }),
  /** « Taper dans les terminaux depuis le téléphone »; turned off, every phone loses the hand. */
  z.object({ type: z.literal('mobile.terminal'), input: z.boolean() }),
  /** « C'était bien moi » (`recovered`: its notice goes, the trace stays) or « Compris » (`refused`) on a device's row. */
  z.object({ type: z.literal('mobile.device.ack'), id: z.string().min(1).max(100), what: z.enum(['recovered', 'refused']) }),
  /** « Débloquer »: passkey recovery is taken again after 3 failed verifications. */
  z.object({ type: z.literal('mobile.recovery.unblock') }),
  /** « Reprendre la main »: the phone typing into the session's terminal goes back to reading it. */
  z.object({ type: z.literal('terminal.release'), id: z.string().min(1) }),
  /** One session writing to another by Ledge name (`to` may end in ` [ref]`); `intercept` (the Claude hook): answer `native` unless `to` is a live non-Claude session. */
  z.object({ type: z.literal('session.message'), rid: z.string().min(1), from: z.string().min(1), to: z.string().min(1), text: z.string().min(1).max(MESSAGE_MAX), summary: z.string().max(SUMMARY_MAX).optional(), intercept: z.boolean().optional(),
    /** A program outside Ledge writing (`ledge send --from <name>`): its name, `from` then being `externalId(name)`. */
    external: ExternalNameSchema.optional() }),
  /** The user writing to every session of a project, or to several sessions (ids or names). */
  z.object({ type: z.literal('session.broadcast'), rid: z.string().min(1).max(100), to: z.union([z.object({ project: z.string().min(1).max(80) }), z.object({ sessions: z.array(z.string().min(1)).min(1).max(BROADCAST_SESSIONS_MAX) })]),
    text: z.string().trim().min(1).max(MESSAGE_MAX), summary: z.string().max(SUMMARY_MAX).optional(),
    /** How the recipients are told who it went to (« (à <label>) »), instead of the names: a project the fleet turned into sessions. */ label: z.string().min(1).max(BROADCAST_LABEL_MAX).optional() }),
  /** `ledge read <id>`: a message's whole body, for its receiver or its sender (`by`, a session id or an external sender's id). */
  z.object({ type: z.literal('message.read'), id: z.string().min(1).max(40), by: z.string().min(1),
    /** A program outside Ledge reading back what it sent (`ledge read <id> --from <name>`), `by` then being `externalId(name)`. */
    external: ExternalNameSchema.optional() }),
  TaskCmdSchema,
  /** Reports (issue #9): the « Signaler » form's preview, creation and an agent's report ignored; `ledge report`. */
  ReportPreviewSchema, ReportCreateSchema, ReportIgnoreSchema, ReportAgentSchema,
  SessionHandoverSchema,
  ContextSetSchema,
  UsageSetSchema,
  UsageAckSchema,
  ForgeDetailSchema,
  ForgeActSchema,
  HandoverBriefSchema,
  HandoverShowSchema,
  BrainAnswerSchema, BrainListSchema, BrainNoteSchema, BrainAddSchema,
  PacksListSchema, PacksImageSchema, PacksUploadSchema, PacksInspectSchema, PacksInstallSchema, PacksExportSchema, PacksRemoveSchema, PacksGallerySchema, PacksPreviewSchema, PacksDownloadSchema, PacksShareSchema,
  /** Routines (spec 2026-11-23): `ledge routine …` and the Routines screens. */
  RoutineListSchema, RoutineCmdSchema, RoutinePreviewSchema,
  /** `ledge who`: this machine's name and the other machines it is linked with. */
  z.object({ type: z.literal('peer.status'), requestId: z.string().min(1).max(100) }),
  /** « Nom de cette machine »: `null` goes back to the hostname. Checked by the daemon, so a bad name is answered, not dropped. */
  z.object({ type: z.literal('peer.name.set'), requestId: z.string().min(1).max(100), name: z.string().max(80).nullable() }),
  /** The user accepts the new daemon answering at a machine's address (Settings › Machines, spec §5.5): `send` pins it and
   *  sends what waits; `drop` pins it and drops what waits, each live sender told. */
  z.object({ type: z.literal('peer.identity.accept'), requestId: z.string().min(1).max(100), address: z.string().min(1).max(80), mode: z.enum(['send', 'drop']) })
]);
export type ClientMessage = z.infer<typeof ClientMessageSchema>;
/** The commands of the mobile access service. */
export type MobileClientMessage = Extract<ClientMessage, { type: `mobile.${string}` }>;

export function parseClientMessage(raw: unknown): ClientMessage {
  return ClientMessageSchema.parse(raw);
}
export function parseServerMessage(raw: unknown): ServerMessage {
  return ServerMessageSchema.parse(raw);
}
