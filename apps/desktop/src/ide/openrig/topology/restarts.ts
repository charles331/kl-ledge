import { useCallback, useEffect, useRef, useState } from 'react';
import type { DaemonClient } from '@ledge/fleet';
import { askSeat } from '@ledge/fleet/openrigSeat';
import { useI18n } from '../../../i18n/lang';
import { saidOf, type Said, type SeatResult } from './said';
import type { TopoSeat } from './seat';

/** « Redémarrer ce siège » (design §5: the mockup could stop one agent of a team and had no way back). The map holds it rather than the
 *  seat's panel: OpenRig takes a while, the agent already runs on the next map, and the person may have opened another panel. */
export interface Restarts {
  go(seat: TopoSeat): void;
  /** What runs, what came of it, and whether it can be asked. */ of(seat: TopoSeat): { running: boolean; said: (Said & { ok: boolean }) | null; offered: boolean };
  /** The panel closes: what it has said is not said again. */ seen(seat: string): void;
}

interface Held { running: boolean; answer?: SeatResult }
const keyOf = (machine: string, seat: string): string => JSON.stringify([machine, seat]);

export function useRestarts(client: DaemonClient, machine: string, label: string, onDone: () => void): Restarts {
  const { t } = useI18n();
  const [held, setHeld] = useState<ReadonlyMap<string, Held>>(new Map());
  const done = useRef(onDone), here = useRef(true), now = useRef(held);
  done.current = onDone;
  now.current = held;
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  const put = useCallback((key: string, v: Held | null) => setHeld(h => { const next = new Map(h); if (v) next.set(key, v); else next.delete(key); return next; }), []);
  const go = (seat: TopoSeat) => {
    const key = keyOf(machine, seat.seat);
    if (now.current.get(key)?.running) return;
    put(key, { running: true });
    void askSeat(client, machine, seat.seat, { kind: 'launch' }).then(answer => {
      if (!here.current) return;
      put(key, { running: false, answer });
      done.current();
    });
  };
  const of: Restarts['of'] = seat => {
    const h = held.get(keyOf(machine, seat.seat));
    const said = h?.answer ? saidOf(t.ide.openrigPage, { name: seat.name, label, held: seat.held.length, down: true }, { kind: 'launch' }, h.answer) : null;
    // Perhaps started: not offered a second time before the panel is opened again.
    return { running: h?.running === true, said: said && { ...said, ok: h!.answer!.ok }, offered: !said?.over || said.restart };
  };
  const seen = useCallback((seat: string) => { const key = keyOf(machine, seat); if (now.current.get(key)?.answer) put(key, null); }, [machine, put]);
  return { go, of, seen };
}
