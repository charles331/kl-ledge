import { PEER_TEXT, taskClosed, type Task, type TaskLogEntry } from '@ledge/protocol';
import type { PeerView } from '@ledge/fleet';
import type { Messages } from '../i18n/messages';

// « 13:58 » in both languages, as the mockup: a 12-hour « 01:58 PM » would not fit the history's 40 px column.
export const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** How long the owner's machine keeps a closed task (spec 2026-12-02-cross-machine-sessions): past it, a copy's result is probably lost. */
export const LOST_MS = 90 * 86_400_000;

/** What the giver's copy of an open task given to another machine says while that machine's link is down (mockup
 *  ledge-cross-machine, scenarios 5-7): the machine, when its state was last told, and whether its result is probably lost.
 *  Null while the link is up, for a closed task, a local one, or a daemon that says nothing of its links. */
export interface CopyNews { machine: string; seenAt: string; lost: boolean }
export function copyNews(t: Task, peer: PeerView | null | undefined, now = Date.now()): CopyNews | null {
  if (!t.ownerMachine || taskClosed(t) || !peer) return null;
  const machine = t.ownerMachine.name;
  if (peer.machines.find(m => m.address === machine)?.state === 'linked') return null;
  const seenAt = t.seenAt ?? t.at;
  return { machine, seenAt, lost: now - Date.parse(seenAt) > LOST_MS };
}

const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
/** « depuis 18:40 » today, « depuis le 1er sept. » before. */
export function sinceText(iso: string, t: Messages, now = Date.now()): string {
  const d = new Date(iso);
  return sameDay(d, new Date(now)) ? clock(iso) : t.tasks.since(t.tasks.day(d));
}
/** « état vu à 18:40 » today, « état vu à 1er sept., 09:12 » before. */
export function seenText(iso: string, t: Messages, now = Date.now()): string {
  const d = new Date(iso);
  return sameDay(d, new Date(now)) ? clock(iso) : `${t.tasks.day(d)}, ${clock(iso)}`;
}

/** A log line Ledge wrote when a copy's result expired on its owner's machine (the daemon's French, `PEER_TEXT.task_expired`):
 *  that machine, for the line said again in the user's language and in the warning tone; null for any other line. */
export function expiredLog(t: Task, l: TaskLogEntry): string | null {
  if (!t.ownerMachine || l.by !== 'Ledge') return null;
  return l.what === PEER_TEXT.task_expired.fr({ machine: t.ownerMachine.name }) ? t.ownerMachine.name : null;
}
