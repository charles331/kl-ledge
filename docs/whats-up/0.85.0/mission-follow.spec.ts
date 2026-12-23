import type { BoardCard, Session } from '@ledge/protocol';
import { test, expect, seedAtelier } from './fixtures';
import { fakeDaemon, session, twoProjects } from './daemon';
import { walk as steps, WALK, type WalkStep } from './openrig-fixtures';
import { installCursor, Pointer } from './zz-rec';
import { FRAME, restPoint, shoot } from './zz-frame';

// « What's up ? » 0.85.0, item `mission-follow` (#217, docs/mockups/ledge-missions-answer.html). Master copy: it runs from
// apps/desktop/e2e/ (docs/whats-up/README.md, « Recording »):
//   V=0.85.0 ID=mission-follow E2E=apps/desktop/e2e
//   cp apps/site/capture/zz-rec.ts $E2E/zz-rec.ts; cp docs/whats-up/frame.ts $E2E/zz-frame.ts
//   cp docs/whats-up/$V/$ID.spec.ts $E2E/zz-whats-up-$ID.spec.ts
//   ZZ_OUT=$PWD/docs/whats-up/$V/ pnpm --filter desktop exec playwright test e2e/zz-whats-up-$ID.spec.ts --workers=1
//   rm -f $E2E/zz-rec.ts $E2E/zz-frame.ts $E2E/zz-whats-up-$ID.spec.ts
// The time zone keeps the story's half hour within one day, whenever the clip is recorded in the evening or the night in Europe.
test.use({ timezoneId: 'America/New_York', viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, reducedMotion: 'no-preference' });
test.setTimeout(180_000);

/** The e2e walkthrough's steps (openrig-fixtures.ts), in a team called « web-dev », with two quiet cards beside the request's. */
const KEPT = ['Captures du site', 'Bloc de code qui dépasse à 1280 px'];
function walk(step: WalkStep, id: string): ReturnType<typeof steps> {
  const w = JSON.parse(JSON.stringify(steps(step, id)).replaceAll('hold-dev', 'web-dev').replaceAll('--filter hold', '--filter web')) as ReturnType<typeof steps>;
  // The clip goes from the first permission to the end: the refusal and the attachment of the longer walkthrough are not part of it.
  const d = w.details[id]!;
  d.thread = d.thread.filter(e => e.permission !== 'refused');
  if (d.request) d.request.answers = d.request.answers.filter(e => e.permission !== 'refused');
  delete d.attached;
  w.board.cards = (w.board.cards as BoardCard[]).filter(c => c.id === id || KEPT.includes(c.title));
  return w;
}
const RUN = WALK.run.replace('--filter hold', '--filter web');
const ID = 'qitem-ledge-req-csv';
const node = (logicalId: string, seat: string) => ({ logicalId, session: seat, runtime: 'claude-code', model: null, sessionStatus: 'running', lifecycleState: 'running', activity: 'idle', stopped: false, work: 0 });
const web = { id: '1', name: 'web-dev', status: 'running', lifecycleState: 'running', seats: 2, running: 2, attention: 0, uptime: '1h', snapshot: null, nodes: [node('dev.build', 'dev-build@web-dev'), node('dev.qa', 'qa@web-dev')] };
const STATE = { installed: true, version: '0.8.1', daemon: { state: 'running', pid: 1, port: 7433 }, kernel: { state: 'ready' }, at: new Date().toISOString(), rigs: [web] };
const DAEMON = { version: '0.85.0', install: 'npm' as const, systemd: true, openrig: true, openrigAsks: true, openrigBoard: true, openrigTasks: true, openrigRig: true, ping: true };
const seat = (name: string, command?: string): Session => session(name, { name, title: name, state: command ? 'waiting_permission' : 'working', rig: { seat: `${name}@web-dev`, name: 'web-dev' },
  ...(command ? { pending: { kind: 'permission' as const, text: command, tool: 'Bash', source: 'hook' as const, whole: true as const } } : {}) });

test('what\'s up: mission-follow', async ({ page }) => {
  await seedAtelier(page);
  await page.addInitScript(() => { try { localStorage.setItem('desktop.lang', 'fr'); localStorage.setItem('desktop.theme', 'dark'); } catch { /* ignore */ } });
  await installCursor(page, { x: 900, y: 450 });
  const start = walk('parallel', ID);
  const daemon = await fakeDaemon(page, [seat('qa'), seat('dev-build')], {
    projects: twoProjects, openrig: STATE as never, machines: [{ id: 'local', label: 'Laptop' }], daemon: DAEMON,
    asks: { channel: { state: 'ready', person: { address: 'ledge@external', name: 'ledge' }, slack: false }, asks: [] },
    board: { board: start.board, details: start.details }
  });
  await page.goto('/');
  await expect(page.locator('.ide')).toBeVisible({ timeout: 45_000 });
  await page.getByRole('navigation', { name: 'Barre d’activité' }).getByRole('button', { name: 'Rigs OpenRig' }).click();
  await page.getByRole('navigation', { name: 'Sections d’OpenRig' }).getByRole('button', { name: /^Missions/ }).click();
  const board = page.locator('.orb'), card = board.locator('.kc').filter({ hasText: WALK.title });
  await expect(card).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const rest = await restPoint(page, card);
  const p = new Pointer(page, rest.x, rest.y);
  await p.park();
  await page.waitForTimeout(600);

  const shot = await shoot(page, 'mission-follow', card, { crf: 22 });
  const pause = (ms: number) => page.waitForTimeout(ms);
  const panel = page.getByRole('complementary', { name: `Carte : ${WALK.title}` });
  const now = (step: WalkStep) => daemon.rows(walk(step, ID));

  // 1. One card for the whole request, two agents in its panel.
  await shot.caption('Une demande, une seule carte sur le tableau');
  shot.poster();
  await pause(2400);
  await p.click(card.locator('.kc-t'), 900);
  await expect(panel.locator('.orb-doing')).toHaveCount(2);
  await shot.caption('Ouvre-la : deux agents y travaillent en même temps');
  const tabs = panel.getByRole('tablist'), at = (await panel.boundingBox())!;
  // The frame's height from the panel's top, then the pointer in the free space beside the tabs, off what the next step shows.
  const top = { x: at.x, y: at.y - 14, width: at.width, height: FRAME.h };
  await shot.look(top, 800);
  await p.to(at.x + at.width - 90, at.y + 70, 700);
  await pause(2400);

  // 2. One of them needs the person: it says so above the tabs, with the exact command.
  daemon.upsert(seat('qa', RUN));
  now('permission');
  const allow = panel.getByRole('button', { name: 'Autoriser une fois' });
  await expect(allow).toBeVisible();
  await shot.caption('Un agent t’attend : sa demande s’affiche en haut du panneau');
  await pause(3200);
  await shot.caption('Lis la commande exacte, puis réponds ici');
  const run = (await panel.locator('.orb-need pre').boundingBox())!;
  await p.to(run.x + run.width - 40, run.y + run.height / 2 + 4, 700);
  await pause(1500);
  await p.click(allow, 800);
  await expect.poll(() => daemon.received.filter(m => m.type === 'openrig.answer').length).toBe(1);
  daemon.upsert(seat('qa'));
  now('allowed');
  await expect(panel.locator('.orb-need')).toContainText('Autorisé une fois');
  await shot.caption('La carte attend que l’agent reprenne vraiment');
  await pause(2800);
  now('resumed');
  await expect(panel.locator('.orb-doing')).toHaveCount(2);
  await shot.caption('Il a repris : la mission avance');
  await pause(2200);

  // 3. Delivered: the report is in « Livrables ».
  now('delivered');
  await expect(panel).toContainText(/Missions\s*›\s*Livré/);
  await shot.caption('C’est livré : ouvre « Livrables »');
  await pause(1200);
  await p.click(tabs.getByRole('tab', { name: 'Livrables' }), 900);
  await expect(panel.getByText('Compte rendu')).toBeVisible();
  await shot.caption('Le compte rendu de l’agent est là, en entier');
  await pause(1200);
  // Its last line stays above the caption.
  const last = (await panel.getByText('Revue approuvée').boundingBox())!;
  await shot.look({ ...top, y: last.y + last.height + 80 - FRAME.h }, 900);
  await pause(3600);
  await shot.stop();
});
