import type { Page } from '@playwright/test';
import type { Session, ThreadItem } from '@ledge/protocol';
import { test, expect, seedAtelier } from './fixtures';
import { fakeDaemon, session, twoProjects } from './daemon';
import { at, fleet, tool } from './thread';

// A session's reading column and its reply field line up at every pane width (docs/mockups/ledge-thread-cowork.html): one
// centred column, or, once the pane is wide enough for a summary beside it, the column on the left of the pair. An empty summary
// is not drawn and the column stays centred (docs/mockups/ledge-thread-cowork-resume-vide.md). A split view gives a pane any
// width, so the widths are walked one by one, in one, two and three panes.
test.setTimeout(120_000);
// Classic scrollbars, as on Windows: headless Chromium hides them, and a thread's scrollbar narrows it and not the reply field.
test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } });

const thread: ThreadItem[] = Array.from({ length: 6 }, (_, i) => [
  { kind: 'prompt', id: `p${i}`, at: at(-900 + i * 20), turn: i + 1, text: `Étape ${i + 1}` } as ThreadItem,
  tool(`w${i}`, -895 + i * 20, 'Write', `/w/ledge/src/mod${i}.ts`, { turn: i + 1, durationMs: 200 }),
  { kind: 'reply', id: `r${i}`, at: at(-890 + i * 20), turn: i + 1, text: `Module ${i + 1} écrit. Les tests passent, et la suite complète aussi, sur les deux machines.` } as ThreadItem
]).flat();
/** Otto's thread is two turns, too short to scroll: no scrollbar moves its layout. The others scroll, with a classic scrollbar. */
const short: ThreadItem[] = thread.slice(0, 6);
/** Nova's thread changes files, so its summary has a card and the pair shows once the pane is wide enough. */
const withFiles: ThreadItem[] = thread.map(i => (i.kind === 'tool' ? { ...i, files: [{ path: i.label, change: 'edit', diff: '- old\n+ new' }] } as ThreadItem : i));
const sessions: Session[] = [
  fleet.find(s => s.id === 'otto')!,
  session('nova', { name: 'Nova', project: 'ledge', cwd: '/w/ledge', state: 'working', model: 'claude-opus-5-5' }),
  session('mia', { name: 'Mia', project: 'website', cwd: '/w/website', state: 'idle' })
];

const tabs = (page: Page) => page.locator('.ide-dockview .dv-tab');
const pane = (page: Page, name: string) => page.getByRole('tabpanel', { name: new RegExp(`^${name}`) });

async function open(page: Page, name: string): Promise<void> {
  const button = page.getByRole('navigation', { name: 'Activity bar' }).getByRole('button', { name: 'Projects', exact: true });
  if (!(await button.getAttribute('class'))?.includes('on')) await button.click();
  await page.getByRole('tree').getByRole('button', { name: new RegExp(`^${name}`) }).first().dblclick();
  await expect(pane(page, name).locator('.session-page')).toBeVisible({ timeout: 20_000 });
  await expect(pane(page, name).locator('.cw-col')).toBeVisible();
}

/** The reading column's and the reply field's left edges and widths in `name`'s pane, once the layout has settled. */
async function edges(page: Page, name: string) {
  return pane(page, name).evaluate(async el => {
    await new Promise<void>(r => requestAnimationFrame(() => requestAnimationFrame(() => r())));
    const col = el.querySelector('.cw-col')!.getBoundingClientRect();
    const form = el.querySelector('.session-reply > form')!.getBoundingClientRect();
    const thread = el.querySelector<HTMLElement>('.session-thread')!;
    const box = el.getBoundingClientRect();
    const aside = el.querySelector('.cw-side');
    const side = aside !== null && getComputedStyle(aside).display !== 'none';
    return { col: [Math.round(col.left), Math.round(col.width)], form: [Math.round(form.left), Math.round(form.width)], pane: Math.round(box.width), thread: thread.clientWidth, side, offCentre: Math.round(col.left + col.width / 2 - (box.left + box.width / 2)), scrollbar: thread.offsetWidth - thread.clientWidth };
  });
}

/** Walks the window through `widths` and lists every width where the column and the reply field do not line up, or where the
 *  column, alone (no summary beside it), is not centred in its pane. `seen` counts the widths with and without the summary.
 *  A classic scrollbar (Windows) narrows the thread and not the field: the gap it makes, up to its width, is let through. */
async function misaligned(page: Page, names: string[], widths: number[], seen = { side: 0, alone: 0 }, height = 900) {
  const off: string[] = [];
  for (const width of widths) {
    await page.setViewportSize({ width, height });
    for (const name of names) {
      const e = await edges(page, name);
      seen[e.side ? 'side' : 'alone']++;
      const what = `${width}px ${name} (pane ${e.pane}, thread ${e.thread}, ${e.side ? 'summary' : 'alone'}): column ${e.col} · field ${e.form}`;
      const slack = 1 + e.scrollbar;
      if (Math.abs(e.col[0]! - e.form[0]!) > slack || Math.abs(e.col[1]! - e.form[1]!) > slack) off.push(what);
      else if (!e.side && Math.abs(e.offCentre) > 1 + e.scrollbar / 2) off.push(`${what} · ${e.offCentre}px off centre`);
    }
  }
  return off;
}

const range = (from: number, to: number, step: number) => Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, i) => from + i * step);

test.beforeEach(async ({ page }) => {
  await seedAtelier(page);
  await fakeDaemon(page, sessions, { projects: twoProjects, threads: { otto: short, nova: withFiles, mia: thread } });
  await page.goto('/');
  // The first load compiles the app on Vite's dev server: slow while other workers load it too.
  await expect(page.locator('.ide')).toBeVisible({ timeout: 30_000 });
});

test('one pane: the column and the reply field line up at every width', async ({ page }) => {
  await open(page, 'Otto');
  await tabs(page).filter({ hasText: 'Atelier' }).hover(); // Atelier (#167): a pill behind shows its × under the pointer only.
  await tabs(page).filter({ hasText: 'Atelier' }).locator('.dv-default-tab-action').click();
  expect(await misaligned(page, ['Otto'], range(920, 1700, 4))).toEqual([]);
  // Otto's summary has no card: it is not drawn, and the column stays centred however wide the pane (approved 2026-12-17).
  await expect(pane(page, 'Otto').locator('.cw-side')).toHaveCount(0);
});

test('one pane with a summary: it shows beside the column from a 1048 px pane, the field following the column', async ({ page }) => {
  await open(page, 'Nova');
  await tabs(page).filter({ hasText: 'Atelier' }).hover(); // Atelier (#167): a pill behind shows its × under the pointer only.
  await tabs(page).filter({ hasText: 'Atelier' }).locator('.dv-default-tab-action').click();
  const seen = { side: 0, alone: 0 };
  expect(await misaligned(page, ['Nova'], range(1300, 1500, 2), seen)).toEqual([]);
  expect(seen.side).toBeGreaterThan(0);
  expect(seen.alone).toBeGreaterThan(0);
  await page.setViewportSize({ width: 1500, height: 900 });
  await expect(pane(page, 'Nova').locator('.cw-side')).toContainText('mod0.ts');
  // From a 1048 px pane the summary shows, whatever the thread's scrollbar: it is never hidden where it used to show.
  for (const width of [1364, 1371, 1383]) {
    await page.setViewportSize({ width, height: 900 });
    const e = await edges(page, 'Nova');
    expect(e.pane).toBeGreaterThanOrEqual(1048);
    expect(e.side, `${width}px: pane ${e.pane}, scrollbar ${e.scrollbar}`).toBe(true);
  }
});

test('two panes side by side: the column and the reply field line up in each, at every width', async ({ page }) => {
  await open(page, 'Otto');
  await tabs(page).filter({ hasText: 'Atelier' }).hover(); // Atelier (#167): a pill behind shows its × under the pointer only.
  await tabs(page).filter({ hasText: 'Atelier' }).locator('.dv-default-tab-action').click();
  await page.getByRole('button', { name: 'Split right (Ctrl+\\)' }).first().click();
  await open(page, 'Nova');
  const seen = { side: 0, alone: 0 };
  expect(await misaligned(page, ['Otto', 'Nova'], range(1800, 2700, 6), seen)).toEqual([]);
  expect(seen.side).toBeGreaterThan(0);
});

test('three panes side by side: the column and the reply field line up in each, at every width', async ({ page }) => {
  await open(page, 'Otto');
  await tabs(page).filter({ hasText: 'Atelier' }).hover(); // Atelier (#167): a pill behind shows its × under the pointer only.
  await tabs(page).filter({ hasText: 'Atelier' }).locator('.dv-default-tab-action').click();
  await page.getByRole('button', { name: 'Split right (Ctrl+\\)' }).first().click();
  await open(page, 'Nova');
  await page.getByRole('button', { name: 'Split right (Ctrl+\\)' }).last().click();
  await open(page, 'Mia');
  await expect(page.locator('.ide-dockview .dv-groupview')).toHaveCount(3);
  const seen = { side: 0, alone: 0 };
  expect(await misaligned(page, ['Otto', 'Nova', 'Mia'], range(2400, 3600, 12), seen)).toEqual([]);
  expect(seen.side).toBeGreaterThan(0);
});

test.describe('with a short window', () => {
  test('two panes: the column and the reply field stay within a scrollbar\'s width of each other, at every width', async ({ page }) => {
    await open(page, 'Otto');
    await tabs(page).filter({ hasText: 'Atelier' }).hover(); // Atelier (#167): a pill behind shows its × under the pointer only.
    await tabs(page).filter({ hasText: 'Atelier' }).locator('.dv-default-tab-action').click();
    await page.getByRole('button', { name: 'Split right (Ctrl+\\)' }).first().click();
    await open(page, 'Nova');
    const seen = { side: 0, alone: 0 };
    expect(await misaligned(page, ['Otto', 'Nova'], range(1800, 2700, 6), seen, 600)).toEqual([]);
    expect(await pane(page, 'Nova').locator('.session-thread').evaluate(t => (t as HTMLElement).offsetWidth - t.clientWidth)).toBeGreaterThan(0);
  });
});

// SHOTS=<dir> saves, for each theme and language, two panes side by side whose left one is in the widths where the column went
// beside the summary before the field followed it (1048–1067 px): Otto's summary is empty, Nova's lists its files.
test.describe('captures', () => {
  test.use({ deviceScaleFactor: 2 });
  for (const theme of ['dark', 'light'] as const) for (const lang of ['fr', 'en'] as const) {
    test(`two panes, the left one 1048–1067 px wide, ${theme}, ${lang}`, async ({ page }) => {
      test.skip(!process.env.SHOTS, 'SHOTS=<dir> saves the captures');
      await open(page, 'Otto');
      await tabs(page).filter({ hasText: 'Atelier' }).hover(); // Atelier (#167): a pill behind shows its × under the pointer only.
      await tabs(page).filter({ hasText: 'Atelier' }).locator('.dv-default-tab-action').click();
      await page.getByRole('button', { name: 'Split right (Ctrl+\\)' }).first().click();
      await open(page, 'Nova');
      // After the fixture's own script, which sets English at every load.
      await page.addInitScript(([t, l]) => { try { localStorage.setItem('desktop.theme', t!); localStorage.setItem('desktop.lang', l!); } catch { /* ignore */ } }, [theme, lang]);
      await page.setViewportSize({ width: 2440, height: 900 });
      await page.reload();
      await expect(pane(page, 'Otto').locator('.cw-col')).toBeVisible({ timeout: 30_000 });
      const e = await edges(page, 'Otto');
      expect(e.pane).toBeGreaterThanOrEqual(1048);
      expect(e.pane).toBeLessThan(1068);
      await page.evaluate(() => document.fonts.ready);
      await page.locator('.ide-dockview').screenshot({ path: `${process.env.SHOTS}/split-panes-${theme}-${lang}.png` });
    });
  }
});
