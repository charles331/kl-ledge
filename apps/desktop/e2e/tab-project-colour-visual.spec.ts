import type { Page } from '@playwright/test';
import type { Projects, Session } from '@ledge/protocol';
import { test, expect } from './fixtures';
import { fakeDaemon, session } from './daemon';

// Visual review of docs/mockups/ledge-ide-tab-project-colour.html (issue #124, not an assertion suite): the project's colour on
// top of each session tab, front or not, in one group and in two, the tab without a project unchanged, the switch off, and
// Settings › Workspace › « Tabs », in dark and light. LEDGE_VISUAL=1 pnpm exec playwright test e2e/tab-project-colour-visual.spec.ts
test.skip(!process.env.LEDGE_VISUAL, 'set LEDGE_VISUAL=1 to capture the project colour on tabs');
test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, reducedMotion: 'reduce' });
test.setTimeout(90_000);

/** Where a capture goes: LEDGE_SHOTS when set (Playwright empties its own output folder at each run), else this test's output. */
const shot = (name: string) => (process.env.LEDGE_SHOTS ? `${process.env.LEDGE_SHOTS}/${name}` : test.info().outputPath(name));

// The mockup's four projects and colours.
const PROJECTS: Projects = { projects: [
  { id: 'ledge', name: 'ledge', color: 'red', description: '', repos: [{ machine: 'local', path: '/w/ledge' }] },
  { id: 'website', name: 'website', color: 'green', description: '', repos: [{ machine: 'local', path: '/w/website' }] },
  { id: 'hotfixes', name: 'hotfixes', color: 'blue', description: '', repos: [{ machine: 'local', path: '/w/hotfixes' }] },
  { id: 'notes', name: 'notes', color: 'amber', description: '', repos: [{ machine: 'local', path: '/w/notes' }] }
], rules: [] };
const s = (id: string, name: string, cwd: string, state: Session['state'], extra: Partial<Session> = {}) =>
  session(id, { name, cwd, project: cwd.split('/').at(-1)!, title: `${name} · ${cwd}`, state, ...extra });
// The mockup's tabs: Zed has no project (its folder is in none).
const SESSIONS = [
  s('ida', 'Ida', '/w/ledge', 'working'), s('otto', 'Otto', '/w/ledge', 'idle'), s('nova', 'Nova', '/w/website', 'waiting_input',
    { pending: { kind: 'question', text: 'OK ?', source: 'hook' } }),
  s('bo', 'Bo', '/w/ledge', 'idle'), s('kai', 'Kai', '/w/hotfixes', 'idle', { tool: 'codex' }), s('mia', 'Mia', '/w/notes', 'idle'),
  s('zed', 'Zed', '/tmp/scratch', 'idle')
];
const tab = (id: string) => ({ kind: 'session', ref: `local:${id}` });
const ONE = { version: 1, windows: ['main'], focus: 'g1', next: 2,
  groups: [{ id: 'g1', window: 'main', tabs: ['ida', 'otto', 'nova', 'bo', 'kai', 'mia', 'zed'].map(tab), active: 0, link: null }] };
const TWO = { version: 1, windows: ['main'], focus: 'g1', next: 3, groups: [
  { id: 'g1', window: 'main', tabs: ['ida', 'otto', 'bo'].map(tab), active: 0, link: null },
  { id: 'g2', window: 'main', tabs: ['nova', 'kai', 'zed'].map(tab), active: 0, link: null }
] };

async function boot(page: Page, theme: 'dark' | 'light', lang: 'fr' | 'en', workspace: object, colour = true): Promise<void> {
  await page.addInitScript(([t, l, w, c]) => { try {
    localStorage.setItem('desktop.lang', l!); localStorage.setItem('desktop.theme', t!); localStorage.setItem('ledge.ide.workspace', w!);
    if (c === '0') localStorage.setItem('ledge.ide.tabColour', 'false');
  } catch { /* ignore */ } }, [theme, lang, JSON.stringify(JSON.stringify(workspace)), colour ? '1' : '0']);
  await fakeDaemon(page, SESSIONS, { projects: PROJECTS });
  await page.goto('/');
  await expect(page.locator('.ide')).toBeVisible({ timeout: 20_000 });
  await page.evaluate(() => document.fonts.ready);
  // The daemon's sessions have reached the tabs: each label shows its logo (a tab knows only its ref before).
  await expect(page.locator('.ide-dockview .dv-tab .tab-logo').first()).toBeVisible({ timeout: 20_000 });
}
const groups = (page: Page) => page.locator('.ide-dockview .dv-groupview');
const header = (page: Page, i: number) => groups(page).nth(i).locator('.dv-tabs-and-actions-container');

for (const theme of ['dark', 'light'] as const) {
  test(`tabs, one group — ${theme}`, async ({ page }) => {
    await boot(page, theme, 'en', ONE);
    await expect(page.locator('.ide-dockview .dv-tab .tab-project')).toHaveCount(6);
    await header(page, 0).screenshot({ path: shot(`tabs-one-group-${theme}.png`) });
    // Zoomed on the front tab (Ida), a background one (Otto) and the tab without a project (Zed).
    for (const name of ['Ida', 'Otto', 'Zed']) {
      await page.locator('.ide-dockview .dv-tab').filter({ has: page.locator('.tab-name', { hasText: new RegExp(`^${name}`) }) })
        .screenshot({ path: shot(`tab-${name.toLowerCase()}-${theme}.png`) });
    }
  });
  test(`tabs, two groups — ${theme}`, async ({ page }) => {
    await boot(page, theme, 'en', TWO);
    await expect(groups(page)).toHaveCount(2);
    await page.locator('.ide-dockview').screenshot({ path: shot(`tabs-two-groups-${theme}.png`) });
  });
  test(`tabs, switch off — ${theme}`, async ({ page }) => {
    await boot(page, theme, 'en', ONE, false);
    await expect(page.locator('.ide-dockview .dv-tab .tab-project')).toHaveCount(0);
    await header(page, 0).screenshot({ path: shot(`tabs-off-${theme}.png`) });
  });
  for (const lang of ['en', 'fr'] as const) test(`Settings › Workspace › Tabs — ${theme}, ${lang}`, async ({ page }) => {
    await boot(page, theme, lang, ONE);
    await page.keyboard.press('Control+,');
    await page.locator('.settings-nav').getByRole('button', { name: lang === 'en' ? 'Workspace' : 'Espace de travail', exact: true }).click();
    const card = page.getByRole('region', { name: lang === 'en' ? 'Tabs' : 'Onglets' });
    await expect(card).toBeVisible();
    await card.screenshot({ path: shot(`settings-tabs-${theme}-${lang}.png`) });
    // The card in its place: after « Status bar ».
    await page.locator('.set-card').filter({ has: page.getByRole('heading', { name: lang === 'en' ? 'Status bar' : 'Barre d’état' }) }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: shot(`settings-workspace-${theme}-${lang}.png`) });
  });
}
