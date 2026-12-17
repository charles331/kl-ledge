// Captures of docs/mockups/ledge-shell-mode.html, each in a fresh browser context.
// Usage: PAGE=<html> SHOTS=<dir> node shots.mjs <path to a playwright-core package> [name filter]
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const out = process.env.SHOTS;
const { chromium } = createRequire(import.meta.url)(process.argv[2]);
const only = process.argv[3];
const url = pathToFileURL(process.env.PAGE).href;
// CHROME=<path>: a Chromium already on the machine, when this playwright-core's own is not downloaded.
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
const errors = [];
/** `type`: what is typed in the field; `send`: then Enter; `unfold`: open the folded output; `clip`: x, y, w, h. */
async function shot(name, query, { clip, size = [1600, 1000], scale = 1, type, send = false, unfold = false } = {}) {
  if (only && !name.includes(only)) return;
  const context = await browser.newContext({ viewport: { width: size[0], height: size[1] }, deviceScaleFactor: scale });
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(`${name}: ${e.message}`));
  await page.goto(`${url}?${query}`);
  await page.locator('.cw-col').first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(1200);
  if (unfold) await page.locator('.cw-shell-more').last().click();
  if (type) { await page.locator('.session-reply textarea').first().fill(type); }
  if (send) { await page.keyboard.press('Enter'); await page.waitForTimeout(400); }
  await page.evaluate(() => { for (const el of document.querySelectorAll('.session-thread')) el.scrollTop = el.scrollHeight; });
  await page.waitForTimeout(300);
  await page.screenshot({ path: resolve(out, `ledge-shell-mode-${name}.png`), ...(clip ? { clip: { x: clip[0], y: clip[1], width: clip[2], height: clip[3] } } : {}) });
  await context.close();
}
for (const theme of ['dark', 'light']) {
  await shot(`claude-fil-${theme}`, `s=rex&theme=${theme}`, { size: [1600, 1450] });
  await shot(`claude-saisie-${theme}`, `s=rex&theme=${theme}`, { type: '!pnpm --filter desktop typecheck' });
  await shot(`claude-zoom-${theme}`, `s=rex&theme=${theme}`, { type: '!pnpm --filter desktop typecheck', clip: [400, 380, 800, 620], scale: 2 });
  await shot(`claude-deplie-${theme}`, `s=rex&theme=${theme}`, { unfold: true });
  await shot(`codex-saisie-${theme}`, `s=echo&theme=${theme}`, { type: '!pnpm test notify' });
  await shot(`codex-encours-${theme}`, `s=echo&echo=run&theme=${theme}`);
}
await shot('claude-saisie-dark-en', 's=rex&theme=dark&lang=en', { type: '!pnpm --filter desktop typecheck' });
await browser.close();
console.log(errors.length ? errors.join('\n') : 'ok');
