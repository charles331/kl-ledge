// Captures of docs/mockups/ledge-pasted-text.html (Desktop), each in a fresh browser context.
// Usage: node shots.mjs <path to a playwright-core package> [name filter]   (CHROME=<path> for a Chromium already installed)
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(here, '..');
const url = pathToFileURL(resolve(out, 'ledge-pasted-text.html')).href;
const { chromium } = createRequire(import.meta.url)(process.argv[2]);
const only = process.argv[3];
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
const errors = [];

/** `bubble`: the n-th prompt alone, zoomed; `unfold`: open the folded paste first; `top`: the thread scrolled to its top. */
async function shot(name, query, { size = [1600, 1000], bubble, unfold = false, top = false } = {}) {
  if (only && !name.includes(only)) return;
  const context = await browser.newContext({ viewport: { width: size[0], height: size[1] }, deviceScaleFactor: bubble === undefined ? 1 : 2 });
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(`${name}: ${e.message}`));
  await page.goto(`${url}?${query}`);
  await page.locator('.cw-col').first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(1200);
  if (unfold) await page.locator('.pa-more').first().click();
  await page.evaluate(t => { for (const el of document.querySelectorAll('.session-thread')) el.scrollTop = t ? 0 : el.scrollHeight; }, top);
  await page.waitForTimeout(300);
  const path = resolve(out, `ledge-pasted-text-${name}.png`);
  if (bubble !== undefined) {
    const row = page.locator('.cw-you.prompt-row').nth(bubble);
    await row.scrollIntoViewIfNeeded();
    const box = await row.boundingBox();
    // From the bubble's left edge, a margin around it: the thread's own background shows.
    const left = await row.locator('.cw-bubble').evaluate(el => el.getBoundingClientRect().left);
    await page.screenshot({ path, clip: { x: left - 24, y: box.y - 16, width: box.x + box.width - left + 48, height: box.height + 32 } });
  } else await page.screenshot({ path });
  await context.close();
}

for (const theme of ['dark', 'light']) {
  await shot(`fil-${theme}`, `s=rex&theme=${theme}`, { size: [1600, 1700], top: true });
  await shot(`court-${theme}`, `s=rex&theme=${theme}`, { size: [1600, 1700], bubble: 0 });
  await shot(`long-${theme}`, `s=rex&theme=${theme}`, { size: [1600, 1700], bubble: 1 });
  await shot(`deplie-${theme}`, `s=rex&theme=${theme}`, { size: [1600, 1700], bubble: 1, unfold: true });
  await shot(`plusieurs-${theme}`, `s=rex&theme=${theme}`, { size: [1600, 1700], bubble: 2 });
  await shot(`seul-${theme}`, `s=rex&theme=${theme}`, { size: [1600, 1700], bubble: 3 });
  await shot(`sujet-${theme}`, `s=mila&theme=${theme}`);
  await shot(`vide-${theme}`, `s=mila&theme=${theme}`, { bubble: 1 });
}
await shot('fil-dark-en', 's=rex&theme=dark&lang=en', { size: [1600, 1700], top: true });
await shot('long-dark-en', 's=rex&theme=dark&lang=en', { size: [1600, 1700], bubble: 1 });
await browser.close();
if (errors.length) { console.error(errors.join('\n')); process.exit(1); }
console.log('ok');
