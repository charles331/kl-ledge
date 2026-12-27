import { askedKind, cutParts, hiddenLines, ledgeAnswers, type Pending, type Session } from '@ledge/protocol';
import type { Messages } from '../i18n/lang.js';
import { C } from '../theme.js';
import { cells, pad, row, type Line } from './cells.js';
import { oneLine } from './time.js';

/** A request Ledge did not read whole, as the terminal draws it (docs/mockups/ledge-agy-waiting.html): who waits, what the agent
 *  announced or shows of its command, and why its terminal answers, last. What was read takes at most `max` lines, and one for what
 *  is left out. */
export function terminalLines(s: Session, p: Pending, t: Messages, width: number, max = Infinity): Line[] {
  const x = t.inTerminal, asks = askedKind(p) === 'question', text = oneLine(p.text);
  const note = (words: string): Line[] => row([], [{ text: words, color: C.fg }], null, width);
  const more = { text: ' …', color: C.faint };
  if (p.terminal?.why === 'cut') {
    const gaps: Line[] = [];
    const gap = (n: number): Line => { const l = [pad(2), { text: x.hidden(n), color: C.yellow }]; gaps.push(l); return l; };
    const read = cutParts(p.text).flatMap((part): Line[] => typeof part === 'string'
      ? part.split('\n').flatMap(l => row([pad(2)], [{ text: l.replace(/\t/g, '  '), color: C.fg, bold: true }], null, width))
      : [gap(part.hidden)]);
    const n = hiddenLines(p);
    return [
      [{ text: `${t.session.wants(s.name)}${p.tool ? ' ' : ''}`, color: C.fg }, ...(p.tool ? [{ text: `(${p.tool})`, color: C.faint }] : []), { text: t.session.colon, color: C.fg }],
      ...folded(read, max, gaps.at(-1)),
      ...note(n > 0 ? x.cut(n) : x.permission)
    ];
  }
  const said: Line[] = !text ? [] : asks
    ? row([], [{ text, color: C.fg, bold: true }], null, width, { max, more })
    : row([{ text: `${x.says}${t.session.colon} `, color: C.faint }], [{ text, color: C.fg, bold: true }], null, width, { indent: cells(x.says) + 3, max, more });
  return [[{ text: asks ? x.asks(s.name) : x.waits(s.name), color: C.fg }], ...said, ...note(!asks ? x.permission : text ? x.question : x.unsaid)];
}

/** A cut command in `max` lines and one more: the count of the lines left out, or the gap agy itself made, which is never one of them. */
function folded(read: Line[], max: number, gap?: Line): Line[] {
  if (read.length <= max + 1) return read;
  const shown = read.slice(0, Math.max(0, max - 1)), last = gap && !shown.includes(gap) ? [gap] : read.slice(shown.length, shown.length + 1);
  const out: Line = [pad(2), { text: `… +${read.length - shown.length - last.length}`, color: C.faint }];
  return last[0] === gap ? [...shown, out, ...last] : [...shown, ...last, out];
}

/** The keys such a request takes: its terminal, then refusing a cut command or hiding an unread alert. */
export function terminalKeys(p: Pending, t: Messages): Array<{ label: string; k: string; primary?: boolean }> {
  return [
    { label: t.inTerminal.open, k: 'a', primary: true },
    ...(ledgeAnswers(p) === 'deny' ? [{ label: t.overview.deny, k: 'n' }] : []),
    ...(p.terminal?.alert ? [{ label: t.inTerminal.hide, k: 'x' }] : [])
  ];
}
