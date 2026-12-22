import { ARCHIVE_PAGE, backgroundOf, BoardColumnSchema, daemonDown, DEFAULT_ARCHIVE_AFTER_MS, isArchived, KERNEL_OPERATOR, KERNEL_RIG, operatorOf, roleOf, type BoardCard, type BoardColumn, type BoardKind, type HumanAsk, type OpenRigArchived, type OpenRigBoardChanged, type OpenRigCardDetail, type OpenRigState, type RigSeat, type Session } from '@ledge/protocol';
import type { GateEnvelope } from './openrigGate.js';
import { PERSON } from './openrigGoals.js';
import type { RigHttp } from './openrigHuman.js';
import { missionIdOf } from './openrigRequests.js';
import { groupByMission, type ChainCard, type MissionCard } from './openrigMissionCards.js';
import {
  CHAIN_MAX, CHANGED_MS, ENDS, externalText, handedOn, isExternal, isPerson, isSweep, isSystemNote, OPERATOR_RIGS, obj, oneLine, queueReader,
  rigOf, sinceOf, str, titleOf, type Json, type QueueReader
} from './openrigMissions.js';

/**
 * #162: the Missions board (docs/mockups/ledge-openrig-gate-board-flow.html, section 2; decisions D2, D5). One card per chain: the rows
 * linked by `handedOffFrom` / `handedOffTo` from a root the person (`ledge@external`), the coordinator or Max started. The card's column
 * and kind come from the chain's last row; a question to the person is attached to the card it blocks. Everything is read from OpenRig
 * as it keeps it (its queue's list and row routes, `rig ps --nodes` through the state), nothing is asked of a seat.
 *
 * The person (`ledge@external`, whose asks these are) and the coordinator (`coord-agent@ledge`, whose open rows are the « Coordinateur »
 * cards) are never the same seat here: a row to the person is never a card of its own, and the person never holds a card.
 *
 * Seats also hand work on without a handoff: they create a row and block their own on it (`blockedOn`). That is a delegation when the
 * row waited on was created by the seat that holds the blocked one, or when the blocked row is that seat's own follow-up (a row from a
 * seat to itself). The card then follows it down to the row that has the work, and takes its column, kind and holder from there
 * (« Une carte = un travail », « Ledge suit jusqu'au bout »): the rows it went through are the card's, never cards of their own. A wait on
 * work nobody of the chain asked for stays « Bloquée ». A delegated row that ended is still known from its waiting row's journal (the
 * `blocked` step names it), so its end is not « Livré » on its own while the request goes on.
 *
 * #217: Ledge tags every request `mission:<id>`, and the chains of one mission are one card (openrigMissionCards.ts groups them, last).
 * A chain's mission is the first such tag from its root down, delegations included. A chain another seat started is read too: with a
 * mission it is part of that mission's card, without one it is a card « sans mission » (`loose`) while it is open.
 */

export { CHAIN_MAX };
/** D5: open work whose holder has shown no activity this long is « lâchée ». */
export const STALLED_MS = 15 * 60_000;
/** How long a chain that ended stays in « Livré » by default; the machine's own delay is `BoardDeps.archiveAfter`. */
export const DELIVERED_MS = DEFAULT_ARCHIVE_AFTER_MS;
/** The ended rows the archive reads, newest first: beyond them it says `partial` (its total is then a lower bound). */
export const ARCHIVE_ROWS = 1000;
const NOBODY = 'personne n\'y travaille';
/** The tags whose value is a proof (`pr:12`, `branch:fix/x`, `review:approved`, `ci:green`). */
const PROOF_TAGS = ['pr', 'branch', 'review', 'ci'] as const;
const COLUMN_ORDER: readonly BoardColumn[] = BoardColumnSchema.options;
/** Seat activities, as OpenRig's `agentActivity.state` and arbitrated activity name them. */
const WORKING = new Set(['running', 'working', 'busy']);
const IDLE = new Set(['idle', 'idle-at-prompt']);
/** OpenRig's escalation of a seat's permission prompt (runner-permissions.js): a decision row to the person, tagged so, whose question id is this. */
const PERMISSION_TAG = 'runner-permission', PERMISSION_QUESTION = 'permission';

export type BoardRead = Omit<OpenRigBoardChanged, 'type' | 'requestId' | 'machineId' | 'gate'>;
export type CardDetail = Omit<OpenRigCardDetail, 'type' | 'requestId' | 'machineId'>;
export type ArchiveRead = Omit<OpenRigArchived, 'type' | 'requestId' | 'machineId'>;
export interface BoardDeps {
  state: () => Promise<OpenRigState>;
  http: RigHttp;
  /** What waits on the person (`HumanChannelService.list()`'s asks). */ asks: () => Promise<HumanAsk[]>;
  /** The envelopes the gate received (`GateService.journal()`). */ journal: () => Promise<GateEnvelope[]>;
  now?: () => number;
  /** How long an ended task stays in « Livré » (the machine's setting); the archive has the ones that ended before. Default 24 h. */
  archiveAfter?: () => number;
  /** Issue #1: whether the seat, at its prompt, still has work in the background (subagents, background commands), as the Rigs view's
   *  hollow blue dot says. Such a seat is working: its card is « En cours », never « Lâchée ». */ background?: (seat: string) => boolean;
  /** When the person last opened the card (ISO): only update envelopes received after it count. Undefined: never opened. A time,
   *  not a count, so the journal keeping only its last envelopes never hides a new one. */ seen: (cardId: string) => string | undefined;
}
export interface BoardService {
  read(): Promise<BoardRead>;
  detail(id: string): Promise<CardDetail>;
  /** The « lâchée » cards of the last read. */ stalledNow(): BoardCard[];
  /** The open row that decided a card's column in the last read (the row a gesture acts on); undefined for a card not read or ended,
   *  but for an ended mission whose id is no row's (`mission:<id>`): the row that decided it, so a note still has one to go to. */ lastRow(cardId: string): string | undefined;
  /** The open row at the end of a chain's own handoffs in the last read, by the chain's card id, also once that chain is part of a
   *  mission's card: the row that waits, never the delegated one it waits on. Attaching a task tags it. */ ownRow(cardId: string): string | undefined;
  /** The mission of a card of the last read, or of an archive page. */ missionOf(cardId: string): string | undefined;
  /** Whether the last read could not read a list, a row or a journal of the queue, so it may not know whose a row is. */ missed(): boolean;
  /** The card of the last read a row belongs to, which a gesture naming it must name: the open card whose own chain or open
   *  delegation holds it, before an ended card that only lists it. */ cardOf(qitemId: string): string | undefined;
  /** The card a piece of news or an update about a row is counted on: one of its chains' rows, or news that answers one (`replyTo`). */ newsCardOf(qitemId: string): string | undefined;
  /** The archive (docs/mockups/ledge-openrig-board-archive.md): the chains that ended before the delay, as « Livré » shows them, newest
   *  first, `limit` (50) at a time after `before` (the previous page's `next`). Reads only; never changes a row. */
  archive(o?: { before?: string; limit?: number }): Promise<ArchiveRead>;
  /** The open rows of a card of the last read that follows a delegation, the request's first and the row with the work last: what
   *  « Annuler » drops, so the whole request stops (Guillaume, 2026-12-22, « b »). For a mission, those of the chain that decided its
   *  column, as `lastRow`: its other tasks go on. Empty for a card not read, ended, or with no delegation. */ openRows(cardId: string): string[];
  /** The cards of the last read that took in others' rows (a delegation, or a mission's chains), with the ids those had as cards: what was said of them
   *  (a stalled episode) is not said again under the card that took them in. */ merged(): ReadonlyMap<string, readonly string[]>;
  /** The delivered missions of the last read, with the ids of their chains that may have been told as cards of their own: those the
   *  person, the coordinator or Max started, still within the « Livré » delay. */ ended(): ReadonlyMap<string, readonly string[]>;
}

const tagsOf = (r: Json): string[] => (Array.isArray(r.tags) ? r.tags.filter((t): t is string => typeof t === 'string') : []);
/** The first mission met from the root down: a request's own beats the one a team gave to a part of its work (#217). */
const missionOf = (chain: readonly Json[]): string | null => {
  for (const r of chain) for (const t of tagsOf(r)) if (t.startsWith('mission:') && t.length > 8) return t.slice(8);
  return null;
};
/** A row OpenRig made itself (`daemon@…`, `…@system`, its notices, « the team is ready »): information, never a seat's work. */
const isOpenRigs = (r: Json): boolean => /^daemon@|@system$/.test(str(r.sourceSession) ?? '') || tagsOf(r).some(t => t === 'roster-ready' || t.startsWith('openrig-notice:'));
/** An open row that keeps its mission from being delivered: any but the queue's own sweep and news the person has not marked seen. */
const keepsOpen = (r: Json): boolean => OPEN.has(str(r.state) ?? '') && !isSweep(r) && str(r.humanIntent) !== 'update';
const idOf = (r: Json): string => str(r.qitemId)!;
const askText = (a: HumanAsk): string => oneLine(a.questions[0]?.question ?? a.summary);
const ms = (iso: string | null | undefined): number => (iso ? Date.parse(iso) || 0 : 0);
const iso = (t: number): string => new Date(t).toISOString();
const OPEN = new Set(['pending', 'in-progress', 'blocked']);

/** Issue #1: whether a seat sits at its prompt while its agent still has work in the background (subagents, background commands),
 *  as the Rigs view's hollow blue dot says: one of its Ledge sessions, not archived, at rest, with such work. */
export const restingWithWork = (sessions: readonly Session[], seat: string): boolean =>
  sessions.some(s => s.rig?.seat === seat && !isArchived(s) && s.state === 'idle' && !!backgroundOf(s));
/** A delegation: `target` was created by the seat that holds `waiting`, or `waiting` is that seat's own follow-up. */
const delegates = (waiting: Json, target: Json): boolean => {
  const holder = str(waiting.destinationSession);
  return !!holder && (str(target.sourceSession) === holder || str(waiting.sourceSession) === holder);
};
/** A wait on another row (not on a seat, a person, or an external or auth gate). */
const onRow = (on: string | null | undefined): on is string => !!on && !isExternal(on) && !on.includes('@');
/** The rows a row was ever blocked on, from its journal's `blocked` steps (OpenRig clears `blockedOn` once the wait is over). */
const blockedOnOf = (steps: readonly Json[]): string[] => steps.flatMap(s => {
  const target = str(s.closureTarget);
  return str(s.state) === 'blocked' && onRow(target) ? [target] : [];
});

/**
 * The rows a chain delegated its work to, read with `q`: `follow` goes down the open delegations (each through its own handoffs) to the
 * row that has the work now, `end`; `past` adds those that ended, named by the journals of the chain's rows. `rows`: every row met,
 * `roots`: the ids of the delegated rows (each the root of its own handoffs). `stop` keeps a row from being followed into.
 */
/** Never followed into: a request to a person (the row waiting on it is « À toi »), or the queue's own sweep. */
const toPerson = (r: Json): boolean => isPerson(str(r.destinationSession) ?? '') || !!str(r.humanIntent) || isSweep(r);
async function delegated(q: ReturnType<typeof queueReader>, chain: readonly Json[], stop: (r: Json) => boolean = toPerson):
  Promise<{ end: Json; rows: Json[]; roots: string[]; path: string[]; partial: boolean }> {
  const seen = new Set(chain.map(c => str(c.qitemId)!));
  const rows: Json[] = [], roots: string[] = [];
  /** The open row of each level followed, from the chain's own down to the one with the work. */
  const path: string[] = [str(chain.at(-1)!.qitemId)!];
  let partial = false, end = chain.at(-1)!;
  const take = (down: readonly Json[], root: string) => { roots.push(root); for (const c of down) { seen.add(str(c.qitemId)!); rows.push(c); } };
  // Down the delegations still open, to the row that has the work.
  for (let hops = 0; str(end.state) === 'blocked' && hops < CHAIN_MAX; hops++) {
    const on = str(end.blockedOn);
    if (!onRow(on) || seen.has(on)) break;
    const b = await q.row(on);
    if (!b) { partial = true; break; }
    if (!delegates(end, b) || stop(b)) break;
    const { chain: down, whole } = await q.forward(b);
    const tail = down.at(-1)!;
    // Its work ended (the wait is about to lift) or it went to someone who is no card's: the waiting row still speaks.
    if (!OPEN.has(str(tail.state) ?? '') || stop(tail)) break;
    if (!whole) partial = true;
    take(down, on); end = tail; path.push(str(tail.qitemId)!);
  }
  // The delegations that ended: their rows are the card's (its news, its updates), never a « Livré » card of their own. Read from the
  // journals of the chain's last row and of the rows delegated to (read for the card anyway): a delegation made by a row before it
  // was handed on is not looked for, so a read costs no journal per handed-on row.
  for (const r of [chain.at(-1)!, ...rows]) {
    if (rows.length >= CHAIN_MAX * 2) break;
    const steps = await q.journal(r);
    if (!steps) { partial = true; continue; }
    for (const on of blockedOnOf(steps)) {
      if (seen.has(on)) continue;
      const b = await q.row(on);
      if (!b || !delegates(r, b) || stop(b)) continue;
      const { chain: down, whole } = await q.forward(b);
      if (!whole) partial = true;
      take(down, on);
    }
  }
  return { end, rows, roots, path, partial };
}

/** Whose chain it is: the person's own request with a mission, one the person, the coordinator or Max started, or another seat's. A
 *  chain never takes in one of a higher rank, so a seat waiting on a request never hides the request's card behind its own. */
const RANK = { seat: 0, given: 1, request: 2 } as const;

/** An ended chain's card. `live`: a task it delegated is still open. `given`: whether it is a card without a mission too. */
type EndedCard = ChainCard & { roots: string[]; live: boolean; given: boolean };

export function createBoard(deps: BoardDeps): BoardService {
  const now = deps.now ?? Date.now;
  const journals = new Map<string, { updated: string; steps: Json[] }>();
  /** Rows that ended or were handed on no longer change: kept across reads, so a chain's older rows are read once. */
  const closed = new Map<string, Json>();
  /** When each seat was last seen working, so that a seat busy on a row it has not touched is not « lâchée ». */
  const seenWorking = new Map<string, number>();
  let stalled: BoardCard[] = [];
  let missed = false;
  /** `liveRows`: the rows of the last read's cards that are not « Livré » (still open), which the archive leaves out. */
  let liveRows = new Set<string>();
  let lastRows = new Map<string, string>(), rowCards = new Map<string, string>(), holders = new Map<string, string>(), ownRows = new Map<string, string>(), mergedIds = new Map<string, string[]>(), endedIds = new Map<string, string[]>(), pathOf = new Map<string, string[]>();
  /** The missions of the last read with an open row, which the archive leaves out whole. */
  let liveMissions = new Set<string>();
  /** Each card's mission and its chains' root rows, from the last read and the archive's pages: what its detail reads. */
  let shown = new Map<string, { mission?: string; roots: string[] }>();
  const archived = new Map<string, { mission?: string; roots: string[]; row?: string }>();
  /** Each mission's first request, kept across reads (its row leaves the reads a day after it ended), and the missions whose rows were
   *  asked for: only then is the first request known for certain, or known not to exist. */
  const requests = new Map<string, { id: string; title: string; to: string; at: string }>();
  const asked = new Set<string>();
  /** The title of the task each mission was made from (attaching a task to a new mission names it from that task), kept like the
   *  requests: it names the mission the person made no request of, never by its id. */
  const taskTitles = new Map<string, string>();
  /** The mission of each row a chain of that mission delegated: the waiting row leaves the reads a day after it ended, the task it
   *  waited on may go on for days. `firm`: the delegation comes from the person's request, directly or through such links, and beats
   *  the row's own tag. Any other wait only gives a mission to a row with no tag: it never takes another mission's task. */
  const links = new Map<string, { mission: string; firm: boolean }>();
  const link = (roots: readonly string[], mission: string | null | undefined, firm: boolean) => {
    if (mission) for (const id of roots) { const had = links.get(id); if (!had || (firm && !had.firm)) links.set(id, { mission, firm }); }
  };
  const firmLink = (chain: readonly Json[]): string | undefined => chain.map(c => links.get(idOf(c))).find(l => l?.firm)?.mission;
  /** A chain's mission before what it delegated: its request's, else its own tag, else the one that waited on it. */
  const ownMission = (chain: readonly Json[]): string | null =>
    firmLink(chain) ?? missionOf(chain) ?? chain.map(c => links.get(idOf(c))?.mission).find(m => !!m) ?? null;
  /** Each mission's first request once it ended, as « Livré » shows it (null: it ended in a way « Livré » does not show). */
  const endedRequests = new Map<string, EndedCard | null>();
  const learn = (mission: string | undefined, r: ChainCard['request']) => {
    const had = mission ? requests.get(mission) : undefined;
    if (mission && r && (!had || r.at < had.at)) requests.set(mission, r);
  };
  /** A chain's request, when the person started it. */
  const requestOf = (root: Json, whole: boolean): Pick<ChainCard, 'request'> => (whole && str(root.sourceSession) === PERSON
    ? { request: { id: idOf(root), title: titleOf(root), to: str(root.destinationSession) ?? '', at: str(root.tsCreated) ?? '' } } : {});
  /** Finds the first request of each mission shown, by asking for the mission's rows once: a request in the read may be a later one. A
   *  list that fails makes the read partial and is asked for again at the next. */
  const nameMissions = async (q: QueueReader, chains: readonly ChainCard[]): Promise<void> => {
    chains.forEach(c => learn(c.card.mission, c.request));
    for (const mission of new Set(chains.flatMap(c => (c.card.mission ? [c.card.mission] : [])))) {
      if (asked.has(mission)) continue;
      const rows = await q.list(`/api/queue/list?tag=${encodeURIComponent(`mission:${mission}`)}`);
      if (!rows) continue;
      asked.add(mission);
      rows.forEach(q.keep);
      // Only the row that gives back the mission's id is the one it was named from: a team's own tag matches none.
      const task = rows.find(r => missionIdOf(titleOf(r), idOf(r)) === mission);
      if (task) taskTitles.set(mission, titleOf(task));
      for (const r of rows) {
        const { chain, end } = await q.walkBack(r);
        if (missionOf(chain) !== mission) continue;
        learn(mission, requestOf(chain[0]!, end === 'root').request);
        // What the archive goes by before the board was ever read; a board read then says it anew.
        if (keepsOpen(r) && !isOpenRigs(chain[0]!)) liveMissions.add(mission);
      }
    }
  };
  const rootsOf = (g: MissionCard) => ({ ...(g.card.mission ? { mission: g.card.mission } : {}), roots: g.members.map(m => m.card.id) });

  /** Whether OpenRig can be read, and the givers whose chains are cards: the person, the operator (coordinator), and Max (#163). */
  const reach = (st: OpenRigState): { url: string } | { openrig: BoardRead['openrig'] } => {
    if (!st.installed) return { openrig: 'absent' };
    if (daemonDown(st.daemon.state)) return { openrig: 'stopped' };
    if (st.daemon.state !== 'running' || !st.daemon.port) return { openrig: 'unreachable' };
    return { url: `http://127.0.0.1:${st.daemon.port}` };
  };
  const seatsOf = (st: OpenRigState): Map<string, RigSeat> => new Map(st.rigs.flatMap(r => r.nodes.map(n => [n.session, n] as const)));

  const archiveAfter = (): number => deps.archiveAfter?.() ?? DELIVERED_MS;

  /** What decides which rows are cards, for one read of OpenRig's state. */
  const scopeOf = (st: OpenRigState, q: QueueReader) => {
    const operator = operatorOf(st);
    const max = st.rigs.find(r => r.name === KERNEL_RIG)?.nodes.find(n => n.logicalId === 'operator.agent')?.session ?? KERNEL_OPERATOR;
    const givers = new Set([PERSON, ...(operator ? [operator, max] : [])]);
    const inside = (seat: unknown): boolean => OPERATOR_RIGS.has(rigOf(str(seat) ?? ''));
    /** A row's chain from its root, and whose it is; one not read whole counts as given, so it is always shown. `hidden`: a row inside
     *  the operator's rigs (but the operator's own), shown on no card of its own unless the person asked for it with a mission. Null
     *  for a row OpenRig made. */
    const chainOf = async (r: Json): Promise<{ chain: Json[]; whole: boolean; rank: number; hidden: boolean } | null> => {
      const { chain, end } = await q.walkBack(r);
      const whole = end === 'root', root = chain[0]!, to = r.destinationSession;
      if (whole && str(root.sourceSession) === PERSON && missionOf(chain)) return { chain, whole, rank: RANK.request, hidden: false };
      const theirs = inside(to) && to !== operator;
      if (!whole || chain.some(c => givers.has(str(c.sourceSession) ?? ''))) return { chain, whole, rank: RANK.given, hidden: theirs };
      if (isOpenRigs(root)) return null;
      return { chain, whole, rank: RANK.seat, hidden: theirs || (inside(root.sourceSession) && inside(to)) };
    };
    /** What a chain delegated and its mission. `rankOf`: the rank of the chain a row is known to belong to. A chain goes down into the
     *  rows of a higher one only to find its mission there: otherwise it would show, and act on, work that is not its own. */
    const follow = async (chain: readonly Json[], rank: number, rankOf: (id: string) => number | undefined = () => undefined) => {
      const above = (b: Json): boolean => (rankOf(idOf(b)) ?? (givers.has(str(b.sourceSession) ?? '') ? RANK.given : RANK.seat)) > rank;
      const linked = rank === RANK.request ? undefined : firmLink(chain), firm = rank === RANK.request || !!linked;
      const own = rank === RANK.request ? missionOf(chain) : ownMission(chain);
      const missionBelow = (rows: readonly Json[]): string | null => rows.map(r => ownMission([r])).find(m => !!m) ?? null;
      let d = await delegated(q, chain, stopAt);
      let mission = own ?? missionBelow(d.rows), stop = stopAt;
      if (d.rows.some(above) && (!mission || own)) {
        stop = b => stopAt(b) || above(b);
        d = await delegated(q, chain, stop);
        mission = own ?? missionBelow(d.rows);
      }
      /** A task of another mission: a wait on it is a wait, not a part of this chain's work, unless the person's request delegated it. */
      const foreign = (b: Json): boolean => { const its = firm ? firmLink([b]) : ownMission([b]); return !!its && its !== mission; };
      if (d.rows.some(foreign)) d = await delegated(q, chain, b => stop(b) || foreign(b));
      return { ...d, mission, firm };
    };
    /** Another person's row to a seat (`otto@external`): neither the person's request nor a seat's task, never a card « sans mission ». */
    const bySeat = (root: Json): boolean => { const from = str(root.sourceSession) ?? ''; return from.includes('@') && !isPerson(from); };
    /** Not followed into: a row nobody sees as a card, or one to the person (the row waiting on it is « À toi », with its holder). */
    const stopAt = (b: Json): boolean => toPerson(b) || (inside(b.destinationSession) && b.destinationSession !== operator);
    return { operator, chainOf, follow, bySeat };
  };
  type Scope = Pick<ReturnType<typeof scopeOf>, 'chainOf' | 'follow'>;

  /**
   * The cards of the chains that ended with one of `rows`: done with nothing to follow, refused or canceled, as « Livré » and the
   * archive show them. A chain another of them delegated to is part of that one; `known` says a chain that is some other card's. A
   * chain another seat started is one only within a mission: a task without a mission leaves the board when it ends.
   */
  const endedCards = async (q: QueueReader, x: Scope, rows: readonly Json[], known: (id: string, rank: number) => boolean): Promise<Map<string, EndedCard>> => {
    type Ended = { r: Json; kind: BoardKind; chain: Json[]; whole: boolean; rank: number; mission: string | null; ids: Set<string>; roots: string[]; live: boolean } & Pick<ChainCard, 'request'>;
    const ended: Ended[] = [];
    /** The highest rank that took each chain in. */
    const taken = new Map<string, number>();
    for (const r of rows) {
      const state = str(r.state) ?? '', reason = str(r.closureReason);
      if (!ENDS.has(state) || handedOn(r) || toPerson(r)) continue;
      const kind: BoardKind | null = state === 'denied' || reason === 'denied' ? 'denied'
        : state === 'canceled' || reason === 'canceled' ? 'canceled'
          : state === 'done' && reason === 'no-follow-on' ? 'delivered' : null;
      if (!kind) continue;
      const got = await x.chainOf(r);
      if (!got || got.hidden || (got.rank === RANK.seat && !ownMission(got.chain))) continue;
      const d = await x.follow(got.chain, got.rank);
      for (const id of d.roots) taken.set(id, Math.max(taken.get(id) ?? 0, got.rank));
      link(d.roots, d.mission, d.firm);
      ended.push({ r, kind, ...got, ...requestOf(got.chain[0]!, got.whole), whole: got.whole && !d.partial, mission: d.mission, roots: d.roots, live: d.rows.some(keepsOpen), ids: new Set([...got.chain, ...d.rows].map(idOf)) });
    }
    const out = new Map<string, EndedCard>();
    for (const { r, kind, chain, whole, rank, mission, ids, roots, live, request } of ended) {
      const state = str(r.state) ?? '', reason = str(r.closureReason);
      const id = idOf(chain[0]!);
      if (out.has(id) || known(id, rank) || (rank < RANK.request && (taken.get(id) ?? -1) >= rank)) continue;
      const dest = str(r.destinationSession) ?? '';
      out.set(id, { ids, roots, live, given: rank >= RANK.given, open: false, row: idOf(r), ...(request ? { request } : {}), card: {
        id, column: 'delivered', kind, since: str(r.tsUpdated) ?? '', title: titleOf(chain[0]!), asks: [], updates: 0,
        ...(mission ? { mission } : {}), holder: { seat: dest },
        ...(kind === 'delivered' ? {} : { waitsOn: { kind: 'row', qitemId: idOf(r), text: oneLine(str(r.resolution) ?? reason ?? state) } }),
        ...(whole ? {} : { partial: true })
      } });
    }
    return out;
  };

  /** A mission's first request once it left the reads: while the mission is shown, how the request ended is still its outcome. Null when
   *  it has none to give (erased, or ended in a way « Livré » does not show); undefined when it could not be read, to ask again. */
  const endedRequest = async (q: QueueReader, x: Scope, mission: string): Promise<EndedCard | null | undefined> => {
    const id = requests.get(mission)?.id;
    if (!id) return null;
    const kept = endedRequests.get(mission);
    if (kept !== undefined && (!kept || kept.card.id === id)) return kept;
    const root = await q.row(id);
    if (!root && q.failed(id)) return undefined;
    const { chain, whole } = root ? await q.forward(root) : { chain: [], whole: true };
    const end = chain.at(-1);
    // Handed on to a row not given back: a list that failed is asked again, an erased row is not.
    if (!whole && q.partial()) return undefined;
    if (end && whole && !ENDS.has(str(end.state) ?? '')) return null;
    const card = (end && (await endedCards(q, x, [end], () => false)).get(id)) ?? null;
    // Read in part: tried again at the next read.
    if (!card?.card.partial) endedRequests.set(mission, card);
    return card;
  };

  /** The archive's cursor: the last card of a page, by its delivery time and id (the order cards are listed in). */
  const cursorOf = (c: BoardCard): string => `${c.since}|${c.id}`;
  const newestFirst = (a: BoardCard, b: BoardCard): number => b.since.localeCompare(a.since) || a.id.localeCompare(b.id);
  const archive: BoardService['archive'] = async (o = {}) => {
    const st = await deps.state();
    const where = reach(st);
    if (!('url' in where)) return { cards: [], error: where.openrig };
    const q = queueReader({ http: deps.http, url: where.url, journals, closed });
    const cut = now() - archiveAfter();
    // OpenRig lists ended rows newest first by their last change; it has no « before » filter, so a page reads the window again
    // (rows and journals already read are kept) and is cut here.
    const rows = await q.list('/api/queue/list?state=done,canceled,denied&sort=updated', ARCHIVE_ROWS);
    if (!rows) return { cards: [], error: 'unreachable' };
    rows.forEach(r => q.keep(r));
    // Every ended chain is built as « Livré » builds it, so one that ended lately still takes in the older rows it delegated; then the
    // cut alone says « Livré » or archive. It is not the last read's « Livré », which may have been cut at a delay changed since.
    // A chain still open on the board is left out, and so is every chain of a mission with an open row.
    const chains = [...(await endedCards(q, scopeOf(st, q), rows, id => liveRows.has(id))).values()];
    for (const c of chains) if (c.live && c.card.mission) liveMissions.add(c.card.mission);
    // A mission leaves « Livré » once its last task ended before the cut, whenever its request did.
    const groups = groupByMission(chains, requests, taskTitles).filter(g => { const at = Math.max(...g.members.map(m => ms(m.card.since))); return at > 0 && at < cut; });
    groups.sort((a, b) => newestFirst(a.card, b.card));
    // The page starts after the cursor's card in that order, so a card that left « Livré » since keeps no page from moving.
    const bar = o.before?.indexOf('|') ?? -1;
    const after = o.before && bar > 0 ? { since: o.before.slice(0, bar), id: o.before.slice(bar + 1) } : undefined;
    let all: MissionCard[], start: number, members: ChainCard[];
    do {
      all = groups.filter(g => !liveMissions.has(g.card.mission ?? ''));
      const from = after ? all.findIndex(g => newestFirst(g.card, after as BoardCard) > 0) : 0;
      start = from < 0 ? all.length : from;
      members = all.slice(start, start + (o.limit ?? ARCHIVE_PAGE)).flatMap(g => g.members);
      // Only the page's missions are asked about; their names change neither the page nor its order, which follow the members. One
      // found still open leaves, and the page is cut again.
      await nameMissions(q, members);
    } while (members.some(m => liveMissions.has(m.card.mission ?? '')));
    const page = groupByMission(members, requests, taskTitles).map(g => {
      archived.set(g.card.id, { ...rootsOf(g), ...(g.card.row ? { row: g.card.row } : {}) });
      if (g.card.column === 'delivered') return g.card;
      // A mission read in part waits on the board, never « Livré »; here it is past, so it is shown as it ended, marked partial.
      return { ...g.card, column: 'delivered' as const, kind: g.members.find(m => m.row === g.card.row)?.card.kind ?? 'delivered' };
    });
    const last = page.at(-1);
    const more = start + page.length < all.length;
    const missions = page.flatMap(c => (c.mission ? [{ id: c.mission, title: c.title }] : []));
    return { cards: page, missions, total: all.length, ...(more && last ? { next: cursorOf(last) } : {}), ...(q.partial() || page.some(c => c.partial) ? { partial: true } : {}) };
  };

  const isOpen = (g: MissionCard): boolean => g.members.some(m => m.open);
  /** What the gestures, the notices, the archive and a card's detail ask of the last read. */
  const keepIndex = (groups: readonly MissionCard[], chainOfRow: Map<string, string>, cards: ReadonlyMap<string, { roots?: string[]; path?: string[]; own?: ReadonlySet<string>; given?: boolean }>, from: string): void => {
    rowCards = chainOfRow;
    // Each rule overrides the one before: any listing, an open chain's listing, its own rows, then a chain's root.
    holders = new Map(chainOfRow);
    const open = groups.flatMap(g => g.members.filter(m => m.open).map(m => [g.card.id, m] as const));
    for (const [id, m] of open) for (const r of m.ids) holders.set(r, id);
    for (const [id, m] of open) for (const r of cards.get(m.card.id)?.own ?? []) holders.set(r, id);
    for (const g of groups) for (const m of g.members) holders.set(m.card.id, g.card.id);
    liveRows = new Set(groups.flatMap(g => (isOpen(g) ? [...g.ids] : [])));
    lastRows = new Map(groups.flatMap(g => (g.card.row && (isOpen(g) || g.card.id.startsWith('mission:')) ? [[g.card.id, g.card.row] as const] : [])));
    shown = new Map(groups.map(g => [g.card.id, rootsOf(g)]));
    ownRows = new Map(groups.flatMap(g => g.members.flatMap(m => {
      const own = m.open ? cards.get(m.card.id)?.path?.[0] ?? m.row : undefined;
      return own ? [[m.card.id, own] as const] : [];
    })));
    // What was said of a chain, or of the mission before its request was known, is not said again under the mission's card.
    mergedIds = new Map(groups.flatMap(g => {
      const from = new Set(g.members.flatMap(m => [...(cards.get(m.card.id)?.roots ?? []), m.card.id]));
      if (g.card.mission) from.add(`mission:${g.card.mission}`);
      from.delete(g.card.id);
      return from.size ? [[g.card.id, [...from]] as const] : [];
    }));
    endedIds = new Map(groups.flatMap(g => (g.card.mission && !isOpen(g) ? [[g.card.id, g.members.filter(m => cards.get(m.card.id)?.given && m.card.since >= from).map(m => m.card.id)] as const] : [])));
    pathOf = new Map(groups.flatMap(g => {
      const by = g.members.find(m => m.open && m.row === g.card.row), path = by && cards.get(by.card.id)?.path;
      return path && path.length > 1 ? [[g.card.id, [...path]] as const] : [];
    }));
  };

  const read = async (): Promise<BoardRead> => {
    const st = await deps.state();
    const where = reach(st);
    if (!('url' in where)) { stalled = []; return { openrig: where.openrig, missions: [], cards: [] }; }
    const q = queueReader({ http: deps.http, url: where.url, journals, closed });
    let partial = false;
    const t = now();
    const seats = seatsOf(st);
    // A seat at its prompt with work in the background is working too (issue #1): it is never « lâchée » while that lasts.
    for (const [seat, n] of seats) if (WORKING.has(n.activity) || (!n.stopped && deps.background?.(seat))) seenWorking.set(seat, t);
    const scope = scopeOf(st, q), { operator, chainOf, follow, bySeat } = scope;
    const after = archiveAfter();

    const [asks, envelopes] = await Promise.all([
      deps.asks().catch(() => { partial = true; return [] as HumanAsk[]; }),
      deps.journal().catch(() => { partial = true; return [] as GateEnvelope[]; })
    ]);
    const openAsks = asks.filter(a => a.kind !== 'update');
    const askById = new Map(openAsks.map(a => [a.id, a]));

    // Two lists a read: the open rows, and every row changed within the delay (ends, and the updates' rows).
    const [open, changed] = await Promise.all([
      q.list('/api/queue/list?state=pending,in-progress,blocked'),
      q.list(`/api/queue/list?updatedSince=${encodeURIComponent(iso(t - Math.max(after, CHANGED_MS)))}`)
    ]);
    // Without the open rows the board would look emptied: say OpenRig cannot be read, so a front keeps its last board « hors ligne ».
    if (!open) return { openrig: 'unreachable', missions: [], cards: [], error: 'offline' };
    const listed = new Map<string, Json>();
    for (const r of [...(changed ?? []), ...open]) { q.keep(r); const id = str(r.qitemId); if (id) listed.set(id, r); }

    /** A permission escalation goes on the card its asking seat is working on: that seat's claimed or in-progress row changed last. */
    const isPermission = (a: HumanAsk): boolean => a.questions.some(x => x.id === PERMISSION_QUESTION) || tagsOf(listed.get(a.id) ?? {}).includes(PERMISSION_TAG);
    const permissionsOn = new Map<string, HumanAsk[]>();
    for (const a of openAsks.filter(isPermission)) {
      const work = open.filter(r => str(r.destinationSession) === a.from.seat && (str(r.state) === 'in-progress' || !!str(r.claimedAt)) && !isSweep(r) && !str(r.humanIntent))
        .sort((x, y) => ms(str(y.tsUpdated)) - ms(str(x.tsUpdated)))[0];
      const id = work && str(work.qitemId);
      if (id) permissionsOn.set(id, [...(permissionsOn.get(id) ?? []), a]);
    }


    const cards = new Map<string, ChainCard & { updated?: number; roots?: string[]; path?: string[]; own?: Set<string> }>();
    const attached = new Set<string>();

    // First the chains and where their delegations lead, so a chain taken in by another's card is not a card of its own.
    type Got = { chain: Json[]; whole: boolean; rank: number; hidden: boolean };
    type Seen = Got & Awaited<ReturnType<typeof follow>>;
    const seenRows: Seen[] = [];
    const got: Got[] = [];
    for (const r of open) {
      if (!keepsOpen(r)) continue;
      // A question is its own card or the one of the row it blocks (below); one the asks do not list only keeps its mission open.
      const listedAsk = askById.has(idOf(r)), unlisted = (!!str(r.humanIntent) || isPerson(str(r.destinationSession) ?? '')) && !listedAsk;
      if (listedAsk && str(r.humanIntent)) continue;
      const c = await chainOf(r);
      if (!c) continue;
      const hidden = c.hidden || unlisted;
      if (!hidden || ownMission(c.chain)) got.push({ ...c, hidden });
    }
    // The highest rank first, so a chain knows which rows are a higher one's.
    got.sort((a, b) => b.rank - a.rank);
    const ranks = new Map<string, number>();
    for (const g of got) for (const c of g.chain) ranks.set(idOf(c), Math.max(ranks.get(idOf(c)) ?? 0, g.rank));
    for (const g of got) {
      const d = await follow(g.chain, g.rank, id => ranks.get(id));
      for (const c of d.rows) if (!ranks.has(idOf(c))) ranks.set(idOf(c), g.rank);
      link(d.roots, d.mission, d.firm);
      // Hidden work that went on to a row the board shows is that row's.
      seenRows.push({ ...g, ...d, hidden: g.hidden && d.path.length === 1 });
    }
    /** Each chain root taken in by other chains (a chain taken in takes in what it delegated, too), and the roots that took it. The
     *  person's request with a mission is never taken in, nor a chain by one of a lower rank. */
    const rankOfRoot = new Map(seenRows.map(s => [idOf(s.chain[0]!), s.rank] as const));
    const takenBy = new Map<string, Set<string>>();
    for (const s of seenRows) {
      for (const id of s.roots) {
        const rank = rankOfRoot.get(id) ?? RANK.seat;
        if (rank < RANK.request && rank <= s.rank) takenBy.set(id, new Set([...(takenBy.get(id) ?? []), idOf(s.chain[0]!)]));
      }
    }
    const holderOf = (seat: string): BoardCard['holder'] => {
      const n = seats.get(seat);
      return { seat, ...(n ? { activity: n.activity, step: roleOf(n.logicalId) } : {}) };
    };

    // A chain is taken in when a chain that nobody took in (a top) took it, whatever the order the rows were listed in: a top's
    // delegated roots are every level below it. Rows waiting on each other with no top above them all stay cards.
    const tops = new Set(seenRows.map(s => str(s.chain[0]!.qitemId)!).filter(id => !takenBy.has(id)));
    const taken = (id: string): boolean => [...(takenBy.get(id) ?? [])].some(by => tops.has(by));
    for (const { chain, whole, rank, hidden, mission, end: last, rows, roots, path, partial: followPartial } of seenRows) {
      const root = chain[0]!;
      const id = str(root.qitemId)!;
      // Delegated to by another card's chain: that card shows its work.
      if (taken(id)) continue;
      const loose = rank === RANK.seat && !mission;
      if (loose && !bySeat(root)) continue;
      const dest = str(last.destinationSession) ?? '';
      const ids = new Set([...chain, ...rows].map(c => str(c.qitemId)!));
      const state = str(last.state) ?? '';
      const blockedOn = str(last.blockedOn);
      const mine = [...new Set([...openAsks.filter(a => ids.has(a.id) || a.id === blockedOn), ...(permissionsOn.get(str(last.qitemId) ?? '') ?? [])])];
      let cardPartial = !whole || followPartial;
      const sinceRow = async (): Promise<string> => {
        const s = await q.journal(last);
        if (!s) cardPartial = true;
        return sinceOf(last, s ?? []);
      };
      const node = seats.get(dest);
      const waiting = obj(last.waiting), live = obj(waiting.liveness), needs = obj(live.needsInput), pickup = obj(last.pickup);
      const inputReason = (Number(needs.count) > 0 ? str(needs.reason) : null) ?? (str(pickup.state) === 'needs-input' ? str(pickup.evidence) : null);
      let column: BoardColumn, kind: BoardKind, since: string, waitsOn: BoardCard['waitsOn'], stalledSince: string | undefined;

      if (mine.length) {
        // A mission's questions are answered one after the other, the oldest first (#217).
        const a = [...mine].sort((x, y) => (mission ? x.createdAt.localeCompare(y.createdAt) : y.createdAt.localeCompare(x.createdAt)))[0]!;
        column = 'mine'; kind = mine.some(isPermission) ? 'permission' : mine.some(x => x.goalId) ? 'team_choice' : 'question'; since = a.createdAt;
        waitsOn = { kind: 'question', text: askText(a), qitemId: a.id, at: a.createdAt };
        mine.forEach(x => attached.add(x.id));
      } else if (toPerson(last)) {
        // A row to the person that is no question of the asks: all that is known is that the mission waits on it.
        column = 'waiting'; kind = 'blocked'; since = await sinceRow(); waitsOn = { kind: 'row', text: titleOf(last), qitemId: idOf(last) };
      } else if (state === 'blocked' && blockedOn && isPerson(blockedOn)) {
        column = 'mine'; kind = 'question'; since = await sinceRow(); waitsOn = { kind: 'question', text: titleOf(last) };
      } else if (inputReason && /permission/i.test(inputReason)) {
        column = 'mine'; kind = 'permission'; since = await sinceRow();
        if (inputReason) waitsOn = { kind: 'question', text: oneLine(inputReason) };
      } else if (state === 'blocked' && blockedOn && isExternal(blockedOn)) {
        column = 'waiting'; kind = 'held'; since = await sinceRow();
        const due = str(obj(waiting.nextBackstop).dueAt);
        waitsOn = { kind: 'wake', text: externalText(blockedOn), ...(due ? { at: due } : {}) };
      } else if (state === 'blocked') {
        column = 'waiting'; kind = 'blocked'; since = await sinceRow();
        const on = blockedOn ? await q.row(blockedOn) : null;
        waitsOn = { kind: 'row', text: on ? titleOf(on) : (blockedOn ?? ''), ...(blockedOn ? { qitemId: blockedOn } : {}) };
      } else if (state === 'pending' && !str(last.claimedAt)) {
        column = 'waiting'; kind = 'unclaimed'; since = await sinceRow(); waitsOn = { kind: 'nobody', text: NOBODY };
      } else {
        // Claimed or in progress: « lâchée » when its holder is idle (or stopped) and nothing moved for STALLED_MS.
        const moved = Math.max(ms(str(obj(waiting.lastMeaningfulChange).at) ?? str(last.tsUpdated)), seenWorking.get(dest) ?? 0);
        const idle = !!node && (node.stopped || IDLE.has(node.activity));
        if (idle && moved > 0 && t - moved >= STALLED_MS) {
          column = 'waiting'; kind = 'stalled'; since = stalledSince = iso(moved);
        } else {
          column = 'running'; kind = 'working'; since = await sinceRow();
        }
      }

      const card: BoardCard = {
        id, column, kind, since, title: titleOf(root), asks: mine.map(a => a.id), updates: 0,
        ...(mission ? { mission } : {}), ...(waitsOn ? { waitsOn } : {}),
        ...(isPerson(dest) ? {} : { holder: holderOf(dest) }),
        ...(stalledSince ? { stalledSince } : {}), ...(cardPartial ? { partial: true } : {}),
        ...(loose ? { loose: true as const } : {})
      };
      // Two open rows of one chain (a handoff made twice, or the request and the row it waits on): the one changed last speaks for it,
      // the deepest delegation first.
      // Work the board shows speaks before hidden work.
      const updated = ms(str(last.tsUpdated)), had = cards.get(id);
      const deeper = !!had && rows.length > 0 && (had.roots?.length ?? 0) < roots.length;
      /** The chain's handoffs and the open rows its work went down to. */
      const own = new Set([...chain.map(idOf), ...path, ...(had?.own ?? [])]);
      if (had && !had.hidden && hidden) had.ids = new Set([...had.ids, ...ids]);
      else if (!had || (had.hidden && !hidden) || deeper || (updated > (had.updated ?? 0) && (had.roots?.length ?? 0) <= roots.length)) {
        cards.set(id, { card, ids: new Set([...ids, ...(had?.ids ?? [])]), updated, row: idOf(last), open: true, ...(hidden ? { hidden: true as const } : {}), ...requestOf(root, whole), roots, path, own });
      } else { had.ids = new Set([...had.ids, ...ids]); had.own = own; }
    }

    // « Livré »: chains that ended within the delay, done with nothing to follow, refused or canceled. A delegated row that ended
    // (known from its waiting row's journal) is part of that card, never « Livré » of its own while the request goes on.
    const inCard = new Set([...cards.values()].flatMap(c => [...c.ids]));
    const recent = (changed ?? []).filter(r => ms(str(r.tsUpdated)) >= t - after);
    const over = await endedCards(q, scope, recent, (id, rank) => cards.has(id) || (rank < RANK.request && inCard.has(id)));
    // An open chain that a mission's ended row had delegated is that mission's still: the link is in the journal.
    const relink = (roots: readonly string[]) => {
      for (const id of roots) {
        const c = cards.get(id), l = links.get(id);
        if (!c || !l || rankOfRoot.get(id) === RANK.request || !(l.firm || !c.card.mission)) continue;
        const { loose: _, ...rest } = c.card;
        c.card = { ...rest, mission: l.mission };
      }
    };
    for (const c of over.values()) relink(c.roots);
    // A link lasts as long as its row is read: open, or ended within the delay, so its mission can still be delivered.
    if (!partial && !q.partial()) {
      const read = new Set([...open, ...recent].map(idOf));
      for (const s of seenRows) for (const r of [...s.chain, ...s.rows]) read.add(idOf(r));
      for (const c of over.values()) for (const id of c.ids) read.add(id);
      for (const id of links.keys()) if (!read.has(id)) links.delete(id);
    }
    for (const [id, c] of over) cards.set(id, c);

    // An ask that blocks nothing known has its own card.
    for (const a of openAsks) {
      if (attached.has(a.id) || cards.has(a.id)) continue;
      // Its mission is its row's own tag, or its chain's: a question blocks nothing when the seat goes on with the rest.
      const asking = listed.get(a.id), mission = asking ? ownMission((await q.walkBack(asking)).chain) : null;
      cards.set(a.id, { ids: new Set([a.id]), row: a.id, open: true, card: {
        id: a.id, column: 'mine', kind: isPermission(a) ? 'permission' : a.goalId ? 'team_choice' : 'question', since: a.createdAt, title: oneLine(a.summary), asks: [a.id], updates: 0,
        waitsOn: { kind: 'question', text: askText(a), qitemId: a.id, at: a.createdAt }, holder: { seat: a.from.seat },
        ...(mission ? { mission } : {})
      } });
    }

    // One card per mission, named by its first request.
    await nameMissions(q, [...cards.values()]);
    // An ended request that left the reads is a member as long as its mission is shown. What it had delegated and is still open is its
    // mission's from this read on, so a restart does not deliver the mission before the task ends.
    const before: EndedCard[] = [];
    for (const mission of new Set([...cards.values()].flatMap(c => (c.card.mission ? [c.card.mission] : [])))) {
      if (cards.has(requests.get(mission)?.id ?? '')) continue;
      const c = await endedRequest(q, scope, mission);
      if (c) before.push(c);
      // Its outcome is not known: the mission is read in part, so it is neither shown « Livré » nor told.
      if (c === undefined) for (const m of cards.values()) if (m.card.mission === mission) m.card = { ...m.card, partial: true };
    }
    for (const c of before) relink(c.roots);
    // A mission whose only task just went to another's is no longer shown: its old request alone is not news.
    const still = new Set([...cards.values()].map(c => c.card.mission));
    for (const c of before) if (still.has(c.card.mission)) cards.set(c.card.id, c);
    const everyGroup = groupByMission([...cards.values()], requests, taskTitles);
    // Hidden work alone is no card, unless the person asked for it.
    const groups = everyGroup.filter(g => g.members.some(m => !m.hidden) || requests.has(g.card.mission ?? ''));
    const askedAt = (id: string): string => askById.get(id)?.createdAt ?? '';
    for (const g of groups) if (g.card.mission) g.card.asks.sort((a, b) => askedAt(a).localeCompare(askedAt(b)));

    // Updates: the gate's `update` envelopes for one of the chain's rows, or for a piece of news that answers one (`replyTo`).
    const chainOfRow = new Map<string, string>();
    for (const { card: { id }, ids } of groups) for (const r of ids) chainOfRow.set(r, id);
    // A chain's root is its own card's, whoever else waits on it; and a request that left the reads is still its mission's.
    for (const { card: { id }, members } of groups) for (const m of members) chainOfRow.set(m.card.id, id);
    for (const { card: { id, mission } } of groups) if (mission && requests.get(mission)?.id === id) chainOfRow.set(id, id);
    for (const [r, x] of listed) { const id = chainOfRow.get(str(x.replyTo) ?? ''); if (id && !chainOfRow.has(r)) chainOfRow.set(r, id); }
    const counts = new Map<string, number>();
    const count = (qitemId: string | undefined, at: string) => {
      const id = qitemId ? chainOfRow.get(qitemId) : undefined;
      if (!id) return;
      const seen = deps.seen(id);
      if (!seen || at > seen) counts.set(id, (counts.get(id) ?? 0) + 1);
    };
    for (const e of envelopes) {
      if (e.intent !== 'update') continue;
      count(e.qitemId, e.receivedAt);
      e.items?.forEach(i => count(i.qitemId, e.receivedAt));
    }
    for (const { card } of groups) card.updates = counts.get(card.id) ?? 0;
    keepIndex(groups, chainOfRow, cards, iso(t - after));
    // Hidden or not, an open row keeps its mission out of the archive.
    liveMissions = new Set(everyGroup.flatMap(g => (g.card.mission && isOpen(g) ? [g.card.mission] : [])));

    const out = groups.map(g => g.card)
      .sort((a, b) => COLUMN_ORDER.indexOf(a.column) - COLUMN_ORDER.indexOf(b.column) || b.since.localeCompare(a.since) || a.id.localeCompare(b.id));
    stalled = out.filter(c => c.kind === 'stalled');
    const missions = out.flatMap(c => (c.mission && liveMissions.has(c.mission) ? [{ id: c.mission, title: c.title }] : []));
    const node = operator ? seats.get(operator) : undefined;
    const coordinator = operator ? {
      seat: operator, state: st.receiver === operator && st.coordinator ? st.coordinator.state : st.kernel.state,
      ...(node ? { activity: node.activity } : {}),
      handling: out.filter(c => c.column !== 'delivered' && c.holder?.seat === operator).length
    } : undefined;
    if (q.partial() || out.some(c => c.partial)) partial = true;
    missed = q.missed();
    return { openrig: 'ok', ...(coordinator ? { coordinator } : {}), missions, cards: out, ...(partial ? { partial: true } : {}) };
  };

  const detail = async (id: string): Promise<CardDetail> => {
    const empty = (error: string): CardDetail => ({ id, thread: [], proofs: [], history: [], error });
    const st = await deps.state();
    const where = reach(st);
    if (!('url' in where)) return empty(where.openrig);
    const q = queueReader({ http: deps.http, url: where.url, journals, closed });
    const known = shown.get(id) ?? archived.get(id);
    const named = id.startsWith('mission:') ? id.slice(8) : null;
    const root = named ? null : await q.row(id);
    if (!named && !root) return empty('not_found');
    const rows = new Map<string, Json>();
    let partial = false;
    /** A chain from its root, and the rows its work was delegated to, open or ended: the thread follows the work down. */
    const take = async (from: Json): Promise<Json[]> => {
      if (rows.has(idOf(from))) return [];
      const { chain: own, whole } = await q.forward(from);
      const down = await delegated(q, own);
      if (!whole || down.partial) partial = true;
      for (const r of [...own, ...down.rows]) rows.set(idOf(r), r);
      return own;
    };
    const own = root ? await take(root) : [];
    // A mission's card speaks for every row of the mission, not only for its request's chain (#217).
    const mission = named ?? known?.mission ?? missionOf([...rows.values()]);
    const questions = new Set<string>();
    if (mission) {
      const { chainOf } = scopeOf(st, q);
      const tagged = await q.list(`/api/queue/list?tag=${encodeURIComponent(`mission:${mission}`)}`);
      if (!tagged) partial = true;
      tagged?.forEach(q.keep);
      const roots: Json[] = [];
      for (const r of tagged ?? []) {
        // A team's tag on a row of another mission's request: the row is on that other card.
        const on = rowCards.get(idOf(r));
        if (on && shown.get(on)?.mission !== mission) continue;
        const { chain: back, end } = await q.walkBack(r);
        if (missionOf(back) !== mission) continue;
        if (toPerson(r)) { questions.add(idOf(r)); continue; }
        const of = await chainOf(r);
        if (!of || of.hidden) continue;
        if (end !== 'root') partial = true;
        roots.push(back[0]!);
      }
      // The chains linked to the mission with no tag of their own, as the board last grouped them.
      for (const rid of known?.roots ?? []) {
        const r = await q.row(rid);
        if (!r) partial = true; else if (toPerson(r)) questions.add(rid); else roots.push(r);
      }
      for (const r of roots) await take(r);
      if (!rows.size && !questions.size) return empty(tagged ? 'not_found' : 'unreachable');
    }
    const first = new Set(own.map(idOf));
    const chain = [...own, ...[...rows.values()].filter(r => !first.has(idOf(r))).sort((a, b) => (str(a.tsCreated) ?? '').localeCompare(str(b.tsCreated) ?? ''))];
    const asks = await deps.asks().catch(() => [] as HumanAsk[]);
    const ids = new Set([...chain.map(idOf), ...questions]);
    const blockers = new Set(chain.map(r => str(r.blockedOn)).filter((b): b is string => !!b));
    const thread: CardDetail['thread'] = [];
    for (const [i, r] of chain.entries()) {
      if (i > 0) thread.push({ at: str(r.tsCreated) ?? '', by: str(r.sourceSession) ?? '', text: titleOf(r), kind: 'handoff' });
      const steps = await q.journal(r);
      if (!steps) { partial = true; continue; }
      for (const s of steps) {
        const note = str(s.transitionNote), by = str(s.actorSession);
        if (note && by && !isSystemNote(note)) thread.push({ at: str(s.ts) ?? '', by, text: note, kind: 'note' });
      }
    }
    for (const a of asks) {
      if (a.kind === 'update' || !(ids.has(a.id) || blockers.has(a.id))) continue;
      const questions = a.questions.length ? a.questions : [{ id: '', question: a.summary, options: [], answer: null }];
      for (const qn of questions) {
        thread.push({ at: a.createdAt, by: a.from.seat, text: qn.question, kind: 'ask' });
        if (qn.answer) {
          const text = qn.answer.kind === 'words' ? qn.answer.text : qn.options.find(o => o.id === (qn.answer as { id: string }).id)?.label ?? qn.answer.id;
          thread.push({ at: a.updatedAt, by: PERSON, text, kind: 'answer' });
        }
      }
    }
    thread.sort((a, b) => a.at.localeCompare(b.at));
    const proofs: CardDetail['proofs'] = [];
    const seen = new Set<string>();
    const proof = (p: CardDetail['proofs'][number]) => { const k = `${p.kind}\n${p.ref}`; if (!seen.has(k)) { seen.add(k); proofs.push(p); } };
    for (const r of chain) {
      const ev = str(r.evidenceRef);
      if (ev) proof({ kind: 'evidence', label: ev, ref: ev });
      for (const tag of tagsOf(r)) {
        const k = PROOF_TAGS.find(p => tag.startsWith(`${p}:`) && tag.length > p.length + 1);
        if (k) proof({ kind: k, label: tag.slice(k.length + 1), ref: tag });
      }
    }
    const history = chain.map(r => ({ at: str(r.tsCreated) ?? '', from: str(r.sourceSession) ?? '', to: str(r.destinationSession) ?? '', state: str(r.state) ?? '' }));
    return { id, thread, proofs, history, ...(partial ? { error: 'partial' } : {}) };
  };

  /** One read at a time, in the order asked: an older read never lands after a newer one. */
  let reading: Promise<unknown> = Promise.resolve();
  const serial: BoardService['read'] = () => {
    const next = reading.then(read, read);
    reading = next.catch(() => undefined);
    return next;
  };
  return { read: serial, detail, archive, stalledNow: () => stalled, lastRow: id => lastRows.get(id) ?? (id.startsWith('mission:') ? archived.get(id)?.row : undefined), missed: () => missed, cardOf: r => holders.get(r), newsCardOf: r => rowCards.get(r), ownRow: id => ownRows.get(id), missionOf: id => (shown.get(id) ?? archived.get(id))?.mission, openRows: id => pathOf.get(id) ?? [], merged: () => mergedIds, ended: () => endedIds };
}
