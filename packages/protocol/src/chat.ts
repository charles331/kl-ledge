import { z } from 'zod';
import { ActionRiskSchema } from './actions.js';

/** #40, #62: the chat and its cards left Ledge; what stays here is the action registry's row (`ChatAction`), shared by the
 *  daemon's actions and the operator's point, and the few words the session cards still use. */

/** The most rows one plan may hold: a registry action's `max` stays within it. */
export const MAX_PROPOSALS = 8;

/** How a session ended when it was closed: its agent exited on its own, or was killed. */
export type CloseHow = 'exit' | 'killed';

/** A row's display words (action registry spec §5.1), by action, each at most 300 characters: what a front fills its own
 *  copy with, `summary` its fallback. session.* `session` (its name); session.model `model`, `effort`; session.decide
 *  `decision` (accept | deny), `kind` (permission | diff | plan), `note`; task.* `task` (its title), `owner` (who holds it), task.cancel `reason`, task.pass `session` (who gets it), `note`;
 *  rig.act `kind`, `rig`; rig.seats `rig`, `role`, `count`, `from` (the count now). */
export const ActionVarsSchema = z.record(z.string().max(40), z.string().max(300));
export const DETAIL_MAX = 4000;
/** Why a row was refused or failed (`cut`: a request the card shows cut, accepted only in the session), for a front's own words (`error` stays the daemon's text, for the log): a string on the
 *  wire, so a code a front does not know yet reads as `failed`. */
export const ACTION_ERROR_CODES = [
  'unknown', 'ambiguous', 'read_only', 'exited', 'running', 'archived', 'not_archived', 'no_terminal', 'same_model', 'no_request',
  'in_session', 'no_note', 'closed', 'holder',
  'changed', 'cut', 'not_decision', 'failed', 'unchanged', 'not_running'
] as const;
export type ActionErrorCode = (typeof ACTION_ERROR_CODES)[number];
/** A row of the chat's generic card (action registry spec §5.1): an action the daemon resolved, ready to apply. `action` is a
 *  registry id, a plain string here so a front older than the daemon still draws a newer one from its `summary` (§5.2); `args`
 *  are resolved (ids, never names), what the daemon applies; `summary` the daemon's one line in French; `vars` its words, for
 *  a front's own language; `detail` what to read in full before confirming (a pending request, verbatim), `detailCut` when it
 *  had to be shortened (the front says so, and sends to the session); `session` the target, for a link. No `state`:
 *  proposed; `done`: applied; `denied`: « Refuser », the session's request answered with deny instead (session.decide only);
 *  `doneAt` set on both. `refused`: nothing was sent (its target changed or went since the card), `failed`: sent, and it went wrong;
 *  `code` says why, `error` too in the daemon's words. */
export const ChatActionStateSchema = z.enum(['running', 'done', 'denied', 'failed', 'refused']);
export const ChatActionSchema = z.object({
  action: z.string().min(1).max(40), args: z.record(z.unknown()), summary: z.string().min(1).max(300), vars: ActionVarsSchema.optional(),
  detail: z.string().max(DETAIL_MAX).optional(), detailCut: z.literal(true).optional(),
  risk: ActionRiskSchema, session: z.string().optional(),
  /** The sessions an OpenRig step stops, whole (`vars.seats` is cut for the screen): the step is refused if they changed before it applies. */
  cuts: z.array(z.string().max(200)).max(500).optional(),
  state: ChatActionStateSchema.optional(), doneAt: z.string().datetime().optional(), error: z.string().optional(), code: z.string().max(40).optional()
});
export type ChatAction = z.infer<typeof ChatActionSchema>;
