import { CARD_LINE_MAX, CARD_REPORT_MAX, CARD_REPORTS_MAX, CARD_TEXT_MAX, type CardReport, type CardRequest, type CardTask, type HumanAsk, type OpenRigCardDetail } from '@ledge/protocol';
import { PERSON } from './openrigGoals.js';
import { answerOf } from './openrigHuman.js';
import { withoutMissionLine } from './openrigRequests.js';
import { delegates, ENDS, holderNotes, isPerson, isSweep, isSystemNote, obj, oneLine, saidIn, str, titleOf, toPerson, type Json, type QueueReader } from './openrigMissions.js';
import { isDrop, outcomeIn } from './openrigWords.js';
import { awaitingSeat, blockedOnOf, idOf, isAnswer, isPermissionAsk, outcomeOf, type Place } from './openrigRowState.js';
import { byPerson, recordedIn, type SettledPermission } from './openrigSettled.js';

/**
 * #217: what a card's panel shows of its mission beyond the thread: its tasks, and what the person asked and answered. Everything is
 * read from the queue's rows and journals; nothing is written or summed up here.
 */

const cutTo = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
/** The complements and answers kept, the latest ones. */
const SAID_MAX = 50;
const whole = (text: string): string => cutTo(text, CARD_TEXT_MAX);
/** A row the person made for a seat to work on, not a step of a chain nor the answer to a question. */
const isRequest = (r: Json): boolean => str(r.sourceSession) === PERSON && !str(r.handedOffFrom) && !toPerson(r) && !isAnswer(r);

export interface TasksInput {
  /** The rows of the card's own work, each chain whole, by id. */ rows: ReadonlyMap<string, Json>;
  q: QueueReader;
  /** Whose work a row is: null for a row that is no one's task (OpenRig's own, or hidden inside the operator's rigs). */ owner: (r: Json) => Promise<{ loose: boolean } | null>;
  /** An open row's place, as the board has it. */ place: (r: Json, chain: ReadonlySet<string>) => Promise<Place>;
  /** When the person's act on a row was sent, while its seat is not back at work. */ sentAt: (row: string) => string | undefined;
}

/** The tasks of a card, newest first: the last row of each chain of handoffs, a delegated row being the start of its own. */
export async function tasksOf(x: TasksInput): Promise<{ tasks: CardTask[]; partial: boolean }> {
  const tasks: CardTask[] = [];
  let partial = false;
  /** Whether a request's work was given to another row of the card: the one it waits on, or once ended one it waited on, that its seat
   *  delegated as the board reads it. */
  const gaveOut = async (r: Json, open: boolean): Promise<boolean> => {
    const on = str(r.blockedOn), waits = open ? (str(r.state) === 'blocked' && on ? [on] : []) : blockedOnOf(await x.q.journal(r) ?? []);
    return waits.some(id => { const to = x.rows.get(id); return !!to && !toPerson(to) && delegates(r, to); });
  };
  const next = new Set([...x.rows.values()].map(r => str(r.handedOffFrom)));
  for (const r of x.rows.values()) {
    const id = idOf(r);
    if (next.has(id) || toPerson(r) || isAnswer(r)) continue;
    const outcome = outcomeOf(r);
    if (!outcome) continue;
    // The person's request is a task of the seat that did it, or does it; not when it waits, or waited, on what it delegated.
    if (isRequest(r) && await gaveOut(r, outcome === 'open')) continue;
    const owner = await x.owner(r);
    if (!owner) continue;
    const chain = new Set([id]);
    for (let from = str(r.handedOffFrom); from && x.rows.has(from) && !chain.has(from); from = str(x.rows.get(from)!.handedOffFrom)) chain.add(from);
    const steps = await x.q.journal(r);
    if (!steps) partial = true;
    const note = holderNotes(r, steps ?? []).at(-1)?.text;
    const base = { id, title: cutTo(titleOf(r), CARD_LINE_MAX), seat: str(r.destinationSession) ?? '', ...(owner.loose ? { loose: true as const } : {}) };
    const said = (text: string | null | undefined) => (text ? { text: cutTo(oneLine(text), CARD_LINE_MAX) } : {});
    if (outcome !== 'open') { tasks.push({ ...base, ...outcome, at: str(r.tsUpdated) ?? '', ...said(outcomeIn(str(r.resolution), (steps ?? []).flatMap(s => str(s.transitionNote) ?? [])) ?? note) }); continue; }
    const at = x.sentAt(id), found = await x.place(r, chain), place = at ? awaitingSeat(found, at) : found;
    if (place.partial) partial = true;
    // « Personne » is what its kind already says.
    const waits = place.waitsOn && place.waitsOn.kind !== 'nobody' ? place.waitsOn.text : note;
    tasks.push({ ...base, state: place.column === 'delivered' ? 'done' : place.column, kind: place.kind, at: place.since, ...said(waits) });
  }
  tasks.sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id));
  return { tasks, partial };
}

type Answer = CardRequest['answers'][number];
/** The words of an answered question, as its option or the person wrote them; null while it waits. */
export function answerText(qn: HumanAsk['questions'][number]): string | null {
  const a = qn.answer;
  return !a ? null : a.kind === 'words' ? a.text : qn.options.find(o => o.id === a.id)?.label ?? a.id;
}

/** What the person answered to one question row, with the time its journal gives each answer. `replies`: the rows that carried answers back. */
async function answersOn(row: Json, q: QueueReader, replies: () => Promise<readonly Json[]>): Promise<{ id: string; answer: Answer }[]> {
  const steps = await q.journal(row) ?? [], updated = str(row.tsUpdated) ?? '';
  const out = (Array.isArray(row.humanQuestions) ? row.humanQuestions : []).map(obj).flatMap(o => {
    const id = str(o.id), question = str(o.question), answer = id && question ? answerOf(row.humanAnswers, id) : null;
    if (!id || !question || !answer) return [];
    const options = (Array.isArray(o.options) ? o.options : []).map(obj).map(p => ({ id: str(p.id) ?? '', label: str(p.label) ?? '', recommended: false }));
    const at = steps.findLast(s => recordedIn(s)?.questionId === id);
    // Another registered person may answer in their place.
    if (at && !byPerson(at)) return [];
    return [{ id: `${idOf(row)}\n${id}`, answer: { at: str(at?.ts) ?? updated, question, text: answerText({ id, question, options, answer })! } }];
  });
  if (out.length || !ENDS.has(str(row.state) ?? '')) return out;
  // Words given to a question with no choices are kept only in the row that carried them back; OpenRig's own lines follow a rule.
  return (await replies()).filter(r => str(r.replyTo) === idOf(row) && str(r.sourceSession) === PERSON).map(r => {
    const body = str(r.body) ?? '', foot = body.lastIndexOf('\n\n---\n');
    return { id: idOf(row), answer: { at: str(r.tsCreated) ?? updated, question: titleOf(row), text: (foot < 0 ? body : body.slice(0, foot)).trim() } };
  }).filter(a => a.answer.text);
}

/** The person's decisions on a row a seat parked on them: the step that lifts the park says it, the park's own note asked for it. */
function parkedAnswers(row: Json, steps: readonly Json[]): Answer[] {
  const out: Answer[] = [];
  let asked: string | null = null;
  for (const s of steps) {
    const target = str(s.closureTarget), note = str(s.transitionNote);
    if (str(s.state) === 'blocked' && target && isPerson(target)) { asked = note && !isSystemNote(note) ? note : titleOf(row); continue; }
    const said = asked && str(s.state) !== 'blocked' && !isDrop(note) ? saidIn(s) : null;
    if (asked && said?.by === PERSON) out.push({ at: str(s.ts) ?? '', question: asked, text: said.text });
    if (str(s.state) !== 'blocked') asked = null;
  }
  return out;
}

/** The person's requests among the rows, and their answers: to `questions` (question rows by id), to the open `asks`, to parked rows and
 *  to permissions (`settled`, found apart: their rows do not say by themselves who answered).
 *  Undefined when the person asked nothing here. */
export async function requestOf(x: { rows: ReadonlyMap<string, Json>; questions: Iterable<string>; asks: readonly HumanAsk[]; settled: readonly SettledPermission[]; q: QueueReader }): Promise<{ request?: CardRequest; partial: boolean }> {
  let partial = false;
  const asked = [...x.rows.values()].filter(isRequest).sort((a, b) => (str(a.tsCreated) ?? '').localeCompare(str(b.tsCreated) ?? '') || idOf(a).localeCompare(idOf(b)));
  if (!asked.length) return { partial };
  const said = (r: Json) => ({ at: str(r.tsCreated) ?? '', text: whole(withoutMissionLine(str(r.body) ?? '') || titleOf(r)) });
  const answers = new Map<string, Answer>();
  let replies: Promise<readonly Json[]> | undefined;
  const carried = () => replies ??= x.q.list('/api/queue/list?tag=human-answer').then(l => { if (!l) partial = true; return l ?? []; });
  for (const id of new Set(x.questions)) {
    const row = await x.q.row(id);
    if (!row) { if (x.q.failed(id)) partial = true; continue; }
    if (!isPerson(str(row.destinationSession) ?? '') || str(row.humanIntent) === 'update' || isSweep(row) || isPermissionAsk(row.humanQuestions, row)) continue;
    for (const a of await answersOn(row, x.q, carried)) answers.set(a.id, a.answer);
  }
  for (const a of x.asks) if (!isPermissionAsk(a.questions, null)) for (const qn of a.questions) {
    const text = answerText(qn), key = `${a.id}\n${qn.id}`;
    if (text !== null && !answers.has(key)) answers.set(key, { at: a.updatedAt, question: qn.question, text });
  }
  for (const r of x.rows.values()) {
    const steps = await x.q.journal(r);
    if (!steps) partial = true; else parkedAnswers(r, steps).forEach((a, i) => answers.set(`${idOf(r)}\npark ${i}`, a));
  }
  for (const { id, ...a } of x.settled) answers.set(id, a);
  return { partial, request: {
    ...said(asked[0]!), followups: asked.slice(1).slice(-SAID_MAX).map(said),
    answers: [...answers.values()].map(a => ({ ...a, question: whole(a.question), text: whole(a.text) })).sort((a, b) => a.at.localeCompare(b.at)).slice(-SAID_MAX)
  } };
}

/** The most bytes a card's detail takes on the wire, far under the 4 MiB of a frame: a frame over it closes the connection, and one
 *  character may take six bytes once in JSON. */
export const DETAIL_BYTES = 512 * 1024;
/** What a text takes in a JSON frame, its quotes left out. */
const wireBytes = (text: string): number => Buffer.byteLength(JSON.stringify(text)) - 2;
/** The first `max` units of a text, never half of a character written in two (an emoji). */
const headOf = (text: string, max: number): string => text.slice(0, /[\uD800-\uDBFF]/.test(text.charAt(max - 1)) && max < text.length ? max - 1 : max);
/** The longest start of a text that takes at most `bytes` on the wire. */
function fitting(text: string, bytes: number): string {
  let low = 0, high = text.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (wireBytes(headOf(text, mid)) <= bytes) low = mid; else high = mid - 1;
  }
  return headOf(text, low);
}

/** What the agents reported to the person, from the news rows of a card, newest first; one that OpenRig gave without its body has only its
 *  title. The caller says when there are more than `CARD_REPORTS_MAX`. */
export function reportsOf(news: Iterable<Json>): CardReport[] {
  return [...news].map((r): CardReport => {
    const title = cutTo(titleOf(r), CARD_LINE_MAX), body = str(r.body);
    const cut = body ? body.length > CARD_REPORT_MAX : Array.isArray(r.fieldsElided) && r.fieldsElided.includes('body');
    return { id: idOf(r), at: str(r.tsCreated) ?? '', by: str(r.sourceSession) ?? '', title, text: headOf(body ?? title, CARD_REPORT_MAX), ...(cut ? { cut: true as const } : {}) };
  }).sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id)).slice(0, CARD_REPORTS_MAX);
}

/**
 * A detail within `DETAIL_BYTES`, whatever its lists hold: first what the panel starts from (the first request, the first row, the tasks,
 * the deliverables), then what was said, given, answered and reported, the newest first. Past the budget, a report is cut, then has only
 * its title, and says so itself; anything older is left out, and `cut` says it.
 */
export function withinBudget<T extends Omit<OpenRigCardDetail, 'type' | 'requestId'>>(d: T): { detail: T; cut: boolean } {
  let left = DETAIL_BYTES, cut = false;
  const fits = (x: unknown): boolean => {
    const size = Buffer.byteLength(JSON.stringify(x));
    if (size <= left) { left -= size; return true; }
    // Nothing older goes in after it: a list has no hole.
    left = 0; cut = true;
    return false;
  };
  const { request } = d, first = d.history[0], thread = d.thread.map(e => ({ ...e, text: whole(e.text) }));
  if (request) fits({ at: request.at, text: request.text });
  if (first) fits(first);
  const tasks = d.tasks?.filter(fits), proofs = d.proofs.filter(fits), attached = d.attached?.filter(fits);
  const kept = new Set<object>(first ? [first] : []), reports = new Map<object, CardReport>();
  const report = (r: CardReport): void => {
    const size = wireBytes(r.text), text = size <= left ? r.text : fitting(r.text, left);
    left -= Math.min(size, left);
    reports.set(r, text === r.text ? r : { ...r, text: text || r.title, cut: true as const });
  };
  // The lines of a moment go before the report they tell of.
  const said = [...thread, ...d.history.slice(1), ...(request ? [...request.followups, ...request.answers] : [])];
  const dated = [...said.map(x => ({ at: x.at, x, report: undefined })), ...(d.reports ?? []).map(r => ({ at: r.at, x: r, report: r }))];
  for (const e of dated.sort((a, b) => b.at.localeCompare(a.at))) { if (e.report) report(e.report); else if (fits(e.x)) kept.add(e.x); }
  const has = (x: object): boolean => kept.has(x);
  return { cut, detail: {
    ...d, thread: thread.filter(has), history: d.history.filter(has), proofs, ...(tasks ? { tasks } : {}), ...(attached ? { attached } : {}),
    ...(d.reports ? { reports: d.reports.map(r => reports.get(r)!) } : {}),
    ...(request ? { request: { ...request, followups: request.followups.filter(has), answers: request.answers.filter(has) } } : {})
  } };
}
