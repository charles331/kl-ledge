import type { BoardCard, BoardColumn, BoardKind, HumanAsk, OpenRigCardDetail, OpenRigState } from '@ledge/protocol';

/** The Missions board (docs/mockups/ledge-openrig-gate-board-flow.html) as pure functions: columns, what a card offers, the attach
 *  choice. */

export const COLUMNS: readonly BoardColumn[] = ['mine', 'waiting', 'running', 'delivered'];
/** The columns on screen: « Masquer les livrées » takes « Livré » away with its cards, and the others share its space (Guillaume,
 *  2026-12-22: an always empty column was left otherwise). */
export function shownColumns(hideDelivered: boolean): readonly BoardColumn[] {
  return hideDelivered ? COLUMNS.filter(c => c !== 'delivered') : COLUMNS;
}

/** The delays after which a delivered task leaves « Livré » for the archive (docs/mockups/ledge-openrig-board-archive.md §2), 1 day by
 *  default. A setting of the machine's daemon. */
export type ArchiveDelay = { id: '12h' | '1d' | '3d' | '7d'; ms: number };
export const ARCHIVE_DELAYS: readonly ArchiveDelay[] = [
  { id: '12h', ms: 12 * 3_600_000 }, { id: '1d', ms: 24 * 3_600_000 }, { id: '3d', ms: 72 * 3_600_000 }, { id: '7d', ms: 168 * 3_600_000 }
];
/** The choice a daemon's delay reads as: the nearest one, so a value this version does not know still shows. */
export function delayOf(ms: number | undefined): ArchiveDelay {
  if (ms === undefined || !Number.isFinite(ms)) return ARCHIVE_DELAYS[1]!;
  return ARCHIVE_DELAYS.reduce((best, d) => (Math.abs(d.ms - ms) < Math.abs(best.ms - ms) ? d : best));
}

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

/** « Nouvelle mission » in the attach choice: never a mission's id, which starts with a letter or a digit. */
export const NEW_MISSION = '+';
/** The attach form open in the card of a task without a mission (#217): `choice` is a mission's id, `NEW_MISSION`, or empty while nothing
 *  is chosen; `busy` while the machine answers; `error` its last refusal. */
export interface Attaching { machine: string; id: string; choice: string; busy: boolean; error: string | null }
/** The form after a board read: closed once its card is gone or has a mission, and with nothing chosen once the chosen mission is over. */
export function keepAttaching(a: Attaching | null, cards: readonly BoardCard[], missions: ReadonlyArray<{ id: string }>): Attaching | null {
  if (!a || !cards.some(c => c.id === a.id && c.loose)) return null;
  return a.choice === '' || a.choice === NEW_MISSION || missions.some(x => x.id === a.choice) ? a : { ...a, choice: '' };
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

/** The person's own address on OpenRig's rows. */
export const PERSON = 'ledge@external';
/** One line of a card's « Historique »: a note, a question to the person, their answer, a row given to a seat, or a row moved to another
 *  seat since. `title` is missing when the detail does not name the row, `to` when it does not say who first took it. */
export type CardEvent = { at: string; by: string; kind: 'note' | 'ask' | 'answer'; text: string }
  | { at: string; by: string; kind: 'handoff'; title?: string | undefined; to?: string | undefined; state?: string }
  | { at: string; kind: 'moved'; title?: string | undefined; from: string; to: string; reason?: string | undefined };
/** What happened on a card, newest first, from its thread and its rows. A daemon that does not title the rows has the titles of all but
 *  the first in the thread; the first one's is then the card's own (`root`), when the person's request or a single task started it. */
export function eventsOf(d: Pick<OpenRigCardDetail, 'thread' | 'history'>, root?: string): CardEvent[] {
  const titled = d.thread.filter(e => e.kind === 'handoff');
  const given = d.history.flatMap((h, i): CardEvent[] => {
    const j = titled.findIndex(e => e.at === h.at && e.by === h.from && (h.title === undefined || e.text === h.title));
    const said = i === 0 && h.title === undefined ? root : j < 0 ? undefined : titled.splice(j, 1)[0]!.text;
    const title = h.title ?? said;
    // A row to the person is a question, never work given to them. The thread has its words while it is open.
    if (h.to === PERSON && !h.moves) return title === undefined || d.thread.some(e => e.kind === 'ask' && e.by === h.from && e.at === h.at) ? [] : [{ at: h.at, by: h.from, kind: 'ask', text: title }];
    return [{ at: h.at, by: h.from, to: h.moves ? h.first : h.to, state: h.state, kind: 'handoff', title }, ...(h.moves ?? []).map((x): CardEvent => ({ ...x, kind: 'moved', title }))];
  });
  const rest = titled.map((e): CardEvent => ({ at: e.at, by: e.by, kind: 'handoff', title: e.text }));
  const said = d.thread.flatMap((e): CardEvent[] => (e.kind === 'handoff' ? [] : [{ at: e.at, by: e.by, kind: e.kind, text: e.text }]));
  // Within one instant a row is given before anything is said on it.
  return [...given, ...rest, ...said].sort((a, b) => ms(a.at) - ms(b.at)).reverse();
}
/** What of a card its detail depends on: not the updates seen, nor what its seat is doing at this moment. */
const gist = ({ updates: _, holder, ...c }: BoardCard): string => JSON.stringify({ ...c, holder: holder?.seat });
/** Whether a pushed card says more than the one shown before, so that its open panel reads its detail again. Updates that were just seen
 *  (the count goes down) are no news. */
export const cardMoved = (was: BoardCard, now: BoardCard): boolean => now.updates > was.updates || gist(was) !== gist(now);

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
