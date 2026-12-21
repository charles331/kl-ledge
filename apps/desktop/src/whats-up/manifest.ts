import { z } from 'zod';

/**
 * The « What's up ? » manifest (docs/whats-up/README.md, mockup docs/mockups/ledge-whats-up.html): one per release folder,
 * `docs/whats-up/<version>/whats-up.json`. Read at build time by `scripts/whats-up-assets.ts`, which refuses an invalid one, and
 * by the repo test that checks every folder. No import beyond zod: the Vite config bundles this file and runs it in Node.
 */

/** A release version, as Ledge's tags carry them (no pre-release in a folder name). */
export const VERSION = /^\d+\.\d+\.\d+$/;
/** An item's id: kebab-case, also the file stem of its clip. */
export const ITEM_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** A file in the release folder itself: no folder, no way out of it. */
const FILE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

const text = z.string().trim().min(1);
export const WhatsUpItemSchema = z.object({
  id: z.string().regex(ITEM_ID, 'kebab-case'),
  title: text,
  text,
  video: z.string().regex(FILE, 'a file name in the release folder').refine(f => /\.(mp4|webm)$/i.test(f), '.mp4 or .webm'),
  poster: z.string().regex(FILE, 'a file name in the release folder').refine(f => /\.png$/i.test(f), '.png').optional(),
  en: z.object({ title: text, text }).optional()
});
export const WhatsUpManifestSchema = z.object({
  version: z.string().regex(VERSION, 'MAJOR.MINOR.PATCH'),
  items: z.array(WhatsUpItemSchema).min(1)
}).superRefine((m, ctx) => {
  const seen = new Set<string>();
  m.items.forEach((it, i) => {
    if (seen.has(it.id)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['items', i, 'id'], message: `duplicate id ${it.id}` });
    seen.add(it.id);
  });
});
export type WhatsUpItem = z.infer<typeof WhatsUpItemSchema>;
export type WhatsUpManifest = z.infer<typeof WhatsUpManifestSchema>;

/** A release as the app sees it (`virtual:whats-up`): the manifest with its files turned into URLs the app serves. */
export interface WhatsUpRelease { version: string; items: WhatsUpItem[] }

/** -1, 0 or 1, on MAJOR.MINOR.PATCH only (what VERSION lets through). */
export function compareVersion(a: string, b: string): -1 | 0 | 1 {
  const x = a.split('.').map(Number); const y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) { const d = (x[i] ?? 0) - (y[i] ?? 0); if (d) return d > 0 ? 1 : -1; }
  return 0;
}

/** Decision D5: the releases embedded in the build, the `keep` most recent at or below the app's version, newest first. */
export function embeddedVersions(versions: readonly string[], app: string, keep = 3): string[] {
  return versions.filter(v => VERSION.test(v) && (!VERSION.test(app) || compareVersion(v, app) <= 0))
    .sort((a, b) => compareVersion(b, a)).slice(0, keep);
}

/** The manifest's problems in one line each (`items.2.id: kebab-case`), or none. */
export function manifestProblems(raw: unknown): string[] {
  const r = WhatsUpManifestSchema.safeParse(raw);
  return r.success ? [] : r.error.issues.map(i => `${i.path.join('.') || '(root)'}: ${i.message}`);
}
