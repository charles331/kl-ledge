/**
 * The « dictation range » of a text field (spec §5.3): the text around the place where dictation began. Each partial
 * result replaces what lies between `before` and `after`; the final one replaces it one last time.
 */
export interface DictRange {
  before: string;
  after: string;
  /** The field's value when dictation began, which a cancel gives back. */
  original: string;
  selStart: number;
  selEnd: number;
}

/** Opens a range at the field's selection: selected text is what the dictation replaces. */
export function openRange(value: string, selStart: number, selEnd: number): DictRange {
  const start = Math.max(0, Math.min(selStart, selEnd, value.length));
  const end = Math.min(value.length, Math.max(selStart, selEnd, start));
  return { before: value.slice(0, start), after: value.slice(end), original: value, selStart: start, selEnd: end };
}

/** The text the dictation inserts at the range: the recognised words, with one space after a word that came before. */
export function spaced(r: DictRange, text: string): string {
  const words = text.trim();
  if (!words) return '';
  return r.before && !/\s$/.test(r.before) ? ` ${words}` : words;
}

/** The field's value with `text` in the range, and where the caret goes (right after the text). */
export function fill(r: DictRange, text: string): { value: string; caret: number } {
  const head = r.before + spaced(r, text);
  return { value: head + r.after, caret: head.length };
}

export function cancelRange(r: DictRange): string {
  return r.original;
}

/**
 * Follows the user's own edits made while listening. `written` is the value the dictation last put in the field, and
 * `current` what the field holds now: an edit wholly before the range moves into `before`, one wholly after it into
 * `after`, and what was typed inside the range is overwritten by the next result, as the range is the dictation's.
 */
export function rebase(r: DictRange, written: string, current: string): DictRange {
  if (written === current) return r;
  const max = Math.min(written.length, current.length);
  let p = 0;
  while (p < max && written[p] === current[p]) p++;
  let s = 0;
  while (s < max - p && written[written.length - 1 - s] === current[current.length - 1 - s]) s++;
  const tailOfRange = written.length - r.before.length;
  const delta = current.length - written.length;
  let before: string;
  let after: string;
  if (s >= tailOfRange) {
    // Every change lies before the range.
    before = current.slice(0, r.before.length + delta);
    after = r.after;
  } else if (p >= written.length - r.after.length) {
    // Every change lies after the range.
    before = r.before;
    after = current.slice(current.length - (r.after.length + delta));
  } else {
    // The change touches the range: only what stayed untouched around it is kept.
    before = current.slice(0, Math.min(p, r.before.length));
    after = current.slice(current.length - Math.min(s, r.after.length));
  }
  // A cancel then gives back the field with the user's edits, the selection the dictation replaces put back in place.
  const selected = r.original.slice(r.selStart, r.selEnd);
  return { before, after, original: before + selected + after, selStart: before.length, selEnd: before.length + selected.length };
}
