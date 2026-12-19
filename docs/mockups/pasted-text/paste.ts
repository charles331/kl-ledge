// How a prompt is split into what the person typed and what they pasted (docs/mockups/ledge-pasted-text.md §4). Claude Code
// writes a paste between a line `<pasted_content …>` and a line `</pasted_content …>`; this is the rule the mockup shows,
// shared by its Desktop, phone and TUI figures. Built for real, it belongs in @ledge/protocol next to parseRigPrompt.

export type Part =
  | { kind: 'typed'; text: string }
  /** `lines`: the paste's lines, blank ones at its ends left out; `cut`: its closing line never came (the text was cut). */
  | { kind: 'pasted'; text: string; lines: number; cut?: true };

const OPEN = /^<pasted_content(?: [^>]*)?>$/;
const CLOSE = /^<\/pasted_content(?: [^>]*)?>$/;

/** Blank lines at both ends dropped; the lines inside kept as they are. */
const trimLines = (lines: string[]): string[] => {
  let a = 0, b = lines.length;
  while (a < b && !lines[a]!.trim()) a++;
  while (b > a && !lines[b - 1]!.trim()) b--;
  return lines.slice(a, b);
};

/**
 * The prompt's parts in order. A paste whose closing line never comes (the text was cut, as the phone's is past 8,192
 * characters) runs to the end; a closing line with no opening one is dropped. A prompt with no paste is one typed part.
 */
export function pastedParts(prompt: string): Part[] {
  const out: Part[] = [];
  let typed: string[] = [], pasted: string[] | null = null, blank = false;
  const flushTyped = () => { const l = trimLines(typed); typed = []; if (l.length) out.push({ kind: 'typed', text: l.join('\n') }); };
  const flushPasted = (cut = false) => { const l = trimLines(pasted ?? []); pasted = null; if (l.length) out.push({ kind: 'pasted', text: l.join('\n'), lines: l.length, ...(cut ? { cut: true as const } : {}) }); else blank = true; };
  for (const line of prompt.split('\n')) {
    const t = line.trim();
    if (pasted === null && OPEN.test(t)) { flushTyped(); pasted = []; continue; }
    if (CLOSE.test(t)) { if (pasted !== null) flushPasted(); continue; }
    (pasted ?? typed).push(line);
  }
  if (pasted !== null) flushPasted(true);
  flushTyped();
  // A prompt that is only a blank paste keeps an empty block (« Collé · vide »); beside typed words a blank paste is dropped.
  if (!out.length && blank) out.push({ kind: 'pasted', text: '', lines: 0 });
  return out;
}

/** A paste longer than this many lines, or than FOLD_CHARS characters, is folded to its first FOLD_SHOW lines. */
export const FOLD_LINES = 8;
export const FOLD_CHARS = 800;
export const FOLD_SHOW = 5;
export const folds = (p: { text: string; lines: number }): boolean => p.lines > FOLD_LINES || p.text.length > FOLD_CHARS;

/** The prompt in one line (a folded exchange in the TUI, a session's topic): each paste as « [collé · N lignes] ». */
export function oneLineOf(prompt: string, tag: (lines: number) => string): string {
  return pastedParts(prompt).map(p => p.kind === 'typed' ? p.text.replace(/\s+/g, ' ').trim() : `[${tag(p.lines)}]`).join(' ');
}

/** The words a session's topic is taken from: the typed ones first; a prompt that is only a paste gives its first line. */
export function topicSource(prompt: string): string {
  const parts = pastedParts(prompt);
  return parts.find(p => p.kind === 'typed')?.text ?? parts[0]?.text ?? '';
}
