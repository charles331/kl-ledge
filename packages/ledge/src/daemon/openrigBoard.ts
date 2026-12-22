import { BoardColumnSchema, daemonDown, KERNEL_OPERATOR, KERNEL_RIG, operatorOf, roleOf, type BoardCard, type BoardColumn, type BoardKind, type HumanAsk, type OpenRigBoardChanged, type OpenRigCardDetail, type OpenRigState, type RigSeat } from '@ledge/protocol';
import type { GateEnvelope } from './openrigGate.js';
import { PERSON } from './openrigGoals.js';
import type { RigHttp } from './openrigHuman.js';
import {
  CHAIN_MAX, CHANGED_MS, ENDS, externalText, handedOn, isExternal, isPerson, isSweep, isSystemNote, OPERATOR_RIGS, obj, oneLine, queueReader,
  rigOf, sinceOf, str, titleOf, type Json
} from './openrigMissions.js';

/**
 * #162: the Missions board (docs/mockups/ledge-openrig-gate-board-flow.html, section 2; decisions D2, D5). One card per chain: the rows
 * linked by `handedOffFrom` / `handedOffTo` from a root the person (`ledge@external`), the coordinator or Max started. The card's column
 * and kind come from the chain's last row; a question to the person is attached to the card it blocks. Everything is read from OpenRig
 * as it keeps it (its queue's list and row routes, `rig ps --nodes` through the state), nothing is asked of a seat.
 *
 * The person (`ledge@external`, whose asks these are) and the coordinator (`coord-agent@ledge`, whose open rows are the « Coordinateur »
 * cards) are never the same seat here: a row to the person is never a card of its own, and the person never holds a card.
 */

export { CHAIN_MAX };
/** D5: open work whose holder has shown no activity this long is « lâchée ». */
export const STALLED_MS = 15 * 60_000;
/** How long a chain that ended stays in « Livré ». Equal to the window of rows changed lately that « Missions » already reads. */
export const DELIVERED_MS = 24 * 3_600_000;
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
export interface BoardDeps {
  state: () => Promise<OpenRigState>;
  http: RigHttp;
  /** What waits on the person (`HumanChannelService.list()`'s asks). */ asks: () => Promise<HumanAsk[]>;
  /** The envelopes the gate received (`GateService.journal()`). */ journal: () => Promise<GateEnvelope[]>;
  now?: () => number;
  /** When the person last opened the card (ISO): only update envelopes received after it count. Undefined: never opened. A time,
   *  not a count, so the journal keeping only its last envelopes never hides a new one. */ seen: (cardId: string) => string | undefined;
}
export interface BoardService {
  read(): Promise<BoardRead>;
  detail(id: string): Promise<CardDetail>;
  /** The « lâchée » cards of the last read. */ stalledNow(): BoardCard[];
  /** The chain's last open row of a card of the last read (the row a gesture acts on); undefined for a card not read or ended. */ lastRow(cardId: string): string | undefined;
  /** The card of the last read that a row belongs to: one of its chain's rows, or a piece of news that answers one (`replyTo`). */ cardOf(qitemId: string): string | undefined;
}

const tagsOf = (r: Json): string[] => (Array.isArray(r.tags) ? r.tags.filter((t): t is string => typeof t === 'string') : []);
const missionOf = (chain: readonly Json[]): string | null => {
  for (const r of [...chain].reverse()) for (const t of tagsOf(r)) if (t.startsWith('mission:') && t.length > 8) return t.slice(8);
  return null;
};
const askText = (a: HumanAsk): string => oneLine(a.questions[0]?.question ?? a.summary);
const ms = (iso: string | null | undefined): number => (iso ? Date.parse(iso) || 0 : 0);
const iso = (t: number): string => new Date(t).toISOString();

export function createBoard(deps: BoardDeps): BoardService {
  const now = deps.now ?? Date.now;
  const journals = new Map<string, { updated: string; steps: Json[] }>();
  /** Rows that ended or were handed on no longer change: kept across reads, so a chain's older rows are read once. */
  const closed = new Map<string, Json>();
  /** When each seat was last seen working, so that a seat busy on a row it has not touched is not « lâchée ». */
  const seenWorking = new Map<string, number>();
  let stalled: BoardCard[] = [];
  let lastRows = new Map<string, string>(), rowCards = new Map<string, string>();

  /** Whether OpenRig can be read, and the givers whose chains are cards: the person, the operator (coordinator), and Max (#163). */
  const reach = (st: OpenRigState): { url: string } | { openrig: BoardRead['openrig'] } => {
    if (!st.installed) return { openrig: 'absent' };
    if (daemonDown(st.daemon.state)) return { openrig: 'stopped' };
    if (st.daemon.state !== 'running' || !st.daemon.port) return { openrig: 'unreachable' };
    return { url: `http://127.0.0.1:${st.daemon.port}` };
  };
  const seatsOf = (st: OpenRigState): Map<string, RigSeat> => new Map(st.rigs.flatMap(r => r.nodes.map(n => [n.session, n] as const)));

  const read = async (): Promise<BoardRead> => {
    const st = await deps.state();
    const where = reach(st);
    if (!('url' in where)) { stalled = []; return { openrig: where.openrig, missions: [], cards: [] }; }
    const q = queueReader({ http: deps.http, url: where.url, journals, closed });
    let partial = false;
    const t = now();
    const seats = seatsOf(st);
    for (const [seat, n] of seats) if (WORKING.has(n.activity)) seenWorking.set(seat, t);
    const operator = operatorOf(st);
    const max = st.rigs.find(r => r.name === KERNEL_RIG)?.nodes.find(n => n.logicalId === 'operator.agent')?.session ?? KERNEL_OPERATOR;
    const givers = new Set([PERSON, ...(operator ? [operator, max] : [])]);

    const [asks, envelopes] = await Promise.all([
      deps.asks().catch(() => { partial = true; return [] as HumanAsk[]; }),
      deps.journal().catch(() => { partial = true; return [] as GateEnvelope[]; })
    ]);
    const openAsks = asks.filter(a => a.kind !== 'update');
    const askById = new Map(openAsks.map(a => [a.id, a]));

    // Two lists a read: the open rows, and every row changed within DELIVERED_MS (ends, and the updates' rows).
    const [open, changed] = await Promise.all([
      q.list('/api/queue/list?state=pending,in-progress,blocked'),
      q.list(`/api/queue/list?updatedSince=${encodeURIComponent(iso(t - Math.max(DELIVERED_MS, CHANGED_MS)))}`)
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

    const cards = new Map<string, { card: BoardCard; ids: Set<string>; updated?: number; last?: string }>();
    const attached = new Set<string>();
    const holderOf = (seat: string): BoardCard['holder'] => {
      const n = seats.get(seat);
      return { seat, ...(n ? { activity: n.activity, step: roleOf(n.logicalId) } : {}) };
    };

    for (const r of open) {
      if (skipped(r)) continue;
      const dest = str(r.destinationSession) ?? '';
      // A row handed on to the person (no request of its own): its chain waits on them, if an ask says so.
      if (isPerson(dest) && !askById.has(str(r.qitemId) ?? '')) continue;
      const got = await chainOf(r);
      if (!got) continue;
      const { chain, whole } = got;
      const root = chain[0]!, last = chain.at(-1)!;
      const id = str(root.qitemId)!;
      const ids = new Set(chain.map(c => str(c.qitemId)!));
      const state = str(last.state) ?? '';
      const blockedOn = str(last.blockedOn);
      const mine = [...new Set([...openAsks.filter(a => ids.has(a.id) || a.id === blockedOn), ...(permissionsOn.get(str(last.qitemId) ?? '') ?? [])])];
      let cardPartial = !whole;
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
        const a = [...mine].sort((x, y) => y.createdAt.localeCompare(x.createdAt))[0]!;
        column = 'mine'; kind = mine.some(isPermission) ? 'permission' : mine.some(x => x.goalId) ? 'team_choice' : 'question'; since = a.createdAt;
        waitsOn = { kind: 'question', text: askText(a), qitemId: a.id, at: a.createdAt };
        mine.forEach(x => attached.add(x.id));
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
        ...(stalledSince ? { stalledSince } : {}), ...(cardPartial ? { partial: true } : {})
      };
      // Two open rows of one chain (a handoff made twice): the one changed last speaks for it.
      const updated = ms(str(last.tsUpdated)), had = cards.get(id);
      if (!had || updated > (had.updated ?? 0)) cards.set(id, { card, ids, updated, last: str(last.qitemId) ?? undefined });
    }

    // « Livré »: chains that ended within DELIVERED_MS, done with nothing to follow, refused or canceled.
    for (const r of changed ?? []) {
      const state = str(r.state) ?? '', reason = str(r.closureReason);
      if (!ENDS.has(state) || handedOn(r) || skipped(r) || isPerson(str(r.destinationSession) ?? '')) continue;
      if (ms(str(r.tsUpdated)) < t - DELIVERED_MS) continue;
      const kind: BoardKind | null = state === 'denied' || reason === 'denied' ? 'denied'
        : state === 'canceled' || reason === 'canceled' ? 'canceled'
          : state === 'done' && reason === 'no-follow-on' ? 'delivered' : null;
      if (!kind) continue;
      const got = await chainOf(r);
      if (!got) continue;
      const id = str(got.chain[0]!.qitemId)!;
      if (cards.has(id)) continue;
      const mission = missionOf(got.chain), dest = str(r.destinationSession) ?? '';
      cards.set(id, { ids: new Set(got.chain.map(c => str(c.qitemId)!)), card: {
        id, column: 'delivered', kind, since: str(r.tsUpdated) ?? '', title: titleOf(got.chain[0]!), asks: [], updates: 0,
        ...(mission ? { mission } : {}), holder: { seat: dest },
        ...(kind === 'delivered' ? {} : { waitsOn: { kind: 'row', qitemId: str(r.qitemId)!, text: oneLine(str(r.resolution) ?? reason ?? state) } }),
        ...(got.whole ? {} : { partial: true })
      } });
    }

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
    lastRows = new Map([...cards].flatMap(([id, c]) => (c.last && c.card.column !== 'delivered' ? [[id, c.last] as const] : [])));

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
    const { chain, whole } = await q.forward(root);
    const asks = await deps.asks().catch(() => [] as HumanAsk[]);
    const ids = new Set(chain.map(r => str(r.qitemId)!));
    const blockers = new Set(chain.map(r => str(r.blockedOn)).filter((b): b is string => !!b));
    const thread: CardDetail['thread'] = [];
    let partial = !whole;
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
  return { read: serial, detail, stalledNow: () => stalled, lastRow: id => lastRows.get(id), cardOf: r => rowCards.get(r) };
}
