import type { Page } from '@playwright/test';
import type { Session } from '@ledge/protocol';
import { test, expect } from './fixtures';
import { fakeDaemon, session } from './daemon';
import { ideReady, tabOf } from './ide';

// Tabs « A · Pastilles » (#167, docs/mockups/ledge-tabs-pastilles.html), decision D4: dockview keeps its « ⌄ N » overflow, the strip
// scrolls so its tab in front is always whole, and dockview's thin scrollbar does not show under the pills.
test.use({ viewport: { width: 1280, height: 800 } });

const NAMES = ['Ida', 'Otto', 'Nova', 'Kai', 'Bo', 'Mia', 'Zed', 'Luna', 'Pim', 'Rio', 'Echo', 'Bix'];
const SESSIONS: Session[] = NAMES.map(n => session(n.toLowerCase(), { name: n, project: 'ledge', cwd: '/w/ledge', state: 'idle' }));

/** One group holding every session, the last one in front. */
async function boot(page: Page): Promise<void> {
  const ws = { version: 1, windows: ['main'], focus: 'g1', next: 2, groups: [{ id: 'g1', window: 'main',
    tabs: SESSIONS.map(s => ({ kind: 'session', ref: `local:${s.id}` })), active: SESSIONS.length - 1, link: null }] };
  await page.addInitScript(w => { try { localStorage.setItem('ledge.ide.workspace', w); } catch { /* ignore */ } }, JSON.stringify(JSON.stringify(ws)));
  await fakeDaemon(page, SESSIONS);
  await page.goto('/');
  await ideReady(page);
  await expect(tabOf(page, 'Bix')).toHaveClass(/dv-active-tab/);
}

/** How far the tab in front sticks out of its strip's visible part, left and right (0, 0 when it is whole). */
const cut = (page: Page) => page.evaluate(() => {
  const list = document.querySelector<HTMLElement>('.ide-dockview .dv-tabs-container')!;
  const t = list.querySelector('.dv-tab.dv-active-tab')!.getBoundingClientRect(), l = list.getBoundingClientRect();
  return [Math.max(0, Math.round(l.left - t.left)), Math.max(0, Math.round(t.right - l.right))];
});

test('the tab in front stays whole in an overflowing strip, after the overflow menu shows and when the window narrows', async ({ page }) => {
  await boot(page);
  await expect(page.locator('.ide-dockview .dv-tabs-overflow-dropdown-root')).toBeVisible();
  await expect.poll(() => cut(page)).toEqual([0, 0]);
  await page.setViewportSize({ width: 1000, height: 800 });
  await expect.poll(() => cut(page)).toEqual([0, 0]);
  // Picked in the overflow menu, the first tab and then one near the end each come in whole.
  for (const name of ['Ida', 'Echo']) {
    await page.locator('.ide-dockview .dv-tabs-overflow-dropdown-root').click();
    await page.locator('.dv-tabs-overflow-container .dv-tab').filter({ hasText: name }).click();
    await expect(tabOf(page, name)).toHaveClass(/dv-active-tab/);
    await page.mouse.move(5, 795);
    await expect.poll(() => cut(page)).toEqual([0, 0]);
  }
  // No scrollbar under the pills, though the strip scrolls.
  expect(await page.locator('.ide-dockview .dv-tabs-and-actions-container .dv-scrollbar').first().evaluate(el => getComputedStyle(el).display)).toBe('none');
  expect(await page.locator('.ide-dockview .dv-tabs-container').first().evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true);
});
