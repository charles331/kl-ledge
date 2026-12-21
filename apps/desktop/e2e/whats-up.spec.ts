import type { Page } from '@playwright/test';
import { test, expect, seedAtelier } from './fixtures';
import { fakeDaemon } from './daemon';

// « What's up ? » (docs/mockups/ledge-whats-up.html) against the fixture releases (e2e/whats-up-fixture: 0.0.1 one clip, 0.0.2 four
// clips whose second is not a video, 0.0.3 one clip), embedded by playwright.config.ts's LEDGE_WHATS_UP_DIR.

/** Desktop at `app`, updated from `from` (`desktop.update.seen`, as the updater leaves it), storage set once before the first load. */
async function start(page: Page, o: { app: string; from?: string; seen?: string; lang?: 'fr' | 'en'; theme?: 'dark' | 'light' }) {
  await seedAtelier(page);
  await page.addInitScript(o2 => {
    (window as unknown as { __ledgeAppVersion?: string }).__ledgeAppVersion = o2.app;
    try {
      if (sessionStorage.getItem('wu-seeded')) return;
      sessionStorage.setItem('wu-seeded', '1');
      if (o2.from) localStorage.setItem('desktop.update.seen', o2.from);
      if (o2.seen) localStorage.setItem('desktop.whatsup.seen', o2.seen);
      if (o2.lang) localStorage.setItem('desktop.lang', o2.lang);
      if (o2.theme) localStorage.setItem('desktop.theme', o2.theme);
    } catch { /* ignore */ }
  }, o);
  await fakeDaemon(page, []);
  await page.goto('/');
  await expect(page.locator('.ide')).toBeVisible({ timeout: 20_000 });
}

const sheet = (page: Page) => page.getByRole('dialog', { name: /What’s up/ });

test('opens at the first start after an update, chains the list, and stays closed once closed with the box checked', async ({ page }) => {
  await start(page, { app: '0.0.2', from: '0.0.1' });
  const wu = sheet(page);
  await expect(wu).toBeVisible();
  // D1: the release notes panel does not open on its own.
  await expect(page.getByRole('dialog', { name: /Ledge was updated/ })).toHaveCount(0);
  await expect(wu.locator('.wu-sub')).toHaveText(/^4 new features since 0\.0\.1/);
  // D7: the manifest's English, French when it has none.
  await expect(wu.getByRole('heading', { level: 3 })).toHaveText('Launch a rig from Ledge');
  await expect(wu.locator('.wu-it')).toHaveCount(4);
  await expect(wu.locator('.wu-it').nth(1)).toContainText('Les missions OpenRig dans Ledge');
  // The first clip plays on its own and the next one follows at its end (D3): the second is not a video (state 5).
  await expect(wu.locator('.wu-err')).toContainText('The video doesn’t play', { timeout: 20_000 });
  await expect(wu.locator('.wu-err')).toContainText('openrig-gate.webm');
  await expect(wu.getByRole('button', { name: 'Play (Space)' })).toBeDisabled();
  await expect(wu.locator('.wu-it').nth(0)).toHaveClass(/seen/);
  // Next, then the last one: « Done », no « Skip ».
  await wu.getByRole('button', { name: /^Next/ }).click();
  await wu.locator('.wu-it').nth(3).click();
  await expect(wu.locator('.wu-k')).toHaveText('4 of 4');
  await expect(wu.getByRole('button', { name: 'Skip' })).toHaveCount(0);
  await expect(wu.getByRole('checkbox', { name: 'Don’t show again for this version' })).toBeChecked();
  await wu.getByRole('button', { name: 'Done' }).click();
  await expect(wu).toHaveCount(0);
  await page.reload();
  await expect(page.locator('.ide')).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(500);
  await expect(sheet(page)).toHaveCount(0);
});

test('with the box unchecked it comes back at the next start; Escape closes it; the keys move', async ({ page }) => {
  await start(page, { app: '0.0.2', from: '0.0.1' });
  const wu = sheet(page);
  await expect(wu).toBeVisible();
  await wu.focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(wu.locator('.wu-k')).toHaveText('3 of 4');
  await page.keyboard.press('ArrowLeft');
  await expect(wu.locator('.wu-k')).toHaveText('2 of 4');
  await wu.getByRole('checkbox').uncheck();
  await wu.locator('.wu-h').click();
  await page.keyboard.press('Escape');
  await expect(wu).toHaveCount(0);
  await page.reload();
  await expect(sheet(page)).toBeVisible({ timeout: 20_000 });
  await expect(sheet(page).locator('.wu-sub')).toHaveText(/since 0\.0\.1/);
});

test('after skipped versions, every embedded release since, grouped, the newest first (D4)', async ({ page }) => {
  await start(page, { app: '0.0.2', from: '0.0.0' });
  const wu = sheet(page);
  await expect(wu.locator('.wu-sub')).toHaveText(/^You’re moving from 0\.0\.0 to 0\.0\.2 · 5 new features/);
  await expect(wu.locator('.wu-grp')).toHaveText(['0.0.2', '0.0.1']);
  await expect(wu.locator('.wu-it')).toHaveCount(5);
  await expect(wu.locator('.wu-k')).toHaveText('0.0.2 · 1 of 5');
});

test('a release with one clip: no list, « Close » alone', async ({ page }) => {
  await start(page, { app: '0.0.3', from: '0.0.2' });
  const wu = sheet(page);
  await expect(wu.locator('.wu-sub')).toHaveText(/^One new feature since 0\.0\.2/);
  await expect(wu.locator('.wu-list')).toHaveCount(0);
  await expect(wu.getByRole('button', { name: /^Next/ })).toHaveCount(0);
  await wu.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(wu).toHaveCount(0);
});

test('a first install shows nothing; « Replay What’s up? » in Settings › About and the palette bring it back; its notes link opens the release notes', async ({ page }) => {
  await start(page, { app: '0.0.2' });
  await page.waitForTimeout(500);
  await expect(sheet(page)).toHaveCount(0);
  await page.keyboard.press('Control+Comma');
  await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: /^About/ }).click();
  await page.getByRole('button', { name: 'Replay What’s up?' }).click();
  const wu = sheet(page);
  await expect(wu).toBeVisible();
  await expect(wu.locator('.wu-sub')).toHaveText(/^4 new features/);
  await wu.getByRole('button', { name: 'Release notes' }).click();
  await expect(wu).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: 'What’s new in Ledge 0.0.2' })).toBeVisible();
  await page.getByRole('dialog', { name: 'What’s new in Ledge 0.0.2' }).getByRole('button', { name: 'Close' }).click();

  await page.keyboard.press('Control+k');
  await page.getByRole('combobox').fill('what');
  const row = page.getByRole('option', { name: /What’s up\? — replay the new features/ });
  await expect(row).toContainText('0.0.2 · 4 videos');
  await row.click();
  await expect(sheet(page)).toBeVisible();
});

test('the About button is greyed when the installed version has no clip, and the palette has no row', async ({ page }) => {
  await start(page, { app: '0.0.9', from: '0.0.8' });
  await page.keyboard.press('Control+Comma');
  await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: /^About/ }).click();
  await expect(page.getByRole('button', { name: 'Replay What’s up?' })).toBeDisabled();
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox').fill('what');
  await expect(page.getByRole('option', { name: /replay the new features/ })).toHaveCount(0);
});

// Zoomed captures for the review against the mockup (states 1, 3, 4, 5, 7), French, dark and light.
for (const theme of ['dark', 'light'] as const) {
  test(`captures, ${theme}`, async ({ page }, info) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await start(page, { app: '0.0.2', from: '0.0.1', lang: 'fr', theme });
    const wu = sheet(page);
    await expect(wu).toBeVisible();
    const shot = async (name: string) => { await page.waitForTimeout(250); await wu.screenshot({ path: info.outputPath(`whats-up-${name}-${theme}.png`), scale: 'device' }); };
    // State 1 paused on the first clip, its list and footer.
    await wu.getByRole('button', { name: 'Pause (Espace)' }).click();
    await shot('startup');
    // State 5: the unreadable clip.
    await wu.locator('.wu-it').nth(1).click();
    await expect(wu.locator('.wu-err')).toBeVisible();
    await shot('unreadable');
    // State 2: the last one.
    await wu.locator('.wu-it').nth(3).click();
    await wu.getByRole('button', { name: 'Pause (Espace)' }).click();
    await shot('last');
    await page.screenshot({ path: info.outputPath(`whats-up-page-${theme}.png`) });
    await wu.getByRole('button', { name: 'Terminer' }).click();
    // State 7: Réglages › À propos.
    await page.keyboard.press('Control+Comma');
    await page.getByRole('navigation', { name: 'Sections des réglages' }).getByRole('button', { name: /^À propos/ }).click();
    await page.locator('.about-notes').screenshot({ path: info.outputPath(`whats-up-about-${theme}.png`), scale: 'device' });
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+k');
    await page.getByRole('combobox').fill('what');
    await page.locator('.ide-palette').screenshot({ path: info.outputPath(`whats-up-palette-${theme}.png`) });
  });

  test(`captures of the skipped and one-clip states, ${theme}`, async ({ page }, info) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await start(page, { app: '0.0.2', from: '0.0.0', lang: 'fr', theme });
    const wu = sheet(page);
    await wu.getByRole('button', { name: 'Pause (Espace)' }).click();
    await page.waitForTimeout(250);
    await wu.screenshot({ path: info.outputPath(`whats-up-skipped-${theme}.png`) });
  });
}

test('one clip, French, dark', async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await start(page, { app: '0.0.3', from: '0.0.2', lang: 'fr', theme: 'dark' });
  const wu = sheet(page);
  await wu.getByRole('button', { name: 'Pause (Espace)' }).click();
  await page.waitForTimeout(250);
  await wu.screenshot({ path: info.outputPath('whats-up-one-dark.png') });
});
