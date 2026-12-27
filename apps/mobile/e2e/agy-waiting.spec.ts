// A request of agy's that Ledge did not read whole (docs/mockups/ledge-agy-waiting.html), on the real app with a fake PC: on a
// short phone its reason is whole above the actions as the request opens. SHOTS=<dir> saves the screens.
import { devices, expect, test, type Page } from '@playwright/test';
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
const nova: PhoneSession = { ...base, id: 's-nova', name: 'Nova', title: 'Nova · boutique', branch: 'feat/seo', topic: 'Audit du référencement',
  pending: { key: 'k-nova', kind: 'question', text: 'Approve McpTool: google-search-console/get_capabilities', source: 'pane', risk: 'high', riskReason: 'unknown', terminal: { why: 'unread', asks: 'permission', alert: 'a1' } } };

let h: Harness;
test.beforeEach(async () => { h = await startHarness(); h.daemon.sessions = [hugo, nova]; h.daemon.terminal = true; });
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

for (const [lang, theme] of [['fr', 'light'], ['fr', 'dark'], ['en', 'dark']] as const) {
  test(`the reason is whole above « Ouvrir le terminal » as the request opens (${theme}, ${lang})`, async ({ page }) => {
    const c = await pair(page, theme, lang);
    for (const [name, key, id, why] of [['hugo', 'k-hugo', 's-hugo', c.detail.terminal.cut(26)], ['nova', 'k-nova', 's-nova', c.detail.terminal.permission]] as const) {
      await openRequest(page, key, id);
      const reason = page.locator('main').getByText(why, { exact: true });
      await expect(reason).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      await expect.poll(async () => {
        const [p, foot] = [await reason.boundingBox(), await page.locator('footer').first().boundingBox()];
        return p !== null && foot !== null && p.y > 0 && p.y + p.height <= foot.y;
      }).toBe(true);
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${theme}-${lang}.png` });
    }
  });
}
