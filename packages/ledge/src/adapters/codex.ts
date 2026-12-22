import type { Pending } from '@ledge/protocol';
import { MCP_TOOL_ASK, NO_ALWAYS, NO_NOTE, Refusal, assertDialogIs, flatten, shownCommand, type Adapter, type KeyPlan, type PanePromptMatch } from './types.js';

// Codex CLI 0.162 draws its dialogs at the bottom of the pane, without a box, the footer on the last line:
//
//     Would you like to run the following command?          approval (exec): a question, then the command
//     Reason: …
//     $ printf '%s\n' hi > hello.txt
//   › 1. Yes, proceed (y)                                   options, the cursor ❯ at column 0, key hints in ()
//     2. Yes, and don't ask again for commands that start with `…` (p)
//     3. No, and tell Codex what to do differently (esc)
//     Press enter to confirm or esc to cancel               footer
//
// An edit approval asks "Would you like to make the following edits?" and names the file under "Destination:" (0.162) or
// after it on the same line (0.179).
// request_user_input (Plan mode) indents its options and puts a description after two spaces:
//
//     Question 1/1 (1 unanswered)
//     Which color should the banner be?
//     › 1. Blue (Recommended)  Uses a versatile, calm color …
//     tab to add notes | enter to submit answer | esc to interrupt
//
// The end of a Plan mode turn asks "Implement this plan?" over `enter select · esc back`, and the startup hooks
// review ("Hooks need review") sits over `enter confirm · esc skip`. The footer is what makes a dialog live: a
// copy quoted in the transcript has the input box under it, not a footer.
//
// An MCP tool's approval (0.163 to 0.179) uses the question footer, its header right above its options:
//
//     Field 1/1
//     Allow the docs MCP server to run tool "ping"?
//   › 1. Allow                   Run the tool and continue
//     …
//     4. Cancel                  Cancel this tool call
//     enter to submit | esc to cancel
//
// Before the session starts, Codex may offer its update (« Update available · 0.163.0 → 0.179.0 », a digit answers it) or ask
// to trust a git folder (« Trust this folder? », 0.179: a digit only moves the cursor), over `enter continue · esc …`.
const APPROVAL_FOOTER = /^\s*Press enter to confirm or esc to cancel\s*$/;
const QUESTION_FOOTER = /\benter to submit\b/;
const SELECT_FOOTER = /^\s*enter select · esc back\s*$/;
/** The header of the sandbox setup Codex shows on Windows at its first start. */
const SANDBOX_SETUP = /^\s*Set up the Codex agent sandbox\b/;
const CONFIRM_FOOTER = /^\s*enter confirm · esc skip\s*$/;
const START_FOOTER = /^\s*enter continue · esc (?:skip|back)(?: · \^c quit)?\s*$/;
const FOOTERS = [APPROVAL_FOOTER, QUESTION_FOOTER, SELECT_FOOTER, CONFIRM_FOOTER, START_FOOTER];

const OPTION = /^\s*(?:›\s*)?(\d+)\.\s+(\S.*)$/;
/** How far above its options a dialog's header (question, command, file) may start. */
const HEADER_SPAN = 25;

const isBlank = (l: string) => l.trim() === '';
const isFooter = (l: string) => FOOTERS.some(f => f.test(l));
const split = (pane: string) => pane.split('\n').map(l => l.replace(/\s+$/, ''));

/** Index of the last non-blank line, or -1. */
function lastLine(lines: string[]): number {
  let i = lines.length - 1;
  while (i >= 0 && isBlank(lines[i]!)) i--;
  return i;
}

/** `raw`: each option as drawn, its key hint (`(p)`) still at the end. */
type Dialog = { kind: 'approval' | 'question' | 'plan' | 'confirm' | 'mcp' | 'trust' | 'update' | 'sandbox'; header: string[]; options: string[]; details: string[]; raw: string[] };

/** Option label: the description after two spaces and the key hint (`(y)`, `(esc)`) left out. */
const label = (text: string) => text.split(/\s{2,}/)[0]!.replace(/\s+\([a-z]+\)$/, '').trim();
/** Option description: what follows the label after two spaces (wrapped lines were joined with one). */
const detail = (text: string) => text.split(/\s{2,}/).slice(1).join(' ').replace(/\s+/g, ' ').trim();

function parseDialog(pane: string): Dialog | null {
  const lines = split(pane);
  const footer = lastLine(lines);
  if (footer < 0 || !isFooter(lines[footer]!)) return null;
  // The option block: the non-blank run right above the footer. A line that is not an option wraps the one above; the lines
  // before the first option belong to the header (an MCP tool's approval draws no blank line between them).
  let end = footer - 1;
  while (end >= 0 && isBlank(lines[end]!)) end--;
  let start = end;
  while (start > 0 && !isBlank(lines[start - 1]!)) start--;
  const raw: string[] = [];
  const above: string[] = [];
  for (let i = start; i <= end; i++) {
    const m = lines[i]!.match(OPTION);
    if (m && Number(m[1]) === raw.length + 1) raw.push(m[2]!);
    else if (raw.length > 0) raw[raw.length - 1] += ` ${lines[i]!.trim()}`;
    else if (/^\s/.test(lines[i]!)) above.push(lines[i]!);
    else return null;
  }
  if (raw.length === 0) return null;
  // The header: indented lines above the options, up to the transcript (a line at column 0).
  const header: string[] = [...above];
  for (let i = start - 1; i >= 0 && start - i <= HEADER_SPAN; i--) {
    const l = lines[i]!;
    if (!isBlank(l) && !/^\s/.test(l)) break;
    header.unshift(l);
  }
  const f = lines[footer]!;
  let kind: Dialog['kind'] = APPROVAL_FOOTER.test(f) ? 'approval' : QUESTION_FOOTER.test(f) ? 'question' : SELECT_FOOTER.test(f) ? 'plan' : CONFIRM_FOOTER.test(f) ? 'confirm' : 'update';
  // On Windows, before anything else, Codex asks how to set up its sandbox (0.166, behind ConPTY), over a select footer.
  if (kind === 'plan' && header.some(l => SANDBOX_SETUP.test(l))) kind = 'sandbox';
  // A select footer is also any picker the user opens (/model, /permissions): only the plan question is the agent's.
  if (kind === 'plan' && !header.some(l => /^\s*Implement this plan\?\s*$/.test(l))) return null;
  if (kind === 'question' && header.some(l => MCP_TOOL_ASK.test(l))) kind = 'mcp';
  // Of the screens before the session, only those two are known: another one is answered in the terminal.
  if (kind === 'update') {
    if (header.some(l => /^\s*Trust this folder\?/.test(l))) kind = 'trust';
    else if (!header.some(l => /^\s*Update available\b/.test(l))) return null;
  }
  return { kind, header, options: raw.map(label), details: raw.map(detail), raw };
}

/** The line naming an edit's file: alone above the path (0.162), or followed by it (0.179). */
const DESTINATION = /^\s*Destination:\s*/;

/** The non-blank run of header lines starting at `from`, as drawn. */
function rawRun(header: string[], from: number): string[] {
  const out: string[] = [];
  for (let i = from; i < header.length && !isBlank(header[i]!); i++) out.push(header[i]!);
  return out;
}
/** The same run, trimmed. */
const run = (header: string[], from: number) => rawRun(header, from).map(l => l.trim());

function approvalText(header: string[]): string {
  const cmd = header.findIndex(l => /^\s*\$\s/.test(l));
  if (cmd >= 0) return run(header, cmd).join(' ').replace(/^\$\s+/, '');
  // Codex wraps the path at the pane width, mid-word: the pieces are joined back without a space.
  const dest = header.findIndex(l => DESTINATION.test(l));
  if (dest >= 0) { const path = run(header, dest).join('').replace(DESTINATION, '').trim(); if (path) return `Edit ${path}`; }
  return header.map(l => l.trim()).find(l => /^Would you like to\b/.test(l)) ?? 'approval';
}

/** The last non-blank header lines (the question right above the options), without the "Question 1/2" counter. */
function questionText(header: string[]): string {
  const out: string[] = [];
  for (let i = header.length - 1; i >= 0; i--) {
    const l = header[i]!.trim();
    if (!l) { if (out.length) break; continue; }
    if (/^Questions? \d+\/\d+\b/.test(l)) break;
    out.unshift(l);
    if (out.length === 3) break;
  }
  return out.join(' ');
}

/** The folder a trust screen names: the line under « Folder access ». */
function trustText(header: string[]): string {
  const lines = header.map(l => l.trim()).filter(Boolean);
  const at = lines.indexOf('Folder access');
  const folder = at >= 0 ? lines[at + 1] : undefined;
  return folder && !/^Trust this folder\?/.test(folder) ? `Trust this folder? ${folder}` : 'Trust this folder?';
}

function confirmText(header: string[]): string {
  const lines = header.map(l => l.trim()).filter(Boolean);
  if (lines[0] === 'Hooks need review') return `Trust the new Codex hooks? ${lines[1] ?? ''}`.trim();
  return lines[0] ?? 'confirm';
}

function detectPrompt(pane: string): PanePromptMatch | null {
  const d = parseDialog(pane);
  if (!d) return null;
  if (d.kind === 'question') return { kind: 'question', text: questionText(d.header), options: d.options, ...(d.details.some(Boolean) ? { optionDetails: d.details } : {}) };
  if (d.kind === 'plan') return { kind: 'plan', text: 'Implement this plan?', options: d.options };
  if (d.kind === 'sandbox') return { kind: 'question', text: 'Set up the Codex agent sandbox (Windows)', options: d.options, noAlways: true, noNote: true };
  if (d.kind === 'confirm') return { kind: 'permission', text: confirmText(d.header), options: d.options };
  if (d.kind === 'mcp') return { kind: 'permission', text: d.header.map(l => l.trim()).find(l => MCP_TOOL_ASK.test(l))!, options: d.options };
  // The screens before the session take no note, and no « always ».
  if (d.kind === 'trust') return { kind: 'permission', text: trustText(d.header), options: d.options, noAlways: true, noNote: true };
  if (d.kind === 'update') {
    const title = d.header.map(l => l.trim()).find(l => /^Update available\b/.test(l))!;
    return { kind: 'question', text: title, options: d.options, noAlways: true, noNote: true };
  }
  const cmd = d.header.findIndex(l => /^\s*\$\s/.test(l));
  const command = cmd >= 0 ? shownCommand(rawRun(d.header, cmd)) : undefined;
  if (command) command.lines[0] = command.lines[0]!.replace(/^\$\s+/, '');
  // An edit approval is a file change, as Codex's apply_patch hook used to say: since #302 the dialog alone makes the request.
  const edit = d.header.some(l => DESTINATION.test(l) || /^\s*Would you like to make the following edits\b/.test(l));
  return { kind: edit ? 'diff' : 'permission', text: approvalText(d.header), options: d.options, ...(command ? { command } : {}) };
}

/** Works on the server's short capture: the footer is the last line of every dialog. */
function promptStillVisible(lastLines: string): boolean {
  const lines = split(lastLines);
  const i = lastLine(lines);
  return i >= 0 && isFooter(lines[i]!) && lines.slice(0, i).some(l => OPTION.test(l));
}

// The input box at the bottom of the pane, at rest or with a draft:
//
//   › Ask Codex to do anything          the input line at column 0 (a placeholder or the draft)
//
//     GPT-5.6-Sol low · ~/demo          status, a line or two
//     ← for agents · ? for shortcuts
//
// The transcript also starts the user's prompts with "› ", so the box is the lowest one, near the bottom. Since 0.179 the
// box is framed by two rules at column 0, the status under the lower one:
//
//   ────────────────────────────────────
//   › Ask Codex to do anything
//   ────────────────────────────────────
//     GPT-6.1 Terra low · ~/demo
//     ← for agents · ? for shortcuts
/** Non-blank lines that can sit under the input line: draft continuation lines and the status. */
const BELOW_INPUT = 10;
/**
 * A running turn shows `• Working (2s • esc to interrupt)` above the input box: right above it, or over the queued inputs
 * (0.163: « Queued follow-up inputs », the questions waiting) and the box's upper rule (0.179).
 */
const BUSY = /\besc to interrupt\b/;
const BUSY_SPAN = 10;
/** One of the rules framing the input box since 0.179: a line of box-drawing dashes at column 0. */
const isRule = (l: string) => /^─{8,}$/.test(l);

function inputLine(lines: string[]): number {
  let below = 0;
  for (let i = lastLine(lines); i >= 0 && below <= BELOW_INPUT; i--) {
    if (/^›(?:\s|$)/.test(lines[i]!)) return i;
    if (isBlank(lines[i]!) || isRule(lines[i]!)) continue;
    // Draft continuation and status lines are indented: a line at column 0 (`• reply`, `■ interrupted`) is transcript.
    if (!/^\s/.test(lines[i]!)) return -1;
    below++;
  }
  return -1;
}

function previewLines(pane: string): string[] {
  const lines = split(pane);
  if (parseDialog(pane)) return lines;
  let input = inputLine(lines);
  if (input < 0) return lines;
  // The box's upper rule goes with it.
  while (input > 0 && isRule(lines[input - 1]!)) input--;
  return lines.slice(0, input);
}

/** The input box is on screen, no dialog replaces it and no turn is running: Codex waits for a prompt. */
function atRest(pane: string): boolean {
  const lines = split(pane);
  const last = lastLine(lines);
  if (last < 0 || isFooter(lines[last]!)) return false;
  const input = inputLine(lines);
  return input >= 0 && !lines.slice(Math.max(0, input - BUSY_SPAN), input).some(l => BUSY.test(l));
}

/**
 * The input box's lines on `lines` (the pane, split): from the lowest line at column 0 starting with `›` that only indented or
 * blank lines and the box's rules follow (the transcript's lines start at column 0), down to the status under it, `end` excluded; with no line
 * cap, so a long draft in a narrow pane is still read. Null when no box is on screen: a dialog replaced it (its options start
 * with `›` too), it scrolled out of the capture, or it is drawn in a way this reading does not know.
 */
function inputBox(pane: string, lines: string[]): { box: number; end: number } | null {
  if (parseDialog(pane)) return null;
  const last = lastLine(lines);
  let box = -1;
  for (let i = last; i >= 0; i--) {
    if (/^›(?:\s|$)/.test(lines[i]!)) { box = i; break; }
    if (!isBlank(lines[i]!) && !isRule(lines[i]!) && !/^\s/.test(lines[i]!)) break;
  }
  if (box < 0) return null;
  // Since 0.179 the box ends at its lower rule, the status under it.
  const rule = lines.findIndex((l, i) => i > box && isRule(l));
  if (rule >= 0) return { box, end: rule };
  // The status is the block of lines at the bottom, under a blank line: what Codex shows there (a title it made of the
  // conversation) is not the draft.
  let status = last;
  while (status > box && !isBlank(lines[status]!)) status--;
  return { box, end: status > box ? status : last + 1 };
}

/** A colour or attribute change, as `tmux capture-pane -e` writes it; its parameters, `;` or `:` separated. */
const SGR = /\x1b\[([0-9;:]*)m/g;
/** Attributes that leave intensity alone: italic, underline, blink, reverse, hidden, strike, their resets, overline, the 16 colours. */
const OTHER_SGR = new Set([3, 4, 5, 6, 7, 8, 9, 21, 23, 24, 25, 27, 28, 29, 39, 49, 53, 55, 59]);
const COLOUR_16 = (n: number) => (n >= 30 && n <= 37) || (n >= 40 && n <= 47) || (n >= 90 && n <= 97) || (n >= 100 && n <= 107);
/** A colour component: 0 to 255, written. */
const byte = (x: string) => /^\d{1,3}$/.test(x) && Number(x) <= 255;
/**
 * The sub-parameters after `38:`, `48:` or `58:` form a whole colour: `5:n`, one palette index, or `2:[cs:]r:g:b`, three
 * components after a colour-space slot that may be absent or empty. Anything else, cut short or out of range, is not one.
 */
const colonColour = ([mode, ...rest]: string[]) =>
  mode === '5' ? rest.length === 1 && byte(rest[0]!)
    : mode === '2' && (rest.length === 3 || (rest.length === 4 && /^\d*$/.test(rest[0]!))) && rest.slice(-3).every(byte);
/**
 * Whether text is dim after the SGR `params`, read as a terminal reads them, from `dim` before it (#85, review of 0823aee5): `2`
 * alone turns dim on, `22`, `0` or no parameter turn it off. 38, 48 and 58 take their colour with them (`;5;n`, `;2;r;g;b`,
 * or one `:` separated parameter), whose numbers are never attributes: in `38;2;255;255;255` the `2` means RGB, not dim.
 * Null for anything this reading does not know, a colour cut short or out of range, or an underline style past `4:5`: the
 * box is then not taken for empty.
 */
function sgrDim(params: string, dim: boolean): boolean | null {
  if (params === '') return false;
  const ps = params.split(';');
  for (let i = 0; i < ps.length; i++) {
    const p = ps[i]!;
    if (p.includes(':')) {
      // One parameter with its sub-parameters: a colour (38:5:n, 38:2::r:g:b) or an underline style (4:3); else unknown.
      const [head, ...sub] = p.split(':');
      if (head === '4' && sub.length === 1 && /^[0-5]$/.test(sub[0]!)) continue;
      if (['38', '48', '58'].includes(head!) && colonColour(sub)) continue;
      return null;
    }
    if (!/^\d*$/.test(p)) return null;
    const n = p === '' ? 0 : Number(p);
    if (n === 38 || n === 48 || n === 58) {
      const mode = ps[i + 1]; const take = mode === '5' ? 2 : mode === '2' ? 4 : -1;
      if (take < 0 || i + take >= ps.length || !ps.slice(i + 2, i + 1 + take).every(byte)) return null;
      i += take;
    } else if (n === 0 || n === 22) dim = false;
    else if (n === 2) dim = true;
    else if (n !== 1 && !OTHER_SGR.has(n) && !COLOUR_16(n)) return null;
  }
  return dim;
}
/**
 * Whether the input box is empty, read on a capture with its colours (issue #85, option B): nothing in it, or only the grey
 * placeholder Codex shows in an empty box (« Ask Codex to do anything » and the like), which it draws dim (SGR 2) while a
 * draft or a `[Pasted Content N chars]` is drawn in normal intensity. Ledge types only into an empty box: a draft of the
 * user, a paste, or a text Ledge left there would be sent with its own. False when no box is found, or on any escape this
 * reading does not know: nothing proves the box empty then, and a false « échoué » is better than typing into a draft.
 * Measured on codex-cli 0.173: an empty box is `\x1b[1m›\x1b[0m \x1b[2mAsk Codex to do anything\x1b[0m`, a draft
 * `\x1b[1m›\x1b[0m hello`.
 */
export function boxEmpty(styled: string): boolean {
  const rows = styled.split('\n');
  const lines = split(rows.map(r => r.replace(SGR, '')).join('\n'));
  const at = inputBox(lines.join('\n'), lines);
  if (!at) return false;
  for (let i = at.box; i < at.end; i++) {
    // The `›` itself is the box's mark, not its content.
    const row = i === at.box ? rows[i]!.replace(/^((?:\x1b\[[0-9;:]*m)*)›/, '$1') : rows[i]!;
    let dim: boolean | null = false; let from = 0;
    // Visible text outside dim is a draft; any escape other than SGR, dim or not, is not read: not empty.
    const draft = (t: string) => t.includes('\x1b') || (!dim && t.trim() !== '');
    for (const m of row.matchAll(SGR)) {
      if (draft(row.slice(from, m.index))) return false;
      dim = sgrDim(m[1]!, dim);
      if (dim === null) return false;
      from = m.index + m[0].length;
    }
    if (draft(row.slice(from))) return false;
  }
  return true;
}

/** How much of a typed prompt's start and end, spaces left out, identifies it in the input box (a long one wraps there). */
const DRAFT_EDGE = 40;
const unspaced = (t: string) => t.replace(/\s+/g, '');
/** A long paste Codex folds into a placeholder, with its size in characters. */
const PASTED = /\[Pasted Content \d+ chars\]/;
/** Where a prompt typed on the input line is, read on the pane (issue #85). */
export type DraftState = 'held' | 'gone' | 'unknown';
/**
 * Whether the input box still holds `text`. `held`: its start or its end is in the box. `gone`: the box is on screen without
 * it nor any pasted placeholder, the one proof it left (a running turn or a dialog proves nothing: Codex keeps a draft under
 * both, and an Enter read as a newline leaves the turn running). `unknown`, which confirms nothing: no box can be found (a
 * dialog replaced it, it scrolled out of the capture, or it is drawn in a way this reading does not know), or the box shows a
 * `[Pasted Content N chars]` placeholder, which may be the user's paste as well as Ledge's text: no Enter is pressed on it.
 * The box is found as `inputBox` finds it.
 */
export function draftState(pane: string, text: string): DraftState {
  const lines = split(pane);
  const at = inputBox(pane, lines);
  if (!at) return 'unknown';
  const draft = lines.slice(at.box, at.end).join('\n').replace(/^›/, '');
  const flat = unspaced(draft);
  const whole = unspaced(text);
  const edges = [whole.slice(0, DRAFT_EDGE), whole.slice(-DRAFT_EDGE)].filter(e => e !== '');
  if (edges.some(e => flat.includes(e))) return 'held';
  // A placeholder's size is no proof of whose paste it is (review of bdaa0262): neither pressed again nor taken as gone.
  return PASTED.test(draft) ? 'unknown' : 'gone';
}
/** Issue #85: a loaded Codex reads Enter inside the text's burst and makes it a newline; past these, it is not taken. */
export const SUBMIT_RETRIES = 2;
export const SUBMIT_CHECK_MS = 500;

const digit = (n: number): KeyPlan => [{ text: String(n) }];
/** 1-based number of the first option matching `re`, or null. */
function optionNumber(options: string[], re: RegExp): number | null {
  const i = options.findIndex(o => re.test(o));
  return i < 0 ? null : i + 1;
}

/**
 * Codex reads keys typed in a fast burst as a paste, and an Enter inside a paste is a newline in the draft. tmux types
 * the reply in one burst: Enter goes after a pause. Measured on 0.162: sent right after the text, Enter was a newline.
 */
export const REPLY_ENTER_DELAY_MS = 300;

/** How long Codex may take to show a typed draft behind ConPTY: ~2 s for 2.3 KB (0.166, Windows), more for longer. */
const DRAFT_SHOWN_MS = 10_000;
/** Letters and digits only: Codex on Windows drops some other characters it is typed (·, →, ✓: 0.166). */
const kept = (s: string) => s.replace(/[^\p{L}\p{N}]/gu, '');
/** The input line holds the start of `text`, or Codex folded it into a paste. A text with no letter or digit gives
 *  nothing to look for: the step passes and the pause before Enter is all that is left. */
export function draftShown(text: string): (pane: string) => boolean {
  const head = kept(text).slice(0, 20);
  return pane => {
    if (!head) return true;
    const lines = split(pane);
    const i = inputLine(lines);
    if (i < 0) return false;
    const draft = lines.slice(i).join('').replace(/\s+/g, '').replace(/^›/, '');
    return /\[PastedContent\d+chars\]/.test(draft) || kept(draft).startsWith(head);
  };
}

/** The keys that send a reply. Behind ConPTY (Windows) Codex takes a long text in for seconds, and an Enter that comes
 *  before it has is a newline in the paste: there Enter waits for the draft on screen. */
export function codexReplyPlan(text: string, pending: Pending | undefined, platform: NodeJS.Platform, pane?: string): KeyPlan {
  const flat = flatten(text);
  // The sandbox setup (Windows): a digit only moves the cursor to that row, Enter takes it.
  if (pending?.kind === 'question' && /^[1-9]$/.test(flat) && pane && parseDialog(pane)?.kind === 'sandbox') return [...digit(Number(flat)), { waitMs: REPLY_ENTER_DELAY_MS }, { keys: ['Enter'] }];
  if (pending?.kind === 'question' && /^[1-9]$/.test(flat)) return digit(Number(flat));
  const shown: KeyPlan = platform === 'win32' ? [{ until: draftShown(flat), ms: DRAFT_SHOWN_MS }] : [];
  if (pending) return [{ text: flat }, ...shown, { waitMs: REPLY_ENTER_DELAY_MS }, { keys: ['Enter'] }];
  // At rest the text goes to the input line: typed only into an empty one, it must then leave it (a dialog's free-text
  // answer is checked by the dialog going).
  return [{ empty: boxEmpty }, { text: flat }, ...shown, { waitMs: REPLY_ENTER_DELAY_MS }, { keys: ['Enter'] },
    { submitted: { state: p => draftState(p, flat), retry: ['Enter'], retries: SUBMIT_RETRIES, waitMs: SUBMIT_CHECK_MS } }];
}

// « Always » is the approval's own option, its key at the end of the line: `p` for a command (« … for commands that
// start with `…` »), `a` for files (« … for these files »). The plan question has none (« Yes, clear context and
// implement » is not one).
const ALWAYS = /don['’]t ask again/i;

function alwaysKeys(d: Dialog | null): KeyPlan {
  // An MCP tool's « Always allow »: a digit answers its approval at once.
  const always = d?.kind === 'mcp' ? optionNumber(d.options, /^Always allow\b/) : null;
  if (always) return digit(always);
  const i = d?.kind === 'approval' ? d.raw.findIndex(o => ALWAYS.test(o)) : -1;
  const key = i < 0 ? undefined : d!.raw[i]!.match(/\(([a-z])\)\s*$/)?.[1];
  if (!key) throw new Refusal(NO_ALWAYS, 'not_offered');
  return [{ text: key }];
}

/**
 * Deny with a note. Esc answers « No, and tell Codex what to do differently »: the turn stops and the note is the next
 * prompt, typed once the input box is back. On the plan question Esc only goes back: « No, stay in Plan mode » first.
 */
function noteKeys(d: Dialog | null, note: string): KeyPlan {
  if (d?.kind === 'confirm' || d?.kind === 'trust' || d?.kind === 'update') throw new Refusal(NO_NOTE, 'not_offered');
  // An MCP tool's approval is cancelled with its own option: Esc would interrupt the turn.
  const no = d?.kind === 'plan' ? optionNumber(d.options, /^No\b/) : d?.kind === 'mcp' ? optionNumber(d.options, /^Cancel\b/) : null;
  return [...(no ? digit(no) : [{ keys: ['Escape'] }]), { until: atRest, denied: true }, { text: flatten(note) }, { waitMs: REPLY_ENTER_DELAY_MS }, { keys: ['Enter'] }];
}

export const codexAdapter: Adapter = {
  tool: 'codex',
  formsByMessage: true,
  detectPrompt,
  promptStillVisible,
  previewLines,
  atRest,
  keysFor(decision, pending, pane, note) {
    const d = pane ? parseDialog(pane) : null;
    // An approval, the hooks review, an MCP tool's approval or the folder's trust answers a permission (or a diff); the
    // update offered before the session, a question.
    if (d) assertDialogIs(pending, d.kind === 'approval' || d.kind === 'confirm' || d.kind === 'mcp' || d.kind === 'trust' ? 'permission' : d.kind === 'update' || d.kind === 'sandbox' ? 'question' : d.kind);
    if (decision === 'always') return alwaysKeys(d);
    if (decision === 'deny' && note) return noteKeys(d, note);
    if (decision === 'deny') {
      // Esc on the plan question only goes back; "No, stay in Plan mode" is the answer. An MCP tool's approval is cancelled
      // with its « Cancel », the update skipped.
      const no = d?.kind === 'plan' ? optionNumber(d.options, /^No\b/) : d?.kind === 'mcp' ? optionNumber(d.options, /^Cancel\b/)
        : d?.kind === 'update' ? optionNumber(d.options, /^Skip$/) : null;
      return no ? digit(no) : [{ keys: ['Escape'] }];
    }
    // A digit answers an MCP tool's approval at once; « Allow » runs this one call.
    if (d?.kind === 'mcp') {
      const allow = optionNumber(d.options, /^Allow$/);
      if (!allow) throw new Refusal('no allow option in this dialog, answer in the terminal', 'not_offered');
      return digit(allow);
    }
    // On the folder's trust a digit only moves the cursor: Enter confirms.
    if (d?.kind === 'trust') {
      const trust = optionNumber(d.options, /^Trust\b/);
      if (!trust) throw new Refusal('no trust option in this dialog, answer in the terminal', 'not_offered');
      return [{ text: String(trust) }, { keys: ['Enter'] }];
    }
    // Accepting the update offered before the session goes on without it: installing is chosen among its options.
    if (d?.kind === 'update') return digit(optionNumber(d.options, /^Skip$/) ?? 2);
    if (d?.kind === 'confirm') {
      // A digit only moves the cursor in this list: Enter confirms.
      const trust = optionNumber(d.options, /^Trust all\b|^Yes\b/i);
      if (!trust) throw new Refusal('no trust option in this dialog, answer in the terminal', 'not_offered');
      return [{ text: String(trust) }, { keys: ['Enter'] }];
    }
    if (d?.kind === 'plan' || pending.kind === 'plan') {
      return digit((d && (optionNumber(d.options, /^Yes, implement this plan$/) ?? optionNumber(d.options, /^Yes\b/))) ?? 1);
    }
    // A digit selects a request_user_input option at once.
    if (pending.kind === 'question') return digit(1);
    // "Yes, proceed" runs this one command (or applies this one edit); `p` / `a` would stop asking.
    return [{ text: 'y' }];
  },
  replyPlan: (text, pending, pane) => codexReplyPlan(text, pending, process.platform, pane),
  // Esc interrupts the turn; Ctrl+C clears the draft and a second one quits Codex.
  interruptKeys: () => ['Escape'],
  // Codex 0.162, seen in tmux: Ctrl+U clears a typed draft, then `/exit` and `/quit` both quit it (a draft cleared that
  // way does not stop either from quitting).
  exitText: () => '/exit',
  exitPlan: () => [{ keys: ['C-u'] }, { text: '/exit' }, { waitMs: REPLY_ENTER_DELAY_MS }, { keys: ['Enter'] }]
};
