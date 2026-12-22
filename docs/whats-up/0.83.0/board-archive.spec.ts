import type { Page } from '@playwright/test';
import type { OpenRigState } from '@ledge/protocol';
import { test, expect, seedAtelier } from './fixtures';
import { fakeDaemon, session, twoProjects } from './daemon';
import { ARCHIVE_CARDS, ARCHIVE_DETAILS, ARCHIVE_MISSIONS, BOARD, BOARD_ASKS, BOARD_DETAILS } from './openrig-fixtures';
import { installCursor, Pointer, record } from './zz-rec';

// « What's up ? » 0.83.0, item `board-archive` (docs/mockups/ledge-openrig-board-archive.md, « Vidéo »). Master copy: it runs from
// apps/desktop/e2e/ (docs/whats-up/README.md, « Recording »):
//   V=0.83.0 ID=board-archive E2E=apps/desktop/e2e
//   cp apps/site/capture/zz-rec.ts $E2E/zz-rec.ts; cp docs/whats-up/$V/$ID.spec.ts $E2E/zz-whats-up-$ID.spec.ts
//   ZZ_OUT=$PWD/docs/whats-up/$V/ pnpm --filter desktop exec playwright test e2e/zz-whats-up-$ID.spec.ts --workers=1
//   rm -f $E2E/zz-rec.ts $E2E/zz-whats-up-$ID.spec.ts
test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, reducedMotion: 'no-preference' });
test.setTimeout(180_000);

const STATE = {
  installed: true, version: '0.8.1', daemon: { state: 'running' as const, pid: 1, port: 7433 }, kernel: { state: 'ready' as const }, at: new Date().toISOString(), rigs: []
} as unknown as OpenRigState;
const DAEMON = { version: '0.83.0', install: 'npm' as const, systemd: true, openrig: true, openrigAsks: true, openrigBoard: true, openrigArchive: true, openrigRig: true, ping: true };

test('what\'s up: board-archive', async ({ page }) => {
  await seedAtelier(page);
  await page.addInitScript(() => { try { localStorage.setItem('desktop.lang', 'fr'); localStorage.setItem('desktop.theme', 'dark'); } catch { /* ignore */ } });
  await installCursor(page, { x: 900, y: 450 });
  await fakeDaemon(page, [session('otto')], {
    projects: twoProjects, openrig: STATE, machines: [{ id: 'local', label: 'Laptop' }], daemon: DAEMON,
    asks: { channel: { state: 'ready', person: { address: 'ledge@external', name: 'ledge' }, slack: false }, asks: BOARD_ASKS },
    board: { board: BOARD(), details: { ...BOARD_DETAILS, ...ARCHIVE_DETAILS }, archive: { cards: ARCHIVE_CARDS, missions: ARCHIVE_MISSIONS } }
  });
  await page.goto('/');
  await expect(page.locator('.ide')).toBeVisible({ timeout: 45_000 });
  await page.getByRole('navigation', { name: 'Barre d’activité' }).getByRole('button', { name: /Rigs/ }).first().click();
  await page.getByRole('complementary', { name: 'Rigs' }).getByRole('button', { name: 'Daemon', exact: true }).click();
  await page.locator('.ide-orp').getByRole('navigation').getByRole('button', { name: /^Missions/ }).click();
  const board = page.locator('.orb');
  const drawer = page.locator('.orb-drawer');
  await expect(board).toBeVisible();
  // The Rigs side bar goes away so the board has its four columns at 1440 px.
  await page.getByRole('navigation', { name: 'Barre d’activité' }).getByRole('button', { name: /Rigs/ }).first().click();
  await expect(page.getByRole('complementary', { name: 'Rigs' })).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
  const hide = board.getByRole('button', { name: 'Masquer les livrées' });
  const delivered = board.locator('.orb-cell.c-delivered').first();
  const p = new Pointer(page, 900, 450);
  await p.park();
  await page.waitForTimeout(600);

  const stop = await record(page, 'board-archive', { crf: 22 });
  const pause = (ms: number) => page.waitForTimeout(ms);
  // 1. The board, « Livré » full.
  await caption(page, 'Les tâches livrées restent dans Livré');
  await p.over(board.getByRole('columnheader', { name: /^Livré/ }), 900); await pause(2200);
  // 2. « Masquer les livrées » takes the whole column away.
  await caption(page, 'Masquer les livrées retire maintenant toute la colonne');
  await pause(1000);
  await p.click(hide, 800);
  await expect(board.getByRole('columnheader')).toHaveCount(3);
  await pause(2600);
  // 3. Back; after a day a delivered task leaves by itself.
  await p.click(hide, 800);
  await expect(delivered).toBeVisible();
  await caption(page, 'Après un jour, une tâche livrée part d’elle-même aux archives');
  await pause(3200);
  // 4. The archive, by day.
  await caption(page, 'Archives : retrouve-les, rangées par jour');
  await pause(1000);
  await p.click(board.getByRole('button', { name: 'Archives' }), 800);
  const list = board.getByRole('list', { name: 'Tâches archivées' });
  await expect(list.getByRole('listitem')).toHaveCount(10);
  await pause(2600);
  // 5. Search, open a task: its thread.
  await caption(page, 'Cherche une tâche, ouvre-la : son fil, ses preuves, son historique');
  await p.click(board.getByRole('searchbox'), 700);
  await page.keyboard.type('hold', { delay: 110 });
  await pause(900);
  await p.click(list.getByRole('listitem').filter({ hasText: 'Miniatures en tâche de fond' }), 800);
  await expect(drawer).toContainText('Relu, CI verte, fusionné.');
  await pause(1600);
  await p.click(drawer.getByRole('tab', { name: 'Preuves' }), 700); await pause(1200);
  await p.click(drawer.getByRole('tab', { name: 'Historique' }), 700); await pause(1400);
  await p.click(drawer.getByRole('button', { name: 'Fermer' }), 700);
  await expect(drawer).toHaveCount(0);
  // 6. The delay.
  await caption(page, 'Le délai se règle ici : 1 jour par défaut');
  const select = board.getByRole('combobox', { name: 'Archiver après' });
  await p.over(select, 900); await pause(1400);
  await select.selectOption('3d');
  await expect(select).toHaveValue('3d');
  await pause(2600);
  await stop();
});

/** The step's caption, burned into the frames: a band at the bottom centre of the page, replaced by the next one, cleared by ''
 *  (docs/whats-up/README.md). */
async function caption(page: Page, text: string): Promise<void> {
  await page.evaluate(t => {
    let el = document.getElementById('zz-caption');
    if (!el) {
      el = Object.assign(document.createElement('div'), { id: 'zz-caption' });
      el.style.cssText = 'position:fixed;left:50%;bottom:48px;transform:translateX(-50%);z-index:2147483646;max-width:70%;' +
        'padding:10px 18px;border-radius:10px;background:rgba(20,18,16,.82);color:#fff;font:500 22px/1.35 system-ui,sans-serif;' +
        'text-align:center;pointer-events:none;transition:opacity .2s';
      document.body.append(el);
    }
    el.textContent = t; el.style.opacity = t ? '1' : '0';
  }, text);
}
