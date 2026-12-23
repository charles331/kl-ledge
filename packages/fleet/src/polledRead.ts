import { useCallback, useEffect, useRef, useState } from 'react';
import type { ClientMessage, ServerMessage } from '@ledge/protocol';
import type { DaemonClient } from './client';

/** One of a machine's readings that a screen asks for again and again (its infrastructure, its map): how it is asked and read. */
export interface PolledRead<T, E extends string> {
  /** Starts its request ids. */ name: string;
  ask(requestId: string, machineId: string): ClientMessage;
  /** The answer a message is, or null for any other. */ answer(m: ServerMessage): { requestId: string; machineId?: string; value?: T; error?: string } | null;
  /** When the machine read it (ms). */ at(value: T): number;
  /** The errors its daemon tells apart, besides `offline` and `outdated`; any other is `failed`. */ errors?: readonly E[];
}
export type PolledError<E extends string> = E | 'offline' | 'outdated' | 'failed';

let next = 0;

/** A view skips its turn when another one's answer came less than this ago. */
const recent = (pollMs: number): number => pollMs / 2;
/** The longest a view that asks every `pollMs` normally goes from an answer to its next ask: it skips one turn, then waits for the next. */
export const longestGap = (pollMs: number): number => recent(pollMs) + pollMs;

/** The machine can answer: through a fleet, its own connection is ready; otherwise the client's is open. */
export function up(client: DaemonClient, machine: string): boolean {
  if (client.status() !== 'open') return false;
  return client.fleet ? client.fleet.machines().find(x => x.id === machine)?.ready === true : true;
}

/** The hook of one reading: asked when shown, every `pollMs`, on `reload` and when the machine comes back (`machine` null:
 *  nothing is asked). The last reading stays, the error beside it, while the machine is offline, its Ledge too old (`outdated`)
 *  or the read `failed`. Two views of one machine (the menu's dot, the screen) take each other's answers, and a view does not ask
 *  when another one's answer has just come. */
export function polledRead<T, E extends string = never>(o: PolledRead<T, E>):
  (client: DaemonClient, machine: string | null, pollMs: number) => { value: T | null; error?: PolledError<E>; reload(): void } {
  /** The last reading of each machine, kept while the client lives: a screen left and shown again still has it, offline or not. */
  const readings = new WeakMap<DaemonClient, Map<string, { value: T; /** The last ask made, by any view, when it came. */ came: number }>>();
  const readingOf = (client: DaemonClient, machine: string | null): T | null =>
    machine === null ? null : readings.get(client)?.get(machine)?.value ?? null;
  function keep(client: DaemonClient, machine: string, value: T): void {
    const mine = readings.get(client) ?? new Map<string, { value: T; came: number }>();
    readings.set(client, mine.set(machine, { value, came: next }));
  }
  /** Whether an answer was read before the reading kept for its machine: a view cannot tell another view's superseded answers by their
   *  id. Both dates come from that machine's own clock. The clock may go back, and every later reading would then look older, so the date
   *  only judges an ask made before the kept reading came: one made since can only bring a newer reading, whatever its date. */
  function isLate(client: DaemonClient, machine: string, requestId: string, value: T): boolean {
    const kept = readings.get(client)?.get(machine);
    if (!kept || Number(requestId.slice(requestId.lastIndexOf('-') + 1)) > kept.came) return false;
    return o.at(value) < o.at(kept.value);
  }
  const told: readonly string[] = ['offline', 'outdated', ...(o.errors ?? [])];

  return function usePolledRead(client, machine, pollMs) {
    type Got = { machine: string | null; value: T | null; error?: PolledError<E> };
    const [got, setGot] = useState<Got>(() => ({ machine, value: readingOf(client, machine) }));
    const [view] = useState(() => `${o.name}-${++next}-`);
    const asked = useRef<string | null>(null);

    const reload = useCallback(() => {
      if (machine === null) return;
      const requestId = `${view}${++next}`;
      asked.current = requestId;
      client.send(o.ask(requestId, machine));
    }, [client, machine, view]);

    useEffect(() => {
      let elsewhere = -Infinity;
      setGot({ machine, value: readingOf(client, machine) });
      if (machine === null) return;
      const off = client.onMessage(m => {
        const a = o.answer(m);
        if (!a) return;
        const { value } = a;
        const late = value !== undefined && isLate(client, machine, a.requestId, value);
        if (a.requestId !== asked.current) {
          // An answer this view no longer waits for, or another machine's.
          if (a.requestId.startsWith(view) || (a.machineId ?? 'local') !== machine) return;
          if (!late) elsewhere = Date.now();
        }
        if (late) return;
        const error: PolledError<E> | undefined = a.error !== undefined && told.includes(a.error) ? a.error as PolledError<E>
          : a.error !== undefined || value === undefined ? 'failed' : undefined;
        if (value !== undefined) keep(client, machine, value);
        setGot(g => ({ machine, value: value ?? g.value, ...(error ? { error } : {}) }));
      });
      const offline = () => setGot(g => ({ ...g, error: 'offline' }));
      let was = up(client, machine);
      const check = () => {
        const now = up(client, machine);
        if (now === was) return;
        was = now;
        if (now) reload(); else offline();
      };
      const offStatus = client.onStatus(check);
      const offFleet = client.fleet?.subscribe(check);
      reload();
      if (!was) offline();
      const timer = setInterval(() => { if (Date.now() - elsewhere >= recent(pollMs)) reload(); }, pollMs);
      return () => { off(); offStatus(); offFleet?.(); clearInterval(timer); };
    }, [client, machine, view, pollMs, reload]);

    // Until the effect has followed a machine switch, only that machine's own kept reading is shown.
    const mine: Omit<Got, 'machine'> = got.machine === machine ? got : { value: readingOf(client, machine) };
    return { value: mine.value, ...(mine.error ? { error: mine.error } : {}), reload };
  };
}
