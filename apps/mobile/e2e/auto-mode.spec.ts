// « Autoriser et passer en mode auto » on the phone (docs/mockups/ledge-claude-auto-mode.md §2.3, approved 1a 2a 3a; design-ux
// e65743a3 for the device check), on the real app with a fake PC: Rex's command dialog offers it, Mila's file dialog does not.
// The tap opens the device's prompt at once (Chromium's virtual authenticator stands for Face ID) and sends accept + toAuto
// with the assertion; « Demande traitée » then says the session is in auto mode. SHOTS=<dir> saves the mockup's phone screens.
import { devices, expect, test, type Page } from '@playwright/test';
import type { PhoneClientMessage, PhoneSession } from '@ledge/protocol';
import { copyFor, type Lang } from '../src/copy';
import { createDeviceCheck } from '../test/fakePc';
import { openRequest, startHarness, type Harness } from './harness';

// An iPhone's screen with an Android browser's name: Chromium's virtual authenticator then counts as the platform's (as in
// confirm.spec.ts), so this phone can sign.
const android = devices['Pixel 7'].userAgent;
const { defaultBrowserType: _phone, ...iPhone } = devices['iPhone 13'];
const { defaultBrowserType: _tablet, ...tablet } = devices['iPad Pro 11 landscape'];
const iPhone13 = { ...iPhone, userAgent: android };
const iPad = { ...tablet, userAgent: android };
test.skip(({ browserName }) => browserName !== 'chromium', 'The virtual authenticator is a Chromium DevTools feature');
test.describe.configure({ mode: 'serial' });
test.setTimeout(90_000);

const T = new Date(Date.now() - 600_000).toISOString();
const base = { project: 'ledge', repo: 'ledge', helpers: [], startedAt: T, lastActivityAt: T, unread: true, tool: 'claude' as const, state: 'waiting_permission' as const };
const rex = (lang: Lang): PhoneSession => ({ ...base, id: 's-rex', name: 'Rex', title: 'Rex · ledge', branch: 'fix/relay-push', topic: lang === 'fr' ? 'Relancer les notifications perdues' : 'Retry the lost notifications',
  pending: { key: 'k-rex', kind: 'permission', tool: 'Bash', text: 'pnpm --filter @paradow/ledge-relay test -- push', source: 'pane', risk: 'low', riskReason: 'read_only_command', autoMode: true } });
const REX_COMMAND = 'pnpm --filter @paradow/ledge-relay test -- push';
const mila = (lang: Lang): PhoneSession => ({ ...base, id: 's-mila', name: 'Mila', title: 'Mila · ledge', branch: 'feat/retry-queue', topic: lang === 'fr' ? 'File de nouvelles tentatives' : 'Retry queue',
  pending: { key: 'k-mila', kind: 'diff', tool: 'Write', text: 'apps/relay/src/push/retry.ts', source: 'pane', risk: 'low', riskReason: 'edit_inside_folder' } });

let h: Harness;
test.beforeEach(async () => { h = await startHarness(); h.daemon.device = createDeviceCheck(h.url); });
test.afterEach(async () => { await h?.close(); });

const decides = () => h.pc.received.map(t => JSON.parse(t) as PhoneClientMessage).filter((m): m is Extract<PhoneClientMessage, { type: 'session.decide' }> => m.type === 'session.decide');
async function shot(page: Page, name: string) {
  if (!process.env.SHOTS) return;
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
}
/** Paired, with a passkey the PC keeps: this phone can sign, so the choice shows where a dialog offers it. */
async function pair(page: Page, theme: 'dark' | 'light', lang: Lang) {
  h.daemon.sessions = [rex(lang), mila(lang)];
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true } });
  await page.addInitScript(([t, l]) => { try { localStorage.setItem('ledge.theme', t!); localStorage.setItem('mobile.lang', l!); } catch { /* ignore */ } }, [theme, lang]);
  await page.goto(h.url);
  const c = copyFor(lang);
  await page.getByRole('link', { name: c.login.github }).click();
  await page.getByRole('button', { name: c.recover.code }).click();
  await h.pc.code();
  await page.getByRole('button', { name: c.compare.same }).click();
  h.pc.ok();
  await page.getByRole('button', { name: c.enroll.go }).click();
  await expect(page.getByText(c.enroll.done)).toBeVisible();
  await page.getByRole('link', { name: c.compare.seePending }).click();
  return c;
}

for (const lang of ['fr', 'en'] as const) {
  for (const theme of ['dark', 'light'] as const) {
    test.describe(() => {
      test.use(iPhone13);
      test(`Rex: the choice after « Toujours », its line; the tap is checked by the device and Rex goes to auto mode (${theme}, ${lang})`, async ({ page }) => {
        const c = await pair(page, theme, lang);
        await openRequest(page, 'k-rex', 's-rex');
        const button = page.getByRole('button', { name: c.autoMode.button });
        await expect(button).toBeEnabled();
        const order = await page.locator('footer button, footer p').allTextContents();
        expect(order.indexOf(c.autoMode.button)).toBe(order.findIndex(x => x.startsWith(lang === 'fr' ? 'Toujours' : 'Always')) + 1);
        await expect(page.getByText(c.autoMode.line('Rex'))).toBeVisible();
        // A 664 px screen: the footer would take more than half of it, so the screen scrolls as one and opens at the top, the
        // command and Refuser / Autoriser on the first screen (design-ux 0220c963).
        await expect(page.locator('[data-scroll="page"]')).toHaveCount(1);
        await expect(page.getByText(REX_COMMAND).first()).toBeInViewport({ ratio: 1 });
        await expect(page.getByRole('button', { name: c.decide.allow, exact: true })).toBeInViewport();
        await shot(page, `tel-rex-${theme}-${lang}`);
        await page.locator('[data-scroll="page"]').evaluate(e => { e.scrollTop = e.scrollHeight; });
        await expect(page.getByText(c.autoMode.line('Rex'))).toBeInViewport();
        await shot(page, `tel-rex-bas-${theme}-${lang}`);

        await openRequest(page, 'k-mila', 's-mila');
        await expect(page.getByRole('button', { name: c.decide.allow })).toBeVisible();
        await expect(page.getByRole('button', { name: c.autoMode.button })).toHaveCount(0);
        await expect(page.getByText(c.autoMode.line('Mila'))).toHaveCount(0);
        // Without the auto choice the footer stays under half the screen, pinned as before.
        await expect(page.locator('[data-scroll="page"]')).toHaveCount(0);
        await shot(page, `tel-mila-${theme}-${lang}`);

        await openRequest(page, 'k-rex', 's-rex');
        await page.getByRole('button', { name: c.autoMode.button }).click();
        await expect(page.getByText(c.result.allowed)).toBeVisible();
        await expect(page.getByText(c.autoMode.result('Rex'))).toBeVisible();
        expect(decides()).toMatchObject([{ id: 's-rex', decision: 'accept', toAuto: true, expect: { key: 'k-rex' }, assertion: { id: expect.any(String) } }]);
        await shot(page, `tel-fait-${theme}-${lang}`);
      });
    });
  }
}

for (const theme of ['dark', 'light'] as const) {
  test.describe(() => {
    test.use(iPad);
    test(`a wide screen: the choice follows « Toujours » on the row, its line after « Toujours »'s (${theme})`, async ({ page }) => {
      const c = await pair(page, theme, 'fr');
      // The request beside the list (the Split's detail, Y / N said on its row).
      await openRequest(page, 'k-rex', 's-rex');
      const button = page.getByRole('button', { name: c.autoMode.button });
      await expect(button).toBeEnabled();
      await expect(page.getByText(c.autoMode.line('Rex'))).toBeVisible();
      await expect(page.locator('[data-scroll="page"]')).toHaveCount(0);
      await expect(page.getByText(REX_COMMAND).first()).toBeInViewport({ ratio: 1 });
      await shot(page, `tel-large-${theme}`);
    });
  });
}

for (const theme of ['dark', 'light'] as const) {
  test.describe(() => {
    test.use({ ...iPhone13, viewport: { width: 664, height: 390 } });
    test(`a phone on its side keeps its own rule: the footer pinned, the command whole above it (${theme})`, async ({ page }) => {
      const c = await pair(page, theme, 'fr');
      await openRequest(page, 'k-rex', 's-rex');
      await expect(page.getByRole('button', { name: c.autoMode.button })).toBeEnabled();
      await expect(page.locator('[data-scroll="page"]')).toHaveCount(0);
      await expect(page.getByText(REX_COMMAND).first()).toBeInViewport({ ratio: 1 });
      await shot(page, `tel-couche-${theme}`);
    });
  });
}
