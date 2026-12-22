import { readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { renameRetry } from '../fs-retry.js';
import { dirname } from 'node:path';

/**
 * #162: when the person last opened each card of the Missions board (`openrig.card`), kept by the daemon so that the Desktop, the TUI
 * and the phone count the same unseen updates. A time, not a count: the gate's journal keeps only its last envelopes, so a count of
 * the ones seen would hide new ones once older ones are dropped; a time never does.
 */

/** Cards opened long ago and gone from the board are dropped past this many. */
const SEEN_MAX = 1000;

/** The kept times, by card id; an absent or unreadable file is none. Read once, at start. */
export function readSeen(path: string): Map<string, string> {
  try {
    const j = JSON.parse(readFileSync(path, 'utf8')) as unknown;
    if (!j || typeof j !== 'object' || Array.isArray(j)) return new Map();
    return new Map(Object.entries(j as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === 'string'));
  } catch { return new Map(); }
}

let writing: Promise<unknown> = Promise.resolve();
/** Writes the times anew (the most recent SEEN_MAX), one write after the other, replacing the file whole. */
export function writeSeen(path: string, seen: Map<string, string>): Promise<void> {
  const write = async () => {
    const kept = [...seen].sort((a, b) => b[1].localeCompare(a[1])).slice(0, SEEN_MAX);
    if (kept.length < seen.size) for (const [id] of [...seen].filter(([id]) => !kept.some(k => k[0] === id))) seen.delete(id);
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    const tmp = `${path}.tmp`;
    await writeFile(tmp, JSON.stringify(Object.fromEntries(kept)), { mode: 0o600 });
    await renameRetry(tmp, path);
  };
  const next = writing.then(write, write);
  writing = next.catch(() => undefined);
  return next;
}
