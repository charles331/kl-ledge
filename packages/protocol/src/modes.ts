import { z } from 'zod';
import { DecidedBySchema } from './decisions.js';

/** The permission modes Ledge can switch a Claude Code session to (issue #64 lot 3), in its hooks' words: the four Shift+Tab
 *  cycles through. Ledge presses Shift+Tab until the mode line under the input box shows the one asked. */
export const CLAUDE_SWITCH_MODES = ['default', 'acceptEdits', 'plan', 'auto'] as const;
export type ClaudeSwitchMode = (typeof CLAUDE_SWITCH_MODES)[number];

/** Why a mode change was refused or failed (`error` with `request: 'session.mode'`). `not_launched`: a session started without
 *  Ledge; `ended`; `not_changeable`: an agent or a mode Ledge does not switch; `busy`: a dialog covers the input box, or another
 *  change or a typing is under way; `not_changed`: the terminal did not follow (its mode line still shows `mode`). */
export const ModeRefusalSchema = z.enum(['not_launched', 'ended', 'not_changeable', 'busy', 'not_changed']);
export type ModeRefusal = z.infer<typeof ModeRefusalSchema>;

/** `session.mode`: switch a session's permission mode. `by`: set by the phone gateway for a device; left out, the PC. */
export const SessionModeSchema = z.object({ type: z.literal('session.mode'), id: z.string(), mode: z.string().max(40), by: DecidedBySchema.optional() });

/** The answer to the front that asked: the mode the terminal now shows. A failure is an `error` (`request: 'session.mode'`,
 *  `code` a ModeRefusal), and the session's `permissionMode` is the mode its terminal shows. */
export const SessionModeChangedSchema = z.object({ type: z.literal('session.mode.changed'), id: z.string(), mode: z.string().max(40) });

/** A change of a session's mode in its thread (a `notice`, `other`): `to`, in the hooks' words; `by`, who asked it from Ledge
 *  (the PC or a device); left out, it was changed in the terminal. An older front shows the notice's `text`. */
export const ModeChangeSchema = z.object({ to: z.string().max(40), by: DecidedBySchema.optional() });
export type ModeChange = z.infer<typeof ModeChangeSchema>;
