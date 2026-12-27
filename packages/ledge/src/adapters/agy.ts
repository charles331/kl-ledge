import type { Pending } from '@ledge/protocol';
import { NO_ALWAYS, NO_NOTE, Refusal, UNCHECKED, assertDialogIs, bottomLines, flatten, hiddenCommandMatches, hidesLines, truncatedEditMatches, type Adapter, type KeyPlan, type PanePromptMatch } from './types.js';

const rtrim = (l: string) => l.replace(/\s+$/, '');
const isBlank = (l: string) => l.trim() === '';
const toLines = (pane: string) => pane.split('\n').map(rtrim);

function lastNonBlank(lines: string[], from = lines.length - 1): number {
  let i = from;
  while (i >= 0 && isBlank(lines[i]!)) i--;
  return i;
}

// Antigravity CLI 1.5.17 ends its pane with a footer line: `? for shortcuts` at rest, `esc to cancel` while a turn runs
// or a dialog waits, the mode and model at its right edge. At rest the input line sits between two rules above it:
//
//   ──────────────────────────────────
//   > Auto mode: edits & safe commands auto-approved (shift+tab to cycle)    the mode's hint, a draft, or nothing
//   ──────────────────────────────────
//   ? for shortcuts                                        auto · Gemini 4 Hydrogen · medium
/** A rule; the terminal can cut its last cell (seen live: a stray `�` at its end). */
const RULE = /^─{10,}\uFFFD?$/;
const REST_FOOTER = /^\? for shortcuts\b/;
const BUSY_FOOTER = /^esc to cancel\b/;
/** The footer with a draft in the box: only the mode and model, pushed to the right edge. */
const DRAFT_FOOTER = /^\s{20,}\S/;
/** The mode at the footer's right edge, before the model and effort, and the subagents when some run
 *  (`auto · Gemini 4 Hydrogen · medium · 1 subagent(s)`); none, the asking mode. */
const FOOTER_MODE = /(?:^|\s)(auto|plan|accept-edits) · [^·]+(?: · [^·]+)*$/;

/** The agy modes its footer names; `ask` is the asking mode, which the footer shows as no mode at all. */
export type AgyMode = 'auto' | 'plan' | 'accept-edits' | 'ask';
/** The mode an agy pane's footer shows (checked on 1.5.28 and 1.6.0), or undefined when the pane does not end with agy's
 *  input box and its footer. The whole box is required, not a footer-like last line alone: the hook runs a command without
 *  agy's approval only on this answer, so any other text (an indented line reading `auto · …`) must not pass for Auto. */
export function agyFooterMode(pane: string): AgyMode | undefined {
  const lines = pane.split('\n');
  const last = lines[lastNonBlank(lines)];
  if (last === undefined) return undefined;
  const line = last.trimEnd();
  if (!REST_FOOTER.test(line.trim()) && !BUSY_FOOTER.test(line.trim()) && !DRAFT_FOOTER.test(line)) return undefined;
  if (inputTop(lines) < 0) return undefined;
  return (FOOTER_MODE.exec(line)?.[1] as AgyMode | undefined) ?? 'ask';
}

// A dialog replaces the input box: a title (`Command`, `Pending edit`, `Question`), one rule, its body, numbered
// options with `>` on the focused one, a hint line, then the `esc to cancel` footer:
//
//   Command
//   ──────────────────────────────────
//   Requesting permission for:
//      date +%Y
//   Run this command?
//   > 1. Yes, run command
//     2. Yes, and always allow in this conversation for commands that start with 'date'
//     3. Yes, and always allow for commands that start with 'date' (Persist to settings.json)
//     4. No, cancel
//     ↑/↓ Navigate · tab Amend · ctrl+g edit/expand command
//   esc to cancel
//
// A number key answers at once. Tab on the focused option opens a note under it (`4. No, and tell Antigravity CLI what
// to do differently`, hint `enter Submit`); Tab again closes it and puts the focus back on 1.
/** The hint under a dialog's options; the file-access dialog's is « ↑/↓ Navigate » alone. */
const HINT = /^↑\/↓ Navigate( · |$)/;
const NOTE_HINT = /^enter Submit$/;
const OPTION = /^(>\s*)?(\d+)\.\s+(.*)$/;
/** An option as the dialog draws it, at the pane's left edge: `> 1. …` focused, `  2. …` not. */
const DIALOG_OPTION = /^(>| ) (\d+)\.\s+(.*)$/;
const COMMAND_TITLE = 'Command';
const EDIT_TITLE = 'Pending edit';
/** agy 1.5.18 asks before reading some files in the asking mode: `Read: <path>`, `Allow access to this file?`, Yes / No. */
const FILE_TITLE = 'File access';
const QUESTION_TITLE = 'Question';
/** agy 1.6.4 asks before calling an MCP tool (`<server>/<tool>`) and before creating a file, drawn as an edit is. */
const MCP_TITLE = 'MCP';
const CREATE_TITLE = 'Create file';
const RUN = /^Run this command\?$/;
const ACCEPT_EDIT = /^Accept this file edit\?$/;
const CREATE = /^Allow creation of this file\?$/;
const ACCESS = /^Allow access to this file\?$/;
const CALL = /^Allow calling this tool\?$/;
/** The dialogs Ledge reads, by title (the line right above a dialog's rule), and what each asks right above its options. */
const ASKED: ReadonlyMap<string, RegExp> = new Map([
  [EDIT_TITLE, ACCEPT_EDIT], [CREATE_TITLE, CREATE], [COMMAND_TITLE, RUN], [FILE_TITLE, ACCESS], [MCP_TITLE, CALL], [QUESTION_TITLE, /^Question \d+\/\d+: /]
]);
/**
 * The whole label of each choice Ledge picks, as agy 1.5.17 to 1.6.4 draws it: `yes` and `no` answer this request only,
 * `always` holds for the conversation. Any other label may grant or refuse more than what was clicked, so it is never picked:
 * a version of agy that rewords one is answered in the terminal until it is added here.
 */
const LABELS: ReadonlyMap<string, { yes: RegExp; no: RegExp; always?: RegExp }> = new Map([
  [EDIT_TITLE, { yes: /^Yes, accept this change$/, no: /^No, reject this change$/ }],
  [CREATE_TITLE, { yes: /^Yes, allow creation$/, no: /^No, deny creation$/ }],
  [COMMAND_TITLE, { yes: /^Yes, run command$/, no: /^No, cancel$/, always: /^Yes, and always allow in this conversation for commands that start with '.*'$/ }],
  [FILE_TITLE, { yes: /^Yes, allow access$/, no: /^No, deny access$/ }],
  [MCP_TITLE, { yes: /^Yes, allow tool call$/, no: /^No, deny tool call$/, always: /^Yes, and always allow tool '.*' in this conversation$/ }]
]);
/** How far above the hint a dialog's rule can be: a long command or diff takes many lines. */
const DIALOG_MAX = 60;
/** A dialog's rule at the very top of the screen, its end possibly cut by the terminal (seen: a stray `�` after it). */
const TOP_RULE = /^─{10,}/;

type Dialog = { title: string; body: string[]; options: string[]; focus: number; hint: string; noteOpen: boolean; tall: boolean };

/** The dialog that ends the pane, or null. */
function parseDialog(lines: string[]): Dialog | null {
  const end = lastNonBlank(lines);
  if (end < 0 || !BUSY_FOOTER.test(lines[end]!.trim())) return null;
  const h = lastNonBlank(lines, end - 1);
  if (h < 0) return null;
  const hint = lines[h]!.trim();
  const noteOpen = NOTE_HINT.test(hint);
  if (!HINT.test(hint) && !noteOpen) return null;
  // The dialog's own rule is the one under a title it draws, both at the pane's left edge: the lines of a command or a
  // diff are indented, so a rule or a title among them is not the dialog's.
  let rule = h - 1;
  const titled = (i: number) => RULE.test(lines[i]!) && ASKED.has(lines[lastNonBlank(lines, i - 1)] ?? '');
  while (rule > 0 && h - rule <= DIALOG_MAX && !titled(rule)) rule--;
  let title: string;
  let tall = false;
  if (rule > 0 && titled(rule)) title = lines[lastNonBlank(lines, rule - 1)]!.trim();
  else {
    // A dialog taller than the screen: agy draws full screen with no scrollback, so its title goes off the top and its rule,
    // cut, is the screen's first line. Its kind is then told by its own question, right above its options.
    const top = lines.findIndex(l => !isBlank(l));
    if (top < 0 || top >= h || !TOP_RULE.test(lines[top]!)) return null;
    rule = top;
    tall = true;
    const asks = lines.slice(rule + 1, h).map(l => l.trim());
    title = [...ASKED].find(([, asked]) => asks.some(l => asked.test(l)))?.[0] ?? '';
    if (!title) return null;
  }
  const inside = lines.slice(rule + 1, h);
  // The options are the block right above the hint, drawn at the dialog's own indent (`> 1.` focused, `  2.` the
  // others), read from the bottom up to option 1, each number one less than the one under it. Under one of them may sit
  // its note field or the rest of a long option, indented or, on 1.6.4, back at the pane's left edge.
  let first = -1; let below = 0;
  for (let i = inside.length - 1; i >= 0 && first < 0; i--) {
    const n = Number(inside[i]!.match(DIALOG_OPTION)?.[2] ?? 0);
    if (!n) continue;
    if (below && n !== below - 1) return null; // numbered 1, 2, 3… or not the dialog's
    if (n === 1) first = i;
    below = n;
  }
  if (first < 0) return null;
  const body = inside.slice(0, first);
  // A line at the left edge says nothing of what it belongs to: the options start right under the dialog's own question,
  // so no line of a command or a diff can pass for one. A question's text is free and can wrap: its numbers alone tell.
  if (title !== QUESTION_TITLE && !ASKED.get(title)!.test(body[lastNonBlank(body)] ?? '')) return null;
  const options: string[] = []; let focus = -1;
  for (const l of inside.slice(first)) {
    const m = l.match(DIALOG_OPTION);
    if (m) {
      if (m[1] === '>') focus = options.length;
      options.push(m[3]!.trim());
    } else if (!isBlank(l) && !/^\s*>/.test(l)) options[options.length - 1] += ` ${l.trim()}`; // a long option, wrapped
  }
  if (body.some(l => OPTION.test(l.trim()) && !/^\s{3,}/.test(l))) return null; // an option-looking line at the dialog's own indent
  return { title, body, options, focus, hint, noteOpen, tall };
}

/** The lines between two markers of the body, blank edges dropped. */
function between(body: string[], from: RegExp, to: RegExp): string[] {
  const a = body.findIndex(l => from.test(l.trim()));
  if (a < 0) return [];
  const b = body.findIndex((l, i) => i > a && to.test(l.trim()));
  const out = body.slice(a + 1, b < 0 ? body.length : b);
  while (out.length && isBlank(out[0]!)) out.shift();
  while (out.length && isBlank(out.at(-1)!)) out.pop();
  return out;
}

/** The question's last option opens a field to write the answer in: Ledge leaves it out of the options it offers. */
const WRITE_IN = /^Write-in\.\.\.$/;

const ASKS = /^Requesting permission for:$/;
/**
 * The command a command dialog asks to run, its lines joined back (the dialog indents them): everything between its
 * one `Requesting permission for:` and its one `Run this command?`. A command whose own lines repeat a marker or draw a
 * rule cannot be told from the dialog around it: null, and the request is answered in the terminal, never on a
 * reading that could show only part of it.
 */
function commandText(d: Dialog): string | null {
  const body = d.body.map(l => l.trim());
  if (body.filter(l => ASKS.test(l)).length !== 1 || body.filter(l => RUN.test(l)).length !== 1 || body.some(l => RULE.test(l))) return null;
  const from = body.findIndex(l => ASKS.test(l)); const to = body.findIndex(l => RUN.test(l));
  if (to < from || body.slice(to + 1).some(l => l !== '')) return null; // the question ends the body, right above the options
  return between(d.body, ASKS, RUN).map(l => l.trim()).join('\n') || null;
}

/** The header line of an edit dialog: `<path>  +N`, `<path>  +N -M`, or `<path>  -M`. */
const EDIT_HEAD = /^(.+?)\s+(?:\+(\d+)(?:\s+-(\d+))?|-(\d+))$/;
/** The same header on a narrow pane, where agy 1.6.4 loses the count and keeps its sign (`/tmp/demo/hello3.txt  +`). */
const EDIT_HEAD_BARE = /^(?!\s*\d+ {2})(.+?) {2}[+-]$/;
/** agy's own footer line when it hides the rest of a long diff behind `f`. */
const EDIT_CUT = /^\s*…\s+\d+\s+more lines\b/;

/** The file an edit dialog shows (`/home/dev/demo/math.js  +1`), its diff, its header counts when visible, and whether any part was cut off screen or by agy. */
function editOf(d: Dialog): { path: string; diff: string; truncated: boolean; counts?: { added: number; removed: number } } {
  const lines = between(['', ...d.body], /^$/, ASKED.get(d.title)!);
  const head = lines.findIndex(l => !isBlank(l));
  const headMatch = head >= 0 ? EDIT_HEAD.exec(lines[head]!.trim()) : null;
  const bare = head >= 0 && !headMatch ? EDIT_HEAD_BARE.exec(lines[head]!) : null;
  const path = (headMatch ?? bare)?.[1]!.trim() ?? '';
  const counts = headMatch ? { added: headMatch[2] ? Number(headMatch[2]) : 0, removed: headMatch[3] ? Number(headMatch[3]) : headMatch[4] ? Number(headMatch[4]) : 0 } : undefined;
  // Keep the visible diff lines even when the path header scrolled off the top, so they can be verified against PreToolUse.
  const diffLines = (path ? lines.slice(head + 1) : lines).filter(l => !/^\s*shift\+tab to auto-approve file edits$/.test(l));
  const truncated = d.tall || !path || diffLines.some(l => EDIT_CUT.test(l));
  const diff = diffLines.join('\n').replace(/\n+$/, '');
  return { path, diff, truncated, ...(counts ? { counts } : {}) };
}

const questionText = (d: Dialog) => d.body.map(l => l.trim()).find(l => /^Question \d+\/\d+: /.test(l))?.replace(/^Question \d+\/\d+: /, '') ?? '';

// The trust dialog, shown before anything else in a folder agy does not trust yet: no title nor rule, an unnumbered menu.
//
//   Do you trust the contents of this project?
//   Antigravity CLI requires permission to read, edit, and execute files here.
//   > Yes, I trust this folder
//     No, exit
//     ↑/↓ Navigate · enter Confirm
const TRUST_ASK = /^Do you trust the contents of this project\?$/;
const TRUST_YES = /^(>\s*)?Yes, I trust this folder$/;
const TRUST_NO = /^(>\s*)?No, exit$/;
const TRUST_HINT = /^↑\/↓ Navigate · enter Confirm$/;

/** The last index whose line passes `test` (the phone app's TypeScript library has no findLastIndex). */
function lastWhere(lines: string[], test: (l: string, i: number) => boolean): number {
  for (let i = lines.length - 1; i >= 0; i--) if (test(lines[i]!, i)) return i;
  return -1;
}

function parseTrust(lines: string[]): { path: string; onYes: boolean } | null {
  const h = lastWhere(lines, l => TRUST_HINT.test(l.trim()));
  if (h < 0 || lastNonBlank(lines) - h > 1) return null; // the hint, then the footer at most
  const ask = lastWhere(lines, (l, i) => i < h && TRUST_ASK.test(l.trim()));
  if (ask < 0) return null;
  const yes = lines.findIndex((l, i) => i > ask && i < h && TRUST_YES.test(l.trim()));
  const no = lines.findIndex((l, i) => i > ask && i < h && TRUST_NO.test(l.trim()));
  if (yes < 0 || no < 0) return null;
  const at = lastWhere(lines, (l, i) => i < ask && /^Accessing workspace:$/.test(l.trim()));
  const path = at < 0 ? '' : lines.slice(at + 1, ask).map(l => l.trim()).filter(Boolean)[0] ?? '';
  return { path, onYes: lines[yes]!.trim().startsWith('>') };
}

/** The flag of a request agy shows without some of its lines. */
const cut = (text: string) => (hidesLines(text) ? { truncated: true as const } : {});

function detectPrompt(pane: string): PanePromptMatch | null {
  const lines = toLines(pane);
  const t = parseTrust(lines);
  if (t) return { kind: 'permission', text: `Trust this folder? ${t.path}`.trim(), options: ['Yes, I trust this folder', 'No, exit'], noAlways: true, noNote: true };
  const sub = parseSubagentAsk(lines);
  if (sub) return { kind: 'permission', text: `${sub.who}: ${sub.call}`, noAlways: true, noNote: true, ...(sub.partial ? { truncated: true as const } : {}) };
  const d = parseDialog(lines);
  if (!d) return null;
  if (d.title === QUESTION_TITLE) return { kind: 'question', text: questionText(d), options: d.options.filter(o => !WRITE_IN.test(o)) };
  if (d.title === EDIT_TITLE || d.title === CREATE_TITLE) {
    const e = editOf(d);
    if (e.truncated) return { kind: 'diff', text: e.path ? `Edit ${e.path}` : 'Edit', ...(e.diff ? { body: e.diff } : {}), ...(e.counts ? { editCounts: e.counts } : {}), truncated: true };
    return { kind: 'diff', text: `Edit ${e.path}`, ...(e.diff ? { body: e.diff } : {}) };
  }
  if (d.title === COMMAND_TITLE) { const text = commandText(d); return text ? { kind: 'permission', text, ...cut(text) } : null; }
  if (d.title === FILE_TITLE) {
    // What it asks to do with which file (`Read: /path`), the lines above its question.
    const text = between(['', ...d.body], /^$/, ACCESS).map(l => l.trim()).filter(Boolean).join(' ');
    return text ? { kind: 'permission', text, noAlways: true, noNote: true } : null;
  }
  if (d.title === MCP_TITLE) {
    // The tool, `<server>/<tool>`, and whatever agy shows of its call. Its « tab Amend » was never tried: no note.
    const text = between(['', ...d.body], /^$/, CALL).map(l => l.trim()).join('\n');
    return text && d.body.filter(l => CALL.test(l.trim())).length === 1 ? { kind: 'permission', text, noNote: true, ...cut(text) } : null;
  }
  return null;
}

/** The kind of request on screen, the open note field being still its dialog's. */
function shownKind(lines: string[]): PanePromptMatch['kind'] | null {
  return detectPrompt(lines.join('\n'))?.kind ?? null;
}

/** A dialog Ledge reads ends the pane: its hint (or the open note's) then the `esc to cancel` footer, or the trust menu. */
function promptStillVisible(lastLines: string): boolean {
  const lines = bottomLines(lastLines).split('\n').map(l => l.trim());
  const end = lines.length - 1;
  if (end >= 0 && TRUST_HINT.test(lines[end]!)) return true;
  if (end >= 1 && TRUST_HINT.test(lines[end - 1]!) && !BUSY_FOOTER.test(lines[end]!)) return true;
  return end >= 1 && BUSY_FOOTER.test(lines[end]!) && (HINT.test(lines[end - 1]!) || NOTE_HINT.test(lines[end - 1]!));
}

/** After keys were sent: the request answered is no longer the one on screen (an open note field is still it). */
function promptGone(pane: string, pending: Pending): boolean {
  const lines = toLines(pane);
  const d = parseDialog(lines);
  if (d?.noteOpen) return false;
  const m = detectPrompt(pane);
  if (!m || m.kind !== pending.kind) return true;
  // A tall edit dialog whose full diff came from PreToolUse still matches only while the same visible diff stays on screen.
  if (m.truncated && m.kind === 'diff') return !truncatedEditMatches(m, pending);
  // A command agy hides lines of, answered whole as its hook gave it.
  if (m.truncated && hiddenCommandMatches(m.text, pending.text)) return false;
  // Two edits of the same file share their header line, so a diff is still the one answered only while its body is too.
  if (m.kind === 'diff' && m.body !== undefined && pending.body !== undefined && m.body !== pending.body) return true;
  return m.text !== pending.text;
}

/** The index of the input box's top rule, when the pane ends with the input box and a footer; else -1. */
function inputTop(lines: string[]): number {
  const end = lastNonBlank(lines);
  if (end < 0) return -1;
  // While a draft is typed the footer loses its left part (seen live: `> alive ?`, then only `Gemini 4 Hydrogen · medium`
  // at the right edge); with no mode or model shown it can be blank, and the box's bottom rule ends the pane.
  const footer = REST_FOOTER.test(lines[end]!.trim()) || BUSY_FOOTER.test(lines[end]!.trim()) || DRAFT_FOOTER.test(lines[end]!);
  if (!footer && !RULE.test(lines[end]!.trim())) return -1;
  const bottom = footer ? lastNonBlank(lines, end - 1) : end;
  if (bottom < 0 || !RULE.test(lines[bottom]!.trim())) return -1;
  // Under the input box, while subagents run, sits a panel of their states between rules (seen live:
  // `● Agent(research: Month Runner) · Gemini 4 Hydrogen  Blocked · Bash`): the box is the pair of rules around `>`.
  let lower = bottom;
  for (let tries = 0; tries < 4; tries++) {
    let top = lower - 1;
    while (top >= 0 && !RULE.test(lines[top]!.trim())) top--;
    if (top < 0) return -1;
    if (lines.slice(top + 1, lower).some(l => /^>/.test(l))) return top;
    lower = top;
  }
  return -1;
}

// A subagent asking for a tool does not open a dialog: a box over the input box says so, and the footer stays at rest.
//
//    ┃ research needs approval for Bash
//    ┃ ─────────────────────────────
//    ┃
//    ┃ ● Bash(date +%m)
//    ┃
//    ┃ ctrl+k approve · alt+j manage
//   ──────────────────────────────── the input box
//
// Ctrl-K approves. Alt-J opens the subagent's panel, whose « ⚠ Approval Required » offers `1. Yes, approve` and
// `2. No, deny` (a number answers at once); Esc closes the panel.
const SUB_ASK = /^ ┃ (.+) needs approval for (\S+)$/;
const SUB_KEYS = /^ ┃ ctrl\+k approve\b/;
// agy 1.6.4 draws the command alone, without its tool: ` ┃ date +%Y`.

/** The lines of the box right over the input box that offers to approve a subagent, or null: one block of ` ┃` lines. */
function subagentBox(lines: string[]): string[] | null {
  const keys = lastNonBlank(lines, inputTop(lines) - 1);
  if (keys < 0 || !SUB_KEYS.test(lines[keys]!)) return null;
  let from = keys;
  while (from > 0 && lines[from - 1]!.startsWith(' ┃')) from--;
  return lines.slice(from, keys);
}

/**
 * The subagent request right over the input box: who asks, and the call (`Bash(date +%m)`), or null. `partial`: not read
 * whole, because agy hides lines of it or because a line of the command reads as the head of another request.
 */
function parseSubagentAsk(lines: string[]): { who: string; call: string; partial: boolean } | null {
  const box = subagentBox(lines);
  if (!box) return null;
  const head = lastWhere(box, l => SUB_ASK.test(l));
  if (head < 0) return null;
  const [, who, tool] = box[head]!.match(SUB_ASK)!;
  const inside = box.slice(head + 1).map(l => l.slice(2).trim());
  if (RULE.test(inside[0] ?? '')) inside.shift();
  const text = inside.join('\n').trim();
  if (!text) return null;
  return { who: who!, call: text.startsWith('● ') ? text.slice(2) : `${tool}(${text})`, partial: hidesLines(text) || box.filter(l => SUB_ASK.test(l)).length > 1 };
}

/** The keys agy's hint lines name, whole: the only words of an unread window's last lines that are copied. */
const HINT_KEYS: ReadonlySet<string> = new Set(['↑/↓ Navigate', 'tab Amend', 'ctrl+g edit/expand command', 'f full diff', 'enter Select', 'enter Confirm', 'enter Submit', 'esc Skip']);
/** The dialog footer, alone or with something at the pane's right edge, which is not copied. */
const DIALOG_FOOTER = /^esc to cancel(?:\s{3,}\S.*)?$/;
/** A title as agy writes them: one to three words, letters only. */
const TITLE_LIKE = /^[A-Z][A-Za-z]{0,19}(?: [A-Za-z]{1,20}){0,2}$/;
/**
 * What the daemon's log keeps of a window agy shows and Ledge does not read: its title and its last lines, to know what to
 * teach the adapter. A command can hold a secret and a window the account's address: of the last lines, only words known to
 * be agy's are copied. A new window's title cannot be known beforehand: it is copied only from a window drawn as agy's are,
 * the title right over its rule and `esc to cancel` at the bottom, with no input box. Null for a request that is read, the
 * input box, or a pane with nothing of a window.
 */
function unreadWindow(pane: string): string | null {
  const lines = toLines(pane);
  const end = lastNonBlank(lines);
  if (end < 0 || detectPrompt(pane)) return null;
  if (inputTop(lines) >= 0) return subagentBox(lines) ? 'title "subagent", last line "other text"' : null;
  const rule = lastWhere(lines, l => RULE.test(l));
  const title = rule > 0 && TITLE_LIKE.test(lines[rule - 1]!) ? lines[rule - 1]! : null;
  const over = lines[lastNonBlank(lines, end - 1)]?.trim() ?? '';
  const hint = HINT.test(over) ? over.split(' · ').map(k => (HINT_KEYS.has(k) ? k : 'other text')).join(' · ') : null;
  const footer = DIALOG_FOOTER.test(lines[end]!);
  if (!title && !hint && !footer) return null;
  return `title ${title && footer ? `"${title}"` : 'unknown'}, last line "${hint ? `${hint} | ` : ''}${footer ? 'esc to cancel' : 'other text'}"`;
}

/**
 * The subagent's panel (Alt-J) with its approval open, told by its bottom hint: the panel fills the screen and the
 * approval itself sits above the last lines the daemon reads between keys (seen live). Answered, the hint becomes the
 * panel's scrolling one, ending in `esc back`.
 */
const PANEL_ASKS = /^↑\/↓ navigate · \/ select · enter confirm · esc cancel$/;
const panelAsks = (lastLines: string) => toLines(lastLines).some(l => PANEL_ASKS.test(l.trim()));
const APPROVAL = /^ {2}⚠ Approval Required$/;
/** The panel's first line, naming whose it is; the focused call's tool; a line of what it calls. */
const PANEL_WHO = /^ {2}main › (.+)$/;
const PANEL_TOOL = /^ {4}> (\S+)$/;
const PANEL_LINE = /^ {6}\S/;
/**
 * Whether the panel asks for `text`, the request the refusal is for (`research: Bash(date +%m)`), and offers to refuse it with
 * `2. No, deny`, read on the whole screen. Alt-J opens the panel agy picks, which can be another subagent's, so who asks, the
 * tool and all of what it calls must be the request's, to the character. A command the two wrap differently is not told from
 * another one (`a b` and `ab` differ by a space too), so it is refused in the terminal. Its one
 * « ⚠ Approval Required » section holds one call, then its choices numbered from 1. A prompt is drawn at the section's own
 * indent, so two such lines are not told apart; a command's lines sit above the choices.
 */
const panelDenies = (text: string) => (pane: string): boolean => {
  const lines = toLines(pane);
  const who = lines.find(l => !isBlank(l))?.match(PANEL_WHO)?.[1];
  const at = lines.findIndex(l => APPROVAL.test(l));
  const tool = lines[at + 1]?.match(PANEL_TOOL)?.[1];
  if (!who || !tool || at < 0 || lastWhere(lines, l => APPROVAL.test(l)) !== at) return false;
  const end = lines.findIndex((l, i) => i > at && l.startsWith('  ') && RULE.test(l.slice(2)));
  if (end < 0) return false;
  const choices: string[] = [];
  let first = lastNonBlank(lines, end - 1) + 1;
  for (let below = 0; below !== 1;) {
    const m = first - 1 > at + 1 ? lines[first - 1]!.trim().match(OPTION) : null;
    if (!m || (below && Number(m[2]) !== below - 1)) return false;
    below = Number(m[2]);
    choices.unshift(m[3]!);
    first--;
  }
  const call = lines.slice(at + 2, first);
  if (choices[1] !== 'No, deny' || call.some(l => !isBlank(l) && !PANEL_LINE.test(l))) return false;
  return `${who}: ${tool}(${call.map(l => l.slice(6)).join('\n')})` === text;
};
const panelAnswered = (lastLines: string) => !panelAsks(lastLines);

/** At rest: the input box and `? for shortcuts` end the pane, with no dialog on it. */
function atRest(pane: string): boolean {
  const lines = toLines(pane);
  if (parseDialog(lines) || parseTrust(lines) || subagentBox(lines)) return false;
  const end = lastNonBlank(lines);
  // `? for shortcuts` under the box, or no footer at all (a draft typed): a turn running always says `esc to cancel`.
  return end >= 0 && !BUSY_FOOTER.test(lines[end]!.trim()) && inputTop(lines) >= 0;
}

/** The conversation without the input box and footer under it; a dialog is shown whole. */
function previewLines(pane: string): string[] {
  const lines = toLines(pane);
  if (parseDialog(lines) || parseTrust(lines)) return lines;
  const top = inputTop(lines);
  return top < 0 ? lines : lines.slice(0, top);
}

const compact = (s: string) => s.replace(/\s+/g, '');

/** The input box holds exactly `text` (wrapped as it takes): not the mode's hint it shows when empty, nor an older draft. */
const typed = (text: string) => (lastLines: string) => {
  const lines = toLines(lastLines);
  const top = inputTop(lines);
  if (top < 0) return false;
  // The box ends at its bottom rule, the first one under its top (the footer under it may be blank).
  let bottom = top + 1;
  while (bottom < lines.length && !RULE.test(lines[bottom]!.trim())) bottom++;
  const box = lines.slice(top + 1, bottom).join('');
  return compact(box) === compact(`> ${text}`);
};

/** The open note field holds `text`: it sits under the focused option. */
const noted = (text: string) => (lastLines: string) => {
  const d = parseDialog(toLines(lastLines));
  if (!d?.noteOpen) return false;
  const lines = toLines(lastLines);
  return compact(lines.join('')).includes(compact(`> ${text}`));
};

const focusOn = (i: number) => (lastLines: string) => parseDialog(toLines(lastLines))?.focus === i;
const noteOpen = (lastLines: string) => !!parseDialog(toLines(lastLines))?.noteOpen;

/** The option whose text is `label`, as its number key; a refusal when the dialog has none. */
function optionKey(d: Dialog, label: RegExp, missing: string): string {
  const i = d.options.findIndex(o => label.test(o));
  if (i < 0) throw new Refusal(missing, 'not_offered');
  return String(i + 1);
}

/**
 * Refuses with a note: the focus goes down to « No, … » (number keys would answer at once), Tab opens its note, the
 * note goes in once the field is there and Enter once the field holds it.
 */
function notePlan(d: Dialog, note: string): KeyPlan {
  if (d.title !== COMMAND_TITLE) throw new Refusal(NO_NOTE, 'not_offered');
  if (d.noteOpen) throw new Refusal(NO_NOTE, 'not_offered'); // a note already open in the terminal: answered there
  const no = d.options.findIndex(o => LABELS.get(d.title)!.no.test(o));
  if (no < 0) throw new Refusal(NO_NOTE, 'not_offered');
  const from = d.focus < 0 ? 0 : d.focus;
  const moves = Array<string>(Math.abs(no - from)).fill(no > from ? 'Down' : 'Up');
  const text = flatten(note);
  return [
    ...(moves.length ? [{ keys: moves }, { until: focusOn(no) }] : []),
    { keys: ['Tab'] }, { until: noteOpen },
    { text }, { until: noted(text) }, { keys: ['Enter'] }
  ];
}

/** Pause between a subagent's panel showing and the key that answers in it. */
const PANEL_READY_MS = 400;
/** Pause between Esc and the next key: a key read right after Esc is taken as Alt+key (the `R` of a prompt was lost). */
const AFTER_ESC_MS = 300;
/** Pause between the typed `/exit` and its Enter, so the Enter is not taken as part of a paste. */
const EXIT_ENTER_DELAY_MS = 300;

export const agyAdapter: Adapter = {
  tool: 'agy',
  detectPrompt,
  promptStillVisible,
  // A subagent's request sits above the input box, its footer and the subagents' panel: the whole capture is read.
  promptVisible: pane => detectPrompt(pane) !== null,
  promptGone,
  previewLines,
  atRest,
  inputShown: pane => { const lines = toLines(pane); return inputTop(lines) >= 0 && !parseTrust(lines); },
  unreadWindow,
  keysFor(decision, pending, pane, note) {
    const lines = pane ? toLines(pane) : [];
    if (pane) assertDialogIs(pending, shownKind(lines));
    const t = parseTrust(lines);
    if (t) {
      if (decision === 'always') throw new Refusal(NO_ALWAYS, 'not_offered');
      if (note) throw new Refusal(NO_NOTE, 'not_offered');
      // Enter takes the focused choice: Yes is focused when the dialog opens.
      if (decision === 'accept') return t.onYes ? [{ keys: ['Enter'] }] : [{ keys: ['Up'] }, { until: p => !!parseTrust(toLines(p))?.onYes }, { keys: ['Enter'] }];
      return t.onYes ? [{ keys: ['Down'] }, { until: p => parseTrust(toLines(p))?.onYes === false }, { keys: ['Enter'] }] : [{ keys: ['Enter'] }];
    }
    if (parseSubagentAsk(lines)) {
      // A subagent's request: Ctrl-K approves it; refusing goes through its panel (Alt-J), « 2 » once the approval is
      // shown there, then Esc closes the panel once it is answered. Neither offers « always » nor a note.
      if (decision === 'always' || note) throw new Refusal(decision === 'always' ? NO_ALWAYS : NO_NOTE, 'not_offered');
      if (decision === 'accept') return [{ keys: ['C-k'] }];
      // On another request or other choices nothing answers, and the panel stays open: Esc was only seen to close one already answered.
      // The panel draws before it takes keys (seen live: a « 2 » sent as it appeared was lost): a pause after it shows.
      return [{ keys: ['M-j'] }, { until: panelAsks }, { waitMs: PANEL_READY_MS }, { until: panelDenies(pending.text), whole: true }, { text: '2' }, { until: panelAnswered }, { keys: ['Escape'] }];
    }
    const d = parseDialog(lines);
    if (!d) {
      // No dialog read: a number typed now would land in the input box (seen in a live test, a « 4 » in the draft), so
      // nothing is typed and the request is answered in the terminal.
      throw new Refusal(UNCHECKED, 'no_prompt');
    }
    if (decision === 'deny' && note) return notePlan(d, note);
    // An open note field takes a number as text.
    if (d.noteOpen) throw new Refusal(UNCHECKED, 'no_prompt');
    if (d.title === QUESTION_TITLE) return decision === 'accept' ? [{ text: '1' }] : [{ keys: ['Escape'] }];
    if (decision === 'always') {
      // « always allow in this conversation »; the next option would write the user's own settings: never picked.
      const always = LABELS.get(d.title)?.always;
      if (!always) throw new Refusal(NO_ALWAYS, 'not_offered');
      return [{ text: optionKey(d, always, NO_ALWAYS) }];
    }
    const labels = LABELS.get(d.title);
    if (!labels) throw new Refusal(UNCHECKED, 'no_prompt');
    // The plain « Yes » is option 1 in every dialog known.
    if (decision === 'accept') { if (!labels.yes.test(d.options[0]!)) throw new Refusal(UNCHECKED, 'no_prompt'); return [{ text: '1' }]; }
    return [{ text: optionKey(d, labels.no, 'no refusal in this dialog, answer in the terminal') }];
  },
  replyPlan(text: string, pending?: Pending, pane?: string): KeyPlan {
    // A question's option by its number: the key answers at once.
    if (pending?.kind === 'question' && /^[1-9]$/.test(text.trim())) {
      if (!pane || parseDialog(toLines(pane))?.title !== QUESTION_TITLE) throw new Refusal(UNCHECKED, 'no_prompt');
      return [{ text: text.trim() }];
    }
    // An Enter that comes with the text in one read is taken as part of a paste: it waits for the text in the input box.
    const flat = flatten(text);
    return [{ text: flat }, { until: typed(flat) }, { keys: ['Enter'] }];
  },
  // Esc stops a running turn (the footer says `esc to cancel`).
  interruptKeys: () => ['Escape'],
  exitText: () => '/exit',
  // Esc first (a turn running or a menu open), a pause so `/` is not read as Alt+/, then the command and its Enter.
  exitPlan: () => [{ keys: ['Escape'] }, { waitMs: AFTER_ESC_MS }, { text: '/exit' }, { waitMs: EXIT_ENTER_DELAY_MS }, { keys: ['Enter'] }]
};
