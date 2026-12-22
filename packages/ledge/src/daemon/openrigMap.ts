import { readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname } from 'node:path';
import { daemonDown, OpenRigMapSchema, type BoardDenied, type MapTask, type MapTeam, type OpenRigMap, type OpenRigState, type Rig } from '@ledge/protocol';
import { renameRetry } from '../fs-retry.js';
import { log } from '../log.js';
import { readGraph } from './openrig.js';
import { STALLED_MS } from './openrigBoard.js';
import type { RigHttp } from './openrigHuman.js';
import { isExternal, isPerson, isSweep, obj, oneLine, pool, queueReader, sinceOf, str, type Json } from './openrigMissions.js';
import { scrub } from './report.js';

/**
 * « OpenRig › Topologie » (#164, lot 3): the teams, their links and every open task of the machine, in one read. The last map is kept on
 * disk (names, links, titles: never a message's text) and given back, dated, once OpenRig is stopped. An OpenRig that does not answer is
 * not a stopped one: the answer then says so, and gives no map.
 */

/** The map is polled: how long each part may hold it. OpenRig's state runs up to three `rig` commands. */
const STATE_MS = 10_000, HTTP_MS = 3_000, JOURNALS_MS = 2_000;
/** OpenRig's list has no second page: one read asks for far more rows than a machine has open. */
const TASKS_MAX = 10_000;
/** How much of a summary is read for its title. */
const SUMMARY_MAX = 4_000;
/** A map that says the same is written again this often, for its date. */
const REWRITE_MS = 60_000;
const WORKING = new Set(['running', 'working', 'busy']), IDLE = new Set(['idle', 'idle-at-prompt']);

export type MapRead = { map: OpenRigMap } | { error: 'absent' | 'stopped' | 'unreachable' };
export interface MapService {
  /** Simultaneous asks share one read. */ read(): Promise<MapRead>;
  /** Notes which agents work in a state someone else read, so that one that has just finished is not « lâché »; gives the state back. */ saw(st: OpenRigState): OpenRigState;
  /** The last map kept is on disk. */ settled(): Promise<void>;
}
export interface MapDeps {
  state(): Promise<OpenRigState>; http: RigHttp; /** Where the last map is kept. */ path: string; home?: string; now?: () => number;
  /** The board's card of a task. */ cardOf(rowId: string): string | undefined;
  /** Whether the agent, at its prompt, still has work in the background. */ background?: (seat: string) => boolean;
  /** The auto-mode refusal the agent's last turn stopped on. */ denied?: (seat: string) => Pick<BoardDenied, 'at'> | undefined;
  /** One delay for every part, for tests. */ deadlineMs?: number;
}

/** What `work` gives, or `late` once `ms` have passed or it has failed. */
function within<T, L>(ms: number, work: Promise<T>, late: L): Promise<T | L> {
  let timer: NodeJS.Timeout;
  return Promise.race([work.catch(() => late), new Promise<L>(r => { timer = setTimeout(() => r(late), ms); })]).finally(() => clearTimeout(timer));
}
const time = (v: unknown): number | undefined => { const at = Date.parse(str(v) ?? ''); return Number.isNaN(at) ? undefined : at; };
const idOf = (r: Json): string => str(r.qitemId)!;
/** OpenRig's notice to each seat that its team is up: « there's nothing to do for this row », and it may stay open for good. */
const isRosterNotice = (r: Json): boolean => idOf(r).startsWith('qitem-roster-ready-');
const toPerson = (r: Json): boolean => isPerson(str(r.destinationSession) ?? '') || !!str(r.humanIntent);
/** A task its agent has taken, on hold or not. */
const taken = (r: Json): boolean => str(r.state) === 'in-progress' || !!str(r.claimedAt);
/** One it does not hold back. */
const begun = (r: Json): boolean => str(r.state) !== 'blocked' && taken(r);
type Hold = Pick<MapTask, 'kind' | 'since' | 'until'>;

/** What holds each task, by the board's rules (`openrigBoard.ts`), but task by task: the board only says it of a card's last one. */
function holdsOf(open: readonly Json[], o: { now: number; seats: ReadonlyMap<string, Rig['nodes'][number]>; worked: ReadonlyMap<string, number>; denied?: MapDeps['denied'] }): Map<string, Partial<Hold>> {
  const holds = new Map<string, Partial<Hold>>();
  /** The task of each agent that moved last, among those that `are`. */
  const lastOf = (are: (r: Json) => boolean): Map<string, Json> => {
    const last = new Map<string, Json>();
    for (const r of open) {
      const seat = str(r.destinationSession) ?? '', had = last.get(seat);
      if (are(r) && !isSweep(r) && !toPerson(r) && (!had || (time(r.tsUpdated) ?? 0) > (time(had.tsUpdated) ?? 0))) last.set(seat, r);
    }
    return last;
  };
  const lastTaken = lastOf(taken);
  /** What the person is asked; news asks nothing. */
  const asks = new Map<string, Partial<Hold>>();
  for (const r of open) {
    if (!toPerson(r) || str(r.humanIntent) === 'update' || isSweep(r)) continue;
    const permission = Array.isArray(r.tags) && r.tags.includes('runner-permission'), created = time(r.tsCreated);
    const ask: Partial<Hold> = { kind: permission ? 'permission' : 'question', ...(created !== undefined ? { since: created } : {}) };
    asks.set(idOf(r), ask);
    const work = permission ? lastTaken.get(str(r.sourceSession) ?? '') : undefined;
    if (work) holds.set(idOf(work), ask);
  }
  for (const [seat, r] of lastOf(begun)) {
    const at = time(o.denied?.(seat)?.at);
    const moved = Math.max(time(obj(obj(r.waiting).lastMeaningfulChange).at) ?? 0, time(r.tsUpdated) ?? 0);
    // A task that moved after the refusal says its agent went on without it.
    if (at !== undefined && at > moved && !holds.has(idOf(r))) holds.set(idOf(r), { kind: 'permission', since: at });
  }
  for (const r of open) {
    const id = idOf(r), on = str(r.blockedOn), waiting = obj(r.waiting);
    if (isSweep(r) || holds.has(id)) continue;
    const own = asks.get(id) ?? (on ? asks.get(on) : undefined);
    if (own) { holds.set(id, own); continue; }
    if (toPerson(r)) continue;
    const input = obj(obj(waiting.liveness).needsInput), pickup = obj(r.pickup);
    const prompt = (Number(input.count) > 0 ? str(input.reason) : null) ?? (str(pickup.state) === 'needs-input' ? str(pickup.evidence) : null);
    const blocked = str(r.state) === 'blocked';
    if (blocked && on && isPerson(on)) holds.set(id, { kind: 'question' });
    else if (prompt && /permission/i.test(prompt)) holds.set(id, { kind: 'permission' });
    else if (blocked && on && isExternal(on)) {
      const until = time(obj(waiting.nextBackstop).dueAt);
      holds.set(id, { kind: 'held', ...(until !== undefined ? { until } : {}) });
    } else if (begun(r)) {
      const seat = str(r.destinationSession) ?? '', node = o.seats.get(seat);
      const moved = Math.max(time(obj(waiting.lastMeaningfulChange).at) ?? time(r.tsUpdated) ?? 0, o.worked.get(seat) ?? 0);
      if (node && (node.stopped || IDLE.has(node.activity)) && moved > 0 && o.now - moved >= STALLED_MS) holds.set(id, { kind: 'stalled', since: moved });
    }
  }
  return holds;
}

export function createMap(deps: MapDeps): MapService {
  const now = deps.now ?? Date.now, home = deps.home ?? homedir();
  const delay = (ms: number) => deps.deadlineMs ?? ms;
  const http: RigHttp = (method, url, body) => within(delay(HTTP_MS), deps.http(method, url, body), { status: 0, json: undefined });
  const journals = new Map<string, { updated: string; steps: Json[] }>();
  const worked = new Map<string, number>();

  let kept: OpenRigMap | null | undefined, written: { at: number; said: string } | undefined, writing: Promise<void> = Promise.resolve();
  /** The last map: this daemon's, else the one on disk; null when there is none that can be read. */
  const lastMap = (): OpenRigMap | null => {
    if (kept !== undefined) return kept;
    try { return kept = OpenRigMapSchema.parse(JSON.parse(readFileSync(deps.path, 'utf8'))); } catch { return kept = null; }
  };
  function keep(map: OpenRigMap): void {
    kept = map;
    const said = JSON.stringify({ ...map, at: 0 });
    if (written && written.said === said && map.at - written.at < REWRITE_MS) return;
    written = { at: map.at, said };
    writing = writing.then(async () => {
      await mkdir(dirname(deps.path), { recursive: true, mode: 0o700 });
      const tmp = `${deps.path}.tmp`;
      await writeFile(tmp, JSON.stringify(map), { mode: 0o600 });
      await renameRetry(tmp, deps.path);
    }).catch(e => { written = undefined; log(`openrig map: last map not kept: ${(e as Error).message}`); });
  }

  const saw: MapService['saw'] = st => {
    const t = now();
    for (const r of st.rigs) for (const n of r.nodes) if (WORKING.has(n.activity) || (!n.stopped && deps.background?.(n.session))) worked.set(n.session, t);
    return st;
  };

  async function readNow(): Promise<MapRead> {
    const st = await within(delay(STATE_MS), deps.state(), null);
    if (!st) return { error: 'unreachable' };
    if (!st.installed) return { error: 'absent' };
    if (daemonDown(st.daemon.state)) {
      const last = lastMap();
      return last ? { map: { ...last, stale: true } } : { error: 'stopped' };
    }
    if (st.daemon.state !== 'running' || !st.daemon.port) return { error: 'unreachable' };
    const at = now(), url = `http://127.0.0.1:${st.daemon.port}`;
    saw(st);

    /** A rig's links, or undefined when they could not be read. */
    const linksOf = async (r: Rig): Promise<MapTeam['links'] | undefined> => {
      const got = await http('GET', `${url}/api/rigs/${encodeURIComponent(r.id)}/graph`);
      const graph = got.status === 200 ? readGraph(got.json) : undefined;
      if (!graph) return undefined;
      const names = new Map([...graph.seats.flatMap(s => (s.session ? [[s.logicalId, s.session] as const] : [])), ...r.nodes.map(n => [n.logicalId, n.session] as const)]);
      return graph.links.flatMap(l => { const from = names.get(l.from), to = names.get(l.to); return from && to ? [{ from, to, kind: l.kind }] : []; });
    };
    /** `rig ps` that fails reads as no rig at all: only OpenRig's own answer makes an empty map. */
    const noTeam = async (): Promise<boolean> => {
      const got = await http('GET', `${url}/api/ps`);
      return got.status === 200 && Array.isArray(got.json) && got.json.every(r => obj(r).isArchived === true);
    };
    /** Likewise a rig whose seats `rig ps --nodes` did not give, unless OpenRig says that none of them was ever launched. */
    const neverRan = async (r: Rig): Promise<boolean> => {
      const got = await http('GET', `${url}/api/rigs/${encodeURIComponent(r.id)}/nodes?model=false`);
      return got.status === 200 && Array.isArray(got.json) && got.json.length > 0 && got.json.every(n => !str(obj(n).canonicalSessionName));
    };
    const seatless = st.rigs.filter(r => r.seats > 0 && !r.nodes.length);
    const q = queueReader({ http, url, journals });
    const [links, rows, sure] = await Promise.all([
      Promise.all(st.rigs.map(linksOf)), q.list('/api/queue/list?state=pending,in-progress,blocked', TASKS_MAX), st.rigs.length ? Promise.all(seatless.map(neverRan)).then(all => all.every(Boolean)) : noTeam()
    ]);
    if (!rows || !sure) return { error: 'unreachable' };
    const open = rows.filter(r => str(r.qitemId) && !isRosterNotice(r));

    // One small read per task, once until it moves again. What is not read in time has the task's own date, and comes at a next read.
    let over = false;
    const sinces = new Map<string, number>();
    await within(delay(JOURNALS_MS), pool(open, async r => {
      const steps = over ? null : await q.journal(r);
      const since = steps ? time(sinceOf(r, steps)) : undefined;
      if (since !== undefined) sinces.set(idOf(r), since);
    }), undefined);
    over = true;
    const listed = new Set(open.map(idOf));
    for (const id of journals.keys()) if (!listed.has(id)) journals.delete(id);

    const holds = holdsOf(open, { now: at, seats: new Map(st.rigs.flatMap(r => r.nodes.map(n => [n.session, n] as const))), worked, denied: deps.denied });
    const tasks = open.map((r): MapTask => {
      const id = idOf(r), card = deps.cardOf(id), summary = str(r.summary);
      return {
        id, title: (summary && oneLine(scrub(summary.slice(0, SUMMARY_MAX), home))) || id, from: str(r.sourceSession) ?? '', to: str(r.destinationSession) ?? '', state: str(r.state) ?? '',
        since: sinces.get(id) ?? time(r.tsUpdated) ?? time(r.tsCreated) ?? at, ...holds.get(id), ...(card ? { card } : {})
      };
    });
    const teams = st.rigs.map((r, i): MapTeam => ({
      rig: r.name, status: r.status, links: links[i] ?? [],
      seats: r.nodes.map(n => ({
        seat: n.session, name: n.logicalId, runtime: n.runtime, ...(n.model ? { model: n.runningModel ?? n.model } : {}), ...(n.model && n.runningModel ? { savedModel: n.model } : {}), status: n.sessionStatus, activity: n.activity, stopped: n.stopped,
        ...(n.attention !== undefined ? { attention: n.attention } : {})
      }))
    }));
    const map: OpenRigMap = { at, teams, tasks, ...(q.partial() ? { partial: true } : {}) };
    // Links that were not read this time stay as they were in the map kept: OpenRig may be stopping.
    const before = new Map(lastMap()?.teams.map(t => [t.rig, t]));
    keep({ ...map, teams: teams.map((t, i) => (links[i] ? t : { ...t, links: before.get(t.rig)?.links ?? [] })) });
    return { map };
  }

  let reading: Promise<MapRead> | undefined;
  return { read: () => (reading ??= readNow().finally(() => { reading = undefined; })), saw, settled: () => writing };
}
