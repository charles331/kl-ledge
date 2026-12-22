import { useCallback, useEffect, useRef, useState } from 'react';
import type { OpenRigInfra, OpenRigLogText } from '@ledge/protocol';
import type { DaemonClient } from './client';

/** How long the log is waited for before the read is told `timeout`. */
export const OPENRIG_LOG_WAIT_MS = 15_000;

let next = 0;

type InfraError = 'offline' | 'outdated' | 'failed';
/** The last reading of each machine, kept while the client lives: a screen left and shown again still has it, offline or not. */
const readings = new WeakMap<DaemonClient, Map<string, { infra: OpenRigInfra; /** The last ask made, by any view, when it came. */ came: number }>>();
const readingOf = (client: DaemonClient, machine: string | null): OpenRigInfra | null =>
  machine === null ? null : readings.get(client)?.get(machine)?.infra ?? null;
function keep(client: DaemonClient, machine: string, infra: OpenRigInfra): void {
  const mine = readings.get(client) ?? new Map<string, { infra: OpenRigInfra; came: number }>();
  readings.set(client, mine.set(machine, { infra, came: next }));
}
/** Whether an answer was read before the reading kept for its machine: a view cannot tell another view's superseded answers by their
 *  id. Both `at` come from that machine's own clock. The clock may go back, and every later reading would then look older, so `at`
 *  only judges an ask made before the kept reading came: one made since can only bring a newer reading, whatever its date. */
function isLate(client: DaemonClient, machine: string, requestId: string, infra: OpenRigInfra): boolean {
  const kept = readings.get(client)?.get(machine);
  if (!kept || Number(requestId.slice(requestId.lastIndexOf('-') + 1)) > kept.came) return false;
  return Date.parse(infra.at) < Date.parse(kept.infra.at);
}

/** A view skips its turn when another one's answer came less than this ago. */
const recent = (pollMs: number): number => pollMs / 2;
/** The longest a view that asks every `pollMs` normally goes from an answer to its next ask: it skips one turn, then waits for the next. */
export const longestGap = (pollMs: number): number => recent(pollMs) + pollMs;

/** The machine can answer: through a fleet, its own connection is ready; otherwise the client's is open. */
export function up(client: DaemonClient, machine: string): boolean {
  if (client.status() !== 'open') return false;
  return client.fleet ? client.fleet.machines().find(x => x.id === machine)?.ready === true : true;
}

/** One machine's infrastructure: asked when shown, every `pollMs`, on `reload` and when the machine comes back (`machine` null:
 *  nothing is asked). The last reading stays, the error beside it, while the machine is offline, its Ledge too old (`outdated`)
 *  or the read `failed`. Two views of one machine (the menu's dot, the screen) take each other's answers, and a view does not ask
 *  when another one's answer has just come. */
export function useOpenRigInfra(client: DaemonClient, machine: string | null, pollMs: number):
  { infra: OpenRigInfra | null; error?: InfraError; reload(): void } {
  type Got = { machine: string | null; infra: OpenRigInfra | null; error?: InfraError };
  const [got, setGot] = useState<Got>(() => ({ machine, infra: readingOf(client, machine) }));
  const [view] = useState(() => `openrig-infra-${++next}-`);
  const asked = useRef<string | null>(null);

  const reload = useCallback(() => {
    if (machine === null) return;
    const requestId = `${view}${++next}`;
    asked.current = requestId;
    client.send({ type: 'openrig.infra', requestId, machineId: machine });
  }, [client, machine, view]);

  useEffect(() => {
    let elsewhere = -Infinity;
    setGot({ machine, infra: readingOf(client, machine) });
    if (machine === null) return;
    const off = client.onMessage(m => {
      if (m.type !== 'openrig.infraState') return;
      const late = m.infra !== undefined && isLate(client, machine, m.requestId, m.infra);
      if (m.requestId !== asked.current) {
        // An answer this view no longer waits for, or another machine's.
        if (m.requestId.startsWith(view) || (m.machineId ?? 'local') !== machine) return;
        if (!late) elsewhere = Date.now();
      }
      if (late) return;
      const error: InfraError | undefined = m.error === 'offline' || m.error === 'outdated' ? m.error
        : m.error !== undefined || !m.infra ? 'failed' : undefined;
      if (m.infra) keep(client, machine, m.infra);
      setGot(g => ({ machine, infra: m.infra ?? g.infra, ...(error ? { error } : {}) }));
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
  const mine: Omit<Got, 'machine'> = got.machine === machine ? got : { infra: readingOf(client, machine) };
  return { infra: mine.infra, ...(mine.error ? { error: mine.error } : {}), reload };
}

/** The end of the machine's OpenRig log, once. Always settles: with the daemon's (or the fleet's) answer, `offline` when the
 *  connection is not open or drops, `timeout` after `waitMs`. */
export function readOpenRigLog(client: DaemonClient, machine: string, waitMs = OPENRIG_LOG_WAIT_MS): Promise<OpenRigLogText> {
  const requestId = `openrig-log-${++next}`;
  const failed = (error: 'offline' | 'timeout'): OpenRigLogText => ({ type: 'openrig.logText', requestId, machineId: machine, error });
  if (client.status() !== 'open') return Promise.resolve(failed('offline'));
  return new Promise(resolve => {
    const end = (m: OpenRigLogText) => { clearTimeout(timer); off(); offStatus(); resolve(m); };
    const timer = setTimeout(() => end(failed('timeout')), waitMs);
    const off = client.onMessage(m => { if (m.type === 'openrig.logText' && m.requestId === requestId) end(m); });
    const offStatus = client.onStatus(s => { if (s !== 'open') end(failed('offline')); });
    client.send({ type: 'openrig.log', requestId, machineId: machine });
  });
}
