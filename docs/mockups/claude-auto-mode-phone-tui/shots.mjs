// Captures of docs/mockups/ledge-claude-auto-mode-phone-tui.html: each figure alone (`?only=<id>`), dark and light, French; two in English.
// Usage: node shots.mjs <path to a playwright-core package> [name filter]
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(here, '..');
const url = pathToFileURL(resolve(out, 'ledge-claude-auto-mode-phone-tui.html')).href;
const { chromium } = createRequire(import.meta.url)(process.argv[2]);
const only = process.argv[3];
const browser = await chromium.launch();
const errors = [];

async function shot(id, theme, lang = 'fr') {
  const name = `ledge-claude-auto-mode-${id}-${theme}${lang === 'en' ? '-en' : ''}`;
  if (only && !name.includes(only)) return;
  const context = await browser.newContext({ viewport: { width: 1100, height: 1000 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(`${name}: ${e.message}`));
  await page.goto(`${url}?only=${id}&theme=${theme}&lang=${lang}`);
  await page.waitForSelector(`#${id}`);
  await page.waitForTimeout(400);
  await page.locator(`#${id}`).screenshot({ path: resolve(out, `${name}.png`) });
  await context.close();
}

const ids = ['tel-rex', 'tel-mila', 'tel-fait', 'tel-large', 'tui-rex', 'tui-apres'];
for (const theme of ['dark', 'light']) for (const id of ids) await shot(id, theme);
await shot('tel-rex', 'dark', 'en');
await shot('tui-rex', 'dark', 'en');
await browser.close();
if (errors.length) { console.error(errors.join('\n')); process.exit(1); }
console.log('ok');
