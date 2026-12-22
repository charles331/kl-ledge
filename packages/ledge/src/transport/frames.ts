import type { Readable } from 'node:stream';

export const MAX_FRAME = 4 * 1024 * 1024;

/** Bounded NDJSON, including fragmented UTF-8 from an SSH pipe. Returns listener cleanup.
 *  A line that is not JSON stops reading, unless `onBadLine` is given: it then gets the line and reading goes on (it may throw to stop).
 *  A frame callback that throws, an oversized frame and an incomplete last frame always stop. */
export function readFrames(input: Readable, frame: (value: unknown) => void, fail: (e: Error) => void, opts: { onBadLine?: (line: string, e: Error) => void } = {}): () => void {
  let buffer = '', stopped = false;
  input.setEncoding('utf8');
  const data = (chunk: string) => {
    if (stopped) return;
    buffer += chunk;
    try {
      let i: number;
      while (!stopped && (i = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, i); buffer = buffer.slice(i + 1);
        if (Buffer.byteLength(line) > MAX_FRAME) throw new Error('Ledge frame too large');
        if (!line.trim()) continue;
        let value: unknown;
        try { value = JSON.parse(line); }
        catch (e) { if (!opts.onBadLine) throw e; opts.onBadLine(line, e as Error); continue; }
        frame(value);
      }
      if (Buffer.byteLength(buffer) > MAX_FRAME) throw new Error('Ledge frame too large');
    } catch (e) { stopped = true; fail(e instanceof Error ? e : new Error(String(e))); }
  };
  const end = () => { if (!stopped && buffer.trim()) { stopped = true; fail(new Error('Incomplete Ledge frame')); } };
  input.on('data', data); input.on('end', end);
  return () => { stopped = true; input.off('data', data); input.off('end', end); };
}

/** What a login shell may print on stdout before the remote command (a profile's « Now using Node v24.20.0 », a banner): before the
 *  first Ledge frame, a line that is not JSON, or JSON that is no frame (a number, a string), is passed over within these bounds.
 *  Past them, the remote command is not Ledge. */
export const PREAMBLE_MAX_LINES = 50;
export const PREAMBLE_MAX_BYTES = 16 * 1024;

/** One link's preamble: each call counts one line passed over, and says whether it was still within the bounds. */
export function preamble(): (line: string) => boolean {
  let lines = 0, bytes = 0;
  return line => { lines += 1; bytes += Buffer.byteLength(line) + 1; return lines <= PREAMBLE_MAX_LINES && bytes <= PREAMBLE_MAX_BYTES; };
}

/** True for a JSON value that cannot be a frame: a shell line that happens to parse (`2026`, `"ok"`, `[1]`, `null`). */
export const notAFrame = (v: unknown): boolean => typeof v !== 'object' || v === null || Array.isArray(v);
