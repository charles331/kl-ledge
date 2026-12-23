import type { Locator, Page, TestInfo } from '@playwright/test';
import type { DaemonInfo, MapSeat, MapTask, MapTeam, OpenRigMap, OpenRigState, SeatAnswer, SeatAsk, Session, SpecEntry, SpecList } from '@ledge/protocol';
import { test, expect, seedAtelier } from './fixtures';
import { fakeDaemon, fakeRemote, session, twoProjects, type FakeInfra, type FakeSpecs } from './daemon';
import { realFonts } from './fonts';
import { ideReady } from './ide';

// OpenRig › Topologie (#164) drawn in every state of docs/mockups/ledge-openrig-screens-complete.html (`#topo-<state>`) and in those the
// mockup lacks, dark and light, with the mockup's own teams. Each state is checked (nothing cut, nothing overflowing) and its picture goes
// to the test's output folder, to be read beside the mockup's.
test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, reducedMotion: 'reduce', timezoneId: 'Europe/Paris', locale: 'fr-FR' });

const NOW = Date.parse('2026-12-22T14:36:00+01:00'), ago = (min: number) => NOW - min * 60_000;
const DEV = 'ledge-dev', STORY = 'story-development', YOU = 'ledge@external', COORD = 'coord-agent@ledge';
const LEAD = 'pilot-lead@ledge-dev', FRONT = 'dev-front@ledge-dev', BACK = 'dev-back@ledge-dev', REVIEW = 'review-codex@ledge-dev';
const CHIEF = 'orch-lead@story-development', BUILD = 'dev-build@story-development', QA = 'dev-qa@story-development';

const seat = (name: string, rig: string, o: Partial<MapSeat> = {}): MapSeat => ({ seat: `${name.replace('.', '-')}@${rig}`, name, runtime: 'claude-code', model: 'claude-opus-5-5', status: 'running', activity: 'idle', stopped: false, ...o });
const team = (rig: string, seats: MapSeat[], o: Partial<MapTeam> = {}): MapTeam => ({ rig, status: 'running', seats, links: seats.slice(1).map(s => ({ from: seats[0]!.seat, to: s.seat, kind: 'delegates_to' })), ...o });
const task = (id: string, title: string, from: string, to: string, o: Partial<MapTask> = {}): MapTask => ({ id, title, from, to, state: 'in-progress', since: ago(70), ...o });
const LEDGE = team('ledge', [seat('coord.agent', 'ledge', { activity: 'running' })]);
const DEVS = team(DEV, [seat('pilot.lead', DEV, { activity: 'running' }), seat('design.ux', DEV), seat('dev.front', DEV, { activity: 'running' }), seat('dev.back', DEV), seat('review.codex', DEV, { runtime: 'codex', model: 'gpt-5.6' })]);
const STORIES = team(STORY, [seat('orch.lead', STORY, { activity: 'running' }), seat('dev.build', STORY, { runtime: 'codex', activity: 'running', model: 'gpt-5.6' }), seat('dev.qa', STORY)]);
const EPIC = team('epic-qa', [seat('qa.lead', 'epic-qa', { status: 'exited', stopped: true }), seat('qa.run', 'epic-qa', { runtime: 'codex', status: 'exited', stopped: true })], { status: 'stopped' });
const TASKS: MapTask[] = [
  task('t1', 'Écran Infrastructure', LEAD, FRONT, { card: 'c1' }), task('t2', 'Captures claires et sombres', LEAD, FRONT, { state: 'pending' }),
  task('t3', 'Câbler le protocole', LEAD, BACK, { kind: 'stalled', since: ago(40), card: 'c3' }), task('t4', 'Relire l’écran Infrastructure', FRONT, REVIEW),
  task('t5', 'Écrire l’export CSV', CHIEF, BUILD), task('t6', 'Tester l’export CSV', BUILD, QA, { state: 'blocked', kind: 'held', until: Date.parse('2026-12-22T15:00:00+01:00') }),
  task('t7', 'Choisir l’équipe pour l’export CSV', CHIEF, YOU, { state: 'pending', kind: 'question', since: ago(8), card: 'c7' })
];
const MAP: OpenRigMap = { at: NOW, teams: [LEDGE, DEVS, STORIES, EPIC], tasks: TASKS };
const many = (rig: string, n: number): MapTeam => team(rig, Array.from({ length: n }, (_, i) => seat(`dev.agent-${i + 1}`, rig, i % 3 ? {} : { activity: 'running' })));
const MANY: OpenRigMap = { at: NOW, teams: [LEDGE, DEVS, STORIES, many('epic-split', 14), many('docs-refonte', 9), many('pdf-legal', 6)], tasks: TASKS };

const stateOf = (map: OpenRigMap, o: object = {}): OpenRigState => ({
  installed: true, version: '0.8.3', daemon: { state: 'running', port: 7433, pid: 1 }, kernel: { state: 'stopped' }, at: new Date(NOW).toISOString(), receiver: COORD, coordinator: { state: 'ready', runtime: 'claude-code' },
  rigs: map.teams.map(x => ({ id: x.rig, name: x.rig, status: x.status, lifecycleState: x.status, seats: x.seats.length, running: x.status === 'running' ? x.seats.length : 0, attention: 0, uptime: null, snapshot: x.rig === DEV ? '13:40' : null,
    ...(x.rig === DEV ? { specPath: 'openrig/rig.yaml' } : {}), nodes: x.seats.map(s => ({ logicalId: s.name, session: s.seat, runtime: s.runtime, model: s.model ?? null, sessionStatus: s.status, lifecycleState: s.stopped ? 'stopped' : 'running', activity: s.activity, stopped: s.stopped, work: 0 })) })), ...o
} as unknown as OpenRigState);
const inSeat = (id: string, name: string, address: string, o: Partial<Session> = {}): Session => session(id, { name, state: 'idle', rig: { seat: address, name: address.split('@')[1]! }, ...o } as Partial<Session>);
const SESSIONS: Session[] = [
  inSeat('coord', 'Ledge', COORD, { state: 'working' }), inSeat('lead', 'Lead', LEAD, { state: 'working' }), inSeat('ux', 'UX', 'design-ux@ledge-dev'), inSeat('front', 'Dev front', FRONT, { state: 'working', model: 'claude-opus-5-5' }),
  inSeat('back', 'Dev back', BACK, { model: 'claude-sonnet-5-5', context: { used: 164_000, window: 200_000, at: new Date(NOW).toISOString() } }),
  inSeat('review', 'Relecteur', REVIEW, { tool: 'codex', background: [{ id: 'b', label: 'pnpm --filter desktop test', since: new Date(ago(6)).toISOString() }] }),
  inSeat('chief', 'Lead story', CHIEF, { state: 'working' }), inSeat('builder', 'Builder', BUILD, { tool: 'codex', state: 'working' }), inSeat('qa', 'QA', QA),
  session('nova', { name: 'Nova', project: 'ledge', cwd: '/w/ledge', state: 'idle' })
];
const BOARD = { openrig: 'ok' as const, gate: { state: 'ready' as const, isDefault: true, appAnswers: true, lastEventAt: new Date(NOW).toISOString() }, missions: [{ id: 'm164', title: '#164' }], cards: [
  { id: 'c1', column: 'agents' as const, kind: 'running' as const, since: new Date(NOW).toISOString(), title: 'Écran Infrastructure', asks: [], updates: 0, mission: 'm164' },
  { id: 'c3', column: 'waiting' as const, kind: 'stalled' as const, since: new Date(ago(40)).toISOString(), title: 'Câbler le protocole', asks: [], updates: 0, mission: 'm164' }
], coordinator: { seat: COORD, state: 'ready' as const, handling: 0 } };
const SCREEN = ['● Je relis le schéma de la passerelle avant de brancher le bouton.', '', '  Read(packages/protocol/src/openrig.ts)', '  ⎿  Read 212 lines', '', '✻ Réflexion…', '', '────────────────────────────────', '>'].join('\n');
const answers = (ask: SeatAsk): SeatAnswer | undefined => {
  switch (ask.kind) {
    case 'read': return { ok: true, adopted: false };
    case 'capture': return { ok: true, text: SCREEN, at: NOW + 8000 };
    case 'plan': return { ok: true, plan: 'p1', tasks: [{ id: 't3', title: 'Câbler le protocole', claimed: true }] };
    default: return { ok: true };
  }
};
const DAEMON = { version: '0.85.0', install: 'npm' as const, systemd: true, openrig: true, openrigAsks: true, openrigBoard: true, openrigInfra: true, openrigRig: true, openrigMap: true, openrigSeats: true, ping: true };

type Theme = 'dark' | 'light';
interface Scene extends FakeInfra, FakeSpecs { state?: OpenRigState; sessions?: Session[]; daemon?: Partial<DaemonInfo>; machine?: 'pc' }
const orp = (page: Page) => page.locator('.ide-orp');
const map = (page: Page) => page.locator('.topo-canvas');
const side = (page: Page) => page.locator('.topo-side');
const pick = (page: Page, name: string | RegExp) => map(page).getByRole('button', { name }).first().click();
const go = (page: Page) => page.locator('.ide-orp-side').getByRole('button', { name: 'Topologie' }).click();

async function open(page: Page, theme: Theme, o: Scene = {}) {
  await page.clock.setFixedTime(new Date(NOW));
  await seedAtelier(page);
  await page.addInitScript(t => { try { localStorage.setItem('desktop.lang', 'fr'); localStorage.setItem('desktop.theme', t); } catch { /* ignore */ } }, theme);
  await realFonts(page);
  const extras: NonNullable<Parameters<typeof fakeDaemon>[2]> = {
    projects: twoProjects, machines: [{ id: 'local', label: 'Laptop' }, { id: 'pc', label: 'PC du bureau', ssh: 'pc' }], openrig: o.state ?? stateOf(MAP), daemon: { ...DAEMON, ...o.daemon } as DaemonInfo,
    board: { board: BOARD }, asks: { channel: { state: 'ready', person: { address: YOU, name: 'Toi' }, slack: false }, asks: [] }, map: o.map ?? { map: MAP }, seat: o.seat ?? answers, ...(o.specs ? { specs: o.specs } : {})
  };
  const local = await fakeDaemon(page, o.sessions ?? SESSIONS, extras);
  const pc = await fakeRemote(page, 'pc', [], { openrig: stateOf(MAP), daemon: DAEMON as DaemonInfo, map: { map: MAP } });
  await page.goto('/');
  await ideReady(page);
  await page.getByRole('navigation', { name: 'Barre d’activité' }).getByRole('button', { name: 'Rigs OpenRig' }).click();
  await go(page);
  await expect(orp(page).getByRole('heading', { name: 'Topologie' })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  return { extras, local, pc };
}

/** Nothing overflows sideways but the map in its own frame, no button or pill is cut, no agent leaves its team or covers another. */
async function clean(page: Page) {
  const wrong = await page.evaluate(() => {
    const out: string[] = [], wide = (e: Element) => e.scrollWidth - e.clientWidth > 1;
    if (document.documentElement.scrollWidth > innerWidth) out.push('the page scrolls sideways');
    for (const e of document.querySelectorAll('.ide-orp, .ide-orp-main, .ide-orp-top, .topo, .topo-side, .topo-bar, .inf-dialog, .ide-orp-side')) if (wide(e)) out.push(`overflows: ${e.className}`);
    for (const e of document.querySelectorAll('.ide-orp-top button, .topo-side button, .topo-zoom button, .topo-bar button, .inf-dialog button, .ide-orp-side button')) if (wide(e)) out.push(`cut: ${e.textContent}`);
    const seats = [...document.querySelectorAll('.topo-seat')].map(e => ({ name: e.querySelector('b')?.textContent, r: e.getBoundingClientRect() })), teams = [...document.querySelectorAll('.topo-rig')].map(e => e.getBoundingClientRect());
    const meet = (a: DOMRect, b: DOMRect) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
    seats.forEach((s, i) => {
      for (const x of seats.slice(i + 1)) if (meet(s.r, x.r)) out.push(`${s.name} covers ${x.name}`);
      for (const f of teams) if (meet(s.r, f) && (s.r.left < f.left || s.r.right > f.right || s.r.top < f.top || s.r.bottom > f.bottom)) out.push(`leaves its team: ${s.name}`);
    });
    const aside = document.querySelector('.topo-side')?.getBoundingClientRect();
    for (const e of document.querySelectorAll('.topo-side button, .topo-side p, .topo-side dd, .topo-side h4')) { const r = e.getBoundingClientRect(); if (r.width && (r.right > aside!.right + 1 || r.left < aside!.left - 1)) out.push(`leaves the panel: ${e.textContent}`); }
    return out;
  });
  expect(wrong).toEqual([]);
}
const shooter = (page: Page, info: TestInfo, theme: Theme) => async (name: string, where: Locator | Page = orp(page)) => {
  await clean(page);
  await where.screenshot({ path: info.outputPath(`${name}-${theme}.png`), animations: 'disabled' });
};

for (const theme of ['dark', 'light'] as const) {
  test(`equipes and its panels, ${theme}`, async ({ page }, info) => {
    await open(page, theme);
    const shot = shooter(page, info, theme);
    await expect(orp(page).getByText('3 rigs · 10 sièges · 6 tâches en vol')).toBeVisible();
    await shot('equipes-map');
    await shot('window', page);
    await pick(page, /^Dev back/);
    await expect(side(page)).toContainText('Sans activité');
    await shot('equipes'); await shot('zoom-equipes-map', map(page)); await shot('zoom-seat', side(page));
    await pick(page, /^Relecteur/); await expect(side(page)).toContainText('Disponible, une commande tourne'); await shot('zoom-background', side(page));
    await pick(page, /^QA/); await expect(side(page)).toContainText('15:00'); await shot('zoom-held', side(page));
    await pick(page, /^Toi/); await expect(side(page)).toContainText('Choisir l’équipe'); await shot('zoom-toi', side(page));
    await pick(page, /^Ledge, coordinateur/); await expect(side(page)).toContainText('coord-agent@ledge'); await shot('zoom-coordinator', side(page));
    await pick(page, /^run, Arrêté/); await expect(side(page).getByRole('button', { name: 'Démarrer son rig…' })).toBeVisible(); await shot('zoom-stopped', side(page));
  });

  test(`with Missions: a wake until its agent resumes, a task's mission, and a card found nowhere, ${theme}`, async ({ page }, info) => {
    const { extras } = await open(page, theme);
    extras.board = { ...extras.board!, archive: { cards: [], now: NOW } };
    const shot = shooter(page, info, theme);
    await pick(page, /^Dev back, Sans activité/);
    // Woken, the daemon no longer calls its task let go and says what was sent, until its agent resumes or stays silent.
    extras.map = { map: { ...MAP, tasks: TASKS.map(({ kind, ...x }) => (x.id === 't3' ? { ...x, sent: { at: new Date(NOW).toISOString(), seat: x.to, what: 'woken' as const } } : { ...x, ...(kind ? { kind } : {}) })) } };
    await side(page).getByRole('button', { name: 'Réveiller' }).click();
    await expect(map(page).getByRole('button', { name: /^Dev back, Disponible/ })).toBeVisible();
    await expect(side(page).getByRole('status')).toHaveText('Réveil envoyé.');
    await shot('zoom-woken', side(page));
    await side(page).getByRole('button', { name: /^Câbler le protocole/ }).click();
    await expect(orp(page).getByRole('complementary', { name: 'Carte : Câbler le protocole' })).toBeVisible();
    await shot('missions-from-topology');
    await go(page);
    await pick(page, /^Toi/);
    await side(page).getByRole('button', { name: /^Choisir l’équipe/ }).click();
    await expect(orp(page).locator('.orb-said')).toHaveText('ligne introuvable');
    await shot('missions-card-gone'); await shot('zoom-card-gone', orp(page).locator('.orb-strip'));
  });

  test(`flux and lien, ${theme}`, async ({ page }, info) => {
    await open(page, theme);
    const shot = shooter(page, info, theme);
    await orp(page).getByRole('button', { name: 'Flux', exact: true }).click();
    await expect(orp(page).getByText('tâches en vol', { exact: true })).toBeVisible();
    await shot('flux'); await shot('zoom-flux', map(page));
    await pick(page, 'Lead → Dev front, 2 tâches');
    await expect(side(page)).toContainText('Captures claires et sombres');
    await shot('lien'); await shot('zoom-lien', side(page));
  });

  test(`permission, ${theme}`, async ({ page }, info) => {
    const tasks = [...TASKS, task('t8', 'pnpm --filter @ledge/story build', BUILD, YOU, { state: 'pending', kind: 'permission', since: ago(3) })];
    const sessions = SESSIONS.map(s => (s.id === 'builder' ? { ...s, state: 'waiting_permission', pending: { kind: 'permission', text: 'pnpm --filter @ledge/story build', source: 'hook' } } as Session : s));
    await open(page, theme, { map: { map: { ...MAP, tasks } }, sessions });
    const shot = shooter(page, info, theme);
    await pick(page, /^Builder, T’attend/);
    await expect(side(page).locator('code').first()).toHaveText('pnpm --filter @ledge/story build');
    await shot('permission'); await shot('zoom-permission', side(page));
  });

  test(`rig and its power, ${theme}`, async ({ page }, info) => {
    const { local } = await open(page, theme);
    const shot = shooter(page, info, theme);
    await pick(page, /^ledge-dev, 5 sièges/);
    await expect(side(page)).toContainText('13:40');
    await shot('rig'); await shot('zoom-rig', side(page));
    await side(page).getByRole('button', { name: 'Arrêter…' }).click();
    await expect(side(page)).toContainText('rig down ledge-dev');
    await shot('zoom-rig-stop', side(page));
    await side(page).getByRole('button', { name: 'Confirmer l’arrêt' }).click();
    await expect.poll(() => local.received.filter(m => m.type === 'openrig.act').map(m => m.type === 'openrig.act' && m.action.kind)).toEqual(['rig.stop']);
  });

  test(`« Voir la spec » and « Voir les specs » open Spécifications, ${theme}`, async ({ page }, info) => {
    const spec = (n: number, name: string, path: string): SpecEntry => ({ id: String(n).repeat(16), name, group: 'user', path });
    const specs: SpecList = { library: 'ok', searchRepos: true, specs: [spec(1, 'bugfix', '/home/me/.openrig/specs/bugfix/rig.yaml'), spec(2, 'équipe-ledge', '/home/me/ledge/openrig/rig.yaml')] };
    const of = (path: string) => { const s = stateOf(MAP); return { ...s, rigs: s.rigs.map(r => (r.name === 'ledge-dev' ? { ...r, specPath: path } : r)) }; };
    const { extras } = await open(page, theme, { state: of('/home/me/ledge/openrig/rig.yaml'), daemon: { openrigSpecs: true }, specs: { list: specs } });
    const shot = shooter(page, info, theme), title = orp(page).locator('.spc-main h3');
    const see = async () => { await pick(page, /^ledge-dev, 5 sièges/); await side(page).getByRole('button', { name: 'Voir la spec' }).click(); };
    await see();
    await expect(title).toHaveText('équipe-ledge');
    await page.locator('.spc-side').getByRole('button', { name: /^bugfix/ }).click();
    await expect(title).toHaveText('bugfix');
    // Once followed, the way back to Spécifications by the menu names no team; the same button does again.
    await go(page); await see();
    await expect(title).toHaveText('équipe-ledge');
    Object.assign(extras, { openrig: of('/elsewhere/rig.yaml') });
    await page.reload(); await go(page); await see();
    await expect(orp(page).getByText('Ledge n’a pas trouvé la spec de ledge-dev dans cette liste.')).toBeVisible();
    await shot('spec-not-listed');
    const none: OpenRigMap = { at: NOW, teams: [], tasks: [] };
    Object.assign(extras, { map: { map: none }, openrig: stateOf(none, { receiver: undefined, coordinator: undefined }) });
    await page.reload(); await go(page);
    await orp(page).getByRole('button', { name: 'Voir les specs' }).click();
    await expect(title).toHaveText('bugfix');
  });

  test(`beaucoup, ${theme}`, async ({ page }, info) => {
    await open(page, theme, { map: { map: MANY }, state: stateOf(MANY) });
    const shot = shooter(page, info, theme);
    await expect(orp(page).getByText('5 rigs · 37 sièges · 6 tâches en vol')).toBeVisible();
    await expect(map(page).getByRole('button', { name: /^docs-refonte/ })).toContainText('9 sièges · replié');
    await pick(page, /^Ledge, coordinateur/);
    await shot('beaucoup'); await shot('zoom-beaucoup', map(page));
    await pick(page, /^docs-refonte/);
    await shot('beaucoup-open');
  });

  test(`etroit: a session beside the map takes the focus, and the map stays, ${theme}`, async ({ page }, info) => {
    await open(page, theme);
    const shot = shooter(page, info, theme);
    await pick(page, /^Dev front/);
    await page.getByRole('navigation', { name: 'Barre d’activité' }).getByRole('button', { name: 'Projets' }).click();
    await page.getByRole('complementary', { name: 'Barre latérale' }).getByRole('button', { name: /^Nova/ }).first().click({ modifiers: ['Control'] });
    await expect(page.locator('.dv-tab').filter({ hasText: 'Nova' })).toBeVisible();
    await expect(orp(page).getByRole('heading', { name: 'Topologie' })).toBeVisible();
    await expect(side(page)).toContainText('dev-front@ledge-dev');
    await shot('etroit', page); await shot('zoom-etroit');
  });

  test(`kernel, ${theme}`, async ({ page }, info) => {
    const kernel: OpenRigMap = { at: NOW, teams: [team('kernel', [seat('operator.agent', 'kernel', { activity: 'running' }), seat('operator.human', 'kernel', { runtime: 'terminal', model: undefined }), seat('advisor.lead', 'kernel'), seat('queue.worker', 'kernel')]), DEVS, STORIES], tasks: TASKS };
    await open(page, theme, { map: { map: kernel }, state: stateOf(kernel, { kernel: { state: 'ready' }, receiver: undefined, coordinator: undefined }) });
    const shot = shooter(page, info, theme);
    await pick(page, /kernel/i);
    await expect(side(page)).toContainText('Le kernel tient la place du coordinateur');
    await shot('kernel'); await shot('zoom-kernel', side(page));
  });

  test(`arrete, vide, offline, older, absent, ${theme}`, async ({ page }, info) => {
    const { extras, pc } = await open(page, theme, { map: { map: { ...MAP, at: Date.parse('2026-12-22T02:24:00+01:00'), stale: true } }, state: stateOf(MAP, { daemon: { state: 'stopped' }, rigs: [] }) });
    const shot = shooter(page, info, theme);
    const again = async (o: Partial<typeof extras>) => { Object.assign(extras, o); await page.reload(); await go(page); };
    await expect(orp(page).getByRole('button', { name: 'Démarrer OpenRig' })).toBeVisible();
    await shot('arrete');
    await pick(page, /^Dev front/); await shot('zoom-arrete-seat', side(page));
    const none: OpenRigMap = { at: NOW, teams: [], tasks: [] };
    await again({ map: { map: none }, openrig: stateOf(none, { receiver: undefined, coordinator: undefined }) });
    await expect(orp(page).getByRole('button', { name: 'Lancer un rig…' })).toBeVisible();
    await shot('vide');
    await again({ map: { error: 'failed' }, openrig: stateOf(MAP) });
    await expect(orp(page).getByRole('button', { name: 'Réessayer' })).toBeVisible();
    await shot('failed');
    await again({ map: { map: MAP }, daemon: { ...DAEMON, version: '0.84.0', openrigMap: undefined, openrigSeats: undefined } as unknown as DaemonInfo });
    await expect(orp(page).getByText(/trop ancien/)).toBeVisible();
    await shot('older');
    await again({ openrig: { installed: false, daemon: { state: 'unknown' }, kernel: { state: 'absent' }, rigs: [], at: new Date(NOW).toISOString() } as unknown as OpenRigState, daemon: DAEMON as DaemonInfo });
    await expect(orp(page).getByText('OpenRig n’est pas installé sur Laptop')).toBeVisible();
    await shot('absent');
    await orp(page).getByRole('combobox').selectOption('pc');
    await expect(map(page).getByRole('button', { name: /^ledge-dev, 5 sièges/ })).toBeVisible();
    pc.close();
    await expect(orp(page).getByText(/hors ligne|ne répond/).first()).toBeVisible();
    await shot('offline');
  });

  test(`the gestures: write, capture, model, fresh, stop, ${theme}`, async ({ page }, info) => {
    const { local } = await open(page, theme);
    const shot = shooter(page, info, theme), dialog = page.getByRole('dialog');
    const press = (name: string | RegExp) => side(page).getByRole('button', { name }).click();
    await pick(page, /^Dev back/);
    await press('Écrire');
    await side(page).getByRole('textbox').fill('Le schéma a changé : relis packages/protocol avant de continuer.');
    await shot('ecrire'); await shot('zoom-ecrire', side(page));
    await side(page).getByRole('button', { name: 'Annuler' }).click();
    for (const [name, button, seen] of [['capture', 'Capturer', 'Je relis le schéma'], ['modele', /^Changer de modèle/, 'À sa prochaine reprise'], ['neuf', /^Relancer à neuf/, 'Perdu'], ['arreter', /^Arrêter le siège/, 'Câbler le protocole']] as const) {
      await press(button);
      await expect(dialog).toContainText(seen);
      await shot(name, page); await shot(`zoom-${name}`, dialog);
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
    }
    // Looked at only: nothing was written, stopped or launched.
    expect(local.received.flatMap(m => (m.type === 'openrig.seatAsk' ? [m.ask.kind] : [])).filter(k => !['read', 'capture', 'plan'].includes(k))).toEqual([]);
  });
}
