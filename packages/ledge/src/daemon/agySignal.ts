// What agy says of itself in its terminal: `ESC ] 7501 ; state=blocked:kind=permission:app=antigravity:msg=<base64> BEL`, written on a
// change only (`AGY_CLI_OSC7501=on`). tmux 3.4 shows nothing of it, but a control client gets it in the pane's `%output`. Whatever runs
// in the pane can write one, so it is bounded, stripped, and only ever says that the terminal waits: no key follows from it.
import { UNTYPABLE } from '@ledge/protocol';

export interface AgySignal { state: string; kind?: string; msg: string }

/** The variable that makes agy write its state without asking the terminal first (tmux 3.4 does not answer). */
export const AGY_SIGNAL_ENV = 'AGY_CLI_OSC7501=on';
const START = Buffer.from('\x1b]7501;');
/** The longest sequence read; a longer one is dropped whole. */
export const SIGNAL_MAX = 4096;
/** The longest announcement kept. */
export const SAYS_MAX = 500;
const UNSAFE = new RegExp(UNTYPABLE.source, 'g');
/** The title and the announcement come in base64; anything else is no announcement. */
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

export function parseSignal(payload: string): AgySignal | null {
  const f: Record<string, string> = Object.create(null) as Record<string, string>;
  for (const field of payload.split(':')) { const eq = field.indexOf('='); if (eq > 0) f[field.slice(0, eq)] ??= field.slice(eq + 1); }
  if (f.app !== 'antigravity' || !f.state) return null;
  const msg = (f.msg && BASE64.test(f.msg) ? Buffer.from(f.msg, 'base64').toString('utf8') : '').replace(UNSAFE, ' ').replace(/\s+/g, ' ').trim();
  return { state: f.state, ...(f.kind ? { kind: f.kind } : {}), msg: [...msg].slice(0, SAYS_MAX).join('') };
}

/** Finds the sequences in a pane's output, cut anywhere between two blocks. */
export function signalScanner(): (chunk: Uint8Array) => AgySignal[] {
  let held: Buffer = Buffer.alloc(0);
  return chunk => {
    const buf = held.length ? Buffer.concat([held, chunk]) : Buffer.from(chunk);
    const out: AgySignal[] = [];
    let at = 0;
    for (;;) {
      const from = buf.indexOf(START, at);
      if (from < 0) {
        // The start of a sequence may end the block.
        let n = Math.min(START.length - 1, buf.length - at);
        while (n > 0 && !buf.subarray(buf.length - n).equals(START.subarray(0, n))) n--;
        held = Buffer.from(buf.subarray(buf.length - n));
        return out;
      }
      const body = from + START.length;
      // BEL or ESC \ ends it; any other control byte means it was broken off.
      let end = body;
      while (end < buf.length && end - body <= SIGNAL_MAX && buf[end]! >= 0x20) end++;
      if (end >= buf.length && end - body <= SIGNAL_MAX) { held = Buffer.from(buf.subarray(from)); return out; }
      if (buf[end] === 0x1b && end + 1 >= buf.length) { held = Buffer.from(buf.subarray(from)); return out; }
      if (buf[end] === 0x07 || (buf[end] === 0x1b && buf[end + 1] === 0x5c)) {
        const s = parseSignal(buf.toString('utf8', body, end));
        if (s) out.push(s);
      }
      at = end;
    }
  };
}
