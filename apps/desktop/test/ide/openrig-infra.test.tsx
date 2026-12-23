import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { DaemonClient, DaemonStatus, MachineState } from '@ledge/fleet';
import { longestGap } from '@ledge/fleet/openrigInfra';
import { fakeSession } from '@ledge/fleet/test/mockDaemon';
import { COORDINATOR_SEAT, type BoardCard, type ClientMessage, type HumanAsk, type OpenRigInfra, type OpenRigState, type Rig, type RigSeat, type ServerMessage, type Session } from '@ledge/protocol';
import { LangProvider } from '../../src/i18n/lang';
import { OpenRigRail } from '../../src/ide/openrig/OpenRigRail';
import { OpenRigView } from '../../src/ide/openrig/OpenRigView';
import { MENU_POLL_MS, SCREEN_POLL_MS } from '../../src/ide/openrig/infra/input';
import type { RigOutputEntry } from '../../src/openrig/rigOutput';
import { saveDaemonPrefs } from '../../src/ide/openrig/prefs';
import { TabPlaceContext } from '../../src/workspace/tabPlace';

// OpenRig › Infrastructure (#164), against docs/mockups/ledge-openrig-screens-complete.html (`#infra-<state>`), in French.

const AT = '2026-12-22T14:32:00.000Z', STARTED = '2026-12-22T12:28:00.000Z';
beforeEach(() => { localStorage.clear(); vi.useFakeTimers({ toFake: ['Date'], now: new Date(AT) }); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); Reflect.deleteProperty(document, 'visibilityState'); });

function fake() {
  const listeners = new Set<(m: ServerMessage) => void>(), sent: ClientMessage[] = [];
  const client = {
    send: (m: ClientMessage) => { sent.push(m); }, status: (): DaemonStatus => 'open', onStatus: () => () => {},
    onMessage: (f: (m: ServerMessage) => void) => { listeners.add(f); return () => { listeners.delete(f); }; }
  } as unknown as DaemonClient;
  const emit = (m: ServerMessage) => act(() => listeners.forEach(f => f(m)));
  const last = (type: ClientMessage['type'], machineId = 'local') => [...sent].reverse().find(m => m.type === type && (m as { machineId?: string }).machineId === machineId) as { requestId: string } | undefined;
  return {
    client, sent,
    state: (s: OpenRigState, id = 'local') => emit({ type: 'openrig.state', requestId: last('openrig.status', id)!.requestId, machineId: id, state: s }),
    infra: (o: { infra?: OpenRigInfra; error?: string }, id = 'local') => emit({ type: 'openrig.infraState', requestId: last('openrig.infra', id)!.requestId, machineId: id, ...o }),
    board: (o: object = {}) => emit({ type: 'openrig.boardChanged', machineId: 'local', openrig: 'ok', gate: { state: 'ready', isDefault: true, appAnswers: true, lastEventAt: '2026-12-22T14:31:56.000Z' }, missions: [], cards: [], ...o } as ServerMessage),
    asked: () => sent.filter(m => m.type === 'openrig.infra').length,
    acts: () => sent.filter(m => m.type === 'openrig.act').map(m => (m as { action: unknown }).action),
    gateDone: (o: { ok: boolean; failed?: 'restart'; error?: string }) => emit({ type: 'openrig.gate.setupDone', requestId: last('openrig.gate.setup')!.requestId, machineId: 'local', ...o } as ServerMessage),
    log: (o: { text?: string; error?: string }, id = 'local') => emit({ type: 'openrig.logText', requestId: last('openrig.log', id)!.requestId, machineId: id, ...o }),
    emit,
    logs: () => sent.filter(m => m.type === 'openrig.log').length,
    finished: () => emit({ type: 'openrig.done', requestId: last('openrig.act')!.requestId, ok: true, commands: [] } as ServerMessage),
    done: (error: string) => emit({ type: 'openrig.done', requestId: last('openrig.act')!.requestId, ok: false, commands: [], error } as ServerMessage)
  };
}
const machine = (id: string, label: string, ready = true, openrigInfra = true) => ({ id, label, ready, status: ready ? 'open' : 'unreachable', recents: [], sessions: [], launcher: null, daemon: { openrigBoard: true, openrigInfra } }) as unknown as MachineState;
const seat = (logicalId: string, rig: string): RigSeat => ({ logicalId, session: `${logicalId.replace('.', '-')}@${rig}`, runtime: 'claude-code', model: null, sessionStatus: 'running', lifecycleState: 'running', activity: 'idle', stopped: false, work: 0 });
const rig = (name: string, nodes: RigSeat[]): Rig => ({ id: name, name, status: 'running', lifecycleState: 'running', seats: nodes.length, running: nodes.length, attention: 0, uptime: null, snapshot: null, nodes });
const state = (o: Partial<OpenRigState> = {}): OpenRigState => ({
  installed: true, version: '0.8.3', daemon: { state: 'running', port: 7433, pid: 567056, startedAt: STARTED }, kernel: { state: 'stopped' }, at: AT,
  receiver: COORDINATOR_SEAT, coordinator: { state: 'ready', runtime: 'claude-code', model: 'opus-5-5' },
  rigs: [rig('ledge', [{ ...seat('coord.agent', 'ledge'), session: COORDINATOR_SEAT }]), rig('ledge-dev', [seat('dev.back', 'ledge-dev'), seat('dev.front', 'ledge-dev')])], ...o
});
const STOPPED = state({ daemon: { state: 'stopped' }, rigs: [], coordinator: undefined } as Partial<OpenRigState>);
const infra = (o: Partial<OpenRigInfra> = {}): OpenRigInfra => ({
  at: AT, supervision: { kind: 'unit', unitInstalled: true, pid: 567056 }, daemon: { state: 'ready', lagMs: 4.2, node: 'v24.15.0' }, tmux: { state: 'ok', sessions: 9, inLedge: false },
  health: { findings: [], stuckOpen: 0 }, usage: { hours: 24, seats: [{ seat: 'dev-front@ledge-dev', tokens: 2_100_000 }, { seat: 'lead@ledge-dev', tokens: 1_050_000 }, { seat: 'qa@x', tokens: 12_400 }], unknown: 4 }, failed: [], ...o
});
const without = (...parts: (keyof OpenRigInfra)[]): OpenRigInfra => Object.fromEntries(Object.entries(infra()).filter(([k]) => !parts.includes(k as keyof OpenRigInfra))) as OpenRigInfra;
const DEV_BACK = fakeSession('back', { name: 'Dev back', machineId: 'local', rig: { seat: 'dev-back@ledge-dev', name: 'ledge-dev' } });
const LEDGE = fakeSession('coord', { name: 'Ledge', machineId: 'local', rig: { seat: COORDINATOR_SEAT, name: 'ledge' } });
const wake: BoardCard = { id: 'w', column: 'waiting', kind: 'held', since: AT, title: 't', asks: [], updates: 0, waitsOn: { kind: 'wake', text: '', at: new Date(2026, 11, 22, 15, 45).toISOString() }, holder: { seat: 'qa@story' } };
const stalled: BoardCard = { id: 's', column: 'waiting', kind: 'stalled', since: AT, title: 't', asks: [], updates: 0, holder: { seat: 'dev-back@ledge-dev' } };

type Opts = { output?: RigOutputEntry[]; machine?: string; machines?: MachineState[]; asks?: HumanAsk[]; sessions?: Session[]; visible?: boolean; lang?: 'fr' | 'en'; container?: HTMLElement };
function mount(o: Opts = {}, f = fake()) {
  const dispatch = vi.fn(), onTab = vi.fn();
  const tree = (over: Opts = {}) => {
    const p = { ...o, ...over };
    return <LangProvider lang={p.lang ?? 'fr'}><TabPlaceContext.Provider value={{ key: 'k', group: 'g', visible: p.visible ?? true, active: true }}>
      <OpenRigView projects={null} notify={() => {}} client={f.client} machines={p.machines ?? [machine('local', 'Laptop'), machine('pc', 'PC du bureau', false)]} machine={p.machine ?? 'local'} section="infrastructure"
        sessions={p.sessions ?? [DEV_BACK, LEDGE]} asks={p.asks ?? []} output={p.output ?? []} dispatch={dispatch} onTab={onTab} onLaunch={vi.fn()} />
    </TabPlaceContext.Provider></LangProvider>;
  };
  const r = render(tree(), o.container ? { container: o.container } : undefined);
  return { f, dispatch, onTab, again: (over: Opts) => r.rerender(tree(over)) };
}
/** The screen beside the sidebar's menu, one client for both. */
function withRail(o: Opts = {}) {
  const f = fake(), machines = [machine('local', 'Laptop')];
  render(<LangProvider lang="fr"><OpenRigRail client={f.client} machines={machines} machine="local" section={null} sessions={[]} asks={[]} dispatch={vi.fn()} onLaunch={vi.fn()} /></LangProvider>);
  return mount({ machines, ...o }, f);
}
/** Mounted, and everything read. */
function calm(o: Opts = {}, read: OpenRigInfra = infra(), s = state(), b: object = {}) { const m = mount(o); m.f.state(s); m.f.board(b); m.f.infra({ infra: read }); return m; }
const card = (name: string) => screen.getByRole('region', { name });
const cards = () => [...document.querySelectorAll('[data-card]')].map(e => e.getAttribute('data-card'));
const pill = (name: string) => card(name).querySelector('.inf-pill')!;
const btn = (name: string | RegExp, root: HTMLElement = document.body) => within(root).getByRole('button', { name });

describe('calme', () => {
  it('draws the cards in the mockup’s order, with its words', () => {
    calm({}, infra(), state(), { cards: [wake] });
    expect(cards()).toEqual(['supervision', 'daemon', 'coordinator', 'gateway', 'tmux', 'machines', 'health', 'usage']);
    expect(pill('Supervision')).toHaveTextContent('indépendant de Ledge');
    expect(card('Supervision')).toHaveTextContent('openrig-daemon.service ✓ OpenRig (pid 567056)');
    expect(card('Supervision')).toHaveTextContent('✓ tmux des 9 sièges');
    expect(card('Supervision')).toHaveTextContent('ledge-daemon.service ✓ Ledge seul');
    expect(card('Supervision')).toHaveTextContent('Redémarrer ou mettre à jour Ledge ne touche pas à OpenRig.');
    expect(pill('Daemon')).toHaveTextContent('en marche');
    expect(card('Daemon')).toHaveTextContent('Version0.8.3Adresse127.0.0.1:7433Depuis2 h 04Réactivité4 msNode24.15 · pris en charge');
    expect(card('Coordinateur')).toHaveTextContent('AgentLedgeAdressecoord-agent@ledgeModèleClaude Code · opus-5-5Kernelarrêté, remplacé');
    expect(card('Passerelle')).toHaveTextContent('branchéePersonneledge · par défautDernier événementil y a 4 s');
    expect(pill('tmux')).toHaveTextContent('9 sessions');
    expect(card('tmux')).toHaveTextContent('tmux -L ledge, séparé');
    expect(card('Santé')).toHaveTextContent('rien à signalerSièges bloqués0Réveils prévus1 · qa à 15:45Tâches sans activité0');
    expect(card('Usage, 24 heures')).toHaveTextContent('En jetons. 4 sièges sans mesure.');
    for (const c of ['Supervision', 'Daemon', 'Coordinateur', 'Passerelle', 'tmux', 'Santé']) expect(pill(c)).toHaveClass('ok');
    expect(screen.queryByText(/à régler/)).toBeNull();
    expect(btn('Journal')).toBeEnabled();
    expect(btn('Copier le rapport')).toBeEnabled();
  });
  it('usage: each seat, its share of the most used one and its tokens', () => {
    calm();
    const rows = within(card('Usage, 24 heures')).getAllByRole('listitem');
    expect(rows.map(r => r.textContent)).toEqual(['dev-front2,1 M', 'lead1,1 M', 'qa12 k']);
    expect(rows.map(r => r.querySelector('i')!.style.width)).toEqual(['100%', '50%', '1%']);
  });
  it('in English too', () => {
    calm({ lang: 'en' });
    expect(pill('Supervision')).toHaveTextContent('independent of Ledge');
    expect(card('Usage, 24 hours')).toHaveTextContent('2.1 M');
  });
  it('the coordinator’s thread opens; going back to the kernel asks first', async () => {
    const m = calm();
    await userEvent.click(btn('Ouvrir son fil'));
    expect(m.dispatch).toHaveBeenCalledWith({ type: 'open', id: 'coord' });
    await userEvent.click(btn('Revenir au kernel…'));
    expect(m.f.acts()).toEqual([]);
    await userEvent.click(btn('Revenir au kernel'));
    expect(m.f.acts()).toEqual([{ kind: 'coordinator.disable' }]);
  });
  it('a machine still on the kernel offers to replace it; « Plus tard » leaves the card and the link', async () => {
    const { receiver: _r, ...kernel } = state({ kernel: { state: 'ready' }, coordinator: { state: 'absent' }, rigs: [rig('kernel', [seat('operator.agent', 'kernel')])] });
    calm({}, infra(), kernel);
    expect(btn('Remplacer le kernel')).toBeEnabled();
    await userEvent.click(btn('Plus tard'));
    expect(screen.queryByRole('button', { name: 'Remplacer le kernel' })).toBeNull();
    expect(card('Coordinateur')).toHaveTextContent('Kernelen marche');
    await userEvent.click(btn('Remplacer par un coordinateur…'));
    expect(btn('Remplacer le kernel')).toBeEnabled();
  });
});

describe('supervision', () => {
  const ledge = infra({ supervision: { kind: 'ledge', unitInstalled: false, pid: 739600 } });
  it('OpenRig in Ledge’s service: red, first, repaired by a restart that asks first', async () => {
    const m = calm({}, ledge);
    expect(cards()[0]).toBe('supervision');
    expect(pill('Supervision')).toHaveTextContent('dépend de Ledge');
    expect(pill('Supervision')).toHaveClass('bad');
    expect(card('Supervision')).toHaveTextContent('└─ rig daemon (pid 739600) ← lancé hors de son service');
    expect(card('Supervision')).toHaveTextContent('Un redémarrage de Ledge arrêterait OpenRig. Le réparer demande de redémarrer OpenRig une fois ; les sièges continuent dans tmux.');
    expect(card('Supervision')).toHaveTextContent('ledge setup');
    expect(screen.getByText('1 point à régler')).toBeInTheDocument();
    await userEvent.click(btn('Réparer et redémarrer OpenRig…'));
    expect(m.f.acts()).toEqual([]);
    // Asked in its own card, not in Daemon's.
    expect(within(card('Daemon')).queryByRole('group')).toBeNull();
    await userEvent.click(btn('Confirmer le redémarrage', card('Supervision')));
    expect(m.f.acts()).toEqual([{ kind: 'daemon.restart', restore: 'last' }]);
    m.f.done('busy');
    expect(within(card('Supervision')).getByRole('alert')).toHaveTextContent('Une autre action OpenRig est en cours');
  });
  it('the restart brings nothing back when the preference says so', async () => {
    saveDaemonPrefs('local', { relaunch: false });
    const m = calm({}, ledge);
    await userEvent.click(btn('Réparer et redémarrer OpenRig…'));
    await userEvent.click(btn('Confirmer le redémarrage'));
    expect(m.f.acts()).toEqual([{ kind: 'daemon.restart', restore: 'none' }]);
  });
  it('only the seats’ tmux depends on Ledge: red, said, and no button', () => {
    calm({}, infra({ tmux: { state: 'ok', sessions: 9, inLedge: true } }));
    expect(pill('Supervision')).toHaveClass('bad');
    expect(card('Supervision')).toHaveTextContent('Le tmux des sièges dépend de Ledge : redémarrer Ledge arrêterait tous les sièges. Redémarrer OpenRig ne le répare pas.');
    expect(card('Supervision')).not.toHaveTextContent('Ledge seul');
    expect(within(card('Supervision')).queryByRole('button')).toBeNull();
    expect(card('tmux')).not.toHaveTextContent('séparé');
  });
  it('started out of its service, it is still independent; what Ledge could not see is not green, nor claimed', () => {
    calm({}, infra({ supervision: { kind: 'session', unitInstalled: true, pid: 1 } }));
    expect(pill('Supervision')).toHaveClass('ok');
    expect(pill('Supervision')).toHaveTextContent('indépendant de Ledge');
    cleanup();
    calm({}, infra({ supervision: { kind: 'unknown', unitInstalled: true }, tmux: { state: 'ok', sessions: 9, inLedge: null } }));
    expect(pill('Supervision')).toHaveTextContent('à vérifier');
    expect(pill('Supervision')).toHaveClass('quiet');
    expect(card('Supervision')).not.toHaveTextContent('Ledge seul');
    expect(card('Supervision')).not.toHaveTextContent('ne touche pas à OpenRig');
  });
});

describe('arreter', () => {
  it('stopping asks first, lists what is interrupted, and gives the focus back', async () => {
    const m = calm({}, infra(), state(), { cards: [wake] });
    await userEvent.click(btn('Arrêter…'));
    const ask = within(card('Daemon')).getByRole('group', { name: 'Arrêter le daemon OpenRig sur Laptop ?' });
    expect(ask).toHaveTextContent('Les 3 sièges continuent dans tmux. S’interrompent :');
    expect(within(ask).getAllByRole('listitem').map(l => l.textContent)).toEqual(['les tâches envoyées d’un siège à l’autre', 'les réveils prévus (1, à 15:45)', 'les demandes qui arrivent dans « À toi »']);
    expect(ask).not.toHaveTextContent('s’arrête avec');
    expect(within(ask).getByText('rig daemon stop')).toBeInTheDocument();
    expect(m.f.acts()).toEqual([]);
    expect(screen.queryByRole('button', { name: 'Arrêter…' })).toBeNull();
    await userEvent.click(btn('Annuler'));
    expect(btn('Arrêter…')).toHaveFocus();
    await userEvent.click(btn('Arrêter…'));
    await userEvent.click(btn('Confirmer l’arrêt'));
    expect(m.f.acts()).toEqual([{ kind: 'daemon.stop' }]);
  });
  it('counts the seats that run, not the stopped ones of a rig in part', async () => {
    const s = state();
    calm({}, infra(), { ...s, rigs: s.rigs.map(r => (r.name === 'ledge-dev' ? { ...r, status: 'partial', running: 1 } : r)) });
    await userEvent.click(btn('Arrêter…'));
    expect(within(card('Daemon')).getByRole('group')).toHaveTextContent('Les 2 sièges continuent dans tmux.');
  });
  it('the sidebar’s button asks with the same list', async () => {
    const f = fake();
    render(<LangProvider lang="fr"><OpenRigRail client={f.client} machines={[machine('local', 'Laptop')]} machine="local" section={null} sessions={[]} asks={[]} dispatch={vi.fn()} onLaunch={vi.fn()} /></LangProvider>);
    f.state(state());
    await userEvent.click(btn('Arrêter le daemon'));
    expect(within(screen.getByRole('group', { name: /^Arrêter le daemon/ })).getByText('les tâches envoyées d’un siège à l’autre')).toBeInTheDocument();
  });
});

describe('arrete', () => {
  it('« Démarrer » first; what only OpenRig knows is quiet and no old reading stays', () => {
    const m = calm({}, infra({ health: { findings: [{ id: 'f', detector: 'context.pressure', severity: 'warning', status: 'active', summary: 's' }], stuckOpen: 2 } }), state(), { cards: [stalled] });
    expect(within(card('Usage, 24 heures')).getAllByRole('listitem')).toHaveLength(3);
    m.f.state(STOPPED);
    expect(cards()[0]).toBe('daemon');
    expect(card('OpenRig est arrêté')).toHaveTextContent('Au démarrage, Ledge relance les rigs qui tournaient.');
    expect(card('Usage, 24 heures')).toHaveTextContent('OpenRig doit tourner pour le lire.');
    expect(card('Usage, 24 heures').querySelector('i')).toBeNull();
    expect(card('Santé')).toHaveTextContent('inconnueSièges bloqués—Réveils prévus—Tâches sans activité—');
    expect(within(card('Santé')).queryByRole('button')).toBeNull();
    expect(pill('Passerelle')).toHaveTextContent('en attente');
    expect(card('Passerelle')).toHaveTextContent('Personneinconnu');
    expect(card('Passerelle')).toHaveTextContent('avant l’arrêt');
    expect(pill('Coordinateur')).toHaveTextContent('arrêté');
    expect(pill('Supervision')).toHaveTextContent('service prêt');
    expect(card('Supervision')).toHaveTextContent('openrig-daemon.service ○ arrêté');
    expect(document.querySelector('.inf-pill.ok:not([data-card=tmux] *)')).toBeNull();
    // The change is read at once, not at the next poll.
    expect(m.f.asked()).toBe(2);
  });
  it('starts, with or without the rigs, and says why it could not', async () => {
    const m = mount(); m.f.state(STOPPED);
    await userEvent.click(btn('Démarrer sans les rigs'));
    expect(m.f.acts()).toEqual([{ kind: 'daemon.start', restore: 'none' }]);
    expect(screen.queryByRole('button', { name: /^Démarrer/ })).toBeNull();
    m.f.done('busy');
    expect(within(card('OpenRig est arrêté')).getByRole('alert')).toHaveTextContent('Une autre action OpenRig est en cours');
    await userEvent.click(btn('Démarrer OpenRig'));
    expect(m.f.acts()[1]).toEqual({ kind: 'daemon.start', restore: 'last' });
  });
  it('while it starts, no card says it is stopped', async () => {
    const m = withRail(); m.f.state(STOPPED);
    m.f.infra({ infra: { ...without('health', 'usage', 'daemon'), supervision: { kind: 'none', unitInstalled: true } } });
    const page = within(document.querySelector<HTMLElement>('.s-infrastructure')!);
    await userEvent.click(page.getByRole('button', { name: 'Démarrer OpenRig' }));
    expect(cards()[0]).toBe('daemon');
    expect(pill('Daemon')).toHaveTextContent('démarre');
    expect(card('Daemon')).toHaveTextContent(/^Daemondémarre\s*Version0\.8\.3$/);
    expect(document.body).not.toHaveTextContent(/arrêté|doit tourner/);
    expect(card('Supervision')).toHaveTextContent('openrig-daemon.service ○ démarre');
    expect(card('Machines')).toHaveTextContent('OpenRig 0.8.3 · démarre');
    expect(card('Usage, 24 heures')).toHaveTextContent('OpenRig démarre : à lire dans un instant.');
    // The menu knows it too, though the page's button was the one pressed.
    const menu = within(screen.getByRole('complementary'));
    expect(menu.getByRole('button', { name: /^Infrastructure/ })).toHaveAccessibleName('Infrastructure');
    for (const b of screen.queryAllByRole('button', { name: /^Démarrer/ })) expect(b).toBeDisabled();
    // Its end comes before the state that says it runs: nothing flashes back to « arrêté » meanwhile.
    m.f.finished();
    expect(document.body).not.toHaveTextContent(/arrêté|doit tourner/);
    expect(menu.getByRole('button', { name: /^Infrastructure/ })).toHaveAccessibleName('Infrastructure');
    for (const b of screen.queryAllByRole('button', { name: /^Démarrer/ })) expect(b).toBeDisabled();
    m.f.state(state());
    expect(pill('Daemon')).toHaveTextContent('en marche');
  });
  it('a start that fails says « arrêté » again, in the page and in the menu', async () => {
    const m = withRail(); m.f.state(STOPPED);
    const menu = within(screen.getByRole('complementary'));
    await userEvent.click(btn('Démarrer OpenRig'));
    m.f.done('busy');
    expect(card('OpenRig est arrêté')).toHaveTextContent('Au démarrage');
    expect(menu.getByRole('button', { name: /^Infrastructure/ })).toHaveAccessibleName('Infrastructure, OpenRig est arrêté');
  });
  it('the focus follows « Démarrer OpenRig » to the card, and comes back to it when the start fails', async () => {
    const m = mount(); m.f.state(STOPPED);
    btn('Démarrer sans les rigs').focus();
    await userEvent.keyboard('{Enter}');
    expect(card('Daemon')).toHaveFocus();
    m.f.done('busy');
    expect(btn('Démarrer sans les rigs')).toHaveFocus();
    // Moved elsewhere meanwhile, it stays there.
    await userEvent.keyboard('{Enter}');
    btn('Journal').focus();
    m.f.done('busy');
    expect(btn('Journal')).toHaveFocus();
  });
  it('a restart seen from the menu while OpenRig is down is a start, not a stop', async () => {
    const m = withRail(); m.f.state(state());
    await userEvent.click(within(screen.getByRole('region', { name: 'Daemon' })).getByRole('button', { name: 'Redémarrer…' }));
    await userEvent.click(btn('Confirmer le redémarrage'));
    m.f.emit({ type: 'openrig.state', machineId: 'local', state: STOPPED });
    m.f.finished();
    expect(pill('Daemon')).toHaveTextContent('démarre');
    for (const b of screen.queryAllByRole('button', { name: /^Démarrer/ })) expect(b).toBeDisabled();
  });
  it('after a stop’s end and before its state, nothing on the daemon can be pressed again', async () => {
    const m = withRail(); m.f.state(state());
    await userEvent.click(within(card('Daemon')).getByRole('button', { name: 'Arrêter…' }));
    await userEvent.click(btn('Confirmer l’arrêt'));
    m.f.finished();
    expect(within(card('Daemon')).getByRole('button', { name: 'Arrêter…' })).toBeDisabled();
    expect(btn('Arrêter le daemon')).toBeDisabled();
    m.f.state(STOPPED);
    expect(within(card('OpenRig est arrêté')).getByRole('button', { name: 'Démarrer OpenRig' })).toBeEnabled();
  });
  it('with « Relancer les rigs » off there is one way to start, and the card says so', () => {
    saveDaemonPrefs('local', { relaunch: false });
    mount().f.state(STOPPED);
    expect(card('OpenRig est arrêté')).not.toHaveTextContent('Ledge relance');
    expect(screen.queryByRole('button', { name: 'Démarrer sans les rigs' })).toBeNull();
  });
  it('starting: said, never green, and nothing is called unreadable', () => {
    calm({}, { ...without('health', 'usage'), daemon: { state: 'starting' } });
    expect(pill('Daemon')).toHaveTextContent('démarre');
    expect(pill('Daemon')).toHaveClass('quiet');
    expect(card('Usage, 24 heures')).toHaveTextContent('OpenRig démarre');
    expect(screen.queryByText(/pas pu lire/)).toBeNull();
  });
});

describe('a reading from before OpenRig started', () => {
  const after = (s: number) => new Date(Date.parse(AT) + s * 1000).toISOString();
  const none = (at: string) => ({ ...without('health', 'usage', 'daemon'), supervision: { kind: 'none', unitInstalled: true }, at }) as OpenRigInfra;
  const menu = () => within(screen.getByRole('complementary')).getByRole('button', { name: /^Infrastructure/ });
  const alarm = /non trouvé|pas pu lire|à vérifier|incomplète|n’a pas répondu/;
  /** Stopped, read as such, then started from the page: the state says it runs, and no reading has come since. */
  async function started() {
    const m = withRail(); m.f.state(STOPPED); m.f.infra({ infra: none(AT) }); m.f.board({ openrig: 'stopped' });
    await userEvent.click(btn('Démarrer OpenRig'));
    vi.setSystemTime(new Date(after(5)));
    m.f.finished();
    m.f.state(state({ at: after(5) }));
    return m;
  }
  it('is not judged against the start: every part is being read, the menu has no dot, and the next reading is taken', async () => {
    const m = await started();
    expect(document.body).not.toHaveTextContent(alarm);
    for (const c of ['Supervision', 'Passerelle', 'tmux', 'Santé', 'Usage, 24 heures']) expect(card(c)).toHaveTextContent('Lecture…');
    expect(pill('Daemon')).toHaveTextContent('en marche');
    expect(menu()).toHaveAccessibleName('Infrastructure');
    // The daemon's answer from before the start, late: still not this OpenRig's.
    m.f.infra({ infra: none(after(4)) });
    expect(document.body).not.toHaveTextContent(alarm);
    m.f.infra({ infra: infra({ at: after(6) }) });
    expect(pill('Supervision')).toHaveTextContent('indépendant de Ledge');
    // The board is on its way too.
    expect(card('Passerelle')).toHaveTextContent('Lecture…');
    expect(card('Santé')).not.toHaveTextContent('incomplète');
    m.f.board();
    expect(pill('Passerelle')).toHaveTextContent('branchée');
    expect(menu()).toHaveAccessibleName('Infrastructure');
  });
  it('a reading made between the start and the state that shows it is taken when it saw the process', async () => {
    const m = withRail(); m.f.state(STOPPED); m.f.infra({ infra: none(AT) });
    await userEvent.click(btn('Démarrer OpenRig'));
    m.f.finished();
    m.f.infra({ infra: infra({ at: after(4) }) });
    m.f.state(state({ at: after(5) }));
    expect(pill('Supervision')).toHaveTextContent('indépendant de Ledge');
  });
  it('one made after the start is judged, and says the process was not found', async () => {
    const m = await started();
    m.f.infra({ infra: none(after(6)) });
    expect(pill('Supervision')).toHaveTextContent('à vérifier');
  });
  it('a machine whose clock went back is not waited for forever: an answer that comes a round later is taken', async () => {
    const m = await started();
    vi.setSystemTime(new Date(Date.parse(after(5)) + SCREEN_POLL_MS));
    m.f.infra({ infra: { ...none(AT), tmux: { state: 'ok', sessions: 3, inLedge: true } } });
    expect(menu()).toHaveAccessibleName('Infrastructure, à régler');
  });
  it('with no reading at all, it ends as unread', async () => {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: new Date(AT) });
    const m = withRail(); m.f.state(STOPPED); m.f.infra({ infra: none(AT) }); m.f.board({ openrig: 'stopped' });
    m.f.state(state({ at: after(1) }));
    act(() => { vi.advanceTimersByTime(2 * SCREEN_POLL_MS - 1); });
    expect(document.body).not.toHaveTextContent(alarm);
    act(() => { vi.advanceTimersByTime(21); });
    for (const c of ['Supervision', 'Passerelle', 'tmux', 'Santé', 'Usage, 24 heures']) expect(card(c)).toHaveTextContent('Ledge n’a pas pu lire cette partie.');
    expect(document.body).not.toHaveTextContent('non trouvé');
    expect(menu()).toHaveAccessibleName('Infrastructure');
  });
  it('a reading that fails after the start is unread at once', async () => {
    const m = await started();
    m.f.infra({ error: 'boom' });
    expect(card('Supervision')).toHaveTextContent('Ledge n’a pas pu lire cette partie.');
    expect(document.body).not.toHaveTextContent('non trouvé');
  });
  it('a repair: what was read of the process that was replaced is not said of the new one', async () => {
    const m = withRail(); m.f.state(state()); m.f.board(); m.f.infra({ infra: infra({ supervision: { kind: 'ledge', unitInstalled: true, pid: 9 } }) });
    expect(menu()).toHaveAccessibleName('Infrastructure, à régler');
    await userEvent.click(btn('Réparer et redémarrer OpenRig…'));
    await userEvent.click(btn('Confirmer le redémarrage'));
    // Read while OpenRig is down for its restart, which the state does not say.
    m.f.infra({ infra: none(after(2)) });
    expect(document.body).not.toHaveTextContent(alarm);
    m.f.finished();
    m.f.state(state({ at: after(5) }));
    expect(document.body).not.toHaveTextContent(alarm);
    expect(menu()).toHaveAccessibleName('Infrastructure');
    m.f.infra({ infra: infra({ at: after(6) }) });
    expect(pill('Supervision')).toHaveClass('ok');
  });
  const LEDGE_HELD = (pid: number, at: string) => infra({ supervision: { kind: 'ledge', unitInstalled: true, pid }, at });
  async function repairing() {
    const m = withRail(); m.f.state(state()); m.f.board(); m.f.infra({ infra: LEDGE_HELD(9, AT) });
    await userEvent.click(btn('Réparer et redémarrer OpenRig…'));
    await userEvent.click(btn('Confirmer le redémarrage'));
    return m;
  }
  it('a repair: the old process, read again before it exits, is not red again', async () => {
    const m = await repairing();
    m.f.infra({ infra: LEDGE_HELD(9, after(2)) });
    expect(menu()).toHaveAccessibleName('Infrastructure');
    expect(screen.queryByRole('button', { name: 'Réparer et redémarrer OpenRig…' })).toBeNull();
    m.f.finished();
    m.f.state(state({ at: after(5) }));
    expect(menu()).toHaveAccessibleName('Infrastructure');
    expect(card('Supervision')).toHaveTextContent('Lecture…');
    m.f.infra({ infra: infra({ at: after(6) }) });
    expect(pill('Supervision')).toHaveClass('ok');
  });
  it.each([['a new process', 10], ['the same one', 9]])('a repair that repaired nothing is red at the first reading after it: %s', async (_, pid) => {
    const m = await repairing();
    m.f.finished();
    m.f.state(state({ at: after(5) }));
    expect(menu()).toHaveAccessibleName('Infrastructure');
    m.f.infra({ infra: LEDGE_HELD(pid, after(6)) });
    expect(menu()).toHaveAccessibleName('Infrastructure, à régler');
    expect(btn('Réparer et redémarrer OpenRig…')).toBeEnabled();
  });
  it('a repair that failed leaves the fault on screen', async () => {
    const m = await repairing();
    m.f.done('busy');
    m.f.infra({ infra: LEDGE_HELD(9, after(3)) });
    expect(menu()).toHaveAccessibleName('Infrastructure, à régler');
  });
  describe('the gateway that waited for this restart', () => {
    const WAITS = { gate: { state: 'needs_restart', isDefault: true, appAnswers: false } };
    async function restarted(end: (m: ReturnType<typeof withRail>) => void) {
      const m = withRail(); m.f.state(state()); m.f.board(WAITS); m.f.infra({ infra: infra() });
      expect(menu()).toHaveAccessibleName('Infrastructure, à régler');
      await userEvent.click(within(card('Daemon')).getByRole('button', { name: 'Redémarrer…' }));
      await userEvent.click(btn('Confirmer le redémarrage'));
      end(m);
      return m;
    }
    const ok = (m: ReturnType<typeof withRail>) => { m.f.finished(); m.f.state(state({ at: after(5) })); m.f.infra({ infra: infra({ at: after(6) }) }); };
    it('is not amber from the board of before; the next one is taken', async () => {
      const m = await restarted(ok);
      expect(menu()).toHaveAccessibleName('Infrastructure');
      expect(card('Passerelle')).toHaveTextContent('Lecture…');
      m.f.board();
      expect(pill('Passerelle')).toHaveTextContent('branchée');
    });
    it('is amber again at once when the next board still says it', async () => {
      const m = await restarted(x => { x.f.finished(); x.f.board(WAITS); x.f.state(state({ at: after(5) })); x.f.infra({ infra: infra({ at: after(6) }) }); });
      expect(m.f.acts()).toHaveLength(1);
      expect(menu()).toHaveAccessibleName('Infrastructure, à régler');
    });
    it('stays amber when the restart failed', async () => {
      await restarted(m => m.f.done('busy'));
      expect(menu()).toHaveAccessibleName('Infrastructure, à régler');
    });
  });
  it('after a crash, a process read before it is not seen any more; one read since is, however often the state is read', () => {
    const m = calm();
    m.f.state(state({ daemon: { state: 'stale' }, at: after(5) }));
    expect(card('OpenRig est arrêté')).toBeInTheDocument();
    m.f.infra({ infra: infra({ at: after(6) }) });
    expect(screen.queryByRole('region', { name: 'OpenRig est arrêté' })).toBeNull();
    m.f.state(state({ daemon: { state: 'stale' }, at: after(65) }));
    expect(screen.queryByRole('region', { name: 'OpenRig est arrêté' })).toBeNull();
  });
});

describe('passerelle', () => {
  it('not connected: the Missions card, first, with its button', () => {
    calm({}, infra(), state(), { gate: { state: 'not_set_up', isDefault: false, appAnswers: false } });
    expect(cards()[0]).toBe('gateway');
    expect(card('Ledge comme passerelle')).toHaveTextContent('non branchée');
    expect(btn('Connecter Ledge à OpenRig')).toBeEnabled();
    expect(screen.getByText('1 point à régler')).toBeInTheDocument();
  });
  it('a board that is no longer fresh does not say « branchée » in green', () => {
    const m = calm();
    m.f.board({ openrig: 'unreachable' });
    expect(pill('Passerelle')).toHaveClass('quiet');
    expect(card('Passerelle')).not.toHaveTextContent('par défaut');
    expect(card('Passerelle')).toHaveTextContent('Ledge n’a pas pu lire cette partie.');
    expect(card('Santé')).toHaveTextContent('Tâches sans activité—');
    expect(pill('Santé')).toHaveTextContent('inconnue');
    expect(card('Santé')).toHaveTextContent('Lecture incomplète');
  });
  const restarting = async () => {
    const m = calm({}, infra(), state(), { gate: { state: 'needs_restart', isDefault: true, appAnswers: false } });
    await userEvent.click(btn('Redémarrer OpenRig'));
    await userEvent.click(btn('Confirmer le redémarrage'));
    expect(m.f.sent.filter(x => x.type === 'openrig.gate.setup')).toHaveLength(1);
    m.f.state(STOPPED); m.f.board({ openrig: 'unreachable', gate: { state: 'unreachable', isDefault: false, appAnswers: false } });
    expect(card('Ledge comme passerelle')).toBeInTheDocument();
    return m;
  };
  it('its restart takes OpenRig down: the card stays, and a failure is told', async () => {
    const m = await restarting();
    m.f.gateDone({ ok: false, failed: 'restart', error: 'refused' });
    expect(await within(card('Ledge comme passerelle')).findByRole('alert')).toHaveTextContent('Échec (redémarrage) : OpenRig a refusé');
    // Offline it still tells it, without a button to press.
    m.again({ machines: [machine('local', 'Laptop', false)] });
    expect(within(card('Ledge comme passerelle')).getByRole('alert')).toBeInTheDocument();
    for (const b of within(card('Ledge comme passerelle')).getAllByRole('button')) expect(b).toBeDisabled();
    m.again({}); m.f.state(state()); m.f.board();
    expect(pill('Passerelle')).toHaveTextContent('branchée');
  });
  it('its restart done, the card leaves', async () => {
    const m = await restarting();
    m.f.gateDone({ ok: true });
    expect(pill('Passerelle')).toHaveTextContent('en attente');
  });
});

describe('sante', () => {
  const findings: NonNullable<OpenRigInfra['health']>['findings'] = [
    { id: '1', detector: 'context.pressure', severity: 'warning', status: 'active', summary: 'Seat context utilization reached 82%.', seat: 'dev-back@ledge-dev', rig: 'ledge-dev' },
    { id: '2', detector: 'new.detector', severity: 'info', status: 'active', summary: 'Something new.' },
    { id: '3', detector: 'process.review-carousel', severity: 'info', status: 'indeterminate', summary: 'Maybe.', seat: 'gone@story', rig: 'story' }
  ];
  it('counts the remarks; the detail lists them, those to check apart', async () => {
    calm({}, infra({ health: { findings, stuckOpen: 0 } }), state(), { cards: [stalled] });
    expect(cards()[0]).toBe('health');
    expect(pill('Santé')).toHaveTextContent('2 remarques');
    expect(card('Santé')).toHaveTextContent('Tâches sans activité1 · Dev back');
    expect(screen.queryByRole('region', { name: 'Remarques' })).toBeNull();
    await userEvent.click(btn('Voir le détail'));
    expect(btn('Voir le détail')).toHaveAttribute('aria-expanded', 'true');
    expect(card('Remarques')).toHaveTextContent('Dev back : contexte presque pleinledge-dev · Seat context utilization reached 82%.');
    expect(within(card('Remarques')).getByRole('list', { name: 'À vérifier' })).toHaveTextContent('Maybe.');
    expect(within(card('Remarques')).getByRole('list', { name: 'Remarques' })).not.toHaveTextContent('Maybe.');
  });
  it('a finding opens its seat (its rig when Ledge does not follow it); one without a seat is not a button', async () => {
    const m = calm({}, infra({ health: { findings, stuckOpen: 0 } }));
    await userEvent.click(btn('Voir le détail'));
    await userEvent.click(btn(/^Dev back : contexte/));
    expect(m.dispatch).toHaveBeenCalledWith({ type: 'open', id: 'back' });
    await userEvent.click(btn(/^gone : relectures/));
    expect(m.onTab).toHaveBeenCalledWith({ kind: 'rig', ref: 'local:story' });
    expect(within(card('Remarques')).getByText('Something new.').closest('button')).toBeNull();
  });
  it('says « rien à signaler » only when everything was read', () => {
    calm({}, infra({ health: { findings: [], stuckOpen: null } }));
    expect(pill('Santé')).toHaveTextContent('inconnue');
    expect(card('Santé')).toHaveTextContent('Lecture incomplète');
    cleanup();
    calm({}, infra(), state(), { partial: true });
    expect(pill('Santé')).toHaveTextContent('inconnue');
    cleanup();
    const m = mount(); m.f.state(state()); m.f.infra({ infra: infra() });
    expect(pill('Santé')).toHaveTextContent('inconnue');
    expect(card('Santé')).toHaveTextContent('Lecture…');
    m.f.board();
    expect(pill('Santé')).toHaveTextContent('rien à signaler');
  });
  it('only things to check: neither amber nor green', () => {
    calm({}, infra({ health: { findings: [findings[2]!], stuckOpen: 0 } }));
    expect(pill('Santé')).toHaveTextContent('1 à vérifier');
    expect(pill('Santé')).toHaveClass('quiet');
  });
});

describe('hors-ligne', () => {
  const off = [machine('local', 'Laptop', false), machine('pc', 'PC du bureau')];
  it('keeps the last reading, dated; every action waits but « Réessayer » and the machines', async () => {
    const m = calm({}, infra({ supervision: { kind: 'ledge', unitInstalled: true } }));
    m.again({ machines: off });
    expect(screen.getByRole('status')).toHaveTextContent(`Laptop est hors ligne. Dernière lecture à ${new Date(AT).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })} ; les boutons reviennent avec la connexion.`);
    expect(cards()).toEqual(['daemon', 'supervision', 'coordinator', 'machines']);
    expect(card('Daemon')).toHaveTextContent('0.8.3');
    expect(document.querySelector('.inf-pill.ok')).toBeNull();
    for (const c of ['Daemon', 'Supervision', 'Coordinateur']) for (const b of within(card(c)).getAllByRole('button')) expect(b).toBeDisabled();
    for (const b of within(card('Machines')).getAllByRole('button')) expect(b).toBeEnabled();
    const before = m.f.asked();
    await userEvent.click(btn('Réessayer'));
    expect(m.f.asked()).toBe(before + 1);
  });
  it('never read: the cards only say « hors ligne »', () => {
    mount({ machines: off });
    expect(screen.getByRole('status')).toHaveTextContent('Laptop est hors ligne. Les boutons reviennent avec la connexion.');
    expect(pill('Daemon')).toHaveTextContent('hors ligne');
    expect(pill('Supervision')).toHaveTextContent('hors ligne');
    expect(pill('Coordinateur')).toHaveTextContent('hors ligne');
  });
});

describe('absent, ancien, and what could not be read', () => {
  it('OpenRig absent: a sentence and the install link', () => {
    const m = mount(); m.f.state(state({ installed: false, daemon: { state: 'unknown' }, rigs: [] }));
    expect(screen.getByText('OpenRig n’est pas installé sur Laptop')).toBeInTheDocument();
    expect(screen.getByText('Ledge peut y lancer des agents sans lui. OpenRig sert aux équipes.')).toBeInTheDocument();
    expect(btn('Comment l’installer')).toBeEnabled();
    expect(cards()).toEqual([]);
  });
  it('Windows without WSL: the same page, no dot in the menu, nothing asked of it, and a report that names the system', async () => {
    const f = fake(), pc = machine('local', 'Ce PC');
    const machines = [{ ...pc, daemon: { ...pc.daemon, platform: 'win32' } } as MachineState];
    render(<LangProvider lang="fr"><OpenRigRail client={f.client} machines={machines} machine="local" section={null} sessions={[]} asks={[]} dispatch={vi.fn()} onLaunch={vi.fn()} /></LangProvider>);
    mount({ machines }, f);
    // What the native Windows daemon answers.
    f.infra({ infra: { at: AT, system: 'windows', failed: [] } }); f.state(state({ installed: false, daemon: { state: 'unknown' }, rigs: [] }));
    expect(screen.getByText('OpenRig n’est pas installé sur Ce PC')).toBeInTheDocument();
    expect(cards()).toEqual([]);
    expect(document.querySelector('.ide-orp-nd')).toBeNull();
    expect(screen.queryByRole('button', { name: /Démarrer|Réparer|Redémarrer|Arrêter/ })).toBeNull();
    await userEvent.click(btn('Copier le rapport'));
    expect(screen.getByRole('dialog')).toHaveTextContent('Machine : Windows');
    expect(screen.getByRole('dialog')).toHaveTextContent('OpenRig pas installé');
  });
  it('an older Ledge: Daemon, Coordinateur and Machines only, with the reason', () => {
    const m = mount({ machines: [machine('local', 'Laptop', true, false)] }); m.f.state(state()); m.f.infra({ error: 'outdated' });
    expect(screen.getByRole('status')).toHaveTextContent('Le Ledge de Laptop est trop ancien pour la supervision, la santé et l’usage. Mets-le à jour pour les voir.');
    expect(cards()).toEqual(['daemon', 'coordinator', 'machines']);
    expect(card('Machines')).toHaveTextContent('connecté · Ledge à mettre à jour');
    expect(btn('Arrêter…')).toBeEnabled();
  });
  it('nothing counted while a running seat has no measure: the two sentences the card has', () => {
    calm({}, infra({ usage: { hours: 24, seats: [], unknown: 1 } }));
    expect(within(card('Usage, 24 heures')).getByText('Aucun jeton compté. 1 siège sans mesure.')).toBeInTheDocument();
  });
  it('a part that failed says so in its card; the others are unaffected', () => {
    calm({}, { ...without('usage', 'tmux', 'daemon'), failed: ['usage', 'tmux', 'daemon'] });
    expect(card('Usage, 24 heures')).toHaveTextContent('Ledge n’a pas pu lire cette partie.');
    expect(pill('tmux')).toHaveTextContent('inconnu');
    expect(card('Daemon')).toHaveTextContent('OpenRig n’a pas répondu à cette lecture.');
    expect(pill('Daemon')).toHaveClass('quiet');
    expect(pill('Santé')).toHaveTextContent('rien à signaler');
  });
  it('a usage read in part without a seat only says it is incomplete', () => {
    calm({}, infra({ usage: { hours: 24, seats: [], unknown: 0 }, failed: ['usage'] }));
    expect([...card('Usage, 24 heures').querySelectorAll('p')].map(x => x.textContent)).toEqual(['Lecture incomplète : une partie n’a pas pu être lue.']);
  });
  it('a starting coordinator offers no « Démarrer »', () => {
    calm({}, infra(), state({ coordinator: { state: 'starting' }, rigs: [] }));
    expect(pill('Coordinateur')).toHaveTextContent('démarre');
    expect(within(card('Coordinateur')).queryByRole('button', { name: 'Démarrer' })).toBeNull();
  });
  it('« Réessayer » reconnects the machine only when it is offline: a live connection is left alone', async () => {
    const retry = vi.fn(), f = fake();
    let ready = true;
    Object.assign(f.client, { fleet: { retry, subscribe: () => () => {}, machines: () => [machine('local', 'Laptop', ready)] } });
    const m = mount({}, f); f.state(state()); f.infra({ error: 'timeout' });
    const before = f.asked();
    await userEvent.click(btn('Réessayer'));
    expect(f.asked()).toBe(before + 1);
    expect(retry).not.toHaveBeenCalled();
    ready = false; m.again({ machines: [machine('local', 'Laptop', false)] });
    await userEvent.click(btn('Réessayer'));
    expect(retry).toHaveBeenCalledWith('local');
  });
  it('a health read in part shows what was read, says it is incomplete, and is not green', () => {
    calm({}, infra({ failed: ['health'] }));
    expect(pill('Santé')).toHaveClass('quiet');
    expect(pill('Santé')).not.toHaveTextContent('rien à signaler');
    expect(card('Santé')).toHaveTextContent('Sièges bloqués0');
    expect(card('Santé')).toHaveTextContent('Lecture incomplète : une partie n’a pas pu être lue.');
  });
  it('a read that failed whole keeps the last one, dated, nothing green from it, the actions still there', async () => {
    const m = calm();
    await userEvent.click(btn('Voir le détail'));
    m.f.infra({ error: 'timeout' });
    expect(screen.getByRole('status')).toHaveTextContent('Ledge n’a pas pu relire OpenRig sur Laptop. Ce qui suit date de la dernière lecture, à ');
    for (const c of ['Supervision', 'Daemon', 'tmux', 'Santé']) expect(pill(c)).toHaveClass('quiet');
    expect(btn('Arrêter…')).toBeEnabled();
    const before = m.f.asked();
    await userEvent.click(btn('Réessayer'));
    expect(m.f.asked()).toBe(before + 1);
    m.f.infra({ infra: infra() });
    expect(screen.queryByRole('status')).toBeNull();
    expect(pill('Supervision')).toHaveClass('ok');
  });
  it('before the first reading nothing is green nor called unreadable', () => {
    const m = mount(); m.f.state(state());
    expect(pill('Supervision')).toHaveClass('quiet');
    expect(card('Usage, 24 heures')).toHaveTextContent('Lecture…');
    expect(screen.queryByText(/pas pu lire/)).toBeNull();
  });
});

describe('retry with a live connection', () => {
  it('a read that answers « offline » on a ready machine does not reconnect it', async () => {
    const retry = vi.fn(), f = fake();
    Object.assign(f.client, { fleet: { retry, subscribe: () => () => {}, machines: () => [machine('local', 'Laptop')] } });
    mount({}, f); f.state(state()); f.infra({ error: 'offline' });
    await userEvent.click(btn('Réessayer'));
    expect(retry).not.toHaveBeenCalled();
  });
});

const behind = () => { const heard = vi.fn(); const on = (e: KeyboardEvent) => heard(e.key); window.addEventListener('keydown', on); return { heard, off: () => window.removeEventListener('keydown', on) }; };
function clip() {
  const user = userEvent.setup();
  return { user, write: vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined) };
}
const dialog = () => screen.getByRole('dialog');
const shownText = () => dialog().querySelector('pre')!.textContent;
const entry = (seq: number, machineId: string, command: string): RigOutputEntry => ({ seq, at: new Date(2026, 11, 22, 14, 2).getTime(), machine: machineId, commands: [command], ok: true, result: 'fait' });

describe('journal', () => {
  it('opens on OpenRig’s log, as text, at its end; « Copier » takes exactly what is shown', async () => {
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(500);
    const m = calm(), { user, write } = clip();
    await user.click(btn('Journal'));
    expect(dialog()).toHaveAccessibleName('Journal');
    expect(within(dialog()).getByRole('status')).toHaveTextContent('Lecture…');
    expect(btn('Copier', dialog())).toBeDisabled();
    const text = '14:02:11  daemon prêt\n14:02:13  <a href="https://x">lien</a>';
    await act(async () => { m.f.log({ text }); });
    expect(shownText()).toBe(text);
    expect(dialog().querySelector('a')).toBeNull();
    expect(dialog().querySelector('pre')!.scrollTop).toBe(500);
    await user.click(btn('Copier', dialog()));
    expect(write).toHaveBeenCalledWith(text);
    expect(btn('Copié', dialog())).toBeInTheDocument();
  });
  it('« Actualiser » reads again; no log, an empty one and a failed read say so', async () => {
    const m = calm();
    await userEvent.click(btn('Journal'));
    await act(async () => { m.f.log({ error: 'missing' }); });
    expect(dialog()).toHaveTextContent('Aucun journal sur cette machine.');
    for (const [answer, said] of [[{ text: '' }, 'Le journal est vide.'], [{ error: 'timeout' }, 'Ledge n’a pas pu relire OpenRig sur Laptop.'], [{ error: 'outdated' }, 'Le Ledge de Laptop est trop ancien'], [{ error: 'offline' }, 'Laptop est hors ligne.'], [{}, 'Ledge n’a pas pu relire OpenRig sur Laptop.']] as const) {
      const before = m.f.logs();
      await userEvent.click(btn('Actualiser', dialog()));
      expect(m.f.logs()).toBe(before + 1);
      await act(async () => { m.f.log(answer); });
      expect(dialog()).toHaveTextContent(said);
      expect(btn('Copier', dialog())).toBeDisabled();
    }
  });
  it('the second tab shows this machine’s commands, and copies them as shown', async () => {
    calm({ output: [entry(1, 'local', 'rig up a'), entry(2, 'pc', 'rig down b')] });
    const { user, write } = clip();
    await user.click(btn('Journal'));
    await user.click(btn('Commandes de Ledge', within(dialog()).getByRole('group', { name: 'Que lire' })));
    expect(shownText()).toBe('14:02 · rig up a\n✓ fait\n');
    expect(within(dialog()).queryByRole('button', { name: 'Actualiser' })).toBeNull();
    await user.click(btn('Copier', dialog()));
    expect(write).toHaveBeenCalledWith('14:02 · rig up a\n✓ fait\n');
  });
  it('« Actualiser » before the first answer: that answer, late, is ignored', async () => {
    const m = calm();
    await userEvent.click(btn('Journal'));
    const first = (m.f.sent.find(x => x.type === 'openrig.log') as { requestId: string }).requestId;
    await userEvent.click(btn('Actualiser', dialog()));
    await act(async () => { m.f.log({ text: 'récent' }); });
    await act(async () => { m.f.emit({ type: 'openrig.logText', requestId: first, machineId: 'local', text: 'ancien' }); });
    expect(shownText()).toBe('récent');
  });
  it('the window’s shortcuts do not reach the page behind; Ctrl W is refused, copy stays native', async () => {
    calm();
    await userEvent.click(btn('Journal'));
    const b = behind();
    for (const [key, o] of [['w', { ctrlKey: true }], ['W', { ctrlKey: true, shiftKey: true }], ['w', { metaKey: true }]] as const) expect(fireEvent.keyDown(dialog(), { key, ...o })).toBe(false);
    for (const [key, o] of [['Tab', { ctrlKey: true }], [',', { ctrlKey: true }], ['k', { ctrlKey: true }]] as const) fireEvent.keyDown(dialog(), { key, ...o });
    expect(fireEvent.keyDown(dialog(), { key: 'c', ctrlKey: true })).toBe(true);
    expect(fireEvent.keyDown(dialog(), { key: 'a', ctrlKey: true })).toBe(true);
    expect(b.heard).not.toHaveBeenCalled();
    b.off();
  });
  it('keeps the keys when the focus has left it (a right click on the backdrop), and lets them go once closed', async () => {
    calm();
    await userEvent.click(btn('Journal'));
    await userEvent.pointer({ keys: '[MouseRight]', target: document.querySelector('.modal-backdrop')! });
    expect(document.activeElement).toBe(document.body);
    const b = behind(), body = document.body;
    expect(fireEvent.keyDown(body, { key: 'w', ctrlKey: true })).toBe(false);
    for (const [key, o] of [['Tab', { ctrlKey: true }], ['1', { ctrlKey: true }], [',', { ctrlKey: true }], ['b', { ctrlKey: true }], ['j', {}]] as const) fireEvent.keyDown(body, { key, ...o });
    expect(fireEvent.keyDown(body, { key: 'c', ctrlKey: true })).toBe(true);
    await userEvent.tab();
    expect(dialog().contains(document.activeElement)).toBe(true);
    (document.activeElement as HTMLElement).blur();
    await userEvent.tab({ shift: true });
    expect(dialog().contains(document.activeElement)).toBe(true);
    (document.activeElement as HTMLElement).blur();
    b.heard.mockClear();
    fireEvent.keyDown(body, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(b.heard).not.toHaveBeenCalled();
    expect(fireEvent.keyDown(body, { key: 'w', ctrlKey: true })).toBe(true);
    expect(b.heard).toHaveBeenCalledWith('w');
    b.off();
  });
  it('closes when its tab goes to the back: the keys are the window’s again and the focus stays where it was put', async () => {
    const m = calm();
    await userEvent.click(btn('Journal'));
    const front = document.body.appendChild(document.createElement('textarea'));
    front.focus();
    m.again({ visible: false });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(front);
    const b = behind();
    expect(fireEvent.keyDown(document.body, { key: 'w', ctrlKey: true })).toBe(true);
    expect(b.heard).toHaveBeenCalledWith('w');
    b.off(); front.remove();
    m.again({ visible: true });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('stays while the window is only hidden or minimised', async () => {
    calm();
    await userEvent.click(btn('Copier le rapport'));
    act(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' }); document.dispatchEvent(new Event('visibilitychange')); });
    expect(dialog()).toBeInTheDocument();
  });
  it('in a detached window, the focus comes back to its button and the copy goes to that window’s clipboard', async () => {
    const frame = document.body.appendChild(document.createElement('iframe')), doc = frame.contentDocument!;
    const m = mount({ container: doc.body.appendChild(doc.createElement('div')) });
    m.f.state(state()); m.f.board(); m.f.infra({ infra: infra() });
    const user = userEvent.setup({ document: doc }), mine = vi.fn(async () => {});
    const main = userEvent.setup() && vi.spyOn(navigator.clipboard, 'writeText');
    Object.defineProperty(doc.defaultView!.navigator, 'clipboard', { configurable: true, value: { writeText: mine } });
    const open = btn('Copier le rapport', doc.body);
    await user.click(open);
    const box = doc.querySelector<HTMLElement>('[role=dialog]')!;
    expect(box.contains(doc.activeElement)).toBe(true);
    await user.click(btn('Copier', box));
    expect(mine).toHaveBeenCalledWith(box.querySelector('pre')!.textContent);
    expect(main).not.toHaveBeenCalled();
    (doc.activeElement as HTMLElement).blur();
    expect(fireEvent.keyDown(doc.body, { key: 'w', ctrlKey: true })).toBe(false);
    fireEvent.keyDown(doc.body, { key: 'Escape' });
    expect(doc.querySelector('[role=dialog]')).toBeNull();
    expect(doc.activeElement).toBe(open);
    expect(fireEvent.keyDown(doc.body, { key: 'w', ctrlKey: true })).toBe(true);
    cleanup(); frame.remove();
  });
  it('a refused clipboard says so', async () => {
    const m = calm(), { user, write } = clip();
    write.mockRejectedValue(new Error('denied'));
    await user.click(btn('Journal'));
    await act(async () => { m.f.log({ text: 'x' }); });
    await user.click(btn('Copier', dialog()));
    expect(within(dialog()).getByRole('alert')).toHaveTextContent('Le presse-papiers a refusé la copie.');
  });
  it('Escape closes it, gives the focus back, and nothing behind hears it; Tab stays inside', async () => {
    calm();
    const b = behind();
    await userEvent.click(btn('Journal'));
    for (let i = 0; i < 8; i++) { await userEvent.tab(); expect(dialog().contains(document.activeElement)).toBe(true); }
    for (let i = 0; i < 8; i++) { await userEvent.tab({ shift: true }); expect(dialog().contains(document.activeElement)).toBe(true); }
    b.heard.mockClear();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(btn('Journal')).toHaveFocus();
    expect(b.heard).not.toHaveBeenCalledWith('Escape');
    b.off();
  });
  it('a machine change closes it, and its late answer is dropped', async () => {
    const m = calm({ machines: [machine('local', 'Laptop'), machine('pc', 'PC du bureau')] });
    await userEvent.click(btn('Journal'));
    m.again({ machine: 'pc' });
    expect(screen.queryByRole('dialog')).toBeNull();
    await act(async () => { m.f.log({ text: 'de Laptop' }); });
    m.again({ machine: 'local' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it.each([['offline', 'Laptop est hors ligne.'], ['outdated', 'Le Ledge de Laptop est trop ancien']] as const)(
    'a machine whose log cannot be read (%s) opens it on Ledge’s own commands; the other tab says why', async (error, said) => {
      const m = mount({ machines: [machine('local', 'Laptop', error !== 'offline', error !== 'outdated')], output: [entry(1, 'local', 'rig up a')] });
      if (error === 'outdated') { m.f.state(state()); m.f.infra({ error }); }
      expect(btn('Copier le rapport')).toBeEnabled();
      await userEvent.click(btn('Journal'));
      expect(shownText()).toBe('14:02 · rig up a\n✓ fait\n');
      await userEvent.click(btn('OpenRig', within(dialog()).getByRole('group', { name: 'Que lire' })));
      await act(async () => { m.f.log({ error }); });
      expect(dialog()).toHaveTextContent(said);
    });
});

describe('rapport', () => {
  it('shows the text, then copies exactly it', async () => {
    calm({ machines: [{ ...machine('local', 'Laptop'), version: '0.83.1' }] });
    const { user, write } = clip();
    await user.click(btn('Copier le rapport'));
    expect(dialog()).toHaveAccessibleName('Copier le rapport');
    expect(shownText()).toContain('Ledge 0.83.1 · OpenRig 0.8.3 · Node 24.15\nMachine : ');
    expect(shownText()).not.toMatch(/Laptop|ledge-dev/);
    expect(dialog()).toHaveTextContent('Sans jeton, sans contenu de message, sans chemin personnel.');
    await user.click(btn('Copier', dialog()));
    expect(write).toHaveBeenCalledWith(shownText());
    expect(btn('Copié', dialog())).toBeInTheDocument();
  });
  it('a refused clipboard says so; Escape closes and gives the focus back; in English too', async () => {
    calm({ lang: 'en' });
    const { user, write } = clip();
    write.mockRejectedValue(new Error('denied'));
    await user.click(btn('Copy report'));
    expect(shownText()).toContain('Health: ');
    await user.click(btn('Copy', dialog()));
    expect(within(dialog()).getByRole('alert')).toHaveTextContent('The clipboard refused the copy.');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(btn('Copy report')).toHaveFocus();
  });
});

describe('machines', () => {
  it('one button per machine with what is known of it; a click shows that machine’s infrastructure, as the menu on top does', async () => {
    const ask = { id: 'a', machineId: 'local' } as unknown as HumanAsk;
    const m = calm({ asks: [ask, { ...ask, id: 'b' }] });
    expect(pill('Machines')).toHaveTextContent('1 sur 2 joignable');
    const rows = within(card('Machines')).getAllByRole('listitem');
    expect(rows.map(r => r.textContent)).toEqual(['Laptop · affichéeOpenRig 0.8.3 · 1 rig · 2 demandes', 'PC du bureauhors ligne']);
    await userEvent.click(btn(/^PC du bureau/, card('Machines')));
    const shown = { type: 'openrig', machine: 'pc', section: 'infrastructure' };
    expect(m.dispatch).toHaveBeenLastCalledWith(shown);
    m.dispatch.mockClear();
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Machine' }), 'pc');
    expect(m.dispatch).toHaveBeenLastCalledWith(shown);
    await userEvent.click(btn('Ajouter une machine…'));
    expect(m.dispatch).toHaveBeenLastCalledWith({ type: 'settings', section: 'machines' });
  });
});

describe('the read’s pace', () => {
  it('asks only while the tab is in front and the window is not hidden', () => {
    const m = mount({ visible: false });
    expect(m.f.asked()).toBe(0);
    m.again({ visible: true });
    expect(m.f.asked()).toBe(1);
    m.again({ visible: false }); m.again({ visible: true });
    expect(m.f.asked()).toBe(2);
    const hide = (v: string) => act(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, value: v }); document.dispatchEvent(new Event('visibilitychange')); });
    hide('hidden');
    expect(m.f.asked()).toBe(2);
    hide('visible');
    expect(m.f.asked()).toBe(3);
  });
  it('a tab in a detached window follows that window, not the main one', () => {
    const frame = document.body.appendChild(document.createElement('iframe')), doc = frame.contentDocument!;
    const set = (d: Document, v: string) => act(() => { Object.defineProperty(d, 'visibilityState', { configurable: true, value: v }); d.dispatchEvent(new Event('visibilitychange')); });
    set(document, 'hidden'); set(doc, 'visible');
    const m = mount({ container: doc.body.appendChild(doc.createElement('div')) });
    expect(m.f.asked()).toBe(1);
    set(doc, 'hidden'); set(document, 'visible');
    expect(m.f.asked()).toBe(1);
    set(doc, 'visible');
    expect(m.f.asked()).toBe(2);
    cleanup(); frame.remove();
  });
  it('reads again when an action ends, a restart leaving OpenRig in the same state', async () => {
    const m = calm();
    await userEvent.click(btn('Redémarrer…'));
    await userEvent.click(btn('Confirmer le redémarrage'));
    const before = m.f.asked();
    m.f.finished();
    expect(m.f.asked()).toBe(before + 1);
  });
  it('the menu and the screen together ask once for a change of state, and once for an action’s end', async () => {
    const m = withRail(); m.f.state(state()); m.f.board(); m.f.infra({ infra: infra() });
    let before = m.f.asked();
    m.f.emit({ type: 'openrig.state', machineId: 'local', state: STOPPED });
    expect(m.f.asked()).toBe(before + 1);
    await userEvent.click(within(screen.getByRole('complementary')).getByRole('button', { name: 'Démarrer le daemon' }));
    before = m.f.asked();
    m.f.finished();
    expect(m.f.asked()).toBe(before + 1);
  });
  it('a reading as old as the menu’s longest round is not called old; one the menu missed is', () => {
    const m = calm();
    const back = (after: number) => { m.again({ visible: false }); vi.setSystemTime(new Date(Date.parse(AT) + after)); m.again({ visible: true }); };
    back(longestGap(MENU_POLL_MS));
    expect(screen.queryByRole('status')).toBeNull();
    back(longestGap(MENU_POLL_MS) + SCREEN_POLL_MS + 1);
    expect(screen.getByRole('status')).toHaveTextContent('nouvelle lecture en cours');
  });
  it('a reading left from an earlier visit is dated and not green until the first answer', () => {
    const m = calm();
    m.again({ visible: false });
    vi.setSystemTime(new Date(Date.parse(AT) + 20_000));
    m.again({ visible: true });
    expect(pill('Supervision')).toHaveClass('ok');
    m.again({ visible: false });
    vi.setSystemTime(new Date(Date.parse(AT) + 10 * 60_000));
    m.again({ visible: true });
    expect(screen.getByRole('status')).toHaveTextContent(/^Dernière lecture à \d\d:\d\d ; nouvelle lecture en cours\.$/);
    expect(pill('Supervision')).toHaveClass('quiet');
    expect(pill('Santé')).toHaveTextContent('inconnue');
    m.f.infra({ infra: infra() });
    expect(screen.queryByRole('status')).toBeNull();
    expect(pill('Supervision')).toHaveClass('ok');
  });
});
