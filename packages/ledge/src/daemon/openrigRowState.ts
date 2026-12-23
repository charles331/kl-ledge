import { roleOf, type BoardCard, type BoardColumn, type BoardDenied, type BoardKind, type BoardSent, type HumanAsk, type RigSeat } from '@ledge/protocol';
import { ENDS, externalText, handedOn, isExternal, isOpen, isPerson, isSweep, obj, oneLine, onRow, sinceOf, str, titleOf, toPerson, type Json, type QueueReader } from './openrigMissions.js';

/**
 * Where one row of OpenRig's queue stands, and why (#162, D5). The Missions board's cards, a mission's tasks (#217) and Topologie's map
 * (#164) all read it here, so a task never says otherwise than its card, nor on one screen than on the other.
 */

/** D5: open work whose holder has shown no activity this long is « sans activité ». */
export const STALLED_MS = 15 * 60_000;
const NOBODY = 'personne n\'y travaille';
const IDLE = new Set(['idle', 'idle-at-prompt']);
/** OpenRig's escalation of a seat's permission prompt (runner-permissions.js): a decision row to the person, tagged so, whose question id is this. */
const PERMISSION_TAG = 'runner-permission';
export const PERMISSION_QUESTION = 'permission';
/** The row OpenRig makes to carry the person's answer back to the seat that asked: neither a request nor a piece of work. */
const HUMAN_ANSWER_TAG = 'human-answer';

export const tagsOf = (r: Json): string[] => (Array.isArray(r.tags) ? r.tags.filter((t): t is string => typeof t === 'string') : []);
export const idOf = (r: Json): string => str(r.qitemId)!;
export const ms = (iso: string | null | undefined): number => (iso ? Date.parse(iso) || 0 : 0);
export const iso = (t: number): string => new Date(t).toISOString();
/** What a row's place needs of a question to the person: the board has them whole, the map only their rows. */
export type AskOn = Pick<HumanAsk, 'id' | 'createdAt' | 'summary' | 'questions' | 'goalId'>;
export const askText = (a: AskOn): string => oneLine(a.questions[0]?.question ?? a.summary);
export const isAnswer = (r: Json): boolean => tagsOf(r).includes(HUMAN_ANSWER_TAG);
/** The rows a row was ever blocked on, from its journal's `blocked` steps (OpenRig clears `blockedOn` once the wait is over). */
export const blockedOnOf = (steps: readonly Json[]): string[] => steps.flatMap(s => {
  const target = str(s.closureTarget);
  return str(s.state) === 'blocked' && onRow(target) ? [target] : [];
});
/** Whether a question to the person is a permission, by its questions, or by its row's tag when that alone tells it. */
export const isPermissionAsk = (questions: unknown, row: Json | null | undefined): boolean => (Array.isArray(questions) && questions.some(x => obj(x).id === PERMISSION_QUESTION)) || tagsOf(row ?? {}).includes(PERMISSION_TAG);
export const holderOf = (seat: string, node: RigSeat | undefined): NonNullable<BoardCard['holder']> => ({ seat, ...(node ? { activity: node.activity, step: roleOf(node.logicalId) } : {}) });

/** The row each seat works on now, among the open ones: the one it claimed or started that changed last. */
export function workBySeat(open: readonly Json[]): Map<string, Json> {
  const out = new Map<string, Json>();
  for (const r of open) {
    const seat = str(r.destinationSession);
    if (!seat || !(str(r.state) === 'in-progress' || !!str(r.claimedAt)) || isSweep(r) || str(r.humanIntent)) continue;
    const had = out.get(seat);
    if (!had || ms(str(r.tsUpdated)) > ms(str(had.tsUpdated))) out.set(seat, r);
  }
  return out;
}

/** #196: the refusals of the auto mode, by the row each seat is working on (claimed or in progress, not parked on a wait), when that
 *  row has not moved since: a row that moved on after it says the seat went on without it. What the person sent the seat since (`acts`)
 *  is on its way: the refusal is not theirs to settle again until that act lapses (#217). */
export function refusalsOn(seats: Iterable<string>, open: readonly Json[], denied: ((seat: string) => BoardDenied | undefined) | undefined, acts: readonly { sent: BoardSent }[]): Map<string, BoardDenied> {
  const out = new Map<string, BoardDenied>();
  if (!denied) return out;
  const work = workBySeat(open.filter(r => str(r.state) !== 'blocked'));
  for (const seat of seats) {
    const d = denied(seat), on = d && work.get(seat);
    if (!d || !on || acts.some(a => a.sent.seat === seat && ms(a.sent.at) > ms(d.at))) continue;
    if (ms(d.at) > Math.max(ms(str(obj(obj(on.waiting).lastMeaningfulChange).at)), ms(str(on.tsUpdated)))) out.set(idOf(on), d);
  }
  return out;
}

/** How a row ended, as « Livré » says it; null when it ended in a way it does not show. */
export function endedKind(r: Json): BoardKind | null {
  const state = str(r.state), reason = str(r.closureReason);
  if (!ENDS.has(state ?? '') || handedOn(r)) return null;
  return state === 'denied' || reason === 'denied' ? 'denied'
    : state === 'canceled' || reason === 'canceled' ? 'canceled'
      : state === 'done' && reason === 'no-follow-on' ? 'delivered' : null;
}

export interface Place { column: BoardColumn; kind: BoardKind; since: string; waitsOn?: BoardCard['waitsOn']; stalledSince?: string; partial?: true }
export interface PlaceContext {
  q: Pick<QueueReader, 'journal' | 'row'>; now: number;
  node: (seat: string) => RigSeat | undefined;
  /** When the seat was last seen at work, 0 when it never was. */ seenWorking: (seat: string) => number;
  isPermission: (a: AskOn) => boolean;
  /** #196: the auto-mode refusal a seat stopped on, by the row it is working on. */ denied: ReadonlyMap<string, BoardDenied>;
}

/** An open row's place. `mine`: the asks of the person it waits on; `oldestFirst`: they are answered in that order (a mission's, #217). */
export async function placeOf(row: Json, mine: readonly AskOn[], oldestFirst: boolean, x: PlaceContext): Promise<Place> {
  const state = str(row.state) ?? '', blockedOn = str(row.blockedOn), dest = str(row.destinationSession) ?? '';
  const waiting = obj(row.waiting), live = obj(waiting.liveness), needs = obj(live.needsInput), pickup = obj(row.pickup);
  const inputReason = (Number(needs.count) > 0 ? str(needs.reason) : null) ?? (str(pickup.state) === 'needs-input' ? str(pickup.evidence) : null);
  if (mine.length) {
    const a = [...mine].sort((m, n) => (oldestFirst ? m.createdAt.localeCompare(n.createdAt) : n.createdAt.localeCompare(m.createdAt)))[0]!;
    return { column: 'mine', kind: mine.some(x.isPermission) ? 'permission' : mine.some(m => m.goalId) ? 'team_choice' : 'question', since: a.createdAt,
      waitsOn: { kind: 'question', text: askText(a), qitemId: a.id, at: a.createdAt } };
  }
  // #196: what an older reader shows is `<tool> : <action>` on one line; the whole action is the refusal's own.
  const denied = x.denied.get(idOf(row));
  if (denied) return { column: 'mine', kind: 'permission', since: denied.at, waitsOn: { kind: 'question', text: oneLine(`${denied.tool} : ${denied.text}`), at: denied.at } };
  const entered = async (): Promise<Pick<Place, 'since' | 'partial'>> => {
    const steps = await x.q.journal(row);
    return { since: sinceOf(row, steps ?? []), ...(steps ? {} : { partial: true as const }) };
  };
  // A row to the person that is no question of the asks: all that is known is that the mission waits on it.
  if (toPerson(row)) return { column: 'waiting', kind: 'blocked', ...await entered(), waitsOn: { kind: 'row', text: titleOf(row), qitemId: idOf(row) } };
  if (state === 'blocked' && blockedOn && isPerson(blockedOn)) return { column: 'mine', kind: 'question', ...await entered(), waitsOn: { kind: 'question', text: titleOf(row) } };
  if (inputReason && /permission/i.test(inputReason)) return { column: 'mine', kind: 'permission', ...await entered(), waitsOn: { kind: 'question', text: oneLine(inputReason) } };
  if (state === 'blocked' && blockedOn && isExternal(blockedOn)) {
    const due = str(obj(waiting.nextBackstop).dueAt);
    return { column: 'waiting', kind: 'held', ...await entered(), waitsOn: { kind: 'wake', text: externalText(blockedOn), ...(due ? { at: due } : {}) } };
  }
  if (state === 'blocked') {
    const on = blockedOn ? await x.q.row(blockedOn) : null;
    // Who holds the blocking row and its state: the row's own, else OpenRig's word on it; never guessed.
    const blocker = obj(waiting.blocker), told = blockedOn && str(blocker.ref) === blockedOn;
    const holder = (on ? str(on.destinationSession) : null) ?? (told ? str(blocker.owner) : null);
    const its = (on ? str(on.state) : null) ?? (told ? str(blocker.state) : null);
    return { column: 'waiting', kind: 'blocked', ...await entered(), waitsOn: { kind: 'row', text: on ? titleOf(on) : (blockedOn ?? ''),
      ...(blockedOn ? { qitemId: blockedOn } : {}), ...(holder ? { holder } : {}), ...(its ? { state: its } : {}) } };
  }
  if (state === 'pending' && !str(row.claimedAt)) return { column: 'waiting', kind: 'unclaimed', ...await entered(), waitsOn: { kind: 'nobody', text: NOBODY } };
  // Claimed or in progress: « sans activité » when its holder is idle (or stopped) and nothing moved for STALLED_MS.
  const moved = Math.max(ms(str(obj(waiting.lastMeaningfulChange).at) ?? str(row.tsUpdated)), x.seenWorking(dest));
  const node = x.node(dest), idle = !!node && (node.stopped || IDLE.has(node.activity));
  if (idle && moved > 0 && x.now - moved >= STALLED_MS) return { column: 'waiting', kind: 'stalled', since: iso(moved), stalledSince: iso(moved) };
  return { column: 'running', kind: 'working', ...await entered() };
}

/** A place once the person's act was sent to its seat (#217): it waits until that seat is seen back at work. What still waits on the
 *  person stays so. Work and silence say « bloquée », the neutral wait, as nothing yet tells that the seat resumed or gave up. */
export function awaitingSeat<T extends Pick<Place, 'column' | 'kind' | 'since' | 'waitsOn' | 'stalledSince'>>(place: T, at: string): T {
  if (place.column === 'mine') return place;
  if (place.column === 'waiting' && place.kind !== 'stalled') return place;
  const { stalledSince: _, waitsOn: _w, ...rest } = place;
  return { ...rest, column: 'waiting', kind: 'blocked', since: at } as T;
}

/** Whether a task's row is still work to do, or how it ended; null for a row handed on to one not found. */
export function outcomeOf(r: Json): { state: 'done' | 'canceled'; kind?: BoardKind } | 'open' | null {
  if (isOpen(r)) return 'open';
  if (!ENDS.has(str(r.state) ?? '') || str(r.handedOffTo)) return null;
  const kind = endedKind(r);
  // A row that failed, or was closed some other way, has no word of the board: only « done » says that the work was done.
  return { state: kind === 'delivered' || (!kind && str(r.state) === 'done') ? 'done' : 'canceled', ...(kind ? { kind } : {}) };
}
