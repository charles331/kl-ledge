import { createHash } from 'node:crypto';
import { isExternalId } from '@ledge/protocol';
import { jsonJournal, type Journal } from './journal.js';

/**
 * A program's retry keys (`--from <name> --id <clé>`, spec §5.1): one record per key holding what the request asked (its
 * kind, the address as typed, its fields), checked once when the request arrives, before any routing or delivery. The same
 * request again gets the first answer and does nothing more; another request under the key is refused, the first send
 * standing. The answer a refusal gave is not kept, so a retry may succeed. The last KEYS_MAX keys are kept, journaled.
 *
 * Durability is ordered, not transactional: a key is written only once the effect's own journal (`durable`: the mailbox's,
 * the tasks') is on disk, and the answer waits for that. A crash in between can make a retry run again (the effect's own
 * dedup by rid usually absorbs it; a message forwarded with `rig send` would go twice), never lose an accepted send:
 * at least once on a crash, as the spec says (§5.1).
 */
export const KEYS_MAX = 1000;

/** One key: its rid (`ext:<name>:<clé>`), its request's print, and the first answer once it came. */
export interface KeyRecord { rid: string; print: string; answer: unknown }
export type RetryKeysJournal = Journal<KeyRecord[]>;

export function retryKeysJournal(path: string): RetryKeysJournal & { flush(): Promise<void> } {
  return jsonJournal<KeyRecord[]>(path, 'retry keys', raw => (Array.isArray(raw) ? raw.filter((r): r is KeyRecord => typeof r?.rid === 'string' && typeof r?.print === 'string') : undefined));
}

/** A rid that carries a program's key: one the CLI made from `--id`. */
export const isRetryKey = (by: string, rid: string): boolean => isExternalId(by) && rid.startsWith(`${by}:`);
/** A request's print: its fields as a JSON array, so no two different requests share one (a newline moved from the title
 *  to the detail is another request). */
export const requestPrint = (fields: readonly unknown[]): string => createHash('sha256').update(JSON.stringify(fields)).digest('hex').slice(0, 32);

export interface RetryKeys {
  /** `run` once per key: `refused(a)` says the answer was a refusal (forgotten), `reused()` is the key's refusal. */
  once<A>(rid: string, print: string, run: () => Promise<A>, o: { refused(a: A): boolean; reused(): A }): Promise<A>;
}

export function createRetryKeys(journal?: RetryKeysJournal, durable: () => Promise<unknown> = async () => {}): RetryKeys {
  const keys = new Map<string, { print: string; answer: Promise<unknown> | { done: unknown } }>();
  for (const r of journal?.load() ?? []) keys.set(r.rid, { print: r.print, answer: { done: r.answer } });
  const save = () => journal?.save([...keys].flatMap(([rid, k]) => 'done' in k.answer ? [{ rid, print: k.print, answer: k.answer.done }] : []));
  // Past the bound, the oldest answered key goes; a key still running is never evicted, or its retry would run it twice.
  const keep = (rid: string, k: { print: string; answer: Promise<unknown> | { done: unknown } }) => {
    keys.delete(rid); keys.set(rid, k);
    if (keys.size <= KEYS_MAX) return;
    for (const [old, v] of keys) if ('done' in v.answer) { keys.delete(old); return; }
  };
  return {
    async once<A>(rid: string, print: string, run: () => Promise<A>, o: { refused(a: A): boolean; reused(): A }): Promise<A> {
      const known = keys.get(rid);
      if (known) {
        if (known.print !== print) return o.reused();
        return ('done' in known.answer ? known.answer.done : await known.answer) as A;
      }
      // Kept before anything runs: the same request arriving meanwhile waits for this answer instead of running again.
      const answer = run();
      keep(rid, { print, answer });
      try {
        const a = await answer;
        if (o.refused(a)) { if (keys.get(rid)?.answer === answer) keys.delete(rid); return a; }
        // The effect on disk first, then its key: a crash between them repeats the send, never loses it.
        await durable();
        if (keys.get(rid)?.answer === answer) { keep(rid, { print, answer: { done: a } }); save(); }
        return a;
      } catch (e) { if (keys.get(rid)?.answer === answer) keys.delete(rid); throw e; }
    }
  };
}
