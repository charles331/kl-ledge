import { readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { renameRetry } from '../fs-retry.js';
import { log } from '../log.js';

/** `flush`: resolves once every state saved so far is on disk, and rejects when the last write failed (a file journal
 *  has it; an in-memory one need not). */
export interface Journal<T> { load(): T | undefined; save(state: T): void; flush?(): Promise<void> }

/** A state kept in one JSON file: read once at startup (`read` checks its shape, undefined when unreadable), rewritten
 *  whole through a temporary file after each change, one write at a time, the latest state winning. A failed write is
 *  logged; `flush` then writes the last state again and rejects if that fails too, so a caller that must know the state
 *  is on disk can tell, and its retry saves it once the disk is back without a new change. */
export function jsonJournal<T>(path: string, name: string, read: (raw: unknown) => T | undefined): Journal<T> & { flush(): Promise<void> } {
  let pending: T | undefined; let last: T | undefined; let writing: Promise<void> = Promise.resolve(); let failed: Error | undefined;
  const drain = async (): Promise<void> => {
    while (pending !== undefined) {
      const state = pending; pending = undefined;
      const tmp = `${path}.tmp`;
      try { await writeFile(tmp, JSON.stringify(state)); await renameRetry(tmp, path); failed = undefined; }
      catch (e) { failed = e as Error; log(`${name} journal not written: ${failed.message}`); }
    }
  };
  return {
    load() {
      try { return read(JSON.parse(readFileSync(path, 'utf8'))); } catch { return undefined; }
    },
    save,
    async flush() {
      await writing;
      if (failed && last !== undefined) { save(last); await writing; }
      if (failed) throw failed;
    }
  };
  function save(state: T): void {
    const idle = pending === undefined; pending = state; last = state;
    if (idle) writing = writing.then(drain);
  }
}
