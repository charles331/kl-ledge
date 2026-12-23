import type { Locator, Page, TestInfo } from '@playwright/test';
import type { BoardCard, DaemonInfo, GateStatus, OpenRigInfra, OpenRigState, Session } from '@ledge/protocol';
import { test, expect, seedAtelier } from './fixtures';
import { fakeDaemon, fakeRemote, session, twoProjects, type FakeInfra } from './daemon';
import { realFonts } from './fonts';
import { ideReady } from './ide';

// OpenRig › Infrastructure (#164) drawn in every state of docs/mockups/ledge-openrig-screens-complete.html (`#infra-<state>`, `#set-page`)
// and in those the mockup lacks, dark and light, with the mockup's own figures. Each state is checked (nothing cut, nothing overflowing) and
// its picture goes to the test's output folder, to be read beside the mockup's.
test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, reducedMotion: 'reduce', timezoneId: 'Europe/Paris', locale: 'fr-FR' });

const NOW = '2026-12-22T14:32:00+01:00', YESTERDAY = '2026-12-21T18:40:00+01:00';
const node = (logicalId: string, rig: string, o: object = {}) => ({ logicalId, session: `${logicalId.replace('.', '-')}@${rig}`, runtime: 'claude-code', model: null, sessionStatus: 'running', lifecycleState: 'running', activity: 'idle', stopped: false, work: 0, ...o });
const rig = (name: string, nodes: ReturnType<typeof node>[], running = true) => ({ id: name, name, status: running ? 'running' : 'stopped', lifecycleState: running ? 'running' : 'stopped', seats: nodes.length, running: running ? nodes.length : 0, attention: 0, uptime: null, snapshot: null, nodes });
const STATE = {
  installed: true, version: '0.8.3', daemon: { state: 'running', port: 7433, pid: 567056, startedAt: '2026-12-22T12:28:00+01:00' }, kernel: { state: 'stopped' }, at: NOW,
  receiver: 'coord-agent@ledge', coordinator: { state: 'ready', runtime: 'claude-code', model: 'opus-5-5' },
  rigs: [rig('ledge', [node('coord.agent', 'ledge')]), rig('kernel', [], false),
    rig('ledge-dev', ['dev.front', 'dev.back', 'dev.lead', 'dev.ux', 'dev.review'].map(x => node(x, 'ledge-dev'))), rig('story-development', ['s.builder', 's.review', 's.qa'].map(x => node(x, 'story-development')))]
} as unknown as OpenRigState;
const STOPPED = { ...STATE, version: '0.8.1', daemon: { state: 'stopped' }, coordinator: undefined, rigs: [] } as unknown as OpenRigState;
const ABSENT = { installed: false, daemon: { state: 'unknown' }, kernel: { state: 'absent' }, rigs: [], at: NOW } as unknown as OpenRigState;
const INFRA: OpenRigInfra = {
  at: NOW, system: 'wsl2', supervision: { kind: 'unit', unitInstalled: true, pid: 567056 }, daemon: { state: 'ready', lagMs: 4.2, node: 'v24.15.0' }, tmux: { state: 'ok', sessions: 9, inLedge: false },
  health: { findings: [], stuckOpen: 0 },
  usage: { hours: 24, seats: [['dev-front@ledge-dev', 2_100_000], ['dev-lead@ledge-dev', 1_300_000], ['dev-back@ledge-dev', 1_000_000], ['s-builder@story-development', 700_000], ['s-review@story-development', 300_000]].map(([seat, tokens]) => ({ seat: seat as string, tokens: tokens as number })), unknown: 4 }, failed: []
};
const { daemon: _daemon, health: _health, usage: _usage, ...LEFT } = INFRA;
const DOWN: OpenRigInfra = { ...LEFT, supervision: { kind: 'none', unitInstalled: true }, tmux: { state: 'ok', sessions: 0, inLedge: false } };
const finding = (id: string, detector: string, summary: string, status: 'active' | 'indeterminate' = 'active', seat = 'dev-back@ledge-dev') => ({ id, detector, severity: 'warning' as const, status, summary, seat, rig: seat.split('@')[1]! });
const FINDINGS: OpenRigInfra = { ...INFRA, health: { stuckOpen: 0, findings: [
  finding('a', 'process.review-carousel', 'dev-back@ledge-dev has been reviewed 4 times without a change in the last 40 minutes'),
  finding('b', 'context.pressure', 'dev-back@ledge-dev is at 82% of its context window'),
  finding('c', 'governance.stale-directive', 'The directive followed by s-qa@story-development may be out of date', 'indeterminate', 's-qa@story-development')
] } };
const card = (id: string, o: Partial<BoardCard>): BoardCard => ({ id, column: 'waiting', kind: 'held', since: NOW, title: id, asks: [], updates: 0, ...o });
const WAKE = card('w', { waitsOn: { kind: 'wake', text: 'la CI', at: '2026-12-22T15:00:00+01:00' }, holder: { seat: 's-qa@story-development' } });
const STALLED = card('s', { kind: 'stalled', holder: { seat: 'dev-back@ledge-dev' } });
const BOARD = (gate: Partial<GateStatus> = {}, cards: BoardCard[] = [WAKE]) => ({ openrig: 'ok' as const, gate: { state: 'ready' as const, isDefault: true, appAnswers: true, lastEventAt: '2026-12-22T14:31:56+01:00', ...gate }, missions: [], cards,
  coordinator: { seat: 'coord-agent@ledge', state: 'ready' as const, handling: 0 } });
const seat = (id: string, name: string, address: string): Session => session(id, { name, rig: { seat: address, name: address.split('@')[1]! } } as Partial<Session>);
const SESSIONS = [seat('coord', 'Ledge', 'coord-agent@ledge'), seat('front', 'Dev front', 'dev-front@ledge-dev'), seat('back', 'Dev back', 'dev-back@ledge-dev'), seat('lead', 'Lead', 'dev-lead@ledge-dev'),
  seat('builder', 'Builder', 's-builder@story-development'), seat('review', 'Relecteur', 's-review@story-development'), seat('qa', 'QA', 's-qa@story-development')];
const LOG = ['14:02:11  daemon ready on 127.0.0.1:7433', '14:02:13  4 rigs read, 3 relaunched', '14:07:40  handoff delivered to dev-front@ledge-dev', '14:31:02  wake planned at 15:00 for qa@story-development'].join('\n');
const DAEMON = { version: '0.83.1', install: 'npm' as const, systemd: true, openrig: true, openrigAsks: true, openrigBoard: true, openrigInfra: true, openrigRig: true, ping: true };

type Theme = 'dark' | 'light';
interface Scene extends FakeInfra { state?: OpenRigState; board?: ReturnType<typeof BOARD>; daemon?: Partial<DaemonInfo>; act?: 'hold'; pc?: { state?: OpenRigState; daemon?: Partial<DaemonInfo> } & FakeInfra }
const orp = (page: Page) => page.locator('.ide-orp');
const menu = (page: Page) => page.locator('.ide-orp-side');
const part = (page: Page, id: string) => orp(page).locator(`[data-card=${id}]`).first();
const press = (page: Page, name: string | RegExp) => orp(page).getByRole('button', { name }).first().click();

async function open(page: Page, theme: Theme, o: Scene = {}) {
  await page.clock.setFixedTime(new Date(NOW));
  await seedAtelier(page);
  await page.addInitScript(t => { try { localStorage.setItem('desktop.lang', 'fr'); localStorage.setItem('desktop.theme', t); } catch { /* ignore */ } }, theme);
  await realFonts(page);
  const extras: Parameters<typeof fakeDaemon>[2] & FakeInfra = {
    projects: twoProjects, machines: [{ id: 'local', label: 'Laptop' }, { id: 'pc', label: 'PC du bureau', ssh: 'pc' }], openrig: o.state ?? STATE, daemon: { ...DAEMON, ...o.daemon } as DaemonInfo,
    board: { board: o.board ?? BOARD() }, ...(o.act ? { rigAct: () => 'hold' as const } : {}),
    infra: o.infra ?? { infra: INFRA }, openrigLog: { text: LOG }
  };
  await fakeDaemon(page, SESSIONS, extras);
  const pc = await fakeRemote(page, 'pc', [], { openrig: STATE, daemon: { ...DAEMON, ...o.pc?.daemon } as DaemonInfo, infra: { infra: INFRA }, board: { board: BOARD() }, ...(o.pc?.state ? { openrig: o.pc.state } : {}), ...(o.pc?.infra ? { infra: o.pc.infra } : {}) });
  if (!o.pc) pc.close();
  await page.goto('/');
  await ideReady(page);
  await page.getByRole('navigation', { name: 'Barre d’activité' }).getByRole('button', { name: 'Rigs OpenRig' }).click();
  await menu(page).getByRole('button', { name: /^Infrastructure/ }).click();
  await expect(orp(page).getByRole('heading', { name: 'Infrastructure' })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  return { extras, pc };
}
/** The other machine, chosen at the top. */
const onPc = (page: Page) => orp(page).getByRole('combobox').selectOption('pc');

/** Nothing overflows sideways, no pill or button is cut, nothing leaves its card. */
async function clean(page: Page) {
  const wrong = await page.evaluate(() => {
    const out: string[] = [];
    const wide = (e: Element) => e.scrollWidth - e.clientWidth > 1;
    if (document.documentElement.scrollWidth > innerWidth) out.push('the page scrolls sideways');
    for (const e of document.querySelectorAll('.ide-orp, .ide-orp-main, .ide-orp-top, .inf-cards, .inf-card, .orb-gate, .inf-dialog, .set-openrig, .ide-orp-side')) if (wide(e)) out.push(`overflows: ${e.className}`);
    for (const e of document.querySelectorAll('.ide-orp button, .inf-pill, .orb-pill, .inf-dialog button, .set-openrig button, .ide-orp-side button')) if (wide(e)) out.push(`cut: ${e.textContent}`);
    for (const c of document.querySelectorAll('.inf-card, .orb-gate')) {
      const box = c.getBoundingClientRect();
      for (const e of c.querySelectorAll('button, .inf-pill, .orb-pill, dd, p, h4')) { const r = e.getBoundingClientRect(); if (r.right > box.right + 1 || r.left < box.left - 1) out.push(`leaves its card: ${e.textContent}`); }
    }
    return out;
  });
  expect(wrong).toEqual([]);
}
const shooter = (page: Page, info: TestInfo, theme: Theme) => async (name: string, where: Locator | Page = orp(page)) => {
  await clean(page);
  await where.screenshot({ path: info.outputPath(`${name}-${theme}.png`), animations: 'disabled' });
};

for (const theme of ['dark', 'light'] as const) {
  test(`calme, ${theme}`, async ({ page }, info) => {
    await open(page, theme);
    const shot = shooter(page, info, theme);
    await expect(part(page, 'usage')).toContainText('4 sièges sans mesure');
    await expect(part(page, 'health')).toContainText('1 · QA à 15:00');
    await expect(orp(page).getByText(/à régler/)).toHaveCount(0);
    await expect(menu(page).locator('.ide-orp-nd')).toHaveCount(0);
    await shot('calme'); await shot('calme-window', page);
    for (const id of ['supervision', 'daemon', 'coordinator', 'machines', 'health', 'usage']) await shot(`zoom-${id}`, part(page, id));
  });

  test(`supervision, tmux alone in Ledge, ${theme}`, async ({ page }, info) => {
    const { extras } = await open(page, theme, { infra: { infra: { ...INFRA, supervision: { kind: 'ledge', unitInstalled: true, pid: 739600 } } } });
    const shot = shooter(page, info, theme);
    await expect(orp(page).getByText('1 point à régler')).toBeVisible();
    await expect(menu(page).locator('.ide-orp-nd')).toHaveClass(/bad/);
    await shot('supervision'); await shot('zoom-supervision-bad', part(page, 'supervision')); await shot('menu-red', menu(page));
    await press(page, 'Réparer et redémarrer OpenRig…');
    await shot('supervision-confirm');
    await press(page, 'Annuler');
    extras.infra = { infra: { ...INFRA, tmux: { state: 'ok', sessions: 9, inLedge: true } } };
    await page.reload();
    await menu(page).getByRole('button', { name: /^Infrastructure/ }).click();
    await expect(part(page, 'supervision')).toContainText('Redémarrer OpenRig ne le répare pas');
    await shot('supervision-tmux');
  });

  test(`arreter, ${theme}`, async ({ page }, info) => {
    await open(page, theme);
    const shot = shooter(page, info, theme);
    await press(page, 'Arrêter…');
    await expect(part(page, 'daemon')).toContainText('les réveils prévus (1, à 15:00)');
    await shot('arreter'); await shot('zoom-arreter', part(page, 'daemon'));
  });

  test(`arrete, starting, ${theme}`, async ({ page }, info) => {
    const { extras } = await open(page, theme, { state: STOPPED, infra: { infra: DOWN }, act: 'hold' });
    const shot = shooter(page, info, theme);
    await expect(orp(page).locator('[data-card]').first()).toHaveAttribute('data-card', 'daemon');
    await expect(menu(page).locator('.ide-orp-nd')).toHaveClass(/off/);
    await shot('arrete'); await shot('zoom-arrete', part(page, 'daemon')); await shot('menu-hollow', menu(page));
    await press(page, 'Démarrer OpenRig');
    await expect(part(page, 'daemon')).toContainText('démarre');
    await expect(page.locator('body')).not.toContainText('arrêté');
    await expect(page.getByRole('button', { name: 'Démarrer OpenRig' })).toHaveCount(0);
    await shot('starting-asked');
    extras.openrig = { ...STATE, coordinator: { state: 'starting' } } as OpenRigState;
    extras.infra = { infra: { ...LEFT, daemon: { state: 'starting', node: 'v24.15.0' }, failed: [] } };
    await page.reload();
    await menu(page).getByRole('button', { name: /^Infrastructure/ }).click();
    await expect(part(page, 'health')).toContainText('à lire dans un instant');
    await shot('starting');
  });

  test(`hover, every filled or red button, ${theme}`, async ({ page }, info) => {
    const { extras } = await open(page, theme, { state: STOPPED, infra: { infra: DOWN } });
    const shot = shooter(page, info, theme);
    /** The text's contrast with what is painted behind it, under the mouse. */
    const readable = async (button: Locator, name: string, card: Locator) => {
      await button.hover();
      const ratio = await button.evaluate(el => {
        const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
        const view = el.ownerDocument.defaultView!, layers: string[] = [];
        for (let e: Element | null = el; e; e = e.parentElement) layers.unshift(view.getComputedStyle(e).backgroundColor);
        const light = () => { const [r, g, b] = [...c.getImageData(0, 0, 1, 1).data].map(v => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!; };
        for (const l of layers) { c.fillStyle = l; c.fillRect(0, 0, 1, 1); }
        const back = light();
        c.fillStyle = view.getComputedStyle(el).color; c.fillRect(0, 0, 1, 1);
        const ink = light();
        return (Math.max(back, ink) + 0.05) / (Math.min(back, ink) + 0.05);
      });
      await shot(`hover-${name}`, card);
      expect.soft(ratio, name).toBeGreaterThan(4.5);
    };
    const inPage = (name: string | RegExp) => orp(page).getByRole('button', { name }).first();
    await readable(inPage('Démarrer OpenRig'), 'demarrer', part(page, 'daemon'));
    await readable(inPage('Démarrer sans les rigs'), 'demarrer-sans', part(page, 'daemon'));
    await readable(inPage('Journal'), 'journal', orp(page).locator('.inf-top'));
    await readable(inPage('Copier le rapport'), 'rapport', orp(page).locator('.inf-top'));
    await readable(menu(page).getByRole('button', { name: 'Démarrer le daemon' }), 'menu-demarrer', menu(page));
    extras.openrig = STATE;
    extras.infra = { infra: { ...INFRA, supervision: { kind: 'ledge', unitInstalled: true, pid: 739600 } } };
    extras.board = { board: BOARD({ state: 'not_set_up', isDefault: false }) };
    await page.reload();
    await menu(page).getByRole('button', { name: /^Infrastructure/ }).click();
    await readable(inPage('Réparer et redémarrer OpenRig…'), 'reparer', part(page, 'supervision'));
    await readable(inPage('Connecter Ledge à OpenRig'), 'connecter', part(page, 'gateway'));
    for (const name of ['Redémarrer…', 'Arrêter…', 'Ouvrir son fil', 'Revenir au kernel…', 'Voir le détail']) await readable(inPage(name), `simple-${name.replace(/\W/g, '')}`, orp(page));
    for (const name of ['Arrêter le daemon', 'Redémarrer le daemon']) await readable(menu(page).getByRole('button', { name }), `menu-${name.slice(0, 3)}`, menu(page));
    await press(page, 'Arrêter…');
    await readable(inPage('Confirmer l’arrêt'), 'confirmer-arret', part(page, 'daemon'));
    await press(page, 'Annuler');
    await press(page, 'Redémarrer…');
    await readable(inPage('Confirmer le redémarrage'), 'confirmer-redemarrage', orp(page));
  });

  test(`passerelle, ${theme}`, async ({ page }, info) => {
    await open(page, theme, { board: BOARD({ state: 'not_set_up', isDefault: false }) });
    const shot = shooter(page, info, theme);
    await expect(orp(page).locator('[data-card]').first()).toHaveAttribute('data-card', 'gateway');
    await expect(menu(page).locator('.ide-orp-nd')).toHaveClass(/warn/);
    await shot('passerelle'); await shot('zoom-passerelle', part(page, 'gateway')); await shot('menu-amber', menu(page));
  });

  test(`sante, ${theme}`, async ({ page }, info) => {
    await open(page, theme, { infra: { infra: FINDINGS }, board: BOARD({}, [WAKE, STALLED]) });
    const shot = shooter(page, info, theme);
    await press(page, 'Voir le détail');
    await expect(orp(page).getByRole('region', { name: 'Remarques' })).toBeVisible();
    await shot('sante'); await shot('zoom-remarques', orp(page).locator('.inf-card[aria-label=Remarques]'));
  });

  test(`hors-ligne, ${theme}`, async ({ page }, info) => {
    const { pc } = await open(page, theme, { pc: { state: { ...STATE, at: YESTERDAY } as OpenRigState, infra: { infra: { ...INFRA, at: YESTERDAY } } } });
    const shot = shooter(page, info, theme);
    await onPc(page);
    await expect(part(page, 'supervision')).toContainText('pid 567056');
    pc.close();
    await expect(orp(page).getByText(/Dernière lecture hier à 18:40/)).toBeVisible();
    await shot('hors-ligne');
  });
  test(`absent, ${theme}`, async ({ page }, info) => {
    await open(page, theme, { pc: { state: ABSENT } });
    await onPc(page);
    await expect(orp(page).getByText('OpenRig n’est pas installé sur PC du bureau')).toBeVisible();
    await shooter(page, info, theme)('absent');
  });
  test(`ancien, ${theme}`, async ({ page }, info) => {
    await open(page, theme, { pc: { daemon: { openrigInfra: false } } });
    await onPc(page);
    await expect(orp(page).getByText('Le Ledge de PC du bureau est trop ancien')).toBeVisible();
    await shooter(page, info, theme)('ancien');
  });

  test(`failed, partial, old, loading, ${theme}`, async ({ page }, info) => {
    const { extras } = await open(page, theme);
    const shot = shooter(page, info, theme);
    await expect(part(page, 'supervision')).toContainText('pid 567056');
    const again = async () => { await menu(page).getByRole('button', { name: /^Missions/ }).click(); await menu(page).getByRole('button', { name: /^Infrastructure/ }).click(); };
    extras.infra = { error: 'boom' };
    await again();
    await expect(orp(page).getByRole('button', { name: 'Réessayer' })).toBeVisible();
    await shot('failed');
    extras.infra = { infra: { ...INFRA, health: { findings: [], stuckOpen: null }, failed: ['health'] } };
    await again();
    await expect(part(page, 'health')).toContainText('Lecture incomplète');
    await shot('partial');
    delete extras.infra;
    await page.clock.setFixedTime(new Date('2026-12-22T14:35:00+01:00'));
    await again();
    await expect(orp(page).getByText(/nouvelle lecture en cours/)).toBeVisible();
    await shot('old');
    await page.reload();
    await menu(page).getByRole('button', { name: /^Infrastructure/ }).click();
    await expect(part(page, 'usage')).toContainText('Lecture…');
    await shot('loading');
  });

  test(`journal, rapport, ${theme}`, async ({ page }, info) => {
    const { extras } = await open(page, theme);
    const shot = shooter(page, info, theme);
    const dialog = page.getByRole('dialog');
    await press(page, 'Journal');
    await expect(dialog).toContainText('14:31:02');
    await shot('journal', page); await shot('zoom-journal', dialog);
    await dialog.getByRole('radio', { name: 'Commandes de Ledge' }).or(dialog.getByRole('button', { name: 'Commandes de Ledge' })).first().click();
    await shot('zoom-journal-commandes', dialog);
    await page.keyboard.press('Escape');
    extras.openrigLog = { error: 'missing' };
    await press(page, 'Journal');
    await expect(dialog).toContainText('Aucun journal sur cette machine.');
    await shot('zoom-journal-missing', dialog);
    await page.keyboard.press('Escape');
    await press(page, 'Copier le rapport');
    await expect(dialog).toContainText('Machine : WSL2, systemd utilisateur');
    await shot('rapport', page); await shot('zoom-rapport', dialog);
  });

  test(`a narrow group in a split window, its dialog over the whole window, ${theme}`, async ({ page }, info) => {
    await open(page, theme, { infra: { infra: { ...FINDINGS, supervision: { kind: 'ledge', unitInstalled: false, pid: 739600 } } }, board: BOARD({ state: 'not_set_up', isDefault: false }, [WAKE, STALLED]) });
    const shot = shooter(page, info, theme);
    await page.getByRole('button', { name: /Ctrl\+\\/ }).first().click();
    await expect(page.locator('.dv-groupview')).toHaveCount(2);
    await expect.poll(async () => (await orp(page).boundingBox())!.width).toBeLessThan(640);
    await press(page, 'Voir le détail');
    await orp(page).locator('.ide-orp-main').evaluate(e => { e.scrollTop = 0; });
    await shot('etroit', page);
    await orp(page).locator('.ide-orp-main').evaluate(e => { e.scrollTop = e.scrollHeight; });
    await shot('etroit-end', page);
    await press(page, 'Copier le rapport');
    const veil = (await page.locator('.modal-backdrop').boundingBox())!;
    expect(veil).toEqual({ x: 0, y: 0, width: 1440, height: 900 });
    await shot('split-dialog', page);
  });

  test(`Réglages › OpenRig, ${theme}`, async ({ page }, info) => {
    await open(page, theme);
    const shot = shooter(page, info, theme);
    await menu(page).getByRole('button', { name: 'Réglages OpenRig' }).click();
    await expect(page.locator('.set-openrig')).toBeVisible();
    await shot('reglages', page); await shot('zoom-reglages', page.locator('.set-openrig'));
  });

  // Suivi des demandes 8B (docs/mockups/ledge-suivi-demandes.html, card 8 · B): the person in class D, then in class B.
  for (const cls of ['D', 'B'] as const) test(`Réglages › OpenRig › Ta personne, classe ${cls}, ${theme}`, async ({ page }, info) => {
    await open(page, theme, { daemon: { openrigPersonClass: true }, board: BOARD({ person: { id: 'ledge', deliveryClass: cls, default: true } }) });
    const shot = shooter(page, info, theme);
    await menu(page).getByRole('button', { name: 'Réglages OpenRig' }).click();
    await expect(page.getByRole('region', { name: 'Ta personne' })).toBeVisible();
    await shot(`zoom-personne-${cls}`, page.locator('.set-openrig'));
  });
}
