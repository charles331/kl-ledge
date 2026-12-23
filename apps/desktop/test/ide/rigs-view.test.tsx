import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { DaemonClient, MachineState } from '@ledge/fleet';
import type { ClientMessage, OpenRigInfra, OpenRigState, Rig, RigSeat, ServerMessage } from '@ledge/protocol';
import { LangProvider } from '../../src/i18n/lang';
import { RigsView } from '../../src/ide/rigs/RigsView';
import { saveDaemonPrefs } from '../../src/ide/openrig/prefs';
import type { OpenRigSection } from '../../src/nav/state';
import { openrigTab, rigTab } from '../../src/workspace/store';
import type { Tab } from '../../src/workspace/model';

beforeEach(() => localStorage.clear());
afterEach(() => cleanup());

function fake() {
  const listeners = new Set<(m: ServerMessage) => void>(), sent: ClientMessage[] = [];
  const client = { send: (m: ClientMessage) => { sent.push(m); }, onMessage: (f: (m: ServerMessage) => void) => { listeners.add(f); return () => { listeners.delete(f); }; } } as unknown as DaemonClient;
  const emit = (m: ServerMessage) => act(() => listeners.forEach(f => f(m)));
  const status = (machineId: string) => [...sent].reverse().find(m => m.type === 'openrig.status' && m.machineId === machineId) as { requestId: string } | undefined;
  return {
    client, sent, emit,
    statuses: () => sent.filter(m => m.type === 'openrig.status').map(m => (m as { machineId: string }).machineId),
    state: (machineId: string, state: OpenRigState) => emit({ type: 'openrig.state', requestId: status(machineId)!.requestId, machineId, state }),
    error: (machineId: string, error: 'offline' | 'outdated') => emit({ type: 'openrig.state', requestId: status(machineId)!.requestId, machineId, error } as ServerMessage),
    acts: () => sent.filter(m => m.type === 'openrig.act') as Array<{ action: { kind: string } }>
  };
}
const machine = (id: string, label: string) => ({ id, label, ready: true, status: 'open', recents: [], sessions: [], launcher: null }) as unknown as MachineState;
const seat = (logicalId: string, rig: string, o: Partial<RigSeat> = {}): RigSeat => ({ logicalId, session: `${logicalId.replace('.', '-')}@${rig}`, runtime: 'claude-code', model: null, sessionStatus: 'running', lifecycleState: 'running', activity: 'idle', stopped: false, work: 0, ...o });
const rig = (name: string, status: string, nodes: RigSeat[]): Rig => ({ id: name, name, status, lifecycleState: status, seats: nodes.length, running: status === 'running' ? nodes.length : 0, attention: 0, uptime: null, snapshot: null, nodes });
const state = (working = false, o: Partial<OpenRigState> = {}): OpenRigState => ({
  installed: true, version: '0.7.10', daemon: { state: 'running', startedAt: '2026-11-08T09:12:00.000Z' }, kernel: { state: 'ready' }, at: '2026-11-08T10:00:00.000Z',
  rigs: [
    rig('kernel', 'running', [seat('advisor.lead', 'kernel')]),
    rig('ledge-dev', 'running', [seat('dev.build', 'ledge-dev', working ? { activity: 'running' } : {}), seat('dev.review', 'ledge-dev')]),
    rig('synapse-review', 'stopped', [seat('r.s1', 'synapse-review', { stopped: true })])
  ], ...o
});

/** The sidebar's OpenRig view (#194; docs/mockups/ledge-openrig-new-request.html §2): the OpenRig window's former rail. */
function mount(o: { activeTab?: Tab | null; section?: OpenRigSection } = {}) {
  const f = fake(), dispatch = vi.fn(), onLaunch = vi.fn();
  const ui = (activeTab: Tab | null) => <LangProvider lang="fr"><RigsView client={f.client} machines={[machine('local', 'locale'), machine('srv', 'legion')]}
    sessions={[]} asks={[]} activeTab={activeTab} section={o.section ?? 'missions'} dispatch={dispatch} onLaunch={onLaunch} /></LangProvider>;
  const r = render(ui(o.activeTab ?? null));
  return { f, dispatch, onLaunch, show: (t: Tab | null) => r.rerender(ui(t)) };
}
const nav = () => within(screen.getByRole('navigation'));

describe('the sidebar’s OpenRig menu', () => {
  it('the daemon’s state and buttons, the four sections with their numbers, « Lancer un rig… »', () => {
    const m = mount(); m.f.state('local', state());
    expect(screen.getByRole('complementary', { name: /locale/ })).toHaveTextContent('OpenRig');
    expect(screen.getByRole('button', { name: 'Redémarrer le daemon' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Arrêter le daemon' })).toBeInTheDocument();
    expect(nav().getByRole('button', { name: /^Missions/ })).toBeInTheDocument();
    expect(nav().getByRole('button', { name: /^Topologie$/ })).toBeInTheDocument();
    expect(nav().getByRole('button', { name: /^Spécifications$/ })).toBeInTheDocument();
    expect(nav().getByRole('button', { name: /^Infrastructure$/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Lancer un rig…/ })).toBeInTheDocument();
  });
  it('a click on a section opens the OpenRig window on it, on the menu’s machine', async () => {
    const m = mount(); m.f.state('local', state());
    await userEvent.click(nav().getByRole('button', { name: /^Infrastructure$/ }));
    expect(m.dispatch).toHaveBeenCalledWith({ type: 'openrig', machine: 'local', section: 'infrastructure' });
  });
  it('no OpenRig tab in front: no section is ringed; the OpenRig tab in front rings its section', () => {
    const m = mount(); m.f.state('local', state());
    expect(nav().queryByRole('button', { current: 'page' })).toBeNull();
    m.show(openrigTab('local'));
    expect(nav().getByRole('button', { current: 'page' })).toHaveTextContent('Missions');
  });
  it('follows the machine of the OpenRig tab in front, and keeps it once another tab comes forward', async () => {
    const m = mount({ activeTab: openrigTab('srv'), section: 'topology' });
    expect(m.f.statuses()).toContain('srv');
    m.f.state('srv', state());
    expect(screen.getByRole('complementary', { name: /legion/ })).toBeInTheDocument();
    expect(nav().getByRole('button', { current: 'page' })).toHaveTextContent('Topologie');
    m.show(rigTab('srv', 'ledge-dev'));
    expect(screen.getByRole('complementary', { name: /legion/ })).toBeInTheDocument();
    expect(nav().queryByRole('button', { current: 'page' })).toBeNull();
    await userEvent.click(nav().getByRole('button', { name: /^Spécifications/ }));
    expect(m.dispatch).toHaveBeenCalledWith({ type: 'openrig', machine: 'srv', section: 'specs' });
  });
  it('« Lancer un rig… » asks for the launch modal of the machine', async () => {
    const m = mount(); m.f.state('local', state());
    await userEvent.click(screen.getByRole('button', { name: /Lancer un rig…/ }));
    expect(m.onLaunch).toHaveBeenCalledWith('local');
  });
  it('« Arrêter » asks first, under the daemon, with the command; confirming sends daemon.stop', async () => {
    const m = mount(); m.f.state('local', state());
    await userEvent.click(screen.getByRole('button', { name: 'Arrêter le daemon' }));
    expect(m.f.acts()).toEqual([]);
    const conf = screen.getByRole('group', { name: /Arrêter le daemon/ });
    expect(conf).toHaveTextContent('rig daemon stop');
    await userEvent.click(within(conf).getByRole('button', { name: 'Confirmer l’arrêt' }));
    expect(m.f.acts().map(a => a.action.kind)).toEqual(['daemon.stop']);
  });
  it('with the confirmation off and nobody working, « Arrêter » sends at once', async () => {
    saveDaemonPrefs('local', { askAlways: false });
    const m = mount(); m.f.state('local', state());
    await userEvent.click(screen.getByRole('button', { name: 'Arrêter le daemon' }));
    expect(m.f.acts().map(a => a.action.kind)).toEqual(['daemon.stop']);
    expect(screen.queryByRole('group', { name: /Arrêter le daemon/ })).toBeNull();
  });
  it('with the confirmation off, a seat that started working since the display still asks (decided at the click)', async () => {
    saveDaemonPrefs('local', { askAlways: false });
    const m = mount(); m.f.state('local', state(false));
    act(() => { m.f.state('local', state(true)); });
    await userEvent.click(screen.getByRole('button', { name: 'Arrêter le daemon' }));
    expect(m.f.acts()).toEqual([]);
    expect(screen.getByRole('group', { name: /Arrêter le daemon/ })).toHaveTextContent('les tâches envoyées d’un siège à l’autre');
  });
  it('a stopped daemon offers « Démarrer » and sends daemon.start at once', async () => {
    const m = mount(); m.f.state('local', state(false, { daemon: { state: 'stopped' }, kernel: { state: 'stopped' }, rigs: [] }));
    await userEvent.click(screen.getByRole('button', { name: 'Démarrer le daemon' }));
    expect(m.f.acts().map(a => a.action.kind)).toEqual(['daemon.start']);
  });
  it('not installed: no daemon button, the sections stay', () => {
    const m = mount(); m.f.state('local', { installed: false, daemon: { state: 'unknown' }, kernel: { state: 'absent' }, rigs: [], at: '2026-11-08T10:00:00.000Z' });
    expect(screen.queryByRole('button', { name: /le daemon$/ })).toBeNull();
    expect(nav().getByRole('button', { name: /^Infrastructure/ })).toBeInTheDocument();
  });
});

/** The Infrastructure dot (#164): what the last answers say, at a slow pace. */
describe('the menu’s Infrastructure dot', () => {
  afterEach(() => vi.useRealTimers());
  const infra = (o: Partial<OpenRigInfra> = {}): OpenRigInfra => ({ at: '2026-11-08T10:00:00.000Z', supervision: { kind: 'unit', unitInstalled: true }, daemon: { state: 'ready' }, tmux: { state: 'ok', sessions: 2, inLedge: false }, health: { findings: [], stuckOpen: 0 }, failed: [], ...o });
  const DOWN = state(false, { daemon: { state: 'stopped' }, kernel: { state: 'stopped' }, rigs: [] });
  function rail(daemon: object = { openrigInfra: true, openrigBoard: true }) {
    const f = fake();
    Object.assign(f.client, { status: () => 'open', onStatus: () => () => {} });
    render(<LangProvider lang="fr"><RigsView client={f.client} machines={[{ ...machine('local', 'locale'), daemon } as MachineState]} sessions={[]} asks={[]} activeTab={null} section="missions" dispatch={vi.fn()} onLaunch={vi.fn()} /></LangProvider>);
    const asks = () => f.sent.filter(m => m.type === 'openrig.infra');
    return { ...f, asks,
      infra: (o: { infra?: OpenRigInfra; error?: string }) => f.emit({ type: 'openrig.infraState', requestId: (asks().at(-1) as { requestId: string }).requestId, machineId: 'local', ...o }),
      board: (gate: string, cards: object[] = []) => f.emit({ type: 'openrig.boardChanged', machineId: 'local', openrig: 'ok', gate: { state: gate }, missions: [], cards } as unknown as ServerMessage) };
  }
  const item = () => nav().getByRole('button', { name: /^Infrastructure/ });
  const dot = () => item().querySelector('.ide-orp-nd');

  it('nothing to settle: no dot, and the name alone', () => {
    const m = rail(); m.state('local', state()); m.board('ready'); m.infra({ infra: infra() });
    expect(dot()).toBeNull();
    expect(item()).toHaveAccessibleName('Infrastructure');
  });
  it('red when OpenRig, or its seats, depend on Ledge', () => {
    const m = rail(); m.state('local', state()); m.infra({ infra: infra({ supervision: { kind: 'ledge', unitInstalled: true } }) });
    expect(dot()).toHaveClass('bad');
    expect(item()).toHaveAccessibleName('Infrastructure, à régler');
  });
  it('amber for the gateway to connect, or an active health remark', () => {
    const m = rail(); m.state('local', state()); m.board('not_set_up');
    expect(dot()).toHaveClass('warn');
    expect(item()).toHaveAccessibleName('Infrastructure, à régler');
    m.board('ready');
    expect(dot()).toBeNull();
    m.infra({ infra: infra({ health: { findings: [{ id: 'f', detector: 'context.pressure', severity: 'warning', status: 'active', summary: 's' }], stuckOpen: 0 } }) });
    expect(dot()).toHaveClass('warn');
  });
  it('hollow when OpenRig is stopped, also with an older Ledge', () => {
    const m = rail(); m.state('local', DOWN);
    expect(dot()).toHaveClass('off');
    expect(item()).toHaveAccessibleName('Infrastructure, OpenRig est arrêté');
    cleanup();
    const old = rail({}); old.state('local', DOWN);
    expect(dot()).toHaveClass('off');
  });
  it('asks once when it appears, then every 60 s', () => {
    vi.useFakeTimers();
    const m = rail(); m.state('local', state());
    expect(m.asks()).toHaveLength(1);
    act(() => { vi.advanceTimersByTime(59_000); });
    expect(m.asks()).toHaveLength(1);
    act(() => { vi.advanceTimersByTime(1_000); });
    expect(m.asks()).toHaveLength(2);
  });
  it('reads again when OpenRig starts or stops, and when an action ends, without waiting for its round', async () => {
    const m = rail(); m.state('local', state()); m.board('ready'); m.infra({ infra: infra({ supervision: { kind: 'ledge', unitInstalled: true } }) });
    expect(dot()).toHaveClass('bad');
    await userEvent.click(screen.getByRole('button', { name: 'Redémarrer le daemon' }));
    await userEvent.click(screen.getByRole('button', { name: 'Confirmer le redémarrage' }));
    expect(m.asks()).toHaveLength(1);
    m.emit({ type: 'openrig.done', requestId: (m.acts()[0] as unknown as { requestId: string }).requestId, ok: true, commands: [] });
    expect(m.asks()).toHaveLength(2);
    m.infra({ infra: infra() });
    expect(dot()).toBeNull();
    m.emit({ type: 'openrig.state', machineId: 'local', state: DOWN });
    expect(m.asks()).toHaveLength(3);
    m.emit({ type: 'openrig.state', machineId: 'local', state: DOWN });
    expect(m.asks()).toHaveLength(3);
  });
  it('asks nothing of a daemon without openrigInfra, nor of a machine without OpenRig', () => {
    vi.useFakeTimers();
    const m = rail({ openrigBoard: true }); m.state('local', state()); m.board('not_set_up');
    act(() => { vi.advanceTimersByTime(120_000); });
    expect(m.asks()).toEqual([]);
    // Its screen draws no gateway card then: no dot points at one.
    expect(dot()).toBeNull();
    cleanup();
    const bare = rail(); bare.state('local', state(false, { installed: false, daemon: { state: 'unknown' }, rigs: [] }));
    const asked = bare.asks().length;
    act(() => { vi.advanceTimersByTime(120_000); });
    expect(bare.asks()).toHaveLength(asked);
    expect(dot()).toBeNull();
  });
});
