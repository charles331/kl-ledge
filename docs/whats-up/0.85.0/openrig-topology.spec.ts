import type { MapSeat, MapTask, MapTeam, OpenRigMap, OpenRigState, Session } from '@ledge/protocol';
import { test, expect, seedAtelier } from './fixtures';
import { fakeDaemon, session, twoProjects } from './daemon';
import { realFonts } from './fonts';
import { installCursor, LEDGE_VERSION, Pointer } from './zz-rec';
import { shoot } from './zz-frame';

// « What's up ? », item `openrig-topology` (#164, docs/mockups/ledge-openrig-screens-complete.html `topo`). Master copy: it runs from
// apps/desktop/e2e/ (docs/whats-up/README.md, « Recording », with V=<this folder> ID=openrig-topology).
// The window is 1180 px wide, not 1440: the whole map and its panel then fit in the frame, which stays still.
test.use({ viewport: { width: 1180, height: 600 }, deviceScaleFactor: 1, reducedMotion: 'no-preference', timezoneId: 'Europe/Paris', locale: 'fr-FR' });
test.setTimeout(180_000);

const ago = (min: number) => Date.now() - min * 60_000, iso = (min: number) => new Date(ago(min)).toISOString();
const COORDINATOR = 'coord-agent@ledge', YOU = 'ledge@external';
const LEAD = 'orch-lead@web-dev', BUILD = 'dev-build@web-dev', REVIEW = 'dev-review@web-dev', EDITOR = 'docs-lead@docs', PICTURES = 'docs-pictures@docs';
const seat = (name: string, rig: string, activity: string, o: Partial<MapSeat> = {}): MapSeat => ({ seat: `${name.replace('.', '-')}@${rig}`, name, runtime: 'claude-code', model: 'claude-opus-5-5', status: 'running', activity, stopped: false, ...o } as MapSeat);
const team = (rig: string, seats: MapSeat[]): MapTeam => ({ rig, status: 'running', seats, links: seats.slice(1).map(s => ({ from: seats[0]!.seat, to: s.seat, kind: 'delegates_to' })) });
const task = (id: string, title: string, from: string, to: string, since: number, o: Partial<MapTask> = {}): MapTask => ({ id, title, from, to, state: 'in-progress', since: ago(since), ...o });
/** The reviewer let go of its task, then works on it again. */
const mapOf = (review: 'stalled' | 'working'): OpenRigMap => ({
  at: Date.now(),
  teams: [
    team('ledge', [seat('coord.agent', 'ledge', 'idle')]),
    team('web-dev', [seat('orch.lead', 'web-dev', 'running'), seat('dev.build', 'web-dev', 'running'), seat('dev.review', 'web-dev', review === 'working' ? 'running' : 'idle', { runtime: 'codex', model: 'gpt-5.6' })]),
    team('docs', [seat('docs.lead', 'docs', 'idle'), seat('docs.pictures', 'docs', 'running')])
  ],
  tasks: [
    task('t1', 'Export CSV des rapports', LEAD, BUILD, 25), task('t2', 'Tests des dates limites', LEAD, BUILD, 20, { state: 'pending' }),
    task('t3', 'Relire l’export CSV', BUILD, REVIEW, 40, review === 'stalled' ? { kind: 'stalled' } : {}),
    task('t4', 'Refaire les images du guide', EDITOR, PICTURES, 15),
    task('t5', 'Valider le plan du guide', EDITOR, YOU, 8, { state: 'pending', kind: 'question' })
  ]
});
const stateOf = (map: OpenRigMap): OpenRigState => ({
  installed: true, version: '0.8.3', daemon: { state: 'running', port: 7433, pid: 4242 }, kernel: { state: 'stopped' }, at: iso(0), receiver: COORDINATOR, coordinator: { state: 'ready', runtime: 'claude-code' },
  rigs: map.teams.map(x => ({ id: x.rig, name: x.rig, status: x.status, lifecycleState: x.status, seats: x.seats.length, running: x.seats.length, attention: 0, uptime: null, snapshot: null,
    nodes: x.seats.map(s => ({ logicalId: s.name, session: s.seat, runtime: s.runtime, model: s.model ?? null, sessionStatus: s.status, lifecycleState: 'running', activity: s.activity, stopped: false, work: 0 })) }))
} as unknown as OpenRigState);
const agent = (id: string, name: string, address: string, state: Session['state'], used: number, o: Partial<Session> = {}): Session =>
  session(id, { name, title: name, project: 'website', cwd: '/w/website', state, rig: { seat: address, name: address.split('@')[1]! }, context: { used, window: 200_000, at: iso(0) }, ...o } as Partial<Session>);
const reviewer = (state: Session['state']) => agent('review', 'Relecteur', REVIEW, state, 62_000, { tool: 'codex', model: 'gpt-5.6' });
const SESSIONS = [agent('coord', 'Ledge', COORDINATOR, 'idle', 30_000), agent('lead', 'Pilote', LEAD, 'working', 48_000), agent('build', 'Codeur', BUILD, 'working', 91_000), reviewer('idle'),
  agent('editor', 'Rédaction', EDITOR, 'idle', 40_000), agent('pictures', 'Images', PICTURES, 'working', 22_000)];

test('what\'s up: openrig-topology', async ({ page }) => {
  await seedAtelier(page);
  await page.addInitScript(() => { try { localStorage.setItem('desktop.lang', 'fr'); localStorage.setItem('desktop.theme', 'dark'); } catch { /* ignore */ } });
  await realFonts(page);
  await installCursor(page, { x: 600, y: 300 });
  const extras: NonNullable<Parameters<typeof fakeDaemon>[2]> = {
    projects: twoProjects, machines: [{ id: 'local', label: 'Laptop' }], openrig: stateOf(mapOf('stalled')), map: { map: mapOf('stalled') }, seat: () => ({ ok: true, adopted: false }),
    board: { board: { openrig: 'ok', gate: { state: 'ready', isDefault: true, appAnswers: true, lastEventAt: iso(0) }, coordinator: { seat: COORDINATOR, state: 'ready', handling: 0 }, missions: [], cards: [] } },
    asks: { channel: { state: 'ready', person: { address: YOU, name: 'Toi' }, slack: false }, asks: [] },
    daemon: { version: LEDGE_VERSION, install: 'npm', systemd: true, openrig: true, openrigAsks: true, openrigBoard: true, openrigInfra: true, openrigRig: true, openrigMap: true, openrigSeats: true, ping: true }
  };
  const daemon = await fakeDaemon(page, SESSIONS, extras);
  await page.goto('/');
  await expect(page.locator('.ide')).toBeVisible({ timeout: 45_000 });
  await page.getByRole('navigation', { name: 'Barre d’activité' }).getByRole('button', { name: 'Rigs OpenRig' }).click();
  await page.getByRole('navigation', { name: 'Sections d’OpenRig' }).getByRole('button', { name: /^Topologie/ }).click();
  const screen = page.locator('.ide-orp'), map = screen.locator('.topo-canvas'), side = screen.locator('.topo-side');
  const on = (name: RegExp) => map.getByRole('button', { name }).first();
  await expect(on(/^Relecteur, Lâché/)).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const you = (await on(/^Toi/).boundingBox())!;
  const p = new Pointer(page, you.x + you.width + 120, you.y + 10);
  await p.park();
  await page.waitForTimeout(600);

  // Without it a caption right of the window's middle wraps early, on the room left at its right.
  await page.addStyleTag({ content: '#zz-caption { width: max-content }' });
  const whole = (await screen.boundingBox())!;
  const shot = await shoot(page, 'openrig-topology', { x: whole.x + whole.width - 848, y: whole.y, width: 832, height: 508 }, { crf: 22 });
  const pause = (ms: number) => page.waitForTimeout(ms);

  // 1. « Équipes »: who leads whom.
  await shot.caption('Tes équipes, et qui dirige qui');
  await pause(2600);

  // 2. A team at work.
  await shot.caption('Un point vert : l’agent travaille');
  await p.over(on(/^Pilote/), 800);
  await pause(300);
  await p.over(on(/^Codeur/), 600);
  await pause(1300);

  // 3. « Flux »: the tasks in flight.
  await shot.caption('Flux : les tâches en vol');
  await p.click(screen.getByRole('button', { name: 'Flux', exact: true }), 900);
  await expect(on(/^Pilote → Codeur, 2 tâches/)).toBeVisible();
  await pause(2200);

  // 4. An agent that let go of its task, and its panel.
  await shot.caption('Relecteur est lâché : il n’avance plus');
  await p.click(on(/^Relecteur, Lâché/), 900);
  const wake = side.getByRole('button', { name: 'Réveiller' });
  await expect(wake).toBeVisible();
  await pause(2700);

  // 5. Awake again.
  await shot.caption('Le réveiller lui renvoie sa tâche');
  await pause(500);
  // The map read that follows the wake is answered once the agent is back at work, below.
  extras.map = undefined;
  await p.click(wake, 800);
  await expect(side).toContainText('Réveil envoyé.');
  expect(daemon.received.filter(m => m.type === 'openrig.unblock')).toEqual([expect.objectContaining({ gesture: 'wake', qitemId: 't3', seat: REVIEW })]);
  await pause(1300);
  extras.map = { map: mapOf('working') };
  const read = daemon.received.filter(m => m.type === 'openrig.map').at(-1)!;
  daemon.push({ type: 'openrig.mapState', requestId: read.requestId, map: mapOf('working') });
  extras.openrig = stateOf(mapOf('working'));
  daemon.push({ type: 'session.updated', session: reviewer('working') });
  daemon.push({ type: 'openrig.state', state: extras.openrig });
  await expect(on(/^Relecteur, Travaille/)).toBeVisible();
  await expect(side).not.toContainText('Lâchée');
  await shot.caption('Il repasse au vert');
  await pause(1900);

  // 6. « Toi »: what waits for the person.
  await shot.caption('Toi : ce que les équipes te demandent');
  await p.click(on(/^Toi/), 1000);
  await expect(side).toContainText('Valider le plan du guide');
  await p.over(side.getByRole('button', { name: 'Ouvrir « À toi »' }), 900);
  await pause(1900);
  await shot.stop();
});
