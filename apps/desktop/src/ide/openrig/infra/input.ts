import { useEffect } from 'react';
import type { DaemonClient, MachineState } from '@ledge/fleet';
import type { OpenRigView } from '@ledge/fleet/openrig';
import type { OpenRigBoardState } from '@ledge/fleet/openrigBoard';
import type { useOpenRigInfra } from '@ledge/fleet/openrigInfra';
import type { OpenRigInfra, OpenRigState } from '@ledge/protocol';
import type { InfraInput } from './model';

/** What the Infrastructure screen and the menu's dot judge, built the same way for both, so that the dot never says something else
 *  than the cards. */

/** The screen's pace while it is in front (the daemon keeps its answer 10 s). */
export const SCREEN_POLL_MS = 15_000;
/** The menu's pace: a dot can wait, and the screen's answers reach it too. */
export const MENU_POLL_MS = 60_000;

/** The last OpenRig state seen of each machine, kept while Desktop runs as the infrastructure reading is: what an offline machine shows. */
const lastStates = new WeakMap<DaemonClient, Map<string, OpenRigState>>();
function useLastState(client: DaemonClient, machine: string, state: OpenRigState | null): OpenRigState | null {
  useEffect(() => {
    if (!state) return;
    const mine = lastStates.get(client) ?? new Map<string, OpenRigState>();
    lastStates.set(client, mine.set(machine, state));
  }, [client, machine, state]);
  return state ?? lastStates.get(client)?.get(machine) ?? null;
}

/** When each reading came, by this computer's clock: its own `at` is the machine's. */
const cameAt = new WeakMap<OpenRigInfra, number>();
/** Whether the reading was left by an earlier visit: older than the menu's round and one of the screen's, and nothing has come since. */
function isOld(infra: OpenRigInfra | null): boolean {
  if (!infra) return false;
  const came = cameAt.get(infra);
  if (came === undefined) { cameAt.set(infra, Date.now()); return false; }
  return Date.now() - came > MENU_POLL_MS + SCREEN_POLL_MS;
}

export function useInfraInput({ client, machine, shown, view, board, read }: {
  client: DaemonClient; machine: string; shown: MachineState | undefined;
  view: OpenRigView; board: OpenRigBoardState | null; read: Pick<ReturnType<typeof useOpenRigInfra>, 'infra' | 'error'>;
}): InfraInput {
  const kept = useLastState(client, machine, view.state);
  const offline = shown?.ready !== true || view.error === 'offline' || read.error === 'offline';
  const error: InfraInput['error'] = offline ? 'offline' : view.error === 'outdated' ? 'outdated' : read.error;
  return {
    state: offline ? (kept?.installed ? kept : null) : view.state, infra: read.infra,
    board: !offline && board?.read && !board.stale ? board.read : null, ...(error ? { error } : {}), old: isOld(read.infra)
  };
}
