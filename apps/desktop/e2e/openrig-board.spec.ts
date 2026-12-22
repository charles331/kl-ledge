import type { Locator, Page } from '@playwright/test';
import type { OpenRigState } from '@ledge/protocol';
import { test, expect, seedAtelier } from './fixtures';
import { fakeDaemon, session, twoProjects } from './daemon';
import { BOARD, BOARD_ASKS, BOARD_DETAILS, ARCHIVE_CARDS, ARCHIVE_DETAILS, ARCHIVE_MISSIONS } from './openrig-fixtures';

// #162: the OpenRig page's Missions section (docs/mockups/ledge-openrig-gate-board-flow.html §1-8, ledge-openrig-gate-missions.html §2)
// against the fake daemon: the board, a card's drawer, the reply modes, the unblock gestures, the new request and the gate card.
// `SHOTS=<dir>` writes zoomed captures there (light and dark).
test.use({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce', deviceScaleFactor: 2 });

const state = {
  installed: true, version: '0.8.1', daemon: { state: 'running' as const, pid: 1, port: 7433 }, kernel: { state: 'ready' as const }, at: new Date().toISOString(), rigs: []
} as unknown as OpenRigState;
const DAEMON = { version: '0.81.0', install: 'npm' as const, systemd: true, openrig: true, openrigAsks: true, openrigBoard: true, openrigRig: true, ping: true };
const orp = (page: Page) => page.locator('.ide-orp');
const board = (page: Page) => page.locator('.orb');
const drawer = (page: Page) => page.locator('.orb-drawer');
const cardOf = (page: Page, title: string) => board(page).locator('.kc').filter({ has: page.locator('.kc-t', { hasText: title }) });

async function boot(page: Page, o: { theme?: 'light' | 'dark'; gate?: Parameters<typeof BOARD>[0]; archive?: boolean; refuseDelay?: 'not_saved' } = {}) {
  await seedAtelier(page);
  await page.addInitScript(t => { try { localStorage.setItem('desktop.lang', 'fr'); localStorage.setItem('desktop.theme', t); } catch { /* ignore */ } }, o.theme ?? 'dark');
  const daemon = await fakeDaemon(page, [session('otto')], {
    projects: twoProjects, openrig: state, machines: [{ id: 'local', label: 'Laptop' }], daemon: o.archive ? { ...DAEMON, openrigArchive: true } : DAEMON,
    asks: { channel: { state: 'ready', person: { address: 'ledge@external', name: 'ledge' }, slack: false }, asks: BOARD_ASKS },
    board: { board: BOARD(o.gate), details: { ...BOARD_DETAILS, ...ARCHIVE_DETAILS },
      ...(o.archive ? { archive: { cards: ARCHIVE_CARDS, missions: ARCHIVE_MISSIONS, ...(o.refuseDelay ? { refuseDelay: o.refuseDelay } : {}) } } : {}) }
  });
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Barre d’activité' }).getByRole('button', { name: /Rigs/ }).first().click();
  await page.getByRole('complementary', { name: 'Rigs' }).getByRole('button', { name: 'Daemon', exact: true }).click();
  await orp(page).getByRole('navigation').getByRole('button', { name: /^Missions/ }).click();
  await expect(board(page)).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  return daemon;
}
const shot = async (page: Page, where: Locator, name: string) => {
  if (!process.env.SHOTS) return;
  await page.waitForTimeout(200);
  await where.screenshot({ path: `${process.env.SHOTS}/${name}.png`, animations: 'disabled' });
};

// A low window: the gate card and the bar scroll away, the board keeps its height, a card still opens on a real click and its drawer
// keeps its thread readable.
for (const size of [{ width: 820, height: 580 }, { width: 1280, height: 720 }, { width: 1800, height: 1300 }]) {
  for (const gate of [{ state: 'not_set_up' as const, isDefault: false }, undefined]) {
    test(`${size.width}×${size.height}${gate ? ', gate card shown' : ''}: the board keeps its height, a card opens on click`, async ({ page }) => {
      await page.setViewportSize(size);
      await boot(page, gate ? { gate } : {});
      if (gate) await expect(page.getByRole('region', { name: 'Ledge comme passerelle' })).toBeVisible();
      const grid = board(page).locator('.orb-board');
      await grid.scrollIntoViewIfNeeded();
      expect((await grid.boundingBox())!.height).toBeGreaterThanOrEqual(270);
      await cardOf(page, 'Watcher de dossier').click();
      await expect(drawer(page)).toBeVisible();
      // The thread keeps a few lines: the drawer scrolls rather than squeezing it.
      expect((await drawer(page).locator('.orb-scroll').boundingBox())!.height).toBeGreaterThanOrEqual(138);
      // The drawer's close cross sits in the middle of its button.
      const x = drawer(page).getByRole('button', { name: 'Fermer' });
      const off = await x.evaluate(b => {
        const r = b.getBoundingClientRect(), range = document.createRange();
        range.selectNodeContents(b);
        const t = range.getBoundingClientRect();
        return { dx: Math.abs(t.left + t.width / 2 - (r.left + r.width / 2)), dy: Math.abs(t.top + t.height / 2 - (r.top + r.height / 2)) };
      });
      expect(off.dx).toBeLessThanOrEqual(1.5);
      expect(off.dy).toBeLessThanOrEqual(2);
      await shot(page, page.locator('.ide-orp-main'), `low-${size.width}x${size.height}${gate ? '-gate' : ''}`);
      // Scrolled to its end, the drawer still shows its cross where it was.
      const before = (await x.boundingBox())!;
      await drawer(page).evaluate(d => { d.scrollTop = d.scrollHeight; });
      expect(Math.abs((await x.boundingBox())!.y - before.y)).toBeLessThanOrEqual(1);
      await x.click();
      await expect(drawer(page)).toHaveCount(0);
    });
  }
}

for (const theme of ['dark', 'light'] as const) {
  test(`${theme}: the board, a card per kind, the « À toi » count`, async ({ page }) => {
    await boot(page, { theme });
    await expect(orp(page).getByRole('navigation').getByRole('button', { name: /^Missions/ })).toHaveText(/Missions\s*3/);
    await expect(board(page).getByRole('columnheader')).toHaveText([/^À toi/, /^En attente/, /^En cours/, /^Livré/]);
    await expect(board(page).getByRole('rowheader').first()).toHaveText(/^Coordinateur/);
    await expect(cardOf(page, 'Doc d’installation à jour')).toHaveClass(/stalled/);
    await expect(cardOf(page, 'Bloc de code qui dépasse')).not.toContainText('Attend');
    await expect(board(page).getByText('Passerelle Ledge · relay (pull) · OpenRig 0.8.1')).toBeVisible();
    await expect(board(page).getByText('ledge · personne par défaut')).toBeVisible();
    await shot(page, page.locator('.ide-orp-main'), `board-${theme}`);
    for (const [title, kind] of [['Export CSV', 'team_choice'], ['Miniatures au premier scan', 'question'], ['Libellé du bouton voix', 'permission'], ['Tests d’intégration', 'blocked'],
      ['Migration des jetons', 'held'], ['Doc d’installation', 'stalled'], ['Captures du site', 'unclaimed'], ['Watcher de dossier', 'working'], ['Spec du lot 1', 'delivered'], ['Ancien thème', 'canceled']] as const) {
      const c = cardOf(page, title);
      await c.hover();
      await shot(page, c, `card-${kind}-${theme}`);
    }
    await board(page).getByRole('button', { name: 'Masquer les livrées' }).click();
    await expect(cardOf(page, 'Spec du lot 1')).toHaveCount(0);
    // The « Livré » column goes with its cards; the three others take its width (Guillaume, 2026-12-22).
    const heads = board(page).getByRole('columnheader');
    await expect(heads).toHaveCount(3);
    const grid = (await board(page).getByRole('grid').boundingBox())!;
    const last = (await heads.last().boundingBox())!;
    expect(last.x + last.width).toBeGreaterThan(grid.x + grid.width - 2);
    await shot(page, page.locator('.ide-orp-main'), `board-hidden-${theme}`);
    await board(page).getByRole('button', { name: 'Masquer les livrées' }).click();
    await expect(heads).toHaveCount(4);
    await expect(cardOf(page, 'Spec du lot 1')).toHaveCount(1);
  });

  test(`${theme}: the drawer — Fil with the ask, Preuves, Historique, the four reply modes`, async ({ page }) => {
    const daemon = await boot(page, { theme });
    await cardOf(page, 'Miniatures au premier scan').click();
    await expect(drawer(page)).toContainText('Relu. 10 000 photos');
    await expect(drawer(page).getByRole('button', { name: /Fusionner/ })).toBeVisible();
    expect(daemon.received.filter(m => m.type === 'openrig.card').map(m => (m as { id: string }).id)).toEqual(['h1']);
    await shot(page, page.locator('.ide-orp-main'), `drawer-thread-${theme}`);
    for (const mode of ['Commenter', 'Dire maintenant', 'Relancer', 'Répondre'] as const) {
      await drawer(page).getByRole('radio', { name: mode }).click();
      await shot(page, drawer(page).locator('.orb-composer'), `mode-${mode.replace(/ /g, '-')}-${theme}`);
    }
    await drawer(page).getByRole('textbox').last().fill('Oui, fusionne.');
    await drawer(page).getByRole('button', { name: 'Envoyer' }).click();
    await expect.poll(() => daemon.received.filter(m => m.type === 'openrig.answer')).toEqual([expect.objectContaining({ qitemId: 'ask-merge', answer: { kind: 'words', text: 'Oui, fusionne.' } })]);
    await drawer(page).getByRole('radio', { name: 'Commenter' }).click();
    await drawer(page).getByRole('textbox').last().fill('Pense au cas 10 000.');
    await drawer(page).getByRole('button', { name: 'Envoyer' }).click();
    await expect.poll(() => daemon.received.filter(m => m.type === 'openrig.note')).toEqual([expect.objectContaining({ qitemId: 'h1', mode: 'comment' })]);
    await expect(drawer(page).getByRole('status').last()).toHaveText('Envoyé.');
    await drawer(page).getByRole('tab', { name: 'Preuves' }).click();
    await expect(drawer(page)).toContainText('PR #12');
    await shot(page, drawer(page), `drawer-proofs-${theme}`);
    await drawer(page).getByRole('tab', { name: 'Historique' }).click();
    await expect(drawer(page)).toContainText('orch-lead@hold-dev');
    await shot(page, drawer(page), `drawer-history-${theme}`);
    await page.keyboard.press('Escape');
  });

  test(`${theme}: a dropped card — « Réveiller », « Réassigner… » with its seat`, async ({ page }) => {
    const daemon = await boot(page, { theme });
    await cardOf(page, 'Doc d’installation à jour').click();
    await expect(drawer(page).getByRole('button', { name: 'Réveiller dev-2' })).toBeVisible();
    await expect(drawer(page).getByRole('button', { name: 'Lever l’attente' })).toHaveCount(0);
    await drawer(page).getByRole('button', { name: 'Réassigner…' }).click();
    await drawer(page).getByRole('textbox', { name: 'Siège' }).fill('dev@ledge-dev');
    await shot(page, drawer(page), `drawer-reassign-${theme}`);
    await drawer(page).getByRole('button', { name: 'Confirmer' }).click();
    await expect.poll(() => daemon.received.filter(m => m.type === 'openrig.unblock')).toEqual([expect.objectContaining({ qitemId: 'l6', gesture: 'reassign', to: 'dev@ledge-dev' })]);
    await cardOf(page, 'Migration des jetons').click();
    await expect(drawer(page).getByRole('button', { name: 'Lever l’attente' })).toBeVisible();
    await shot(page, drawer(page), `drawer-held-${theme}`);
  });

  test(`${theme}: « + Nouvelle demande » sends the defaults to the coordinator`, async ({ page }) => {
    const daemon = await boot(page, { theme });
    await board(page).getByRole('button', { name: '+ Nouvelle demande' }).click();
    const dialog = page.getByRole('dialog', { name: 'Nouvelle demande' });
    await expect(dialog).toContainText('part de ledge@external vers coord-agent@ledge');
    await dialog.getByRole('textbox', { name: 'Ce que tu veux' }).fill('Ajouter l’export CSV des rapports dans Hold, avec le même filtre de dates que l’écran.');
    await dialog.getByRole('textbox', { name: 'Projet' }).fill('kl-ledge/hold');
    await dialog.getByRole('textbox', { name: 'Branche de départ' }).fill('main');
    await shot(page, dialog, `dialog-${theme}`);
    await dialog.getByRole('button', { name: 'Envoyer' }).click();
    await expect(dialog).toHaveCount(0);
    expect(daemon.received.filter(m => m.type === 'openrig.request')).toEqual([expect.objectContaining({ target: { kind: 'coordinator' }, urgency: 'routine', askBeforeTeam: true, project: 'kl-ledge/hold', branch: 'main' })]);
  });

  test(`${theme}: the gate card — connect, then restart through the daemon's confirmation`, async ({ page }) => {
    const daemon = await boot(page, { theme, gate: { state: 'not_set_up', isDefault: false } });
    const gate = page.getByRole('region', { name: 'Ledge comme passerelle' });
    await expect(gate).toContainText('devient la personne par défaut');
    await shot(page, gate, `gate-connect-${theme}`);
    await gate.getByRole('button', { name: 'Connecter Ledge à OpenRig' }).click();
    await expect.poll(() => daemon.received.filter(m => m.type === 'openrig.gate.setup')).toEqual([expect.objectContaining({ step: 'connect' })]);
  });

  test(`${theme}: the gate card needing a restart`, async ({ page }) => {
    const daemon = await boot(page, { theme, gate: { state: 'needs_restart', isDefault: true } });
    const gate = page.getByRole('region', { name: 'Ledge comme passerelle' });
    await gate.getByRole('button', { name: 'Redémarrer OpenRig' }).click();
    await expect(gate.getByRole('group', { name: /Redémarrer/ })).toBeVisible();
    await shot(page, gate, `gate-restart-${theme}`);
    await gate.getByRole('button', { name: 'Confirmer le redémarrage' }).click();
    await expect.poll(() => daemon.received.filter(m => m.type === 'openrig.gate.setup')).toEqual([expect.objectContaining({ step: 'restart' })]);
    expect(daemon.received.filter(m => m.type === 'openrig.act')).toEqual([]);
  });
}

// The archive (docs/mockups/ledge-openrig-board-archive.md, Guillaume (a)).
for (const theme of ['dark', 'light'] as const) {
  test(`${theme}: « Archives » — tasks out of Livré by day, search, drawer, the delay`, async ({ page }) => {
    await boot(page, { theme, archive: true });
    // « Masquer les livrées » also takes away a mission whose only card is delivered.
    await expect(board(page).getByRole('rowheader', { name: /Site · version 0\.82/ })).toHaveCount(1);
    await board(page).getByRole('button', { name: 'Masquer les livrées' }).click();
    await expect(board(page).getByRole('rowheader', { name: /Site · version 0\.82/ })).toHaveCount(0);
    await expect(board(page).getByRole('rowheader').first()).toHaveText(/^Coordinateur/);
    await board(page).getByRole('button', { name: 'Masquer les livrées' }).click();
    const archives = board(page).getByRole('button', { name: 'Archives' });
    await archives.click();
    await expect(archives).toHaveAttribute('aria-pressed', 'true');
    await expect(board(page).getByRole('grid')).toBeHidden();
    const list = board(page).getByRole('list', { name: 'Tâches archivées' });
    await expect(list.getByRole('listitem')).toHaveCount(10);
    await expect(board(page).getByText('10 tâches sorties de Livré')).toBeVisible();
    await expect(list.locator('.orb-arch-day h4').first()).toHaveText(/^Hier/);
    await expect(board(page).getByRole('combobox', { name: 'Archiver après' })).toHaveValue('1d');
    await shot(page, page.locator('.ide-orp-main'), `archive-${theme}`);
    // The board's search filters the archive.
    await board(page).getByRole('searchbox').fill('hold');
    await expect(list.getByRole('listitem')).toHaveCount(5);
    await list.getByRole('listitem').filter({ hasText: 'Miniatures en tâche de fond' }).click();
    await expect(drawer(page)).toContainText('Relu, CI verte, fusionné.');
    await shot(page, page.locator('.ide-orp-main'), `archive-drawer-${theme}`);
    await drawer(page).getByRole('button', { name: 'Fermer' }).click();
    await board(page).getByRole('searchbox').fill('');
    // A longer delay brings the younger tasks back into « Livré ».
    await board(page).getByRole('combobox', { name: 'Archiver après' }).selectOption('3d');
    await expect(list.getByRole('listitem')).toHaveCount(3);
    await expect(board(page).getByText('3 tâches sorties de Livré')).toBeVisible();
    await shot(page, page.locator('.orb-arch-h'), `archive-delay-${theme}`);
    await board(page).getByRole('button', { name: '← Tableau' }).click();
    await expect(archives).toHaveAttribute('aria-pressed', 'false');
    await expect(cardOf(page, 'Bouton voix trop petit sur iPad')).toHaveCount(1);
  });
}

test('« Masquer les livrées » is remembered on this machine', async ({ page }) => {
  await boot(page, { archive: true });
  await board(page).getByRole('button', { name: 'Masquer les livrées' }).click();
  await page.reload();
  // Desktop opens again where it was: the Missions board of the same machine.
  await expect(board(page)).toBeVisible();
  await expect(board(page).getByRole('button', { name: 'Masquer les livrées' })).toHaveAttribute('aria-pressed', 'true');
  await expect(board(page).getByRole('columnheader')).toHaveCount(3);
});

for (const theme of ['dark', 'light'] as const) {
  test(`${theme}: a delay the daemon does not keep snaps back with « Délai non enregistré. »`, async ({ page }) => {
    await boot(page, { theme, archive: true, refuseDelay: 'not_saved' });
    await board(page).getByRole('button', { name: 'Archives' }).click();
    const select = board(page).getByRole('combobox', { name: 'Archiver après' });
    await select.selectOption('7d');
    await expect(board(page).getByRole('alert')).toHaveText('Délai non enregistré.');
    await expect(select).toHaveValue('1d');
    await shot(page, page.locator('.orb-arch-h').locator('..'), `archive-not-saved-${theme}`);
  });
}

test('a daemon without the archive: « Archives » says it is too old, no delay offered', async ({ page }) => {
  await boot(page);
  await board(page).getByRole('button', { name: 'Archives' }).click();
  await expect(board(page).getByRole('status')).toBeVisible();
  await expect(board(page).getByRole('combobox')).toHaveCount(0);
  await shot(page, page.locator('.ide-orp-main'), 'archive-outdated');
});
