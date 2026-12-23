import { daemonDown, type OpenRigState, type OpenRigUpdateRun, type OpenRigUpdateView } from '@ledge/protocol';
import type { RigOutputEntry } from '../../../openrig/rigOutput';
import { workingSeats } from '../../../openrig/model';

/** OpenRig's update and backups (#164, docs/mockups/ledge-openrig-screens-complete.html `infra-maj*`, `infra-sauvegardes`) as pure
 *  functions. The daemon does the work and decides; nothing here compares versions to offer one. */

/** The steps are being made, forwards or back. A phase this Ledge does not know (a newer daemon's) counts: it is never taken for an end. */
export const isActive = (run: OpenRigUpdateRun | undefined): boolean => run !== undefined && (run.phase === 'running' || run.phase === 'returning' || run.phase === 'unknown');
/** It ended badly, and OpenRig is left to the person. */
const waits = (run: OpenRigUpdateRun | undefined): boolean => run?.phase === 'start_failed' || run?.phase === 'stuck';

export interface UpdateCard { place: 'first' | 'last'; kind: 'available' | 'calm' | 'running' | 'attention'; pill: 'available' | 'current' | 'unchecked' }
/** Whether the last check was made before OpenRig stopped (`since`: the machine's clock in the first state that said so). */
export const checkedBeforeStop = (view: OpenRigUpdateView, state: OpenRigState | null, since?: string): boolean =>
  state !== null && daemonDown(state.daemon.state) && since !== undefined && view.checkedAt !== undefined && view.checkedAt < Date.parse(since);

export function updateCardOf(view: OpenRigUpdateView | null, state: OpenRigState | null, since?: string): UpdateCard {
  const available = view?.available === true && view.latest !== undefined;
  const kind = isActive(view?.run) ? 'running' : waits(view?.run) ? 'attention' : available ? 'available' : 'calm';
  const current = view !== null && view.installed !== undefined && view.latest === view.installed && !view.checkFailed && !checkedBeforeStop(view, state, since);
  return {
    place: kind === 'running' || kind === 'attention' || (kind === 'available' && view?.notify === true) ? 'first' : 'last',
    kind, pill: available ? 'available' : current ? 'current' : 'unchecked'
  };
}

/** What the person may ask of a start that failed: the daemon's own list, or what an older one implies. */
export function mayAsk(view: OpenRigUpdateView | null): { retryStart: boolean; comeBack: boolean } {
  const run = view?.run;
  if (!run || run.phase !== 'start_failed') return { retryStart: false, comeBack: false };
  if (run.allowed) return { retryStart: run.allowed.includes('retryStart'), comeBack: run.allowed.includes('comeBack') };
  // Once the new version has answered, a return would drop real work.
  const answers = view.running === run.to;
  return { retryStart: !run.halfReturned && !answers, comeBack: run.backupId !== undefined && (run.halfReturned === true || !answers) };
}

/** The update is not over: a package that is missing then is the update's doing, not an OpenRig that was never installed. */
export const isOpen = (run: OpenRigUpdateRun | undefined): boolean => isActive(run) || waits(run);

/** While the update holds OpenRig, the daemon refuses any other start or stop. */
export function holdsOpenRig(view: OpenRigUpdateView | null | undefined): boolean {
  const run = view?.run;
  return isActive(run) || run?.halfReturned === true
    || (run?.phase === 'stuck' && (run.reason === 'npm_running' || (run.reason === 'journal_unreadable' && isMissing(run.detail))));
}
/** A part of OpenRig the person has to put back by hand. */
export const isMissing = (detail: string | undefined): boolean => detail === 'no_package' || detail === 'no_database';

/** What OpenRig does now, from its own reading: the update's `running` is only what answered when its view was made. Null: not read. */
export const powerOf = (state: OpenRigState | null): 'running' | 'stopped' | 'silent' | null =>
  state === null ? null : daemonDown(state.daemon.state) ? 'stopped' : state.daemon.state === 'running' ? 'running' : 'silent';

/** The version that runs while some teams may still be missing after the update; null when there is nothing to say, as once every seat
 *  runs. The daemon cannot tell which are missing: its command may only have been slow. */
export function teamsMissing(run: OpenRigUpdateRun | undefined, state: OpenRigState | null): string | null {
  if (!run?.rigsNotBack || powerOf(state) !== 'running' || (run.phase !== 'done' && run.phase !== 'failed' && run.phase !== 'returned')) return null;
  if (state!.rigs.length > 0 && state!.rigs.every(r => r.running >= r.seats)) return null;
  // Another version put there by hand is the one that runs.
  return run.phase === 'done' ? run.to : run.reason === 'changed_by_hand' ? run.detail ?? null : run.from;
}

/** The seats a stop leaves alone in tmux, and those at work; null when OpenRig does not run, and so does not say. */
export const seatsOf = (state: OpenRigState | null): { seats: number; working: number } | null =>
  state?.daemon.state === 'running' ? { seats: state.rigs.reduce((n, r) => n + r.running, 0), working: workingSeats(state, { kind: 'daemon.stop' }).length } : null;

/** The version's page on GitHub (« Nouveautés »). */
export const releaseUrl = (version: string): string => `https://github.com/mvschwarz/openrig/releases/tag/v${version}`;

/** How npm's own command ended. The run's reason does not say it: it can be a later step's, or gone after a return. */
function npmOk(run: OpenRigUpdateRun): boolean | null {
  const [prepare, install] = ['prepare', 'install'].map(id => run.steps.find(s => s.id === id)?.state);
  if (prepare === 'running' || install === 'running' || run.reason === 'npm_running' || run.reason === 'interrupted') return null;
  // `put_back_failed`: what it printed last is the old version it could not put back.
  if (prepare === 'failed' || install === 'failed' || ['prepare_failed', 'install_failed', 'put_back_failed'].includes(run.reason ?? '')) return false;
  return prepare === 'done' || install === 'done' ? true : null;
}

/** What npm printed during the last update, as one of « Commandes de Ledge ». */
export function npmEntry(machine: string, view: OpenRigUpdateView | null): RigOutputEntry | null {
  const run = view?.run;
  if (!run?.output) return null;
  return { seq: -1, at: run.startedAt, machine, commands: [`npm install @openrig/cli@${run.to}`], ok: npmOk(run), result: run.output };
}
