import { createHash } from 'node:crypto';
import { ARCHIVE_PAGE, backgroundOf, BoardColumnSchema, CARD_LINE_MAX, CARD_REPORTS_MAX, daemonDown, DEFAULT_ARCHIVE_AFTER_MS, isArchived, KERNEL_OPERATOR, KERNEL_RIG, operatorOf, type BoardCard, type BoardColumn, type BoardDenied, type BoardDeniedAction, type BoardKind, type HumanAsk, type Mockup, type OpenRigArchived, type OpenRigBoardChanged, type OpenRigCardDetail, type OpenRigState, type RigSeat, type Session, type ThreadItem } from '@ledge/protocol';
import type { GateEnvelope } from './openrigGate.js';
import { PERSON } from './openrigGoals.js';
import type { RigHttp } from './openrigHuman.js';
import { missionIdOf } from './openrigRequests.js';
import { proofsOf, type ProofStateOf } from './openrigProofs.js';
import { evidenceCount, type CardRow } from './mockups.js';
import { askText, awaitingSeat, blockedOnOf, endedKind, holderOf, idOf, isAnswer, isPermissionAsk, iso, ms, placeOf, refusalsOn, STALLED_MS, tagsOf, workBySeat, type AskOn, type PlaceContext } from './openrigRowState.js';
import { actsByRow, createSent, rowOfAct, type AskPlace, type SentWhat, type StandingAct } from './openrigSent.js';
import { attachedTo, permissionsOf } from './openrigSettled.js';
import { answerText, reportsOf, requestOf as requestDetail, tasksOf, withinBudget } from './openrigTasks.js';
import { groupByMission, type ChainCard, type MissionCard } from './openrigMissionCards.js';
import {
  CHAIN_MAX, CHANGED_MS, HANDOFF_MAX, delegates, ENDS, holderNotes, isPerson, isSweep, obj, onRow, OPERATOR_RIGS, oneLine, queueReader, rigOf, saidIn, str, titleOf, toPerson, type Json,
  type QueueReader
} from './openrigMissions.js';
import { isDrop, REROUTED, rerouteIn, SEEN } from './openrigWords.js';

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

export { CHAIN_MAX, HANDOFF_MAX, STALLED_MS };
/** How long a chain that ended stays in « Livré » by default; the machine's own delay is `BoardDeps.archiveAfter`. */
export const DELIVERED_MS = DEFAULT_ARCHIVE_AFTER_MS;
/** The ended rows the archive reads, newest first: beyond them it says `partial` (its total is then a lower bound). */
export const ARCHIVE_ROWS = 1000;
const COLUMN_ORDER: readonly BoardColumn[] = BoardColumnSchema.options;
/** Seat activities, as OpenRig's `agentActivity.state` and arbitrated activity name them. */
const WORKING = new Set(['running', 'working', 'busy']);
/** The rows of one « Annuler » are dropped one after another: longer than this between two is another gesture. */
const ONE_GESTURE_MS = 10_000;
/** How many cards' news `newsOf` keeps. */
const CARD_NEWS_MAX = 200;
/** How long a card's detail may spend reading OpenRig, the read in flight included. A mission of hundreds of rows, read one after another
 *  from a slow OpenRig, never ended and left the panel on « Chargement… »; past this, the detail gives what it read, marked partial.
 *  Desktop waits longer than this before it says OpenRig does not answer. */
export const DETAIL_BUDGET_MS = 15_000;

/** `http` that answers nothing once `ms` have passed since it was made: a read in flight then, or asked after, fails as a lost answer
 *  does, so each reader of the detail stops at once and says it read in part. */
export const withDeadline = (http: RigHttp, ms: number): RigHttp => {
  const end = Date.now() + ms;
  const lost = { status: 0, json: undefined };
  return async (method, url, body) => {
    const left = end - Date.now();
    if (left <= 0) return lost;
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<typeof lost>(res => { timer = setTimeout(res, left, lost); });
    try { return await Promise.race([http(method, url, body), late]); } finally { clearTimeout(timer); }
  };
};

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
   *  hollow blue dot says. Such a seat is working: its card is « En cours », never « sans activité ». */ background?: (seat: string) => boolean;
  /** When another reader of OpenRig's state (Topologie's map) last saw the seat at work, 0 when it never did. */ workedAt?: (seat: string) => number;
  /** What the daemon already knows of a pull or merge request a row names (#217); nothing is asked of a forge. */ proofState?: ProofStateOf;
  /** #196: the auto-mode refusal the seat's last turn stopped on (`deniedOf`), if any. */ denied?: (seat: string) => BoardDenied | undefined;
  /** When the person last opened the card (ISO): only update envelopes received after it count. Undefined: never opened. A time,
   *  not a count, so the journal keeping only its last envelopes never hides a new one. */ seen: (cardId: string) => string | undefined;
  /** Ouvrir les maquettes (2A): the mockups the rows give as evidence or cite in their text; absent, a card shows none. */
  mockups?: (rows: readonly CardRow[]) => Promise<Mockup[]>;
  /** How long a card's detail may read OpenRig; default `DETAIL_BUDGET_MS`. */ detailBudgetMs?: number;
}
export interface BoardService {
  read(): Promise<BoardRead>;
  /** #217: remembers the person's act that succeeded on a row (the question answered, the row woken or released), or on the work a
   *  seat was doing: its card waits on that seat until it is seen back at work. */ sent(row: string, what: SentWhat, at?: number): void;
  sentTo(seat: string, what: SentWhat): void;
  /** What the person sent that no read has settled yet, the latest first, each with the open row or the mission it concerns. */ standing(): StandingAct[];
  /** `seenBefore`: when the person had opened the card before this opening (null: never), for the news it marks `unseen`; absent, the
   *  card's mark (`BoardDeps.seen`). */
  detail(id: string, o?: { seenBefore?: string | null }): Promise<CardDetail>;
  /** The news rows of a card's last detail: the only rows `openrig.newsSeen` may answer « Vu » on for that card. */
  newsOf(cardId: string): ReadonlySet<string> | undefined;
  /** The « sans activité » cards of the last read. */ stalledNow(): BoardCard[];
  /** The open row that decided a card's column in the last read (the row a gesture acts on); undefined for a card not read or ended,
   *  but for an ended mission whose id is no row's (`mission:<id>`): the row that decided it, so a note still has one to go to. */ lastRow(cardId: string): string | undefined;
  /** The open row at the end of a chain's own handoffs in the last read, by the chain's card id, also once that chain is part of a
   *  mission's card: the row that waits, never the delegated one it waits on. Attaching a task tags it. */ ownRow(cardId: string): string | undefined;
  /** The mission of a card of the last read, or of an archive page. */ missionOf(cardId: string): string | undefined;
  /** The mission a row or the rows it was handed on from say, read now: what is left of an archived card's once the daemon restarted. Null
   *  when they name none, undefined when one of them could not be read. */ missionOfRow(qitemId: string): Promise<string | null | undefined>;
  /** Who a mission's card of the last read names: the seat the person gave its first request to, and the one its state is about.
   *  Undefined when that read has no such card. */ teamOf(mission: string): { lead?: string; holder?: string } | undefined;
  /** Whether the last read could not read a list, a row or a journal of the queue, so it may not know whose a row is. */ missed(): boolean;
  /** The card of the last read a row belongs to, which a gesture naming it must name: the open card whose own chain or open
   *  delegation holds it, before an ended card that only lists it. */ cardOf(qitemId: string): string | undefined;
  /** The card of the last read that shows a row, for a front to open it: `cardOf`, or the card a question or a permission is asked on, which
   *  is no row a gesture may name. */ cardShowing(qitemId: string): string | undefined;
  /** The card a piece of news or an update about a row is counted on: one of its chains' rows, or news that answers one (`replyTo`). */ newsCardOf(qitemId: string): string | undefined;
  /** The archive (docs/mockups/ledge-openrig-board-archive.md): the chains that ended before the delay, as « Livré » shows them, newest
   *  first, `limit` (50) at a time after `before` (the previous page's `next`). Reads only; never changes a row. */
  archive(o?: { before?: string; limit?: number; /** A row whose card is asked too, on the board or on any page. */ showing?: string }): Promise<ArchiveRead>;
  /** The open rows of a card of the last read that follows a delegation, the request's first and the row with the work last: what
   *  « Annuler » drops, so the whole request stops (Guillaume, 2026-12-22, « b »). For a mission, those of the chain that decided its
   *  column, as `lastRow`: its other tasks go on. Empty for a card not read, ended, or with no delegation. */ openRows(cardId: string): string[];
  /** The cards of the last read that took in others' rows (a delegation, or a mission's chains), with the ids those had as cards: what was said of them
   *  (a stalled episode) is not said again under the card that took them in. */ merged(): ReadonlyMap<string, readonly string[]>;
  /** The delivered missions of the last read, with the ids of their chains that may have been told as cards of their own: those the
   *  person, the coordinator or Max started, still within the « Livré » delay. */ ended(): ReadonlyMap<string, readonly string[]>;
  /** The mission cards of the last read with work the person asked for, themselves or through the coordinator or Max. The others are the
   *  seats' own: shown, never told. */ asked(): ReadonlySet<string>;
}

/** The first mission met from the root down: a request's own beats the one a team gave to a part of its work (#217). */
const missionOf = (chain: readonly Json[]): string | null => {
  for (const r of chain) for (const t of tagsOf(r)) if (t.startsWith('mission:') && t.length > 8) return t.slice(8);
  return null;
};
/** A row OpenRig made itself (`daemon@…`, `…@system`, its notices, « the team is ready »): information, never a seat's work. */
const isOpenRigs = (r: Json): boolean => /^daemon@|@system$/.test(str(r.sourceSession) ?? '') || tagsOf(r).some(t => t === 'roster-ready' || t.startsWith('openrig-notice:'));
/** An open row that keeps its mission from being delivered: any but the queue's own sweep and news the person has not marked seen. */
const keepsOpen = (r: Json): boolean => OPEN.has(str(r.state) ?? '') && !isSweep(r) && str(r.humanIntent) !== 'update';
const OPEN = new Set(['pending', 'in-progress', 'blocked']);
/** A piece of news a seat sent the person, which asks nothing: the result of their request, most often (#217). */
const isNews = (r: Json): boolean => str(r.humanIntent) === 'update' && str(r.destinationSession) === PERSON && str(r.sourceSession) !== PERSON && !isSweep(r) && !isOpenRigs(r);

/** Issue #1: whether a seat sits at its prompt while its agent still has work in the background (subagents, background commands),
 *  as the Rigs view's hollow blue dot says: one of its Ledge sessions, not archived, at rest, with such work. */
export const restingWithWork = (sessions: readonly Session[], seat: string): boolean =>
  sessions.some(s => s.rig?.seat === seat && !isArchived(s) && s.state === 'idle' && !!backgroundOf(s));

/** #196: how many refusals before the last one a card keeps (the drawer folds them). */
export const EARLIER_MAX = 10;
/** #196: thread items that show the agent went on working after a refusal: it ran something else, started a subagent or wrote to a peer. */
const WORK_ITEMS = new Set<ThreadItem['kind']>(['tool', 'shell', 'helper', 'sent']);
const refusal = (i: ThreadItem): BoardDeniedAction => {
  const p = i as Extract<ThreadItem, { kind: 'permission' }>;
  return { tool: p.tool, text: p.text, ...(p.reason ? { reason: p.reason } : {}), at: p.at };
};
/**
 * #196 (docs/mockups/ledge-openrig-auto-denied.md): the auto-mode refusal a seat's last turn stopped on, read from its Ledge session's
 * thread. Its session (the one last active, not archived) is at rest, its last turn (the items since its last prompt, its subagents'
 * own left out) had Claude Code's auto mode refuse an action, and nothing ran after the last refusal: the seat did not work around it.
 * A new prompt starts a new turn, so a seat told what to do (or that went on by itself) has no refusal to show.
 */
export function deniedOf(sessions: readonly Session[], items: (id: string) => readonly ThreadItem[], seat: string): BoardDenied | undefined {
  const s = sessions.filter(x => x.rig?.seat === seat && !isArchived(x)).sort((a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt))[0];
  if (!s || s.state !== 'idle') return undefined;
  const all = items(s.id);
  const turn = all.slice(all.findLastIndex(i => i.kind === 'prompt' && !i.helperId) + 1).filter(i => !i.helperId);
  const last = turn.findLastIndex(i => i.kind === 'permission' && i.auto === true && i.decision === 'deny');
  if (last < 0 || turn.slice(last + 1).some(i => WORK_ITEMS.has(i.kind))) return undefined;
  const earlier = turn.slice(0, last).filter(i => i.kind === 'permission' && i.auto === true && i.decision === 'deny').slice(-EARLIER_MAX).map(refusal);
  return { ...refusal(turn[last]!), ...(earlier.length ? { earlier } : {}) };
}

/**
 * The rows a chain delegated its work to, read with `q`: `follow` goes down the open delegations (each through its own handoffs) to the
 * row that has the work now, `end`; `past` adds those that ended, named by the journals of the chain's rows. `rows`: every row met,
 * `roots`: the ids of the delegated rows (each the root of its own handoffs). `stop` keeps a row from being followed into: by default a
 * request to a person (the row waiting on it is « À toi »), or the queue's own sweep.
 */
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
  // Bounded by the journals read, not by the rows taken: one delegation's chain of handoffs may bring many rows.
  let journals = 0;
  for (const r of [chain.at(-1)!, ...rows]) {
    if (++journals > CHAIN_MAX * 2) break;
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

/** A row's title and where it went: OpenRig reroutes a row in place, so its destination is the seat that has it now, and only its journal
 *  says who it was first given to. The rows of a chain copy its record, so a row's own reroutes are those after the last row it names. */
function givenOf(r: Json, steps: readonly Json[] | null): Pick<CardDetail['history'][number], 'title' | 'moves' | 'first'> {
  const title = titleOf(r), record = Array.isArray(r.chainOfRecord) ? r.chainOfRecord.map(x => str(x) ?? '') : [];
  const from = record.slice(record.findLastIndex(x => !x.startsWith(REROUTED)) + 1).map(x => x.slice(REROUTED.length));
  const moves = (steps ?? []).flatMap(s => {
    const m = str(s.actorSession) === 'system:queue-fallback' ? rerouteIn(str(s.transitionNote) ?? '') : null;
    return m ? [{ at: str(s.ts) ?? '', ...m }] : [];
  });
  if (!moves.length && !from.length) return { title };
  const first = moves[0]?.from;
  return { title, moves, ...(first && (!from.length || from[0] === first) ? { first } : {}) };
}

/** A row as the card's mockups are read from it. A row to the person has no seat that holds it: its author gives the evidence. */
function mockupRow(r: Json): CardRow {
  const to = str(r.destinationSession) ?? '', by = str(r.sourceSession), ref = str(r.evidenceRef);
  const text = [str(r.summary), str(r.body), str(r.humanDetail)].filter(Boolean).join('\n');
  return { seat: isPerson(to) && by ? by : to, ...(by && !isPerson(by) ? { by } : {}), ...(ref ? { ref } : {}), ...(text ? { text } : {}) };
}

/** A mark of a card's work, from what its read already has: every row of its open chains, how the others ended, its questions and the
 *  news the person was sent. */
function stampOf(g: MissionCard, peek: QueueReader['peek'], asks: ReadonlyMap<string, HumanAsk>, news: readonly Json[]): string {
  const rowOf = (id: string) => {
    const r = peek(id);
    return r ? [[id, r.state, r.destinationSession, r.tsUpdated, r.blockedOn, r.summary, r.resolution, obj(obj(r.waiting).lastMeaningfulChange).id]] : [];
  };
  const chains = g.members.map(m => [m.card.id, m.card.column, m.card.kind, m.card.since, m.open ? [...m.ids].sort().flatMap(rowOf) : []] as const).sort((a, b) => a[0].localeCompare(b[0]));
  return createHash('sha1').update(JSON.stringify([chains, g.card.asks.map(id => asks.get(id)?.updatedAt), ...(news.length ? [news.map(idOf).sort()] : [])])).digest('base64url').slice(0, 12);
}

/** The one fact of a running or a delivered card (`BoardCard.fact`). A row handed on is not asked, as its read took no journal of it; an
 *  ended one that left the reads is read once, so the fact stays the same from one read to the next. */
async function factOf(g: MissionCard, q: QueueReader): Promise<Pick<BoardCard, 'fact'>> {
  const { column, kind, title, row, waitsOn } = g.card;
  if (column !== 'running' && kind !== 'delivered') return {};
  // 5B: a card « En cours » for the row it waits on says that row, as its own work.
  if (column === 'running' && waitsOn?.kind === 'row' && waitsOn.text && waitsOn.text !== title) return { fact: waitsOn.text };
  let last: { at: string; text: string } | undefined;
  for (const id of g.ids) {
    const r = await q.row(id);
    if (!r || toPerson(r) || str(r.state) === 'handed-off' || str(r.handedOffTo)) continue;
    const note = holderNotes(r, await q.journal(r) ?? []).at(-1);
    if (note && (!last || note.at > last.at)) last = note;
  }
  const task = row ? q.peek(row) : undefined, text = last ? oneLine(last.text) : task ? titleOf(task) : '';
  return text && text !== title ? { fact: text.length > CARD_LINE_MAX ? `${text.slice(0, CARD_LINE_MAX - 1)}…` : text } : {};
}

/** The first seat, other than an operator, that a chain and the rows it delegated went to: who the operator gave the person's request to. */
const gaveTo = (rows: readonly Json[], operators: ReadonlySet<string>): Pick<NonNullable<ChainCard['request']>, 'gave'> => {
  const to = [...rows].sort((a, b) => (str(a.tsCreated) ?? '').localeCompare(str(b.tsCreated) ?? '')).filter(r => !toPerson(r)).map(r => str(r.destinationSession) ?? '');
  const gave = to.find(seat => seat.includes('@') && !operators.has(seat));
  return gave ? { gave } : {};
};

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
  /** When each seat was last seen working, so that a seat busy on a row it has not touched is not « sans activité ». */
  const seenWorking = new Map<string, number>();
  const lastAtWork = (seat: string): number => Math.max(seenWorking.get(seat) ?? 0, deps.workedAt?.(seat) ?? 0);
  const sent = createSent(now);
  let stalled: BoardCard[] = [];
  let missed = false;
  /** When the board was last read in full (ISO): « dernière lecture complète à 07:12 » while reads are partial. */
  let fullReadAt: string | undefined;
  const full = (): Pick<BoardRead, 'fullReadAt'> => (fullReadAt ? { fullReadAt } : {});
  /** `liveRows`: the rows of the last read's cards that are not « Livré » (still open), which the archive leaves out. */
  let liveRows = new Set<string>();
  let lastRows = new Map<string, string>(), rowCards = new Map<string, string>(), askCards = new Map<string, string>(), holders = new Map<string, string>(), ownRows = new Map<string, string>(), mergedIds = new Map<string, string[]>(), endedIds = new Map<string, string[]>(), pathOf = new Map<string, string[]>();
  let teams = new Map<string, { lead?: string; holder?: string }>();
  /** The missions of the last read with an open row, which the archive leaves out whole. */
  let liveMissions = new Set<string>();
  /** The missions with a chain the person, the coordinator or Max started: kept, as that chain leaves the reads before the mission ends. */
  const askedMissions = new Set<string>();
  let askedCards = new Set<string>();
  /** Each card's mission and its chains' root rows, from the last read and the archive's pages: what its detail reads. */
  let shown = new Map<string, { mission?: string; roots: string[] }>();
  const archived = new Map<string, { mission?: string; roots: string[]; row?: string }>();
  /** Each mission's first request, kept across reads (its row leaves the reads a day after it ended), and the missions whose rows were
   *  asked for: only then is the first request known for certain, or known not to exist. */
  const requests = new Map<string, NonNullable<ChainCard['request']>>();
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
    if (mission && r && (!had || r.at < had.at || (r.id === had.id && r.gave && r.gave !== had.gave))) requests.set(mission, r);
  };
  /** A chain's request, when the person started it; their answer to a question is none. `rows`: the chain's and those it delegated. */
  const requestOf = (root: Json, whole: boolean, rows: readonly Json[], operators: ReadonlySet<string>): Pick<ChainCard, 'request'> => (whole && str(root.sourceSession) === PERSON && !isAnswer(root)
    ? { request: { id: idOf(root), title: titleOf(root), to: str(root.destinationSession) ?? '', at: str(root.tsCreated) ?? '', ...gaveTo(rows, operators) } } : {});
  /** Keeps a mission as asked for when this row's chain is: started by the person, the coordinator or Max. The person's answer to a question
   *  asks for no work, and a chain a failed read cut says nothing. */
  const askedFor = async (q: QueueReader, x: Scope, mission: string, r: Json): Promise<void> => {
    if (askedMissions.has(mission)) return;
    const c = await x.chainOf(r);
    if (c && c.rank >= RANK.given && !isAnswer(c.chain[0]!) && (c.whole || !q.partial())) askedMissions.add(mission);
  };
  /** Finds the first request of each mission shown, by asking for the mission's rows once: a request in the read may be a later one. A
   *  list that fails makes the read partial and is asked for again at the next. */
  const nameMissions = async (q: QueueReader, x: Scope, chains: readonly ChainCard[]): Promise<void> => {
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
        learn(mission, requestOf(chain[0]!, end === 'root', chain, x.operators).request);
        await askedFor(q, x, mission, r);
        // What the archive goes by before the board was ever read; a board read then says it anew.
        if (keepsOpen(r) && !isOpenRigs(chain[0]!)) liveMissions.add(mission);
      }
    }
  };
  /** Whether a piece of news is a card's: its own mission says it, else the row it answers or comes from. */
  const newsIsOf = async (q: QueueReader, r: Json, mission: string | null | undefined, has: (row: string) => boolean): Promise<boolean> => {
    const its = ownMission((await q.walkBack(r)).chain);
    return its ? its === mission : has(str(r.replyTo) ?? '') || has(str(r.handedOffFrom) ?? '');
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
    const operators: ReadonlySet<string> = new Set(operator ? [operator, max] : []), givers = new Set([PERSON, ...operators]);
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
    return { operator, operators, chainOf, follow, bySeat };
  };

  type Scope = Pick<ReturnType<typeof scopeOf>, 'operators' | 'chainOf' | 'follow'>;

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
      const kind = toPerson(r) ? null : endedKind(r);
      if (!kind) continue;
      const got = await x.chainOf(r);
      if (!got || got.hidden || (got.rank === RANK.seat && !ownMission(got.chain))) continue;
      const d = await x.follow(got.chain, got.rank);
      for (const id of d.roots) taken.set(id, Math.max(taken.get(id) ?? 0, got.rank));
      link(d.roots, d.mission, d.firm);
      ended.push({ r, kind, ...got, ...requestOf(got.chain[0]!, got.whole, [...got.chain, ...d.rows], x.operators), whole: got.whole && !d.partial, mission: d.mission, roots: d.roots, live: d.rows.some(keepsOpen), ids: new Set([...got.chain, ...d.rows].map(idOf)) });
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

  const cardShowing: BoardService['cardShowing'] = r => holders.get(r) ?? askCards.get(r);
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
    const scope = scopeOf(st, q), chains = [...(await endedCards(q, scope, rows, id => liveRows.has(id))).values()];
    for (const c of chains) if (c.live && c.card.mission) liveMissions.add(c.card.mission);
    // A mission leaves « Livré » once its last task ended before the cut, whenever its request did.
    const groups = groupByMission(chains, requests, taskTitles, scope.operators).filter(g => { const at = Math.max(...g.members.map(m => ms(m.card.since))); return at > 0 && at < cut; });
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
      await nameMissions(q, scope, members);
    } while (members.some(m => liveMissions.has(m.card.mission ?? '')));
    const page = await Promise.all(groupByMission(members, requests, taskTitles, scope.operators).map(async g => {
      archived.set(g.card.id, { ...rootsOf(g), ...(g.card.row ? { row: g.card.row } : {}) });
      if (g.card.column === 'delivered') return { ...g.card, ...await factOf(g, q) };
      // A mission read in part waits on the board, never « Livré »; here it is past, so it is shown as it ended, marked partial.
      return { ...g.card, column: 'delivered' as const, kind: g.members.find(m => m.row === g.card.row)?.card.kind ?? 'delivered' };
    }));
    const { showing } = o;
    let shows = showing === undefined ? undefined : cardShowing(showing);
    const past = showing === undefined || shows !== undefined ? undefined : all.find(g => g.ids.has(showing) || g.members.some(m => m.card.id === showing));
    // Its mission is named as its own page will name it: that gives the card its id.
    if (past) { await nameMissions(q, scope, past.members); shows = groupByMission(past.members, requests, taskTitles, scope.operators)[0]?.card.id; }
    const last = page.at(-1);
    const more = start + page.length < all.length;
    const missions = page.flatMap(c => (c.mission ? [{ id: c.mission, title: c.title }] : []));
    return { cards: page, missions, total: all.length, ...(more && last ? { next: cursorOf(last) } : {}), ...(shows !== undefined ? { shows } : {}), ...(q.partial() || page.some(c => c.partial) ? { partial: true } : {}) };
  };

  const isOpen = (g: MissionCard): boolean => g.members.some(m => m.open);
  /** What the gestures, the notices, the archive and a card's detail ask of the last read. */
  const keepIndex = (groups: readonly MissionCard[], chainOfRow: Map<string, string>, cards: ReadonlyMap<string, { roots?: string[]; path?: string[]; own?: ReadonlySet<string>; given?: boolean }>, from: string): void => {
    rowCards = chainOfRow;
    askCards = new Map(groups.flatMap(g => g.card.asks.map(a => [a, g.card.id] as const)));
    // Each rule overrides the one before: any listing, an open chain's listing, its own rows, then a chain's root.
    holders = new Map(chainOfRow);
    const open = groups.flatMap(g => g.members.filter(m => m.open).map(m => [g.card.id, m] as const));
    for (const [id, m] of open) for (const r of m.ids) holders.set(r, id);
    for (const [id, m] of open) for (const r of cards.get(m.card.id)?.own ?? []) holders.set(r, id);
    for (const g of groups) for (const m of g.members) holders.set(m.card.id, g.card.id);
    liveRows = new Set(groups.flatMap(g => (isOpen(g) ? [...g.ids] : [])));
    lastRows = new Map(groups.flatMap(g => (g.card.row && (isOpen(g) || g.card.id.startsWith('mission:')) ? [[g.card.id, g.card.row] as const] : [])));
    shown = new Map(groups.map(g => [g.card.id, rootsOf(g)]));
    teams = new Map(groups.flatMap(({ card: { mission, lead, holder } }) => (mission ? [[mission, { ...(lead ? { lead } : {}), ...(holder ? { holder: holder.seat } : {}) }] as const] : [])));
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
    askedCards = new Set(groups.flatMap(g => (g.card.mission && askedMissions.has(g.card.mission) ? [g.card.id] : [])));
    pathOf = new Map(groups.flatMap(g => {
      const by = g.members.find(m => m.open && m.row === g.card.row), path = by && cards.get(by.card.id)?.path;
      return path && path.length > 1 ? [[g.card.id, [...path]] as const] : [];
    }));
  };

  const read = async (): Promise<BoardRead> => {
    const st = await deps.state();
    const where = reach(st);
    if (!('url' in where)) { stalled = []; return { openrig: where.openrig, missions: [], cards: [], ...full() }; }
    const q = queueReader({ http: deps.http, url: where.url, journals, closed });
    let partial = false;
    const t = now();
    const seats = seatsOf(st);
    // A seat at its prompt with work in the background is working too (issue #1): it is never « sans activité » while that lasts.
    const working = new Map([...seats].map(([seat, n]) => [seat, WORKING.has(n.activity) || (!n.stopped && !!deps.background?.(seat))] as const));
    for (const [seat, at] of working) if (at) seenWorking.set(seat, t);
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
    // Without the open rows the board would look emptied: say OpenRig cannot be read, so a front keeps its last board. No `offline`: that word
    // is a machine's that does not answer, and this one does.
    if (!open) return { openrig: 'unreachable', missions: [], cards: [], ...full() };
    const listed = new Map<string, Json>();
    for (const r of [...(changed ?? []), ...open]) { q.keep(r); const id = str(r.qitemId); if (id) listed.set(id, r); }

    /** A permission escalation goes on the card its asking seat is working on: that seat's claimed or in-progress row changed last. */
    const isPermission = (a: AskOn): boolean => isPermissionAsk(a.questions, listed.get(a.id));
    const permissionsOn = new Map<string, HumanAsk[]>(), work = workBySeat(open);
    for (const a of openAsks.filter(isPermission)) {
      const on = work.get(a.from.seat);
      if (on) permissionsOn.set(idOf(on), [...(permissionsOn.get(idOf(on)) ?? []), a]);
    }
    // What the person sent, less what this read shows settled.
    const saw = { q, now: t, open, rows: listed.values(), working, observedAt: ms(st.at) || t };
    await sent.check(saw);
    const places: PlaceContext = { q, now: t, node: seat => seats.get(seat), seenWorking: lastAtWork, isPermission, denied: refusalsOn(seats.keys(), open, deps.denied, sent.standing()) };
    const askPlaces = new Map<string, AskPlace>();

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
      const blockedOn = str(last.blockedOn);
      const mine = [...new Set([...openAsks.filter(a => ids.has(a.id) || a.id === blockedOn), ...(permissionsOn.get(str(last.qitemId) ?? '') ?? [])])];
      // A mission's questions are answered one after the other, the oldest first (#217).
      const placed = await placeOf(last, mine, !!mission, places);
      const { since, waitsOn, stalledSince, partial: placePartial } = placed;
      // 5B (docs/mockups/ledge-suivi-demandes.html, card 5 b; the owner's go, 2026-12-23): the person's request waiting on another seat's
      // row that moves (in progress there) is « En cours », held by that row's holder. Only the request's card says it: a seat's own task
      // waiting on work that has its own card stays a wait, and a task's or the map's place stays its row's own.
      const moving = str(root.sourceSession) === PERSON && placed.kind === 'blocked' && waitsOn?.kind === 'row' && waitsOn.state === 'in-progress' && !!waitsOn.holder && !isPerson(waitsOn.holder);
      const column = moving ? 'running' : placed.column, kind = moving ? 'working' : placed.kind;
      const holderSeat = moving ? waitsOn.holder! : dest;
      const cardPartial = !whole || followPartial || placePartial, denied = places.denied.get(idOf(last));
      for (const x of mine) {
        attached.add(x.id);
        // The row that waited must move again, so its holder is the seat to watch, whoever asked; a chain that ends at the person has none.
        askPlaces.set(x.id, isPerson(dest) ? { seat: x.from.seat, ...(mission ? { mission } : {}) } : { seat: dest, row: idOf(last) });
      }

      const card: BoardCard = {
        id, column, kind, since, title: titleOf(root), asks: mine.map(a => a.id), updates: 0,
        ...(mission ? { mission } : {}), ...(waitsOn ? { waitsOn } : {}),
        ...(isPerson(holderSeat) ? {} : { holder: holderOf(holderSeat, seats.get(holderSeat)) }),
        ...(stalledSince ? { stalledSince } : {}), ...(cardPartial ? { partial: true } : {}),
        ...(loose ? { loose: true as const } : {}), ...(denied ? { denied } : {})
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
        cards.set(id, { card, ids: new Set([...ids, ...(had?.ids ?? [])]), updated, row: idOf(last), open: true, ...(hidden ? { hidden: true as const } : {}), ...requestOf(root, whole, [...chain, ...rows], scope.operators), roots, path, own });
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
      askPlaces.set(a.id, { seat: a.from.seat, ...(mission ? { mission } : {}) });
      cards.set(a.id, { ids: new Set([a.id]), row: a.id, open: true, card: {
        id: a.id, column: 'mine', kind: isPermission(a) ? 'permission' : a.goalId ? 'team_choice' : 'question', since: a.createdAt, title: oneLine(a.summary), asks: [a.id], updates: 0,
        waitsOn: { kind: 'question', text: askText(a), qitemId: a.id, at: a.createdAt }, holder: { seat: a.from.seat },
        ...(mission ? { mission } : {})
      } });
    }

    // One card per mission, named by its first request.
    await nameMissions(q, scope, [...cards.values()]);
    for (const c of cards.values()) { const r = c.card.mission ? q.peek(c.row ?? c.card.id) : undefined; if (r) await askedFor(q, scope, c.card.mission!, r); }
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
    // The latest act each open chain still answers for: by its row, else by a chain of its mission, the seat's own first.
    const live = [...cards.values()].filter(c => c.open), missionOn = new Map<string, string>();
    for (const own of [false, true]) for (const c of live) if (c.card.mission) for (const id of own ? c.own ?? [] : c.ids) missionOn.set(id, c.card.mission);
    for (const standing of sent.standing()) {
      const { mission, sent: act } = standing, row = rowOfAct(standing, open, r => missionOn.get(idOf(r)));
      const of = row ? live.filter(c => c.ids.has(row)).sort((a, b) => Number(b.own?.has(row) ?? false) - Number(a.own?.has(row) ?? false))
        : live.filter(c => c.card.mission === mission).sort((a, b) => Number(b.card.holder?.seat === act.seat) - Number(a.card.holder?.seat === act.seat));
      const c = of[0];
      if (c && !c.card.sent && c.card.column !== 'mine') c.card = { ...awaitingSeat(c.card, act.at), sent: act };
    }
    sent.keep(saw, askPlaces);
    const everyGroup = groupByMission([...cards.values()], requests, taskTitles, scope.operators);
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
    const byMission = new Map(groups.flatMap(g => (g.card.mission ? [[g.card.mission, g.card.id] as const] : []))), newsOn = new Map<string, Json[]>();
    for (const [r, x] of listed) {
      if (chainOfRow.has(r)) continue;
      const its = isNews(x) ? ownMission((await q.walkBack(x)).chain) : null, id = its ? byMission.get(its) : chainOfRow.get(str(x.replyTo) ?? '');
      if (!id) continue;
      chainOfRow.set(r, id);
      if (isNews(x)) newsOn.set(id, [...(newsOn.get(id) ?? []), x]);
    }
    const counts = new Map<string, number>(), enveloped = new Set<string>();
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
      for (const r of [e.qitemId, ...(e.items ?? []).map(i => i.qitemId)]) if (r) enveloped.add(r);
    }
    // News OpenRig never posted has no envelope: the row itself counts, by its own time, once.
    for (const [id, news] of newsOn) for (const x of news) {
      const r = idOf(x), seen = deps.seen(id), at = str(x.tsCreated) ?? '';
      if (enveloped.has(r)) continue;
      if (!seen || at > seen) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    for (const g of groups) {
      // The latest news not seen: after the card's mark, as `updates` counts it.
      const seen = deps.seen(g.card.id), fresh = (newsOn.get(g.card.id) ?? []).filter(x => !seen || (str(x.tsCreated) ?? '') > seen)
        .sort((a, b) => (str(b.tsCreated) ?? '').localeCompare(str(a.tsCreated) ?? ''))[0];
      if (fresh) g.card.news = { id: idOf(fresh), by: str(fresh.sourceSession) ?? '', title: oneLine(titleOf(fresh)).slice(0, CARD_LINE_MAX), at: str(fresh.tsCreated) ?? '' };
    }
    // `mockups`, for a Desktop up to 0.88.0: the distinct mockup paths the card's rows give as evidence, read from what this read already has.
    if (deps.mockups) for (const g of groups) { const n = evidenceCount([...g.ids].map(r => str(q.peek(r)?.evidenceRef))); if (n) g.card.mockups = n; }
    for (const g of groups) { g.card.updates = counts.get(g.card.id) ?? 0; g.card.stamp = stampOf(g, q.peek, askById, newsOn.get(g.card.id) ?? []); Object.assign(g.card, await factOf(g, q)); }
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
    const readAt = iso(t);
    if (!partial) fullReadAt = readAt;
    return { openrig: 'ok', ...(coordinator ? { coordinator } : {}), missions, cards: out, ...(partial ? { partial: true } : {}), readAt, ...full() };
  };

  /** Each card's news of its last detail, for `newsOf`; the oldest cards leave past `CARD_NEWS_MAX`. */
  const detailNews = new Map<string, ReadonlySet<string>>();
  const detail = async (id: string, o: { seenBefore?: string | null } = {}): Promise<CardDetail> => {
    const empty = (error: string): CardDetail => ({ id, thread: [], proofs: [], history: [], error });
    const st = await deps.state();
    const where = reach(st);
    if (!('url' in where)) return empty(where.openrig);
    const q = queueReader({ http: withDeadline(deps.http, deps.detailBudgetMs ?? DETAIL_BUDGET_MS), url: where.url, journals, closed, fresh: true });
    const known = shown.get(id) ?? archived.get(id);
    const named = id.startsWith('mission:') ? id.slice(8) : null;
    const root = named ? null : await q.row(id);
    // A row OpenRig did not give back in time is not a row that does not exist.
    if (!named && !root) return empty(q.failed(id) ? 'unreachable' : 'not_found');
    const rows = new Map<string, Json>(), scope = scopeOf(st, q);
    /** The rows of the card's own work, as the board follows it: none of another mission, nor of work given by someone else. */
    const work = new Map<string, Json>();
    let partial = false;
    /** A chain from its root, and the rows its work was delegated to, open or ended: the thread follows the work down. */
    const take = async (from: Json): Promise<Json[]> => {
      // Not `rows`: a chain waiting on this one may have put it in the thread, and left it out of its own work for its rank.
      if (work.has(idOf(from))) return [];
      const { chain: own, whole } = await q.forward(from);
      const down = await delegated(q, own);
      if (!whole || down.partial) partial = true;
      for (const r of [...own, ...down.rows]) rows.set(idOf(r), r);
      const of = await scope.chainOf(own.at(-1)!);
      if (of) for (const r of [...own, ...(await scope.follow(of.chain, of.rank)).rows]) work.set(idOf(r), r);
      return own;
    };
    const own = root ? await take(root) : [];
    // A mission's card speaks for every row of the mission, not only for its request's chain (#217).
    const mission = named ?? known?.mission ?? missionOf([...rows.values()]);
    const questions = new Set<string>(), news = new Map<string, Json>();
    if (mission) {
      const { chainOf } = scope;
      const tagged = await q.list(`/api/queue/list?tag=${encodeURIComponent(`mission:${mission}`)}`);
      if (!tagged) partial = true;
      tagged?.forEach(q.keep);
      const roots: Json[] = [], members: Json[] = [];
      for (const r of tagged ?? []) {
        if (isNews(r)) { if (await newsIsOf(q, r, mission, () => false)) news.set(idOf(r), r); continue; }
        // A team's tag on a row of another mission's request: the row is on that other card.
        const on = rowCards.get(idOf(r));
        if (on && shown.get(on)?.mission !== mission) continue;
        const { chain: back, end } = await q.walkBack(r);
        if (missionOf(back) !== mission) continue;
        if (toPerson(r)) { questions.add(idOf(r)); continue; }
        const of = await chainOf(r);
        if (!of || of.hidden) continue;
        if (end !== 'root') partial = true;
        roots.push(back[0]!); members.push(r);
      }
      // The chains linked to the mission with no tag of their own, as the board last grouped them.
      for (const rid of known?.roots ?? []) {
        const r = await q.row(rid);
        if (!r) partial = true; else if (toPerson(r)) questions.add(rid); else roots.push(r);
      }
      // A row handed on twice leads to only one of the two rows: the other is taken for itself.
      for (const r of [...roots, ...members]) await take(r);
      if (!rows.size && !questions.size && !news.size) return empty(tagged ? 'not_found' : 'unreachable');
    }
    // News that answers one of the card's rows may have no tag; it came after the first of them.
    const since = [...work.values()].map(r => str(r.tsCreated) ?? '').sort()[0];
    const mailed = since === undefined ? [] : await q.list(`/api/queue/list?destinationSession=${encodeURIComponent(PERSON)}&updatedSince=${encodeURIComponent(since)}`);
    // A list that filled its limit, this one or the mission's, may have left news out.
    if (!mailed || q.partial()) partial = true;
    for (const r of [...(mailed ?? []), ...work.values()]) if (isNews(r) && !news.has(idOf(r)) && await newsIsOf(q, r, mission, id => work.has(id) || questions.has(id))) news.set(idOf(r), r);
    const first = new Set(own.map(idOf));
    const chain = [...own, ...[...rows.values()].filter(r => !first.has(idOf(r))).sort((a, b) => (str(a.tsCreated) ?? '').localeCompare(str(b.tsCreated) ?? ''))];
    const asks = await deps.asks().catch(() => [] as HumanAsk[]);
    const ids = new Set([...chain.map(idOf), ...questions]);
    const blockers = new Set(chain.map(r => str(r.blockedOn)).filter((b): b is string => !!b));
    const thread: CardDetail['thread'] = [], history: CardDetail['history'] = [], drops: CardDetail['thread'] = [];
    for (const r of chain) {
      const at = str(r.tsCreated) ?? '', from = str(r.sourceSession) ?? '', steps = await q.journal(r);
      // News to the person gives them no work: it is what its seat said.
      const news = str(r.humanIntent) === 'update';
      if (r !== chain[0] || news) thread.push({ at, by: from, text: titleOf(r), kind: news ? 'note' : 'handoff' });
      if (!news) history.push({ at, from, to: str(r.destinationSession) ?? '', state: str(r.state) ?? '', ...givenOf(r, steps) });
      if (!steps) { partial = true; continue; }
      for (const s of steps) {
        const said = saidIn(s);
        if (!said) continue;
        (said.by === PERSON && isDrop(str(s.transitionNote)) ? drops : thread).push({ at: str(s.ts) ?? '', ...said, kind: 'note' });
      }
    }
    // News is what its seat said, once: a row handed on to the person is already in the chain.
    for (const r of news.values()) if (!rows.has(idOf(r))) thread.push({ at: str(r.tsCreated) ?? '', by: str(r.sourceSession) ?? '', text: titleOf(r), kind: 'note' });
    // « Annuler » drops every open row of a request with the one reason typed: a gesture's reason is said once, at its first row.
    const last = new Map<string, number>();
    for (const e of drops.sort((a, b) => a.at.localeCompare(b.at))) {
      const at = Date.parse(e.at), before = last.get(e.text);
      last.set(e.text, at);
      if (before === undefined || !(at - before <= ONE_GESTURE_MS)) thread.push(e);
    }
    for (const a of asks) {
      if (a.kind === 'update' || !(ids.has(a.id) || blockers.has(a.id))) continue;
      const questions = a.questions.length ? a.questions : [{ id: '', question: a.summary, options: [], answer: null }];
      for (const qn of questions) {
        thread.push({ at: a.createdAt, by: a.from.seat, text: qn.question, kind: 'ask' });
        const text = answerText(qn);
        if (text !== null && !isPermissionAsk(a.questions, null)) thread.push({ at: a.updatedAt, by: PERSON, text, kind: 'answer' });
      }
    }
    const { settled, partial: settledPartial } = await permissionsOf({ work, mailed: mailed ?? [], q });
    for (const { id: _, question: _q, ...said } of settled) thread.push({ ...said, by: PERSON, kind: 'answer' });
    const attached = mission ? await attachedTo(mission, work, q) : [];
    thread.sort((a, b) => a.at.localeCompare(b.at));
    const seats = seatsOf(st), openAsks = asks.filter(a => a.kind !== 'update');
    // A permission is on the row its seat works on, as on the board; the open rows are read only when a seat of the card may ask one.
    const holding = new Set([...work.values()].filter(r => OPEN.has(str(r.state) ?? '')).map(r => str(r.destinationSession)));
    const permissions = new Set<string>();
    for (const a of openAsks) if (holding.has(a.from.seat) && isPermissionAsk(a.questions, await q.row(a.id))) permissions.add(a.id);
    const open = permissions.size || [...holding].some(seat => seat && deps.denied?.(seat)) ? await q.list('/api/queue/list?state=pending,in-progress,blocked') : [];
    if (!open) partial = true;
    const busy = workBySeat(open ?? []), acts = sent.standing();
    const places: PlaceContext = { q, now: now(), node: seat => seats.get(seat), seenWorking: lastAtWork, isPermission: a => permissions.has(a.id),
      denied: refusalsOn([...holding].filter((s): s is string => !!s), open ?? [], deps.denied, acts) };
    const onRows = actsByRow(acts, [...work.values()].filter(r => OPEN.has(str(r.state) ?? '')), () => mission);
    const { tasks, partial: tasksPartial } = await tasksOf({
      rows: work, q,
      owner: async r => { const of = await scope.chainOf(r); return !of || of.hidden ? null : { loose: of.rank === RANK.seat && !mission }; },
      place: (r, own) => {
        const mine = openAsks.filter(a => own.has(a.id) || a.id === str(r.blockedOn) || (permissions.has(a.id) && busy.get(a.from.seat)?.qitemId === r.qitemId));
        return placeOf(r, mine, !!mission, places);
      },
      sentAt: row => onRows.get(row)?.at
    });
    const waited = new Set(questions);
    for (const r of work.values()) {
      const on = str(r.blockedOn);
      if (onRow(on)) waited.add(on);
      blockedOnOf(await q.journal(r) ?? []).forEach(x => waited.add(x));
    }
    const { request, partial: requestPartial } = await requestDetail({ rows: work, questions: waited, asks: openAsks.filter(a => waited.has(a.id) || work.has(a.id)), settled, q });
    // A journal that failed now, though its earlier steps are shown, may hide the latest ones.
    if (tasksPartial || requestPartial || settledPartial || q.missed()) partial = true;
    if (news.size > CARD_REPORTS_MAX) partial = true;
    detailNews.delete(id); detailNews.set(id, new Set(news.keys()));
    if (detailNews.size > CARD_NEWS_MAX) detailNews.delete(detailNews.keys().next().value!);
    const before = o.seenBefore === undefined ? deps.seen(id) : o.seenBefore ?? undefined;
    const reports = reportsOf(news.values()).map(r => (!before || r.at > before ? { ...r, unseen: true as const } : r));
    // « Vu »: the steps that closed a piece of news with Ledge's words, one gesture by the moment it was made.
    const seenSteps: { at: string; id: string }[] = [];
    for (const r of news.values()) {
      if (str(r.state) !== 'done') continue;
      const steps = await q.journal(r);
      if (!steps) { partial = true; continue; }
      const s = steps.find(x => str(x.state) === 'done' && (str(x.transitionNote) ?? '').includes(SEEN));
      if (s) seenSteps.push({ at: str(s.ts) ?? '', id: idOf(r) });
    }
    const seen: { at: string; ids: string[] }[] = [];
    for (const s of seenSteps.sort((a, b) => a.at.localeCompare(b.at))) {
      const last = seen.at(-1);
      if (last && Date.parse(s.at) - Date.parse(last.at) <= ONE_GESTURE_MS) last.ids.push(s.id); else seen.push({ at: s.at, ids: [s.id] });
    }
    const { detail, cut } = withinBudget({ id, thread, proofs: proofsOf(chain, deps.proofState), history, ...(attached.length ? { attached } : {}), tasks, ...(mailed || news.size ? { reports } : {}), ...(request ? { request } : {}), ...(seen.length ? { seen } : {}) });
    let mockups: Mockup[] = [];
    if (deps.mockups) {
      // The rows sent to the person too: « valide la maquette » and « la voici » are where a team gives one, and neither is in the chain.
      const given = new Map(chain.map(r => [idOf(r), r] as const));
      for (const w of waited) { const r = given.has(w) ? null : await q.row(w); if (r && isPerson(str(r.destinationSession) ?? '')) given.set(w, r); }
      for (const [w, r] of news) given.set(w, r);
      mockups = await deps.mockups([...given.values()].sort((x, y) => (str(x.tsCreated) ?? '').localeCompare(str(y.tsCreated) ?? '')).map(mockupRow));
    }
    return { ...detail, ...(mockups.length ? { mockups } : {}), ...(partial || cut ? { error: 'partial' } : {}) };
  };

  const missionOfRow: BoardService['missionOfRow'] = async id => {
    const where = reach(await deps.state());
    if (!('url' in where)) return undefined;
    const q = queueReader({ http: deps.http, url: where.url, journals, closed });
    const r = await q.row(id), mission = r && ownMission((await q.walkBack(r)).chain);
    return mission ?? (q.missed() ? undefined : null);
  };

  /** One read at a time, in the order asked: an older read never lands after a newer one. */
  let reading: Promise<unknown> = Promise.resolve();
  const serial: BoardService['read'] = () => {
    const next = reading.then(read, read);
    reading = next.catch(() => undefined);
    return next;
  };
  return { read: serial, sent: sent.sent, sentTo: sent.sentTo, standing: sent.standing, detail, newsOf: id => detailNews.get(id), archive, stalledNow: () => stalled, lastRow: id => lastRows.get(id) ?? (id.startsWith('mission:') ? archived.get(id)?.row : undefined), missed: () => missed, cardOf: r => holders.get(r), cardShowing, newsCardOf: r => rowCards.get(r), ownRow: id => ownRows.get(id), missionOf: id => (shown.get(id) ?? archived.get(id))?.mission, missionOfRow, teamOf: id => teams.get(id), openRows: id => pathOf.get(id) ?? [], merged: () => mergedIds, ended: () => endedIds, asked: () => askedCards };
}
