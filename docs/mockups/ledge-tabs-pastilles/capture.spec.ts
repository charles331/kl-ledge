import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import type { Projects, Session } from '@ledge/protocol';
import { test, expect } from './fixtures';
import { fakeDaemon, session } from './daemon';

// Source of docs/mockups/ledge-tabs-pastilles.html, not an assertion suite: the real IDE (fake daemon) with many session tabs, its
// bottom panel's terminals, captured as it is, then with style A (style-a.css) injected over it, dark and light.
// Copied into apps/desktop/e2e/ for a run, then removed:
//   LEDGE_TABS_CSS=<abs>/style-a.css LEDGE_SHOTS=<abs dir> pnpm exec playwright test e2e/tabs-pastilles-capture.spec.ts
test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, reducedMotion: 'reduce', launchOptions: process.env.LEDGE_CHROME ? { executablePath: process.env.LEDGE_CHROME } : {} });
test.setTimeout(120_000);

const shot = (name: string) => `${process.env.LEDGE_SHOTS}/${name}`;
const STYLE_A = readFileSync(process.env.LEDGE_TABS_CSS!, 'utf8');

const PROJECTS: Projects = { projects: [
  { id: 'ledge', name: 'ledge', color: 'red', description: '', repos: [{ machine: 'local', path: '/w/ledge' }] },
  { id: 'website', name: 'website', color: 'green', description: '', repos: [{ machine: 'local', path: '/w/website' }] },
  { id: 'hold', name: 'hold', color: 'blue', description: '', repos: [{ machine: 'local', path: '/w/hold' }] }
], rules: [] };
const s = (id: string, name: string, cwd: string, state: Session['state'], extra: Partial<Session> = {}) =>
  session(id, { name, cwd, project: cwd.split('/').at(-1)!, title: `${name} · ${cwd}`, state, ...extra });
const SESSIONS = [
  s('ida', 'Ida', '/w/ledge', 'working'),
  s('otto', 'Otto', '/w/ledge', 'waiting_permission', { pending: { kind: 'permission', text: 'Bash: pnpm test', source: 'hook' } as Session['pending'] }),
  s('nova', 'Nova', '/w/website', 'waiting_input', { pending: { kind: 'question', text: 'On garde ?', source: 'hook' } }),
  s('kai', 'Kai', '/w/hold', 'idle', { tool: 'codex' }),
  s('bo', 'Bo', '/w/ledge', 'idle'),
  s('mia', 'Mia', '/w/website', 'working', { tool: 'codex' }),
  s('zed', 'Zed', '/tmp/scratch', 'idle'),
  s('luna', 'Luna', '/w/hold', 'idle'),
  s('pim', 'Pim', '/w/ledge', 'working'),
  s('rio', 'Rio', '/w/website', 'idle'),
  s('echo', 'Echo', '/w/hold', 'idle'),
  s('bix', 'Bix', '/w/ledge', 'idle')
];
const tab = (id: string) => ({ kind: 'session', ref: `local:${id}` });
const IDS = SESSIONS.map(x => x.id);
// One group with every tab (overflow); the second shot splits some in two groups and opens Luna as a preview (italic) in the
// first: previews are not stored, so it is opened by a single click in the explorer.
const ONE = { version: 1, windows: ['main'], focus: 'g1', next: 2,
  groups: [{ id: 'g1', window: 'main', tabs: IDS.map(tab), active: 0, link: null}] };
const TWO = { version: 1, windows: ['main'], focus: 'g1', next: 3, groups: [
  { id: 'g1', window: 'main', tabs: ['ida', 'otto', 'nova', 'kai'].map(tab), active: 0, link: null},
  { id: 'g2', window: 'main', tabs: ['bo', 'mia', 'zed'].map(tab), active: 1, link: null }
] };

async function boot(page: Page, theme: 'dark' | 'light', workspace: object): Promise<void> {
  await page.addInitScript(([t, w]) => { try {
    localStorage.setItem('desktop.lang', 'fr'); localStorage.setItem('desktop.theme', t!); localStorage.setItem('ledge.ide.workspace', w!);
    (window as unknown as { __ledgeShells: unknown }).__ledgeShells = { wsl: 'Ubuntu', powershell: true, cmd: false, gitBash: false };
  } catch { /* ignore */ } }, [theme, JSON.stringify(JSON.stringify(workspace))]);
  await fakeDaemon(page, SESSIONS, { projects: PROJECTS });
  await page.goto('/');
  await expect(page.locator('.ide')).toBeVisible({ timeout: 20_000 });
  await page.evaluate(() => document.fonts.ready);
  await expect(page.locator('.ide-dockview .dv-tab .tab-logo').first()).toBeVisible({ timeout: 20_000 });
}
const settle = (page: Page) => page.evaluate(() => new Promise<void>(r => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
const header = (page: Page, i = 0) => page.locator('.ide-dockview .dv-groupview').nth(i).locator('.dv-tabs-and-actions-container');
const tabOf = (page: Page, name: string) =>
  page.locator('.ide-dockview .dv-tab').filter({ has: page.locator('.tab-name', { hasText: new RegExp(`^${name}`) }) });
const panel = (page: Page) => page.locator('.ide-bottom');

async function openTerminals(page: Page): Promise<void> {
  await page.keyboard.press('Control+j');
  await expect(panel(page)).toBeVisible();
  const menuBtn = panel(page).getByRole('button', { name: /^(Nouveau terminal|New terminal)$/ });
  await menuBtn.click();
  await page.getByRole('menuitem', { name: /PowerShell/ }).click();
  await expect(panel(page).locator('.ide-btile-tab')).toHaveCount(2);
  await page.mouse.move(5, 895);
}

/** Every capture of one look (`cur` or `a`) in one theme. */
async function captureAll(page: Page, look: string, theme: string): Promise<void> {
  await settle(page);
  await page.screenshot({ path: shot(`${look}-window-${theme}.png`) });
  await header(page).screenshot({ path: shot(`${look}-strip-${theme}.png`) });
  // Zoom on the first tabs: Ida in front, Otto (approval), Nova (question), Kai (Codex).
  const h = (await header(page).boundingBox())!;
  await page.screenshot({ path: shot(`${look}-zoom-${theme}.png`), clip: { x: h.x, y: h.y, width: 560, height: h.height } });
  // Hover on Bo, a tab not in front.
  const bo = (await tabOf(page, 'Bo').boundingBox())!;
  await page.mouse.move(bo.x + bo.width / 2, bo.y + bo.height / 2);
  await page.waitForTimeout(250);
  await page.screenshot({ path: shot(`${look}-hover-${theme}.png`), clip: { x: h.x, y: h.y, width: 720, height: h.height } });
  await page.mouse.move(5, 895);
  await page.waitForTimeout(250);
  const p = (await panel(page).boundingBox())!;
  await page.screenshot({ path: shot(`${look}-bottom-${theme}.png`), clip: { x: p.x, y: p.y, width: Math.min(p.width, 900), height: 90 } });
}

for (const theme of ['dark', 'light'] as const) {
  test(`tabs, current vs style A — ${theme}`, async ({ page }) => {
    await boot(page, theme, ONE);
    await openTerminals(page);
    await captureAll(page, 'cur', theme);
    await page.addStyleTag({ content: STYLE_A });
    await captureAll(page, 'a', theme);
    // Metrics of style A, to check against the spec.
    const m = await page.evaluate(() => {
      const box = (el: Element | null) => { if (!el) return null; const r = el.getBoundingClientRect(); return { y: Math.round(r.y * 10) / 10, h: Math.round(r.height * 10) / 10, w: Math.round(r.width * 10) / 10 }; };
      const strip = document.querySelector('.ide-dockview .dv-tabs-and-actions-container');
      const tabs = [...document.querySelectorAll('.ide-dockview .dv-groupview:first-child .dv-tab')].slice(0, 3);
      const t0 = tabs[0]!.getBoundingClientRect(), t1 = tabs[1]!.getBoundingClientRect();
      return { strip: box(strip), tabs: tabs.map(box), gap: Math.round((t1.x - t0.right) * 10) / 10, plus: box(document.querySelector('.ide-strip-tools button')),
        x: box(document.querySelector('.dv-active-tab .dv-default-tab-action')), radius: getComputedStyle(tabs[0]!).borderRadius,
        btile: box(document.querySelector('.ide-btile-tab')), btileBar: box(document.querySelector('.ide-btile-bar')) };
    });
    console.log(theme, JSON.stringify(m));
  });
  test(`tabs, two groups — ${theme}`, async ({ page }) => {
    await boot(page, theme, TWO);
    await page.locator('.ide-explorer').getByRole('button', { name: /^Luna/ }).first().click();
    await expect(page.locator('.ide-dockview .ide-tab.preview')).toHaveCount(1);
    await page.mouse.move(5, 895);
    await settle(page);
    await page.locator('.ide-dockview').screenshot({ path: shot(`cur-two-${theme}.png`) });
    await page.addStyleTag({ content: STYLE_A });
    await settle(page);
    await page.locator('.ide-dockview').screenshot({ path: shot(`a-two-${theme}.png`) });
  });
}
