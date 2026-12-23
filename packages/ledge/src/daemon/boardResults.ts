import { existsSync } from 'node:fs';
import type { BoardCard, HumanAnswer, OpenRigAnswered, OpenRigNewsSeenDone, OperatorResult } from '@ledge/protocol';
import { readSeen, writeSeen } from './boardSeen.js';

/**
 * Suivi des demandes, 3A (docs/mockups/ledge-suivi-demandes.html, card 3): a request of the person's that the board delivers is said once
 * on the island, until « Voir le résultat » or « Plus tard » (`dismiss`), or until the person opens its card after it was delivered.
 * Dismissed cards are kept in `results-seen.json` (card id → when), as `board-seen.json` keeps the openings. The first read on a machine
 * that never kept the file is the baseline: what was delivered before is not news.
 */

const RESULTS_MAX = 20;
const TEXT_MAX = 300;

export interface ResultWatch {
  /** Reads a board's cards; `asked`: whether a card is the person's request. True when the results changed. */
  read(cards: readonly BoardCard[], asked: (card: BoardCard) => boolean, partial?: boolean): boolean;
  results(): OperatorResult[];
  /** Never told again. True when it was told. */
  dismiss(cardId: string, at?: string): boolean;
}

export function createResultWatch(o: { path: string; seen: (cardId: string) => string | undefined; log?: (m: string) => void }): ResultWatch {
  const dismissed = readSeen(o.path);
  let baseline = !existsSync(o.path);
  let current: OperatorResult[] = [];
  const keep = () => void writeSeen(o.path, dismissed).catch(e => o.log?.(`results: not kept: ${(e as Error).message}`));
  const cut = (s: string) => (s.length > TEXT_MAX ? `${s.slice(0, TEXT_MAX - 1)}…` : s);
  return {
    read(cards, asked, partial) {
      const delivered = cards.filter(c => c.column === 'delivered' && c.kind === 'delivered' && asked(c));
      if (baseline) {
        // Only a whole read sets the baseline: a partial one would make news of what it missed.
        if (partial) return false;
        baseline = false;
        const at = new Date().toISOString();
        for (const c of delivered) dismissed.set(c.id, at);
        keep();
      }
      const next = delivered.filter(c => { const seen = o.seen(c.id); return !dismissed.has(c.id) && !(seen && seen >= c.since); }).map((c): OperatorResult => {
        const text = c.fact ?? c.news?.title, by = c.lead ?? c.holder?.seat;
        return { id: `result:${c.id}`, card: c.id, title: cut(c.title), ...(text ? { text: cut(text) } : {}), ...(by ? { by: by.slice(0, 100) } : {}), ...(c.mission ? { mission: c.mission } : {}), at: c.since };
      });
      // A partial read keeps what it may have missed.
      const all = partial ? [...next, ...current.filter(r => !next.some(x => x.id === r.id) && !dismissed.has(r.card))] : next;
      const sorted = all.sort((a, b) => a.at.localeCompare(b.at)).slice(-RESULTS_MAX);
      const changed = JSON.stringify(sorted) !== JSON.stringify(current);
      current = sorted;
      return changed;
    },
    results: () => current,
    dismiss(cardId, at = new Date().toISOString()) {
      dismissed.set(cardId, at); keep();
      const before = current.length;
      current = current.filter(r => r.card !== cardId);
      return current.length !== before;
    }
  };
}

type Answer = (qitemId: string, answer: HumanAnswer) => Promise<Omit<OpenRigAnswered, 'type' | 'requestId' | 'machineId'>>;

/** 2A: answers « Vu » on each id that is one of the card's news (`allowed`), through « À toi »'s own answer; any other id is refused, unsent. */
export async function seeNews(ids: readonly string[], allowed: ReadonlySet<string> | undefined, answer: Answer): Promise<Omit<OpenRigNewsSeenDone, 'type' | 'requestId' | 'machineId' | 'card'>> {
  const out = { seen: [] as string[], already: [] as string[], refused: [] as string[], failed: [] as string[] };
  for (const id of new Set(ids)) {
    if (!allowed?.has(id)) { out.refused.push(id); continue; }
    const r = await answer(id, { kind: 'seen' });
    if (r.ok) out.seen.push(id);
    else if (r.error === 'closed') out.already.push(id);
    else if (r.error === 'refused') out.refused.push(id);
    else out.failed.push(id);
  }
  return { ok: out.refused.length === 0 && out.failed.length === 0, ...out, ...(allowed ? {} : { error: 'not_read' }) };
}
