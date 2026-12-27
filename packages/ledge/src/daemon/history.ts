import { statSync } from 'node:fs';
import { appendFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { renameRetry } from '../fs-retry.js';
import { join } from 'node:path';
import { parseRigPrompt, rigCommand, rigCommandResult, rigKey, type RigBlock, type RigCommand, type RigInfo } from '@ledge/protocol';
import type { AttachmentRef, DecidedBy, NoticeItem, PeerHeld, ReceivedItem, SentItem, SessionEvent, ShellItem, Task, TaskTransmission, ThreadItem, Tool, ToolItem } from '@ledge/protocol';

type PermissionItem = Extract<ThreadItem, { kind: 'permission' }>;
/** A note as typed (one line: adapters flatten it) and as the harness reports the prompt. */
const sameNote = (prompt: string, note: string) => prompt.replace(/\s+/g, ' ').trim() === note.replace(/\s+/g, ' ').trim();
import { paths } from '../paths.js';
import { log } from '../log.js';
import { filesOf } from './files.js';
import { agentMessages, agyMessages } from './transcript.js';
import type { ShellRun } from './shell.js';
import { hidesLines } from '../adapters/types.js';
import { QUESTION_TOOLS } from './state.js';
import { quote } from './tasks.js';
import { modeLabel } from './mode.js';
import { crossSession, crossSessionNotices, stripNote, ledgeBody, ledgeMessages, ledgeNotice, ledgeTask, mailId, type CrossSessionNotice } from './crossSession.js';
export { crossSession } from './crossSession.js';

/** Native tracking (spec 2026-10-13 §3–4): one thread per session, reduced from the events the store applies. */
export const MAX_ITEMS = 400;
export const SYNC_MS = 1000;
type Listener = (id: string, item: ThreadItem) => void;

/** What an action's row shows when unfolded: the command, or the input as JSON. */
function inputText(input: Record<string, unknown> | undefined): string | undefined {
  if (!input) return undefined;
  const cmd = input.command;
  if (typeof cmd === 'string') return cmd;
  if (Array.isArray(cmd)) return cmd.map(String).join(' ');
  const text = JSON.stringify(input, null, 2);
  return text === '{}' ? undefined : text;
}

/** Claude Code hands a backgrounded helper's report back as a prompt: `<agent-message from="<id>">`, a `[...]` frame
 *  line, the report indented. Returns the helper and the report, or undefined for a real prompt. The report may be
 *  empty: the hook keeps only the start of a prompt. */
const HANDBACK = /^<agent-message from="([^"]+)">\n?([\s\S]*?)(?:<\/agent-message>\s*)?$/;
export function handBack(text: string): { helperId: string; report: string } | undefined {
  const m = HANDBACK.exec(text.trimStart());
  if (!m) return undefined;
  const lines = m[2]!.split('\n');
  // The frame is at column zero, the report indented: a report that opens on a link (`  [page](url)`) is not a frame.
  while (lines.length && (!lines[0]!.trim() || /^\[[^\]]*\]/.test(lines[0]!))) lines.shift();
  const indent = Math.min(...lines.filter(l => l.trim()).map(l => l.length - l.trimStart().length));
  return { helperId: m[1]!, report: lines.map(l => l.slice(Number.isFinite(indent) ? indent : 0)).join('\n').trim() };
}

export class History {
  private threads = new Map<string, ThreadItem[]>();
  private turns = new Map<string, number>();
  private synced = new Map<string, number>();
  /** The last turn whose Stop the daemon received, by thread: that turn's end needs no reconciling. Kept with the
   *  reconciled turn in `<id>.turn.json`, so a restart neither reconciles a stopped turn nor freezes a partial reply. */
  private stopped = new Map<string, number>();
  /** A refusal whose note went as the agent's next prompt, by thread, until that prompt comes (only the first one can be it).
   *  In memory: after a restart the prompt is shown as any other. */
  private awaitingNote = new Map<string, string>();
  /** What was submitted to each thread so far (every UserPromptSubmit, a helper's hand-back included, and a new shell turn;
   *  never a helper's own stop), so a refusal's note is tied to the submission right after it, not to where items sit. In
   *  memory: after a restart no note is linked and the prompt shows as any other. `asked`: the count when each request came;
   *  `prompts`: the last plain prompts with the count that made them. */
  private submissions = new Map<string, { count: number; asked: Map<string, number>; prompts: Array<{ itemId: string; n: number }> }>();
  /** The turn reconcile() last read and the transcript's size then, by thread: read again only once it grew. */
  private reconciledTurn = new Map<string, { turn: number; size: number }>();
  /** The turn whose reply reconcile() wrote, by thread (a Stop that comes after replaces it; reconcile may update it). */
  private reconciled = new Map<string, number>();
  /** The threads whose markers file exists: a thread this version starts writes it with its first item, so a journal
   *  without one after a restart is truly older than the markers. */
  private marked = new Set<string>();
  private listeners = new Set<Listener>();
  private writes: Promise<void> = Promise.resolve();
  /** The rids of the cards Ledge's mailbox recorded: their result is the mailbox's, not the tool call's (their `via`, read back at load). */
  private readonly mailed = new Set<string>();
  /** `<session>/<run key>` → the card a run Ledge typed was read into (`shell-ledge-…`): its later reads update that card. */
  private readonly shellCards = new Map<string, string>();
  private readonly dir: string;
  /** The Ledge session a SendMessage address or a sender's name is, when it is one (peers.ts). */
  private readonly peerOf: (target: string) => string | undefined;
  /** The stored image an attachment id is, when the store still holds it. */
  private readonly refOf: (id: string) => AttachmentRef | null;
  constructor(opts: { dir?: string; peerOf?: (target: string) => string | undefined; refOf?: (id: string) => AttachmentRef | null } = {}) {
    this.dir = opts.dir ?? paths().history; this.peerOf = opts.peerOf ?? (() => undefined); this.refOf = opts.refOf ?? (() => null);
  }

  items(id: string): ThreadItem[] { return this.threads.get(id) ?? []; }
  onItem(l: Listener): () => void { this.listeners.add(l); return () => this.listeners.delete(l); }
  /** Waits for the journal writes issued so far (tests, shutdown). */
  flush(): Promise<void> { return this.writes; }

  /** Reads every `<id>.jsonl`: one item per line, the last line of an id wins, a bad line is skipped. A file that cannot
   *  be read is logged and left alone: the thread is a display, it must not keep the daemon from starting. A journal
   *  holding more lines than items (updates, evicted items) is rewritten with the items kept, through the write chain.
   *  The mailbox's queue did not survive the restart: its cards still sending failed. */
  async load(): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    for (const entry of await readdir(this.dir, { withFileTypes: true })) {
      const name = entry.name;
      if (!entry.isFile() || !name.endsWith('.jsonl')) continue;
      const id = name.slice(0, -'.jsonl'.length);
      let text: string;
      try { text = await readFile(join(this.dir, name), 'utf8'); }
      catch (e) { log(`history not read for ${id}: ${(e as Error).message}`); continue; }
      const byId = new Map<string, ThreadItem>(); let lines = 0;
      for (const line of text.split('\n')) {
        if (!line.trim()) continue;
        lines++;
        try { const it = JSON.parse(line) as ThreadItem; if (typeof it?.id === 'string') byId.set(it.id, it); /* a Map keeps the first position: the thread order survives */ } catch { /* a partial or corrupt line: skip it */ }
      }
      const items = [...byId.values()].slice(-MAX_ITEMS); let lost = false;
      items.forEach((it, i) => {
        if (it.kind !== 'sent' || it.via !== 'ledge') return;
        this.mailed.add(it.id);
        if (it.status === 'sending') { items[i] = { ...it, status: 'failed' }; lost = true; }
      });
      this.threads.set(id, items);
      this.turns.set(id, items.reduce((n, it) => (typeof it.turn === 'number' ? Math.max(n, it.turn) : n), 0));
      try {
        const marks = JSON.parse(await readFile(join(this.dir, `${id}.turn.json`), 'utf8')) as { stopped?: unknown; reconciled?: unknown };
        if (typeof marks.stopped === 'number') this.stopped.set(id, marks.stopped);
        if (typeof marks.reconciled === 'number') this.reconciled.set(id, marks.reconciled);
        this.marked.add(id);
      } catch {
        // No markers (a journal older than them, or unreadable): its last turn is taken as ended by its Stop, rather than
        // risk making a reply of an intermediate message.
        this.stopped.set(id, this.turns.get(id) ?? 0);
      }
      if (lines > items.length || lost) this.compact(id, items);
    }
  }

  /** The ids of the images the journaled prompts refer to, read from every `<dir>/*.jsonl` once the pending writes landed. */
  async attachmentIds(): Promise<Set<string>> {
    await this.writes;
    const ids = new Set<string>();
    let names: string[];
    try { names = await readdir(this.dir); } catch { return ids; }
    for (const name of names) {
      if (!name.endsWith('.jsonl')) continue;
      let text: string;
      try { text = await readFile(join(this.dir, name), 'utf8'); }
      catch (e) { log(`history not read for ${name}: ${(e as Error).message}`); continue; }
      for (const line of text.split('\n')) {
        if (!line.includes('"images"')) continue;
        try { for (const img of (JSON.parse(line) as { images?: Array<{ id?: unknown }> }).images ?? []) if (typeof img?.id === 'string') ids.add(img.id); } catch { /* a partial or corrupt line */ }
      }
    }
    return ids;
  }

  /** The ids of the threads held, loaded or recorded. */
  ids(): string[] { return [...this.threads.keys()]; }

  forget(id: string): void {
    this.threads.delete(id); this.turns.delete(id);
    // A session found again under the same id (an OpenRig seat) starts its turns over: nothing of the old one may hold.
    this.stopped.delete(id); this.awaitingNote.delete(id); this.submissions.delete(id); this.reconciledTurn.delete(id); this.reconciled.delete(id); this.marked.delete(id);
    this.writes = this.writes.then(() => rm(join(this.dir, `${id}.jsonl`), { force: true })).then(() => rm(join(this.dir, `${id}.turn.json`), { force: true }))
      .catch(e => log(`history not removed for ${id}: ${(e as Error).message}`));
  }

  /** Writes the thread's turn markers (see `stopped`). */
  private saveMarks(id: string): void {
    this.marked.add(id);
    const marks = { stopped: this.stopped.get(id) ?? null, reconciled: this.reconciled.get(id) ?? null };
    const file = join(this.dir, `${id}.turn.json`); const tmp = `${file}.tmp`;
    this.writes = this.writes.then(() => mkdir(this.dir, { recursive: true })).then(() => writeFile(tmp, JSON.stringify(marks))).then(() => renameRetry(tmp, file))
      .catch(e => log(`turn markers not written for ${id}: ${(e as Error).message}`));
  }

  /** The agent dropped its conversation at `at` (/clear): so does the thread. What is dated after it stays, as hooks can
   *  arrive out of order. The turn count goes on, so an id is never given twice. Says whether anything was dropped. */
  clear(id: string, at: string): boolean {
    const items = this.items(id);
    const kept = items.filter(i => i.at > at);
    if (kept.length === items.length) return false;
    this.threads.set(id, kept);
    this.compact(id, kept);
    return true;
  }

  record(id: string, ev: SessionEvent): ThreadItem | undefined {
    const turn = this.turns.get(id) ?? 0;
    const common = { at: ev.at, turn, ...(ev.helperId ? { helperId: ev.helperId } : {}) };
    // Claude 2.1 starts a helper without its task; the hook reads it later, on the helper's own events.
    if (ev.helperId && ev.task) {
      const helper = this.items(id).find(i => i.id === ev.helperId);
      if (helper?.kind === 'helper' && !helper.task) this.put(id, { ...helper, task: ev.task });
    }
    switch (ev.name) {
      case 'UserPromptSubmit': {
        // A refusal's note can only be the very next thing submitted: whatever this is (a message, a notice, OpenRig's block,
        // a helper's report), the wait ends here; only a plain prompt below may still take it.
        const awaiting = this.awaitingNote.get(id); this.awaitingNote.delete(id); const n = this.submitted(id);
        const images = (ev.attachments ?? []).flatMap(a => this.refOf(a) ?? []);
        if (!ev.text && images.length === 0) return undefined;
        const text = ev.text ?? '';
        const back = handBack(text);
        if (back) { // not a turn: the helper's report
          const helper = this.items(id).find(i => i.id === back.helperId);
          if (helper?.kind === 'helper' && helper.state !== 'exited') this.put(id, { ...helper, state: 'exited' });
          if (helper?.kind === 'helper') this.settle(id, i => i.helperId === back.helperId);
          return back.report ? this.put(id, { kind: 'reply', id: `report-${back.helperId}`, at: ev.at, turn: helper?.turn ?? turn, helperId: back.helperId, text: back.report }) : undefined;
        }
        const messages = crossSession(text);
        if (messages) { // another agent's messages: a turn of their own, a card each, no prompt
          this.turns.set(id, turn + 1);
          let last: ThreadItem | undefined;
          messages.forEach((m, i) => { const { sender, text } = stripNote(m.text); last = this.receive(id, { kind: 'received', id: `recv-${turn + 1}-${i}`, at: ev.at, turn: turn + 1, from: sender ?? m.name ?? m.from, text }, { ...m, ...(sender ? { sender } : {}) }); });
          return last;
        }
        const ledge = ledgeMessages(text);
        if (ledge) { // a Ledge session's message: the same, the sender known by its name alone
          this.turns.set(id, turn + 1);
          let last: ThreadItem | undefined;
          ledge.forEach((m, i) => { last = this.receive(id, { kind: 'received', id: `recv-${turn + 1}-${i}`, at: ev.at, turn: turn + 1, from: m.from, text: m.text }, m); });
          return last;
        }
        const notices = crossSessionNotices(text);
        if (notices) { // the harness's notices: the agent's turn on them, a system event each, no prompt
          this.turns.set(id, turn + 1);
          let last: ThreadItem | undefined;
          notices.forEach((n, i) => { last = this.put(id, this.noticeOf(n, { id: `notice-${turn + 1}-${i}`, at: ev.at, turn: turn + 1 })); });
          return last;
        }
        const failed = ledgeNotice(text);
        if (failed) { // Ledge telling this session one of its messages was not delivered: a system event, no prompt
          this.turns.set(id, turn + 1);
          const peer = this.peerOf(failed.to);
          // A send to another machine given up before it arrived (past its wait, its machine removed, a new identity's
          // waiting items dropped): an `other` notice saying why, for lot 3's screens; an older front shows its text.
          if (failed.dropped) return this.put(id, { kind: 'notice', id: `notice-${turn + 1}-0`, at: ev.at, turn: turn + 1, notice: 'other', status: 'dropped',
            name: failed.to, ...(failed.reason ? { reason: failed.reason } : {}), text: failed.text, dropped: failed.dropped });
          return this.put(id, { kind: 'notice', id: `notice-${turn + 1}-0`, at: ev.at, turn: turn + 1, notice: 'delivery', status: 'refused', count: 1, recipients: [failed.to],
            name: failed.to, ...(peer ? { peer } : {}), ...(failed.reason ? { reason: failed.reason } : {}), text: failed.text });
        }
        const task = ledgeTask(text);
        if (task) { // Ledge's pointer about a task: a system event, no prompt
          this.turns.set(id, turn + 1);
          const peer = task.from ? this.peerOf(task.from) : undefined;
          // A copy given up on carries why (`dropped`), as a dropped message's notice does: lot 3 draws it as a warning.
          return this.put(id, { kind: 'notice', id: `notice-${turn + 1}-0`, at: ev.at, turn: turn + 1, notice: 'other', task: task.id, ...(task.dropped ? { dropped: task.dropped } : {}),
            ...(task.from ? { name: task.from } : {}), ...(peer ? { peer } : {}), summary: task.text.replaceAll(' ⏎ ', '\n'), text: task.text });
        }
        const blocks = parseRigPrompt(text, ev.at);
        if (blocks) { // OpenRig typed into this seat (docs/mockups/ledge-openrig-messages.html): an item per block, the user's own words a prompt
          this.turns.set(id, turn + 1);
          return this.recordRig(id, blocks, { at: ev.at, turn: turn + 1 }, images);
        }
        this.turns.set(id, turn + 1);
        const noteOf = awaiting ? this.refusalOf(id, awaiting, text) : undefined;
        const prompts = this.subs(id).prompts; prompts.push({ itemId: `prompt-${turn + 1}`, n }); if (prompts.length > 4) prompts.shift();
        return this.put(id, { kind: 'prompt', id: `prompt-${turn + 1}`, at: ev.at, turn: turn + 1, text: text, ...(images.length ? { images } : {}), ...(noteOf ? { noteOf } : {}) });
      }
      case 'PreToolUse': {
        if (!ev.tool) return undefined;
        const existing = ev.toolUseId && this.items(id).find(i => i.id === ev.toolUseId);
        if (existing) return existing; // the result came first (parallel hooks): keep what it said
        if (ev.tool === 'SendMessage') return this.put(id, this.sentOf(ev, common, 'sending')); // a message to another agent: its card, not an action row
        const input = inputText(ev.toolInput);
        const rig = input !== undefined && typeof ev.toolInput?.command !== 'undefined' ? rigCommand(input) : undefined;
        if (rig && input) return this.put(id, this.outgoing(id, ev, common, rig, input)); // the seat's own rig send / handoff: its card, not a Bash row
        return this.put(id, { kind: 'tool', id: ev.toolUseId ?? `tool-${ev.at}-${this.items(id).length}`, ...common, tool: ev.tool, label: ev.text ?? ev.tool, ...(input ? { input } : {}), status: 'running', files: filesOf(ev.tool, ev.toolInput) });
      }
      case 'PostToolUse':
      case 'PostToolUseFailure': {
        if (!ev.tool) return undefined;
        const failed = ev.name === 'PostToolUseFailure';
        if (ev.tool === 'SendMessage' && ev.toolUseId && this.mailed.has(ev.toolUseId)) return this.items(id).find(i => i.id === ev.toolUseId); // the hook denied it: the mailbox owns the card
        if (ev.tool === 'SendMessage') { // its card says delivered or not; read (the receiver's prompt came first) stays
          const sent = this.items(id).find((i): i is SentItem => i.kind === 'sent' && i.id === ev.toolUseId);
          if (sent?.status === 'read') return sent;
          return this.put(id, sent ? { ...sent, status: failed ? 'failed' : 'delivered' } : this.sentOf(ev, common, failed ? 'failed' : 'delivered')); // the result came first: the card from its input
        }
        const input = inputText(ev.toolInput);
        const rigCmd = input !== undefined && typeof ev.toolInput?.command !== 'undefined' ? rigCommand(input) : undefined;
        const mine = ev.toolUseId ? this.items(id).find(i => i.id === ev.toolUseId) : undefined;
        if (rigCmd && input && (!mine || mine.kind !== 'tool')) return this.put(id, this.outgoing(id, ev, common, rigCmd, input, { output: ev.output ?? ev.error ?? '', failed }));
        const row = this.callFor(id, ev);
        // A harness that only says what changed once the action is done (OMP's edit): the files come from its result.
        const late = row && row.files.length === 0 && ev.toolInput ? filesOf(ev.tool, ev.toolInput) : [];
        // OMP's todo: the list it reports once done replaces the call's own arguments (which only say what changed).
        const plan = row && ev.tool === 'todo' && ev.toolInput ? inputText(ev.toolInput) : undefined;
        const base: ToolItem = row ? { ...row, ...(late.length ? { files: late } : {}), ...(plan ? { input: plan } : {}) } : { kind: 'tool', id: ev.toolUseId ?? `tool-${ev.at}-${this.items(id).length}`, ...common, tool: ev.tool, label: ev.text ?? ev.tool, status: 'running', files: filesOf(ev.tool, ev.toolInput) };
        const error = failed ? ev.error ?? (ev.interrupt ? 'interrupted' : 'failed') : undefined;
        const images = (ev.attachments ?? []).flatMap(a => this.refOf(a) ?? []);
        this.answeredInTerminal(id, i => i.toolId === base.id);
        return this.put(id, { ...base, ...(images.length ? { images } : {}), ...(ev.imagesDropped ? { imagesDropped: true as const } : {}), status: failed ? 'failed' : 'success', ...(ev.output !== undefined ? { output: ev.output } : {}), ...(error ? { error } : {}), ...(ev.durationMs !== undefined ? { durationMs: ev.durationMs } : {}) });
      }
      case 'PermissionRequest': {
        if (!ev.tool || !ev.text) return undefined;
        // A question's tool row already shows it and its options; its permission text is only the raw input.
        if (QUESTION_TOOLS.has(ev.tool)) return undefined;
        const last = [...this.items(id)].reverse().find(i => i.kind === 'permission');
        if (last && last.kind === 'permission' && last.decision === undefined && last.text === ev.text) return last;
        // The action asked for: its call (PreToolUse came first), unless another request already names it.
        const call = this.callFor(id, ev);
        const toolId = call && !this.items(id).some(i => i.kind === 'permission' && i.toolId === call.id) ? call.id : undefined;
        const permId = `perm-${ev.at}-${this.items(id).length}`;
        if (!ev.helperId) this.subs(id).asked.set(permId, this.subs(id).count);
        return this.put(id, { kind: 'permission', id: permId, ...common, tool: ev.tool, text: ev.text, ...(toolId ? { toolId } : {}) });
      }
      case 'PanePrompt': {
        // A command agy cuts (docs/mockups/ledge-agy-waiting.html): its card says how it ended. No other request of a screen has a row.
        if (ev.terminal?.why !== 'cut' || !ev.text) return undefined;
        const last = [...this.items(id)].reverse().find(i => i.kind === 'permission');
        if (last?.kind === 'permission' && last.decision === undefined && !last.terminal && last.text === ev.text) return last;
        return this.put(id, { kind: 'permission', id: `perm-${ev.at}-${this.items(id).length}`, ...common, tool: 'Bash', text: ev.text });
      }
      case 'PermissionDenied': {
        // Claude Code's auto mode refused the call: nobody was asked, the call never ran. Its row (PreToolUse) fails with the
        // reason, and the refusal is said under it (docs/mockups/ledge-claude-mcp-forms.html, 3).
        if (!ev.tool) return undefined;
        const call = ev.toolUseId ? this.items(id).find((i): i is ToolItem => i.kind === 'tool' && i.id === ev.toolUseId) : undefined;
        if (call?.status === 'running') this.put(id, { ...call, status: 'failed', ...(ev.error ? { error: ev.error } : {}) });
        const own = `denied-${ev.toolUseId ?? ev.at}`;
        const known = this.items(id).find(i => i.id === own);
        if (known) return known;
        return this.put(id, { kind: 'permission', id: own, ...common, tool: ev.tool, text: ev.text ?? ev.tool, decision: 'deny', auto: true, ...(ev.error ? { reason: ev.error.slice(0, 300) } : {}) });
      }
      case 'Decided': {
        // Without a decision it answered a question (or the idle input line): no permission of the thread is its. Only a
        // close says so in the thread: it marks the question's own tool row (a question has no permission row) as dismissed.
        if (!ev.decision) {
          if (!ev.byClose) return undefined;
          const q = [...this.items(id)].reverse().find((i): i is ToolItem => i.kind === 'tool' && QUESTION_TOOLS.has(i.tool) && i.status === 'running' && !i.helperId);
          return q ? this.put(id, { ...q, status: 'unknown', byClose: true as const }) : undefined;
        }
        // A cut command answered in the terminal stays so: agy's other requests have no row, and this decision is one of theirs.
        const perm = [...this.items(id)].reverse().find((i): i is PermissionItem => i.kind === 'permission' && i.decision === undefined && !(i.terminal && hidesLines(i.text)));
        if (!perm) return undefined;
        // A Ledge answer that lands after the request was taken for one of the terminal's (its action ran first) corrects it.
        const { terminal: _t, ...asked } = perm;
        const note = ev.decision === 'deny' && ev.note ? ev.note : undefined;
        const done = this.put(id, { ...asked, decision: ev.decision, ...(ev.byClose ? { byClose: true as const } : {}), ...(ev.by ? { by: ev.by } : {}), ...(ev.toAuto && ev.decision === 'accept' ? { toAuto: true as const } : {}), ...(note ? { note } : {}) });
        // A note sent as the agent's next prompt is that prompt: the next thing submitted after the request, whether it came
        // before this Decided or comes next (awaitingNote). Anything else submitted in between (a message, a notice, a block,
        // a helper's hand-back, a shell command, another prompt): none is.
        const subs = this.subs(id); const since = subs.asked.get(perm.id); subs.asked.delete(perm.id);
        if (note && ev.notePrompt && !perm.helperId && since !== undefined) {
          if (subs.count === since) this.awaitingNote.set(id, perm.id);
          else {
            const said = subs.prompts.find(p => p.n === since + 1);
            const next = said ? this.items(id).find(i => i.id === said.itemId) : undefined;
            if (next?.kind === 'prompt' && !next.noteOf && sameNote(next.text, note)) this.put(id, { ...next, noteOf: perm.id });
          }
        }
        return done;
      }
      case 'AgentMessage': {
        if (!ev.messageId || !ev.text) return undefined;
        const itemId = `msg-${ev.messageId}`;
        const prev = this.items(id).find(i => i.id === itemId);
        // The card keeps the moment its first words came; its text follows the stream.
        return this.put(id, { kind: 'reply', id: itemId, at: prev?.at ?? ev.at, turn: prev?.turn ?? turn, text: ev.text, ...(ev.helperId ? { helperId: ev.helperId } : {}) });
      }
      case 'Stop': {
        if (!ev.helperId) { this.settle(id, i => i.turn === turn && !i.helperId); this.answeredInTerminal(id, i => i.turn <= turn && !i.helperId); this.stopped.set(id, turn); this.reconciled.delete(id); this.saveMarks(id); }
        if (ev.streamed) return undefined;
        return ev.text ? this.put(id, { kind: 'reply', id: `reply-${turn}`, at: ev.at, turn, text: ev.text }) : undefined;
      }
      case 'SubagentStart': {
        if (!ev.helperId) return undefined;
        const task = ev.text ?? ev.task ?? '';
        const prev = this.items(id).find(i => i.id === ev.helperId);
        if (prev) return prev;
        return this.put(id, { kind: 'helper', id: ev.helperId, at: ev.at, turn, task, ...(ev.tool ? { agentType: ev.tool } : {}), state: 'working' });
      }
      case 'SubagentStop': {
        if (!ev.helperId) return undefined;
        const prev = this.items(id).find(i => i.id === ev.helperId);
        // Claude's placeholder stop for a backgrounded Task: never started, no transcript, the parent's reply as report.
        // With a transcript it is a real helper whose start was lost (a daemon restart): it gets its row.
        if (!prev && !ev.transcriptPath) return undefined;
        // Nor a stop with no start and no agent type: Claude Code's own background model calls (its prompt suggestion,
        // whose « report » is the next prompt it suggests to the user) are no helper of the session's.
        if (!prev && !ev.tool) return undefined;
        const row = prev && prev.kind === 'helper' ? prev : { kind: 'helper' as const, id: ev.helperId, at: ev.at, turn, task: ev.task ?? '', ...(ev.tool ? { agentType: ev.tool } : {}), state: 'working' as const };
        this.put(id, { ...row, state: 'exited' });
        this.settle(id, i => i.helperId === ev.helperId);
        this.answeredInTerminal(id, i => i.helperId === ev.helperId);
        return ev.text ? this.put(id, { kind: 'reply', id: `report-${ev.helperId}`, at: ev.at, turn, helperId: ev.helperId, text: ev.text }) : undefined;
      }
      default: return undefined;
    }
  }

  /** The row a result belongs to: by id, else the last running call of that tool in the same thread (Cursor gives no id). */
  /** Inserts the agent's messages the transcript holds and the thread lacks, from the current turn's prompt on (or the
   *  helper's start). At most once a second per thread unless forced (end of a turn). */
  sync(id: string, path: string, opts: { helperId?: string; force?: boolean; now?: number; tool?: Tool } = {}): ThreadItem[] {
    const key = `${id}/${opts.helperId ?? ''}`; const now = opts.now ?? Date.now();
    if (!opts.force && now - (this.synced.get(key) ?? 0) < SYNC_MS) return [];
    this.synced.set(key, now);
    const items = this.items(id);
    const since = opts.helperId ? items.find(i => i.id === opts.helperId)?.at : [...items].reverse().find(i => i.kind === 'prompt' || i.kind === 'received' || i.kind === 'shell' || (i.kind === 'notice' && !i.outgoing))?.at; // an outgoing task card is mid-turn: not an anchor
    if (!since) return []; // a daemon that joined mid-turn: the old tail would flood the thread
    const have = new Set(items.map(i => i.id));
    const turn = this.turns.get(id) ?? 0;
    const added: ThreadItem[] = [];
    const messages = opts.tool === 'agy' ? agyMessages(path) : agentMessages(path, { sidechain: !!opts.helperId });
    for (const m of messages) {
      if (m.at < since || have.has(`msg-${m.id}`)) continue;
      added.push(this.put(id, { kind: 'message', id: `msg-${m.id}`, at: m.at, turn, text: m.text, ...(opts.helperId ? { helperId: opts.helperId } : {}) }));
    }
    return added;
  }

  /**
   * The turn is over (the pane waits for a prompt, a new prompt came, the session ended) but its Stop never reached the
   * daemon, as a hook lost on a loaded machine: the agent's last message, read from the transcript, is the turn's reply,
   * and its actions still running are settled, as Stop does. A turn whose Stop came is left alone; a Stop that comes
   * later replaces this reply (same id), and a later read with more words updates it. `final` (a new prompt, the end)
   * reads the transcript whatever its size.
   *
   * The markers, per thread: `stopped` S (last turn whose Stop came) and `reconciled` R (turn whose reply this wrote), kept
   * in `<id>.turn.json`; `reconciledTurn` (the transcript size last read, in memory) and `marked` (that file exists).
   * T is the current turn. Each row is a test in test/lost-stop.test.ts.
   *
   * | # | Event                                          | Markers after                    | reconcile(T) then        |
   * |---|------------------------------------------------|----------------------------------|--------------------------|
   * | 1 | a thread's first item                          | file written (S, R none)         | may reconcile            |
   * | 2 | a new real prompt opens T+1                    | unchanged (S, R are older turns) | may reconcile T+1        |
   * | 3 | Stop for T, with or without text               | S = T, R none                    | no-op                    |
   * | 4 | PaneIdle, transcript partial or missing        | R = T if it wrote a reply        | reply = last message     |
   * | 5 | PaneIdle again, same transcript size           | unchanged                        | no-op (no read)          |
   * | 6 | PaneIdle or final once the transcript grew     | R = T                            | reply updated            |
   * | 7 | Stop for T after a reconcile                   | S = T, R none                    | Stop's reply kept, no-op |
   * | 8 | a helper's hand-back prompt mid-turn           | unchanged (server: not an end)   | not called               |
   * | 9 | restart, markers file present                  | S, R read back; size forgotten   | as before; first read    |
   * |10 | restart, journal without markers (older)       | S = last turn, file written next | no-op for it; T+1 may    |
   * |11 | restart, markers file unreadable               | as 10                            | as 10                    |
   * |12 | forget (session removed), then same id again   | all dropped, both files removed  | as 1                     |
   * |13 | turn 0 (no prompt yet), or a reply not ours    | unchanged                        | no-op                    |
   */
  reconcile(id: string, path: string, opts: { final?: boolean; tool?: Tool } = {}): ThreadItem | undefined {
    const turn = this.turns.get(id) ?? 0;
    if (turn === 0 || this.stopped.get(id) === turn) return undefined;
    // The pane at rest is reported on every poll: the transcript is read again only once it grew (its last words may be
    // written after the first report, or not yet at all).
    let size = -1;
    try { size = statSync(path).size; } catch { /* not written yet */ }
    const last0 = this.reconciledTurn.get(id);
    if (!opts.final && last0?.turn === turn && last0.size === size) return undefined;
    this.reconciledTurn.set(id, { turn, size });
    if (size < 0) return undefined;
    const mine = (i: ThreadItem) => i.turn === turn && !i.helperId;
    const had = this.items(id).find(i => i.kind === 'reply' && mine(i));
    // A reply that is not ours (Codex streams its own, a hand-back's report…): the turn has it.
    if (had && this.reconciled.get(id) !== turn) return undefined;
    this.sync(id, path, { force: true, ...(opts.tool ? { tool: opts.tool } : {}) });
    this.settle(id, i => mine(i));
    const last = [...this.items(id)].reverse().find(i => i.kind === 'message' && mine(i));
    if (!last || last.kind !== 'message') return had;
    if (had && had.kind === 'reply' && had.text === last.text) return had;
    if (this.reconciled.get(id) !== turn) { this.reconciled.set(id, turn); this.saveMarks(id); }
    return this.put(id, { kind: 'reply', id: `reply-${turn}`, at: last.at, turn, text: last.text });
  }

  /**
   * Ledge typed a `!` command into the session (docs/mockups/ledge-shell-mode.md): its card, « running » until the
   * transcript gives the run (recordShell). At rest it opens an exchange of its own; `midTurn` (Codex runs it at once
   * while the agent works) puts it in the running one.
   */
  recordShellTyped(id: string, command: string, at: string, how: { midTurn: boolean }): ThreadItem {
    // A quick command may already be read from the transcript while Ledge was checking its typing: that card is the one.
    const done = this.items(id).find((i): i is ShellItem => i.kind === 'shell' && !i.id.startsWith('shell-ledge-') && i.command === command.trim() && i.at >= at);
    if (done) return done;
    const turn = this.nextShellTurn(id, how.midTurn);
    return this.put(id, { kind: 'shell', id: `shell-ledge-${at}`, at, turn, command: command.trim(), status: 'running' });
  }

  /**
   * A shell-mode run read from the transcript. It updates the card it already has, else completes the running card Ledge
   * typed for the same command before it started, else is a new card when it started at or after `since` (older runs
   * predate the watch).
   */
  recordShell(id: string, run: ShellRun, how: { since: string; midTurn: boolean }): ThreadItem | undefined {
    const items = this.items(id);
    const alias = `${id}/${run.key}`;
    const result = { command: run.command, status: run.exitCode !== undefined && run.exitCode !== 0 ? 'failed' as const : 'success' as const,
      ...(run.output !== undefined ? { output: run.output } : {}), ...(run.stderr !== undefined ? { stderr: run.stderr } : {}),
      ...(run.exitCode !== undefined ? { exitCode: run.exitCode } : {}), ...(run.durationMs !== undefined ? { durationMs: run.durationMs } : {}) };
    const cardId = this.shellCards.get(alias) ?? `shell-${run.key}`;
    // Else the oldest card Ledge typed for that very command and still running, sent at or before this run started: an
    // older run of the same command (before the watch, or a previous one) never completes a newer card.
    const prev = items.find((i): i is ShellItem => i.kind === 'shell' && i.id === cardId)
      ?? items.find((i): i is ShellItem => i.kind === 'shell' && i.status === 'running' && i.id.startsWith('shell-ledge-') && i.command === run.command && run.at >= i.at);
    if (prev) {
      this.shellCards.set(alias, prev.id);
      const { kind, id: itemId, at, turn, helperId } = prev;
      const next: ShellItem = { kind, id: itemId, at, turn, ...(helperId ? { helperId } : {}), ...result };
      return JSON.stringify(next) === JSON.stringify(prev) ? prev : this.put(id, next);
    }
    if (run.at < how.since) return undefined;
    return this.put(id, { kind: 'shell', id: cardId, at: run.at, turn: this.nextShellTurn(id, how.midTurn), ...result });
  }

  /** A shell card's turn: the running one mid-turn, else a new one, which the agent's reply on it (Claude) then shares. */
  private nextShellTurn(id: string, midTurn: boolean): number {
    const turn = this.turns.get(id) ?? 0;
    if (midTurn) return turn;
    this.awaitingNote.delete(id); this.submitted(id); // a command of the person's own, submitted: a refusal's note is no longer the next thing
    this.turns.set(id, turn + 1);
    return turn + 1;
  }

  /** The mailbox has a message to send: its card, `sending`. A card of that id already (Claude's own PreToolUse) stays, marked as the mailbox's. */
  recordSent(senderId: string, m: { rid: string; at: string; to: string; peer?: string; text: string; summary?: string }): ThreadItem {
    this.mailed.add(m.rid);
    const existing = this.items(senderId).find((i): i is SentItem => i.kind === 'sent' && i.id === m.rid);
    if (existing) return this.put(senderId, { ...existing, ...(m.peer ? { peer: m.peer } : {}), via: 'ledge' });
    return this.put(senderId, { kind: 'sent', id: m.rid, at: m.at, turn: this.turns.get(senderId) ?? 0, to: m.to, ...(m.peer ? { peer: m.peer } : {}), ...(m.summary ? { summary: m.summary } : {}), text: m.text, status: 'sending', via: 'ledge' });
  }

  /**
   * A task the session handed over (issue #92): its card in the sender's thread, in the turn it is in (not a prompt).
   * One card per transmission: the same one again replaces it.
   */
  recordTask(senderId: string, n: { task: Task; tr: TaskTransmission; peer?: string }): ThreadItem {
    const { task, tr } = n;
    const what = { give: 'confiée à', pass: 'passée à', done: 'rendue à', refuse: 'refusée, rendue à', cancel: 'annulée pour' }[tr.op];
    const said = tr.op === 'pass' ? tr.note : task.result;
    return this.put(senderId, { kind: 'notice', id: `task-${task.id}-${tr.index}`, at: tr.at, turn: this.turns.get(senderId) ?? 0, notice: 'other',
      task: task.id, taskOp: tr.op, outgoing: true, name: tr.toName, ...(n.peer ? { peer: n.peer } : {}),
      summary: said ? `${task.title}\n${quote(said)}` : task.title, text: `Tâche « ${task.title} » ${what} ${tr.toName}${tr.op === 'done' ? ' (terminée)' : ''}` });
  }

  /** A change of the session's permission mode (issue #64 lot 3): one line of its thread; `by` left out, made in the terminal. */
  recordMode(id: string, to: string, by: DecidedBy | undefined, at: string): ThreadItem {
    return this.put(id, { kind: 'notice', id: `mode-${at}`, at, turn: this.turns.get(id) ?? 0, notice: 'other', mode: { to, ...(by ? { by } : {}) },
      text: `Mode passé à ${modeLabel(to)}` });
  }

  /** The moment a session was brought into Ledge (spec 2026-12-01 rattacher): one line of its thread, kept with it. */
  recordAdopted(id: string, path: 'pane' | 'resume', at: string): ThreadItem {
    return this.put(id, { kind: 'notice', id: `adopted-${at}`, at, turn: this.turns.get(id) ?? 0, notice: 'other', adopted: path,
      text: path === 'pane' ? 'Rattachée à Ledge · dans son volet tmux' : 'Rattachée à Ledge · même conversation' });
  }

  /** The mailbox's outcome for a card; a `read` card stays read, a `delivered` one is not failed (a broadcast's card: one
   *  recipient got it, another could not). */
  markSent(senderId: string, rid: string, status: 'delivered' | 'failed'): void {
    const sent = this.items(senderId).find((i): i is SentItem => i.kind === 'sent' && i.id === rid);
    if (sent && sent.status !== 'read' && !(status === 'failed' && sent.status === 'delivered')) { const { held: _held, ...rest } = sent; this.put(senderId, { ...rest, status }); }
  }

  /** A message to another machine kept in this daemon's outbox: its card says so while it is `sending`. */
  holdSent(senderId: string, rid: string, held: PeerHeld): void {
    const sent = this.items(senderId).find((i): i is SentItem => i.kind === 'sent' && i.id === rid);
    if (sent && sent.status === 'sending') this.put(senderId, { ...sent, held });
  }

  /** A SendMessage's card, from its input: `to` the address used, `peer` the Ledge session that address is. */
  private sentOf(ev: SessionEvent, common: { at: string; turn: number; helperId?: string }, status: SentItem['status']): SentItem {
    const input = ev.toolInput ?? {}; const to = typeof input.to === 'string' ? input.to : ''; const peer = to ? this.peerOf(to) : undefined;
    return { kind: 'sent', id: ev.toolUseId ?? `sent-${ev.at}`, ...common, to, ...(peer ? { peer } : {}), ...(typeof input.summary === 'string' && input.summary ? { summary: input.summary } : {}), text: typeof input.message === 'string' ? stripNote(input.message).text : '', status };
  }

  /** A prompt OpenRig typed: an item per block, in order. A block received again (same sender, recipient, stamp, gen and
   *  body) updates the item it repeats: counted, its raw holding every delivery. Blocks pasted together share a packet. */
  private recordRig(id: string, blocks: RigBlock[], common: { at: string; turn: number }, images: AttachmentRef[]): ThreadItem | undefined {
    const rigged = blocks.filter(b => b.kind !== 'text').length;
    let last: ThreadItem | undefined, index = 0, said = false;
    blocks.forEach((b, i) => {
      if (b.kind === 'text') {
        last = this.put(id, { kind: 'prompt', id: said ? `prompt-${common.turn}-${i}` : `prompt-${common.turn}`, ...common, text: b.text, ...(images.length && !said ? { images } : {}) });
        said = true; return;
      }
      const packet = rigged > 1 ? { packet: { id: `rig-${common.turn}`, index: index++, count: rigged } } : {};
      last = this.rigItem(id, b, { id: `rig-${common.turn}-${i}`, ...common }, packet);
    });
    if (!said && images.length) last = this.put(id, { kind: 'prompt', id: `prompt-${common.turn}`, ...common, text: '', images });
    return last;
  }

  private rigItem(id: string, b: Exclude<RigBlock, { kind: 'text' }>, common: { id: string; at: string; turn: number }, extra: Pick<RigInfo, 'packet'>): ThreadItem {
    if (b.kind !== 'unreadable') {
      const key = rigKey(b);
      const again = key && this.items(id).find((i): i is ReceivedItem | NoticeItem => (i.kind === 'received' || i.kind === 'notice') && !!i.rig && i.rig.kind === b.kind
        && rigKey({ ...i.rig, body: i.text }) === key);
      if (again && again.rig) return this.put(id, { ...again, rig: { ...again.rig, count: (again.rig.count ?? 1) + 1, raw: `${again.rig.raw}\n\n${b.raw}` } });
    }
    if (b.kind === 'unreadable') return this.put(id, { kind: 'notice', ...common, notice: 'other', text: b.raw, rig: { kind: 'unreadable', raw: b.raw, ...extra } });
    const rig: RigInfo = {
      kind: b.kind, raw: b.raw, ...extra,
      ...(b.from !== undefined ? { from: b.from } : {}), ...(b.to !== undefined ? { to: b.to } : {}), ...(b.sentAt ? { sentAt: b.sentAt } : {}), ...(b.gen ? { gen: b.gen } : {}),
      ...(b.qitem ? { qitem: b.qitem } : {}), ...(b.summary ? { summary: b.summary } : {}), ...(b.blocker ? { blocker: b.blocker } : {}), ...(b.recovery ? { recovery: b.recovery } : {}),
      ...(b.alert ? { alert: b.alert } : {}), ...(b.minutes !== undefined ? { minutes: b.minutes } : {}), ...(b.recovered ? { recovered: true as const } : {})
    };
    if (b.kind === 'message' && b.from) return this.receive(id, { kind: 'received', ...common, from: b.from, text: b.body, rig }, { from: b.from });
    const peer = b.from ? this.peerOf(b.from) : undefined;
    return this.put(id, { kind: 'notice', ...common, notice: 'other', ...(b.from ? { name: b.from } : {}), ...(peer ? { peer } : {}), ...(b.summary ? { summary: b.summary } : {}), text: b.body, rig });
  }

  /** The seat's own `rig send` (a sent card) or `rig queue handoff|create` (an outgoing row card), in place of its Bash row.
   *  `done`: what the command printed, once it ended. */
  private outgoing(id: string, ev: SessionEvent, common: { at: string; turn: number; helperId?: string }, cmd: RigCommand, command: string, done?: { output: string; failed: boolean }): ThreadItem {
    const itemId = ev.toolUseId ?? `rig-${ev.at}-${this.items(id).length}`;
    const prev = this.items(id).find(i => i.id === itemId);
    const at = prev ? { at: prev.at, turn: prev.turn } : {};
    const result = done ? rigCommandResult(cmd, done.output, done.failed) : undefined;
    const raw = done?.output ? `${command}\n${done.output}` : command;
    const peer = this.peerOf(cmd.to);
    if (cmd.kind === 'message') {
      if (prev?.kind === 'sent' && prev.status === 'read') return this.put(id, { ...prev, rig: { ...prev.rig!, raw } });
      return this.put(id, { kind: 'sent', id: itemId, ...common, ...at, to: cmd.to, ...(peer ? { peer } : {}), text: cmd.body ?? '', status: result?.status ?? 'sending',
        rig: { kind: 'message', to: cmd.to, command, raw } });
    }
    const qitem = result?.qitem ?? (prev?.kind === 'notice' ? prev.rig?.qitem : undefined);
    const status = result ? (result.status === 'failed' ? 'refused' as const : 'delivered' as const) : undefined;
    return this.put(id, { kind: 'notice', id: itemId, ...common, ...at, notice: 'other', outgoing: true, name: cmd.to, ...(peer ? { peer } : {}),
      ...(cmd.summary ? { summary: cmd.summary } : {}), ...(status ? { status } : {}), text: cmd.summary ?? cmd.body ?? command,
      rig: { kind: 'handoff', to: cmd.to, ...(qitem ? { qitem } : {}), ...(cmd.summary ? { summary: cmd.summary } : {}), command, raw } });
  }

  /** A notice as a thread item: the session it is about named, and its Ledge session when it is one. */
  private noticeOf(n: CrossSessionNotice, common: { id: string; at: string; turn: number }): NoticeItem {
    const base = { kind: 'notice' as const, ...common, notice: n.kind, text: n.text };
    if (n.kind === 'other') return base;
    if (n.kind === 'delivery') return { ...base, status: n.status, count: n.count, recipients: n.recipients, ...(n.reason ? { reason: n.reason } : {}) };
    const peer = n.peer ? this.peerOf(n.peer) : undefined;
    return {
      ...base, name: n.peer, ...(peer ? { peer } : {}),
      ...('time' in n && n.time ? { time: n.time } : {}), ...('summary' in n && n.summary ? { summary: n.summary } : {}), ...('reason' in n && n.reason ? { reason: n.reason } : {})
    };
  }

  /** Puts a received card, paired with the sender's sent one when the sender is a Ledge session: the last of its
   *  messages to this session not read yet, the one whose text starts like the body if any (the hook may have cut
   *  either), both read as Ledge types a body (a multi-line one arrives on one line). A message the mailbox typed names
   *  its id: the sent card of that id is the one, and its text replaces a pointer's. That sent one becomes read, in the sender's thread. */
  private receive(id: string, recv: ReceivedItem, m: { from: string; name?: string; sender?: string; id?: string }): ThreadItem {
    const peer = (m.sender ? this.peerOf(m.sender) : undefined) ?? this.peerOf(m.from) ?? (m.name ? this.peerOf(m.name) : undefined);
    if (!peer) return this.put(id, recv);
    const head = (t: string) => ledgeBody(t).trim().slice(0, 200);
    const open = this.items(peer).filter((i): i is SentItem => i.kind === 'sent' && i.peer === id && i.status !== 'read');
    const byId = m.id ? open.find(i => mailId(i.id) === m.id) : undefined;
    const sent = byId ?? [...open].reverse().find(i => head(i.text) === head(recv.text)) ?? open.at(-1);
    if (sent) this.put(peer, { ...sent, status: 'read', received: recv.id });
    return this.put(id, { ...recv, ...(byId ? { text: byId.text } : {}), peer, ...(sent ? { sent: sent.id } : {}) });
  }

  /** The turn (or the helper) is over: an action still running will not get its result from this side. It shows as
   *  unknown, not as waiting forever; a result that arrives later still settles it (callFor finds it by id). */
  /** Requests with no decision from Ledge that are over (their action ran, their turn or helper ended): the terminal answered
   *  them (issue #64). A Ledge decision that lands later still takes its request (Decided). */
  private answeredInTerminal(id: string, mine: (i: PermissionItem) => boolean): void {
    for (const i of this.items(id)) if (i.kind === 'permission' && i.decision === undefined && !i.terminal && mine(i)) { this.put(id, { ...i, terminal: true }); this.submissions.get(id)?.asked.delete(i.id); }
  }

  /** A cut command is no longer asked: answered in the terminal, unless Ledge refused it. */
  cutOver(id: string): void { this.answeredInTerminal(id, i => hidesLines(i.text)); }

  private subs(id: string) {
    let s = this.submissions.get(id);
    if (!s) { s = { count: 0, asked: new Map(), prompts: [] }; this.submissions.set(id, s); }
    return s;
  }
  /** Counts one more submission to the thread; returns its number. */
  private submitted(id: string): number { return ++this.subs(id).count; }

  /** The refusal `permId` (awaitingNote) when this prompt, the next thing submitted after it, is its note's words. */
  private refusalOf(id: string, permId: string, text: string): string | undefined {
    const perm = this.items(id).find((i): i is PermissionItem => i.kind === 'permission' && i.id === permId);
    return perm?.note && sameNote(text, perm.note) ? perm.id : undefined;
  }

  private settle(id: string, mine: (i: ToolItem) => boolean): void {
    for (const i of this.items(id)) if (i.kind === 'tool' && i.status === 'running' && mine(i)) this.put(id, { ...i, status: 'unknown' });
  }

  private callFor(id: string, ev: SessionEvent): ToolItem | undefined {
    const items = this.items(id);
    if (ev.toolUseId) { const hit = items.find(i => i.id === ev.toolUseId); if (hit?.kind === 'tool') return hit; }
    return [...items].reverse().find((i): i is ToolItem => i.kind === 'tool' && i.tool === ev.tool && i.status === 'running' && i.helperId === ev.helperId);
  }

  /** Rewrites a journal with one line per item, via a temporary file so a crash leaves the old journal whole. */
  private compact(id: string, items: ThreadItem[]): void {
    const file = join(this.dir, `${id}.jsonl`); const tmp = `${file}.tmp`;
    const text = items.map(it => JSON.stringify(it) + '\n').join('');
    this.writes = this.writes.then(() => writeFile(tmp, text)).then(() => renameRetry(tmp, file)).catch(e => log(`history not compacted for ${id}: ${(e as Error).message}`));
  }

  private put(id: string, item: ThreadItem): ThreadItem {
    const items = [...this.items(id)];
    const at = items.findIndex(i => i.id === item.id);
    if (at >= 0) items[at] = item; else items.push(item);
    if (!this.marked.has(id)) this.saveMarks(id);
    this.threads.set(id, items.length > MAX_ITEMS ? items.slice(items.length - MAX_ITEMS) : items);
    for (const l of this.listeners) { try { l(id, item); } catch (e) { log(`history listener failed: ${(e as Error).message}`); } }
    const line = JSON.stringify(item) + '\n';
    this.writes = this.writes.then(() => mkdir(this.dir, { recursive: true })).then(() => appendFile(join(this.dir, `${id}.jsonl`), line)).catch(e => log(`history not written for ${id}: ${(e as Error).message}`));
    return item;
  }
}
