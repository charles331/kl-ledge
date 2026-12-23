import type { Page } from '@playwright/test';
import type { OpenRigState } from '@ledge/protocol';
import { test, expect, seedAtelier } from './fixtures';
import { fakeDaemon, session, twoProjects } from './daemon';
import { ideReady } from './ide';

// The activity bar's Rigs button (no « ! » since 2026-11-09) and the sidebar's OpenRig menu it opens (#194,
// docs/mockups/ledge-openrig-new-request.html §2); the rigs' actions and their confirmation, now in the OpenRig window's Topologie section.
test.use({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });

const LONG = 'a-rig-with-a-really-long-name-that-cannot-fit';
const rig = (id: string, name: string, status: 'running' | 'stopped') => ({ id, name, status, lifecycleState: status === 'running' ? 'running' : 'recoverable', seats: 0, running: 0, attention: 0, uptime: status === 'running' ? '2h' : null, snapshot: null, nodes: [] });
const state = (daemon: 'running' | 'stopped'): OpenRigState => ({
  installed: true, version: '0.6.14', daemon: daemon === 'running' ? { state: 'running', pid: 1, port: 7433 } : { state: 'stopped' }, kernel: { state: 'ready' }, at: new Date().toISOString(),
  rigs: [rig('1', 'starter', 'running'), rig('2', LONG, 'running'), { ...rig('k', 'kernel', 'running') }]
});
const sessions = [session('otto'), session('pim', { name: 'Pim', rig: { seat: 'dev@starter', name: 'starter' } })];
const rigsButton = (page: Page) => page.getByRole('navigation', { name: 'Activity bar' }).getByRole('button', { name: 'OpenRig rigs' });
/** The sidebar's OpenRig menu (the OpenRig window's former rail). */
const view = (page: Page) => page.getByRole('complementary', { name: /^OpenRig on / });
const nav = (page: Page) => view(page).getByRole('navigation', { name: 'OpenRig sections' });
/** The OpenRig window's Topologie section, opened from the menu. */
async function topology(page: Page) {
  await nav(page).getByRole('button', { name: 'Topology' }).click();
  const section = page.locator('.ide-orp').getByRole('region', { name: 'Topology' });
  await expect(section).toBeVisible();
  return section;
}

async function boot(page: Page, openrig: OpenRigState) {
  await seedAtelier(page);
  const daemon = await fakeDaemon(page, sessions, { projects: twoProjects, openrig, rigCommands: ['rig down starter --snapshot'] });
  await page.goto('/');
  // A Vite cold start (the run's first page) keeps the IDE's chunk loading past the default 5 s.
  await ideReady(page);
  return daemon;
}

test('the Rigs button opens the OpenRig menu; its Topologie section shows the rigs, a stop asks in the rig panel, then the Output shows the command', async ({ page }) => {
  const daemon = await boot(page, state('running'));
  await rigsButton(page).click();
  await expect(view(page)).toBeVisible();
  await expect(view(page).getByRole('button', { name: 'Restart the daemon' })).toBeVisible();
  await expect(nav(page).getByRole('button')).toHaveText([/^Missions/, /^Topology/, /^Specs/, /^Infrastructure/]);
  await expect(view(page).getByRole('button', { name: 'Launch a rig…' })).toBeVisible();
  await expect(rigsButton(page).locator('.ide-badge')).toHaveCount(0);

  const section = await topology(page);
  await section.getByRole('button', { name: /^starter/ }).click();
  const starter = section.getByRole('complementary', { name: 'starter' });
  await starter.getByRole('button', { name: 'Stop…' }).click();
  const conf = starter.getByRole('group', { name: /starter/ });
  await expect(conf).toContainText('rig down starter');
  await conf.getByRole('button', { name: /^Confirm/ }).click();
  await expect.poll(() => daemon.received.filter(m => m.type === 'openrig.act')).toEqual([expect.objectContaining({ action: expect.objectContaining({ kind: 'rig.stop', rig: 'starter' }) })]);

  await page.keyboard.press('Control+j');
  await page.getByRole('region', { name: 'Bottom panel' }).getByRole('tab', { name: 'Output' }).click();
  await expect(page.getByRole('region', { name: 'Bottom panel' })).toContainText('rig down starter --snapshot');
});

test('a stopped daemon puts no « ! » on Rigs (the user, 2026-11-09) and the menu offers « Start the daemon »', async ({ page }) => {
  await boot(page, state('stopped'));
  await expect(rigsButton(page).locator('.ide-badge')).toHaveCount(0);
  await rigsButton(page).click();
  await expect(view(page).getByRole('button', { name: 'Start the daemon' })).toBeVisible();
  await expect(view(page).getByRole('button', { name: 'Stop the daemon' })).toHaveCount(0);
});

// The old sidebar listed the rigs in 160 px; they now live in the window's Topologie section, whose narrowest place is a group among four.
test('in a narrow group a long rig name keeps its panel\'s actions visible', async ({ page }) => {
  await boot(page, state('running'));
  await rigsButton(page).click();
  const section = await topology(page);
  await page.keyboard.press('Control+b');
  for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Split right (Ctrl+\\)' }).first().click();
  await expect(page.locator('.dv-groupview')).toHaveCount(4);
  const group = page.locator('.dv-groupview').filter({ has: page.locator('.ide-orp') });
  await expect.poll(async () => (await group.boundingBox())!.width).toBeLessThan(640);
  await section.getByRole('button', { name: new RegExp(`^${LONG}`) }).click();
  const panel = section.getByRole('complementary', { name: LONG });
  await panel.scrollIntoViewIfNeeded();
  const stop = (await panel.getByRole('button', { name: 'Stop…' }).boundingBox())!, box = (await panel.boundingBox())!;
  expect(stop.x + stop.width).toBeLessThanOrEqual(box.x + box.width);
  expect(stop.width).toBeGreaterThan(8);
  expect(await group.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
});
