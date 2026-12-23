import type { SeatAnswer, SeatAsk, SeatTask } from '@ledge/protocol';
import type { SeatAskError } from '@ledge/fleet/openrigSeat';
import type { Messages } from '../../../i18n/messages';

/** What came of a gesture on a seat, in the person's words. Read from `ok` first; a `stopped` that is absent is said to be unknown. */

export type SeatResult = SeatAnswer & { error?: SeatAskError };
type Copy = Messages['ide']['openrigPage'];

export interface Said {
  /** In reading order. */ lines: string[];
  /** The gesture is over, or may be: the window no longer offers it. */ over: boolean;
  /** It is stopped: its restart is offered. */ restart: boolean;
  /** Its conversation cannot be found: only starting it afresh brings it back. */ fresh?: boolean;
  /** Someone has to look at its terminal. */ terminal: boolean;
  /** Its list of tasks is no longer the one shown. */ relist?: boolean;
}

const names = (tasks: readonly SeatTask[]): string => tasks.map(t => (t.skipped ? `${t.title} (${t.skipped})` : t.title)).join(', ');
/** Answers that say the restart asked for launched nothing: a seat that was stopped still is. */
const UNTOUCHED: readonly (string | undefined)[] = ['busy', 'too_old', 'adopted', 'ambiguous'];
const now = (ask: SeatAsk): boolean => ask.kind === 'model' && ask.when === 'now';

/** Null when the gesture did just what the window announced: there is nothing more to say.
 *  `held`: how many tasks the seat had when the window showed them; `down`: it was known to be stopped when this was asked. */
export function saidOf(c: Copy, o: { name: string; label: string; held: number; down?: boolean }, ask: SeatAsk, a: SeatResult): Said | null {
  const s = c.topology.seat.said, { name } = o;
  const touches = ask.kind === 'stop' || ask.kind === 'fresh' || ask.kind === 'launch' || now(ask);
  const moves = ask.kind === 'stop' && ask.tasks !== 'leave';
  const lines: string[] = [];
  const left = () => {
    if (a.late?.length) lines.push(s.late(a.late.length, names(a.late)));
    if (ask.kind === 'stop' && a.reminders?.length) lines.push(s.reminders(a.reminders.length));
  };
  const recap = () => {
    if (a.recap === 'none') lines.push(s.recapNone);
    if (a.recap === 'unconfirmed') lines.push(s.recapMaybe);
  };

  const down = o.down === true && ask.kind === 'launch' && a.stopped === undefined && (a.error === 'offline' || a.error === 'outdated' || (!a.error && UNTOUCHED.includes(a.reason)));

  if (a.ok) {
    if (a.conversation === 'new' && ask.kind !== 'fresh') lines.push(s.newConversation(name));
    if (a.conversation === undefined && (ask.kind === 'launch' || now(ask))) lines.push(s.conversationUnknown);
    recap();
    left();
    if (touches && a.stopped === undefined) lines.push(s.unknown(name));
    if (!lines.length) return null;
    if (ask.kind === 'stop' && a.stopped) lines.unshift(s.stopped(name));
    if (ask.kind === 'fresh' && a.stopped === false) lines.unshift(s.freshDone(name));
    return { lines, over: true, restart: a.stopped === true, terminal: false };
  }

  if (a.error === 'offline' || a.error === 'outdated' || a.error === 'timeout') {
    lines.push(a.error === 'offline' ? c.infra.offlineTitle(o.label) : a.error === 'outdated' ? s.outdated(o.label) : s.timeout(o.label));
    if (down) lines.push(s.stopped(name));
    return { lines, over: down, restart: down, terminal: false };
  }
  // The gesture was perhaps done: its answer was lost on the way (`uncertain`), or OpenRig gave none it stands by.
  const maybe = a.error === 'uncertain' || a.reason === 'unconfirmed', reason = a.reason ?? 'failed';
  if (ask.kind === 'write' && maybe) return { lines: [s.writeMaybe], over: false, restart: false, terminal: true };

  const moved = moves ? (a.tasks ?? []).filter(t => t.skipped === undefined) : [], stuck = moves ? (a.tasks ?? []).filter(t => t.skipped !== undefined) : [];
  const already = reason === 'not_live' && a.stopped === true;
  /** Nothing at all was done, as far as this answer goes. Before « now » stops the seat, its model is saved. */
  const still = ask.kind === 'stop' && !moved.length;
  // Only a move names tasks: without any, or with one that is not as listed, it is the list that changed, not the seat.
  const relist = moves && reason === 'changed' && !moved.length && (!a.tasks || stuck.length > 0);
  if (maybe) {
    // An empty list, before or in the answer, is a move that had nothing to move.
    const unsure = moves && !a.tasks && o.held > 0;
    if (a.error) lines.push(s.lost); else if (!unsure && !moved.length) lines.push(s.unconfirmed);
    if (unsure) lines.push(s.tasksMaybe);
  } else switch (reason) {
    case 'adopted': lines.push(s.adopted); break;
    case 'busy': lines.push(still ? s.busyStill : s.busy); break;
    case 'protected': lines.push(still ? s.protectedStill(name) : s.protected(name)); break;
    case 'changed': lines.push(relist ? s.changedTasks : s.changedSeat); break;
    case 'skipped': lines.push(s.notMoved(names(stuck))); break;
    case 'not_live':
      if (already) { lines.push(s.already(name)); if (moves && !a.tasks && o.held > 0) lines.push(s.tasksStayed); }
      else lines.push(ask.kind === 'plan' || (moves && a.stopped === false) ? s.receiverDown : moves ? s.eitherDown : s.notLive(name));
      break;
    case 'prompt_open': lines.push(s.promptOpen); break;
    case 'attention': lines.push(s.attention(name)); break;
    case 'unknown_seat': lines.push(ask.kind === 'plan' || moves ? s.unknownEither : s.unknownSeat); break;
    case 'ambiguous': lines.push(s.ambiguous); break;
    case 'no_snapshot': lines.push(a.stopped ? s.noSnapshotLeft : s.noSnapshot); break;
    case 'no_conversation': lines.push(s.noConversation); break;
    case 'too_old': lines.push(s.tooOld); break;
    default: lines.push(s.failed);
  }
  // Tasks that moved and an agent that was not stopped are said together: one without the other would mislead.
  if (moved.length) lines.push(a.stopped === false ? s.movedYetRuns(moved.length, name) : s.moved(moved.length));
  if (touches && !already) {
    if (a.stopped === true || down) lines.push(s.stopped(name));
    else if (a.stopped === false) { if (!moved.length) lines.push(ask.kind === 'stop' || (!maybe && ask.kind !== 'launch') ? s.stillRuns(name) : s.runs(name)); }
    // A refusal that comes before anything is done leaves the agent as it was; past that, only OpenRig could tell.
    else if (maybe || reason === 'failed' || reason === 'no_snapshot' || reason === 'no_conversation') lines.push(s.unknown(name));
  }
  if (now(ask)) {
    if (reason === 'attention' || (a.stopped === true && !already)) lines.push(s.modelSaved);
    else if (maybe || already || reason === 'failed' || reason === 'changed' || reason === 'protected') lines.push(s.modelMaybe);
  } else if (ask.kind === 'model' && maybe) lines.push(s.modelMaybe);
  if (a.conversation === 'new' && ask.kind !== 'fresh') lines.push(s.newConversation(name));
  recap();
  left();
  // A stop that left the agent running can be asked again; anything else perhaps done is not offered a second time.
  const over = a.stopped === true || reason === 'attention' || (maybe && !(ask.kind === 'stop' && a.stopped === false));
  const fresh = reason === 'no_conversation' && !maybe && ask.kind !== 'fresh';
  return { lines, over: over || down, restart: !fresh && (a.stopped === true || down), ...(fresh ? { fresh } : {}), terminal: reason === 'attention' || reason === 'prompt_open', ...(relist ? { relist } : {}) };
}
