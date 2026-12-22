import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { DaemonClient } from '@ledge/fleet';
import { askSeat } from '@ledge/fleet/openrigSeat';
import { useI18n } from '../../../i18n/lang';
import { saidOf, type Said, type SeatResult } from './said';
import type { Scene } from './mapModel';
import type { TopoSeat } from './seat';

/** « Redémarrer ce siège » (design §5: the mockup could stop one agent of a team and had no way back). The map holds it rather than the
 *  seat's panel: OpenRig takes a while, the agent already runs on the next map, and the person may have opened another panel. */
export interface Restarts {
  go(seat: TopoSeat): void;
  /** What runs, what came of it, and whether it can be asked. */ of(seat: TopoSeat): { running: boolean; said: (Said & { ok: boolean }) | null; offered: boolean };
  /** The panel of the seat of this `id` is open, until the function returned is called: what it has said is not said again. */ watch(seat: string): () => void;
  /** Something else was done to that seat. */ forget(seat: string): void;
}

interface Held { running: boolean; answer?: SeatResult; /** When it came. */ at?: number; /** A map said since that the agent runs. */ ran?: boolean }
/** A result that nobody saw is old news after this. */
const UNSEEN_MS = 10 * 60_000;
const keyOf = (machine: string, seat: string): string => JSON.stringify([machine, seat]);

export function useRestarts(client: DaemonClient, machine: string, label: string, scene: Scene | null, onDone: () => void): Restarts {
  const { t } = useI18n();
  const [held, setHeld] = useState<ReadonlyMap<string, Held>>(new Map());
  const done = useRef(onDone), here = useRef(true), now = useRef(held);
  done.current = onDone;
  now.current = held;
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  const put = useCallback((key: string, v: Held | null) => setHeld(h => { const next = new Map(h); if (v) next.set(key, v); else next.delete(key); return next; }), []);
  // Off again after it ran, its restart is to be offered again.
  useLayoutEffect(() => {
    for (const [key, h] of held) {
      const [on, seat] = JSON.parse(key) as [string, string], act = scene?.seats.get(seat)?.act;
      if (on !== machine || !h.answer || h.answer.stopped === true || act === undefined || act === 'unknown') continue;
      if (act !== 'off') { if (!h.ran) put(key, { ...h, ran: true }); } else if (h.ran) put(key, null);
    }
  }, [held, scene, machine, put]);
  const go = (seat: TopoSeat) => {
    const key = keyOf(machine, seat.id ?? seat.seat);
    if (now.current.get(key)?.running) return;
    put(key, { running: true });
    void askSeat(client, machine, seat.seat, { kind: 'launch' }).then(answer => {
      if (!here.current) return;
      put(key, { running: false, answer, at: Date.now() });
      done.current();
    });
  };
  const of: Restarts['of'] = seat => {
    const h = held.get(keyOf(machine, seat.id ?? seat.seat));
    const said = h?.answer ? saidOf(t.ide.openrigPage, { name: seat.name, label, held: seat.held.length, down: true }, { kind: 'launch' }, h.answer) : null;
    // Perhaps started: not offered a second time before the panel is opened again.
    return { running: h?.running === true, said: said && { ...said, ok: h!.answer!.ok }, offered: !said?.fresh && (!said?.over || said.restart) };
  };
  const forget = useCallback((seat: string) => { const key = keyOf(machine, seat); if (now.current.get(key)?.answer) put(key, null); }, [machine, put]);
  const watch = useCallback((seat: string) => {
    const { at } = now.current.get(keyOf(machine, seat)) ?? {};
    if (at !== undefined && Date.now() - at > UNSEEN_MS) forget(seat);
    return () => forget(seat);
  }, [machine, forget]);
  return { go, of, watch, forget };
}
