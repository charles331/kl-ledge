import { readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname } from 'node:path';
import { daemonDown, OpenRigMapSchema, type BoardDenied, type MapTask, type MapTeam, type OpenRigMap, type OpenRigState, type Rig, type RigSeat } from '@ledge/protocol';
import { renameRetry } from '../fs-retry.js';
import { log } from '../log.js';
import { readGraph } from './openrig.js';
import type { RigHttp } from './openrigHuman.js';
import { isSweep, obj, oneLine, pool, queueReader, sinceOf, str, toPerson, type Json } from './openrigMissions.js';
import { awaitingSeat, idOf, isPermissionAsk, placeOf, refusalsOn, tagsOf, workBySeat, type AskOn, type PlaceContext } from './openrigRowState.js';
import { actsByRow, type StandingAct } from './openrigSent.js';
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
const WORKING = new Set(['running', 'working', 'busy']);

export type MapRead = { map: OpenRigMap } | { error: 'absent' | 'stopped' | 'unreachable' };
export interface MapService {
  /** Simultaneous asks share one read. */ read(): Promise<MapRead>;
  /** Notes which agents work in a state someone else read, so that one that has just finished is not « sans activité »; gives the state back. */ saw(st: OpenRigState): OpenRigState;
  /** When either of them last saw this agent at work, 0 when it never did. */ workedAt(seat: string): number;
  /** The last map kept is on disk. */ settled(): Promise<void>;
}
export interface MapDeps {
  state(): Promise<OpenRigState>; http: RigHttp; /** Where the last map is kept. */ path: string; home?: string; now?: () => number;
  /** The board's card of a task. */ cardOf(rowId: string): string | undefined;
  /** The mission of a task's card, for a task that has it by a link alone. */ missionOf?: (rowId: string) => string | undefined;
  /** Whether the agent, at its prompt, still has work in the background. */ background?: (seat: string) => boolean;
  /** The auto-mode refusal the agent's last turn stopped on. */ denied?: (seat: string) => BoardDenied | undefined;
  /** What the person sent that no read of the board has settled yet: the task then waits for its agent, it is not let go. */ acts?: () => readonly StandingAct[];
  /** One delay for every part, for tests. */ deadlineMs?: number;
}

/** What `work` gives, or `late` once `ms` have passed or it has failed. */
function within<T, L>(ms: number, work: Promise<T>, late: L): Promise<T | L> {
  let timer: NodeJS.Timeout;
  return Promise.race([work.catch(() => late), new Promise<L>(r => { timer = setTimeout(() => r(late), ms); })]).finally(() => clearTimeout(timer));
}
const time = (v: unknown): number | undefined => { const at = Date.parse(str(v) ?? ''); return Number.isNaN(at) ? undefined : at; };
/** OpenRig's notice to each seat that its team is up: « there's nothing to do for this row », and it may stay open for good. */
const isRosterNotice = (r: Json): boolean => idOf(r).startsWith('qitem-roster-ready-');
type Hold = Pick<MapTask, 'kind' | 'since' | 'until' | 'sent'>;
/** A row's place asks OpenRig nothing here: since when each task is so is read apart, within its own time. */
const NOTHING_READ = { journal: async () => null, row: async () => null };

/** What holds each task, by the board's own rule (`openrigRowState.ts`) applied task by task: the board says it of a card's last one. */
async function holdsOf(open: readonly Json[], o: { now: number; seats: ReadonlyMap<string, RigSeat>; worked: (seat: string) => number; denied: MapDeps['denied']; acts: readonly StandingAct[]; missionOf: MapDeps['missionOf'] }): Promise<Map<string, Partial<Hold>>> {
  const holds = new Map<string, Partial<Hold>>();
  /** What the person is asked; news asks nothing. */
  const asks = new Map<string, AskOn & { permission: boolean }>(), permissionsOn = new Map<string, string[]>(), work = workBySeat(open);
  for (const r of open) {
    if (!toPerson(r) || str(r.humanIntent) === 'update' || isSweep(r)) continue;
    const id = idOf(r), createdAt = str(r.tsCreated) ?? '', since = time(createdAt), permission = isPermissionAsk(r.humanQuestions, r);
    asks.set(id, { id, createdAt, summary: '', questions: [], permission });
    holds.set(id, { kind: permission ? 'permission' : 'question', ...(since !== undefined ? { since } : {}) });
    const on = permission ? work.get(str(r.sourceSession) ?? '') : undefined;
    if (on) permissionsOn.set(idOf(on), [...(permissionsOn.get(idOf(on)) ?? []), id]);
  }
  const places: PlaceContext = { q: NOTHING_READ, now: o.now, node: seat => o.seats.get(seat), seenWorking: o.worked, isPermission: a => asks.get(a.id)?.permission === true, denied: refusalsOn(o.seats.keys(), open, o.denied, o.acts) };
  const missionTag = (r: Json) => tagsOf(r).find(x => x.startsWith('mission:') && x.length > 8)?.slice(8);
  const acts = actsByRow(o.acts, open, r => o.missionOf?.(idOf(r)) ?? missionTag(r));
  for (const r of open) {
    const id = idOf(r);
    if (toPerson(r)) continue;
    const mine = [...new Set([str(r.blockedOn) ?? '', ...(permissionsOn.get(id) ?? [])])].flatMap(a => asks.get(a) ?? []);
    const place = await placeOf(r, mine, tagsOf(r).some(x => x.startsWith('mission:')), places), act = acts.get(id);
    const { kind, waitsOn, column, ...at } = act ? awaitingSeat(place, act.at) : place;
    // A place whose journal was not read has no date of its own.
    const since = at.partial ? undefined : time(at.since), sent = act && column !== 'mine' ? { sent: act } : {}, dated = { ...(since !== undefined ? { since } : {}), ...sent };
    if (kind === 'permission' || kind === 'stalled') holds.set(id, { kind, ...dated });
    else if (kind === 'question' || kind === 'team_choice') holds.set(id, { kind: 'question', ...dated });
    else if (kind === 'held') { const until = time(waitsOn?.at); holds.set(id, { kind, ...sent, ...(until !== undefined ? { until } : {}) }); }
    else holds.set(id, sent);
  }
  return holds;
}

export function createMap(deps: MapDeps): MapService {
  const now = deps.now ?? Date.now, home = deps.home ?? homedir();
  const delay = (ms: number) => deps.deadlineMs ?? ms;
  const http: RigHttp = (method, url, body) => within(delay(HTTP_MS), deps.http(method, url, body), { status: 0, json: undefined });
  const journals = new Map<string, { updated: string; steps: Json[] }>();
  const worked = new Map<string, number>(), workedAt = (seat: string): number => worked.get(seat) ?? 0;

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
      // What was sent lapses on its own while OpenRig runs; in a map that no longer changes, it would stay said for good.
      return last ? { map: { ...last, tasks: last.tasks.map(({ sent: _, ...task }) => task), stale: true } } : { error: 'stopped' };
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

    const holds = await holdsOf(open, { now: at, seats: new Map(st.rigs.flatMap(r => r.nodes.map(n => [n.session, n] as const))), worked: workedAt, denied: deps.denied, acts: deps.acts?.() ?? [], missionOf: deps.missionOf });
    const tasks = open.map((r): MapTask => {
      const id = idOf(r), card = deps.cardOf(id), summary = str(r.summary);
      return {
        id, title: (summary && oneLine(scrub(summary.slice(0, SUMMARY_MAX), home))) || id, from: str(r.sourceSession) ?? '', to: str(r.destinationSession) ?? '', state: str(r.state) ?? '',
        since: sinces.get(id) ?? time(r.tsUpdated) ?? time(r.tsCreated) ?? at, ...holds.get(id), ...(card ? { card } : {})
      };
    });
    // Links that were not read this time stay as they were in the last map: OpenRig may be slow, or stopping.
    const before = new Map(lastMap()?.teams.map(t => [t.rig, t.links]));
    const teams = st.rigs.map((r, i): MapTeam => ({
      rig: r.name, status: r.status, links: links[i] ?? before.get(r.name) ?? [],
      seats: r.nodes.map(n => ({
        seat: n.session, name: n.logicalId, runtime: n.runtime, ...(n.model ? { model: n.runningModel ?? n.model } : {}), ...(n.model && n.runningModel ? { savedModel: n.model } : {}), status: n.sessionStatus, activity: n.activity, stopped: n.stopped,
        ...(n.attention !== undefined ? { attention: n.attention } : {})
      }))
    }));
    const map: OpenRigMap = { at, teams, tasks, ...(q.partial() ? { partial: true } : {}) };
    keep(map);
    return { map };
  }

  let reading: Promise<MapRead> | undefined;
  return { read: () => (reading ??= readNow().finally(() => { reading = undefined; })), saw, workedAt, settled: () => writing };
}
