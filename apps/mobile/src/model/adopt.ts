// « Rattacher à Ledge » on the phone (docs/mockups/ledge-rattacher.html s10, complement ledge-rattacher-complement.md).
import type { AdoptFailure, PhoneSession } from '@ledge/protocol';

/** Why a session's last adoption did not happen, and the session's state when it came. */
export interface AdoptFailed { reason: AdoptFailure; state: PhoneSession['state'] | undefined; /** A failed resume: the code the resumed agent quit with, when the PC knows it. */ exitCode?: number }

/** A failure the card keeps showing (complement §5): a failed resume while the session stays ended, any other until the
 *  session's state moves on from the one it had. */
export function currentFailure(f: AdoptFailed | undefined, state: PhoneSession['state']): AdoptFailed | null {
  if (!f) return null;
  if (f.reason === 'resume_failed') return state === 'exited' ? f : null;
  return f.state === undefined || f.state === state ? f : null;
}
