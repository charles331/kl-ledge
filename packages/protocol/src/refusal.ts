import { z } from 'zod';

/** Why the daemon refused a front's command. Travels as the `code` of an `error`, which stays a free string so that an older front ignores a new one. */
export const RefusalCodeSchema = z.enum(['stale', 'read_only', 'no_prompt', 'not_taken', 'busy', 'unknown_session', 'nothing_to_decide', 'not_offered', 'free_text', 'note_not_typed', 'unavailable', 'invalid', 'attachment_missing', 'attachments_not_accepted',
  /** Issue #2: a project is saved with at least one folder (`folder_required`), and keeps its last one (`last_folder`). */
  'folder_required', 'last_folder',
  /** Issue #15: a name given at launch is taken (nameRefusal). */
  'name_taken',
  /** Issue #64 lot 3 (ModeRefusal): an agent or a mode Ledge does not switch, and a terminal that did not follow. */
  'not_changeable', 'not_changed']);
export type RefusalCode = z.infer<typeof RefusalCodeSchema>;
