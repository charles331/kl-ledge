import { useCallback, useEffect, useRef, useState } from 'react';
import type { OpenRigSpecDetailAsk, OpenRigSpecDetailed, OpenRigSpecDuplicate, OpenRigSpecDuplicated, OpenRigSpecRemove, OpenRigSpecRemoved, OpenRigSpecSearch, OpenRigSpecSearched, OpenRigSpecValidate, OpenRigSpecValidated, SpecList } from '@ledge/protocol';
import type { DaemonClient } from './client';
import { up } from './openrigInfra';

/** How long a spec is waited for before the read is told `timeout`: longer than the daemon waits for `rig`. */
export const OPENRIG_SPEC_WAIT_MS = 20_000;
/** The same for a check, before which the daemon may have to read OpenRig's library. */
export const OPENRIG_SPEC_CHECK_WAIT_MS = 35_000;
/** The same for a copy or a removal: the library read, the folder copied, then what `rig` does. */
export const OPENRIG_SPEC_WRITE_WAIT_MS = 75_000;

let next = 0;

type SpecAsk = OpenRigSpecDetailAsk | OpenRigSpecValidate | OpenRigSpecSearch | OpenRigSpecDuplicate | OpenRigSpecRemove;
type SpecAnswer = OpenRigSpecDetailed | OpenRigSpecValidated | OpenRigSpecSearched | OpenRigSpecDuplicated | OpenRigSpecRemoved;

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

/** Sends one ask and settles with its answer, `lost('offline')` when the connection is not open, `lost('dropped')` when it drops
 *  after the ask left, or `lost('timeout')` after `waitMs`. */
function askOnce<T extends SpecAnswer['type']>(client: DaemonClient, ask: SpecAsk, type: T, waitMs: number,
  lost: (why: 'offline' | 'dropped' | 'timeout') => Extract<SpecAnswer, { type: T }>): Promise<Extract<SpecAnswer, { type: T }>> {
  type Answer = Extract<SpecAnswer, { type: T }>;
  if (client.status() !== 'open') return Promise.resolve(lost('offline'));
  return new Promise(resolve => {
    const end = (m: Answer) => { clearTimeout(timer); off(); offStatus(); resolve(m); };
    const timer = setTimeout(() => end(lost('timeout')), waitMs);
    const off = client.onMessage(m => { if (m.type === type && (m as Answer).requestId === ask.requestId) end(m as Answer); });
    const offStatus = client.onStatus(s => { if (s !== 'open') end(lost('dropped')); });
    client.send(ask);
  });
}

/** One spec of the machine, by its id in the list. Always settles: with the daemon's (or the fleet's) answer, `offline` when the
 *  connection is not open or drops, `timeout` after `waitMs`. */
export function readOpenRigSpec(client: DaemonClient, machine: string, id: string, waitMs = OPENRIG_SPEC_WAIT_MS): Promise<OpenRigSpecDetailed> {
  const requestId = `openrig-spec-${++next}`;
  return askOnce(client, { type: 'openrig.specDetail', requestId, machineId: machine, id }, 'openrig.specDetailed', waitMs,
    why => ({ type: 'openrig.specDetailed', requestId, machineId: machine, error: why === 'timeout' ? why : 'offline' }));
}

/** What `rig spec validate` says of one spec; it records nothing. Always settles, as `readOpenRigSpec`: an answer without a `check`
 *  says nothing of the spec, neither good nor bad. */
export function validateOpenRigSpec(client: DaemonClient, machine: string, id: string, waitMs = OPENRIG_SPEC_CHECK_WAIT_MS): Promise<OpenRigSpecValidated> {
  const requestId = `openrig-spec-check-${++next}`;
  return askOnce(client, { type: 'openrig.specValidate', requestId, machineId: machine, id }, 'openrig.specValidated', waitMs,
    why => ({ type: 'openrig.specValidated', requestId, machineId: machine, error: why === 'timeout' ? why : 'offline' }));
}

/** Whether the machine's Ledge looks for `openrig/*.yaml` in its projects' folders. Always settles; `uncertain`: the connection
 *  dropped after the choice was sent, so it may have been kept. */
export function setOpenRigSpecSearch(client: DaemonClient, machine: string, on: boolean, waitMs = OPENRIG_SPEC_WAIT_MS): Promise<OpenRigSpecSearched> {
  const requestId = `openrig-spec-search-${++next}`;
  return askOnce(client, { type: 'openrig.specSearch', requestId, machineId: machine, on }, 'openrig.specSearched', waitMs,
    why => ({ type: 'openrig.specSearched', requestId, machineId: machine, ok: false, error: why === 'dropped' ? 'uncertain' : why }));
}

/** Copies a spec with its folder into the owner's library on that machine, under `name`. Always settles; `uncertain`: the copy was
 *  asked for and its end is not known, so the list says whether it is there. */
export function duplicateOpenRigSpec(client: DaemonClient, machine: string, id: string, name: string, waitMs = OPENRIG_SPEC_WRITE_WAIT_MS): Promise<OpenRigSpecDuplicated> {
  const requestId = `openrig-spec-copy-${++next}`;
  return askOnce(client, { type: 'openrig.specDuplicate', requestId, machineId: machine, id, name }, 'openrig.specDuplicated', waitMs,
    why => ({ type: 'openrig.specDuplicated', requestId, machineId: machine, ok: false, error: why === 'offline' ? why : 'uncertain' }));
}

/** Takes one of the owner's own specs out of that machine's library; its files stay. Always settles, as `duplicateOpenRigSpec`. */
export function removeOpenRigSpec(client: DaemonClient, machine: string, id: string, waitMs = OPENRIG_SPEC_WRITE_WAIT_MS): Promise<OpenRigSpecRemoved> {
  const requestId = `openrig-spec-remove-${++next}`;
  return askOnce(client, { type: 'openrig.specRemove', requestId, machineId: machine, id }, 'openrig.specRemoved', waitMs,
    why => ({ type: 'openrig.specRemoved', requestId, machineId: machine, ok: false, error: why === 'offline' ? why : 'uncertain' }));
}
