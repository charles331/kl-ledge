import type { Page, TestInfo } from '@playwright/test';
import type { DaemonInfo, OpenRigInfra, OpenRigState, OpenRigUpdateRun, OpenRigUpdateView } from '@ledge/protocol';
import { test, expect, seedAtelier } from './fixtures';
import { fakeDaemon, twoProjects, type FakeInfra } from './daemon';
import { realFonts } from './fonts';
import { ideReady } from './ide';

// OpenRig's update and backups on Infrastructure (#164, lot 2) in every state of docs/mockups/ledge-openrig-screens-complete.html
// (`#infra-maj*`, `#infra-sauvegardes`, `#set-page`) and in those the mockup lacks, dark and light. Each state is checked (nothing cut,
// nothing overflowing) and its picture goes to the test's output folder, to be read beside the mockup's.
test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, reducedMotion: 'reduce', timezoneId: 'Europe/Paris', locale: 'fr-FR' });

const NOW = '2026-12-22T14:32:00+01:00', at = (x: string) => Date.parse(`2026-${x}:00+01:00`);
const seats = (n: number, working: number) => Array.from({ length: n }, (_, i) => ({ logicalId: `s${i}`, session: `s${i}@ledge-dev`, runtime: 'claude-code', model: null, sessionStatus: 'running', lifecycleState: 'running', activity: i < working ? 'running' : 'idle', stopped: false, work: 0 }));
const NEWER = { installed: true, version: '0.8.3', daemon: { state: 'running', port: 7433, pid: 42, startedAt: '2026-12-22T12:28:00+01:00' }, kernel: { state: 'stopped' }, at: NOW,
  rigs: [{ id: 'dev', name: 'ledge-dev', status: 'running', lifecycleState: 'running', seats: 9, running: 9, attention: 0, uptime: null, snapshot: null, nodes: seats(9, 2) }] } as unknown as OpenRigState;
const OLDER: OpenRigState = { ...NEWER, version: '0.8.1' };
const STOPPED: OpenRigState = { ...OLDER, daemon: { state: 'stopped' }, rigs: [] };
const SILENT: OpenRigState = { ...OLDER, daemon: { state: 'unknown' }, rigs: [] };
const INFRA: OpenRigInfra = { at: NOW, system: 'wsl2', supervision: { kind: 'unit', unitInstalled: true, pid: 42 }, daemon: { state: 'ready', lagMs: 4.2, node: 'v24.15.0' }, tmux: { state: 'ok', sessions: 9, inLedge: false }, health: { findings: [], stuckOpen: 0 }, failed: [] };

const B1 = { id: 'ledge-20261221T165800Z', at: at('12-21T17:58'), bytes: 38e6, by: 'ledge' as const, from: '0.7.7', to: '0.8.1', deletable: true };
const B2 = { id: 'openrig.sqlite.bak', at: at('11-02T16:54'), bytes: 5.4e6, by: 'hand' as const, deletable: true };
const SAVED = { id: 'ledge-20261222T131200Z', at: at('12-22T14:12'), bytes: 65e6, by: 'ledge' as const, from: '0.8.1', to: '0.8.3', deletable: false };
const ASIDE = { id: 'aside-20261222T132000Z', at: at('12-22T14:20'), bytes: 66e6, by: 'aside' as const, deletable: true };
const CALM: OpenRigUpdateView = { installed: '0.8.3', running: '0.8.3', latest: '0.8.3', checkedAt: at('12-22T13:32'), available: false, notify: true, backups: [B1, B2], bytes: 43.4e6 };
const NEW: OpenRigUpdateView = { ...CALM, installed: '0.8.1', running: '0.8.1', available: true };
type Step = OpenRigUpdateRun['steps'][number];
const steps = (...s: [Step['state'], Partial<Step>?][]): Step[] => ['prepare', 'stop', 'backup', 'install', 'start'].map((id, n) => ({ id, state: s[n]?.[0] ?? 'waiting', ...s[n]?.[1] }));
const RUN: OpenRigUpdateRun = { from: '0.8.1', to: '0.8.3', startedAt: at('12-22T14:10'), phase: 'running', allowed: [], backupId: SAVED.id, steps: steps(['done', { ms: 41_000 }], ['done', { ms: 6000 }], ['done', { ms: 2000 }], ['running']) };
const during = (o: Partial<OpenRigUpdateRun>, v: Partial<OpenRigUpdateView> = {}): OpenRigUpdateView => ({ ...NEW, backups: [SAVED, B1, B2], bytes: 230e6, run: { ...RUN, ...o }, ...v });
const ALL = steps(['done'], ['done'], ['done'], ['done'], ['done']);
const NPM = { phase: 'failed' as const, reason: 'install_failed', output: 'npm error code ENOTFOUND', steps: steps(['done'], ['done'], ['done'], ['failed', { detail: 'npm error code ENOTFOUND' }]) };
const START = { phase: 'start_failed' as const, reason: 'no_answer', allowed: ['retryStart', 'comeBack'] as OpenRigUpdateRun['allowed'], steps: steps(['done'], ['done'], ['done'], ['done'], ['failed', { ms: 240_300 }]) };
const HALF = { ...START, reason: 'return_failed', detail: 'not_found', halfReturned: true as const, allowed: ['comeBack'] as OpenRigUpdateRun['allowed'], kept: { backup: SAVED.id, aside: ASIDE.id } };
const STUCK = { phase: 'stuck' as const, steps: NPM.steps };
const COMMAND = 'npm i -g --prefix /home/me/.npm-global @openrig/cli@0.8.1';

type Theme = 'dark' | 'light';
interface Scene { view: OpenRigUpdateView; state?: OpenRigState }
const orp = (page: Page) => page.locator('.ide-orp');
const menu = (page: Page) => page.locator('.ide-orp-side');
const card = (page: Page) => orp(page).locator('[data-card=updates]');
const dialog = (page: Page) => page.getByRole('dialog');

async function open(page: Page, theme: Theme, o: Scene, lang = 'fr') {
  await page.clock.setFixedTime(new Date(NOW));
  await seedAtelier(page);
  await page.addInitScript(([t, l]) => { try { localStorage.setItem('desktop.lang', l!); localStorage.setItem('desktop.theme', t!); } catch { /* ignore */ } }, [theme, lang]);
  await realFonts(page);
  const extras: Parameters<typeof fakeDaemon>[2] & FakeInfra = {
    projects: twoProjects, machines: [{ id: 'local', label: 'Laptop' }], openrig: o.state ?? OLDER, infra: { infra: INFRA }, openrigLog: { text: '14:31:02  daemon starting' }, update: o.view,
    daemon: { version: '0.83.1', install: 'npm', systemd: true, openrig: true, openrigInfra: true, openrigUpdate: true, openrigRig: true, ping: true } as DaemonInfo
  };
  const daemon = await fakeDaemon(page, [], extras);
  await page.goto('/');
  await ideReady(page);
  await page.getByRole('navigation').getByRole('button', { name: /Rigs OpenRig|OpenRig rigs/ }).first().click();
  await infrastructure(page);
  await page.evaluate(() => document.fonts.ready);
  return { extras, daemon };
}
async function infrastructure(page: Page) {
  await menu(page).getByRole('button', { name: /^Infrastructure/ }).click();
  await expect(card(page)).toBeVisible();
}
/** Nothing overflows sideways, no pill or button is cut, nothing leaves its card. */
async function clean(page: Page) {
  expect(await page.evaluate(() => {
    const out: string[] = [], wide = (e: Element) => e.scrollWidth - e.clientWidth > 1;
    if (document.documentElement.scrollWidth > innerWidth) out.push('the page scrolls sideways');
    for (const e of document.querySelectorAll('.ide-orp-main, .inf-card, .inf-dialog, .inf-steps li, .inf-it, .set-openrig')) if (wide(e)) out.push(`overflows: ${e.className} ${e.textContent}`);
    for (const e of document.querySelectorAll('.ide-orp button, .inf-pill, .inf-dialog button')) if (wide(e)) out.push(`cut: ${e.textContent}`);
    for (const c of document.querySelectorAll('.inf-card, .inf-dialog')) {
      const box = c.getBoundingClientRect();
      for (const e of c.querySelectorAll('button, .inf-pill, dd, p, code, li')) { const r = e.getBoundingClientRect(); if (r.right > box.right + 1 || r.left < box.left - 1) out.push(`leaves its box: ${e.textContent}`); }
    }
    return out;
  })).toEqual([]);
}
/** Each scene in turn, on one page. */
function scenes(page: Page, info: TestInfo, theme: Theme, extras: Awaited<ReturnType<typeof open>>['extras']) {
  const shot = async (name: string, where = card(page)) => { await clean(page); await where.screenshot({ path: info.outputPath(`${name}-${theme}.png`), animations: 'disabled' }); };
  const show = async (o: Scene) => { extras.update = o.view; extras.openrig = o.state ?? OLDER; await page.reload(); await infrastructure(page); };
  return { shot, show };
}

for (const theme of ['dark', 'light'] as const) {
  test(`the card, ${theme}`, async ({ page }, info) => {
    test.setTimeout(120_000);
    const { extras } = await open(page, theme, { view: CALM, state: NEWER });
    const { shot, show } = scenes(page, info, theme, extras);
    await expect(card(page)).toContainText('43 Mo, 2 sauvegardes');
    await shot('carte-calme');
    await show({ view: NEW });
    await expect(orp(page).locator('[data-card]').first()).toHaveAttribute('data-card', 'updates');
    await expect(menu(page).locator('.ide-orp-nd')).toHaveClass(/warn/);
    await shot('carte-dispo'); await shot('infra-maj', orp(page));
    await show({ view: CALM, state: { ...STOPPED, version: '0.8.3' } });
    await expect(card(page)).toContainText('avant l’arrêt');
    await shot('carte-arrete'); await shot('infra-arrete', orp(page));
    const others: [string, Scene, RegExp][] = [
      ['carte-non-verifie', { view: { ...CALM, checkFailed: true }, state: NEWER }, /n’a pas répondu/],
      ['carte-refus', { view: { ...NEW, refused: 'not_npm', command: COMMAND } }, /npm ne l’a pas installé/],
      ['carte-cours', { view: during({}), state: STOPPED }, /Installation de la 0\.8\.3…/],
      ['carte-regler', { view: during(START), state: STOPPED }, /ne démarre pas/],
      ['carte-echec', { view: during(NPM) }, /n’a pas abouti/]
    ];
    for (const [name, scene, says] of others) { await show(scene); await expect(card(page)).toContainText(says); await shot(name); }
    await menu(page).getByRole('button', { name: 'Réglages OpenRig' }).click();
    await expect(page.getByRole('checkbox', { name: 'Me signaler une nouvelle version' })).toBeChecked();
    await shot('reglage', page.locator('.set-openrig'));
  });

  test(`the dialogs, ${theme}`, async ({ page }, info) => {
    test.setTimeout(180_000);
    const { extras, daemon } = await open(page, theme, { view: CALM });
    const { shot, show } = scenes(page, info, theme, extras);
    const DETAIL = 'Voir le détail';
    const all: [string, Scene, string, string | RegExp][] = [
      ['maj-oui', { view: NEW }, 'Mettre à jour…', /Les 9 sièges continuent dans tmux ; 2 travaillent en ce moment/],
      ['maj-oui-arrete', { view: NEW, state: STOPPED }, 'Mettre à jour…', 'déjà arrêté'],
      ['maj-cours', { view: during({}), state: STOPPED }, 'Voir les étapes', 'Installation de la 0.8.3…'],
      ['maj-inconnu', { view: during({ phase: 'unknown' }), state: STOPPED }, 'Voir les étapes', 'plus récent'],
      ['maj-echec', { view: during(NPM) }, DETAIL, 'npm : réseau injoignable'],
      ['maj-echec-remise', { view: during({ ...NPM, dataReturned: { aside: ASIDE.id } }, { backups: [ASIDE, SAVED, B1] }) }, DETAIL, 'à la date du 22 décembre, 14:20'],
      ['maj-echec-muet', { view: during(NPM), state: SILENT }, DETAIL, 'mais ne répond pas'],
      ['maj-echec-main', { view: during({ phase: 'failed', reason: 'changed_by_hand', detail: '0.8.2', dataReturned: { aside: ASIDE.id }, steps: [] }, { installed: '0.8.2', running: '0.8.2', backups: [ASIDE, SAVED] }) }, DETAIL, 'a été remise'],
      ['maj-non-arrete', { view: during({ phase: 'failed', reason: 'not_stopped', detail: 'pid 123', steps: steps(['done'], ['failed']) }) }, DETAIL, 'pid 123'],
      ['maj-retour', { view: during(START), state: STOPPED }, DETAIL, 'aucune réponse après 4 min'],
      ['maj-retour-attente', { view: during({ ...START, allowed: [] }), state: SILENT }, DETAIL, 'finit d’arrêter'],
      ['maj-retour-cours', { view: during({ ...START, phase: 'returning', allowed: [] }), state: STOPPED }, 'Voir les étapes', 'Remise de la 0.8.1'],
      ['maj-moitie', { view: during(HALF), state: STOPPED }, DETAIL, 'la sauvegarde n’est plus là'],
      ['maj-revenu', { view: during({ ...START, phase: 'returned', allowed: [], dataReturned: { aside: ASIDE.id } }, { backups: [ASIDE, SAVED, B1] }) }, DETAIL, 'OpenRig 0.8.1 relancé'],
      ['maj-npm', { view: during({ ...STUCK, reason: 'npm_running' }), state: STOPPED }, DETAIL, 'npm travaille encore'],
      ['maj-paquet', { view: during({ ...STUCK, reason: 'put_back_failed' }, { command: COMMAND }), state: STOPPED }, DETAIL, COMMAND],
      ['maj-illisible', { view: during({ phase: 'stuck', reason: 'journal_unreadable', detail: 'no_database', steps: [] }), state: STOPPED }, DETAIL, 'Remets-la à la main']
    ];
    for (const [name, scene, button, says] of all) {
      await show(scene);
      await card(page).getByRole('button', { name: button }).click();
      await expect(dialog(page)).toContainText(says);
      await shot(name, dialog(page));
      if (name === 'maj-oui') await shot('maj-oui-ecran', page.locator('body'));
      if (name === 'maj-echec') { await dialog(page).getByRole('button', { name: 'Voir le journal' }).click(); await expect(dialog(page)).toContainText('✗ npm error'); await shot('journal-npm', dialog(page)); }
      if (name === 'maj-retour') { await dialog(page).getByRole('button', { name: 'Revenir à 0.8.1…' }).click(); await expect(dialog(page)).toContainText('Les skills'); await shot('maj-retour-question', dialog(page)); }
    }
    // Followed to its end with the dialog open.
    await show({ view: during({}), state: STOPPED });
    await card(page).getByRole('button', { name: 'Voir les étapes' }).click();
    extras.openrig = NEWER;
    extras.update = { ...CALM, backups: [SAVED, B1, B2], run: { ...RUN, phase: 'done', steps: ALL } };
    daemon.push({ type: 'openrig.updateChanged', view: extras.update });
    await expect(dialog(page)).toContainText('OpenRig 0.8.3 est installé');
    await shot('maj-fini', dialog(page));

    extras.updateAct = () => ({ result: 'no_space' });
    await show({ view: { ...CALM, backups: [ASIDE, SAVED, B1, B2], bytes: 296e6 }, state: NEWER });
    await card(page).getByRole('button', { name: 'Sauvegardes…' }).click();
    await expect(dialog(page)).toContainText('avant la 0.8.1 · 38 Mo');
    await shot('sauvegardes', dialog(page));
    await dialog(page).getByRole('button', { name: 'Supprimer…' }).nth(2).click();
    await shot('sauvegardes-supprimer', dialog(page));
    await page.keyboard.press('Escape');
    await dialog(page).getByRole('button', { name: 'Sauvegarder maintenant' }).click();
    await expect(dialog(page).getByRole('alert')).toContainText('pas assez de place');
    await shot('sauvegardes-echec', dialog(page));
  });

  test(`in English, ${theme}`, async ({ page }, info) => {
    test.setTimeout(120_000);
    const { extras } = await open(page, theme, { view: NEW }, 'en');
    const { shot, show } = scenes(page, info, theme, extras);
    await shot('en-carte');
    const all: [string, Scene, string, string][] = [
      ['en-oui', { view: NEW }, 'Update…', 'The 9 seats keep running in tmux; 2 are working right now.'],
      ['en-echec', { view: during(NPM) }, 'See the detail', 'npm: network unreachable'],
      ['en-retour', { view: during(START), state: STOPPED }, 'See the detail', 'no answer after 4 min'],
      ['en-moitie', { view: during(HALF), state: STOPPED }, 'See the detail', 'the backup is no longer there'],
      ['en-sauvegardes', { view: { ...CALM, backups: [ASIDE, SAVED, B1, B2], bytes: 296e6 }, state: NEWER }, 'Backups…', 'before 0.8.1 · 38 MB']
    ];
    for (const [name, scene, button, says] of all) {
      await show(scene);
      await card(page).getByRole('button', { name: button }).click();
      await expect(dialog(page)).toContainText(says);
      await shot(name, dialog(page));
    }
  });
}
