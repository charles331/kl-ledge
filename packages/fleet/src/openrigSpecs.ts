import { useCallback, useEffect, useRef, useState } from 'react';
import type { OpenRigSpecDetailed, SpecList } from '@ledge/protocol';
import type { DaemonClient } from './client';
import { up } from './openrigInfra';

/** How long a spec is waited for before the read is told `timeout`: longer than the daemon waits for `rig`. */
export const OPENRIG_SPEC_WAIT_MS = 20_000;

let next = 0;

type ListError = 'offline' | 'outdated' | 'failed';

/** One machine's specs: asked when shown, on `reload` and when the machine comes back (`machine` null: nothing is asked). The last
 *  list stays, the error beside it, while the machine is offline, its Ledge too old (`outdated`) or the read `failed`. Only the
 *  answer to the last ask counts, so one from before a machine switch or a reload is dropped. */
export function useOpenRigSpecs(client: DaemonClient, machine: string | null): { list: SpecList | null; error?: ListError; reload(): void } {
  type Got = { machine: string | null; list: SpecList | null; error?: ListError };
  const [got, setGot] = useState<Got>({ machine, list: null });
  const asked = useRef<string | null>(null);

  const reload = useCallback(() => {
    if (machine === null) return;
    const requestId = `openrig-specs-${++next}`;
    asked.current = requestId;
    client.send({ type: 'openrig.specList', requestId, machineId: machine });
  }, [client, machine]);

  useEffect(() => {
    asked.current = null;
    setGot({ machine, list: null });
    if (machine === null) return;
    const off = client.onMessage(m => {
      if (m.type !== 'openrig.specListed' || m.requestId !== asked.current) return;
      const error: ListError | undefined = m.error === 'offline' || m.error === 'outdated' ? m.error : m.error !== undefined || !m.list ? 'failed' : undefined;
      setGot(g => ({ machine, list: m.list ?? g.list, ...(error ? { error } : {}) }));
    });
    const offline = () => setGot(g => ({ ...g, error: 'offline' }));
    let was = up(client, machine);
    const check = () => {
      const now = up(client, machine);
      if (now === was) return;
      was = now;
      if (now) reload(); else offline();
    };
    const offStatus = client.onStatus(check), offFleet = client.fleet?.subscribe(check);
    reload();
    if (!was) offline();
    return () => { off(); offStatus(); offFleet?.(); };
  }, [client, machine, reload]);

  // Until the effect has followed a machine switch, the former machine's list is not shown as this one's.
  const mine: Omit<Got, 'machine'> = got.machine === machine ? got : { list: null };
  return { list: mine.list, ...(mine.error ? { error: mine.error } : {}), reload };
}

/** One spec of the machine, by its id in the list. Always settles: with the daemon's (or the fleet's) answer, `offline` when the
 *  connection is not open or drops, `timeout` after `waitMs`. */
export function readOpenRigSpec(client: DaemonClient, machine: string, id: string, waitMs = OPENRIG_SPEC_WAIT_MS): Promise<OpenRigSpecDetailed> {
  const requestId = `openrig-spec-${++next}`;
  const failed = (error: 'offline' | 'timeout'): OpenRigSpecDetailed => ({ type: 'openrig.specDetailed', requestId, machineId: machine, error });
  if (client.status() !== 'open') return Promise.resolve(failed('offline'));
  return new Promise(resolve => {
    const end = (m: OpenRigSpecDetailed) => { clearTimeout(timer); off(); offStatus(); resolve(m); };
    const timer = setTimeout(() => end(failed('timeout')), waitMs);
    const off = client.onMessage(m => { if (m.type === 'openrig.specDetailed' && m.requestId === requestId) end(m); });
    const offStatus = client.onStatus(s => { if (s !== 'open') end(failed('offline')); });
    client.send({ type: 'openrig.specDetail', requestId, machineId: machine, id });
  });
}
