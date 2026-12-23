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
export const PACK_PROPS_MAX = 8;

/** Every single-image place a pack can fill, and what it is. The one list of them: the manifest, the images the daemon checks and the
 *  guide's own test (docs/guides/packs.md) come from it. A new place is a line here and the screen that draws it. */
export const PACK_SLOTS = {
  /** What stands for each tool where Ledge draws its logo: lists, tabs, the launch window. Square, read at 12 to 16 pixels. */
  icons: { claude: 'Claude Code', codex: 'Codex', cursor: 'Cursor Agent', omp: 'OMP', agy: 'Antigravity' },
  surfaces: { frame: 'around the panels, repeated', explorer: 'behind the list of projects', thread: 'behind a conversation', terminal: 'behind a terminal' },
  atelier: {
    floor: 'the ground under every table',
    clouds: 'drift over the ground, under the tables: the four edges must join',
    zone: 'a project\'s place, stretched with its agents, the corners kept',
    table: 'a project\'s table, stretched with its agents, the ends kept',
    plaque: 'the sign with a project\'s name and counts, the ends kept',
    note: 'the paper of an agent\'s sheet on the table',
    message: 'what flies from an agent to another with a message, drawn pointing right'
  }
} as const;
type Files<K extends string> = Record<K, z.ZodOptional<typeof PackFileSchema>>;
const files = <K extends string>(slots: Record<K, string>) =>
  z.object(Object.fromEntries(Object.keys(slots).map(k => [k, PackFileSchema.optional()])) as Files<K>);

/** The Atelier's scenery: its images, then `ink`, the colour of the text on `note`; `props`, what stands in the plants' place; `walls`
 *  and `chairs`, taken away by false. */
export const PackAtelierSchema = files(PACK_SLOTS.atelier).extend({
  ink: HexSchema.optional(), props: z.array(PackFileSchema).max(PACK_PROPS_MAX).optional(), walls: z.boolean().optional(), chairs: z.boolean().optional()
});

/** `pack.json`. Everything but the name is optional: what is missing keeps Ledge's own look. Keys this version does not know are dropped. */
export const PackManifestSchema = z.object({
  /** The format's version. */ ledgePack: z.literal(1),
  name: z.string().trim().min(1).max(40).regex(/^[^\p{Cc}\p{Cf}]*$/u),
  /** A theme without colours keeps Ledge's. */ palette: z.object({ dark: PackColorsSchema.optional(), light: PackColorsSchema.optional() }).optional(),
  mascots: z.object({ claude: mascot, codex: mascot, cursor: mascot, omp: mascot, agy: mascot }).optional(),
  icons: files(PACK_SLOTS.icons).optional(),
  surfaces: files(PACK_SLOTS.surfaces).optional(),
  atelier: PackAtelierSchema.optional()
});
export type PackManifest = z.infer<typeof PackManifestSchema>;

const imagesIn = (v: unknown): string[] =>
  typeof v === 'string' ? (PackFileSchema.safeParse(v).success ? [v] : []) : v && typeof v === 'object' ? Object.values(v).flatMap(imagesIn) : [];
/** The images a manifest names, each once: wherever they stand, so that a new place cannot be forgotten here. */
export const packFiles = ({ mascots, icons, surfaces, atelier }: PackManifest): string[] => [...new Set(imagesIn([mascots, icons, surfaces, atelier]))];

const luminance = (hex: string): number => {
  const [r, g, b] = [1, 3, 5].map(i => Number.parseInt(hex.slice(i, i + 2), 16) / 255).map(c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** The interface's faintest text in each theme (skin.ts, `ink2`), without its tint. */
const FAINTEST = { dark: '#9b9b9b', light: '#696969' } as const;
/** The first background the interface's text could not be read on (WCAG's 4.5), as the manifest's field; undefined when all are fine. */
export function unreadableColour(m: Pick<PackManifest, 'palette'>): string | undefined {
  for (const theme of ['dark', 'light'] as const) {
    const base = m.palette?.[theme]?.base;
    if (base === undefined) continue;
    const text = luminance(FAINTEST[theme]) + 0.05, ground = luminance(base) + 0.05;
    if ((theme === 'dark' ? text / ground : ground / text) < 4.5) return `palette.${theme}.base`;
  }
  return undefined;
}

/** Why a pack cannot be worn; the front says it in its language. A front reads a code it does not know as `unreadable`. */
export const PACK_REASONS = ['bad_folder', 'no_manifest', 'bad_manifest', 'hard_to_read', 'newer', 'missing_image', 'not_image', 'image_too_large', 'image_too_wide', 'pack_too_large', 'unreadable'] as const;
export const PackReasonSchema = z.enum(PACK_REASONS).catch('unreadable');
export type PackReason = (typeof PACK_REASONS)[number];

/** One folder of `~/.ledge/packs`: a pack to wear, or why not. `where` is the image or the manifest's field at fault. */
export const PackEntrySchema = z.discriminatedUnion('ok', [
  /** `ignored`: the fields of `pack.json` Ledge does not know, most often a misspelling; the pack is worn without them. */
  z.object({ ok: z.literal(true), id: PackIdSchema, manifest: PackManifestSchema, ignored: z.array(z.string()).optional() }),
  z.object({ ok: z.literal(false), id: z.string(), reason: PackReasonSchema, where: z.string().optional() })
]);
export type PackEntry = z.infer<typeof PackEntrySchema>;

const rid = z.string().min(1).max(100);
/** An entry this version cannot read comes from a newer daemon: it is shown as such, and does not take the other packs away with it. */
const ListedEntrySchema = PackEntrySchema.catch((c): PackEntry => {
  const id = (c.input as { id?: unknown } | null)?.id;
  return { ok: false, id: typeof id === 'string' ? id : '', reason: 'newer' };
});

/** Local fronts only (the bridge to another machine drops them, `isPackMessage`). `packs.list` reads the folders again; `packs.image` gives one image its pack's manifest names, one per message
 *  because of the frame's size. */
export const PacksListSchema = z.object({ type: z.literal('packs.list'), rid });
export const PacksImageSchema = z.object({ type: z.literal('packs.image'), rid, pack: PackIdSchema, file: PackFileSchema });
export const PacksListedSchema = z.object({ type: z.literal('packs.listed'), rid: z.string(), /** Where to put a pack. */ dir: z.string(), packs: z.array(ListedEntrySchema) });
/** `mime` and `data` (base64), or the `reason` there is no image. */
export const PacksImageResultSchema = z.object({ type: z.literal('packs.image.result'), rid: z.string(), mime: ImageMimeSchema.optional(), data: z.string().optional(), reason: PackReasonSchema.optional() });

/** The messages that stay between a daemon and the fronts of its own machine: a pack is worn by the front, whatever machine it shows. */
export const isPackMessage = (type: string): boolean => type.startsWith('packs.');
/** A snapshot without the daemon's offer of packs, for a front of another machine. */
export function withoutPacks<T extends { type: string; daemon?: { packs?: boolean } }>(msg: T): T {
  if (msg.type !== 'snapshot' || msg.daemon?.packs === undefined) return msg;
  const { packs: _packs, ...daemon } = msg.daemon;
  return { ...msg, daemon };
}
