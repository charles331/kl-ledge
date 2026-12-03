import type { PeerFrame } from '@ledge/protocol';
import { jsonJournal, type Journal } from '../journal.js';

export type PeerAck = Extract<PeerFrame, { type: 'peer.ack' }>;
/** Longer than any outbox keeps an item (30 days) plus a closed task (90 days, lot 2): a resend is always recognised. */
export const SEEN_TTL_MS = 91 * 24 * 3600 * 1000;
export const SEEN_MAX = 20_000;

type Entry = [key: string, ack: PeerAck, at: string];
export interface SeenFile { entries: Entry[] }
export type SeenJournal = Journal<SeenFile>;

/** What a receiver already answered, by the sending daemon and the item's rid: an item sent again (its ack lost, the link
 *  dropped) gets the first answer back and has no second effect. */
export interface Seen {
  get(daemonId: string, rid: string): PeerAck | undefined;
  put(daemonId: string, rid: string, ack: PeerAck): void;
  flush(): Promise<void>;
}

export function createSeen(o: { journal?: SeenJournal; now?: () => string } = {}): Seen {
  const now = o.now ?? (() => new Date().toISOString());
  const map = new Map<string, [PeerAck, string]>((o.journal?.load()?.entries ?? []).map(([k, a, at]) => [k, [a, at]]));
  const key = (d: string, rid: string) => `${d}\n${rid}`;
  return {
    get: (d, rid) => map.get(key(d, rid))?.[0],
    put(d, rid, ack) {
      const at = now(); map.delete(key(d, rid)); map.set(key(d, rid), [ack, at]);
      const oldest = Date.parse(at) - SEEN_TTL_MS;
      // A Map keeps the oldest first: the expired and the surplus go from the front.
      for (const [k, [, t]] of map) { if (Date.parse(t) >= oldest && map.size <= SEEN_MAX) break; map.delete(k); }
      o.journal?.save({ entries: [...map].map(([k, [a, t]]) => [k, a, t]) });
    },
    flush: async () => { await o.journal?.flush?.(); }
  };
}

export function seenJournal(path: string): SeenJournal & { flush(): Promise<void> } {
  return jsonJournal<SeenFile>(path, 'peer-seen', raw => {
    const r = raw as Partial<SeenFile> | null;
    if (!r || !Array.isArray(r.entries)) return undefined;
    return { entries: r.entries.filter((e): e is Entry => Array.isArray(e) && typeof e[0] === 'string' && !!e[1] && typeof e[2] === 'string') };
  });
}
