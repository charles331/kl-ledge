import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { DaemonClient, MachineState } from '@ledge/fleet';
import type { ClientMessage, HumanAsk, OpenRigState, Rig, RigSeat, RigSeatPermission, ServerMessage, Session } from '@ledge/protocol';
import { LangProvider } from '../../src/i18n/lang';
import { OpenRigView } from '../../src/ide/openrig/OpenRigView';
import { loadDaemonPrefs } from '../../src/ide/openrig/prefs';
import { loadRigsMachine } from '../../src/workspace/prefs';
import type { OpenRigSection } from '../../src/nav/state';
import type { RigOutputEntry } from '../../src/openrig/rigOutput';
import { ROLES } from '../openrig-roles-fixture';

// The sections of the IDE's OpenRig page (lot 7d Task 5, docs/mockups/ledge-ide-rigs.html `orPageB`, rulings R12–R17).

beforeEach(() => localStorage.clear());
afterEach(() => cleanup());

function fake() {
  const listeners = new Set<(m: ServerMessage) => void>(), sent: ClientMessage[] = [];
  const client = { send: (m: ClientMessage) => { sent.push(m); }, status: () => 'open', onStatus: () => () => {}, onMessage: (f: (m: ServerMessage) => void) => { listeners.add(f); return () => { listeners.delete(f); }; } } as unknown as DaemonClient;
  const emit = (m: ServerMessage) => act(() => listeners.forEach(f => f(m)));
  const last = <T extends ClientMessage['type']>(type: T, ok: (m: Extract<ClientMessage, { type: T }>) => boolean = () => true) =>
    [...sent].reverse().find(m => m.type === type && ok(m as Extract<ClientMessage, { type: T }>)) as Extract<ClientMessage, { type: T }> | undefined;
  return {
    client, sent, emit,
    state: (machineId: string, state: OpenRigState) => emit({ type: 'openrig.state', requestId: last('openrig.status', m => m.machineId === machineId)!.requestId, machineId, state }),
    roles: () => emit({ type: 'openrig.roleList', requestId: last('openrig.roles')!.requestId, roles: ROLES } as ServerMessage),
    permissions: (rig: string, seats: RigSeatPermission[]) => emit({ type: 'openrig.permissionList', requestId: last('openrig.permissions', m => m.rig === rig)!.requestId, rig, seats } as ServerMessage),
    acts: () => sent.filter(m => m.type === 'openrig.act') as Array<{ action: { kind: string } }>,
    /** Ends the last action sent, ok or with an error. */
    done: (error?: string) => emit({ type: 'openrig.done', requestId: last('openrig.act')!.requestId, ok: error === undefined, commands: [], ...(error ? { error } : {}) } as ServerMessage)
  };
}
const machine = (id: string, label: string, ssh?: string) => ({ id, label, ...(ssh ? { ssh } : {}), ready: true, status: 'open', recents: [], sessions: [], launcher: null }) as unknown as MachineState;
const seat = (logicalId: string, rig: string, o: Partial<RigSeat> = {}): RigSeat => ({ logicalId, session: `${logicalId.replace('.', '-')}@${rig}`, runtime: 'claude-code', model: null, sessionStatus: 'running', lifecycleState: 'running', activity: 'idle', stopped: false, work: 0, ...o });
const rig = (name: string, status: string, nodes: RigSeat[], o: Partial<Rig> = {}): Rig => ({ id: name, name, status, lifecycleState: status, seats: nodes.length, running: status === 'running' ? nodes.length : 0, attention: 0, uptime: null, snapshot: null, nodes, ...o });
const STARTED = '2026-11-08T09:12:00.000Z';
const AT0 = '2026-11-08T09:00:00.000Z';
const state = (o: Partial<OpenRigState> = {}): OpenRigState => ({
  installed: true, version: '0.7.10', daemon: { state: 'running', startedAt: STARTED, port: 7433, pid: 4242 }, kernel: { state: 'ready' }, at: '2026-11-08T10:00:00.000Z',
  rigs: [
    rig('kernel', 'running', [seat('advisor.lead', 'kernel'), seat('operator.agent', 'kernel')]),
    rig('ledge-dev', 'running', [seat('dev.build', 'ledge-dev'), seat('dev.build-2', 'ledge-dev'), seat('dev.review', 'ledge-dev', { runtime: 'codex' })], { snapshot: '2 h' }),
    rig('synapse-review', 'stopped', [seat('r.s1', 'synapse-review', { stopped: true })])
  ], ...o
});
const waitingSession = { id: 'bix', name: 'Bix', tool: 'claude', state: 'waiting_permission', machineId: 'local', rig: { seat: 'dev-build@ledge-dev' } } as unknown as Session;
const entry = (seq: number, machineId: string, cmd: string): RigOutputEntry => ({ seq, at: Date.UTC(2026, 10, 8, 9, seq), machine: machineId, commands: [cmd], ok: true, result: null });

const MACHINES = [machine('local', 'locale'), machine('srv', 'legion', 'legion'), machine('old', 'vieux', 'old')];

function mount(o: { section?: OpenRigSection; machine?: string; sessions?: Session[]; output?: RigOutputEntry[]; role?: string; asks?: HumanAsk[]; machines?: MachineState[] } = {}) {
  const f = fake(), dispatch = vi.fn(), onTab = vi.fn(), onLaunch = vi.fn(), notify = vi.fn();
  const output = o.output ?? [entry(1, 'local', 'rig ps'), entry(2, 'srv', 'rig up remote'), entry(3, 'local', 'rig down synapse-review --snapshot')];
  const props = { client: f.client, machines: o.machines ?? MACHINES, machine: o.machine ?? 'local', section: o.section ?? 'missions', role: o.role, seat: undefined,
    projects: null, sessions: o.sessions ?? [], asks: o.asks ?? [] as HumanAsk[], output, dispatch, onTab, onLaunch, notify } as const;
  const r = render(<LangProvider lang="fr"><OpenRigView {...props} /></LangProvider>);
  const rerender = (section: OpenRigSection) => r.rerender(<LangProvider lang="fr"><OpenRigView {...props} section={section} /></LangProvider>);
  return { f, dispatch, onTab, onLaunch, rerender };
}
const body = (name: string) => screen.getByRole('region', { name });

describe('Missions on a daemon without the board (R12: the tiles)', () => {
  it('shows the four tiles with the mockup’s words', () => {
    const m = mount(); m.f.state('local', state());
    const b = body('Missions');
    const since = new Date(STARTED).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
    const tile = (name: RegExp) => within(b).getByRole('button', { name });
    expect(tile(/^Daemon/)).toHaveTextContent(`Daemonen marche0.7.10 · depuis ${since}`);
    expect(tile(/^Kernel/)).toHaveTextContent('Kernel2 sièges');
    expect(tile(/^Kernel/)).toHaveTextContent('advisor, operator');
    expect(tile(/^Rigs/)).toHaveTextContent('Rigs1 sur 2en marche sur locale');
    expect(tile(/^Sièges/)).toHaveTextContent('Sièges5 actifspersonne n’attend');
    expect(tile(/^Sièges/)).not.toHaveClass('warn');
  });
  it('the Kernel tile opens the kernel’s Rig tab; the daemon’s tile opens Infrastructure, the rigs’ Rigs', async () => {
    const m = mount(); m.f.state('local', state());
    const b = body('Missions');
    await userEvent.click(within(b).getByRole('button', { name: /^Kernel/ }));
    expect(m.onTab).toHaveBeenCalledWith({ kind: 'rig', ref: 'local:kernel' });
    await userEvent.click(within(b).getByRole('button', { name: /^Daemon/ }));
    expect(m.dispatch).toHaveBeenCalledWith({ type: 'openrig', machine: 'local', section: 'infrastructure' });
    await userEvent.click(within(b).getByRole('button', { name: /^Rigs/ }));
    expect(m.dispatch).toHaveBeenCalledWith({ type: 'openrig', machine: 'local', section: 'rigs' });
  });
  it('a seat waiting for a permission is counted in amber and listed under « T’attendent »; a click opens its session', async () => {
    const m = mount({ sessions: [waitingSession] }); m.f.state('local', state());
    const b = body('Missions');
    const tile = within(b).getByRole('button', { name: /^Sièges/ });
    expect(tile).toHaveTextContent('1 t’attend');
    expect(tile).toHaveClass('warn');
    const waiting = within(b).getByRole('group', { name: 'T’attendent' });
    const row = within(waiting).getByRole('button', { name: /Bix/ });
    expect(row).toHaveTextContent('ledge-dev · build');
    expect(row).toHaveTextContent('permission');
    await userEvent.click(row);
    expect(m.dispatch).toHaveBeenCalledWith({ type: 'open', id: 'bix' });
  });
  it('nobody waiting: no « T’attendent »', () => {
    const m = mount(); m.f.state('local', state());
    expect(screen.queryByRole('group', { name: 'T’attendent' })).toBeNull();
  });
  it('« Dernières commandes » shows this machine’s last commands; « Tout voir » opens Infrastructure', async () => {
    const m = mount(); m.f.state('local', state());
    const recent = within(body('Missions')).getByRole('group', { name: 'Dernières commandes' });
    expect(recent).toHaveTextContent('rig ps');
    expect(recent).toHaveTextContent('rig down synapse-review --snapshot');
    expect(recent).not.toHaveTextContent('rig up remote');
    await userEvent.click(within(recent).getByRole('button', { name: 'Tout voir' }));
    expect(m.dispatch).toHaveBeenCalledWith({ type: 'openrig', machine: 'local', section: 'infrastructure' });
  });
});

describe('Rigs (R13)', () => {
  const card = (name: string) => screen.getByRole('article', { name });
  it('one card per rig, the kernel first and marked « système », then the dashed launch card', async () => {
    const m = mount({ section: 'rigs' }); m.f.state('local', state());
    const cards = within(body('Rigs')).getAllByRole('article');
    expect(cards.map(c => c.getAttribute('aria-label'))).toEqual(['kernel', 'ledge-dev', 'synapse-review']);
    expect(card('kernel')).toHaveTextContent('système');
    expect(card('kernel')).toHaveTextContent('Le rig d’OpenRig lui-même');
    expect(card('ledge-dev')).not.toHaveTextContent('système');
    await userEvent.click(within(body('Rigs')).getByRole('button', { name: /Lancer un rig…\s*Depuis une spec, un rig vide ou avec l’operator/ }));
    expect(m.onLaunch).toHaveBeenCalledWith('local');
  });
  it('a card shows its roles as chips with their number, its seats and its snapshot', () => {
    const m = mount({ section: 'rigs' }); m.f.state('local', state());
    const chips = within(card('ledge-dev')).getAllByTestId('role-chip').map(c => c.textContent);
    expect(chips).toEqual(['build ×2', 'review']);
    expect(card('ledge-dev')).toHaveTextContent('3 sièges');
    expect(card('ledge-dev')).toHaveTextContent('snapshot 2 h');
    expect(card('ledge-dev')).toHaveTextContent('en marche');
    expect(card('synapse-review')).toHaveTextContent('arrêté');
  });
  it('« Ouvrir la vue Rig → » and the name open the rig’s tab', async () => {
    const m = mount({ section: 'rigs' }); m.f.state('local', state());
    await userEvent.click(within(card('ledge-dev')).getByRole('button', { name: 'Ouvrir la vue Rig →' }));
    expect(m.onTab).toHaveBeenLastCalledWith({ kind: 'rig', ref: 'local:ledge-dev' });
    await userEvent.click(within(card('synapse-review')).getByRole('button', { name: 'synapse-review' }));
    expect(m.onTab).toHaveBeenLastCalledWith({ kind: 'rig', ref: 'local:synapse-review' });
  });
  it('the permission shows once `openrig.permissions` answered, « Mixte » when the seats differ; it is asked once per rig', () => {
    const m = mount({ section: 'rigs' }); m.f.state('local', state());
    expect(card('ledge-dev')).not.toHaveTextContent('Mixte');
    m.f.permissions('ledge-dev', [
      { logicalId: 'dev.build', session: 'dev-build@ledge-dev', policy: 'builtin:auto', policySource: 'member_policy' },
      { logicalId: 'dev.review', session: 'dev-review@ledge-dev', policy: 'builtin:yolo', policySource: 'member_policy' }
    ]);
    expect(card('ledge-dev')).toHaveTextContent('3 sièges · Mixte · snapshot 2 h');
    m.f.permissions('synapse-review', [{ logicalId: 'r.s1', session: 'r-s1@synapse-review', policy: 'builtin:open', policySource: 'member_policy' }]);
    expect(card('synapse-review')).toHaveTextContent('Ouvert');
    // The next poll does not ask again.
    m.f.state('local', state());
    expect(m.f.sent.filter(x => x.type === 'openrig.permissions').map(x => (x as { rig: string }).rig).sort()).toEqual(['ledge-dev', 'synapse-review']);
  });
  it('« Arrêter » on a card asks under its header, then sends rig.stop with the snapshot (preferences)', async () => {
    const m = mount({ section: 'rigs' }); m.f.state('local', state());
    await userEvent.click(within(card('ledge-dev')).getByRole('button', { name: 'Arrêter ledge-dev' }));
    expect(m.f.acts()).toEqual([]);
    const conf = within(card('ledge-dev')).getByRole('group', { name: /ledge-dev/ });
    await userEvent.click(within(conf).getByRole('button', { name: 'Confirmer l’arrêt' }));
    expect(m.f.acts().map(a => a.action)).toEqual([{ kind: 'rig.stop', rig: 'ledge-dev', snapshot: true }]);
  });
  it('« Démarrer » on a stopped rig sends rig.start at once', async () => {
    const m = mount({ section: 'rigs' }); m.f.state('local', state());
    await userEvent.click(within(card('synapse-review')).getByRole('button', { name: 'Démarrer synapse-review' }));
    expect(m.f.acts().map(a => a.action)).toEqual([{ kind: 'rig.start', rig: 'synapse-review' }]);
  });
});

describe('Coordination (#163, docs/mockups/ledge-openrig-gate-board-flow.html §11)', () => {
  const switchCard = () => screen.getByRole('region', { name: 'Coordination' });
  const ended = (m: ReturnType<typeof mount>, o: { ok: boolean; error?: string; output?: string; check?: { ok: boolean; failed?: string; step?: number } }) =>
    m.f.emit({ type: 'openrig.done', requestId: [...m.f.sent].reverse().find(x => x.type === 'openrig.act')!.requestId, commands: [], ...o } as ServerMessage);
  const coordinated = (o: Partial<OpenRigState> = {}) => state({
    version: '0.8.1', receiver: 'coord-agent@ledge', kernel: { state: 'stopped' }, coordinator: { state: 'ready', runtime: 'claude-code', model: 'claude-opus-5-5' },
    rigs: [rig('ledge', 'running', [seat('coord.agent', 'ledge')]), rig('kernel', 'stopped', []), rig('ledge-dev', 'running', [seat('dev.build', 'ledge-dev')])], ...o
  });
  const confirmIn = (el: HTMLElement) => within(el).getByRole('group');
  /** A Ledge daemon that can switch: it reports the coordinator (`absent` here), as every daemon from #163 does while OpenRig runs. */
  const switchable = (o: Partial<OpenRigState> = {}) => state({ version: '0.8.1', coordinator: { state: 'absent' }, ...o });

  it('an older Ledge daemon (no coordinator in its state): the kernel slot is exactly as before, no offer, no link', () => {
    const m = mount({ section: 'rigs' }); m.f.state('local', state({ version: '0.8.1' }));
    expect(screen.queryByRole('region', { name: 'Coordination' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Remplacer par un coordinateur…' })).toBeNull();
    expect(within(body('Rigs')).getAllByRole('article').map(c => c.getAttribute('aria-label'))).toEqual(['kernel', 'ledge-dev', 'synapse-review']);
  });
  it('« Plus tard » leaves a quiet « Remplacer par un coordinateur… » that brings the card back', async () => {
    const m = mount({ section: 'rigs' }); m.f.state('local', switchable());
    await userEvent.click(within(switchCard()).getByRole('button', { name: 'Plus tard' }));
    expect(screen.queryByRole('region', { name: 'Coordination' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Remplacer par un coordinateur…' }));
    expect(loadDaemonPrefs('local').coordinatorLater).toBe(false);
    expect(switchCard()).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remplacer par un coordinateur…' })).toBeNull();
  });
  it('a switch that fails after the receiver was set: one card, the coordinator’s, with the failed step and one « Revenir au kernel »', async () => {
    const m = mount({ section: 'rigs' }); m.f.state('local', switchable());
    await userEvent.click(within(switchCard()).getByRole('button', { name: 'Remplacer le kernel' }));
    await userEvent.click(within(confirmIn(switchCard())).getByRole('button', { name: 'Remplacer le kernel' }));
    ended(m, { ok: false, error: 'round_trip', output: 'coord-agent@ledge did not take the row', check: { ok: false, failed: 'round_trip', step: 4 } });
    m.f.state('local', coordinated());
    expect(screen.queryByRole('region', { name: 'Coordination' })).toBeNull();
    const c = screen.getByRole('article', { name: 'Coordination' });
    expect(within(c).getByRole('alert')).toHaveTextContent('4 · Vérifier');
    expect(within(c).getByRole('alert')).toHaveTextContent('coord-agent@ledge did not take the row');
    expect(screen.getAllByRole('button', { name: 'Revenir au kernel' })).toHaveLength(1);
    await userEvent.click(within(c).getByRole('button', { name: 'Revenir au kernel' }));
    expect(screen.getAllByRole('group')).toHaveLength(1);
    await userEvent.click(within(confirmIn(c)).getByRole('button', { name: 'Revenir au kernel' }));
    expect(m.f.acts().map(a => a.action).at(-1)).toEqual({ kind: 'coordinator.disable' });
  });

  it('Rigs shows the switch card while the kernel runs, with the mockup’s words, and sends coordinator.enable after confirm', async () => {
    const m = mount({ section: 'rigs' }); m.f.state('local', switchable());
    const c = switchCard();
    expect(c).toHaveTextContent('Le kernel tourne (2 sièges). Tu peux le remplacer par un coordinateur : un seul agent, Ledge, que tu règles et vois ici.');
    for (const step of ['1 · Créer le coordinateur', '2 · Le déclarer receveur', '3 · Arrêter le kernel', '4 · Vérifier']) expect(within(c).getByRole('cell', { name: step })).toBeInTheDocument();
    expect(within(c).getByRole('columnheader', { name: 'Étape' })).toBeInTheDocument();
    expect(within(c).getByRole('columnheader', { name: 'Ce que Ledge fait' })).toBeInTheDocument();
    expect(within(c).getByRole('combobox', { name: 'Runtime' })).toHaveValue('claude-code');
    expect(within(c).getByRole('textbox', { name: 'Modèle' })).toHaveValue('claude-opus-5-5');
    expect(within(c).getByRole('textbox', { name: 'Dossier' })).toHaveValue('');
    expect(c).toHaveTextContent('Les sièges du kernel s’arrêtent.');
    // The count of Max's open rows comes from the kernel's queue.
    const q = [...m.f.sent].reverse().find(x => x.type === 'openrig.queue') as { requestId: string; rig: string };
    expect(q.rig).toBe('kernel');
    const row = (id: string, to: string) => ({ id, state: 'pending', from: 'ledge@external', to, createdAt: AT0, updatedAt: AT0, at: AT0 });
    m.f.emit({ type: 'openrig.queueState', requestId: q.requestId, machineId: 'local', rig: 'kernel', truncated: false,
      rows: [row('qitem-20261221000000-aaaaaaa1', 'operator-agent@kernel'), row('qitem-20261221000000-aaaaaaa2', 'operator-agent@kernel'), row('qitem-20261221000000-aaaaaaa3', 'advisor-lead@kernel')] } as ServerMessage);
    expect(c).toHaveTextContent('2 lignes ouvertes de Max seront confiées au coordinateur');
    await userEvent.click(within(c).getByRole('button', { name: 'Remplacer le kernel' }));
    expect(m.f.acts()).toEqual([]);
    const conf = confirmIn(c);
    expect(conf).toHaveTextContent('advisor.lead');
    expect(conf).toHaveTextContent('operator.agent');
    await userEvent.click(within(conf).getByRole('button', { name: 'Remplacer le kernel' }));
    expect(m.f.acts().map(a => a.action)).toEqual([{ kind: 'coordinator.enable', runtime: 'claude-code', model: 'claude-opus-5-5' }]);
  });
  it('Codex and a folder go with the switch; « Plus tard » hides the card for this machine', async () => {
    const m = mount({ section: 'rigs' }); m.f.state('local', switchable());
    await userEvent.selectOptions(within(switchCard()).getByRole('combobox', { name: 'Runtime' }), 'codex');
    expect(within(switchCard()).getByRole('textbox', { name: 'Modèle' })).toHaveValue('');
    await userEvent.type(within(switchCard()).getByRole('textbox', { name: 'Dossier' }), '/home/u/Workspace');
    await userEvent.click(within(switchCard()).getByRole('button', { name: 'Remplacer le kernel' }));
    await userEvent.click(within(confirmIn(switchCard())).getByRole('button', { name: 'Remplacer le kernel' }));
    expect(m.f.acts().map(a => a.action)).toEqual([{ kind: 'coordinator.enable', runtime: 'codex', cwd: '/home/u/Workspace' }]);
    ended(m, { ok: true, check: { ok: true } });
    await userEvent.click(within(switchCard()).getByRole('button', { name: 'Plus tard' }));
    expect(screen.queryByRole('region', { name: 'Coordination' })).toBeNull();
    expect(loadDaemonPrefs('local').coordinatorLater).toBe(true);
    expect(loadDaemonPrefs('srv').coordinatorLater).toBe(false);
  });
  it('while switching each step says so; a failed check turns its step red with the output, and offers « Revenir au kernel »', async () => {
    const m = mount({ section: 'rigs' }); m.f.state('local', switchable());
    await userEvent.click(within(switchCard()).getByRole('button', { name: 'Remplacer le kernel' }));
    await userEvent.click(within(confirmIn(switchCard())).getByRole('button', { name: 'Remplacer le kernel' }));
    const c = switchCard();
    expect(within(c).getAllByText('en cours…')).toHaveLength(4);
    expect(within(c).queryByRole('button', { name: 'Remplacer le kernel' })).toBeNull();
    ended(m, { ok: false, error: 'Unknown seat', output: 'rig: config set refused', check: { ok: false, failed: 'receiver', step: 1 } });
    const steps = within(c).getAllByRole('row').slice(1);
    expect(steps.map(r => r.querySelector('[data-state]')?.getAttribute('data-state'))).toEqual(['done', 'failed', 'skipped', 'skipped']);
    expect(steps[1]).toHaveClass('failed');
    expect(c).toHaveTextContent('rig: config set refused');
    await userEvent.click(within(c).getByRole('button', { name: 'Revenir au kernel' }));
    await userEvent.click(within(confirmIn(c)).getByRole('button', { name: 'Revenir au kernel' }));
    expect(m.f.acts().map(a => a.action).at(-1)).toEqual({ kind: 'coordinator.disable' });
  });
  it('OpenRig too old: the card says the switch needs 0.8.1 and hides the button', async () => {
    const m = mount({ section: 'rigs' }); m.f.state('local', switchable({ version: '0.7.10' }));
    await userEvent.click(within(switchCard()).getByRole('button', { name: 'Remplacer le kernel' }));
    await userEvent.click(within(confirmIn(switchCard())).getByRole('button', { name: 'Remplacer le kernel' }));
    ended(m, { ok: false, error: 'openrig_too_old' });
    expect(switchCard()).toHaveTextContent('Le remplacement demande OpenRig 0.8.1 ou plus récent.');
    expect(within(switchCard()).queryByRole('button', { name: 'Remplacer le kernel' })).toBeNull();
  });
  it('shows « Coordination » with one seat and coordinator.* buttons once the receiver is set; the kernel is no longer a card', async () => {
    const m = mount({ section: 'rigs' }); m.f.state('local', coordinated());
    const cards = within(body('Rigs')).getAllByRole('article');
    expect(cards.map(c => c.getAttribute('aria-label'))).toEqual(['Coordination', 'ledge-dev']);
    const c = screen.getByRole('article', { name: 'Coordination' });
    expect(c).toHaveTextContent('Ledge');
    expect(c).toHaveTextContent('coord-agent@ledge');
    expect(c).toHaveTextContent('1 siège');
    expect(screen.queryByRole('region', { name: 'Coordination' })).toBeNull();
    await userEvent.click(within(c).getByRole('button', { name: 'Arrêter la coordination' }));
    await userEvent.click(within(confirmIn(c)).getByRole('button', { name: 'Confirmer l’arrêt' }));
    expect(m.f.acts().map(a => a.action)).toEqual([{ kind: 'coordinator.stop' }]);
  });
  it('a half switch read from the state (no action in memory): the kernel keeps its card, the coordinator\'s says « Bascule incomplète » with « Revenir au kernel »', async () => {
    const half = coordinated({ kernel: { state: 'ready' }, rigs: [rig('ledge', 'running', [seat('coord.agent', 'ledge')]), rig('kernel', 'running', [seat('operator.agent', 'kernel')]), rig('ledge-dev', 'running', [])] });
    const m = mount({ section: 'rigs' }); m.f.state('local', half);
    expect(within(body('Rigs')).getAllByRole('article').map(c => c.getAttribute('aria-label'))).toEqual(['Coordination', 'kernel', 'ledge-dev']);
    const c = screen.getByRole('article', { name: 'Coordination' });
    expect(within(c).getByRole('status')).toHaveTextContent('Bascule incomplète : le kernel tourne encore alors que le coordinateur reçoit les demandes.');
    expect(screen.queryByRole('region', { name: 'Coordination' })).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Revenir au kernel' })).toHaveLength(1);
    await userEvent.click(within(c).getByRole('button', { name: 'Revenir au kernel' }));
    await userEvent.click(within(confirmIn(c)).getByRole('button', { name: 'Revenir au kernel' }));
    expect(m.f.acts().map(a => a.action)).toEqual([{ kind: 'coordinator.disable' }]);
    // The kernel's own card can stop it.
    await userEvent.click(within(screen.getByRole('article', { name: 'kernel' })).getByRole('button', { name: 'Arrêter le kernel' }));
    expect(confirmIn(screen.getByRole('article', { name: 'kernel' }))).toBeInTheDocument();
    // Once the kernel is down the warning goes.
    m.f.state('local', coordinated());
    expect(within(screen.getByRole('article', { name: 'Coordination' })).queryByRole('status')).toBeNull();
  });
  it('the confirm of « Revenir au kernel » says the coordinator\'s open rows go back to Max', async () => {
    mount({ section: 'rigs' }).f.state('local', coordinated());
    const c = screen.getByRole('article', { name: 'Coordination' });
    await userEvent.click(within(c).getByRole('button', { name: 'Revenir au kernel' }));
    expect(confirmIn(c)).toHaveTextContent('Ses lignes ouvertes reviennent à Max.');
  });
  it('« Revenir au kernel » sends coordinator.disable after confirm', async () => {
    const m = mount({ section: 'rigs' }); m.f.state('local', coordinated());
    const c = screen.getByRole('article', { name: 'Coordination' });
    await userEvent.click(within(c).getByRole('button', { name: 'Revenir au kernel' }));
    expect(m.f.acts()).toEqual([]);
    await userEvent.click(within(confirmIn(c)).getByRole('button', { name: 'Revenir au kernel' }));
    expect(m.f.acts().map(a => a.action)).toEqual([{ kind: 'coordinator.disable' }]);
  });
  it('a stopped coordinator offers « Démarrer », sent at once', async () => {
    const m = mount({ section: 'rigs' }); m.f.state('local', coordinated({ coordinator: { state: 'stopped' }, rigs: [rig('ledge', 'stopped', [seat('coord.agent', 'ledge', { stopped: true })])] }));
    await userEvent.click(within(screen.getByRole('article', { name: 'Coordination' })).getByRole('button', { name: 'Démarrer la coordination' }));
    expect(m.f.acts().map(a => a.action)).toEqual([{ kind: 'coordinator.start' }]);
  });
});

// The daemon's buttons and their confirmation are the sidebar's since #194 (rigs-view.test.tsx); the window keeps the rigs' own.
describe('the Rigs section’s confirmation', () => {
  const card = (name: string) => screen.getByRole('article', { name });
  it('a confirmation opened in Rigs does not survive a switch to Infrastructure and back', async () => {
    const m = mount({ section: 'rigs' }); m.f.state('local', state());
    await userEvent.click(within(card('ledge-dev')).getByRole('button', { name: 'Arrêter ledge-dev' }));
    expect(within(card('ledge-dev')).getByRole('group')).toBeInTheDocument();
    m.rerender('infrastructure');
    m.rerender('rigs');
    expect(screen.queryByRole('group')).toBeNull();
  });
});

describe('Infrastructure’s machines (R15, #164)', () => {
  const row = (label: string) => screen.getByRole('listitem', { name: label });
  it('#194: each machine counts its requests waiting for the person; none, nothing', () => {
    const asked = (id: string, machineId: string) => ({ id, machineId } as unknown as HumanAsk);
    mount({ section: 'infrastructure', asks: [asked('a1', 'local'), asked('a2', 'srv'), asked('a3', 'srv')] });
    expect(row('locale')).toHaveTextContent('1 demande');
    expect(row('legion')).toHaveTextContent('2 demandes');
    expect(row('vieux')).not.toHaveTextContent('demande');
  });
  it('one row per machine: its OpenRig’s version and its rigs', () => {
    const m = mount({ section: 'infrastructure' }); m.f.state('local', state()); m.f.state('srv', state({ version: '0.7.9' }));
    expect(row('locale')).toHaveTextContent('OpenRig 0.7.10 · 1 rig');
    expect(row('legion')).toHaveTextContent('OpenRig 0.7.9 · 1 rig');
  });
  it('a machine without OpenRig says « non installé », a stopped daemon « arrêté »', () => {
    const m = mount({ section: 'infrastructure' }); m.f.state('local', state({ daemon: { state: 'stopped' }, rigs: [] }));
    m.f.state('srv', { installed: false, daemon: { state: 'unknown' }, kernel: { state: 'absent' }, rigs: [], at: '2026-11-08T10:00:00.000Z' });
    expect(row('locale')).toHaveTextContent('arrêté');
    expect(row('legion')).toHaveTextContent('non installé');
  });
  it('the displayed machine says « affichée »; another one becomes the shown machine and opens its infrastructure', async () => {
    const m = mount({ section: 'infrastructure' }); m.f.state('local', state());
    expect(row('locale')).toHaveTextContent('affichée');
    expect(row('legion')).not.toHaveTextContent('affichée');
    await userEvent.click(within(row('legion')).getByRole('button'));
    expect(loadRigsMachine()).toBe('srv');
    expect(m.dispatch).toHaveBeenCalledWith({ type: 'openrig', machine: 'srv', section: 'infrastructure' });
  });
});

describe('Spécifications (#164)', () => {
  const withSpecs = [{ ...machine('local', 'locale'), daemon: { openrigSpecs: true, openrigRig: true } } as unknown as MachineState];
  const TEAM = { id: 'aaaaaaaaaaaaaaaa', name: 'ledge-dev', group: 'user', path: '/home/u/.openrig/specs/ledge-dev/rig.yaml', mtime: 1 };
  const reply = (m: ReturnType<typeof mount>, ask: 'openrig.specList' | 'openrig.specDuplicate', o: object) =>
    m.f.emit({ requestId: (m.f.sent.filter(x => x.type === ask).at(-1) as { requestId: string }).requestId, machineId: 'local', ...o } as ServerMessage);
  const listed = (m: ReturnType<typeof mount>, ...more: object[]) => reply(m, 'openrig.specList', { type: 'openrig.specListed', list: { specs: [TEAM, ...more], library: 'ok', searchRepos: true } });

  it('shows the specs, with « + Nouvelle » and « Dupliquer… », and draws its own header', () => {
    const m = mount({ section: 'specs', machines: withSpecs }); m.f.state('local', state()); m.f.roles(); listed(m);
    const b = body('Spécifications');
    expect(within(b).getByRole('navigation', { name: 'Specs' })).toHaveTextContent('ledge-dev');
    expect(within(b).getByRole('button', { name: '+ Nouvelle' })).toBeInTheDocument();
    expect(within(b).getByRole('button', { name: 'Dupliquer…' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Spécifications', level: 3 })).toBeNull();
    expect(m.f.sent.filter(x => x.type === 'openrig.roles')).toHaveLength(1);
  });
  it('a copy made from there is listed again, and opened', async () => {
    const m = mount({ section: 'specs', machines: withSpecs }); m.f.state('local', state()); m.f.roles(); listed(m);
    await userEvent.click(screen.getByRole('button', { name: 'Dupliquer…' }));
    const dialog = screen.getByRole('dialog');
    const field = within(dialog).getByRole('textbox');
    await userEvent.clear(field); await userEvent.type(field, 'copie');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Dupliquer' }));
    const lists = m.f.sent.filter(x => x.type === 'openrig.specList').length;
    reply(m, 'openrig.specDuplicate', { type: 'openrig.specDuplicated', ok: true, specId: 'bbbbbbbbbbbbbbbb', path: '/home/u/.openrig/specs/copie/rig.yaml' });
    await act(async () => {});
    expect(m.f.sent.filter(x => x.type === 'openrig.specList')).toHaveLength(lists + 1);
    listed(m, { ...TEAM, id: 'bbbbbbbbbbbbbbbb', name: 'copie', path: '/home/u/.openrig/specs/copie/rig.yaml' });
    expect(screen.getByRole('button', { name: /^copie/, current: true })).toBeInTheDocument();
  });
  it('the page’s `role` opens that role, then is forgotten, on this machine', () => {
    const m = mount({ section: 'specs', machine: 'srv', role: 'b2' }); m.f.state('srv', state()); m.f.roles();
    reply(m, 'openrig.specList', { type: 'openrig.specListed', machineId: 'srv', list: { specs: [TEAM], library: 'ok', searchRepos: true } });
    expect(m.f.sent.some(x => x.type === 'openrig.role' && x.roleId === 'b2' && x.machineId === 'srv')).toBe(true);
    expect(m.dispatch).toHaveBeenCalledWith({ type: 'openrig', machine: 'srv', section: 'specs', role: null });
  });
  it('a machine whose Ledge does not know the specs keeps its roles, under what to update', async () => {
    const m = mount({ section: 'specs', machine: 'srv' }); m.f.state('srv', state()); m.f.roles();
    reply(m, 'openrig.specList', { type: 'openrig.specListed', machineId: 'srv', error: 'outdated' });
    const roles = within(body('Spécifications')).getByRole('listbox', { name: 'Rôles de la machine' });
    expect(body('Spécifications')).toHaveTextContent('pour montrer les specs. Mets-le à jour pour les voir.');
    await userEvent.click(within(roles).getByRole('option', { name: /ledge-lead/ }));
    expect(m.f.sent.some(x => x.type === 'openrig.role' && x.roleId === 'u2')).toBe(true);
    expect(m.dispatch).not.toHaveBeenCalled();
  });
});

describe('a machine removed while its tab is open', () => {
  it('says « Machine inconnue » instead of loading forever', () => {
    mount({ machine: 'gone' });
    expect(screen.getByText(/Machine inconnue/)).toBeInTheDocument();
    expect(screen.queryByText('Lecture d’OpenRig…')).toBeNull();
  });
  it('Infrastructure says so and still shows the machines', () => {
    mount({ machine: 'gone', section: 'infrastructure' });
    expect(screen.getByRole('listitem', { name: 'legion' })).toBeInTheDocument();
    expect(within(body('Infrastructure')).getByText(/Machine inconnue/)).toBeInTheDocument();
  });
});
