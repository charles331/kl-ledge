import { daemonDown, operatorOf, type OpenRigNote, type OpenRigNoted, type OpenRigRequest, type OpenRigRequested, type OpenRigState, type OpenRigUnblock, type OpenRigUnblocked } from '@ledge/protocol';
import { log } from '../log.js';
import { createOutcome, PERSON } from './openrigGoals.js';
import type { RigHttp } from './openrigHuman.js';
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
}
type Result<T> = Omit<T, 'type' | 'requestId' | 'machineId'>;
export interface RequestsService {
  request(m: OpenRigRequest): Promise<Result<OpenRigRequested>>;
  unblock(m: OpenRigUnblock): Promise<Result<OpenRigUnblocked>>;
  note(m: OpenRigNote): Promise<Result<OpenRigNoted>>;
}

/** The request's body as the receiving seat reads it: the person's words, then « Projet », « Branche » and « Fini quand » when given. */
export function requestBody(m: Pick<OpenRigRequest, 'text' | 'project' | 'branch' | 'doneWhen'>): string {
  const lines = [m.text.trim(), ''];
  if (m.project) lines.push(`Projet : ${m.project}`);
  if (m.branch) lines.push(`Branche : ${m.branch}`);
  if (m.doneWhen?.trim()) lines.push(`Fini quand : ${m.doneWhen.trim()}`);
  return lines.join('\n').trim();
}

/** The request's tags: `ledge-request`, its project, and whether the coordinator must ask before launching a team. */
export function requestTags(m: Pick<OpenRigRequest, 'project' | 'askBeforeTeam'>): string {
  return [REQUEST_TAG, ...(m.project ? [`project:${m.project}`] : []), ...(m.askBeforeTeam ? ['ask-before-team'] : [])].join(',');
}

const seatRunning = (st: OpenRigState, seat: string): boolean =>
  st.rigs.some(r => r.nodes.some(n => n.session === seat && !n.stopped && n.lifecycleState !== 'stopped' && n.sessionStatus !== 'stopped'));

export function createRequests(deps: RequestsDeps): RequestsService {
  /** OpenRig's API, or why nothing can go. */
  const reach = async (): Promise<{ st: OpenRigState; url: string } | { error: string }> => {
    const st = await deps.state();
    if (!st.installed || daemonDown(st.daemon.state)) return { error: 'openrig_stopped' };
    if (st.daemon.state !== 'running' || !st.daemon.port) return { error: 'unreachable' };
    return { st, url: `http://127.0.0.1:${st.daemon.port}` };
  };

  /** A mission's lead: the seat holding the mission's newest open row (not a person's). */
  const leadOf = async (url: string, mission: string): Promise<string | null> => {
    const r = await deps.http('GET', `${url}/api/queue/list?state=pending,in-progress,blocked&limit=2000`);
    if (r.status !== 200 || !Array.isArray(r.json)) return null;
    const rows = (r.json as unknown[]).map(obj).filter(x => Array.isArray(x.tags) && x.tags.includes(`mission:${mission}`) && !str(x.humanIntent))
      .filter(x => { const d = str(x.destinationSession) ?? ''; return d && !d.endsWith('@external'); })
      .sort((a, b) => (str(b.tsCreated) ?? '').localeCompare(str(a.tsCreated) ?? ''));
    return str(rows[0]?.destinationSession) ?? null;
  };

  /** The seat holding a row now: its destination. */
  const holderOf = async (url: string, qitemId: string): Promise<string | null | 'unreachable'> => {
    const r = await deps.http('GET', `${url}/api/queue/${encodeURIComponent(qitemId)}`);
    if (r.status === 404) return null;
    if (r.status !== 200) return 'unreachable';
    return str(obj(r.json).destinationSession);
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
      to = await leadOf(at.url, m.target.id);
      if (!to) return { ok: false, error: 'no_lead' };
    } else {
      to = m.target.seat;
      if (!seatRunning(at.st, to)) return { ok: false, error: 'seat_stopped' };
    }
    const qitemId = `${REQUEST_PREFIX}${m.id}`;
    const mission = m.mission ?? (m.target.kind === 'mission' ? m.target.id : null);
    const args = ['queue', 'create', '--source', PERSON, '--destination', to, '--id', qitemId, '--summary', cutTo(firstLine(m.text), SUMMARY_MAX),
      '--body', requestBody(m), '--tags', requestTags(m), ...(mission ? ['--mission', mission] : []), '--priority', m.urgency, '--verify', '--json'];
    const r = await deps.run(args, VERIFY_MS);
    const out = createOutcome(r, qitemId);
    if (!out.ok) { log(`openrig request: ${qitemId} not created (${out.error}): ${out.message}`); return { ok: false, error: out.error }; }
    // `--verify` prints the row with its delivery: for a seat, the wake's outcome (`verified`, `delivered-ack-pending`, …).
    let wake: string | null = null;
    try { wake = str(obj(obj(JSON.parse(r.stdout.slice(r.stdout.indexOf('{')))).delivery).outcome); } catch { /* no receipt printed */ }
    return { ok: true, qitemId, ...(wake ? { wake } : {}) };
  };

  const unblock: RequestsService['unblock'] = async m => {
    if (m.gesture === 'reassign' && !m.to?.trim()) return { ok: false, error: 'to_required' };
    const at = await reach();
    if ('error' in at) return { ok: false, error: at.error };
    const row = deps.lastRow?.(m.qitemId) ?? m.qitemId;
    const reason = m.reason?.trim() ?? '';
    switch (m.gesture) {
      case 'wake': {
        const holder = await holderOf(at.url, row);
        if (holder === 'unreachable') return { ok: false, error: 'unreachable' };
        if (!holder) return { ok: false, error: 'not_found' };
        return ran(['send', holder, `Ledge : la ligne ${row} attend ton travail.`], `wake ${row}`);
      }
      case 'reassign': return ran(['queue', 'fallback', row, '--destination', m.to!.trim(), '--reason', reason || 'Ledge : réassignée par la personne', '--json'], `reassign ${row}`);
      case 'resume': return ran(['queue', 'update', row, '--state', 'pending', '--note', `Ledge : attente levée — ${reason}`.trim(), '--json'], `resume ${row}`);
      case 'cancel': return ran(['queue', 'update', row, '--state', 'done', '--closure-reason', 'canceled', '--note', reason || 'Ledge : annulée par la personne', '--json'], `cancel ${row}`);
    }
  };

  const note: RequestsService['note'] = async m => {
    const at = await reach();
    if ('error' in at) return { ok: false, error: at.error };
    const row = deps.lastRow?.(m.qitemId) ?? m.qitemId;
    if (m.mode === 'comment') {
      const res = await deps.http('POST', `${at.url}/api/mission-control/action`, {
        verb: 'annotate', qitemId: row, text: m.text, actorSession: PERSON, authority: 'primary-user', auditNotes: { client: 'ledge' }
      });
      if (res.status >= 200 && res.status < 300) return { ok: true, qitemId: row };
      log(`openrig note: ${row} not annotated (HTTP ${res.status})`);
      return { ok: false, error: res.status === 0 ? 'unreachable' : res.status === 404 ? 'not_found' : 'refused' };
    }
    const holder = await holderOf(at.url, row);
    if (holder === 'unreachable') return { ok: false, error: 'unreachable' };
    if (!holder) return { ok: false, error: 'not_found' };
    if (m.mode === 'say_now') { const r = await ran(['send', holder, m.text], `say_now ${row}`); return r.ok ? { ok: true, qitemId: row } : r; }
    // Relaunch: a new row of due work for the holder, linked to the card's. `rig queue create --reply-to` takes only an update to a
    // person (reply_to_requires_update), so the link is a tag and a line of the body.
    const qitemId = `${REQUEST_PREFIX}relaunch-${relaunchId(m.requestId)}`;
    const body = [m.text.trim(), '', `Relance de ${row}, par la personne via Ledge.`].join('\n');
    const r = await deps.run(['queue', 'create', '--source', PERSON, '--destination', holder, '--id', qitemId, '--summary', cutTo(`Relance : ${firstLine(m.text)}`, SUMMARY_MAX),
      '--body', body, '--tags', `${REQUEST_TAG},relaunch-of:${row}`, '--json'], RIG_MS);
    const out = createOutcome(r, qitemId);
    if (!out.ok) { log(`openrig relaunch: ${qitemId} not created (${out.error}): ${out.message}`); return { ok: false, error: out.error }; }
    return { ok: true, qitemId };
  };

  return { request, unblock, note };
}

/** A row id made from the front's requestId, the same for a retry of the same click; OpenRig's ids take letters, digits and dashes. */
function relaunchId(requestId: string): string {
  const clean = requestId.replace(/[^A-Za-z0-9-]/g, '-').slice(0, 64);
  return clean || 'x';
}
