import type { Page } from '@playwright/test';
import type { OpenRigState, RigSpec } from '@ledge/protocol';
import { test, expect, seedAtelier } from './fixtures';
import { fakeDaemon, session, twoProjects } from './daemon';
import { RIG_7A } from './openrig-fixtures';
import { ideReady } from './ide';

// The IDE's launch modal and OpenRig window (lot 7d, #194): « Launch a rig… » in the sidebar's OpenRig menu, the menu's sections opening
// the window on them, the window in a narrow group, and a restored OpenRig tab.
test.use({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });

const seat = (logicalId: string, runtime: string) => ({ logicalId, session: `${logicalId.replace('.', '-')}@ledge-survey`, runtime, model: null, sessionStatus: 'running', lifecycleState: 'running', activity: 'idle', stopped: false, work: 0 });
const rig = (id: string, name: string) => ({ id, name, status: 'running' as const, lifecycleState: 'running', seats: 2, running: 2, attention: 0, uptime: '2h', snapshot: null, nodes: [seat('dev.build', 'claude-code'), seat('dev.review', 'codex')] });
const state = {
  installed: true, version: '0.7.10', daemon: { state: 'running' as const, pid: 1, port: 7433 }, kernel: { state: 'ready' as const }, at: new Date().toISOString(),
  rigs: [rig('1', 'ledge-survey'), { ...rig('k', 'kernel'), nodes: [], seats: 1, running: 1 }]
};
const starter: RigSpec = { name: 'starter', source: 'builtin', path: '/specs/starter.yaml', edges: 0, pods: [{ id: 'dev', members: [{ id: 'builder', runtime: 'claude-code', agent: 'x' }, { id: 'reviewer', runtime: 'codex', agent: 'x' }] }] };
const sessions = [session('otto')];
const rigsButton = (page: Page) => page.getByRole('navigation', { name: 'Activity bar' }).getByRole('button', { name: 'OpenRig rigs' });
/** The sidebar's OpenRig menu (#194: the window's former rail). */
const view = (page: Page) => page.getByRole('complementary', { name: 'OpenRig on WSL' });
const nav = (page: Page) => view(page).getByRole('navigation', { name: 'OpenRig sections' });
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Launch a rig' });
const orp = (page: Page) => page.locator('.ide-orp');
const orpTab = (page: Page) => page.locator('.dv-tab').filter({ hasText: 'OpenRig · WSL' });

async function boot(page: Page) {
  await seedAtelier(page);
  const daemon = await fakeDaemon(page, sessions, {
    projects: twoProjects, openrig: state as unknown as OpenRigState, rigSpecs: [starter], machines: [{ id: 'local', label: 'WSL' }], ...RIG_7A,
    daemon: { version: '0.53.0', install: 'npm', systemd: true, openrigRig: true, openrigPolicy: true, openrigFresh: true, ping: true }
  });
  await page.goto('/');
  // A Vite cold start (the run's first page) keeps the IDE's chunk loading past the default 5 s.
  await ideReady(page);
  await rigsButton(page).click();
  await expect(view(page)).toBeVisible();
  return daemon;
}

test('« Launch a rig… » opens the modal: starter, a folder, Ctrl+Enter launches and opens « Rig · starter »', async ({ page }) => {
  const daemon = await boot(page);
  await view(page).getByRole('button', { name: 'Launch a rig…' }).click();
  await expect(dialog(page)).toBeVisible();
  await dialog(page).getByRole('button', { name: /starter/ }).click();
  await dialog(page).getByLabel('Folder').fill('/w/ledge');
  await page.keyboard.press('Control+Enter');
  await expect(dialog(page)).toHaveCount(0);
  await expect.poll(() => daemon.received.filter(m => m.type === 'openrig.launch' && !(m.launch as { plan?: boolean }).plan)).toEqual([
    expect.objectContaining({ launch: expect.objectContaining({ name: 'starter', cwd: '/w/ledge' }) })
  ]);
  await expect(page.locator('.dv-tab').filter({ hasText: 'Rig · starter' })).toBeVisible();
});

test('Escape closes the modal and launches nothing', async ({ page }) => {
  const daemon = await boot(page);
  await view(page).getByRole('button', { name: 'Launch a rig…' }).click();
  await expect(dialog(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
  expect(daemon.received.filter(m => m.type === 'openrig.launch')).toEqual([]);
});

test('a section of the menu opens « OpenRig · WSL » on it and rings it; another section moves the same tab', async ({ page }) => {
  await boot(page);
  await nav(page).getByRole('button', { name: /^Missions/ }).click();
  await expect(orpTab(page)).toHaveCount(1);
  await expect(orp(page).getByRole('heading', { name: 'Missions' })).toBeVisible();
  await expect(nav(page).getByRole('button', { name: /^Missions/ })).toHaveAttribute('aria-current', 'page');
  // The window has no rail of its own any more: its sections are the sidebar's.
  await expect(orp(page).getByRole('navigation')).toHaveCount(0);
  await nav(page).getByRole('button', { name: /^Infrastructure/ }).click();
  await expect(orp(page).getByRole('heading', { name: 'Infrastructure' })).toBeVisible();
  await expect(orpTab(page)).toHaveCount(1);
  await expect(nav(page).getByRole('button', { name: /^Infrastructure/ })).toHaveAttribute('aria-current', 'page');
  await expect(nav(page).locator('[aria-current="page"]')).toHaveCount(1);
});

test('in a narrow group (four groups side by side) the window has no rail: its body takes the whole width, with no horizontal scroll', async ({ page }) => {
  await boot(page);
  await nav(page).getByRole('button', { name: /^Missions/ }).click();
  await expect(orp(page)).toBeVisible();
  await page.keyboard.press('Control+b');
  await page.getByRole('button', { name: 'Split right (Ctrl+\\)' }).first().click();
  await expect(page.locator('.dv-groupview')).toHaveCount(2);
  // Narrow the group below 640 px: a third and a fourth group.
  await page.getByRole('button', { name: 'Split right (Ctrl+\\)' }).first().click();
  await page.getByRole('button', { name: 'Split right (Ctrl+\\)' }).first().click();
  await expect(page.locator('.dv-groupview')).toHaveCount(4);
  const group = page.locator('.dv-groupview').filter({ has: orp(page) });
  await expect.poll(async () => (await group.boundingBox())!.width).toBeLessThan(640);
  await expect(orp(page).locator('.ide-orp-rail')).toHaveCount(0);
  const whole = (await orp(page).boundingBox())!, body = (await orp(page).locator('.ide-orp-main').boundingBox())!;
  expect(Math.abs(body.x - whole.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(body.width - whole.width)).toBeLessThanOrEqual(1);
  expect(await orp(page).evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  expect(await orp(page).locator('.ide-orp-main').evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  expect(await group.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
});

test('an OpenRig tab restored after a reload reads the daemon again, then shows Missions (the section is not saved)', async ({ page }) => {
  await boot(page);
  await nav(page).getByRole('button', { name: /^Infrastructure/ }).click();
  await expect(orp(page).getByRole('heading', { name: 'Infrastructure' })).toBeVisible();
  await page.reload();
  await expect(orpTab(page)).toBeVisible();
  await expect(orp(page).getByRole('heading', { name: 'Missions' })).toBeVisible();
  await expect(orp(page).getByRole('region', { name: 'Missions' })).toContainText('0.7.10');
});
