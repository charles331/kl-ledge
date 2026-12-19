// What the person pasted into a prompt (docs/mockups/ledge-pasted-text.md). Claude Code writes a paste between a line
// `<pasted_content id="…">` and a line `</pasted_content id="…">`; every client splits the prompt text it already gets
// with this one rule, after parseRigPrompt (a prompt holding an OpenRig envelope stays an OpenRig message). The daemon
// keeps the raw text: nothing new travels on the wire.

/** A prompt's part: what the person typed, or one paste. */
export type PromptPart =
  | { kind: 'typed'; text: string }
  /** `lines`: the paste's lines, blank ones at its ends left out (0: a prompt that is only a blank paste, « Collé · vide »); `cut`: its closing line never came (the text was cut,
   *  as the phone's is past 8,192 characters), so the paste runs to the end and its length is unknown. */
  | { kind: 'pasted'; text: string; lines: number; cut?: true };

// An opening or closing line is alone on its line once trimmed. Its id names no paste in particular: Claude Code repeats
// the same value for every paste of a session, so it is not read.
const OPEN = /^<pasted_content(?:\s[^>]*)?>$/;
const CLOSE = /^<\/pasted_content(?:\s[^>]*)?>$/;

/** Blank lines at both ends dropped; the lines inside kept as they are. */
function trimLines(lines: string[]): string[] {
  let a = 0, b = lines.length;
  while (a < b && !lines[a]!.trim()) a++;
  while (b > a && !lines[b - 1]!.trim()) b--;
  return lines.slice(a, b);
}

/**
 * The prompt's parts in order. A paste whose closing line never comes runs to the end and is `cut`; a closing line with no
 * opening one is dropped; an opening line inside a paste is part of what was pasted. A blank paste beside typed words is
 * dropped; a prompt that is only blank pastes is one empty paste, `lines` 0 (sheet §5 bis). A paste cut before any non-blank
 * line keeps its part, `lines` 0 and `cut`: its length is unknown, so it is never said empty. A prompt with no paste is one
 * typed part (none when it is blank).
 */
export function pastedParts(prompt: string): PromptPart[] {
  const out: PromptPart[] = [];
  let typed: string[] = [];
  let pasted: string[] | null = null;
  let blank = false;
  const flushTyped = () => { const l = trimLines(typed); typed = []; if (l.length) out.push({ kind: 'typed', text: l.join('\n') }); };
  const flushPasted = (cut: boolean) => {
    const l = trimLines(pasted ?? []); pasted = null;
    if (l.length) out.push({ kind: 'pasted', text: l.join('\n'), lines: l.length, ...(cut ? { cut: true as const } : {}) });
    // A paste cut before its first non-blank line is not known to be empty: it stays, « Collé » with nothing shown.
    else if (cut) out.push({ kind: 'pasted', text: '', lines: 0, cut: true });
    else blank = true;
  };
  for (const raw of prompt.split('\n')) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    const t = line.trim();
    if (pasted === null && OPEN.test(t)) { flushTyped(); pasted = []; continue; }
    if (CLOSE.test(t)) { if (pasted !== null) flushPasted(false); continue; }
    (pasted ?? typed).push(line);
  }
  if (pasted !== null) flushPasted(true);
  flushTyped();
  if (out.length === 0 && blank) out.push({ kind: 'pasted', text: '', lines: 0 });
  return out;
}

/** Whether the prompt holds a paste's opening or closing line: then it is drawn from its parts, never as its raw text, even
 *  when every paste in it was blank and left no part (its tags must not show). */
export function hasPaste(prompt: string): boolean {
  if (!prompt.includes('pasted_content')) return false;
  return prompt.split('\n').some(l => { const t = l.trim(); return OPEN.test(t) || CLOSE.test(t); });
}

/** A paste longer than this many lines, or than PASTE_FOLD_CHARS characters, is folded to its first PASTE_FOLD_SHOW lines. */
export const PASTE_FOLD_LINES = 8;
export const PASTE_FOLD_CHARS = 800;
export const PASTE_FOLD_SHOW = 5;
export const pasteFolds = (p: { text: string; lines: number }): boolean => p.lines > PASTE_FOLD_LINES || p.text.length > PASTE_FOLD_CHARS;

/** The prompt in one line (a folded exchange): the typed words with their spaces collapsed, each paste as `[tag(lines)]`
 *  (`lines` 0 for a prompt that is only a blank paste; `cut` for one whose end never came). */
export function promptOneLine(prompt: string, tag: (lines: number, cut: boolean) => string): string {
  return pastedParts(prompt).map(p => (p.kind === 'typed' ? p.text.replace(/\s+/g, ' ').trim() : `[${tag(p.lines, p.cut === true)}]`)).join(' ');
}

/** The words a session's topic is taken from: the typed ones first; a prompt that is only a paste gives the paste. */
export function topicSource(prompt: string): string {
  if (!hasPaste(prompt)) return prompt;
  const parts = pastedParts(prompt);
  return parts.find(p => p.kind === 'typed')?.text ?? parts[0]?.text ?? '';
}
