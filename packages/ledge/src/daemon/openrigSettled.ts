import { CARD_LINE_MAX, exactAction, runnerRequest, SHELL, type OpenRigCardDetail } from '@ledge/protocol';
import { PERSON } from './openrigGoals.js';
import { answerOf } from './openrigHuman.js';
import { missionIdOf } from './openrigRequests.js';
import { ENDS, isSweep, movedRow, obj, str, titleOf, type Json, type QueueReader } from './openrigMissions.js';
import { idOf, isPermissionAsk, ms, PERMISSION_QUESTION, tagsOf } from './openrigRowState.js';
import { sentByAnswer } from './openrigSent.js';
import { REROUTED, rerouteIn, UNNAMED_PERSON } from './openrigWords.js';

/**
 * #217: what the person settled that no row of a card's work says: the permissions its seats asked them, and the tasks they attached.
 * OpenRig gives a permission's row neither a mission nor the task it was asked for, and an agent that decides one writes over its answer,
 * so both are read from the journals: who answered, and which task the seat was on when it asked. What they do not say is left out.
 */

/** The permissions read for a card, the latest ones: each may cost a row and its journal. */
const PERMISSIONS_MAX = 50;
const ANSWERED = 'human-answer-recorded: ';
/** The step that closes an ask with the person's own reply. */
const REPLIED = /^(?:direct human reply received|reply from )/;
const cut = (text: string): string => (text.length > CARD_LINE_MAX ? `${text.slice(0, CARD_LINE_MAX - 1)}…` : text);

/** Whether a step on a row sent to the person is theirs: OpenRig does not name whoever acts through Ledge at this terminal. */
export const byPerson = (step: Json): boolean => str(step.actorSession) === PERSON || str(step.actorSession) === UNNAMED_PERSON;
/** The question and the option an answer's step records; no option for words. */
export function recordedIn(step: Json): { questionId: string; optionId: string | null } | null {
  const note = str(step.transitionNote);
  if (!note?.startsWith(ANSWERED)) return null;
  try {
    const o = obj(JSON.parse(note.slice(ANSWERED.length))), questionId = str(o.questionId);
    return questionId ? { questionId, optionId: str(o.optionId) } : null;
  } catch { return null; }
}

export interface SettledPermission { id: string; at: string; question: string; text: string; permission?: 'allowed' | 'refused'; action?: string }

/** What the person themself answered to a permission, by its journal; null when someone else did, or nothing says who. */
function answerOn(row: Json, steps: readonly Json[]): SettledPermission | null {
  const mine = steps.filter(byPerson);
  const last = mine.findLast(s => recordedIn(s)?.questionId === PERMISSION_QUESTION), option = last ? recordedIn(last)!.optionId : null;
  const asked = (Array.isArray(row.humanQuestions) ? row.humanQuestions : []).map(obj).find(o => o.id === PERMISSION_QUESTION);
  const words = answerOf(row.humanAnswers, PERMISSION_QUESTION);
  const said = last ?? (words?.kind === 'words' ? mine.findLast(s => REPLIED.test(str(s.transitionNote) ?? '')) : undefined);
  const text = option ? str((Array.isArray(asked?.options) ? asked.options : []).map(obj).find(o => o.id === option)?.label) ?? option : words?.kind === 'words' ? words.text : null;
  if (!said || !text) return null;
  const tags = tagsOf(row), kind = tags.find(t => t.startsWith('permission-allow-kind:'))?.slice(22);
  /** The row names its two choices; a choice it does not name is read by its own name. */
  const as = !option ? undefined : tags.includes(`permission-reject:${option}`) ? 'refused'
    : tags.includes(`permission-allow:${option}`) && kind ? (kind === 'allow_once' ? 'allowed' : undefined)
      : sentByAnswer({ kind: 'choice', questionId: PERMISSION_QUESTION, optionId: option });
  const ask = { body: str(row.body) ?? '', summary: str(row.summary) ?? '', bodyTruncated: false }, exact = exactAction(ask);
  const action = exact ? (exact.tool && exact.tool !== SHELL ? `${exact.tool} : ${exact.text}` : exact.text) : runnerRequest(ask);
  return { id: idOf(row), at: str(said.ts) ?? '', question: str(asked?.question) ?? titleOf(row), text,
    ...(as === 'allowed' || as === 'refused' ? { permission: as } : {}), ...(action ? { action: cut(action) } : {}) };
}

/** The steps that take a row back from the seat that had claimed it (0.8.1): given back, or its claimant gone. */
const RELEASED = /^(?:unclaimed: |released: claimant generation retired)/;

/** The row a seat was working on at a time, by the board's own rule (`workBySeat`) replayed: among those it had claimed or started, the one
 *  whose `tsUpdated` was the latest. More than one when the journals do not tell which: they do not always say whether a note moved its
 *  row's time. Undefined when a journal that may tell was not read. */
async function workAt(q: QueueReader, rows: Iterable<Json>, seat: string, at: string): Promise<Json[] | undefined> {
  /** Each row the seat had, and the earliest and the latest its `tsUpdated` can have been. */
  const held: { row: Json; from: number; to: number }[] = [];
  for (const r of rows) {
    const record = Array.isArray(r.chainOfRecord) ? r.chainOfRecord : [], created = str(r.tsCreated) ?? '';
    if (created > at || isSweep(r) || str(r.humanIntent) || !(str(r.destinationSession) === seat || record.includes(`${REROUTED}${seat}`))) continue;
    const steps = await q.journal(r);
    if (!steps) return undefined;
    // A row rerouted since was the seat's until then.
    const left = steps.find(s => (str(s.ts) ?? '') > at && rerouteIn(str(s.transitionNote) ?? ''));
    if ((left ? rerouteIn(str(left.transitionNote)!)!.from : str(r.destinationSession)) !== seat) continue;
    const then = steps.filter(s => (str(s.ts) ?? '') <= at), state = str(then.at(-1)?.state) ?? 'pending', claimed = str(r.claimedAt);
    const kept = then.slice(then.findLastIndex(s => RELEASED.test(str(s.transitionNote) ?? '')) + 1);
    if (ENDS.has(state) || state === 'handed-off' || !(kept.some(s => str(s.state) === 'in-progress') || (claimed && claimed <= at))) continue;
    const updated = str(r.tsUpdated);
    // A row that has not moved since then still has the time it had.
    if (updated && updated <= at) { held.push({ row: r, from: ms(updated), to: ms(updated) }); continue; }
    let from = Math.max(ms(created), claimed && claimed <= at ? ms(claimed) : 0), to = from;
    then.forEach((s, i) => {
      const moved = movedRow(s, then[i - 1]), when = ms(str(s.ts));
      if (moved) from = Math.max(from, when);
      if (moved !== false) to = Math.max(to, when);
    });
    held.push({ row: r, from, to });
  }
  const surest = held.reduce<(typeof held)[number] | null>((best, h) => (!best || h.from > best.from ? h : best), null);
  return surest ? held.filter(h => h === surest || h.to > surest.from).map(h => h.row) : [];
}

/** The permissions the person settled for the card's `work`, oldest first. `mailed`: the rows sent to the person since that work began. */
export async function permissionsOf(x: { work: ReadonlyMap<string, Json>; mailed: readonly Json[]; q: QueueReader }): Promise<{ settled: SettledPermission[]; partial: boolean }> {
  const { work, q } = x, settled: SettledPermission[] = [];
  let partial = false;
  const seats = new Set([...work.values()].flatMap(r => [str(r.destinationSession), ...(Array.isArray(r.chainOfRecord) ? r.chainOfRecord.map(c => (str(c)?.startsWith(REROUTED) ? str(c)!.slice(REROUTED.length) : null)) : [])]));
  const asked = x.mailed.filter(r => isPermissionAsk(r.humanQuestions, r) && seats.has(str(r.sourceSession))).sort((a, b) => ms(str(b.tsCreated)) - ms(str(a.tsCreated)));
  const answers: { row: Json; answer: SettledPermission }[] = [];
  for (const listed of asked.slice(0, PERMISSIONS_MAX)) {
    const row = Array.isArray(listed.fieldsElided) ? await q.row(idOf(listed)) : listed, steps = row && await q.journal(row);
    if (!row || !steps) { partial = true; continue; }
    const answer = answerOn(row, steps);
    if (answer) answers.push({ row, answer });
  }
  if (!answers.length) return { settled, partial };
  // Every row that was alive since the first of these asks: still open, or changed after it. A list cut short may hide the seat's task.
  const first = answers.map(a => str(a.row.tsCreated) ?? '').sort()[0]!, before = q.partial();
  const [open, changed] = await Promise.all([q.list('/api/queue/list?state=pending,in-progress,blocked'), q.list(`/api/queue/list?updatedSince=${encodeURIComponent(first)}`)]);
  if (!open || !changed || (!before && q.partial())) return { settled, partial: true };
  const rows = new Map([...work.values(), ...changed, ...open].map(r => [idOf(r), r] as const));
  for (const { row, answer } of answers) {
    const on = await workAt(q, rows.values(), str(row.sourceSession)!, str(row.tsCreated) ?? '');
    // Between tasks of this card and others, nothing is claimed.
    const here = on?.filter(r => work.has(idOf(r))).length ?? 0;
    if (!on || (here > 0 && here < on.length)) partial = true;
    else if (here) settled.push(answer);
  }
  return { settled: settled.sort((a, b) => a.at.localeCompare(b.at)), partial };
}

/** The tasks the person attached to a mission, oldest first, by the journals of its rows. A mission made from a task has the id Ledge
 *  gives that task's. */
export async function attachedTo(mission: string, work: ReadonlyMap<string, Json>, q: QueueReader): Promise<NonNullable<OpenRigCardDetail['attached']>> {
  const out: NonNullable<OpenRigCardDetail['attached']> = [];
  for (const r of work.values()) {
    const added = (await q.journal(r))?.find(s => {
      const note = str(s.transitionNote);
      if (str(s.actorSession) !== PERSON || !note?.startsWith('tags added: ')) return false;
      try { return (JSON.parse(note.slice(12)) as unknown[]).includes(`mission:${mission}`); } catch { return false; }
    });
    if (!added) continue;
    // The person attached the card, which the first row of its chain names; a new mission is named by the row that was tagged.
    const fresh = missionIdOf(titleOf(r), idOf(r)) === mission;
    out.push({ at: str(added.ts) ?? '', title: cut(titleOf(fresh ? r : (await q.walkBack(r)).chain[0]!)), as: fresh ? 'new' : 'existing' });
  }
  return out.sort((a, b) => a.at.localeCompare(b.at));
}
