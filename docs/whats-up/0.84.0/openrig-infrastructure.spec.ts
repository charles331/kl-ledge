import type { BoardCard, OpenRigBoardChanged, OpenRigInfra, OpenRigState, Session, ThreadItem } from '@ledge/protocol';
import { test, expect, seedAtelier } from './fixtures';
import { fakeDaemon, session, twoProjects, type FakeInfra } from './daemon';
import { realFonts } from './fonts';
import { installCursor, LEDGE_VERSION, Pointer } from './zz-rec';
import { restPoint, shoot } from './zz-frame';

// « What's up ? », item `openrig-infrastructure` (#164, docs/mockups/ledge-openrig-screens-complete.html `infra`). Master copy: it runs
// from apps/desktop/e2e/ (docs/whats-up/README.md, « Recording », with V=<this folder> ID=openrig-infrastructure).
// The window is 1180 px wide, not 1440: the screen then draws its own two-column layout, whose cards all fit whole in the frame.
test.use({ viewport: { width: 1180, height: 900 }, deviceScaleFactor: 1, reducedMotion: 'no-preference', timezoneId: 'Europe/Paris', locale: 'fr-FR' });
test.setTimeout(180_000);

const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const node = (logicalId: string, seat: string) => ({ logicalId, session: seat, runtime: 'claude-code', model: null, sessionStatus: 'running',
  lifecycleState: 'running', activity: 'idle', stopped: false, work: 0 });
const rig = (name: string, nodes: ReturnType<typeof node>[]) => ({ id: name, name, status: 'running', lifecycleState: 'running', seats: nodes.length,
  running: nodes.length, attention: 0, uptime: null, snapshot: null, nodes });
const COORDINATOR = 'coord-agent@ledge', BUILD = 'dev-build@web-dev';
const stopped = () => ({ installed: true, version: '0.8.3', daemon: { state: 'stopped' }, kernel: { state: 'stopped' }, at: ago(0), receiver: COORDINATOR, rigs: [] }) as unknown as OpenRigState;
/** OpenRig answers since `startedAt`: its rigs are back, its coordinator a moment later. */
const running = (coordinator: 'starting' | 'ready', startedAt: string) => ({
  ...stopped(), daemon: { state: 'running', port: 7433, pid: 4242, startedAt }, coordinator: { state: coordinator, runtime: 'claude-code', model: 'opus-5-5' },
  rigs: [rig('ledge', [node('coord.agent', COORDINATOR)]), rig('web-dev', [node('orch.lead', 'orch-lead@web-dev'), node('dev.build', BUILD), node('dev.review', 'dev-review@web-dev')])]
}) as unknown as OpenRigState;

const infraDown = (): OpenRigInfra => ({ at: ago(0), system: 'wsl2', supervision: { kind: 'none', unitInstalled: true }, tmux: { state: 'ok', sessions: 0, inLedge: false }, failed: [] });
const infraUp = (): OpenRigInfra => ({
  at: ago(0), system: 'wsl2', supervision: { kind: 'unit', unitInstalled: true, pid: 4242 }, daemon: { state: 'ready', lagMs: 4.2, node: 'v24.15.0' }, tmux: { state: 'ok', sessions: 4, inLedge: false },
  health: { stuckOpen: 0, findings: [{ id: 'f1', detector: 'context.pressure', severity: 'warning', status: 'active', summary: `${BUILD} is at 82% of its context window`, seat: BUILD, rig: 'web-dev' }] },
  usage: { hours: 24, seats: [{ seat: BUILD, tokens: 2_100_000 }, { seat: 'orch-lead@web-dev', tokens: 1_300_000 }, { seat: 'dev-review@web-dev', tokens: 700_000 }], unknown: 0 }, failed: []
});

type Board = Omit<OpenRigBoardChanged, 'type' | 'requestId' | 'machineId'>;
const CARDS: BoardCard[] = [
  { id: 'e1', mission: 'export-csv', column: 'running', kind: 'working', since: ago(18), title: 'Export CSV des rapports', holder: { seat: BUILD, activity: 'running', step: 'dev.build' }, asks: [], updates: 0 }
];
const board = (openrig: 'ok' | 'stopped'): Board => ({
  openrig, gate: { state: openrig === 'ok' ? 'ready' : 'unreachable', isDefault: true, appAnswers: true, lastEventAt: ago(openrig === 'ok' ? 0 : 45) },
  coordinator: { seat: COORDINATOR, state: openrig === 'ok' ? 'ready' : 'stopped', handling: 0 }, missions: [{ id: 'export-csv', title: 'Export CSV' }], cards: openrig === 'ok' ? CARDS : []
} as Board);

const seat = (id: string, name: string, address: string): Session => session(id, { name, title: name, project: 'website', cwd: '/w/website', state: 'idle', rig: { seat: address, name: address.split('@')[1]! } } as Partial<Session>);
const SESSIONS = [seat('coord', 'Ledge', COORDINATOR), seat('lead', 'Pilote', 'orch-lead@web-dev'), seat('build', 'Développeur', BUILD), seat('review', 'Relecteur', 'dev-review@web-dev')];
const THREAD: ThreadItem[] = [
  { kind: 'prompt', id: 'p1', at: ago(52), turn: 1, text: 'Ajoute le filtre de dates à l’export CSV.' },
  { kind: 'reply', id: 'r1', at: ago(47), turn: 1, text: 'Le filtre est en place. Il me reste à écrire les tests des dates limites.' }
];

/** How long the filmed start takes. */
const START_MS = 2600;

test('what\'s up: openrig-infrastructure', async ({ page }) => {
  await seedAtelier(page);
  await page.addInitScript(() => { try { localStorage.setItem('desktop.lang', 'fr'); localStorage.setItem('desktop.theme', 'dark'); } catch { /* ignore */ } });
  await realFonts(page);
  await installCursor(page, { x: 600, y: 450 });
  // The daemon answers from these at each ask; the start changes them just before it ends, as OpenRig's own state would.
  let startedAt = '';
  const extras: NonNullable<Parameters<typeof fakeDaemon>[2]> & FakeInfra = {
    projects: twoProjects, machines: [{ id: 'local', label: 'Laptop' }], threads: { build: THREAD }, openrig: stopped(), infra: { infra: infraDown() }, board: { board: board('stopped') },
    daemon: { version: LEDGE_VERSION, install: 'npm', systemd: true, openrig: true, openrigAsks: true, openrigBoard: true, openrigInfra: true, openrigRig: true, ping: true },
    rigAct: () => {
      setTimeout(() => { startedAt = ago(0); extras.openrig = running('starting', startedAt); extras.infra = { infra: infraUp() }; extras.board = { board: board('ok') }; }, START_MS - 20);
      return { done: { commands: ['rig start --last'] }, delayMs: START_MS };
    }
  };
  const daemon = await fakeDaemon(page, SESSIONS, extras);
  await page.goto('/');
  await expect(page.locator('.ide')).toBeVisible({ timeout: 45_000 });
  await page.getByRole('navigation', { name: 'Barre d’activité' }).getByRole('button', { name: 'Rigs OpenRig' }).click();
  const menu = page.getByRole('navigation', { name: 'Sections d’OpenRig' });
  await menu.getByRole('button', { name: /^Rigs/ }).click();
  const entry = menu.getByRole('button', { name: /^Infrastructure/ }), dot = menu.locator('.ide-orp-nd');
  await expect(dot).toHaveClass(/off/);
  await page.evaluate(() => document.fonts.ready);
  const screen = page.locator('.ide-orp');
  const card = (id: string) => screen.locator(`[data-card=${id}]`).first();
  const rest = await restPoint(page, entry);
  const p = new Pointer(page, rest.x, rest.y);
  await p.park();
  await page.waitForTimeout(600);

  // Without it a caption right of the window's middle wraps early, on the room left at its right.
  await page.addStyleTag({ content: '#zz-caption { width: max-content }' });
  const shot = await shoot(page, 'openrig-infrastructure', entry, { crf: 22 });
  const pause = (ms: number) => page.waitForTimeout(ms);

  // 1. OpenRig is stopped: the menu's dot is hollow.
  await shot.caption('OpenRig est arrêté : un rond vide le signale dans le menu');
  // The pointer rests just under the dot, so it hides neither the dot nor the word.
  const db = (await dot.boundingBox())!;
  await p.to(db.x + db.width / 2, db.y + db.height + 5, 900);
  await pause(2200);

  // 2. The screen opens on what to do first.
  await shot.caption('Ouvre Infrastructure et démarre OpenRig');
  await p.click(entry, 500);
  const start = card('daemon').getByRole('button', { name: 'Démarrer OpenRig' });
  await expect(start).toBeVisible();
  // The pointer goes into the card first, then the frame follows: it never leaves the frame.
  const first = (await card('daemon').boundingBox())!;
  const blank = [first.x + first.width - 60, first.y + first.height / 2 + 10] as const;
  await p.to(...blank, 900);
  await shot.look({ x: first.x, y: first.y - 62, width: 832, height: 508 });
  await pause(900);
  await p.click(start, 600);

  // 3. The start under way.
  await expect(card('daemon')).toContainText('démarre');
  expect(daemon.received.filter(m => m.type === 'openrig.act')).toEqual([expect.objectContaining({ action: { kind: 'daemon.start', restore: 'last' } })]);
  await shot.caption('La carte suit le démarrage');
  await p.to(...blank, 600);

  // 4. The cards fill, the coordinator last.
  await expect(card('health')).toContainText('1 remarque', { timeout: 10_000 });
  await shot.caption('Les cartes se remplissent : ce qui demande ton attention passe devant');
  await pause(300);
  // The daemon broadcasts the board it reads again once OpenRig is back.
  daemon.push({ type: 'openrig.boardChanged', ...board('ok') });
  await pause(1300);
  // Down to the cards below, whole above the caption; the pointer rests on Supervision, which both frames hold.
  const sup = (await card('supervision').boundingBox())!, low = (await card('tmux').boundingBox())!;
  await p.to(sup.x + sup.width - 60, sup.y + sup.height - 20, 600);
  await shot.look({ x: sup.x, y: low.y + low.height + 58 - 508, width: 832, height: 508 });
  await pause(500);
  extras.openrig = running('ready', startedAt);
  daemon.push({ type: 'openrig.state', state: extras.openrig });
  await expect(card('coordinator')).toContainText('prêt');
  await pause(1700);

  // 5. The health remark, first since it is what to look at.
  await shot.caption('Ouvre le détail d’une remarque de santé');
  await shot.look({ x: first.x, y: first.y - 62, width: 832, height: 508 });
  const detail = card('health').getByRole('button', { name: 'Voir le détail' });
  await p.click(detail, 900);
  const remark = screen.getByRole('region', { name: 'Remarques' }).getByRole('button', { name: /contexte presque plein/ });
  await expect(remark).toBeVisible();
  await pause(1500);

  // 6. A click on it opens the seat's session.
  await shot.caption('Clique dessus : tu arrives dans la session de l’agent');
  await pause(1000);
  await p.click(remark, 800);
  const reply = page.getByText('Le filtre est en place.');
  await expect(reply).toBeVisible();
  // Up to the tabs: the agent's own is now in front.
  await shot.look({ x: first.x, y: 0, width: 832, height: 508 }, 600);
  await pause(2400);
  await shot.stop();
});
