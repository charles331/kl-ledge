/**
 * The words the person's gestures leave in OpenRig's journals (#162, #217): the text Ledge gives when the person typed no reason, kept
 * here for the code that sends it and the code that reads it back, and the forms OpenRig 0.8.1's mission control writes around it
 * (daemon/dist/domain/mission-control/mission-control-write-contract.js).
 */

export const REASSIGNED = 'Ledge : réassignée par la personne';
export const LIFTED = 'Ledge : attente levée';
export const CANCELED = 'Ledge : annulée par la personne';
/** News to the person marked as read. */
export const SEEN = 'seen in Ledge';
const LIFTED_WHY = `${LIFTED} — `;
/** A lifted wait's decision, with the person's reason when they typed one. */
export const liftedWords = (reason: string): string => (reason ? `${LIFTED_WHY}${reason}` : LIFTED);

/** Who OpenRig records for its primary user's acts, Ledge's included: it does not name them (`UNATTRIBUTED_ACTOR`, queue-repository.js). */
export const UNNAMED_PERSON = 'human@host';

/** What mission control adds when someone else than the person asked settles their row (`asActor`). */
const ON_BEHALF = /; by (?:someone at the terminal OpenRig can't name \(\S+\), unattributed|\S+, the primary user at the terminal|\S+, a registered person|\S+, a network member's agent(?: associated with .+)?), on \S+'s (?:ask|update)$/;
/** A verb on a row (drop, hold, approve…), its reason in brackets when there is one. */
const VERB = /^mission-control:[a-z_-]+(?: \((.*)\))?$/s;
/** A wait on something outside the queue lifted, with its decision. Only these waits have the form: `resolve` on a person's writes the decision alone. */
const SETTLED = /^Blocker (?:external|auth|fold):.+? resolved: (.*)$/s;

const inForm = (note: string): RegExpExecArray | null => VERB.exec(note) ?? SETTLED.exec(note);
export const isGesture = (note: string): boolean => inForm(note.replace(ON_BEHALF, '')) !== null;

/** What someone typed in a note of the journal, out of mission control's forms and of Ledge's own text; null when they typed nothing. */
export function typedIn(note: string): string | null {
  const bare = note.replace(ON_BEHALF, ''), form = inForm(bare);
  const said = form ? form[1] ?? '' : bare;
  if (said === LIFTED || said === CANCELED || said === SEEN) return null;
  return (said.startsWith(LIFTED_WHY) ? said.slice(LIFTED_WHY.length) : said).trim() || null;
}

/** The reasons OpenRig gives a reroute by itself (0.8.1): `rig queue fallback` with none, a node or a pod removed, a wake nobody took. */
const OWN_REROUTE = /^(?:manual|explicit fallback while (?:removing node|shrinking pod) \S+|unaccepted wake escalation uses a local carrier; .*)$/;
/** A reroute in a row's journal (`rig queue fallback`), with the reason typed for it. */
export function rerouteIn(note: string): { from: string; to: string; reason?: string } | null {
  const m = /^fallback-routed: (\S+) → (\S+) \((.*)\)$/s.exec(note);
  if (!m) return null;
  const reason = m[3]!.trim();
  return { from: m[1]!, to: m[2]!, ...(reason && reason !== REASSIGNED && !OWN_REROUTE.test(reason) ? { reason } : {}) };
}
