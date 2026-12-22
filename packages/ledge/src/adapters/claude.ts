import type { Pending } from '@ledge/protocol';
import { NOT_OFFERED_ANSWER, NO_ALWAYS, NO_AUTO_MODE, NO_NOTE, Refusal, UNCHECKED, assertDialogIs, bottomLines, flatten, sameQuestion, shownCommand, type Adapter, type FormAnswer, type KeyPlan, type PanePromptMatch, type ShownCommand } from './types.js';

// Claude Code 2.x draws a dialog at the bottom of the pane, without a box:
//
//   ────────────────────────   full-width rule (top)
//    Bash command               title
//    …                          tips / description
//   ╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌   optional dashed rules around the command or diff body
//    mkdir zz-ledge-probe
//   ╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌
//    Do you want to proceed?    question
//    ❯ 1. Yes                   options, the selected one marked ❯, descriptions indented below
//      2. No
//
//    Esc to cancel · Tab to amend                             footer (permission)
//   Enter to select · ↑/↓ to navigate · Esc to cancel         footer (question)
//    ctrl+g to edit in VS Code · ~/.claude/plans/….md         footer (plan approval, ExitPlanMode)
//
// The footer is what makes it a live dialog: the idle input line ("❯ ") and chat that quotes a
// dialog have numbered lines but no footer at the bottom.
//
// AskUserQuestion with several questions shows one tab per question (each with the question footer; an answered
// option is marked ✔), then a review that has no footer at all, its two options last on the pane:
//
//   ←  ☒ Color  ☒ Size  ✔ Submit  →
//   Review your answers
//    ● Color?
//      → Red
//   Ready to submit your answers?
//   ❯ 1. Submit answers
//     2. Cancel
//
// A question whose options carry a preview (2.1.310) draws it in a box right of the options, notes under it, and
// « Chat about this » without a number under a full-width rule. Its digits only move the cursor:
//
//    ☐ Verrou
//   Quel verrou utiliser ?
//   ❯ 1. Mutex                        ┌──────────────────────────┐
//     2. RWLock                       │ let guard = mutex.lock(); │
//     3. Aucun                        └──────────────────────────┘
//                                     Notes: press n to add notes
//   ────────────────────────
//     Chat about this
//   Enter to select · ↑/↓ to navigate · n to add notes · Esc to cancel
//
// 2.1.353 writes its footers in lowercase, « esc to cancel » last, and titles a question « Ask · <header> » (several
// questions: « Ask  Taille ✔   Extras   Submit », the tabs). A question that takes several answers draws checkboxes and,
// under its options, an unnumbered « Submit » (or « Next » before another question); its review lists the answers:
//
//    Ask · Langues                                         Ask  Taille ✔   Extras ✔   Submit
//    Quelles langues ?                                     Taille:  M
//    ❯ 1. [✔] Français                                     Extras:  Sucre
//      2. [ ] Anglais                                      ❯ 1. Submit answers
//      3. [ ] Type something else                            2. Cancel
//         Submit                                           ↑/↓ to navigate · ←/→ to switch · enter to select · esc to cancel
//    ↑/↓ to navigate · space to toggle · esc to cancel
//
//    tab to amend · ctrl+x r to report unwanted prompt · esc to cancel     footer (permission)
//    ctrl+g to edit in Vim · ~/.claude/plans/….md · esc to cancel         footer (plan approval)
//
// A pane too short for every option shows a window of them (2.1.353): « ↑ » marks the top one when some are above it,
// « ↓ » the bottom one when some are below, and « +N more options » counts those not shown. A digit still picks any:
//
//    Ask · Option                                      Ask · Option
//    Quelle option ?                                   Quelle option ?
//    ❯ 1. Alpha                                        ↑ 3. Gamma
//      2. Beta                                           4. Delta
//    ↓ 3. Gamma                                        ❯ 5. Type something else
//    +2 more options                                   +2 more options
/** The cursor that marks the input line and the selected option: ❯, and on Windows > (its console lacks the glyph:
 *  Claude Code 2.1.302 behind ConPTY draws `>` and a no-break space, which `\s` takes). Only there: on Linux a '> ' line
 *  is ordinary output (a diff, a quote) and must not pass for the cursor. */
const WIN = process.platform === 'win32';
const CUR = WIN ? '[❯>]' : '❯';
const CURSOR = new RegExp(`^${CUR}\\s*`);
const OPTION = new RegExp(`^\\s*(?:[${WIN ? '❯>' : '❯'}↑↓]\\s*)?(\\d+)\\.\\s+(\\S.*?)\\s*$`);
/** Under a window of options, how many are not shown; inline, the lines scrolled off may be counted before them. */
const MORE = /^\s*(?:[↑↓] \d+ more lines? · )?\+(\d+) more options?$/;
/** The top option of a window that has options above it. */
const SCROLLED_TOP = /^\s*↑\s*\d+\.\s/;
const FOOTER = /^\s*(?:(?:Enter to select\b.*)?Esc to cancel\b|ctrl\+g to edit\b)|\s·\s+esc to cancel$/i;
/** A footer that only a question has: choosing, ticking, typing in its free-text row, moving between its tabs. */
const QUESTION_FOOTER = /\b(?:enter to select|space to toggle|enter to submit)\b|←\/→ to switch/i;
/** 2.1.353's title of a question: « Ask · <header> », or the tabs of several questions after « Ask ». */
const ASK_TITLE = /^\s*Ask(?: · |\s{2,})\S/;
/** The tabs of several questions end with « Submit », the review's own. */
const ASK_TABS = /^\s*Ask\s{2,}.*\sSubmit$/;
/** A checkbox before the label of an option that can be ticked with others (2.1.353). */
const CHECKBOX = /^\[[^\]]\]\s+/;
/** The unnumbered row that sends the ticked options, or goes to the next question. */
const NAV_ROW = new RegExp(`^\\s*(?:${CUR}\\s*)?(?:Submit|Next)$`);
/** What the review of several questions asks, as 2.1.296 wrote it above its options (2.1.353 lists the answers instead). */
const REVIEW_TEXT = 'Ready to submit your answers?';
const PLAN_FOOTER = /^\s*ctrl\+g to edit\b/;
const PREVIEW_FOOTER = /\bn to add notes\b/;
const CHAT_LINE = new RegExp(`^\\s*(?:${CUR}\\s*)?Chat about this$`);
/** Where the preview box starts on a line: two spaces at least, then its left edge. */
const PREVIEW_EDGE = /\s{2,}[┌│└]/;
const GUTTER = /^│\s*/;
const REVIEW_QUESTION = /^\s*Ready to submit your answers\?$/;
const RULE = /^─{10,}$/;
const DASHED = /^╌{10,}$/;
/** The input box's top rule, titled once the conversation has a title: `───── add-readme-file ─`. */
const INPUT_TOP = /^─{10,}(?: \S.* ─+)?$/;
/** The footer may have at most this many non-blank lines below it. */
const FOOTER_SLACK = 2;
// No span limit inside the dialog: the poller's capture (DETECT_LINES) bounds the search, and a
// dialog taller than that capture has no top rule in it, so it is not detected.

const isBlank = (l: string) => l.trim() === '';
const isRule = (l: string) => RULE.test(l.trim()) || DASHED.test(l.trim());

/** Index of the dialog footer near the bottom of `lines`, or -1. */
function footerIndex(lines: string[]): number {
  let nonBlank = 0;
  for (let i = lines.length - 1; i >= 0 && nonBlank <= FOOTER_SLACK; i--) {
    if (isBlank(lines[i]!)) continue;
    if (FOOTER.test(lines[i]!)) return i;
    nonBlank++;
  }
  return -1;
}

/**
 * The end of the multi-question review (the line after its last option), or -1: options 1 and 2 are the last lines
 * on the pane (an input rule or two aside), right under the review's question.
 */
function reviewEnd(lines: string[]): number {
  // Fullscreen keeps the input box's top rule (`───── Otto ─`) at the bottom of the pane, under the review (#31).
  let last = lines.length - 1;
  for (let rules = 0; last >= 0; last--) {
    if (isBlank(lines[last]!)) continue;
    if (rules < FOOTER_SLACK && INPUT_TOP.test(lines[last]!.trim())) { rules++; continue; }
    break;
  }
  if (last < 1 || lines[last]!.match(OPTION)?.[1] !== '2' || lines[last - 1]!.match(OPTION)?.[1] !== '1') return -1;
  let q = last - 2;
  while (q >= 0 && isBlank(lines[q]!)) q--;
  return q >= 0 && REVIEW_QUESTION.test(lines[q]!) ? last + 1 : -1;
}

/** Where a live dialog ends: its footer, or the end of the review; -1 when none is on screen. */
function dialogEnd(lines: string[]): number {
  const footer = footerIndex(lines);
  return footer >= 0 ? footer : reviewEnd(lines);
}

/** The column the preview box starts at, left of it the options; or -1. */
function previewColumn(lines: string[], from: number, footer: number): number {
  let col = -1;
  for (let i = from; i < footer; i++) {
    const m = PREVIEW_EDGE.exec(lines[i]!);
    const at = m ? m.index + m[0].length - 1 : -1;
    if (m && m.index > 0 && (col < 0 || at < col)) col = at;
  }
  return col;
}

/**
 * Options 1..n between `from` (option 1) and the footer; any other non-blank line is a description (joined) or a rule.
 * Past a full-width rule only numbered rows count: the preview's « Chat about this » has no number. `cut`: the column the
 * preview box starts at, nothing right of it is the options'.
 */
function optionsBetween(lines: string[], from: number, footer: number, cut = -1, start = 1): { options: string[]; details: string[]; hidden: number } {
  const options: string[] = [];
  const details: string[] = [];
  let ruled = false; let hidden = 0;
  for (let i = from; i < footer; i++) {
    const line = cut < 0 ? lines[i]! : lines[i]!.slice(0, cut).replace(/\s+$/, '');
    if (RULE.test(line.trim())) { ruled = true; continue; }
    if (NAV_ROW.test(line)) continue;
    const more = line.match(MORE);
    if (more) { hidden = Number(more[1]); continue; }
    const m = line.match(OPTION);
    if (m && Number(m[1]) === start + options.length) { options.push(m[2]!.replace(/\s+✔$/, '').replace(CHECKBOX, '')); details.push(''); }
    else if (options.length && !ruled && !isBlank(line) && !isRule(line)) details[options.length - 1] = `${details[options.length - 1]} ${line.trim()}`.trim();
  }
  // A description that only repeats its label says nothing.
  return { options, details: details.map((d, i) => (d === options[i] ? '' : d)), hidden };
}

/**
 * `preview`: a question with a preview box, whose digits only move the cursor. `options` are the ones shown: in a window
 * of them (a short pane), the first is option `offset + 1`, and `total` counts the hidden ones too.
 */
type Dialog = { kind: 'permission' | 'question' | 'plan'; title: string[]; question: string; options: string[]; details: string[]; preview: boolean; offset: number; total: number };

function parseDialog(pane: string): Dialog | null {
  const lines = pane.split('\n').map(l => l.replace(/\s+$/, ''));
  const footer = dialogEnd(lines);
  if (footer < 0) return null;

  let first = -1;
  for (let i = footer - 1; i >= 0; i--) {
    const m = lines[i]!.match(OPTION);
    if (m && m[1] === '1') { first = i; break; }
    // A window scrolled past option 1 starts at its « ↑ » row.
    if (m && SCROLLED_TOP.test(lines[i]!)) { first = i; break; }
  }
  if (first < 0) return null;
  const start = Number(lines[first]!.match(OPTION)![1]);
  const preview = PREVIEW_FOOTER.test(lines[footer] ?? '');
  const { options, details, hidden } = optionsBetween(lines, first, footer, preview ? previewColumn(lines, first, footer) : -1, start);

  // The question is the block of text right above option 1 (wrapped lines joined). 2.1.304 draws some behind a `│ `
  // gutter, which is not part of it. Older versions cut a long question to three lines; 2.1.353 draws it whole behind the
  // gutter, every line of which is the question's: cut to three, it would not start as the request does.
  let q = first - 1;
  while (q >= 0 && isBlank(lines[q]!)) q--;
  const questionLines: string[] = [];
  const guttered = q >= 0 && GUTTER.test(lines[q]!.trim());
  while (q >= 0 && !isBlank(lines[q]!) && !isRule(lines[q]!) && (guttered ? GUTTER.test(lines[q]!.trim()) : questionLines.length < 3)) questionLines.unshift(lines[q--]!.trim().replace(GUTTER, ''));
  if (questionLines.length === 0) return null;

  let top = q;
  while (top >= 0 && !RULE.test(lines[top]!.trim())) top--;
  if (top < 0) return null;

  const title = lines.slice(top + 1, q + 1);
  // 2.1.353's review has no question of its own: it is named as 2.1.296 named it.
  const review = options.length === 2 && options[0] === 'Submit answers' && options[1] === 'Cancel' && title.some(l => ASK_TABS.test(l));
  return {
    kind: QUESTION_FOOTER.test(lines[footer] ?? '') || REVIEW_QUESTION.test(questionLines.join(' ')) || title.some(l => ASK_TITLE.test(l))
      ? 'question' : PLAN_FOOTER.test(lines[footer] ?? '') ? 'plan' : 'permission',
    title,
    question: review ? REVIEW_TEXT : questionLines.join(' '),
    options,
    details,
    preview,
    offset: start - 1,
    total: options.length + hidden
  };
}

/** The pane lines between the dialog's dashed rules (a command, a diff), or none. */
function dashed(header: string[]): string[] {
  const d1 = header.findIndex(l => DASHED.test(l.trim()));
  const d2 = d1 < 0 ? -1 : header.findIndex((l, i) => i > d1 && DASHED.test(l.trim()));
  return d2 > d1 + 1 ? header.slice(d1 + 1, d2) : [];
}
/** The lines between the dialog's dashed rules, trimmed, or ''. */
const dashedBody = (header: string[]) => dashed(header).map(l => l.trim()).filter(Boolean).join('\n');

/** A permission's subject: the dashed-rule body (the command), or the title and the line after it. */
function permissionText(header: string[], question: string): string {
  const nonBlank = header.filter(l => !isBlank(l));
  const titleAndNext = nonBlank.slice(0, 2).filter(l => !DASHED.test(l.trim())).map(l => l.trim()).join(' ');
  // File dialogs ("Create file", "Edit file") put the diff between the dashed rules: name the file instead.
  if (/\bfile$/i.test(nonBlank[0]?.trim() ?? '')) return titleAndNext || question;
  return dashedBody(header) || titleAndNext || question;
}

/** The first Claude Code that draws a gutter before a Bash command's lines (seen in 2.1.318; 2.1.316's capture has none). */
const GUTTER_SINCE = [2, 1, 318] as const;
/** Whether Claude Code `version` draws that gutter; undefined when the version is not known. */
export function claudeGutter(version: string | undefined): boolean | undefined {
  const m = version ? /^(\d+)\.(\d+)\.(\d+)/.exec(version) : null;
  if (!m) return undefined;
  const v = [Number(m[1]), Number(m[2]), Number(m[3])];
  const at = v.findIndex((n, i) => n !== GUTTER_SINCE[i]);
  return at < 0 || v[at]! > GUTTER_SINCE[at]!;
}
const GUTTER_COLUMN = /^(\s*)│(?: |$)/;
/** The command a « Bash command » dialog shows between its dashed rules, or undefined. */
function bashCommand(header: string[]): ShownCommand | undefined {
  if (!/^Bash command$/i.test(header.find(l => !isBlank(l))?.trim() ?? '')) return undefined;
  const body = dashed(header);
  const command = shownCommand(body);
  if (!command.lines.length) return undefined;
  // Every line behind `│ ` may be 2.1.318's gutter, a wrapped line and one after a newline alike:
  //
  //   ╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌
  //    │ touch zzprobe; echo a1 b2 c3 d4 e5 f6 g7 h8 i9 j10
  //    │ k11 l12
  //   ╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌
  //
  // or a command of an older version that starts with `│` (a valid shell name): both readings are kept, the version
  // chooses. Blanked rather than cut, each line keeps its columns, where it ends telling a wrap from a newline.
  const guttered = body.every(l => isBlank(l) || GUTTER_COLUMN.test(l));
  if (!guttered) return command;
  const ungutter = shownCommand(body.map(l => l.replace(GUTTER_COLUMN, m => ' '.repeat(m.length))));
  return { ...command, ungutter: { lines: ungutter.lines, ends: ungutter.ends } };
}

// The workspace trust dialog, shown before anything else in a folder Claude Code has not seen. Its options carry no
// number, only the ❯ cursor, and its footer is its own:
//
//   ────────────────────────
//    Accessing workspace:
//    /home/dev/demo
//    Quick safety check: … one you trust? …
//    ❯ No, exit
//      Yes, I trust this folder
//    Enter to confirm · Esc to cancel
// 2.1.353 titles it « Trust this folder? », the path on the next line, and writes its footer in lowercase.
const TRUST_FOOTER = /^\s*Enter to confirm\b.*Esc to cancel\b/i;
const TRUST_TITLE = /^\s*(?:Accessing workspace:|Trust this folder\?)\s*$/;
const TRUST_OPTION = /\btrust this folder\b/i;

type Trust = { path: string; options: string[]; selected: number; trust: number };

function parseTrust(pane: string): Trust | null {
  const lines = pane.split('\n').map(l => l.replace(/\s+$/, ''));
  let footer = lines.length - 1;
  while (footer >= 0 && isBlank(lines[footer]!)) footer--;
  if (footer < 0 || !TRUST_FOOTER.test(lines[footer]!)) return null;
  // The options are the block right above the footer.
  let o = footer - 1;
  while (o >= 0 && isBlank(lines[o]!)) o--;
  const block: string[] = [];
  while (o >= 0 && !isBlank(lines[o]!)) block.unshift(lines[o--]!);
  const options = block.map(l => l.trim().replace(CURSOR, ''));
  const trust = options.findIndex(l => TRUST_OPTION.test(l));
  const selected = block.findIndex(l => CURSOR.test(l.trim()));
  if (trust < 0 || selected < 0) return null;
  const at = lines.findIndex(l => TRUST_TITLE.test(l));
  const path = at < 0 ? '' : lines.slice(at + 1, footer).find(l => !isBlank(l))?.trim() ?? '';
  return { path, options, selected, trust };
}

function detectPrompt(pane: string): PanePromptMatch | null {
  const t = parseTrust(pane);
  if (t) return { kind: 'permission', text: `Trust this folder? ${t.path}`.trim(), options: t.options };
  const d = parseDialog(pane);
  if (!d) return null;
  // Only a question's lines under an option are its description; elsewhere they wrap a long option.
  // Options read in a window scrolled past option 1 would be numbered wrong: the request is then told without them.
  if (d.kind === 'question') return { kind: 'question', text: d.question, ...(d.offset ? {} : { options: d.options, ...(d.details.some(Boolean) ? { optionDetails: d.details } : {}) }) };
  if (d.kind === 'plan') return { kind: 'plan', text: d.question, options: d.options };
  const command = bashCommand(d.title);
  const autoMode = autoRows(d.options).length === 1;
  return { kind: 'permission', text: permissionText(d.title, d.question), options: d.options, ...(command ? { command } : {}), ...(autoMode ? { autoMode } : {}) };
}

/** Works on the server's short capture: the bottom of a dialog is its last options and the footer. */
function promptStillVisible(lastLines: string): boolean {
  const lines = lastLines.split('\n').map(l => l.replace(/\s+$/, ''));
  if (lines.some(l => TRUST_FOOTER.test(l)) && lines.some(l => TRUST_OPTION.test(l))) return true;
  const footer = dialogEnd(lines);
  // Under a preview's options come the box's bottom, the notes, a rule and « Chat about this »: the row stands for them.
  const above = lines.slice(0, footer);
  // Under the last option shown in a window, its description can push it out of the capture: « +N more options » stays.
  return footer > 0 && (above.some(l => OPTION.test(l) || MORE.test(l)) || (PREVIEW_FOOTER.test(lines[footer]!) && above.some(l => CHAT_LINE.test(l))));
}

const squash = (t: string) => t.replace(/\s+/g, ' ').trim();

/**
 * After keys were sent: the prompt that was answered is no longer the one on screen. A question that gives way to the
 * next one (several questions, then their review) was answered. The pane cuts a long question to three lines, so a
 * question that starts the same is the same one. An approval's hook text is not what the pane shows: any dialog left
 * at the bottom means it was not taken.
 */
function promptGone(pane: string, pending: Pending): boolean {
  if (pending.kind !== 'question' || !squash(pending.text)) return !promptStillVisible(bottomLines(pane));
  const m = detectPrompt(pane);
  if (!m || m.kind !== 'question') return true;
  const shown = squash(m.text); const asked = squash(pending.text);
  return !(shown === asked || asked.startsWith(shown) || shown.startsWith(asked));
}

// The idle input box at the bottom of the pane (2.1+ fullscreen and inline alike):
//
//   ────────────────────────   rule
//   ❯ draft text               input, one line or more
//   ────────────────────────   rule
//     ⏵⏵ auto mode on · …      status, a line or two
//
// It is chrome, not conversation: the preview drops it from its top rule down.
/** Lines below the input box's bottom rule that can still be status, not conversation. */
const STATUS_SLACK = 3;
/** The tallest draft the input box can hold before it is no longer recognised as one. */
const INPUT_MAX = 12;
const isInputRule = (l: string) => /^─{10,}$/.test(l.trim());
const isInputTop = (l: string) => INPUT_TOP.test(l.trim());

/** The input box's top and bottom rules, or null when the bottom of the pane is not the input box. */
function inputBox(lines: string[]): { top: number; bottom: number } | null {
  let end = lines.length;
  while (end > 0 && isBlank(lines[end - 1]!)) end--;
  // The bottom rule: the lowest rule with at most STATUS_SLACK non-blank lines under it.
  let bottom = -1; let below = 0;
  for (let i = end - 1; i >= 0 && below <= STATUS_SLACK; i--) {
    if (isInputRule(lines[i]!)) { bottom = i; break; }
    if (!isBlank(lines[i]!)) below++;
  }
  if (bottom < 0) return null;
  // The top rule: the nearest rule above, with the ❯ input line right under it.
  for (let top = bottom - 1; top >= 0 && bottom - top <= INPUT_MAX + 1; top--) {
    if (!isInputTop(lines[top]!)) continue;
    return CURSOR.test(lines[top + 1]!.trimStart()) ? { top, bottom } : null;
  }
  return null;
}

/** Drops what a pane captured with its styles (`capture-pane -e`) draws faint (SGR 2), then every escape sequence. Line ends
 *  always stay: a faint run may end on the next line (Claude Code 2.1.332 closes its « Try … » suggestion there). */
export function withoutFaint(styled: string): string {
  let out = '', faint = false;
  const re = /\x1b\[([0-9;:]*)m|\x1b\[[0-9;:?]*[A-Za-z]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b./g;
  let at = 0, m: RegExpExecArray | null;
  const keep = (text: string) => { out += faint ? text.replace(/[^\n]/g, '') : text; };
  while ((m = re.exec(styled))) {
    keep(styled.slice(at, m.index));
    at = re.lastIndex;
    if (m[1] === undefined) continue;
    for (const p of (m[1] === '' ? ['0'] : m[1].split(/[;:]/))) {
      if (p === '2') faint = true;
      else if (p === '0' || p === '' || p === '22') faint = false;
    }
  }
  keep(styled.slice(at));
  return out;
}

/**
 * What is typed in Claude Code's input box, from a pane captured with its styles: '' when nothing is (its faint « Try … »
 * suggestion is no draft, Claude Code 2.1.332), null when the bottom of the pane is not the input box (a dialog, a panel).
 */
export function claudeDraft(styled: string): string | null {
  const lines = withoutFaint(styled).split('\n').map(l => l.replace(/\s+$/, ''));
  const box = inputBox(lines);
  if (!box) return null;
  return lines.slice(box.top + 1, box.bottom).map(l => l.trim()).join(' ').replace(CURSOR, '').trim();
}

const TITLE_RULE = /^─{10,} (\S.*?) ─+$/;
/** `───── add-readme-file ─`: the title Claude Code writes on the input box's top rule once the conversation has one. */
// The mode line under the input box, one per mode, 2.1.353 (Shift+Tab cycles them in this order):
//
//   ⏸ manual mode on · ← for agents
//   ⏵⏵ accept edits on (shift+tab to cycle) · ← for agents
//   ⏸ plan mode on (shift+tab to cycle)
//   ⏵⏵ auto mode on (shift+tab to cycle)
const MODE_LINE = /^\s*(?:⏸|⏵⏵?)\s+(manual mode|accept edits|plan mode|auto mode|bypass permissions) on\b/;
const MODE_WORDS: Record<string, string> = { 'manual mode': 'default', 'accept edits': 'acceptEdits', 'plan mode': 'plan', 'auto mode': 'auto', 'bypass permissions': 'bypassPermissions' };

/** The mode the line under the input box shows, in the hooks' words; null without an input box (a dialog over it) or a mode line. */
function paneMode(pane: string): string | null {
  const lines = pane.split('\n').map(l => l.replace(/\s+$/, ''));
  const box = inputBox(lines);
  if (!box) return null;
  for (const l of lines.slice(box.bottom + 1)) { const m = MODE_LINE.exec(l); if (m) return MODE_WORDS[m[1]!] ?? null; }
  return null;
}

function paneTitle(pane: string): string | null {
  const lines = pane.split('\n').map(l => l.replace(/\s+$/, ''));
  const box = inputBox(lines);
  const m = box ? TITLE_RULE.exec(lines[box.top]!.trim()) : null;
  return m ? m[1]! : null;
}

function previewLines(pane: string): string[] {
  const lines = pane.split('\n').map(l => l.replace(/\s+$/, ''));
  const box = inputBox(lines);
  return box ? lines.slice(0, box.top) : lines;
}

// A running turn puts "esc to interrupt" in the status line under the input box; at rest it is gone:
//
//   ⏸ plan mode on (shift+tab to cycle) · esc to interrupt · ← 2 agents     working
//   ⏸ manual mode on · ? for shortcuts · ← 2 agents                         at rest
const BUSY = /\besc to interrupt\b/;

// 2.1.316 dropped "esc to interrupt": the turn's spinner, the last unindented line above the input box, is the sign.
// Its word ends with "…"; the line that ends a turn has none (tips and tool output under it are indented):
//
//   ✶ Newspapering… (20s · ↓ 1.2k tokens)     working
//   ✽ Waddling…                               working, its first second
//   ✻ Sautéed for 25s · done 10:10 AM         at rest
const SPINNER = new RegExp(`^[^\\s❯${WIN ? '>' : ''}●⎿│─]\\s\\S+…(?: \\(|$)`);

function spinning(lines: string[], top: number): boolean {
  for (let i = top - 1; i >= 0; i--) if (/^\S/.test(lines[i]!)) return SPINNER.test(lines[i]!);
  return false;
}

/** The input box is on screen, no dialog replaces it and no turn is running: Claude waits for a prompt. */
function atRest(pane: string): boolean {
  const lines = pane.split('\n').map(l => l.replace(/\s+$/, ''));
  if (dialogEnd(lines) >= 0 || parseTrust(pane)) return false;
  const box = inputBox(lines);
  return !!box && !lines.slice(box.bottom + 1).some(l => BUSY.test(l)) && !spinning(lines, box.top);
}

// In 2.x a digit selects its option at once: no Enter (an Enter would land on whatever comes next).
const digit = (n: number): KeyPlan => [{ text: String(n) }];

/** The cursor ❯ is on option `n` (1-based). */
const focused = (n: number) => { const row = new RegExp(`^\\s*${CUR}\\s*${n}\\.\\s`, 'm'); return (p: string) => row.test(p); };

/**
 * Option `n` of the dialog on screen. A question with a preview only moves the cursor on a digit: Enter selects, once the
 * cursor is on the option (Claude Code 2.1.310, seen in tmux).
 */
function pick(n: number, d: Dialog | null): KeyPlan {
  if (!d?.preview) return digit(n);
  if (n > d.options.length) throw new Refusal(`no option ${n} in this dialog, answer in the terminal`, 'not_offered');
  return [...digit(n), { until: focused(n) }, { keys: ['Enter'] }];
}

// Any digit is a selection: hook options omit the dialog's own "Type something." / "Chat about this".
function optionNumber(text: string, pending: Pending | undefined): number | null {
  return pending?.kind === 'question' && /^[1-9]$/.test(text) ? Number(text) : null;
}

// A question's own free-text row: its digit puts the cursor in it without answering (the footer gains "ctrl+g to
// edit"), what is typed then replaces "Type something." and Enter sends it.
//
//   ❯ 3. Type something.        →        ❯ 3. Vert pomme
// 2.1.353 calls it « Type something else ».
const FREE_ROW = /^Type something(?: else)?\.?$/;
// A question with a preview has no such row: « Chat about this », under the last option, declines it and gives the input
// box back while Claude answers. Typed then, the text is queued and goes after that turn (2.1.310, seen in tmux).
const CHAT_FOCUSED = new RegExp(`^\\s*${CUR}\\s*Chat about this\\s*$`, 'm');
const NO_FREE_ROW = 'no free-text row in this dialog, answer in the terminal';

// Ctrl+U empties the field the cursor is in before a text goes in: a row's text, or the input's draft typed in the
// terminal (Claude Code 2.1.302, seen in tmux: « Tell Claude what to change » and the main prompt; Ctrl+Y pastes a draft
// cleared this way back). A tmux key name, sent as a key, never as text.
const CLEAR: KeyPlan = [{ keys: ['C-u'] }];

/**
 * Claude Code reads keys typed in a fast burst as a paste, and an Enter in the same burst is a newline in the draft: the
 * text stays in the input, unsent (#76). tmux types the text in one burst: Enter goes after a pause. Seen on 2.1.306:
 * text and Enter in one burst left « [Pasted text #2 +1 lines] », or the raw text over two lines, in the input.
 */
export const REPLY_ENTER_DELAY_MS = 300;
/** The text, then Enter once the burst is over. */
const send = (text: string): KeyPlan => [{ text }, { waitMs: REPLY_ENTER_DELAY_MS }, { keys: ['Enter'] }];

/** The input box no longer holds `text`, raw or pasted: Enter sent it. A pane without the box tells nothing against it. */
function sentFrom(text: string): (pane: string) => boolean {
  const head = text.replace(/\s+/g, '').slice(0, 40);
  return pane => {
    const lines = pane.split('\n').map(l => l.replace(/\s+$/, ''));
    const box = inputBox(lines);
    if (!box) return true;
    const draft = lines.slice(box.top + 1, box.bottom).join('').replace(/\s+/g, '').replace(CURSOR, '');
    return !draft.includes('[Pastedtext#') && !(head && draft.startsWith(head));
  };
}
/** Typed into the main input and sent; a draft still there after Enter is a text the terminal did not take. `denied`:
 *  a refusal already went before it (a deny's note). */
const submit = (text: string, denied?: true): KeyPlan => [...send(text), { until: sentFrom(text), ...(denied ? { denied } : {}) }];

/** Option `n` (1-based) is a row that takes text: its digit selects it, the row cleared and the text typed once it is, then Enter. */
function rowPlan(n: number, text: string): KeyPlan {
  return [...digit(n), { until: focused(n) }, ...CLEAR, ...send(text)];
}

/** No dialog left, the input box back. */
function inputBack(pane: string): boolean {
  const lines = pane.split('\n').map(l => l.replace(/\s+$/, ''));
  return dialogEnd(lines) < 0 && !!inputBox(lines);
}

/** Free text on a question with a preview: the cursor to « Chat about this » (Down from the last option), Enter, the text. */
function chatPlan(last: number, text: string): KeyPlan {
  return [...digit(last), { until: focused(last) }, { keys: ['Down'] }, { until: p => CHAT_FOCUSED.test(p) }, { keys: ['Enter'] }, { until: inputBack }, ...CLEAR, ...submit(text)];
}

function freeTextPlan(text: string, pane: string | undefined, pending: Pending | undefined): KeyPlan {
  const d = pane ? parseDialog(pane) : null;
  if (d?.kind === 'question' && d.preview && d.options.length) return chatPlan(d.options.length, text);
  const i = d?.kind === 'question' ? d.options.findIndex(o => FREE_ROW.test(o)) : -1;
  if (i >= 0) return rowPlan(d!.offset + i + 1, text);
  // Hidden under a window of options, the free-text row is the last one, after the options the request offers.
  if (d?.kind === 'question' && d.total > d.offset + d.options.length && d.total === (pending?.options?.length ?? -1) + 1) return rowPlan(d.total, text);
  throw new Refusal(NO_FREE_ROW, 'free_text');
}

/** Accepting a plan keeps the permission mode as it was: never the option that turns on auto mode or auto edits. */
const PLAN_ACCEPT = /\bmanually approve\b/i;

// « Always », read on the dialog (a wrapped option's lines below it count, "… for this session" among them):
//
//   2. Yes, and always allow access to /home/user/project from this project        Bash
//   2. Yes, and switch to accept edits (auto-approve file edits …) for this session  Write / Edit
//   1. Yes, and use auto mode                                                       plan (2.1; "auto-accept edits" before)
//
// Auto mode answers every later prompt by itself: on a permission it is more than "don't ask again for this". On a plan,
// 2.0.x lists « Yes, clear context and auto-accept edits » before « Yes, auto-accept edits »: clearing the context
// would wipe the conversation, never part of « always ».
//   2. Yes, allow reading from /tmp from this project                              Bash (2.1.318, a command that reads)
const ALWAYS = /don't ask again|always allow|\ballow\b.*\bfrom this project\b|accept edits|for this session/i;
const AUTO_MODE = /auto mode/i;
// The option that allows the request and switches the session to auto mode, by its own opening words: « auto mode » further
// on is not it (a folder named so, in « always allow access to /home/dev/auto mode from this project »).
const AUTO_ROW = /^Yes,\s+and\s+switch\s+to\s+auto\s+mode\b/i;
/** The indexes of the options that switch to auto mode: one, or none read (several cannot be told apart). */
const autoRows = (options: readonly string[]): number[] => options.flatMap((o, i) => (AUTO_ROW.test(o.trim()) ? [i] : []));
const PLAN_ALWAYS = /accept edits|auto mode/i;
const CLEAR_CONTEXT = /clear context/i;
// A plan's own row for feedback: its digit selects it and the text typed replaces it, Enter sends it.
const PLAN_NOTE_ROW = /Tell Claude what to change/i;

/** The 1-based option of the dialog on screen that stops asking, or NO_ALWAYS. */
function alwaysOption(pane: string | undefined): number {
  const d = pane ? parseDialog(pane) : null;
  const full = d ? d.options.map((o, i) => `${o} ${d.details[i] ?? ''}`) : [];
  const i = d?.kind === 'plan' ? full.findIndex(o => PLAN_ALWAYS.test(o) && !CLEAR_CONTEXT.test(o))
    : d?.kind === 'permission' ? full.findIndex(o => ALWAYS.test(o) && !AUTO_MODE.test(o)) : -1;
  if (i < 0) throw new Refusal(NO_ALWAYS, 'not_offered');
  return d!.offset + i + 1;
}

/** The 1-based option of the permission dialog on screen that allows it and switches the session to auto mode (« Yes, and
 *  switch to auto mode », 2.1.318 on; never a plan's), or NO_AUTO_MODE: only the row read on screen is ever typed. */
function autoModeOption(pane: string | undefined): number {
  const d = pane ? parseDialog(pane) : null;
  const rows = d?.kind === 'permission' ? autoRows(d.options) : [];
  const i = rows.length === 1 ? rows[0]! : -1;
  if (i < 0) throw new Refusal(NO_AUTO_MODE, 'not_offered');
  return d!.offset + i + 1;
}

/**
 * Deny with a note: a plan takes it in its own row; elsewhere Esc refuses (the turn stops) and the note is the next
 * prompt, typed once the input box is back.
 */
function notePlan(note: string, pane: string | undefined): KeyPlan {
  if (pane && parseTrust(pane)) throw new Refusal(NO_NOTE, 'not_offered');
  const text = flatten(note);
  const d = pane ? parseDialog(pane) : null;
  const row = d?.kind === 'plan' ? d.options.findIndex(o => PLAN_NOTE_ROW.test(o)) : -1;
  if (row >= 0) return rowPlan(d!.offset + row + 1, text);
  return [{ keys: ['Escape'] }, { until: atRest, denied: true }, ...CLEAR, ...submit(text, true)];
}

// A form (several questions, or one taking several answers) is answered in its dialog as one would by hand (2.1.353, seen in
// tmux). A question taking one answer: its digit, which goes on to the next; its free-text row: its digit puts the cursor in
// it, then the text and Enter. A question taking several: each digit ticks or unticks its box without moving the cursor; a
// free text is typed with the cursor on its row; « Submit » (« Next » before another question) is sent with Enter. Several
// questions end on their review, whose first option sends them all.
const NAV_FOCUSED = new RegExp(`^\\s*${CUR}\\s*(?:Submit|Next)\\s*$`, 'm');
/** A ticked box: ✔, and √ on Windows (2.1.302 behind ConPTY). */
const TICKED = WIN ? /^\[[✔√]\]/ : /^\[✔\]/;
const compact = (t: string) => t.replace(/\s+/g, '');

/** The lines of the dialog at the bottom of the pane: under its top rule. */
function dialogLines(pane: string): string[] {
  const lines = pane.split('\n').map(l => l.replace(/\s+$/, ''));
  let top = lines.length - 1;
  while (top >= 0 && !RULE.test(lines[top]!.trim())) top--;
  return lines.slice(top + 1);
}

/** The dialog on screen asks `question` (its start: the pane cuts a long one). */
function asks(question: string): (pane: string) => boolean {
  const want = compact(question).slice(0, 40);
  // A long question's lines carry the gutter (2.1.353): not part of its text.
  return pane => dialogEnd(pane.split('\n').map(l => l.replace(/\s+$/, ''))) >= 0 && compact(dialogLines(pane).map(l => l.trim().replace(GUTTER, '')).join('\n')).includes(want);
}

/** The review of several questions is on screen. */
const reviewShown = (pane: string) => parseDialog(pane)?.question === REVIEW_TEXT;

/** The row the cursor is on (its option's number; the one after the last option for « Submit »), and the options ticked. */
function cursorAndTicks(pane: string, count: number): { cursor: number; ticked: Set<number> } {
  let cursor = 1; const ticked = new Set<number>();
  for (const l of dialogLines(pane)) {
    const m = l.match(OPTION);
    if (m) { const n = Number(m[1]); if (new RegExp(`^\\s*${CUR}`).test(l)) cursor = n; if (TICKED.test(m[2]!)) ticked.add(n); }
    else if (NAV_FOCUSED.test(l)) cursor = count + 1;
  }
  return { cursor, ticked };
}

const moves = (from: number, to: number): KeyPlan => (to === from ? [] : [{ keys: Array<string>(Math.abs(to - from)).fill(to > from ? 'Down' : 'Up') }]);

function answerPlan(pending: Pending, answers: readonly FormAnswer[], cancel: boolean, pane?: string): KeyPlan {
  if (cancel) return [{ keys: ['Escape'] }];
  const qs = pending.questions ?? [];
  const d = pane ? parseDialog(pane) : null;
  // Only the dialog of the form's first question, with the form's options and its free-text row, takes the keys.
  if (!qs.length || !d || d.kind !== 'question' || !sameQuestion(d.question, qs[0]!.question) || d.total !== qs[0]!.options.length + 1) throw new Refusal(UNCHECKED, 'no_prompt');
  // A question taking several answers is answered here only as 2.1.353 draws it, under its « Ask » title.
  const asked = d.title.some(l => ASK_TITLE.test(l));
  if (!asked && qs.some(q => q.multi)) throw new Refusal(UNCHECKED, 'no_prompt');
  const tabs = d.title.some(l => ASK_TABS.test(l) || /^\s*←.*\sSubmit\s+→$/.test(l));
  const plan: KeyPlan = [];
  qs.forEach((q, i) => {
    const a = answers.find(x => x.id === q.id);
    const text = a?.text ? flatten(a.text) : '';
    const picked = (a?.selected ?? []).map(label => {
      const n = q.options.findIndex(o => o.label === label);
      if (n < 0) throw new Refusal(NOT_OFFERED_ANSWER, 'not_offered');
      return n + 1;
    });
    if (!text && !picked.length) throw new Refusal('every question needs an answer', 'invalid');
    const free = q.options.length + 1;
    if (!q.multi) {
      if (text) plan.push(...rowPlan(free, text));
      else plan.push(...digit(picked[0]!));
    } else {
      // The first question may have been touched in the terminal: only what differs from it is pressed.
      const { cursor, ticked } = i === 0 ? cursorAndTicks(pane!, free) : { cursor: 1, ticked: new Set<number>() };
      const want = new Set(text ? [...picked, free] : picked);
      for (let n = 1; n <= free; n++) if (want.has(n) !== ticked.has(n)) plan.push(...digit(n));
      if (text) plan.push(...moves(cursor, free), { until: focused(free) }, ...CLEAR, { text }, { waitMs: REPLY_ENTER_DELAY_MS }, { keys: ['Down'] });
      else plan.push(...moves(cursor, free + 1));
      plan.push({ until: p => NAV_FOCUSED.test(p) }, { keys: ['Enter'] });
    }
    const next = qs[i + 1];
    if (next) plan.push({ until: asks(next.question) });
    else if (tabs) plan.push({ until: reviewShown }, ...digit(1));
  });
  return plan;
}

export const claudeAdapter: Adapter = {
  tool: 'claude',
  detectPrompt,
  promptStillVisible,
  promptGone,
  previewLines,
  atRest,
  paneTitle,
  paneMode,
  keysFor(decision, pending, pane, note, toAuto) {
    if (pane) assertDialogIs(pending, parseTrust(pane) ? 'permission' : parseDialog(pane)?.kind ?? null);
    if (toAuto) {
      if (decision !== 'accept' || pending.kind !== 'permission' || (pane && parseTrust(pane))) throw new Refusal(NO_AUTO_MODE, 'not_offered');
      return digit(autoModeOption(pane));
    }
    if (decision === 'always') return digit(alwaysOption(pane));
    if (decision === 'deny') return note ? notePlan(note, pane) : [{ keys: ['Escape'] }];
    const t = pane ? parseTrust(pane) : null;
    if (t) {
      const step = t.trust > t.selected ? 'Down' : 'Up';
      return [{ keys: [...Array<string>(Math.abs(t.trust - t.selected)).fill(step), 'Enter'] }];
    }
    const d = pane ? parseDialog(pane) : null;
    if (pending.kind === 'plan' && d?.kind === 'plan') {
      const i = d.options.findIndex(o => PLAN_ACCEPT.test(o));
      return digit(i < 0 ? 1 : d.offset + i + 1);
    }
    return pick(1, d);
  },
  freeText: true,
  answerPlan,
  replyPlan(text, pending, pane) {
    const flat = flatten(text);
    const n = optionNumber(flat, pending);
    if (n !== null) return pick(n, pane ? parseDialog(pane) : null);
    if (pending?.kind === 'question') return freeTextPlan(flat, pane, pending);
    // `/name` alone keeps Claude Code's command menu open, and Enter would run its highlighted entry (`/pla` runs `/plan`):
    // a space after it closes the menu, and the command runs as typed (2.1.x, seen in tmux).
    return submit(/^\/\S+$/.test(flat) ? `${flat} ` : flat);
  },
  interruptKeys: () => ['Escape'],
  // `/exit` quits Claude Code 2.1.x, also after a typed draft was cleared with Ctrl+U (seen in tmux).
  exitText: () => '/exit',
  exitPlan: () => [...CLEAR, ...send('/exit')]
};
