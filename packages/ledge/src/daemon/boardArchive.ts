import { mkdir, writeFile } from 'node:fs/promises';
import { renameRetry } from '../fs-retry.js';
import { readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { ARCHIVE_AFTER_MS, DEFAULT_ARCHIVE_AFTER_MS } from '@ledge/protocol';

/**
 * How long an ended task stays in the Missions board's « Livré » on this machine (docs/mockups/ledge-openrig-board-archive.md),
 * shared by every front. Kept in `~/.ledge/openrig/board-archive.json` so a restart keeps it. A file missing, unreadable or with
 * a value that is not one of the four offered reads as the default, 1 day.
 */

/** Whether `ms` is one of the delays the board offers. */
export const isArchiveAfter = (ms: unknown): ms is number => (ARCHIVE_AFTER_MS as readonly unknown[]).includes(ms);

export function readArchiveAfter(path: string): number {
  try {
    const j = JSON.parse(readFileSync(path, 'utf8')) as { archiveAfterMs?: unknown } | null;
    return isArchiveAfter(j?.archiveAfterMs) ? j.archiveAfterMs : DEFAULT_ARCHIVE_AFTER_MS;
  } catch { return DEFAULT_ARCHIVE_AFTER_MS; }
}

let writing: Promise<unknown> = Promise.resolve();
/** Writes the delay, one write after the other, replacing the file whole. */
export function writeArchiveAfter(path: string, ms: number): Promise<void> {
  const write = async () => {
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    const tmp = `${path}.tmp`;
    await writeFile(tmp, JSON.stringify({ archiveAfterMs: ms }), { mode: 0o600 });
    await renameRetry(tmp, path);
  };
  const next = writing.then(write, write);
  writing = next.catch(() => undefined);
  return next;
}
