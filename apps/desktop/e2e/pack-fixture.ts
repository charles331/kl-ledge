import { readFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';
import type { Page } from '@playwright/test';
import { PACK_SLOTS, packFiles, type PackEntry, type PackManifest } from '@ledge/protocol';

/** A flat PNG of one colour (r, g, b, alpha), drawn here so no picture file is kept in the repository. */
export function png(w: number, h: number, colour: readonly [number, number, number, number]): string {
  const row = Buffer.concat([Buffer.from([0]), Buffer.concat(Array.from({ length: w }, () => Buffer.from(colour)))]);
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]), size = Buffer.alloc(4), sum = Buffer.alloc(4);
    size.writeUInt32BE(data.length); sum.writeUInt32BE(crc32(body));
    return Buffer.concat([size, body, sum]);
  };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: h }, () => row)))), chunk('IEND', Buffer.alloc(0))]).toString('base64');
}

type Fish = [file: string, colour: readonly [number, number, number, number]];
const FISH: Fish[] = [['coral.png', [230, 110, 90, 255]], ['gold.png', [240, 190, 70, 255]], ['green.png', [90, 200, 150, 255]]];
/** A neutral pack that fills every place: a family of three for Claude, one mascot for the others, colours for the dark theme only. */
export const OCEAN: PackManifest = {
  ledgePack: 1, name: 'Ocean', palette: { dark: { base: '#14222e', coral: '#4fc3d9' } },
  icons: Object.fromEntries(Object.keys(PACK_SLOTS.icons).map(t => [t, 'icon.png'])),
  mascots: { claude: FISH.map(([rest]) => ({ rest })), codex: { rest: 'gold.png', working: 'green.png', backdrop: 'deep.png' }, cursor: { rest: 'green.png' }, omp: { rest: 'coral.png' }, agy: { rest: 'gold.png' } },
  surfaces: { frame: 'deep.png', explorer: 'deep.png', thread: 'white.png', terminal: 'deep.png' },
  atelier: { floor: 'sea.png', clouds: 'foam.png', zone: 'deep.png', table: 'sand.png', plaque: 'deep.png', note: 'sand.png', message: 'coral.png', props: ['green.png'], ink: '#112233', walls: false, chairs: false }
};
const COLOURS: Fish[] = [...FISH, ['icon.png', [79, 195, 217, 255]], ['deep.png', [16, 40, 58, 255]], ['white.png', [255, 255, 255, 255]], ['sea.png', [24, 84, 110, 255]], ['foam.png', [255, 255, 255, 30]], ['sand.png', [214, 196, 150, 255]]];
export const OCEAN_ENTRY: PackEntry = { ok: true, id: 'ocean', manifest: OCEAN };
export const oceanPacks = (list: PackEntry[] = [OCEAN_ENTRY]) => ({
  dir: '/home/me/.ledge/packs', list,
  images: Object.fromEntries(COLOURS.filter(([f]) => packFiles(OCEAN).includes(f)).map(([f, c]) => [`ocean/${f}`, { mime: 'image/png' as const, data: png(64, 32, c) }]))
});

/** The page under the Windows app's own rule for images, which decides whether a pack's may show (the rest of its policy refuses Vite's dev server). */
export async function appPolicy(page: Page): Promise<void> {
  const csp = JSON.parse(readFileSync(new URL('../src-tauri/tauri.conf.json', import.meta.url), 'utf8')).app.security.csp as string;
  const images = csp.split(';').map(d => d.trim()).find(d => d.startsWith('img-src'));
  if (!images) throw new Error('the app has no img-src rule');
  await page.addInitScript(rule => {
    const put = () => { if (!document.head) return false; const m = document.createElement('meta'); m.httpEquiv = 'Content-Security-Policy'; m.content = rule; document.head.prepend(m); return true; };
    if (!put()) { const seen = new MutationObserver(() => { if (put()) seen.disconnect(); }); seen.observe(document, { childList: true, subtree: true }); }
  }, images);
}
