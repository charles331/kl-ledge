import type { OpenRigState } from '@ledge/protocol';
import type { RigHttp } from '../src/daemon/openrigHuman.js';

/** OpenRig's queue as tests fake it: seats, rigs, rows, journals and the HTTP routes Ledge reads (« Missions », the board). */
export const MAX = 'operator-agent@kernel', LEAD = 'pilot-lead@ledge-dev', BACK = 'dev-back@ledge-dev', FRONT = 'dev-front@ledge-dev', QA = 'review-qa@ledge-dev';
/** The person, and the coordinator who receives their requests: never the same seat. */
export const PERSON = 'ledge@external', COORD = 'coord-agent@ledge';
export const node = (logicalId: string, session: string, extra: { activity?: string; stopped?: boolean } = {}) => ({ logicalId, session, runtime: 'claude-code', model: null, sessionStatus: 'running', lifecycleState: 'running', activity: 'idle', stopped: false, work: 0, ...extra });
export const rig = (name: string, nodes: ReturnType<typeof node>[]) => ({ id: name, name, status: 'running', lifecycleState: 'running', seats: nodes.length, running: nodes.length, attention: 0, uptime: null, snapshot: null, nodes });
export const RUNNING: OpenRigState = { installed: true, daemon: { state: 'running', port: 7433 }, kernel: { state: 'ready' }, at: '',
  rigs: [rig('kernel', [node('operator.agent', MAX)]), rig('ledge-dev', [node('pilot.lead', LEAD), node('dev.back', BACK), node('dev.front', FRONT), node('review.qa', QA)])] };
export const BASE = 'http://127.0.0.1:7433';
export const NOW = Date.parse('2026-11-27T20:00:00.000Z');
export const t = (hhmm: string) => `2026-11-27T${hhmm}:00.000Z`;

export type Row = Record<string, unknown> & { qitemId: string };
export const row = (qitemId: string, from: string, to: string, state: string, created: string, extra: Record<string, unknown> = {}): Row =>
  ({ qitemId, sourceSession: from, destinationSession: to, state, summary: `titre ${qitemId}`, body: '', tsCreated: t(created), tsUpdated: t(created), ...extra });
export const step = (state: string, at: string, actor: string, note: string, extra: Record<string, unknown> = {}) => ({ state, ts: t(at), actorSession: actor, transitionNote: note, ...extra });
/** OpenRig's queue routes over rows and journals, as the daemon answers them (only the filters Ledge uses). */
export function fakeRig(o: { rows: Row[]; steps?: Record<string, unknown[]>; fail?: (path: string) => boolean }): { http: RigHttp; calls: string[] } {
  const calls: string[] = [];
  const http: RigHttp = async (method, url, body) => {
    const u = new URL(url), path = u.pathname, q = u.searchParams;
    calls.push(`${path}${u.search}`);
    if (o.fail?.(`${path}${u.search}`)) return { status: 503, json: {} };
    const limit = Number(q.get('limit') ?? 100);
    if (path === '/api/queue/list') {
      let l = o.rows;
      const states = q.get('state')?.split(',');
      if (states) l = l.filter(r => states.includes(String(r.state)));
      for (const k of ['sourceSession', 'destinationSession', 'handedOffFrom'] as const) { const v = q.get(k); if (v) l = l.filter(r => r[k] === v); }
      // Repeated `tag`s must all be on the row, each exactly.
      const tags = q.getAll('tag');
      if (tags.length) l = l.filter(r => tags.every(x => Array.isArray(r.tags) && r.tags.includes(x)));
      const since = q.get('updatedSince');
      if (since) l = l.filter(r => String(r.tsUpdated) >= since);
      return { status: 200, json: l.slice(0, limit) };
    }
    // Tags are only ever added; one the row already has adds nothing.
    const tagged = /^\/api\/queue\/([^/]+)\/tags$/.exec(path);
    if (tagged && method === 'POST') {
      const r = o.rows.find(x => x.qitemId === decodeURIComponent(tagged[1]!));
      if (!r) return { status: 404, json: { error: 'not_found' } };
      const had = Array.isArray(r.tags) ? r.tags as string[] : [];
      const added = ((body as { add?: string[] } | undefined)?.add ?? []).filter(x => !had.includes(x));
      r.tags = [...had, ...added];
      return { status: 200, json: { ...r, added } };
    }
    const m = /^\/api\/queue\/([^/]+)(\/transitions)?$/.exec(path);
    if (m) {
      const id = decodeURIComponent(m[1]!);
      if (m[2]) return { status: 200, json: o.steps?.[id] ?? [] };
      const r = o.rows.find(x => x.qitemId === id);
      return r ? { status: 200, json: r } : { status: 404, json: { error: 'not_found' } };
    }
    return { status: 404, json: {} };
  };
  return { http, calls };
}
