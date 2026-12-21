import type { Page } from '@playwright/test';
import { test, expect, seedAtelier } from './fixtures';
import { fakeDaemon, session, twoProjects } from './daemon';
import { fleet } from './thread';

// #155: two sessions on their Terminal view in one IDE group, the tab switched back and forth. Each switch hands the WebGL
// slot from one xterm to the other; an addon that failed to free itself left the screen it came back to drawn by nothing.
test.use({ viewport: { width: 1600, height: 900 } });
test.setTimeout(120_000);
test.beforeEach(async ({ page }) => { await seedAtelier(page); });

/** A daemon that streams the agents' panes: each screen opens on one line naming its session. */
const STREAM = { version: '0.13.0', install: 'npm' as const, systemd: true, terminalStream: true };
const sessions = [fleet.find(s => s.id === 'otto')!, session('nova', { name: 'Nova', project: 'ledge', cwd: '/w/ledge', state: 'idle' })];
const tabOf = (page: Page, name: string) => page.locator('.ide-dockview .dv-tab').filter({ has: page.locator('.tab-name', { hasText: new RegExp(`^${name}`) }) });
const pane = (page: Page, name: string) => page.getByRole('tabpanel', { name: new RegExp(`^${name}`) });

async function open(page: Page, name: string): Promise<void> {
  const button = page.getByRole('navigation', { name: 'Activity bar' }).getByRole('button', { name: 'Projects', exact: true });
  if (!(await button.getAttribute('class'))?.includes('on')) await button.click();
  // A double click: a kept tab, so the next session opens beside it instead of replacing it.
  await page.getByRole('tree').getByRole('button', { name: new RegExp(`^${name}`) }).first().dblclick();
  await expect(pane(page, name).locator('.session-page')).toBeVisible({ timeout: 20_000 });
  await pane(page, name).locator('.session-thread').focus();
  await page.keyboard.press('Control+Backquote');
  await expect(pane(page, name).locator('.agent-view .terminal-screen .xterm')).toBeVisible();
}

/** The pixels of `name`'s screen brighter than its background: the line the daemon painted, as the renderer drew it. */
async function lit(page: Page, name: string): Promise<number> {
  const png = await pane(page, name).locator('.terminal-screen .xterm-screen').screenshot();
  return page.evaluate(async b64 => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const x = c.getContext('2d')!;
    x.drawImage(img, 0, 0);
    const d = x.getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i]! + d[i + 1]! + d[i + 2]! > 300) n++;
    return n;
  }, png.toString('base64'));
}

test('#155: switching between two sessions\' terminal tabs, each screen is drawn every time it comes back', async ({ page }) => {
  await fakeDaemon(page, sessions, { projects: twoProjects, daemon: STREAM });
  await page.goto('/');
  await expect(page.locator('.ide')).toBeVisible();
  await open(page, 'Otto');
  await open(page, 'Nova');
  // Eight switches: the addon freed on one and loaded on the other each time, twice round the four states it went through.
  for (const name of ['Otto', 'Nova', 'Otto', 'Nova', 'Otto', 'Nova', 'Otto', 'Nova']) {
    await tabOf(page, name).click();
    await expect(pane(page, name).locator('.terminal-screen .xterm')).toBeVisible();
    await expect.poll(() => lit(page, name), { message: `${name}'s screen drawn` }).toBeGreaterThan(50);
  }
  // The fixture fails the test on any page error: a WebGL addon that throws as it is freed is one.
});
