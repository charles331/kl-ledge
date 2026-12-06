import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Captures of docs/mockups/ledge-rattacher.html: every card dark FR, light FR and dark EN, plus the full page.
// Usage: node shots.mjs <path to a playwright-core package>
const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(here, '..');
const { chromium } = createRequire(import.meta.url)(process.argv[2]);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 1000 }, deviceScaleFactor: 2 });
const url = pathToFileURL(resolve(out, 'ledge-rattacher.html')).href;
const ids = ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8', 's9', 's10'];
for (const [theme, lang] of [['dark', 'fr'], ['light', 'fr'], ['dark', 'en']]) {
  await page.goto(`${url}?theme=${theme}&lang=${lang}`);
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(200);
  for (const id of ids) await page.locator(`#${id}`).screenshot({ path: resolve(out, `ledge-rattacher-${id}-${theme}-${lang}.png`), animations: 'disabled' });
}
await page.goto(`${url}?theme=dark&lang=fr`);
await page.waitForLoadState('networkidle');
await page.screenshot({ path: resolve(out, 'ledge-rattacher.png'), fullPage: true, animations: 'disabled' });
await browser.close();
