import type { PeerItem } from '@ledge/protocol';
import { jsonJournal, type Journal } from '../journal.js';

/** Where an item is owed: `out:<entry id>` a machine this one declares (keyed by its entry, so items wait even before the
 *  first link), `in:<daemon id>` a machine that declared this one. */
export const outKey = (entry: string): string => `out:${entry}`;
export const inKey = (daemonId: string): string => `in:${daemonId}`;

/** D2: towards a declared machine, items wait 7 days; D3: towards a declaring machine (a PC that stays off), 30 days. */
export const OUT_TTL_MS = 7 * 24 * 3600 * 1000;
export const IN_TTL_MS = 30 * 24 * 3600 * 1000;
/** D3: a task's change waits for its giver's machine 90 days, so its result outlives a PC that stays off for weeks. */
export const TASK_CHANGE_TTL_MS = 90 * 24 * 3600 * 1000;
export const ttlOf = (key: string, item?: PeerItem): number => item?.kind === 'task.change' ? TASK_CHANGE_TTL_MS : key.startsWith('in:') ? IN_TTL_MS : OUT_TTL_MS;
/** Messages and task gives waiting for one machine; past it a new one is refused, never an older one dropped. */
export const OUTBOX_MAX = 1000;
/** What a session writes counts in OUTBOX_MAX; Ledge's own items (notices, a task's changes and cancels) are always taken,
 *  up to a bound of their own (spec §5.4). */
const counted = (kind: PeerItem['kind']): boolean => kind === 'message' || kind === 'task';
const OWN_MAX = 10000;

export interface OutboxFile { peers: Record<string, PeerItem[]> }
export type OutboxJournal = Journal<OutboxFile>;

export interface Outbox {
  /** Queues an item behind the others for that machine; a message past OUTBOX_MAX is refused (`full`), as is a rid already waiting (`dup`). */
  put(key: string, item: PeerItem): 'ok' | 'full' | 'dup';
  /** The oldest item still owed to that machine. */
  next(key: string): PeerItem | undefined;
  items(key: string): readonly PeerItem[];
  /** The item of that rid was answered: it leaves the outbox. */
  ack(key: string, rid: string): PeerItem | undefined;
  /** Messages and task gives (not Ledge's own items) waiting for that machine. */
  count(key: string): number;
  keys(): string[];
  /** Removes and returns the items past their machine's time (ttlOf), from the time each was written. */
  expire(): Array<[string, PeerItem]>;
  /** Removes and returns everything owed to that machine (its entry was removed). */
  drop(key: string): PeerItem[];
  flush(): Promise<void>;
}

export function createOutbox(o: { journal?: OutboxJournal; now?: () => string } = {}): Outbox {
  const now = o.now ?? (() => new Date().toISOString());
  const peers = new Map<string, PeerItem[]>(Object.entries(o.journal?.load()?.peers ?? {}));
  const save = () => o.journal?.save({ peers: Object.fromEntries([...peers].filter(([, v]) => v.length)) });
  const list = (key: string) => peers.get(key) ?? [];
  return {
    put(key, item) {
      const l = list(key);
      if (l.some(i => i.rid === item.rid)) return 'dup';
      const same = l.filter(i => counted(i.kind) === counted(item.kind)).length;
      if (same >= (counted(item.kind) ? OUTBOX_MAX : OWN_MAX)) return 'full';
      peers.set(key, [...l, item]); save();
      return 'ok';
    },
    next: key => list(key)[0],
    items: key => list(key),
    ack(key, rid) {
      const l = list(key); const i = l.findIndex(x => x.rid === rid);
      if (i < 0) return undefined;
      const [item] = l.splice(i, 1); save();
      return item;
    },
    count: key => list(key).filter(i => counted(i.kind)).length,
    keys: () => [...peers.keys()].filter(k => list(k).length),
    expire() {
      const t = Date.parse(now()); const out: Array<[string, PeerItem]> = [];
      for (const [key, l] of peers) {
        const keep = l.filter(i => { const old = t - Date.parse(i.at) > ttlOf(key, i); if (old) out.push([key, i]); return !old; });
        peers.set(key, keep);
      }
      if (out.length) save();
      return out;
    },
    drop(key) {
      const l = list(key); peers.delete(key);
      if (l.length) save();
      return l;
    },
    flush: async () => { await o.journal?.flush?.(); }
  };
}

/** outbox.json: a machine's items that do not read as items are left out. */
export function outboxJournal(path: string, isItem: (x: unknown) => x is PeerItem): OutboxJournal & { flush(): Promise<void> } {
  return jsonJournal<OutboxFile>(path, 'outbox', raw => {
    const r = raw as Partial<OutboxFile> | null;
    if (!r || typeof r.peers !== 'object' || r.peers === null) return undefined;
    return { peers: Object.fromEntries(Object.entries(r.peers).map(([k, v]) => [k, Array.isArray(v) ? v.filter(isItem) : []])) };
  });
}
