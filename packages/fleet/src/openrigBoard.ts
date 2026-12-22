import { useCallback, useEffect, useRef, useState } from 'react';
import {
  parseBoardCards, type BoardCard, type OpenRigBoardChanged, type OpenRigCardDetail, type OpenRigGateSetupDone, type OpenRigNote, type OpenRigNoted,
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
/** One card's thread, proofs and history, asked when `id` is set (opening a card: the daemon counts its updates seen from then). */
export function useCardDetail(client: DaemonClient, machine: string, id: string | null): { loading: boolean; detail?: CardDetail } {
  const [got, setGot] = useState<{ key: string; detail: CardDetail } | null>(null);
  const key = id === null ? null : `${machine}\u0000${id}`;
  const asked = useRef<string | null>(null);
  useEffect(() => {
    if (id === null) return;
    const requestId = `openrig-card-${++next}`;
    asked.current = requestId;
    const k = `${machine}\u0000${id}`;
    const off = client.onMessage(m => {
      if (m.type !== 'openrig.cardDetail' || m.requestId !== asked.current) return;
      const { type: _t, requestId: _r, machineId: _m, ...detail } = m;
      setGot({ key: k, detail });
    });
    client.send({ type: 'openrig.card', requestId, machineId: machine, id });
    return off;
  }, [client, machine, id]);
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
/** A step of the gate's setup on `machine`: `connect`, then `restart`. */
export const setupGate = (client: DaemonClient, machine: string, step: 'connect' | 'restart'): Promise<OpenRigGateSetupDone> =>
  ask<OpenRigGateSetupDone>(client, 'openrig.gate.setupDone', requestId => ({ type: 'openrig.gate.setup', requestId, machineId: machine, step }), 'openrig-gate');
