// Captures of docs/mockups/ledge-split-down.html (« Diviser en bas » in Ledge Desktop), each in a fresh browser context.
// Usage: node shots.mjs <path to a playwright-core package> [name filter]   (CHROME=<path> for a Chromium already installed)
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(here, '..');
const url = pathToFileURL(resolve(out, 'ledge-split-down.html')).href;
const { chromium } = createRequire(import.meta.url)(process.argv[2]);
const only = process.argv[3];
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
const errors = [];

/** `wait`: what must be drawn; `hover`: the element hovered (its tooltip); `zoom`: a clip around `clip` at 2×. */
/** `drag`: the n-th group (0-based) whose bottom part the tab « Mila » is dragged over; the capture is taken mid-drag. */
async function shot(name, query, { wait = '.ide-tab', hover, clip, zoom = false, drag } = {}) {
  if (only && !name.includes(only)) return;
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: zoom ? 2 : 1 });
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(`${name}: ${e.message}`));
  await page.goto(`${url}?${query}`);
  await page.locator(wait).first().waitFor({ timeout: 15000 });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(1200);
  if (hover) { await page.locator(hover).first().hover(); await page.waitForTimeout(900); }
  if (drag !== undefined) {
    const from = await page.locator('.dv-tab', { hasText: 'Mila' }).first().boundingBox();
    const to = await page.locator('.dv-groupview').nth(drag).boundingBox();
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + 60, from.y + 60, { steps: 5 });
    await page.mouse.move(to.x + to.width / 2, to.y + to.height * 0.8, { steps: 8 });
    await page.mouse.move(to.x + to.width / 2, to.y + to.height * 0.94, { steps: 6 });
    await page.waitForTimeout(500);
  }
  const path = resolve(out, `ledge-split-down-${name}.png`);
  if (clip) {
    const box = await page.locator(clip).first().boundingBox();
    await page.screenshot({ path, clip: { x: Math.max(0, box.x - 8), y: Math.max(0, box.y - 8), width: box.width + 16, height: box.height + 16 } });
  } else await page.screenshot({ path });
  await context.close();
}

const SPLIT_DOWN = '.ide-strip-tools button[aria-label="Diviser en bas"], .ide-strip-tools button[aria-label="Split down"]';
for (const theme of ['dark', 'light']) {
  await shot(`boutons-${theme}`, `theme=${theme}&scene=strip`, { hover: SPLIT_DOWN });
  await shot(`menu-${theme}`, `theme=${theme}&scene=menu`, { wait: '[role="menu"]' });
  await shot(`palette-${theme}`, `theme=${theme}&scene=palette`, { wait: '[role="listbox"], .ide-pal' });
  await shot(`resultat-${theme}`, `theme=${theme}&scene=down&layout=down`);
  await shot(`colonnes-${theme}`, `theme=${theme}&scene=cols&layout=cols`);
  await shot(`glisser-${theme}`, `theme=${theme}&scene=drag`, { drag: 0 });
  await shot(`glisser-pose-${theme}`, `theme=${theme}&scene=dropped&layout=down`);
  await shot(`glisser-bas-${theme}`, `theme=${theme}&scene=drag2&layout=down`, { drag: 1 });
  await shot(`glisser-bas-pose-${theme}`, `theme=${theme}&scene=dropped2&layout=down`);
}
await shot('boutons-zoom-dark', 'theme=dark&scene=strip', { zoom: true, clip: '.ide-strip-tools' });
await shot('boutons-zoom-light', 'theme=light&scene=strip', { zoom: true, clip: '.ide-strip-tools' });
await shot('menu-dark-en', 'theme=dark&lang=en&scene=menu', { wait: '[role="menu"]' });
await shot('resultat-dark-en', 'theme=dark&lang=en&scene=down&layout=down');
await browser.close();
if (errors.length) { console.error(errors.join('\n')); process.exit(1); }
console.log('ok');
