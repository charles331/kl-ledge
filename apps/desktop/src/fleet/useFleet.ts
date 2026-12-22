import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { attachClient, createDaemonClient, createFleetClient, daemonStore, loadMachines, LOCAL_MACHINE, useMachines, type DaemonClient, type DaemonError, type DaemonState, type DaemonStatus, type Fleet, type MachineState } from '@ledge/fleet';
import type { Session } from '@ledge/protocol';
import { daemonTokenSource } from '../tauri/bridge';
import { isNative, localUrl } from '../native/state';
import { machineLabel } from '../native/machine';
import { useI18n } from '../i18n/lang';

const LOCAL_URL = LOCAL_MACHINE.url!;


/** Desktop keeps a fallen machine's last sessions on screen (keepStale) and trusts the daemon's machine list (spec §6, §5.3).
 *  The local machine is reached on this mode's port (native/state.ts). `url` and `WebSocketImpl` are test hooks: `parseMachines` pins local to LOCAL_MACHINE.url, so the override goes through `makeClient`. */
export function createDesktopFleet(opts: { url?: string; WebSocketImpl?: unknown } = {}): DaemonClient {
  // A short backoff keeps the e2e run quick (Task 8 sets VITE_LEDGE_E2E).
  const backoff = import.meta.env.VITE_LEDGE_E2E ? { minBackoffMs: 200, maxBackoffMs: 500 } : {};
  return createFleetClient(
    loadMachines('desktop'),
    (c) => createDaemonClient({ url: (c.url ?? LOCAL_URL).replace(LOCAL_URL, opts.url ?? localUrl()), ...(opts.WebSocketImpl ? { WebSocketImpl: opts.WebSocketImpl as never } : {}), ...backoff, token: c.token }),
    { prefix: 'desktop', keepStale: true, machinesFromDaemon: true, token: daemonTokenSource(), recordClones: true },
  );
}

let singleton: DaemonClient | null = null;
const defaultClient = (): DaemonClient => (singleton ??= createDesktopFleet());

export interface FleetView {
  sessions: Session[]; /** The archived sessions, most recently archived first. */ archived: Session[]; machines: MachineState[]; status: DaemonStatus; fleet: Fleet; client: DaemonClient; localDown: boolean;
  /** The daemon's last `error` reply (a refused decision, a machine offline at send), its session id qualified. */
  lastError: DaemonError | null;
  /** The last errors (a refused send, a machine offline at send), oldest first, the session ids qualified. */
  errors: readonly DaemonError[];
  /** The last `session.launched` (its id qualified); `seq` grows with each, so the same id twice is still a new event. */
  lastLaunched: { id: string; seq: number } | null;
}

/** One attach/connect per client however many components use it: the first consumer starts it, the last one stops it. */
const consumers = new WeakMap<DaemonClient, { count: number; detach: () => void }>();
function acquire(client: DaemonClient): () => void {
  let entry = consumers.get(client);
  if (!entry) { entry = { count: 0, detach: () => {} }; consumers.set(client, entry); }
  if (entry.count++ === 0) { const off = attachClient(client); client.connect(); entry.detach = () => { off(); client.close(); }; }
  return () => { const e = consumers.get(client)!; if (--e.count === 0) e.detach(); };
}

/** The part of the daemon's state the shell reads, the same object while none of it changes: a preview, a thread item or
 *  a browser state (several a second while agents work) does not render the whole shell again (#126). */
type ShellPart = Pick<DaemonState, 'sessions' | 'archived' | 'status' | 'lastError' | 'errors' | 'lastLaunched'>;
let shellPart: ShellPart | null = null;
function selectShellPart(): ShellPart {
  const s = daemonStore.getState();
  const p = shellPart;
  if (p && p.sessions === s.sessions && p.archived === s.archived && p.status === s.status && p.lastError === s.lastError && p.errors === s.errors && p.lastLaunched === s.lastLaunched) return p;
  return (shellPart = { sessions: s.sessions, archived: s.archived, status: s.status, lastError: s.lastError, errors: s.errors, lastLaunched: s.lastLaunched });
}

export function useFleet(client: DaemonClient = defaultClient()): FleetView {
  useEffect(() => acquire(client), [client]);
  const daemon = useSyncExternalStore(daemonStore.subscribe, selectShellPart, selectShellPart);
  const listed = useMachines(client);
  // On Windows without WSL the daemon's untouched default name « Local » reads as « Ce PC » (docs/mockups/ledge-windows-native.md).
  const { t } = useI18n();
  const machines = useMemo(() => (isNative() ? listed.map(m => { const label = machineLabel(m.id, m.label, t.native.machine); return label === m.label ? m : { ...m, label }; }) : listed), [listed, t]);
  // Only a settled failure counts: the first machine starts as 'connecting', which must not flash the notice at boot.
  const localDown = machines[0]?.status === 'unreachable';
  return { sessions: daemon.sessions, archived: daemon.archived, machines, status: daemon.status, fleet: client.fleet!, client, localDown, lastError: daemon.lastError, errors: daemon.errors, lastLaunched: daemon.lastLaunched };
}
