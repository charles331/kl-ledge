import type { Locator, Page } from '@playwright/test';
import type { BoardCard, CardReport, HumanAsk, OpenRigState, Session } from '@ledge/protocol';
import { test, expect, seedAtelier } from './fixtures';
import { fakeDaemon, session, twoProjects } from './daemon';
import { BOARD, BOARD_ASKS, permissionOf, BOARD_DETAILS, ARCHIVE_CARDS, ARCHIVE_DETAILS, ARCHIVE_MISSIONS, ARCHIVE_NOW, walk, WALK, type WalkStep } from './openrig-fixtures';

// #162: the OpenRig page's Missions section (docs/mockups/ledge-openrig-gate-board-flow.html §1-8, ledge-openrig-gate-missions.html §2)
// against the fake daemon: the board, a card's panel, its answers and gestures, the new request and the gate card.
// `SHOTS=<dir>` writes zoomed captures there (light and dark).
test.use({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce', deviceScaleFactor: 2 });

const node = (logicalId: string, session: string, stopped = false) => ({ logicalId, session, runtime: 'claude-code', model: null, sessionStatus: stopped ? 'stopped' : 'running',
  lifecycleState: stopped ? 'stopped' : 'running', activity: 'idle', stopped, work: 0 });
/** One running rig whose two started seats « Un agent précis » offers (#194); its stopped seat is not offered. */
const hold = { id: '1', name: 'hold-dev', status: 'running', lifecycleState: 'running', seats: 3, running: 2, attention: 0, uptime: '1h', snapshot: null,
  nodes: [node('orch.lead', 'orch-lead@hold-dev'), node('dev.build', 'dev-build@hold-dev'), node('qa.review', 'qa@hold-dev', true)] };
const stateOf = (rigs: unknown[]) => ({
  installed: true, version: '0.8.1', daemon: { state: 'running' as const, pid: 1, port: 7433 }, kernel: { state: 'ready' as const }, at: new Date().toISOString(), rigs
} as unknown as OpenRigState);
const DAEMON = { version: '0.81.0', install: 'npm' as const, systemd: true, openrig: true, openrigAsks: true, openrigBoard: true, openrigTasks: true, openrigRig: true, ping: true };
const orp = (page: Page) => page.locator('.ide-orp');
/** The sidebar's OpenRig menu (#194: the OpenRig window's former rail). */
const menu = (page: Page) => page.getByRole('navigation', { name: /^(Sections d’OpenRig|OpenRig sections)$/ });
const board = (page: Page) => page.locator('.orb');
const drawer = (page: Page) => page.locator('.orb-drawer');
const cardOf = (page: Page, title: string) => board(page).locator('.kc').filter({ has: page.locator('.kc-t', { hasText: title }) });

async function boot(page: Page, o: { theme?: 'light' | 'dark'; lang?: 'fr' | 'en'; gate?: Parameters<typeof BOARD>[0]; noSeat?: boolean; archive?: boolean; refuseDelay?: 'not_saved'; refuseAttach?: string;
  /** #217: fields changed on the board's cards, sessions beside the two of every test, how the gestures end, an older daemon. */
  cards?: Record<string, Partial<BoardCard>>; sessions?: Session[]; reports?: CardReport[]; fails?: Partial<Record<'unblock' | 'note', string>>; answered?: Record<string, unknown>; delayMs?: number; asks?: HumanAsk[]; old?: boolean;
  /** Ouvrir les maquettes: a daemon that lists mockups, and card details beside the fixtures'. */ mockups?: boolean; details?: Record<string, object> } = {}) {
  await seedAtelier(page);
  await page.addInitScript(([t, l]) => { try { localStorage.setItem('desktop.lang', l!); localStorage.setItem('desktop.theme', t!); } catch { /* ignore */ } }, [o.theme ?? 'dark', o.lang ?? 'fr']);
  const daemon = await fakeDaemon(page, [session('otto'), session('rev', { name: 'review', title: 'review', rig: { seat: 'review@hold-dev', name: 'hold-dev' } }), ...o.sessions ?? []], {
    projects: twoProjects, openrig: stateOf(o.noSeat ? [] : [hold]), machines: [{ id: 'local', label: 'Laptop' }], daemon: o.archive ? { ...DAEMON, openrigArchive: true } : o.old ? { ...DAEMON, openrigTasks: undefined } : o.mockups ? { ...DAEMON, mockups: true } : DAEMON,
    asks: { ...(o.answered ? { answered: o.answered as never } : {}), ...(o.delayMs ? { delayMs: o.delayMs } : {}), channel: { state: 'ready', person: { address: 'ledge@external', name: 'ledge' }, slack: false }, asks: o.asks ?? BOARD_ASKS },
    board: { ...(o.delayMs ? { delayMs: o.delayMs } : {}), board: { ...BOARD(o.gate), cards: (BOARD(o.gate).cards as BoardCard[]).map(c => ({ ...c, ...o.cards?.[c.id] })) }, details: { ...BOARD_DETAILS, ...ARCHIVE_DETAILS, ...o.details, ...(o.reports ? { h1: { ...BOARD_DETAILS.h1!, reports: o.reports } } : {}) }, ...(o.refuseAttach || o.fails ? { fails: { ...(o.refuseAttach ? { attach: o.refuseAttach } : {}), ...o.fails } as never } : {}),
      ...(o.archive ? { archive: { cards: ARCHIVE_CARDS, missions: ARCHIVE_MISSIONS, now: ARCHIVE_NOW, ...(o.refuseDelay ? { refuseDelay: o.refuseDelay } : {}) } } : {}) }
  });
  await page.goto('/');
  await page.getByRole('navigation', { name: /^(Barre d’activité|Activity bar)$/ }).getByRole('button', { name: /^(Rigs OpenRig|OpenRig rigs)$/ }).click();
  await menu(page).getByRole('button', { name: /^Missions/ }).click();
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
      expect((await drawer(page).getByRole('tabpanel').boundingBox())!.height).toBeGreaterThanOrEqual(138);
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
    await expect(menu(page).getByRole('button', { name: /^Missions/ })).toHaveText(/Missions\s*3/);
    await expect(menu(page).getByRole('button', { name: /^Missions/ })).toHaveAttribute('aria-current', 'page');
    await expect(board(page).getByRole('columnheader')).toHaveText([/^À toi/, /^En attente/, /^En cours/, /^Livré/]);
    // One card per mission, no band above them (#217).
    await expect(board(page).getByRole('rowheader')).toHaveCount(0);
    await expect(board(page).getByRole('gridcell')).toHaveCount(4);
    await expect(cardOf(page, 'Nom du fichier exporté')).toContainText('Réponse envoyée');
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

  test(`${theme}: the panel — the ask above Activité, Livrables and Demande, words in place of a choice, the write bar`, async ({ page }) => {
    const daemon = await boot(page, { theme });
    await cardOf(page, 'Miniatures au premier scan').click();
    await expect(drawer(page)).toContainText('Relu. 10 000 photos');
    await expect(drawer(page).getByRole('button', { name: /Fusionner/ })).toBeVisible();
    expect(daemon.received.filter(m => m.type === 'openrig.card').map(m => (m as { id: string }).id)).toEqual(['h1']);
    await shot(page, page.locator('.ide-orp-main'), `panel-board-${theme}`);
    const need = drawer(page).locator('.orb-need'), bar = drawer(page).locator('.orb-write');
    await need.getByRole('button', { name: 'Répondre autrement…' }).click();
    await need.getByRole('textbox', { name: 'Ta réponse' }).fill('Oui, fusionne.');
    await need.getByRole('button', { name: 'Envoyer' }).click();
    await expect.poll(() => daemon.received.filter(m => m.type === 'openrig.answer')).toEqual([expect.objectContaining({ qitemId: 'ask-merge', answer: { kind: 'words', text: 'Oui, fusionne.' } })]);
    await expect(need).toHaveText('Envoyé.');
    await bar.getByRole('textbox', { name: 'Écrire à l’agent' }).fill('Pense au cas 10 000.');
    await bar.getByRole('button', { name: 'Envoyer' }).click();
    await expect.poll(() => daemon.received.filter(m => m.type === 'openrig.note')).toEqual([expect.objectContaining({ qitemId: 'h1', mode: 'say_now', to: expect.any(String) })]);
    await expect(drawer(page).locator('.orb-told')).toHaveText(/^Envoyé à .+\.$/);
    // What is being typed is one field for the three tabs.
    await bar.getByRole('textbox').fill('Un brouillon');
    await drawer(page).getByRole('tab', { name: 'Activité' }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(drawer(page).getByRole('tab', { name: 'Livrables' })).toBeFocused();
    await expect(drawer(page).getByRole('tabpanel')).toContainText('PR #12 · Ouverte, pas encore fusionnée');
    await shot(page, drawer(page), `panel-focus-tab-${theme}`);
    await expect(drawer(page).getByRole('textbox').last()).toHaveValue('Un brouillon');
    await page.keyboard.press('Escape');
    await expect(drawer(page)).toHaveCount(0);
    await expect(cardOf(page, 'Miniatures au premier scan').getByRole('button', { name: /^Détails/ })).toBeFocused();
  });

  test(`${theme}: « + Nouvelle demande » sends the defaults to the coordinator`, async ({ page }) => {
    const daemon = await boot(page, { theme });
    await board(page).getByRole('button', { name: '+ Nouvelle demande' }).click();
    const dialog = page.getByRole('dialog', { name: 'Nouvelle demande' });
    // No project nor branch any more: Ledge reads the project in the request.
    await expect(dialog.getByRole('textbox', { name: 'Projet' })).toHaveCount(0);
    await expect(dialog.getByRole('textbox', { name: 'Branche de départ' })).toHaveCount(0);
    await expect(dialog.getByRole('combobox', { name: 'Mission' })).toHaveValue('');
    const to = dialog.getByRole('radiogroup', { name: 'Confier à' });
    await expect(to.getByRole('radio', { name: /^Ledge/ })).toBeChecked();
    await expect(to.getByRole('radio', { name: /^L’équipe de la mission/ })).toBeDisabled();
    await expect(dialog.getByRole('checkbox', { name: 'Me demander avant de lancer une équipe' })).toBeChecked();
    await expect(dialog.getByRole('radiogroup', { name: 'Urgence' }).getByRole('radio', { name: 'Normale' })).toHaveAttribute('aria-checked', 'true');
    await expect(dialog.locator('.orb-dlg-f')).toContainText('Envoyée à coord-agent@ledge');
    await dialog.getByRole('textbox', { name: 'Demande' }).fill('Ajouter l’export CSV des rapports dans kl-ledge/hold, avec le même filtre de dates que l’écran.');
    await dialog.getByRole('textbox', { name: 'Résultat attendu' }).fill('L’export s’ouvre dans Excel');
    await shot(page, dialog, `dialog-${theme}`);
    await dialog.getByRole('button', { name: 'Envoyer' }).click();
    await expect(dialog).toHaveCount(0);
    const sent = daemon.received.filter(m => m.type === 'openrig.request');
    expect(sent).toEqual([expect.objectContaining({ target: { kind: 'coordinator' }, urgency: 'routine', askBeforeTeam: true, mission: null, doneWhen: 'L’export s’ouvre dans Excel' })]);
    expect(sent[0]).not.toHaveProperty('project');
    expect(sent[0]).not.toHaveProperty('branch');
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

// #217: the panel's three tabs (docs/mockups/ledge-missions-answer.html), whole, at both widths.
for (const theme of ['dark', 'light'] as const) for (const width of [1920, 820]) {
  test(`${theme}, ${width} px: the panel of a mission, of a permission, of a loose task, of a silent agent`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 820 ? 900 : 1080 });
    await boot(page, { theme });
    const p = drawer(page), at = (name: string) => shot(page, p, `panel-${name}-${width}-${theme}`);
    const tab = (name: string) => p.getByRole('tab', { name }).click();
    await cardOf(page, 'Miniatures au premier scan').getByRole('button', { name: /^Détails/ }).click();
    await expect(p.locator('.orb-crumb')).toHaveText('Missions›Question');
    await expect(p).toContainText('Responsable · orch-lead');
    await expect(p.locator('.orb-doing')).toContainText('Tester sur un dossier de 10 000 photos');
    const line = (text: string) => p.locator('.orb-event').filter({ hasText: text });
    await expect(line('« Tester sur un dossier de 10 000 photos » passe de dev-build à qa.')).toHaveCount(1);
    await expect(line('orch-lead confie « Tester sur un dossier de 10 000 photos » à dev-build.')).toHaveCount(1);
    await expect(line('dev-docs crée la tâche « Écrire la page d’aide ».')).toHaveCount(1);
    await at('mission-activite');
    await p.getByRole('button', { name: 'Voir toutes les tâches (5)' }).click();
    await p.getByRole('button', { name: /^Relire et fusionner/ }).click();
    await p.getByRole('button', { name: /^Écrire la page d’aide/ }).click();
    await p.getByRole('button', { name: 'Masquer les tâches' }).evaluate(e => e.scrollIntoView({ block: 'start' }));
    await at('mission-taches');
    // Nothing runs past the panel's side.
    expect(await p.getByRole('tabpanel').evaluate(e => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
    await tab('Livrables');
    await at('mission-livrables');
    await tab('Demande');
    await at('mission-demande');
    await p.getByRole('button', { name: 'Fermer' }).click();
    for (const [title, name] of [['Libellé du bouton voix', 'permission'], ['Export CSV des rapports', 'question-seule'], ['Relire le format du fichier CSV', 'sans-mission'], ['Doc d’installation à jour', 'ancien-daemon'], ['Migration des jetons', 'attente'], ['Nom du fichier exporté', 'envoye']] as const) {
      await cardOf(page, title).getByRole('button', { name: /^Détails/ }).click();
      await expect(p.getByRole('tab', { name: 'Activité' })).toHaveAttribute('aria-selected', 'true');
      // The question's own row is not work given to the person.
      if (name === 'question-seule') await expect(p.locator('.orb-event span')).toHaveText(['Ledge te demande : « Lancer l’équipe « starter » sur kl-ledge/hold pour ça ? »']);
      await at(name);
      await p.getByRole('button', { name: 'Fermer' }).click();
    }
  });
}

// Suivi des demandes (docs/mockups/ledge-suivi-demandes.html, card 2): « Nouvelles », on top of « Activité »: one, several, a long one with a table and code.
const SHORT: CardReport = { id: 'n1', at: '2026-12-22T09:12:00.000Z', by: 'dev-build@hold-dev', title: 'Miniatures prêtes', text: 'Les miniatures sont générées au premier scan. Reste à **relire** la mémoire sur un gros dossier.' };
const LONG: CardReport = { id: 'n2', at: '2026-12-22T10:40:00.000Z', by: 'orch-lead@hold-dev', title: 'Résultat', text: [
  '# Résultat', 'Les miniatures sont créées au premier scan, puis relues depuis le cache.', '## Mesures', '| Dossier | Photos | Avant | Après | Mémoire au plus haut |', '|---|---:|---:|---:|---:|', '| Vacances | 1 200 | 41 s | 9 s | 180 Mo |', '| Archives | 10 000 | 6 min 12 s | 1 min 08 s | 412 Mo |', '',
  '#### Pour vérifier', '```sh', 'pnpm --filter hold test thumbnails.test.ts', 'node scripts/scan.mjs --folder ~/Photos/Archives --concurrency 4 --report build/thumbnails-report.json --verbose', '```', '',
  '- la file garde `4` tâches au plus ;', '- une photo illisible est notée, jamais bloquante.', '', '> La PR attend ta relecture.', '', '<b>brut</b> et un [lien](https://example.com/pr/12).', '', ...Array.from({ length: 12 }, (_, i) => `${i + 1}. Étape ${i + 1} : contrôlée.`)].join('\n') };
for (const theme of ['dark', 'light'] as const) for (const width of [1920, 820]) {
  for (const [name, reports] of [['one', [SHORT]], ['several', [{ ...SHORT, id: 'n3', by: 'qa@hold-dev', text: 'Relu : rien à redire.' }, { ...SHORT, cut: true as const }]], ['long', [LONG, SHORT]]] as Array<[string, CardReport[]]>) {
    test(`${theme}, ${width} px: « Nouvelles », ${name}`, async ({ page }) => {
      await page.setViewportSize({ width, height: width === 820 ? 900 : 1080 });
      const p = drawer(page);
      await boot(page, { theme, reports });
      await cardOf(page, 'Miniatures au premier scan').getByRole('button', { name: /^Détails/ }).click();
      const block = p.getByRole('region', { name: 'Nouvelles' });
      await expect(block.locator('details')).toHaveCount(reports.length);
      await expect(p.getByRole('tabpanel').locator('section').first()).toHaveAttribute('aria-label', 'Nouvelles');
      // Nothing runs past the panel's side: a wide table and a long line of code scroll in their own frame.
      expect(await p.getByRole('tabpanel').evaluate(e => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
      await expect(block.locator('b', { hasText: 'brut' })).toHaveCount(0);
      await shot(page, p, `news-${name}-${width}-${theme}`);
      if (name !== 'long') return;
      // A word of a table's cell is never cut in two, however narrow the panel.
      const cell = block.locator('td', { hasText: 'Vacances' });
      expect((await cell.boundingBox())!.height).toBeLessThan(30);
      await block.locator('details').first().locator('li').last().scrollIntoViewIfNeeded();
      await shot(page, p, `news-long-end-${width}-${theme}`);
    });
  }
}

// #217: what a mission needs, answered from its panel (docs/mockups/ledge-missions-answer.html), each case and its ends.
const COMMAND = 'git push origin fix/voice-label && gh pr create --repo kl-ledge/ledge --base main --title "fix(desktop): the voice button says what it does" --body-file /tmp/claude-1000/pr-body-voice-label.md --reviewer review --label desktop';
const seatSession = (pending: Record<string, unknown> | undefined): Session => session('codex-1', { name: 'codex', title: 'codex', tool: 'codex', state: pending ? 'waiting_permission' : 'working',
  rig: { seat: 'codex@ledge-dev', name: 'ledge-dev' }, ...(pending ? { pending: pending as never } : {}) });
const PROMPT = { kind: 'permission', text: COMMAND, tool: 'Bash', source: 'hook', whole: true };
for (const theme of ['dark', 'light'] as const) for (const width of [1920, 820]) {
  const at = (page: Page, where: Locator, name: string) => shot(page, where, `need-${name}-${width}-${theme}`);
  const ready = async (page: Page, title: string, o: Parameters<typeof boot>[1] = {}) => {
    await page.setViewportSize({ width, height: width === 820 ? 900 : 1080 });
    const daemon = await boot(page, { theme, ...o });
    await cardOf(page, title).getByRole('button', { name: /^Détails/ }).click();
    return { daemon, p: drawer(page), need: drawer(page).locator('.orb-need') };
  };

  test(`${theme}, ${width} px: a question, its words, a failure that keeps them`, async ({ page }) => {
    const { p, need } = await ready(page, 'Miniatures au premier scan', { answered: { ok: false, error: 'openrig_stopped' } });
    await expect(need.getByRole('button', { name: 'Fusionner' })).toHaveClass(/\bp\b/);
    await at(page, p, 'question');
    await need.getByRole('button', { name: 'Répondre autrement…' }).click();
    await need.getByRole('textbox').fill('Oui, mais après la relecture.');
    await at(page, p, 'question-mots');
    await need.getByRole('button', { name: 'Envoyer' }).click();
    await expect(need.getByRole('alert')).toHaveText('Pas envoyée : OpenRig est arrêté');
    await expect(need.getByRole('textbox')).toHaveValue('Oui, mais après la relecture.');
    await at(page, p, 'question-erreur');
  });

  test(`${theme}, ${width} px: a permission of the queue, then sent`, async ({ page }) => {
    const { p, need, daemon } = await ready(page, 'Libellé du bouton voix');
    await expect(need).toContainText('Autorisation requise · codex');
    await at(page, p, 'autorisation-file');
    await need.getByRole('button', { name: 'Autoriser une fois' }).click();
    await expect(need).toHaveText('Envoyé.');
    expect(daemon.received.filter(m => m.type === 'openrig.answer')).toEqual([expect.objectContaining({ qitemId: 'ask-perm', answer: { kind: 'choice', questionId: 'permission', optionId: 'allow' } })]);
    await at(page, p, 'autorisation-envoyee');
  });

  test(`${theme}, ${width} px: a permission on the agent's screen: its whole command, once, with what was seen`, async ({ page }) => {
    const { p, need, daemon } = await ready(page, 'Libellé du bouton voix', { cards: { l3: { asks: [] } }, sessions: [seatSession(PROMPT)] });
    await expect(need.locator('pre')).toHaveText(COMMAND);
    // Whole on its line breaks, never cut on the side.
    expect(await need.locator('pre').evaluate(e => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
    await expect(need.getByRole('button', { name: /toujours/i })).toHaveCount(0);
    await at(page, p, 'autorisation-session');
    await need.getByRole('button', { name: 'Autoriser une fois' }).dblclick();
    await expect(need).toHaveText('Envoyé.');
    expect(daemon.received.filter(m => m.type === 'session.decide')).toEqual([expect.objectContaining({ id: 'codex-1', decision: 'accept', expect: expect.objectContaining({ kind: 'permission', text: COMMAND }) })]);
  });

  test(`${theme}, ${width} px: a permission whose command is not known, one that changed`, async ({ page }) => {
    const { p, need, daemon } = await ready(page, 'Libellé du bouton voix', { cards: { l3: { asks: [], waitsOn: { kind: 'question', text: 'Une autorisation est affichée à l’écran.' } } }, sessions: [seatSession(undefined)] });
    await expect(need).toContainText('La commande exacte n’est pas connue ici. Ouvre la session pour la lire et répondre.');
    await expect(need.getByRole('button')).toHaveCount(1);
    await at(page, p, 'autorisation-vague');
    daemon.upsert(seatSession({ ...PROMPT, text: 'x'.repeat(40) + '\n' + Array.from({ length: 30 }, (_, i) => `rm build/${i}`).join('\n') }));
    // A long command scrolls inside its frame.
    expect(await need.locator('pre').evaluate(e => e.scrollHeight > e.clientHeight)).toBe(true);
    await expect(need.getByRole('button', { name: 'Autoriser une fois' })).not.toHaveAttribute('aria-disabled', 'true');
    await at(page, p, 'autorisation-longue');
  });

  test(`${theme}, ${width} px: only what is known whole can be allowed: a path, a masked action, a change with its lines`, async ({ page }) => {
    const { p, need, daemon } = await ready(page, 'Libellé du bouton voix', { cards: { l3: { asks: [] } }, sessions: [seatSession({ kind: 'diff', text: 'src/voice/Button.tsx', tool: 'Write', source: 'hook' })] });
    await expect(need).toContainText('Write · src/voice/Button.tsx');
    await expect(need.getByRole('button', { name: 'Autoriser une fois' })).toHaveCount(0);
    await at(page, p, 'autorisation-chemin');
    daemon.upsert(seatSession({ kind: 'diff', text: 'Edit src/voice/Button.tsx', body: "- label: 'Voix'\n+ label: 'Dicter un message'", tool: 'Edit', source: 'pane', whole: true }));
    await expect(need.getByRole('button', { name: 'Autoriser une fois' })).not.toHaveAttribute('aria-disabled', 'true');
    await at(page, p, 'autorisation-diff');
  });

  test(`${theme}, ${width} px: a runner's request, refused here only`, async ({ page }) => {
    const ask = BOARD_ASKS.find(a => a.id === 'ask-perm')!;
    const body = "codex@ledge-dev's agent asks permission for one tool call, and is waiting on it.\n\n- **Tool call:** Écrire le fichier /etc/hosts (edit), as the agent described it.\n\n**The options the agent offered:**\n- Allow (allow_once, ok).\n- Reject (reject_once, no).";
    const { p, need, daemon } = await ready(page, 'Libellé du bouton voix', { asks: [{ ...ask, body, questions: [{ id: 'permission', question: 'Allow codex@ledge-dev to Écrire le fichier /etc/hosts (edit)?', options: [{ id: 'ok', label: 'Allow', recommended: false }, { id: 'no', label: 'Reject', recommended: false }], answer: null }] }] });
    await expect(need).toContainText('Écrire le fichier /etc/hosts (edit)');
    await expect(need).toContainText('L’agent ne donne pas la commande exacte. Tu peux refuser ici, ou répondre dans OpenRig.');
    await expect(need.getByRole('button', { name: 'Autoriser une fois' })).toHaveCount(0);
    await at(page, p, 'autorisation-runner');
    await need.getByRole('button', { name: 'Refuser' }).click();
    expect(daemon.received.filter(m => m.type === 'openrig.answer')).toEqual([expect.objectContaining({ answer: { kind: 'choice', questionId: 'permission', optionId: 'no' } })]);
  });

  const denied = { tool: 'Bash', text: 'git push origin main', at: new Date(Date.now() - 4 * 60_000).toISOString(), reason: 'Pushing to the default branch was not asked for.' };
  const waitsOn = { kind: 'question' as const, text: 'Bash : git push origin main' };
  test(`${theme}, ${width} px: an action the auto mode refused`, async ({ page }) => {
    const { p, need } = await ready(page, 'Libellé du bouton voix', { cards: { l3: { denied, waitsOn, asks: [] } }, sessions: [seatSession(undefined)] });
    await expect(need.locator('pre')).toHaveText('git push origin main');
    await expect(need.getByRole('button', { name: 'Autoriser une fois' })).toHaveCount(0);
    await at(page, p, 'refus');
    await p.getByRole('button', { name: 'Fermer' }).click();
    await shot(page, cardOf(page, 'Libellé du bouton voix'), `need-refus-carte-${width}-${theme}`);
  });

  test(`${theme}, ${width} px: a long refused action, an earlier one, and no session here`, async ({ page }) => {
    const { p, need } = await ready(page, 'Libellé du bouton voix', { cards: { l3: { waitsOn, asks: [], denied: { ...denied, text: `${COMMAND} && ${COMMAND}`, earlier: [denied] } } } });
    expect(await need.locator('pre').evaluate(e => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
    await need.locator('.dn-more').click();
    await expect(need.locator('pre')).toHaveCount(2);
    await at(page, p, 'refus-long-sans-session');
  });

  test(`${theme}, ${width} px: a refused action with the agent's own request under it`, async ({ page }) => {
    const { p, need } = await ready(page, 'Libellé du bouton voix', { cards: { l3: { denied } }, sessions: [seatSession(undefined)] });
    await expect(need).toHaveCount(2);
    // One button stands out, as on the approved sheet of #196: the way to the session.
    await expect(p.locator('.orb-needs button.p')).toHaveText(['Ouvrir la session de codex']);
    await at(page, p, 'refus-et-demande');
  });

  test(`${theme}, ${width} px: a masked action of the queue`, async ({ page }) => {
    const ask = BOARD_ASKS.find(a => a.id === 'ask-perm')!;
    const { p, need } = await ready(page, 'Libellé du bouton voix', { asks: [permissionOf(ask, 'curl -H "Authorization: [REDACTED]" https://api.example.com/deploy', 'Shown as Codex gave it, with text that looks like a credential shown as [REDACTED].')] });
    await expect(need).toContainText('Une partie est masquée par OpenRig : elle ressemble à un secret.');
    await expect(need.getByRole('button', { name: 'Autoriser une fois' })).toHaveCount(0);
    await at(page, p, 'autorisation-masquee');
  });

  test(`${theme}, ${width} px: a double click on one permission never answers the next`, async ({ page }) => {
    const ask = BOARD_ASKS.find(a => a.id === 'ask-perm')!;
    const { p, need, daemon } = await ready(page, 'Libellé du bouton voix', { cards: { l3: { asks: ['ask-perm', 'ask-2'] } }, asks: [ask, { ...permissionOf(ask, 'rm -rf build'), id: 'ask-2', createdAt: new Date().toISOString() }] });
    await need.getByRole('button', { name: 'Autoriser une fois' }).dblclick();
    await expect(need.locator('pre')).toHaveText('rm -rf build');
    await at(page, p, 'autorisation-suivante');
    await expect(need.getByRole('button', { name: 'Autoriser une fois' })).not.toHaveAttribute('aria-disabled', 'true');
    expect(daemon.received.filter(m => m.type === 'openrig.answer')).toHaveLength(1);
  });

  test(`${theme}, ${width} px: an agent that has not started is woken`, async ({ page }) => {
    const { p, need, daemon } = await ready(page, 'Captures du site');
    await expect(need).toContainText('design n’a pas encore commencé.');
    await at(page, p, 'a-prendre');
    await need.getByRole('button', { name: 'Réveiller design' }).click();
    await expect(need).toHaveText('Envoyé.');
    expect(daemon.received.filter(m => m.type === 'openrig.unblock')).toEqual([expect.objectContaining({ qitemId: 'l7', gesture: 'wake' })]);
  });

  test(`${theme}, ${width} px: a delivered card is relaunched from the foot of its panel`, async ({ page }) => {
    const { p, daemon } = await ready(page, 'Saut de ligne des blocs');
    const bar = p.locator('.orb-write');
    await at(page, p, 'relancer');
    await bar.getByRole('textbox', { name: 'Une nouvelle demande liée à celle-ci…' }).fill('Le saut manque encore dans les citations.');
    await bar.getByRole('button', { name: 'Relancer' }).click();
    await expect(p.locator('.orb-told')).toHaveText('Envoyé.');
    await at(page, p, 'relancer-envoye');
    expect(daemon.received.filter(m => m.type === 'openrig.note')).toEqual([expect.objectContaining({ qitemId: 'l5', mode: 'relaunch', text: 'Le saut manque encore dans les citations.' })]);
  });

  test(`${theme}, ${width} px: a silent agent is woken; a wake that failed says so`, async ({ page }) => {
    const { p, need, daemon } = await ready(page, 'Doc d’installation à jour');
    // The fixture's times are those of the file's load: a whole run of this file takes minutes.
    await expect(need).toContainText(/^Sans activité depuis \d+ min · dev-2/);
    await at(page, p, 'silence');
    await need.getByRole('button', { name: 'Réveiller dev-2' }).click();
    await expect(need).toHaveText('Envoyé.');
    expect(daemon.received.filter(m => m.type === 'openrig.unblock')).toEqual([expect.objectContaining({ qitemId: 'l6', gesture: 'wake' })]);
  });

  test(`${theme}, ${width} px: errors of a wake and of the write bar`, async ({ page }) => {
    const { p, need } = await ready(page, 'Doc d’installation à jour', { fails: { unblock: 'refused', note: 'openrig_stopped' } });
    await need.getByRole('button', { name: 'Réveiller dev-2' }).click();
    await expect(need.getByRole('alert')).toHaveText('Pas envoyé : OpenRig a refusé');
    await p.locator('.orb-write').getByRole('textbox').fill('Où en es-tu ?');
    await p.locator('.orb-write').getByRole('button', { name: 'Envoyer' }).click();
    await expect(p.locator('.orb-told')).toHaveText('Pas envoyé : OpenRig est arrêté');
    await expect(p.locator('.orb-write').getByRole('textbox')).toHaveValue('Où en es-tu ?');
    await at(page, p, 'silence-erreurs');
  });

  test(`${theme}, ${width} px: the gestures of one task, and the write bar with its recipient`, async ({ page }) => {
    const { p, daemon } = await ready(page, 'Miniatures au premier scan');
    await p.getByRole('button', { name: 'Voir toutes les tâches (5)' }).click();
    await p.getByRole('button', { name: /^Écrire la page d’aide/ }).click();
    const more = p.getByRole('button', { name: 'Actions sur la tâche' }), low = () => more.evaluate(e => e.scrollIntoView({ block: 'center' }));
    await more.click();
    await expect(p.getByRole('menu').getByRole('menuitem')).toHaveText(['Lever l’attente…', 'Réassigner…', 'Annuler la tâche…']);
    await low();
    await at(page, p, 'menu');
    // Escape closes the menu, not the panel.
    await page.keyboard.press('Escape');
    await expect(p.getByRole('menu')).toHaveCount(0);
    await expect(more).toBeFocused();
    await more.click();
    await p.getByRole('menuitem', { name: 'Réassigner…' }).click();
    await p.getByRole('combobox', { name: 'Nouvel agent' }).selectOption('dev-build@hold-dev');
    await low();
    await at(page, p, 'menu-reassigner');
    expect(await p.getByRole('tabpanel').evaluate(e => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
    await p.getByRole('button', { name: 'Réassigner', exact: true }).click();
    await expect.poll(() => daemon.received.filter(m => m.type === 'openrig.unblock')).toEqual([expect.objectContaining({ qitemId: 'h1', row: 'qitem-20261222-doc', gesture: 'reassign', to: 'dev-build@hold-dev' })]);
    await at(page, p, 'menu-envoye');
    const bar = p.locator('.orb-write');
    await bar.getByRole('combobox', { name: 'Destinataire' }).selectOption('qa@hold-dev');
    await bar.getByRole('textbox').fill('Pense aux dates.');
    await at(page, p, 'ecrire');
    await bar.getByRole('button', { name: 'Envoyer' }).click();
    await expect(p.locator('.orb-told')).toHaveText('Envoyé à qa.');
    await at(page, p, 'ecrire-envoye');
    expect(daemon.received.filter(m => m.type === 'openrig.note')).toEqual([expect.objectContaining({ to: 'qa@hold-dev', text: 'Pense aux dates.' })]);
  });

  test(`${theme}, ${width} px: an older daemon keeps its gestures on the card`, async ({ page }) => {
    const { p, daemon } = await ready(page, 'Tests d’intégration', { old: true });
    await expect(p.getByRole('button', { name: 'Actions sur la tâche' })).toHaveCount(0);
    await expect(p.getByRole('combobox')).toHaveCount(0);
    await at(page, p, 'ancien-daemon');
    await p.getByRole('button', { name: 'Annuler la tâche…' }).click();
    expect(daemon.received.filter(m => m.type === 'openrig.unblock')).toEqual([]);
    await at(page, p, 'ancien-daemon-annuler');
    await p.getByRole('button', { name: 'Annuler la tâche', exact: true }).click();
    await expect.poll(() => daemon.received.filter(m => m.type === 'openrig.unblock')).toHaveLength(1);
    expect(daemon.received.find(m => m.type === 'openrig.unblock')).not.toHaveProperty('row');
  });
}

// Chromium drops the focus of a button that becomes disabled: while a slow answer goes, it stays where the person pressed, then follows.
test('a slow answer keeps the focus in the panel, before and after it', async ({ page }) => {
  await boot(page, { delayMs: 900 });
  const p = drawer(page), need = p.locator('.orb-need');
  const inside = (where: Locator) => where.evaluate(e => e.contains(document.activeElement));
  await cardOf(page, 'Miniatures au premier scan').getByRole('button', { name: /^Détails/ }).click();
  await need.getByRole('button', { name: 'Fusionner' }).focus();
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);
  await expect(need.getByRole('button', { name: 'Fusionner' })).toBeFocused();
  await expect(need).toHaveText('Envoyé.');
  await expect.poll(() => inside(need)).toBe(true);
  await page.keyboard.press('Escape');
  await cardOf(page, 'Doc d’installation à jour').getByRole('button', { name: /^Détails/ }).click();
  await need.getByRole('button', { name: 'Réveiller dev-2' }).focus();
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);
  await expect(need.getByRole('button', { name: 'Réveiller dev-2' })).toBeFocused();
  await expect(need).toHaveText('Envoyé.');
  await expect.poll(() => inside(need)).toBe(true);
  await page.keyboard.press('Escape');
  // A gesture on a task, then a message to an agent.
  await cardOf(page, 'Miniatures au premier scan').getByRole('button', { name: /^Détails/ }).click();
  await p.getByRole('button', { name: 'Voir toutes les tâches (5)' }).click();
  await p.getByRole('button', { name: /^Écrire la page d’aide/ }).click();
  const more = p.getByRole('button', { name: 'Actions sur la tâche' });
  await more.click();
  await p.getByRole('menuitem', { name: 'Annuler la tâche…' }).click();
  await p.getByRole('button', { name: 'Annuler la tâche', exact: true }).focus();
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);
  await expect(p.getByRole('button', { name: 'Annuler la tâche', exact: true })).toBeFocused();
  await expect(p.getByRole('menu')).toHaveCount(0);
  await expect(more).toBeFocused();
  const bar = p.locator('.orb-write');
  await bar.getByRole('textbox').fill('Pense aux dates.');
  await bar.getByRole('button', { name: 'Envoyer' }).focus();
  await page.keyboard.press('Enter');
  await expect(p.locator('.orb-told')).toHaveText(/^Envoyé à/);
  await expect.poll(() => inside(bar)).toBe(true);
});

// #217: a task without a mission is attached from its card, and a waiting card's agent opens its session.
for (const theme of ['dark', 'light'] as const) {
  test(`${theme}: « Sans mission » attaches the task from its card, then the card leaves with the next board`, async ({ page }) => {
    const daemon = await boot(page, { theme });
    const card = cardOf(page, 'Relire le format du fichier CSV');
    await card.getByRole('button', { name: /^Sans mission/ }).click();
    await expect(drawer(page)).toHaveCount(0);
    const choice = card.getByRole('combobox', { name: 'Mission' });
    await expect(choice).toBeFocused();
    await expect(choice).toHaveValue('');
    await shot(page, page.locator('.ide-orp-main'), `attach-board-${theme}`);
    await shot(page, card, `attach-form-${theme}`);
    // Escape closes the form alone and gives the badge the focus back.
    await page.keyboard.press('Escape');
    await expect(choice).toHaveCount(0);
    await expect(card.getByRole('button', { name: /^Sans mission/ })).toBeFocused();
    await shot(page, card, `attach-badge-focus-${theme}`);
    await page.keyboard.press('Enter');
    // Nothing chosen: nothing is sent.
    await card.getByRole('button', { name: 'Rattacher' }).click();
    expect(daemon.received.filter(m => m.type === 'openrig.attach')).toEqual([]);
    await choice.selectOption({ label: 'Hold · lot 1' });
    await card.getByRole('button', { name: 'Rattacher' }).click();
    await expect(card).toHaveCount(0);
    expect(daemon.received.filter(m => m.type === 'openrig.attach')).toEqual([expect.objectContaining({ qitemId: 't1', mission: 'hold-lot-1' })]);
    await expect(board(page).getByText('Tâche rattachée à « Hold · lot 1 ».')).toBeVisible();
    await shot(page, page.locator('.ide-orp-main'), `attach-done-${theme}`);
  });

  test(`${theme}: 820 px, the attach form and a refusal`, async ({ page }) => {
    await page.setViewportSize({ width: 820, height: 900 });
    await boot(page, { theme, refuseAttach: 'refused' });
    await shot(page, page.locator('.ide-orp-main'), `narrow-board-${theme}`);
    const card = cardOf(page, 'Relire le format du fichier CSV');
    await card.getByRole('button', { name: /^Sans mission/ }).click();
    await card.getByRole('combobox', { name: 'Mission' }).selectOption({ label: 'Nouvelle mission' });
    await card.getByRole('button', { name: 'Rattacher' }).click();
    await expect(card.getByRole('alert')).toHaveText('Pas envoyé : OpenRig a refusé');
    // The board the machine pushes after a refusal keeps the form and its choice.
    await page.waitForTimeout(800);
    await expect(card.getByRole('combobox', { name: 'Mission' })).toHaveValue('+');
    await shot(page, page.locator('.ide-orp-main'), `narrow-attach-${theme}`);
    // The state keeps to one line beside its badge.
    const state = card.locator('.kc-state > span').first();
    expect((await state.boundingBox())!.height).toBeLessThan(20);
    // The form stays inside its card.
    const box = (await card.boundingBox())!, form = (await card.locator('form').boundingBox())!;
    expect(form.x + form.width).toBeLessThanOrEqual(box.x + box.width);
  });
}

for (const theme of ['dark', 'light'] as const) {
  test(`${theme}: a task filed elsewhere meanwhile: its card goes, « Cette tâche a déjà une mission. » stays`, async ({ page }) => {
    await boot(page, { theme, refuseAttach: 'already' });
    const card = cardOf(page, 'Relire le format du fichier CSV');
    await card.getByRole('button', { name: /^Sans mission/ }).click();
    await card.getByRole('combobox', { name: 'Mission' }).selectOption({ label: 'Hold · lot 1' });
    await card.getByRole('button', { name: 'Rattacher' }).click();
    await expect(card).toHaveCount(0);
    await expect(board(page).locator('.orb-strip')).toContainText('Cette tâche a déjà une mission.');
    await shot(page, page.locator('.ide-orp-main'), `attach-already-${theme}`);
  });
}

test('the updates badge says its tooltip on hover and opens the card', async ({ page }) => {
  await boot(page);
  const news = cardOf(page, 'Watcher de dossier').getByRole('img', { name: '2 nouveautés' });
  // Nothing lies over it: the pointer reaches the badge, so its title shows.
  await news.hover();
  expect(await news.evaluate(e => { const r = e.getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === e; })).toBe(true);
  await news.click();
  await expect(drawer(page)).toBeVisible();
});

test('a waiting card\'s agent opens its session, not the panel; Tab reaches each control', async ({ page }) => {
  await boot(page);
  const card = cardOf(page, 'Miniatures au premier scan');
  await card.getByRole('button', { name: /^Détails/ }).focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(card.getByRole('button', { name: /^Détails/ })).toBeFocused();
  await shot(page, page.locator('.ide-orp-main'), 'focus-card');
  await page.keyboard.press('Tab');
  await expect(card.getByRole('button', { name: 'Ouvrir la session de review' })).toBeFocused();
  await shot(page, page.locator('.ide-orp-main'), 'focus-agent');
  await page.keyboard.press('Enter');
  await expect(drawer(page)).toHaveCount(0);
  await expect(page.getByRole('tab', { name: /review/ })).toBeVisible();
});

// #194: « Confier à » beyond Ledge — the chosen mission's team, one started seat, and no seat at all.
test('« Nouvelle demande » to the mission\'s team: the radio waits for a mission, the footer names its lead', async ({ page }) => {
  const daemon = await boot(page);
  await board(page).getByRole('button', { name: '+ Nouvelle demande' }).click();
  const dialog = page.getByRole('dialog', { name: 'Nouvelle demande' });
  const team = dialog.getByRole('radio', { name: /^L’équipe de la mission/ });
  await expect(team).toBeDisabled();
  await dialog.getByRole('combobox', { name: 'Mission' }).selectOption({ label: 'Hold · lot 1' });
  await expect(team).toBeEnabled();
  await team.check();
  // The checkbox belongs to « Ledge » alone.
  await expect(dialog.getByRole('checkbox', { name: 'Me demander avant de lancer une équipe' })).toHaveCount(0);
  await expect(dialog.locator('.orb-dlg-f')).toContainText('Envoyée au responsable de « Hold · lot 1 »');
  await dialog.getByRole('radiogroup', { name: 'Urgence' }).getByRole('radio', { name: 'Urgente' }).click();
  await dialog.getByRole('textbox', { name: 'Demande' }).fill('Ajouter les miniatures au scan suivant.');
  await shot(page, dialog, 'dialog-team-dark');
  // « Ledge choisit » again: the request falls back to Ledge.
  await dialog.getByRole('combobox', { name: 'Mission' }).selectOption('');
  await expect(dialog.getByRole('radio', { name: /^Ledge/ })).toBeChecked();
  await dialog.getByRole('combobox', { name: 'Mission' }).selectOption({ label: 'Hold · lot 1' });
  await dialog.getByRole('radio', { name: /^L’équipe de la mission/ }).check();
  await page.keyboard.press('Control+Enter');
  await expect(dialog).toHaveCount(0);
  expect(daemon.received.filter(m => m.type === 'openrig.request')).toEqual([expect.objectContaining({ target: { kind: 'mission', id: 'hold-lot-1' }, mission: 'hold-lot-1', urgency: 'urgent', askBeforeTeam: false })]);
});

test('« Nouvelle demande » to one agent: the started seats only, the footer names the one picked', async ({ page }) => {
  const daemon = await boot(page);
  await board(page).getByRole('button', { name: '+ Nouvelle demande' }).click();
  const dialog = page.getByRole('dialog', { name: 'Nouvelle demande' });
  await dialog.getByRole('radio', { name: /^Un agent précis/ }).check();
  const agent = dialog.getByRole('combobox', { name: 'Agent' });
  await expect(agent.getByRole('option')).toHaveText(['dev-build@hold-dev', 'orch-lead@hold-dev']);
  await expect(dialog.locator('.orb-dlg-f')).toContainText('Envoyée à dev-build@hold-dev');
  await agent.selectOption('orch-lead@hold-dev');
  await expect(dialog.locator('.orb-dlg-f')).toContainText('Envoyée à orch-lead@hold-dev');
  await dialog.getByRole('textbox', { name: 'Demande' }).fill('Relire la PR #12 avant ce soir.');
  await shot(page, dialog, 'dialog-seat-dark');
  await dialog.getByRole('button', { name: 'Envoyer' }).click();
  await expect(dialog).toHaveCount(0);
  expect(daemon.received.filter(m => m.type === 'openrig.request')).toEqual([expect.objectContaining({ target: { kind: 'seat', seat: 'orch-lead@hold-dev' }, mission: null, askBeforeTeam: false })]);
});

test('« Nouvelle demande » with no agent running: the radio and the list are disabled, « Aucun agent démarré »', async ({ page }) => {
  await boot(page, { noSeat: true });
  await board(page).getByRole('button', { name: '+ Nouvelle demande' }).click();
  const dialog = page.getByRole('dialog', { name: 'Nouvelle demande' });
  await expect(dialog.getByRole('radio', { name: /^Un agent précis/ })).toBeDisabled();
  const agent = dialog.getByRole('combobox', { name: 'Agent' });
  await expect(agent).toBeDisabled();
  await expect(agent).toHaveText('Aucun agent démarré');
  await expect(dialog.getByRole('radio', { name: /^Ledge/ })).toBeChecked();
  await shot(page, dialog, 'dialog-noseat-dark');
});

// The archive (docs/mockups/ledge-openrig-board-archive.md, Guillaume (a)).
for (const theme of ['dark', 'light'] as const) {
  test(`${theme}: « Archives » — tasks out of Livré by day, search, drawer, the delay`, async ({ page }) => {
    await boot(page, { theme, archive: true });
    const archives = board(page).getByRole('button', { name: 'Archives' });
    await archives.click();
    await expect(archives).toHaveAttribute('aria-pressed', 'true');
    await expect(board(page).getByRole('grid')).toBeHidden();
    const list = board(page).getByRole('list', { name: 'Tâches archivées' });
    await expect(list.getByRole('listitem')).toHaveCount(10);
    await expect(board(page).getByText('10 tâches sorties de Livré')).toBeVisible();
    // The youngest one ended 27 hours before today at 15:00 (ARCHIVE_NOW): always yesterday.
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

// #217, its acceptance walkthrough: one request from « Nouvelle demande » to « Livré », the queue moving under it as in the real trial
// (`walk`). Each state has its own test above; this one checks that they follow each other on the same card and in the same open panel.
for (const theme of ['dark', 'light'] as const) for (const width of [1920, 820]) {
  test(`${theme}, ${width} px: one request followed to its end`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width, height: width === 820 ? 900 : 1080 });
    const pending = (command: string) => ({ kind: 'permission' as const, text: command, tool: 'Bash', source: 'hook' as const, whole: true as const });
    const seat = (name: string, command?: string): Session => session(name, { name, title: name, state: command ? 'waiting_permission' : 'working', rig: { seat: `${name}@hold-dev`, name: 'hold-dev' }, ...(command ? { pending: pending(command) } : {}) });
    const daemon = await boot(page, { theme, asks: [], sessions: [seat('qa'), seat('dev-build')] });
    const p = drawer(page), need = p.locator('.orb-need'), mine = cardOf(page, WALK.title), column = (n: number) => board(page).getByRole('gridcell').nth(n);
    const [TODO, WAITING, RUNNING, DELIVERED] = [0, 1, 2, 3] as const;
    let i = 0;
    const at = (where: Locator, name: string) => shot(page, where, `walk-${String(++i).padStart(2, '0')}-${name}-${width}-${theme}`);
    const main = page.locator('.ide-orp-main');
    /** The card is the only one of its mission, in this column, and the menu counts what waits for the person. */
    const isIn = async (col: number, state: string, waiting: number) => {
      await expect(mine).toHaveCount(1);
      await expect(column(col).locator('.kc').filter({ hasText: WALK.title })).toHaveCount(1);
      await expect(mine.locator('.kc-state > span').first()).toHaveText(state);
      await expect(menu(page).getByRole('button', { name: /^Missions/ })).toHaveText(new RegExp(`^Missions\\s*${waiting}$`));
    };

    // The request leaves with no mission chosen: the daemon makes one, and its card waits for the coordinator.
    await board(page).getByRole('button', { name: '+ Nouvelle demande' }).click();
    const dialog = page.getByRole('dialog', { name: 'Nouvelle demande' });
    await dialog.getByRole('textbox', { name: 'Demande' }).fill(WALK.request);
    await dialog.getByRole('button', { name: 'Envoyer' }).click();
    await expect(dialog).toHaveCount(0);
    const [sent] = daemon.received.filter(m => m.type === 'openrig.request');
    expect(sent).toMatchObject({ target: { kind: 'coordinator' }, mission: null, text: WALK.request });
    const id = `qitem-ledge-req-${(sent as { id: string }).id}`;
    const now = (step: WalkStep) => daemon.rows(walk(step, id));
    now('sent');
    await isIn(WAITING, 'À prendre', 0);

    // Two agents at once, one card: « En cours », both named in the panel, which stays open from here on.
    now('parallel');
    await isIn(RUNNING, 'En cours', 0);
    await expect(mine.locator('.kc-w')).toHaveText('Écrire le fichier CSV');
    await mine.getByRole('button', { name: /^Détails/ }).click();
    await expect(p.locator('.orb-doing')).toHaveText([/^qa.*Tester l’export dans Chrome$/, /^dev-build.*Écrire le fichier CSV$/]);
    await expect(p).toContainText('Responsable · orch-lead');
    await expect(p.getByRole('button', { name: 'Voir toutes les tâches (3)' })).toBeVisible();
    await expect(need).toHaveCount(0);
    await at(main, 'deux-taches');

    // One of them stops on a permission while the other works: the mission is « À toi », and what blocks stays in sight on each tab.
    daemon.upsert(seat('qa', WALK.run));
    now('permission');
    await isIn(TODO, 'Autorisation', 1);
    await expect(p.locator('.orb-doing')).toHaveText([/^dev-build/]);
    for (const name of ['Activité', 'Livrables', 'Demande']) {
      await p.getByRole('tab', { name }).click();
      await expect(p.getByRole('tab', { name })).toHaveAttribute('aria-selected', 'true');
      await expect(need).toBeInViewport({ ratio: 1 });
      await expect(need.locator('pre')).toHaveText(WALK.run);
      await expect(need.getByRole('button', { name: 'Autoriser une fois' })).toBeInViewport({ ratio: 1 });
      await at(p, `bloquee-${name.toLowerCase().replace('é', 'e')}`);
    }
    await expect(p.getByRole('tabpanel')).toContainText(WALK.request);

    // One click on the card's agent: its session, on the very request. Then back to the board as it was left.
    await p.getByRole('button', { name: 'Fermer' }).click();
    await at(main, 'a-toi');
    await mine.getByRole('button', { name: 'Ouvrir la session de qa' }).click();
    await expect(page.getByRole('tab', { name: /^qa/ })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByText(WALK.run).first()).toBeVisible();
    await at(page.locator('.ide'), 'session');
    await page.getByRole('tab', { name: /OpenRig/ }).click();
    await mine.getByRole('button', { name: /^Détails/ }).click();

    // Allowed once: « En attente » until qa is seen at work, though dev-build never stopped.
    const answers = () => daemon.received.filter(m => m.type === 'openrig.answer').map(m => ({ qitemId: (m as { qitemId: string }).qitemId, answer: (m as { answer: unknown }).answer }));
    await need.getByRole('button', { name: 'Autoriser une fois' }).click();
    await expect.poll(answers).toEqual([{ qitemId: 'ask-permission', answer: { kind: 'choice', questionId: 'permission', optionId: 'allow' } }]);
    daemon.upsert(seat('qa'));
    now('allowed');
    await isIn(WAITING, 'Autorisé une fois', 0);
    await expect(need).toHaveText('Autorisé une fois · qaLa reprise n’est pas encore confirmée.');
    await at(main, 'autorisee');
    now('resumed');
    await isIn(RUNNING, 'En cours', 0);
    await expect(need).toHaveCount(0);
    await expect(p.locator('.orb-doing')).toHaveCount(2);
    // What was allowed stays said, with its command: in « Historique », and in « Demande » among the person's answers.
    const event = (text: string) => p.locator('.orb-event').filter({ hasText: text });
    const answer = (n: number) => p.getByRole('tabpanel').locator('section').filter({ has: page.getByRole('heading', { name: /^Ta réponse · \d\d:\d\d$/ }) }).nth(n);
    await p.getByRole('tab', { name: 'Demande' }).click();
    await expect(answer(0)).toHaveText(new RegExp(`Tu autorises cette commande une fois\\.${WALK.run.replaceAll('.', '\\.')}$`));
    await at(p, 'autorisee-demande');
    await p.getByRole('tab', { name: 'Activité' }).click();
    await expect(event('Tu autorises cette commande une fois.')).toContainText(WALK.run);
    await at(p, 'autorisee-historique');

    // The other agent asks for more than was wanted: refused, and nothing says that it was done.
    daemon.upsert(seat('dev-build', WALK.push));
    now('second');
    await isIn(TODO, 'Autorisation', 1);
    await expect(need.locator('pre')).toHaveText(WALK.push);
    await expect(need.getByRole('button', { name: 'Refuser' })).not.toHaveAttribute('aria-disabled', 'true');
    await need.getByRole('button', { name: 'Refuser' }).click();
    await expect.poll(answers).toHaveLength(2);
    expect(answers()[1]).toEqual({ qitemId: 'ask-second', answer: { kind: 'choice', questionId: 'permission', optionId: 'deny' } });
    daemon.upsert(seat('dev-build'));
    now('refused');
    await isIn(WAITING, 'Refusé', 0);
    await expect(need).toHaveText('Refusé · dev-buildLa reprise n’est pas encore confirmée.');
    await at(main, 'refusee');
    now('again');
    await isIn(RUNNING, 'En cours', 0);
    await p.getByRole('button', { name: 'Fermer' }).click();

    // A task its agent made without the mission has a card of its own, attached from that card to the request's mission.
    const help = cardOf(page, 'Écrire la page d’aide de l’export');
    await help.getByRole('button', { name: /^Sans mission/ }).click();
    await help.getByRole('combobox', { name: 'Mission' }).selectOption({ label: WALK.title });
    await at(main, 'rattacher');
    await help.getByRole('button', { name: 'Rattacher' }).click();
    await expect(help).toHaveCount(0);
    expect(daemon.received.filter(m => m.type === 'openrig.attach')).toEqual([expect.objectContaining({ qitemId: 'qitem-csv-help', mission: WALK.mission })]);
    now('attached');
    await expect(board(page).getByText(`Tâche rattachée à « ${WALK.title} ».`)).toBeVisible();
    await mine.getByRole('button', { name: /^Détails/ }).click();
    await expect(p.locator('.orb-doing')).toHaveCount(3);
    await expect(event('Tu refuses la commande.')).toContainText(WALK.push);
    await expect(p.locator('.orb-event').first()).toContainText('Tu rattaches « Écrire la page d’aide de l’export » à cette mission.');
    await p.getByRole('button', { name: 'Voir toutes les tâches (4)' }).click();
    await at(p, 'trois-taches');

    // qa hands its work back without the mission's tag: still this card, and a finished task delivers nothing.
    now('returned');
    await isIn(RUNNING, 'En cours', 0);
    await expect(p.locator('.orb-doing')).toHaveCount(2);
    await expect(p.locator('.orb-event').first()).toContainText('qa confie « Tests de l’export faits » à orch-lead.');

    // Everything is done: « Livré », and the result, sent to the person in a row of its own, is read whole in green on top of the
    // panel (suivi des demandes 1A); « Livrables » keeps the deliverables.
    now('delivered');
    await isIn(DELIVERED, 'Livré', 0);
    await expect(mine.locator('.kc-w')).toHaveText('Résultat · PR #21 ouverte, CI verte.');
    await expect(p.locator('.orb-doing')).toHaveCount(0);
    await expect(p.getByRole('region', { name: 'Terminées' }).locator('.orb-work')).toHaveCount(4);
    const report = p.getByRole('region', { name: 'Résultat' });
    await expect(report).toContainText('le fichier s’ouvre dans Excel');
    await expect(report.getByRole('table')).toBeVisible();
    await at(p, 'livree-activite');
    await p.getByRole('tab', { name: 'Livrables' }).click();
    await expect(p.getByRole('tabpanel')).toContainText('PR #21 · Ouverte, pas encore fusionnée');
    await at(p, 'livree-livrables');
    await expect(p.getByRole('button', { name: 'Relancer' })).toBeVisible();
    await p.getByRole('tab', { name: 'Demande' }).click();
    await expect(p.getByRole('tabpanel')).toContainText(WALK.request);
    await expect(answer(1)).toContainText(`Tu refuses la commande.${WALK.push}`);
    await at(p, 'livree-demande');
    await p.getByRole('button', { name: 'Fermer' }).click();
    await mine.scrollIntoViewIfNeeded();
    await at(main, 'livree');
  });
}

// Suivi des demandes (docs/mockups/ledge-suivi-demandes.html, cards 2, 4, 5 a): the latest news on a card, the request left « À prendre »
// over 5 min and its panel, the rig after the seat, a delivered result. Captures only, with SHOTS=<dir>.
for (const lang of ['fr', 'en'] as const) for (const theme of ['dark', 'light'] as const) {
  test(`suivi des demandes, ${lang}, ${theme}`, async ({ page }) => {
    test.skip(!process.env.SHOTS, 'captures only: SHOTS=<dir>');
    const COORD = 'coord-agent@ledge';
    await boot(page, { theme, lang, cards: {
      h3: { news: { id: 'n1', by: COORD, title: lang === 'fr' ? 'Confiée à hold-dev, la maquette arrive demain matin' : 'Given to hold-dev, the mockup comes tomorrow morning', at: new Date().toISOString() }, updates: 1 },
      l7: { lead: COORD, holder: { seat: COORD, activity: 'idle' } }
    } });
    await shot(page, board(page), `suivi-board-${lang}-${theme}`);
    await cardOf(page, 'Captures du site').getByRole('button', { name: /^(Détails|Details)/ }).click();
    await expect(drawer(page).locator('.orb-need.stall')).toBeVisible();
    await shot(page, drawer(page), `suivi-late-${lang}-${theme}`);
  });
}

// Ouvrir les maquettes, card 3 · A (docs/mockups/ledge-ouvrir-maquettes.html): the board's card shows no « ▣ »; its panel says « ▣ 2 » on Livrables, the mockups first.
const MK = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const MOCKUPS = [
  { path: '/home/me/ledge/docs/mockups/ledge-export-historique.html', name: 'ledge-export-historique.html', kind: 'html', source: 'evidence', seat: 'dev@ledge-dev', ref: 'docs/mockups/ledge-export-historique.html', url: 'http://127.0.0.1:47831/mockup/k/ledge-export-historique.html', at: MK(12) },
  { path: '/home/me/ledge/docs/mockups/ledge-export-historique-s2-dark-fr.png', name: 'ledge-export-historique-s2-dark-fr.png', kind: 'png', source: 'evidence', seat: 'dev@ledge-dev', ref: 'docs/mockups/ledge-export-historique-s2-dark-fr.png', url: 'http://127.0.0.1:47831/mockup/k/ledge-export-historique-s2-dark-fr.png', at: MK(9) }
];
const MK_DETAIL = { l2: { thread: [], history: [], mockups: MOCKUPS, proofs: [{ kind: 'branch', label: 'docs/export-historique', ref: 'branch:docs/export-historique' }, ...MOCKUPS.map(m => ({ kind: 'evidence', label: m.ref, ref: m.ref }))] } };
for (const theme of ['dark', 'light'] as const) for (const lang of ['fr', 'en'] as const) {
  test(`mockups on a mission card: « ▣ 2 » only in its panel, ${lang}, ${theme}`, async ({ page }) => {
    await boot(page, { theme, lang, mockups: true, cards: { l2: { mockups: 2 } }, details: MK_DETAIL });
    const c = cardOf(page, 'Bloc de code qui dépasse à 1280 px');
    await expect(c).not.toContainText('▣');
    await shot(page, c, `mk-card-${lang}-${theme}`);
    await c.getByRole('button', { name: /^(Détails|Details)/ }).click();
    const tab = drawer(page).getByRole('tab', { name: lang === 'fr' ? 'Livrables' : 'Deliverables' });
    await expect(tab.locator('.orb-mk')).toHaveText('▣ 2');
    await tab.click();
    await expect(drawer(page).getByRole('region', { name: lang === 'fr' ? 'Maquettes' : 'Mockups' })).toBeVisible();
    await drawer(page).locator('.mk-row').first().hover();
    await expect(drawer(page).getByRole('button', { name: lang === 'fr' ? 'Ouvrir dans Ledge' : 'Open in Ledge' }).first()).toBeVisible();
    await shot(page, drawer(page), `mk-livrables-${lang}-${theme}`);
  });
}
