import type { BoardCard, BoardColumn, BoardKind, HumanAsk, OpenRigState } from '@ledge/protocol';

/** The Missions board (docs/mockups/ledge-openrig-gate-board-flow.html) as pure functions: columns, lanes, what a card offers. */

export const COLUMNS: readonly BoardColumn[] = ['mine', 'waiting', 'running', 'delivered'];

/** How pressing a card of « À toi » is when no ask says it: a seat stopped on a permission first, then a question, then a team choice. */
const KIND_RANK: Partial<Record<BoardKind, number>> = { permission: 0, question: 1, team_choice: 2 };
const URGENCY: Record<HumanAsk['priority'], number> = { critical: 0, urgent: 1, routine: 2 };
const ms = (iso: string): number => Date.parse(iso) || 0;

/** The urgency of a card from the asks it waits on (the most pressing one), for `boardColumns`. */
export const urgencyFrom = (asks: readonly HumanAsk[]) => (c: BoardCard): number =>
  Math.min(3, ...c.asks.map(id => { const a = asks.find(x => x.id === id); return a ? URGENCY[a.priority] : 3; }));

/** The cards by column. « À toi »: the most urgent first (`urgency`, then the kind), then the one waiting longest; « En attente » and
 *  « En cours »: the oldest first; « Livré »: the latest first. `hideDelivered` empties « Livré » (« Masquer les livrées »). */
export function boardColumns(cards: readonly BoardCard[], hideDelivered: boolean, urgency: (c: BoardCard) => number = () => 0): Record<BoardColumn, BoardCard[]> {
  const out: Record<BoardColumn, BoardCard[]> = { mine: [], waiting: [], running: [], delivered: [] };
  for (const c of cards) if (!(hideDelivered && c.column === 'delivered')) out[c.column].push(c);
  out.mine.sort((a, b) => urgency(a) - urgency(b) || (KIND_RANK[a.kind] ?? 3) - (KIND_RANK[b.kind] ?? 3) || ms(a.since) - ms(b.since));
  out.waiting.sort((a, b) => ms(a.since) - ms(b.since));
  out.running.sort((a, b) => ms(a.since) - ms(b.since));
  out.delivered.sort((a, b) => ms(b.since) - ms(a.since));
  return out;
}

/** A row of the board: the coordinator's (`id` null: the requests no team has yet), then one per mission. */
export interface Lane { id: string | null; title: string | null; cards: BoardCard[] }
export function lanesOf(cards: readonly BoardCard[], missions: ReadonlyArray<{ id: string; title: string }>): Lane[] {
  const lanes: Lane[] = [{ id: null, title: null, cards: [] }, ...missions.map(m => ({ id: m.id, title: m.title, cards: [] as BoardCard[] }))];
  for (const c of cards) {
    const id = c.mission ?? null;
    let lane = lanes.find(l => l.id === id);
    if (!lane) { lane = { id, title: id, cards: [] }; lanes.push(lane); }
    lane.cards.push(c);
  }
  return lanes;
}

export type ReplyMode = 'answer' | 'comment' | 'say_now' | 'relaunch';
/** The reply field's modes for a card: « Répondre » with an open ask, « Commenter » always, « Dire maintenant » to a holder still on
 *  the work, « Relancer » to a holder (a new row for them). */
export function replyModes(card: BoardCard): ReplyMode[] {
  const out: ReplyMode[] = [];
  if (card.column === 'mine' && card.asks.length > 0) out.push('answer');
  out.push('comment');
  if (card.holder && card.column !== 'delivered') out.push('say_now');
  if (card.holder) out.push('relaunch');
  return out;
}

export type Gesture = 'goto' | 'wake' | 'reassign' | 'resume' | 'cancel';
/** The card a row id leads to: the card itself, or the card one of whose asks it is. */
export const cardOfRow = (cards: readonly BoardCard[], qitemId: string | undefined): BoardCard | undefined =>
  qitemId === undefined ? undefined : cards.find(c => c.id === qitemId) ?? cards.find(c => c.asks.includes(qitemId));

/** The unblock gestures a card offers, only where OpenRig takes them: a blocked card goes to what blocks it (when that is on the board),
 *  is reassigned or canceled; a held card has its wait lifted (OpenRig refuses `resume` elsewhere); a dropped or unclaimed card is
 *  woken or reassigned. A card waiting on the person is answered, not unblocked; one that moves needs nothing. */
export function gesturesOf(card: BoardCard, cards: readonly BoardCard[]): Gesture[] {
  switch (card.kind) {
    case 'blocked': return [...(cardOfRow(cards, card.waitsOn?.qitemId) ? ['goto' as const] : []), 'reassign', 'cancel'];
    case 'held': return ['resume'];
    case 'stalled': case 'unclaimed': return ['wake', 'reassign'];
    default: return [];
  }
}

/** A seat's short name (`dev-2@ledge-dev` → `dev-2`). */
export const seatName = (seat: string): string => seat.split('@')[0] || seat;

/**
 * The seats « Un agent précis » offers (#194): the machine's started seats, rig by rig then by name, kept by the same test as the
 * daemon's `seatRunning`, so a seat listed here is one the request is not refused for.
 */
export function runningSeats(state: OpenRigState | null): string[] {
  const seats = new Set<string>();
  for (const r of state?.rigs ?? []) for (const n of r.nodes) {
    if (n.session && !n.stopped && n.lifecycleState !== 'stopped' && n.sessionStatus !== 'stopped') seats.add(n.session);
  }
  const rigOf = (s: string) => s.slice(s.indexOf('@') + 1);
  return [...seats].sort((a, b) => rigOf(a).localeCompare(rigOf(b)) || a.localeCompare(b));
}
