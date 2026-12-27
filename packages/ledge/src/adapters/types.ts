import { posix } from 'node:path';
import { cutParts, HIDDEN_LINES, type AskQuestion, type Decision, type Pending, type RefusalCode, type TerminalAsk, type Tool } from '@ledge/protocol';

/**
 * Steps sent to the pane in order: literal text, tmux key names, a pause (some TUIs need one before Enter), or
 * `until`, which holds the plan until the bottom of the pane passes the check (a TUI that takes a burst of keys in
 * one read can apply them all to the screen it had): if it never does, the rest is not sent. `denied`: the keys before
 * it already refused (a deny with a note waiting for the input box), so a wait that fails leaves a refusal without its note.
 * `submitted` checks that a prompt typed on the input line left it: read on the pane after `waitMs`, while `state` says it
 * is still `held` there, `retry` is pressed again, up to `retries` times. Still held, or never seen either way (`unknown`), the
 * plan fails as not taken: the text is left where it is, never cleared (it may sit beside the user's own draft).
 * `empty` comes before a prompt typed on the input line: the pane is read with its colours (`Tmux.captureStyled`) and, unless
 * the input box is seen empty, the plan stops as not taken before any key, so nothing is ever added to a draft (#85).
 */
export type SubmitCheck = { state: (pane: string) => 'held' | 'gone' | 'unknown'; retry: string[]; retries: number; waitMs: number };
export type KeyPlan = Array<{ text: string } | { keys: string[] } | { waitMs: number } | { until: (lastLines: string) => boolean; denied?: true; /** How long to wait, when not the daemon's default. */ ms?: number; /** Reads the whole screen, not its last lines; never passing, it is a window not read (UNCHECKED). */ whole?: true } | { submitted: SubmitCheck } | { empty: (styledPane: string) => boolean }>;
/**
 * A shell command an approval dialog shows as such: its lines on screen (trimmed, without the dialog's own `$` or the
 * folder it runs in) and the pane column each one ends at, which tells a line the TUI wrapped from one the command ends.
 */
/**
 * `ungutter`: the lines with a gutter taken off, when every one starts with one (Claude Code 2.1.318 draws `│ ` before
 * each line of the command). The screen alone cannot tell that gutter from a command of an older version that starts
 * with `│`: which reading holds is the harness version's to say (`dialogMismatch`'s `gutter`).
 */
export type ShownCommand = { lines: string[]; ends: number[]; ungutter?: { lines: string[]; ends: number[] } };
/** `command`: the shell command an approval dialog shows as such, when it shows one (to check the request it answers). */
/** `diff`: a permission that is a file change (Codex's edit dialog, #302); it answers like any permission. */
/** `truncated`: the dialog on screen was cut (taller than the pane or shortened by the harness); an edit is only shown
 *  if a hook supplied the full body, a command agy hides lines of is shown as drawn and not approved until its hook gives it whole. */
export type PanePromptMatch = {
  kind: 'permission' | 'diff' | 'question' | 'plan';
  text: string;
  tool?: string;
  options?: string[];
  optionDetails?: string[];
  body?: string;
  command?: ShownCommand;
  truncated?: true;
  /** Line counts from an edit dialog header (`+N -M`), when visible on screen, to verify a hook diff against the pane. */
  editCounts?: { added: number; removed: number };
  /** Per-request offer overrides when this dialog cannot take `always` or a refusal `note`. */
  noAlways?: true;
  noNote?: true;
  /** The dialog offers to allow the request and switch the session to auto mode (Pending `autoMode`). */
  autoMode?: true;
  /** Only the terminal answers it, whole or in part: set by the poller, never by an adapter. */
  terminal?: TerminalAsk;
};

export interface Adapter {
  tool: Tool;
  detectPrompt(pane: string): PanePromptMatch | null;
  promptStillVisible(pane: string): boolean;
  /**
   * Whether a request is on screen before keys are sent, read from the whole capture (DETECT_LINES) rather than its last
   * lines. Optional: without it, `promptStillVisible` on the bottom lines decides. For a harness whose request can sit
   * above its own input box and footer (an agy subagent's).
   */
  promptVisible?(pane: string): boolean;
  /**
   * Whether the input box is on screen, for a text no request waits for: without it the text would go to whatever window
   * is there, where a digit can answer. Optional: without it, the text is typed as is.
   */
  inputShown?(pane: string): boolean;
  /** What to log of a window on screen that asks something the adapter cannot read, never its content; null when there is none. */
  unreadWindow?(pane: string): string | null;
  /**
   * `pane` is the bottom of the terminal right before the keys are sent, when the plan depends on the dialog. `always`
   * picks the dialog's own option that stops asking; `note` (with `deny`) is typed where the agent reads it. Either one
   * missing from the dialog on screen throws, for the client to answer in the terminal (NO_ALWAYS, NO_NOTE). `toAuto`
   * (with `accept`) picks the dialog's own option that allows it and switches the session to auto mode (NO_AUTO_MODE).
   */
  keysFor(decision: Decision, pending: Pending, pane?: string, note?: string, toAuto?: boolean): KeyPlan;
  /** `pending` is what the reply answers, if anything: a question can take an option number. */
  /** `pane` is the bottom of the terminal right before the keys are sent, when a prompt is pending. */
  replyPlan(text: string, pending?: Pending, pane?: string): KeyPlan;
  /** A question can be answered in free text (`replyPlan` with any text); without it, only an option number. */
  freeText?: boolean;
  interruptKeys(): string[];
  /** The slash command that quits the agent CLI. */
  exitText(): string;
  /** Clear the input line, type `exitText()`, submit. No `until`: nothing is verified, the daemon falls back to a kill. */
  exitPlan(): KeyPlan;
  /**
   * The pane lines worth showing in the terminal preview, with the tool's own chrome (input box, status
   * line) removed. Optional: without it the preview is the raw pane. Blank runs and the last-N cut are
   * applied afterwards by buildPreview.
   */
  previewLines?(pane: string): string[];
  /**
   * The agent waits for a new prompt: no turn running and no dialog on screen. Optional: without it the daemon never
   * infers rest from the pane and relies on the hooks alone.
   */
  atRest?(pane: string): boolean;
  /** The conversation's title the tool shows in its chrome (Claude Code: on the input box's top rule), or null before it has one. Optional. */
  paneTitle?(pane: string): string | null;
  /** The permission mode the pane shows, in the hooks' words (Claude Code's mode line), or null where it cannot be read. */
  paneMode?(pane: string): string | null;
  /**
   * After the keys: the prompt that was answered is gone from the pane (the bottom DETECT_LINES), even if another
   * one followed it. Optional: without it, `promptStillVisible` on the last lines decides.
   */
  promptGone?(pane: string, pending: Pending): boolean;
  /**
   * The keys that answer every question of a form (`pending.questions`) as `answers` says, or that decline it (`cancel`).
   * `pane` is the dialog right before the keys, its first question the form's first. Optional: without it a form is answered
   * by its harness alone (OMP).
   */
  answerPlan?(pending: Pending, answers: readonly FormAnswer[], cancel: boolean, pane?: string): KeyPlan;
  /** Its forms are answered by one message typed at the input box, not in a dialog (Codex's asynchronous questions). */
  formsByMessage?: true;
}

export const NOT_OFFERED_ANSWER = 'this answer is not offered for this request, answer in the terminal';

/** One question's answer on a form: the labels of the options picked, and a text of one's own. */
export type FormAnswer = { id: string; selected: string[]; text?: string };

/**
 * A form's answers as the one message that answers it (Codex's questions, answered by the user's next prompt): the answer
 * alone for one question, else « question → answer » for each, in the form's order, on one line (a prompt is typed as one). Each answer is its options
 * picked then its own text. Refused when a question has no answer, or names an option the question does not offer.
 */
export function answersMessage(questions: readonly AskQuestion[], answers: readonly FormAnswer[]): string {
  const said = questions.map(q => {
    const a = answers.find(x => x.id === q.id);
    for (const label of a?.selected ?? []) if (!q.options.some(o => o.label === label)) throw new Refusal(NOT_OFFERED_ANSWER, 'not_offered');
    const text = a?.text ? flatten(a.text) : '';
    const answer = [...(a?.selected ?? []), ...(text ? [text] : [])].join(', ');
    if (!answer) throw new Refusal('every question needs an answer', 'invalid');
    return { q, answer };
  });
  return said.length === 1 ? said[0]!.answer : said.map(({ q, answer }) => `${flatten(q.question)} → ${answer}`).join(' · ');
}

/** A request refused before it was applied, with the code a front reads (the text is what the desktop shows). */
export class Refusal extends Error {
  constructor(message: string, readonly code: RefusalCode) { super(message); this.name = 'Refusal'; }
}

/** `always` asked of a dialog that has no option to stop asking (or no dialog Ledge can read). */
export const NO_ALWAYS = 'no "always" option in this dialog, answer in the terminal';
export const NO_AUTO_MODE = 'no "auto mode" option in this dialog, answer in the terminal';
/** A note asked of a dialog where nothing typed would reach the agent (a trust dialog). */
export const NO_NOTE = 'no place for a note in this dialog, answer in the terminal';
/** The request the user answered is not the one in front of them any more (another dialog, another request): nothing is typed. */
export const STALE = 'the request changed, look again';
/**
 * Throws STALE when the dialog read on screen is of another kind than the request answered (a plan dialog for a
 * permission: « always » would pick its auto mode). A diff is answered in a permission dialog. `shown` null (no dialog
 * read, a pane taller than the capture) keeps each adapter's own fallback.
 */
/** A file change is a permission to answer: the two are one dialog for these checks. */
const dialogKind = (k: PanePromptMatch['kind'] | Pending['kind']) => (k === 'diff' ? 'permission' : k);
export function assertDialogIs(pending: Pending, shown: PanePromptMatch['kind'] | null): void {
  if (shown === null) return;
  if (dialogKind(shown) !== dialogKind(pending.kind)) throw new Refusal(STALE, 'stale');
}
/** The dialog on screen cannot be read whole (taller than the pane, a command cut with `…`): nothing is typed. */
export const UNCHECKED = 'the request on screen cannot be checked, answer in the terminal';
/** The tools whose request text is the shell command the dialog shows (Claude Code and Codex hooks, Cursor Agent). */
const COMMAND_TOOLS: ReadonlySet<string> = new Set(['Bash', 'shell', 'Shell']);
/** Whitespace aside: the pane wraps a long question at its width, mid-word too. */
const compact = (t: string) => t.replace(/\s+/g, '');
/** The question on screen (`shown`) is the one `asked`: the pane wraps a long one and cuts it, so one starting as the other is the same. */
export function sameQuestion(shown: string, asked: string): boolean {
  const screen = compact(shown), want = compact(asked);
  return !want || screen === want || (!!screen && (want.startsWith(screen) || screen.startsWith(want)));
}
/** Columns a dialog may keep clear at the pane's right edge (its border, its padding): a line ending left of them was not wrapped. */
const EDGE = 4;
const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6\u{1f300}-\u{1faff}\u{20000}-\u{3fffd}]/u;
/** The columns `text` takes in a terminal (a wide character two). */
export const columns = (text: string) => [...text].reduce((n, c) => n + (WIDE.test(c) ? 2 : 1), 0);
/** The command a dialog draws over `raw` (its pane lines): each line trimmed, blank ones inside kept. */
export function shownCommand(raw: string[]): ShownCommand {
  const lines = raw.map(l => l.trimEnd());
  while (lines.length && !lines.at(-1)!.trim()) lines.pop();
  while (lines.length && !lines[0]!.trim()) lines.shift();
  return { lines: lines.map(l => l.trim()), ends: lines.map(columns) };
}

/**
 * Null when `asked` is the command drawn, read at the pane's `width`; else why not. Every character counts. A line
 * break where the line leaves room for the next line's first word is one in the command (its indentation aside). One
 * where it does not is the TUI's wrap, at a space, or mid-word when the line reaches the edge; or a newline of the command
 * followed by a long word, which the screen draws the same: read as a newline only when `sure` (another source than the
 * screen, Claude Code's transcript) says the command on screen is `asked`. Else such a command is another one (a newer
 * request whose hook is late may differ only there, and a newline is not a space to the shell). A command the screen cuts
 * with `…`, or drawn over several lines with no width to read them at, is not checked.
 */
function commandMismatch(drawn: ShownCommand, asked: string, width: number | undefined, gutter: boolean | undefined, sure?: () => boolean): string | null {
  // A gutter or the command's own `│`: the version says which, and a version not known is not guessed.
  if (drawn.ungutter && gutter === undefined) return UNCHECKED;
  const { lines, ends } = drawn.ungutter && gutter ? drawn.ungutter : drawn;
  if (!lines.length || lines.at(-1)!.endsWith('…') || (lines.length > 1 && !width)) return UNCHECKED;
  const edge = (width ?? 0) - EDGE;
  const a = asked.trim();
  let at = 0;
  for (let i = 0; i < lines.length; i++) {
    if (!a.startsWith(lines[i]!, at)) return STALE;
    at += lines[i]!.length;
    if (i === lines.length - 1) break;
    if (ends[i]! + 1 + columns(lines[i + 1]!.split(/\s/)[0]!) <= edge) {
      const nl = /^[ \t]*\n[ \t]*/.exec(a.slice(at));
      if (!nl) return STALE;
      at += nl[0].length;
    } else if (a[at] === ' ') at++;
    else {
      const nl = /^[ \t]*\n[ \t]*/.exec(a.slice(at));
      if (nl) { if (!sure?.()) return STALE; at += nl[0].length; }
      else if (ends[i]! < edge) return STALE; // only a line that reaches the edge is cut mid-word
    }
  }
  return at === a.length ? null : STALE;
}

/**
 * Null when the dialog read on screen (`shown`, from the capture right before the keys, the pane `width` columns wide)
 * asks what the request answered asks; else the refusal: STALE when it asks something else (a newer request whose hook
 * is late), UNCHECKED when it cannot be read. Compared where the screen shows what the request says: a request read
 * from the pane, a question (its long text cut on screen, so one starting as the other is the same) and a shell
 * command, which the dialog must show. A plan or a file approval, whose hook text the dialog does not show, need only
 * a dialog of their kind.
 *
 * `gutter`: whether the harness on screen draws a gutter before a command's lines (Claude Code 2.1.318 on), when known.
 * `sure`: whether a source other than the screen says the dialog's command is the request's (Claude Code's open call in its
 * transcript), asked only where the screen cannot tell a newline from the TUI's wrap.
 */
/**
 * Whether Codex's edit dialog (`Edit <path>`, its path joined back from the pane) is for a file of the patch its hook named
 * (`a, b`, as written in the patch: relative ones are under `cwd`). Uncertain (no path, a relative one and no folder) is no.
 */
export function codexEditIs(hookText: string, shownText: string, cwd?: string): boolean {
  if (!shownText.startsWith('Edit ')) return false;
  const shown = shownText.slice(5).trim();
  const paths = hookText.trim() === '' || hookText.trim() === 'patch' ? [] : hookText.split(', ').map(p => p.trim()).filter(Boolean);
  if (!shown || paths.length === 0) return false;
  return paths.some(p => (posix.isAbsolute(p) ? posix.normalize(p) : cwd ? posix.resolve(cwd, p) : null) === posix.normalize(shown));
}

/**
 * A single changed line in an Antigravity CLI pane diff: the line number, two spaces, the marker, two spaces, the
 * content (`   2  +  export …`, an empty one `   5  +`). A context line has five spaces after its number, so its own
 * text starting with `-` or `+` (a Markdown or YAML list) is never taken for a marker.
 */
const PANE_DIFF_LINE = /^\s*\d+ {2}([+-])(?: {2}(.*))?$/;
const rtrimLine = (l: string) => l.replace(/\s+$/, '');
/** Whitespace runs as one space: the terminal draws a tab as spaces, the hook keeps the tab (Go, Makefiles). */
const blanks = (l: string) => l.replace(/\s+/g, ' ').trim();
const diffLineMatches = (paneLine: string, hookLine: string) => {
  // The terminal draws a tab as spaces, so a line with a tab is compared with its blanks collapsed; any other keeps its
  // indentation, which can be all an edit changes.
  const norm = hookLine.includes('\t') ? blanks : (l: string) => l.trimEnd();
  const pane = norm(paneLine), hook = norm(hookLine);
  return pane === hook || (pane.length >= 40 && hook.startsWith(pane));
};

function isSubsequence(needle: readonly string[], haystack: readonly string[]): boolean {
  let j = 0;
  for (const item of needle) {
    while (j < haystack.length && !diffLineMatches(item, haystack[j]!)) j++;
    if (j >= haystack.length) return false;
    j++;
  }
  return true;
}

/**
 * Whether a truncated pane edit dialog (possibly headless when its path scrolled off the top) matches a full hook diff
 * (`Edit <path>` with `- ` / `+ ` lines): path must match when visible, header counts must fit, and every visible
 * added/removed line on screen must appear in order inside the full diff.
 */
export function truncatedEditMatches(
  shown: Pick<PanePromptMatch, 'kind' | 'text' | 'body' | 'truncated' | 'editCounts'>,
  target: { text: string; body?: string; tool?: string }
): boolean {
  if (!shown.truncated || shown.kind !== 'diff' || !target.body || !target.text.startsWith('Edit ')) return false;
  if (shown.text !== 'Edit' && shown.text !== target.text) return false;
  const paneRemoved: string[] = [];
  const paneAdded: string[] = [];
  for (const l of (shown.body ?? '').split('\n')) {
    const m = PANE_DIFF_LINE.exec(l);
    if (!m) continue;
    const text = rtrimLine(m[2] ?? '');
    if (m[1] === '-') paneRemoved.push(text);
    else paneAdded.push(text);
  }
  if (paneRemoved.length + paneAdded.length === 0) return false;
  const hookRemoved: string[] = [];
  const hookAdded: string[] = [];
  for (const l of target.body.split('\n')) {
    if (l.startsWith('- ')) hookRemoved.push(rtrimLine(l.slice(2)));
    else if (l.startsWith('+ ')) hookAdded.push(rtrimLine(l.slice(2)));
  }
  // A `write_file` over an existing file: the dialog shows the old lines as removed, the hook only has the new content.
  // Its removed side cannot be checked; its added side still must match. Only a write_file: an `edit_file` that only
  // inserts has no removed line either, and a dialog removing lines is then not it.
  // The overwrite rule needs the header on screen: a headless dialog could otherwise take a held write of another file.
  const overwrite = target.tool === 'write_file' && shown.text === target.text && hookRemoved.length === 0 && hookAdded.length > 0;
  if (shown.editCounts && (hookAdded.length < shown.editCounts.added || (!overwrite && hookRemoved.length < shown.editCounts.removed))) return false;
  if (overwrite && paneAdded.length === 0) return false; // nothing on screen it could be checked against
  return (overwrite || isSubsequence(paneRemoved, hookRemoved)) && isSubsequence(paneAdded, hookAdded);
}

export const hidesLines = (text: string): boolean => text.split('\n').some(l => HIDDEN_LINES.test(l.trim()));
/** The lines an agy command dialog shows before and after the ones it hides, and how many those are; null unless exactly one such gap. */
function gapOf(shown: string): { before: string[]; hidden: number; after: string[] } | null {
  const lines = shown.split('\n').map(l => l.trim());
  const at = lines.findIndex(l => HIDDEN_LINES.test(l));
  if (at < 0 || lines.slice(at + 1).some(l => HIDDEN_LINES.test(l))) return null;
  return { before: lines.slice(0, at), hidden: Number(HIDDEN_LINES.exec(lines[at]!)![1]), after: lines.slice(at + 1) };
}
/** Whether `full` is the command agy shows as `shown` with lines hidden: the visible ones and the count of the others agree. */
export function hiddenCommandMatches(shown: string, full: string): boolean {
  const gap = gapOf(shown);
  if (!gap) return false;
  const lines = full.split('\n').map(l => l.trim());
  return lines.length === gap.before.length + gap.hidden + gap.after.length
    && gap.before.every((l, i) => l === lines[i]) && gap.after.every((l, i) => l === lines[lines.length - gap.after.length + i]);
}
/** A command an agy `PreToolUse` carried; not `whole` when the hook cut it. */
export type HeldCommand = { text: string; whole: boolean };
/**
 * The whole command behind an agy dialog that hides lines of it: the one command held that fits, undefined when none does or
 * when several could. One the hook cut cannot be shown whole, but it can be the one on screen: its start then counts.
 */
export function heldCommand(shown: string, held: readonly HeldCommand[]): string | undefined {
  const gap = gapOf(shown);
  if (!gap) return undefined;
  const starts = (text: string) => { const lines = text.split('\n').map(l => l.trim()); return gap.before.every((l, i) => i >= lines.length || (i === lines.length - 1 ? l.startsWith(lines[i]!) : l === lines[i])); };
  const fits = held.filter(h => (h.whole ? hiddenCommandMatches(shown, h.text) : starts(h.text)));
  const first = fits[0];
  return first && fits.every(h => h.whole && h.text === first.text) ? first.text : undefined;
}

/** The question of Codex's approval of an MCP tool, naming its server and its tool (`mcp__<server>__<tool>` for its hooks). */
export const MCP_TOOL_ASK = /\bAllow the (\S+) MCP server to run tool "([^"]+)"\?/;
/** Whether a Codex MCP tool's approval on screen, if `text` is one, is for `tool`; undefined when it is not one. */
export function mcpToolAsked(text: string, tool: string | undefined): boolean | undefined {
  const m = text.match(MCP_TOOL_ASK);
  return m ? tool === `mcp__${m[1]}__${m[2]}` : undefined;
}

export function dialogMismatch(shown: PanePromptMatch | null, pending: Pending, width?: number, gutter?: boolean, cwd?: string, sure?: () => boolean): string | null {
  if (!shown) return UNCHECKED;
  if (dialogKind(shown.kind) !== dialogKind(pending.kind)) return STALE;
  // Codex's edit dialog names its file (#302): a patch the hook described is answered only on a dialog for one of its files.
  // Any other dialog (a command, an edit of another file) is not that patch: refused, whatever its kind.
  if (pending.source === 'hook' && pending.tool === 'apply_patch') return codexEditIs(pending.text, shown.text, cwd) ? null : STALE;
  // Codex's approval of an MCP tool answers that tool's request only.
  if (pending.source === 'hook' && mcpToolAsked(shown.text, pending.tool) === false) return STALE;
  if (pending.kind === 'question') return sameQuestion(shown.text, pending.text) ? null : STALE;
  if (pending.source === 'pane') {
    if (shown.truncated && shown.kind === 'diff' && pending.kind === 'diff') return truncatedEditMatches(shown, pending) ? null : STALE;
    // A command agy hides lines of, asked whole as its hook gave it.
    if (shown.truncated && hiddenCommandMatches(shown.text, pending.text)) return null;
    // Two edits of the same file share a header, so a diff is the same request only when its body is the same too.
    const sameBody = pending.kind !== 'diff' || shown.body === undefined || pending.body === undefined || shown.body === pending.body;
    return shown.text === pending.text && sameBody ? null : STALE;
  }
  if (pending.tool !== undefined && COMMAND_TOOLS.has(pending.tool)) return shown.command ? commandMismatch(shown.command, pending.text, width, gutter, sure) : UNCHECKED;
  return null;
}
/**
 * The bottom of a dialog as `promptStillVisible` reads it: the last `n` non-blank lines of the pane. Claude Code in
 * fullscreen keeps the input box's titled top rule (`───── Otto ─`) at the bottom of the pane, under a dialog that a
 * short conversation leaves near the top: the blank rows between them are not the bottom of anything (#31).
 */
export function bottomLines(pane: string, n = 5): string {
  return pane.split('\n').filter(l => l.trim() !== '').slice(-n).join('\n');
}
/** Tmux.sendText rejects newlines: a reply or a note is flattened to one line, Enter is a separate key step. */
export const flatten = (text: string) => text.replace(/\s*[\r\n]+\s*/g, ' ').trim();
