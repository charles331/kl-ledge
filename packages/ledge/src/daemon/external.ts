import { externalId, externalLabel, externalNameOf, isExternalId, KEY_REUSED, KEY_REUSED_TEXT, LEDGE_GIVER, NOT_SAVED, NOT_SAVED_TEXT, retryKeyOf, type Session } from '@ledge/protocol';
import type { Store } from './store.js';

/** The refusal of a retry key sent again with another recipient or text: the first send stands (spec §5.1). */
export const keyReused = (by: string, rid: string): { reason: string; code: string } => ({ reason: KEY_REUSED_TEXT.fr(retryKeyOf(by, rid)), code: KEY_REUSED });

/** The refusal of a keyed send whose effect's journal could not be written: no key attests it, it may be sent again. */
export const notSaved = (why: string): { reason: string; code: string } => ({ reason: NOT_SAVED_TEXT.fr(why), code: NOT_SAVED });

/** The external sender's display name, from its id (`ext:gw` → `gw (hors Ledge)`), or undefined for a session id. */
export const externalSenderName = (id: string): string | undefined => {
  const name = externalNameOf(id);
  return name === undefined ? undefined : externalLabel(name);
};

/**
 * Why a message claiming an external sender does not hold together, or undefined when it does: `external` set means `from`
 * (or `by`) is that name's id, and an `ext:` id never comes without its `external`. A session cannot pass for a program, nor
 * a program for another one.
 */
export function checkExternal(msg: { external?: string; from?: string; by?: string }): string | undefined {
  const who = msg.from ?? msg.by;
  if (msg.external !== undefined) return who === externalId(msg.external) ? undefined : `l'expéditeur ne correspond pas à --from ${msg.external}`;
  return who !== undefined && isExternalId(who) ? 'un programme hors Ledge se nomme avec --from' : undefined;
}

/** The names a live session answers to: its Ledge name and its OpenRig seat, any case. */
const namesOf = (s: Session): string[] => [s.name, ...(s.rig?.seat ? [s.rig.seat] : [])].map(n => n.toLowerCase());

/** Why a program may not call itself `name`: a live session's or a seat's name (any case), or Ledge's own. */
export function externalRefusal(store: Pick<Store, 'all'>, name: string): string | undefined {
  const n = name.toLowerCase();
  const taken = n === LEDGE_GIVER || store.all().some(s => s.state !== 'exited' && namesOf(s).includes(n));
  return taken ? `le nom ${name} est déjà celui d'une session ou d'un siège` : undefined;
}
