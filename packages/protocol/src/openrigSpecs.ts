import { z } from 'zod';
import { RigNameSchema, RigSpecMemberSchema, RigSpecPodSchema } from './openrig.js';

/** « OpenRig › Spécifications » (#164): every spec of a machine, each one its file. A front names a spec by its `id` only, never by a
 *  path; the machine's Ledge refuses an id that is not in its current list. */
const ReqIdSchema = z.string().min(1).max(100);
/** The first 16 hexadecimal digits of the SHA-256 of the file's real path: two specs of one name have two ids. */
export const SpecIdSchema = z.string().regex(/^[0-9a-f]{16}$/);

/** `repo`: a project folder's `openrig/*.yaml`; `user`: the person's OpenRig library; `builtin`: shipped with OpenRig; `ledge`: the
 *  coordinator's own; `agent`: an agent spec of the library. */
export const SpecGroupSchema = z.enum(['repo', 'user', 'builtin', 'ledge', 'agent']);
export type SpecGroup = z.infer<typeof SpecGroupSchema>;
export const SpecEntrySchema = z.object({
  id: SpecIdSchema, name: z.string(), group: SpecGroupSchema, path: z.string(),
  /** The name of the project whose folder holds it. */ project: z.string().optional(),
  /** When the file last changed, in milliseconds. */ mtime: z.number().optional(),
  /** Why Ledge cannot read it: `too_large`, `no_access`, `not_a_rig_spec`, or the YAML parser's words with their `line`. */
  unreadable: z.object({ line: z.number().int().optional(), message: z.string() }).optional()
});
export type SpecEntry = z.infer<typeof SpecEntrySchema>;

/** A seat of a spec: `agent` is the short name of the role it runs, `ref` its `agent_ref` and `cwd` its folder, both as written. */
export const SpecMemberSchema = RigSpecMemberSchema.extend({ ref: z.string().optional(), cwd: z.string().optional() });
export const SpecPodSchema = RigSpecPodSchema.extend({ members: z.array(SpecMemberSchema) });
export type SpecPod = z.infer<typeof SpecPodSchema>;

/** What OpenRig said of a spec at `at` (milliseconds, taken before it was asked). `stages`: only those it reported, none for a `validate`. */
export const SpecCheckSchema = z.object({
  kind: z.enum(['validate', 'plan']), at: z.number(), ok: z.boolean(),
  stages: z.array(z.string()), errors: z.array(z.string()), warnings: z.array(z.string())
});
export type SpecCheck = z.infer<typeof SpecCheckSchema>;
export const SpecDetailSchema = z.object({
  entry: SpecEntrySchema, /** The file's text, empty when it could not be read. */ yaml: z.string(), pods: z.array(SpecPodSchema),
  /** The rig's `permission_policy`, as written. */ policy: z.string().optional(),
  /** The different folders its seats start in, absolute unless they hold a variable only OpenRig resolves. */ folders: z.array(z.string()),
  /** The last check since Ledge started; one of a kind this reader does not know is read as none. */ checked: SpecCheckSchema.optional().catch(undefined)
});
export type SpecDetail = z.infer<typeof SpecDetailSchema>;
/** `library`: whether OpenRig's library could be read (`stopped`: OpenRig must run for that); otherwise only the
 *  repositories' specs are listed, with those of the library that were read when only a part of it was not (`failed`). */
export const SpecListSchema = z.object({
  /** An entry of a group this reader does not know is left out, so that a newer daemon never hides the others. */
  specs: z.array(SpecEntrySchema.nullable().catch(null)).transform(all => all.filter((e): e is SpecEntry => e !== null)),
  library: z.enum(['ok', 'stopped', 'failed']).catch('failed'), searchRepos: z.boolean(),
  /** The projects with a folder that did not answer in time: their specs are missing, incomplete or as last read. Absent when none. */
  unread: z.array(z.string()).optional()
});
export type SpecList = z.infer<typeof SpecListSchema>;

const ask = { requestId: ReqIdSchema, machineId: z.string().optional() };
const answer = { requestId: z.string(), machineId: z.string().optional() };

// `openrig.specList` is also the older answer to `openrig.specs` (openrig.ts), in the other direction: this one is only ever an ask.
export const OpenRigSpecListAskSchema = z.object({ type: z.literal('openrig.specList'), ...ask });
export type OpenRigSpecListAsk = z.infer<typeof OpenRigSpecListAskSchema>;
/** `error`: `failed`, or the fleet's `offline` / `outdated`. */
export const OpenRigSpecListedSchema = z.object({ type: z.literal('openrig.specListed'), ...answer, list: SpecListSchema.optional(), error: z.string().optional() });
export type OpenRigSpecListed = z.infer<typeof OpenRigSpecListedSchema>;

export const OpenRigSpecDetailAskSchema = z.object({ type: z.literal('openrig.specDetail'), ...ask, id: SpecIdSchema });
export type OpenRigSpecDetailAsk = z.infer<typeof OpenRigSpecDetailAskSchema>;
/** `error`: `unknown_spec` (not in the machine's current list), `failed`, or the fleet's. */
export const OpenRigSpecDetailedSchema = z.object({ type: z.literal('openrig.specDetailed'), ...answer, detail: SpecDetailSchema.optional(), error: z.string().optional() });
export type OpenRigSpecDetailed = z.infer<typeof OpenRigSpecDetailedSchema>;

/** Runs `rig spec validate`, which records nothing. */
export const OpenRigSpecValidateSchema = z.object({ type: z.literal('openrig.specValidate'), ...ask, id: SpecIdSchema });
export type OpenRigSpecValidate = z.infer<typeof OpenRigSpecValidateSchema>;
/** `check` absent: nothing is known of the spec, neither good nor bad. `error`: `unknown_spec`, `not_a_rig_spec` (an agent's),
 *  `not_installed`, `failed` (OpenRig gave no verdict), or the fleet's. */
export const OpenRigSpecValidatedSchema = z.object({ type: z.literal('openrig.specValidated'), ...answer, check: SpecCheckSchema.optional(), error: z.string().optional() });
export type OpenRigSpecValidated = z.infer<typeof OpenRigSpecValidatedSchema>;

/** Whether this machine's Ledge looks for `openrig/*.yaml` in the projects' folders (on by default, kept by its daemon). */
export const OpenRigSpecSearchSchema = z.object({ type: z.literal('openrig.specSearch'), ...ask, on: z.boolean() });
export type OpenRigSpecSearch = z.infer<typeof OpenRigSpecSearchSchema>;
export const OpenRigSpecSearchedSchema = z.object({ type: z.literal('openrig.specSearched'), ...answer, ok: z.boolean(), searchRepos: z.boolean().optional(), error: z.string().optional() });
export type OpenRigSpecSearched = z.infer<typeof OpenRigSpecSearchedSchema>;

/** Copies a team spec with its folder into the owner's library on that machine, under `name`, which no spec there may have. */
export const OpenRigSpecDuplicateSchema = z.object({ type: z.literal('openrig.specDuplicate'), ...ask, id: SpecIdSchema, name: RigNameSchema });
export type OpenRigSpecDuplicate = z.infer<typeof OpenRigSpecDuplicateSchema>;
/** `specId`: the copy's id in the list; `path`: its folder; `depends`: what it still names outside that folder (roles, folders its seats
 *  start in), absolute paths.
 *  `error`: `unknown_spec`, `not_a_rig_spec` (an agent's), `unreadable`, `invalid_name` (also `build`, `dist` and the like, which
 *  OpenRig's library does not enter), `exists` (a spec or a folder has that name),
 *  `link` (its folder holds a link or a special file), `too_large` (over 5 MB, 500 files or 500 folders, or a YAML too big to read),
 *  `needs_files` (a file alone in a library that names others beside it), `not_read` (its folder does not answer), `busy`,
 *  `daemon_stopped`, `not_installed`, `failed`, the fleet's `offline` / `outdated` / `uncertain`, or what `rig` said. */
export const OpenRigSpecDuplicatedSchema = z.object({ type: z.literal('openrig.specDuplicated'), ...answer, ok: z.boolean(), specId: z.string().optional(), path: z.string().optional(), depends: z.array(z.string()).optional(), error: z.string().optional() });
export type OpenRigSpecDuplicated = z.infer<typeof OpenRigSpecDuplicatedSchema>;

/** Takes one of the owner's own specs, under `~/.openrig/specs`, out of OpenRig's library. */
export const OpenRigSpecRemoveSchema = z.object({ type: z.literal('openrig.specRemove'), ...ask, id: SpecIdSchema });
export type OpenRigSpecRemove = z.infer<typeof OpenRigSpecRemoveSchema>;
/** `kept`: where the spec's text is now, beside the rest of its folder, which stays (OpenRig itself deletes the spec's file).
 *  `error`: `unknown_spec`, `not_a_rig_spec` (an agent's), `not_yours` (not under `~/.openrig/specs`), `not_listed` (OpenRig does not
 *  know it, as when it does not parse), `changed` (its file was written meanwhile), `not_read`, `busy`, `daemon_stopped`, `not_installed`,
 *  `uncertain` (OpenRig may have done it or may still do it: `kept` is there), `failed`, the fleet's, or what `rig` said. */
export const OpenRigSpecRemovedSchema = z.object({ type: z.literal('openrig.specRemoved'), ...answer, ok: z.boolean(), kept: z.string().optional(), error: z.string().optional() });
export type OpenRigSpecRemoved = z.infer<typeof OpenRigSpecRemovedSchema>;
