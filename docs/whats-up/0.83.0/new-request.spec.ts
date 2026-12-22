import type { BoardCard, OpenRigBoardChanged, OpenRigState } from '@ledge/protocol';
import { test, expect, seedAtelier } from './fixtures';
import { fakeDaemon, session, twoProjects } from './daemon';
import { installCursor, Pointer } from './zz-rec';
import { restPoint, shoot } from './zz-frame';

// « What's up ? » 0.83.0, item `new-request` (#194, docs/mockups/ledge-openrig-new-request-whats-up.html). Master copy: it runs from
// apps/desktop/e2e/ (docs/whats-up/README.md, « Recording »):
//   V=0.83.0 ID=new-request E2E=apps/desktop/e2e
//   cp apps/site/capture/zz-rec.ts $E2E/zz-rec.ts; cp docs/whats-up/frame.ts $E2E/zz-frame.ts
//   cp docs/whats-up/$V/$ID.spec.ts $E2E/zz-whats-up-$ID.spec.ts
//   ZZ_OUT=$PWD/docs/whats-up/$V/ pnpm --filter desktop exec playwright test e2e/zz-whats-up-$ID.spec.ts --workers=1
//   rm -f $E2E/zz-rec.ts $E2E/zz-frame.ts $E2E/zz-whats-up-$ID.spec.ts
test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, reducedMotion: 'no-preference' });
test.setTimeout(180_000);

const node = (logicalId: string, session: string) => ({ logicalId, session, runtime: 'claude-code', model: null, sessionStatus: 'running',
  lifecycleState: 'running', activity: 'idle', stopped: false, work: 0 });
/** The project « web »'s team, two seats started. */
const web = { id: '1', name: 'web-dev', status: 'running', lifecycleState: 'running', seats: 2, running: 2, attention: 0, uptime: '1h', snapshot: null,
  nodes: [node('orch.lead', 'lead@web-dev'), node('dev.build', 'dev@web-dev')] };
const STATE = {
  installed: true, version: '0.8.1', daemon: { state: 'running' as const, pid: 1, port: 7433 }, kernel: { state: 'ready' as const }, at: new Date().toISOString(), rigs: [web]
} as unknown as OpenRigState;
const DAEMON = { version: '0.83.0', install: 'npm' as const, systemd: true, openrig: true, openrigAsks: true, openrigBoard: true, openrigRig: true, ping: true };

const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const card = (id: string, o: Partial<BoardCard>): BoardCard => ({ id, column: 'running', kind: 'working', since: ago(4), title: id, asks: [], updates: 0, ...o });
const CARDS: BoardCard[] = [
  card('e1', { mission: 'export-csv', title: 'Export CSV des rapports', since: ago(18), holder: { seat: 'dev@web-dev', activity: 'running', step: 'dev.build' }, updates: 1 }),
  card('e2', { mission: 'export-csv', column: 'delivered', kind: 'delivered', title: 'Colonnes de l’export', since: ago(60 * 5), holder: { seat: 'lead@web-dev' } }),
  card('r1', { mission: 'refonte-recherche', title: 'Recherche par étiquette', since: ago(9), holder: { seat: 'lead@web-dev', activity: 'running', step: 'orch.lead' } }),
  card('r2', { mission: 'refonte-recherche', column: 'delivered', kind: 'delivered', title: 'Index de recherche', since: ago(60 * 20), holder: { seat: 'dev@web-dev' } })
];
const BOARD: Omit<OpenRigBoardChanged, 'type' | 'requestId' | 'machineId'> = {
  openrig: 'ok', gate: { state: 'ready', isDefault: true, appAnswers: true, lastEventAt: ago(0.07) },
  coordinator: { seat: 'coord-agent@ledge', state: 'ready', activity: 'idle', handling: 0 },
  missions: [{ id: 'export-csv', title: 'Export CSV' }, { id: 'refonte-recherche', title: 'Refonte de la recherche' }], cards: CARDS
};
const REQUEST = 'Dans le projet web, ajoute le filtre de dates à l’export CSV.';

test('what\'s up: new-request', async ({ page }) => {
  await seedAtelier(page);
  await page.addInitScript(() => { try { localStorage.setItem('desktop.lang', 'fr'); localStorage.setItem('desktop.theme', 'dark'); } catch { /* ignore */ } });
  await installCursor(page, { x: 900, y: 450 });
  const daemon = await fakeDaemon(page, [session('otto')], {
    projects: twoProjects, openrig: STATE, machines: [{ id: 'local', label: 'Laptop' }], daemon: DAEMON,
    asks: { channel: { state: 'ready', person: { address: 'ledge@external', name: 'ledge' }, slack: false }, asks: [] },
    board: { board: BOARD, details: {} }
  });
  await page.goto('/');
  await expect(page.locator('.ide')).toBeVisible({ timeout: 45_000 });
  await page.getByRole('navigation', { name: 'Barre d’activité' }).getByRole('button', { name: 'Rigs OpenRig' }).click();
  const menu = page.getByRole('navigation', { name: 'Sections d’OpenRig' });
  await menu.getByRole('button', { name: /^Missions/ }).click();
  const board = page.locator('.orb');
  await expect(board).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  // The frame: the menu and the board's button, each field of the dialog in turn, the new card, the menu again.
  const add = board.getByRole('button', { name: '+ Nouvelle demande' });
  // The menu sits at the window's left and the button at its right, too far apart for one frame: the frame starts on the menu.
  const first = menu.getByRole('button', { name: /^Missions/ });
  const rest = await restPoint(page, first);
  const p = new Pointer(page, rest.x, rest.y);
  await p.park();
  await page.waitForTimeout(600);

  const shot = await shoot(page, 'new-request', first, { crf: 22 });
  const pause = (ms: number) => page.waitForTimeout(ms);

  // 1. The missions board, the new menu in the sidebar.
  await shot.caption('Dans OpenRig › Missions, clique « + Nouvelle demande »');
  await pause(1600);
  await shot.look(add, 800);
  await p.click(add, 900);
  const dialog = page.getByRole('dialog', { name: 'Nouvelle demande' });
  await expect(dialog).toBeVisible();
  const request = dialog.getByRole('textbox', { name: 'Demande' });
  await shot.look([dialog.locator('.orb-dlg-h'), request], 700);

  // 2. No project nor branch: the request names the project.
  await shot.caption('Plus de projet ni de branche à choisir : décris ce que tu veux et cite le projet', { top: true });
  await pause(1800);
  await p.click(request, 600);
  await page.keyboard.type(REQUEST, { delay: 45 });
  await pause(900);

  // 3. The mission: « Ledge choisit » by default, then « Export CSV ».
  await shot.caption('Choisis une mission, ou laisse Ledge décider', { top: true });
  const mission = dialog.getByRole('combobox', { name: 'Mission' });
  await shot.look([request, mission], 700);
  // The pointer rests on the field's chevron, so the default « Ledge choisit » stays readable.
  const mb = (await mission.boundingBox())!;
  await p.to(mb.x + mb.width - 14, mb.y + mb.height / 2, 800);
  await expect(mission.locator('option:checked')).toHaveText('Ledge choisit : une mission existante ou une nouvelle');
  await pause(1600);
  await page.mouse.down(); await pause(90); await page.mouse.up();
  await mission.selectOption({ label: 'Export CSV' });
  await pause(1200);

  // 4. The mission's team: its lead gets it.
  await shot.caption('Confie-la à l’équipe de la mission : son responsable la reçoit', { top: true });
  await shot.look([dialog.getByRole('radio', { name: /^L’équipe de la mission/ }), dialog.locator('.orb-dlg-f')], 700);
  await p.click(dialog.getByRole('radio', { name: /^L’équipe de la mission/ }), 800);
  await expect(dialog.locator('.orb-dlg-f')).toContainText('Envoyée au responsable de « Export CSV »');
  // The pointer stops just past the footer's words, so it hides none of them.
  const fb = (await dialog.locator('.orb-dlg-f span').first().boundingBox())!;
  await p.to(fb.x + fb.width + 24, fb.y + fb.height / 2 + 4, 700);
  await pause(2400);

  // 5. Send: the card lands on the board, in « Export CSV » › « En attente », titled as the daemon titles it (the request's first
  //    line, packages/ledge/src/daemon/openrigRequests.ts), unclaimed by the lead yet (openrigBoard.ts).
  await shot.caption('Envoie : la demande arrive sur le tableau', { top: true });
  await pause(1200);
  await p.click(dialog.getByRole('button', { name: 'Envoyer' }), 700);
  await expect(dialog).toHaveCount(0);
  const sent = daemon.received.filter(m => m.type === 'openrig.request') as unknown as Array<{ id: string; target: unknown }>;
  expect(sent).toEqual([expect.objectContaining({ target: { kind: 'mission', id: 'export-csv' }, mission: 'export-csv' })]);
  await shot.caption('Envoie : la demande arrive sur le tableau');
  daemon.push({ type: 'openrig.boardChanged', ...BOARD, cards: [...CARDS, card(`qitem-ledge-req-${sent[0]!.id}`, {
    mission: 'export-csv', column: 'waiting', kind: 'unclaimed', since: new Date().toISOString(), title: REQUEST, holder: { seat: 'lead@web-dev' },
    waitsOn: { kind: 'nobody', text: 'personne n\'y travaille' }
  })] });
  const fresh = board.locator('.kc').filter({ has: page.locator('.kc-t', { hasText: 'filtre de dates' }) });
  await expect(fresh).toBeVisible();
  await shot.look(fresh, 800);
  await p.over(fresh, 900);
  await pause(2200);

  // 6. One OpenRig menu, in the sidebar: it drives the window.
  await shot.caption('Un seul menu OpenRig, dans la barre latérale : il pilote la fenêtre');
  await shot.look(menu, 800);
  await pause(400);
  await p.click(menu.getByRole('button', { name: /^Rigs/ }), 900);
  await expect(menu.getByRole('button', { name: /^Rigs/ })).toHaveAttribute('aria-current', 'page');
  await pause(1800);
  await p.click(menu.getByRole('button', { name: /^Missions/ }), 800);
  await expect(board).toBeVisible();
  await pause(1600);
  await shot.stop();
});
