// Captures of docs/mockups/ledge-agy-waiting.html. Usage: node shots.mjs <path to playwright-core> [name filter]
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), url = pathToFileURL(path.join(out, 'ledge-agy-waiting.html')).href;
const { chromium } = createRequire(import.meta.url)(process.argv[2]), only = process.argv[3];
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {}), errors = [];
const jobs = [];
const shot = (...a) => { if (!only || a[0].includes(only)) jobs.push(() => take(...a)); };
async function take(name, query, act, { width = 1400, height = 1000, scale = 1 } = {}) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: scale });
  page.on('pageerror', e => errors.push(`${name}: ${e.message}`));
  await page.goto(`${url}?${query}`); await page.waitForTimeout(2500);
  await act(page, path.join(out, `ledge-agy-waiting-${name}.png`)); await page.close();
}
const sec = id => (p, file) => p.locator(`#${id}`).screenshot({ path: file });
const card = (p, file) => p.frameLocator('iframe >> nth=0').locator('.pending-card').first().screenshot({ path: file });
for (const theme of ['dark', 'light']) for (const lang of ['fr', 'en']) {
  if (theme === 'light' && lang === 'en') continue;
  const q = `theme=${theme}&lang=${lang}`, n = `${theme}-${lang}`;
  shot(`desktop-${n}`, `${q}&only=desktop`, sec('desktop'));
  for (const s of ['nova', 'iris', 'hugo']) shot(`carte-${s}-${n}`, `${q}&only=desktop&s=${s}`, card, { scale: 2 });
  for (const s of ['ile', 'tel', 'tui']) shot(`${s}-${n}`, `${q}&only=${s}`, sec(s));
}
// The additions: each frame of the section on its own, Desktop's card for its three sessions.
for (const [q, n] of [['theme=dark&lang=fr', 'dark-fr'], ['theme=light&lang=fr', 'light-fr'], ['theme=dark&lang=en', 'dark-en']]) {
  for (const [i, s] of ['desktop', 'ile', 'tel', 'tui'].entries()) if (i) shot(`plus-${s}-${n}`, `${q}&only=plus`, (p, f) => p.locator('#plus iframe').nth(i).screenshot({ path: f }));
  for (const s of ['nova', 'iris', 'hugo']) shot(`plus-carte-${s}-${n}`, `${q}&only=plus&s=${s}`, card, { scale: 2 });
}
shot('desktop-terminal-dark-fr', 'only=desktop', async (p, f) => { await p.frameLocator('iframe').getByRole('button', { name: 'Ouvrir le terminal' }).click(); await p.waitForTimeout(1500); await sec('desktop')(p, f); });
shot('desktop-repondu-dark-fr', 'only=desktop', async (p, f) => {
  const d = p.frameLocator('iframe'); await d.getByRole('button', { name: 'Ouvrir le terminal' }).click(); await p.waitForTimeout(1500);
  await d.locator('.xterm').first().click(); await p.keyboard.press('1'); await p.waitForTimeout(800); await p.keyboard.press('Control+Backquote'); await p.waitForTimeout(1000); await sec('desktop')(p, f);
});
for (const [q, n] of [['theme=dark&lang=fr', 'dark-fr'], ['theme=light&lang=fr', 'light-fr'], ['theme=dark&lang=en', 'dark-en']]) shot(`petit-${n}`, `${q}&only=petit`, sec('petit'), { width: 1800, height: 1700 });
// The page itself read on a phone (a check that nothing overflows).
for (const s of ['desktop', 'ile', 'regles', 'choix']) shot(`lu-au-telephone-${s}-dark-fr`, `only=${s}`, sec(s), { width: 390, height: 844, scale: 2 });
// Four pages at a time: quicker, and light on the machine.
await Promise.all([0, 1, 2, 3].map(async () => { for (let j; (j = jobs.shift());) await j().catch(e => errors.push(e.message.split('\n')[0])); }));
await browser.close();
if (errors.length) { console.error(errors.join('\n')); process.exitCode = 1; }
console.log('done');
