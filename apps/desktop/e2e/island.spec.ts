import type { Page } from '@playwright/test';
import { DEFAULT_ISLAND_PREFS, type ClientMessage, type IslandPrefs } from '@ledge/protocol';
import { test, expect, seedAtelier, fakeIsland } from './fixtures';
import { eight, fakeDaemon, twoProjects } from './daemon';

test.beforeEach(async ({ page }) => {
  await seedAtelier(page);
});

const nav = (page: Page) => page.getByRole('navigation', { name: 'Settings sections' });
const tab = (page: Page, name: string) => nav(page).getByRole('button', { name: new RegExp(`^${name}( |$)`) });
const heading = (page: Page) => page.locator('.settings-head h1');
const sw = (page: Page, name: string) => page.getByRole('switch', { name });
const group = (page: Page, name: string) => page.getByRole('radiogroup', { name });
/** A segmented option: its label is what is clicked (the radio itself is hidden under it, as in the mockup). */
const option = (page: Page, groupName: string, name: string) => group(page, groupName).locator('label').filter({ hasText: new RegExp(`^${name.replace(/[()]/g, '\\$&')}$`) });
const recorder = (page: Page) => page.getByRole('button', { name: /^Shortcut to reopen a request: / });
const caption = (page: Page) => page.locator('.island-preview figcaption > span');
const footerState = (page: Page) => page.getByRole('contentinfo').locator('.overlay-state');
const said = (page: Page) => page.evaluate(() => [...((window as unknown as { __ledgeToasts?: string[] }).__ledgeToasts ?? [])]);
const savedSaid = async (page: Page) => (await said(page)).filter(t => t.startsWith('Setting saved'));
type IslandSet = Extract<ClientMessage, { type: 'island.set' }>;
const setsOf = (received: ClientMessage[]) => received.filter((m): m is IslandSet => m.type === 'island.set');

/** The IDE is up, its tabs restored (its chunk loads on the first visit: it can take more than 5 s). */
async function booted(page: Page) {
  await expect(page.locator('.ide')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.ide-dockview .dv-tab').first()).toBeVisible();
}

/** The overview is up, then the status bar's island state opens Settings › Island. */
async function openIsland(page: Page) {
  await expect(footerState(page)).toHaveText('Island active');
  await footerState(page).click();
  await expect(heading(page)).toHaveText('Island');
}

test('Settings › Island: every control sends island.set with the whole settings, « Setting saved » once the daemon broadcasts, the preview follows', async ({ page }) => {
  const daemon = await fakeDaemon(page, eight, { projects: twoProjects });
  await page.goto('/'); await booted(page);
  await openIsland(page);
  await expect(tab(page, 'Island')).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('note')).toContainText('The island has no settings of its own any more.');
  await expect(page.locator('.preview-caption')).toHaveText(['Main 2560 × 1440', 'Screen 2 1920 × 1080']);
  // The preview: the island open on a request, on the main screen, centred.
  await expect(page.locator('.preview-screen.here .preview-island.pos-center')).toBeVisible();
  await expect(caption(page)).toHaveText('At rest, nothing is on screen. The island opens here on a request.');
  await expect(group(page, 'Island size').getByRole('radio', { name: 'Auto (125%)' })).toBeChecked();
  await expect(group(page, 'Island windows size')).toHaveCount(0);
  await expect(sw(page, 'Agents’ words')).toHaveCount(0);
  await expect(sw(page, 'Subagents in the island')).toHaveCount(0);

  const expectLast = async (count: number, prefs: Partial<IslandPrefs>, notice: string) => {
    await expect.poll(() => setsOf(daemon.received).length).toBe(count);
    expect(setsOf(daemon.received).at(-1)!.prefs).toMatchObject(prefs);
    await expect(page.locator('.toast', { hasText: notice })).toBeVisible();
  };

  // Position: the island moves to the right quarter of the main screen.
  await option(page, 'Island position', 'Right').click();
  await expectLast(1, { position: 'right' }, 'Setting saved · Position: Right');
  await expect(page.locator('.preview-island')).toHaveClass(/pos-right/);
  // Screen: the island goes to the second screen, the hint gives its size, Auto reads it.
  await option(page, 'Screen', 'Screen 2').click();
  await expectLast(2, { screen: '#1', position: 'right' }, 'Setting saved · Screen 2');
  await expect(page.locator('.preview-screen.here .preview-caption')).toHaveText('Screen 2 1920 × 1080');
  await expect(page.getByText('The island sits at the top of this screen (1920 × 1080).')).toBeVisible();
  await expect(group(page, 'Island size').getByRole('radio', { name: 'Auto (100%)' })).toBeChecked();
  // Discreet left with the floating island (#27): neither its switch nor the preview's maximised window remain.
  await expect(sw(page, 'Discreet under a window')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Simulate a maximised window' })).toHaveCount(0);
  // Sizes.
  await option(page, 'Island size', '150%').click();
  await expectLast(3, { islandScale: 1.5 }, 'Setting saved · Island size 150%');
  await expect(page.locator('.preview-island')).toHaveAttribute('style', /--k: ?1\.5/);
  // What the island does.
  await sw(page, 'Allow and answer from the island').click();
  await expectLast(4, { shows: { quick: false, finished: true } }, 'Setting saved · Answers in Ledge Desktop only');
  await sw(page, 'Notice when an agent is done').click();
  await expectLast(5, { shows: { quick: false, finished: false } }, 'Setting saved · No task finished notice');
  // Each change is said once, and the whole settings went each time (the retired fields as the daemon held them).
  await expect.poll(async () => (await savedSaid(page)).length).toBe(5);
  expect(setsOf(daemon.received).at(-1)!.prefs).toEqual({
    ...DEFAULT_ISLAND_PREFS, screen: '#1', position: 'right', islandScale: 1.5, shows: { quick: false, finished: false, say: true, helpers: true }
  });
});

test('« Show the island » off: everything else is disabled, the preview is empty, the footer says « Island hidden » and opens the section again', async ({ page }) => {
  const daemon = await fakeDaemon(page, eight, { projects: twoProjects });
  await page.goto('/'); await booted(page);
  await openIsland(page);
  await sw(page, 'Show the island').click();
  await expect(page.locator('.toast', { hasText: 'Setting saved · Island hidden' })).toBeVisible();
  expect(setsOf(daemon.received).map(m => m.prefs)).toEqual([{ ...DEFAULT_ISLAND_PREFS, visible: false }]);
  await expect(sw(page, 'Show the island')).toHaveAttribute('aria-checked', 'false');
  await expect(sw(page, 'Show the island')).toBeEnabled();
  for (const name of ['Allow and answer from the island', 'Notice when an agent is done']) await expect(sw(page, name)).toBeDisabled();
  for (const name of ['Screen', 'Island position', 'Island size']) {
    await expect(group(page, name)).toHaveAttribute('aria-disabled', 'true');
    for (const r of await group(page, name).getByRole('radio').all()) await expect(r).toBeDisabled();
  }
  await expect(recorder(page)).toBeDisabled();
  await expect(page.locator('.preview-island')).toHaveCount(0);
  await expect(page.locator('.preview-screen.here')).toHaveCount(0);
  await expect(caption(page)).toHaveText('The island is hidden. Ledge Desktop still lets you know.');
  // The footer, back on the overview.
  await page.getByRole('navigation', { name: 'Activity bar' }).getByRole('button', { name: 'Atelier (tab)' }).click();
  await expect(nav(page)).toBeHidden();
  await expect(footerState(page)).toHaveText('Island hidden');
  await expect(footerState(page)).toHaveClass(/off/);
  await footerState(page).click();
  await expect(heading(page)).toHaveText('Island');
  await expect(sw(page, 'Show the island')).toHaveAttribute('aria-checked', 'false');
  // Kept by the daemon: a reload still says it.
  await page.goto('/'); await booted(page);
  await expect(footerState(page)).toHaveText('Island hidden');
});

test('the shortcut recorder: Edit, a key without Ctrl, Alt or ⊞ is refused, Escape cancels in place, Ctrl Alt K is sent and shown in Keyboard shortcuts', async ({ page }) => {
  const daemon = await fakeDaemon(page, eight, { projects: twoProjects });
  await page.goto('/'); await booted(page);
  // The island (another window of the app) tries each new combination with Windows before it is saved.
  await fakeIsland(page);
  await openIsland(page);
  await expect(recorder(page)).toHaveText('Ctrl Alt LEdit');
  await recorder(page).click();
  await expect(recorder(page)).toHaveText('Press…Cancel');
  await expect(recorder(page)).toHaveClass(/recording/);
  await expect(page.getByText('Press the combination you want. Esc to cancel.')).toBeVisible();
  await page.keyboard.press('k');
  await expect(page.locator('.toast', { hasText: 'Add Ctrl, Alt or ⊞: the shortcut has to work anywhere in Windows.' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(recorder(page)).toHaveText('Ctrl Alt LEdit');
  await expect(heading(page)).toHaveText('Island');
  expect(setsOf(daemon.received)).toHaveLength(0);
  await recorder(page).click();
  await page.keyboard.press('Control+Alt+K');
  await expect(page.locator('.toast', { hasText: 'Setting saved · Reopen a request: Ctrl Alt K' })).toBeVisible();
  expect(setsOf(daemon.received).map(m => m.prefs.shortcut)).toEqual(['Ctrl Alt K']);
  await expect(recorder(page)).toHaveText('Ctrl Alt KEdit');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  // Keyboard shortcuts: the island's row shows it, and its « Edit » comes back here.
  await tab(page, 'Keyboard shortcuts').click();
  const row = page.locator('.set-row', { hasText: 'Reopen the oldest request' });
  await expect(row.locator('kbd')).toHaveText('Ctrl Alt K');
  await row.getByRole('button', { name: 'Edit the island’s shortcut' }).click();
  await expect(heading(page)).toHaveText('Island');
});

test('a daemon too old for the island: no footer state, the section says so and a change is refused under its row', async ({ page }) => {
  const daemon = await fakeDaemon(page, eight, { projects: twoProjects, island: 'unknown' });
  await page.goto('/'); await booted(page);
  await expect(footerState(page)).toHaveCount(0);
  await page.keyboard.press('Control+Comma');
  await tab(page, 'Island').click();
  await expect(page.locator('.set-well[role=status]')).toHaveText('The local daemon is too old for the island’s settings: update it.');
  await sw(page, 'Notice when an agent is done').click();
  await expect(page.locator('.settings-scroll').getByRole('alert')).toHaveText('The local daemon is too old for the island’s settings: update it.');
  expect(setsOf(daemon.received)).toHaveLength(0);
});

// In the IDE the narrowest window (640 × 480, tauri.conf.json's minWidth) leaves the Settings tab about 344 px: its narrow layouts
// follow the tab's width, and the island sizes' segmented controls (Auto … 200%) tighten, then wrap.
test('the narrowest window (640 × 480): Settings › Island fits without a side scroll, the two screens stacked', async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 480 });
  await fakeDaemon(page, eight, { projects: twoProjects });
  await page.goto('/'); await booted(page);
  // The IDE's status bar has no room left for the island's state at this width: Ctrl+, opens the section.
  await page.keyboard.press('Control+Comma');
  await tab(page, 'Island').click();
  await expect(heading(page)).toHaveText('Island');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), 'the page does not scroll sideways').toBe(true);
  expect(await page.locator('.settings-scroll').evaluate(e => e.scrollWidth <= e.clientWidth + 1), 'the settings do not scroll sideways').toBe(true);
  await expect(page.locator('.preview-desk')).toHaveCSS('flex-direction', 'column');
  const right = (await page.locator('.settings-scroll').boundingBox())!;
  for (const card of await page.locator('.set-card').all()) {
    const b = (await card.boundingBox())!;
    expect(b.x + b.width, 'each card fits').toBeLessThanOrEqual(right.x + right.width + 1);
  }
});
