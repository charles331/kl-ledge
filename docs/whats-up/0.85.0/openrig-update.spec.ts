import type { OpenRigBoardChanged, OpenRigInfra, OpenRigMap, OpenRigState, OpenRigUpdateRun, OpenRigUpdateView } from '@ledge/protocol';
import { test, expect, seedAtelier } from './fixtures';
import { fakeDaemon, twoProjects, type FakeInfra } from './daemon';
import { realFonts } from './fonts';
import { installCursor, LEDGE_VERSION, Pointer } from './zz-rec';
import { restPoint, shoot } from './zz-frame';

// « What's up ? », item `openrig-update` (#164, docs/mockups/ledge-openrig-screens-complete.html `infra-maj*`, `infra-sauvegardes`).
// Master copy: it runs from apps/desktop/e2e/ (docs/whats-up/README.md, « Recording », with V=<this folder> ID=openrig-update).
// The window is 1180 px wide, not 1440, as openrig-infrastructure's: the cards then fit whole in the frame.
test.use({ viewport: { width: 1180, height: 900 }, deviceScaleFactor: 1, reducedMotion: 'no-preference', timezoneId: 'Europe/Paris', locale: 'fr-FR' });
test.setTimeout(180_000);

const at = (x: string) => Date.parse(`2026-12-${x}:00+01:00`), NOW = at('22T14:12');
const COORDINATOR = 'coord-agent@ledge';
const node = (seat: string, activity = 'idle') => ({ logicalId: seat.split('@')[0]!.replace('-', '.'), session: seat, runtime: 'claude-code', model: null, sessionStatus: 'running', lifecycleState: 'running', activity, stopped: false, work: 0 });
const rig = (name: string, nodes: ReturnType<typeof node>[]) => ({ id: name, name, status: 'running', lifecycleState: 'running', seats: nodes.length, running: nodes.length, attention: 0, uptime: null, snapshot: null, nodes });
const RIGS = [
  rig('ledge', [node(COORDINATOR)]),
  rig('web-dev', [node('orch-lead@web-dev'), node('dev-build@web-dev', 'running'), node('dev-review@web-dev'), node('design-ux@web-dev')]),
  rig('docs', [node('orch-lead@docs'), node('write-guide@docs', 'running'), node('write-site@docs'), node('write-review@docs')])
];
/** The same teams on « Topologie », where the film starts. */
const MAP = { at: NOW, tasks: [], teams: RIGS.map(r => ({ rig: r.name, status: 'running', links: r.nodes.slice(1).map(n => ({ from: r.nodes[0]!.session, to: n.session, kind: 'delegates_to' })),
  seats: r.nodes.map(n => ({ seat: n.session, name: n.logicalId, runtime: n.runtime, model: 'claude-opus-5-5', status: 'running', activity: n.activity, stopped: false })) })) } as unknown as OpenRigMap;
/** OpenRig read at `ms`, in this version; its process is another one after the restart. */
const running = (version: string, ms: number) => ({
  installed: true, version, daemon: { state: 'running', port: 7433, pid: version === '0.8.1' ? 4242 : 5151, startedAt: new Date(version === '0.8.1' ? at('22T12:28') : ms).toISOString() }, kernel: { state: 'stopped' },
  coordinator: { state: 'ready', runtime: 'claude-code', model: 'opus-5-5' }, receiver: COORDINATOR, at: new Date(ms).toISOString(), rigs: RIGS
}) as unknown as OpenRigState;
const stopped = (ms: number) => ({ ...running('0.8.1', ms), daemon: { state: 'stopped' }, rigs: [] }) as OpenRigState;
const infra = (pid: number, ms: number): OpenRigInfra => ({
  at: new Date(ms).toISOString(), system: 'wsl2', supervision: { kind: 'unit', unitInstalled: true, pid }, daemon: { state: 'ready', lagMs: 4.2, node: 'v24.15.0' }, tmux: { state: 'ok', sessions: 9, inLedge: false }, health: { findings: [], stuckOpen: 0 },
  usage: { hours: 24, seats: [{ seat: 'dev-build@web-dev', tokens: 2_100_000 }, { seat: 'write-guide@docs', tokens: 1_300_000 }], unknown: 0 }, failed: []
});
const BOARD = { openrig: 'ok', gate: { state: 'ready', isDefault: true, appAnswers: true, lastEventAt: new Date(NOW).toISOString() }, coordinator: { seat: COORDINATOR, state: 'ready', handling: 0 }, missions: [], cards: [] } as unknown as Omit<OpenRigBoardChanged, 'type' | 'requestId' | 'machineId'>;

const FORMER = { id: 'ledge-1', at: at('21T17:58'), bytes: 38e6, by: 'ledge' as const, from: '0.7.7', to: '0.8.1', deletable: true };
const SAVED = { id: 'ledge-2', at: at('22T14:12'), bytes: 41e6, by: 'ledge' as const, from: '0.8.1', to: '0.8.3', deletable: true };
const NEWER: OpenRigUpdateView = { installed: '0.8.1', running: '0.8.1', latest: '0.8.3', checkedAt: at('22T13:32'), available: true, notify: true, backups: [FORMER], bytes: 38e6 };
const STEPS = ['prepare', 'stop', 'backup', 'install', 'start'];
/** What each finished step took, as a real run would: the film itself does not wait for it. */
const TOOK = [21_000, 6000, 2000, 9000, 14_000];
/** The run with its step `n` being made; all done when there is none. */
const run = (n: number): OpenRigUpdateRun => ({
  from: '0.8.1', to: '0.8.3', startedAt: at('22T14:12'), phase: n < STEPS.length ? 'running' : 'done', allowed: [], ...(n > 2 ? { backupId: SAVED.id } : {}),
  steps: STEPS.map((id, i) => ({ id, state: i < n ? 'done' : i === n ? 'running' : 'waiting', ...(i < n ? { ms: TOOK[i] } : {}) }))
});
const during = (n: number): OpenRigUpdateView => n < STEPS.length ? { ...NEWER, backups: n > 2 ? [{ ...SAVED, deletable: false }, FORMER] : [FORMER], run: run(n) }
  : { ...NEWER, installed: '0.8.3', running: '0.8.3', available: false, backups: [SAVED, FORMER], bytes: 79e6, run: run(n) };

test('what\'s up: openrig-update', async ({ page }) => {
  await page.clock.setFixedTime(new Date(NOW));
  await seedAtelier(page);
  await page.addInitScript(() => { try { localStorage.setItem('desktop.lang', 'fr'); localStorage.setItem('desktop.theme', 'dark'); } catch { /* ignore */ } });
  await realFonts(page);
  await installCursor(page, { x: 600, y: 450 });
  const extras: NonNullable<Parameters<typeof fakeDaemon>[2]> & FakeInfra = {
    projects: twoProjects, machines: [{ id: 'local', label: 'Laptop' }], openrig: running('0.8.1', NOW), infra: { infra: infra(4242, NOW) }, board: { board: BOARD }, map: { map: MAP }, update: NEWER,
    daemon: { version: LEDGE_VERSION, install: 'npm', systemd: true, openrig: true, openrigAsks: true, openrigBoard: true, openrigInfra: true, openrigMap: true, openrigSpecs: true, openrigUpdate: true, openrigRig: true, ping: true },
    updateAct: ask => { if (ask.kind !== 'start') return { result: 'refused' }; extras.update = during(0); return { result: 'started' }; }
  };
  const daemon = await fakeDaemon(page, [], extras);
  /** The daemon tells where the update is, and OpenRig's own state with it: the clock goes on as the steps say. */
  const step = async (n: number) => {
    const ms = NOW + TOOK.slice(0, n).reduce((sum, x) => sum + x, 0), over = n === STEPS.length;
    await page.clock.setFixedTime(new Date(ms));
    extras.update = during(n);
    extras.openrig = over ? running('0.8.3', ms) : n < 2 ? running('0.8.1', ms) : stopped(ms);
    // Read a moment after the state that says it runs, as the screen asks for it then.
    if (over) extras.infra = { infra: infra(5151, ms + 1000) };
    daemon.push({ type: 'openrig.state', state: extras.openrig });
    daemon.push({ type: 'openrig.updateChanged', view: extras.update });
  };
  await page.goto('/');
  await expect(page.locator('.ide')).toBeVisible({ timeout: 45_000 });
  await page.getByRole('navigation', { name: 'Barre d’activité' }).getByRole('button', { name: 'Rigs OpenRig' }).click();
  const menu = page.getByRole('navigation', { name: 'Sections d’OpenRig' });
  await expect(menu.getByRole('button')).toHaveText([/^Missions/, /^Topologie/, /^Spécifications/, /^Infrastructure/]);
  await menu.getByRole('button', { name: /^Topologie/ }).click();
  await expect(page.locator('.topo-canvas').getByRole('button', { name: /^lead/i }).first()).toBeVisible();
  const entry = menu.getByRole('button', { name: /^Infrastructure/ }), dot = menu.locator('.ide-orp-nd');
  await expect(dot).toHaveClass(/warn/);
  await page.evaluate(() => document.fonts.ready);
  const card = page.locator('.ide-orp [data-card=updates]'), dialog = page.getByRole('dialog');
  const rest = await restPoint(page, entry);
  const p = new Pointer(page, rest.x, rest.y);
  await p.park();
  await page.waitForTimeout(600);

  // Without it a caption right of the window's middle wraps early, on the room left at its right.
  await page.addStyleTag({ content: '#zz-caption { width: max-content }' });
  const shot = await shoot(page, 'openrig-update', entry, { crf: 22 });
  const pause = (ms: number) => page.waitForTimeout(ms);

  // 1. The menu's amber dot. The pointer rests just under it, so it hides neither the dot nor the word.
  await shot.caption('Un point jaune au menu : OpenRig a une nouvelle version');
  const db = (await dot.boundingBox())!;
  await p.to(db.x + db.width / 2, db.y + db.height + 5, 900);
  await pause(1900);

  // 2. The card comes first.
  await p.click(entry, 400);
  await expect(card).toContainText('0.8.3 disponible');
  await shot.caption('La carte passe en premier : rien ne démarre sans ton accord');
  const first = (await card.boundingBox())!;
  await p.to(first.x + first.width - 60, first.y + first.height / 2, 800);
  await shot.look({ x: first.x, y: first.y - 62, width: 832, height: 508 });
  await pause(1700);
  await p.click(card.getByRole('button', { name: 'Mettre à jour…' }), 700);

  // 3. What stops, what goes on, what is saved.
  await expect(dialog).toContainText('Les 9 sièges continuent dans tmux');
  await shot.caption('Lis ce qui s’arrête, ce qui continue et ce qui est sauvegardé');
  const go = dialog.getByRole('button', { name: 'Mettre à jour', exact: true });
  const asked = (await dialog.boundingBox())!;
  await p.to(asked.x + asked.width - 40, asked.y + asked.height * 0.45, 700);
  await shot.look(dialog);
  await pause(3000);
  await p.click(go, 700);

  // 4. The steps, one after the other.
  await expect(dialog).toContainText('Téléchargement et essai de la 0.8.3…');
  expect(daemon.received.filter(m => m.type === 'openrig.update' && m.ask.kind === 'start')).toHaveLength(1);
  await shot.caption('Ledge sauvegarde la base, installe et redémarre');
  await p.to(asked.x + asked.width * 0.7, asked.y + asked.height * 0.45, 500);
  await pause(500);
  for (let n = 1; n < STEPS.length; n++) { await step(n); await pause(1000); }
  await step(STEPS.length);
  await expect(dialog).toContainText('OpenRig 0.8.3 est installé');
  await pause(1500);

  // 5. The card says so too.
  await p.click(dialog.getByRole('button', { name: 'Fermer' }).last(), 600);
  await expect(card).toContainText('à jour');
  await shot.caption('OpenRig est à jour', { top: true });
  await card.scrollIntoViewIfNeeded();
  const last = (await card.boundingBox())!;
  // Together: the pointer never leaves the frame.
  await Promise.all([p.to(last.x + last.width - 60, last.y + last.height * 0.6, 900), shot.look(card)]);
  await pause(1300);

  // 6. The backup made before stays there.
  await p.click(card.getByRole('button', { name: 'Sauvegardes…' }), 700);
  await expect(dialog).toContainText('avant la 0.8.3');
  await shot.caption('La sauvegarde faite avant reste dans « Sauvegardes »');
  await shot.look(dialog);
  const list = (await dialog.boundingBox())!;
  await p.to(list.x + list.width * 0.6, list.y + list.height - 28, 600);
  await pause(2000);
  await shot.stop();
});
