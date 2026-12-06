/** External senders: a program outside Ledge on the same machine (a script, a timer) writing to a session or giving it a task
 *  with `--from <name>`. Pure helpers; the fields live on `session.message`, `message.read` and `task.cmd`. */
import { z } from 'zod';
import { backendOf, isArchived, type Session } from './session.js';

/** The longest name a program may give itself. */
export const EXTERNAL_NAME_MAX = 32;
/** A program's name: lowercase letters, digits and dashes, starting with a letter or a digit, so it never reads as a session's name. */
export const ExternalNameSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,31}$/);

const EXTERNAL_PREFIX = 'ext:';
/** The id an external sender is known by inside the daemon, as a giver or a sender: never a session id, which has no colon. */
export const externalId = (name: string): string => `${EXTERNAL_PREFIX}${name}`;
export const isExternalId = (id: string): boolean => id.startsWith(EXTERNAL_PREFIX);
export const externalNameOf = (id: string): string | undefined => isExternalId(id) ? id.slice(EXTERNAL_PREFIX.length) : undefined;
/** How a receiver sees an external sender, in place of a session's name. */
export const externalLabel = (name: string): string => `${name} (hors Ledge)`;

/** The `code` of a refusal: a program's retry key (`--id`) sent again with another recipient or text; the first send stands. */
export const KEY_REUSED = 'key_reused';
/** That refusal's words, in French (the daemon's `reason`, what an agent reads) and English (the CLI in English). */
export const KEY_REUSED_TEXT = {
  fr: (key: string) => `la clé --id ${key} a déjà servi pour un autre envoi (autre destinataire ou autre texte) ; le premier envoi reste : change de clé`,
  en: (key: string) => `key --id ${key} was already used for a different send (another recipient or text); the first send stands: use a new key`
} as const;
/** The `code` of a refusal: the journal of a keyed send's effect could not be written, so no key attests it; resend it. */
export const NOT_SAVED = 'not_saved';
/** That refusal's words, French (the daemon's `reason`) and English, with why the write failed. */
export const NOT_SAVED_TEXT = {
  fr: (why: string) => `Ledge n'a pas pu enregistrer l'envoi sur disque (${why}) : renvoie-le avec la même clé`,
  en: (why: string) => `Ledge could not save the send to disk (${why}): send it again with the same key`
} as const;
/** Why the write failed, read back from the French reason (what the daemon sends), for the CLI to say it in English. */
export const notSavedWhy = (reason: string): string | undefined => {
  const [head, tail] = NOT_SAVED_TEXT.fr('\u0000').split('\u0000') as [string, string];
  return reason.startsWith(head) && reason.endsWith(tail) ? reason.slice(head.length, reason.length - tail.length) : undefined;
};

/** A program's retry key in a rid (`ext:gw:mr118` → `mr118`), the rid itself for any other sender. */
export const retryKeyOf = (by: string, rid: string): string => isExternalId(by) && rid.startsWith(`${by}:`) ? rid.slice(by.length + 1) : rid;

/** How a recipient is reached: Ledge types into it, or OpenRig carries it (a seat); `reason` says why it cannot be, when it cannot. */
export interface Recipient { via: 'ledge' | 'openrig'; reachable: boolean; seat?: string; reason?: string }

/** The OpenRig session name of a seat (`operator-agent@kernel`), when the session is one. */
export const seatOf = (s: Pick<Session, 'source' | 'rig' | 'tmuxSession'>): string | undefined =>
  s.rig?.seat ?? (s.source === 'rig' ? s.tmuxSession ?? undefined : undefined);

/** Whether `ledge send` can reach a session, and how: the same rules and refusal texts as the daemon's broadcast, a seat going through OpenRig. */
export function recipientOf(s: Pick<Session, 'name' | 'source' | 'state' | 'archivedAt' | 'tmuxSession' | 'backend' | 'rig'>): Recipient {
  const ended = s.state === 'exited' || isArchived(s);
  const seat = seatOf(s);
  if (seat) return ended ? { via: 'openrig', reachable: false, seat, reason: `${s.name} s'est terminée : impossible de lui écrire` } : { via: 'openrig', reachable: true, seat };
  if (s.source !== 'launcher' || (!s.tmuxSession && backendOf(s) !== 'omp-rpc')) return { via: 'ledge', reachable: false, reason: `${s.name} n'a pas été lancée par Ledge : impossible de lui écrire` };
  if (ended) return { via: 'ledge', reachable: false, reason: `${s.name} s'est terminée : impossible de lui écrire` };
  return { via: 'ledge', reachable: true };
}
