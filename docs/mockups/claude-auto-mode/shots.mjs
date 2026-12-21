// Captures of docs/mockups/ledge-claude-auto-mode.html (Desktop), each in a fresh browser context.
// Usage: node shots.mjs <path to a playwright-core package> [name filter]   (CHROME=<path> for a Chromium already installed)
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(here, '..');
const url = pathToFileURL(resolve(out, 'ledge-claude-auto-mode.html')).href;
const { chromium } = createRequire(import.meta.url)(process.argv[2]);
const only = process.argv[3];
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
const errors = [];

/** `card`: the request card alone, zoomed; `decision`: the thread's rows from the decision on, zoomed. */
async function shot(name, query, { card = false, decision = false } = {}) {
  if (only && !name.includes(only)) return;
  const zoom = card || decision;
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: zoom ? 2 : 1 });
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(`${name}: ${e.message}`));
  await page.goto(`${url}?${query}`);
  await page.locator('.cw-col').first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(1200);
  await page.evaluate(() => { for (const el of document.querySelectorAll('.session-thread')) el.scrollTop = el.scrollHeight; });
  await page.waitForTimeout(300);
  const path = resolve(out, `ledge-claude-auto-mode-${name}.png`);
  if (card) await page.locator('.pending-card').first().screenshot({ path });
  else if (decision) {
    const first = await page.locator('.cw-decision').first().boundingBox();
    const reply = await page.locator('.cw-decision').last().boundingBox();
    const col = await page.locator('.cw-col').first().boundingBox();
    await page.screenshot({ path, clip: { x: col.x - 8, y: first.y - 12, width: col.width + 16, height: reply.y + reply.height - first.y + 24 } });
  } else await page.screenshot({ path });
  await context.close();
}

for (const theme of ['dark', 'light']) {
  await shot(`rex-${theme}`, `s=rex&theme=${theme}`);
  await shot(`carte-${theme}`, `s=rex&theme=${theme}`, { card: true });
  await shot(`mila-carte-${theme}`, `s=mila&theme=${theme}`, { card: true });
  await shot(`ivo-${theme}`, `s=ivo&theme=${theme}`);
  await shot(`ivo-fil-${theme}`, `s=ivo&theme=${theme}`, { decision: true });
}
await shot('carte-dark-en', 's=rex&theme=dark&lang=en', { card: true });
await shot('ivo-fil-dark-en', 's=ivo&theme=dark&lang=en', { decision: true });
await browser.close();
if (errors.length) { console.error(errors.join('\n')); process.exit(1); }
console.log('ok');
