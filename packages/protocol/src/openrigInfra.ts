import { z } from 'zod';

/** « OpenRig › Infrastructure » (#164): what keeps OpenRig running on a machine, and the end of its log. Every part is optional and
 *  an unknown value is read as unknown, so that one failed read or a newer daemon never hides the rest. */
const ReqIdSchema = z.string().min(1).max(100);

export const InfraSupervisionSchema = z.object({
  kind: z.enum(['unit', 'scope', 'session', 'ledge', 'none', 'unknown']).catch('unknown'), // none: no daemon runs
  unitInstalled: z.boolean(), pid: z.number().int().optional()
});
export type InfraSupervision = z.infer<typeof InfraSupervisionSchema>;
export const InfraDaemonSchema = z.object({
  state: z.enum(['ready', 'starting', 'unknown']).catch('unknown'), lagMs: z.number().optional(), node: z.string().optional()
});
export type InfraDaemon = z.infer<typeof InfraDaemonSchema>;
export const InfraTmuxSchema = z.object({
  state: z.enum(['ok', 'degraded', 'unknown']).catch('unknown'), sessions: z.number().int().optional(),
  inLedge: z.boolean().nullable() // null: could not be read
});
export type InfraTmux = z.infer<typeof InfraTmuxSchema>;
export const InfraFindingSchema = z.object({
  id: z.string(), detector: z.string(),
  severity: z.enum(['info', 'warning', 'critical']).catch('info'), status: z.enum(['active', 'indeterminate']).catch('indeterminate'),
  summary: z.string().max(500), seat: z.string().optional(), rig: z.string().optional()
});
export type InfraFinding = z.infer<typeof InfraFindingSchema>;
export const OpenRigInfraSchema = z.object({
  at: z.string(),
  /** The machine's system, by name only: its own words would carry a kernel version. `windows` is Windows without WSL; a reader from before it takes it as absent. */
  system: z.enum(['wsl2', 'linux', 'macos', 'windows', 'other']).optional().catch(undefined),
  supervision: InfraSupervisionSchema.optional(), daemon: InfraDaemonSchema.optional(), tmux: InfraTmuxSchema.optional(),
  health: z.object({ findings: z.array(InfraFindingSchema).max(50), stuckOpen: z.number().int().nullable() }).optional(),
  usage: z.object({ hours: z.number(), seats: z.array(z.object({ seat: z.string(), tokens: z.number() })).max(5), unknown: z.number().int() }).optional(),
  /** Parts that were asked for and could not be read. */ failed: z.array(z.string())
});
export type OpenRigInfra = z.infer<typeof OpenRigInfraSchema>;

export const OpenRigInfraAskSchema = z.object({ type: z.literal('openrig.infra'), requestId: ReqIdSchema, machineId: z.string().optional() });
export type OpenRigInfraAsk = z.infer<typeof OpenRigInfraAskSchema>;
export const OpenRigInfraStateSchema = z.object({
  type: z.literal('openrig.infraState'), requestId: z.string(), machineId: z.string().optional(),
  infra: OpenRigInfraSchema.optional(), error: z.string().optional()
});
export type OpenRigInfraState = z.infer<typeof OpenRigInfraStateSchema>;
export const OpenRigLogSchema = z.object({ type: z.literal('openrig.log'), requestId: ReqIdSchema, machineId: z.string().optional() });
export type OpenRigLog = z.infer<typeof OpenRigLogSchema>;
export const OpenRigLogTextSchema = z.object({
  type: z.literal('openrig.logText'), requestId: z.string(), machineId: z.string().optional(),
  text: z.string().optional(), error: z.string().optional()
});
export type OpenRigLogText = z.infer<typeof OpenRigLogTextSchema>;
