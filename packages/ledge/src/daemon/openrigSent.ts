import type { BoardSent, HumanAnswer } from '@ledge/protocol';
import { isSystemNote, str, type Json, type QueueReader } from './openrigMissions.js';
import { idOf, isPermissionAsk, iso, ms, PERMISSION_QUESTION, STALLED_MS, tagsOf, toPerson, workBySeat } from './openrigRowState.js';

/**
 * #217: what the person sent a seat (an answer, a permission, a wake…), remembered so that the card says it until the seat is really
 * seen back at work. It is a memory of this daemon only, lost with it: the queue then says where the work stands, as before.
 */

/** Acts remembered at once: each lasts STALLED_MS at most, so only a burst reaches it; the oldest goes first. */
const SENT_MAX = 200;

export type SentWhat = BoardSent['what'];
/** Whom an ask came from, and the work it stopped: the open row it was shown on, else the mission it was asked for. */
export interface AskPlace { seat: string; row?: string; mission?: string }
interface Entry extends Partial<AskPlace> {
  /** The row or the seat the person acted on. */ target: { row: string } | { seat: string };
  at: number; what: SentWhat;
  /** The seat was already at work when the act was sent, and has not been seen to stop since. */ already: boolean;
}
/** What one read of the board saw, against which the acts are checked. */
export interface SentRead {
  q: QueueReader; now: number;
  /** The rows still open, and every row read. */ open: readonly Json[]; rows: Iterable<Json>;
  /** Whether each seat is at work. */ working: ReadonlyMap<string, boolean>;
  /** When OpenRig was asked for those activities. */ observedAt: number;
}

/** What an answer to a question says it was: a permission given or refused by one of its choices, else an answer. Marking a piece of news
 *  seen sends nothing. */
const GIVEN = new Set(['oui', 'yes', 'allow']), REFUSED = new Set(['non', 'no', 'deny']);
export function sentByAnswer(a: HumanAnswer): SentWhat | undefined {
  if (a.kind === 'seen') return undefined;
  const option = a.kind === 'choice' && a.questionId === PERMISSION_QUESTION ? a.optionId.toLowerCase() : '';
  return GIVEN.has(option) ? 'allowed' : REFUSED.has(option) ? 'refused' : 'answered';
}

/** A step the seat made itself. The queue also signs with a seat what it does on its own (a wait it lifts when a row closes). */
const byHand = (s: Json, seat: string): boolean => {
  const note = str(s.transitionNote);
  return str(s.actorSession) === seat && (!note || note === 'claimed' || !isSystemNote(note));
};

export function createSent(now: () => number) {
  const entries = new Map<string, Entry>();
  /** From the last read: the asks shown, each open row's seat, the row each seat works on, and the seats at work. */
  let asks: ReadonlyMap<string, AskPlace> = new Map(), seats = new Map<string, string>(), work = new Map<string, string>(), working: ReadonlyMap<string, boolean> = new Map();

  const add = (key: string, e: Omit<Entry, 'already'>): void => {
    // A seat stopped on a permission was not at work, whatever the last read saw of it before.
    const stopped = e.what === 'allowed' || e.what === 'refused';
    entries.delete(key);
    entries.set(key, { ...e, already: !stopped && !!e.seat && working.get(e.seat) === true });
    while (entries.size > SENT_MAX) entries.delete(entries.keys().next().value!);
  };
  const sent = (row: string, what: SentWhat, at = now()): void => {
    const seat = seats.get(row);
    add(`row:${row}`, { target: { row }, what, at, ...(asks.get(row) ?? (seat ? { seat, row } : {})) });
  };
  const sentTo = (seat: string, what: SentWhat, at = now()): void => {
    const row = work.get(seat);
    add(`seat:${seat}`, { target: { seat }, what, at, seat, ...(row ? { row } : {}) });
  };

  /** Where an act went when no read had seen its row: a daemon that just started. Undefined when nothing says it. */
  const locate = async (e: Entry, r: SentRead, by: ReadonlyMap<string, Json>): Promise<AskPlace | undefined> => {
    const at = (seat: string | null): AskPlace | undefined => { const w = seat ? by.get(seat) : undefined; return seat && w ? { seat, row: idOf(w) } : undefined; };
    if ('seat' in e.target) return at(e.target.seat);
    const asked = e.target.row, row = await r.q.row(asked);
    if (!row) return undefined;
    if (!toPerson(row)) return { seat: str(row.destinationSession) ?? '', row: idOf(row) };
    const seat = str(row.sourceSession) ?? '';
    if (isPermissionAsk(row.humanQuestions, row)) return at(seat);
    // The row that waited on the question says so, now or in its journal.
    for (const o of r.open) {
      if (str(o.destinationSession) !== seat) continue;
      if (str(o.blockedOn) === asked || (await r.q.journal(o))?.some(s => str(s.closureTarget) === asked)) return { seat, row: idOf(o) };
    }
    const mission = tagsOf(row).find(t => t.startsWith('mission:') && t.length > 8)?.slice(8);
    return mission ? { seat, mission } : undefined;
  };

  /** Ends the acts this read settles: their seat was seen at work since, moved a row it holds, no longer has the work, or stayed silent
   *  for STALLED_MS. */
  const check = async (r: SentRead): Promise<void> => {
    if (!entries.size) return;
    const by = workBySeat(r.open), open = new Map(r.open.map(o => [idOf(o), o] as const)), rows = [...r.rows];
    for (const [key, e] of [...entries]) {
      if (r.now - e.at >= STALLED_MS) { entries.delete(key); continue; }
      if (!e.row && !e.mission) Object.assign(e, await locate(e, r, by));
      const { seat } = e;
      if (!seat) continue;
      if (r.observedAt > e.at && r.working.has(seat)) {
        if (!r.working.get(seat)) e.already = false;
        else if (!e.already) { entries.delete(key); continue; }
      }
      const held = e.row ? open.get(e.row) : undefined;
      if (e.row && (!held || str(held.destinationSession) !== seat)) { entries.delete(key); continue; }
      for (const row of rows) {
        if (str(row.destinationSession) !== seat || ms(str(row.tsUpdated)) <= e.at) continue;
        if ((await r.q.journal(row))?.some(s => ms(str(s.ts)) > e.at && byHand(s, seat))) { entries.delete(key); break; }
      }
    }
  };

  /** Keeps what the next act needs to know of this read. */
  const keep = (r: SentRead, shown: ReadonlyMap<string, AskPlace>): void => {
    asks = shown; working = r.working;
    seats = new Map(r.open.filter(o => !toPerson(o)).map(o => [idOf(o), str(o.destinationSession) ?? ''] as const));
    work = new Map([...workBySeat(r.open)].map(([seat, o]) => [seat, idOf(o)] as const));
  };

  /** The acts still standing, the latest first, each with the open row or the mission it concerns. */
  const standing = (): { row?: string; mission?: string; sent: BoardSent }[] => [...entries.values()]
    .filter(e => !!e.seat && (!!e.row || !!e.mission) && now() - e.at < STALLED_MS).sort((a, b) => b.at - a.at)
    .map(e => ({ ...(e.row ? { row: e.row } : { mission: e.mission }), sent: { at: iso(e.at), seat: e.seat!, what: e.what } }));

  return { sent, sentTo, check, keep, standing };
}
