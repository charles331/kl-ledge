import { askedKind, cutParts, hiddenLines, ledgeAnswers, type Pending, type Session } from '@ledge/protocol';
import type { Messages } from '../i18n/lang.js';
import { C } from '../theme.js';
import { cells, pad, row, type Line } from './cells.js';
import { oneLine } from './time.js';

/** A request Ledge did not read whole, as the terminal draws it (docs/mockups/ledge-agy-waiting.html): who waits, what the agent
 *  announced or shows of its command, and why its terminal answers. What was read takes at most `max` lines. */
export function terminalLines(s: Session, p: Pending, t: Messages, width: number, max = Infinity): Line[] {
  const x = t.inTerminal, asks = askedKind(p) === 'question', text = oneLine(p.text);
  const note = (words: string): Line[] => row([], [{ text: words, color: C.fg }], null, width);
  const more = { text: ' …', color: C.faint };
  if (p.terminal?.why === 'cut') {
    const read = cutParts(p.text).flatMap((part): Line[] => typeof part === 'string'
      ? part.split('\n').flatMap(l => row([pad(2)], [{ text: l.replace(/\t/g, '  '), color: C.fg, bold: true }], null, width))
      : [[pad(2), { text: x.hidden(part.hidden), color: C.yellow }]]);
    const n = hiddenLines(p);
    return [
      [{ text: `${t.session.wants(s.name)}${p.tool ? ' ' : ''}`, color: C.fg }, ...(p.tool ? [{ text: `(${p.tool})`, color: C.faint }] : []), { text: t.session.colon, color: C.fg }],
      ...(read.length > max ? [...read.slice(0, max), [pad(2), { text: `… +${read.length - max}`, color: C.faint }]] : read),
      ...note(n > 0 ? x.cut(n) : x.permission)
    ];
  }
  const said: Line[] = !text ? [] : asks
    ? row([], [{ text, color: C.fg, bold: true }], null, width, { max, more })
    : row([{ text: `${x.says}${t.session.colon} `, color: C.faint }], [{ text, color: C.fg, bold: true }], null, width, { indent: cells(x.says) + 3, max, more });
  return [[{ text: asks ? x.asks(s.name) : x.waits(s.name), color: C.fg }], ...said, ...note(!asks ? x.permission : text ? x.question : x.unsaid)];
}

/** The keys such a request takes: its terminal, then refusing a cut command or hiding an unread alert. */
export function terminalKeys(p: Pending, t: Messages): Array<{ label: string; k: string; primary?: boolean }> {
  return [
    { label: t.inTerminal.open, k: 'a', primary: true },
    ...(ledgeAnswers(p) === 'deny' ? [{ label: t.overview.deny, k: 'n' }] : []),
    ...(p.terminal?.alert ? [{ label: t.inTerminal.hide, k: 'x' }] : [])
  ];
}
