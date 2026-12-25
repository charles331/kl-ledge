import type { Page } from '@playwright/test';
import type { DaemonInfo, PackEntry } from '@ledge/protocol';
import { PACK_SLOTS } from '@ledge/protocol';
import { test, expect, seedAtelier } from './fixtures';
import { fakeDaemon, session, twoProjects } from './daemon';
import { ottoThread } from './thread';
import { ideReady } from './ide';
import { appPolicy, OCEAN, OCEAN_ENTRY, oceanPacks } from './pack-fixture';

/** The packs on screen (docs/mockups/ledge-packs.html), under the Windows app's own rule for images. */
const DAEMON = { version: '0.89.0', install: 'npm', systemd: true, packs: true } as DaemonInfo;
const ASKS = { pending: { kind: 'permission', text: 'npm test', tool: 'Bash', source: 'hook' }, helpers: [{ id: 'h1', kind: 'Explore', task: 'Read the code', state: 'waiting_permission' }] };
const S = (id: string, name: string, tool: string, state: string) => session(id, { name, tool, state, project: 'ledge', cwd: '/w/ledge', title: name } as never);
const LIST = [S('otto', 'Otto', 'claude', 'waiting_permission'), S('nova', 'Nova', 'codex', 'working'), S('vera', 'Vera', 'claude', 'idle'), S('mila', 'Mila', 'claude', 'working'), S('hugo', 'Hugo', 'cursor', 'idle'), S('lina', 'Lina', 'omp', 'idle')];
test.use({ viewport: { width: 1500, height: 950 }, reducedMotion: 'reduce' });

async function boot(page: Page, { theme = 'dark', worn = true, list = [OCEAN_ENTRY] }: { theme?: 'dark' | 'light'; worn?: boolean; list?: PackEntry[] } = {}) {
  await appPolicy(page);
  await seedAtelier(page);
  await page.addInitScript(([th, pack]) => { try { localStorage.setItem('desktop.theme', th!); if (pack && localStorage.getItem('e2e.seeded') === null) { localStorage.setItem('desktop.pack', pack); localStorage.setItem('e2e.seeded', '1'); } } catch { /* about:blank */ } }, [theme, worn ? 'ocean' : ''] as const);
  const daemon = await fakeDaemon(page, LIST, { projects: twoProjects, threads: { otto: ottoThread }, daemon: DAEMON, packs: oceanPacks(list) });
  await page.goto('/'); await ideReady(page);
  await expect(page.locator('.ide-atelier button[data-agent]').first()).toBeVisible();
  if (worn) await expect(page.locator('html')).toHaveAttribute('data-pack-mascots', '');
  return daemon;
}
const html = (page: Page) => page.locator('html');
const mascots = (page: Page) => page.locator('.ide-atelier button[data-agent] .bot image');
async function appearance(page: Page) {
  await page.keyboard.press('Control+Comma');
  await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: /^Appearance/ }).click();
  await expect(page.getByRole('radiogroup', { name: 'Pack' })).toBeVisible();
}
/** Every image on screen was decoded: a URL the policy refuses leaves none. */
const decoded = (page: Page, selector: string) => page.locator(selector).evaluateAll(els => Promise.all(els.map(async e => { const i = new Image(); i.src = e.getAttribute('src') ?? e.getAttribute('href')!; await i.decode(); return i.naturalWidth; })));

test('the pack kept dresses the Atelier at the start: its ground, its mascots by agent, its icons', async ({ page }) => {
  await boot(page);
  for (const place of [...Object.keys(PACK_SLOTS.atelier).filter(p => !['props', 'ink', 'walls', 'chairs', 'message'].includes(p)), 'no-walls', 'no-chairs']) await expect(html(page)).toHaveAttribute(`data-pack-${place}`, '');
  await expect(mascots(page)).toHaveCount(LIST.length);
  expect(new Set(await decoded(page, '.ide-atelier button[data-agent] .bot image'))).toEqual(new Set([64]));
  await expect(page.locator('.st-bot .pack-icon').first()).toBeVisible();
  await expect(page.locator('.pack-prop img').first()).toBeVisible();
  await expect(page.locator('.office-chair:visible')).toHaveCount(0);
  await expect(page.locator('.overview-scroll.atelier')).toHaveCSS('background-image', /blob:/);
});

test('a theme the pack has no colours for takes its mascots and icons only', async ({ page }) => {
  await boot(page, { theme: 'light' });
  await expect(mascots(page)).toHaveCount(LIST.length);
  await expect(page.locator('.st-bot .pack-icon').first()).toBeVisible();
  await expect(html(page)).not.toHaveAttribute('data-pack', '');
  await expect(html(page)).not.toHaveAttribute('data-pack-floor', '');
  await expect(page.locator('.pack-prop')).toHaveCount(0);
});

test('chosen in Settings, it is worn at once, colours Ledge and is still there after a restart', async ({ page }) => {
  await boot(page, { worn: false, list: [OCEAN_ENTRY, { ok: false, id: 'tiger', reason: 'image_too_large', where: 'tiger.png' }] });
  await appearance(page);
  await expect(page.locator('.pack-refused')).toContainText('the image tiger.png is too large');
  await page.getByRole('radio', { name: /^Ocean/ }).check({ force: true });
  await expect(html(page)).toHaveAttribute('data-pack', '');
  await expect(page.locator('.accent-row .hex')).toHaveValue('#4fc3d9');
  await page.reload();
  await expect(html(page)).toHaveAttribute('data-pack', '');
  await appearance(page);
  await expect(page.getByRole('radio', { name: /^Ocean/ })).toBeChecked();
  await page.getByRole('radio', { name: /^Ledge/ }).check({ force: true });
  await expect(html(page)).not.toHaveAttribute('data-pack', '');
  await expect(page.locator('.accent-row .hex')).toHaveValue('#e85d4a');
});

test('an approval keeps its red, and a white picture behind a conversation stays dark enough to read on', async ({ page }) => {
  await boot(page);
  await page.locator('.ide-explorer').getByRole('button', { name: /^Otto/ }).first().dblclick();
  await expect(page.locator('.ide-tab .tab-dot.d-approval')).toHaveCSS('background-color', 'rgb(210, 60, 67)');
  const pane = page.locator('.ide-pane .session-page');
  await expect(pane).toHaveCSS('background-image', /blob:/);
  // The picture is white: a corner of the pane as it is really painted says whether it was held back.
  const box = (await pane.boundingBox())!;
  const shot = (await page.screenshot({ clip: { x: box.x + 6, y: box.y + box.height / 2, width: 4, height: 4 } })).toString('base64');
  const [r, g, b] = await page.evaluate(async s => { const i = new Image(); i.src = `data:image/png;base64,${s}`; await i.decode(); const c = document.createElement('canvas').getContext('2d')!; c.drawImage(i, 0, 0); return [...c.getImageData(1, 1, 1, 1).data]; }, shot);
  expect(Math.max(r!, g!, b!)).toBeLessThan(80);
});

test('every mark of an approval has the same red under a pack, never the pack’s accent', async ({ page }) => {
  const sand: PackEntry = { ok: true, id: 'ocean', manifest: { ...OCEAN, name: 'Sand', palette: { dark: { base: '#14222e', coral: '#e0b050' } } } };
  const daemon = await boot(page, { list: [sand] });
  daemon.upsert({ ...LIST[0]!, ...ASKS } as never);
  await page.locator('.ide-explorer').getByRole('button', { name: /^Otto/ }).first().dblclick();
  const red = 'rgb(210, 60, 67)';
  await expect(page.locator('html')).toHaveCSS('--at-coral', '#e0b050');
  await page.locator('.sa-head').click(); // folded while the card asks
  await expect(page.locator('.sa-dot.approval')).toHaveCSS('background-color', red);
  await expect(page.locator('.cw-foot.waiting .cw-foot-mark i')).toHaveCSS('background-color', red);
  await expect(page.locator('.ide-badge.approval').first()).toHaveCSS('background-color', red);
  // The tints are mixes: the same mix of the red, painted beside them, is what they must equal.
  const same = (selector: string, property: 'backgroundColor' | 'borderTopColor', mix: string) => page.locator(selector).evaluate((el, [prop, value]) => {
    const probe = document.createElement('i'); probe.style.cssText = `background: ${value}; transition: none`; el.append(probe);
    const want = getComputedStyle(probe).backgroundColor; probe.remove();
    return [getComputedStyle(el)[prop as 'backgroundColor'], want];
  }, [property, mix] as const).then(([got, want]) => expect(got).toBe(want));
  await same('.pending-card.approval', 'borderTopColor', 'color-mix(in srgb, #d23c43 45%, transparent)');
  await same('.pending-card.approval', 'backgroundColor', 'color-mix(in srgb, #d23c43 10%, var(--at-pane))');
  await same('.sa-row.is-urgent', 'backgroundColor', 'color-mix(in srgb, #d23c43 8%, transparent)');
});

test('the pack’s own image flies with a message, and is gone once it has landed', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const daemon = await boot(page);
  daemon.upsert({ ...LIST[1]!, lastMessage: { id: 'm1', to: 'Vera', peer: 'vera', summary: 'Ready', at: new Date().toISOString() } });
  await expect(page.locator('.pack-missile')).toHaveCount(1);
  await expect(page.locator('.exchange-envelope')).toHaveCount(0);
  await expect(page.locator('.pack-missile')).toHaveCount(0, { timeout: 8000 });
});
