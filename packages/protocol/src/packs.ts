import { z } from 'zod';
import { ImageMimeSchema } from './attachments.js';

/** Packs: a folder of `~/.ledge/packs` holding images and one `pack.json`, which change Ledge's look. A pack never carries code. */

/** A pack's id is its folder's name. */
export const PACK_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
export const PackIdSchema = z.string().regex(PACK_ID);
/** An image is named by its file alone: no folder, so a manifest cannot point outside its pack. SVG and GIF are left out. */
export const PackFileSchema = z.string().max(100).regex(/^[A-Za-z0-9_][A-Za-z0-9._-]*\.(png|webp|jpe?g)$/i);

/** Encoded size of one image (its base64 fits a 4 MB frame) and of all of a pack's images together (bytes). */
export const PACK_IMAGE_MAX = 2_000_000;
export const PACK_TOTAL_MAX = 12_000_000;
/** The longest side of an image (pixels): a small file can still unfold into a huge picture. */
export const PACK_SIDE_MAX = 4_096;
export const PACK_MANIFEST_MAX = 64_000;
/** Folders read under `~/.ledge/packs`. */
export const PACKS_MAX = 50;

const HexSchema = z.string().regex(/^#[0-9a-f]{6}$/i);
/** The colours of one theme: `base` is the main background every surface is drawn from, `coral` the brand's colour. */
export const PackColorsSchema = z.object({ base: HexSchema, coral: HexSchema });
/** A tool's mascot: `rest` in every state, `working` in its place while the agent works; `backdrop` behind that agent's thread and
 *  terminal, in place of the surfaces' image. */
export const PackMascotSchema = z.object({ rest: PackFileSchema, working: PackFileSchema.optional(), backdrop: PackFileSchema.optional() });
export const PACK_FAMILY_MAX = 8;
/** One mascot for all of a tool's agents, or a family: each agent keeps the same member of it, picked from its id. */
const mascot = z.union([PackMascotSchema, z.array(PackMascotSchema).min(1).max(PACK_FAMILY_MAX)]).optional();
const file = PackFileSchema.optional();
export const PACK_PROPS_MAX = 8;
/** The Atelier's scenery. `floor`: the ground under every table; `clouds`: drift over it, under the tables, so its four
 *  edges must join; `zone`: a project's place, `table`: its table (both stretch with the
 *  agents, their corners kept); `plaque`: the sign with its name and counts,
 *  whose ends are kept; `note`: the paper of an agent's sheet on the table, `ink` the colour of its text;
 *  `message`: what flies from an agent to another with a message, drawn pointing right; `props`: what stands in the plants' place. `walls` and `chairs`: false takes them away. */
export const PackAtelierSchema = z.object({ floor: file, clouds: file, zone: file, table: file, plaque: file, note: file, ink: HexSchema.optional(), message: file, props: z.array(PackFileSchema).max(PACK_PROPS_MAX).optional(), walls: z.boolean().optional(), chairs: z.boolean().optional() });

/** `pack.json`. Everything but the name is optional: what is missing keeps Ledge's own look. Keys this version does not know are dropped. */
export const PackManifestSchema = z.object({
  /** The format's version. */ ledgePack: z.literal(1),
  name: z.string().trim().min(1).max(40).regex(/^[^\p{Cc}\p{Cf}]*$/u),
  /** A theme without colours keeps Ledge's. */ palette: z.object({ dark: PackColorsSchema.optional(), light: PackColorsSchema.optional() }).optional(),
  mascots: z.object({ claude: mascot, codex: mascot, cursor: mascot, omp: mascot, agy: mascot }).optional(),
  /** What stands for each tool where Ledge draws its logo: lists, tabs, the launch window. Square, read at 12 to 16 pixels. */
  icons: z.object({ claude: file, codex: file, cursor: file, omp: file, agy: file }).optional(),
  surfaces: z.object({ frame: file, explorer: file, thread: file, terminal: file }).optional(),
  atelier: PackAtelierSchema.optional()
});
export type PackManifest = z.infer<typeof PackManifestSchema>;

/** The images a manifest names, each once. */
export function packFiles(m: PackManifest): string[] {
  const names = [...Object.values(m.mascots ?? {}).flatMap(x => x ?? []).flatMap(x => [x.rest, x.working, x.backdrop]), ...Object.values(m.icons ?? {}), ...Object.values(m.surfaces ?? {}),
    m.atelier?.floor, m.atelier?.clouds, m.atelier?.zone, m.atelier?.table, m.atelier?.plaque, m.atelier?.note, m.atelier?.message, ...(m.atelier?.props ?? [])];
  return [...new Set(names.filter((n): n is string => n !== undefined))];
}

/** Why a pack cannot be worn; the front says it in its language. A front reads a code it does not know as `unreadable`. */
export const PACK_REASONS = ['bad_folder', 'no_manifest', 'bad_manifest', 'newer', 'missing_image', 'not_image', 'image_too_large', 'image_too_wide', 'pack_too_large', 'unreadable'] as const;
export const PackReasonSchema = z.enum(PACK_REASONS).catch('unreadable');
export type PackReason = (typeof PACK_REASONS)[number];

/** One folder of `~/.ledge/packs`: a pack to wear, or why not. `where` is the image or the manifest's field at fault. */
export const PackEntrySchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), id: PackIdSchema, manifest: PackManifestSchema }),
  z.object({ ok: z.literal(false), id: z.string(), reason: PackReasonSchema, where: z.string().optional() })
]);
export type PackEntry = z.infer<typeof PackEntrySchema>;

const rid = z.string().min(1).max(100);
/** Local fronts only. `packs.list` reads the folders again; `packs.image` gives one image its pack's manifest names, one per message
 *  because of the frame's size. */
export const PacksListSchema = z.object({ type: z.literal('packs.list'), rid });
export const PacksImageSchema = z.object({ type: z.literal('packs.image'), rid, pack: PackIdSchema, file: PackFileSchema });
export const PacksListedSchema = z.object({ type: z.literal('packs.listed'), rid: z.string(), /** Where to put a pack. */ dir: z.string(), packs: z.array(PackEntrySchema) });
/** `mime` and `data` (base64), or the `reason` there is no image. */
export const PacksImageResultSchema = z.object({ type: z.literal('packs.image.result'), rid: z.string(), mime: ImageMimeSchema.optional(), data: z.string().optional(), reason: PackReasonSchema.optional() });
