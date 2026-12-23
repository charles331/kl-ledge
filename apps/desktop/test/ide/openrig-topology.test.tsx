import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { DaemonClient, DaemonStatus, MachineState } from '@ledge/fleet';
import { useOpenRig } from '@ledge/fleet/openrig';
import type { OpenRigBoardState } from '@ledge/fleet/openrigBoard';
import { fakeSession } from '@ledge/fleet/test/mockDaemon';
import { COORDINATOR_SEAT, type ClientMessage, type HumanAsk, type MapSeat, type MapTask, type MapTeam, type OpenRigMap, type OpenRigState, type SeatAnswer, type ServerMessage, type Session } from '@ledge/protocol';
import { en } from '../../src/i18n/en';
import { fr } from '../../src/i18n/fr';
import { LangProvider } from '../../src/i18n/lang';
import { SCREEN_POLL_MS } from '../../src/ide/openrig/infra/input';
import { DAEMON_PREFS_DEFAULT } from '../../src/ide/openrig/prefs';
import { layoutMap, type Box } from '../../src/ide/openrig/topology/layout';
import { linesOf, sceneOf } from '../../src/ide/openrig/topology/mapModel';
import { Topology } from '../../src/ide/openrig/topology/Topology';
import { OpenRigView } from '../../src/ide/openrig/OpenRigView';
import { useRigConfirm } from '../../src/ide/rigs/RigConfirm';
import { rigTab } from '../../src/workspace/store';
import { TabPlaceContext } from '../../src/workspace/tabPlace';

// OpenRig › Topologie (#164), against docs/mockups/ledge-openrig-screens-complete.html (`#topo-<state>`), in French.

const NOW = new Date(2026, 11, 22, 14, 36).getTime(), MIN = 60_000;
const ago = (min: number) => NOW - min * MIN;
beforeEach(() => { localStorage.clear(); vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], now: NOW }); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); Reflect.deleteProperty(document, 'visibilityState'); });

const seat = (name: string, rig: string, o: Partial<MapSeat> = {}): MapSeat => ({ seat: `${name.replace('.', '-')}@${rig}`, name, runtime: 'claude-code', model: 'claude-opus-5-5', status: 'running', activity: 'idle', stopped: false, ...o });
const team = (rig: string, seats: MapSeat[], o: Partial<MapTeam> = {}): MapTeam => ({ rig, status: 'running', seats, links: seats.slice(1).map(s => ({ from: seats[0]!.seat, to: s.seat, kind: 'delegates_to' })), ...o });
let n = 0;
const task = (title: string, from: string, to: string, o: Partial<MapTask> = {}): MapTask => ({ id: `t${++n}`, title, from, to, state: 'in-progress', since: ago(70), ...o });
const DEV = 'ledge-dev', STORY = 'story-development', YOU = 'ledge@external', BACK = 'dev-back@ledge-dev', LEAD = 'pilot-lead@ledge-dev', FRONT = 'dev-front@ledge-dev', QA = 'dev-qa@story-development', BUILD = 'dev-build@story-development', CHIEF = 'orch-lead@story-development', REVIEW = 'review-codex@ledge-dev';
const ledge = () => team('ledge', [seat('coord.agent', 'ledge', { activity: 'running' })]);
const dev = (rig = DEV) => team(rig, [seat('pilot.lead', rig, { activity: 'running' }), seat('design.ux', rig), seat('dev.front', rig, { activity: 'running' }), seat('dev.back', rig, { model: 'claude-sonnet-5-5' }), seat('review.codex', rig, { runtime: 'codex', model: 'gpt-5.6' })]);
const story = () => team(STORY, [seat('orch.lead', STORY, { activity: 'running' }), seat('dev.build', STORY, { runtime: 'codex', activity: 'running' }), seat('dev.qa', STORY)]);
const off = () => team('epic-qa', [seat('qa.lead', 'epic-qa', { status: 'exited', stopped: true }), seat('qa.run', 'epic-qa', { runtime: 'codex', status: 'exited', stopped: true })], { status: 'stopped' });
const tasks = (): MapTask[] => [
  task('Écran Infrastructure', LEAD, FRONT, { card: 'c-infra' }), task('Captures claires et sombres', LEAD, FRONT, { state: 'pending' }),
  task('Câbler le protocole', LEAD, BACK, { id: 'x-proto', kind: 'stalled', since: ago(40), card: 'c-proto' }), task('Relire l’écran Infrastructure', FRONT, REVIEW),
  task('Écrire l’export CSV', CHIEF, BUILD), task('Tester l’export CSV', BUILD, QA, { state: 'blocked', kind: 'held', until: new Date(2026, 11, 22, 15).getTime() }),
  task('Choisir l’équipe pour l’export CSV', CHIEF, YOU, { state: 'pending', kind: 'question', since: ago(8), card: 'c-choose' })
];
const map = (o: Partial<OpenRigMap> = {}): OpenRigMap => ({ at: NOW, teams: [ledge(), dev(), story(), off()], tasks: tasks(), ...o });
const state = (o: Partial<OpenRigState> = {}): OpenRigState => ({
  installed: true, version: '0.8.3', daemon: { state: 'running', port: 7433 }, kernel: { state: 'stopped' }, at: new Date(NOW).toISOString(), receiver: COORDINATOR_SEAT,
  rigs: map().teams.map(t => ({ id: t.rig, name: t.rig, status: t.status, lifecycleState: t.status, seats: t.seats.length, running: t.status === 'running' ? t.seats.length : 0, attention: 0, uptime: null, snapshot: t.rig === DEV ? '13:40' : null,
    ...(t.rig === DEV ? { specPath: 'openrig/rig.yaml' } : {}), nodes: t.seats.map(s => ({ logicalId: s.name, session: s.seat, runtime: s.runtime, model: s.model ?? null, sessionStatus: s.status, lifecycleState: 'running', activity: s.activity, stopped: s.stopped, work: 0 })) })), ...o
} as OpenRigState);
const machine = (o: object = {}) => ({ id: 'local', label: 'Laptop', ready: true, status: 'open', recents: [], sessions: [], launcher: null, daemon: { openrigBoard: true, openrigMap: true, openrigSeats: true }, ...o }) as unknown as MachineState;
const session = (id: string, name: string, s: string, o: Partial<Session> = {}): Session => fakeSession(id, { name, machineId: 'local', state: 'idle', rig: { seat: s, name: s.split('@')[1]! }, ...o });
const SESSIONS = (): Session[] => [
  session('s-back', 'Dev back', BACK, { context: { used: 82, window: 100 } } as Partial<Session>), session('s-front', 'Dev front', FRONT, { state: 'working' }), session('s-coord', 'Ledge', COORDINATOR_SEAT, { state: 'working' }),
  session('s-review', 'Relecteur', REVIEW, { background: [{ id: 'b', label: 'pnpm test', since: new Date(ago(6)).toISOString() }] }), session('s-lead', 'Lead', LEAD, { state: 'working' })
];
const BOARD = { stale: false, read: { openrig: 'ok', gate: { state: 'ready', isDefault: true, appAnswers: true }, missions: [{ id: 'm164', title: '#164' }], cards: [
  { id: 'c-proto', column: 'waiting', kind: 'stalled', since: '', title: 't', asks: [], updates: 0, mission: 'm164' }] } } as unknown as OpenRigBoardState;

function fake() {
  const listeners = new Set<(m: ServerMessage) => void>(), sent: ClientMessage[] = [];
  const client = {
    send: (m: ClientMessage) => { sent.push(m); }, status: (): DaemonStatus => 'open', onStatus: () => () => {},
    onMessage: (f: (m: ServerMessage) => void) => { listeners.add(f); return () => { listeners.delete(f); }; }
  } as unknown as DaemonClient;
  const emit = (m: unknown) => act(async () => { listeners.forEach(f => f(m as ServerMessage)); });
  const last = (type: ClientMessage['type']) => [...sent].reverse().find(m => m.type === type) as { requestId: string } | undefined;
  return {
    client, sent, emit, last,
    maps: () => sent.filter(m => m.type === 'openrig.map').length,
    map: (o: { map?: OpenRigMap; error?: string }) => emit({ type: 'openrig.mapState', requestId: last('openrig.map')!.requestId, machineId: 'local', ...o }),
    seatAsks: () => sent.filter(m => m.type === 'openrig.seatAsk') as unknown as { requestId: string; seat: string; ask: { kind: string } }[],
    answer: (answer: SeatAnswer) => emit({ type: 'openrig.seatAnswer', requestId: last('openrig.seatAsk')!.requestId, machineId: 'local', answer }),
    acts: () => sent.filter(m => m.type === 'openrig.act').map(m => (m as { action: unknown }).action)
  };
}
interface Opts { map?: OpenRigMap; error?: string; state?: OpenRigState | null; machines?: MachineState[]; machine?: string; sessions?: Session[]; asks?: HumanAsk[]; visible?: boolean; lang?: 'fr' | 'en' }
async function mount(o: Opts = {}) {
  const f = fake(), dispatch = vi.fn(), onTab = vi.fn(), onLaunch = vi.fn();
  function Page(p: Opts) {
    const id = p.machine ?? 'local', view = useOpenRig(f.client, id), conf = useRigConfirm(view, () => true, { prefs: DAEMON_PREFS_DEFAULT, state: view.state });
    return <Topology client={f.client} machines={p.machines ?? [machine()]} machine={id} view={view} conf={conf} prefs={DAEMON_PREFS_DEFAULT} board={BOARD} sessions={p.sessions ?? SESSIONS()} asks={p.asks ?? []}
      dispatch={dispatch} onTab={onTab} onLaunch={onLaunch} />;
  }
  const tree = (over: Opts) => { const p = { ...o, ...over }; return <LangProvider lang={p.lang ?? 'fr'}><TabPlaceContext.Provider value={{ key: 'k', group: 'g', visible: p.visible ?? true, active: true }}><Page {...p} /></TabPlaceContext.Provider></LangProvider>; };
  const r = render(tree({}));
  if (o.state !== null) await f.emit({ type: 'openrig.state', requestId: f.last('openrig.status')!.requestId, machineId: 'local', state: o.state ?? state() });
  if (f.last('openrig.map')) await f.map(o.error ? { error: o.error } : { map: o.map ?? map() });
  return { f, dispatch, onTab, onLaunch, container: r.container, again: (over: Opts) => r.rerender(tree(over)) };
}
const click = async (name: string | RegExp, within_?: HTMLElement) => { fireEvent.click((within_ ? within(within_) : screen).getByRole('button', { name })); await act(async () => {}); };
const panel = () => screen.getByRole('complementary');
const facts = () => Object.fromEntries([...panel().querySelectorAll('dl > div')].map(d => [d.querySelector('dt')!.textContent, d.querySelector('dd')!.textContent]));

describe('the map', () => {
  it('equipes: the teams, their seats, what each does and what it holds', async () => {
    const { container } = await mount();
    expect(screen.getByRole('heading', { name: 'Topologie' })).toBeTruthy();
    expect(screen.getByText('3 rigs · 10 sièges · 6 tâches en vol')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Équipes' }).getAttribute('aria-pressed')).toBe('true');
    for (const name of [/^Dev back, Sans activité, 1 tâche$/, /^Dev front, Travaille, 2 tâches$/, /^Relecteur, En arrière-plan, 1 tâche$/, /^qa, En pause, 1 tâche$/, /^ux, Disponible$/, /^Toi, T’attend, 1 tâche$/, /^Ledge, coordinateur, Travaille$/, /^run, Arrêté$/])
      expect(screen.getByRole('button', { name }), String(name)).toBeTruthy();
    expect(screen.getByRole('button', { name: /^ledge-dev\b/ }).textContent).toBe('ledge-dev5 sièges');
    expect(screen.getByRole('button', { name: /^epic-qa\b/ }).textContent).toBe('epic-qaarrêté');
    expect(screen.getByText('qui dirige qui')).toBeTruthy(); expect(screen.getByText('te demande')).toBeTruthy();
    // Six lead links and the coordinator's two; only the team that asks is linked to the person.
    expect(container.querySelectorAll('path.topo-lead')).toHaveLength(7);
    expect(container.querySelectorAll('path.topo-coord')).toHaveLength(2);
    expect(container.querySelectorAll('.topo-map path.topo-ask')).toHaveLength(1);
    expect(screen.queryByRole('complementary')).toBeNull();
  });

  it('flux: the tasks in flight, and none of the lead links', async () => {
    const { container } = await mount();
    await click('Flux');
    expect(screen.getByText('tâches en vol')).toBeTruthy();
    expect(container.querySelectorAll('path.topo-lead, path.topo-coord')).toHaveLength(0);
    expect(screen.getAllByRole('button', { name: / → / }).map(b => b.getAttribute('aria-label'))).toEqual(['Lead → Dev front, 2 tâches', 'Lead → Dev back, 1 tâche', 'Dev front → Relecteur, 1 tâche', 'lead → build, 1 tâche', 'build → qa, 1 tâche']);
  });

  it('flux: tasks from the coordinator and between teams have a link of their own, team to team', async () => {
    await mount({ map: map({ tasks: [task('Découper la #164', COORDINATOR_SEAT, LEAD), task('Fini', LEAD, COORDINATOR_SEAT), task('Prêter un schéma', BACK, QA)] }) });
    await click('Flux');
    await click('Ledge et ledge-dev, 2 tâches');
    expect(within(panel()).getByRole('heading', { name: 'Ledge et ledge-dev' })).toBeTruthy();
    expect(within(panel()).getByText(/^Ledge → Lead/)).toBeTruthy(); expect(within(panel()).getByText(/^Lead → Ledge/)).toBeTruthy();
    await click('ledge-dev → story-development, 1 tâche');
    expect(within(panel()).getByText(/^Dev back → qa/)).toBeTruthy();
  });

  it('beaucoup: a team over eight seats is one line of dots until it is opened', async () => {
    const big = team('epic-split', Array.from({ length: 10 }, (_, i) => seat(`dev.s${i}`, 'epic-split')));
    const { container } = await mount({ map: map({ teams: [ledge(), big, dev()] }) });
    const title = screen.getByRole('button', { name: /^epic-split\b/ });
    expect(title.textContent).toBe('epic-split10 sièges · replié'); expect(title.getAttribute('aria-expanded')).toBe('false');
    expect(container.querySelectorAll('.topo-rig .topo-dots .topo-dot')).toHaveLength(10);
    fireEvent.click(title);
    expect(screen.getByRole('button', { name: /^s9, Disponible$/ })).toBeTruthy();
    expect(within(panel()).getByRole('heading', { name: 'epic-split' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^epic-split\b/ }));
    expect(screen.queryByRole('button', { name: /^s9/ })).toBeNull();
  });

  it('kernel: it holds the coordinator’s place, without its plain terminals, and can be replaced', async () => {
    const kernel = team('kernel', [seat('operator.agent', 'kernel'), seat('advisor.lead', 'kernel'), seat('queue.worker', 'kernel'), seat('op.human', 'kernel', { runtime: 'terminal' })]);
    const st = state({ receiver: 'operator-agent@kernel', rigs: [{ ...state().rigs[0]!, id: 'kernel', name: 'kernel', nodes: [] }] } as Partial<OpenRigState>);
    const { dispatch } = await mount({ map: map({ teams: [kernel, dev()] }), state: st });
    await click(/^Kernel, 3 sièges système/);
    expect(within(panel()).getByText('Le kernel tient la place du coordinateur')).toBeTruthy();
    expect(within(panel()).queryByText('Gérer le siège')).toBeNull();
    await click('Remplacer le kernel…');
    expect(dispatch).toHaveBeenCalledWith({ type: 'openrig', machine: 'local', section: 'infrastructure' });
  });

  it('arrete: the last map, dated, every agent stopped, and OpenRig to start', async () => {
    const { f, container } = await mount({ map: map({ stale: true, at: new Date(2026, 11, 22, 2, 24).getTime() }), state: state({ daemon: { state: 'stopped' }, rigs: [] } as Partial<OpenRigState>) });
    expect(screen.getByText('lue à 02:24')).toBeTruthy();
    expect(screen.getByText('OpenRig est arrêté sur Laptop.')).toBeTruthy(); expect(screen.getByText(/Voici la dernière carte lue\./)).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Dev back, Arrêté$/ })).toBeTruthy(); expect(screen.getByRole('button', { name: /^Toi$/ })).toBeTruthy();
    expect(container.querySelectorAll('.topo-map path.topo-ask')).toHaveLength(0);
    await click('Démarrer OpenRig');
    expect(f.acts()).toEqual([{ kind: 'daemon.start', restore: 'last' }]);
  });

  it('vide: what a rig is, and how to launch one', async () => {
    const { onLaunch, dispatch } = await mount({ map: map({ teams: [ledge()], tasks: [] }) });
    expect(screen.getByText('Aucune équipe pour l’instant')).toBeTruthy();
    expect(screen.getByText('Un rig est une équipe d’agents qui se passent le travail. Lance-en un depuis une spec : il apparaît ici.')).toBeTruthy();
    await click('Lancer un rig…');
    expect(onLaunch).toHaveBeenCalledWith('local');
    await click('Voir les specs');
    expect(dispatch.mock.calls).toEqual([[{ type: 'openrig', machine: 'local', section: 'specs' }]]);
  });

  it('what is not known is neither calm nor an alarm', async () => {
    await mount({ sessions: [], map: map({ teams: [ledge(), team(DEV, [seat('pilot.lead', DEV, { activity: 'unknown' }), seat('dev.back', DEV, { status: 'unknown', activity: 'a word from later' })])], tasks: [] }) });
    expect(screen.getByRole('button', { name: /^lead, Inconnue$/ }).querySelector('.topo-dot.unknown')).toBeTruthy();
    expect(screen.getByRole('button', { name: /^back, Inconnue$/ })).toBeTruthy();
  });

  it('a failed read keeps the map, says its date and can be tried again; offline, no agent is said to do anything', async () => {
    const { f, again } = await mount();
    act(() => { vi.advanceTimersByTime(SCREEN_POLL_MS); });
    await f.map({ error: 'failed' });
    expect(screen.getByText('Ledge n’a pas pu relire OpenRig sur Laptop.')).toBeTruthy(); expect(screen.getByText(/dernière lecture, à 14:36/)).toBeTruthy();
    const before = f.maps(); await click('Réessayer'); expect(f.maps()).toBe(before + 1);
    again({ machines: [machine({ ready: false })] });
    await f.map({ error: 'offline' });
    expect(screen.getByText('Laptop est hors ligne.')).toBeTruthy();
    // What the person was asked may be answered since: no alarm, and not « nothing » either.
    expect(screen.getByRole('button', { name: 'Toi, Inconnue' })).toBeTruthy();
    expect(document.querySelector('.topo-map .topo-ask')).toBeNull();
    await click(/^Dev back, Inconnue/);
    for (const name of ['Écrire', 'Capturer']) expect((within(panel()).getByRole('button', { name }) as HTMLButtonElement).disabled, name).toBe(true);
  });

  it('an older Ledge gives its team list, with the notice and no word on the tasks', async () => {
    await mount({ error: 'outdated' });
    expect(screen.getByText('Le Ledge de Laptop est trop ancien')).toBeTruthy();
    expect(screen.getByText('3 rigs · 10 sièges')).toBeTruthy();
    await click(/^ux, Disponible/);
    expect(within(panel()).queryByText('Aucune tâche ouverte.')).toBeNull();
  });

  it('asks nothing while its tab is hidden, and keeps its panel for the return', async () => {
    const { f, again } = await mount();
    await click(/^Dev back,/);
    const at = f.maps();
    again({ visible: false });
    act(() => { vi.advanceTimersByTime(SCREEN_POLL_MS * 4); });
    expect(f.maps()).toBe(at);
    again({ visible: true });
    expect(f.maps()).toBeGreaterThan(at);
    expect(within(panel()).getByRole('heading', { name: 'Dev back' })).toBeTruthy();
  });

  it('zooms, and fits again', async () => {
    const { container } = await mount();
    const scale = () => container.querySelector<HTMLElement>('.topo-map')!.style.transform;
    const fit = scale();
    await click('Agrandir'); expect(scale()).not.toBe(fit);
    await click('Ajuster'); expect(scale()).toBe(fit);
    await click('Réduire'); expect(scale()).not.toBe(fit);
  });

  it('the keyboard reaches every seat, team and link, and Escape gives the focus back', async () => {
    vi.useRealTimers();
    const user = userEvent.setup();
    await mount();
    await click('Flux');
    const reached = new Set<string>();
    for (let i = 0; i < 40; i++) { await user.tab(); const name = document.activeElement?.getAttribute('aria-label'); if (name) reached.add(name.split(',')[0]!); }
    for (const name of ['Ledge', 'ledge-dev', 'Lead', 'ux', 'Dev front', 'Dev back', 'Relecteur', 'story-development', 'build', 'qa', 'epic-qa', 'run', 'Toi', 'Lead → Dev front']) expect(reached.has(name), name).toBe(true);
    const back = screen.getByRole('button', { name: /^Dev back,/ });
    back.focus(); await user.keyboard('{Enter}');
    expect(panel().contains(document.activeElement)).toBe(true);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('complementary')).toBeNull(); expect(document.activeElement).toBe(back);
  });
});

describe('the panels', () => {
  it('a seat let go: since when, what it holds, and its wake', async () => {
    const { f, dispatch } = await mount();
    await click(/^Dev back,/);
    const p = within(panel());
    expect(p.getByText('dev-back@ledge-dev')).toBeTruthy(); expect(p.getByText('Claude Code')).toBeTruthy();
    expect(p.getByText('Sans activité depuis 40 min')).toBeTruthy(); expect(p.getByText('Il tient une tâche ouverte mais ne fait plus rien. Le réveiller lui renvoie sa tâche.')).toBeTruthy();
    expect(facts()).toEqual({ Activité: 'Sans activité', Modèle: 'sonnet-5-5 · enregistré', Équipe: 'ledge-dev', Contexte: '82 %' });
    /* The seat's activity, then its task's state. */ expect(p.getAllByText('Sans activité')).toHaveLength(2); expect(p.getByText('mission #164')).toBeTruthy();
    await click('Réveiller');
    expect(f.sent.find(m => m.type === 'openrig.unblock')).toMatchObject({ gesture: 'wake', machineId: 'local', qitemId: 'x-proto', seat: BACK });
    const maps = f.maps();
    await f.emit({ type: 'openrig.unblocked', requestId: f.last('openrig.unblock')!.requestId, machineId: 'local', ok: true });
    expect(f.maps()).toBe(maps + 1);
    await click(/^Câbler le protocole/);
    expect(dispatch).toHaveBeenCalledWith({ type: 'openrig', machine: 'local', section: 'missions', card: 'c-proto', row: 'x-proto' });
  });

  it('lien: its tasks, and a task without a card has no link', async () => {
    const { dispatch } = await mount();
    await click('Flux'); await click('Lead → Dev front, 2 tâches');
    const p = within(panel());
    expect(p.getByRole('heading', { name: 'Lead → Dev front' })).toBeTruthy(); expect(p.getByText('ledge-dev · 2 tâches en vol')).toBeTruthy();
    expect(p.getByText('En cours')).toBeTruthy(); expect(p.getByText('En attente')).toBeTruthy(); expect(p.getByText('après la précédente')).toBeTruthy();
    expect(p.getByText('Un clic ouvre la carte dans Missions.')).toBeTruthy();
    expect(p.queryByRole('button', { name: /^Captures/ })).toBeNull();
    await click(/^Écran Infrastructure/);
    expect(dispatch).toHaveBeenCalledWith({ type: 'openrig', machine: 'local', section: 'missions', card: 'c-infra', row: expect.any(String) });
  });

  it('permission: what the agent waits for, answered in its thread', async () => {
    const waiting = session('s-build', 'Builder', BUILD, { state: 'waiting_permission', lastActivityAt: new Date(ago(3)).toISOString(), pending: { kind: 'permission', text: 'npm install', source: 'hook' } } as Partial<Session>);
    const { dispatch, container } = await mount({ sessions: [...SESSIONS(), waiting] });
    expect(screen.getByRole('button', { name: /^Toi, T’attend, 2 tâches$/ })).toBeTruthy();
    expect(container.querySelectorAll('.topo-map path.topo-ask')).toHaveLength(1);
    await click(/^Builder, T’attend/);
    expect(within(panel()).getByText('T’attend depuis 3 min')).toBeTruthy(); expect(within(panel()).getByText('npm install')).toBeTruthy();
    await click('Répondre dans son fil');
    expect(dispatch).toHaveBeenCalledWith({ type: 'open', id: 's-build' });
  });

  it('on hold, or with a command in the background', async () => {
    await mount();
    await click(/^qa, En pause/);
    expect(within(panel()).getByText('En pause jusqu’à 15:00')).toBeTruthy();
    await click(/^Relecteur,/);
    expect(within(panel()).getByText('Disponible, une commande tourne')).toBeTruthy(); expect(panel().textContent).toContain('pnpm test, depuis 6 min.');
    expect(within(panel()).getByText('Codex')).toBeTruthy();
  });

  it('rig: its power asks first, and its facts', async () => {
    const { f, onTab } = await mount();
    await click(/^ledge-dev\b/);
    const p = within(panel());
    expect(p.getByText('Laptop · 5 sièges · en marche')).toBeTruthy();
    await f.emit({ type: 'openrig.permissionList', requestId: f.last('openrig.permissions')!.requestId, machineId: 'local', rig: DEV, seats: [] });
    expect(facts()).toMatchObject({ Spec: 'openrig/rig.yaml', Snapshot: '13:40', Tâches: '4 ouvertes, 1 sans activité' });
    await click('Arrêter…');
    expect(f.acts()).toEqual([]);
    const ask = p.getByRole('group', { name: /ledge-dev/ });
    fireEvent.click(within(ask).getAllByRole('button')[0]!);
    expect(f.acts()).toEqual([{ kind: 'rig.stop', rig: DEV, snapshot: true }]);
    await click('Ouvrir l’onglet Rig');
    expect(onTab).toHaveBeenCalledWith(expect.objectContaining({ kind: 'rig' }));
  });

  it('the person: what the teams ask, with its card', async () => {
    const { dispatch } = await mount();
    await click(/^Toi,/);
    const p = within(panel());
    expect(p.getByText('ledge@external')).toBeTruthy(); expect(p.getByText('Question')).toBeTruthy(); expect(p.getByText('lead, story-development · il y a 8 min')).toBeTruthy();
    await click('Ouvrir « À toi »');
    expect(dispatch).toHaveBeenLastCalledWith({ type: 'openrig', machine: 'local', section: 'missions' });
  });

  it('a stopped seat: of a running team it restarts alone, of a stopped one its rig starts', async () => {
    const d = dev(); d.seats[3] = { ...d.seats[3]!, stopped: true, status: 'exited' };
    const { f } = await mount({ sessions: [], map: map({ teams: [ledge(), d, off()], tasks: [] }) });
    await click(/^back, Arrêté/);
    expect(facts()).toMatchObject({ Activité: 'Arrêté', Contexte: '—' }); expect(within(panel()).getByText('Aucune tâche ouverte.')).toBeTruthy();
    for (const name of ['Terminal', 'Écrire', 'Capturer']) expect((within(panel()).getByRole('button', { name }) as HTMLButtonElement).disabled, name).toBe(true);
    await click('Redémarrer ce siège');
    expect(f.seatAsks().at(-1)).toMatchObject({ seat: BACK, ask: { kind: 'launch' } });
    await f.answer({ ok: false, reason: 'busy' });
    expect(within(panel()).getByRole('alert').textContent).toContain('Une autre action OpenRig est en cours');
    await click(/^run, Arrêté/); await click('Démarrer son rig…');
    expect(f.acts()).toEqual([{ kind: 'rig.start', rig: 'epic-qa' }]);
  });

  it('an adopted seat: asked when its panel opens; what OpenRig refuses is greyed with the reason', async () => {
    const { f } = await mount();
    await click(/^Dev back,/);
    expect(f.seatAsks().map(a => [a.seat, a.ask.kind])).toEqual([[BACK, 'read']]);
    const stop = () => within(panel()).getByRole('button', { name: /^Arrêter le siège…/ }) as HTMLButtonElement;
    expect(stop().disabled).toBe(false);
    await f.answer({ ok: true, adopted: true, stopped: false });
    expect(stop().disabled).toBe(true);
    expect((within(panel()).getByRole('button', { name: /^Relancer à neuf…/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((within(panel()).getByRole('button', { name: /^Changer de modèle…/ }) as HTMLButtonElement).disabled).toBe(false);
    expect(within(panel()).getByText('OpenRig n’a pas démarré cet agent : il refuse de l’arrêter.')).toBeTruthy();
    // The answer was about that seat only.
    await click(/^Dev front,/);
    expect(stop().disabled).toBe(false);
  });

  it('opens the gestures: the field in the panel, the windows, with the running seats that may take over', async () => {
    const { f, onTab } = await mount();
    await click(/^Dev back,/);
    await click('Écrire'); expect(within(panel()).getByRole('textbox', { name: /Message à Dev back/ })).toBeTruthy();
    await click('Terminal'); expect(onTab).toHaveBeenCalledWith({ kind: 'terminal', ref: 'agent:s-back' });
    await click(/^Arrêter le siège…/);
    const dialog = screen.getByRole('dialog', { name: 'Arrêter Dev back ?' });
    expect(within(dialog).getByText('Câbler le protocole')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('radio', { name: /siège précis/ }));
    const names = [...within(dialog).getByRole('combobox').querySelectorAll('option')].map(o => o.textContent);
    expect(names).toContain('Dev front · ledge-dev'); expect(names.join()).not.toContain('epic-qa');
    // Its answer is dropped once the window is closed: the map says what came of it.
    const maps = f.maps(); fireEvent.click(within(dialog).getByRole('button', { name: 'Annuler' })); await act(async () => {});
    expect(f.maps()).toBe(maps + 1); expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('closes when its team, its seat or its link is gone, and does not come back by itself', async () => {
    const { f } = await mount();
    const next = async (m: OpenRigMap) => { act(() => { vi.advanceTimersByTime(SCREEN_POLL_MS); }); await f.map({ map: { ...m, at: Date.now() } }); };
    await click(/^ledge-dev\b/);
    await next(map({ teams: [ledge(), story()] }));
    expect(screen.queryByRole('complementary')).toBeNull();
    await next(map()); expect(screen.queryByRole('complementary')).toBeNull();
    await click('Flux'); await click('Lead → Dev back, 1 tâche');
    await next(map({ tasks: [] })); expect(screen.queryByRole('complementary')).toBeNull();
  });

  it('closes with the machine it was about', async () => {
    const { again } = await mount({ machines: [machine(), machine({ id: 'pc', label: 'PC' })] });
    await click(/^Dev back,/);
    again({ machine: 'pc' });
    expect(screen.queryByRole('complementary')).toBeNull();
  });

  it('is written in English too', async () => {
    await mount({ lang: 'en' });
    await click(/^Dev back,/);
    expect(within(panel()).getByText('Work it holds')).toBeTruthy();
  });
});

describe('after its review', () => {
  const build = (o: Partial<Session>) => [...SESSIONS(), session('s-build', 'Builder', BUILD, o)];

  it('a wake that comes too late says so, and its word is about that task only', async () => {
    const { f } = await mount();
    await click(/^Dev back,/); await click('Réveiller');
    await f.emit({ type: 'openrig.unblocked', requestId: f.last('openrig.unblock')!.requestId, machineId: 'local', ok: false, error: 'row_moved' });
    expect(within(panel()).getByRole('alert').textContent).toBe('Sa tâche est close ou a changé de main entre-temps : rien n’a été envoyé.');
    await f.map({ map: map({ tasks: [task('Une autre', LEAD, BACK, { id: 'x-other', kind: 'stalled', since: ago(20) })] }) });
    expect(within(panel()).queryByRole('alert')).toBeNull();
    await click('Réveiller');
    expect(f.last('openrig.unblock')).toMatchObject({ qitemId: 'x-other' });
    await f.emit({ type: 'openrig.unblocked', requestId: f.last('openrig.unblock')!.requestId, machineId: 'local', ok: true });
    expect(within(panel()).getByText('Réveil envoyé.')).toBeTruthy();
    await f.map({ map: map() });
    expect(within(panel()).getByRole('button', { name: 'Réveiller' })).toBeTruthy();
  });

  describe('a wake, as the machine says it on the task', () => {
    const TELLS = [machine({ daemon: { openrigBoard: true, openrigMap: true, openrigSeats: true, openrigTasks: true } })];
    const woken = (id: string, o: Partial<MapTask> = {}) => ({ id, sent: { at: new Date(ago(1)).toISOString(), seat: BACK, what: 'woken' as const }, ...o });
    /** The map once `x-proto` was woken: no longer let go. */
    const waiting = () => map({ tasks: tasks().map(x => { const { kind: _, ...rest } = x; return x.id === 'x-proto' ? { ...rest, ...woken('x-proto') } : x; }) });
    const status = () => within(panel()).queryByRole('status')?.textContent;

    it('is said while the agent has not resumed, wherever it was sent from and in a panel opened since; let go again, the agent can be woken again', async () => {
      const { f } = await mount({ sessions: [], machines: TELLS, map: waiting() });
      await click(/^back, Disponible/);
      expect(status()).toBe('Réveil envoyé.');
      expect(within(panel()).queryByRole('button', { name: 'Réveiller' })).toBeNull();
      expect(within(panel()).getByRole('button', { name: /^Câbler le protocole/ }).textContent).toContain('Réveil envoyé');
      await act(async () => { vi.advanceTimersByTime(60_000); });
      await f.map({ map: map() });
      expect(within(panel()).getByRole('button', { name: 'Réveiller' })).toBeTruthy();
      expect(within(panel()).queryByText(/Réveil envoyé/)).toBeNull();
    });

    it('the agent works again, as Ledge sees before the machine does: its task no longer says what was sent', async () => {
      const { f } = await mount({ sessions: [], machines: TELLS, map: waiting() });
      const item = () => within(panel()).getByRole('button', { name: /^Câbler le protocole/ }).textContent;
      await click(/^back, Disponible/);
      expect(item()).toContain('Réveil envoyé');
      await f.map({ map: { ...waiting(), teams: waiting().teams.map(t => ({ ...t, seats: t.seats.map(s => (s.seat === BACK ? { ...s, activity: 'running' } : s)) })) } });
      expect(screen.getByRole('button', { name: /^back, Travaille/ })).toBeTruthy();
      expect(item()).not.toContain('Réveil envoyé');
    });

    it('sent here, it is over once the agent resumed, though it rests again with its task open', async () => {
      const { f } = await mount({ sessions: [], machines: TELLS });
      await click(/^back, Sans activité/); await click('Réveiller');
      await f.emit({ type: 'openrig.unblocked', requestId: f.last('openrig.unblock')!.requestId, machineId: 'local', ok: true });
      expect(status()).toBe('Réveil envoyé.');
      await f.map({ map: waiting() });
      expect(status()).toBe('Réveil envoyé.');
      await act(async () => { vi.advanceTimersByTime(60_000); });
      await f.map({ map: map({ tasks: tasks().map(x => { const { kind: _, ...rest } = x; return x.id === 'x-proto' ? rest : x; }) }) });
      expect(screen.getByRole('button', { name: /^back, Disponible/ })).toBeTruthy();
      expect(within(panel()).queryByText(/Réveil envoyé/)).toBeNull();
    });

    it('of two tasks let go: the one that was woken says it, the other can be; let go again, the first can be too', async () => {
      const two = (first: Partial<MapTask>) => map({ tasks: [task('Première', LEAD, BACK, { id: 'x-1', ...first }), task('Seconde', LEAD, BACK, { id: 'x-2', kind: 'stalled', since: ago(20) })] });
      const { f } = await mount({ sessions: [], machines: TELLS, map: two({ kind: 'stalled' }) });
      await click(/^back, Sans activité/); await click('Réveiller');
      expect(f.last('openrig.unblock')).toMatchObject({ qitemId: 'x-1' });
      await f.emit({ type: 'openrig.unblocked', requestId: f.last('openrig.unblock')!.requestId, machineId: 'local', ok: true });
      await f.map({ map: two(woken('x-1')) });
      expect(within(panel()).getByRole('button', { name: /^Réveiller$/ })).toBeTruthy();
      expect(within(panel()).getByRole('button', { name: /^Réveiller$/ }).closest('.topo-box')!.textContent).not.toContain('Réveil envoyé');
      expect([...panel().querySelectorAll('.topo-its .topo-it')].map(e => e.textContent!.includes('Réveil envoyé'))).toEqual([true, false]);
      await act(async () => { vi.advanceTimersByTime(60_000); });
      await f.map({ map: two({ kind: 'stalled' }) });
      await click('Réveiller');
      expect(f.last('openrig.unblock')).toMatchObject({ qitemId: 'x-1' });
    });

    it('an older Ledge does not say it: the panel keeps what it was answered while the task stays let go', async () => {
      const { f } = await mount({ sessions: [] });
      await click(/^back, Sans activité/); await click('Réveiller');
      await f.emit({ type: 'openrig.unblocked', requestId: f.last('openrig.unblock')!.requestId, machineId: 'local', ok: true });
      await f.map({ map: map() });
      expect(status()).toBe('Réveil envoyé.');
      expect(within(panel()).queryByRole('button', { name: 'Réveiller' })).toBeNull();
    });
  });

  it('a Ledge that would wake another row is not asked', async () => {
    await mount({ machines: [machine({ daemon: { openrigBoard: true, openrigMap: true } })] });
    await click(/^Dev back,/);
    expect((within(panel()).getByRole('button', { name: 'Réveiller' }) as HTMLButtonElement).disabled).toBe(true);
    expect(within(panel()).getByText(/Le Ledge de Laptop est trop ancien pour ce geste/)).toBeTruthy();
  });

  describe('« Redémarrer ce siège »', () => {
    const down = () => { const d = dev(); d.seats[3] = { ...d.seats[3]!, stopped: true, status: 'exited' }; return map({ teams: [ledge(), d], tasks: [] }); };
    const up = () => map({ teams: [ledge(), dev()], tasks: [] });
    const NEW = 'back est reparti sur une nouvelle conversation.';
    it('what came of it stays once the map says that the agent runs, until the panel closes', async () => {
      const { f } = await mount({ sessions: [], map: down() });
      await click(/^back, Arrêté/); await click('Redémarrer ce siège');
      await f.answer({ ok: true, conversation: 'new', stopped: false });
      await f.map({ map: up() });
      expect(screen.getByRole('button', { name: /^back, Disponible/ })).toBeTruthy();
      expect(within(panel()).getByText(NEW)).toBeTruthy();
      expect(within(panel()).queryByRole('button', { name: 'Redémarrer ce siège' })).toBeNull();
      await click(/^ux,/); expect(within(panel()).queryByText(NEW)).toBeNull();
      await click(/^back, Disponible/); expect(within(panel()).queryByText(NEW)).toBeNull();
    });
    it('what runs or came while another panel was open is there on return', async () => {
      const { f } = await mount({ sessions: [], map: down() });
      await click(/^back, Arrêté/); await click('Redémarrer ce siège');
      const { requestId } = f.last('openrig.seatAsk')!;
      await click(/^ux,/); await click(/^back, Arrêté/);
      expect(within(panel()).queryByRole('button', { name: 'Redémarrer ce siège' })).toBeNull();
      await click(/^ux,/);
      await f.emit({ type: 'openrig.seatAnswer', requestId, machineId: 'local', answer: { ok: true, conversation: 'new', stopped: false } });
      await f.map({ map: up() });
      expect(within(panel()).queryByText(NEW)).toBeNull();
      await click(/^back, Disponible/);
      expect(within(panel()).getByText(NEW)).toBeTruthy();
    });
  });

  describe('a restart’s kept result', () => {
    const gone = () => { const d = dev(); d.seats[3] = { ...d.seats[3]!, stopped: true, status: 'exited' }; return map({ teams: [ledge(), d], tasks: [] }); };
    const up = () => map({ teams: [ledge(), dev()], tasks: [] });
    const NEW = 'back est reparti sur une nouvelle conversation.';
    const restarted = async () => {
      const { f } = await mount({ sessions: [], map: gone() });
      const next = async (m: OpenRigMap) => { act(() => { vi.advanceTimersByTime(SCREEN_POLL_MS); }); await f.map({ map: { ...m, at: Date.now() } }); };
      await click(/^back, Arrêté/); await click('Redémarrer ce siège');
      return { f, next, requestId: f.last('openrig.seatAsk')!.requestId };
    };
    it('goes when the agent ran and is off again: it can be restarted', async () => {
      const { f, next } = await restarted();
      await f.answer({ ok: true, conversation: 'new', stopped: false });
      // This map may have been read before it started.
      await f.map({ map: gone() }); expect(within(panel()).getByText(NEW)).toBeTruthy();
      await next(up()); expect(within(panel()).getByText(NEW)).toBeTruthy();
      await next(gone());
      expect(within(panel()).queryByText(NEW)).toBeNull();
      expect(within(panel()).getByRole('button', { name: 'Redémarrer ce siège' })).toBeTruthy();
    });
    it('goes with the next gesture on that seat', async () => {
      const { f } = await restarted();
      await f.answer({ ok: true, conversation: 'new', stopped: false });
      await f.map({ map: up() });
      await click('Écrire');
      fireEvent.change(within(panel()).getByRole('textbox', { name: /Message à back/ }), { target: { value: 'Bonjour' } });
      await click('Envoyer');
      await f.answer({ ok: true });
      expect(within(panel()).queryByText(NEW)).toBeNull();
    });
    it.each([[9, true], [11, false]])('nobody saw it for %i minutes', async (minutes, there) => {
      const { f, next, requestId } = await restarted();
      await click(/^ux,/);
      await f.emit({ type: 'openrig.seatAnswer', requestId, machineId: 'local', answer: { ok: true, conversation: 'new', stopped: false } });
      await f.map({ map: up() });
      act(() => { vi.advanceTimersByTime(minutes * MIN - SCREEN_POLL_MS); });
      await next(up());
      await click(/^back,/);
      expect(within(panel()).queryByText(NEW) !== null).toBe(there);
    });
  });

  it('« T’attend » is for the agent that is held; one that asked and goes on, or let go, is said so', async () => {
    const { container } = await mount();
    // It asked which team to take, and works.
    expect(screen.getByRole('button', { name: /^lead, Travaille$/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Toi, T’attend, 1 tâche$/ })).toBeTruthy();
    expect(container.querySelectorAll('.topo-map path.topo-ask')).toHaveLength(1);
  });
  it.each([
    ['its task waits for the answer', [task('Export', LEAD, CHIEF, { state: 'blocked', kind: 'question' })], 'idle', /^lead, T’attend/],
    ['it goes on with another task', [task('Export', LEAD, CHIEF, { state: 'blocked', kind: 'question' }), task('Autre', LEAD, CHIEF)], 'running', /^lead, Travaille/],
    ['it let a task go', [task('Export', LEAD, CHIEF, { kind: 'stalled' })], 'idle', /^lead, Sans activité/],
    ['its task is on hold', [task('Export', LEAD, CHIEF, { state: 'blocked', kind: 'held' })], 'idle', /^lead, En pause/],
    ['nothing holds it', [], 'idle', /^lead, Disponible/]
  ])('an agent that asked: %s', async (_, held, activity, name) => {
    const s = story(); s.seats[0] = { ...s.seats[0]!, activity };
    await mount({ sessions: [], map: map({ teams: [ledge(), s], tasks: [...held, task('Quelle équipe ?', CHIEF, YOU, { state: 'pending', kind: 'question' })] }) });
    expect(screen.getByRole('button', { name })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Toi, T’attend/ })).toBeTruthy();
  });
  it('a permission asked of the person holds its agent, and so does its session that waits', async () => {
    const asked = await mount({ sessions: [], map: map({ tasks: [task('npm install', BUILD, YOU, { state: 'pending', kind: 'permission' })] }) });
    expect(screen.getByRole('button', { name: /^build, T’attend/ })).toBeTruthy();
    cleanup(); void asked;
    await mount({ sessions: build({ state: 'waiting_input' }) });
    expect(screen.getByRole('button', { name: /^Builder, T’attend/ })).toBeTruthy();
  });

  it('an agent that OpenRig says needs someone is among what the person is asked', async () => {
    await mount({ sessions: [], map: map({ teams: [ledge(), team(DEV, [seat('pilot.lead', DEV, { attention: true })])], tasks: [] }) });
    await click('Toi, T’attend, 1 tâche');
    expect(within(panel()).getByText('lead attend quelqu’un dans son terminal.')).toBeTruthy();
    expect(within(panel()).queryByText('Rien ne t’attend.')).toBeNull();
    await click(/^lead, T’attend/);
    expect(within(panel()).getByText('lead attend quelqu’un dans son terminal.')).toBeTruthy();
  });

  it.each([
    [{ state: 'stopped' }, 'OpenRig est arrêté sur Laptop.'], [{ state: 'unknown' }, 'OpenRig ne répond pas sur Laptop.'],
    // Its process runs and does not answer: no port, and no rig to show.
    [{ state: 'running', reachable: false }, 'OpenRig ne répond pas sur Laptop.']
  ])('an older Ledge whose OpenRig is %o: no map as if it ran', async (daemon, said) => {
    const { container } = await mount({ error: 'outdated', state: state({ daemon, ...('reachable' in daemon ? { rigs: [] } : {}) } as Partial<OpenRigState>) });
    expect(screen.getByText(said)).toBeTruthy();
    expect(container.querySelector('.topo-map')).toBeNull();
    expect(screen.queryByText('Aucune équipe pour l’instant')).toBeNull();
  });

  it('a folded team: who needs someone first, in its name too, and how many are not drawn', async () => {
    const big = team('epic-split', Array.from({ length: 50 }, (_, i) => seat(`dev.s${i}`, 'epic-split', i === 49 ? { attention: true } : {})));
    const { container } = await mount({ sessions: [], map: map({ teams: [ledge(), big], tasks: [task('Export', LEAD, 'dev-s48@epic-split', { kind: 'stalled' })] }) });
    const dots = [...container.querySelectorAll('.topo-dots .topo-dot')];
    expect(dots.slice(0, 3).map(d => d.className)).toEqual(['topo-dot ask', 'topo-dot parked', 'topo-dot idle']);
    expect(container.querySelector('.topo-dots')!.textContent).toBe(`+${50 - dots.length}`);
    expect(screen.getByRole('button', { name: 'epic-split, 50 sièges · replié, 1 t’attend, 1 sans activité' })).toBeTruthy();
  });

  it('two teams of one name are two frames, each with its own agents', async () => {
    const other = team(DEV, [seat('old.one', DEV, { stopped: true, status: 'exited' })], { status: 'stopped' });
    const rigs = state().rigs;
    await mount({ sessions: [], map: map({ teams: [ledge(), dev(), other], tasks: [] }), state: state({ rigs: [...rigs, { ...rigs.find(r => r.name === DEV)!, id: 'old', status: 'stopped', snapshot: '09:10', specPath: undefined }] } as Partial<OpenRigState>) });
    const [first, second] = screen.getAllByRole('button', { name: /^ledge-dev,/ });
    expect(first!.textContent).toBe('ledge-dev5 sièges'); expect(second!.textContent).toBe('ledge-devarrêté');
    fireEvent.click(second!);
    expect(second!.getAttribute('aria-pressed')).toBe('true'); expect(first!.getAttribute('aria-pressed')).toBe('false');
    expect(within(panel()).getByText('Laptop · 1 siège · arrêté')).toBeTruthy();
    // Its own facts, and no start: OpenRig would be given a name that two rigs have.
    expect(facts()).toMatchObject({ Snapshot: '09:10' }); expect(facts()).not.toHaveProperty('Spec');
    expect((within(panel()).getByRole('button', { name: 'Démarrer' }) as HTMLButtonElement).disabled).toBe(true);
    expect(within(panel()).getByText('Deux rigs portent ce nom : OpenRig ne saurait pas lequel démarrer.')).toBeTruthy();
    await click(/^one, Arrêté/);
    expect((within(panel()).getByRole('button', { name: 'Démarrer son rig…' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(first!);
    expect(facts()).toMatchObject({ Spec: 'openrig/rig.yaml', Snapshot: '13:40' });
  });

  it('a name cut on the map is whole in its title', async () => {
    await mount({ sessions: [session('s', 'Un nom de session très long', LEAD)] });
    expect(screen.getByText('Un nom de session très long').title).toBe('Un nom de session très long');
    expect(screen.getByText('pilot.lead').title).toBe('pilot.lead'); expect(screen.getByText('ledge-dev').title).toBe('ledge-dev');
  });

  it('zoom keeps the middle of the view, and stops at its ends', async () => {
    const { container } = await mount();
    const canvas = container.querySelector<HTMLElement>('.topo-canvas')!, scale = () => Number(/scale\((.*)\)/.exec(container.querySelector<HTMLElement>('.topo-map')!.style.transform)![1]);
    Object.defineProperties(canvas, { clientWidth: { value: 400 }, clientHeight: { value: 300 } });
    canvas.scrollLeft = 100; canvas.scrollTop = 50;
    const before = scale();
    await click('Agrandir');
    expect(canvas.scrollLeft + 200).toBeCloseTo(300 * scale() / before); expect(canvas.scrollTop + 150).toBeCloseTo(200 * scale() / before);
    const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;
    for (let i = 0; i < 12; i++) await click('Agrandir');
    expect(button('Agrandir').disabled).toBe(true); expect(button('Réduire').disabled).toBe(false);
    for (let i = 0; i < 20; i++) await click('Réduire');
    expect(button('Réduire').disabled).toBe(true); expect(button('Agrandir').disabled).toBe(false);
  });

  it('a panel opened with the mouse leaves the focus alone, even after one opened with the keyboard', async () => {
    await mount();
    const by = (name: RegExp, detail: number) => { const b = screen.getByRole('button', { name }); b.focus(); fireEvent.click(b, { detail }); return b; };
    by(/^Dev back,/, 0); expect(document.activeElement).toBe(panel());
    await click('Fermer le panneau');
    const front = by(/^Dev front,/, 1);
    expect(document.activeElement).toBe(front);
  });

  it('lien: a task not begun yet says when it was handed over, whatever its mission', async () => {
    await mount({ map: map({ tasks: [task('À faire', LEAD, FRONT, { state: 'pending', card: 'c-proto' }), task('Commencée', LEAD, BACK)] }) });
    await click('Flux'); await click('Lead → Dev front, 1 tâche');
    expect(within(panel()).getByText('confiée il y a 1 h 10')).toBeTruthy();
    await click('Lead → Dev back, 1 tâche');
    expect(within(panel()).getByText('depuis 1 h 10')).toBeTruthy();
  });
});

describe('a team’s spec', () => {
  it('« Voir la spec » opens Spécifications on the spec of that very rig', async () => {
    const { dispatch } = await mount();
    await click(/^ledge-dev, 5 sièges/); await click('Voir la spec', panel());
    expect(dispatch.mock.calls).toEqual([[{ type: 'openrig', machine: 'local', section: 'specs', team: { rig: DEV, id: DEV } }]]);
  });
  it('of two rigs of one name, the stopped one opens its own', async () => {
    const rigs = state().rigs, other = { ...dev(), status: 'stopped' };
    const { dispatch } = await mount({ sessions: [], map: map({ teams: [ledge(), dev(), other], tasks: [] }), state: state({ rigs: [...rigs, { ...rigs.find(r => r.name === DEV)!, id: 'old', status: 'stopped' }] } as Partial<OpenRigState>) });
    fireEvent.click(screen.getAllByRole('button', { name: /^ledge-dev\b/ })[1]!); await click('Voir la spec', panel());
    expect(dispatch.mock.calls).toEqual([[{ type: 'openrig', machine: 'local', section: 'specs', team: { rig: DEV, id: 'old' } }]]);
  });
  it('is asked by its name while OpenRig has not said its rigs', async () => {
    const { dispatch } = await mount({ state: null });
    await click(/^ledge-dev, 5 sièges/); await click('Voir la spec', panel());
    expect(dispatch.mock.calls).toEqual([[{ type: 'openrig', machine: 'local', section: 'specs', team: { rig: DEV } }]]);
  });
});

describe('a card named by the navigation', () => {
  it('is open when Missions shows', async () => {
    const f = fake();
    render(<LangProvider lang="fr"><OpenRigView client={f.client} machines={[machine()]} machine="local" section="missions" card="c-proto" sessions={[]} asks={[]} output={[]} projects={null} notify={() => {}} dispatch={vi.fn()} onTab={vi.fn()} onLaunch={vi.fn()} /></LangProvider>);
    await f.emit({ type: 'openrig.boardChanged', machineId: 'local', openrig: 'ok', gate: { state: 'ready', isDefault: true, appAnswers: true }, missions: [], cards: [
      { id: 'c-proto', column: 'waiting', kind: 'stalled', since: new Date(NOW).toISOString(), title: 'Câbler le protocole', asks: [], updates: 0 }] });
    expect(screen.getByRole('complementary', { name: /Câbler le protocole/ })).toBeTruthy();
  });

  it('a task clicked here opens its mission, being neither the first of its rows nor the one that decides', async () => {
    const f = fake(), nav: { section: 'topology' | 'missions'; card?: string } = { section: 'topology' };
    const page = () => <LangProvider lang="fr"><OpenRigView client={f.client} machines={[machine()]} machine="local" {...nav} sessions={[]} asks={[]} output={[]} projects={null} notify={() => {}} onTab={vi.fn()} onLaunch={vi.fn()}
      dispatch={a => { if (a.type === 'openrig' && a.section === 'missions') Object.assign(nav, { section: a.section, card: a.card }); }} /></LangProvider>;
    const r = render(page());
    const M = 'mission:export';
    await f.emit({ type: 'openrig.boardChanged', machineId: 'local', openrig: 'ok', gate: { state: 'ready', isDefault: true, appAnswers: true }, missions: [{ id: 'export', title: 'Exporter en CSV' }], cards: [
      { id: M, column: 'running', kind: 'working', since: new Date(NOW).toISOString(), title: 'Exporter en CSV', asks: [], updates: 0, mission: 'export', row: 'last' }] });
    await f.emit({ type: 'openrig.state', requestId: f.last('openrig.status')!.requestId, machineId: 'local', state: state() });
    await f.map({ map: map({ tasks: [task('Première', LEAD, FRONT, { id: 'first', card: M }), task('Celle du milieu', LEAD, BACK, { id: 'middle', card: M }), task('Dernière', LEAD, REVIEW, { id: 'last', card: M })] }) });
    await click(/^back,/);
    await click(/^Celle du milieu/);
    r.rerender(page());
    expect(screen.getByRole('complementary', { name: 'Carte : Exporter en CSV' })).toBeTruthy();
  });
});

describe('the lines', () => {
  /** The straight pieces of a path made of M, H and V. */
  const pieces = (d: string): Box[] => {
    let x = 0, y = 0; const out: Box[] = [];
    for (const [, c, a, b] of d.matchAll(/([MHV])(-?[\d.]+)(?:,(-?[\d.]+))?/g)) {
      const nx = c === 'V' ? x : Number(a), ny = c === 'M' ? Number(b) : c === 'V' ? Number(a) : y;
      if (c !== 'M') out.push({ x: Math.min(x, nx), y: Math.min(y, ny), w: Math.abs(nx - x), h: Math.abs(ny - y) });
      x = nx; y = ny;
    }
    return out;
  };
  const crosses = (p: Box, b: Box) => p.x < b.x + b.w && p.x + p.w > b.x && p.y < b.y + b.h && p.y + p.h > b.y;

  it.each([1000, 500])('of the coordinator, of the person and between teams never cross a frame (%i px)', width => {
    const teams = [ledge(), dev(), story(), dev('a'), dev('b'), story(), dev('c')].map((t, i) => (i === 5 ? { ...t, rig: 'd', seats: t.seats.map(s => ({ ...s, seat: s.seat.replace(STORY, 'd') })), links: [] } : t));
    const rigs = teams.slice(1).map(t => t.rig);
    const all = rigs.flatMap((r, i) => [task('up', teams[i + 1]!.seats[0]!.seat, YOU, { kind: 'question' }), task('down', COORDINATOR_SEAT, teams[i + 1]!.seats[0]!.seat), ...teams.slice(i + 2).map(o => task('across', teams[i + 1]!.seats[0]!.seat, o.seats[0]!.seat))]);
    const scene = sceneOf({ map: map({ teams, tasks: all }), state: state(), sessions: [], asks: [], machine: 'local' });
    const l = layoutMap(scene.layout, { width, fold: 8 });
    for (const flows of [false, true]) {
      const lines = linesOf(scene, l, flows).filter(x => x.outer);
      expect(lines.length).toBeGreaterThan(rigs.length);
      for (const line of lines) for (const p of pieces(line.d)) for (const f of l.frames) expect(crosses(p, f.box), `${line.d} over ${f.rig}`).toBe(false);
    }
  });
});

describe('the map in its room', () => {
  /** jsdom lays nothing out: the sizes that a browser would give, the panel over the map included. */
  const sized = (o: { body: number; canvas?: number; height: number }) => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) { return this.classList.contains('topo-canvas') && document.querySelector('.topo.open') ? o.canvas ?? o.body : o.body; });
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => o.height);
  };
  const scale = (el: HTMLElement) => Number(/scale\((.*)\)/.exec(el.querySelector<HTMLElement>('.topo-map')!.style.transform)![1]);
  /** Where a node is seen in the canvas, once scrolled. */
  const seen = (el: HTMLElement, node: HTMLElement) => {
    const k = scale(el), canvas = el.querySelector<HTMLElement>('.topo-canvas')!, px = (v: string) => parseFloat(v) * k;
    const left = px(node.style.left) - canvas.scrollLeft, top = px(node.style.top) - canvas.scrollTop;
    return { left, right: left + px(node.style.width), top, bottom: top + px(node.style.height) };
  };
  const you = () => screen.getByRole('button', { name: /^Toi/ });

  it('etroit: two columns stay, and the selected agent is beside the panel, not under it', async () => {
    sized({ body: 560, canvas: 264, height: 700 });
    const { container } = await mount();
    const tops = [DEV, STORY].map(rig => screen.getByRole('button', { name: new RegExp(`^${rig},`) }).parentElement!.style.top);
    expect(tops[0]).toBe(tops[1]);
    for (const name of [/^qa,/, /^Dev back,/, /^Relecteur,/]) {
      await click(name);
      const at = seen(container, screen.getByRole('button', { name }));
      expect(at.left, String(name)).toBeGreaterThanOrEqual(0); expect(at.right, String(name)).toBeLessThanOrEqual(264);
    }
  });

  it.each([[5, 'five'], [8, 'eight']])('nine teams of %i seats open readable', async count => {
    sized({ body: 1140, height: 740 });
    const teams = Array.from({ length: 9 }, (_, i) => team(`team-${i}`, Array.from({ length: count }, (_, j) => seat(`dev.s${j}`, `team-${i}`))));
    const { container } = await mount({ sessions: [], map: map({ teams: [ledge(), ...teams], tasks: [] }) });
    expect(scale(container)).toBeGreaterThanOrEqual(0.62); expect(seen(container, you()).bottom).toBeLessThanOrEqual(740 - 48);
    await click('Ajuster'); expect(scale(container)).toBeLessThan(0.62);
  });

  it('fits the height as well as the width, with « Toi » over the legend', async () => {
    sized({ body: 1200, height: 420 });
    const { container } = await mount();
    expect(scale(container)).toBeLessThan(1);
    expect(seen(container, you()).bottom).toBeLessThanOrEqual(420 - 48);
    await click('Agrandir'); await click('Ajuster');
    expect(seen(container, you()).bottom).toBeLessThanOrEqual(420 - 48);
  });

  it('too tall to be read whole, it opens on « Toi » at the mockup’s smallest scale; only « Ajuster » goes further', async () => {
    sized({ body: 1200, height: 200 });
    const { container, f } = await mount();
    const canvas = container.querySelector<HTMLElement>('.topo-canvas')!, inView = () => { const at = seen(container, you()); return at.top >= 0 && at.bottom <= 200 - 48; };
    expect(scale(container)).toBe(0.62); expect(inView()).toBe(true);
    canvas.scrollTop = 0;
    await f.map({ map: map({ at: NOW + 1000 }) });
    expect(canvas.scrollTop).toBe(0);
    await click('Ajuster'); expect(scale(container)).toBe(0.4); expect(inView()).toBe(true);
  });
});

it('a mission is quoted when it has a title, not when it is a number', () => {
  for (const c of [fr, en]) expect(c.ide.openrigPage.topology.mission('#164')).toBe('mission #164');
  expect(fr.ide.openrigPage.topology.mission('Export CSV')).toBe('mission « Export CSV »');
});

it('two agents of one team without a Ledge session never share a name', async () => {
  const same = team(DEV, [seat('pilot.lead', DEV), seat('dev.build', DEV), seat('dev.build-2', DEV), seat('qa.lead', DEV), seat('dev.qa', DEV), seat('review.codex', DEV)]);
  await mount({ sessions: [session('s', 'qa', 'review-codex@ledge-dev')], map: map({ teams: [ledge(), same], tasks: [] }) });
  for (const name of ['build', 'build-2', 'pilot.lead', 'qa.lead', 'dev.qa', 'qa']) {
    const node = screen.getByRole('button', { name: `${name}, Disponible` });
    expect(node.querySelector('b')!.textContent).toBe(name);
  }
  await click('build-2, Disponible');
  expect(within(panel()).getByRole('heading', { name: 'build-2' })).toBeTruthy();
});

it('the coordinator, or the kernel in its place, opens its Rig tab, stopped too', async () => {
  const kernel = team('kernel', [seat('operator.agent', 'kernel', { status: 'exited', stopped: true })], { status: 'stopped' });
  for (const [o, name, rig] of [[{}, /^Ledge, coordinateur/, 'ledge'], [{ map: map({ teams: [kernel, dev()] }), state: state({ receiver: undefined } as Partial<OpenRigState>) }, /^Kernel/, 'kernel']] as const) {
    const { onTab } = await mount(o);
    await click(name); await click('Ouvrir l’onglet Rig', panel());
    expect(onTab).toHaveBeenCalledWith(rigTab('local', rig));
    cleanup();
  }
});

describe('two rigs of one name, with the same seats', () => {
  const twin = () => { const d = dev(); return { ...d, status: 'stopped', seats: d.seats.map(s => ({ ...s, status: 'exited', stopped: true })) }; };
  it.each([['first', () => [twin(), dev()]], ['last', () => [dev(), twin()]]])('each agent has its own panel, and what is said of the address is the running one’s (stopped %s)', async (_n, teams) => {
    await mount({ map: map({ teams: [ledge(), ...teams()] }) });
    // The session and the tasks are the running agent's.
    await click('Dev back, Sans activité, 1 tâche');
    expect(facts()).toMatchObject({ Activité: 'Sans activité' });
    await click('back, Arrêté');
    expect(facts()).toMatchObject({ Activité: 'Arrêté' }); expect(within(panel()).getByText('Aucune tâche ouverte.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'back, Arrêté' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Dev back, Sans activité, 1 tâche' }).getAttribute('aria-pressed')).toBe('false');
  });
});

it('on hold: what the card waits for is said only of the agent that holds it', async () => {
  const held = (card: object) => { (BOARD.read!.cards as unknown[]).push({ id: 'c-held', column: 'waiting', kind: 'held', since: '', title: 't', asks: [], updates: 0, waitsOn: { kind: 'wake', text: 'La fin de la CI' }, holder: { seat: QA }, ...card }); };
  const tasks_ = [task('Tester l’export CSV', BUILD, QA, { id: 'x-held', state: 'blocked', kind: 'held', card: 'c-held' })];
  for (const [card, said] of [[{}, 'La fin de la CI'], [{ holder: { seat: BUILD } }, 'Tester l’export CSV'], [{ kind: 'question' }, 'Tester l’export CSV'],
    // A mission's card says what the task that decides it waits for: another of its tasks does not.
    [{ row: 'x-held' }, 'La fin de la CI'], [{ row: 'x-other' }, 'Tester l’export CSV']] as const) {
    held(card);
    await mount({ map: map({ tasks: tasks_ }) });
    await click(/^qa, En pause/);
    expect(panel().querySelector('.topo-box.held span')!.textContent).toBe(said);
    cleanup(); (BOARD.read!.cards as unknown[]).pop();
  }
});

describe('from the real trial', () => {
  const running = (o: Partial<MapSeat>) => { const d = dev(); d.seats[3] = { ...d.seats[3]!, model: 'claude-opus-5-6', savedModel: 'claude-sonnet-5-6', ...o }; return map({ teams: [ledge(), d], tasks: [] }); };
  it('the model an agent runs on, and the one saved for its next start', async () => {
    await mount({ sessions: [], map: running({}) });
    await click(/^back,/);
    expect(facts().Modèle).toBe('opus-5-6 · au prochain démarrage : sonnet-5-6');
    // What is changed is what is saved.
    await click(/^Changer de modèle… *aujourd’hui opus-5-6/, panel());
    expect((within(screen.getByRole('dialog')).getByRole('combobox') as HTMLSelectElement).value).toBe('claude-sonnet-5-6');
  });
  it('what its session runs on wins; once the saved one runs, it is said once', async () => {
    const on = (model: string) => [session('s-back', 'Dev back', BACK, { model } as Partial<Session>)];
    const { again } = await mount({ sessions: on('claude-haiku-5-5'), map: running({}) });
    await click(/^Dev back,/);
    expect(facts().Modèle).toBe('haiku-5-5 · au prochain démarrage : sonnet-5-6');
    again({ sessions: on('claude-sonnet-5-6') });
    expect(facts().Modèle).toBe('sonnet-5-6');
  });

  it.each([['no_conversation', true], ['no_snapshot', false]] as const)('a restart refused with %s: starting afresh offered, %s', async (reason, fresh) => {
    const { f } = await mount({ sessions: [], map: running({ stopped: true, status: 'exited', savedModel: undefined }) });
    await click(/^back, Arrêté/); await click('Redémarrer ce siège');
    await f.answer({ ok: false, reason, stopped: true });
    const p = within(panel());
    expect(p.queryByRole('button', { name: 'Relancer à neuf…' }) !== null).toBe(fresh);
    expect(p.queryByRole('button', { name: 'Redémarrer ce siège' }) !== null).toBe(!fresh);
    if (!fresh) return;
    expect(p.getByRole('alert').textContent).toBe('Sa conversation est introuvable. back est arrêté.');
    await click('Relancer à neuf…', panel());
    const dialog = screen.getByRole('dialog', { name: 'Relancer back à neuf ?' }), asked = f.seatAsks().length;
    fireEvent.click(within(dialog).getByRole('button', { name: 'Relancer à neuf' }));
    expect(f.seatAsks().slice(asked).map(a => [a.seat, a.ask])).toEqual([[BACK, { kind: 'fresh', recap: true }]]);
  });

  it('refused in a gesture’s window, it leads to the same one', async () => {
    const { f } = await mount({ sessions: [], map: running({}) });
    await click(/^back,/); await click(/^Changer de modèle…/);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('radio', { name: /Tout de suite/ }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Changer' }));
    await f.answer({ ok: false, reason: 'no_conversation', stopped: true });
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Relancer à neuf…' }));
    expect(screen.getByRole('dialog', { name: 'Relancer back à neuf ?' })).toBeTruthy();
  });
});
