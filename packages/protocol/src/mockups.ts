import { z } from 'zod';

/**
 * « Ouvrir les maquettes » (docs/mockups/ledge-ouvrir-maquettes.html, A everywhere; contract state/pr/k-maquettes-contract.md): the
 * mockups of a session or a mission card, each with the daemon's local URL (`/mockup/<key>/<path>`), never its token.
 */

/** The project's most recent mockups a session lists without `all` (« les plus récentes », then « Voir toutes »). */
export const MOCKUPS_RECENT = 8;
/** The most a list carries with `all`, and a card's detail. */
export const MOCKUPS_MAX = 500;
/** The most screenshots one mockup carries. */
export const MOCKUP_SHOTS_MAX = 200;

const path = z.string().min(1).max(4096);
const name = z.string().min(1).max(512);
const url = z.string().max(8192);

/** A file next to a mockup: one of its screenshots, a canvas's standalone export. `url` is absent when it cannot be served here. */
export const MockupFileSchema = z.object({ path, name, url: url.optional() });
export type MockupFile = z.infer<typeof MockupFileSchema>;

export const MockupSchema = z.object({
  /** Absolute, on the daemon's machine (« Copier le chemin »); a card's evidence that resolved nowhere keeps its text. */ path,
  name,
  /** `canvas`: a `.dc.html`, which needs a reader no repository has and does not open alone (card 5). */
  kind: z.enum(['html', 'png', 'canvas']).catch('html'),
  /** Written by the session, found in the project's `docs/mockups/`, or given as a row's evidence. */
  source: z.enum(['session', 'project', 'evidence']).catch('project'),
  /** `evidence`: the seat holding the row that gives it (« preuve de {siège} »). */ seat: z.string().optional(),
  /** `evidence`: the row's `evidenceRef` as given, equal to its proof's `ref`. */ ref: z.string().optional(),
  /** The date shown: a tracked file's last commit, else when it was modified. Absent when unknown. */ at: z.string().datetime().optional().catch(undefined),
  /** Not on disk (moved, deleted, on a branch not checked out): struck through, only « Copier le chemin » (card 6). */
  missing: z.literal(true).optional().catch(undefined),
  /** The page served by the daemon. Absent when missing, for a canvas, and for another machine's file. */ url: url.optional(),
  /** Its screenshots (same folder, `<name>.png` first, then `<name>-….png` by name), grouped under it. */
  shots: z.array(MockupFileSchema).max(MOCKUP_SHOTS_MAX).optional().catch(undefined),
  /** A canvas's standalone export, `<name>.html` next to it. */ export: MockupFileSchema.optional().catch(undefined),
  /** A canvas's folder, for « Ouvrir le dossier ». */ dir: path.optional()
});
export type Mockup = z.infer<typeof MockupSchema>;

/** A session's mockups: the ones it wrote under a `docs/mockups/`, then its project's most recent (all of them with `all`). */
export const MockupsListSchema = z.object({
  type: z.literal('mockups.list'), requestId: z.string().min(1).max(200), id: z.string().min(1), all: z.literal(true).optional()
});
export const MockupsListingErrorSchema = z.enum(['unknown session', 'offline', 'outdated', 'read_failed']);
export const MockupsListingSchema = z.object({
  type: z.literal('mockups.listing'), requestId: z.string(), id: z.string(),
  items: z.array(MockupSchema).max(MOCKUPS_MAX * 2),
  /** The project's mockups left out of `items` (« Voir toutes »). */ more: z.number().int().nonnegative(),
  error: MockupsListingErrorSchema.optional().catch('read_failed')
});
export type MockupsList = z.infer<typeof MockupsListSchema>;
export type MockupsListing = z.infer<typeof MockupsListingSchema>;

/** The kind of a file name that is a mockup, or null. A `.dc.html` is a canvas. */
export function mockupKind(file: string): Mockup['kind'] | null {
  const n = file.toLowerCase();
  if (n.endsWith('.dc.html')) return 'canvas';
  if (n.endsWith('.html') || n.endsWith('.htm')) return 'html';
  if (n.endsWith('.png')) return 'png';
  return null;
}

/** A mockup without what only the machine that serves it can open: another machine's 127.0.0.1 is not this one's. */
export function withoutUrls(m: Mockup): Mockup {
  const strip = (f: MockupFile): MockupFile => ({ path: f.path, name: f.name });
  const { url: _u, ...rest } = m;
  return { ...rest, ...(m.shots ? { shots: m.shots.map(strip) } : {}), ...(m.export ? { export: strip(m.export) } : {}) };
}
