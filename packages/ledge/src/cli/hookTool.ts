import { readFileSync } from 'node:fs';
import { join } from 'node:path';
// Types only: this module must never load `@ledge/protocol` at run time (its schemas cost most of a hook's start, see hookFast.ts).
import type { SessionEvent, Tool } from '@ledge/protocol';

/**
 * What a hook says of a tool call, shared by the full hook (hook.ts) and its short path (hookFast.ts), so both send the same event.
 * Nothing here may import `@ledge/protocol`, zod or a module that does: hookFast.ts runs for every tool call of every session.
 */

export type Payload = Record<string, unknown>;
export const str = (v: unknown) => (typeof v === 'string' ? v : undefined);

/** The tools whose PreToolUse is a question to the user (daemon/state.ts QUESTION_TOOLS, which a test keeps equal). */
export const QUESTION_TOOL_NAMES: ReadonlySet<string> = new Set(['AskUserQuestion', 'request_user_input', 'request_user_input_async']);

export function describeTool(tool: string | undefined, input: unknown): string {
  const i = (input && typeof input === 'object' ? input : {}) as Payload;
  if (tool === 'Bash') return str(i.command) ?? '';
  if (tool === 'Edit' || tool === 'Write' || tool === 'MultiEdit' || tool === 'Read') return str(i.file_path) ?? '';
  if (tool === 'SendMessage') return str(i.summary) || `→ ${str(i.to) ?? ''}`;
  if (tool === 'ExitPlanMode') return str(i.plan)?.split('\n')[0] ?? 'plan';
  // Codex: the patch names its files on `*** Update File: <path>` (Add, Delete) lines.
  if (tool === 'apply_patch') {
    const files = [...(str(i.command) ?? '').matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm)].map(m => m[1]!.trim());
    return files.length ? files.join(', ') : 'patch';
  }
  return str(i.description) ?? JSON.stringify(i).slice(0, 200);
}

/** The longest reply kept from a Stop hook: enough for a long report, never a whole transcript. */
export const REPLY_MAX = 24_000;

export function cap(text: string | undefined): string | undefined {
  if (!text) return undefined;
  return text.length > REPLY_MAX ? `${text.slice(0, REPLY_MAX)}\n\n[…]` : text;
}

/** Each string of a tool input is capped: a Write carries a whole file, the daemon only shows a diff of it. */
export const INPUT_MAX = 8_000;

/** The tool's input, strings capped, or nothing when the harness gave no object. */
export function trimInput(input: unknown, max = INPUT_MAX): Record<string, unknown> | undefined {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return undefined;
  const trim = (v: unknown): unknown => typeof v === 'string' ? v.slice(0, max)
    : Array.isArray(v) ? v.map(trim)
    : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, trim(x)])) : v;
  return trim(input) as Record<string, unknown>;
}

/** A tool_response as text: a string as is, `{stdout, stderr}` joined, content blocks' texts, anything else as JSON. */
export function toolOutput(response: unknown): string | undefined {
  if (response === null || response === undefined) return undefined;
  let text: string;
  if (typeof response === 'string') text = response;
  else if (Array.isArray(response)) text = response.map(b => str((b as Payload)?.text) ?? '').filter(Boolean).join('\n');
  else if (typeof response === 'object' && ('stdout' in response || 'stderr' in response)) {
    const r = response as Payload;
    text = [str(r.stdout), str(r.stderr)].filter(Boolean).join('\n');
  } else {
    try { text = JSON.stringify(response); } catch { text = String(response); }
  }
  return text.slice(0, REPLY_MAX);
}

/**
 * The first line of a Claude Code subagent's description, from the `.meta.json` beside the session transcript
 * (`<session>/subagents/agent-<id>.meta.json`). SubagentStart carries none and the file is written just after it, so
 * it is read on each of the subagent's events; its internal agents have none.
 */
export function helperDescription(transcriptPath: string | undefined, agentId: string): string | undefined {
  if (!transcriptPath?.endsWith('.jsonl') || !/^[\w-]+$/.test(agentId)) return undefined;
  try {
    const meta = JSON.parse(readFileSync(join(transcriptPath.slice(0, -'.jsonl'.length), 'subagents', `agent-${agentId}.meta.json`), 'utf8')) as Payload;
    return str(meta.description)?.split('\n')[0]?.trim() || undefined;
  } catch { return undefined; }
}

/**
 * A finished tool call (PostToolUse) or one about to run that asks nothing (PreToolUse of a tool that is not a question), as the
 * session's event; null for any other event or for a question, which the full hook maps itself.
 */
export function toolCallEvent(eventName: string, p: Payload, at: string): SessionEvent | null {
  const tool = str(p.tool_name);
  if (eventName !== 'PostToolUse' && (eventName !== 'PreToolUse' || (tool && QUESTION_TOOL_NAMES.has(tool)))) return null;
  // agent_id is present only when the hook fires inside a subagent (absent on the main thread, even with --agent).
  const agentId = str(p.agent_id) || undefined;
  const base = { at, source: 'hook' as const, ...(agentId ? { helperId: agentId } : {}) };
  const toolUseId = str(p.tool_use_id) || undefined;
  // A plan is read whole before it is approved: it is capped like a reply, not like a tool input.
  const toolInput = trimInput(p.tool_input, tool === 'ExitPlanMode' ? REPLY_MAX : INPUT_MAX);
  const call = { ...(toolUseId ? { toolUseId } : {}), ...(toolInput ? { toolInput } : {}) };
  if (eventName === 'PreToolUse') {
    const transcript = str(p.transcript_path) ? { transcriptPath: str(p.transcript_path)! } : {};
    return { name: 'PreToolUse', ...base, tool, text: describeTool(tool, p.tool_input), ...call, ...transcript };
  }
  const duration = typeof p.duration_ms === 'number' && p.duration_ms >= 0 ? { durationMs: p.duration_ms } : {};
  const output = toolOutput(p.tool_response);
  // A Bash left in the background (issue #1): its task id is what a later TaskStop names; its output is empty.
  const bgId = str((p.tool_response as Payload | undefined)?.backgroundTaskId);
  return { name: 'PostToolUse', ...base, tool, ...call, ...(output !== undefined ? { output } : {}), ...(bgId ? { backgroundTaskId: bgId } : {}), ...duration };
}

export type MappedHook = { id: string; event: SessionEvent; agent: Tool; cwd?: string };

/** A mapped event with what every hook adds: the helper's task, the agent's conversation id and permission mode. */
export function mappedOf(agent: Tool, id: string, p: Payload, event: SessionEvent): MappedHook {
  const cwd = str(p.cwd) || undefined;
  const task = agent === 'claude' && event.helperId ? helperDescription(str(p.transcript_path), event.helperId) : undefined;
  // The agent's own conversation id, which `--resume` takes; a subagent's hooks share the session's, so they add none.
  const agentSessionId = !event.helperId ? str(p.session_id) : undefined;
  // Codex says `clear` for /clear but `startup` for /new, as for a launch: the daemon, which knows the conversation before, tells them apart.
  const fresh = agent === 'codex' && event.name === 'SessionStart' && !event.helperId && p.source === 'startup';
  // The session's permission mode at this hook (issue #64); a subagent's hooks speak for the session's, so they add none.
  const permissionMode = !event.helperId ? str(p.permission_mode)?.slice(0, 40) || undefined : undefined;
  return { id, event: { ...event, ...(task ? { task } : {}), ...(fresh ? { fresh: true as const } : {}), ...(agentSessionId ? { agentSessionId } : {}), ...(permissionMode ? { permissionMode } : {}) }, agent, ...(cwd ? { cwd } : {}) };
}

/** An OpenRig seat's name as `RigSeatNameSchema` (protocol openrig.ts) takes it, which a test keeps equal. */
export const isRigSeat = (v: unknown): v is string =>
  typeof v === 'string' && v.length >= 3 && v.length <= 200 && /^[A-Za-z0-9][A-Za-z0-9._-]*@[A-Za-z0-9][A-Za-z0-9._-]*$/.test(v);

/**
 * Whether a tool response may carry an image the full hook would store (toolImages.ts): any image block, or any
 * `[Image: source: …]` line. It errs towards yes: a yes only sends the call down the full path.
 */
export function mayHoldImages(response: unknown): boolean {
  if (!Array.isArray(response)) return false;
  return response.some(b => {
    const x = (b && typeof b === 'object' ? b : {}) as Payload;
    return x.type === 'image' || (x.type === 'text' && typeof x.text === 'string' && x.text.includes('[Image: source:'));
  });
}
