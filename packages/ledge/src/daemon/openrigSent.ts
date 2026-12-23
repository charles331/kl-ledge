import type { BoardSent, HumanAnswer } from '@ledge/protocol';
import { byHand, str, toPerson, type Json, type QueueReader } from './openrigMissions.js';
import { blockedOnOf, idOf, isPermissionAsk, iso, ms, PERMISSION_QUESTION, STALLED_MS, tagsOf, workBySeat } from './openrigRowState.js';

/**
 * #217: what the person sent a seat (an answer, a permission, a wake…), remembered so that the card says it until the seat is really
 * seen back at work. It is a memory of this daemon only, lost with it: the queue then says where the work stands, as before.
 */

/** Acts remembered at once: each lasts STALLED_MS at most, so only a burst reaches it; the oldest goes first. */
const SENT_MAX = 200;

export type SentWhat = BoardSent['what'];
/** The seat an act is for, and its work: the open row that waited, with its holder; else the seat that asked, with its mission. */
export interface AskPlace { seat: string; row?: string; mission?: string }
/** An act the seat has not answered yet by working, with the open row it concerns, or its mission when no row is known. */
export interface StandingAct { row?: string; mission?: string; sent: BoardSent }
/** The row an act is on: its own, else the one its seat works on within the mission (`workBySeat`). Undefined when that seat took none there.
 *  The card, its detail and the map all ask it here, so none leaves a task « sans activité » that another says was answered. */
export function rowOfAct(a: StandingAct, open: readonly Json[], missionOf: (r: Json) => string | null | undefined): string | undefined {
  if (a.row) return a.row;
  const on = a.mission ? workBySeat(open.filter(r => str(r.destinationSession) === a.sent.seat && missionOf(r) === a.mission)).get(a.sent.seat) : undefined;
  return on && idOf(on);
}
/** The latest act on each row; `acts` come latest first, as `standing` gives them. */
export function actsByRow(acts: readonly StandingAct[], open: readonly Json[], missionOf: (r: Json) => string | null | undefined): Map<string, BoardSent> {
  const out = new Map<string, BoardSent>();
  for (const a of acts) { const row = rowOfAct(a, open, missionOf); if (row && !out.has(row)) out.set(row, a.sent); }
  return out;
}
interface Entry extends Partial<AskPlace> {
  /** The row or the seat the person acted on. */ target: { row: string } | { seat: string };
  at: number; what: SentWhat;
}
/** What one read of the board saw, against which the acts are checked. */
export interface SentRead {
  q: QueueReader; now: number;
  /** The rows still open, and every row read. */ open: readonly Json[]; rows: Iterable<Json>;
  /** Whether each seat is at work. */ working: ReadonlyMap<string, boolean>;
  /** When OpenRig was asked for those activities. */ observedAt: number;
}

/** The choices of a permission: OpenRig's own (`allow`, `deny`) for a harness's prompt; for a runner's, the ids its agent gave, usually named
 *  after their kind (0.8.1, runner-permissions.js). One given for good is not « once », so it reads as an answer. */
const GIVEN = new Set(['oui', 'yes', 'allow', 'allowed', 'allow_once', 'approve', 'approved', 'proceed_once']);
const REFUSED = new Set(['non', 'no', 'deny', 'denied', 'reject', 'rejected', 'reject_once', 'reject_always', 'refuse', 'refused', 'decline', 'declined']);
/** What an answer to a question says it was: a permission given or refused by one of its choices, else an answer. Marking a piece of news
 *  seen sends nothing. */
export function sentByAnswer(a: HumanAnswer): SentWhat | undefined {
  if (a.kind === 'seen') return undefined;
  const option = a.kind === 'choice' && a.questionId === PERMISSION_QUESTION ? a.optionId.toLowerCase().replaceAll('-', '_') : '';
  return GIVEN.has(option) ? 'allowed' : REFUSED.has(option) ? 'refused' : 'answered';
}

export function createSent(now: () => number) {
  const entries = new Map<string, Entry>();
  /** From the last read: the asks shown, each open row's seat, and the row each seat works on. */
  let asks: ReadonlyMap<string, AskPlace> = new Map(), seats = new Map<string, string>(), work = new Map<string, string>();

  const add = (key: string, e: Entry): void => {
    entries.delete(key);
    entries.set(key, e);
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
    const work = r.open.filter(o => !toPerson(o));
    let waited = work.find(o => str(o.blockedOn) === asked);
    for (const o of work) { if (waited) break; if (blockedOnOf(await r.q.journal(o) ?? []).includes(asked)) waited = o; }
    if (waited) return { seat: str(waited.destinationSession) ?? '', row: idOf(waited) };
    const mission = tagsOf(row).find(t => t.startsWith('mission:') && t.length > 8)?.slice(8);
    return mission ? { seat, mission } : undefined;
  };

  /** Ends the acts this read settles: their seat is at work since, moved a row it holds, no longer has the work, or stayed silent
   *  for STALLED_MS. */
  const check = async (r: SentRead): Promise<void> => {
    if (!entries.size) return;
    const by = workBySeat(r.open), open = new Map(r.open.map(o => [idOf(o), o] as const)), rows = [...r.rows];
    for (const [key, e] of [...entries]) {
      if (r.now - e.at >= STALLED_MS) { entries.delete(key); continue; }
      if (!e.row && !e.mission) Object.assign(e, await locate(e, r, by));
      const { seat } = e;
      if (!seat) continue;
      // Only a state taken after the act tells what the seat did with it, whether or not it was at work before.
      if (r.observedAt > e.at && r.working.get(seat)) { entries.delete(key); continue; }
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
    asks = shown;
    seats = new Map(r.open.filter(o => !toPerson(o)).map(o => [idOf(o), str(o.destinationSession) ?? ''] as const));
    work = new Map([...workBySeat(r.open)].map(([seat, o]) => [seat, idOf(o)] as const));
  };

  /** The acts still standing, the latest first, each with the open row or the mission it concerns. */
  const standing = (): StandingAct[] => [...entries.values()]
    .filter(e => !!e.seat && (!!e.row || !!e.mission) && now() - e.at < STALLED_MS).sort((a, b) => b.at - a.at)
    .map(e => ({ ...(e.row ? { row: e.row } : { mission: e.mission }), sent: { at: iso(e.at), seat: e.seat!, what: e.what } }));

  return { sent, sentTo, check, keep, standing };
}
