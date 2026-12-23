import { z } from 'zod';

/** « OpenRig › Topologie » (#164, lot 3): what the person does to one agent's seat. Messages of their own, not OpenRig's actions,
 *  which the phone relays. */
const ReqIdSchema = z.string().min(1).max(100);
/** The longest text written to a seat's terminal. */
export const SEAT_TEXT_MAX = 20_000;
const SeatNameSchema = z.string().min(1).max(200);

export const SeatAskSchema = z.discriminatedUnion('kind', [
  /** What the seat is, for its panel: started by OpenRig or not, stopped or not. */ z.object({ kind: z.literal('read') }),
  /** The end of its terminal's screen: read, never resized, kept or logged. */ z.object({ kind: z.literal('capture') }),
  /** Text typed into its terminal; no task is created. */ z.object({ kind: z.literal('write'), text: z.string().max(SEAT_TEXT_MAX).refine(t => t.trim().length > 0) }),
  /** The tasks a stop would move to the seat `to`; nothing changes. */ z.object({ kind: z.literal('plan'), to: SeatNameSchema }),
  /** Its tasks moved first, exactly as the `plan` listed them, or left on it by an explicit `leave`. */
  z.object({ kind: z.literal('stop'), tasks: z.union([z.object({ to: SeatNameSchema, plan: z.string().min(1).max(100) }), z.literal('leave')]) }),
  /** A new conversation, with or without its last exchanges. */ z.object({ kind: z.literal('fresh'), recap: z.boolean() }),
  /** `now` stops the agent and launches it again; `next` only saves the model. */
  z.object({ kind: z.literal('model'), model: z.string().max(200).regex(/^[A-Za-z0-9][A-Za-z0-9._:/@[\]-]*$/), when: z.enum(['next', 'now']) }),
  /** Brings a stopped seat back, on its conversation. */ z.object({ kind: z.literal('launch') })
]);
export type SeatAsk = z.infer<typeof SeatAskSchema>;

/** Why a gesture did not go through. A reason from a newer daemon is read as `failed`. */
export const SeatReasonSchema = z.enum([
  /** Another OpenRig action runs. */ 'busy', /** OpenRig did not start this agent: it refuses to stop it. */ 'adopted', /** The agent does not run. */ 'not_live',
  /** The tasks or the agent are no longer those shown. */ 'changed', /** A task cannot move (`tasks` says which). */ 'skipped',
  /** Its terminal waits for an answer: nothing was typed. */ 'prompt_open', /** Sent, but OpenRig could not say what came of it. */ 'unconfirmed',
  /** It waits for someone in its terminal, or only a shell is there: it does not work. */ 'attention', /** Typing protection: OpenRig refuses to stop it. */ 'protected',
  'unknown_seat', /** Two rigs of one name have this seat: whom OpenRig would reach is not known. */ 'ambiguous', 'no_snapshot', /** The agent itself finds no such conversation to resume. */ 'no_conversation', /** This OpenRig lacks the command. */ 'too_old', 'failed'
]);
export type SeatReason = z.infer<typeof SeatReasonSchema>;

export const SeatTaskSchema = z.object({
  id: z.string(), title: z.string(), /** Begun by the agent. */ claimed: z.boolean(),
  /** Why it does not move, or what changed, in OpenRig's words. */ skipped: z.string().optional()
});
export type SeatTask = z.infer<typeof SeatTaskSchema>;

export const SeatAnswerSchema = z.object({
  ok: z.boolean(), reason: SeatReasonSchema.catch('failed').optional(),
  /** Whether the agent is stopped now; `false` only when it works. Absent when neither is known, or for a gesture that does not touch it. */ stopped: z.boolean().optional(),
  /** `read`: OpenRig did not start this agent, so refuses to stop it. */ adopted: z.boolean().optional(),
  /** `capture`: the screen, and when it was read (ms). */ text: z.string().optional(), at: z.number().optional(),
  /** `plan`: what `stop` gives back. */ plan: z.string().optional(),
  /** `plan`: the tasks it would move. `stop`: those that moved, and with `skipped` those that did not. */ tasks: z.array(SeatTaskSchema).optional(),
  /** `fresh`: what became of the last exchanges asked for. */ recap: z.enum(['given', 'none', 'unconfirmed']).optional().catch(undefined),
  /** `plan` and `stop`: reminders an outside tool set for this seat, which do not move and hold nothing back. */ reminders: z.array(z.object({ id: z.string(), policy: z.string() })).optional(),
  /** `stop`: tasks that came between the move and the stop, left on the stopped seat. */ late: z.array(SeatTaskSchema).optional(),
  /** `fresh`, `launch` and `model` now: the conversation the agent is on; absent when OpenRig does not say. */ conversation: z.enum(['same', 'new']).optional().catch(undefined)
});
export type SeatAnswer = z.infer<typeof SeatAnswerSchema>;

export const OpenRigSeatAskSchema = z.object({
  type: z.literal('openrig.seatAsk'), requestId: ReqIdSchema, machineId: z.string().optional(),
  /** The full session name (`member@rig`): two teams may have a seat of the same short name. */ seat: SeatNameSchema, ask: SeatAskSchema
});
export type OpenRigSeatAsk = z.infer<typeof OpenRigSeatAskSchema>;
export const OpenRigSeatAnswerSchema = z.object({
  type: z.literal('openrig.seatAnswer'), requestId: z.string(), machineId: z.string().optional(),
  answer: SeatAnswerSchema.optional(), /** The fleet's: `offline`, `outdated`, `uncertain`. */ error: z.string().optional()
});
export type OpenRigSeatAnswer = z.infer<typeof OpenRigSeatAnswerSchema>;
