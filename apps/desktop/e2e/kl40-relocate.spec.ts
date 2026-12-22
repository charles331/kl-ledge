// #40 PR 2a (docs/mockups/ledge-remove-chat-d1-d3-d6.html, ledge-remove-chat-p2.html): what the chat and « À toi » did, in its new
// place, on the real app with real clicks, French and English, dark and light. Captures in e2e/.results/kl40/ (or SHOTS=<dir>).
import type { Page } from '@playwright/test';
import type { BoardCard, HumanAsk, HumanChannel, OpenRigState, Session, Task } from '@ledge/protocol';
import { test, expect, seedAtelier } from './fixtures';
import { fakeDaemon, session } from './daemon';

test.use({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
test.beforeEach(async ({ page }) => { await seedAtelier(page); });

const OUT = process.env.SHOTS ?? 'e2e/.results/kl40';
const NOW = new Date(Date.now() - 4 * 60_000).toISOString();
const from = (role: string) => ({ seat: `${role.replace('.', '-')}@ledge-dev`, rig: 'ledge-dev', role });
const base = { alert: false, priority: 'routine' as const, bodyTruncated: false, detail: null, evidenceRef: null, createdAt: NOW, updatedAt: NOW };
const ASKS: HumanAsk[] = [
  { ...base, id: 'qitem-merge', kind: 'decision', priority: 'urgent', from: from('pilot.lead'), summary: 'Fusionner #36 avant #37 ?', body: '#36 change l’ordre des sessions ; #37 en dépend. review-qa a accepté les deux.',
    evidenceRef: 'state/pr/k46-merge-review.md', questions: [{ id: 'q', question: 'Fusionner #36 avant #37 ?', options: [{ id: 'merge', label: 'Fusionner #36', recommended: true }, { id: 'wait', label: 'Attendre', recommended: false }], answer: null }] },
  { ...base, id: 'qitem-parked', kind: 'parked', from: from('dev.back'), summary: 'Le daemon peut-il garder les tâches closes 7 jours ?', body: '', questions: [] },
  { ...base, id: 'qitem-news', kind: 'update', from: { seat: 'max@ledge-dev', rig: 'ledge-dev', role: null }, summary: 'L’équipe du lot 14 est en place.', body: '', questions: [] }
] as HumanAsk[];
// #194: OpenRig's requests are answered in the OpenRig window › Missions, in a card's drawer. One card carries the merge question
// (openrig-board.spec.ts has the full board); OpenRig runs, and the daemon has the board.
const CARDS: BoardCard[] = [{ id: 'k36', column: 'mine', kind: 'question', since: NOW, title: 'Ordre de fusion #36 / #37', asks: ['qitem-merge'], updates: 0,
  holder: { seat: 'pilot-lead@ledge-dev' }, waitsOn: { kind: 'question', text: 'Fusionner #36 avant #37 ?', qitemId: 'qitem-merge' } }];
const BOARD = { board: { openrig: 'ok' as const, gate: { state: 'ready' as const, isDefault: true, appAnswers: true, lastEventAt: NOW },
  coordinator: { seat: 'coord-agent@ledge', state: 'ready' as const, activity: 'idle' as const, handling: 0 }, missions: [], cards: CARDS } };
const RUNNING: OpenRigState = { installed: true, version: '0.8.1', daemon: { state: 'running', pid: 1, port: 7433 }, kernel: { state: 'ready' }, at: NOW, rigs: [] };
const READY: HumanChannel = { state: 'ready', person: { address: 'ledge@external', name: 'Ledge' }, slack: false };
const ctx = (used: number) => ({ used, window: 200_000, at: NOW });
const SESSIONS: Session[] = [
  session('otto', { name: 'Otto', cwd: '/w/ledge', project: 'ledge', state: 'idle' }),
  session('nova', { name: 'Nova', cwd: '/w/ledge', project: 'ledge', tool: 'codex', state: 'idle', context: ctx(182_000), handover: { state: 'failed', at: NOW, reason: 'Codex hors ligne' } } as Partial<Session>)
];
const task = (id: string, o: Partial<Task>): Task => ({ id, title: `Task ${id}`, giver: 'nova', giverName: 'Nova', owner: 'ledge', ownerName: 'Ledge', state: 'open', at: NOW, updatedAt: NOW, log: [{ at: NOW, by: 'Nova', what: 'demande' }], ...o });
const TASKS: Task[] = [
  task('t-12', { title: 'Écrire le test du refus', giver: 'ledge', giverName: 'Ledge', owner: 'pim', ownerName: 'Pim', state: 'done' }),
  task('t-13', { title: 'Choisir le dossier des captures', text: 'captures/ ou docs/shots/ ? Les deux existent.' }),
  task('r-4', { title: 'Le test de l’île échoue sous charge', giver: 'otto', giverName: 'Otto', report: { kind: 'bug', title: 'Le test de l’île échoue sous charge', detail: 'island.spec : le relâché du glisser arrive après Échap quand le CPU est chargé.' } } as Partial<Task>)
];

/** `board`: OpenRig runs and the daemon has the Missions board; `asks` is the live list the daemon answers (a test may change it). */
async function open(page: Page, theme: 'dark' | 'light', lang: 'fr' | 'en', o: { board?: boolean; asks?: HumanAsk[] } = {}) {
  await page.addInitScript(([t, l]) => { try { localStorage.setItem('desktop.lang', l!); localStorage.setItem('desktop.theme', t!); } catch { /* ignore */ } }, [theme, lang]);
  const daemon = await fakeDaemon(page, SESSIONS, o.board
    ? { daemon: { version: '0.81.0', install: 'npm', systemd: true, openrig: true, openrigAsks: true, openrigBoard: true }, openrig: RUNNING, board: BOARD, asks: { channel: READY, asks: o.asks ?? ASKS }, tasks: TASKS }
    : { daemon: { version: '0.68.0', install: 'npm', systemd: true, openrigAsks: true }, asks: { channel: READY, asks: o.asks ?? ASKS }, tasks: TASKS });
  await page.goto('/');
  await expect(page.locator('.ide')).toBeVisible({ timeout: 30_000 });
  await page.evaluate(() => document.fonts.ready);
  return daemon;
}
const bar = (page: Page) => page.getByRole('navigation', { name: /activité|Activity/ });

for (const lang of ['fr', 'en'] as const) for (const theme of ['dark', 'light'] as const) {
  const fr = lang === 'fr';
  test.describe(`${theme}, ${lang}`, () => {
    // #194 removed the Rigs view's « Demandes » block (and its fold/unfold): an ask is now answered in its card's drawer, on the
    // Missions board. What D1 still guards: the badge, Ledge's desk opening the sidebar on them, an answer that goes and leaves.
    test('D1: the requests badge; Ledge\'s desk opens the OpenRig menu; an answer from a card\'s drawer goes and leaves', async ({ page }) => {
      const asks = [...ASKS];
      const daemon = await open(page, theme, lang, { board: true, asks });
      const rigsIcon = bar(page).getByRole('button', { name: 'Rigs OpenRig', exact: true }).or(bar(page).getByRole('button', { name: 'OpenRig rigs', exact: true }));
      await expect(rigsIcon.locator('.ide-badge.amber')).toHaveText('2');
      // Ledge's desk, in the Atelier tab: their number; a click opens the sidebar's OpenRig menu.
      const desk = page.locator('.ledge-desk');
      await expect(desk).toContainText(fr ? '2 demandes' : '2 requests');
      await desk.screenshot({ path: `${OUT}/desk-${theme}-${lang}.png` });
      await desk.click();
      const menu = page.getByRole('navigation', { name: fr ? 'Sections d’OpenRig' : 'OpenRig sections' });
      await expect(menu).toBeVisible();
      await menu.getByRole('button', { name: /^Missions/ }).click();
      const card = page.locator('.orb .kc').filter({ hasText: 'Ordre de fusion #36 / #37' });
      await card.click();
      const drawer = page.locator('.orb-drawer');
      await expect(drawer.locator('.orb-ask')).toHaveCount(1);
      await page.locator('.ide-orp-main').screenshot({ path: `${OUT}/missions-drawer-${theme}-${lang}.png` });
      await drawer.getByRole('button', { name: /Fusionner #36/ }).click();
      await expect(drawer).toContainText(fr ? 'Envoyé à' : 'Sent to');
      await expect.poll(() => daemon.received.some(m => m.type === 'openrig.answer' && m.qitemId === 'qitem-merge')).toBe(true);
      // OpenRig closes the answered row: the next list has it no more, and the badge counts one.
      asks.splice(asks.findIndex(a => a.id === 'qitem-merge'), 1);
      daemon.push({ type: 'openrig.asksChanged', channel: READY, asks });
      await expect(rigsIcon.locator('.ide-badge.amber')).toHaveText('1');
    });

    test('D3, D5, D7: the Tasks view by Ctrl+/, its badge, a decision and a report; / does nothing', async ({ page }) => {
      await open(page, theme, lang);
      const icon = bar(page).getByRole('button', { name: fr ? 'Tâches (Ctrl+/)' : 'Tasks (Ctrl+/)' });
      await expect(icon.locator('.ide-badge.amber')).toHaveText('2');
      await page.keyboard.press('/');
      await expect(page.getByRole('complementary', { name: fr ? 'Tâches' : 'Tasks' })).toHaveCount(0);
      await page.keyboard.press('Control+/');
      const view = page.getByRole('complementary', { name: fr ? 'Tâches' : 'Tasks' });
      await expect(view).toBeVisible();
      await expect(view.locator('[data-task="r-4"]')).toContainText(fr ? 'signalement' : 'report');
      await page.screenshot({ path: `${OUT}/tasks-${theme}-${lang}.png` });
      await view.locator('[data-task="r-4"]').click();
      await expect(view.getByRole('button', { name: fr ? 'Créer l’issue' : 'Create the issue' })).toBeVisible();
      await view.screenshot({ path: `${OUT}/tasks-report-${theme}-${lang}.png` });
      await page.keyboard.press('Escape');
      await view.locator('[data-task="t-13"]').click();
      await expect(view.getByRole('button', { name: fr ? 'Répondre' : 'Answer' })).toBeVisible();
      await expect(view).toContainText(fr ? 'Nova attend votre décision' : 'Nova');
      await view.screenshot({ path: `${OUT}/tasks-decision-${theme}-${lang}.png` });
      // Ctrl+/ again: back to the view shown before.
      await page.keyboard.press('Control+/');
      await expect(view).toHaveCount(0);
    });

    test('D10: a failed handover on the tree row and the session page, « Réessayer »', async ({ page }) => {
      await open(page, theme, lang);
      const row = page.locator('.st-row').filter({ has: page.getByRole('button', { name: /^Nova/ }) });
      await expect(row.locator('.st-ctx.failed')).toHaveAttribute('aria-label', fr ? 'relève échouée' : 'relief failed');
      await expect(row.locator('.st-ctx.failed')).toHaveText('');
      await expect(row.getByRole('button', { name: /^Nova/ })).toContainText('Nova');
      await row.getByRole('button', { name: /^Nova/ }).click();
      const strip = page.locator('.relief-failed');
      await expect(strip).toContainText(fr ? 'Relève de Nova échouée : Codex hors ligne' : 'Handover of Nova failed: Codex hors ligne');
      await expect(strip.getByRole('button', { name: fr ? 'Réessayer' : 'Retry' })).toBeVisible();
      await page.screenshot({ path: `${OUT}/handover-failed-${theme}-${lang}.png` });
    });
  });
}
