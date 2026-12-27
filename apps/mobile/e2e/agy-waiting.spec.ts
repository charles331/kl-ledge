// A request of agy's that Ledge did not read whole (docs/mockups/ledge-agy-waiting.html), on the real app with a fake PC: on a
// short phone who asks, the whole reason and the actions show together as the request opens, however long the text. SHOTS=<dir> saves the screens.
import { devices, expect, test, type Locator, type Page } from '@playwright/test';
import type { PhoneSession } from '@ledge/protocol';
import { copyFor, type Lang } from '../src/copy';
import { openRequest, startHarness, type Harness } from './harness';

const { defaultBrowserType: _phone, ...iPhone } = devices['iPhone 13'];
test.use(iPhone);
test.setTimeout(60_000);

const T = new Date(Date.now() - 60_000).toISOString();
const base = { project: 'boutique', repo: 'boutique', helpers: [], startedAt: T, lastActivityAt: T, unread: true, tool: 'agy' as const, state: 'waiting_permission' as const };
const hugo: PhoneSession = { ...base, id: 's-hugo', name: 'Hugo', title: 'Hugo · boutique', branch: 'chore/annee', topic: 'Script de fin d’année',
  pending: { key: 'k-hugo', kind: 'permission', tool: 'Bash', text: 'date +%Y\necho ligne 1\necho ligne 2\necho ligne 3\n⋯ (26 lines hidden)', source: 'pane', risk: 'high', riskReason: 'unknown', terminal: { why: 'cut', asks: 'permission', hidden: 26 } } };
const long: PhoneSession = { ...hugo, id: 's-long', topic: 'Contrôles de fin d’année',
  pending: { ...hugo.pending!, key: 'k-long', text: ['date +%Y', ...Array.from({ length: 11 }, (_, i) => `echo ligne ${i + 1}`), '⋯ (26 lines hidden)'].join('\n') } };
const nova: PhoneSession = { ...base, id: 's-nova', name: 'Nova', title: 'Nova · boutique', branch: 'feat/seo', topic: 'Audit du référencement',
  pending: { key: 'k-nova', kind: 'question', text: 'Approve McpTool: google-search-console/get_capabilities_of_every_property_the_account_can_read_today_and_since_last_year', source: 'pane', risk: 'high', riskReason: 'unknown', terminal: { why: 'unread', asks: 'permission', alert: 'a1' } } };

let h: Harness;
test.beforeEach(async () => { h = await startHarness(); h.daemon.sessions = [hugo, long, nova]; h.daemon.terminal = true; });
test.afterEach(async () => { await h?.close(); });

async function pair(page: Page, theme: 'dark' | 'light', lang: Lang) {
  await page.addInitScript(([t, l]) => { try { localStorage.setItem('ledge.theme', t!); localStorage.setItem('mobile.lang', l!); } catch { /* ignore */ } }, [theme, lang]);
  await page.goto(h.url);
  const c = copyFor(lang);
  await page.getByRole('link', { name: c.login.github }).click();
  await page.getByRole('button', { name: c.recover.code }).click();
  await h.pc.code();
  await page.getByRole('button', { name: c.compare.same }).click();
  h.pc.ok();
  await page.getByRole('link', { name: c.compare.seePending }).click();
  return c;
}

for (const [lang, theme] of [['fr', 'light'], ['fr', 'dark'], ['en', 'light'], ['en', 'dark']] as const) {
  test(`who asks, the reason and the actions show together as the request opens (${theme}, ${lang})`, async ({ page }) => {
    const c = await pair(page, theme, lang);
    const cut = [c.detail.terminal.cut(26), c.decide.deny] as const;
    for (const [name, key, id, who, topic, [why, second]] of [
      ['hugo', 'k-hugo', 's-hugo', 'Hugo', hugo.topic!, cut], ['long', 'k-long', 's-long', 'Hugo', long.topic!, cut],
      ['nova', 'k-nova', 's-nova', 'Nova', nova.topic!, [c.detail.terminal.permission, c.detail.terminal.hide]]] as const) {
      await openRequest(page, key, id);
      const main = page.locator('main'), foot = page.locator('footer').first();
      await expect(main.getByText(topic, { exact: true })).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      // Whole: between the header and the footer for what is read, between the footer's top and the tab bar for what is tapped.
      const inside = async (what: Locator, room: Locator) => {
        const [a, b] = [await what.boundingBox(), await room.boundingBox()];
        return a !== null && b !== null && a.y >= b.y && a.y + a.height <= b.y + b.height;
      };
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${theme}-${lang}.png` });
      for (const read of [main.getByText(topic, { exact: true }), main.getByText(`${who} · `), main.getByText(why, { exact: true })]) await expect.poll(() => inside(read, main), `${name}: ${await read.textContent()}`).toBe(true);
      for (const tap of [foot.getByRole('link', { name: c.detail.terminal.open }), foot.getByRole('button', { name: second })]) await expect.poll(() => inside(tap, foot), `${name}: ${await tap.textContent()}`).toBe(true);
      expect(await main.evaluate(m => m.scrollTop)).toBe(0);
    }
  });
}
