import { askedKind, readAtLast, BACKGROUND_MAX, cleanTopic, offersAutoMode, DOING_LABEL_MAX, helperAtWork, RUNNING_MAX, type BackgroundCommand, pendingKey, parseRigPrompt, sessionTitle, type RunningCall, type Session, type SessionEvent, type Pending, type McpAsk, type Helper, type SessionState, type TopicSource } from '@ledge/protocol';

import { crossSession, crossSessionNotices, ledgeNotice, ledgeTask } from './crossSession.js';
import { codexEditIs, mcpToolAsked, sameQuestion } from '../adapters/types.js';
import { ledgeTitleRest } from '../names.js';

export const HOOK_PRIORITY_MS = 2000;

/**
 * Claude Code's hooks report its prompts (permission, question, plan), so a pane match right after a hook may be
 * stale or poorer. Cursor Agent's and Codex's never do: their prompts come from the pane alone, at once.
 */
const hooksReportPrompts = (s: Session) => s.tool === 'claude';

/** Codex's main agent asking a permission through its hook (#302): not proof that it waits, the terminal's dialog is. Only where
 *  Ledge reads a terminal: a session it only hears through hooks (hook_only, no tmux), or whose capture fails now, keeps the hook's
 *  request, as before (missing a real request is worse than showing one the automatic review settles). */
export function isCodexAsk(s: Pick<Session, 'tool' | 'tmuxSession' | 'paneUnreadable'> | undefined, ev: SessionEvent): boolean {
  return s?.tool === 'codex' && !!s.tmuxSession && !s.paneUnreadable && ev.name === 'PermissionRequest' && ev.source === 'hook' && !ev.helperId;
}

const TURN_ENDS: ReadonlySet<SessionEvent['name']> = new Set(['Stop', 'StopFailure', 'SessionEnd', 'PaneGone']);
const flat = (t: string) => t.replace(/\s+/g, ' ').trim();
/** Whether the dialog on screen is the held Codex request (#302), not only one of its kind: the same command, or an edit of one of
 *  the patch's files. Uncertain is no: the screen's own request (judged high on the phone) then waits instead. */
export function sameCodexAsk(ask: Pending, shown: { kind?: Pending['kind']; text?: string }, cwd?: string): boolean {
  if (ask.kind !== (shown.kind ?? 'permission')) return false;
  const text = shown.text ?? '';
  if (ask.kind === 'diff') return codexEditIs(ask.text, text, cwd);
  // An MCP tool's approval names its server and tool, which the hook's tool name joins (`mcp__docs__ping`).
  const mcp = mcpToolAsked(text, ask.tool);
  if (mcp !== undefined) return mcp;
  return flat(text) !== '' && flat(text) === flat(ask.text);
}
/** Whether `ev` settles a held Codex request (Session.codexAsk) no dialog showed: the end of the very call it is for (a helper's, or
 *  another call, never), or the end of the turn (a refusal by the automatic review sends only Stop). Codex's PermissionRequest names
 *  no call: it is the one its PreToolUse named (codexAskCall). When that is not known (no id, or several calls it could be), the
 *  end of any call of its tool settles it: if its dialog still shows, it is then the screen's own request, judged high. */
export function endsCodexAsk(s: Pick<Session, 'codexAsk' | 'codexAskCall'>, ev: SessionEvent): boolean {
  const ask = s.codexAsk;
  if (!ask) return false;
  // A helper's events are its own, its Stop included.
  if (ev.helperId) return false;
  if (TURN_ENDS.has(ev.name)) return true;
  if (ev.name !== 'PostToolUse' && ev.name !== 'PostToolUseFailure') return false;
  if (s.codexAskCall && ev.toolUseId) return ev.toolUseId === s.codexAskCall;
  return !ask.tool || !ev.tool || ask.tool === ev.tool;
}

/** The main agent's call a Codex PermissionRequest is for: the only running call of its tool, or the only one whose label is its text. */
function callOf(s: Session, ask: Pending): string | undefined {
  const calls = (s.running ?? []).filter(c => c.id && c.tool === ask.tool);
  if (calls.length === 1) return calls[0]!.id;
  const text = flat(ask.text);
  const same = calls.filter(c => { const l = flat(c.label).replace(/…$/, ''); return l !== '' && (text === l || text.startsWith(l)); });
  return same.length === 1 ? same[0]!.id : undefined;
}

function withoutCodexAsk(s: Session): Session {
  const { codexAsk: _held, codexAskCall: _call, ...rest } = s;
  return rest;
}

export function isPending(s: Session): boolean {
  return s.state === 'waiting_permission' || s.state === 'waiting_input';
}

/**
 * Codex's questions since 0.163: the tool returns at once and the answer comes later as a message of the user (0.163 and
 * 0.167 also offer them in a panel whose answers are sent that way; 0.179 ends the turn). Their request outlives the
 * tool's PostToolUse, the turn's end and the tools run while the agent waits: the next prompt ends it.
 */
export const ASYNC_ASK_TOOL = 'request_user_input_async';
/** Tools that ask the user a multiple-choice question: Claude Code's, and Codex's (Plan mode, then its asynchronous one). */
export const QUESTION_TOOLS: ReadonlySet<string> = new Set(['AskUserQuestion', 'request_user_input', ASYNC_ASK_TOOL]);
/** A request answered by a message typed at the input box, not by keys in a dialog: Codex's asynchronous questions. */
export const isAsyncAsk = (p: Pending | undefined): boolean => p?.kind === 'question' && p.tool === ASYNC_ASK_TOOL;
/** Tools whose permission request is a file change: Claude Code's, and Codex's patch. */
const DIFF_TOOLS: ReadonlySet<string> = new Set(['Edit', 'Write', 'MultiEdit', 'apply_patch']);

/** The options' descriptions travel with them, only when there are some. */
const details = (ev: SessionEvent) => (ev.optionDetails?.some(Boolean) ? { optionDetails: ev.optionDetails } : {});

/** The request a held Codex PermissionRequest describes (#302). */
export const codexAskOf = (ev: SessionEvent): Pending => pendingFor(ev)!;

/** An MCP server's form or link as Ledge shows it (Elicitation): the form's fields from the JSON schema the server sent, in its order. */
function mcpAskOf(ev: SessionEvent): McpAsk | undefined {
  if (!ev.tool) return undefined;
  const input = ev.toolInput ?? {};
  const mode = input.mode === 'url' ? 'url' : 'form';
  if (mode === 'url') return { server: ev.tool.slice(0, 200), mode, ...(typeof input.url === 'string' && input.url ? { url: input.url.slice(0, 2000) } : {}) };
  const schema = (input.requested_schema && typeof input.requested_schema === 'object' ? input.requested_schema : {}) as { properties?: unknown; required?: unknown };
  const required = new Set(Array.isArray(schema.required) ? schema.required.filter((r): r is string => typeof r === 'string') : []);
  const props = schema.properties && typeof schema.properties === 'object' ? Object.entries(schema.properties as Record<string, unknown>) : [];
  const fields = props.slice(0, 30).map(([name, prop]) => {
    const title = prop && typeof prop === 'object' && typeof (prop as { title?: unknown }).title === 'string' ? (prop as { title: string }).title : '';
    return { name: name.slice(0, 200), ...(title ? { title: title.slice(0, 200) } : {}), ...(required.has(name) ? { required: true as const } : {}) };
  });
  return { server: ev.tool.slice(0, 200), mode, fields };
}

/** The MCP server's form or link was answered in the terminal: its call goes on. */
const withoutMcpAsk = (s: Session, at: string): Session => ({ ...s, state: 'working', pending: undefined, lastHookAt: at, lastActivityAt: at });

/** The notices of Claude Code that say an MCP server's form or link was answered (or its page done with). */
const MCP_ANSWERED = new Set(['elicitation_response', 'elicitation_complete']);

/** Whether a request's text is the very command: the hook gave it, and nothing of it was cut (its input is, past INPUT_MAX). A command read
 *  off the screen is wrapped or scrolled, so it never counts. One that asks to run outside the sandbox is more than its text. */
const wholeCommand = (ev: SessionEvent): boolean => ev.tool === 'Bash' && !!ev.text && ev.toolInput?.command === ev.text && !ev.toolInput.dangerouslyDisableSandbox;

function pendingFor(ev: SessionEvent): Pending | undefined {
  if (ev.name === 'PermissionRequest') {
    const diff = !!ev.tool && DIFF_TOOLS.has(ev.tool);
    return { kind: diff ? 'diff' : 'permission', text: ev.text ?? '', ...(wholeCommand(ev) ? { whole: true as const } : {}), tool: ev.tool, source: 'hook' };
  }
  if (ev.name === 'PreToolUse' && ev.tool && QUESTION_TOOLS.has(ev.tool)) {
    // The tool is kept only when it is not Claude's, so its PostToolUse can still be matched (see pendingTool).
    // Several questions, or one taking several answers, come as one form (its questions and its id) answered with session.answer.
    const form = ev.questions?.length ? { questions: ev.questions, ...(ev.requestId ? { requestId: ev.requestId } : {}) } : {};
    return { kind: 'question', text: ev.text ?? '', ...(ev.options ? { options: ev.options } : {}), ...details(ev), ...form, source: 'hook', ...(ev.tool !== 'AskUserQuestion' ? { tool: ev.tool } : {}) };
  }
  if (ev.name === 'PreToolUse' && ev.tool === 'ExitPlanMode') {
    const plan = ev.toolInput?.plan;
    return { kind: 'plan', text: ev.text ?? '', ...(typeof plan === 'string' && plan.trim() ? { body: plan } : {}), source: 'hook' };
  }
  if (ev.name === 'Elicitation') {
    const mcp = mcpAskOf(ev);
    return mcp ? { kind: 'question', text: ev.text ?? '', tool: mcp.server, mcp, source: 'hook' } : undefined;
  }
  if (ev.name === 'Notification' && ev.kind === 'permission') {
    return { kind: 'permission', text: ev.text ?? '', source: 'hook' };
  }
  if (ev.name === 'NativeRequest') {
    // OMP's own dialog (spec 2026-10-20 §3.3): its exact text and options, nothing inferred about permission.
    return { kind: 'question', text: ev.text ?? '', ...(ev.options?.length ? { options: ev.options } : {}), ...(ev.questions ? { questions: ev.questions } : {}), ...(ev.requestId ? { requestId: ev.requestId } : {}), source: 'rpc', tool: 'omp' };
  }
  if (ev.name === 'PanePrompt') {
    return { kind: ev.kind ?? 'permission', text: ev.text ?? '', ...(ev.tool ? { tool: ev.tool } : {}), ...(ev.body ? { body: ev.body, ...(ev.kind === 'diff' ? { whole: true as const } : {}) } : {}), ...(ev.noAlways ? { noAlways: true as const } : {}), ...(ev.noNote ? { noNote: true as const } : {}), ...(ev.autoMode ? { autoMode: true as const } : {}), ...(ev.terminal ? { terminal: ev.terminal } : {}), options: ev.options, ...details(ev), source: 'pane' };
  }
  return undefined;
}

/** Richer wins: a hook pending is never replaced by a pane pending. */
function mergePending(current: Pending | undefined, incoming: Pending): Pending {
  // A question answered by a message gives way to anything the agent asks after it: nothing on screen waits for it.
  // Nor does one not read whole keep anything: what is read in its place says all there is.
  if (!current || isAsyncAsk(current) || current.terminal) return incoming;
  if (current.source === 'hook' && incoming.source === 'pane') return current;
  // The hook's request is the one the dialog read just before shows: what that dialog offers (auto mode) stays offered.
  if (incoming.source === 'hook' && current.source === 'pane') return offersAutoMode(current) && incoming.kind === 'permission' ? { ...incoming, autoMode: true } : incoming;
  // Two requesters (main agent, helpers) never merge: the first request keeps the card.
  if (current.helperId !== incoming.helperId) return current;
  // A permission/diff request over a richer hook pending (plan, question) keeps that kind.
  if (current.source === 'hook' && (current.kind === 'plan' || current.kind === 'question') && incoming.source === 'hook') return current;
  const kind = incoming.kind;
  // The descriptions belong to the options they came with.
  const options = incoming.options ?? current.options;
  const optionDetails = incoming.options ? incoming.optionDetails : current.optionDetails;
  const { optionDetails: _old, whole: _whole, ...rest } = { ...current, ...incoming };
  // What is known of the text goes with the text kept.
  const whole = incoming.text ? incoming.whole : current.whole;
  return { ...rest, kind, text: incoming.text || current.text, ...(whole ? { whole } : {}), tool: incoming.tool ?? current.tool, options, ...(optionDetails ? { optionDetails } : {}) };
}

/** The alert a request was first shown under stays with it, and only with it: read under the alert agy's signal still vouches for, the
 *  same text again, or a cut command now whole. */
function sameWait(was: Pending | undefined, now: Pending, announced: string | undefined): Pending {
  const { announced: _old, ...rest } = now;
  if (!was || was.helperId !== now.helperId) return rest;
  const alert = was.terminal?.why === 'unread' ? (was.terminal.alert === announced && askedKind(was) === askedKind(now) ? announced : undefined)
    : (was.kind === now.kind && was.text === now.text) || readAtLast(was, now) ? was.announced : undefined;
  return alert ? { ...rest, announced: alert } : rest;
}

/** The tool whose PostToolUse means a hook pending was answered (in the terminal or from Ledge). */
export function pendingTool(p: Pending): string | undefined {
  if (p.kind === 'question') return p.tool ?? 'AskUserQuestion';
  if (p.kind === 'plan') return 'ExitPlanMode';
  return p.tool;
}

/**
 * The hook that says a request typed from Ledge was taken: the PostToolUse (or its failure) of the tool it is for,
 * from the same requester. Nothing for a request no tool is tied to (the pane's, a Notification's): the screen tells.
 */
export function answeredBy(p: Pending, ev: SessionEvent): boolean {
  if (p.source !== 'hook' || (ev.name !== 'PostToolUse' && ev.name !== 'PostToolUseFailure')) return false;
  const tool = pendingTool(p);
  return tool !== undefined && ev.tool === tool && ev.helperId === p.helperId;
}

/** A pane pending or a tool-less one (from a Notification) cannot be matched to a tool: any tool run ends it. */
function clearedByToolRun(p: Pending, tool: string | undefined): boolean {
  if (isAsyncAsk(p)) return false;
  const t = pendingTool(p);
  return p.source === 'pane' || t === undefined || t === tool;
}

function setHelper(s: Session, id: string, patch: Partial<Helper>, kind = 'subagent'): Helper[] {
  const i = s.helpers.findIndex(h => h.id === id);
  if (i < 0) return [...s.helpers, { id, kind, task: '', state: 'working', ...patch }];
  const helpers = [...s.helpers];
  helpers[i] = { ...helpers[i]!, ...patch };
  return helpers;
}

/** The parent's state once a pending is gone: a turn in progress is working, a parent at rest stays at rest. */
function settled(state: SessionState): SessionState {
  return state === 'waiting_permission' || state === 'waiting_input' ? 'working' : state;
}

/** The parent's state once its helper-routed pending is answered: what it was doing underneath. */
function restored(s: Session): SessionState {
  return s.pending?.parentState ?? settled(s.state);
}

/** Main-thread activity under a helper-routed pending: the request stays, the resting state underneath moves. */
function underHelper(s: Session, parentState: SessionState, at: string, extra: Partial<Session> = {}): Session {
  return { ...s, ...extra, pending: { ...s.pending!, parentState }, lastHookAt: at, lastActivityAt: at };
}

/**
 * Events fired inside a subagent (helperId set). They never clear or replace the parent's pending and never
 * flip the parent to working; a helper permission is routed to the parent only when nothing is pending there.
 */
/**
 * Cursor Agent: a subagent's first hook (its own id) takes over the oldest working helper its parent's Task named
 * (`task:<call id>`), with that name. Parallel Tasks are matched in launch order.
 */
function adoptCursorTask(s: Session, id: string): Session {
  if (s.tool !== 'cursor' || id.startsWith('task:') || s.helpers.some(h => h.id === id)) return s;
  const i = s.helpers.findIndex(h => h.id.startsWith('task:') && h.state === 'working');
  if (i < 0) return s;
  const helpers = [...s.helpers];
  helpers[i] = { ...helpers[i]!, id };
  return { ...s, helpers };
}

/**
 * Claude Code announces every helper it shows with SubagentStart. Its internal agents (delegated observation) skip
 * it and not always send SubagentStop, so a helper first seen through another event is not tracked; a request of
 * its own is still routed to the parent.
 */
const untracked = (s: Session, id: string) => s.tool === 'claude' && !s.helpers.some(h => h.id === id);

function reduceHelper(s: Session, ev: SessionEvent & { helperId: string }): Session {
  s = adoptCursorTask(s, ev.helperId);
  const at = ev.at;
  const id = ev.helperId;
  const own = s.pending?.helperId === id;
  // A description arriving with any event names a helper that has none (Claude Code's comes after SubagentStart).
  const named = ev.task && !s.helpers.find(h => h.id === id)?.task ? { task: ev.task } : {};
  const track = (patch: Partial<Helper>, kind?: string) => (untracked(s, id) ? s.helpers : setHelper(s, id, { ...patch, ...named }, kind));
  switch (ev.name) {
    case 'SubagentStart': {
      const known = s.helpers.find(h => h.id === id);
      const patch: Partial<Helper> = { state: 'working', kind: ev.tool ?? known?.kind ?? 'subagent', task: ev.text || known?.task || ev.task || '' };
      return { ...s, helpers: setHelper(s, id, patch), lastHookAt: at, lastActivityAt: at };
    }
    case 'SubagentStop': {
      const helpers = track({ state: 'exited' }, ev.tool ?? 'subagent');
      if (own) return { ...s, helpers, pending: undefined, state: restored(s), lastHookAt: at, lastActivityAt: at };
      return { ...s, helpers, lastHookAt: at, lastActivityAt: at };
    }
    case 'PermissionRequest': {
      const helpers = track({ state: 'waiting_permission' });
      if (s.pending && s.pending.source === 'hook') return { ...s, helpers, lastHookAt: at, lastActivityAt: at };
      const pending = { ...pendingFor(ev)!, helperId: id, parentState: settled(s.state) };
      return { ...s, helpers, state: 'waiting_permission', pending, lastHookAt: at, lastActivityAt: at };
    }
    case 'PreToolUse':
    case 'PostToolUse':
    case 'PostToolUseFailure': {
      const helper = s.helpers.find(h => h.id === id);
      const busy = ev.name === 'PreToolUse' && helper?.state === 'waiting_permission';
      const helpers = busy ? s.helpers : track({ state: ev.interrupt ? 'idle' : 'working' });
      if (ev.name !== 'PreToolUse' && own && (ev.interrupt || clearedByToolRun(s.pending!, ev.tool))) {
        return { ...s, helpers, pending: undefined, state: restored(s), lastHookAt: at, lastActivityAt: at };
      }
      return { ...s, helpers, lastHookAt: at, lastActivityAt: at };
    }
    default:
      return { ...s, lastHookAt: at, lastActivityAt: at };
  }
}

function withoutReply(s: Session): Session {
  const { lastReply: _gone, ...rest } = s;
  return rest;
}

/** A hook's permission, with the auto-mode offer of the permission dialog on screen (Claude Code's 2.1.318 on). */
function withAutoOffer(s: Session, shown: Pending): Session {
  const p = s.pending;
  if (!p || p.kind !== 'permission' || shown.kind !== 'permission' || !!p.autoMode === !!shown.autoMode) return s;
  const { autoMode: _was, ...rest } = p;
  return { ...s, pending: shown.autoMode ? { ...rest, autoMode: true } : rest };
}

function samePending(a: Pending, b: Pending): boolean {
  return a.kind === b.kind && a.text === b.text && a.body === b.body && a.tool === b.tool && a.source === b.source
    && JSON.stringify(a.terminal) === JSON.stringify(b.terminal)
    && JSON.stringify(a.options) === JSON.stringify(b.options) && JSON.stringify(a.optionDetails) === JSON.stringify(b.optionDetails);
}

/**
 * Cursor Agent never says a subagent stopped. A foreground Task blocks its parent, so the parent's own next step (a tool,
 * the end of the turn, a new prompt) means its helpers are done; launching more Tasks (helper events) does not. A
 * background helper ended this way comes back with its next tool run.
 */
function endCursorHelpers(s: Session, ev: SessionEvent): Session {
  if (s.tool !== 'cursor' || ev.source !== 'hook' || ev.helperId || !s.helpers.some(h => h.state === 'working')) return s;
  const moves = ev.name === 'PostToolUse' || ev.name === 'PostToolUseFailure' || ev.name === 'Stop' || ev.name === 'StopFailure'
    || ev.name === 'UserPromptSubmit' || ev.name === 'PreToolUse';
  return moves ? { ...s, helpers: s.helpers.map(h => (h.state === 'working' ? { ...h, state: 'exited' } : h)) } : s;
}

/** The session with a (possibly empty) topic from `source`, its title following; identical when nothing changes. */
function withTopic(s: Session, text: string, source: TopicSource | undefined): Session {
  const topic = cleanTopic(text) || undefined;
  if (topic === s.topic && (topic ? source : undefined) === s.topicSource) return s;
  const { topic: _t, topicSource: _ts, ...rest } = s;
  const next: Session = topic ? { ...rest, topic, topicSource: source } : rest;
  return { ...next, title: sessionTitle(next) };
}

/** A tool's label as one short line: its first non-empty line, spaces collapsed, cut to DOING_LABEL_MAX with « … ». */
export function doingLabel(text: string): string {
  const line = (text.split(/\r?\n/).map(l => l.trim()).find(l => l.length > 0) ?? '').replace(/\s+/g, ' ');
  if (line.length <= DOING_LABEL_MAX) return line;
  let end = DOING_LABEL_MAX - 1;
  if (/[\ud800-\udbff]/.test(line[end - 1] ?? '')) end--;
  return `${line.slice(0, end).trimEnd()}…`;
}

function withRunning(s: Session, running: RunningCall[]): Session {
  if (running.length) return { ...s, running };
  if (!s.running) return s;
  const { running: _gone, ...rest } = s;
  return rest;
}

/** The index of the call an end or a refusal is for: its id when both have one, else the oldest call of that tool. */
function callIndex(running: RunningCall[], tool: string | undefined, id: string | undefined): number {
  if (id) { const i = running.findIndex(c => c.id === id); if (i >= 0) return i; }
  return running.findIndex(c => c.tool === tool && (!id || !c.id));
}

/**
 * The tools the agent itself is running (`running`), after an event. Its own PreToolUse adds a call, unless that tool is a
 * request (a question, a plan); the call's end removes it, matched by id, else the oldest of that tool, so parallel calls
 * end in any order. A request keeps the calls and marks the one that asked (`asks`); accepted, it runs on; refused from
 * Ledge, that call goes.
 * The end of the turn (rest, error, exit, a new prompt) drops them all. A subagent's events never touch them.
 */
function withCalls(before: Session, next: Session, ev: SessionEvent): Session {
  const running = next.running ?? [];
  if (next.state === 'idle' || next.state === 'error' || next.state === 'exited' || next.state === 'starting') return withRunning(next, []);
  if (ev.helperId) return next;
  if (ev.name === 'UserPromptSubmit') return withRunning(next, []);
  if (ev.name === 'PreToolUse' && ev.tool && !QUESTION_TOOLS.has(ev.tool) && ev.tool !== 'ExitPlanMode') {
    if (ev.toolUseId && running.some(c => c.id === ev.toolUseId)) return next; // the same call announced again
    const call: RunningCall = { ...(ev.toolUseId ? { id: ev.toolUseId } : {}), tool: ev.tool, label: doingLabel(ev.text ?? '') || ev.tool, since: ev.at };
    return withRunning(next, [...running, call].slice(-RUNNING_MAX));
  }
  if (ev.name === 'PostToolUse' || ev.name === 'PostToolUseFailure') {
    const i = callIndex(running, ev.tool, ev.toolUseId);
    return i < 0 ? next : withRunning(next, running.filter((_, j) => j !== i));
  }
  // The request this event put up names the call that asked: by its id, else the newest call of that tool.
  if (ev.name === 'PermissionRequest' && next.pending && next.pending !== before.pending && next.pending.source === 'hook') {
    let i = ev.toolUseId ? running.findIndex(c => c.id === ev.toolUseId) : -1;
    if (i < 0 && !ev.toolUseId) i = running.map(c => c.tool).lastIndexOf(ev.tool ?? '');
    if (i < 0) return withoutAsks(next, running);
    return withRunning(next, running.map((c, j) => (j === i ? { ...c, asks: true as const } : withoutAsk(c))));
  }
  // Refused from Ledge: the tool will not run, so the call that asked goes.
  if (ev.name === 'Decided' && ev.decision === 'deny' && before.pending && !before.pending.helperId) {
    const i = running.findIndex(c => c.asks);
    return i < 0 ? withoutAsks(next, running) : withRunning(next, running.filter((_, j) => j !== i));
  }
  // Once no request waits, no call is the one asking any more (accepted, or answered elsewhere).
  return next.pending ? next : withoutAsks(next, running);
}

function withoutAsk(c: RunningCall): RunningCall {
  if (!c.asks) return c;
  const { asks: _a, ...rest } = c;
  return rest;
}

function withoutAsks(s: Session, running: RunningCall[]): Session {
  return running.some(c => c.asks) ? withRunning(s, running.map(withoutAsk)) : s;
}

/**
 * The `<task-notification>` blocks a prompt carries (Claude Code: a background command or agent that finished, its status, told to
 * the agent as a prompt): each one's task id and call id.
 */
export function taskNotifications(text: string): Array<{ taskId?: string; toolUseId?: string }> {
  const out: Array<{ taskId?: string; toolUseId?: string }> = [];
  for (const m of text.matchAll(/<task-notification>([\s\S]*?)<\/task-notification>/g)) {
    const tag = (name: string) => new RegExp(`<${name}>\\s*([^<\\s]+)\\s*</${name}>`).exec(m[1]!)?.[1];
    const taskId = tag('task-id'), toolUseId = tag('tool-use-id');
    if (taskId || toolUseId) out.push({ ...(taskId ? { taskId } : {}), ...(toolUseId ? { toolUseId } : {}) });
  }
  return out;
}

function withBackgroundList(s: Session, background: BackgroundCommand[]): Session {
  if (background.length) return { ...s, background };
  if (!s.background) return s;
  const { background: _gone, ...rest } = s;
  return rest;
}

/**
 * What the agent leaves running besides its turn (issue #1), after an event. The main agent's Bash with `run_in_background` joins
 * `background` when its call returns (its PostToolUse: the command now runs alone), with its description. Claude Code tells the end
 * of each background command and agent in a `<task-notification>` it sends as a prompt (at once when the session rests, after the
 * turn otherwise): that command leaves, and a helper it names (a background agent's task id is its agent id) is finished, its
 * SubagentStop may never come. The session's end drops them all.
 */
function withBackground(next: Session, ev: SessionEvent): Session {
  if (next.state === 'exited') return withBackgroundList(next, []);
  const background = next.background ?? [];
  // The agent stopped a background task itself (TaskStop, KillShell before it): Claude Code sends no notification for it (seen
  // 2026-11-17). Its command leaves, or the helper it names (a background agent) is finished. From the agent or one of its helpers.
  if (ev.name === 'PostToolUse' && (ev.tool === 'TaskStop' || ev.tool === 'KillShell')) {
    const raw = ev.toolInput?.task_id ?? ev.toolInput?.shell_id;
    const id = typeof raw === 'string' ? raw : '';
    if (!id) return next;
    const s1 = next.helpers.some(h => h.id === id && helperAtWork(h)) ? { ...next, helpers: next.helpers.map(h => (h.id === id && helperAtWork(h) ? { ...h, state: 'exited' as const } : h)) } : next;
    return withBackgroundList(s1, background.filter(c => c.taskId !== id));
  }
  if (ev.helperId) return next;
  if (ev.name === 'PostToolUse' && ev.tool === 'Bash' && ev.toolUseId && ev.toolInput?.run_in_background === true && !background.some(c => c.id === ev.toolUseId)) {
    const text = (k: string) => (typeof ev.toolInput?.[k] === 'string' ? doingLabel(ev.toolInput[k] as string) : '');
    const cmd: BackgroundCommand = { id: ev.toolUseId, label: text('description') || text('command') || 'Bash', since: ev.at, ...(ev.backgroundTaskId ? { taskId: ev.backgroundTaskId } : {}) };
    return withBackgroundList(next, [...background, cmd].slice(-BACKGROUND_MAX));
  }
  if (ev.name === 'UserPromptSubmit' && ev.text?.includes('<task-notification>')) {
    const done = taskNotifications(ev.text);
    const calls = new Set(done.flatMap(d => (d.toolUseId ? [d.toolUseId] : [])));
    const tasks = new Set(done.flatMap(d => (d.taskId ? [d.taskId] : [])));
    const ended = next.helpers.some(h => tasks.has(h.id) && helperAtWork(h));
    const s1 = ended ? { ...next, helpers: next.helpers.map(h => (tasks.has(h.id) && helperAtWork(h) ? { ...h, state: 'exited' as const } : h)) } : next;
    return withBackgroundList(s1, background.filter(c => !calls.has(c.id)));
  }
  return next;
}

/** A helper's own event dates it (`lastAt`): one at work that stays silent too long is taken as finished (poller, HELPER_STALE_MS). */
function datedHelper(next: Session, ev: SessionEvent): Session {
  if (!ev.helperId || ev.source !== 'hook') return next;
  const i = next.helpers.findIndex(h => h.id === ev.helperId);
  if (i < 0 || next.helpers[i]!.state === 'exited' || next.helpers[i]!.lastAt === ev.at) return next;
  const helpers = [...next.helpers];
  helpers[i] = { ...helpers[i]!, lastAt: ev.at };
  return { ...next, helpers };
}

/** An unread request ends by its own event, by what the user did from Ledge (closing the session), by the request read in its place, or with the session: another tool's hook, or a prompt seen
 *  under the window, does not say it was answered. */
function stillUnread(s: Session, next: Session, ev: SessionEvent): Session {
  if (s.pending?.terminal?.why !== 'unread' || ev.name === 'AgentWaitOver' || ev.name === 'Decided' || next.pending || next.state === 'exited') return next;
  return { ...next, state: s.state, pending: s.pending };
}

export function reduce(s: Session, ev: SessionEvent): Session {
  const next = datedHelper(withBackground(withCalls(s, stillUnread(s, reduceEvent(s, ev), ev), ev), ev), ev);
  if (next === s) return s;
  let changed = false;
  const helpers = next.helpers.map(h => {
    if (h.state === 'exited' || next.state === 'exited') {
      if (h.state === 'exited' && h.finishedAt) return h;
      changed = true;
      return { ...h, state: 'exited' as const, finishedAt: h.finishedAt ?? next.exitedAt ?? ev.at };
    }
    if (!h.finishedAt) return h;
    changed = true;
    const { finishedAt: _gone, ...active } = h;
    return active;
  });
  return changed ? { ...next, helpers } : next;
}

function reduceEvent(s: Session, ev: SessionEvent): Session {
  // The agent's own conversation id follows its hooks, even a late one after the exit.
  if (ev.agentSessionId && !ev.helperId && ev.agentSessionId !== s.agentSessionId) s = { ...s, agentSessionId: ev.agentSessionId };
  if (s.state === 'exited') return s;
  // The agent's permission mode: the newest of its hooks and its pane's mode line wins (issue #64).
  if (ev.permissionMode && !ev.helperId && ev.permissionMode !== s.permissionMode) s = { ...s, permissionMode: ev.permissionMode };
  s = endCursorHelpers(s, ev);
  const at = ev.at;
  const lastHookAt = s.lastHookAt;
  if (ev.name === 'SubagentStart' || ev.name === 'SubagentStop') return ev.helperId ? reduceHelper(s, { ...ev, helperId: ev.helperId }) : s;
  if (ev.helperId && ev.source === 'hook' && ev.name !== 'SessionEnd') return reduceHelper(s, { ...ev, helperId: ev.helperId });
  // The transcript a hook names is the live one (it follows /clear and --resume): it replaces the one the launch implied.
  if (ev.source === 'hook' && ev.transcriptPath && ev.transcriptPath !== s.transcriptPath) s = { ...s, transcriptPath: ev.transcriptPath };
  // #302: Codex sends its main agent's PermissionRequest before it knows whether it will ask: with « Approve for me » (its
  // approvals_reviewer auto_review) the automatic review settles it alone, and the same payload means no question at all. Only its
  // dialog in the terminal (PanePrompt) says it waits on the person: the hook is activity, nothing more. Claude Code, OMP and Codex's
  // helpers are unchanged. Its exact request (tool, files) is held until the dialog shows, then it is the request, as before: the
  // phone judges it from the same files (an edit inside the folder needs no passkey).
  if (isCodexAsk(s, ev)) {
    const ask = pendingFor(ev)!;
    // The dialog was read before its hook: the hook's request replaces the screen's, as a hook's always did.
    if (s.pending?.source === 'pane' && !s.pending.helperId && sameCodexAsk(ask, s.pending, s.workdir ?? s.cwd)) {
      return { ...withoutCodexAsk(s), pending: ask, lastHookAt: at, lastActivityAt: at };
    }
    const call = ev.toolUseId ?? callOf(s, ask);
    return { ...withoutCodexAsk(s), codexAsk: ask, ...(call ? { codexAskCall: call } : {}), lastHookAt: at, lastActivityAt: at };
  }
  // The held request was settled without a dialog (the automatic review: the tool ran, or the turn ended on a refusal).
  if (endsCodexAsk(s, ev)) s = withoutCodexAsk(s);

  switch (ev.name) {
    case 'SessionEnd':
      return { ...s, state: 'exited', pending: undefined, exitCode: ev.exitCode ?? null, exitedAt: s.exitedAt ?? at, lastActivityAt: at };
    case 'PaneUnreadable': {
      // The terminal can no longer be read: no dialog will prove a held request, so it waits now, as the hook alone did before #302.
      if (s.paneUnreadable) return s;
      const ask = s.codexAsk;
      const marked = { ...withoutCodexAsk(s), paneUnreadable: true as const };
      return ask && !s.pending ? { ...marked, state: 'waiting_permission', pending: ask, lastActivityAt: at } : marked;
    }
    case 'PaneMode':
      return s; // its mode was taken above; it says nothing else
    case 'PaneReadable': {
      // Read again: the dialog decides the next requests; the one shown stays until its tool ran or the turn ended.
      if (!s.paneUnreadable) return s;
      const { paneUnreadable: _gone, ...rest } = s;
      return rest;
    }
    case 'PaneGone':
      return { ...s, state: 'exited', pending: undefined, exitCode: null, exitedAt: s.exitedAt ?? at, lastActivityAt: at };
    case 'PaneChanged':
      return s.lastActivityAt === at ? s : { ...s, lastActivityAt: at };
    case 'PaneTitle': {
      if (s.topicSource === 'user') return s;
      const t = ev.text ?? '';
      const rest = ledgeTitleRest(t, s.name);
      // A bare Ledge name is no topic; one an earlier launch stored as such (`-n`) is dropped, so a prompt or a title sets one.
      if (rest === '') return s.topicSource === 'pane' && s.topic !== undefined && ledgeTitleRest(s.topic, s.name) === '' ? withTopic(s, '', undefined) : s;
      return withTopic(s, rest ?? t, 'pane');
    }
    case 'Renamed': return withTopic(s, ev.text ?? '', ev.text?.trim() ? 'user' : undefined);
    case 'PaneIdle': {
      // The pane shows Claude waiting for a prompt. Ends what no hook ends (a denied request, an Esc) and drops a
      // request answered or dismissed in the terminal. A recent hook describes the turn better; a helper may still wait.
      // After a failed answer (error), a request read from the pane that the pane no longer shows was answered in the
      // terminal: it goes, or it would refuse every reply and decision with nothing on screen to answer (seen with agy).
      if (s.state === 'error' && s.pending?.source === 'pane' && !s.pending.helperId) return { ...s, state: 'idle', pending: undefined, lastActivityAt: at };
      if (s.state === 'idle' || s.state === 'error' || s.pending?.helperId || isAsyncAsk(s.pending)) return s;
      if (lastHookAt && Date.parse(at) - Date.parse(lastHookAt) < HOOK_PRIORITY_MS) return s;
      return { ...s, state: 'idle', pending: undefined, lastActivityAt: at };
    }
    case 'InjectFailed':
      return { ...s, state: 'error', lastError: ev.text ?? 'injection not confirmed', lastActivityAt: at };
    case 'Decided': {
      // Who answered the request from Ledge, kept with its key: « Déjà traitée sur … » on the devices that did not.
      const answer = ev.by && s.pending ? { lastAnswer: { key: pendingKey(s.pending), by: ev.by, at, ...(ev.decision ? { decision: ev.decision } : {}) } } : {};
      const helperId = s.pending?.helperId;
      if (helperId) {
        const state = restored(s);
        const helpers = s.helpers.some(h => h.id === helperId) ? setHelper(s, helperId, { state: 'working' }) : s.helpers;
        return { ...s, ...answer, state, helpers, pending: undefined, lastError: state === 'error' ? s.lastError : undefined, lastActivityAt: at };
      }
      // Ledge's own keys start the next step as a hook would: the pane, still at rest until the agent redraws (and
      // its prompt hook has run), gets the same grace instead of ending the turn it just started.
      return { ...s, ...answer, state: 'working', pending: undefined, lastError: undefined, lastHookAt: at, lastActivityAt: at };
    }
    case 'Stop': {
      // The turn's last message rides on the hook; a Stop without one keeps what the last Stop said.
      const lastReply = ev.text ? { text: ev.text, at, ...(ev.kind === 'plan' ? { plan: true } : {}) } : s.lastReply;
      if (s.pending?.helperId) return underHelper(s, 'idle', at, { lastReply });
      // Codex's questions wait past the turn (0.179 ends it right after asking): the user's answer is the next prompt.
      if (isAsyncAsk(s.pending)) return { ...s, state: 'waiting_input', lastReply, lastHookAt: at, lastActivityAt: at };
      return { ...s, state: 'idle', pending: undefined, lastReply, lastHookAt: at, lastActivityAt: at };
    }
    case 'StopFailure': {
      // A failure reported after the turn already ended (Cursor Agent sends a stray one after an abort) changes nothing.
      if (s.state === 'idle') return s;
      const lastError = ev.text || 'the turn stopped on an error';
      if (s.pending?.helperId) return underHelper(s, 'error', at, { lastError });
      return { ...s, state: 'error', pending: undefined, lastError, lastHookAt: at, lastActivityAt: at };
    }
    case 'PostToolUse':
    case 'PostToolUseFailure': {
      // Esc interrupts the turn: Claude waits for input and no Stop follows.
      const rest = ev.interrupt ? 'idle' : 'working';
      if (s.pending?.helperId) return underHelper(s, rest, at);
      if (s.pending && !ev.interrupt && !clearedByToolRun(s.pending, ev.tool)) return { ...s, lastHookAt: at, lastActivityAt: at };
      return { ...s, state: rest, pending: undefined, lastHookAt: at, lastActivityAt: at };
    }
    case 'AgentWaits': {
      if (!ev.terminal) return s;
      const pending: Pending = { kind: 'question', text: ev.text ?? '', source: 'pane', noAlways: true, noNote: true, terminal: ev.terminal };
      if (s.pending && samePending(s.pending, pending)) return s;
      return { ...s, state: ev.terminal.asks === 'question' ? 'waiting_input' : 'waiting_permission', pending, lastActivityAt: at };
    }
    case 'AgentWaitOver':
      return s.pending?.source === 'pane' && !s.pending.helperId ? { ...s, state: ev.atRest ? 'idle' : 'working', pending: undefined, lastActivityAt: at } : s;
    case 'PanePrompt': {
      // An MCP server's dialog is the hook's: whatever the pane is read as meanwhile does not replace it.
      if (s.pending?.mcp) return s;
      // A dialog on screen is what waits now: a question answered by a message gives way to it.
      if (isAsyncAsk(s.pending)) { const { pending: _asked, ...rest } = s; s = rest; }
      const incoming = pendingFor(ev)!;
      // #302: Codex's dialog proves its held request waits: the hook's exact request is the one shown and answered.
      if (s.codexAsk) {
        const ask = s.codexAsk;
        s = withoutCodexAsk(s);
        // An MCP tool's call says nothing its input does not (often `{}`): its dialog's question is the request's text.
        const shownAsk = ask.tool?.startsWith('mcp__') ? { ...ask, text: incoming.text } : ask;
        if (!s.pending && sameCodexAsk(ask, incoming, s.workdir ?? s.cwd)) return { ...s, state: 'waiting_permission', pending: shownAsk, lastActivityAt: at };
      }
      // A hook question the pane has moved past (the next question of an AskUserQuestion, its review: the last one
      // answered in the terminal) gives way to what the pane asks. No hook reports the next one: only the end of all.
      const moved = s.pending?.source === 'hook' && s.pending.kind === 'question' && incoming.kind === 'question'
        && !sameQuestion(incoming.text, s.pending.text);
      // A form moved on in the terminal keeps the questions still to answer, the one on screen first; its review is the pane's.
      const form = moved ? s.pending!.questions : undefined;
      const shownAt = form ? form.findIndex(q => sameQuestion(incoming.text, q.question)) : -1;
      if (form && shownAt > 0) return { ...s, pending: { ...s.pending!, text: form[shownAt]!.question, questions: form.slice(shownAt) }, lastActivityAt: at };
      // A Notification's request names no tool and no option: the pane's says more (question 2 of an AskUserQuestion
      // whose question 1 was answered from Ledge: its Decided emptied the card before the Notification came).
      const bare = s.pending?.source === 'hook' && s.pending.kind === 'permission' && !s.pending.tool;
      // A hook's request keeps the card; the dialog read on screen only says whether it offers auto mode. The daemon checks
      // the dialog is that request again before any key: an offer read off another one is refused then, never typed.
      if (s.pending?.source === 'hook' && !moved && !bare) return withAutoOffer(s, incoming);
      if (!moved && hooksReportPrompts(s) && lastHookAt && Date.parse(at) - Date.parse(lastHookAt) < HOOK_PRIORITY_MS) return s;
      let pending = moved ? { ...incoming, ...(s.pending!.helperId ? { helperId: s.pending!.helperId } : {}) } : bare ? incoming : sameWait(s.pending, mergePending(s.pending, incoming), ev.announced);
      // Codex asks "Implement this plan?" under the plan it just proposed: its last reply is what to review.
      if (pending.kind === 'plan' && !pending.body && s.tool === 'codex' && s.lastReply) pending = { ...pending, body: s.lastReply.text };
      if (s.pending && samePending(s.pending, pending)) return s;
      const state = pending.kind === 'question' ? 'waiting_input' : 'waiting_permission';
      return { ...s, state, pending, lastActivityAt: at };
    }
    case 'QueueUpdate': { const { queue: _q, ...rest } = s; return ev.queue?.length ? { ...rest, queue: ev.queue } : s.queue ? rest : s; }
    case 'AgentMessage': return s.lastActivityAt === at ? s : { ...s, lastActivityAt: at };
    case 'NativeRequest': {
      // A second dialog waits in the harness's queue (the host keeps it): the first request holds the card until it is answered.
      if (s.pending) return s;
      return { ...s, state: 'waiting_input', pending: pendingFor(ev)!, lastActivityAt: at };
    }
    // An MCP server's form or link waits in the terminal: the card shows it until it is answered there (docs/mockups/
    // ledge-claude-mcp-forms.html). A hook's request already waiting keeps the card; one read from the pane gives way.
    case 'Elicitation': {
      const ask = pendingFor(ev);
      if (!ask || (s.pending && s.pending.source !== 'pane')) return { ...s, lastHookAt: at, lastActivityAt: at };
      return { ...s, state: 'waiting_input', pending: ask, lastHookAt: at, lastActivityAt: at };
    }
    case 'ElicitationResult': return s.pending?.mcp ? withoutMcpAsk(s, at) : { ...s, lastHookAt: at, lastActivityAt: at };
    // A call auto mode refused is over: the thread says so (history), nothing waits.
    case 'PermissionDenied': return { ...s, lastHookAt: at, lastActivityAt: at };
    case 'SessionStart':
    case 'UserPromptSubmit':
    case 'PreToolUse':
    case 'PermissionRequest':
    case 'Notification': {
      // The harness's cross-session notices are not the user's words: no topic, and the last reply still waits for the user.
      const notice = ev.name === 'UserPromptSubmit' && !!ev.text && (!!crossSessionNotices(ev.text) || !!ledgeNotice(ev.text) || !!ledgeTask(ev.text));
      if (ev.name === 'UserPromptSubmit' && ev.text && !s.topic && !notice && !crossSession(ev.text) && !parseRigPrompt(ev.text, at)) s = withTopic(s, ev.text, 'prompt'); // OpenRig's words are not the session's subject
      // OMP's dialog is closed by OMP's own word (a cancel) or by the answer: an action starting meanwhile (its `ask` call is
      // announced after its dialog) is not the end of the request.
      if (s.pending?.source === 'rpc' && ev.name === 'PreToolUse') return { ...s, lastHookAt: at, lastActivityAt: at };
      // Codex waits for the answers to its questions running other tools (0.163 sleeps in `clocksleep`): they stay asked.
      if (isAsyncAsk(s.pending) && ev.name === 'PreToolUse' && !pendingFor(ev)) return { ...s, lastHookAt: at, lastActivityAt: at };
      // Claude Code tells that an MCP server's form or link was answered (its ElicitationResult may not have run).
      if (ev.name === 'Notification' && ev.notice && MCP_ANSWERED.has(ev.notice) && s.pending?.mcp) return withoutMcpAsk(s, at);
      const incoming = pendingFor(ev);
      if (incoming) {
        // A Notification never overwrites an existing pending, a hook's or the pane's (question 2 of an AskUserQuestion,
        // #31): it names no tool and no option. Only the hook timestamp moves.
        if (ev.name === 'Notification' && s.pending) return { ...s, lastHookAt: at, lastActivityAt: at };
        const pending = mergePending(s.pending, incoming);
        const state = pending.kind === 'question' ? 'waiting_input' : 'waiting_permission';
        return { ...s, state, pending, lastHookAt: at, lastActivityAt: at };
      }
      // A launch, a /clear or a resume starts no turn (only UserPromptSubmit does): the state stays, so nothing "finishes".
      if (ev.name === 'Notification' || ev.name === 'SessionStart') return { ...(ev.cleared ? withoutReply(s) : s), lastHookAt: at, lastActivityAt: at };
      // A new prompt answers the last reply: it is no longer "your turn" on that text.
      const prompted = ev.name === 'UserPromptSubmit' && s.lastReply && !notice ? withoutReply(s) : s;
      // A helper's routed request outlives the main agent's own activity (background helpers).
      if (prompted.pending?.helperId) return underHelper(prompted, 'working', at);
      if (prompted === s && s.state === 'working' && s.lastActivityAt === at && !s.pending) return s;
      return { ...prompted, state: 'working', pending: undefined, lastHookAt: at, lastActivityAt: at };
    }
  }
}
