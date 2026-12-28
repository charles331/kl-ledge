import { useCallback, useEffect, useRef, useState } from 'react';
import {
  parseBoardCards, type BoardCard, type OpenRigArchiveAfterSet, type OpenRigArchived, type OpenRigAttach, type OpenRigAttached, type OpenRigBoardChanged, type OpenRigCardDetail, type OpenRigGateSetupDone, type OpenRigPersonClassSet, type OpenRigNote, type OpenRigNoted,
  type OpenRigRequest, type OpenRigRequested, type OpenRigUnblock, type OpenRigUnblocked
} from '@ledge/protocol';
import type { DaemonClient } from './client';

/** The Missions board as a front reads it (#162): the daemon's read, with the cards this reader understands. */
export type BoardView = Omit<OpenRigBoardChanged, 'type' | 'requestId' | 'machineId' | 'error' | 'cards'> & { cards: BoardCard[] };
export interface OpenRigBoardState {
  /** The last board read; absent before the first. */
  read?: BoardView;
  /** Why the machine gave no fresh board: `outdated` (its daemon predates #162), `offline`, or the daemon's own word. */
  error?: string;
  /** What is shown is not fresh: the daemon lacks the board, the machine is offline, or OpenRig could not be read. */
  stale: boolean;
}

let next = 0;
/** How long a card's detail is waited for: longer than the daemon's own budget for reading it from OpenRig. */
export const CARD_DETAIL_MS = 30_000;

/** The machine can answer: through a fleet, its own connection is ready; otherwise the client's is open. */
function up(client: DaemonClient, machine: string): boolean {
  if (client.status() !== 'open') return false;
  const m = client.fleet?.machines().find(x => x.id === machine);
  return client.fleet ? m?.ready === true : true;
}

/** One machine's Missions board: asked when shown and whenever the machine comes back, taken whole from every push. A read that
 *  cannot be fresh (an older daemon, OpenRig unreachable, the machine offline) keeps the last board, marked stale. */
export function useOpenRigBoard(client: DaemonClient, machine: string): OpenRigBoardState {
  const [state, setState] = useState<{ machine: string; read?: BoardView; error?: string }>({ machine });
  const [open, setOpen] = useState(() => up(client, machine));
  const asked = useRef<string | null>(null);

  const ask = useCallback(() => {
    const requestId = `openrig-board-${++next}`;
    asked.current = requestId;
    client.send({ type: 'openrig.board', requestId, machineId: machine });
  }, [client, machine]);

  useEffect(() => {
    setState({ machine });
    return client.onMessage(m => {
      if (m.type !== 'openrig.boardChanged' || (m.machineId ?? 'local') !== machine) return;
      if (m.requestId !== undefined && m.requestId !== asked.current) return;
      const { type: _t, requestId: _r, machineId: _m, error, cards, ...rest } = m;
      // The daemon could not read OpenRig (unreachable, or stopped by its owner), or the fleet answered for a daemon that cannot:
      // the last board stays, « hors ligne », rather than an empty grid.
      if (error === 'outdated' || error === 'offline' || m.openrig === 'unreachable' || m.openrig === 'stopped') {
        setState(s => ({ machine, ...(s.machine === machine && s.read ? { read: s.read } : {}), error: error ?? m.openrig }));
        return;
      }
      // Another error (`partial` reads say `partial`, not `error`) is the daemon's word on a board it did read: shown, not stale.
      setState({ machine, read: { ...rest, cards: parseBoardCards(cards) } });
    });
  }, [client, machine]);

  useEffect(() => {
    ask();
    let was = up(client, machine);
    setOpen(was);
    const check = () => {
      const now = up(client, machine);
      if (now !== was) { was = now; setOpen(now); if (now) ask(); }
    };
    const offStatus = client.onStatus(check);
    const offFleet = client.fleet?.subscribe(check);
    return () => { offStatus(); offFleet?.(); };
  }, [client, machine, ask]);

  const mine: { read?: BoardView; error?: string } = state.machine === machine ? state : {};
  return { ...(mine.read ? { read: mine.read } : {}), ...(mine.error ? { error: mine.error } : {}), stale: mine.error !== undefined || (mine.read !== undefined && !open) };
}

export type CardDetail = Omit<OpenRigCardDetail, 'type' | 'requestId' | 'machineId'>;
/** One card's detail, asked when `id` is set (opening a card: the daemon counts its updates seen from then) and again each time `rev`
 *  changes. What was read stays meanwhile, and when that new read fails: only its error is then added. An answer is taken unless a later
 *  question was already answered. */
export function useCardDetail(client: DaemonClient, machine: string, id: string | null, rev = 0): { loading: boolean; detail?: CardDetail } {
  const [got, setGot] = useState<{ key: string; order: number; detail: CardDetail } | null>(null);
  const key = id === null ? null : `${machine}\u0000${id}`;
  /** What was asked of the card shown, each with its place in the order asked. */
  const asked = useRef(new Map<string, number>());
  /** The questions not answered yet, each with the timer that gives up on it. */
  const waiting = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const take = useCallback((key: string, order: number, detail: CardDetail) => setGot(was => {
    const had = was?.key === key ? was : null;
    if (had && had.order > order) return had;
    // `partial` comes with what could be read; any other error comes with nothing.
    return { key, order, detail: had && detail.error && detail.error !== 'partial' ? { ...had.detail, error: detail.error } : detail };
  }), []);
  useEffect(() => {
    if (key === null) return;
    asked.current = new Map();
    const off = client.onMessage(m => {
      if (m.type !== 'openrig.cardDetail') return;
      const order = asked.current.get(m.requestId);
      if (order === undefined) return;
      clearTimeout(waiting.current.get(m.requestId));
      waiting.current.delete(m.requestId);
      const { type: _t, requestId: _r, machineId: _m, ...detail } = m;
      take(key, order, detail);
    });
    return () => { off(); waiting.current.forEach(clearTimeout); waiting.current.clear(); };
  }, [client, key, take]);
  useEffect(() => {
    if (id === null || key === null) return;
    const order = ++next, requestId = `openrig-card-${order}`;
    asked.current.set(requestId, order);
    // A daemon that never answers (a read of OpenRig that does not end, an error it cannot tie to this question) would leave the panel
    // on « Chargement… »: past CARD_DETAIL_MS, OpenRig did not answer. An answer that comes later is still taken.
    waiting.current.set(requestId, setTimeout(() => {
      waiting.current.delete(requestId);
      take(key, order, { id, thread: [], proofs: [], history: [], error: 'unreachable' });
    }, CARD_DETAIL_MS));
    client.send({ type: 'openrig.card', requestId, machineId: machine, id });
  }, [client, machine, id, key, rev, take]);
  if (key === null) return { loading: false };
  return got?.key === key ? { loading: false, detail: got.detail } : { loading: true };
}

/** Sends one message to `machine` and resolves with its own answer (the fleet answers `offline`, `outdated` or `uncertain` itself). */
function ask<T extends { type: string; requestId: string }>(client: DaemonClient, type: T['type'], send: (requestId: string) => Parameters<DaemonClient['send']>[0], prefix: string): Promise<T> {
  const requestId = `${prefix}-${++next}`;
  return new Promise(resolve => {
    const off = client.onMessage(m => {
      if (m.type !== type || (m as { requestId?: string }).requestId !== requestId) return;
      off(); resolve(m as unknown as T);
    });
    client.send(send(requestId));
  });
}

type Fields<T> = Omit<T, 'type' | 'requestId' | 'machineId'>;
/** A new request of the person (to the coordinator, a mission or a seat); `id` is the front's, the same for a retry. */
export const sendRequest = (client: DaemonClient, machine: string, r: Fields<OpenRigRequest>): Promise<OpenRigRequested> =>
  ask<OpenRigRequested>(client, 'openrig.requested', requestId => ({ type: 'openrig.request', requestId, machineId: machine, ...r }), 'openrig-request');
/** An unblock gesture on a card (wake, reassign with `to`, resume, cancel). */
export const sendUnblock = (client: DaemonClient, machine: string, u: Fields<OpenRigUnblock>): Promise<OpenRigUnblocked> =>
  ask<OpenRigUnblocked>(client, 'openrig.unblocked', requestId => ({ type: 'openrig.unblock', requestId, machineId: machine, ...u }), 'openrig-unblock');
/** A note on a card: comment, say now, relaunch. */
export const sendNote = (client: DaemonClient, machine: string, n: Fields<OpenRigNote>): Promise<OpenRigNoted> =>
  ask<OpenRigNoted>(client, 'openrig.noted', requestId => ({ type: 'openrig.note', requestId, machineId: machine, ...n }), 'openrig-note');
/** Files a task without a mission under one (`null`: a new one). Through a fleet, a daemon without `openrigTasks` answers `outdated`. */
export const sendAttach = (client: DaemonClient, machine: string, a: Fields<OpenRigAttach>): Promise<OpenRigAttached> =>
  ask<OpenRigAttached>(client, 'openrig.attached', requestId => ({ type: 'openrig.attach', requestId, machineId: machine, ...a }), 'openrig-attach');
/** A step of the gate's setup on `machine`: `connect`, then `restart`. */
export const setupGate = (client: DaemonClient, machine: string, step: 'connect' | 'restart'): Promise<OpenRigGateSetupDone> =>
  ask<OpenRigGateSetupDone>(client, 'openrig.gate.setupDone', requestId => ({ type: 'openrig.gate.setup', requestId, machineId: machine, step }), 'openrig-gate');
/** 8B: moves the machine's default person to delivery class B (« Recevoir tout de suite »). */
export const setPersonClassB = (client: DaemonClient, machine: string, person: string): Promise<OpenRigPersonClassSet> =>
  ask<OpenRigPersonClassSet>(client, 'openrig.personClassSet', requestId => ({ type: 'openrig.personClass', requestId, machineId: machine, person, deliveryClass: 'B' }), 'openrig-class');

/** The machine's « Livré » delay, one of `ARCHIVE_AFTER_MS`; on success its daemon pushes the board again, cut at the new delay. */
export const setArchiveAfter = (client: DaemonClient, machine: string, ms: number): Promise<OpenRigArchiveAfterSet> =>
  ask<OpenRigArchiveAfterSet>(client, 'openrig.archiveAfterSet', requestId => ({ type: 'openrig.archiveAfter', requestId, machineId: machine, ms }), 'openrig-archive-after');

export interface OpenRigArchiveState {
  /** The pages read so far, newest first. */ cards: BoardCard[];
  /** The missions these cards name. */ missions: { id: string; title: string }[];
  /** How many tasks left « Livré » in all; with `partial`, at least that many. Absent before the first page. */ total?: number;
  /** More pages to read (« Plus anciennes »). */ hasMore: boolean;
  /** The card that shows the row asked with `showing`, when one does and the daemon says it. */ shows?: string;
  /** A page is being read. */ loading: boolean;
  partial: boolean;
  /** Why the last page did not come: `outdated` (a daemon without the archive), `offline`, or the daemon's word. */ error?: string;
  /** Reads the next page, if there is one and none is being read. */ more: () => void;
  /** Reads the archive again from its newest page. */ reload: () => void;
}

/** One machine's archive: read from its newest page while `active` (the archive is open), the next page on `more()`. `showing`: a row whose
 *  card the first page's answer is to name too. */
export function useOpenRigArchive(client: DaemonClient, machine: string, active: boolean, showing?: string): OpenRigArchiveState {
  type Got = { key: string; cards: BoardCard[]; missions: { id: string; title: string }[]; total?: number; next?: string; shows?: string; partial: boolean; error?: string };
  const [got, setGot] = useState<Got | null>(null);
  const [loading, setLoading] = useState(false);
  const [round, setRound] = useState(0);
  const asked = useRef<string | null>(null);
  const wanted = useRef(showing);
  wanted.current = showing;
  const key = `${machine}\u0000${round}`;

  const page = useCallback((before: string | undefined, k: string) => {
    const requestId = `openrig-archive-${++next}`;
    asked.current = requestId;
    setLoading(true);
    const off = client.onMessage(m => {
      if (m.type !== 'openrig.archived' || m.requestId !== requestId) return;
      off();
      if (asked.current !== requestId) return;
      asked.current = null;
      setLoading(false);
      const a = m as OpenRigArchived;
      setGot(g => {
        const base = before && g?.key === k ? g : { key: k, cards: [], missions: [], partial: false };
        if (a.error) return { ...base, error: a.error };
        const seen = new Set(base.cards.map(c => c.id));
        const missions = new Map([...base.missions, ...(a.missions ?? [])].map(x => [x.id, x]));
        const { error: _e, ...kept } = base;
        return { ...kept, key: k, cards: [...base.cards, ...parseBoardCards(a.cards).filter(c => !seen.has(c.id))], missions: [...missions.values()],
          ...(a.total !== undefined ? { total: a.total } : {}), ...(a.next ? { next: a.next } : { next: undefined }), ...(a.shows ? { shows: a.shows } : {}), partial: base.partial || a.partial === true };
      });
    });
    client.send({ type: 'openrig.archive', requestId, machineId: machine, ...(before ? { before } : wanted.current !== undefined ? { showing: wanted.current } : {}) });
  }, [client, machine]);

  useEffect(() => {
    if (!active) { asked.current = null; setLoading(false); return; }
    page(undefined, key);
    return () => { asked.current = null; };
  }, [active, key, page]);

  const mine = got?.key === key ? got : null;
  const more = useCallback(() => { if (mine?.next && asked.current === null) page(mine.next, key); }, [mine?.next, key, page]);
  const reload = useCallback(() => setRound(r => r + 1), []);
  return {
    cards: mine?.cards ?? [], missions: mine?.missions ?? [], ...(mine?.total !== undefined ? { total: mine.total } : {}),
    ...(mine?.shows ? { shows: mine.shows } : {}), hasMore: !!mine?.next, loading: active && loading, partial: mine?.partial ?? false, ...(mine?.error ? { error: mine.error } : {}), more, reload
  };
}
