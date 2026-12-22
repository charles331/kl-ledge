// Captures of docs/mockups/ledge-openrig-auto-denied.html (the « Autorisation » raised by an auto-mode refusal), each in a fresh context.
// Usage: node shots.mjs <path to a playwright-core package> [name filter]   (CHROME=<path> for a Chromium already installed)
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(here, '..');
const url = pathToFileURL(resolve(out, 'ledge-openrig-auto-denied.html')).href;
const { chromium } = createRequire(import.meta.url)(process.argv[2]);
const only = process.argv[3];
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
const errors = [];

/**
 * `open`: the card whose drawer opens; `more`: unfold the earlier refusals; `hover`: the card hovered (its full command as a tooltip
 * is the browser's, not captured); `clip`: 'board' (the board at 2×), 'mine' (the « À toi » column at 2×), 'drawer' (the drawer at 2×).
 */
async function shot(name, query, { open, more = false, clip = 'board', size = [1600, 1100] } = {}) {
  if (only && !name.includes(only)) return;
  const context = await browser.newContext({ viewport: { width: size[0], height: size[1] }, deviceScaleFactor: 2 });
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(`${name}: ${e.message}`));
  await page.goto(`${url}?${query}`);
  await page.locator('.orb .orb-board').waitFor();
  await page.locator('.orb .kc').first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(800);
  if (open) { await page.locator(`.orb [data-card="${open}"]`).click(); await page.locator('.orb-drawer').waitFor(); await page.waitForTimeout(700); }
  if (more) { await page.locator('.dn-more').click(); await page.waitForTimeout(200); }
  await page.mouse.move(2, 900);
  await page.waitForTimeout(300);
  const path = resolve(out, `ledge-openrig-auto-denied-${name}.png`);
  const target = clip === 'drawer' ? '.orb-drawer' : clip === 'mine' ? '.orb-cell.c-mine' : '.orb';
  if (clip === 'mine') {
    // The « À toi » column of every band, with its header: from the first header cell to the last card.
    const box = await page.evaluate(() => {
      const els = [...document.querySelectorAll('.orb-cell.c-mine')].map(e => e.getBoundingClientRect());
      const head = [...document.querySelectorAll('.orb [role="columnheader"]')][0]?.getBoundingClientRect();
      const x = Math.min(...els.map(r => r.x)), w = Math.max(...els.map(r => r.width));
      const y = Math.min(head ? head.y : Infinity, ...els.map(r => r.y)), b = Math.max(...els.map(r => r.bottom));
      return { x, y, width: w, height: b - y };
    });
    await page.screenshot({ path, clip: { x: box.x - 6, y: box.y - 6, width: box.width + 12, height: box.height + 12 } });
  } else {
    const box = await page.locator(target).first().boundingBox();
    await page.screenshot({ path, clip: { x: box.x - 4, y: box.y - 4, width: box.width + 8, height: box.height + 8 } });
  }
  await context.close();
}

for (const theme of ['dark', 'light']) {
  await shot(`tableau-${theme}`, `theme=${theme}`, { size: [1600, 1500] });
  await shot(`a-toi-${theme}`, `theme=${theme}`, { clip: 'mine', size: [1600, 1500] });
  await shot(`detail-${theme}`, `theme=${theme}`, { open: 'd1', clip: 'drawer' });
  await shot(`longue-${theme}`, `theme=${theme}`, { open: 'd2', clip: 'drawer', more: true });
  await shot(`demande-et-refus-${theme}`, `theme=${theme}`, { open: 'd3', clip: 'drawer' });
}
await shot('a-toi-dark-en', 'theme=dark&lang=en', { clip: 'mine', size: [1600, 1500] });
await shot('detail-dark-en', 'theme=dark&lang=en', { open: 'd1', clip: 'drawer' });
await shot('longue-light-en', 'theme=light&lang=en', { open: 'd2', clip: 'drawer' });
await browser.close();
if (errors.length) { console.error(errors.join('\n')); process.exit(1); }
console.log('ok');
