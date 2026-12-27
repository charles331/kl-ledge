// Plays the mockup's Desktop: every way out of the three requests. Usage: node check.mjs <path to playwright-core>
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const url = pathToFileURL(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../ledge-agy-waiting.html')).href;
const { chromium } = createRequire(import.meta.url)(process.argv[2]);
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
const open = async s => { const p = await browser.newPage({ viewport: { width: 1400, height: 1000 } }); p.on('pageerror', e => { console.log('PAGE ERROR', s, e.message); process.exitCode = 1; }); await p.goto(`${url}?only=desktop&s=${s}`); const d = p.frameLocator('iframe'); await d.locator('.pending-card').waitFor(); return [p, d]; };
const expect = (name, ok) => { console.log(ok ? 'ok  ' : 'FAIL', name); if (!ok) process.exitCode = 1; };
const gone = d => d.locator('.pending-card').waitFor({ state: 'detached', timeout: 5000 }).then(() => true, () => false);
const terminal = async (s, key) => { const [p, d] = await open(s); await d.getByRole('button', { name: 'Ouvrir le terminal' }).click(); await d.locator('.xterm').first().click(); await p.waitForTimeout(500); await p.keyboard.press(key); await p.waitForTimeout(500); await p.keyboard.press('Control+Backquote'); expect(`${s}: ${key} in the terminal closes the request`, await gone(d)); const said = await d.getByText('Répondu dans le terminal').count(); /* an unread request leaves no trace; a command read in part keeps today's card */ expect(`${s}: the thread ${s === 'hugo' ? 'says so' : 'adds nothing for an unread request'}`, s === 'hugo' ? said > 0 : said === 0); };
const button = async (s, name) => { const [, d] = await open(s); await d.locator('.pending-card').getByRole('button', { name }).click(); expect(`${s}: « ${name} » closes the request`, await gone(d)); };
const count = async (q, want) => { const p = await browser.newPage({ viewport: { width: 1400, height: 1000 } }); await p.goto(`${url}?s=hugo&${q}`); const card = p.frameLocator('iframe >> nth=0').locator('.pending-card'); await card.waitFor(); const text = await card.innerText(); expect(`hugo: ${want}`, text.includes(want)); };
await Promise.all([
  count('only=desktop', '26 lignes cachées'), count('only=plus', '1 ligne cachée'), count('only=desktop&lang=en', '26 hidden lines'), count('only=plus&lang=en', '1 hidden line'),
  terminal('nova', '1'), terminal('iris', '2'), terminal('hugo', '1'), button('nova', 'Masquer cette alerte'), button('iris', 'Masquer cette alerte'), button('hugo', 'Refuser'),
  ...['nova', 'iris', 'hugo'].map(async s => { const [p, d] = await open(s); expect(`${s}: no « Autoriser »`, await d.getByRole('button', { name: /^Autoriser/ }).count() === 0); await p.waitForTimeout(500); await d.locator('.pending-card').click({ position: { x: 5, y: 5 } }); await p.keyboard.press('y'); await p.waitForTimeout(700); expect(`${s}: Y sends nothing`, await d.locator('.pending-card').count() === 1); })
]).catch(e => { console.log('FAIL', e.message.split('\n')[0]); process.exitCode = 1; });
// A small phone: the session, the whole warning and « Ouvrir le terminal » in view without scrolling.
for (const lang of ['fr', 'en']) {
  const p = await browser.newPage({ viewport: { width: 1800, height: 1600 } }); await p.goto(`${url}?only=petit&lang=${lang}`); const f = p.frameLocator('iframe'); await f.locator('#petit-question').waitFor(); await p.waitForTimeout(1500);
  for (const [id, r] of await f.locator('.mk-fig').evaluateAll(figs => figs.map(g => { const top = g.querySelector('.app > header').getBoundingClientRect().bottom, bar = g.querySelector('.tabbar').getBoundingClientRect().top, foot = g.querySelector('footer').getBoundingClientRect().top;
    const say = (s, end) => { const b = g.querySelector(s).getBoundingClientRect(); return Math.round(end - b.bottom) * (b.top >= top ? 1 : -1); }; return [g.id, { who: say('[data-who]', bar), why: say('[data-why]', Math.min(foot, bar)), open: say('[data-open]', bar) }]; }))) {
    const ok = r.who >= 0 && r.why >= 0 && r.open >= 0, line = `${lang} ${id}: name, warning and button in view (${r.who}, ${r.why}, ${r.open} px to spare)`;
    expect(line, ok);
  }
}
await browser.close();
