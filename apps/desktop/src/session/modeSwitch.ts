// A mode switch under way or failed, by session (issue #64 lot 3): the chip that asked it is in the field's footer, the
// failure sentence under the field (docs/mockups/ledge-decision-mode.md §3), so both read it here.
import { useSyncExternalStore } from 'react';

export interface ModeSwitch {
  /** A switch asked, its answer not come yet: the chip is dimmed and does not open. */
  pending: boolean;
  /** The terminal did not follow (it still shows the session's `permissionMode`): the sentence stays until the next switch. */
  failed: boolean;
}

const IDLE: ModeSwitch = { pending: false, failed: false };
const states = new Map<string, ModeSwitch>();
const listeners = new Set<() => void>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
/** The longest a switch waits for its answer: the daemon answers within a few seconds, but a machine that drops never does,
 *  and the chip must not stay closed for good. */
export const MODE_SWITCH_WAIT_MS = 20_000;

export function setModeSwitch(sessionId: string, s: ModeSwitch): void {
  clearTimeout(timers.get(sessionId));
  timers.delete(sessionId);
  if (!s.pending && !s.failed) states.delete(sessionId);
  else states.set(sessionId, s);
  if (s.pending) timers.set(sessionId, setTimeout(() => setModeSwitch(sessionId, { pending: false, failed: false }), MODE_SWITCH_WAIT_MS));
  for (const fn of [...listeners]) fn();
}

/** Every switch forgotten (tests). */
export function resetModeSwitches(): void { for (const id of [...states.keys()]) setModeSwitch(id, IDLE); }

export function modeSwitchOf(sessionId: string): ModeSwitch { return states.get(sessionId) ?? IDLE; }

const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };

export function useModeSwitch(sessionId: string): ModeSwitch {
  return useSyncExternalStore(subscribe, () => modeSwitchOf(sessionId));
}
