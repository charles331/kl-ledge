import { useEffect, useRef } from 'react';
import type { DaemonClient, MachineState } from '@ledge/fleet';
import { useOpenRigActivity, type OpenRigView } from '@ledge/fleet/openrig';
import type { OpenRigBoardState } from '@ledge/fleet/openrigBoard';
import { longestGap, type useOpenRigInfra } from '@ledge/fleet/openrigInfra';
import type { OpenRigDone, OpenRigInfra, OpenRigState } from '@ledge/protocol';
import { isStopped, type InfraInput } from './model';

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
/** Whether the reading was left by an earlier visit: older than the menu's longest normal gap and a round of the
 *  screen's, the time for its answer to come. */
function isOld(infra: OpenRigInfra | null): boolean {
  if (!infra) return false;
  const came = cameAt.get(infra);
  if (came === undefined) { cameAt.set(infra, Date.now()); return false; }
  return Date.now() - came > OLD_MS;
}
const OLD_MS = longestGap(MENU_POLL_MS) + SCREEN_POLL_MS;

/** The changes already read again for: the states and the action ends are the client's, the same objects in every view. */
const readFor = new WeakMap<DaemonClient, WeakSet<object>>();
/** Reads again now, rather than at the next round, when OpenRig starts or stops and when an action ends (a restart ends in the state it
 *  started from). The menu and the screen both watch; the first that `asks` does it for the other, which takes its answer. */
export function useReadAgain({ client, machine, state, asks, reload }: {
  client: DaemonClient; machine: string; state: OpenRigState | null; /** This view asks at the moment. */ asks: boolean; reload(): void;
}): void {
  const { ended } = useOpenRigActivity(client, machine);
  const power = state?.daemon.state;
  const seen = useRef({ machine, power, ended });
  useEffect(() => {
    const was = seen.current;
    seen.current = { machine, power, ended };
    if (was.machine !== machine) return;
    const done = readFor.get(client) ?? new WeakSet<object>();
    readFor.set(client, done);
    const changes = [was.power !== undefined && power !== undefined && was.power !== power ? state : null, was.ended !== ended ? ended : null];
    const fresh = changes.filter((x): x is OpenRigState | OpenRigDone => x !== null && !done.has(x));
    if (!asks || fresh.length === 0) return;
    fresh.forEach(x => done.add(x));
    reload();
  }, [machine, power, ended]); // eslint-disable-line react-hooks/exhaustive-deps
}

export function useInfraInput({ client, machine, shown, view, board, read }: {
  client: DaemonClient; machine: string; shown: MachineState | undefined;
  view: OpenRigView; board: OpenRigBoardState | null; read: Pick<ReturnType<typeof useOpenRigInfra>, 'infra' | 'error'>;
}): InfraInput {
  const kept = useLastState(client, machine, view.state);
  const { running } = useOpenRigActivity(client, machine);
  const offline = shown?.ready !== true || view.error === 'offline' || read.error === 'offline';
  const error: InfraInput['error'] = offline ? 'offline' : view.error === 'outdated' ? 'outdated' : read.error;
  const state = offline ? (kept?.installed ? kept : null) : view.state;
  return {
    state, ...(!offline && isStopped(state) && (running?.kind === 'daemon.start' || running?.kind === 'daemon.restart') ? { starting: true } : {}), infra: read.infra,
    board: !offline && board?.read && !board.stale ? board.read : null, ...(error ? { error } : {}), old: isOld(read.infra)
  };
}
