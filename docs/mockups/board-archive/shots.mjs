// Captures of docs/mockups/ledge-openrig-board-archive.html (the Missions board's archive), each in a fresh browser context.
// Usage: node shots.mjs <path to a playwright-core package> [name filter]   (CHROME=<path> for a Chromium already installed)
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(here, '..');
const url = pathToFileURL(resolve(out, 'ledge-openrig-board-archive.html')).href;
const { chromium } = createRequire(import.meta.url)(process.argv[2]);
const only = process.argv[3];
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
const errors = [];

/** `open`: the archived card whose drawer opens; `search`: typed in the strip's search; `zoom`: the board alone at 2×. */
async function shot(name, query, { open, search, zoom = false, size = [1600, 1000] } = {}) {
  if (only && !name.includes(only)) return;
  const context = await browser.newContext({ viewport: { width: size[0], height: size[1] }, deviceScaleFactor: zoom ? 2 : 1 });
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(`${name}: ${e.message}`));
  await page.goto(`${url}?${query}`);
  await page.locator('.orb .orb-board').waitFor();
  await page.locator('.orb .kc, .orb .orb-arch-row').first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(800);
  if (search) await page.locator('.orb-search').fill(search);
  if (open) { await page.locator('.orb-arch-row').filter({ hasText: open }).click(); await page.locator('.orb-drawer').waitFor(); await page.waitForTimeout(600); }
  await page.mouse.move(2, 600);
  await page.waitForTimeout(300);
  const path = resolve(out, `ledge-openrig-board-archive-${name}.png`);
  if (zoom) {
    const box = await page.locator('.orb').boundingBox();
    await page.screenshot({ path, clip: { x: box.x - 4, y: box.y - 4, width: box.width + 8, height: box.height + 8 } });
  } else await page.screenshot({ path });
  await context.close();
}

for (const theme of ['dark', 'light']) {
  await shot(`tableau-${theme}`, `theme=${theme}`, { zoom: true, size: [1600, 1500] });
  await shot(`masque-${theme}`, `theme=${theme}&hide=1`, { zoom: true, size: [1600, 1500] });
  await shot(`archives-${theme}`, `theme=${theme}&ui=archive`, { zoom: true });
  await shot(`carte-${theme}`, `theme=${theme}&ui=archive`, { open: 'Miniatures en tâche de fond' });
}
await shot('recherche-dark', 'theme=dark&ui=archive', { zoom: true, search: 'hold' });
await shot('tableau-dark-en', 'theme=dark&lang=en', { zoom: true });
await shot('archives-dark-en', 'theme=dark&lang=en&ui=archive', { zoom: true });
await browser.close();
if (errors.length) { console.error(errors.join('\n')); process.exit(1); }
console.log('ok');
