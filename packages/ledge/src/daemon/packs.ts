import { open, readdir, realpath, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { PACK_ID, PACK_IMAGE_MAX, PACK_MANIFEST_MAX, PACK_SIDE_MAX, PACK_TOTAL_MAX, PACKS_MAX, PackManifestSchema, packFiles, unreadableColour, type ImageMime, type PackEntry, type PackManifest, type PackReason } from '@ledge/protocol';
import { imageInfo } from '../imageInfo.js';

/** Why a pack or one of its images cannot be used; `where`: the image or the manifest's field. */
class PackError extends Error {
  constructor(readonly reason: PackReason, readonly where?: string) { super(`pack: ${reason}`); this.name = 'PackError'; }
}

/** A regular file directly in `folder`, of `max` bytes at most. A link that leaves the folder reads as missing: a pack copied from
 *  someone else must not show another file of this machine. */
async function readInside(folder: string, name: string, max: number, missing: PackReason, tooLarge: PackReason): Promise<Buffer> {
  let path: string;
  try {
    path = await realpath(join(folder, name));
    // Checked before opening: opening a named pipe would wait for a writer forever.
    if (dirname(path) !== await realpath(folder) || !(await stat(path)).isFile()) throw new PackError(missing, name);
  } catch { throw new PackError(missing, name); }
  const handle = await open(path, 'r').catch(() => { throw new PackError('unreadable', name); });
  try {
    // One byte more than allowed is enough to know, whatever the file's announced size.
    const buffer = Buffer.alloc(Math.min((await handle.stat()).size, max) + 1);
    let length = 0;
    while (length < buffer.length) {
      const { bytesRead } = await handle.read(buffer, length, buffer.length - length, length);
      if (bytesRead === 0) break;
      length += bytesRead;
    }
    if (length > max) throw new PackError(tooLarge, name);
    return buffer.subarray(0, length);
  } catch (e) {
    throw e instanceof PackError ? e : new PackError('unreadable', name);
  } finally { await handle.close(); }
}

/** How many misspelt fields are told, and how much of each. */
const IGNORED_MAX = 20;
/** The fields of `raw` that `kept`, the same thing once checked, no longer has: `atelier.flor`. */
function ignoredFields(raw: unknown, kept: unknown, at = ''): string[] {
  if (!raw || typeof raw !== 'object' || !kept || typeof kept !== 'object') return [];
  return Object.entries(raw).flatMap(([k, v]) =>
    Object.hasOwn(kept, k) ? ignoredFields(v, (kept as Record<string, unknown>)[k], `${at}${k}.`) : [`${at}${k}`.replace(/[\p{Cc}\p{Cf}]/gu, '').slice(0, 80)]);
}

async function readManifest(folder: string): Promise<{ manifest: PackManifest; ignored: string[] }> {
  const text = (await readInside(folder, 'pack.json', PACK_MANIFEST_MAX, 'no_manifest', 'bad_manifest')).toString('utf8').replace(/^\uFEFF/, '');
  let json: unknown;
  try { json = JSON.parse(text); } catch { throw new PackError('bad_manifest'); }
  const version = (json as { ledgePack?: unknown } | null)?.ledgePack;
  if (typeof version === 'number' && version > 1) throw new PackError('newer');
  const parsed = PackManifestSchema.safeParse(json);
  if (!parsed.success) throw new PackError('bad_manifest', parsed.error.issues[0]?.path.join('.') || undefined);
  const unreadable = unreadableColour(parsed.data);
  if (unreadable) throw new PackError('hard_to_read', unreadable);
  return { manifest: parsed.data, ignored: ignoredFields(json, parsed.data).slice(0, IGNORED_MAX) };
}

/** An image of a pack; its type is read from its bytes, not from its name. */
async function readImage(folder: string, name: string): Promise<{ mime: ImageMime; data: Buffer }> {
  const data = await readInside(folder, name, PACK_IMAGE_MAX, 'missing_image', 'image_too_large');
  const info = imageInfo(data);
  if (!info || info.mime === 'image/gif') throw new PackError('not_image', name);
  if (Math.max(info.width, info.height) > PACK_SIDE_MAX) throw new PackError('image_too_wide', name);
  return { mime: info.mime, data };
}

async function readPack(dir: string, id: string): Promise<PackEntry> {
  try {
    if (!PACK_ID.test(id)) throw new PackError('bad_folder');
    const folder = join(dir, id);
    const { manifest, ignored } = await readManifest(folder);
    let total = 0;
    for (const name of packFiles(manifest)) {
      total += (await readImage(folder, name)).data.length;
      if (total > PACK_TOTAL_MAX) throw new PackError('pack_too_large');
    }
    return { ok: true, id, manifest, ...(ignored.length ? { ignored } : {}) };
  } catch (e) {
    const { reason, where } = e instanceof PackError ? e : new PackError('unreadable');
    return { ok: false, id, reason, ...(where ? { where } : {}) };
  }
}

/** The packs of `dir`, by name; none when the folder does not exist. Loose files and hidden folders are not packs. */
export async function listPacks(dir: string): Promise<PackEntry[]> {
  const names = await readdir(dir).catch(() => [] as string[]);
  const packs: PackEntry[] = [];
  for (const name of names.filter(n => !n.startsWith('.')).sort()) {
    if (packs.length >= PACKS_MAX) break;
    // `stat` follows a link: a pack being made elsewhere can be linked here.
    if (await stat(join(dir, name)).then(s => s.isDirectory(), () => false)) packs.push(await readPack(dir, name));
  }
  return packs;
}

/** One image for a front, base64: only one that the pack's manifest names. Never throws. */
export async function packImage(dir: string, id: string, name: string): Promise<{ mime: ImageMime; data: string } | { reason: PackReason }> {
  try {
    if (!PACK_ID.test(id)) throw new PackError('bad_folder');
    const folder = join(dir, id);
    if (!packFiles((await readManifest(folder)).manifest).includes(name)) throw new PackError('missing_image', name);
    const { mime, data } = await readImage(folder, name);
    return { mime, data: data.toString('base64') };
  } catch (e) { return { reason: e instanceof PackError ? e.reason : 'unreadable' }; }
}
