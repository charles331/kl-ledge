import { randomUUID } from 'node:crypto';
import { daemonDown, operatorOf, type OpenRigAttach, type OpenRigAttached, type OpenRigNote, type OpenRigNoted, type OpenRigRequest, type OpenRigRequested, type OpenRigState, type OpenRigUnblock, type OpenRigUnblocked } from '@ledge/protocol';
import { log } from '../log.js';
import { createOutcome, PERSON } from './openrigGoals.js';
import type { RigHttp } from './openrigHuman.js';
import { titleOf } from './openrigMissions.js';
import { CANCELED, liftedWords, REASSIGNED } from './openrigWords.js';
import { failure, type RigRun } from './openrig.js';

/**
 * #162: what the person does from the Missions board, through `rig` and OpenRig's API, always as the person `ledge@external`
 * (never as the coordinator `coord-agent@ledge`): a new request (to the coordinator, a mission's lead or a seat), the unblock
 * gestures (wake, reassign, resume, cancel) and the notes on a card (comment, say now, relaunch). Ledge never acts alone: each
 * call here is one of the person's clicks (docs/mockups/ledge-openrig-gate-board-flow.html, sections 5 and 7).
 */

/** A request's row id: the front's id, so that sending it again finds the same row. */
export const REQUEST_PREFIX = 'qitem-ledge-req-';
export const REQUEST_TAG = 'ledge-request';
const SUMMARY_MAX = 120;
const RIG_MS = 30_000;
/** `--verify` waits for the wake's receipt: give it the time its bound needs. */
const VERIFY_MS = 60_000;

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? v as Json : {});
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const firstLine = (text: string): string => (text.trim().split('\n')[0] ?? '').trim();
const cutTo = (s: string, n: number): string => (s.length <= n ? s : `${s.slice(0, n - 1)}…`);

export interface RequestsDeps {
  state: () => Promise<OpenRigState>;
  /** `rig` as the person: no seat in its environment, so `--source ledge@external` is the source OpenRig records. */ run: RigRun;
  http: RigHttp;
  /** The board's last read: the open row a card's gesture acts on (its chain may have moved on from the root the front names). */ lastRow?: (cardId: string) => string | undefined;
  /** The board's last read: a delegated card's open rows, the request first, the row with the work last (« Annuler » drops them all). */ openRows?: (cardId: string) => string[];
  /** The board's last read: the card a row belongs to, so a gesture naming a row never acts on another card's. */ cardOf?: (qitemId: string) => string | undefined;
  /** The board's last read: the mission of a card, when it has one. */ missionOf?: (cardId: string) => string | undefined;
  /** The mission a row or the rows it was handed on from say, read now: null for none, undefined when that could not be read. */ missionOfRow?: (qitemId: string) => Promise<string | null | undefined>;
  /** The board's last read: whom a mission's card names, its lead and its holder; undefined when it has no such card. */ teamOf?: (mission: string) => { lead?: string; holder?: string } | undefined;
  /** The board's last read: the row a card's own handoffs end on, which an attach tags. */ ownRow?: (cardId: string) => string | undefined;
  /** Reads the board again: before a write that cannot be undone, or when its last read does not know what a gesture names. */ refresh?: () => Promise<{ openrig: string }>;
  /** Whether that read missed part of the queue, where the task's mission may be. */ missed?: () => boolean;
}
type Result<T> = Omit<T, 'type' | 'requestId' | 'machineId'>;
export interface RequestsService {
  request(m: OpenRigRequest): Promise<Result<OpenRigRequested>>;
  unblock(m: OpenRigUnblock): Promise<Result<OpenRigUnblocked>>;
  note(m: OpenRigNote): Promise<Result<OpenRigNoted>>;
  attach(m: OpenRigAttach): Promise<Result<OpenRigAttached>>;
}

const SLUG_MAX = 40;

/** The mission Ledge opens for a request that names none (#217): `ledge-<words of the first line>-<8 characters of the request id>`,
 *  within OpenRig's id format. It depends on nothing else, so sending the same request again finds the same mission. */
export function missionIdOf(text: string, requestId: string): string {
  // The French ligatures do not decompose: they are spelled out so that their words stay whole.
  const words = firstLine(text).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/œ/g, 'oe').replace(/æ/g, 'ae').replace(/[^a-z0-9]+/g, '-').replace(/^-/, '');
  const slug = words.slice(0, SLUG_MAX).replace(/-$/, '');
  // A row's prefix, and the date OpenRig puts after it in its own ids, do not tell requests apart: the characters after them do.
  const suffix = requestId.replace(/^qitem-(ledge-req-)?/, '').replace(/^\d{14}-/, '').replace(/[^A-Za-z0-9]/g, '').slice(0, 8).toLowerCase();
  return ['ledge', slug, suffix].filter(Boolean).join('-');
}

/** The line telling the receiving seat to keep the request's mission on all the work it starts (#217). */
export function missionLine(mission: string): string {
  return `Mission : ${mission} — garde-la sur toute ligne créée pour cette demande, questions à la personne comprises (\`rig queue create … --mission ${mission}\`) ; pour découper le travail, ajoute \`--slice <partie>\` ; ne remplace pas les étiquettes d'une ligne que tu transmets.`;
}

/** A request's body as the person wrote it: without the line above, which Ledge added last. Any other text stays. */
export function withoutMissionLine(body: string): string {
  const at = body.trimEnd().lastIndexOf('\n') + 1, last = body.slice(at).trim();
  const mission = /^Mission : (\S+) — /.exec(last)?.[1];
  return mission && last === missionLine(mission) ? body.slice(0, at).trimEnd() : body;
}

/** The request's body as the receiving seat reads it: the person's words, then « Projet » and « Branche » when an older client sent
 *  them (#194: the form no longer does, the words name the project), « Résultat attendu » when given, and last the line of `mission`,
 *  the one the row is filed under. */
export function requestBody(m: Pick<OpenRigRequest, 'text' | 'project' | 'branch' | 'doneWhen'>, mission: string): string {
  const lines = [m.text.trim(), ''];
  if (m.project?.trim()) lines.push(`Projet : ${m.project.trim()}`);
  if (m.branch?.trim()) lines.push(`Branche : ${m.branch.trim()}`);
  if (m.doneWhen?.trim()) lines.push(`Résultat attendu : ${m.doneWhen.trim()}`);
  lines.push(missionLine(mission));
  return lines.join('\n').trim();
}

/** The request's tags: `ledge-request`, its project, and whether the coordinator must ask before launching a team. */
export function requestTags(m: Pick<OpenRigRequest, 'project' | 'askBeforeTeam'>): string {
  // A comma would start another tag: the project's name keeps it out.
  const project = m.project?.replace(/,/g, ' ').trim();
  return [REQUEST_TAG, ...(project ? [`project:${project}`] : []), ...(m.askBeforeTeam ? ['ask-before-team'] : [])].join(',');
}

/** A mission id as OpenRig accepts it. */
const MISSION_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
/** The states of a row whose work is not over. */
const OPEN_STATES = new Set(['pending', 'in-progress', 'blocked']);

/** A row id as OpenRig makes them (`qitem-…`, a ULID): never a leading dash, so it can never read as an option of `rig`. */
export const ROW_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;
/** A seat's session name (`member@rig`): never a leading dash, never a space. */
export const SEAT = /^[A-Za-z0-9][^@\s]*@[^@\s]+$/;

const seatRunning = (st: OpenRigState, seat: string): boolean =>
  st.rigs.some(r => r.nodes.some(n => n.session === seat && !n.stopped && n.lifecycleState !== 'stopped' && n.sessionStatus !== 'stopped'));

/** The row a gesture acts on: the one it names; else, with the seat the person saw, that very row, even when its id is also a card's;
 *  else the row that has the card's work now. */
export const rowOfUnblock = (m: Pick<OpenRigUnblock, 'qitemId' | 'row' | 'seat'>, lastRow?: (cardId: string) => string | undefined): string =>
  m.row ?? (m.seat !== undefined ? undefined : lastRow?.(m.qitemId)) ?? m.qitemId;

export function createRequests(deps: RequestsDeps): RequestsService {
  /** OpenRig's API, or why nothing can go. */
  const reach = async (): Promise<{ st: OpenRigState; url: string } | { error: string }> => {
    const st = await deps.state();
    if (!st.installed || daemonDown(st.daemon.state)) return { error: 'openrig_stopped' };
    if (st.daemon.state !== 'running' || !st.daemon.port) return { error: 'unreachable' };
    return { st, url: `http://127.0.0.1:${st.daemon.port}` };
  };

  /** Who receives a request to a mission's team: the seat its card names, its lead while it runs, else its holder. For a mission the board
   *  has no card of, the seat holding its newest open row (not a person's). */
  const leadOf = async (st: OpenRigState, url: string, mission: string): Promise<string | null> => {
    if (!deps.teamOf?.(mission)) await deps.refresh?.();
    const team = deps.teamOf?.(mission);
    if (team) return (team.lead && seatRunning(st, team.lead) ? team.lead : team.holder) ?? null;
    const r = await deps.http('GET', `${url}/api/queue/list?state=pending,in-progress,blocked&limit=2000`);
    if (r.status !== 200 || !Array.isArray(r.json)) return null;
    const rows = (r.json as unknown[]).map(obj).filter(x => Array.isArray(x.tags) && x.tags.includes(`mission:${mission}`) && !str(x.humanIntent))
      .filter(x => { const d = str(x.destinationSession) ?? ''; return d && !d.endsWith('@external'); })
      .sort((a, b) => (str(b.tsCreated) ?? '').localeCompare(str(a.tsCreated) ?? ''));
    return str(rows[0]?.destinationSession) ?? null;
  };

  /** Whether the row is still open and that seat's. */
  const stillOf = async (url: string, qitemId: string, seat: string): Promise<{ error?: string }> => {
    const r = await deps.http('GET', `${url}/api/queue/${encodeURIComponent(qitemId)}`);
    if (r.status !== 200) return { error: r.status === 404 ? 'not_found' : 'unreachable' };
    const row = obj(r.json);
    return str(row.destinationSession) === seat && ['pending', 'in-progress', 'blocked'].includes(str(row.state) ?? '') ? {} : { error: 'row_moved' };
  };

  /** The seat holding a row now: its destination. */
  const holderOf = async (url: string, qitemId: string): Promise<string | null | 'unreachable'> => {
    const r = await deps.http('GET', `${url}/api/queue/${encodeURIComponent(qitemId)}`);
    if (r.status === 404) return null;
    if (r.status !== 200) return 'unreachable';
    const seat = str(obj(r.json).destinationSession);
    return seat && SEAT.test(seat) ? seat : null;
  };

  /** One of the person's mission-control acts on a row (OpenRig's `/api/mission-control/action`, as its Feed and TUI do): the person at
   *  the terminal acts, never a seat. `rig queue update` would need a seat (OpenRig 0.8.1 refuses a state change without one). */
  const act = async (url: string, body: Json, what: string): Promise<{ ok: boolean; error?: string }> => {
    const res = await deps.http('POST', `${url}/api/mission-control/action`, { ...body, actorSession: PERSON, authority: 'primary-user', auditNotes: { client: 'ledge' } });
    if (res.status >= 200 && res.status < 300) return { ok: true };
    log(`openrig ${what}: refused (HTTP ${res.status} ${str(obj(res.json).error) ?? ''})`);
    return { ok: false, error: res.status === 0 ? 'unreachable' : res.status === 404 ? 'not_found' : 'refused' };
  };

  /** A `rig` command's outcome: ok, or why not (logged with OpenRig's words, which the wire does not carry). */
  const ran = async (args: string[], what: string): Promise<{ ok: boolean; error?: string }> => {
    const r = await deps.run(args, RIG_MS);
    if (r.code === 0) return { ok: true };
    const said = failure(r);
    log(`openrig ${what}: refused (${said})`);
    if (r.code === null) return { ok: false, error: 'openrig_stopped' };
    if (/ECONNREFUSED|daemon (is )?not running/i.test(said)) return { ok: false, error: 'openrig_stopped' };
    if (/not[_ ]found/i.test(said)) return { ok: false, error: 'not_found' };
    return { ok: false, error: 'refused' };
  };

  const request: RequestsService['request'] = async m => {
    const at = await reach();
    if ('error' in at) return { ok: false, error: at.error };
    let to: string | null;
    if (m.target.kind === 'coordinator') {
      to = operatorOf(at.st);
      if (!to) return { ok: false, error: 'no_coordinator' };
    } else if (m.target.kind === 'mission') {
      to = await leadOf(at.st, at.url, m.target.id);
      if (!to || !SEAT.test(to)) return { ok: false, error: 'no_lead' };
    } else {
      to = m.target.seat;
      if (!SEAT.test(to)) return { ok: false, error: 'invalid' };
      if (!seatRunning(at.st, to)) return { ok: false, error: 'seat_stopped' };
    }
    const qitemId = `${REQUEST_PREFIX}${m.id}`;
    // A chosen mission is never replaced; without one, Ledge opens one, whoever receives the request (#217).
    const mission = m.mission?.trim() || (m.target.kind === 'mission' ? m.target.id : missionIdOf(m.text, m.id));
    const args = ['queue', 'create', '--source', PERSON, '--destination', to, '--id', qitemId, '--summary', cutTo(firstLine(m.text), SUMMARY_MAX),
      '--body', requestBody(m, mission), '--tags', requestTags(m), '--mission', mission, '--priority', m.urgency, '--verify', '--json'];
    const r = await deps.run(args, VERIFY_MS);
    const out = createOutcome(r, qitemId);
    if (!out.ok) { log(`openrig request: ${qitemId} not created (${out.error}): ${out.message}`); return { ok: false, error: out.error }; }
    // `--verify` prints the row with its delivery: for a seat, the wake's outcome (`verified`, `delivered-ack-pending`, …).
    let wake: string | null = null;
    try { wake = str(obj(obj(JSON.parse(r.stdout.slice(r.stdout.indexOf('{')))).delivery).outcome); } catch { /* no receipt printed */ }
    return { ok: true, qitemId, ...(wake ? { wake } : {}) };
  };

  /** A front's view can be stale: a row it names must still be on the card it names. The daemon's may be too, or empty just after it
   *  started, so the board is read again once before the gesture is refused. */
  const anothers = async (m: { qitemId: string; row?: string }): Promise<string | undefined> => {
    const on = (): boolean => m.row === undefined || deps.cardOf?.(m.row) === m.qitemId;
    if (on()) return undefined;
    const seen = await deps.refresh?.();
    return on() ? undefined : seen && (seen.openrig !== 'ok' || deps.missed?.()) ? 'unreachable' : 'not_found';
  };

  const unblock: RequestsService['unblock'] = async m => {
    const to = m.to?.trim() ?? '';
    if (m.gesture === 'reassign' && !to) return { ok: false, error: 'to_required' };
    if (m.gesture === 'reassign' && !SEAT.test(to)) return { ok: false, error: 'invalid' };
    const row = rowOfUnblock(m, deps.lastRow);
    if (!ROW_ID.test(row)) return { ok: false, error: 'invalid' };
    const at = await reach();
    if ('error' in at) return { ok: false, error: at.error };
    const stray = await anothers(m);
    if (stray) return { ok: false, error: stray };
    if (m.seat !== undefined) { const { error } = await stillOf(at.url, row, m.seat); if (error) return { ok: false, error }; }
    const reason = m.reason?.trim() ?? '';
    switch (m.gesture) {
      case 'wake': {
        // The seat the person saw was just checked: read again, the row may be someone else's by now, whom nobody chose to wake.
        const holder = m.seat ?? await holderOf(at.url, row);
        if (holder === 'unreachable') return { ok: false, error: 'unreachable' };
        if (!holder) return { ok: false, error: 'not_found' };
        // `--` ends the options: what follows is the seat and the text, whatever they start with.
        return ran(['send', '--', holder, `Ledge : la ligne ${row} attend ton travail.`], `wake ${row}`);
      }
      // `rig queue fallback` takes no seat (OpenRig 0.8.1's route reroutes the row in place, so the card keeps its chain).
      case 'reassign': return ran(['queue', 'fallback', '--destination', to, '--reason', reason || REASSIGNED, '--json', '--', row], `reassign ${row}`);
      // A wait lifted: mission control's `resolve` (blocked on a person or a typed gate → in progress, the decision in the journal).
      case 'resume': return act(at.url, { verb: 'resolve', qitemId: row, decision: liftedWords(reason) }, `resume ${row}`);
      // Canceled: mission control's `drop` (done, closure reason canceled, the reason recorded).
      // A card that follows a delegation stops the whole request (Guillaume, « b »): every open row, the request first. OpenRig
      // releases and wakes every row still blocked on a row that closes (`propagateBlockerCompletion`), so dropping the request
      // first leaves nothing waiting when the rows below close: each holder only learns its own row was dropped. Every row is
      // tried, so a refusal in the middle neither leaves the work running nor the request open; the first refusal is the answer.
      // With `row`, the person cancels that one task and the rest goes on (#217).
      case 'cancel': {
        const rows = m.row === undefined && m.seat === undefined ? (deps.openRows?.(m.qitemId) ?? []).filter(r => ROW_ID.test(r)) : [];
        let failed: { ok: boolean; error?: string } | undefined;
        for (const r of rows.length ? rows : [row]) {
          const done = await act(at.url, { verb: 'drop', qitemId: r, reason: reason || CANCELED }, `cancel ${r}`);
          if (!done.ok) failed ??= done;
        }
        return failed ?? { ok: true };
      }
    }
  };

  const note: RequestsService['note'] = async m => {
    const row = m.row ?? deps.lastRow?.(m.qitemId) ?? m.qitemId;
    if (!ROW_ID.test(row)) return { ok: false, error: 'invalid' };
    // A recipient only « say now » can honor is refused elsewhere rather than silently replaced by the holder.
    if (m.to !== undefined && (m.mode !== 'say_now' || !SEAT.test(m.to))) return { ok: false, error: 'invalid' };
    const at = await reach();
    if ('error' in at) return { ok: false, error: at.error };
    const stray = await anothers(m);
    if (stray) return { ok: false, error: stray };
    if (m.mode === 'comment') {
      // OpenRig's `annotate` takes its words as `annotation` (an `annotation_required` refusal otherwise).
      const r = await act(at.url, { verb: 'annotate', qitemId: row, annotation: m.text }, `note ${row}`);
      return r.ok ? { ok: true, qitemId: row } : r;
    }
    const qitemId = `${REQUEST_PREFIX}relaunch-${m.relaunchId ?? randomUUID()}`;
    // Only the front's own id says that it is the same relaunch. An older Desktop gives none, and its `requestId` is a counter that starts
    // again at each launch: its relaunch is always new work.
    if (m.mode === 'relaunch' && m.relaunchId !== undefined) {
      // A relaunch sent again after a lost answer may be there already. OpenRig gives the row back only while its first holder has it, and
      // refuses its id once it was handed on.
      const there = (await deps.http('GET', `${at.url}/api/queue/${encodeURIComponent(qitemId)}`)).status;
      if (there === 200) return { ok: true, qitemId };
      if (there !== 404) return { ok: false, error: 'unreachable' };
    }
    const holder = m.to ?? await holderOf(at.url, row);
    if (holder === 'unreachable') return { ok: false, error: 'unreachable' };
    if (!holder) return { ok: false, error: 'not_found' };
    if (m.mode === 'say_now') { const r = await ran(['send', '--', holder, m.text], `say_now ${row}`); return r.ok ? { ok: true, qitemId: row } : r; }
    // Relaunch: a new row of due work for the holder, linked to the card's. `rig queue create --reply-to` takes only an update to a
    // person (reply_to_requires_update), so the link is a tag and a line of the body.
    // The relaunch stays in the mission of the card, as the board knows it, else as its row says: an archived card's is forgotten when
    // the daemon restarts. No text is read for it (#217).
    const known = deps.missionOf?.(m.qitemId) ?? (deps.missionOfRow ? await deps.missionOfRow(row) : null);
    // Left out unsaid, the new work would be in no mission.
    if (known === undefined) return { ok: false, error: 'unreachable' };
    const mission = known && MISSION_ID.test(known) ? known : undefined;
    const body = [m.text.trim(), '', `Relance de ${row}, par la personne via Ledge.`, ...(mission ? [missionLine(mission)] : [])].join('\n');
    const r = await deps.run(['queue', 'create', '--source', PERSON, '--destination', holder, '--id', qitemId, '--summary', cutTo(`Relance : ${firstLine(m.text)}`, SUMMARY_MAX),
      '--body', body, '--tags', `${REQUEST_TAG},relaunch-of:${row}`, ...(mission ? ['--mission', mission] : []), '--json'], RIG_MS);
    const out = createOutcome(r, qitemId);
    if (!out.ok) { log(`openrig relaunch: ${qitemId} not created (${out.error}): ${out.message}`); return { ok: false, error: out.error }; }
    return { ok: true, qitemId };
  };

  const attachNow: RequestsService['attach'] = async m => {
    if (!ROW_ID.test(m.qitemId) || (m.mission !== null && !MISSION_ID.test(m.mission))) return { ok: false, error: 'invalid' };
    const at = await reach();
    if ('error' in at) return { ok: false, error: at.error };
    // The front may show an older board, and so may the last read: a card can have joined a mission since.
    // A queue read that failed may hide the very link that gives the task its mission. The board being partial for another reason
    // (a chain too long, an erased row, the asks) hides none, and would block every attach for as long as it lasts.
    const seen = await deps.refresh?.();
    if (seen && (seen.openrig !== 'ok' || deps.missed?.())) return { ok: false, error: 'unreachable' };
    const own = deps.ownRow?.(m.qitemId);
    const row = own ?? m.qitemId;
    if (!ROW_ID.test(row)) return { ok: false, error: 'invalid' };
    const rowUrl = `${at.url}/api/queue/${encodeURIComponent(row)}`;
    // The tag can never be removed, so the row is read again just before it is written.
    const read = await deps.http('GET', rowUrl);
    if (read.status === 404) return { ok: false, error: 'not_found' };
    if (read.status !== 200) return { ok: false, error: 'unreachable' };
    const now = obj(read.json);
    const mission = m.mission ?? missionIdOf(titleOf(now), row);
    const tags = Array.isArray(now.tags) ? now.tags.map(String) : [];
    // A retry after a lost answer finds its own tag, and has nothing left to write.
    if (tags.includes(`mission:${mission}`)) return { ok: true, mission };
    // A row can also have joined a mission by a link alone, which only the board sees.
    if (tags.some(t => t.startsWith('mission:')) || deps.missionOf?.(deps.cardOf?.(row) ?? m.qitemId)) return { ok: false, error: 'already' };
    // Without a row of its own, the card the person clicked is no longer an open task of its own.
    if ((deps.ownRow && !own) || !OPEN_STATES.has(str(now.state) ?? '')) return { ok: false, error: 'not_found' };
    const res = await deps.http('POST', `${rowUrl}/tags`, { add: [`mission:${mission}`], actorSession: PERSON });
    if (res.status >= 200 && res.status < 300) return { ok: true, mission };
    log(`openrig attach ${row}: refused (HTTP ${res.status} ${str(obj(res.json).error) ?? ''})`);
    // Once the request may have left, a lost answer or a server error does not say whether the tag was written.
    if (res.status === 0) return { ok: false, error: res.unsent ? 'unreachable' : 'uncertain' };
    return { ok: false, error: res.status >= 500 ? 'uncertain' : 'refused' };
  };

  /** One attach at a time: two clicks would otherwise both read a row with no mission and tag it twice. */
  let attaching: Promise<unknown> = Promise.resolve();
  const attach: RequestsService['attach'] = m => {
    const next = attaching.then(() => attachNow(m), () => attachNow(m));
    attaching = next.catch(() => undefined);
    return next;
  };

  return { request, unblock, note, attach };
}
