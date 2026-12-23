import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { DaemonClient, DaemonStatus, MachineState } from '@ledge/fleet';
import type { OpenRigView } from '@ledge/fleet/openrig';
import { fakeSession } from '@ledge/fleet/test/mockDaemon';
import type { ClientMessage, OpenRigAction, OpenRigState, Rig, RigSeat, RoleSummary, ServerMessage, SpecDetail, SpecEntry, SpecList } from '@ledge/protocol';
import { LangProvider } from '../../src/i18n/lang';
import { countsFor, freeName, leavesFirst, nameProblem } from '../../src/ide/openrig/specs/acting';
import { useSpecActions } from '../../src/ide/openrig/specs/actions';
import type { Gap } from '../../src/ide/openrig/specs/model';
import { saveEditor } from '../../src/ide/openIn';

// The windows of OpenRig › Spécifications (#164), against docs/mockups/ledge-openrig-screens-complete.html (`#spec-aligner`, `-dupliquer`,
// `-nouvelle`, `-lancer`, `-retirer`), in French.

type Win = { __ledgeOpenInEditor?: (a: { editor: string; path: string; ssh?: string }) => { kind: string } };
beforeEach(() => { localStorage.clear(); saveEditor('cursor'); });
afterEach(() => { cleanup(); delete (window as unknown as Win).__ledgeOpenInEditor; });
const settle = () => act(async () => { await new Promise(r => setTimeout(r)); });

const hex = (n: number) => n.toString(16).padStart(16, '0');
const spec = (n: number, name: string, group: SpecEntry['group'], o: Partial<SpecEntry> = {}): SpecEntry => ({ id: hex(n), name, group, path: `/home/me/.openrig/specs/${name}/rig.yaml`, mtime: 1000, ...o });
const REPO = spec(1, 'ledge-dev', 'repo', { path: '/home/me/ledge/openrig/rig.yaml', project: 'Ledge' });
const BUGFIX = spec(3, 'bugfix', 'user'), REVIEW = spec(6, 'code-review', 'builtin', { path: '/opt/openrig/specs/code-review/rig.yaml' }), STARTER = spec(8, 'starter', 'builtin', { path: '/opt/openrig/specs/starter/rig.yaml' });
const LEDGE = spec(5, 'ledge', 'ledge'), AGENT = spec(7, 'reviewer', 'agent');
const MOVED = spec(9, 'renamed', 'user', { path: '/home/me/.openrig/specs/old-folder/rig.yaml' });
const LIST: SpecList = { specs: [REPO, BUGFIX, MOVED, REVIEW, STARTER, LEDGE, AGENT], library: 'ok', searchRepos: true };
const m = (id: string, o: object = {}) => ({ id, runtime: 'claude-code', model: 'claude-opus-5-5', agent: 'x', ...o });
const detail = (entry: SpecEntry, o: Partial<SpecDetail> = {}): SpecDetail => ({ entry, yaml: '', folders: ['/home/me/ledge'],
  pods: [{ id: 'pilot', members: [m('lead')] }, { id: 'dev', members: [m('back')] }, { id: 'review', members: [m('codex', { runtime: 'codex' })] }], ...o });
const seat = (logicalId: string, rig = 'ledge-dev', o: Partial<RigSeat> = {}): RigSeat => ({ logicalId, session: `${logicalId.replace('.', '-')}@${rig}`, runtime: 'claude-code', model: null, sessionStatus: 'running', lifecycleState: 'running', activity: 'idle', stopped: false, work: 0, ...o });
const rig = (name = 'ledge-dev', nodes = [seat('pilot.lead'), seat('dev.back'), seat('review.codex')], o: Partial<Rig> = {}): Rig => ({ id: name, name, status: 'running', lifecycleState: 'running', seats: nodes.length, running: nodes.length, attention: 0, uptime: null, snapshot: null, nodes, specPath: REPO.path, ...o });
const COORD = rig('ledge', [seat('coord.agent', 'ledge')], { specPath: undefined });
const state = (rigs: Rig[] = [rig()], o: Partial<OpenRigState> = {}): OpenRigState => ({ installed: true, daemon: { state: 'running' }, kernel: { state: 'absent' }, rigs, at: '', ...o });
const MODEL: Gap = { kind: 'model', member: 'dev.back', seat: 'dev.back', spec: 'claude-opus-5-5', running: 'claude-sonnet-5-5' };
const ACCESS: Gap = { kind: 'access', member: 'review.codex', seat: 'review.codex', spec: 'locked', running: 'standard' };
const EXTRA: Gap = { kind: 'extra', seat: 'dev.back-2' };
const TWO = rig('ledge-dev', [seat('pilot.lead'), seat('dev.back'), seat('dev.back-2'), seat('review.codex')]);

interface Opts { state?: OpenRigState | null; entry?: SpecEntry; detail?: SpecDetail | null; role?: RoleSummary; gaps?: Gap[]; checked?: 'ready' | 'refused' | 'unknown'; daemon?: object; machine?: string }
function mount(o: Opts = {}) {
  const listeners = new Set<(m: ServerMessage) => void>(), statuses = new Set<(s: DaemonStatus) => void>(), sent: ClientMessage[] = [];
  let status: DaemonStatus = 'open';
  const client = {
    send: (x: ClientMessage) => { sent.push(x); }, status: () => status, onStatus: (f: (s: DaemonStatus) => void) => { statuses.add(f); return () => { statuses.delete(f); }; },
    onMessage: (f: (x: ServerMessage) => void) => { listeners.add(f); return () => { listeners.delete(f); }; }
  } as unknown as DaemonClient;
  const of = (type: string) => sent.filter(x => x.type === type) as unknown as Array<Record<string, unknown> & { requestId: string }>;
  const say = async (ask: string, type: string, body: object) => { act(() => [...listeners].forEach(f => f({ type, requestId: of(ask).at(-1)!.requestId, machineId: 'local', ...body } as unknown as ServerMessage))); await settle(); };
  const acts: OpenRigAction[] = [], ends: Array<{ ok: boolean; error?: string }> = [];
  const spies = { notify: vi.fn(), onTab: vi.fn(), onSession: vi.fn(), onChanged: vi.fn() };
  const doing = vi.fn((a: OpenRigAction) => { acts.push(a); return Promise.resolve({ type: 'openrig.done', requestId: '', commands: [], ...(ends.shift() ?? { ok: true }) }); });
  const sessions = [['Dev back', 'dev-back'], ['Relecteur', 'review-codex'], ['Lead', 'pilot-lead']].map(([name, s]) => fakeSession(s!, { name: name!, machineId: 'local', rig: { seat: `${s}@ledge-dev`, name: 'ledge-dev' } }));
  sessions.push(fakeSession('coord', { name: 'Ledge', machineId: 'local', rig: { seat: 'coord-agent@ledge', name: 'ledge' } }));
  function Host(p: Opts) {
    const machines = [{ id: 'local', label: 'Laptop', ready: true, daemon: p.daemon ?? { openrigSpecs: true, openrigRig: true } }, { id: 'pc', label: 'PC', ready: true, daemon: { openrigSpecs: true } }] as unknown as MachineState[];
    const view = { state: p.state === undefined ? state() : p.state, pending: null, last: null, act: doing, refresh: vi.fn() } as unknown as OpenRigView;
    const { slots, dialog } = useSpecActions({ client, machines, machine: p.machine ?? 'local', view, sessions, projects: null, ...spies });
    const entry = p.entry ?? REPO, d = p.detail === undefined ? detail(entry) : p.detail;
    return <>{slots.list}{slots.head?.(entry, d, p.checked ?? 'unknown', p.role)}{d && slots.align?.(d, p.gaps ?? [], p.checked ?? 'unknown')}{dialog}</>;
  }
  const tree = (p: Opts) => <LangProvider lang="fr"><Host {...p} /></LangProvider>;
  const r = render(tree(o));
  return { of, acts, ends, doing, ...spies, again: (over: Opts) => { r.rerender(tree({ ...o, ...over })); },
    list: () => say('openrig.specList', 'openrig.specListed', { list: LIST }), copied: (b: object) => say('openrig.specDuplicate', 'openrig.specDuplicated', b), roleCopied: (b: object) => say('openrig.role.duplicate', 'openrig.roleDuplicated', b), removed: (b: object) => say('openrig.specRemove', 'openrig.specRemoved', b),
    launched: (b: object) => say('openrig.launch', 'openrig.launched', { plan: false, commands: [], ...b }), detailed: (b: object) => say('openrig.specDetail', 'openrig.specDetailed', b),
    reseated: (b: object) => say('openrig.seats', 'openrig.reseated', { commands: [], added: [], removed: [], ...b }), goal: (b: object) => say('openrig.goal.send', 'openrig.goal.sent', { goalId: 'g', ...b }),
    drop: async () => { act(() => { status = 'unreachable'; [...statuses].forEach(f => f('unreachable')); }); await settle(); } };
}
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const press = async (name: string | RegExp) => { fireEvent.click(button(name)); await settle(); };
const dlg = () => screen.getByRole('dialog');
const box = (name: RegExp) => within(dlg()).getByRole('checkbox', { name });
const type = (label: string, value: string) => fireEvent.change(within(dlg()).getByLabelText(label), { target: { value } });
const buttons = () => screen.getAllByRole('button').map(b => b.textContent);

describe('the counts of an alignment', () => {
  const three = rig('x', [seat('dev.back-3'), seat('dev.back'), seat('dev.back-2')]);
  const counts = (r: Rig, leaving: string[], joining: string[], opened = r) => countsFor(r, opened, leaving, joining);
  it('nothing when a role it touches is no longer as the window showed it', () => {
    const one = rig('x', [seat('dev.back'), seat('pilot.lead')]), two = rig('x', [seat('dev.back'), seat('dev.back-2'), seat('pilot.lead')]);
    expect(counts(one, [], ['dev.back-2'])).toEqual({ 'dev.back': 2 });
    expect(counts(two, [], ['dev.back-2'], one)).toBeNull();
    expect(counts(rig('x', [seat('dev.back'), seat('pilot.lead'), seat('pilot.lead-2')]), [], ['dev.back-2'], one)).toEqual({ 'dev.back': 2 });
  });
  it('removes exactly the seats chosen, or says it cannot', () => {
    expect(counts(three, ['dev.back-3'], [])).toEqual({ 'dev.back': 2 });
    expect(counts(three, ['dev.back-2'], [])).toBeNull();
    expect(counts(three, ['dev.back-2', 'dev.back-3'], [])).toEqual({ 'dev.back': 1 });
    expect(counts(rig('x', [seat('dev.back')], { seats: 2 }), ['dev.back'], [])).toBeNull();
    expect(counts(three, [], ['ops.night'])).toBeNull();
    expect([leavesFirst(three, 'dev.back-2', []), leavesFirst(three, 'dev.back-2', ['dev.back-3']), leavesFirst(three, 'dev.back-3', [])]).toEqual(['dev.back-3', null, null]);
    expect(freeName('a', ['a', 'a-2'])).toBe('a-3');
    expect(['ledge', 'Kernel', 'nul', 'com1.old', 'console', 'a'].map(n => nameProblem(n, ['a']))).toEqual(['reserved', 'reserved', 'reserved', 'reserved', null, 'taken']);
    // The folders the daemon never enters: a copy there is always refused.
    expect(['node_modules', 'dist', 'build', '.worktrees', '.git', '.turbo', '.next', 'builder'].map(n => nameProblem(n, []))).toEqual(['reserved', 'reserved', 'reserved', 'name', 'name', 'name', 'name', null]);
  });
});

describe('the buttons', () => {
  it('a repository’s spec, a delivered one, the owner’s, the coordinator’s, an agent’s', () => {
    const x = mount();
    expect(buttons()).toEqual(['+ Nouvelle', 'Dupliquer…', 'Ouvrir dans Cursor', 'Lancer…']);
    x.again({ entry: REVIEW });
    expect(buttons()).toEqual(['+ Nouvelle', 'Dupliquer…', 'Lancer…']);
    x.again({ entry: BUGFIX });
    expect(buttons()).toEqual(['+ Nouvelle', 'Dupliquer…', 'Ouvrir dans Cursor', 'Lancer…', '⋯']);
    x.again({ entry: LEDGE });
    expect(buttons()).toEqual(['+ Nouvelle', 'Dupliquer…']);
    x.again({ entry: AGENT });
    expect(buttons()).toEqual(['+ Nouvelle']);
    x.again({ entry: { ...BUGFIX, unreadable: { message: 'x' } } });
    expect(buttons()).toEqual(['+ Nouvelle', 'Ouvrir dans Cursor']);
  });
  it('« Lancer… » is off when OpenRig refuses the spec or is stopped, « + Nouvelle » leaves when it is stopped', () => {
    const x = mount({ checked: 'refused' });
    expect(button('Lancer…')).toBeDisabled();
    x.again({ checked: 'ready' });
    expect(button('Lancer…')).toBeEnabled();
    x.again({ state: state([], { daemon: { state: 'stopped' } }) });
    expect(button('Lancer…')).toBeDisabled();
    expect(screen.queryByRole('button', { name: '+ Nouvelle' })).toBeNull();
  });
  it('an older Ledge is offered nothing', () => {
    mount({ daemon: {}, gaps: [MODEL] });
    expect(screen.queryAllByRole('button')).toEqual([]);
  });
  it('a Windows machine is offered nothing, whatever its Ledge says it has', () => {
    mount({ daemon: { openrigSpecs: true, openrigRig: true, platform: 'win32' }, gaps: [MODEL] });
    expect(screen.queryAllByRole('button')).toEqual([]);
  });
  it('« Ouvrir dans … » opens the spec’s folder, and only where the editor can go', async () => {
    const open = vi.fn(() => ({ kind: 'missing' }));
    (window as unknown as Win).__ledgeOpenInEditor = open;
    const x = mount();
    await press('Ouvrir dans Cursor');
    expect(open).toHaveBeenCalledWith({ editor: 'cursor', path: '/home/me/ledge/openrig' });
    expect(x.notify).toHaveBeenCalledWith('Cursor n’est pas installé sur ce PC : choisissez un autre éditeur.', true);
    x.again({ machine: 'pc' });
    expect(screen.queryByRole('button', { name: /Ouvrir dans/ })).toBeNull();
    act(() => saveEditor('zed'));
    x.again({});
    expect(screen.queryByRole('button', { name: /Ouvrir dans/ })).toBeNull();
  });
});

describe('aligner', () => {
  it('one box per gap, a model ticked, and what each does', async () => {
    const x = mount({ gaps: [MODEL, ACCESS] });
    await press('Aligner…');
    expect(dlg()).toHaveAccessibleName('Aligner ledge-dev sur sa spec');
    expect(box(/^Dev back repasse sur opus-5-5/)).toBeChecked();
    expect(box(/^Relecteur repasse en accès Verrouillé/)).not.toBeChecked();
    expect(dlg()).toHaveTextContent('Il tourne en Standard. À sa prochaine reprise.');
    expect(dlg()).toHaveTextContent('Pour garder ce qui tourne, modifie plutôt la spec.');
    fireEvent.click(box(/^Relecteur/));
    await press('Aligner 2 écarts');
    expect(x.acts).toEqual([{ kind: 'seat.set', seat: 'dev-back@ledge-dev', model: 'claude-opus-5-5' }, { kind: 'rig.policy', rig: 'ledge-dev', policy: 'locked', seats: ['review-codex@ledge-dev'] }]);
    expect(x.of('openrig.seats')).toEqual([]);
    expect(x.onChanged).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('OpenRig’s default access is set by the seat’s own mode', async () => {
    const x = mount({ gaps: [{ ...ACCESS, spec: 'none', running: 'yolo' }] });
    await press('Aligner…');
    fireEvent.click(box(/^Relecteur reprend l’accès par défaut/));
    await press('Aligner 1 écart');
    expect(x.acts).toEqual([{ kind: 'seat.set', seat: 'review-codex@ledge-dev', permissions: 'floor' }]);
  });
  it('a seat too many is never ticked in advance; its tasks go to the coordinator when it lives', async () => {
    const x = mount({ gaps: [EXTRA], state: state([TWO, COORD]) });
    await press('Aligner…');
    expect(box(/^dev.back-2 quitte l’équipe/)).not.toBeChecked();
    expect(button('Aligner')).toBeDisabled();
    fireEvent.click(box(/^dev.back-2/));
    expect(within(dlg()).queryByRole('combobox')).toBeNull();
    expect(dlg()).toHaveTextContent('Leurs tâches ouvertes passent au coordinateur.');
    await press('Aligner 1 écart');
    expect(x.of('openrig.seats')[0]).toMatchObject({ rig: 'ledge-dev', seats: { 'dev.back': 1 }, fallback: 'coord-agent@ledge' });
    await x.reseated({ ok: true, removed: ['dev.back-2'], rerouted: [{ to: 'coord-agent@ledge', qitems: ['a', 'b'] }] });
    expect(dlg()).toHaveTextContent('L’équipe est alignée. 2 tâches sont passées à Ledge.');
  });
  it('without a coordinator, the receiving seat is asked for: a running one that stays', async () => {
    const x = mount({ gaps: [EXTRA], state: state([TWO, rig('other', [seat('a.b', 'other'), seat('a.c', 'other', { sessionStatus: 'exited' })])]) });
    await press('Aligner…');
    fireEvent.click(box(/^dev.back-2/));
    const pick = within(dlg()).getByRole('combobox', { name: 'Qui reprend leurs tâches ouvertes ?' });
    expect(within(pick).getAllByRole('option').map(o => o.textContent)).toEqual(['Choisir un siège…', 'Lead', 'Dev back', 'Relecteur', 'a-b@other']);
    expect(button('Aligner 1 écart')).toBeDisabled();
    fireEvent.change(pick, { target: { value: 'pilot-lead@ledge-dev' } });
    await press('Aligner 1 écart');
    expect(x.of('openrig.seats')[0]).toMatchObject({ fallback: 'pilot-lead@ledge-dev' });
    await x.reseated({ ok: false, error: 'openrig_too_old' });
    expect(within(dlg()).getByRole('alert')).toHaveTextContent('Cet OpenRig ne sait pas faire passer les tâches d’un siège à un autre');
  });
  it('OpenRig removes a role’s last seat first: an earlier one waits for it', async () => {
    mount({ gaps: [EXTRA, { kind: 'extra', seat: 'dev.back-3' }], state: state([rig('ledge-dev', [...TWO.nodes, seat('dev.back-3')]), COORD]) });
    await press('Aligner…');
    expect(box(/^dev.back-2/)).toBeDisabled();
    expect(dlg()).toHaveTextContent('OpenRig retire d’abord le dernier siège d’un rôle : ici dev.back-3.');
    fireEvent.click(box(/^dev.back-3/));
    fireEvent.click(box(/^dev.back-2/));
    expect(button('Aligner 2 écarts')).toBeEnabled();
    fireEvent.click(box(/^dev.back-3/));
    expect(box(/^dev.back-2/)).not.toBeChecked();
  });
  it('a missing seat is copied from one of its role, and cannot be when there is none', async () => {
    const x = mount({ gaps: [{ kind: 'missing', member: 'dev.back-2' }, { kind: 'missing', member: 'ops.night' }] });
    await press('Aligner…');
    expect(box(/^night rejoint l’équipe/)).toBeDisabled();
    fireEvent.click(box(/^back-2 rejoint l’équipe/));
    await press('Aligner 1 écart');
    expect(x.of('openrig.seats')[0]).toMatchObject({ seats: { 'dev.back': 2 } });
    expect(x.of('openrig.seats')[0]).not.toHaveProperty('fallback');
    await x.reseated({ ok: true });
    expect(within(dlg()).getByRole('alert')).toHaveTextContent('OpenRig n’a ajouté aucun siège.');
  });
  it('a team whose file is not known: that file is confirmed first', async () => {
    const x = mount({ gaps: [MODEL], state: state([rig('ledge-dev', undefined, { specPath: undefined })]) });
    await press('Aligner…');
    expect(dlg()).toHaveTextContent('Ledge ne sait pas de quel fichier vient l’équipe ledge-dev.');
    expect(button('Aligner 1 écart')).toBeDisabled();
    fireEvent.click(box(/^C’est bien ce fichier : ~\/ledge\/openrig\/rig.yaml/));
    await press('Aligner 1 écart');
    expect(x.acts).toHaveLength(1);
  });
  it('a step that fails stops the rest, says why and what was done', async () => {
    const x = mount({ gaps: [MODEL, ACCESS] });
    x.ends.push({ ok: true }, { ok: false, error: 'busy' });
    await press('Aligner…');
    fireEvent.click(box(/^Relecteur/));
    await press('Aligner 2 écarts');
    expect(within(dlg()).getByRole('alert')).toHaveTextContent('1 écart a été aligné avant l’arrêt. Une autre action OpenRig est en cours sur cette machine.');
    expect(box(/^Dev back/)).toBeDisabled();
    await press('Aligner 1 écart');
    expect(x.acts.map(a => a.kind)).toEqual(['seat.set', 'rig.policy', 'rig.policy']);
  });
  it('a team that changed since the window opened loses no other seat', async () => {
    const x = mount({ gaps: [EXTRA], state: state([TWO, COORD]) });
    await press('Aligner…');
    fireEvent.click(box(/^dev.back-2/));
    x.again({ gaps: [EXTRA], state: state([rig('ledge-dev', [...TWO.nodes, seat('dev.back-3')]), COORD]) });
    await press(/^Aligner 1/);
    expect(x.of('openrig.seats')).toEqual([]);
    expect(within(dlg()).getByRole('alert')).toHaveTextContent('L’équipe a changé entre-temps.');
  });
  it('says to the machine which seats it showed leaving and coming: any other change is refused, and the differences read again', async () => {
    for (const error of ['changed', 'remove_unconfirmed']) {
      const x = mount({ gaps: [BACK2], state: state([rig()]) });
      await press('Aligner…');
      fireEvent.click(box(/^back-2 rejoint/));
      await press('Aligner 1 écart');
      expect(x.of('openrig.seats')[0]).toMatchObject({ seats: { 'dev.back': 2 }, noRemove: true, remove: [], add: ['dev.back-2'] });
      await x.reseated({ ok: false, error });
      expect(within(dlg()).getByRole('alert')).toHaveTextContent(/^L’équipe a changé entre-temps\. Ferme cette fenêtre et regarde à nouveau ses écarts\.$/);
      expect(x.onChanged).toHaveBeenCalledOnce();
      expect(button('Aligner 1 écart')).toBeDisabled();
      cleanup();
    }
    const x = mount({ gaps: [EXTRA], state: state([TWO, COORD]) });
    await press('Aligner…');
    fireEvent.click(box(/^dev.back-2/));
    await press(/^Aligner 1/);
    expect(x.of('openrig.seats')[0]).toMatchObject({ seats: { 'dev.back': 1 }, remove: ['dev.back-2'], add: [] });
    expect(x.of('openrig.seats')[0]).not.toHaveProperty('noRemove');
  });
  const LEAD2: Gap = { kind: 'missing', member: 'pilot.lead-2' }, BACK2: Gap = { kind: 'missing', member: 'dev.back-2' };
  it('a seat is never added twice: after a failure that may have come half way, the window sends nothing more', async () => {
    for (const end of ['edge add failed', null]) {
      const x = mount({ gaps: [BACK2, LEAD2] });
      await press('Aligner…');
      fireEvent.click(box(/^back-2 rejoint/));
      fireEvent.click(box(/^lead-2 rejoint/));
      await press('Aligner 2 écarts');
      // The first seat came, the second did not.
      if (end) await x.reseated({ ok: false, commands: ['rig add id dev back-2.json'], added: ['dev.back-2', 'pilot.lead-2'], error: end }); else await x.drop();
      expect(within(dlg()).getByRole('alert')).toHaveTextContent('Une partie est peut-être faite : ferme cette fenêtre et regarde à nouveau les écarts.');
      expect(x.onChanged).toHaveBeenCalledOnce();
      expect(button('Aligner 2 écarts')).toBeDisabled();
      x.again({ gaps: [BACK2, LEAD2], state: state([TWO]) });
      expect(button('Aligner 2 écarts')).toBeDisabled();
      fireEvent.keyDown(window, { key: 'Enter', ctrlKey: true });
      await settle();
      expect(x.of('openrig.seats')).toHaveLength(1);
      cleanup();
    }
  });
  it('a refusal before anything started can be tried again; a seat someone else added meanwhile is not added again', async () => {
    const x = mount({ gaps: [BACK2] });
    await press('Aligner…');
    fireEvent.click(box(/^back-2 rejoint/));
    await press('Aligner 1 écart');
    await x.reseated({ ok: false, error: 'busy' });
    expect(button('Aligner 1 écart')).toBeEnabled();
    x.again({ gaps: [BACK2], state: state([TWO]) });
    await press('Aligner 1 écart');
    expect(x.of('openrig.seats')).toHaveLength(1);
    expect(within(dlg()).getByRole('alert')).toHaveTextContent('L’équipe a changé entre-temps.');
  });
  it('done while the tab was away: said in a word', async () => {
    const x = mount({ gaps: [BACK2] });
    await press('Aligner…');
    fireEvent.click(box(/^back-2 rejoint/));
    await press('Aligner 1 écart');
    x.again({ machine: 'pc' });
    await x.reseated({ ok: true, added: ['dev.back-2'] });
    expect(x.notify).toHaveBeenCalledWith('L’équipe est alignée.');
  });
  it('seats that were not read, or gaps that only wait for a resume: no « Aligner… »', () => {
    const x = mount({ gaps: [MODEL], state: state([rig('ledge-dev', [], { seats: 3, running: 3 })]) });
    expect(screen.queryByRole('button', { name: 'Aligner…' })).toBeNull();
    x.again({ gaps: [{ ...MODEL, pending: true }] });
    expect(screen.queryByRole('button', { name: 'Aligner…' })).toBeNull();
  });
});

describe('dupliquer', () => {
  it('a free name, what is copied, and the copy shown', async () => {
    const x = mount({ entry: REVIEW });
    await press('Dupliquer…');
    await x.list();
    expect(dlg()).toHaveAccessibleName('Dupliquer code-review');
    expect(within(dlg()).getByLabelText('Nom')).toHaveValue('code-review-2');
    expect(dlg()).toHaveTextContent('NomLa copie va dans ~/.openrig/specs/code-review-2.');
    expect(dlg()).toHaveTextContent('Copie rig.yaml, les rôles et leurs fichiers. La spec d’origine ne change pas.');
    type('Nom', 'bugfix');
    expect(dlg()).toHaveTextContent('Ce nom est déjà pris.');
    expect(button('Dupliquer')).toBeDisabled();
    type('Nom', 'ledge');
    expect(dlg()).toHaveTextContent('Ce nom est réservé');
    // A spec's folder may bear another name than the spec.
    type('Nom', 'old-folder');
    expect(dlg()).toHaveTextContent('Ce nom est déjà pris.');
    type('Nom', 'code-review-ledge');
    await press('Dupliquer');
    expect(x.of('openrig.specDuplicate')[0]).toMatchObject({ id: REVIEW.id, name: 'code-review-ledge', machineId: 'local' });
    await x.copied({ ok: true, specId: hex(99), path: '/home/me/.openrig/specs/code-review-ledge' });
    expect(x.onChanged).toHaveBeenCalledWith(hex(99));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('says what the copy still depends on, and opens it in the editor', async () => {
    const open = vi.fn(() => ({ kind: 'opened' }));
    (window as unknown as Win).__ledgeOpenInEditor = open;
    const x = mount({ entry: REVIEW });
    await press('Dupliquer…');
    await press('Dupliquer et ouvrir dans Cursor');
    await x.copied({ ok: true, specId: hex(99), path: '/home/me/.openrig/specs/code-review-2', depends: ['/opt/openrig/agents/qa'] });
    expect(open).toHaveBeenCalledWith({ editor: 'cursor', path: '/home/me/.openrig/specs/code-review-2' });
    expect(dlg()).toHaveTextContent('Elle dépend encore de ces chemins, hors de son dossier :');
    expect(dlg()).toHaveTextContent('/opt/openrig/agents/qa');
  });
  it('done while the tab was away: said, with its place', async () => {
    const x = mount({ entry: REVIEW });
    await press('Dupliquer…');
    await press('Dupliquer');
    x.again({ machine: 'pc' });
    await x.copied({ ok: true, specId: hex(99), path: '/home/me/.openrig/specs/code-review-2' });
    expect(x.notify).toHaveBeenCalledWith('La copie est dans ~/.openrig/specs/code-review-2.');
  });
  it('a refusal in words, a lost answer never as a failure', async () => {
    const x = mount({ entry: REVIEW });
    await press('Dupliquer…');
    await press('Dupliquer');
    await x.copied({ ok: false, error: 'link' });
    expect(within(dlg()).getByRole('alert')).toHaveTextContent('Son dossier contient un lien ou un fichier spécial');
    await press('Dupliquer');
    await x.copied({ ok: false, error: 'some_new_code' });
    expect(within(dlg()).getByRole('alert')).not.toHaveTextContent('some_new_code');
    await press('Dupliquer');
    await x.drop();
    expect(within(dlg()).getByRole('alert')).toHaveTextContent('la copie est peut-être faite');
    expect(x.onChanged).toHaveBeenCalledOnce();
  });
});

describe('dupliquer un agent', () => {
  const ROLE: RoleSummary = { id: 'lib-reviewer', name: 'reviewer', source: 'builtin', path: '/opt/openrig/agents/reviewer/agent.yaml', importOnly: false, seats: 0, running: 0, skills: [], startupFiles: [], seatRefs: [] };
  const ONLY_HERE = { ...AGENT, id: 'role:lib-reviewer' };
  it('its role is copied by the role’s id, never by the line’s', async () => {
    const x = mount({ entry: ONLY_HERE, role: ROLE, detail: null });
    expect(buttons()).toEqual(['+ Nouvelle', 'Dupliquer…']);
    await press('Dupliquer…');
    await x.list();
    expect(within(dlg()).getByLabelText('Nom')).toHaveValue('reviewer-2');
    expect(dlg()).toHaveTextContent('Copie le rôle et ses fichiers. Le rôle d’origine ne change pas.');
    await press('Dupliquer');
    expect(x.of('openrig.role.duplicate')[0]).toMatchObject({ roleId: 'lib-reviewer', name: 'reviewer-2' });
    expect(x.of('openrig.specDuplicate')).toEqual([]);
    await x.roleCopied({ ok: false, error: 'source_missing' });
    expect(within(dlg()).getByRole('alert')).toHaveTextContent('Le fichier de ce rôle est introuvable.');
    await press('Dupliquer');
    await x.roleCopied({ ok: true, roleId: 'lib-2', path: '/home/me/.openrig/specs/reviewer-2' });
    expect(x.onChanged).toHaveBeenCalledWith(undefined);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('a dropped connection ends it, and a broken role is not offered', async () => {
    const x = mount({ entry: ONLY_HERE, role: ROLE, detail: null });
    await press('Dupliquer…');
    await press('Dupliquer');
    await x.drop();
    expect(within(dlg()).getByRole('alert')).toHaveTextContent('la copie est peut-être faite');
    cleanup();
    mount({ entry: ONLY_HERE, role: { ...ROLE, error: 'missing' }, detail: null });
    expect(buttons()).toEqual(['+ Nouvelle']);
  });
});

describe('nouvelle', () => {
  it('copies the spec chosen, or OpenRig’s small team', async () => {
    const x = mount();
    await press('+ Nouvelle');
    await x.list();
    expect(within(dlg()).getAllByRole('radio')).toHaveLength(2);
    expect(within(within(dlg()).getByLabelText('Spec à copier')).getAllByRole('option').map(o => o.textContent)).toEqual(['ledge-dev', 'bugfix', 'renamed', 'code-review', 'starter']);
    expect(button('Créer')).toBeDisabled();
    type('Nom', 'relecture-mr');
    fireEvent.change(within(dlg()).getByLabelText('Spec à copier'), { target: { value: REVIEW.id } });
    fireEvent.click(within(dlg()).getByRole('radio', { name: /^Partir d’une petite équipe/ }));
    await x.detailed({ detail: detail(STARTER, { pods: [{ id: 'dev', members: [m('build'), m('review')] }] }) });
    expect(dlg()).toHaveTextContent('La spec starter d’OpenRig, à compléter : build, review.');
    fireEvent.click(within(dlg()).getByRole('radio', { name: /^Partir d’une spec/ }));
    await press('Créer');
    expect(x.of('openrig.specDuplicate')[0]).toMatchObject({ id: REVIEW.id, name: 'relecture-mr' });
    await x.copied({ ok: true, specId: hex(9) });
    expect(x.onChanged).toHaveBeenCalledWith(hex(9));
  });
  it('« Décrire l’équipe à Ledge » only when the coordinator receives; its thread opens', async () => {
    const x = mount({ state: state([rig(), COORD], { receiver: 'coord-agent@ledge', coordinator: { state: 'ready' } }) });
    await press('+ Nouvelle');
    await x.list();
    fireEvent.click(within(dlg()).getByRole('radio', { name: /^Décrire l’équipe à Ledge/ }));
    expect(within(dlg()).queryByLabelText('Nom')).toBeNull();
    type('Ce que tu veux', 'deux relecteurs');
    await press('Envoyer à Ledge');
    expect(x.of('openrig.goal.send')[0]).toMatchObject({ text: 'deux relecteurs' });
    await x.goal({ ok: true });
    expect(x.onSession).toHaveBeenCalledWith('coord');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('lancer', () => {
  it('a free name: that very file is launched, with the date it was shown with', async () => {
    const x = mount({ state: state([]) });
    await press('Lancer…');
    expect(dlg()).toHaveAccessibleName('Lancer ledge-dev');
    expect(within(dlg()).getByLabelText('Nom')).toHaveValue('ledge-dev');
    expect(within(dlg()).getByLabelText('Dossier')).toHaveValue('/home/me/ledge');
    expect(dlg()).toHaveTextContent('3 sièges : 2 Claude Code, 1 Codex.');
    expect(dlg()).toHaveTextContent('rig up openrig/rig.yaml --cwd /home/me/ledge');
    await press('Lancer 3 sièges');
    expect(x.of('openrig.launch')[0]!.launch).toEqual({ spec: 'ledge-dev', name: 'ledge-dev', cwd: '/home/me/ledge', specId: REPO.id, mtime: 1000 });
    await x.launched({ ok: true });
    expect(x.onTab).toHaveBeenCalledWith({ kind: 'rig', ref: 'local:ledge-dev' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('Ledge’s own name and the kernel’s are reserved', async () => {
    const x = mount({ state: state([]) });
    await press('Lancer…');
    for (const name of ['ledge', 'kernel']) {
      type('Nom', name);
      expect(within(dlg()).getByRole('alert')).toHaveTextContent('Ce nom est réservé.');
      expect(button('Lancer 3 sièges')).toBeDisabled();
    }
    type('Nom', 'autre');
    await press('Lancer 3 sièges');
    await x.launched({ ok: false, error: 'reserved_name' });
    expect(within(dlg()).getByRole('alert')).toHaveTextContent('Ce nom est réservé.');
  });
  it('a running namesake: open it, or launch a copy under another name', async () => {
    const x = mount();
    await press('Lancer…');
    expect(dlg()).toHaveTextContent('ledge-dev tourne déjà sur Laptop.');
    expect(within(dlg()).getByLabelText('Lancer une copie sous le nom')).toHaveValue('ledge-dev-2');
    expect(dlg()).toHaveTextContent('--name ledge-dev-2');
    type('Lancer une copie sous le nom', 'ledge-dev');
    expect(button('Lancer 3 sièges')).toBeDisabled();
    await press('Voir le rig');
    expect(x.onTab).toHaveBeenCalledWith({ kind: 'rig', ref: 'local:ledge-dev' });
  });
  it('a stopped namesake: taken up again, never launched over', async () => {
    const x = mount({ state: state([rig('ledge-dev', undefined, { status: 'stopped', running: 0 })]) });
    x.ends.push({ ok: false, error: 'launch_slow' });
    await press('Lancer…');
    expect(dlg()).toHaveTextContent('L’équipe ledge-dev existe déjà sur Laptop, arrêtée.');
    await press('Reprendre cette équipe');
    expect(x.acts).toEqual([{ kind: 'rig.resumeTeam', rig: 'ledge-dev' }]);
    expect(within(dlg()).getByRole('alert')).toHaveTextContent('attends que l’équipe apparaisse, lance-la sous un autre nom, ou redémarre OpenRig');
    await press('Reprendre cette équipe');
    expect(x.onTab).toHaveBeenCalledOnce();
  });
  it('a file that changed is read and checked again before it is launched', async () => {
    const x = mount({ state: state([]) });
    await press('Lancer…');
    await press('Lancer 3 sièges');
    await x.launched({ ok: false, error: 'spec_changed' });
    expect(within(dlg()).getByRole('alert')).toHaveTextContent('Le fichier a changé depuis sa lecture.');
    expect(button('Lancer 3 sièges')).toBeDisabled();
    await press('Revérifier');
    await x.detailed({ detail: detail({ ...REPO, mtime: 2000 }, { pods: [{ id: 'dev', members: [m('back')] }] }) });
    expect(x.of('openrig.launch')[1]!.launch).toMatchObject({ plan: true, mtime: 2000 });
    await x.launched({ ok: true, plan: true, seats: 1, check: { status: 'planned', errors: [], warnings: [] } });
    await press('Lancer 1 siège');
    expect(x.of('openrig.launch')[2]!.launch).toMatchObject({ mtime: 2000 });
  });
  it('a check with errors holds the launch; every refusal is a sentence', async () => {
    const x = mount({ state: state([]) });
    await press('Lancer…');
    await press('Vérifier');
    await x.detailed({ detail: detail(REPO) });
    await x.launched({ ok: false, plan: true, error: '{"status"', check: { status: 'failed', errors: ['Codex n’est pas connecté'], warnings: [] } });
    expect(within(dlg()).getByRole('status')).toHaveTextContent('OpenRig refuse cette spec. 1 erreur.Codex n’est pas connecté');
    expect(dlg()).not.toHaveTextContent('failed');
    expect(button('Lancer 3 sièges')).toBeDisabled();
    type('Nom', 'autre');
    for (const code of ['rig_exists_running', 'rig_exists_stopped', 'launch_slow', 'openrig_too_old', 'no_fallback', 'failed', 'cwd_missing', 'spec_not_found']) {
      await press('Lancer 3 sièges');
      await x.launched({ ok: false, error: code });
      expect(within(dlg()).getByRole('alert').textContent).not.toContain(code);
    }
    await press('Lancer 3 sièges');
    await x.drop();
    expect(within(dlg()).getByRole('alert')).toHaveTextContent('La réponse n’est pas arrivée');
  });
  it('a check without a conclusion is never « Prête à lancer »', async () => {
    const x = mount({ state: state([]) });
    const check = async (b: object) => { await press('Vérifier'); await x.detailed({ detail: detail(REPO) }); await x.launched({ plan: true, ...b }); };
    await press('Lancer…');
    await check({ ok: true, output: 'cut' });
    expect(within(dlg()).getByRole('status')).toHaveTextContent('La vérification n’a pas abouti. OpenRig n’a pas donné de réponse lisible.');
    expect(button('Lancer 3 sièges')).toBeEnabled();
    await check({ ok: false, error: '{"runId":"x"' });
    expect(within(dlg()).getByRole('status')).toHaveTextContent('La vérification n’a pas abouti.');
    await check({ ok: true, check: { status: 'planned', errors: [], warnings: [] } });
    expect(within(dlg()).getByRole('status')).toHaveTextContent('Prête à lancer.');
    await check({ ok: false, check: { status: 'failed', errors: [], warnings: [] } });
    expect(within(dlg()).getByRole('status')).toHaveTextContent('OpenRig refuse cette spec.');
    expect(button('Lancer 3 sièges')).toBeDisabled();
    type('Nom', 'autre');
    await press('Vérifier');
    await x.detailed({ error: 'timeout' });
    expect(within(dlg()).getByRole('alert')).toHaveTextContent('Ledge n’a pas reçu de réponse à temps.');
  });
  it('while it launches, the team that appears is not told as another one of its name', async () => {
    const x = mount({ state: state([]) });
    await press('Lancer…');
    await press('Lancer 3 sièges');
    x.again({ state: state([rig()]) });
    expect(dlg()).not.toHaveTextContent('tourne déjà');
    expect(within(dlg()).queryByRole('alert')).toBeNull();
    expect(within(dlg()).getByLabelText('Nom')).toHaveValue('ledge-dev');
    await x.launched({ ok: false, error: 'launch_slow' });
    expect(dlg()).toHaveTextContent('ledge-dev tourne déjà sur Laptop.');
  });
  it('while it resumes, the stopped team stays as it was; done with the tab away, said', async () => {
    const stopped = state([rig('ledge-dev', undefined, { status: 'stopped', running: 0 })]);
    const x = mount({ state: stopped });
    let done = (_: object) => {};
    x.doing.mockImplementationOnce(() => new Promise(r => { done = r as never; }));
    await press('Lancer…');
    await press('Reprendre cette équipe');
    x.again({ state: state([rig()]) });
    expect(dlg()).toHaveTextContent('L’équipe ledge-dev existe déjà sur Laptop, arrêtée.');
    expect(button('Reprise en cours…')).toBeDisabled();
    x.again({ machine: 'pc' });
    done({ ok: true });
    await settle();
    expect(x.notify).toHaveBeenCalledWith('L’équipe ledge-dev a repris.');
  });
  it('members in several folders are told that they go in one', async () => {
    mount({ state: state([]), detail: detail(REPO, { folders: ['/home/me/a', '/home/me/b'] }) });
    await press('Lancer…');
    expect(dlg()).toHaveTextContent('Ses membres ont 2 dossiers différents : un lancement depuis Ledge les met tous dans celui-ci.');
  });
});

describe('retirer', () => {
  const open = async (o: Opts = {}) => { const x = mount({ entry: BUGFIX, ...o }); await press('Autres actions'); fireEvent.click(screen.getByRole('menuitem', { name: 'Retirer…' })); await settle(); return x; };
  it('says what really happens to its files, and to the rig that runs', async () => {
    const x = await open();
    expect(dlg()).toHaveAccessibleName('Retirer bugfix ?');
    expect(dlg()).toHaveTextContent('La spec quitte la bibliothèque d’OpenRig, qui supprime son fichier. Ledge en garde le texte dans ~/.openrig/specs/bugfix/rig.yaml.removed.');
    expect(dlg()).toHaveTextContent('Le reste de son dossier ne bouge pas, et son nom reste pris : bugfix.');
    expect(dlg()).toHaveTextContent('Aucun rig ne tourne avec elle.');
    await press('Retirer');
    expect(x.of('openrig.specRemove')[0]).toMatchObject({ id: BUGFIX.id });
    await x.removed({ ok: true, kept: '/home/me/.openrig/specs/bugfix/rig.yaml.removed-2' });
    expect(dlg()).toHaveTextContent('La spec est retirée. Son texte est dans ~/.openrig/specs/bugfix/rig.yaml.removed-2.');
    expect(x.onChanged).toHaveBeenCalledOnce();
  });
  it('OpenRig that may still delete the file is said, with the copy’s path', async () => {
    const x = await open({ state: state([rig('bugfix', undefined, { specPath: BUGFIX.path })]) });
    expect(dlg()).toHaveTextContent('Le rig bugfix tourne avec elle : il continue.');
    await press('Retirer');
    await x.removed({ ok: false, error: 'uncertain', kept: '/home/me/.openrig/specs/bugfix/rig.yaml.removed' });
    expect(dlg()).toHaveTextContent('OpenRig n’a pas répondu à temps et peut encore supprimer le fichier. Une copie du texte est dans ~/.openrig/specs/bugfix/rig.yaml.removed.');
    expect(x.onChanged).toHaveBeenCalledOnce();
  });
  it('a rig that only bears its name is not said to run with it', async () => {
    await open({ state: state([rig('bugfix', undefined, { specPath: undefined })]) });
    expect(dlg()).toHaveTextContent('Un rig du même nom tourne : bugfix.');
    expect(dlg()).not.toHaveTextContent('tourne avec elle');
  });
  it('done while the tab was away: said, with the copy’s place', async () => {
    const x = await open();
    await press('Retirer');
    x.again({ entry: BUGFIX, machine: 'pc' });
    await x.removed({ ok: true, kept: '/home/me/.openrig/specs/bugfix/rig.yaml.removed' });
    expect(x.notify).toHaveBeenCalledWith('La spec est retirée. Son texte est dans ~/.openrig/specs/bugfix/rig.yaml.removed.');
  });
  it('a file written meanwhile is left alone', async () => {
    const x = await open();
    await press('Retirer');
    await x.removed({ ok: false, error: 'changed' });
    expect(within(dlg()).getByRole('alert')).toHaveTextContent('Le fichier a changé entre-temps');
    expect(x.onChanged).not.toHaveBeenCalled();
  });
  it('another machine: the window closes with the spec it was about', async () => {
    const x = await open();
    x.again({ entry: BUGFIX, machine: 'pc' });
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
