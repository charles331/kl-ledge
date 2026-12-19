// The copy button of a reply's code blocks on the phone (issue #71, docs/mockups/ledge-thread-copy-code.html, the phone row;
// ledge-phone-copy-code-{rest,copied}-*.png), on the real app with a fake PC: always shown, a tap copies the block and says
// « ✓ Copié » for 1.5 s, and a line scrolled to its end stops before the button. SHOTS=<dir> saves the screens, dark and light.
import { devices, expect, test, type Page } from '@playwright/test';
import type { ThreadItem } from '@ledge/protocol';
import { copyFor } from '../src/copy';
import { startHarness, type Harness } from './harness';
import { hasWebkit } from './webkit';

const { defaultBrowserType: _phone, ...iPhone13 } = devices['iPhone 13'];
test.skip(({ browserName }) => browserName === 'webkit' && !hasWebkit, 'WebKit is not installed');
test.describe.configure({ mode: 'serial' });
test.use(iPhone13);

const T0 = Date.now() - 1_800_000;
const at = (m: number) => new Date(T0 + m * 60_000).toISOString();
const rex = { project: 'ledge', repo: 'ledge', helpers: [], startedAt: at(0), lastActivityAt: at(20), unread: false,
  id: 's-rex', name: 'Rex', tool: 'claude' as const, title: 'Rex · ledge', state: 'idle' as const, branch: 'feat/copy-code' };
const SHORT = 'pnpm --filter desktop typecheck';
const WIDE = 'pnpm --filter desktop test -- test/reply-shell.test.tsx --reporter=verbose';
const THREAD: ThreadItem[] = [
  { kind: 'prompt', id: 'p1', at: at(1), turn: 1, text: 'Le typecheck du desktop casse depuis le dernier merge. Regarde.' },
  { kind: 'reply', id: 'r1', at: at(4), turn: 1, text: 'Le typecheck repasse : `btw` lisait `canAct` avant sa déclaration.\n\nPour le relancer seul :\n\n```sh\n' + SHORT
    + '\n```\n\nEt le test qui le couvre :\n\n```sh\n' + WIDE + '\n```' }
];

let h: Harness;
test.beforeEach(async () => { h = await startHarness(); });
test.afterEach(async () => { await h?.close(); });

async function shot(page: Page, name: string) {
  if (!process.env.SHOTS) return;
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
}
async function open(page: Page, theme: 'dark' | 'light', browserName: string) {
  // WebKit grants no clipboard to a test: there the button copies into a stand-in, so its look can still be taken.
  if (browserName === 'webkit') await page.addInitScript(() => { Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.resolve() }, configurable: true }); });
  h.daemon.sessions = [rex];
  h.daemon.threads = { [rex.id]: THREAD };
  await page.addInitScript(([t]) => { try { localStorage.setItem('ledge.theme', t!); localStorage.setItem('mobile.lang', 'fr'); } catch { /* ignore */ } }, [theme]);
  await page.goto(h.url);
  const c = copyFor('fr');
  await page.getByRole('link', { name: c.login.github }).click();
  await page.getByRole('button', { name: c.recover.code }).click();
  await h.pc.code();
  await page.getByRole('button', { name: c.compare.same }).click();
  h.pc.ok();
  await page.getByRole('link', { name: c.compare.seePending }).click();
  await page.evaluate(x => { location.hash = x; }, `#/thread/${rex.id}`);
  await expect(page.getByText((THREAD[0] as { text: string }).text)).toBeVisible();
}

for (const theme of ['dark', 'light'] as const) {
  test(`a reply's code blocks: the button at rest, tapped, and the free corner — ${theme}`, async ({ page, browserName }) => {
    await open(page, theme, browserName);
    const buttons = page.getByRole('button', { name: 'Copier le code' });
    await expect(buttons).toHaveCount(2);
    await buttons.nth(1).scrollIntoViewIfNeeded();
    await shot(page, `phone-rest-${theme}-${browserName}`);
    // The wide line, scrolled to its end: it stops before the button, which has not moved.
    const frame = page.locator('pre').nth(1).locator('..');
    const before = await buttons.nth(1).boundingBox();
    const gap = await frame.evaluate(f => {
      const pre = f.querySelector('pre')!; pre.scrollLeft = pre.scrollWidth;
      const range = document.createRange(); range.selectNodeContents(pre);
      return f.querySelector('button')!.getBoundingClientRect().left - Math.max(...[...range.getClientRects()].map(r => r.right));
    });
    expect(gap).toBeGreaterThan(0);
    expect(await buttons.nth(1).boundingBox()).toEqual(before);
    await shot(page, `phone-wide-end-${theme}-${browserName}`);
    await frame.evaluate(f => { f.querySelector('pre')!.scrollLeft = 0; });
    if (browserName === 'chromium') await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await buttons.nth(0).click();
    await expect(buttons.nth(0)).toHaveText('Copié');
    await shot(page, `phone-copied-${theme}-${browserName}`);
    if (browserName === 'chromium') expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(SHORT);
    await expect(buttons.nth(0)).toHaveText('', { timeout: 3000 });
  });
}
