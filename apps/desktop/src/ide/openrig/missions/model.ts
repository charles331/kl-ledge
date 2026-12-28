import { COORDINATOR_SEAT, exactAction, type BoardCard, type BoardColumn, type BoardKind, type CardTask, type HumanAsk, type OpenRigCardDetail, type OpenRigState, type Pending, type Session } from '@ledge/protocol';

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

export type Gesture = 'wake' | 'reassign' | 'resume' | 'cancel';
/** A gesture that asks for its form (the new agent, a reason) before it goes. */
export type Act = Exclude<Gesture, 'wake'>;
/** The gestures on a whole card, for a daemon that does not know its tasks, only where OpenRig takes them: a blocked card is reassigned
 *  or canceled; a held one has its wait lifted (OpenRig refuses `resume` elsewhere); a silent or untaken one is woken or reassigned. */
export function gesturesOf(card: Pick<BoardCard, 'kind'>): Gesture[] {
  switch (card.kind) {
    case 'blocked': return ['reassign', 'cancel'];
    case 'held': return ['resume'];
    case 'stalled': case 'unclaimed': return ['wake', 'reassign'];
    default: return [];
  }
}
/** The gestures on one task (its « ⋯ » menu): none once it ended, « Lever l'attente » only on a planned wait. */
export function actsOf(task: Pick<CardTask, 'state' | 'kind'>): Act[] {
  if (task.state === 'done' || task.state === 'canceled') return [];
  return [...(task.kind === 'held' ? ['resume' as const] : []), 'reassign', 'cancel'];
}

/** How long a decision that comes in the place of another takes no answer: the second click of a double click, meant for the one before,
 *  never answers it unread. */
export const QUIET_MS = 700;

/** An option that would let the agent go on without asking again: never offered from the board. */
const ALWAYS = /always|toujours|remember|permanent|don.?t ask/i;
const ALLOW = /^(?:allow|yes|oui|approve|accept|proceed|once)(?:[-_ ]once)?$/i, DENY = /^(?:deny|refuse|reject|no|non)(?:[-_ ]once)?$/i;
type AskOption = HumanAsk['questions'][number]['options'][number];
const isAlways = (o: AskOption): boolean => ALWAYS.test(o.id) || ALWAYS.test(o.label);
const reads = (o: AskOption, as: RegExp): boolean => as.test(o.id) || as.test(o.label);
/** OpenRig's id for the question of a permission prompt. */
const PERMISSION_QUESTION = 'permission';
/** Whether an ask is a permission: OpenRig says so by its question. For a daemon that does not know the rows, its card (`older`) says it too,
 *  with a yes and a no to choose from and an action quoted: elsewhere that would take a plain question for one, and leave it unanswerable. */
export function isPermissionAsk(ask: HumanAsk, older: Pick<BoardCard, 'kind'> | null): boolean {
  return ask.questions.some(q => q.id === PERMISSION_QUESTION)
    || (older?.kind === 'permission' && ask.questions.some(q => q.options.some(o => reads(o, ALLOW)) && q.options.some(o => reads(o, DENY))) && exactAction(ask) !== null);
}
/** What a permission offers here: allow once, then refuse, and nothing else (the owner's decision): not one that is for good, nor any other. */
export function permissionOptions(options: readonly AskOption[]): Array<{ id: string; as: 'allow' | 'refuse' }> {
  const kept = options.filter(o => !isAlways(o)).map(o => ({ id: o.id, as: reads(o, ALLOW) ? 'allow' as const : reads(o, DENY) ? 'refuse' as const : null }));
  return (['allow', 'refuse'] as const).flatMap(as => { const one = kept.find(o => o.as === as); return one ? [{ id: one.id, as }] : []; });
}
/** The choices of a permission its agent wrote itself, in prose and with no exact action (docs/mockups/ledge-openrig-board-asks.md, 1):
 *  its own labels, none standing out, and still none that is for good. */
export function writtenOptions(options: readonly AskOption[]): AskOption[] {
  return options.filter(o => !isAlways(o));
}
/** What the session of a seat holds that its « Autoriser une fois » and « Refuser » can answer: a permission shown by its terminal, that
 *  Ledge drives and sees now, and knows whole (`whole`, absent from an older daemon): a command, or a change with its lines. Anything else,
 *  a plan, a form or a harness's own dialog is read and answered in the session. */
export function decidable(s: Session | undefined): Pending | null {
  const p = s?.pending;
  return s && p && !s.offline && s.source !== 'hook_only' && (p.kind === 'permission' || p.kind === 'diff') && p.whole && !p.terminal && (p.kind !== 'diff' || p.body) && !p.mcp && p.source !== 'rpc' ? p : null;
}

/** The agents the write bar offers: the card's holder, its lead, then those of its tasks, without the ones stopped on a permission, whose
 *  prompt would take the text. One stopped on a refusal of the auto mode (#196) is at rest, with no prompt: it is told what to do there. */
export function recipientsOf(x: { card: BoardCard; tasks: readonly CardTask[]; asks: readonly HumanAsk[]; pending: (seat: string) => Pending | undefined; /** The daemon knows the rows. */ perTask: boolean }): string[] {
  const { card, tasks } = x;
  const stuck = new Set([
    ...(card.kind === 'permission' && card.holder ? [card.holder.seat] : []),
    ...tasks.filter(t => t.state === 'mine' && t.kind === 'permission').map(t => t.seat),
    ...x.asks.filter(a => isPermissionAsk(a, x.perTask ? null : card)).map(a => a.from.seat)
  ]);
  if (card.denied && card.holder) stuck.delete(card.holder.seat);
  const all = new Set([card.holder?.seat, card.lead, ...tasks.map(t => t.seat)].filter((s): s is string => !!s && s !== PERSON));
  return [...all].filter(s => { const p = x.pending(s); return !stuck.has(s) && !(p && (p.kind !== 'question' || p.terminal)); });
}

/** An id for what the person sends, kept for its retries. */
export const newId = (): string => (globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`);
/** The person's own address on OpenRig's rows. */
export const PERSON = 'ledge@external';
/** One line of a card's « Historique »: a note, a question to the person, their answer (with the action when it settled a permission), a
 *  row given to a seat, a row moved to another seat since, or a task the person attached to the mission. `title` is missing when the detail does not name the row, `to` when it does not say who first took it. */
export type CardEvent = { at: string; by: string; kind: 'note' | 'ask' | 'answer'; text: string; permission?: 'allowed' | 'refused' | undefined; action?: string | undefined }
  | { at: string; by: string; kind: 'attached'; title: string; as: 'existing' | 'new' }
  | { at: string; by: string; kind: 'handoff'; title?: string | undefined; to?: string | undefined; state?: string }
  | { at: string; kind: 'moved'; title?: string | undefined; from: string; to: string; reason?: string | undefined }
  /** The person saw news of the card, in Ledge or on the phone, which closed it in OpenRig (suivi des demandes 2A). */
  | { at: string; kind: 'seen'; n: number };
/** What happened on a card, newest first, from its thread and its rows. A daemon that does not title the rows has the titles of all but
 *  the first in the thread; the first one's is then the card's own (`root`), when the person's request or a single task started it. */
export function eventsOf(d: Pick<OpenRigCardDetail, 'thread' | 'history' | 'attached' | 'seen'>, root?: string): CardEvent[] {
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
  const said = d.thread.flatMap((e): CardEvent[] => (e.kind === 'handoff' ? [] : [{ ...e, kind: e.kind }]));
  const attached = (d.attached ?? []).map((a): CardEvent => ({ ...a, by: PERSON, kind: 'attached' }));
  const seen = (d.seen ?? []).filter(x => x.ids.length > 0).map((x): CardEvent => ({ at: x.at, kind: 'seen', n: x.ids.length }));
  // Within one instant a row is given before anything is said on it.
  return [...given, ...rest, ...said, ...attached, ...seen].sort((a, b) => ms(a.at) - ms(b.at)).reverse();
}
/** What of a card its detail depends on: not the updates seen, nor what its seat is doing at this moment. */
const gist = ({ updates: _, holder, ...c }: BoardCard): string => JSON.stringify({ ...c, holder: holder?.seat });
/** Whether a pushed card says more than the one shown before, so that its open panel reads its detail again. Updates that were just seen
 *  (the count goes down) are no news. */
export const cardMoved = (was: BoardCard, now: BoardCard): boolean => now.updates > was.updates || gist(was) !== gist(now);

/** A seat as a card names it (docs/mockups/ledge-suivi-demandes.html, card 5 a): the coordinator by its shown name (« Ledge »), any
 *  other seat by its short name with its rig, which the card writes after it in grey. */
export function seatShown(seat: string, coordinatorName: string): { name: string; rig?: string } {
  if (seat === COORDINATOR_SEAT) return { name: coordinatorName };
  const at = seat.indexOf('@');
  return at < 0 ? { name: seat } : { name: seat.slice(0, at), rig: seat.slice(at + 1).split('@')[0]! };
}
/** 4A (card 4): how long the person's request may stay « À prendre » before its card turns amber and says since when. */
export const LATE_MS = 5 * 60_000;
/** The person's request (a card with a lead) that nobody has taken for LATE_MS: not one the person just acted on. */
export const isLate = (c: Pick<BoardCard, 'kind' | 'since' | 'sent' | 'lead' | 'holder'>, now: number = Date.now()): boolean =>
  c.kind === 'unclaimed' && !c.sent && !!c.lead && !!c.holder && now - ms(c.since) >= LATE_MS;

/** A seat's short name (`dev-2@ledge-dev` → `dev-2`). */
export const seatName = (seat: string): string => seat.split('@')[0] || seat;
/** The names of a choice of seats: short, but whole where two rigs have a seat of the same name. */
export function seatLabels(seats: readonly string[]): (seat: string) => string {
  const seen = new Map<string, number>();
  for (const s of new Set(seats)) seen.set(seatName(s), (seen.get(seatName(s)) ?? 0) + 1);
  return seat => ((seen.get(seatName(seat)) ?? 0) > 1 ? seat : seatName(seat));
}
/** Who a task of `seat` can be given to: the other running seats, those of its own rig first. */
export function othersThan(seat: string, seats: readonly string[]): string[] {
  const rig = seat.slice(seat.indexOf('@')), home = (s: string) => (s.endsWith(rig) ? 0 : 1);
  return seats.filter(s => s !== seat).sort((a, b) => home(a) - home(b));
}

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
