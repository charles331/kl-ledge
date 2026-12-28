// Captures of docs/mockups/ledge-openrig-board-asks.html (the Missions board's complement of 28 Dec), each in a fresh context.
// Usage: node shots.mjs <path to a playwright-core package> [name filter]   (CHROME=<path> for a Chromium already installed)
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(here, '..');
const url = pathToFileURL(resolve(out, 'ledge-openrig-board-asks.html')).href;
const { chromium } = createRequire(import.meta.url)(process.argv[2]);
const only = process.argv[3];
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
const errors = [];

/**
 * `open`: the card whose drawer opens; `next`: how many times « › » is pressed in it; `answer`: the label of the choice pressed;
 * `clip`: 'board' (the board), 'drawer' (the drawer), 'strip' (the line above the board), 'all' (board and drawer together).
 */
async function shot(name, query, { open, next = 0, answer, clip = 'board', size = [1600, 1000] } = {}) {
  if (only && !name.includes(only)) return;
  const context = await browser.newContext({ viewport: { width: size[0], height: size[1] }, deviceScaleFactor: 2 });
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(`${name}: ${e.message}`));
  await page.goto(`${url}?${query}`);
  await page.locator('.orb .orb-board').waitFor();
  await page.locator('.orb .kc').first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(800);
  if (open) { await page.locator(`.orb [data-card="${open}"] .kc-hit`).click(); await page.locator('.orb-drawer').waitFor(); await page.waitForTimeout(900); }
  for (let i = 0; i < next; i++) { await page.locator('.ba-nav-go button').last().click(); await page.waitForTimeout(800); }
  if (answer) { await page.locator('.orb-need .orb-do button', { hasText: answer }).click(); await page.waitForTimeout(1300); }
  await page.mouse.move(2, 990);
  await page.waitForTimeout(300);
  const path = resolve(out, `ledge-openrig-board-asks-${name}.png`);
  const target = clip === 'drawer' ? '.orb-drawer' : clip === 'strip' ? '.orb-strip' : '.orb';
  const box = await page.locator(target).first().boundingBox();
  await page.screenshot({ path, clip: { x: box.x - 4, y: box.y - 4, width: box.width + 8, height: box.height + 8 } });
  await context.close();
}

for (const theme of ['dark', 'light']) {
  await shot(`tableau-${theme}`, `theme=${theme}`);
  await shot(`ecrite-${theme}`, `theme=${theme}`, { open: 'm-hsd', clip: 'drawer' });
  await shot(`suivante-${theme}`, `theme=${theme}`, { open: 'm-hsd', answer: theme === 'dark' ? 'Oui, autorisé' : 'Oui, autorisé', clip: 'all' });
  await shot(`partielle-${theme}`, `theme=${theme}&read=partial`, { open: 'm-hsd', clip: 'all' });
}
await shot('citee-dark', 'theme=dark', { open: 'm-hsd', next: 1, clip: 'drawer' });
await shot('commande-dark', 'theme=dark', { open: 'm-hsd', next: 3, clip: 'drawer' });
await shot('vague-dark', 'theme=dark', { open: 'm-db', clip: 'drawer' });
await shot('bandeau-dark', 'theme=dark', { clip: 'strip' });
await shot('bandeau-partielle-dark', 'theme=dark&read=partial', { clip: 'strip' });
await shot('tableau-dark-en', 'theme=dark&lang=en');
await shot('ecrite-dark-en', 'theme=dark&lang=en', { open: 'm-hsd', clip: 'drawer' });
await shot('partielle-dark-en', 'theme=dark&lang=en&read=partial', { open: 'm-hsd', clip: 'all' });
await browser.close();
if (errors.length) { console.error(errors.join('\n')); process.exit(1); }
console.log('ok');
