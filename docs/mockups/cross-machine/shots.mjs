import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Captures of docs/mockups/ledge-cross-machine.html: the window in every scenario, dark FR, light FR and dark EN.
// Usage: node shots.mjs <path to a playwright-core package>
const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(here, '..');
const { chromium } = createRequire(import.meta.url)(process.argv[2]);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1220, height: 900 }, deviceScaleFactor: 2 });
const url = pathToFileURL(resolve(out, 'ledge-cross-machine.html')).href;
const scenarios = ['threadVm', 'threadPc', 'tui', 'phone', 'tasks', 'taskNoNews', 'taskLost', 'taskExpired', 'tasksVm',
  'name', 'nameEmpty', 'nameBad', 'nameSaved', 'identity', 'identityOne', 'identityNone', 'identityDone'];
const only = process.argv[3]?.split(',');
for (const [theme, lang] of [['dark', 'fr'], ['light', 'fr'], ['dark', 'en']]) {
  for (const s of scenarios) {
    if (only && !only.includes(s)) continue;
    await page.goto(`${url}?theme=${theme}&lang=${lang}&s=${s}`);
    await page.waitForSelector('.mock-window .workspace > *');
    await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(250);
    await page.locator('.mock-window').screenshot({ path: resolve(out, 'cross-machine', 'shots', `${s}-${theme}-${lang}.png`), animations: 'disabled' });
  }
}
await browser.close();
