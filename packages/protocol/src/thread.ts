import { z } from 'zod';
import { TRANSMISSION_OPS } from './tasks.js';
import { ATTACHMENTS_MAX, AttachmentRefSchema } from './attachments.js';
import { RigInfoSchema } from './rigMessages.js';
import { DecidedBySchema, NOTE_MAX } from './decisions.js';
import { ModeChangeSchema } from './modes.js';
import { PeerDroppedSchema, PeerHeldSchema } from './peerRefs.js';

/** Native session tracking (spec 2026-10-13 §3): what a session's thread is made of. */
export const ToolStatusSchema = z.enum(['running', 'success', 'failed', 'unknown']);
export type ToolStatus = z.infer<typeof ToolStatusSchema>;

/** A file an action touched, read from the action's input; confirmed only once the action succeeded. */
/** `from`: the path before, for a renamed file (Codex `*** Move to:`). */
export const FileChangeSchema = z.object({ path: z.string().min(1), from: z.string().min(1).optional(), change: z.enum(['add', 'edit', 'delete', 'write']), diff: z.string().optional() });
export type FileChange = z.infer<typeof FileChangeSchema>;

/** `turn` counts the prompts so far (0 before the first); `helperId` marks an item of a subagent's own thread. */
const base = { id: z.string().min(1), at: z.string().datetime(), turn: z.number().int().nonnegative(), helperId: z.string().optional() };
export const ThreadItemSchema = z.discriminatedUnion('kind', [
  /** `noteOf`: the prompt is the note typed with a refusal from Ledge (the harness takes it as the next prompt), that
   *  permission item's id: a front that shows the note on the refusal need not show it twice (issue #64). */
  z.object({ kind: z.literal('prompt'), ...base, text: z.string(), images: z.array(AttachmentRefSchema).optional(), noteOf: z.string().optional() }),
  z.object({ kind: z.literal('message'), ...base, text: z.string() }),
  /** `id` is the harness's tool_use_id when it gives one, so the result updates the same row; `byClose`: a question
   *  dismissed by Ledge closing the session. */
  z.object({ kind: z.literal('tool'), ...base, tool: z.string(), label: z.string(), input: z.string().optional(), output: z.string().optional(), error: z.string().optional(), status: ToolStatusSchema, durationMs: z.number().nonnegative().optional(), files: z.array(FileChangeSchema).default([]), byClose: z.literal(true).optional(),
    /** Images the tool returned (a browser screenshot), in order; `imagesDropped`: some were not kept. */
    images: z.array(AttachmentRefSchema).max(ATTACHMENTS_MAX).optional(), imagesDropped: z.literal(true).optional() }),
  /** `unknown`: answered in the terminal, the daemon only saw the prompt go away; `always`: allowed and not asked again;
   *  `byClose`: denied by Ledge closing the session; `by`: who answered it from Ledge (the PC or a device, its name then);
   *  `auto`: Claude Code's auto mode refused it (a `deny` nobody was asked for), `reason` the one it gave; `toAuto`: allowed
   *  with the session switched to auto mode (an `accept`: an older reader reads « allowed »).
   *  Issue #64's decision card: `note`, the note Ledge typed with a `deny`; `terminal`, no decision came from Ledge and the
   *  request is over (its action ran, or its turn ended): answered in the terminal, `decision` left unset so an older
   *  reader shows nothing new; `toolId`, the tool item of the action asked for, when the daemon could tell which. */
  z.object({ kind: z.literal('permission'), ...base, tool: z.string(), text: z.string(), decision: z.enum(['accept', 'deny', 'always', 'unknown']).optional(), byClose: z.literal(true).optional(), by: DecidedBySchema.optional(),
    auto: z.literal(true).optional(), reason: z.string().max(300).optional(), toAuto: z.literal(true).optional(),
    note: z.string().max(NOTE_MAX).optional(), terminal: z.literal(true).optional(), toolId: z.string().optional() }),
  z.object({ kind: z.literal('reply'), ...base, text: z.string() }),
  /** A command the person ran in the harness's shell mode (a prompt starting with `!`, Claude Code and Codex): it never
   *  reached the model as a prompt, but its output joins the agent's context. Read from the transcript (Claude's
   *  `<bash-input>` / `<bash-stdout>` / `<bash-stderr>`, Codex's `user_shell` command), since no hook sees it.
   *  `exitCode` once it ended, when the harness tells it; `stderr` apart when the harness keeps it apart. */
  z.object({ kind: z.literal('shell'), ...base, command: z.string(), output: z.string().optional(), stderr: z.string().optional(),
    exitCode: z.number().int().optional(), durationMs: z.number().nonnegative().optional(), status: z.enum(['running', 'success', 'failed']) }),
  z.object({ kind: z.literal('helper'), ...base, task: z.string(), agentType: z.string().optional(), state: z.enum(['working', 'exited']) }),
  /** A message this session sent to another agent; `id` is the tool_use_id, `to` the address it used, `peer` the Ledge session id, `received` the paired item's id in the peer's thread, `via` set when Ledge's mailbox carries it. */
  z.object({ kind: z.literal('sent'), ...base, to: z.string(), peer: z.string().optional(), summary: z.string().optional(), text: z.string(), status: z.enum(['sending', 'delivered', 'read', 'failed']), received: z.string().optional(), via: z.literal('ledge').optional(),
    /** The seat's own `rig send` (its Bash call), docs/mockups/ledge-openrig-messages.html: `rig.command` is what it ran. */
    rig: RigInfoSchema.optional(),
    /** A message to another machine kept in this daemon's outbox (status `sending`): gone once it is `delivered`. */
    held: PeerHeldSchema.optional() }),
  /** A message another agent sent to this session; `from` is its from-name (else its address), `sent` the paired item's id in the peer's thread. */
  z.object({ kind: z.literal('received'), ...base, from: z.string(), peer: z.string().optional(), text: z.string(), sent: z.string().optional(),
    /** An OpenRig `rig send` typed into this seat (`rig.kind` `message`): `from` is the envelope's sender, `text` its body. */
    rig: RigInfoSchema.optional() }),
  /** An automated notice of the agent's harness about messages between sessions (Claude Code's `[Cross-session idle
   *  notice]` / `[Cross-session delivery notice]`): a system event, never the user's words. `name` is the session it is
   *  about as quoted, `peer` its Ledge session id; a delivery notice says the outcome of `count` messages to `recipients`. */
  z.object({
    kind: z.literal('notice'), ...base, notice: z.enum(['idle', 'exited', 'unavailable', 'expired', 'delivery', 'other']),
    /** An `other` notice from Ledge: `task`, the task a `<ledge-task>` is about. An older front, which does not know it, shows it as any other notice. */
    task: z.string().optional(),
    /** A task this session handed over (`outgoing`), and how (issue #92). */
    taskOp: z.enum(TRANSMISSION_OPS).optional(), outgoing: z.literal(true).optional(),
    name: z.string().optional(), peer: z.string().optional(), time: z.string().optional(), summary: z.string().optional(),
    status: z.enum(['held', 'denied', 'expired', 'delivered', 'refused', 'dropped', 'unknown']).optional(),
    count: z.number().int().positive().optional(), recipients: z.array(z.string()).optional(), reason: z.string().optional(), text: z.string(),
    /** An OpenRig block that is not a message: a row handed to this seat or passed by it (`handoff`, `outgoing` for its own),
     *  a row unblocked, OpenRig's own notice, or an unreadable block; `text` is the body (unreadable: the block as is). */
    rig: RigInfoSchema.optional(),
    /** The moment the session was brought into Ledge (« Rattacher à Ledge », spec 2026-12-01 rattacher): driven in its tmux pane, or
     *  resumed on the same conversation. A front that knows it says it in its own words; an older one shows `text`. */
    adopted: z.enum(['pane', 'resume']).optional(),
    /** A change of the session's permission mode (issue #64 lot 3): the mode and who asked it from Ledge. */
    mode: ModeChangeSchema.optional(),
    /** A send to another machine given up before it arrived (notice `other`, status `dropped`): why, to whom, which machine. */
    dropped: PeerDroppedSchema.optional()
  })
]);
export type ThreadItem = z.infer<typeof ThreadItemSchema>;
export type ToolItem = Extract<ThreadItem, { kind: 'tool' }>;
export type HelperItem = Extract<ThreadItem, { kind: 'helper' }>;
export type SentItem = Extract<ThreadItem, { kind: 'sent' }>;
export type ReceivedItem = Extract<ThreadItem, { kind: 'received' }>;
export type ShellItem = Extract<ThreadItem, { kind: 'shell' }>;

/** The item kinds added after fronts were already out: a front that does not say it knows one (`client.hello`) never gets
 *  it, since an older front's schema throws on an unknown kind and drops the whole `session.thread` message with it. */
export const LATE_THREAD_KINDS = ['shell'] as const;
export type LateThreadKind = (typeof LATE_THREAD_KINDS)[number];
const LATE: ReadonlySet<string> = new Set(LATE_THREAD_KINDS);

/** The items a front knowing the late kinds `knows` may get: the others' late items are left out. */
export function itemsFor<T extends { kind: string }>(items: readonly T[], knows: ReadonlySet<string>): T[] {
  return items.some(i => LATE.has(i.kind) && !knows.has(i.kind)) ? items.filter(i => !LATE.has(i.kind) || knows.has(i.kind)) : [...items];
}
export type NoticeItem = Extract<ThreadItem, { kind: 'notice' }>;

/** The part of a tool name after the last `__` (an MCP tool is `mcp__<server>__<tool>`). */
export const toolShortName = (tool: string): string => { const i = tool.lastIndexOf('__'); return i < 0 ? tool : tool.slice(i + 2); };

/** A Playwright MCP screenshot tool: its image is the point of the row. */
export const isBrowserCapture = (tool: string): boolean => tool.startsWith('mcp__') && tool.includes('playwright') && toolShortName(tool) === 'browser_take_screenshot';
