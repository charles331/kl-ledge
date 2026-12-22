import type { Page } from '@playwright/test';
import { test, expect, seedAtelier } from './fixtures';
import type { OpenRigState } from '@ledge/protocol';
import { fakeDaemon, session } from './daemon';
import { COORDINATOR_STATE, HALF_STATE, KERNEL_QUEUE, KERNEL_STATE } from './openrig-fixtures';

test.beforeEach(async ({ page }) => {
  await seedAtelier(page);
});

const seat = (logicalId: string, activity: string, work = 0, runtime = 'claude-code', model: string | null = null) => ({ logicalId, session: `${logicalId.replace('.', '-')}@starter`, runtime, model, sessionStatus: 'running', lifecycleState: 'running', activity, stopped: false, work });
const STATE: OpenRigState = {
  installed: true, version: '0.6.14', daemon: { state: 'running', pid: 255259, port: 7433 }, kernel: { state: 'ready' }, at: new Date().toISOString(),
  rigs: [
    { id: '1', name: 'starter', status: 'running', lifecycleState: 'running', seats: 2, running: 2, attention: 1, uptime: '2h 12m', snapshot: '5m ago', nodes: [seat('dev.build', 'running', 2, 'claude-code', 'opus'), seat('dev.review', 'idle', 1, 'codex', 'gpt-6-astra')] },
    { id: '2', name: 'workshop', status: 'partial', lifecycleState: 'starting', seats: 4, running: 2, attention: 0, uptime: '20s', snapshot: null, nodes: [] },
    { id: '3', name: 'openrig-build', status: 'stopped', lifecycleState: 'recoverable', seats: 3, running: 0, attention: 0, uptime: null, snapshot: '1d ago', nodes: [] },
    { id: 'k', name: 'kernel', status: 'running', lifecycleState: 'running', seats: 4, running: 4, attention: 0, uptime: '3d', snapshot: null, nodes: [seat('operator.agent', 'idle')] }
  ]
};

const SPECS = [
  { name: 'starter', source: 'builtin', path: '/o/starter/rig.yaml', summary: 'A builder and a reviewer', edges: 1, pods: [{ id: 'dev', label: 'Project', members: [{ id: 'build', runtime: 'claude-code', agent: 'implementer' }, { id: 'review', runtime: 'codex', model: 'gpt-6-astra', agent: 'qa' }] }] },
  { name: 'factory', source: 'builtin', path: '/o/factory/rig.yaml', edges: 6, pods: [{ id: 'orch', members: [{ id: 'lead', runtime: 'claude-code', agent: 'orchestrator' }] }, { id: 'dev', members: [{ id: 'build', runtime: 'claude-code', agent: 'implementer' }, { id: 'qa', runtime: 'codex', agent: 'qa' }] }] },
  { name: 'ledge-x3', source: 'user', path: '/u/ledge-x3/rig.yaml', edges: 3, pods: [{ id: 'dev', members: [{ id: 'build', runtime: 'claude-code', agent: 'implementer' }] }] }
];

test.use({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });

// The first test of a run pays Vite's first compile of the IDE chunk: on a loaded machine that is past 20 s.
test.setTimeout(60_000);

/** The sidebar's OpenRig menu (#194: the OpenRig window's former rail), opened by the activity bar's Rigs button. */
const view = (page: Page) => page.getByRole('complementary', { name: 'OpenRig sur Local' });
const nav = (page: Page) => view(page).getByRole('navigation', { name: 'Sections d’OpenRig' });
/** The OpenRig window's Rigs section, and one of its rig cards. */
const rigsSection = (page: Page) => page.locator('.ide-orp').getByRole('region', { name: 'Rigs' });
const card = (page: Page, name: string) => rigsSection(page).getByRole('article', { name, exact: true });

/** French, dark, the IDE up, then the sidebar's OpenRig menu (the OpenRig window is the « OpenRig · Local » tab, lot 7, #194). */
async function boot(page: Page) {
  await page.addInitScript(() => { try { localStorage.setItem('desktop.lang', 'fr'); localStorage.setItem('desktop.theme', 'dark'); } catch { /* ignore */ } });
  const daemon = await fakeDaemon(page, [session('otto')], { openrig: STATE, rigSpecs: SPECS });
  await page.goto('/');
  await expect(page.locator('.ide')).toBeVisible({ timeout: 45_000 });
  await page.getByRole('navigation', { name: 'Barre d’activité' }).getByRole('button', { name: 'Rigs OpenRig' }).click();
  await expect(view(page)).toBeVisible();
  return daemon;
}

test('the OpenRig window: daemon, kernel, rigs; a stop asks first and runs the command shown', async ({ page }, info) => {
  const daemon = await boot(page);
  // The menu: the daemon's state and power; its « Vue d’ensemble » opens « OpenRig · Local » there.
  await expect(view(page).getByRole('button', { name: 'Arrêter le daemon' })).toBeVisible();
  await nav(page).getByRole('button', { name: /^Vue d’ensemble/ }).click();
  const overview = page.getByRole('region', { name: 'OpenRig sur Local' });
  await expect(overview).toContainText(/Daemon\s*en marche/);
  await expect(overview).toContainText(/Kernel\s*1 siège/);
  await page.screenshot({ path: info.outputPath('openrig-page.png') });
  // The Rigs section: the kernel, the rigs with starter's roles.
  await nav(page).getByRole('button', { name: /^Rigs/ }).click();
  await expect(card(page, 'kernel')).toBeVisible();
  await expect(card(page, 'starter')).toContainText('build');
  // Stop asks under the card, with the command, and runs it.
  await card(page, 'starter').getByRole('button', { name: 'Arrêter starter' }).click();
  const confirm = card(page, 'starter').getByRole('group', { name: /starter/ });
  await expect(confirm).toContainText('rig down starter --snapshot');
  await page.screenshot({ path: info.outputPath('openrig-confirm.png') });
  await confirm.getByRole('button', { name: 'Confirmer l’arrêt' }).click();
  await expect.poll(() => daemon.received.filter(m => m.type === 'openrig.act')).toEqual([expect.objectContaining({ action: { kind: 'rig.stop', rig: 'starter', snapshot: true } })]);
});

test('launching a rig: 3 builders and 3 reviewers, then launched', async ({ page }, info) => {
  const daemon = await boot(page);
  await view(page).getByRole('button', { name: 'Lancer un rig…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Lancer un rig' });
  await expect(dialog).toBeVisible();
  // starter is running, so its card only points at its Rig view: the launch starts from factory.
  await expect(dialog.getByRole('button', { name: /^starter/ })).toContainText('Déjà en marche');
  await dialog.getByRole('button', { name: /^factory/ }).click();
  await dialog.getByLabel('Dossier').fill('~/Workspace/ledge');
  await dialog.getByLabel('Nom', { exact: true }).fill('ledge-scale');
  for (const role of ['dev.build', 'dev.qa']) for (let i = 0; i < 2; i++) await dialog.getByRole('button', { name: `Un siège de plus pour ${role}` }).click();
  // No check step (docs/mockups/ledge-ide-rigs.html, rigLaunchModal()): the modal shows the command, « Lancer » goes straight
  // to the rig's view.
  await expect(dialog.locator('.ide-rl-cmd')).toContainText('ledge-scale');
  await page.screenshot({ path: info.outputPath('openrig-launch.png'), fullPage: true });
  await dialog.getByRole('button', { name: /^Lancer/ }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.dv-tab').filter({ hasText: 'Rig · ledge-scale' })).toBeVisible();
  await expect.poll(() => daemon.received.filter(m => m.type === 'openrig.launch' && !(m.launch as { plan?: boolean }).plan).map(m => m.type === 'openrig.launch' && m.launch)).toEqual([
    { spec: 'factory', cwd: '~/Workspace/ledge', name: 'ledge-scale', seats: { 'dev.build': 3, 'dev.qa': 3 }, delegation: 'pairs' }
  ]);
});

test('a running rig\'s seats: 3 builders and 3 reviewers, added while it runs', async ({ page }, info) => {
  const daemon = await boot(page);
  await nav(page).getByRole('button', { name: /^Rigs/ }).click();
  await card(page, 'starter').getByRole('button', { name: 'starter', exact: true }).click();
  for (const role of ['dev.build', 'dev.review']) for (let i = 0; i < 2; i++) await page.getByRole('button', { name: `Un siège de plus pour ${role}` }).click();
  await expect(page.getByText(/Ajoute build-2, build-3|Ajoute .*build-3/)).toBeVisible();
  await page.screenshot({ path: info.outputPath('openrig-seats.png') });
  await page.getByRole('button', { name: 'Appliquer' }).click();
  await expect.poll(() => daemon.received.filter(m => m.type === 'openrig.seats').map(m => m.type === 'openrig.seats' && { rig: m.rig, seats: m.seats, delegation: m.delegation, hasDelegation: 'delegation' in m })).toEqual([
    // The Rig tab sends no delegation: the daemon links the added seats by pairs (openrig.ts, reseat's default).
    { rig: 'starter', seats: { 'dev.build': 3, 'dev.review': 3 }, delegation: undefined, hasDelegation: false }
  ]);
});

// #163 (docs/mockups/ledge-openrig-gate-board-flow.html §11, « Page OpenRig · Coordination »): the coordinator replaces the kernel from
// the Rigs section. « Plus tard » and back; the switch fails before the receiver is set (the offer shows the step), then after it (the
// coordinator's card alone shows it), each time back to the kernel; then it runs (slowly) and holds.
for (const theme of ['dark', 'light'] as const) {
  test(`the coordinator replaces the kernel from the Rigs section (${theme})`, async ({ page }) => {
    const shots = process.env.LEDGE_COORD_SHOTS;
    const shot = async (name: string, el: import('@playwright/test').Locator) => { if (shots) await el.screenshot({ path: `${shots}/${name}-${theme}.png` }); };
    await page.addInitScript(t => { try { localStorage.setItem('desktop.lang', 'fr'); localStorage.setItem('desktop.theme', t); } catch { /* ignore */ } }, theme);
    let enables = 0;
    const daemon = await fakeDaemon(page, [session('otto')], {
      openrig: KERNEL_STATE, rigQueues: KERNEL_QUEUE, daemon: { version: '0.81.0', install: 'npm', systemd: true, openrigRig: true },
      rigAct: a => {
        if (a.kind === 'coordinator.disable') return { done: { ok: true, check: { ok: true } }, state: KERNEL_STATE };
        if (a.kind !== 'coordinator.enable') return { done: { ok: true } };
        enables++;
        if (enables === 1) return { done: { ok: false, error: 'Unknown config key', output: 'rig config set agents.operator_session coord-agent@ledge: Unknown seat coord-agent@ledge', check: { ok: false, failed: 'receiver', step: 1 } } };
        if (enables === 2) return { done: { ok: false, error: 'round_trip', output: 'coord-agent@ledge did not take qitem-20261221100000-ffff0000ffff0000 within 60 s', check: { ok: false, failed: 'round_trip', step: 4 } }, state: COORDINATOR_STATE };
        return { done: { ok: true, check: { ok: true } }, state: COORDINATOR_STATE, delayMs: 2500 };
      }
    });
    await page.goto('/');
    await expect(page.locator('.ide')).toBeVisible({ timeout: 45_000 });
    await page.getByRole('navigation', { name: 'Barre d’activité' }).getByRole('button', { name: 'Rigs OpenRig' }).click();
    await nav(page).getByRole('button', { name: /^Rigs/ }).click();
    const section = page.getByRole('region', { name: 'Rigs' });
    const card = page.getByRole('region', { name: 'Coordination' });
    const coordinator = page.getByRole('article', { name: 'Coordination' });
    await expect(card).toContainText('Le kernel tourne (4 sièges).');
    await expect(card).toContainText('4 lignes ouvertes de Max seront confiées au coordinateur');
    await shot('before', card);

    // « Plus tard » leaves a quiet link that brings the offer back.
    await card.getByRole('button', { name: 'Plus tard' }).click();
    await expect(card).toHaveCount(0);
    await shot('later', section);
    await section.getByRole('button', { name: 'Remplacer par un coordinateur…' }).click();
    await expect(card).toBeVisible();

    // The first switch fails before the receiver is set: the offer shows the step in red, and the way back.
    await card.getByRole('button', { name: 'Remplacer le kernel' }).click();
    await expect(card.getByRole('group', { name: /Remplacer le kernel sur/ })).toContainText('operator.agent');
    await card.getByRole('group').getByRole('button', { name: 'Remplacer le kernel' }).click();
    await expect(card.locator('tr.failed')).toContainText('2 · Le déclarer receveur');
    await expect(card).toContainText('Unknown seat');
    await shot('failed', card);
    await card.getByRole('button', { name: 'Revenir au kernel' }).click();
    await card.getByRole('group').getByRole('button', { name: 'Revenir au kernel' }).click();
    await expect(card.getByRole('button', { name: 'Remplacer le kernel' })).toBeVisible();

    // The second fails at its check, the receiver already set: the coordinator's card alone, with the step and one way back.
    await card.getByRole('button', { name: 'Remplacer le kernel' }).click();
    await card.getByRole('group').getByRole('button', { name: 'Remplacer le kernel' }).click();
    await expect(coordinator.getByRole('alert')).toContainText('4 · Vérifier');
    await expect(card).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Revenir au kernel' })).toHaveCount(1);
    await shot('failed-coordinator', coordinator);
    await coordinator.getByRole('button', { name: 'Revenir au kernel' }).click();
    await expect(page.getByRole('group', { name: /Revenir au kernel sur/ })).toHaveCount(1);
    await coordinator.getByRole('group').getByRole('button', { name: 'Revenir au kernel' }).click();
    await expect(card.getByRole('button', { name: 'Remplacer le kernel' })).toBeVisible();

    // The third runs, then holds: Claude Code and Opus by default.
    await card.getByRole('button', { name: 'Remplacer le kernel' }).click();
    await card.getByRole('group').getByRole('button', { name: 'Remplacer le kernel' }).click();
    await expect(card).toContainText('Remplacement en cours…');
    await shot('switching', card);
    await expect(coordinator).toContainText('coord-agent@ledge');
    await expect(card).toHaveCount(0);
    await shot('done', coordinator);
    await shot('done-section', section);
    const enable = { kind: 'coordinator.enable', runtime: 'claude-code', model: 'claude-opus-5-5' };
    expect(daemon.received.filter(m => m.type === 'openrig.act').map(m => m.type === 'openrig.act' && m.action)).toEqual([enable, { kind: 'coordinator.disable' }, enable, { kind: 'coordinator.disable' }, enable]);
  });

  // A half switch read from OpenRig's state alone (a fresh page, no action in memory): the kernel keeps its card, the coordinator's
  // says so and offers the way back.
  test(`a half switch shows the kernel beside the coordinator (${theme})`, async ({ page }) => {
    const shots = process.env.LEDGE_COORD_SHOTS;
    await page.addInitScript(t => { try { localStorage.setItem('desktop.lang', 'fr'); localStorage.setItem('desktop.theme', t); } catch { /* ignore */ } }, theme);
    const daemon = await fakeDaemon(page, [session('otto')], {
      openrig: HALF_STATE, rigQueues: KERNEL_QUEUE, daemon: { version: '0.81.0', install: 'npm', systemd: true, openrigRig: true },
      rigAct: a => (a.kind === 'coordinator.disable' ? { done: { ok: true, check: { ok: true } }, state: KERNEL_STATE } : { done: { ok: true } })
    });
    await page.goto('/');
    await expect(page.locator('.ide')).toBeVisible({ timeout: 45_000 });
    await page.getByRole('navigation', { name: 'Barre d’activité' }).getByRole('button', { name: 'Rigs OpenRig' }).click();
    await nav(page).getByRole('button', { name: /^Rigs/ }).click();
    const section = page.getByRole('region', { name: 'Rigs' });
    const coordinator = page.getByRole('article', { name: 'Coordination' });
    await expect(section.getByRole('article', { name: 'kernel' })).toBeVisible();
    await expect(coordinator.getByRole('status')).toContainText('Bascule incomplète');
    if (shots) { await coordinator.screenshot({ path: `${shots}/incomplete-${theme}.png` }); await section.screenshot({ path: `${shots}/incomplete-section-${theme}.png` }); }
    await coordinator.getByRole('button', { name: 'Revenir au kernel' }).click();
    await expect(coordinator.getByRole('group')).toContainText('Ses lignes ouvertes reviennent à Max.');
    await coordinator.getByRole('group').getByRole('button', { name: 'Revenir au kernel' }).click();
    await expect(page.getByRole('region', { name: 'Coordination' })).toBeVisible();
    expect(daemon.received.filter(m => m.type === 'openrig.act').map(m => m.type === 'openrig.act' && m.action)).toEqual([{ kind: 'coordinator.disable' }]);
  });
}
