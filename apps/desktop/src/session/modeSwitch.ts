// A mode switch under way or failed, by session (issue #64 lot 3): the chip that asked it is in the field's footer, the
// failure sentence under the field (docs/mockups/ledge-decision-mode.md §3), so both read it here.
import { useSyncExternalStore } from 'react';

export interface ModeSwitch {
  /** A switch asked, its answer not come yet: the chip is dimmed and does not open. */
  pending: boolean;
  /** The session's mode when the switch was asked, in the hooks' words: a failure tells « stopped on the way » from « did not change ». */
  before?: string;
  /** Why the switch stopped (`busy`: the agent asks something; `not_changed`: the terminal did not follow); the sentence under
   *  the field stays until the next switch. */
  failed: 'busy' | 'not_changed' | null;
}

const IDLE: ModeSwitch = { pending: false, failed: null };
const states = new Map<string, ModeSwitch>();
const listeners = new Set<() => void>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
/** The longest a switch waits for its answer: the daemon answers within a few seconds, but a machine that drops never does,
 *  and the chip must not stay closed for good. */
export const MODE_SWITCH_WAIT_MS = 20_000;

export function setModeSwitch(sessionId: string, s: ModeSwitch): void {
  clearTimeout(timers.get(sessionId));
  timers.delete(sessionId);
  if (!s.pending && s.failed === null) states.delete(sessionId);
  else states.set(sessionId, s);
  if (s.pending) timers.set(sessionId, setTimeout(() => setModeSwitch(sessionId, IDLE), MODE_SWITCH_WAIT_MS));
  for (const fn of [...listeners]) fn();
}

/** Every switch forgotten (tests). */
export function resetModeSwitches(): void { for (const id of [...states.keys()]) setModeSwitch(id, IDLE); }

export function modeSwitchOf(sessionId: string): ModeSwitch { return states.get(sessionId) ?? IDLE; }

const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };

export function useModeSwitch(sessionId: string): ModeSwitch {
  return useSyncExternalStore(subscribe, () => modeSwitchOf(sessionId));
}
