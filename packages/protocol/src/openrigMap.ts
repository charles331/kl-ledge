import { z } from 'zod';
import { BoardSentSchema } from './openrig.js';

/** « OpenRig › Topologie » (#164, lot 3): one read of a machine's teams, their links and the open tasks between agents. Times are ms.
 *  A task is told by its title, never by its message's text. */
const ReqIdSchema = z.string().min(1).max(100);

export const MapSeatSchema = z.object({
  /** The full session name (`dev-back@team`), as links, tasks and gestures name it. */ seat: z.string(), /** `dev.back` */ name: z.string(),
  runtime: z.string(), /** Absent when OpenRig does not say. */ model: z.string().optional(),
  /** The model saved for its next start, only when its agent is seen to run on another, which `model` then is. Absent, `model` is the saved one. */ savedModel: z.string().optional(),
  /** OpenRig's words for its session and its activity. */ status: z.string(), activity: z.string(),
  /** Stopped on purpose. */ stopped: z.boolean(), attention: z.boolean().optional()
});
export type MapSeat = z.infer<typeof MapSeatSchema>;

export const MapTeamSchema = z.object({
  rig: z.string(), status: z.string(), seats: z.array(MapSeatSchema),
  /** Between two of its seats; `kind` is OpenRig's label (`delegates_to`, `escalates_to`…). None when they could not be read. */
  links: z.array(z.object({ from: z.string(), to: z.string(), kind: z.string() }))
});
export type MapTeam = z.infer<typeof MapTeamSchema>;

export const MapTaskSchema = z.object({
  id: z.string(), title: z.string(), /** Seats, or a person (`ledge@external`). */ from: z.string(), to: z.string(), /** OpenRig's word. */ state: z.string(),
  /** What keeps it from moving: let go by its agent, put on hold, or waiting for the person. */
  kind: z.enum(['stalled', 'held', 'permission', 'question']).optional().catch(undefined),
  /** Since when it is so. */ since: z.number(), /** `held`: when OpenRig looks at it again. */ until: z.number().optional(),
  /** #217: what the person sent its agent, not seen back at work since, as its card on Missions says it. Never on a task that waits on
   *  the person. */ sent: BoardSentSchema.optional().catch(undefined),
  /** Its card on Missions, when it has one. */ card: z.string().optional()
});
export type MapTask = z.infer<typeof MapTaskSchema>;

export const OpenRigMapSchema = z.object({
  /** When it was read. */ at: z.number(), /** OpenRig is stopped: this is the last map read before. */ stale: z.literal(true).optional(),
  teams: z.array(MapTeamSchema), tasks: z.array(MapTaskSchema), /** Tasks were left out: there are too many. */ partial: z.literal(true).optional()
});
export type OpenRigMap = z.infer<typeof OpenRigMapSchema>;

export const OpenRigMapAskSchema = z.object({ type: z.literal('openrig.map'), requestId: ReqIdSchema, machineId: z.string().optional() });
export type OpenRigMapAsk = z.infer<typeof OpenRigMapAskSchema>;
export const OpenRigMapStateSchema = z.object({
  type: z.literal('openrig.mapState'), requestId: z.string(), machineId: z.string().optional(), map: OpenRigMapSchema.optional(),
  /** `absent` no OpenRig, `stopped` with no last map to show, `unreachable` it does not answer, `failed`, or the fleet's `offline` / `outdated`. */
  error: z.string().optional()
});
export type OpenRigMapState = z.infer<typeof OpenRigMapStateSchema>;
