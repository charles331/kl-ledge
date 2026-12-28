import { useSyncExternalStore } from 'react';
import type { BoardCard, HumanAsk } from '@ledge/protocol';

/* One ask shown per mission, the same on its card and in its panel (docs/mockups/ledge-openrig-board-asks.md, 2 and 3): the one the
   person went to with ‹ ›, else the one the panel last showed, else the oldest still open. It holds while Ledge runs, panel closed or not. */

const chosen = new Map<string, string>(), shown = new Map<string, string>();
/** Asks answered from this Ledge, until the board's next read drops them: the card counts as the panel does meanwhile. */
const answered = new Set<string>();
const subs = new Set<() => void>();
let version = 0;
const emit = (): void => { version++; for (const f of subs) f(); };
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
const keyOf = (machine: string, card: string): string => `${machine}\u0000${card}`;

/** Renders again whenever the shown ask of any card changes. */
export function useShownAsks(): void {
  useSyncExternalStore(subscribe, () => version);
}
/** The card's asks still open, oldest first: what « n sur N » counts. */
export function asksOf(machine: string, card: BoardCard, asks: readonly HumanAsk[]): HumanAsk[] {
  // An answered ask the read no longer lists is gone for good: forget it, so the set does not grow while Ledge runs. Nothing on screen
  // changes, so nothing is emitted.
  for (const key of answered) {
    const [on, id] = key.split('\u0000');
    if (on === machine && !asks.some(a => a.id === id)) answered.delete(key);
  }
  return card.asks.map(id => asks.find(a => a.id === id)).filter((a): a is HumanAsk => a !== undefined && !answered.has(keyOf(machine, a.id)))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}
/** An answer to that ask went from here. */
export function answeredAsk(machine: string, id: string): void {
  answered.add(keyOf(machine, id));
  emit();
}
/** The ask the person went to on that card, if any. */
export const chosenAsk = (machine: string, card: string): string | undefined => chosen.get(keyOf(machine, card));
/** The person goes to another ask of the card. */
export function chooseAsk(machine: string, card: string, id: string): void {
  chosen.set(keyOf(machine, card), id);
  emit();
}
/** The panel says which ask it shows, for the card to show the same. */
export function showAsk(machine: string, card: string, id: string): void {
  const key = keyOf(machine, card);
  if (shown.get(key) === id) return;
  shown.set(key, id);
  emit();
}
/** The ask the card shows among `open`: the panel's, else the oldest. */
export function shownAsk(machine: string, card: string, open: readonly HumanAsk[]): HumanAsk | undefined {
  const id = shown.get(keyOf(machine, card));
  return open.find(a => a.id === id) ?? open[0];
}
/** For tests: how many answered asks are remembered. */
export const answeredCount = (): number => answered.size;
/** For tests: the board as Ledge starts. */
export function forgetShownAsks(): void {
  chosen.clear(); shown.clear(); answered.clear();
  emit();
}
