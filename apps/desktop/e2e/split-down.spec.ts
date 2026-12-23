import type { Locator, Page } from '@playwright/test';
import type { Session, ThreadItem } from '@ledge/protocol';
import { test, expect, seedAtelier } from './fixtures';
import { fakeDaemon, session, twoProjects } from './daemon';

// « Diviser en bas » (docs/mockups/ledge-split-down.md, approved 2026-12-23): a group split downward, one level (a column splits
// down, never right inside itself), its button, menu entry and palette command, Ctrl Alt ↑ / ↓, and a tab dragged to a group's
// bottom part. At the mockup's size, in French; captures zoomed (×2), dark and light, to LEDGE_SHOTS or the test's output.
test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
test.setTimeout(120_000);

const sessions: Session[] = [
  session('rex', { name: 'Rex', project: 'ledge', cwd: '/w/ledge', state: 'working', model: 'claude-opus-5-5' }),
  session('mila', { name: 'Mila', project: 'ledge', cwd: '/w/ledge', state: 'idle' }),
  session('ivo', { name: 'Ivo', project: 'website', cwd: '/w/website', state: 'idle' })
];

// Invented exchanges, times relative to the run.
const ago = (s: number) => new Date(Date.now() - s * 1000).toISOString();
const exchange = (id: string, ask: string, answer: string): ThreadItem[] => [
  { kind: 'prompt', id: `${id}p`, at: ago(90), turn: 1, text: ask } as ThreadItem,
  { kind: 'reply', id: `${id}r`, at: ago(60), turn: 1, text: answer } as ThreadItem
];
const threads = {
  rex: exchange('rex', 'Ajoute un export CSV des factures, avec un test.', 'Export ajouté dans `invoices/csv.ts`, test au vert.'),
  mila: exchange('mila', 'Les totaux sont arrondis deux fois : corrige.', 'Corrigé : un seul arrondi, à l’affichage.'),
  ivo: exchange('ivo', 'Relis la page de connexion et liste ce qui manque.', 'Il manque le lien « mot de passe oublié » et un message d’erreur.')
};

test.beforeEach(async ({ page }) => {
  await seedAtelier(page);
});

const shot = (name: string) => (process.env.LEDGE_SHOTS ? `${process.env.LEDGE_SHOTS}/${name}` : test.info().outputPath(name));
const box = async (l: Locator) => (await l.boundingBox())!;
const groups = (page: Page) => page.locator('.ide-dockview .dv-groupview');
const tabOf = (page: Page, name: string) => page.locator('.ide-dockview .dv-tab').filter({ has: page.locator('.tab-name', { hasText: new RegExp(`^${name}`) }) });
/** The group holding `name`'s tab. */
const groupOf = (page: Page, name: string) => groups(page).filter({ has: page.locator('.dv-tab .tab-name', { hasText: new RegExp(`^${name}`) }) });
const pane = (page: Page, name: string) => page.getByRole('tabpanel', { name: new RegExp(`^${name}`) });
/** The model as saved (`ledge.ide.workspace`): each main-window group's tab refs and whether it sits under the one before. */
const model = (page: Page) => page.evaluate(() => {
  const w = JSON.parse(JSON.parse(localStorage.getItem('ledge.ide.workspace')!)) as { version: number; groups: { window: string; tabs: { ref: string }[]; below?: true }[] };
  return { version: w.version, groups: w.groups.filter(g => g.window === 'main').map(g => ({ tabs: g.tabs.map(t => t.ref.split(':').at(-1)), below: g.below === true })) };
});

async function boot(page: Page, theme: 'light' | 'dark') {
  await page.addInitScript(t => {
    try { localStorage.setItem('desktop.lang', 'fr'); localStorage.setItem('desktop.theme', t); } catch { /* ignore */ }
  }, theme);
  await fakeDaemon(page, sessions, { projects: twoProjects, threads });
  await page.goto('/');
  await expect(page.locator('.ide')).toBeVisible({ timeout: 30_000 });
  // The Atelier, open at start, closed: the groups hold only the sessions, as in the mockup.
  const atelier = page.locator('.ide-dockview .dv-tab').filter({ hasText: 'Atelier' });
  await atelier.hover();
  await atelier.locator('.dv-default-tab-action').click();
}
/** Opens a session (a kept tab) in the focused group. */
async function open(page: Page, name: string) {
  const button = page.getByRole('navigation', { name: 'Barre d’activité' }).getByRole('button', { name: 'Projets', exact: true });
  if (!(await button.getAttribute('class'))?.includes('on')) await button.click();
  await page.getByRole('tree').getByRole('button', { name: new RegExp(`^${name}`) }).first().dblclick();
  await expect(tabOf(page, name)).toHaveClass(/dv-active-tab/);
  await expect(pane(page, name).locator('.session-page')).toBeVisible({ timeout: 20_000 });
}
const splitDown = (page: Page, i: number) => groups(page).nth(i).getByRole('button', { name: 'Diviser en bas', exact: true }).click();
const splitRight = (page: Page, i: number) => groups(page).nth(i).getByRole('button', { name: 'Diviser à droite (Ctrl+\\)' }).click();
/** `lower` sits under `upper`, the same column (same left edge and width). */
async function under(lower: Locator, upper: Locator) {
  const [a, b] = [await box(upper), await box(lower)];
  expect(b.y).toBeGreaterThanOrEqual(a.y + a.height - 2);
  expect(Math.abs(a.x - b.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(a.width - b.width)).toBeLessThanOrEqual(1);
}
/** A real mouse drag (dockview's HTML5 drag) of `from` over `to`'s bottom part; `during` runs held there, before the drop. */
async function dragToBottom(page: Page, from: Locator, to: Locator, during?: () => Promise<void>) {
  const f = await box(from);
  await page.mouse.move(f.x + f.width / 2, f.y + f.height / 2);
  await page.mouse.down();
  await page.mouse.move(f.x + 60, f.y + 60, { steps: 5 });
  const t = await box(to);
  await page.mouse.move(t.x + t.width / 2, t.y + t.height * 0.8, { steps: 8 });
  await page.mouse.move(t.x + t.width / 2, t.y + t.height * 0.94, { steps: 6 });
  await during?.();
  await page.mouse.up();
}
const mark = (page: Page, name: string, n: number) => pane(page, name).locator('.session-page').evaluate((el, v) => { (el as HTMLElement & { ledgeMark?: number }).ledgeMark = v; }, n);
const markOf = (page: Page, name: string) => pane(page, name).locator('.session-page').evaluate(el => (el as HTMLElement & { ledgeMark?: number }).ledgeMark);

for (const theme of ['dark', 'light'] as const) {
  test(`the strip's two splits, « Diviser en bas » makes an empty group below, focused (scenes 1 and 4); ${theme}`, async ({ page }) => {
    await boot(page, theme);
    await open(page, 'Rex');
    const tools = groups(page).first().locator('.ide-strip-tools');
    // « + », « Diviser à droite », then « Diviser en bas », its tooltip the same words.
    await expect(tools.getByRole('button')).toHaveCount(3);
    await expect(tools.getByRole('button').nth(2)).toHaveAttribute('title', 'Diviser en bas');
    await page.screenshot({ path: shot(`boutons-${theme}.png`) });
    const t = await box(tools);
    await page.screenshot({ path: shot(`boutons-zoom-${theme}.png`), clip: { x: t.x - 8, y: t.y - 8, width: t.width + 16, height: t.height + 16 } });

    await splitDown(page, 0);
    await expect(groups(page)).toHaveCount(2);
    await under(groups(page).nth(1), groups(page).nth(0));
    // The new group is empty, offers « Démarrer », and has the focus: a session opened lands in it.
    await expect(groups(page).nth(1).getByRole('region', { name: 'Démarrer' })).toBeVisible();
    await open(page, 'Mila');
    await expect(groups(page).nth(1).locator('.dv-tab')).toHaveCount(1);
    await expect(groups(page).nth(0).locator('.dv-tab')).toHaveCount(1);
    expect(await model(page)).toEqual({ version: 1, groups: [{ tabs: ['rex'], below: false }, { tabs: ['mila'], below: true }] });
    await page.screenshot({ path: shot(`resultat-${theme}.png`) });
  });

  test(`« Diviser à droite » from a stacked group adds a column right of the column (scene 5); ${theme}`, async ({ page }) => {
    await boot(page, theme);
    await open(page, 'Rex');
    await splitDown(page, 0);
    await open(page, 'Mila');
    // From the upper group: the new column goes right of the whole column, as tall as it.
    await splitRight(page, 0);
    await open(page, 'Ivo');
    await expect(groups(page)).toHaveCount(3);
    const [rex, mila, ivo] = [await box(groups(page).nth(0)), await box(groups(page).nth(1)), await box(groups(page).nth(2))];
    expect(ivo.x).toBeGreaterThanOrEqual(rex.x + rex.width - 2);
    expect(Math.abs(ivo.y - rex.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(ivo.y + ivo.height - (mila.y + mila.height))).toBeLessThanOrEqual(1);
    await under(groups(page).nth(1), groups(page).nth(0));
    expect((await model(page)).groups.map(g => g.below)).toEqual([false, true, false]);
    // Ctrl 1…9 in reading order: Ctrl 2 is Mila's group, Ctrl 3 Ivo's.
    await page.keyboard.press('Control+2');
    await expect(groups(page).nth(1)).toHaveClass(/dv-active-group/);
    await page.keyboard.press('Control+3');
    await expect(groups(page).nth(2)).toHaveClass(/dv-active-group/);
    await page.screenshot({ path: shot(`colonnes-${theme}.png`) });
  });

  test(`the tab menu and the palette offer « Diviser en bas » under « Diviser à droite » (scenes 2 and 3); ${theme}`, async ({ page }) => {
    await boot(page, theme);
    await open(page, 'Rex');
    await tabOf(page, 'Rex').click({ button: 'right' });
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();
    const items = await menu.getByRole('menuitem').allTextContents();
    const right = items.findIndex(i => i.startsWith('Diviser à droite'));
    expect(items[right + 1]).toBe('Diviser en bas');
    await page.screenshot({ path: shot(`menu-${theme}.png`) });
    await menu.getByRole('menuitem', { name: 'Diviser en bas' }).click();
    await expect(groups(page)).toHaveCount(2);
    await under(groups(page).nth(1), groups(page).nth(0));

    await page.keyboard.press('Control+k');
    const pal = page.getByRole('dialog', { name: 'Palette' });
    await expect(pal).toBeVisible();
    await page.keyboard.type('>diviser');
    await expect(pal.getByRole('option')).toHaveText([/Diviser le groupe à droite/, /Diviser le groupe en bas/]);
    const p = await box(pal);
    await page.screenshot({ path: shot(`palette-${theme}.png`), clip: { x: p.x - 8, y: p.y - 8, width: p.width + 16, height: p.height + 16 } });
    await pal.getByRole('option', { name: /Diviser le groupe en bas/ }).click();
    await expect(groups(page)).toHaveCount(3);
    await under(groups(page).nth(2), groups(page).nth(1));
  });

  test(`a tab dragged to a group's bottom part opens a group below it, then one more in the same column (scenes 6 and 7); ${theme}`, async ({ page }) => {
    await boot(page, theme);
    await open(page, 'Rex');
    await open(page, 'Mila');
    await mark(page, 'Mila', 7);
    await open(page, 'Ivo');
    await dragToBottom(page, tabOf(page, 'Mila'), groups(page).first(), async () => {
      // dockview's preview: the group's bottom half outlined.
      const over = page.locator('.ide-dockview .dv-drop-target-selection').first();
      await expect(over).toBeVisible();
      const [o, g] = [await box(over), await box(groups(page).first().locator('.dv-content-container'))];
      expect(o.y).toBeGreaterThan(g.y + g.height / 3);
      await page.screenshot({ path: shot(`glisser-${theme}.png`) });
    });
    await expect(groups(page)).toHaveCount(2);
    await under(groups(page).nth(1), groups(page).nth(0));
    await expect(groups(page).nth(1).locator('.dv-tab')).toHaveCount(1);
    await expect(tabOf(page, 'Mila')).toHaveClass(/dv-active-tab/);
    // Moved, not remade: its page kept its state.
    expect(await markOf(page, 'Mila')).toBe(7);
    await page.screenshot({ path: shot(`glisser-pose-${theme}.png`) });

    // Ivo to the bottom of the lower group: a third group, the same column.
    await dragToBottom(page, tabOf(page, 'Ivo'), groups(page).nth(1), async () => { await page.screenshot({ path: shot(`glisser-bas-${theme}.png`) }); });
    await expect(groups(page)).toHaveCount(3);
    await under(groups(page).nth(2), groups(page).nth(1));
    expect((await model(page)).groups).toEqual([{ tabs: ['rex'], below: false }, { tabs: ['mila'], below: true }, { tabs: ['ivo'], below: true }]);
    await page.screenshot({ path: shot(`glisser-bas-pose-${theme}.png`) });
  });
}

test('a group\'s only tab dragged to its own bottom part changes nothing; its top part is refused', async ({ page }) => {
  await boot(page, 'dark');
  await open(page, 'Rex');
  await dragToBottom(page, tabOf(page, 'Rex'), groups(page).first());
  await expect(groups(page)).toHaveCount(1);
  await open(page, 'Mila');
  const g = await box(groups(page).first().locator('.dv-content-container'));
  const f = await box(tabOf(page, 'Mila'));
  await page.mouse.move(f.x + f.width / 2, f.y + f.height / 2);
  await page.mouse.down();
  await page.mouse.move(f.x + 60, f.y + 60, { steps: 5 });
  await page.mouse.move(g.x + g.width / 2, g.y + 12, { steps: 8 });
  await page.mouse.up();
  await expect(groups(page)).toHaveCount(1);
  await expect(groups(page).first().locator('.dv-tab')).toHaveCount(2);
});

test('Ctrl Alt ↓ / ↑ move the tab down and up a column; ↓ at the bottom opens a group below', async ({ page }) => {
  await boot(page, 'dark');
  await open(page, 'Rex');
  await open(page, 'Mila');
  await mark(page, 'Mila', 3);
  await page.keyboard.press('Control+Alt+ArrowDown');
  await expect(groups(page)).toHaveCount(2);
  await under(groups(page).nth(1), groups(page).nth(0));
  await expect(groups(page).nth(1).locator('.dv-tab')).toHaveText([/^Mila/]);
  expect(await markOf(page, 'Mila')).toBe(3);
  // Mila alone at the bottom: nothing below to make.
  await page.keyboard.press('Control+Alt+ArrowDown');
  await expect(groups(page)).toHaveCount(2);
  await page.keyboard.press('Control+Alt+ArrowUp');
  await expect(groups(page)).toHaveCount(1);
  await expect(groups(page).first().locator('.dv-tab')).toHaveCount(2);
  // On the top group, ↑ does nothing.
  await page.keyboard.press('Control+Alt+ArrowUp');
  await expect(groups(page)).toHaveCount(1);
});

test('a column put between two stacked columns lands between them, the tabs keeping their pages; the layout comes back after a reload', async ({ page }) => {
  await boot(page, 'dark');
  await open(page, 'Rex');
  await splitDown(page, 0);
  await open(page, 'Mila');
  await splitRight(page, 0);
  await open(page, 'Ivo');
  await splitDown(page, 2);
  await expect(groups(page)).toHaveCount(4);
  await mark(page, 'Ivo', 11);
  // [[Rex, Mila], [Ivo, empty]]: « Diviser à droite » from Mila adds a column between the two stacked ones.
  await splitRight(page, 1);
  await expect(groups(page)).toHaveCount(5);
  const x = async (name: string) => (await box(tabOf(page, name))).x;
  // The new group has the focus.
  const fresh = await box(page.locator('.ide-dockview .dv-groupview.dv-active-group'));
  const [rex, ivo] = [await box(groupOf(page, 'Rex')), await box(groupOf(page, 'Ivo'))];
  expect(fresh.x).toBeGreaterThanOrEqual(rex.x + rex.width - 2);
  expect(fresh.x + fresh.width).toBeLessThanOrEqual(ivo.x + 2);
  expect(await x('Ivo')).toBeGreaterThan(await x('Rex'));
  expect(await markOf(page, 'Ivo')).toBe(11);
  expect((await model(page)).groups.map(g => g.below)).toEqual([false, true, false, false, true]);

  await page.reload();
  await expect(page.locator('.ide')).toBeVisible({ timeout: 30_000 });
  await expect(groups(page)).toHaveCount(5);
  await under(groupOf(page, 'Mila'), groupOf(page, 'Rex'));
});
