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
   * `unknown`: read from a newer daemon, never written.
   */
  phase: z.enum(['running', 'done', 'failed', 'start_failed', 'returning', 'returned', 'stuck', 'unknown']),
  steps: z.array(z.object({ id: z.string(), state: z.enum(['waiting', 'running', 'done', 'failed']).catch('waiting'), ms: z.number().optional(), detail: z.string().optional() })),
  /**
   * Why it did not end well: `prepare_failed`, `no_database`, `not_stopped`, `backup_failed` (the step's `detail` is the backup's own
   * reason: `no_space`, `not_whole`, `changing`…), `install_failed`, `started_meanwhile`, `no_answer`, `interrupted`, `return_failed`,
   * `put_back_failed`, `npm_running`, `changed_by_hand`, `journal_unreadable`, `failed`.
   */
  reason: z.string().optional(),
  /** What `reason` leaves out: of `return_failed` and `put_back_failed`, `no_space` or `not_writable` when it is that; of `not_stopped`, `pid 123`; of `journal_unreadable`, what is missing: `no_package`, `no_database`. */ detail: z.string().optional(),
  backupId: z.string().optional(),
  /**
   * What the person may ask now, empty when nothing; absent from an older daemon. `comeBack` alone with `halfReturned`: the return
   * has begun to move the data or the package, and only itself, made again, leads out; nothing starts OpenRig meanwhile.
   */
  allowed: z.array(z.string()).transform(a => a.filter((x): x is 'retryStart' | 'comeBack' => x === 'retryStart' || x === 'comeBack')).optional(),
  halfReturned: z.literal(true).optional().catch(undefined),
  /** While `halfReturned`: the entries of `backups` a person needs to repair by hand, by their names; one may be gone. `aside`: what the return moved away. */
  kept: z.object({ backup: z.string().optional(), aside: z.string().optional() }).optional().catch(undefined),
  /** The data went back to those of the backup, after a failed update too. `aside`: the entry of `backups` that keeps what was there instead. */
  dataReturned: z.object({ aside: z.string().optional() }).optional().catch(undefined),
  /** The last rigs were to come back and the command that does it failed, twice where OpenRig answers: some may be missing. */ rigsNotBack: z.literal(true).optional().catch(undefined),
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
  /** A newer daemon's phase does not hide the run: a front would offer to begin another. */
  run: OpenRigUpdateRunSchema.extend({ phase: OpenRigUpdateRunSchema.shape.phase.catch('unknown') }).optional().catch(undefined)
});
export type OpenRigUpdateView = z.infer<typeof OpenRigUpdateViewSchema>;

/** A version as npm's registry writes it: it becomes an argument of npm. */
const VersionSchema = z.string().max(64).regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/);
/** A backup's id is the name of a file or a folder, never a path. */
const BackupIdSchema = z.string().min(1).max(255).refine(id => id !== '.' && id !== '..' && !['/', '\\', '\0'].some(c => id.includes(c)), 'not a name');

export const OpenRigUpdateAskSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('read') }),
  /** Asks the registry now. */ z.object({ kind: z.literal('check') }),
  /** `restore` and `noKernel`: how OpenRig is started again, as `daemon.start`. */
  z.object({ kind: z.literal('start'), to: VersionSchema, restore: z.enum(['last', 'none']), noKernel: z.boolean().optional() }),
  /** After `start_failed`: the new version once more, or back to the old one and its data. */
  z.object({ kind: z.literal('retryStart') }), z.object({ kind: z.literal('comeBack') }),
  z.object({ kind: z.literal('backup') }),
  z.object({ kind: z.literal('removeBackup'), id: BackupIdSchema }),
  /** Where a backup is, for a front of that same PC. */ z.object({ kind: z.literal('folder'), id: BackupIdSchema }),
  /** « Me signaler une nouvelle version »: the daily check. */ z.object({ kind: z.literal('notify'), on: z.boolean() })
]);
export type OpenRigUpdateAsk = z.infer<typeof OpenRigUpdateAskSchema>;
/** Whether an ask changes something: one whose machine drops before it answers may have been done. */
export const openRigUpdateActs = (a: OpenRigUpdateAsk): boolean => a.kind !== 'read' && a.kind !== 'check' && a.kind !== 'folder';

export const OpenRigUpdateMessageSchema = z.object({ type: z.literal('openrig.update'), requestId: z.string().min(1).max(100), machineId: z.string().optional(), ask: OpenRigUpdateAskSchema });
export type OpenRigUpdateMessage = z.infer<typeof OpenRigUpdateMessageSchema>;
export const OpenRigUpdateStateSchema = z.object({
  type: z.literal('openrig.updateState'), requestId: z.string(), machineId: z.string().optional(), view: OpenRigUpdateViewSchema.optional(),
  /**
   * What became of an action. `start`, `retryStart`, `comeBack`: `started` (it goes on, `openrig.updateChanged` tells it), `busy`, `refused`
   * (`view.refused` may say why), `no_space` or `failed` (Ledge could not write it down: nothing was done). `backup`: `made`, `busy`, or why not (`no_database`, `no_space`, `not_whole`, `changing`, `failed`).
   * `removeBackup`: `removed`, `not_found`, `kept` (an unfinished update needs it), `busy`. `folder`: `not_found`. `notify`: `saved`.
   */
  result: z.string().optional(),
  /** A backup's folder, to the front that asked for it only. */ folder: z.string().optional(),
  /** Nothing was answered: `failed`, or the fleet's `offline`, `outdated`, `uncertain` (an action whose machine dropped). */ error: z.string().optional()
});
export type OpenRigUpdateState = z.infer<typeof OpenRigUpdateStateSchema>;
/** Each change, to every local front, never to a phone: `detail` and `command` may hold paths of the PC. */
export const OpenRigUpdateChangedSchema = z.object({ type: z.literal('openrig.updateChanged'), machineId: z.string().optional(), view: OpenRigUpdateViewSchema });
export type OpenRigUpdateChanged = z.infer<typeof OpenRigUpdateChangedSchema>;
