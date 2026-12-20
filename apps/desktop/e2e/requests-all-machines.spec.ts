// The Rigs view's « Demandes » with every machine's requests (docs/mockups/ledge-requests-all-machines.html): the laptop's OpenRig is
// stopped, legion's runs and asks. Real clicks on the real app; zoomed captures in e2e/.results/requests-all-machines/ (or SHOTS=<dir>).
import type { Page } from '@playwright/test';
import type { HumanAsk, HumanChannel, OpenRigState, RigSeat, Session } from '@ledge/protocol';
import { test, expect, seedAtelier } from './fixtures';
import { fakeDaemon, fakeRemote, session } from './daemon';
import { ideReady } from './ide';

test.use({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', deviceScaleFactor: 2 });
test.beforeEach(async ({ page }) => { await seedAtelier(page); });

const OUT = process.env.SHOTS ?? 'e2e/.results/requests-all-machines';
const NOW = new Date(Date.now() - 3 * 60_000).toISOString();
const EARLIER = new Date(Date.now() - 12 * 60_000).toISOString();
const MACHINES = [{ id: 'local', label: 'Laptop' }, { id: 'legion', label: 'Legion', ssh: 'legion' }];
const DAEMON = { version: '0.77.0', install: 'npm' as const, systemd: true, openrigAsks: true };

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
const SESSIONS: Session[] = [session('otto', { name: 'Otto', cwd: '/w/ledge', state: 'idle' })];

async function boot(page: Page, lang: 'fr' | 'en') {
  await page.addInitScript(l => { try { localStorage.setItem('desktop.lang', l); localStorage.setItem('desktop.theme', 'dark'); } catch { /* ignore */ } }, lang);
  await fakeDaemon(page, SESSIONS, { machines: MACHINES, daemon: DAEMON, openrig: LAPTOP_RIG, asks: { channel: STOPPED, asks: [] } });
  const legion = await fakeRemote(page, 'legion', [], { daemon: DAEMON, openrig: LEGION_RIG, asks: { channel: READY, asks: ASKS } });
  await page.goto('/');
  await ideReady(page);
  await page.evaluate(() => document.fonts.ready);
  return legion;
}
const bar = (page: Page) => page.getByRole('navigation', { name: /activité|Activity/ });
const view = (page: Page) => page.locator('aside.ide-rigs');
async function show(page: Page, label: string) {
  const header = view(page).locator('.ide-rigs-mach');
  if ((await header.textContent())?.includes(label)) return;
  await header.click();
  await page.getByRole('menuitemradio', { name: new RegExp(label) }).click();
  await expect(header).toContainText(label);
}

for (const lang of ['fr', 'en'] as const) {
  const fr = lang === 'fr';
  test(`legion's requests reach the Rigs view; the banner is the header machine's (${lang})`, async ({ page }) => {
    const legion = await boot(page, lang);
    // Both machines' requests count: legion's two, the laptop has none.
    const rigsIcon = bar(page).getByRole('button', { name: 'Rigs OpenRig', exact: true }).or(bar(page).getByRole('button', { name: 'OpenRig rigs', exact: true }));
    await expect(rigsIcon.locator('.ide-badge.amber')).toHaveText('2');
    await rigsIcon.click();
    const block = page.getByRole('region', { name: fr ? 'Demandes' : 'Requests' });

    // View 1: Legion in the header, its OpenRig runs: no banner; each card says « Legion ».
    await show(page, 'Legion');
    await expect(block.locator('.ide-rigs-req-card')).toHaveCount(2);
    await expect(block.locator('.ask-banner')).toHaveCount(0);
    await expect(block.locator('.ask-mach')).toHaveText(['Legion', 'Legion']);
    await expect(view(page).getByText(fr ? 'Opérations' : 'Operations')).toBeVisible();
    await view(page).screenshot({ path: `${OUT}/1-legion-${lang}.png` });

    // View 2: the laptop in the header: its banner names it; legion's requests stay.
    await show(page, 'Laptop');
    await expect(block.locator('[data-channel="openrig_stopped"]')).toHaveText(fr
      ? 'OpenRig est arrêté sur Laptop : ses rigs ne peuvent pas vous écrire.Les demandes de vos autres machines arrivent toujours ici.'
      : 'OpenRig is stopped on Laptop: its rigs cannot write to you.Requests from your other machines still arrive here.');
    await expect(block.locator('.ask-mach')).toHaveText(['Legion', 'Legion']);
    await view(page).screenshot({ path: `${OUT}/2-laptop-${lang}.png` });
    await block.locator('.ide-rigs-req-card').first().screenshot({ path: `${OUT}/card-zoom-${lang}.png` });

    // An answer goes to legion, the machine of its card.
    await block.getByRole('button', { name: /^Fusionner/ }).first().click();
    await expect.poll(() => legion.received.some(m => m.type === 'openrig.answer' && m.qitemId === 'qitem-merge')).toBe(true);
  });
}
