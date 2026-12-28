import type { BoardCard, HumanAsk } from '@ledge/protocol';
import { test, expect, seedAtelier } from './fixtures';
import { fakeDaemon, twoProjects } from './daemon';
import { installCursor, Pointer } from './zz-rec';
import { restPoint, shoot } from './zz-frame';

// « What's up ? » 0.91.0, item `missions-asks` (docs/mockups/ledge-openrig-board-asks.md, « What's up ? » clip, validated 2026-12-28).
// Master copy: it runs from apps/desktop/e2e/ (docs/whats-up/README.md, « Recording »):
//   V=0.91.0 ID=missions-asks E2E=apps/desktop/e2e
//   cp apps/site/capture/zz-rec.ts $E2E/zz-rec.ts; cp docs/whats-up/frame.ts $E2E/zz-frame.ts
//   cp docs/whats-up/$V/$ID.spec.ts $E2E/zz-whats-up-$ID.spec.ts
//   ZZ_OUT=$PWD/docs/whats-up/$V/ pnpm --filter desktop exec playwright test e2e/zz-whats-up-$ID.spec.ts --workers=1
//   rm -f $E2E/zz-rec.ts $E2E/zz-frame.ts $E2E/zz-whats-up-$ID.spec.ts
test.use({ timezoneId: 'Europe/Paris', viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, reducedMotion: 'no-preference' });
test.setTimeout(420_000);

/** The case of 28 Dec with made-up names: seven requests of the lead of « hold-sources-distantes », written by hand but the 4th. */
const LEAD = { seat: 'pilot-lead@hold-app', rig: 'hold-app', role: 'lead' };
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const PUSHES = ['docs/maquette-ftps-port', 'feat/remote-tls', 'fix/repo-name-hold', '', 'feat/remote-wiring', 'feat/remote-ftp', 'feat/remote-unsent'];
const ASKS: HumanAsk[] = PUSHES.map((branch, i) => {
  const id = `qitem-20261228-hold-${i + 1}`, at = ago(70 - i * 8);
  const base = { id, kind: 'decision', alert: false, priority: 'routine', from: LEAD, bodyTruncated: false, detail: null, createdAt: at, updatedAt: at } as const;
  // The 4th is OpenRig's own permission, with its exact command.
  if (!branch) return { ...base, summary: 'Permission : pilot-lead demande à lancer git fetch', evidenceRef: null,
    body: 'pilot-lead\'s Claude Code is waiting.\n\n- **Tool:** Bash\n- **The exact action:**\n\n```\ngit fetch origin\n```\n\nShown as Claude Code gave it. OpenRig changes nothing in the request.',
    questions: [{ id: 'permission', question: 'Autoriser pilot-lead à lancer git fetch ?', options: [{ id: 'allow', label: 'Allow once', recommended: false }, { id: 'deny', label: 'Deny', recommended: false }], answer: null }] } as unknown as HumanAsk;
  return { ...base, summary: `Pousser ${branch} et ouvrir sa PR`, evidenceRef: i === 1 ? 'qitem-20261228-hold-revue' : null,
    body: `Demande d’accord : pousser la branche ${branch} sur kl-ledge/hold et ouvrir sa PR vers main.\n\nVérifié : revue de review-qa acceptée.`,
    questions: [{ id: 'permission', question: `Pousser ${branch} et ouvrir sa PR vers main ?`, options: [{ id: 'oui', label: 'Oui, autorisé', recommended: false }, { id: 'non', label: 'Non', recommended: false }], answer: null }] } as unknown as HumanAsk;
});
const CARD: BoardCard = { id: 'mission:hold-sources-distantes', column: 'mine', kind: 'permission', since: ASKS[0]!.createdAt, title: 'hold-sources-distantes', mission: 'hold-sources-distantes',
  asks: ASKS.map(a => a.id), updates: 0, holder: { seat: LEAD.seat }, lead: LEAD.seat };
const QUIET: BoardCard[] = [
  { id: 'q-1', column: 'running', kind: 'working', since: ago(12), title: 'Migration des index', asks: [], updates: 0, holder: { seat: 'dev-back@hold-app', activity: 'running' } },
  { id: 'q-2', column: 'delivered', kind: 'delivered', since: ago(40), title: 'Correction du nom du dépôt', asks: [], updates: 0, holder: { seat: 'dev-front@hold-app' } }
];
const BOARD = { openrig: 'ok' as const, gate: { state: 'ready' as const, isDefault: true, appAnswers: true, lastEventAt: ago(0) }, missions: [{ id: 'hold-sources-distantes', title: 'hold-sources-distantes' }], cards: [CARD, ...QUIET] };
const DAEMON = { version: '0.91.0', install: 'npm' as const, systemd: true, openrig: true, openrigAsks: true, openrigBoard: true, openrigTasks: true, openrigRig: true, ping: true };
const STATE = { installed: true, version: '0.8.4', daemon: { state: 'running', pid: 1, port: 7433 }, kernel: { state: 'ready' }, at: new Date().toISOString(), rigs: [] };

test('what\'s up: missions-asks', async ({ page }) => {
  await seedAtelier(page);
  await page.addInitScript(() => { try { localStorage.setItem('desktop.lang', 'fr'); localStorage.setItem('desktop.theme', 'dark'); } catch { /* ignore */ } });
  await installCursor(page, { x: 900, y: 450 });
  const daemon = await fakeDaemon(page, [], {
    projects: twoProjects, openrig: STATE as never, machines: [{ id: 'local', label: 'Laptop' }], daemon: DAEMON,
    asks: { channel: { state: 'ready', person: { address: 'ledge@external', name: 'ledge' }, slack: false }, asks: ASKS },
    board: { board: BOARD, details: {} }
  });
  await page.goto('/');
  await expect(page.locator('.ide')).toBeVisible({ timeout: 45_000 });
  await page.getByRole('navigation', { name: 'Barre d’activité' }).getByRole('button', { name: 'Rigs OpenRig' }).click();
  await page.getByRole('navigation', { name: 'Sections d’OpenRig' }).getByRole('button', { name: /^Missions/ }).click();
  const card = page.locator('.orb .kc').filter({ hasText: 'hold-sources-distantes' });
  await expect(card.locator('.kc-count')).toHaveText('1 sur 7');
  await page.evaluate(() => document.fonts.ready);
  const rest = await restPoint(page, card);
  const p = new Pointer(page, rest.x, rest.y);
  await p.park();
  await page.waitForTimeout(300);

  const shot = await shoot(page, 'missions-asks', card, { crf: 22 });
  const pause = (ms: number) => page.waitForTimeout(ms);
  const panel = page.getByRole('complementary', { name: 'Carte : hold-sources-distantes' });

  // 1. The board: the card says how many requests wait on the mission.
  await shot.caption('Plusieurs demandes sur une mission : la carte dit combien.');
  shot.poster();
  const count = (await card.locator('.kc-count').boundingBox())!;
  await p.to(count.x + count.width / 2, count.y + count.height + 14, 600);
  await pause(1300);

  // 2. Its panel: the oldest request, with the agent's own choices.
  await p.click(card.locator('.kc-hit'), 900);
  const nav = panel.locator('.orb-nav');
  await expect(nav).toContainText('Demande 1 sur 7 · la plus ancienne');
  const need = panel.locator('.orb-need');
  await shot.look([nav, need.locator('.orb-do')], 600);
  await shot.caption('Une autorisation écrite par l’agent se règle ici, avec ses propres réponses.');
  await pause(1900);

  // 3. Answered: the next one comes, and the card follows.
  await p.click(panel.getByRole('button', { name: 'Oui, autorisé' }), 600);
  await expect.poll(() => daemon.received.filter(m => m.type === 'openrig.answer').length).toBe(1);
  await expect(panel.locator('.orb-after')).toHaveText('Réponse envoyée à pilot-lead. Voici la suivante.');
  await expect(card.locator('.kc-count')).toHaveText('1 sur 6');
  // The panel's line, then the card's count: the frame cannot hold the card and the panel's line at once.
  await shot.look([panel.locator('.orb-after'), nav], 700);
  await shot.caption('Répondu : la suivante arrive, la carte suit.');
  await pause(1000);
  await shot.look(card, 600);
  await pause(1100);

  // 4. Through the others, and each one's own number.
  const next = panel.getByRole('button', { name: 'Demande suivante' });
  await shot.look([nav, need], 600);
  await shot.caption('Passe de l’une à l’autre, et retrouve le numéro de chacune.');
  await p.click(next, 600);
  await pause(300);
  await p.click(next, 500);
  await expect(nav).toContainText('Demande 3 sur 6');
  // The 3rd left is OpenRig's own, with its command: its « Détails » are folded, and hold its number.
  await p.click(need.getByRole('button', { name: 'Détails' }), 500);
  const refs = need.locator('.orb-refs');
  // The panel's asks scroll on their own: bring the number up before the frame goes to it.
  await refs.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'smooth' }));
  await pause(300);
  await shot.look(refs, 700);
  const number = (await refs.locator('code').first().boundingBox())!;
  await p.to(number.x + number.width / 2, number.y + number.height + 14, 800);
  await pause(1600);
  await shot.stop();
});
