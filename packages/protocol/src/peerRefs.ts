/** What a thread item, a task or a task's answer says about another machine (spec 2026-12-02-cross-machine-sessions): kept
 *  apart from peer.ts, which reads tasks.ts, so tasks.ts and thread.ts can use them without an import cycle. */
import { z } from 'zod';

/** A send kept in this daemon's outbox: its machine's address, and why it waits (the link down, or up but not answered yet). */
export const PeerHeldSchema = z.object({ machine: z.string().max(80), why: z.enum(['down', 'late']) });
export type PeerHeld = z.infer<typeof PeerHeldSchema>;

/** Why a send was given up before it reached its machine: past its wait, an identity change the user chose to drop, its
 *  machine removed, or a task whose result expired there. `address` is the recipient as written, `machine` its machine.
 *  `days`, with `expired`: how long it waited, 7 days towards a declared machine and 30 towards a declaring one. */
export const PEER_DROPS = ['expired', 'identity', 'removed', 'task_expired'] as const;
export const PeerDroppedSchema = z.object({ code: z.enum(PEER_DROPS), address: z.string().max(300), machine: z.string().max(80),
  days: z.number().int().positive().max(365).optional() });
export type PeerDropped = z.infer<typeof PeerDroppedSchema>;

/** On the owner's machine, a task's giver on another one: that daemon, its address there, and the id of the giver's copy. */
export const GiverMachineSchema = z.object({ daemonId: z.string().regex(/^[0-9a-f]{32}$/), name: z.string().max(80), task: z.string().max(40) });
export type GiverMachine = z.infer<typeof GiverMachineSchema>;
/** On the giver's machine, its copy of a task given to another one: the link it went by (`out:<entry>` or `in:<daemonId>`)
 *  and that machine's address. */
export const OwnerMachineSchema = z.object({ link: z.string().max(120), name: z.string().max(80) });
export type OwnerMachine = z.infer<typeof OwnerMachineSchema>;
