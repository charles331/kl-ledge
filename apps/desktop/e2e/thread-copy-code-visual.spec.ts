import type { Page } from '@playwright/test';
import type { ThreadItem } from '@ledge/protocol';
import { test, expect } from './fixtures';
import { fakeDaemon, session } from './daemon';
import { at } from './thread';

// Visual review of docs/mockups/ledge-thread-copy-code.html (issue #71, not an assertion suite): the copy button of an agent
// message's code blocks in the session thread, at rest, hovered and copied (the long block scrolled), in dark and light.
// LEDGE_VISUAL=1 pnpm exec playwright test e2e/thread-copy-code-visual.spec.ts
test.skip(!process.env.LEDGE_VISUAL, 'set LEDGE_VISUAL=1 to capture the copy button of the thread\'s code blocks');
test.use({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2, reducedMotion: 'reduce' });
test.setTimeout(90_000);

/** Where a capture goes: LEDGE_SHOTS when set (Playwright empties its own output folder at each run), else this test's output. */
const shot = (name: string) => (process.env.LEDGE_SHOTS ? `${process.env.LEDGE_SHOTS}/${name}` : test.info().outputPath(name));

const SHORT = 'pnpm --filter desktop test:e2e -- e2e/workspace.spec.ts';
const LONG = [
  'Running 6 tests using 2 workers', '',
  '  ✓  1 [chromium] › workspace.spec.ts:14:3 › restores the groups after a reload (1.9s)',
  '  ✓  2 [chromium] › workspace.spec.ts:31:3 › keeps the active tab of each group (2.4s)',
  '  ✘  3 [chromium] › workspace.spec.ts:52:3 › restores the active tab before reading it (3.1s)',
  '  ✓  4 [chromium] › workspace.spec.ts:77:3 › reopens a detached window at its place (2.2s)',
  '  ✓  5 [chromium] › workspace.spec.ts:96:3 › drops a session that no longer exists (1.4s)',
  '  ✓  6 [chromium] › workspace.spec.ts:118:3 › keeps the layout when the daemon reconnects (2.7s)', '',
  '  1) [chromium] › workspace.spec.ts:52:3 › restores the active tab before reading it ───────────────────', '',
  '    Error: expect(locator).toHaveAttribute(expected)', '',
  '    Locator: getByRole(\'tab\', { name: \'Nova\' })', '    Expected: "true"', '    Received: "false"', '',
  '      58 |     await page.reload();', '      59 |     await expect(page.getByRole(\'tab\', { name: \'Nova\' }))',
  '    > 60 |       .toHaveAttribute(\'aria-selected\', \'true\');', '',
  '  1 failed', '  5 passed (14.2s)'
].join('\n');
// One line wider than the block (review-qa, #71): scrolled to its end, its last characters must stop before the button.
const WIDE = 'LEDGE_VISUAL=1 LEDGE_SHOTS=/home/gch/shots pnpm --filter desktop exec playwright test e2e/workspace.spec.ts e2e/ide-groups.spec.ts --project=chromium --workers=2 --reporter=line --retries=0';
const REPLY = 'Le scénario est écrit et la cause de l’échec est corrigée : l’onglet actif était lu **avant** la restauration de l’espace de travail.\n\n'
  + 'Je n’ai pas relancé le test après le correctif.\n\nPour relancer seulement ce scénario :\n\n```sh\n' + SHORT + '\n```\n\n'
  + 'Et la sortie du dernier passage, pour comparer :\n\n```text\n' + LONG + '\n```\n\n'
  + 'La commande complète, sur une ligne :\n\n```sh\n' + WIDE + '\n```';
const THREAD: ThreadItem[] = [
  { kind: 'prompt', id: 'p1', at: at(-120), turn: 1, text: 'Écris le scénario et corrige la cause.' } as ThreadItem,
  { kind: 'reply', id: 'r1', at: at(-60), turn: 1, text: REPLY } as ThreadItem
];
const WORKSPACE = { version: 1, windows: ['main'], focus: 'g1', next: 2,
  groups: [{ id: 'g1', window: 'main', tabs: [{ kind: 'session', ref: 'local:pim' }], active: 0, link: null }] };

async function boot(page: Page, theme: 'dark' | 'light'): Promise<void> {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.addInitScript(([t, w]) => { try {
    localStorage.setItem('desktop.lang', 'fr'); localStorage.setItem('desktop.theme', t!); localStorage.setItem('ledge.ide.workspace', w!);
  } catch { /* ignore */ } }, [theme, JSON.stringify(JSON.stringify(WORKSPACE))]);
  await fakeDaemon(page, [session('pim', { name: 'Pim', project: 'ledge', cwd: '/w/ledge', state: 'idle' })], { threads: { pim: THREAD } });
  await page.goto('/');
  await expect(page.locator('.ide')).toBeVisible({ timeout: 20_000 });
  await page.evaluate(() => document.fonts.ready);
}
const message = (page: Page) => page.locator('.cw-say.agent-message').filter({ hasText: 'Pour relancer seulement' });
const frames = (page: Page) => message(page).locator('.md-code');

for (const theme of ['dark', 'light'] as const) {
  test(`copy button — ${theme}`, async ({ page }) => {
    await boot(page, theme);
    await expect(frames(page)).toHaveCount(3, { timeout: 20_000 });
    await message(page).scrollIntoViewIfNeeded();
    // At rest: both buttons shown, the message whole, then each block zoomed.
    await message(page).screenshot({ path: shot(`thread-rest-${theme}.png`) });
    await frames(page).nth(0).screenshot({ path: shot(`block-short-rest-${theme}.png`) });
    // The short block's button hovered (Windows draws the tooltip, not the page).
    await frames(page).nth(0).getByRole('button', { name: 'Copier le code' }).hover();
    await frames(page).nth(0).screenshot({ path: shot(`block-short-hover-${theme}.png`) });
    // The long block scrolled, then copied: the button stays in its corner.
    const long = frames(page).nth(1);
    await long.locator('pre').evaluate(el => { el.scrollTop = 120; });
    await long.getByRole('button', { name: 'Copier le code' }).click();
    await expect(long.getByRole('button', { name: 'Copier le code' })).toHaveAttribute('title', 'Copié');
    await long.screenshot({ path: shot(`block-long-copied-${theme}.png`) });
    await message(page).screenshot({ path: shot(`thread-copied-${theme}.png`) });
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(LONG);
    // The one-line block, at the start and at the end of its sideways scroll: the button keeps its corner, the line ends before it.
    const wide = frames(page).nth(2);
    await wide.scrollIntoViewIfNeeded();
    const button = wide.getByRole('button', { name: 'Copier le code' });
    const before = await button.boundingBox();
    await wide.screenshot({ path: shot(`block-wide-start-${theme}.png`) });
    const gap = await wide.evaluate(frame => {
      const pre = frame.querySelector('pre')!; pre.scrollLeft = pre.scrollWidth;
      const range = document.createRange(); range.selectNodeContents(pre.querySelector('code')!);
      const rects = [...range.getClientRects()];
      return frame.querySelector('button')!.getBoundingClientRect().left - Math.max(...rects.map(r => r.right));
    });
    await wide.screenshot({ path: shot(`block-wide-end-${theme}.png`) });
    expect(gap).toBeGreaterThan(0);
    expect(await button.boundingBox()).toEqual(before);
  });
}
