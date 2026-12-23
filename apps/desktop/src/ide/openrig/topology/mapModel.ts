import { COORDINATOR_RIG, COORDINATOR_SEAT, KERNEL_OPERATOR, KERNEL_RIG, type HumanAsk, type MapSeat, type MapTask, type MapTeam, type OpenRigMap, type OpenRigState, type Session } from '@ledge/protocol';
import { askMachine } from '../../../asks/model';
import { sessionOfSeat } from '../../../openrig/model';
import { restingWithWork } from '../../../session/background';
import { roleLabel } from '../model';
import { flowOf, type Box, type LayoutTeam, type MapFrame, type MapLayout } from './layout';

/** « OpenRig › Topologie » as pure functions: what each agent does, who asks what, which tasks go from whom to whom, and the lines
 *  between them. */

/** What an agent does, in the mockup's words; `unknown` when neither OpenRig nor Ledge says it. */
export type Act = 'work' | 'idle' | 'held' | 'parked' | 'ask' | 'bg' | 'off' | 'unknown';

export interface SceneSeat {
  /** The full session name, made unique as its team's `id` is. */ id: string; /** The full session name. */ seat: string; rig: string; /** Its team's `id`. */ team: string;
  /** Its Ledge session's name, else its role's; no other agent of its team has it. */ name: string; /** `dev.back` */ role: string;
  runtime: string; /** The one saved for its next start, or the one it runs on when `savedModel` is another. */ model?: string; savedModel?: string; act: Act; session?: Session;
  /** Its open tasks, those it has begun first. */ tasks: MapTask[];
}
export interface SceneTeam { /** Its name, made unique: OpenRig may keep a stopped rig of the same name. */ id: string; rig: string; stopped: boolean; seats: SceneSeat[]; delegates: { from: string; to: string }[] }
/** Something the person is asked. */
export interface SceneAsk {
  key: string; seat: string; /** Its agent cannot go on without the answer. */ blocks: boolean; card?: string; /** The task that names the card. */ task?: string;
  /** All absent when OpenRig only says that the agent needs someone. */ kind?: 'permission' | 'question'; title?: string; since?: number;
}
/** Tasks in flight between two seats of a team, or (`outer`) between two teams, the coordinator being one. */
export interface SceneLink { key: string; outer: boolean; /** Seats, or for an outer link a team's `id`, and '' for the coordinator. */ from: string; to: string; /** They go both ways. */ both: boolean; tasks: MapTask[] }
export interface Scene {
  teams: SceneTeam[]; layout: LayoutTeam[];
  /** Who receives what the person asks: Ledge's coordinator, or the kernel; `count` its agents. */ coordinator: { kernel: boolean; count: number; seat: SceneSeat } | null;
  /** The coordinator's too, by `id`: a session name alone finds the agent that runs. */ seats: Map<string, SceneSeat>;
  asks: SceneAsk[]; links: SceneLink[];
}

export interface SceneInput {
  map: OpenRigMap; state: OpenRigState | null; sessions: readonly Session[]; asks: readonly HumanAsk[]; machine: string;
  /** The machine does not answer: what its agents do now is not known. */ away?: boolean;
}

const WORKS = new Set(['running', 'working', 'busy']), RESTS = new Set(['idle', 'idle-at-prompt']);
const DOWN = new Set(['exited', 'detached', 'superseded', 'stopped']);
const UP = new Set(['running', 'partial']);
const isPerson = (seat: string): boolean => seat.endsWith('@external');
const asks = (t: MapTask): t is MapTask & { kind: 'permission' | 'question' } => t.kind === 'permission' || t.kind === 'question';

/** Its agent waits for the person. */
const waits = (s: Session): boolean => s.state === 'waiting_permission' || s.state === 'waiting_input' || s.state === 'error';

function actOf(s: MapSeat, o: { off: boolean; away: boolean; session: Session | undefined; tasks: readonly MapTask[]; asking: boolean; permission: boolean }): Act {
  const { session } = o;
  if (o.off || DOWN.has(s.status) || (s.stopped && s.status !== 'running')) return 'off';
  if (o.away) return 'unknown';
  if (session && waits(session)) return 'ask';
  // OpenRig's reading of an agent stopped on a permission may still say that it runs.
  if (!session && o.permission) return 'ask';
  // What Ledge sees of its session is ahead of OpenRig's own reading.
  if (session ? session.state === 'working' || session.state === 'starting' : WORKS.has(s.activity)) return 'work';
  // OpenRig says that the agent needs someone: a start that failed, a prompt.
  if (s.attention) return 'ask';
  if (o.asking) return 'ask';
  if (o.tasks.some(t => t.kind === 'stalled')) return 'parked';
  if (o.tasks.some(t => t.kind === 'held')) return 'held';
  if (session && restingWithWork(session)) return 'bg';
  return session?.state === 'idle' || (!session && RESTS.has(s.activity)) ? 'idle' : 'unknown';
}

/** The team that holds the coordinator's place, and the seat that answers for it. */
function coordinating(map: OpenRigMap, state: OpenRigState | null): { team: MapTeam; seat: MapSeat } | null {
  const team = (rig: string) => map.teams.find(t => t.rig === rig && UP.has(t.status)) ?? map.teams.find(t => t.rig === rig);
  const ledge = team(COORDINATOR_RIG), kernel = team(KERNEL_RIG);
  const receiver = state?.receiver;
  const own = ledge?.seats.find(s => s.seat === COORDINATOR_SEAT);
  // Without OpenRig's word on who receives (stopped, offline), the coordinator that was there is the one.
  if (ledge && own && (receiver ? receiver === COORDINATOR_SEAT : !kernel || UP.has(ledge.status) || !UP.has(kernel.status))) return { team: ledge, seat: own };
  const seat = kernel?.seats.find(s => s.seat === (receiver ?? KERNEL_OPERATOR)) ?? kernel?.seats[0];
  return kernel && seat ? { team: kernel, seat } : null;
}

/** The agents of a team by name: their Ledge session's, else the shortest of `build`, `build-2` and `dev.build` that no other one has. */
function namesOf(team: MapTeam, named: (seat: string) => Session | undefined): Map<string, string> {
  const forms = (s: MapSeat): string[] => { const own = named(s.seat)?.name; return own !== undefined ? [own] : [roleLabel(team.rig, s.name), ...(team.rig === KERNEL_RIG ? [] : [s.name.slice(s.name.indexOf('.') + 1)]), s.name]; };
  const all = team.seats.map(s => ({ seat: s.seat, forms: forms(s) }));
  return new Map(all.map(({ seat, forms: mine }) => [seat, mine.find((f, i) => !all.some(o => o.seat !== seat && o.forms[Math.min(i, o.forms.length - 1)] === f)) ?? mine.at(-1)!]));
}

export function sceneOf({ map, state, sessions, asks: human, machine, away = false }: SceneInput): Scene {
  const stale = map.stale === true;
  const holder = coordinating(map, state);
  const named = (seat: string): Session | undefined => sessionOfSeat(sessions, seat, machine);
  /** The session, when what it says is of now. */
  const live = (seat: string): Session | undefined => { const s = stale || away ? undefined : named(seat); return s?.offline ? undefined : s; };

  // The rows of the person first, then a task its agent cannot go on with, then what only Ledge sees of a session: one per agent for these two.
  const asked: SceneAsk[] = [];
  // Read before the machine fell silent, they may have had their answer.
  if (!stale && !away) {
    const has = (seat: string) => asked.some(a => a.seat === seat && a.blocks);
    /** One that asked and goes on is not held: a permission holds it, a question only when one of its tasks waits for the answer. */
    const holds = (seat: string, kind: 'permission' | 'question') => kind === 'permission' || map.tasks.some(t => t.to === seat && t.kind === 'question');
    for (const t of map.tasks) if (isPerson(t.to) && asks(t)) asked.push({ key: t.id, seat: t.from, blocks: holds(t.from, t.kind), kind: t.kind, title: t.title, since: t.since, ...(t.card ? { card: t.card, task: t.id } : {}) });
    for (const a of human) if (askMachine(a) === machine && a.kind !== 'update' && !map.tasks.some(t => t.id === a.id)) asked.push({ key: a.id, seat: a.from.seat, blocks: holds(a.from.seat, 'question'), kind: 'question', title: a.summary, since: Date.parse(a.createdAt) || map.at });
    for (const t of map.tasks) if (!isPerson(t.to) && asks(t) && !has(t.to)) asked.push({ key: t.id, seat: t.to, blocks: true, kind: t.kind, title: t.title, since: t.since, ...(t.card ? { card: t.card, task: t.id } : {}) });
    for (const s of map.teams.flatMap(t => t.seats)) {
      const session = live(s.seat);
      if (session && waits(session) && !has(s.seat)) asked.push({ key: `session ${s.seat}`, seat: s.seat, blocks: true, kind: session.state === 'waiting_permission' ? 'permission' : 'question', title: session.pending?.text ?? session.title, since: Date.parse(session.lastActivityAt) || map.at });
    }
  }

  const seats = new Map<string, SceneSeat>();
  // Two rigs of one name may have the same seats. Sessions and tasks only give the address: they are taken for the one that runs.
  const owner = new Map<string, MapTeam>();
  for (const t of [...map.teams.filter(t => UP.has(t.status)), ...map.teams]) for (const s of t.seats) if (!owner.has(s.seat)) owner.set(s.seat, t);
  const seatOf = (team: MapTeam, id: string, s: MapSeat, name: string): SceneSeat => {
    const own = owner.get(s.seat) === team, session = own ? live(s.seat) : undefined;
    const held = own ? map.tasks.filter(t => t.to === s.seat) : [];
    const tasks = [...held.filter(t => t.state === 'in-progress'), ...held.filter(t => t.state !== 'in-progress')];
    const seat: SceneSeat = {
      id: own ? s.seat : `${id} ${s.seat}`, seat: s.seat, rig: team.rig, team: id, name, role: s.name, runtime: s.runtime, ...(s.model ? { model: s.model } : {}), ...(s.savedModel ? { savedModel: s.savedModel } : {}),
      act: actOf(s, { off: stale || team.status === 'stopped', away, session, tasks, asking: own && asked.some(a => a.seat === s.seat && a.blocks), permission: own && asked.some(a => a.seat === s.seat && a.kind === 'permission') }), ...(session ? { session } : {}), tasks
    };
    // OpenRig says that it needs someone, and nothing else says why.
    if (own && seat.act === 'ask' && !asked.some(a => a.seat === s.seat && a.blocks)) asked.push({ key: `attention ${s.seat}`, seat: s.seat, blocks: true });
    seats.set(seat.id, seat);
    return seat;
  };
  const teams: SceneTeam[] = [];
  let coordinator: Scene['coordinator'] = null;
  for (const t of map.teams) {
    const id = teams.some(o => o.id === t.rig) ? `${t.rig} ${teams.length}` : t.rig;
    const names = namesOf(t, seat => (owner.get(seat) === t ? named(seat) : undefined)), all = t.seats.map(s => seatOf(t, id, s, names.get(s.seat)!));
    if (holder?.team === t) {
      const kernel = t.rig === KERNEL_RIG;
      // A plain terminal is no agent.
      coordinator = { kernel, count: all.filter(s => s.runtime !== 'terminal').length, seat: all.find(s => s.seat === holder.seat.seat)! };
      continue;
    }
    const idIn = (seat: string): string => all.find(s => s.seat === seat)?.id ?? seat;
    const stopped = stale || (!UP.has(t.status) && all.every(s => s.act === 'off'));
    // The kernel that the coordinator replaced shows only while it still runs.
    if (t.rig === KERNEL_RIG && stopped && holder) continue;
    teams.push({ id, rig: t.rig, stopped, seats: all, delegates: t.links.filter(l => l.kind === 'delegates_to').map(({ from, to }) => ({ from: idIn(from), to: idIn(to) })) });
  }

  /** The end of an outer link: a team, or '' for the coordinator's place. */
  const endOf = (seat: string): string | null => { const s = seats.get(seat); return !s ? null : s.rig === holder?.team.rig ? '' : teams.some(t => t.id === s.team) ? s.team : null; };
  const links = new Map<string, SceneLink>();
  for (const f of flowOf(map.tasks)) {
    const from = endOf(f.from), to = endOf(f.to);
    if (from === null || to === null || (from === '' && to === '')) continue;
    const tasks = map.tasks.filter(t => t.from === f.from && t.to === f.to);
    if (from === to) { const key = JSON.stringify([f.from, f.to]); links.set(key, { key, outer: false, from: f.from, to: f.to, both: false, tasks }); continue; }
    const key = JSON.stringify([from, to].sort()), had = links.get(key);
    if (had) { had.tasks.push(...tasks); had.both ||= had.from !== from; } else links.set(key, { key, outer: true, from, to, both: false, tasks });
  }
  // Read from the coordinator when tasks go both ways.
  const ordered = [...links.values()].map(l => (l.both && l.to === '' ? { ...l, from: '', to: l.from } : l));
  return { teams, layout: teams.map(t => ({ rig: t.id, seats: t.seats.map(s => ({ seat: s.id, name: s.name })), delegates: t.delegates })), coordinator, seats, asks: asked, links: ordered };
}

/** Of the tasks between agents, those the map can show. */
export const inFlight = (scene: Scene): number => scene.links.reduce((n, l) => n + l.tasks.length, 0);

/** A map without tasks nor links, from what an older Ledge says of its teams. */
export const mapOfState = (state: OpenRigState): OpenRigMap => ({
  at: Date.parse(state.at) || Date.now(), tasks: [],
  teams: state.rigs.map(r => ({ rig: r.name, status: r.status, links: [], seats: r.nodes.map(n => ({
    seat: n.session, name: n.logicalId, runtime: n.runtime, ...(n.model ? { model: n.model } : {}), status: n.sessionStatus, activity: n.activity, stopped: n.stopped, ...(n.attention !== undefined ? { attention: n.attention } : {})
  })) }))
});

export interface MapLine {
  key: string; d: string; kind: 'lead' | 'coord' | 'ask' | 'flow'; width: number;
  /** Outside the frames, and never over one. */ outer: boolean;
  /** A flow's number of tasks, and where it is written. */ link?: SceneLink; at?: { x: number; y: number };
}

const right = (b: Box): number => b.x + b.w, bottom = (b: Box): number => b.y + b.h, midX = (b: Box): number => b.x + b.w / 2, midY = (b: Box): number => b.y + b.h / 2;
/** Between two rows of frames: the coordinator's lines run just over the lower one, the person's just under the upper one. */
const OVER = 4, UNDER = 4;
/** The room a number takes, for two of them not to cover each other. */
const BADGE_W = 20, BADGE_H = 18;

/** Every line of the map. Outside the frames they take the room between the rows, the gutter between the two columns, and the zone's sides. */
export function linesOf(scene: Scene, l: MapLayout, flows: boolean): MapLine[] {
  const lines: MapLine[] = [];
  const top = Math.min(...l.frames.map(f => f.box.y)), leftmost = Math.min(...l.frames.map(f => f.box.x));
  const two = l.frames.some(f => f.box.x > leftmost);
  const centre = midX(l.coordinator), ground = Math.max(0, ...l.frames.map(f => bottom(f.box))) + 34;
  const frameOf = new Map(l.frames.map(f => [f.rig, f]));
  const link = (key: string) => (flows ? scene.links.find(x => x.key === key) : undefined);
  const flow = (x: SceneLink): Pick<MapLine, 'kind' | 'width' | 'link'> => ({ kind: 'flow', width: 1 + x.tasks.length * 1.3, link: x });

  for (const [i, f] of l.frames.entries()) {
    const team = scene.teams[i]!, cx = midX(f.box), low = bottom(l.coordinator);
    const between = link(JSON.stringify(['', f.rig].sort()));
    if (scene.coordinator && (flows ? between : !team.stopped || scene.teams.every(t => t.stopped))) {
      const first = f.box.y === top, y = first ? (low + top) / 2 : f.box.y - OVER, lane = two ? centre : leftmost - 7;
      const d = first ? `M${centre},${low}V${y}H${cx}V${top}` : two ? `M${centre},${low}V${y}H${cx}V${f.box.y}` : `M${centre},${low}V${(low + top) / 2}H${lane}V${y}H${cx}V${f.box.y}`;
      lines.push({ key: `coordinator ${f.rig}`, d, outer: true, ...(between ? { ...flow(between), at: { x: (cx + (first ? centre : lane)) / 2, y } } : { kind: 'coord', width: 1.4 }) });
    }
    if (scene.asks.some(a => team.seats.some(s => s.seat === a.seat))) {
      const row = Math.max(...l.frames.filter(o => o.box.y === f.box.y).map(o => bottom(o.box)));
      const last = !l.frames.some(o => o.box.x === f.box.x && o.box.y > f.box.y);
      const side = two && f.box.x === leftmost ? leftmost - 7 : right(f.box) + (two ? 7 : 9);
      const out = last ? '' : `V${row + UNDER}H${side}`;
      lines.push({ key: `ask ${f.rig}`, d: `M${cx},${bottom(f.box)}${out}V${ground}H${midX(l.you)}V${l.you.y}`, kind: 'ask', width: 1.5, outer: true });
    }
    if (flows) inTeam(scene, f, lines, flow); else leads(team, f, lines);
  }
  if (flows) for (const x of scene.links) {
    const a = frameOf.get(x.from), b = frameOf.get(x.to);
    if (!x.outer || !a || !b) continue;
    const lane = two ? centre + 4 : right(a.box) + 4;
    const edge = (f: MapFrame) => (two && f.box.x > leftmost ? f.box.x : right(f.box));
    lines.push({ key: x.key, d: `M${edge(a)},${midY(a.box)}H${lane}V${midY(b.box)}H${edge(b)}`, outer: true, ...flow(x), at: { x: lane, y: (midY(a.box) + midY(b.box)) / 2 } });
  }
  const put: { x: number; y: number }[] = [];
  for (const { at } of lines) {
    if (!at) continue;
    while (put.some(p => Math.abs(p.x - at.x) < BADGE_W && Math.abs(p.y - at.y) < BADGE_H)) at.y += BADGE_H;
    put.push(at);
  }
  return lines;
}

/** Who leads whom inside a frame: from the head down its middle, from another agent beside it. */
function leads(team: SceneTeam, f: MapFrame, lines: MapLine[]): void {
  const box = new Map(f.seats.map(s => [s.seat, s.box]));
  for (const { from, to } of team.delegates) {
    const a = box.get(from), b = box.get(to);
    if (!a || !b || from === to) continue;
    lines.push({ key: `lead ${from} ${to}`, d: route(f, from, a, b, from === f.head ? 0 : 12).d, kind: 'lead', width: 1.3, outer: false });
  }
}

function inTeam(scene: Scene, f: MapFrame, lines: MapLine[], flow: (x: SceneLink) => Pick<MapLine, 'kind' | 'width' | 'link'>): void {
  const box = new Map(f.seats.map(s => [s.seat, s.box]));
  let i = 0;
  for (const x of scene.links) {
    const a = box.get(x.from), b = box.get(x.to);
    if (x.outer || !a || !b) continue;
    // Drawn from the head, whichever way the tasks go; the two ways then stay apart.
    const back = x.to === f.head;
    const { d, at } = back ? route(f, x.to, b, a, 5, 8) : route(f, x.from, a, b, x.from === f.head ? (i++ % 2 ? 5 : -5) : a.y === b.y ? 0 : 12);
    lines.push({ key: x.key, d, outer: false, ...flow(x), at });
  }
}

/** From one seat to another by the frame's middle, `shift` beside it; `drop` lowers the arrival. */
function route(f: MapFrame, from: string, a: Box, b: Box, shift: number, drop = 0): { d: string; at: { x: number; y: number } } {
  const trunk = midX(f.box) + shift, ex = b.x > trunk ? b.x : right(b), ey = midY(b) + drop;
  if (from === f.head) return { d: `M${trunk},${bottom(a)}V${ey}H${ex}`, at: { x: (trunk + ex) / 2, y: ey } };
  const sy = midY(a), sx = a.x > trunk ? a.x : right(a);
  // Towards the head, which sits on the middle: up to its lower edge.
  if (b.x < trunk && trunk < right(b)) return { d: `M${sx},${sy}H${trunk}V${bottom(b)}`, at: { x: trunk, y: (sy + bottom(b)) / 2 } };
  return { d: `M${sx},${sy}H${trunk}V${ey}H${ex}`, at: sy === ey ? { x: (trunk + ex) / 2, y: ey } : { x: trunk, y: (sy + ey) / 2 } };
}
