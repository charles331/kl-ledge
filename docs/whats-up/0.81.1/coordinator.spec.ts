import type { RigGraph, ThreadItem } from '@ledge/protocol';
import { test, expect, seedAtelier } from './fixtures';
import { fakeDaemon, session } from './daemon';
import { COORDINATOR_STATE, KERNEL_QUEUE, KERNEL_STATE } from './openrig-fixtures';
import { installCursor, Pointer } from './zz-rec';
import { restPoint, shoot } from './zz-frame';

// « What's up ? » 0.81.1, item `coordinator` (#163, docs/mockups/ledge-openrig-gate-board-flow.html §11). Master copy: it runs from
// apps/desktop/e2e/ (docs/whats-up/README.md, « Recording »):
//   V=0.81.1 ID=coordinator E2E=apps/desktop/e2e
//   cp apps/site/capture/zz-rec.ts $E2E/zz-rec.ts; cp docs/whats-up/frame.ts $E2E/zz-frame.ts
//   cp docs/whats-up/$V/$ID.spec.ts $E2E/zz-whats-up-$ID.spec.ts
//   ZZ_OUT=$PWD/docs/whats-up/$V/ pnpm --filter desktop exec playwright test e2e/zz-whats-up-$ID.spec.ts --workers=1
//   rm -f $E2E/zz-rec.ts $E2E/zz-frame.ts $E2E/zz-whats-up-$ID.spec.ts
test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, reducedMotion: 'no-preference' });
test.setTimeout(180_000);

// The coordinator's seat as Ledge follows it once it runs, and what its thread holds then.
const LEDGE = session('ledge', { name: 'Ledge', tool: 'claude', cwd: '/home/moi', project: 'ledge', title: 'Ledge · coordinateur', state: 'idle', source: 'rig',
  tmuxSession: 'coord-agent@ledge', rig: { seat: 'coord-agent@ledge', name: 'ledge', role: 'coord.agent' } });
const T = (n: number) => new Date(Date.now() - (60 - n) * 1000).toISOString();
const THREAD: ThreadItem[] = [
  { kind: 'prompt', id: 'p1', at: T(0), turn: 1, text: 'Ligne d’essai : réponds pour confirmer que tu reçois.' },
  { kind: 'reply', id: 'r1', at: T(8), turn: 1, text: 'Je reçois. Les 4 lignes ouvertes de Max me sont confiées, je les reprends une par une.' }
];

// The coordinator's rig as its Rig tab draws it: one pod, one seat.
const GRAPH: RigGraph = { pods: [{ id: 'coord', label: 'Coordination' }], links: [],
  seats: [{ logicalId: 'coord.agent', pod: 'coord', role: 'coordinator', runtime: 'claude-code', model: 'claude-opus-5-5', status: 'running', session: 'coord-agent@ledge', attention: false }] };

test('what\'s up: coordinator', async ({ page }) => {
  await seedAtelier(page);
  await page.addInitScript(() => { try { localStorage.setItem('desktop.lang', 'fr'); localStorage.setItem('desktop.theme', 'dark'); } catch { /* ignore */ } });
  await installCursor(page, { x: 900, y: 450 });
  // The switch answers as the real daemon does: `openrig.done`, then OpenRig's state read again (the coordinator receives, the kernel
  // is down), so the « Coordination » card takes the slot as soon as the switch ends. The action runs a few seconds meanwhile.
  const daemon = await fakeDaemon(page, [session('otto')], {
    openrig: KERNEL_STATE, rigQueues: KERNEL_QUEUE, threads: { ledge: THREAD }, rigGraphs: { ledge: GRAPH }, daemon: { version: '0.81.0', install: 'npm', systemd: true, openrigRig: true },
    rigAct: a => (a.kind === 'coordinator.enable' ? { done: { ok: true, check: { ok: true } }, state: COORDINATOR_STATE, delayMs: 5000 } : { done: { ok: true } })
  });
  await page.goto('/');
  await expect(page.locator('.ide')).toBeVisible({ timeout: 45_000 });
  await page.evaluate(() => document.fonts.ready);
  const rigsView = page.getByRole('complementary', { name: 'Rigs' });
  await page.getByRole('navigation', { name: 'Barre d’activité' }).getByRole('button', { name: 'Rigs OpenRig' }).click();
  await rigsView.getByRole('button', { name: 'Daemon', exact: true }).click();
  await page.getByRole('navigation', { name: 'Sections d’OpenRig' }).getByRole('button', { name: /^Rigs/ }).click();
  const card = page.getByRole('region', { name: 'Coordination' });
  await expect(card).toContainText('4 lignes ouvertes de Max seront confiées au coordinateur');
  const rest = await restPoint(page, card);
  const p = new Pointer(page, rest.x, rest.y);
  await p.park();
  await page.waitForTimeout(600);

  // The frame follows the switch: the card, the seat that replaces the kernel, the Rig view, Ledge's thread.
  const shot = await shoot(page, 'coordinator', card, { crf: 22 });
  const pause = (ms: number) => page.waitForTimeout(ms);
  await shot.caption('Dans la section Rigs, la carte « Coordination » propose de remplacer le kernel');
  await pause(3600);
  await shot.caption('Un seul agent, Ledge, prend la place des quatre sièges du kernel');
  await p.over(card.locator('table'), 900); await pause(2600);
  await shot.caption('Remplacer le kernel : Ledge te dit d’abord ce qui s’arrête');
  await pause(1200);
  await p.click(card.getByRole('button', { name: 'Remplacer le kernel' }), 800);
  const confirm = card.getByRole('group', { name: /Remplacer le kernel sur/ });
  await expect(confirm).toBeVisible();
  await shot.look(confirm);
  await pause(1600);
  await shot.caption('Tu confirmes');
  await pause(1300);
  await p.click(confirm.getByRole('button', { name: 'Remplacer le kernel' }), 700);
  await expect(card).toContainText('Remplacement en cours…');
  await shot.look(card.locator('table'), 700);
  await shot.caption('Ledge crée le coordinateur, le déclare receveur, arrête le kernel et vérifie');
  await p.over(card.locator('table'), 700);
  const coordinator = page.getByRole('article', { name: 'Coordination' });
  await expect(coordinator).toContainText('coord-agent@ledge', { timeout: 10_000 });
  await shot.look(coordinator);
  // Ledge follows the coordinator's seat once it runs: its session comes with the new state.
  daemon.upsert(LEDGE);
  await shot.caption('Le kernel est arrêté : Ledge reçoit à sa place');
  await p.over(coordinator.locator('.ide-orp-chip'), 800); await pause(2400);
  await shot.caption('Ouvre la vue Rig, puis écris à Ledge');
  await pause(1200);
  await p.click(coordinator.getByRole('button', { name: 'Ouvrir la vue Rig →' }), 800);
  const write = page.getByRole('button', { name: 'Écrire à Ledge' });
  await expect(write).toBeEnabled({ timeout: 15_000 });
  await shot.look(write);
  await pause(600);
  await p.click(write, 800);
  const reply = page.getByText('Je reçois. Les 4 lignes ouvertes de Max');
  await expect(reply).toBeVisible({ timeout: 15_000 });
  await shot.look([page.getByText('Ligne d’essai : réponds pour confirmer que tu reçois.'), reply]);
  await shot.caption('Le fil de Ledge s’ouvre : c’est lui qui reçoit maintenant');
  await pause(2400);
  await shot.stop();
});
