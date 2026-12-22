import type { IBuffer, IBufferCell, IBufferLine } from '@xterm/headless';

/** `tmux capture-pane -p -J -S -<lines>` on an xterm buffer: soft-wrapped rows joined to the row above, trailing blanks
 *  trimmed, the last `lines` lines of history and screen. `join: false` keeps every row apart: behind ConPTY a row is
 *  flagged wrapped whenever the one above filled the width, newline or not, and the agents wrap their own text.
 *  `styled`: each line with its cells' colours and attributes as SGR escapes, as `capture-pane -e` writes them. */
export function captureLines(buffer: IBuffer, lines: number, opts: { join?: boolean; styled?: boolean } = {}): string {
  const join = opts.join ?? true;
  const out: string[] = [];
  const cell = buffer.getNullCell();
  for (let i = 0; i < buffer.length; i++) {
    const line = buffer.getLine(i);
    if (!line) continue;
    const text = opts.styled ? styledLine(line, cell) : line.translateToString(true);
    if (join && line.isWrapped && out.length) out[out.length - 1] += text; else out.push(text);
  }
  // The trailing blank lines go, whatever their escapes.
  while (out.length && plain(out[out.length - 1]!).trim() === '') out.pop();
  return out.slice(-lines).join('\n');
}

/** The rows `capture-pane -p [-e] -S -<history>` gives: up to `history` lines above the screen, then each row of it, blank
 *  ones included (the screen has exactly `rows` lines). */
export function captureScreen(buffer: IBuffer, rows: number, history: number, styled: boolean): string[] {
  const out: string[] = [];
  const cell = buffer.getNullCell();
  const from = Math.max(0, buffer.baseY - history), to = buffer.baseY + rows;
  for (let i = from; i < to; i++) {
    const line = buffer.getLine(i);
    out.push(!line ? '' : styled ? styledLine(line, cell) : line.translateToString(true));
  }
  return out;
}

const plain = (s: string) => s.replace(/\x1b\[[0-9;:]*m/g, '');

/** The SGR parameters that draw `c`, from a reset. */
function sgrOf(c: IBufferCell): string {
  const p: (string | number)[] = [];
  if (c.isBold()) p.push(1);
  if (c.isDim()) p.push(2);
  if (c.isItalic()) p.push(3);
  if (c.isUnderline()) p.push(4);
  if (c.isBlink()) p.push(5);
  if (c.isInverse()) p.push(7);
  if (c.isInvisible()) p.push(8);
  if (c.isStrikethrough()) p.push(9);
  const colour = (rgb: boolean, palette: boolean, v: number, base: number, bright: number, ext: number) => {
    if (rgb) p.push(`${ext};2;${(v >> 16) & 255};${(v >> 8) & 255};${v & 255}`);
    else if (palette) p.push(v < 8 ? base + v : v < 16 ? bright + v - 8 : `${ext};5;${v}`);
  };
  colour(c.isFgRGB(), c.isFgPalette(), c.getFgColor(), 30, 90, 38);
  colour(c.isBgRGB(), c.isBgPalette(), c.getBgColor(), 40, 100, 48);
  return p.join(';');
}

/** One row with its styles: an escape where the style changes, a reset at the end of a styled run; trailing blanks trimmed. */
function styledLine(line: IBufferLine, cell: IBufferCell): string {
  let end = line.length;
  // Trailing cells that draw nothing visible (blank, no background, no inverse) go, as tmux trims them.
  for (; end > 0; end--) {
    const c = line.getCell(end - 1, cell);
    if (!c) break;
    if (c.getChars() !== '' && c.getChars() !== ' ') break;
    if (!c.isBgDefault() || c.isInverse()) break;
  }
  let out = '', cur = '';
  for (let x = 0; x < end; x++) {
    const c = line.getCell(x, cell);
    if (!c || c.getWidth() === 0) continue;
    const sgr = sgrOf(c);
    // A styled run opens with its own escape, after a reset only when the run before it was styled too.
    if (sgr !== cur) { out += !sgr ? '\x1b[0m' : cur ? `\x1b[0m\x1b[${sgr}m` : `\x1b[${sgr}m`; cur = sgr; }
    out += c.getChars() || ' ';
  }
  if (cur) out += '\x1b[0m';
  return out;
}
