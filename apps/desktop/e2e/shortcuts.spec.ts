import type { Page } from '@playwright/test';
import { test, expect, seedAtelier, fakeIsland, islandHolds } from './fixtures';
import { eight, fakeDaemon, twoProjects } from './daemon';

/**
 * Settings › Keyboard shortcuts and › Island with the shortcuts made real (mockup docs/mockups/ledge-shortcuts.html, its eight
 * states, and its complement), in French and English, dark and light. Each state is checked, then captured at a device scale factor
 * of 2 into LEDGE_SHOTS (Playwright's own output otherwise) to hold against the mockup's captures.
 */
const shot = (name: string) => (process.env.LEDGE_SHOTS ? `${process.env.LEDGE_SHOTS}/${name}` : test.info().outputPath(name));
test.use({ viewport: { width: 1360, height: 860 }, deviceScaleFactor: 2 });

const RUNS = [['fr', 'dark'], ['fr', 'light'], ['en', 'dark']] as const;
type Lang = 'fr' | 'en';

for (const [lang, theme] of RUNS) test.describe(`${lang} ${theme}`, () => {
  const L = (fr: string, en: string) => (lang === 'fr' ? fr : en);
  const nav = (page: Page) => page.getByRole('navigation', { name: L('Sections des réglages', 'Settings sections') });
  const tab = (page: Page, fr: string, en: string) => nav(page).getByRole('button', { name: new RegExp(`^${L(fr, en)}( |$)`) });
  const recorder = (page: Page) => page.getByRole('button', { name: new RegExp(`^${L('Raccourci pour rouvrir une demande', 'Shortcut to reopen a request')} ?:`) });
  const does = (page: Page) => page.locator('section.set-card').filter({ has: page.getByRole('heading', { level: 2, name: L('Ce que fait l’île', 'What the island does') }) });
  const name = (state: string) => `shortcuts-${state}-${theme}-${lang}.png`;

  async function open(page: Page, section: 'shortcuts' | 'island', status?: ReturnType<typeof islandHolds>, taken: string[] = []) {
    await seedAtelier(page);
    await page.addInitScript(([l, t]) => { try { localStorage.setItem('desktop.lang', l!); localStorage.setItem('desktop.theme', t!); } catch { /* ignore */ } }, [lang as Lang, theme]);
    await fakeDaemon(page, eight, { projects: twoProjects });
    await page.goto('/');
    await expect(page.locator('.ide')).toBeVisible({ timeout: 20_000 });
    await fakeIsland(page, { taken, status });
    await page.keyboard.press('Control+Comma');
    await (section === 'shortcuts' ? tab(page, 'Raccourcis clavier', 'Keyboard shortcuts') : tab(page, 'Île', 'Island')).click();
    await expect(page.locator('.settings-head h1')).toHaveText(section === 'shortcuts' ? L('Raccourcis clavier', 'Keyboard shortcuts') : L('Île', 'Island'));
  }
  const page_ = async (page: Page, state: string) => { await page.waitForTimeout(300); await page.locator('.settings-page').screenshot({ path: shot(name(state)) }); };
  const card = async (page: Page, state: string) => { await does(page).scrollIntoViewIfNeeded(); await page.waitForTimeout(300); await does(page).screenshot({ path: shot(name(state)) }); };

  test('1 · the shortcuts, global and the island’s', async ({ page }) => {
    await open(page, 'shortcuts', islandHolds('Ctrl Alt L'));
    const global = page.getByRole('region', { name: L('Partout dans Windows', 'Anywhere in Windows') });
    await expect(global.locator('.set-label')).toHaveText([L('Rouvrir la plus ancienne demande', 'Reopen the oldest request'), L('Nouvelle session', 'New session'), L('Thème de l’île, clair ou sombre', 'Island theme, light or dark')]);
    await expect(page.getByRole('region', { name: L('Dans l’île', 'In the island') }).locator('kbd')).toHaveText(['Y / N', '1…9', 'O', 'D', L('Échap', 'Esc')]);
    await expect(page.getByText(L('Inactif', 'Not active'))).toHaveCount(0);
    await page_(page, 'list');
  });

  test('2 · Ctrl Alt L and Ctrl Alt T taken at startup: « Inactif », the sentence, a dot on the tabs', async ({ page }) => {
    await open(page, 'shortcuts', islandHolds('Ctrl Alt L', { reopen: false, theme: false }));
    await expect(page.getByRole('region', { name: L('Partout dans Windows', 'Anywhere in Windows') }).locator('.set-tag.warn')).toHaveCount(2);
    for (const [fr, en] of [['Raccourcis clavier', 'Keyboard shortcuts'], ['Île', 'Island']] as const)
      await expect(tab(page, fr, en).getByRole('img', { name: L('Un raccourci n’est pas actif', 'A shortcut is not active') })).toBeVisible();
    await page_(page, 'listInactive');
  });

  test('3 to 5 · the recorder, then a combination Windows gives: saved once the island holds it', async ({ page }) => {
    await open(page, 'island', islandHolds('Ctrl Alt L'));
    await card(page, 'island');
    await recorder(page).click();
    await expect(recorder(page)).toHaveClass(/recording/);
    await card(page, 'recording');
    await page.keyboard.press('Control+Alt+K');
    await expect(page.locator('.toast', { hasText: L('Rouvrir une demande : Ctrl Alt K', 'Reopen a request: Ctrl Alt K') })).toBeVisible();
    await expect(recorder(page)).toContainText('Ctrl Alt K');
    await page.waitForTimeout(300);
    await page.screenshot({ path: shot(name('changed')) });
  });

  test('6 · a combination Ledge uses: red on the row, the recorder keeps listening', async ({ page }) => {
    await open(page, 'island', islandHolds('Ctrl Alt L'));
    await recorder(page).click();
    await page.keyboard.press('Control+Alt+N');
    await expect(page.getByText(L('Ctrl Alt N sert déjà à « Nouvelle session ». Appuyez sur une autre combinaison.', 'Ctrl Alt N is already used for “New session”. Press another combination.'))).toBeVisible();
    await expect(recorder(page)).toHaveClass(/recording/);
    await card(page, 'ledgeConflict');
  });

  test('7 · a combination Windows or another app holds: red on the row, the old one stays', async ({ page }) => {
    await open(page, 'island', islandHolds('Ctrl Alt L'), ['Ctrl Alt K']);
    await recorder(page).click();
    await page.keyboard.press('Control+Alt+K');
    await expect(page.getByText(L('Ctrl Alt K est déjà pris par Windows ou une autre application. Ctrl Alt L reste actif.', 'Ctrl Alt K is already taken by Windows or another app. Ctrl Alt L stays active.'))).toBeVisible();
    await expect(recorder(page)).not.toHaveClass(/recording/);
    await expect(recorder(page)).toContainText('Ctrl Alt L');
    await card(page, 'outsideConflict');
  });

  test('8 · the reopen shortcut taken at startup: « Inactif » in the recorder and the sentence', async ({ page }) => {
    await open(page, 'island', islandHolds('Ctrl Alt L', { reopen: false }));
    await expect(recorder(page).locator('.set-tag.warn')).toHaveText(L('Inactif', 'Not active'));
    await expect(page.getByText(L('Ctrl Alt L n’est pas actif : Windows ou une autre application l’utilise déjà. Choisissez-en un autre.', 'Ctrl Alt L is not active: Windows or another app already uses it. Choose another one.'))).toBeVisible();
    await card(page, 'islandInactive');
  });
});
