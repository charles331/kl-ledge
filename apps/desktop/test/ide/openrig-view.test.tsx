import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { DaemonClient, MachineState } from '@ledge/fleet';
import type { ClientMessage, OpenRigState, Rig, RigSeat, ServerMessage } from '@ledge/protocol';
import { LangProvider } from '../../src/i18n/lang';
import { OpenRigRail } from '../../src/ide/openrig/OpenRigRail';
import { OpenRigView } from '../../src/ide/openrig/OpenRigView';
import type { OpenRigSection } from '../../src/nav/state';

beforeEach(() => localStorage.clear());
afterEach(() => cleanup());

function fake() {
  const listeners = new Set<(m: ServerMessage) => void>(), sent: ClientMessage[] = [];
  const client = { send: (m: ClientMessage) => { sent.push(m); }, status: () => 'open', onStatus: () => () => {}, onMessage: (f: (m: ServerMessage) => void) => { listeners.add(f); return () => { listeners.delete(f); }; } } as unknown as DaemonClient;
  const emit = (m: ServerMessage) => act(() => listeners.forEach(f => f(m)));
  const status = (machineId: string) => [...sent].reverse().find(m => m.type === 'openrig.status' && m.machineId === machineId) as { requestId: string } | undefined;
  return {
    client, sent,
    state: (machineId: string, state: OpenRigState) => emit({ type: 'openrig.state', requestId: status(machineId)!.requestId, machineId, state }),
    error: (machineId: string, error: 'offline' | 'outdated') => emit({ type: 'openrig.state', requestId: status(machineId)!.requestId, machineId, error } as ServerMessage),
    /** What the fleet answers for a Ledge that cannot give the map: the teams then come from OpenRig's state. */
    outdated: () => emit({ type: 'openrig.mapState', requestId: ([...sent].reverse().find(m => m.type === 'openrig.map') as { requestId: string }).requestId, machineId: 'local', error: 'outdated' } as ServerMessage),
    permissions: (rig: string, seats: Record<string, string>) => emit({ type: 'openrig.permissionList', requestId: ([...sent].reverse().find(m => m.type === 'openrig.permissions' && m.rig === rig) as { requestId: string }).requestId, machineId: 'local', rig,
      seats: Object.entries(seats).map(([logicalId, policy]) => ({ logicalId, session: `${logicalId.replace('.', '-')}@${rig}`, source: 'member_policy', policySource: 'member_policy', policy, summary: policy })) } as unknown as ServerMessage),
    acts: () => sent.filter(m => m.type === 'openrig.act') as Array<{ action: { kind: string } }>
  };
}
const machine = (id: string, label: string) => ({ id, label, ready: true, status: 'open', recents: [], sessions: [], launcher: null }) as unknown as MachineState;
const seat = (logicalId: string, rig: string, o: Partial<RigSeat> = {}): RigSeat => ({ logicalId, session: `${logicalId.replace('.', '-')}@${rig}`, runtime: 'claude-code', model: null, sessionStatus: 'running', lifecycleState: 'running', activity: 'idle', stopped: false, work: 0, ...o });
const rig = (name: string, status: string, nodes: RigSeat[]): Rig => ({ id: name, name, status, lifecycleState: status, seats: nodes.length, running: status === 'running' ? nodes.length : 0, attention: 0, uptime: null, snapshot: null, nodes });
const state = (working = false, o: Partial<OpenRigState> = {}): OpenRigState => ({
  installed: true, version: '0.7.10', daemon: { state: 'running', port: 7433, startedAt: '2026-11-08T09:12:00.000Z' }, kernel: { state: 'ready' }, at: '2026-11-08T10:00:00.000Z',
  rigs: [
    rig('kernel', 'running', [seat('advisor.lead', 'kernel')]),
    rig('ledge-dev', 'running', [seat('dev.build', 'ledge-dev', working ? { activity: 'running' } : {}), seat('dev.review', 'ledge-dev')]),
    rig('synapse-review', 'stopped', [seat('r.s1', 'synapse-review', { stopped: true })])
  ], ...o
});

function mount(o: { section?: OpenRigSection; output?: number } = {}) {
  const f = fake(), dispatch = vi.fn(), onTab = vi.fn(), onLaunch = vi.fn();
  const output = Array.from({ length: o.output ?? 3 }, (_, i) => ({ seq: i, at: i, machine: 'local', commands: ['rig x'], ok: true, result: null }));
  const page = (section: OpenRigSection) => <LangProvider lang="fr"><OpenRigView projects={null} notify={() => {}} client={f.client} machines={[machine('local', 'locale'), machine('srv', 'legion')]} machine="local" section={section}
    sessions={[]} asks={[]} output={output} dispatch={dispatch} onTab={onTab} onLaunch={onLaunch} /></LangProvider>;
  const r = render(page(o.section ?? 'missions'));
  return { f, dispatch, onTab, onLaunch, show: (section: OpenRigSection) => r.rerender(page(section)) };
}

describe('the OpenRig page shell', () => {
  it('no menu of its own (#194: it is the sidebar\'s); the current section has a titled body', () => {
    const m = mount({ section: 'infrastructure' }); m.f.state('local', state());
    expect(screen.queryByRole('navigation')).toBeNull();
    expect(screen.queryByRole('button', { name: /Lancer un rig…/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /le daemon$/ })).toBeNull();
    expect(screen.getByRole('heading', { name: 'Infrastructure' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Infrastructure' })).toBeInTheDocument();
  });
  it('« Topologie » is the map, under its own title and nothing else’s; an older Ledge shows its teams there, without their tasks', () => {
    const m = mount({ section: 'topology' }); m.f.state('local', state()); m.f.outdated();
    expect(screen.getAllByRole('heading', { name: 'Topologie' })).toHaveLength(1);
    expect(screen.getByRole('region', { name: 'Topologie' })).toHaveTextContent('Le Ledge de locale est trop ancien');
    expect(screen.getByRole('button', { name: /^ledge-dev, 2 sièges/ })).toBeInTheDocument();
    expect(screen.queryByRole('article')).toBeNull();
  });
  it('a team’s question does not survive a visit to another section', async () => {
    const m = mount({ section: 'topology' }); m.f.state('local', state()); m.f.outdated();
    await userEvent.click(screen.getByRole('button', { name: /^ledge-dev, 2 sièges/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Arrêter…' }));
    expect(screen.getByRole('group', { name: /Arrêter le rig/ })).toBeInTheDocument();
    m.show('infrastructure'); m.show('topology');
    expect(screen.queryByRole('group', { name: /Arrêter le rig/ })).toBeNull();
    expect(m.f.acts()).toEqual([]);
  });
  it('a half switch: the kernel left running beside the coordinator is a team there, and can be stopped', async () => {
    const m = mount({ section: 'topology' });
    m.f.state('local', state(false, { receiver: 'coord-agent@ledge', rigs: [rig('ledge', 'running', [seat('coord.agent', 'ledge')]), rig('kernel', 'running', [seat('operator.agent', 'kernel')])] }));
    m.f.outdated();
    await userEvent.click(screen.getByRole('button', { name: /^kernel, 1 siège/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Arrêter…' }));
    await userEvent.click(screen.getByRole('button', { name: 'Confirmer l’arrêt' }));
    expect(m.f.acts().map(a => a.action.kind)).toEqual(['kernel.stop']);
  });
  it('another machine chosen there shows its own map, whatever section it was last left on', async () => {
    const m = mount({ section: 'topology' });
    await userEvent.selectOptions(screen.getByRole('combobox'), 'srv');
    expect(m.dispatch).toHaveBeenCalledWith({ type: 'openrig', machine: 'srv', section: 'topology' });
  });
  it('a team whose seats have not the same permissions says « Mixte »', async () => {
    const m = mount({ section: 'topology' }); m.f.state('local', state()); m.f.outdated();
    await userEvent.click(screen.getByRole('button', { name: /^ledge-dev, 2 sièges/ }));
    m.f.permissions('ledge-dev', { 'dev.build': 'builtin:yolo', 'dev.review': 'builtin:standard' });
    expect(within(screen.getByRole('complementary')).getByText('Mixte')).toBeInTheDocument();
  });
  it('« Lancer un rig… » of a machine without a team asks for the launch window', async () => {
    const m = mount({ section: 'topology' }); m.f.state('local', state(false, { rigs: [] })); m.f.outdated();
    await userEvent.click(screen.getByRole('button', { name: 'Lancer un rig…' }));
    expect(m.onLaunch).toHaveBeenCalledWith('local');
  });
  it('not installed shows the old page\'s text', () => {
    const m = mount(); m.f.state('local', { installed: false, daemon: { state: 'unknown' }, kernel: { state: 'absent' }, rigs: [], at: '2026-11-08T10:00:00.000Z' });
    expect(screen.getByText('OpenRig n’est pas installé')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Comment l’installer' })).toBeInTheDocument();
  });
  it('offline says so', () => {
    const m = mount(); m.f.error('local', 'offline');
    expect(screen.getByText('Cette machine est hors ligne.')).toBeInTheDocument();
  });
});

describe('the sidebar\'s OpenRig menu', () => {
  const rail = () => {
    const f = fake(), dispatch = vi.fn();
    render(<LangProvider lang="fr"><OpenRigRail client={f.client} machines={[machine('local', 'locale')]} machine="local" section={null}
      sessions={[]} asks={[]} dispatch={dispatch} onLaunch={vi.fn()} /></LangProvider>);
    return { f, dispatch };
  };
  it('lists four sections, then « Réglages OpenRig » at the bottom, just above « Lancer un rig… »', () => {
    const m = rail(); m.f.state('local', state());
    const names = within(screen.getByRole('navigation', { name: 'Sections d’OpenRig' })).getAllByRole('button').map(b => b.textContent!.replace(/\d+$/, ''));
    expect(names).toEqual(['Missions', 'Topologie', 'Spécifications', 'Infrastructure']);
    const settings = screen.getByRole('button', { name: 'Réglages OpenRig' });
    expect(screen.getByRole('navigation', { name: 'Sections d’OpenRig' }).compareDocumentPosition(settings) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(settings.nextElementSibling).toBe(screen.getByRole('button', { name: 'Lancer un rig…' }));
    // The free height goes above the settings entry, so the two sit together at the bottom (mockup `.rail .end`).
    const css = readFileSync(resolve(__dirname, '../../src/styles/ide-openrig.css'), 'utf8');
    const rule = (cls: string) => css.match(new RegExp(`\\.ide-orp-side \\.${cls} \\{[^}]*\\}`))![0];
    expect(rule('ide-orp-prefs')).toContain('margin-top: auto');
    expect(rule('ide-orp-launch')).not.toContain('margin-top');
  });
  it('no « Réglages OpenRig » when no machine has a daemon outside native Windows; the launch button stays at the bottom', () => {
    const win = (id: string) => ({ ...machine(id, id), daemon: { platform: 'win32' } }) as unknown as MachineState;
    const menu = (machines: MachineState[]) => render(<LangProvider lang="fr"><OpenRigRail client={fake().client} machines={machines} machine="local" section={null}
      sessions={[]} asks={[]} dispatch={vi.fn()} onLaunch={vi.fn()} /></LangProvider>);
    menu([win('local')]);
    expect(screen.queryByRole('button', { name: 'Réglages OpenRig' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Lancer un rig…' })).toBeInTheDocument();
    const css = readFileSync(resolve(__dirname, '../../src/styles/ide-openrig.css'), 'utf8');
    expect(css).toMatch(/\.ide-orp-side nav \+ \.ide-orp-launch \{[^}]*margin-top: auto/);
    cleanup();
    menu([win('local'), machine('srv', 'legion')]);
    expect(screen.getByRole('button', { name: 'Réglages OpenRig' })).toBeInTheDocument();
  });
  it('« Réglages OpenRig » opens Settings on OpenRig; a section opens the page on it', async () => {
    const m = rail(); m.f.state('local', state());
    await userEvent.click(screen.getByRole('button', { name: 'Réglages OpenRig' }));
    expect(m.dispatch).toHaveBeenCalledWith({ type: 'settings', section: 'openrig' });
    await userEvent.click(screen.getByRole('button', { name: 'Infrastructure' }));
    expect(m.dispatch).toHaveBeenCalledWith({ type: 'openrig', machine: 'local', section: 'infrastructure' });
  });
});
