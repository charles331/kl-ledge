import { z } from 'zod';

/** OpenRig's update and the backups of its data (#164). The daemon does the work and tells where it is; a reader takes what it does not
 *  know (a newer daemon's step, reason or phase) without losing the rest. */

/** The steps of an update, in order: everything before `stop` happens while OpenRig works. */
export const OPENRIG_UPDATE_STEPS = ['prepare', 'stop', 'backup', 'install', 'start'] as const;

export const OpenRigUpdateRunSchema = z.object({
  /** The versions. */ from: z.string(), to: z.string(),
  /** Milliseconds, as every date here. */ startedAt: z.number(),
  /**
   * `running`: the steps are being made, or undone after one failed. `done`: the new version answers. `failed`: the old version is in
   * place, as it was. `start_failed`: the new version did not answer; it is for the person to start it again or to come back.
   * `returning`, `returned`: the way back to the old version and its data. `stuck`: OpenRig is stopped, Ledge tries nothing more.
   */
  phase: z.enum(['running', 'done', 'failed', 'start_failed', 'returning', 'returned', 'stuck']),
  steps: z.array(z.object({ id: z.string(), state: z.enum(['waiting', 'running', 'done', 'failed']).catch('waiting'), ms: z.number().optional(), detail: z.string().optional() })),
  /**
   * Why it did not end well: `prepare_failed`, `no_database`, `not_stopped`, `backup_failed` (the step's `detail` is the backup's own
   * reason: `no_space`, `not_whole`, `changing`…), `install_failed`, `started_meanwhile`, `no_answer`, `interrupted`, `return_failed`,
   * `put_back_failed`, `npm_running`, `changed_by_hand`, `journal_unreadable`, `failed`.
   */
  reason: z.string().optional(),
  /** What `reason` leaves out: of `return_failed` and `put_back_failed`, `no_space` or `not_writable` when it is that; of `not_stopped`, `pid 123`. */ detail: z.string().optional(),
  backupId: z.string().optional(),
  /**
   * What the person may ask now, empty when nothing; absent from an older daemon. `comeBack` alone with `halfReturned`: the return
   * has begun to move the data or the package, and only itself, made again, leads out; nothing starts OpenRig meanwhile.
   */
  allowed: z.array(z.string()).transform(a => a.filter((x): x is 'retryStart' | 'comeBack' => x === 'retryStart' || x === 'comeBack')).optional(),
  halfReturned: z.literal(true).optional().catch(undefined),
  /** The end of what npm printed, without the proxy's address. */ output: z.string().optional()
});
export type OpenRigUpdateRun = z.infer<typeof OpenRigUpdateRunSchema>;

/** A backup of OpenRig's data: made by Ledge, by hand, or what a return set aside. */
export const OpenRigBackupEntrySchema = z.object({
  id: z.string(), at: z.number(), bytes: z.number(), by: z.enum(['ledge', 'hand', 'aside']).catch('hand'),
  from: z.string().optional(), to: z.string().optional(), deletable: z.boolean()
});
export type OpenRigBackupEntry = z.infer<typeof OpenRigBackupEntrySchema>;

export const OpenRigUpdateViewSchema = z.object({
  /** The version of the package `rig` leads to. */ installed: z.string().optional(),
  /** The version that answers. */ running: z.string().optional(),
  /** The registry's `latest`, as last read at `checkedAt`. */ latest: z.string().optional(), checkedAt: z.number().optional(),
  /** Whether `latest` is to be offered: a release newer than the installed one. */ available: z.boolean().optional(),
  /** The last check got no answer: `latest` and `checkedAt` are the former ones. */ checkFailed: z.boolean().optional(),
  /** Whether the person wants to be told of a new version (the daily check). */ notify: z.boolean(),
  /**
   * Why Ledge cannot update this OpenRig: `not_installed`, `not_npm`, `not_writable`, `windows`, `unit_outdated`, `other_install` (the
   * running one is not the one `rig` leads to), `no_database`, `no_space`. `command`: what to run by hand.
   */
  refused: z.string().optional(), command: z.string().optional(),
  backups: z.array(OpenRigBackupEntrySchema),
  /** The room the backups and the kept package take. */ bytes: z.number(),
  run: OpenRigUpdateRunSchema.optional().catch(undefined)
});
export type OpenRigUpdateView = z.infer<typeof OpenRigUpdateViewSchema>;
