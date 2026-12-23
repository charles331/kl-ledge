import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { DaemonClient, MachineState } from '@ledge/fleet';
import type { BoardCard, ClientMessage, GateStatus, HumanAsk, OpenRigState, ServerMessage } from '@ledge/protocol';
import { LangProvider } from '../../src/i18n/lang';
import { OpenRigRail } from '../../src/ide/openrig/OpenRigRail';
import { OpenRigView } from '../../src/ide/openrig/OpenRigView';

beforeEach(() => localStorage.clear());
afterEach(() => cleanup());

function fake() {
  const listeners = new Set<(m: ServerMessage) => void>(), sent: ClientMessage[] = [];
  const client = {
    send: (m: ClientMessage) => { sent.push(m); },
    onMessage: (f: (m: ServerMessage) => void) => { listeners.add(f); return () => { listeners.delete(f); }; },
    status: () => 'open', onStatus: () => () => {}
  } as unknown as DaemonClient;
  const emit = (m: ServerMessage) => act(() => listeners.forEach(f => f(m)));
  const last = (type: string) => [...sent].reverse().find(m => m.type === type) as ({ requestId: string } & Record<string, unknown>) | undefined;
  return {
    client, sent, emit, last,
    of: (type: string) => sent.filter(m => m.type === type) as unknown as Array<Record<string, unknown>>,
    board: (cards: BoardCard[], o: { gate?: Partial<GateStatus>; openrig?: 'ok' | 'unreachable'; requestId?: string; archiveAfterMs?: number } = {}) => emit({
      type: 'openrig.boardChanged', ...(o.requestId === undefined ? { requestId: last('openrig.board')!.requestId } : {}), machineId: 'local',
      openrig: o.openrig ?? 'ok', gate: { state: 'ready', isDefault: true, appAnswers: true, lastEventAt: new Date(Date.now() - 4000).toISOString(), ...o.gate },
      coordinator: { seat: 'coord-agent@ledge', state: 'ready', activity: 'running', handling: 2 },
      missions: [{ id: 'hold-lot-1', title: 'Hold · lot 1' }], cards, ...(o.archiveAfterMs !== undefined ? { archiveAfterMs: o.archiveAfterMs } : {})
    } as ServerMessage),
    /** The answer to the last `openrig.archive`. */
    archived: (o: Record<string, unknown>) => emit({ type: 'openrig.archived', requestId: last('openrig.archive')!.requestId, machineId: 'local', cards: [], ...o } as ServerMessage)
  };
}
const machine = (o: Record<string, unknown> = {}) => ({ id: 'local', label: 'Laptop', ready: true, status: 'open', recents: [], sessions: [], launcher: null,
  daemon: { version: '0.81.0', install: 'npm', systemd: true, openrigBoard: true }, ...o }) as unknown as MachineState;
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const card = (id: string, o: Partial<BoardCard> = {}): BoardCard => ({ id, column: 'running', kind: 'working', since: ago(4), title: `Titre ${id}`, asks: [], updates: 0, holder: { seat: 'dev@ledge-dev', activity: 'running' }, ...o });
const ask = (id: string, o: Partial<HumanAsk> = {}): HumanAsk => ({
  id, kind: 'decision', alert: false, priority: 'routine', from: { seat: 'review@hold-dev', rig: 'hold-dev', role: 'review' }, summary: 'Fusionner la PR #12 ?', body: 'Relu.', bodyTruncated: false,
  detail: null, evidenceRef: null, createdAt: ago(3), updatedAt: ago(3),
  questions: [{ id: 'q1', question: 'Fusionner la PR #12 maintenant ?', options: [{ id: 'yes', label: 'Fusionner', recommended: true }, { id: 'no', label: 'Attendre' }] }], ...o
} as HumanAsk);
const QUESTION = card('h1', { column: 'mine', kind: 'question', title: 'Miniatures au premier scan', asks: ['ask-1'], holder: { seat: 'review@hold-dev' }, mission: 'hold-lot-1',
  waitsOn: { kind: 'question', text: 'Fusionner la PR #12 maintenant ?', qitemId: 'ask-1' } });
const WORKING = card('l2', { title: 'Bloc de code qui dépasse', mission: 'hold-lot-1' });
const STALLED = card('l6', { column: 'waiting', kind: 'stalled', title: 'Doc d’installation', stalledSince: ago(25), holder: { seat: 'dev-2@ledge-dev', activity: 'idle' } });
const BLOCKED = card('h2', { column: 'waiting', kind: 'blocked', title: 'Tests Mica', waitsOn: { kind: 'row', text: 'Miniatures au premier scan', qitemId: 'h1' }, mission: 'hold-lot-1' });
const HELD = card('l4', { column: 'waiting', kind: 'held', title: 'Jetons', waitsOn: { kind: 'wake', text: 'la CI', at: '2026-12-21T14:30:00.000Z' } });
const DONE = card('l5', { column: 'delivered', kind: 'delivered', title: 'Saut de ligne' });

function mount(o: { machine?: MachineState; asks?: HumanAsk[]; state?: OpenRigState; answer?: ReturnType<typeof vi.fn> } = {}) {
  const f = fake(), dispatch = vi.fn();
  const answer = o.answer ?? vi.fn(async (_m: string, qitemId: string) => ({ type: 'openrig.answered', requestId: 'r', qitemId, ok: true, outcome: 'answered' }));
  const view = (asks: HumanAsk[]) => <LangProvider lang="fr"><OpenRigView projects={null} notify={() => {}} client={f.client} machines={[o.machine ?? machine()]} machine="local" section="missions"
    sessions={[]} asks={asks.map(a => ({ ...a, machineId: 'local' }))} output={[]} dispatch={dispatch} onTab={vi.fn()} onLaunch={vi.fn()} answer={answer as never} /></LangProvider>;
  const r = render(view(o.asks ?? []));
  /** The person's asks as a later `openrig.asksChanged` gives them. */
  const asksNow = (asks: HumanAsk[]) => act(() => { r.rerender(view(asks)); });
  return { f, dispatch, answer, r, asksNow };
}
const region = () => screen.getByRole('region', { name: 'Missions' });
const cardOf = (title: string) => screen.getByRole('button', { name: new RegExp(title) });

describe('the Missions board', () => {
  it('is the first section of the sidebar\'s menu (#194), with the À toi count', () => {
    const f = fake();
    render(<LangProvider lang="fr"><OpenRigRail client={f.client} machines={[machine()]} machine="local" section={null} sessions={[]} asks={[]} dispatch={vi.fn()} onLaunch={vi.fn()} /></LangProvider>);
    f.board([QUESTION, WORKING]);
    const nav = screen.getByRole('navigation');
    expect(within(nav).getAllByRole('button')[0]).toHaveTextContent(/^Missions\s*1$/);
  });
  it('an older daemon: the section shows the former Overview\'s tiles and asks for no board', () => {
    const m = mount({ machine: machine({ daemon: { version: '0.80.0', install: 'npm', systemd: true } }) });
    expect(m.f.of('openrig.board')).toEqual([]);
    m.f.emit({ type: 'openrig.state', requestId: m.f.last('openrig.status')!.requestId, machineId: 'local', state: {
      installed: true, version: '0.8.1', daemon: { state: 'running' }, kernel: { state: 'ready' }, at: ago(0), rigs: [] } } as ServerMessage);
    expect(screen.getByRole('heading', { name: 'Missions' })).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Missions' })).getByRole('button', { name: /^Daemon/ })).toBeInTheDocument();
    expect(screen.queryByRole('grid')).toBeNull();
  });
  it('four columns, the « Coordinateur » lane first, each card in its column; a waiting line only on a card that waits', () => {
    const m = mount(); m.f.board([QUESTION, WORKING, STALLED, DONE]);
    const heads = screen.getAllByRole('columnheader').map(h => h.textContent);
    expect(heads.map(h => h?.replace(/\d.*$/, ''))).toEqual(['À toi', 'En attente', 'En cours', 'Livré']);
    const lanes = screen.getAllByRole('rowheader').map(h => h.textContent ?? '');
    expect(lanes[0]).toMatch(/^Coordinateur/);
    expect(lanes[1]).toMatch(/^Hold · lot 1/);
    expect(cardOf('Miniatures au premier scan')).toHaveTextContent('Fusionner la PR #12 maintenant ?');
    expect(cardOf('Bloc de code qui dépasse').querySelector('.kc-w')).toBeNull();
    expect(cardOf('Doc d’installation')).toHaveTextContent(/Personne n’y travaille/i);
  });
  it('the gateway pill is green only once the gate is ready; « non branchée » or « à redémarrer » leaves it neutral', () => {
    const m = mount();
    const dot = () => screen.getByText(/^Passerelle Ledge · relay \(pull\)/).querySelector('.orb-dot')!;
    m.f.board([WORKING], { gate: { state: 'not_set_up', isDefault: false } });
    expect(dot()).toHaveClass('off');
    m.f.board([WORKING], { gate: { state: 'needs_restart', isDefault: true } });
    expect(dot()).toHaveClass('off');
    m.f.board([WORKING]);
    expect(dot()).not.toHaveClass('off');
  });
  it('a « lâchée » card is red', () => {
    const m = mount(); m.f.board([STALLED]);
    expect(cardOf('Doc d’installation')).toHaveClass('stalled');
    expect(cardOf('Doc d’installation')).toHaveTextContent('Lâchée');
  });
  it('« Masquer les livrées » hides the delivered cards', async () => {
    const m = mount(); m.f.board([WORKING, DONE]);
    expect(cardOf('Saut de ligne')).toBeInTheDocument();
    expect(screen.getAllByRole('columnheader').map(h => h.textContent?.split(/\d/)[0])).toContain('Livré');
    await userEvent.click(screen.getByRole('button', { name: 'Masquer les livrées' }));
    expect(screen.queryByRole('button', { name: /Saut de ligne/ })).toBeNull();
    // The column goes with its cards, and comes back with the button off.
    expect(screen.getAllByRole('columnheader')).toHaveLength(3);
    expect(screen.queryByRole('columnheader', { name: /^Livré/ })).toBeNull();
    expect(screen.getByRole('grid')).toHaveClass('no-delivered');
    await userEvent.click(screen.getByRole('button', { name: 'Masquer les livrées' }));
    expect(screen.getAllByRole('columnheader')).toHaveLength(4);
    expect(cardOf('Saut de ligne')).toBeInTheDocument();
  });
  it('« Masquer les livrées » is remembered for this machine, and a mission left with nothing to show loses its band', async () => {
    const DONE_M = card('l7', { column: 'delivered', kind: 'delivered', title: 'Spec livrée', mission: 'site' });
    const first = mount(); first.f.board([WORKING, DONE, DONE_M]);
    expect(within(region()).getByText('site')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Masquer les livrées' }));
    expect(within(region()).queryByText('site')).toBeNull();
    first.r.unmount();
    const again = mount(); again.f.board([WORKING, DONE, DONE_M]);
    expect(screen.getByRole('button', { name: 'Masquer les livrées' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getAllByRole('columnheader')).toHaveLength(3);
  });
  it('the machine offline: the last board stays, marked « hors ligne »', () => {
    const m = mount(); m.f.board([WORKING]);
    m.f.emit({ type: 'openrig.boardChanged', requestId: m.f.last('openrig.board')!.requestId, machineId: 'local', openrig: 'unreachable', gate: { state: 'unreachable', isDefault: false, appAnswers: false }, missions: [], cards: [], error: 'offline' } as ServerMessage);
    expect(cardOf('Bloc de code qui dépasse')).toBeInTheDocument();
    expect(region()).toHaveTextContent('hors ligne');
  });
  it('« Écrire à Ledge » opens the coordinator\'s thread', async () => {
    const f = fake(), dispatch = vi.fn();
    const coord = { id: 'coord-1', name: 'Ledge', tool: 'claude', cwd: '/w', title: 'Ledge', tmuxSession: 'coord-agent@ledge', rig: { seat: 'coord-agent@ledge' }, state: 'idle', helpers: [], startedAt: ago(9), lastActivityAt: ago(1), source: 'openrig' };
    render(<LangProvider lang="fr"><OpenRigView projects={null} notify={() => {}} client={f.client} machines={[machine()]} machine="local" section="missions" sessions={[coord as never]} asks={[]} output={[]} dispatch={dispatch} onTab={vi.fn()} onLaunch={vi.fn()} /></LangProvider>);
    f.board([]);
    await userEvent.click(screen.getByRole('button', { name: 'Écrire à Ledge' }));
    expect(dispatch).toHaveBeenCalledWith({ type: 'open', id: 'coord-1' });
  });
  it('asks no card\'s detail before one is opened', () => {
    const m = mount(); m.f.board([QUESTION, WORKING]);
    expect(m.f.of('openrig.card')).toEqual([]);
  });
});

describe('the drawer', () => {
  it('opening a card asks its detail; Fil, Preuves, Historique', async () => {
    const m = mount(); m.f.board([WORKING]);
    await userEvent.click(cardOf('Bloc de code qui dépasse'));
    expect(m.f.of('openrig.card')).toEqual([expect.objectContaining({ id: 'l2', machineId: 'local' })]);
    const req = m.f.last('openrig.card')!;
    m.f.emit({ type: 'openrig.cardDetail', requestId: req.requestId, machineId: 'local', id: 'l2',
      thread: [{ at: ago(10), by: 'dev@ledge-dev', text: 'Je prends : correctif + test.', kind: 'note' }],
      proofs: [{ kind: 'branch', label: 'fix/code-overflow', ref: 'fix/code-overflow' }],
      history: [{ at: ago(20), from: 'ledge@external', to: 'dev@ledge-dev', state: 'in-progress' }] } as ServerMessage);
    const drawer = screen.getByRole('complementary', { name: /Bloc de code qui dépasse/ });
    expect(drawer).toHaveTextContent('Je prends : correctif + test.');
    await userEvent.click(within(drawer).getByRole('tab', { name: 'Preuves' }));
    expect(drawer).toHaveTextContent('fix/code-overflow');
    await userEvent.click(within(drawer).getByRole('tab', { name: 'Historique' }));
    expect(drawer).toHaveTextContent('dev@ledge-dev');
    await userEvent.click(within(drawer).getByRole('button', { name: 'Fermer' }));
    expect(screen.queryByRole('complementary', { name: /Bloc de code/ })).toBeNull();
  });
  it('the reply modes follow replyModes; « Répondre » sends openrig.answer, the others openrig.note', async () => {
    const m = mount({ asks: [ask('ask-1')] }); m.f.board([QUESTION, WORKING]);
    await userEvent.click(cardOf('Miniatures au premier scan'));
    const drawer = screen.getByRole('complementary', { name: /Miniatures/ });
    const modes = within(drawer).getByRole('group', { name: 'Répondre' });
    expect(within(modes).getAllByRole('radio').map(b => b.textContent)).toEqual(['Répondre', 'Commenter', 'Dire maintenant', 'Relancer']);
    await userEvent.type(within(drawer).getByRole('textbox'), 'Oui, fusionne.');
    await userEvent.click(within(drawer).getByRole('button', { name: 'Envoyer' }));
    expect(m.answer).toHaveBeenCalledWith('local', 'ask-1', { kind: 'words', text: 'Oui, fusionne.' });
    expect(m.f.of('openrig.note')).toEqual([]);
    await userEvent.click(within(modes).getByRole('radio', { name: 'Commenter' }));
    await userEvent.type(within(drawer).getByRole('textbox'), 'Pense au cas 10 000.');
    await userEvent.click(within(drawer).getByRole('button', { name: 'Envoyer' }));
    expect(m.f.of('openrig.note')).toEqual([expect.objectContaining({ qitemId: 'h1', mode: 'comment', text: 'Pense au cas 10 000.' })]);
  });
  it('a card without an ask offers no « Répondre »', async () => {
    const m = mount(); m.f.board([WORKING]);
    await userEvent.click(cardOf('Bloc de code qui dépasse'));
    const modes = screen.getByRole('group', { name: 'Répondre' });
    expect(within(modes).getAllByRole('radio').map(b => b.textContent)).toEqual(['Commenter', 'Dire maintenant', 'Relancer']);
  });
  it('the ask\'s options are there; answered elsewhere, a late click shows « Déjà réglée ailleurs »', async () => {
    const m = mount({ asks: [ask('ask-1')], answer: vi.fn(async (_m: string, qitemId: string) => ({ type: 'openrig.answered', requestId: 'r', qitemId, ok: true, outcome: 'already' })) });
    m.f.board([QUESTION]);
    await userEvent.click(cardOf('Miniatures au premier scan'));
    const drawer = screen.getByRole('complementary', { name: /Miniatures/ });
    await userEvent.click(within(drawer).getByRole('button', { name: /Fusionner/ }));
    expect(m.answer).toHaveBeenCalledWith('local', 'ask-1', { kind: 'choice', questionId: 'q1', optionId: 'yes' });
    expect(drawer).toHaveTextContent('Déjà réglée ailleurs');
  });
  it('a question answered elsewhere greys its buttons', async () => {
    const answered = ask('ask-1', { questions: [{ id: 'q1', question: 'Fusionner ?', options: [{ id: 'yes', label: 'Fusionner', recommended: false }, { id: 'no', label: 'Attendre', recommended: false }], answer: { kind: 'option', id: 'yes' } }] });
    const m = mount({ asks: [answered] }); m.f.board([QUESTION]);
    await userEvent.click(cardOf('Miniatures au premier scan'));
    const drawer = screen.getByRole('complementary', { name: /Miniatures/ });
    expect(within(drawer).queryByRole('button', { name: /^Attendre$/ })).toBeNull();
  });
  it('a question settled elsewhere while the drawer is open stays greyed, and the « Répondre » draft never becomes a note', async () => {
    const m = mount({ asks: [ask('ask-1')] }); m.f.board([QUESTION]);
    await userEvent.click(cardOf('Miniatures au premier scan'));
    const drawer = screen.getByRole('complementary', { name: /Miniatures/ });
    await userEvent.type(within(drawer).getByRole('textbox'), 'Oui, fusionne.');
    // The TUI answered: the row is closed, so it leaves the open asks, and the card leaves « À toi ».
    m.asksNow([]);
    m.f.board([{ ...QUESTION, column: 'running', kind: 'working', asks: [], waitsOn: undefined }]);
    expect(within(drawer).getAllByText('Déjà réglée ailleurs').length).toBeGreaterThan(0);
    expect(within(drawer).queryByRole('button', { name: /^Fusionner/ })).toBeNull();
    const modes = within(drawer).getByRole('group', { name: 'Répondre' });
    expect(within(modes).getByRole('radio', { name: 'Répondre' })).toHaveAttribute('aria-checked', 'true');
    expect(within(drawer).getByRole('textbox')).toHaveValue('Oui, fusionne.');
    const send = within(drawer).getByRole('button', { name: 'Envoyer' });
    expect(send).toBeDisabled();
    await userEvent.click(send);
    expect(m.answer).not.toHaveBeenCalled();
    expect(m.f.of('openrig.note')).toEqual([]);
  });
  it('a question kept open with its answers filled elsewhere greys the same way', async () => {
    const m = mount({ asks: [ask('ask-1')] }); m.f.board([QUESTION]);
    await userEvent.click(cardOf('Miniatures au premier scan'));
    const drawer = screen.getByRole('complementary', { name: /Miniatures/ });
    await userEvent.type(within(drawer).getByRole('textbox'), 'Oui.');
    m.asksNow([ask('ask-1', { questions: [{ id: 'q1', question: 'Fusionner ?', options: [{ id: 'yes', label: 'Fusionner', recommended: true }], answer: { kind: 'option', id: 'yes' } }] })]);
    expect(within(drawer).getAllByText('Déjà réglée ailleurs').length).toBeGreaterThan(0);
    expect(within(drawer).getByRole('button', { name: 'Envoyer' })).toBeDisabled();
    expect(m.f.of('openrig.note')).toEqual([]);
  });
  it('« Réassigner… » asks for the seat, then sends openrig.unblock', async () => {
    const m = mount(); m.f.board([STALLED]);
    await userEvent.click(cardOf('Doc d’installation'));
    const drawer = screen.getByRole('complementary', { name: /Doc d’installation/ });
    expect(within(drawer).getByRole('button', { name: 'Réveiller dev-2' })).toBeInTheDocument();
    expect(within(drawer).queryByRole('button', { name: 'Lever l’attente' })).toBeNull();
    await userEvent.click(within(drawer).getByRole('button', { name: 'Réassigner…' }));
    expect(m.f.of('openrig.unblock')).toEqual([]);
    await userEvent.type(within(drawer).getByRole('textbox', { name: 'Siège' }), 'dev@ledge-dev');
    await userEvent.type(within(drawer).getByRole('textbox', { name: 'Ta raison (facultatif)' }), 'Dev-2 est parti');
    await userEvent.click(within(drawer).getByRole('button', { name: 'Confirmer' }));
    expect(m.f.of('openrig.unblock')).toEqual([expect.objectContaining({ qitemId: 'l6', gesture: 'reassign', to: 'dev@ledge-dev', reason: 'Dev-2 est parti' })]);
  });
  it('« Lever l\'attente » only on a held card; « Aller à ce qui bloque » opens the blocking card', async () => {
    const m = mount(); m.f.board([QUESTION, BLOCKED, HELD]);
    await userEvent.click(cardOf('Jetons'));
    let drawer = screen.getByRole('complementary', { name: /Jetons/ });
    await userEvent.click(within(drawer).getByRole('button', { name: 'Lever l’attente' }));
    await userEvent.click(within(drawer).getByRole('button', { name: 'Confirmer' }));
    expect(m.f.of('openrig.unblock')).toEqual([expect.objectContaining({ qitemId: 'l4', gesture: 'resume' })]);
    await userEvent.click(cardOf('Tests Mica'));
    drawer = screen.getByRole('complementary', { name: /Tests Mica/ });
    expect(within(drawer).queryByRole('button', { name: 'Lever l’attente' })).toBeNull();
    await userEvent.click(within(drawer).getByRole('button', { name: 'Aller à ce qui bloque' }));
    expect(screen.getByRole('complementary', { name: /Miniatures au premier scan/ })).toBeInTheDocument();
  });
});

describe('the new request (#194; docs/mockups/ledge-openrig-new-request.html §1)', () => {
  const seatOf = (session: string, o: Record<string, unknown> = {}) => ({ logicalId: session.split('@')[0], session, runtime: 'claude-code', model: null, sessionStatus: 'running', lifecycleState: 'running', activity: 'idle', stopped: false, work: 0, ...o });
  const withSeats = (m: ReturnType<typeof mount>, seats: ReturnType<typeof seatOf>[]) => m.f.emit({ type: 'openrig.state', requestId: m.f.last('openrig.status')!.requestId, machineId: 'local', state: {
    installed: true, version: '0.8.1', daemon: { state: 'running' }, kernel: { state: 'ready' }, at: ago(0),
    rigs: [{ id: 'web', name: 'web', status: 'running', lifecycleState: 'running', seats: seats.length, running: seats.length, attention: 0, uptime: null, snapshot: null, nodes: seats }] } } as ServerMessage);
  const open = async () => { await userEvent.click(screen.getByRole('button', { name: '+ Nouvelle demande' })); return screen.getByRole('dialog', { name: 'Nouvelle demande' }); };

  it('the fields: Demande, Résultat attendu (facultatif), Mission, Confier à, Urgence; no project nor branch', async () => {
    mount().f.board([]);
    const dialog = await open();
    expect(within(dialog).getByRole('textbox', { name: 'Demande' })).toHaveAttribute('placeholder', 'Décris ce que tu veux et cite le projet concerné.');
    expect(within(dialog).getByRole('textbox', { name: 'Résultat attendu' })).toHaveAttribute('placeholder', 'Ex. : l’export s’ouvre dans Excel et les tests passent');
    expect(dialog).toHaveTextContent('facultatif');
    const mission = within(dialog).getByRole('combobox', { name: 'Mission' });
    expect(within(mission).getAllByRole('option').map(o => o.textContent)).toEqual(['Ledge choisit : une mission existante ou une nouvelle', 'Hold · lot 1']);
    expect(dialog).toHaveTextContent('Une mission regroupe les tâches d’un même objectif. C’est une ligne du tableau.');
    expect(within(dialog).getByRole('radiogroup', { name: 'Confier à' })).toBeInTheDocument();
    expect(within(dialog).queryByRole('textbox', { name: /Projet|Branche/ })).toBeNull();
  });
  it('sends the defaults: to Ledge, no mission, routine, ask before a team', async () => {
    const m = mount(); m.f.board([]);
    const dialog = await open();
    expect(dialog).toHaveTextContent('Envoyée à coord-agent@ledge');
    expect(within(dialog).getByRole('radio', { name: /^Ledge/ })).toBeChecked();
    expect(within(dialog).getByRole('radio', { name: 'Normale' })).toBeChecked();
    expect(within(dialog).getByRole('checkbox', { name: 'Me demander avant de lancer une équipe' })).toBeChecked();
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Demande' }), 'Export CSV des rapports');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Envoyer' }));
    const sent = m.f.of('openrig.request');
    expect(sent).toEqual([expect.objectContaining({ machineId: 'local', text: 'Export CSV des rapports', target: { kind: 'coordinator' }, urgency: 'routine', askBeforeTeam: true, mission: null })]);
    expect(sent[0]).not.toHaveProperty('project');
    expect(sent[0]).not.toHaveProperty('branch');
    expect(String(sent[0]!.id)).toMatch(/^[A-Za-z0-9-]{8,64}$/);
  });
  it('« L’équipe de la mission » waits for an existing mission; then it names its lead and sends to the mission', async () => {
    const m = mount(); m.f.board([]);
    const dialog = await open();
    const team = within(dialog).getByRole('radio', { name: /^L’équipe de la mission/ });
    expect(team).toBeDisabled();
    expect(dialog).toHaveTextContent('Choisis d’abord une mission existante.');
    await userEvent.selectOptions(within(dialog).getByRole('combobox', { name: 'Mission' }), 'hold-lot-1');
    expect(team).toBeEnabled();
    await userEvent.click(team);
    expect(dialog).toHaveTextContent('Le responsable de « Hold · lot 1 » la reçoit directement.');
    expect(dialog).toHaveTextContent('Envoyée au responsable de « Hold · lot 1 »');
    expect(within(dialog).queryByRole('checkbox', { name: 'Me demander avant de lancer une équipe' })).toBeNull();
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Demande' }), 'Ajoute le filtre');
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Résultat attendu' }), 'Les tests passent');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Envoyer' }));
    expect(m.f.of('openrig.request')).toEqual([expect.objectContaining({ target: { kind: 'mission', id: 'hold-lot-1' }, mission: 'hold-lot-1', askBeforeTeam: false, doneWhen: 'Les tests passent' })]);
  });
  it('back to « Ledge choisit »: the team option is off again and the request goes to Ledge', async () => {
    mount().f.board([]);
    const dialog = await open();
    const mission = within(dialog).getByRole('combobox', { name: 'Mission' });
    await userEvent.selectOptions(mission, 'hold-lot-1');
    await userEvent.click(within(dialog).getByRole('radio', { name: /^L’équipe de la mission/ }));
    await userEvent.selectOptions(mission, '');
    expect(within(dialog).getByRole('radio', { name: /^Ledge/ })).toBeChecked();
    expect(dialog).toHaveTextContent('Envoyée à coord-agent@ledge');
    // The mission chosen again: Ledge stays the choice, the team is not re-checked unseen (review, 2026-12-22).
    await userEvent.selectOptions(mission, 'hold-lot-1');
    expect(within(dialog).getByRole('radio', { name: /^Ledge/ })).toBeChecked();
    expect(within(dialog).getByRole('radio', { name: /^L’équipe de la mission/ })).not.toBeChecked();
    expect(dialog).toHaveTextContent('Envoyée à coord-agent@ledge');
  });
  it('« Un agent précis » lists the started seats, rig then name, and sends to the one chosen', async () => {
    const m = mount(); m.f.board([]);
    withSeats(m, [seatOf('lead@web'), seatOf('dev-front@web'), seatOf('dev-back@web', { stopped: true })]);
    const dialog = await open();
    await userEvent.click(within(dialog).getByRole('radio', { name: /^Un agent précis/ }));
    expect(dialog).toHaveTextContent('Il reçoit la demande directement, sans passer par Ledge.');
    const list = within(dialog).getByRole('combobox', { name: 'Agent' });
    expect(within(list).getAllByRole('option').map(o => o.textContent)).toEqual(['dev-front@web', 'lead@web']);
    await userEvent.selectOptions(list, 'lead@web');
    expect(dialog).toHaveTextContent('Envoyée à lead@web');
    expect(within(dialog).queryByRole('checkbox', { name: 'Me demander avant de lancer une équipe' })).toBeNull();
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Demande' }), 'Corrige le bouton');
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Urgente' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Envoyer' }));
    expect(m.f.of('openrig.request')).toEqual([expect.objectContaining({ target: { kind: 'seat', seat: 'lead@web' }, mission: null, urgency: 'urgent', askBeforeTeam: false })]);
  });
  it('no started seat: « Un agent précis » and its list are off, « Aucun agent démarré »', async () => {
    mount().f.board([]);
    const dialog = await open();
    expect(within(dialog).getByRole('radio', { name: /^Un agent précis/ })).toBeDisabled();
    const list = within(dialog).getByRole('combobox', { name: 'Agent' });
    expect(list).toBeDisabled();
    expect(list).toHaveTextContent('Aucun agent démarré');
  });
  it('English', async () => {
    const f = fake();
    render(<LangProvider lang="en"><OpenRigView projects={null} notify={() => {}} client={f.client} machines={[machine()]} machine="local" section="missions" sessions={[]} asks={[]} output={[]} dispatch={vi.fn()} onTab={vi.fn()} onLaunch={vi.fn()} /></LangProvider>);
    f.board([]);
    await userEvent.click(screen.getByRole('button', { name: /New request/ }));
    const dialog = screen.getByRole('dialog', { name: 'New request' });
    expect(within(dialog).getByRole('textbox', { name: 'Request' })).toHaveAttribute('placeholder', 'Describe what you want and name the project.');
    expect(within(dialog).getByRole('radiogroup', { name: 'Hand to' })).toBeInTheDocument();
    expect(dialog).toHaveTextContent('Sent to coord-agent@ledge');
    await userEvent.selectOptions(within(dialog).getByRole('combobox', { name: 'Mission' }), 'hold-lot-1');
    await userEvent.click(within(dialog).getByRole('radio', { name: /^The mission’s team/ }));
    expect(dialog).toHaveTextContent('Sent to the lead of “Hold · lot 1”');
  });
  it('a click on the backdrop closes an empty dialog, but never one with typed text; « Annuler » and Escape still close it', async () => {
    mount().f.board([]);
    const backdrop = (d: HTMLElement) => fireEvent.mouseDown(d.parentElement!);
    backdrop(await open());
    expect(screen.queryByRole('dialog', { name: 'Nouvelle demande' })).toBeNull();
    let dialog = await open();
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Demande' }), 'Une longue demande');
    backdrop(dialog);
    dialog = screen.getByRole('dialog', { name: 'Nouvelle demande' });
    expect(within(dialog).getByRole('textbox', { name: 'Demande' })).toHaveValue('Une longue demande');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Annuler' }));
    expect(screen.queryByRole('dialog', { name: 'Nouvelle demande' })).toBeNull();
    dialog = await open();
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Demande' }), 'x');
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Nouvelle demande' })).toBeNull();
  });
});

describe('the gate card', () => {
  it('not set up: « Connecter Ledge à OpenRig » says ledge becomes the default person and sends the connect step', async () => {
    const m = mount(); m.f.board([], { gate: { state: 'not_set_up', isDefault: false } });
    const gate = screen.getByRole('region', { name: 'Ledge comme passerelle' });
    expect(gate).toHaveTextContent('devient la personne par défaut');
    expect(m.f.of('openrig.gate.setup')).toEqual([]);
    await userEvent.click(within(gate).getByRole('button', { name: 'Connecter Ledge à OpenRig' }));
    expect(m.f.of('openrig.gate.setup')).toEqual([expect.objectContaining({ step: 'connect', machineId: 'local' })]);
  });
  it('needs a restart: « Redémarrer OpenRig » asks first with what it cuts, then sends the restart step', async () => {
    const m = mount(); m.f.board([], { gate: { state: 'needs_restart' } });
    m.f.emit({ type: 'openrig.state', requestId: m.f.last('openrig.status')!.requestId, machineId: 'local', state: {
      installed: true, version: '0.8.1', daemon: { state: 'running' }, kernel: { state: 'ready' }, at: ago(0), rigs: [] } } as ServerMessage);
    const gate = screen.getByRole('region', { name: 'Ledge comme passerelle' });
    await userEvent.click(within(gate).getByRole('button', { name: 'Redémarrer OpenRig' }));
    expect(m.f.of('openrig.gate.setup')).toEqual([]);
    const conf = screen.getByRole('group', { name: /Redémarrer/ });
    await userEvent.click(within(conf).getByRole('button', { name: 'Confirmer le redémarrage' }));
    expect(m.f.of('openrig.gate.setup')).toEqual([expect.objectContaining({ step: 'restart' })]);
    expect(m.f.of('openrig.act')).toEqual([]);
  });
  it('ready: no gate card', () => {
    const m = mount(); m.f.board([]);
    expect(screen.queryByRole('region', { name: 'Ledge comme passerelle' })).toBeNull();
  });
});

describe('the archive (docs/mockups/ledge-openrig-board-archive.md)', () => {
  const DAY = 24 * 3_600_000;
  const hAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
  const OLD = card('a1', { column: 'delivered', kind: 'delivered', title: 'Miniatures en tâche de fond', since: hAgo(27), mission: 'hold-lot-1', holder: { seat: 'review@hold-dev' } });
  const DENIED = card('a2', { column: 'delivered', kind: 'denied', title: 'Export PDF', since: hAgo(30), holder: { seat: 'coord-agent@ledge' },
    waitsOn: { kind: 'row', text: 'déjà prévu', qitemId: 'a2' } });
  const OLDER = card('a3', { column: 'delivered', kind: 'delivered', title: 'Spec visages', since: hAgo(98), mission: 'gone', holder: { seat: 'orch-lead@hold-dev' } });
  const archiveButton = () => screen.getByRole('button', { name: 'Archives' });

  it('« Archives » replaces the grid with the tasks out of Livré, by day, and goes back; the board counts none of them', async () => {
    const { f } = mount(); f.board([WORKING, DONE], { archiveAfterMs: DAY });
    await userEvent.click(archiveButton());
    expect(archiveButton()).toHaveAttribute('aria-pressed', 'true');
    expect(f.of('openrig.archive')).toHaveLength(1);
    expect(f.last('openrig.archive')!.before).toBeUndefined();
    f.archived({ cards: [OLD, DENIED, OLDER], missions: [{ id: 'gone', title: 'Visages' }], total: 3 });
    expect(screen.queryByRole('grid')).toBeNull();
    const list = screen.getByRole('list', { name: 'Tâches archivées' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(3);
    expect(screen.getByText('3 tâches sorties de Livré')).toBeInTheDocument();
    // A mission the board no longer lists is named from the archive's answer.
    expect(within(list).getByText('Visages')).toBeInTheDocument();
    expect(within(list).getByText('· déjà prévu')).toBeInTheDocument();
    // No more pages: no « Plus anciennes ».
    expect(screen.queryByRole('button', { name: 'Plus anciennes' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: '← Tableau' }));
    expect(screen.getByRole('grid')).toBeInTheDocument();
    // The archived tasks count nowhere on the board: « Livré » holds its one card.
    expect(screen.getAllByRole('columnheader')[3]).toHaveTextContent(/^Livré1/);
  });

  it('« Plus anciennes » asks the next page after the cursor; a partial read says « au moins N »', async () => {
    const { f } = mount(); f.board([WORKING], { archiveAfterMs: DAY });
    await userEvent.click(archiveButton());
    f.archived({ cards: [OLD], total: 1000, next: 'cur-1', partial: true });
    expect(screen.getByText('au moins 1000 tâches sorties de Livré')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Plus anciennes' }));
    expect(f.last('openrig.archive')!.before).toBe('cur-1');
    f.archived({ cards: [OLDER] });
    expect(within(screen.getByRole('list', { name: 'Tâches archivées' })).getAllByRole('listitem')).toHaveLength(2);
  });

  it('the strip\'s search filters what is loaded; a row opens its drawer', async () => {
    const { f } = mount(); f.board([WORKING], { archiveAfterMs: DAY });
    await userEvent.click(archiveButton());
    f.archived({ cards: [OLD, DENIED], total: 2 });
    await userEvent.type(screen.getByRole('searchbox'), 'zzz');
    expect(screen.getByRole('status')).toHaveTextContent('Aucune tâche archivée ne correspond.');
    await userEvent.clear(screen.getByRole('searchbox'));
    await userEvent.type(screen.getByRole('searchbox'), 'hold');
    const rows = within(screen.getByRole('list', { name: 'Tâches archivées' })).getAllByRole('listitem');
    expect(rows).toHaveLength(1);
    await userEvent.click(rows[0]!);
    expect(f.last('openrig.card')!.id).toBe('a1');
  });

  it('an empty archive says so, but not before the daemon has answered', async () => {
    const { f } = mount(); f.board([WORKING], { archiveAfterMs: DAY });
    await userEvent.click(archiveButton());
    expect(screen.getByRole('status')).toHaveTextContent('Chargement…');
    expect(screen.queryByText(/sorties? de Livré/)).toBeNull();
    f.archived({ cards: [], total: 0 });
    expect(screen.getByRole('status')).toHaveTextContent('Rien aux archives pour l’instant.');
  });

  it('the delay is the machine\'s: a choice is sent, and a refusal snaps back with « Délai non enregistré. » until the next choice', async () => {
    const { f } = mount(); f.board([WORKING], { archiveAfterMs: DAY });
    await userEvent.click(archiveButton());
    f.archived({ cards: [OLD], total: 1 });
    const select = screen.getByRole('combobox', { name: 'Archiver après' });
    expect(select).toHaveValue('1d');
    await userEvent.selectOptions(select, '3d');
    expect(f.last('openrig.archiveAfter')!.ms).toBe(3 * DAY);
    expect(select).toHaveValue('3d');
    f.emit({ type: 'openrig.archiveAfterSet', requestId: f.last('openrig.archiveAfter')!.requestId, machineId: 'local', ok: false, error: 'not_saved' } as ServerMessage);
    await act(async () => {});
    expect(select).toHaveValue('1d');
    expect(screen.getByRole('alert')).toHaveTextContent('Délai non enregistré.');
    // Offline: back to the machine's value, no line (the board says « hors ligne »).
    await userEvent.selectOptions(select, '7d');
    expect(screen.queryByRole('alert')).toBeNull();
    f.emit({ type: 'openrig.archiveAfterSet', requestId: f.last('openrig.archiveAfter')!.requestId, machineId: 'local', ok: false, error: 'offline' } as ServerMessage);
    await act(async () => {});
    expect(select).toHaveValue('1d');
    expect(screen.queryByRole('alert')).toBeNull();
    // Saved: the choice stays while the daemon reads the board again, then the board comes back with it and the archive is read again.
    await userEvent.selectOptions(select, '12h');
    f.emit({ type: 'openrig.archiveAfterSet', requestId: f.last('openrig.archiveAfter')!.requestId, machineId: 'local', ok: true, archiveAfterMs: DAY / 2 } as ServerMessage);
    await act(async () => {});
    expect(select).toHaveValue('12h');
    f.board([WORKING], { archiveAfterMs: DAY / 2, requestId: undefined as never });
    expect(select).toHaveValue('12h');
    expect(f.of('openrig.archive')).toHaveLength(2);
  });

  it('a daemon without the setting offers no delay; one without the archive says it is too old', async () => {
    const { f } = mount(); f.board([WORKING]);
    await userEvent.click(archiveButton());
    f.archived({ error: 'outdated' });
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent(/ancien/);
  });
});

describe('the « Autorisation » raised by an auto-mode refusal (#196, docs/mockups/ledge-openrig-auto-denied.md)', () => {
  const CMD = 'rm -rf apps/relay/dist && pnpm --filter @paradow/ledge-relay build';
  const DENIED = card('d1', { column: 'mine', kind: 'permission', title: 'Relais : build propre', holder: { seat: 'dev-back@ledge-dev', activity: 'idle' },
    waitsOn: { kind: 'question', text: `Bash : ${CMD}` },
    denied: { tool: 'Bash', text: CMD, reason: 'Deleting build output outside the task scope', at: ago(2),
      earlier: [{ tool: 'Bash', text: 'rm -rf dist', at: ago(5) }, { tool: 'Edit', text: 'apps/relay/package.json', reason: 'Protected file', at: ago(4) }] } });
  const SEAT = { id: 'sess-back', name: 'dev-back', tool: 'claude', cwd: '/w', title: 'dev-back', tmuxSession: 'dev-back@ledge-dev', rig: { seat: 'dev-back@ledge-dev' }, state: 'idle', helpers: [], startedAt: ago(30), lastActivityAt: ago(2), source: 'openrig' };
  const view = (f: ReturnType<typeof fake>, dispatch: ReturnType<typeof vi.fn>, o: { sessions?: unknown[]; asks?: HumanAsk[]; lang?: 'fr' | 'en' } = {}) => render(
    <LangProvider lang={o.lang ?? 'fr'}><OpenRigView projects={null} notify={() => {}} client={f.client} machines={[machine()]} machine="local" section="missions" sessions={(o.sessions ?? []) as never}
      asks={(o.asks ?? []).map(a => ({ ...a, machineId: 'local' }))} output={[]} dispatch={dispatch as never} onTab={vi.fn()} onLaunch={vi.fn()}
      answer={vi.fn(async () => ({ ok: true, outcome: 'answered' })) as never} /></LangProvider>);

  it('the card: « Autorisation » with the « mode auto » mark, the tool and the whole action (cut by CSS only), the reason', () => {
    const f = fake(); view(f, vi.fn()); f.board([DENIED, QUESTION]);
    const c = cardOf('Relais : build propre');
    expect(c).toHaveClass('dn');
    expect(c).toHaveTextContent('Autorisation');
    expect(within(c).getByTitle(/Levée par Ledge/)).toHaveTextContent('mode auto');
    expect(within(c).getByText(CMD).tagName).toBe('CODE');
    expect(within(c).getByTitle(`Bash · ${CMD}`)).toBeTruthy();
    expect(c).toHaveTextContent('Raison : Deleting build output outside the task scope');
    // A seat-raised card has no mark.
    expect(cardOf('Miniatures au premier scan')).not.toHaveTextContent('mode auto');
  });
  it('the seat also asked: its ask leads, with no mark; the drawer shows the refusal above the ask, without « ne t’a rien demandé »', async () => {
    const f = fake();
    const both = { ...DENIED, kind: 'permission' as const, asks: ['ask-1'], waitsOn: { kind: 'question' as const, text: 'Puis-je vider dist ?', qitemId: 'ask-1' } };
    view(f, vi.fn(), { asks: [ask('ask-1', { kind: 'permission' as never, questions: [{ id: 'q1', question: 'Puis-je vider dist ?', options: [{ id: 'yes', label: 'Oui', recommended: false }], answer: null }] })] });
    f.board([both]);
    const c = cardOf('Relais : build propre');
    expect(c).not.toHaveClass('dn');
    expect(c).not.toHaveTextContent('mode auto');
    expect(c).toHaveTextContent('Puis-je vider dist ?');
    await userEvent.click(c);
    const drawer = screen.getByRole('complementary', { name: /Relais/ });
    expect(drawer).toHaveTextContent('Le mode auto a refusé');
    expect(drawer).not.toHaveTextContent('ne t’a rien demandé');
    const block = drawer.querySelector('.dn-block')!, theAsk = drawer.querySelector('.orb-ask')!;
    expect(block.compareDocumentPosition(theAsk) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(drawer).getByRole('radio', { name: 'Répondre' })).toHaveAttribute('aria-checked', 'true');
  });
  it('the drawer: the whole action, the earlier refusals folded, the seat asked nothing, its session opens; the field starts on « Dire maintenant »', async () => {
    const f = fake(), dispatch = vi.fn(); view(f, dispatch, { sessions: [SEAT] }); f.board([DENIED]);
    await userEvent.click(cardOf('Relais : build propre'));
    const drawer = screen.getByRole('complementary', { name: /Relais/ });
    expect(within(drawer).getByText(CMD).tagName).toBe('PRE');
    expect(drawer).toHaveTextContent('dev-back ne t’a rien demandé : son tour s’est arrêté sur ce refus');
    expect(drawer).not.toHaveTextContent('rm -rf dist');
    await userEvent.click(within(drawer).getByRole('button', { name: '+2 autres refus avant' }));
    expect(drawer).toHaveTextContent('rm -rf dist');
    expect(drawer).toHaveTextContent('Raison : Protected file');
    expect(within(drawer).getByRole('button', { name: 'Masquer les refus d’avant' })).toHaveAttribute('aria-expanded', 'true');
    expect(drawer).toHaveTextContent('Son terminal : tu y accordes l’action, ou tu lui dis de faire autrement.');
    await userEvent.click(within(drawer).getByRole('button', { name: 'Ouvrir la session de dev-back' }));
    expect(dispatch).toHaveBeenCalledWith({ type: 'open', id: 'sess-back' });
    const modes = within(drawer).getByRole('group', { name: 'Répondre' });
    expect(within(modes).getAllByRole('radio').map(b => b.textContent)).not.toContain('Répondre');
    expect(within(modes).getByRole('radio', { name: 'Dire maintenant' })).toHaveAttribute('aria-checked', 'true');
  });
  it('Ledge doesn’t see the seat’s session: the button is greyed and says to write below', async () => {
    const f = fake(); view(f, vi.fn()); f.board([DENIED]);
    await userEvent.click(cardOf('Relais : build propre'));
    const drawer = screen.getByRole('complementary', { name: /Relais/ });
    expect(within(drawer).getByRole('button', { name: 'Ouvrir la session de dev-back' })).toBeDisabled();
    expect(drawer).toHaveTextContent('Ledge ne voit pas la session de dev-back sur cette machine. Écris-lui ci-dessous : « Dire maintenant » tape ton message dans son terminal.');
  });
  it('English', async () => {
    const f = fake(); view(f, vi.fn(), { lang: 'en' }); f.board([{ ...DENIED, denied: { ...DENIED.denied!, earlier: [DENIED.denied!.earlier![0]!] } }]);
    const c = cardOf('Relais : build propre');
    expect(within(c).getByTitle(/Raised by Ledge/)).toHaveTextContent('auto mode');
    expect(c).toHaveTextContent('Reason: Deleting build output');
    await userEvent.click(c);
    const drawer = screen.getByRole('complementary', { name: /Relais/ });
    expect(drawer).toHaveTextContent('Auto mode refused');
    expect(within(drawer).getByRole('button', { name: '+1 earlier refusal' })).toBeTruthy();
    expect(drawer).toHaveTextContent('dev-back asked you nothing');
  });
});
