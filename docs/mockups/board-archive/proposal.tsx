import { useState } from 'react';
import type { BoardCard } from '@ledge/protocol';
import { useI18n } from '../../../apps/desktop/src/i18n/lang';
import { DELAY_MS, WORDS, type Delay } from './words';

const q = new URLSearchParams(location.search);
const pool = (): BoardCard[] => (window as unknown as { __mockDelivered?: BoardCard[] }).__mockDelivered ?? [];
const ms = (iso: string) => Date.parse(iso) || 0;

/**
 * The board's state the proposal adds, for the swaps of build.mjs: « Masquer les livrées » (now also the column), the archive open or
 * not, and the delay after which a delivered card leaves « Livré ». The board keeps its other cards; « Livré » shows the delivered cards
 * younger than the delay, the archive the older ones. `hide=1`, `ui=archive` and `delay=` in the address start the page in a state.
 */
export function useProposal(query: string) {
  const { lang } = useI18n();
  const w = WORDS[lang === 'en' ? 'en' : 'fr'];
  const [hide, setHide] = useState(q.get('hide') === '1');
  const [archive, setArchive] = useState(q.get('ui') === 'archive');
  const [delay, setDelay] = useState<Delay>((['12h', '1d', '3d', '7d'] as const).find(d => d === q.get('delay')) ?? '1d');
  const now = Date.now();
  const young = (c: BoardCard) => now - ms(c.since) < DELAY_MS[delay];
  const all = pool().slice().sort((a, b) => ms(b.since) - ms(a.since));
  const old = all.filter(c => !young(c));
  const s = query.trim().toLowerCase();
  const archived = s ? old.filter(c => [c.title, c.holder?.seat ?? '', c.waitsOn?.text ?? ''].some(x => x.toLowerCase().includes(s))) : old;
  return {
    w, hide, setHide, archive, setArchive, delay, setDelay, archived, total: old.length,
    /** The board's cards: the open ones as the daemon sends them, and « Livré » cut at the delay. */
    board: (cards: readonly BoardCard[]): BoardCard[] => [...cards.filter(c => c.column !== 'delivered'), ...all.filter(young)]
  };
}
