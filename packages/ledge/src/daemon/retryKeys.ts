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
 * the tasks') is on disk, and the answer waits for both. A crash in between can make a retry run again (the effect's own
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
  once<A>(rid: string, print: string, run: () => Promise<A>, o: { refused(a: A): boolean; reused(): A; notSaved?(why: string): A }): Promise<A>;
}

export function createRetryKeys(journal?: RetryKeysJournal, durable: () => Promise<unknown> = async () => {}): RetryKeys {
  type Entry = { print: string; answer: Promise<unknown> } | { print: string; done: unknown };
  // Running keys and answered ones apart: only answered keys count against KEYS_MAX, and a running one is never evicted.
  const running = new Map<string, { print: string; answer: Promise<unknown> }>();
  const answered = new Map<string, { print: string; done: unknown }>();
  for (const r of journal?.load() ?? []) answered.set(r.rid, { print: r.print, done: r.answer });
  const save = () => journal?.save([...answered].map(([rid, k]) => ({ rid, print: k.print, answer: k.done })));
  const remember = (rid: string, print: string, done: unknown) => {
    answered.delete(rid); answered.set(rid, { print, done });
    if (answered.size > KEYS_MAX) answered.delete(answered.keys().next().value!);
  };
  const get = (rid: string): Entry | undefined => running.get(rid) ?? answered.get(rid);
  return {
    async once<A>(rid: string, print: string, run: () => Promise<A>, o: { refused(a: A): boolean; reused(): A; notSaved?(why: string): A }): Promise<A> {
      const known = get(rid);
      if (known) {
        if (known.print !== print) return o.reused();
        return ('done' in known ? known.done : await known.answer) as A;
      }
      // The whole send is one promise, kept before anything runs: the effect, its journal on disk, then its key. The same
      // request arriving meanwhile waits for all of it, so it is never told of a success that is not on disk yet.
      const answer = (async (): Promise<A> => {
        const a = await run();
        if (o.refused(a)) return a;
        // The effect on disk first, then its key, both before the answer: a crash between them repeats the send, never
        // loses it. A failed write of either keeps no key and is the sender's failure; its retry runs again (the effect's
        // own dedup absorbs it, else a duplicate, within the at-least-once of §5.1) and saves both again.
        try {
          await durable();
          remember(rid, print, a); save();
          await journal?.flush?.();
        } catch (e) {
          if (answered.get(rid)?.done === a) answered.delete(rid);
          return o.notSaved ? o.notSaved((e as Error).message) : Promise.reject(e);
        }
        return a;
      })();
      running.set(rid, { print, answer });
      try { return await answer; } finally { running.delete(rid); }
    }
  };
}
