import { ARCHIVE_PAGE, backgroundOf, BoardColumnSchema, daemonDown, DEFAULT_ARCHIVE_AFTER_MS, isArchived, KERNEL_OPERATOR, KERNEL_RIG, operatorOf, roleOf, type BoardCard, type BoardColumn, type BoardDenied, type BoardDeniedAction, type BoardKind, type HumanAsk, type OpenRigArchived, type OpenRigBoardChanged, type OpenRigCardDetail, type OpenRigState, type RigSeat, type Session, type ThreadItem } from '@ledge/protocol';
import type { GateEnvelope } from './openrigGate.js';
import { PERSON } from './openrigGoals.js';
import type { RigHttp } from './openrigHuman.js';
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
  /** #196: the auto-mode refusal the seat's last turn stopped on (`deniedOf`), if any. */ denied?: (seat: string) => BoardDenied | undefined;
  /** When the person last opened the card (ISO): only update envelopes received after it count. Undefined: never opened. A time,
   *  not a count, so the journal keeping only its last envelopes never hides a new one. */ seen: (cardId: string) => string | undefined;
}
export interface BoardService {
  read(): Promise<BoardRead>;
  detail(id: string): Promise<CardDetail>;
  /** The « lâchée » cards of the last read. */ stalledNow(): BoardCard[];
  /** The chain's last open row of a card of the last read (the row a gesture acts on); undefined for a card not read or ended. */ lastRow(cardId: string): string | undefined;
  /** The card of the last read that a row belongs to: one of its chain's rows, or a piece of news that answers one (`replyTo`). */ cardOf(qitemId: string): string | undefined;
  /** The archive (docs/mockups/ledge-openrig-board-archive.md): the chains that ended before the delay, as « Livré » shows them, newest
   *  first, `limit` (50) at a time after `before` (the previous page's `next`). Reads only; never changes a row. */
  archive(o?: { before?: string; limit?: number }): Promise<ArchiveRead>;
  /** The open rows of a card of the last read that follows a delegation, the request's first and the row with the work last: what
   *  « Annuler » drops, so the whole request stops (Guillaume, 2026-12-22, « b »). Empty for a card not read, ended, or with no
   *  delegation. */ openRows(cardId: string): string[];
  /** The cards of the last read that took in others' rows (a delegation), with the ids those had as cards: what was said of them
   *  (a stalled episode) is not said again under the card that took them in. */ merged(): ReadonlyMap<string, readonly string[]>;
}

const tagsOf = (r: Json): string[] => (Array.isArray(r.tags) ? r.tags.filter((t): t is string => typeof t === 'string') : []);
const missionOf = (chain: readonly Json[]): string | null => {
  for (const r of [...chain].reverse()) for (const t of tagsOf(r)) if (t.startsWith('mission:') && t.length > 8) return t.slice(8);
  return null;
};
const askText = (a: HumanAsk): string => oneLine(a.questions[0]?.question ?? a.summary);
const ms = (iso: string | null | undefined): number => (iso ? Date.parse(iso) || 0 : 0);
const iso = (t: number): string => new Date(t).toISOString();
const OPEN = new Set(['pending', 'in-progress', 'blocked']);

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

export function createBoard(deps: BoardDeps): BoardService {
  const now = deps.now ?? Date.now;
  const journals = new Map<string, { updated: string; steps: Json[] }>();
  /** Rows that ended or were handed on no longer change: kept across reads, so a chain's older rows are read once. */
  const closed = new Map<string, Json>();
  /** When each seat was last seen working, so that a seat busy on a row it has not touched is not « lâchée ». */
  const seenWorking = new Map<string, number>();
  let stalled: BoardCard[] = [];
  /** `liveRows`: the rows of the last read's cards that are not « Livré » (still open), which the archive leaves out. */
  let liveRows = new Set<string>();
  let lastRows = new Map<string, string>(), rowCards = new Map<string, string>(), mergedIds = new Map<string, string[]>(), pathOf = new Map<string, string[]>();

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
    /** A row's chain from its root, and whether the person, the operator or Max started it; a chain not read whole is always shown. */
    const chainOf = async (r: Json): Promise<{ chain: Json[]; whole: boolean } | null> => {
      const { chain, end } = await q.walkBack(r);
      const whole = end === 'root';
      if (whole && !chain.some(c => givers.has(str(c.sourceSession) ?? ''))) return null;
      return { chain, whole };
    };
    /** A row nobody should see as a card: the queue's own sweep, a request to a person, a row inside the operator's rigs (but the operator's own). */
    const skipped = (r: Json): boolean => {
      const d = str(r.destinationSession) ?? '';
      return isSweep(r) || !!str(r.humanIntent) || (OPERATOR_RIGS.has(rigOf(d)) && d !== operator);
    };
    /** Not followed into: a row nobody sees as a card, or one to the person (the row waiting on it is « À toi », with its holder). */
    const stopAt = (b: Json): boolean => skipped(b) || toPerson(b);
    return { operator, chainOf, skipped, stopAt };
  };
  type Scope = Pick<ReturnType<typeof scopeOf>, 'chainOf' | 'skipped' | 'stopAt'>;

  /**
   * The cards of the chains that ended with one of `rows`: done with nothing to follow, refused or canceled, as « Livré » and the
   * archive show them. A chain another of them delegated to is part of that one; `known` says a chain that is some other card's.
   */
  const endedCards = async (q: QueueReader, x: Scope, rows: readonly Json[], known: (id: string) => boolean): Promise<Map<string, { ids: Set<string>; card: BoardCard }>> => {
    const ended: { r: Json; kind: BoardKind; chain: Json[]; whole: boolean; ids: Set<string> }[] = [];
    const taken = new Set<string>();
    for (const r of rows) {
      const state = str(r.state) ?? '', reason = str(r.closureReason);
      if (!ENDS.has(state) || handedOn(r) || x.skipped(r) || isPerson(str(r.destinationSession) ?? '')) continue;
      const kind: BoardKind | null = state === 'denied' || reason === 'denied' ? 'denied'
        : state === 'canceled' || reason === 'canceled' ? 'canceled'
          : state === 'done' && reason === 'no-follow-on' ? 'delivered' : null;
      if (!kind) continue;
      const got = await x.chainOf(r);
      if (!got) continue;
      const d = await delegated(q, got.chain, x.stopAt);
      d.roots.forEach(id => taken.add(id));
      ended.push({ r, kind, chain: got.chain, whole: got.whole && !d.partial, ids: new Set([...got.chain, ...d.rows].map(c => str(c.qitemId)!)) });
    }
    const out = new Map<string, { ids: Set<string>; card: BoardCard }>();
    for (const { r, kind, chain, whole, ids } of ended) {
      const state = str(r.state) ?? '', reason = str(r.closureReason);
      const id = str(chain[0]!.qitemId)!;
      if (out.has(id) || known(id) || taken.has(id)) continue;
      const mission = missionOf(chain), dest = str(r.destinationSession) ?? '';
      out.set(id, { ids, card: {
        id, column: 'delivered', kind, since: str(r.tsUpdated) ?? '', title: titleOf(chain[0]!), asks: [], updates: 0,
        ...(mission ? { mission } : {}), holder: { seat: dest },
        ...(kind === 'delivered' ? {} : { waitsOn: { kind: 'row', qitemId: str(r.qitemId)!, text: oneLine(str(r.resolution) ?? reason ?? state) } }),
        ...(whole ? {} : { partial: true })
      } });
    }
    return out;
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
    // A chain still open on the board is left out.
    const all = [...(await endedCards(q, scopeOf(st, q), rows, id => liveRows.has(id))).values()].map(c => c.card)
      .filter(c => { const at = ms(c.since); return at > 0 && at < cut; }).sort(newestFirst);
    // The page starts after the cursor's card in that order, so a card that left « Livré » since keeps no page from moving.
    const bar = o.before?.indexOf('|') ?? -1;
    const after = o.before && bar > 0 ? { since: o.before.slice(0, bar), id: o.before.slice(bar + 1) } : undefined;
    const from = after ? all.findIndex(c => newestFirst(c, after as BoardCard) > 0) : 0;
    const start = from < 0 ? all.length : from;
    const page = all.slice(start, start + (o.limit ?? ARCHIVE_PAGE));
    const last = page.at(-1);
    const more = start + page.length < all.length;
    const missions = [...new Set(page.flatMap(c => (c.mission ? [c.mission] : [])))].map(id => ({ id, title: id }));
    return { cards: page, missions, total: all.length, ...(more && last ? { next: cursorOf(last) } : {}), ...(q.partial() || page.some(c => c.partial) ? { partial: true } : {}) };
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
    const { operator, chainOf, skipped, stopAt } = scopeOf(st, q);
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
    // #196: a refusal of the auto mode goes on the row its seat is working on (claimed or in progress, not parked on a wait), when that
    // row has not moved since: a row that moved on after it says the seat went on without it.
    const deniedOn = new Map<string, BoardDenied>();
    if (deps.denied) for (const seat of seats.keys()) {
      const d = deps.denied(seat);
      if (!d) continue;
      const work = open.filter(r => str(r.destinationSession) === seat && str(r.state) !== 'blocked' && (str(r.state) === 'in-progress' || !!str(r.claimedAt)) && !isSweep(r) && !str(r.humanIntent))
        .sort((x, y) => ms(str(y.tsUpdated)) - ms(str(x.tsUpdated)))[0];
      const id = work && str(work.qitemId);
      const moved = work ? Math.max(ms(str(obj(obj(work.waiting).lastMeaningfulChange).at)), ms(str(work.tsUpdated))) : 0;
      if (id && ms(d.at) > moved) deniedOn.set(id, d);
    }


    const cards = new Map<string, { card: BoardCard; ids: Set<string>; updated?: number; last?: string; roots?: string[]; path?: string[] }>();
    const attached = new Set<string>();

    // First the chains and where their delegations lead, so a chain taken in by another's card is not a card of its own.
    type Seen = { r: Json; chain: Json[]; whole: boolean; end: Json; rows: Json[]; roots: string[]; path: string[]; partial: boolean };
    const seenRows: Seen[] = [];
    /** Each chain root taken in by other chains (a chain taken in takes in what it delegated, too), and the roots that took it. */
    const takenBy = new Map<string, Set<string>>();
    for (const r of open) {
      if (skipped(r)) continue;
      if (isPerson(str(r.destinationSession) ?? '') && !askById.has(str(r.qitemId) ?? '')) continue;
      const got = await chainOf(r);
      if (!got) continue;
      const d = await delegated(q, got.chain, stopAt);
      const root = str(got.chain[0]!.qitemId)!;
      for (const id of d.roots) takenBy.set(id, new Set([...(takenBy.get(id) ?? []), root]));
      seenRows.push({ r, ...got, ...d });
    }
    const holderOf = (seat: string): BoardCard['holder'] => {
      const n = seats.get(seat);
      return { seat, ...(n ? { activity: n.activity, step: roleOf(n.logicalId) } : {}) };
    };

    // A chain is taken in when a chain that nobody took in (a top) took it, whatever the order the rows were listed in: a top's
    // delegated roots are every level below it. Rows waiting on each other with no top above them all stay cards.
    const tops = new Set(seenRows.map(s => str(s.chain[0]!.qitemId)!).filter(id => !takenBy.has(id)));
    const taken = (id: string): boolean => [...(takenBy.get(id) ?? [])].some(by => tops.has(by));
    for (const { chain, whole, end: last, rows, roots, path, partial: followPartial } of seenRows) {
      const root = chain[0]!;
      const id = str(root.qitemId)!;
      // Delegated to by another card's chain: that card shows its work.
      if (taken(id)) continue;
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
      const denied = deniedOn.get(str(last.qitemId) ?? '');

      if (mine.length) {
        const a = [...mine].sort((x, y) => y.createdAt.localeCompare(x.createdAt))[0]!;
        column = 'mine'; kind = mine.some(isPermission) ? 'permission' : mine.some(x => x.goalId) ? 'team_choice' : 'question'; since = a.createdAt;
        waitsOn = { kind: 'question', text: askText(a), qitemId: a.id, at: a.createdAt };
        mine.forEach(x => attached.add(x.id));
      } else if (denied) {
        // #196: what an older reader shows is `<tool> : <action>` on one line; the whole action is `denied`'s.
        column = 'mine'; kind = 'permission'; since = denied.at;
        waitsOn = { kind: 'question', text: oneLine(`${denied.tool} : ${denied.text}`), at: denied.at };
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

      const mission = missionOf(chain);
      const card: BoardCard = {
        id, column, kind, since, title: titleOf(root), asks: mine.map(a => a.id), updates: 0,
        ...(mission ? { mission } : {}), ...(waitsOn ? { waitsOn } : {}),
        ...(isPerson(dest) ? {} : { holder: holderOf(dest) }),
        ...(stalledSince ? { stalledSince } : {}), ...(cardPartial ? { partial: true } : {}), ...(denied ? { denied } : {})
      };
      // Two open rows of one chain (a handoff made twice, or the request and the row it waits on): the one changed last speaks for it,
      // the deepest delegation first.
      const updated = ms(str(last.tsUpdated)), had = cards.get(id);
      const deeper = !!had && rows.length > 0 && (had.roots?.length ?? 0) < roots.length;
      if (!had || deeper || (updated > (had.updated ?? 0) && (had.roots?.length ?? 0) <= roots.length)) {
        cards.set(id, { card, ids: new Set([...ids, ...(had?.ids ?? [])]), updated, last: str(last.qitemId) ?? undefined, roots, path });
      } else had.ids = new Set([...had.ids, ...ids]);
    }

    // « Livré »: chains that ended within the delay, done with nothing to follow, refused or canceled. A delegated row that ended
    // (known from its waiting row's journal) is part of that card, never « Livré » of its own while the request goes on.
    const inCard = new Set([...cards.values()].flatMap(c => [...c.ids]));
    const recent = (changed ?? []).filter(r => ms(str(r.tsUpdated)) >= t - after);
    for (const [id, c] of await endedCards(q, { chainOf, skipped, stopAt }, recent, id => cards.has(id) || inCard.has(id))) cards.set(id, c);

    // An ask that blocks nothing known has its own card.
    for (const a of openAsks) {
      if (attached.has(a.id) || cards.has(a.id)) continue;
      cards.set(a.id, { ids: new Set([a.id]), card: {
        id: a.id, column: 'mine', kind: isPermission(a) ? 'permission' : a.goalId ? 'team_choice' : 'question', since: a.createdAt, title: oneLine(a.summary), asks: [a.id], updates: 0,
        waitsOn: { kind: 'question', text: askText(a), qitemId: a.id, at: a.createdAt }, holder: { seat: a.from.seat }
      } });
    }

    // Updates: the gate's `update` envelopes for one of the chain's rows, or for a piece of news that answers one (`replyTo`).
    const chainOfRow = new Map<string, string>();
    for (const [id, { ids }] of cards) for (const r of ids) chainOfRow.set(r, id);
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
    for (const [id, { card }] of cards) card.updates = counts.get(id) ?? 0;
    rowCards = chainOfRow;
    liveRows = new Set([...chainOfRow].flatMap(([row, id]) => (cards.get(id)?.card.column !== 'delivered' ? [row] : [])));
    lastRows = new Map([...cards].flatMap(([id, c]) => (c.last && c.card.column !== 'delivered' ? [[id, c.last] as const] : [])));
    mergedIds = new Map([...cards].flatMap(([id, c]) => (c.roots?.length ? [[id, [...c.roots]] as const] : [])));
    pathOf = new Map([...cards].flatMap(([id, c]) => (c.card.column !== 'delivered' && (c.path?.length ?? 0) > 1 ? [[id, [...c.path!]] as const] : [])));

    const out = [...cards.values()].map(c => c.card)
      .sort((a, b) => COLUMN_ORDER.indexOf(a.column) - COLUMN_ORDER.indexOf(b.column) || b.since.localeCompare(a.since) || a.id.localeCompare(b.id));
    stalled = out.filter(c => c.kind === 'stalled');
    const missions = [...new Set(out.flatMap(c => (c.mission ? [c.mission] : [])))].map(id => ({ id, title: id }));
    const node = operator ? seats.get(operator) : undefined;
    const coordinator = operator ? {
      seat: operator, state: st.receiver === operator && st.coordinator ? st.coordinator.state : st.kernel.state,
      ...(node ? { activity: node.activity } : {}),
      handling: out.filter(c => c.column !== 'delivered' && c.holder?.seat === operator).length
    } : undefined;
    if (q.partial() || out.some(c => c.partial)) partial = true;
    return { openrig: 'ok', ...(coordinator ? { coordinator } : {}), missions, cards: out, ...(partial ? { partial: true } : {}) };
  };

  const detail = async (id: string): Promise<CardDetail> => {
    const empty = (error: string): CardDetail => ({ id, thread: [], proofs: [], history: [], error });
    const st = await deps.state();
    const where = reach(st);
    if (!('url' in where)) return empty(where.openrig);
    const q = queueReader({ http: deps.http, url: where.url, journals, closed });
    const root = await q.row(id);
    if (!root) return empty('not_found');
    const { chain: own, whole } = await q.forward(root);
    // The rows its work was delegated to, open or ended, in the order they were created: the thread follows the work down.
    const down = await delegated(q, own);
    const chain = [...own, ...down.rows.sort((a, b) => (str(a.tsCreated) ?? '').localeCompare(str(b.tsCreated) ?? ''))];
    const asks = await deps.asks().catch(() => [] as HumanAsk[]);
    const ids = new Set(chain.map(r => str(r.qitemId)!));
    const blockers = new Set(chain.map(r => str(r.blockedOn)).filter((b): b is string => !!b));
    const thread: CardDetail['thread'] = [];
    let partial = !whole || down.partial;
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
  return { read: serial, detail, archive, stalledNow: () => stalled, lastRow: id => lastRows.get(id), cardOf: r => rowCards.get(r), openRows: id => pathOf.get(id) ?? [], merged: () => mergedIds };
}
