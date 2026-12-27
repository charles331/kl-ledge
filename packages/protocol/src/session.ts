import { z } from 'zod';
import { ContextSchema, HandoverSchema, RelievesSchema } from './handover.js';
import { DecidedBySchema, DecisionSchema } from './decisions.js';

export const ToolSchema = z.enum(['claude', 'codex', 'cursor', 'omp', 'agy']);
/** OMP's `--approval-mode` as Ledge offers it: ask before writes and executions, approve file writes by themselves, or approve everything (auto). */
export const OmpApprovalSchema = z.enum(['always-ask', 'write', 'yolo']);
export type OmpApproval = z.infer<typeof OmpApprovalSchema>;
export type Tool = z.infer<typeof ToolSchema>;
/** How Ledge drives a session's agent: through a tmux pane (Claude Code, Codex, Cursor Agent), or through the agent's own
 *  JSONL protocol with the daemon owning the process (OMP, spec 2026-10-20 §4). A session without it is a tmux one. */
export const BackendSchema = z.enum(['tmux', 'omp-rpc']);
export type Backend = z.infer<typeof BackendSchema>;

/** The longest `doing.label` the daemon keeps (cut with « … »): one line of a list row. */
export const DOING_LABEL_MAX = 120;
/** The longest `doing.tool` a phone receives. */
export const DOING_TOOL_MAX = 100;

/** One tool call the agent is running (`Session.running`). */
export const RunningCallSchema = z.object({
  id: z.string().optional(), tool: z.string(), label: z.string(), since: z.string().datetime(),
  /** The call whose permission request waits now: a refusal from Ledge removes this one, not another call of that tool. */
  asks: z.literal(true).optional()
});
export type RunningCall = z.infer<typeof RunningCallSchema>;
/** The most calls `running` keeps: the newest win. */
export const RUNNING_MAX = 20;

export const SessionStateSchema = z.enum(['starting', 'working', 'waiting_input', 'waiting_permission', 'idle', 'exited', 'error']);
export type SessionState = z.infer<typeof SessionStateSchema>;

/** One question of a form (OMP's `ask` tool, Claude Code's AskUserQuestion): its choices (each may say more), whether several can be
 *  picked; a free answer is always possible. */
export const AskQuestionSchema = z.object({
  id: z.string(), question: z.string(), header: z.string().optional(), multi: z.boolean().optional(),
  options: z.array(z.object({ label: z.string(), description: z.string().optional() }))
});
export type AskQuestion = z.infer<typeof AskQuestionSchema>;

/** An MCP server's form or link (Claude Code's Elicitation hook), shown while the terminal asks for it: never answered from Ledge
 *  (docs/mockups/ledge-claude-mcp-forms.html, 1A and 2). `fields`: what the form asks for, in its order; `url`: the page to open. */
export const McpAskSchema = z.object({
  server: z.string().max(200), mode: z.enum(['form', 'url']), url: z.string().max(2000).optional(),
  fields: z.array(z.object({ name: z.string().max(200), title: z.string().max(200).optional(), required: z.literal(true).optional() })).max(30).optional()
});
export type McpAsk = z.infer<typeof McpAskSchema>;

/** A request the daemon did not read whole: the terminal answers it (docs/mockups/ledge-agy-waiting.html). A value a later
 *  version adds reads as the one that answers nothing. */
export const TerminalAskSchema = z.object({
  /** `unread`: the agent says it waits, but its window was not read: nothing is answered from Ledge. `cut`: the agent hides lines of
   *  the command: it is only refused from Ledge. */
  why: z.enum(['unread', 'cut']).catch('unread'),
  /** What the agent asks for. An unread request is a `question` without choices in `kind` whatever this says, so that a front
   *  older than this field offers no approval (askedKind). */
  asks: z.enum(['permission', 'question']).catch('permission'),
  /** Unread only: this alert's own id, which `session.alert.hide` gives back. */
  alert: z.string().min(1).max(64).optional(),
  /** Cut only: how many lines the agent hides in all; `text` keeps its marks where they are (cutParts). */
  hidden: z.number().int().positive().optional()
});
export type TerminalAsk = z.infer<typeof TerminalAskSchema>;

export const PendingSchema = z.object({
  kind: z.enum(['question', 'permission', 'plan', 'diff']),
  text: z.string(),
  /** What to review in full before deciding, when `text` is only its summary: a plan's markdown. */
  body: z.string().optional(),
  /** `text` (with `body` for a change) is all that would run or change: a shell command as the agent gave it, an edit with its lines. Absent:
   *  a path, a description, a cut text, or an older daemon; a front away from the terminal then does not offer to allow it (#217). */
  whole: z.literal(true).optional(),
  tool: z.string().optional(),
  options: z.array(z.string()).optional(),
  /** Each option's description, by index ('' when it has none); left out when no option has one. */
  optionDetails: z.array(z.string()).optional(),
  /** `rpc`: the harness's own protocol asked (OMP): answered on its request id, never by typing. */
  source: z.enum(['hook', 'pane', 'rpc']),
  /** A form: every question of one OMP `ask` call or Claude Code AskUserQuestion, answered together with `session.answer`;
   *  `requestId` is the request it answers. */
  questions: z.array(AskQuestionSchema).optional(), requestId: z.string().optional(),
  /** An MCP server's form or link: the terminal answers it, Ledge only shows it (`text` is the server's message). */
  mcp: McpAskSchema.optional(),
  /** Only the terminal answers it, whole or in part (ledgeAnswers). An unread one's `text` is what the agent announced, '' when it
   *  said nothing: the program in the pane wrote it, so it is shown as plain text. Absent: a request read whole, or an older daemon. */
  terminal: TerminalAskSchema.optional(),
  /** This request was first shown unread, under this alert (`terminal.alert`), and is read since: the same wait goes on (readAtLast).
   *  The daemon sets it only when it knows so; without it, a front takes the request for a new one and alerts. */
  announced: z.string().min(1).max(64).optional(),
  /** Set when the request comes from a helper (subagent): it is routed through its parent. */
  helperId: z.string().optional(),
  /** For a helper-routed request: the state the parent returns to once it is answered (main thread may stop meanwhile). */
  parentState: SessionStateSchema.optional(),
  /** Per-request offer overrides when a dialog lacks « always » or a refusal note despite its harness/kind (e.g. agy trust, file access, subagent). */
  noAlways: z.literal(true).optional(),
  noNote: z.literal(true).optional(),
  /** The dialog on screen offers to allow this request and switch the whole session to auto mode (Claude Code's « Yes, and
   *  switch to auto mode », docs/mockups/ledge-claude-auto-mode.md): only then may a front offer it (`toAuto` on
   *  `session.decide`). Set by the daemon from the dialog it read; an older one never sets it, an older front ignores it. */
  autoMode: z.literal(true).optional()
});
export type Pending = z.infer<typeof PendingSchema>;

/** What Ledge may send for a request: everything its kind offers, a refusal only, or nothing. */
export const ledgeAnswers = (p: Pick<Pending, 'terminal'>): 'all' | 'deny' | 'none' => (!p.terminal ? 'all' : p.terminal.why === 'cut' ? 'deny' : 'none');
/** What the agent asks for, to name and draw a request: an unread permission travels as a `question` (TerminalAskSchema). */
export const askedKind = (p: Pick<Pending, 'kind' | 'terminal'>): Pending['kind'] => p.terminal?.asks ?? p.kind;

/** The line agy draws in place of the lines of a long command it hides. */
export const HIDDEN_LINES = /^⋯ \((\d+) lines? hidden\)$/;
/** A cut command in its order: the text shown, and how many lines the agent hides between. */
export function cutParts(text: string): (string | { hidden: number })[] {
  const parts: (string | { hidden: number })[] = [];
  let shown: string[] = [];
  const flush = () => { if (shown.length) parts.push(shown.join('\n')); shown = []; };
  for (const line of text.split('\n')) {
    const n = line.trim().match(HIDDEN_LINES)?.[1];
    if (n === undefined) shown.push(line);
    else { flush(); parts.push({ hidden: Number(n) }); }
  }
  flush();
  return parts;
}

/** How many lines of a cut command the agent hides: its own count, else what its marks add up to; 0 when neither says. */
export const hiddenLines = (p: Pick<Pending, 'text' | 'terminal'>): number =>
  p.terminal?.hidden ?? cutParts(p.text).reduce((n, x) => n + (typeof x === 'string' ? 0 : x.hidden), 0);

/** Whether `text` is the cut command with its hidden lines back: every line shown at its place, and as many lines as the agent counted. */
function wholeOf(cut: string, text: string): boolean {
  const lines = text.split('\n');
  let at = 0, shown = 0;
  for (const part of cutParts(cut)) {
    if (typeof part !== 'string') { at += part.hidden; continue; }
    for (const line of part.split('\n')) { if (lines[at++] !== line) return false; if (line.trim()) shown++; }
  }
  return shown > 0 && at === lines.length;
}

/** Ledge ended up reading a request it had only announced, or got the whole of a command that was cut: the usual card takes the place of
 *  the first one, for the same wait, so nothing alerts twice (docs/mockups/ledge-agy-waiting.html). A request that cannot be told to be
 *  the same is a new one: an alert too many is better than one missed. */
export function readAtLast(was: Pending | undefined, now: Pending | undefined): boolean {
  if (!was?.terminal || !now || was.helperId !== now.helperId) return false;
  if (was.terminal.why === 'unread') return now.terminal?.why !== 'unread' && was.terminal.alert !== undefined && now.announced === was.terminal.alert;
  return !now.terminal && now.kind === was.kind && wholeOf(was.text, now.text);
}

/** The agent's last message of a finished turn, as the tool reported it (markdown), until the next prompt is sent. */
export const ReplySchema = z.object({
  text: z.string(),
  at: z.string().datetime(),
  /** The reply is a plan the agent proposes (Codex Plan mode): nothing in it is done yet. */
  plan: z.boolean().optional()
});
export type Reply = z.infer<typeof ReplySchema>;

export const HelperSchema = z.object({
  id: z.string(),
  kind: z.string(),
  task: z.string(),
  state: SessionStateSchema,
  /** When this helper finished; retained across daemon restarts until its five-minute expiry. */
  finishedAt: z.string().datetime().optional(),
  /**
   * Its last event (issue #1): one at work with none for HELPER_STALE_MS is taken as finished (its SubagentStop lost to a crash or
   * an Esc). Absent from an older daemon.
   */
  lastAt: z.string().datetime().optional()
});
export type Helper = z.infer<typeof HelperSchema>;
/**
 * How long a helper at work may stay without any event before the daemon takes it as finished (issue #1): longer than one
 * foreground command a subagent may run (Claude Code's Bash stops at 10 minutes) followed by a long answer of its model.
 */
export const HELPER_STALE_MS = 15 * 60 * 1000;

/**
 * A command the agent left running in the background (issue #1, Claude Code's Bash with `run_in_background`): the call's id, its
 * description (else its command's first line, cut to DOING_LABEL_MAX), since when. Known from the call's end until the harness says
 * it finished (its `<task-notification>`), the agent stops it (TaskStop, which sends no notification), or the session ends.
 */
export const BackgroundCommandSchema = z.object({ id: z.string(), label: z.string(), since: z.string().datetime(),
  /** The harness's own id of the background task (what its TaskStop names), when it gave one. */
  taskId: z.string().optional() });
export type BackgroundCommand = z.infer<typeof BackgroundCommandSchema>;
/** The most background commands a session keeps: the newest win. */
export const BACKGROUND_MAX = 20;

/** Where a session's topic came from: the user's own words win over the pane's conversation title, which wins over the first prompt. */
export const TopicSourceSchema = z.enum(['user', 'pane', 'prompt']);
export type TopicSource = z.infer<typeof TopicSourceSchema>;

/** A session's nickname, at most this many characters once trimmed. */
export const SESSION_LABEL_MAX = 40;

/** How a session is called on screen: its nickname then its name in brackets, or its name alone. */
export function labelledName(s: { name: string; label?: string | undefined }): string {
  return s.label ? `${s.label} (${s.name})` : s.name;
}

/** Where an agent Ledge did not launch runs, as its own hook saw it (spec 2026-12-01 rattacher §2). */
export const AgentWhereSchema = z.object({
  /** The agent's process: the one its terminal or pane runs. */
  pid: z.number().int().positive(),
  /** Field 22 of /proc/<pid>/stat (its start in clock ticks since boot): a reused pid never matches it. */
  pidStart: z.number().int().nonnegative(),
  /** Its tmux pane, when it runs in one: the server's socket path (first field of $TMUX) and the pane id ($TMUX_PANE). */
  tmux: z.object({ socket: z.string().startsWith('/').max(1024), pane: z.string().regex(/^%\d+$/) }).strict().optional()
}).strict();
export type AgentWhere = z.infer<typeof AgentWhereSchema>;

/** The steps of a « Rattacher à Ledge » (spec 2026-12-01 rattacher §3.2): `waiting` alone can be cancelled. */
export const AdoptStepSchema = z.enum(['attaching', 'waiting', 'stopping', 'resuming']);
export type AdoptStep = z.infer<typeof AdoptStepSchema>;
/** `pane`: driven where it runs, nothing restarts; `resume`: stopped, then started again on its conversation in Ledge's tmux. */
export const AdoptPathSchema = z.enum(['pane', 'resume']);
export type AdoptPath = z.infer<typeof AdoptPathSchema>;
/** Why a « Rattacher à Ledge » did not happen (spec §3.2); `cancelled` is the user's own withdrawal, not an error. */
export const AdoptFailureSchema = z.enum(['unsupported', 'busy', 'not_located', 'no_conversation', 'pane_not_found', 'process_gone', 'stop_failed', 'resume_failed', 'cancelled']);
export type AdoptFailure = z.infer<typeof AdoptFailureSchema>;

export const SessionSchema =z.object({
  /** Origin is annotated by the overlay, never used as an unqualified session id on the wire. */
  machineId: z.string().optional(), machineName: z.string().optional(), repoId: z.string().optional(),
  /** Annotated by the fleet when its machine is unreachable and the last snapshot is kept (keepStale, spec 2026-10-14 §6). */
  offline: z.boolean().optional(),
  id: z.string().min(1),
  name: z.string().min(1),
  /** A nickname the person gave it (docs/mockups/ledge-sidebar-names.html, card 2): shown before its name, « KB Projet 1 (Otto) ».
   *  Only a label: the name stays its address for the other sessions, the tasks and the routines. */
  label: z.string().min(1).max(SESSION_LABEL_MAX).optional(),
  tool: ToolSchema,
  cwd: z.string(),
  project: z.string(),
  title: z.string(),
  /** One line saying what the session is about (spec 2026-10-11 §3). */
  topic: z.string().optional(),
  topicSource: TopicSourceSchema.optional(),
  /** The repository (its main worktree's folder name and absolute path), the checked-out branch, and whether `cwd` is a linked worktree (§4). */
  repo: z.string().optional(),
  repoPath: z.string().optional(),
  branch: z.string().optional(),
  worktree: z.boolean().optional(),
  /** The folder the agent works in now, as its last hook reported it: `cwd` stays where it started, this follows a worktree it entered. */
  workdir: z.string().optional(),
  /** The OpenRig seat this agent is: its session name (`dev-build@starter`), its rig, and its role (`dev.build`) once OpenRig named it. */
  rig: z.object({ seat: z.string(), name: z.string(), role: z.string().optional() }).optional(),
  tmuxSession: z.string().nullable(),
  /** Where an agent Ledge did not launch runs (its hook's latest word): kept while it is read-only, and once its pane is adopted. */
  where: AgentWhereSchema.optional(),
  /** A « Rattacher à Ledge » under way: its step, its path, since when. */
  adopting: z.object({ step: AdoptStepSchema, path: AdoptPathSchema, since: z.string().datetime() }).optional(),
  /** Left out for a tmux session. `omp-rpc`: no pane, nothing to attach to; the daemon holds the process (see `agentSessionFile`). */
  backend: BackendSchema.optional(),
  state: SessionStateSchema,
  /** The tools the agent itself is running, oldest first, as its harness announced them (a hook's PreToolUse, OMP's event):
   *  the call's id when the harness gives one, the tool, its one-line label (a command, a file, OMP's intent; cut to
   *  DOING_LABEL_MAX), since when. A call leaves on its own end (matched by id, else the oldest of that tool), on a refusal
   *  from Ledge, or when the turn ends; a subagent's calls are not here. Read it through `doingOf`. */
  running: z.array(RunningCallSchema).optional(),
  pending: PendingSchema.optional(),
  /** Codex's main agent (#302): the request its PermissionRequest hook described (exact tool and files), held until the terminal
   *  shows its dialog, which proves it waits: it then becomes `pending`, as a hook's request always did. Dropped when the tool ran,
   *  the turn ended, or the dialog asks another kind of request. Never sent to the phone. */
  codexAsk: PendingSchema.optional(),
  /** The call that held request is for, when its PreToolUse named it (its tool_use_id): only that call's end settles it. */
  codexAskCall: z.string().optional(),
  /** Codex (#302): its terminal cannot be captured now; its hook's requests wait at once, as before #302, until it can again. */
  paneUnreadable: z.literal(true).optional(),
  helpers: z.array(HelperSchema).default([]),
  /** The commands its agent left running in the background, oldest first (issue #1); left out when none. Read it through `backgroundOf`. */
  background: z.array(BackgroundCommandSchema).optional(),
  /** OMP: the instructions waiting in its own queue (typed while it works), as it reports them; left out when none. */
  queue: z.array(z.object({ text: z.string(), mode: z.enum(['steer', 'follow_up']) })).optional(),
  lastReply: ReplySchema.optional(),
  /** The last request answered from Ledge (a decision, or a reply to a question): its key (pendingKey), who answered it
   *  (the PC or a device, its name then), when, and the decision when it was one. Absent until one is, and from an older daemon. */
  lastAnswer: z.object({ key: z.string().max(64), by: DecidedBySchema, at: z.string().datetime(), decision: DecisionSchema.optional() }).optional(),
  /** The last message this session sent to another agent: its tool_use_id, the address, the peer's Ledge session id, a one-line summary. */
  lastMessage: z.object({ id: z.string(), to: z.string(), peer: z.string().optional(), summary: z.string(), at: z.string().datetime() }).optional(),
  startedAt: z.string().datetime(),
  lastActivityAt: z.string().datetime(),
  lastHookAt: z.string().datetime().optional(),
  /** The model and effort Ledge launched the agent with (#58); left out, the agent's own default. For a session Ledge did not
   *  launch (or a seat), what its transcript says it runs: Claude Code `message.model`, Codex `turn_context` (`modelFrom` and
   *  `effortFrom` then say `transcript`). A Claude Code effort is never in its transcript: unknown, left out. */
  model: z.string().optional(),
  effort: z.string().optional(),
  modelFrom: z.literal('transcript').optional(),
  effortFrom: z.literal('transcript').optional(),
  /** `startedAt` is when Ledge first saw the session (its first hook, a seat found), not its launch: « depuis que Ledge la voit ». */
  startedSeen: z.literal(true).optional(),
  /** The agent's permission mode, in its hooks' words (issue #64 lot 2): Claude Code `default` (« manual mode on »),
   *  `acceptEdits`, `plan`, `auto`, `bypassPermissions`, `dontAsk`; Codex the `permission_mode` of its hooks (`default`,
   *  `bypassPermissions`). Read from every hook of the main thread, and for Claude Code also from the mode line under its
   *  input box as soon as the pane changes (a Shift+Tab fires no hook). Left out: never read (Cursor, agy, OMP, or no hook
   *  yet). A front shows only the values it knows. */
  permissionMode: z.string().max(40).optional(),
  /** OMP: the approval mode it was launched with, kept by a resume; left out, `always-ask`. */
  approval: OmpApprovalSchema.optional(),
  /** agy: the mode arguments it was launched with (`--mode`, `--settings`), given again by a resume. Empty or left out (a
   *  session Ledge 0.73 or before launched, or one it did not launch): agy's own default mode, Auto. */
  agyModeArgs: z.array(z.string()).optional(),
  /** Its context as its agent last reported it, after a turn (context handover spec §3.1); left out, not measured. */
  context: ContextSchema.optional(),
  /** Its relief by a fresh session (§3.3): asked, launched, done or failed. */
  handover: HandoverSchema.optional(),
  /** The session it relieves, when it is a relief. */
  relieves: RelievesSchema.optional(),
  /** A model change asked while the agent worked (`session.model`), applied at its next free moment; a field left out is the agent's default. */
  modelNext: z.object({ model: z.string().optional(), effort: z.string().optional() }).optional(),
  /** The agent's own session id when Ledge chose it at launch (Claude Code `--session-id`). */
  agentSessionId: z.string().optional(),
  /** OMP: the exact journal file of the conversation, what a resume names (never "the latest of the folder"). */
  agentSessionFile: z.string().optional(),
  /** The agent's transcript: the latest one a hook named (it follows /clear and --resume), else the one the launch implies. */
  transcriptPath: z.string().optional(),
  exitCode: z.number().int().nullable().optional(),
  exitedAt: z.string().datetime().optional(),
  /** `killed`: Ledge's close had to kill its terminal, the agent did not leave on its exit command (« Fermée de force »).
   *  Left out for any other end; dropped when it starts again. */
  closedHow: z.literal('killed').optional(),
  lastError: z.string().optional(),
  /** `launcher`: Ledge launched it; `hook_only`: only its hooks are known (read-only); `rig`: an OpenRig seat Ledge follows through
   *  its tmux pane on the user's default server, answered like its own, whose life stays OpenRig's (no close, kill, resume, model). */
  // A kind a newer daemon adds reads as read-only here, never as a snapshot thrown away whole (« hors ligne »).
  source: z.enum(['launcher', 'hook_only', 'rig']).catch('hook_only'),
  /** When the session was put in the archive (session management): set, it leaves the live list and waits to be restored, resumed or deleted. */
  archivedAt: z.string().datetime().optional(),
  /** When the session was last taken out of the archive: the poller's retirement clock restarts from it, not from `exitedAt`. */
  restoredAt: z.string().datetime().optional()
});
export type Session = z.infer<typeof SessionSchema>;

/** The transport a session's agent is driven through. */
export function backendOf(s: Pick<Session, 'backend'>): Backend {
  return s.backend ?? 'tmux';
}

/** What the agent is doing now, for a list row: its newest call still running, only while it works with no request up;
 *  when that call ends, the one before it if it still runs. */
export function doingOf(s: Pick<Session, 'state' | 'pending' | 'running'>): { tool: string; label: string; since: string } | undefined {
  if (s.state !== 'working' || s.pending) return undefined;
  const last = s.running?.at(-1);
  return last ? { tool: last.tool, label: last.label, since: last.since } : undefined;
}

/** A helper still at work (its own tool runs, or a request of its own waiting), whatever its parent does. */
export const helperAtWork = (h: Pick<Helper, 'state'>): boolean => h.state === 'working' || h.state === 'waiting_permission' || h.state === 'waiting_input';

/**
 * The helpers a list shows under their session (issue #47): every one but those that finished (`exited`) or stopped (`idle`, an
 * interrupt). A finished one stays in the session's thread, never in Desktop's tree, the phone's list or `ledge tui`.
 */
export const liveHelpers = <H extends Pick<Helper, 'state'>>(s: { helpers?: readonly H[] | undefined }): H[] =>
  (s.helpers ?? []).filter(h => h.state !== 'exited' && h.state !== 'idle');

/**
 * What a session's agent has going on besides its own turn (issue #1), at rest as much as at work: its helpers (subagents) at
 * work, and the commands it left running in the background. Undefined when there is neither. Only what its harness reports: Claude
 * Code (subagents and background commands), OMP launched by Ledge (subagents); nothing for Codex or Cursor Agent.
 */
export function backgroundOf(s: Pick<Session, 'state' | 'helpers' | 'background'>): { subagents: number; commands: BackgroundCommand[] } | undefined {
  if (s.state === 'exited') return undefined;
  const subagents = s.helpers.filter(helperAtWork).length;
  const commands = s.background ?? [];
  return subagents || commands.length ? { subagents, commands } : undefined;
}

/** Whether the session sits in the archive. */
export function isArchived(s: Pick<Session, 'archivedAt'>): boolean {
  return s.archivedAt !== undefined;
}

/** An OMP seat of OpenRig that Ledge follows for its state only (one Ledge launches itself is `omp-rpc`): no thread, its pane is
 *  the seat's runner, its life OpenRig's. */
export function isOmpSeat(s: Pick<Session, 'source' | 'tool' | 'backend'>): boolean {
  return s.source === 'rig' && s.tool === 'omp' && s.backend === undefined;
}

/** A stopped OMP seat, which the fronts keep under its rig, greyed « arrêté » (docs/mockups/ledge-openrig-omp.html), as long as the
 *  daemon keeps it out of the archive. Claude and Codex seats that end leave the lists, as before. */
export function isStoppedOmpSeat(s: Pick<Session, 'source' | 'tool' | 'backend' | 'state' | 'archivedAt'>): boolean {
  return isOmpSeat(s) && s.state === 'exited' && !isArchived(s);
}

/**
 * A pane Ledge adopted where it runs, on any tmux server (spec 2026-12-01 rattacher §4.2): `%<n>:<socket path>`, kept in
 * `Session.tmuxSession`. Ledge's own sessions are `ledge-<id>` and OpenRig's seats `pod-member@rig`: neither starts with `%`.
 */
export const paneAddress = (socket: string, pane: string): string => `${pane}:${socket}`;
export function parsePaneAddress(name: string): { socket: string; pane: string } | null {
  const m = /^(%\d+):(\/.*)$/.exec(name);
  return m ? { pane: m[1]!, socket: m[2]! } : null;
}
export const isPaneAddress = (name: string): boolean => parsePaneAddress(name) !== null;

/** What « Rattacher à Ledge » would do with a session, known before the click (spec 2026-12-01 rattacher §3.3). A forecast: the
 *  daemon checks again, so `pane` can still end in `pane_not_found` and `resume` in `no_conversation` or `process_gone`. */
export type AdoptPlan = AdoptPath | 'not_located' | 'unsupported';
export function adoptPlan(s: Pick<Session, 'source' | 'rig' | 'tool' | 'state' | 'where'>): AdoptPlan {
  if (s.source !== 'hook_only' || s.rig || (s.tool !== 'claude' && s.tool !== 'codex')) return 'unsupported';
  if (s.state === 'exited') return 'resume';
  if (!s.where) return 'not_located';
  return s.where.tmux ? 'pane' : 'resume';
}
