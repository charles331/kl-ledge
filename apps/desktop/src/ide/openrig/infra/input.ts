import { useEffect, useMemo, useReducer, useRef } from 'react';
import type { DaemonClient, MachineState } from '@ledge/fleet';
import { useOpenRigActivity, type OpenRigView } from '@ledge/fleet/openrig';
import type { BoardView, OpenRigBoardState } from '@ledge/fleet/openrigBoard';
import { longestGap, type useOpenRigInfra } from '@ledge/fleet/openrigInfra';
import { useOpenRigUpdate } from '@ledge/fleet/openrigUpdate';
import type { OpenRigDone, OpenRigInfra, OpenRigState } from '@ledge/protocol';
import { onWindows } from '../../../native/agents';
import { isActive, isOpen } from './updateModel';
import { isStopped, sawDaemon, type InfraInput } from './model';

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
  return Date.now() - cameOf(infra) > OLD_MS;
}
function cameOf(infra: OpenRigInfra): number {
  const came = cameAt.get(infra) ?? Date.now();
  cameAt.set(infra, came);
  return came;
}
const OLD_MS = longestGap(MENU_POLL_MS) + SCREEN_POLL_MS;

/** Since when, by the machine's clock, its states say the same of OpenRig's daemon. */
const powers = new WeakMap<DaemonClient, Map<string, { power: string; since: string }>>();
function sinceOf(client: DaemonClient, machine: string, state: OpenRigState): string {
  const mine = powers.get(client) ?? new Map<string, { power: string; since: string }>();
  powers.set(client, mine);
  const known = mine.get(machine), power = state.daemon.state;
  if (known?.power === power) return known.since;
  mine.set(machine, { power, since: state.at });
  return state.at;
}

/** OpenRig's last start on each machine. `before`: the machine's clock when it was last known down (or its restart was asked), what was
 *  then read of it included. `up`: the machine's clock in the first state that says it runs, and `seen`, when that state came, by this
 *  computer's; both absent while it is down. `pids`: the process that ran before. `ended`: the action that had ended last
 *  when it began. */
interface Start { before: number; up?: number; seen?: number; pids: readonly (number | undefined)[]; ended: OpenRigDone | null }
const starts = new WeakMap<DaemonClient, Map<string, Start>>();
/** Notes what this state says of it. Called while drawing, by every view: the first to see a change notes it, the others find it noted. */
function startOf(client: DaemonClient, machine: string, now: {
  state: OpenRigState; infra: OpenRigInfra | null; down: boolean; /** A start or a restart runs. */ asked: boolean; ended: OpenRigDone | null;
}): Start | undefined {
  const { state, infra, down, asked, ended } = now;
  const mine = starts.get(client) ?? new Map<string, Start>();
  starts.set(client, mine);
  const known = mine.get(machine), at = Date.parse(state.at);
  if (down || asked) {
    if (!known || known.up !== undefined) mine.set(machine, { before: Math.max(at, infra ? Date.parse(infra.at) : at), pids: [infra?.supervision?.pid, state.daemon.pid], ended });
    // While it restarts, a state that says it runs may be of either process.
    else if (down && at > known.before) known.before = at;
  } else if (known && known.up === undefined && state.daemon.state === 'running') mine.set(machine, { ...known, up: at, seen: Date.now() });
  return mine.get(machine);
}
/** How long a reading made since the start is waited for: the change is read at once, and twice more at the screen's pace. */
const START_MS = 2 * SCREEN_POLL_MS;
/** Whether the reading was made before OpenRig started, both told by the machine's clock. Between the last state that says it is down and
 *  the first that says it runs, the reading that saw the daemon was made after, unless it saw the process that ran before. One that came
 *  a round after the start is new, whatever its date: the daemon keeps an answer less than that, and its clock may have gone back. */
function isEarly(infra: OpenRigInfra, start: Start): boolean {
  const { before, up, seen } = start;
  if (up === undefined || seen === undefined || cameOf(infra) - seen >= SCREEN_POLL_MS) return false;
  const at = Date.parse(infra.at);
  return sawDaemon(infra) && !sawFormer(infra, start) ? at <= before && at < up : at <= up;
}
const sawFormer = (infra: OpenRigInfra, { pids }: Start): boolean => infra.supervision?.pid !== undefined && pids.includes(infra.supervision.pid);
/** What a reading from before the start leaves when none came after it. */
const unread = ({ at, system }: OpenRigInfra): OpenRigInfra => ({ at, ...(system ? { system } : {}), failed: ['supervision', 'daemon', 'tmux', 'health', 'usage'] });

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

/** The machine's update and backups; `update` is null where its Ledge has none. OpenRig's state is read again when an update has stopped it
 *  and when it ends: the state read every minute would still say what was before. */
export function useUpdateRead({ client, machine, shown, refresh, reload }: {
  client: DaemonClient; machine: string; shown: MachineState | undefined; /** Reads OpenRig's state again. */ refresh(): void; /** And its infrastructure. */ reload(): void;
}): { read: ReturnType<typeof useOpenRigUpdate>; update: ReturnType<typeof useOpenRigUpdate> | null } {
  const has = shown?.daemon?.openrigUpdate === true && !onWindows(shown.daemon);
  const read = useOpenRigUpdate(client, has ? machine : null);
  const run = read.view?.run;
  const active = isActive(run), stopped = active && run?.steps.some(s => s.id === 'stop' && s.state === 'done') === true;
  const seen = useRef({ machine, active, stopped });
  useEffect(() => {
    const was = seen.current;
    seen.current = { machine, active, stopped };
    if (was.machine === machine && ((was.active && !active) || (!was.stopped && stopped && was.active))) { refresh(); reload(); }
  }, [machine, active, stopped]); // eslint-disable-line react-hooks/exhaustive-deps
  return { read, update: has && read.error !== 'outdated' && read.view?.refused !== 'windows' ? read : null };
}

export function useInfraInput({ client, machine, shown, view, board, read, update }: {
  client: DaemonClient; machine: string; shown: MachineState | undefined;
  view: OpenRigView; board: OpenRigBoardState | null; read: Pick<ReturnType<typeof useOpenRigInfra>, 'infra' | 'error'>;
  /** `useUpdateRead`'s. */ update?: Pick<ReturnType<typeof useOpenRigUpdate>, 'view'> | null;
}): InfraInput {
  const kept = useLastState(client, machine, view.state);
  const { running, ended } = useOpenRigActivity(client, machine);
  const offline = shown?.ready !== true || view.error === 'offline' || read.error === 'offline';
  const error: InfraInput['error'] = offline ? 'offline' : view.error === 'outdated' ? 'outdated' : read.error;
  const said = offline ? (kept?.installed ? kept : null) : view.state;
  // An update takes the package away for a moment, or could not put it back: OpenRig is stopped then, and its card says so.
  const state = useMemo<OpenRigState | null>(() => (said?.installed === false && isOpen(update?.view?.run) ? { ...said, installed: true, daemon: { state: 'stopped' } } : said), [said, update?.view?.run]);
  const asked = running?.kind === 'daemon.start' || running?.kind === 'daemon.restart';
  const since = state ? sinceOf(client, machine, state) : undefined;
  const stopped = isStopped({ state, infra: read.infra, since });
  const start = offline || !state ? undefined : startOf(client, machine, { state, infra: read.infra, down: stopped, asked, ended });
  // The last board this view had before the action ended.
  const former = useRef<BoardView | undefined>(undefined);
  if (asked && start?.ended === ended) former.current = board?.read;
  const left = start?.seen === undefined ? 0 : Math.max(0, start.seen + START_MS - Date.now());
  const settling = left > 0;
  const [, again] = useReducer((n: number) => n + 1, 0);
  const seen = start?.seen;
  useEffect(() => {
    if (!settling) return;
    // A little later than due: a timer may fire just before its time, and nothing would draw again.
    const timer = setTimeout(again, left + 20);
    return () => clearTimeout(timer);
  }, [seen, settling]); // eslint-disable-line react-hooks/exhaustive-deps
  // While OpenRig restarts, which the state may not say, a reading finds nothing of it or the process about to go: no more to be judged
  // than one from before.
  const restarting = asked && !stopped && start !== undefined;
  const early = read.infra !== null && start !== undefined && (restarting ? !sawDaemon(read.infra) || sawFormer(read.infra, start) : isEarly(read.infra, start));
  const infra = !early || !read.infra ? read.infra : restarting || settling || error ? null : unread(read.infra);
  // The gateway that waited for this restart: its board says so until one is read after it, unless the restart failed.
  const failed = start !== undefined && ended !== start.ended && ended?.ok === false;
  const waited = (restarting || settling) && !failed && board?.read !== undefined && board.read === former.current && board.read.gate.state === 'needs_restart';
  return {
    state, ...(!offline && stopped && asked ? { starting: true } : {}), ...(settling || restarting ? { settling: true } : {}), infra, ...(since ? { since } : {}),
    board: !offline && board?.read && !board.stale && !waited ? board.read : null, ...(error ? { error } : {}), old: isOld(infra),
    ...(update ? { update: update.view } : {})
  };
}
