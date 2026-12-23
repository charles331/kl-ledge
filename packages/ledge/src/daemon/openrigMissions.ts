import { COORDINATOR_RIG, daemonDown, KERNEL_OPERATOR, KERNEL_RIG, operatorOf, type Mission, type MissionChild, type MissionRowState, type MissionWait, type OpenRigMissionsChanged, type OpenRigState } from '@ledge/protocol';
import { PERSON } from './openrigGoals.js';
import { fetchHttp, type RigHttp } from './openrigHuman.js';
import { askedOf, isGesture, typedIn, UNNAMED_PERSON } from './openrigWords.js';

/**
 * #54: the operator's thread, « Missions » (docs/mockups/ledge-operator-rigs-panel.html, version C); « Échanges » was removed (#65).
 * Everything is read from OpenRig as it keeps it; nothing is asked of the operator or the rigs.
 *
 * - A mission is a row the operator (`operatorOf`: OpenRig's receiver, else the kernel's `operator.agent`; Max's rows stay missions after the switch) gave a seat of another rig, followed down its handoffs to the open
 *   row at the end. Rows are attached to it only by an explicit link (MissionChild's `by`); a row without one is not shown rather than
 *   guessed. Rows OpenRig's sweep makes (`qitem-recovery-*`) are never anyone's work.
 */

export type Json = Record<string, unknown>;
export const obj = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? v as Json : {});
export const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const rowsOf = (v: unknown): Json[] => (Array.isArray(v) ? v.map(obj) : []);

const OPEN = new Set<string>(['pending', 'in-progress', 'blocked']);
export const ENDS: ReadonlySet<string> = new Set<string>(['done', 'canceled', 'failed', 'denied']);
/** The operator's own rigs (#163: the kernel, and the coordinator's): a row to one of them is never a mission. */
export const OPERATOR_RIGS: ReadonlySet<string> = new Set([KERNEL_RIG, COORDINATOR_RIG]);
/** How many levels of links are followed: delegations down, `blockedOn` rounds. */
export const CHAIN_MAX = 8;
/** How many rows of one chain of handoffs are read, backwards or forwards: review rounds hand a row on often. A chain cut there is
 *  read in part. */
export const HANDOFF_MAX = 64;
/** One list read's limit; a read that fills it may leave rows out (partial). */
const LIST_LIMIT = 2000;
/** How far back rows changed by others are read for a mission's links (`cites_mission`, `blocked_on`). */
export const CHANGED_MS = 24 * 3600_000;
/** A message's or a title's line, at most. */
const LINE_MAX = 300;
/** Closed children's titles sent, at most (their count is whole). */
const CLOSED_TITLES_MAX = 12;
/** How many reads run at once against OpenRig. */
const PARALLEL = 6;
const QITEM_ID = /qitem-\d{14}-[0-9a-f]{8,}/g;

/** The rig of a seat address (`dev@ledge-dev`, `dev@ledge-dev@host`): its second part. */
export const rigOf = (seat: string): string => seat.split('@')[1] ?? '';
/** A person, not a seat (`ledge@external`): their rows are « Demandes » (#40), never missions here. */
export const isPerson = (seat: string): boolean => rigOf(seat) === 'external';
export const oneLine = (t: string): string => {
  const l = t.replace(/\s+/g, ' ').trim();
  return l.length > LINE_MAX ? `${l.slice(0, LINE_MAX - 1)}…` : l;
};
export const titleOf = (r: Json): string => oneLine(str(r.summary) ?? (str(r.body) ?? '').trim().split(/\r?\n/).find(Boolean) ?? str(r.qitemId) ?? '');
/** A delegation: `target` was created by the seat that holds `waiting`, or `waiting` is that seat's own follow-up (the Missions board's rule). */
export const delegates = (waiting: Json, target: Json): boolean => {
  const holder = str(waiting.destinationSession);
  return !!holder && (str(target.sourceSession) === holder || str(waiting.sourceSession) === holder);
};
/** A wait on another row (not on a seat, a person, or an external or auth gate). */
export const onRow = (on: string | null | undefined): on is string => !!on && !isExternal(on) && !on.includes('@');
export const handedOn = (r: Json): boolean => str(r.state) === 'handed-off' || !!str(r.handedOffTo) || str(r.closureReason) === 'handed_off_to';
/** A row OpenRig's own sweep made (« Stuck sweep: … », « Custody not checked: … »): never a seat's work or a mission's row. */
export const isSweep = (r: Json): boolean => (str(r.qitemId) ?? '').startsWith('qitem-recovery-')
  || (Array.isArray(r.tags) && r.tags.some(t => t === 'stuck-sweep-finding' || (typeof t === 'string' && t.startsWith('recovery-for:'))));
/** A block on something outside OpenRig (`--blocked-on external:<text>`) or on an authorisation (`auth:<what>`), not on a row. */
export const isExternal = (on: string): boolean => on.startsWith('external:') || on.startsWith('auth:');
/** What such a block waits on, as said: `external:` taken off, `auth:` kept as the only sign that it is an authorisation (#66, 4A). */
export const externalText = (on: string): string => oneLine(on.replace(/^external:/, ''));
export const isOpen = (r: Json): boolean => OPEN.has(str(r.state) ?? '');

/** OpenRig's own actors (0.8.1, daemon/dist/domain/health-passive-ceremony.js `isSystemActor`): the watchdog, the queue, its reroutes… */
const isSystemActor = (by: string): boolean => by === 'system' || by === 'daemon@kernel' || by.endsWith('@system') || by.startsWith('system:');
/** What OpenRig 0.8.1 writes in a journal under a seat's name, whole forms only: an agent's own sentence may start with the same words.
 *  First what it does by itself (a row made, a wait lifted when another row closes, a wake)… */
const QUEUE_ACTS: readonly RegExp[] = [
  /^created(?: blocked)?$/, /^unclaimed: /, /^auto-unparked: blocker \S+ reached terminal state '[^']*'$/, /^blocker \S+ wake attempted; delivery=/, /^blocker custody moved from \S+ to \S+$/,
  /^park wake (?:failed|fired|retained|queued as row|noted on this row): watchdog /, /^parked-owner (?:wake (?:reserved|delivered|held|delivery refused|delivery failed)|episode closed|escalated):/,
  /^fallback-routed: \S+ → \S+ \(/, /^human-answer-recorded: \{.*\}$/s, /^runner-permission-[a-z-]+(?:: | reason=)/
];
/** …what a seat writes on a row without changing it: tags, a summary, a deadline, a timer cleared… */
const SEAT_RECORDS: readonly RegExp[] = [
  /^tags added: \[".*"\]$/, /^summary updated$/, /^(?:summary updated\n)?closure deadline re-estimated: [^\n]+; accepted by \S+$/, /^park timer cleared: \S+ \([^)]*\); still held on .+, nothing resumed$/
];
/** …then the seat's own act in the queue's words: a row taken, handed on, or parked with no note given (`rig queue block`). */
const SEAT_ACTS: readonly RegExp[] = [
  ...SEAT_RECORDS,
  /^claimed$/, /^(?:handoff|handoff-and-complete) from qitem-\S+$/, /^(?:handed off|handoff-and-complete|cross-host handoff) to \S+@\S+$/, /^parked on (?:qitem-\S+|\S+@\S+|(?:external|auth|fold):.+)$/s
];
const isQueueAct = (note: string): boolean => QUEUE_ACTS.some(f => f.test(note));
/** The queue's own notes, not a holder's words, by their form or by who (`by`) signed them. */
export function isSystemNote(note: string, by?: string | null): boolean {
  return (!!by && isSystemActor(by)) || isQueueAct(note) || isGesture(note) || SEAT_ACTS.some(f => f.test(note));
}
/** The only steps that move a row's `ts_updated` and leave its state (0.8.1, every write of `ts_updated` in queue-repository.js): a reroute,
 *  a wait that follows its blocker, an answer of the person. A seat's claims moved to its next runtime are signed `system`, in free words. */
const MOVING: readonly RegExp[] = [/^fallback-routed: \S+ → \S+ \(/, /^blocker custody moved from \S+ to \S+$/, /^human-answer-recorded: \{.*\}$/s];
/** Whether a step moved its row's `tsUpdated`; `before` is the step it follows. A change of state always does, and what OpenRig only
 *  records never does. Null for anyone's own words on a row that stays in its state: `rig queue update --note` moves nothing, the same
 *  with `--state` does, and both leave the same step. */
export function movedRow(step: Json, before: Json | undefined): boolean | null {
  const note = str(step.transitionNote) ?? '', by = str(step.actorSession) ?? '';
  if (!before || str(step.state) !== str(before.state) || by === 'system' || MOVING.some(f => f.test(note))) return true;
  return isSystemActor(by) || isQueueAct(note) || SEAT_RECORDS.some(f => f.test(note)) ? false : null;
}
/** What a step of a journal says in someone's own words, and whose: a note as written, or the reason typed for a gesture of mission
 *  control's (a wait lifted, a task canceled). Null when nobody typed anything. OpenRig does not name the person who acts through Ledge,
 *  nor anyone else at this terminal: on someone else's ask, the words are not taken for the person's. */
export function saidIn(step: Json): { by: string; text: string } | null {
  const note = str(step.transitionNote), actor = str(step.actorSession);
  if (!note || !actor || isSystemActor(actor) || (isSystemNote(note) && !isGesture(note))) return null;
  const text = typedIn(note);
  const asked = askedOf(note);
  return text === null ? null : { by: actor === UNNAMED_PERSON && (asked === null || asked === PERSON) ? PERSON : actor, text };
}
/** Whether a seat made a step of a journal itself: the queue also signs with a seat what it does on its own. */
export const byHand = (step: Json, seat: string): boolean => str(step.actorSession) === seat && !isQueueAct(str(step.transitionNote) ?? '');

/** The holder's notes on a row (`rig queue update --note`, a block's note…), oldest first: the queue's own left out. */
export function holderNotes(row: Json, steps: readonly Json[]): { at: string; by: string; text: string }[] {
  const holder = str(row.destinationSession);
  return steps.flatMap(s => {
    const note = str(s.transitionNote), actor = str(s.actorSession);
    return note && actor && actor === holder && !isSystemNote(note, actor) ? [{ at: str(s.ts) ?? '', by: actor, text: note }] : [];
  });
}

/** Since when the row is in its state: its journal's last change into it, else its last update. */
export function sinceOf(row: Json, steps: readonly Json[]): string {
  let since: string | null = null, prev: string | null = null;
  for (const s of steps) { const st = str(s.state); if (st !== prev && st === str(row.state)) since = str(s.ts); prev = st; }
  return since ?? str(row.tsUpdated) ?? str(row.tsCreated) ?? '';
}

export interface MissionsDeps { state: () => Promise<OpenRigState>; http?: RigHttp; now?: () => number }
export type MissionsRead = Omit<OpenRigMissionsChanged, 'type' | 'requestId' | 'machineId'>;
export interface MissionsService { list(): Promise<MissionsRead> }

/** Reads for « Missions ». A row's journal is reused while the row is unchanged. */
export function createMissions(deps: MissionsDeps): MissionsService {
  const http = deps.http ?? fetchHttp, now = deps.now ?? Date.now;
  const journals = new Map<string, { updated: string; steps: Json[] }>();

  const read = async (): Promise<MissionsRead> => {
    const st = await deps.state();
    const none = (openrig: MissionsRead['openrig']): MissionsRead => ({ openrig, operator: null, missions: [], exchanges: [], exchangesMore: false });
    if (!st.installed) return none('absent');
    if (daemonDown(st.daemon.state)) return none('stopped');
    if (st.daemon.state !== 'running' || !st.daemon.port) return none('unreachable');
    const q = queueReader({ http, url: `http://127.0.0.1:${st.daemon.port}`, journals });
    const { list, row, keep, journal, forward } = q;
    let partial = false;

    const operator = operatorOf(st);
    // #163: the coordinator takes over Max's work, so Max's rows stay missions after the switch: his seat as read, else his usual name.
    const givers = new Set(operator ? [operator, st.rigs.find(r => r.name === KERNEL_RIG)?.nodes.find(n => n.logicalId === 'operator.agent')?.session ?? KERNEL_OPERATOR] : []);

    // Rows changed lately, by any seat: one may name a mission or wait on one of its rows.
    const changed = await list(`/api/queue/list?updatedSince=${encodeURIComponent(new Date(now() - CHANGED_MS).toISOString())}`) ?? [];
    changed.forEach(keep);

    // ── Missions ──
    const missions: Mission[] = [];
    if (operator) {
      const open = await list('/api/queue/list?state=pending,in-progress,blocked') ?? [];
      open.forEach(keep);
      /** The operator's row an open row comes from, backwards along `handedOffFrom`: its chain from that row, or null. */
      const fromOperator = async (r: Json): Promise<Json[] | null> => {
        const { chain, end } = await q.walkBack(r, cur => givers.has(str(cur.sourceSession) ?? ''));
        if (end === 'erased') partial = true;
        return end === 'stop' ? chain : null;
      };
      const chains = (await pool(open, async r => {
        const d = str(r.destinationSession) ?? '';
        if (isPerson(d) || OPERATOR_RIGS.has(rigOf(d)) || str(r.humanIntent) || isSweep(r)) return null;
        const chain = await fromOperator(r);
        return chain && !OPERATOR_RIGS.has(rigOf(str(chain[0]!.destinationSession) ?? '')) ? chain : null;
      })).filter((c): c is Json[] => !!c);

      // Rows that may name a mission: the holders' own since the mission began, and every row changed in the last day.
      const holderRows = new Map<string, Promise<Json[] | undefined>>();
      const madeBy = (seat: string, since: string) => {
        const k = `${seat}\n${since}`;
        if (!holderRows.has(k)) holderRows.set(k, list(`/api/queue/list?sourceSession=${encodeURIComponent(seat)}&updatedSince=${encodeURIComponent(since)}`).then(l => { l?.forEach(keep); return l; }));
        return holderRows.get(k)!;
      };

      /** Every open mission's own rows: another mission naming this one is not one of its rows. */
      const missionRows = new Set(chains.flat().map(r => str(r.qitemId)!));
      for (const chain of chains) {
        const root = chain[0]!, cur = chain.at(-1)!;
        const rootId = str(root.qitemId)!, curId = str(cur.qitemId)!;
        let mine = false;
        const steps = await pool(chain, journal);
        if (steps.some(s => !s)) mine = true;
        const notes = chain.flatMap((r, i) => holderNotes(r, steps[i] ?? [])).sort((a, b) => a.at.localeCompare(b.at));
        const cited = new Set(notes.flatMap(n => n.text.match(QITEM_ID) ?? []));
        const inChain = new Set(chain.map(r => str(r.qitemId)!));
        const blockedOn = str(cur.blockedOn);
        // Only explicit links attach a row (#54, the lead's decision): a `blockedOn` between it and the mission or one of its rows, its
        // id in the holder's notes on the mission, or the mission's id in its body or notes. Never a guess from who made it when.
        const found = new Map<string, { r: Json; by: MissionChild['by'] }>();
        const rank = { blocked_on: 0, cited: 1, cites_mission: 2 } as const;
        const attach = (r: Json, by: MissionChild['by']): boolean => {
          const id = str(r.qitemId)!;
          if (inChain.has(id) || missionRows.has(id) || isPerson(str(r.destinationSession) ?? '') || str(r.humanIntent) || isSweep(r)) return false;
          const had = found.get(id);
          if (!had || rank[by] < rank[had.by]) found.set(id, { r, by });
          return !had;
        };
        const pool2 = new Map<string, Json>();
        for (const r of [...changed, ...open]) pool2.set(str(r.qitemId)!, r);
        for (const c of chain) {
          const made = await madeBy(str(c.destinationSession) ?? '', str(root.tsCreated) ?? '');
          if (!made) { mine = true; continue; }
          for (const r of made) pool2.set(str(r.qitemId)!, r);
        }
        // An id whole: not the start of a longer one.
        const names = (text: string | null) => !!text && [...inChain].some(id => new RegExp(`${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![0-9a-z])`, 'i').test(text));
        for (const r of pool2.values()) {
          if (inChain.has(str(r.qitemId)!) || missionRows.has(str(r.qitemId)!) || isSweep(r)) continue;
          if (names(str(r.body)) || names(str(r.summary))) { attach(r, 'cites_mission'); continue; }
          const s = await journal(r);
          if (!s) { mine = true; continue; }
          if (s.some(x => names(str(x.transitionNote)))) attach(r, 'cites_mission');
        }
        for (const id of cited) {
          if (inChain.has(id)) continue;
          const r = await row(id);
          if (r) attach(r, 'cited'); else mine = true;
        }
        // `blockedOn`, both ways, step by step: what the mission or an attached row waits on, and a row that waits on one of them.
        for (let round = 0; round < CHAIN_MAX; round++) {
          let grew = false;
          const linked = new Set([...inChain, ...found.keys()]);
          const waited = [cur, ...[...found.values()].map(f => f.r)].map(r => str(r.blockedOn)).filter((on): on is string => !!on && !isExternal(on) && !linked.has(on));
          for (const on of new Set(waited)) {
            const r = await row(on);
            if (r) grew = attach(r, 'blocked_on') || grew; else mine = true;
          }
          for (const r of pool2.values()) {
            const on = str(r.blockedOn);
            if (on && linked.has(on)) grew = attach(r, 'blocked_on') || grew;
          }
          if (!grew) break;
        }
        let waitsOn: MissionWait | null = null;
        let state = str(cur.state) as MissionRowState;
        if (blockedOn && !isExternal(blockedOn)) {
          const r = await row(blockedOn);
          waitsOn = { kind: 'row', qitemId: blockedOn, title: r ? titleOf(r) : null, holder: r ? str(r.destinationSession) : null, state: r ? str(r.state) : null };
          // #66: blocked on a row its holder gave a seat (a daughter) that is still being worked on, the mission is waiting (« en attente »,
          // docs/mockups/ledge-missions-blocked-child.html 1B), not stuck; a daughter blocked or ended, or anyone else's row, stays blocked.
          const holder = str(cur.destinationSession);
          if (state === 'blocked' && r && holder && str(r.sourceSession) === holder && !isPerson(str(r.destinationSession) ?? '') && !str(r.humanIntent) && !isSweep(r)) {
            // Down the daughter's own handoffs and delegations, to the row that has the work: a daughter that waits on a row it gave on
            // is still worked on below it.
            const { end, whole, delegated } = await followDown(q, r, toPerson);
            if (!whole) mine = true;
            // Handed on to a person (`ledge@external`) or as a request to one: the mission waits on a person, still « bloquée ».
            else if ((str(end.state) === 'pending' || str(end.state) === 'in-progress') && !toPerson(end)) {
              state = 'pending';
              // The « attend » line names the row with the work and its holder when the daughter gave it on in turn (a daughter only
              // handed on is named itself, as #66 shows it).
              if (delegated) waitsOn = { kind: 'row', qitemId: str(end.qitemId)!, title: titleOf(end), holder: str(end.destinationSession), state: str(end.state) };
            }
          }
        } else if (blockedOn) {
          waitsOn = { kind: 'external', text: externalText(blockedOn) };
        }
        // Each attached row at the end of its own handoffs: still open, or ended.
        const children: MissionChild[] = [];
        const closed: { at: string; title: string }[] = [];
        for (const { r, by } of found.values()) {
          const { chain: down, whole } = await forward(r);
          const end = down.at(-1)!;
          if (!whole) mine = true;
          if (isOpen(end)) {
            const s = await journal(end);
            if (!s) mine = true;
            children.push({ qitemId: str(end.qitemId)!, title: titleOf(r), holder: str(end.destinationSession) ?? '', state: str(end.state) as MissionRowState, since: sinceOf(end, s ?? []), by });
          } else if (whole) {
            closed.push({ at: str(end.tsUpdated) ?? '', title: titleOf(r) });
          }
        }
        children.sort((a, b) => a.since.localeCompare(b.since));
        closed.sort((a, b) => b.at.localeCompare(a.at));
        const last = notes.at(-1);
        if (mine) partial = true;
        missions.push({
          qitemId: curId, rootQitemId: rootId, rig: rigOf(str(cur.destinationSession) ?? ''), state,
          since: sinceOf(cur, steps.at(-1) ?? []), title: titleOf(cur), from: str(cur.sourceSession) ?? '', to: str(cur.destinationSession) ?? '',
          waitsOn, lastNote: last ? { at: last.at, by: last.by, text: oneLine(last.text) } : null,
          children, closed: { count: closed.length, titles: closed.slice(0, CLOSED_TITLES_MAX).map(c => c.title) },
          ...(mine ? { partial: true } : {})
        });
      }
      missions.sort((a, b) => b.since.localeCompare(a.since));
    }
    return { openrig: 'ok', operator, missions, exchanges: [], exchangesMore: false, ...(partial || q.partial() ? { partial: true } : {}) };
  };

  /** One read at a time, in the order asked: an older read never lands after a newer one. */
  let reading: Promise<unknown> = Promise.resolve();
  const list: MissionsService['list'] = () => {
    const next = reading.then(read, read);
    reading = next.catch(() => undefined);
    return next;
  };
  return { list };
}

/** How a walk back along `handedOffFrom` ended: `stop` the row asked for was met, `root` a row with no predecessor, `max` HANDOFF_MAX rows
 *  were read, `erased` a predecessor OpenRig no longer gives back. */
export type WalkEnd = 'stop' | 'root' | 'max' | 'erased';

/** One read's view of OpenRig's queue: lists, rows (each read once per read), journals (kept across reads while a row is unchanged)
 *  and the chain walks both « Missions » and the board use. `partial()`: a list could not be read, or filled its limit. */
export interface QueueReader {
  list(path: string, limit?: number, fullIsPartial?: boolean): Promise<Json[] | undefined>;
  row(id: string): Promise<Json | null>;
  keep(r: Json): void;
  /** A row this read or an earlier one already has; asks OpenRig nothing. */ peek(id: string): Json | undefined;
  /** Whether a row given as null could not be read, rather than being unknown to OpenRig (erased). */
  failed(id: string): boolean;
  journal(r: Json): Promise<Json[] | null>;
  /** A row followed down its handoffs: its chain, and whether its end was reached. */
  forward(r: Json): Promise<{ chain: Json[]; whole: boolean }>;
  /** A row followed back up `handedOffFrom` until `stop` holds for a row, or the root: the chain from its first row read, and why it ended. */
  walkBack(r: Json, stop?: (row: Json) => boolean): Promise<{ chain: Json[]; end: WalkEnd }>;
  partial(): boolean;
  /** Whether a list, a row or a journal could not be read, which the next good read mends; a chain too long or a row erased is not. */ missed(): boolean;
}

export function queueReader(o: { http: RigHttp; url: string; journals: Map<string, { updated: string; steps: Json[] }>; closed?: Map<string, Json>;
  /** Reads each journal anew, once: OpenRig does not move a row's update time for a note alone. */ fresh?: boolean }): QueueReader {
  const { http, url, journals } = o;
  const reread = new Set<string>();
  let partial = false, missed = false;
  const get = async (path: string): Promise<unknown> => {
    const r = await http('GET', `${url}${path}`);
    return r.status === 200 ? r.json : undefined;
  };
  /** A list, or undefined when it could not be read (partial); a list that fills `limit` may leave rows out (partial too). */
  const list = async (path: string, limit = LIST_LIMIT, fullIsPartial = true): Promise<Json[] | undefined> => {
    const j = await get(`${path}${path.includes('?') ? '&' : '?'}limit=${limit}`);
    if (!Array.isArray(j)) { partial = missed = true; return undefined; }
    if (fullIsPartial && j.length >= limit) partial = true;
    return rowsOf(j);
  };
  const rowCache = new Map<string, Json | null>();
  const unread = new Set<string>();
  /** A closed row (ended or handed on) no longer changes: the caller may keep it across reads in `closed`. */
  const settled = (r: Json): boolean => ENDS.has(str(r.state) ?? '') || str(r.state) === 'handed-off';
  const row = async (id: string): Promise<Json | null> => {
    if (rowCache.has(id)) return rowCache.get(id)!;
    const kept = o.closed?.get(id);
    if (kept) return kept;
    const got = await http('GET', `${url}/api/queue/${encodeURIComponent(id)}`);
    if (got.status !== 200 && got.status !== 404) { unread.add(id); missed = true; }
    const j = got.status === 200 ? obj(got.json) : {};
    const r = str(j.qitemId) === id ? j : null;
    rowCache.set(id, r);
    if (r && settled(r)) o.closed?.set(id, r);
    return r;
  };
  const keep = (r: Json) => { const id = str(r.qitemId); if (id) rowCache.set(id, r); };
  /** A row's journal, or null when it could not be read. */
  const journal = async (r: Json): Promise<Json[] | null> => {
    // A note alone does not move the row's update time, only its last meaningful change.
    const id = str(r.qitemId)!, updated = `${str(r.tsUpdated) ?? ''} ${JSON.stringify(obj(obj(r.waiting).lastMeaningfulChange).id) ?? ''}`.trim();
    const known = journals.get(id);
    if (known && known.updated === updated && (!o.fresh || reread.has(id))) return known.steps;
    const j = await get(`/api/queue/${encodeURIComponent(id)}/transitions`);
    // What was read before stays true: only what came since is missed.
    if (!Array.isArray(j)) { missed = true; return o.fresh && known ? known.steps : null; }
    const steps = rowsOf(j).sort((a, b) => (str(a.ts) ?? '').localeCompare(str(b.ts) ?? ''));
    journals.set(id, { updated, steps });
    reread.add(id);
    return steps;
  };
  const successor = async (id: string): Promise<Json | null | undefined> => {
    const l = await list(`/api/queue/list?handedOffFrom=${encodeURIComponent(id)}`, 5);
    if (!l) return undefined;
    l.forEach(keep);
    return l[0] ?? null;
  };
  const forward = async (r: Json): Promise<{ chain: Json[]; whole: boolean }> => {
    const chain = [r];
    for (let cur = r; handedOn(cur); ) {
      if (chain.length >= HANDOFF_MAX) return { chain, whole: false };
      const next = await successor(str(cur.qitemId)!);
      // Closed `done` « handed_off_to » someone with no new row (the result goes back to them): an end, whole.
      if (next === null && ENDS.has(str(cur.state) ?? '') && !str(cur.handedOffTo)) return { chain, whole: true };
      if (!next) return { chain, whole: false };
      chain.push(next); cur = next;
    }
    return { chain, whole: true };
  };
  const walkBack = async (r: Json, stop?: (row: Json) => boolean): Promise<{ chain: Json[]; end: WalkEnd }> => {
    const back = [r];
    for (let cur = r; ; ) {
      if (stop?.(cur)) return { chain: back.reverse(), end: 'stop' };
      const prev = str(cur.handedOffFrom);
      if (!prev) return { chain: back.reverse(), end: 'root' };
      if (back.length >= HANDOFF_MAX) return { chain: back.reverse(), end: 'max' };
      const p = await row(prev);
      if (!p) return { chain: back.reverse(), end: 'erased' };
      back.push(p); cur = p;
    }
  };
  return { list, row, keep, peek: id => rowCache.get(id) ?? o.closed?.get(id), failed: id => unread.has(id), journal, forward, walkBack, partial: () => partial, missed: () => missed };
}

/** Never followed into: a request to a person (the row waiting on it waits on a person), or the queue's own sweep. */
export const toPerson = (r: Json): boolean => isPerson(str(r.destinationSession) ?? '') || !!str(r.humanIntent) || isSweep(r);

/**
 * A row given on, followed down to the row that has its work now: its handoffs, then each delegation it made in turn (a row it waits on
 * that its holder created, or its holder's own follow-up), as the Missions board follows one. Stops at a row `stop` names, at a wait that
 * is no delegation or whose work ended (the row waiting on it still speaks), after CHAIN_MAX levels, and at a row already met (a loop).
 * `whole`: false when a row or a handoff could not be read. `delegated`: whether a delegation was followed (not only handoffs).
 */
export async function followDown(q: Pick<QueueReader, 'row' | 'forward'>, r: Json, stop: (row: Json) => boolean): Promise<{ end: Json; whole: boolean; delegated: boolean }> {
  const first = await q.forward(r);
  let end = first.chain.at(-1)!, whole = first.whole, delegated = false;
  const seen = new Set(first.chain.map(c => str(c.qitemId)!));
  for (let hops = 0; whole && str(end.state) === 'blocked' && hops < CHAIN_MAX; hops++) {
    const on = str(end.blockedOn);
    if (!onRow(on) || seen.has(on)) break;
    const b = await q.row(on);
    if (!b) { whole = false; break; }
    if (!delegates(end, b) || stop(b)) break;
    const { chain: down, whole: all } = await q.forward(b);
    const tail = down.at(-1)!;
    if (!OPEN.has(str(tail.state) ?? '') || stop(tail)) break;
    if (!all) whole = false;
    for (const c of down) seen.add(str(c.qitemId)!);
    end = tail; delegated = true;
  }
  return { end, whole, delegated };
}

/** `f` over `items`, PARALLEL at a time, results in order. */
export async function pool<T, R>(items: readonly T[], f: (t: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(PARALLEL, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await f(items[k]!); }
  }));
  return out;
}
