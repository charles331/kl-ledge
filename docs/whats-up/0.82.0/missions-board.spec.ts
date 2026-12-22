import type { Page } from '@playwright/test';
import type { OpenRigState } from '@ledge/protocol';
import { test, expect, seedAtelier } from './fixtures';
import { fakeDaemon, session, twoProjects } from './daemon';
import { BOARD, BOARD_ASKS, BOARD_DETAILS } from './openrig-fixtures';
import { installCursor, Pointer, record } from './zz-rec';

// « What's up ? » 0.82.0, item `missions-board` (#162, docs/mockups/ledge-openrig-gate-board-flow.html). Master copy: it runs from
// apps/desktop/e2e/ (docs/whats-up/README.md, « Recording »):
//   V=0.82.0 ID=missions-board E2E=apps/desktop/e2e
//   cp apps/site/capture/zz-rec.ts $E2E/zz-rec.ts; cp docs/whats-up/$V/$ID.spec.ts $E2E/zz-whats-up-$ID.spec.ts
//   ZZ_OUT=$PWD/docs/whats-up/$V/ pnpm --filter desktop exec playwright test e2e/zz-whats-up-$ID.spec.ts --workers=1
//   rm -f $E2E/zz-rec.ts $E2E/zz-whats-up-$ID.spec.ts
test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, reducedMotion: 'no-preference' });
test.setTimeout(180_000);

const STATE = {
  installed: true, version: '0.8.1', daemon: { state: 'running' as const, pid: 1, port: 7433 }, kernel: { state: 'ready' as const }, at: new Date().toISOString(), rigs: []
} as unknown as OpenRigState;
const DAEMON = { version: '0.82.0', install: 'npm' as const, systemd: true, openrig: true, openrigAsks: true, openrigBoard: true, openrigRig: true, ping: true };

test('what\'s up: missions-board', async ({ page }) => {
  await seedAtelier(page);
  await page.addInitScript(() => { try { localStorage.setItem('desktop.lang', 'fr'); localStorage.setItem('desktop.theme', 'dark'); } catch { /* ignore */ } });
  await installCursor(page, { x: 900, y: 450 });
  const base = BOARD();
  const daemon = await fakeDaemon(page, [session('otto')], {
    projects: twoProjects, openrig: STATE, machines: [{ id: 'local', label: 'Laptop' }], daemon: DAEMON,
    asks: { channel: { state: 'ready', person: { address: 'ledge@external', name: 'ledge' }, slack: false }, asks: BOARD_ASKS },
    board: { board: base, details: BOARD_DETAILS }
  });
  await page.goto('/');
  await expect(page.locator('.ide')).toBeVisible({ timeout: 45_000 });
  await page.getByRole('navigation', { name: 'Barre d’activité' }).getByRole('button', { name: /Rigs/ }).first().click();
  await page.getByRole('complementary', { name: 'Rigs' }).getByRole('button', { name: 'Daemon', exact: true }).click();
  await page.locator('.ide-orp').getByRole('navigation').getByRole('button', { name: /^Missions/ }).click();
  const board = page.locator('.orb');
  const drawer = page.locator('.orb-drawer');
  await expect(board).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const asked = board.locator('.kc').filter({ has: page.locator('.kc-t', { hasText: 'Miniatures au premier scan' }) });
  const p = new Pointer(page, 900, 450);
  await p.park();
  await page.waitForTimeout(600);

  const stop = await record(page, 'missions-board', { crf: 22 });
  const pause = (ms: number) => page.waitForTimeout(ms);
  await caption(page, 'Missions : chaque demande d’OpenRig est une carte sur le tableau');
  await pause(3200);
  await caption(page, 'Une question d’un agent arrive dans « À toi »');
  await p.over(asked, 900); await pause(2000);
  await caption(page, 'Ouvre la carte : le fil et la question s’affichent dans le tiroir');
  await p.click(asked, 800);
  await expect(drawer).toContainText('Relu. 10 000 photos');
  await pause(2800);
  await caption(page, 'Choisis « Répondre » et écris ta réponse');
  await pause(1200);
  await p.click(drawer.getByRole('radio', { name: 'Répondre' }), 800);
  await p.click(drawer.getByRole('textbox').last(), 600);
  await page.keyboard.type('Oui, fusionne.', { delay: 70 });
  await pause(900);
  await p.click(drawer.getByRole('button', { name: 'Envoyer' }), 700);
  await expect.poll(() => daemon.received.filter(m => m.type === 'openrig.answer').length).toBe(1);
  // The agent takes the answer: the board is pushed again with the card in « En cours ».
  daemon.push({ type: 'openrig.boardChanged', ...base, cards: base.cards.map(c => (c.id === 'h1'
    ? { ...c, column: 'running' as const, kind: 'working' as const, asks: [], waitsOn: undefined, holder: { seat: 'review@hold-dev', activity: 'running' as const, step: 'review' }, since: new Date().toISOString() } : c)) });
  await page.keyboard.press('Escape');
  await caption(page, 'La carte passe dans « En cours » : l’agent a ta réponse');
  await expect(board.locator('.kc').filter({ has: page.locator('.kc-t', { hasText: 'Miniatures au premier scan' }) })).toBeVisible();
  await p.over(board.locator('.kc').filter({ has: page.locator('.kc-t', { hasText: 'Miniatures au premier scan' }) }), 900); await pause(2800);
  await caption(page, '« + Nouvelle demande » en confie une autre au coordinateur');
  await pause(1200);
  await p.click(board.getByRole('button', { name: '+ Nouvelle demande' }), 800);
  const dialog = page.getByRole('dialog', { name: 'Nouvelle demande' });
  await expect(dialog).toBeVisible();
  await p.click(dialog.getByRole('textbox', { name: 'Ce que tu veux' }), 600);
  await page.keyboard.type('Ajouter l’export CSV des rapports dans Hold.', { delay: 55 });
  await pause(1800);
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
