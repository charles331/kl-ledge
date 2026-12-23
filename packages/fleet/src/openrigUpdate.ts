import { useCallback, useEffect, useRef, useState } from 'react';
import { openRigUpdateActs, type OpenRigUpdateAsk, type OpenRigUpdateState, type OpenRigUpdateView } from '@ledge/protocol';
import type { DaemonClient } from './client';
import { up } from './openrigInfra';

/** How long an answer is waited for before it is told `timeout`: the check asks npm's registry (45 s at most), a backup copies OpenRig's whole database. */
export const openRigUpdateWait = (ask: OpenRigUpdateAsk): number =>
  ask.kind === 'backup' ? 15 * 60_000 : ask.kind === 'check' ? 90_000 : ask.kind === 'start' || ask.kind === 'retryStart' || ask.kind === 'comeBack' ? 60_000 : 30_000;

let next = 0;

type UpdateError = 'offline' | 'outdated' | 'timeout' | 'failed';
/** The last view of each machine, kept while the client lives: a screen left and shown again still has it, offline or not. */
const views = new WeakMap<DaemonClient, Map<string, OpenRigUpdateView>>();
const viewOf = (client: DaemonClient, machine: string | null): OpenRigUpdateView | null => (machine === null ? null : views.get(client)?.get(machine) ?? null);
function keep(client: DaemonClient, machine: string, view: OpenRigUpdateView): void {
  views.set(client, (views.get(client) ?? new Map<string, OpenRigUpdateView>()).set(machine, view));
}

/** One ask to one machine. Always settles: with its answer, or an `error`: `offline` (nothing left), `outdated`, `timeout`, `failed`, or
 *  `uncertain` for an action whose machine dropped before it answered: it may have been done, the next view tells. */
function askUpdate(client: DaemonClient, machine: string | null, requestId: string, ask: OpenRigUpdateAsk): Promise<OpenRigUpdateState> {
  const failed = (error: string): OpenRigUpdateState => ({ type: 'openrig.updateState', requestId, ...(machine !== null ? { machineId: machine } : {}), error });
  if (machine === null || client.status() !== 'open') return Promise.resolve(failed('offline'));
  return new Promise(resolve => {
    const end = (m: OpenRigUpdateState) => { clearTimeout(timer); off(); offStatus(); resolve(m); };
    const timer = setTimeout(() => end(failed('timeout')), openRigUpdateWait(ask));
    const off = client.onMessage(m => { if (m.type === 'openrig.updateState' && m.requestId === requestId) end(m); });
    const offStatus = client.onStatus(s => { if (s !== 'open') end(failed(openRigUpdateActs(ask) ? 'uncertain' : 'offline')); });
    client.send({ type: 'openrig.update', requestId, machineId: machine, ask });
  });
}

/** One machine's OpenRig update and backups: read when shown and when the machine comes back, then as the daemon tells each change
 *  (`machine` null: nothing is asked). The last view stays, the error beside it, while the machine cannot give another. What comes last
 *  from the machine is the newest, whoever asked: the daemon never sends a view older than a change it told. */
export function useOpenRigUpdate(client: DaemonClient, machine: string | null):
  { view: OpenRigUpdateView | null; error?: UpdateError; ask(a: OpenRigUpdateAsk): Promise<OpenRigUpdateState> } {
  type Got = { machine: string | null; view: OpenRigUpdateView | null; error?: UpdateError };
  const [got, setGot] = useState<Got>(() => ({ machine, view: viewOf(client, machine) }));
  /** The last read, until a view comes: only its failure is the screen's. */
  const reading = useRef<string | null>(null);

  const ask = useCallback((a: OpenRigUpdateAsk) => askUpdate(client, machine, `openrig-update-${++next}`, a), [client, machine]);

  useEffect(() => {
    setGot({ machine, view: viewOf(client, machine) });
    reading.current = null;
    if (machine === null) return;
    let shown = true;
    const say = (error: UpdateError) => setGot(g => ({ ...g, error }));
    const off = client.onMessage(m => {
      if ((m.type !== 'openrig.updateState' && m.type !== 'openrig.updateChanged') || (m.machineId ?? 'local') !== machine) return;
      if (m.view) {
        reading.current = null;
        keep(client, machine, m.view);
        setGot({ machine, view: m.view });
      } else if (m.type === 'openrig.updateState' && m.error === 'outdated') say('outdated');
    });
    const read = () => {
      const requestId = `openrig-update-${++next}`;
      reading.current = requestId;
      void askUpdate(client, machine, requestId, { kind: 'read' }).then(m => {
        if (!shown || reading.current !== requestId) return;
        reading.current = null;
        say(m.error === 'offline' || m.error === 'outdated' || m.error === 'timeout' ? m.error : 'failed');
      });
    };
    let was = up(client, machine);
    const check = () => {
      const now = up(client, machine);
      if (now === was) return;
      was = now;
      if (now) read(); else say('offline');
    };
    const offStatus = client.onStatus(check), offFleet = client.fleet?.subscribe(check);
    if (was) read(); else say('offline');
    return () => { shown = false; off(); offStatus(); offFleet?.(); };
  }, [client, machine]);

  // Until the effect has followed a machine switch, only that machine's own kept view is shown.
  const mine: Omit<Got, 'machine'> = got.machine === machine ? got : { view: viewOf(client, machine) };
  return { view: mine.view, ...(mine.error ? { error: mine.error } : {}), ask };
}
