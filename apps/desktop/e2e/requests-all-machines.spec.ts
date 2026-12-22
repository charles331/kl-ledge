// Every machine's requests reach the person (docs/mockups/ledge-requests-all-machines.html, then #194's
// docs/mockups/ledge-openrig-new-request.html): the laptop's OpenRig is stopped, legion's runs and asks. The activity bar's badge counts
// every machine's requests, OpenRig › Machines shows each machine's count, and an answer from legion's Missions board goes to legion.
// #194 removed the Rigs view's « Demandes » block and its channel banner, so the banner checks this file had are gone with them.
// Real clicks on the real app; zoomed captures in e2e/.results/requests-all-machines/ (or SHOTS=<dir>).
import type { Page } from '@playwright/test';
import type { BoardCard, HumanAsk, HumanChannel, OpenRigState, RigSeat, Session } from '@ledge/protocol';
import { test, expect, seedAtelier } from './fixtures';
import { fakeDaemon, fakeRemote, session } from './daemon';
import { ideReady } from './ide';

test.use({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', deviceScaleFactor: 2 });
test.beforeEach(async ({ page }) => { await seedAtelier(page); });

const OUT = process.env.SHOTS ?? 'e2e/.results/requests-all-machines';
const NOW = new Date(Date.now() - 3 * 60_000).toISOString();
const EARLIER = new Date(Date.now() - 12 * 60_000).toISOString();
const MACHINES = [{ id: 'local', label: 'Laptop' }, { id: 'legion', label: 'Legion', ssh: 'legion' }];
const DAEMON = { version: '0.81.0', install: 'npm' as const, systemd: true, openrig: true, openrigAsks: true, openrigBoard: true };

const seat = (logicalId: string, rig: string): RigSeat => ({ logicalId, session: `${logicalId.replace('.', '-')}@${rig}`, runtime: 'claude-code', model: null, sessionStatus: 'running', lifecycleState: 'running', activity: 'idle', stopped: false, work: 0, attention: false });
const rig = (id: string, name: string, nodes: RigSeat[]) => ({ id, name, status: 'running', lifecycleState: 'running', seats: nodes.length, running: nodes.length, attention: 0, uptime: '3d', snapshot: null, nodes });
const LEGION_RIG: OpenRigState = {
  installed: true, version: '0.7.27', daemon: { state: 'running', pid: 1, port: 7433 }, kernel: { state: 'ready' }, at: NOW,
  rigs: [rig('d', 'ledge-dev', [seat('pilot.lead', 'ledge-dev'), seat('design.ux', 'ledge-dev')]), rig('k', 'kernel', [seat('operator.agent', 'kernel')])]
};
/** The laptop's OpenRig died without a clean stop: `stale`, which Ledge now reads as stopped. */
const LAPTOP_RIG: OpenRigState = { installed: true, version: '0.7.10', daemon: { state: 'stale', message: 'Daemon not running.' }, kernel: { state: 'stopped' }, rigs: [], at: NOW };

const READY: HumanChannel = { state: 'ready', person: { address: 'ledge@external', name: 'Ledge' }, slack: false };
const STOPPED: HumanChannel = { state: 'openrig_stopped', person: null, slack: false };
const base = { alert: false, bodyTruncated: false, detail: null, evidenceRef: null };
const ASKS: HumanAsk[] = [
  { ...base, id: 'qitem-merge', kind: 'decision', priority: 'urgent', createdAt: NOW, updatedAt: NOW, from: { seat: 'pilot-lead@ledge-dev', rig: 'ledge-dev', role: 'pilot.lead' },
    summary: 'Fusionner la PR #142 maintenant ?', body: 'La CI est verte, Lu et Max ont relu. Rex propose d’attendre la maquette du tiroir.',
    questions: [{ id: 'q', question: 'Fusionner la PR #142 maintenant ?', options: [{ id: 'merge', label: 'Fusionner', recommended: true }, { id: 'wait', label: 'Attendre', recommended: false }], answer: null }] },
  { ...base, id: 'qitem-badge', kind: 'decision', priority: 'routine', createdAt: EARLIER, updatedAt: EARLIER, from: { seat: 'design-ux@ledge-dev', rig: 'ledge-dev', role: 'design.ux' },
    summary: 'Le badge du tiroir : à gauche ou à droite du titre ?', body: '', questions: [] }
];
/** Legion's board: the merge question on one card of « À toi » (openrig-board.spec.ts has the full board). */
const CARDS: BoardCard[] = [{ id: 'k142', column: 'mine', kind: 'question', since: NOW, title: 'PR #142 du tiroir', asks: ['qitem-merge'], updates: 0,
  holder: { seat: 'pilot-lead@ledge-dev' }, waitsOn: { kind: 'question', text: 'Fusionner la PR #142 maintenant ?', qitemId: 'qitem-merge' } }];
const BOARD = { board: { openrig: 'ok' as const, gate: { state: 'ready' as const, isDefault: true, appAnswers: true, lastEventAt: NOW },
  coordinator: { seat: 'coord-agent@ledge', state: 'ready' as const, activity: 'idle' as const, handling: 0 }, missions: [], cards: CARDS } };
const SESSIONS: Session[] = [session('otto', { name: 'Otto', cwd: '/w/ledge', state: 'idle' })];

async function boot(page: Page, lang: 'fr' | 'en') {
  await page.addInitScript(l => { try { localStorage.setItem('desktop.lang', l); localStorage.setItem('desktop.theme', 'dark'); } catch { /* ignore */ } }, lang);
  await fakeDaemon(page, SESSIONS, { machines: MACHINES, daemon: DAEMON, openrig: LAPTOP_RIG, asks: { channel: STOPPED, asks: [] } });
  const legion = await fakeRemote(page, 'legion', [], { daemon: DAEMON, openrig: LEGION_RIG, asks: { channel: READY, asks: ASKS }, board: BOARD });
  await page.goto('/');
  await ideReady(page);
  await page.evaluate(() => document.fonts.ready);
  return legion;
}
const bar = (page: Page) => page.getByRole('navigation', { name: /activité|Activity/ });

for (const lang of ['fr', 'en'] as const) {
  const fr = lang === 'fr';
  test(`legion's requests reach the person: the badge, Machines' counts, an answer from legion's board (${lang})`, async ({ page }) => {
    const legion = await boot(page, lang);
    // Both machines' requests count: legion's two, the laptop has none.
    const rigsIcon = bar(page).getByRole('button', { name: 'Rigs OpenRig', exact: true }).or(bar(page).getByRole('button', { name: 'OpenRig rigs', exact: true }));
    await expect(rigsIcon.locator('.ide-badge.amber')).toHaveText('2');
    await rigsIcon.click();
    const menu = page.getByRole('navigation', { name: fr ? 'Sections d’OpenRig' : 'OpenRig sections' });
    await menu.getByRole('button', { name: /^Machines/ }).click();

    // Machines: legion's row counts its two requests; the laptop's has no count.
    const row = (label: string) => page.locator('.ide-orp-mach').and(page.getByRole('listitem', { name: label, exact: true }));
    const pill = row('Legion').locator('.ide-orp-pill.ask');
    await expect(pill).toHaveText(fr ? '2 demandes' : '2 requests');
    await expect(pill).toHaveAttribute('title', fr ? '2 demandes en attente de ta réponse' : '2 requests waiting for your answer');
    await expect(row('Laptop').locator('.ide-orp-pill.ask')).toHaveCount(0);
    await page.locator('.ide-orp-machs').screenshot({ path: `${OUT}/machines-${lang}.png` });

    // Legion shown, its Missions board: the card's drawer holds the request, and its answer goes to legion.
    await row('Legion').getByRole('button', { name: fr ? 'Afficher Legion' : 'Show Legion' }).click();
    await menu.getByRole('button', { name: /^Missions/ }).click();
    await page.locator('.orb .kc').filter({ hasText: 'PR #142 du tiroir' }).click();
    const drawer = page.locator('.orb-drawer');
    await expect(drawer.locator('.orb-ask')).toHaveCount(1);
    await drawer.locator('.orb-ask').screenshot({ path: `${OUT}/drawer-ask-${lang}.png` });
    await drawer.getByRole('button', { name: /^Fusionner/ }).click();
    await expect.poll(() => legion.received.some(m => m.type === 'openrig.answer' && m.qitemId === 'qitem-merge')).toBe(true);
  });
}
