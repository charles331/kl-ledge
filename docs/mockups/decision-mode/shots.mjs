// Captures of docs/mockups/ledge-decision-mode.html (Desktop, issue #64), each in a fresh browser context.
// Usage: node shots.mjs <path to a playwright-core package> [name filter]   (CHROME=<path> for a Chromium already installed)
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(here, '..');
const url = pathToFileURL(resolve(out, 'ledge-decision-mode.html')).href;
const { chromium } = createRequire(import.meta.url)(process.argv[2]);
const only = process.argv[3];
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
const errors = [];

/** `zoom`: the thread column alone at 2×; `foot`: the reply field and what opens above it; `top`: the thread from its top;
 *  `unfold`: open the long command first. */
async function shot(name, query, { zoom = false, foot = false, top = false, unfold = false, hover = false, size = [1600, 1000] } = {}) {
  if (only && !name.includes(only)) return;
  const context = await browser.newContext({ viewport: { width: size[0], height: size[1] }, deviceScaleFactor: zoom || foot ? 2 : 1 });
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(`${name}: ${e.message}`));
  await page.goto(`${url}?${query}`);
  await page.locator('.cw-col').first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(1300);
  if (unfold) await page.locator('.dm-more').first().click();
  await page.evaluate(t => { for (const el of document.querySelectorAll('.session-thread')) el.scrollTop = t ? 0 : el.scrollHeight; }, top);
  if (hover) await page.locator('.dm-chip').first().hover();
  await page.waitForTimeout(300);
  const path = resolve(out, `ledge-decision-mode-${name}.png`);
  if (zoom) {
    const col = await page.locator('.cw-col').first().boundingBox();
    const view = await page.locator('.session-thread').first().boundingBox();
    await page.screenshot({ path, clip: { x: col.x - 12, y: view.y, width: col.width + 24, height: view.height } });
  } else if (foot) {
    const bar = await page.locator('.ide-bar').last().boundingBox();
    const menu = await page.locator('.dm-menu').boundingBox().catch(() => null);
    const y = Math.min(bar.y - 60, menu ? menu.y - 12 : Infinity);
    await page.screenshot({ path, clip: { x: bar.x - 20, y, width: Math.max(bar.width, 520) + 40, height: bar.y + bar.height + 16 - y } });
  } else await page.screenshot({ path });
  await context.close();
}

for (const theme of ['dark', 'light']) {
  await shot(`rex-${theme}`, `s=rex&theme=${theme}`, { size: [1600, 1500], top: true });
  await shot(`cartes-${theme}`, `s=rex&theme=${theme}`, { zoom: true, size: [1600, 1500], top: true });
  await shot(`deplie-${theme}`, `s=rex&theme=${theme}`, { zoom: true, size: [1600, 1500], top: true, unfold: true });
  await shot(`mila-${theme}`, `s=mila&theme=${theme}`, { zoom: true, size: [1600, 1200], top: true });
  await shot(`ivo-${theme}`, `s=ivo&theme=${theme}`, { zoom: true, size: [1600, 1200], top: true });
  await shot(`pied-${theme}`, `s=rex&theme=${theme}`, { foot: true });
  await shot(`liste-${theme}`, `s=mila&theme=${theme}&ui=menu`, { foot: true });
  await shot(`confirmer-${theme}`, `s=rex&theme=${theme}&ui=confirm`);
  await shot(`nova-${theme}`, `s=nova&theme=${theme}`, { foot: true });
  await shot(`sans-controle-${theme}`, `s=rex&theme=${theme}&mode=bypass`, { foot: true, hover: true });
  await shot(`sans-demande-${theme}`, `s=rex&theme=${theme}&mode=dontAsk`, { foot: true, hover: true });
}
await shot('cartes-dark-en', 's=rex&theme=dark&lang=en', { zoom: true, size: [1600, 1500], top: true });
await shot('liste-dark-en', 's=mila&theme=dark&lang=en&ui=menu', { foot: true });
await shot('ivo-dark-en', 's=ivo&theme=dark&lang=en', { zoom: true, size: [1600, 1200], top: true });
await browser.close();
if (errors.length) { console.error(errors.join('\n')); process.exit(1); }
console.log('ok');
