import type { Page } from '@playwright/test';
import type { Session } from '@ledge/protocol';
import { test, expect, seedAtelier } from './fixtures';
import { fakeDaemon, session, twoProjects } from './daemon';
import { fleet } from './thread';

// #128 « Pages »: a tab's menu sends it to a new window, to a window already open, back to the main window, and a whole group
// into a new window. A detached window is a popout of the same document: in Chromium, a page of the same context.
test.use({ viewport: { width: 1920, height: 1080 } });
test.setTimeout(120_000);

const sessions: Session[] = [
  fleet.find(s => s.id === 'otto')!,
  session('nova', { name: 'Nova', project: 'ledge', cwd: '/w/ledge', state: 'working', model: 'claude-opus-5-5' }),
  session('pim', { name: 'Pim', project: 'ledge', cwd: '/w/ledge', state: 'idle', model: 'claude-opus-5-5' })
];

test.beforeEach(async ({ page }) => {
  await seedAtelier(page);
});

const tabOf = (root: Page, name: string) => root.locator('.dv-tab').filter({ has: root.locator('.tab-name', { hasText: new RegExp(`^${name}`) }) });
const shot = (name: string) => (process.env.LEDGE_SHOTS ? `${process.env.LEDGE_SHOTS}/${name}` : test.info().outputPath(name));
/** The workspace as the store saved it: its windows, and each group's window and tabs. */
const model = (page: Page) => page.evaluate(() => {
  const w = JSON.parse(JSON.parse(localStorage.getItem('ledge.ide.workspace')!)) as { windows: string[]; groups: { window: string; tabs: { kind: string; ref: string }[] }[] };
  return { windows: w.windows, groups: w.groups.map(g => ({ window: g.window, tabs: g.tabs.map(t => `${t.kind}:${t.ref}`) })) };
});
const windowOf = async (page: Page, ref: string) => (await model(page)).groups.find(g => g.tabs.includes(ref))?.window;

async function boot(page: Page) {
  await page.addInitScript(() => {
    try { localStorage.setItem('desktop.lang', 'en'); localStorage.setItem('desktop.theme', 'dark'); } catch { /* ignore */ }
    (window as unknown as { __ledgeShells: unknown }).__ledgeShells = { wsl: 'Ubuntu', powershell: false, cmd: false, gitBash: false };
  });
  await fakeDaemon(page, sessions, { projects: twoProjects });
  await page.goto('/');
  await expect(page.locator('.ide')).toBeVisible({ timeout: 30_000 });
}
async function open(page: Page, name: string): Promise<void> {
  const button = page.getByRole('navigation', { name: 'Activity bar' }).getByRole('button', { name: 'Projects', exact: true });
  if (!(await button.getAttribute('class'))?.includes('on')) await button.click();
  // A double click: a kept tab, not a preview the next one would replace.
  await page.getByRole('tree').getByRole('button', { name: new RegExp(`^${name}`) }).first().dblclick();
  await expect(tabOf(page, name)).toHaveClass(/dv-active-tab/);
}
async function menuItem(root: Page, tab: string, item: string | RegExp) {
  await tabOf(root, tab).click({ button: 'right' });
  const entry = root.getByRole('menuitem', { name: item });
  await expect(entry).toBeVisible();
  return entry;
}

test('a tab opens in a new window, another joins it, one comes back, and a whole group leaves for a window of its own', async ({ page }) => {
  await boot(page);
  await open(page, 'Otto');
  await open(page, 'Nova');
  await open(page, 'Pim');

  // « Open in new window »: Nova alone in a new window.
  const entry = await menuItem(page, 'Nova', 'Open in new window');
  await page.screenshot({ path: shot('pages-tab-menu.png') });
  const firstPop = page.context().waitForEvent('page');
  await entry.click();
  const pop = await firstPop;
  await expect(tabOf(pop, 'Nova')).toBeVisible();
  await expect(tabOf(page, 'Nova')).toHaveCount(0);
  const win = await windowOf(page, 'session:local:nova');
  expect(win).not.toBe('main');

  // « Move to “…” »: Pim joins the window already open, named after its front tab.
  await (await menuItem(page, 'Pim', /^Move to “.*Nova/)).click();
  await expect(tabOf(pop, 'Pim')).toBeVisible();
  await expect(tabOf(page, 'Pim')).toHaveCount(0);
  expect(await windowOf(page, 'session:local:pim')).toBe(win);

  // « Bring back to the main window », from the detached window's own menu.
  await (await menuItem(pop, 'Pim', 'Bring back to the main window')).click();
  await expect(tabOf(page, 'Pim')).toBeVisible();
  await expect(tabOf(pop, 'Pim')).toHaveCount(0);
  expect(await windowOf(page, 'session:local:pim')).toBe('main');

  // « Whole group to a new window »: Otto, Pim and the Atelier leave together; Nova's window stays.
  const before = (await model(page)).groups.find(g => g.window === 'main' && g.tabs.includes('session:local:otto'))!.tabs;
  expect(before.length).toBeGreaterThan(1);
  const secondPop = page.context().waitForEvent('page');
  await (await menuItem(page, 'Otto', 'Whole group to a new window')).click();
  const pop2 = await secondPop;
  await expect(tabOf(pop2, 'Otto')).toBeVisible();
  await expect(tabOf(pop2, 'Pim')).toBeVisible();
  const m = await model(page);
  expect(m.windows).toHaveLength(3);
  const moved = m.groups.find(g => g.tabs.includes('session:local:otto'))!;
  expect(moved.window).not.toBe('main');
  expect(moved.window).not.toBe(win);
  expect(moved.tabs).toEqual(before);
  // The main group emptied is drawn again in the main window, never in Nova's: that window keeps one group, no « Démarrer ».
  await expect(pop.locator('.dv-groupview')).toHaveCount(1);
  await expect(page.locator('.dv-groupview')).toHaveCount(1);
  await pop2.screenshot({ path: shot('pages-group-window.png') });
});

test('a tab alone in its window is offered no new window, only the way back and the other windows', async ({ page }) => {
  await boot(page);
  await open(page, 'Otto');
  await open(page, 'Nova');
  const popped = page.context().waitForEvent('page');
  await (await menuItem(page, 'Nova', 'Open in new window')).click();
  const pop = await popped;
  await expect(tabOf(pop, 'Nova')).toBeVisible();
  await tabOf(pop, 'Nova').click({ button: 'right' });
  await expect(pop.getByRole('menuitem', { name: 'Bring back to the main window' })).toBeVisible();
  await expect(pop.getByRole('menuitem', { name: 'Open in new window' })).toHaveCount(0);
  await expect(pop.getByRole('menuitem', { name: 'Whole group to a new window' })).toHaveCount(0);
});
