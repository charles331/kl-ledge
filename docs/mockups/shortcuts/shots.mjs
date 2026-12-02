import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Captures of docs/mockups/ledge-shortcuts.html: the window in every scenario, dark FR, light FR and dark EN.
// Usage: node shots.mjs <path to a playwright-core package>
const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(here, '..');
const { chromium } = createRequire(import.meta.url)(process.argv[2]);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1360, height: 960 }, deviceScaleFactor: 2 });
const url = pathToFileURL(resolve(out, 'ledge-shortcuts.html')).href;
const scenarios = ['list', 'listInactive', 'island', 'recording', 'changed', 'ledgeConflict', 'outsideConflict', 'islandInactive'];
for (const [theme, lang] of [['dark', 'fr'], ['light', 'fr'], ['dark', 'en']]) {
  for (const s of scenarios) {
    await page.goto(`${url}?theme=${theme}&lang=${lang}&s=${s}`);
    await page.waitForSelector('.settings-content');
    await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(250);
    await page.locator('.mock-window').screenshot({ path: resolve(out, `ledge-shortcuts-${s}-${theme}-${lang}.png`), animations: 'disabled' });
  }
}
await browser.close();
