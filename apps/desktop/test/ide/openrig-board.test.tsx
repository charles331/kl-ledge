import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { DaemonClient, MachineState } from '@ledge/fleet';
import type { BoardCard, ClientMessage, GateStatus, HumanAsk, OpenRigCardDetail, OpenRigState, ServerMessage, Session } from '@ledge/protocol';
import { LangProvider } from '../../src/i18n/lang';
import { OpenRigRail } from '../../src/ide/openrig/OpenRigRail';
import { OpenRigView } from '../../src/ide/openrig/OpenRigView';
import { QUIET_MS } from '../../src/ide/openrig/missions/model';
import { answeredCount, forgetShownAsks } from '../../src/ide/openrig/missions/shownAsk';

beforeEach(() => { localStorage.clear(); forgetShownAsks(); });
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
    board: (cards: BoardCard[], o: { gate?: Partial<GateStatus>; openrig?: 'ok' | 'unreachable'; requestId?: string; archiveAfterMs?: number; missions?: Array<{ id: string; title: string }>; /** Fields of a newer daemon. */ extra?: Record<string, unknown> } = {}) => emit({
      type: 'openrig.boardChanged', ...(o.requestId === undefined ? { requestId: last('openrig.board')!.requestId } : {}), machineId: 'local',
      openrig: o.openrig ?? 'ok', gate: { state: 'ready', isDefault: true, appAnswers: true, lastEventAt: new Date(Date.now() - 4000).toISOString(), ...o.gate },
      coordinator: { seat: 'coord-agent@ledge', state: 'ready', activity: 'running', handling: 2 },
      missions: o.missions ?? [{ id: 'hold-lot-1', title: 'Hold · lot 1' }], cards, ...(o.archiveAfterMs !== undefined ? { archiveAfterMs: o.archiveAfterMs } : {}), ...o.extra
    } as ServerMessage),
    /** The answer to the last `openrig.archive`. */
    archived: (o: Record<string, unknown>) => emit({ type: 'openrig.archived', requestId: last('openrig.archive')!.requestId, machineId: 'local', cards: [], ...o } as ServerMessage)
  };
}
const machine = (o: Record<string, unknown> = {}) => ({ id: 'local', label: 'Laptop', ready: true, status: 'open', recents: [], sessions: [], launcher: null,
  daemon: { version: '0.81.0', install: 'npm', systemd: true, openrigBoard: true, openrigTasks: true }, ...o }) as unknown as MachineState;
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

function mount(o: { machine?: MachineState; asks?: HumanAsk[]; state?: OpenRigState; answer?: ReturnType<typeof vi.fn>; sessions?: Session[]; card?: string; row?: string } = {}) {
  const f = fake(), dispatch = vi.fn();
  const answer = o.answer ?? vi.fn(async (_m: string, qitemId: string) => ({ type: 'openrig.answered', requestId: 'r', qitemId, ok: true, outcome: 'answered' }));
  const view = (asks: HumanAsk[], sessions = o.sessions ?? []) => <LangProvider lang="fr"><OpenRigView projects={null} notify={() => {}} client={f.client} machines={[o.machine ?? machine()]} machine="local" section="missions" card={o.card} row={o.row}
    sessions={sessions} asks={asks.map(a => ({ ...a, machineId: 'local' }))} output={[]} dispatch={dispatch} onTab={vi.fn()} onLaunch={vi.fn()} answer={answer as never} /></LangProvider>;
  const r = render(view(o.asks ?? []));
  /** The person's asks as a later `openrig.asksChanged` gives them. */
  const asksNow = (asks: HumanAsk[]) => act(() => { r.rerender(view(asks)); });
  /** The sessions Ledge follows, as they are later. */
  const sessionsNow = (sessions: Session[]) => act(() => { r.rerender(view(o.asks ?? [], sessions)); });
  return { f, dispatch, answer, r, asksNow, sessionsNow };
}
const region = () => screen.getByRole('region', { name: 'Missions' });
/** A card opens by its « Détails » button, stretched over it; the card itself is what holds its texts. */
const hitOf = (title: string) => screen.getByRole('button', { name: new RegExp(`^Détails : .*${title}`) });
const cardOf = (title: string) => hitOf(title).closest<HTMLElement>('.kc')!;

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
  it('four columns and no row per mission, each card in its column; a waiting line only on a card that waits (#217)', () => {
    const m = mount(); m.f.board([QUESTION, WORKING, STALLED, DONE]);
    const heads = screen.getAllByRole('columnheader').map(h => h.textContent);
    expect(heads.map(h => h?.replace(/\d.*$/, ''))).toEqual(['À toi', 'En attente', 'En cours', 'Livré']);
    expect(screen.queryByRole('rowheader')).toBeNull();
    const cells = screen.getAllByRole('gridcell');
    expect(cells.map(c => within(c).queryAllByRole('button').map(b => b.getAttribute('aria-label')))).toEqual([
      ['Détails : Miniatures au premier scan'], ['Détails : Doc d’installation'], ['Détails : Bloc de code qui dépasse'], ['Détails : Saut de ligne']]);
    expect(cardOf('Miniatures au premier scan')).toHaveTextContent('Fusionner la PR #12 maintenant ?');
    expect(cardOf('Bloc de code qui dépasse').querySelector('.kc-w')).toBeNull();
    expect(cardOf('Doc d’installation')).toHaveTextContent('dev-2 ne donne plus signe d’activité.');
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
  it('a card whose agent went silent says « Sans activité »', () => {
    const m = mount(); m.f.board([STALLED]);
    expect(cardOf('Doc d’installation')).toHaveClass('stalled');
    expect(cardOf('Doc d’installation')).toHaveTextContent('Sans activité');
  });
  it('« Masquer les livrées » hides the delivered cards', async () => {
    const m = mount(); m.f.board([WORKING, DONE]);
    expect(cardOf('Saut de ligne')).toBeInTheDocument();
    expect(screen.getAllByRole('columnheader').map(h => h.textContent?.split(/\d/)[0])).toContain('Livré');
    await userEvent.click(screen.getByRole('button', { name: 'Masquer les livrées' }));
    expect(screen.queryByRole('button', { name: /Détails : Saut de ligne/ })).toBeNull();
    // The column goes with its cards, and comes back with the button off.
    expect(screen.getAllByRole('columnheader')).toHaveLength(3);
    expect(screen.queryByRole('columnheader', { name: /^Livré/ })).toBeNull();
    expect(screen.getByRole('grid')).toHaveClass('no-delivered');
    await userEvent.click(screen.getByRole('button', { name: 'Masquer les livrées' }));
    expect(screen.getAllByRole('columnheader')).toHaveLength(4);
    expect(cardOf('Saut de ligne')).toBeInTheDocument();
  });
  it('« Masquer les livrées » is remembered for this machine', async () => {
    const first = mount(); first.f.board([WORKING, DONE]);
    await userEvent.click(screen.getByRole('button', { name: 'Masquer les livrées' }));
    first.r.unmount();
    const again = mount(); again.f.board([WORKING, DONE]);
    expect(screen.getByRole('button', { name: 'Masquer les livrées' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getAllByRole('columnheader')).toHaveLength(3);
  });
  it('the strip, the search, « Archives » and « + Nouvelle demande » stay; the search finds a card by its mission\'s title', async () => {
    const m = mount(); m.f.board([WORKING, STALLED]);
    expect(screen.getByText(/^Passerelle Ledge · relay \(pull\)/)).toBeInTheDocument();
    for (const name of ['Masquer les livrées', 'Archives', '+ Nouvelle demande']) expect(screen.getByRole('button', { name })).toBeInTheDocument();
    await userEvent.type(screen.getByRole('searchbox'), 'hold · lot');
    expect(cardOf('Bloc de code qui dépasse')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Détails : Doc d’installation/ })).toBeNull();
  });
  it('OpenRig stopped, its board never read: « OpenRig est arrêté », as the menu says, not that it does not answer', () => {
    const m = mount();
    const none = (openrig: string) => m.f.emit({ type: 'openrig.boardChanged', requestId: m.f.last('openrig.board')!.requestId, machineId: 'local', openrig, gate: { state: 'unreachable', isDefault: false, appAnswers: false }, missions: [], cards: [] } as ServerMessage);
    none('stopped');
    expect(within(region()).getByRole('status').textContent).toBe('OpenRig est arrêté');
    // Started, but it does not answer: that is said as before.
    none('unreachable');
    expect(within(region()).getByRole('status').textContent).toBe('OpenRig ne répond pas');
  });
  it('OpenRig running but its queue unread, exactly as the daemon answers it: OpenRig does not answer, the machine is not said offline', () => {
    const m = mount();
    m.f.emit({ type: 'openrig.boardChanged', requestId: m.f.last('openrig.board')!.requestId, machineId: 'local', openrig: 'unreachable', missions: [], cards: [],
      gate: { state: 'ready', isDefault: true, appAnswers: true }, archiveAfterMs: 86_400_000 });
    expect(within(region()).getByRole('status').textContent).toBe('OpenRig ne répond pas');
    expect(region()).not.toHaveTextContent('hors ligne');
  });
  it('OpenRig stopped while the board was shown: the archive and a card\'s detail say so too', async () => {
    const m = mount(); m.f.board([WORKING], { archiveAfterMs: 86_400_000 });
    await userEvent.click(hitOf('Bloc de code qui dépasse'));
    m.f.emit({ type: 'openrig.cardDetail', requestId: m.f.last('openrig.card')!.requestId, machineId: 'local', id: 'l2', thread: [], proofs: [], history: [], error: 'stopped' } as ServerMessage);
    expect(within(screen.getByRole('tabpanel', { name: 'Activité' })).getByRole('status').textContent).toBe('OpenRig est arrêté');
    await userEvent.click(screen.getByRole('button', { name: 'Archives' }));
    m.f.archived({ error: 'stopped' });
    expect(within(region()).getByText('OpenRig est arrêté')).toBeInTheDocument();
    expect(within(region()).queryByText('OpenRig ne répond pas')).toBeNull();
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

describe('a card (#217; docs/mockups/ledge-missions-answer.html)', () => {
  const session = (id: string, seat: string, machineId?: string) => ({ id, name: seat, tool: 'claude', cwd: '/w', title: seat, tmuxSession: seat, rig: { seat }, state: 'idle', helpers: [], startedAt: ago(9), lastActivityAt: ago(1), source: 'openrig', ...(machineId ? { machineId } : {}) }) as unknown as Session;
  it('a waiting card\'s agent opens its session on this machine, not the panel', async () => {
    const m = mount({ sessions: [session('far', 'review@hold-dev', 'nas'), session('here', 'review@hold-dev')] });
    m.f.board([QUESTION]);
    const jump = within(cardOf('Miniatures')).getByRole('button', { name: 'Ouvrir la session de review' });
    expect(jump.closest('button button')).toBeNull();
    await userEvent.click(jump);
    expect(m.dispatch).toHaveBeenCalledWith({ type: 'open', id: 'here' });
    expect(screen.queryByRole('complementary')).toBeNull();
  });
  it('without a session Ledge knows, or on a card that moves, the agent is plain text', () => {
    const m = mount({ sessions: [session('dev', 'dev@ledge-dev'), session('far', 'review@hold-dev', 'nas')] });
    m.f.board([QUESTION, WORKING]);
    expect(screen.queryByRole('button', { name: /^Ouvrir la session/ })).toBeNull();
    expect(cardOf('Miniatures')).toHaveTextContent('review hold-dev · t’attend');
    expect(cardOf('Bloc de code')).toHaveTextContent('dev ledge-dev · travaille');
  });
  it('says what was sent, while the agent has not resumed', () => {
    const m = mount();
    const all = [['answered', 'Réponse envoyée'], ['allowed', 'Autorisé une fois'], ['refused', 'Refusé'], ['woken', 'Réveil envoyé'], ['lifted', 'Attente levée']] as const;
    m.f.board(all.map(([what]) => card(what, { column: 'waiting', kind: 'blocked', sent: { at: ago(1), seat: 'dev@ledge-dev', what } })));
    for (const [what, label] of all) {
      expect(cardOf(`Titre ${what}`).querySelector('.kc-sl')).toHaveTextContent(new RegExp(`^${label}`));
      expect(cardOf(`Titre ${what}`)).toHaveTextContent('En attente de la reprise de dev.');
      expect(cardOf(`Titre ${what}`)).toHaveTextContent('dev · en attente');
    }
  });
  it('a card that moves says « En cours » alone, whatever the agent\'s role', () => {
    const m = mount(); m.f.board([card('w', { holder: { seat: 'orch-lead@hold-dev', activity: 'running', step: 'orch.lead' } })]);
    expect(cardOf('Titre w').querySelector('.kc-sl')).toHaveTextContent(/^En cours4 min$/);
  });
  it('the updates badge is named, describes its card and opens it', async () => {
    const m = mount(); m.f.board([card('n', { updates: 2 })]);
    const news = screen.getByRole('img', { name: '2 nouveautés' });
    expect(news).toHaveAttribute('title', '2 nouveautés');
    expect(hitOf('Titre n')).toHaveAccessibleDescription('2 nouveautés');
    await userEvent.click(news);
    expect(screen.getByRole('complementary')).toBeInTheDocument();
  });
  it('a row nobody took says « À prendre »', () => {
    const m = mount(); m.f.board([card('u', { column: 'waiting', kind: 'unclaimed', waitsOn: { kind: 'nobody', text: 'x' } })]);
    expect(cardOf('Titre u')).toHaveTextContent('À prendre');
    expect(cardOf('Titre u')).toHaveTextContent('dev n’a pas encore commencé.');
  });
});

describe('a task without a mission (#217)', () => {
  const LOOSE = card('t1', { title: 'Relire le format du fichier CSV', loose: true, holder: { seat: 'qa@ledge-dev', activity: 'running' } });
  const OTHER = card('t2', { title: 'Nom du fichier exporté', loose: true });
  const badge = (title = 'Relire le format') => within(cardOf(title)).getByRole('button', { name: /^Sans mission/ });
  const select = () => screen.getByRole('combobox', { name: 'Mission' });
  const submit = () => screen.getByRole('button', { name: 'Rattacher' });
  const answered = (m: ReturnType<typeof mount>, o: Record<string, unknown>) => {
    m.f.emit({ type: 'openrig.attached', requestId: m.f.last('openrig.attach')!.requestId, machineId: 'local', ...o } as ServerMessage);
    return act(async () => {});
  };
  const opened = async () => { const m = mount(); m.f.board([LOOSE, WORKING]); await userEvent.click(badge()); return m; };

  it('« Sans mission » opens the choice in the card, not the panel, with nothing chosen', async () => {
    await opened();
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(badge()).toHaveAttribute('aria-expanded', 'true');
    expect(cardOf('Relire le format')).toContainElement(select());
    expect(select()).toHaveValue('');
    expect(select()).toHaveFocus();
    expect(within(select()).getAllByRole('option').map(o => o.textContent)).toEqual(['Choisir une mission…', 'Hold · lot 1', 'Nouvelle mission']);
    expect(cardOf('Relire le format')).toHaveTextContent('Définitif : OpenRig ne permet pas de le retirer.');
    expect(within(cardOf('Bloc de code')).queryByText(/Sans mission/)).toBeNull();
  });
  it('« Rattacher » with nothing chosen sends nothing', async () => {
    const m = await opened();
    await userEvent.click(submit());
    expect(m.f.of('openrig.attach')).toEqual([]);
  });
  it('« Annuler » and Escape close it, and the badge has the focus again', async () => {
    await opened();
    await userEvent.click(screen.getByRole('button', { name: 'Annuler' }));
    expect(screen.queryByRole('combobox', { name: 'Mission' })).toBeNull();
    expect(badge()).toHaveFocus();
    await userEvent.click(badge());
    const above = vi.fn(); window.addEventListener('keydown', above);
    await userEvent.keyboard('{Escape}');
    window.removeEventListener('keydown', above);
    expect(screen.queryByRole('combobox', { name: 'Mission' })).toBeNull();
    expect(badge()).toHaveFocus();
    expect(above).not.toHaveBeenCalled();
  });
  it('sends the mission chosen, buttons off meanwhile, then closes and leaves the card to the next board', async () => {
    const m = await opened();
    await userEvent.selectOptions(select(), 'hold-lot-1');
    await userEvent.click(submit());
    expect(m.f.of('openrig.attach')).toEqual([expect.objectContaining({ machineId: 'local', qitemId: 't1', mission: 'hold-lot-1' })]);
    expect(submit()).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Annuler' })).toBeDisabled();
    await userEvent.click(submit());
    expect(m.f.of('openrig.attach')).toHaveLength(1);
    await answered(m, { ok: true, mission: 'hold-lot-1' });
    expect(screen.queryByRole('combobox', { name: 'Mission' })).toBeNull();
    expect(badge()).toBeInTheDocument();
    expect(region()).toHaveTextContent('Tâche rattachée à « Hold · lot 1 ».');
  });
  it('« Nouvelle mission » sends none', async () => {
    const m = await opened();
    await userEvent.selectOptions(select(), 'Nouvelle mission');
    await userEvent.click(submit());
    expect(m.f.last('openrig.attach')!.mission).toBeNull();
    await answered(m, { ok: true, mission: 'ledge-relire' });
    expect(region()).toHaveTextContent('Mission « Relire le format du fichier CSV » créée.');
  });
  it('a refusal says why, and the choice stays', async () => {
    const m = await opened();
    await userEvent.selectOptions(select(), 'hold-lot-1');
    for (const [error, text] of [['already', 'Cette tâche a déjà une mission.'], ['unreachable', 'Pas envoyé : OpenRig ne répond pas'], ['invalid', 'Pas envoyé : identifiant de mission invalide']]) {
      await userEvent.click(submit());
      await answered(m, { ok: false, error });
      expect(screen.getByRole('alert').textContent).toBe(text);
      expect(select()).toHaveValue('hold-lot-1');
      expect(submit()).toBeEnabled();
    }
  });
  it('a board pushed meanwhile keeps the form and its choice, even when the card changes column', async () => {
    const m = await opened();
    await userEvent.selectOptions(select(), 'hold-lot-1');
    m.f.board([{ ...LOOSE, column: 'waiting', kind: 'stalled' }, WORKING]);
    expect(select()).toHaveValue('hold-lot-1');
    expect(select()).toHaveFocus();
    // The mission chosen is over: back to « Choisir une mission… », never to another.
    m.f.board([LOOSE], { missions: [{ id: 'other', title: 'Autre' }] });
    expect(select()).toHaveValue('');
    m.f.board([{ ...LOOSE, loose: undefined, mission: 'other' }], { missions: [{ id: 'other', title: 'Autre' }] });
    expect(screen.queryByRole('combobox', { name: 'Mission' })).toBeNull();
    m.f.board([LOOSE]);
    expect(screen.queryByRole('combobox', { name: 'Mission' })).toBeNull();
  });
  it('« déjà une mission » stays said once the board read after it has closed the form', async () => {
    const m = await opened();
    await userEvent.selectOptions(select(), 'hold-lot-1');
    await userEvent.click(submit());
    await answered(m, { ok: false, error: 'already' });
    m.f.board([WORKING]);
    expect(screen.queryByRole('combobox', { name: 'Mission' })).toBeNull();
    expect(region()).toHaveTextContent('Cette tâche a déjà une mission.');
    m.f.board([WORKING]);
    expect(region()).toHaveTextContent('Cette tâche a déjà une mission.');
  });
  it('« déjà une mission » is said even when that board came before the answer', async () => {
    const m = await opened();
    await userEvent.selectOptions(select(), 'hold-lot-1');
    await userEvent.click(submit());
    m.f.board([WORKING]);
    expect(region()).not.toHaveTextContent('Cette tâche a déjà une mission.');
    await answered(m, { ok: false, error: 'already' });
    expect(region()).toHaveTextContent('Cette tâche a déjà une mission.');
  });
  it('the open panel follows its card into the mission, once the pushed board has it', async () => {
    const m = mount(); m.f.board([LOOSE, WORKING]);
    await userEvent.click(hitOf('Relire le format'));
    await userEvent.click(badge());
    await userEvent.selectOptions(select(), 'hold-lot-1');
    await userEvent.click(submit());
    await answered(m, { ok: true, mission: 'hold-lot-1' });
    expect(screen.getByRole('complementary', { name: /Relire le format/ })).toBeInTheDocument();
    m.f.board([WORKING]);
    expect(screen.getByRole('complementary', { name: /Bloc de code/ })).toBeInTheDocument();
    expect(region()).toHaveTextContent('Tâche rattachée à « Hold · lot 1 ».');
  });
  it('the board that files the task without its mission\'s card ends the follow: a later one opens nothing', async () => {
    const m = mount(); m.f.board([LOOSE, WORKING]);
    await userEvent.click(hitOf('Relire le format'));
    await userEvent.click(badge());
    await userEvent.selectOptions(select(), 'hold-lot-1');
    await userEvent.click(submit());
    await answered(m, { ok: true, mission: 'hold-lot-1' });
    m.f.board([LOOSE]);
    expect(screen.getByRole('complementary')).toBeInTheDocument();
    m.f.board([]);
    expect(screen.queryByRole('complementary')).toBeNull();
    m.f.board([WORKING]);
    expect(screen.queryByRole('complementary')).toBeNull();
  });
  it('a new mission\'s card, under another id, is followed too; a panel closed meanwhile stays closed', async () => {
    for (const close of [false, true]) {
      const m = mount(); m.f.board([LOOSE]);
      await userEvent.click(hitOf('Relire le format'));
      await userEvent.click(badge());
      await userEvent.selectOptions(select(), 'Nouvelle mission');
      await userEvent.click(submit());
      if (close) await userEvent.click(within(screen.getByRole('complementary')).getByRole('button', { name: 'Fermer' }));
      const made = card('mission:ledge-relire', { title: 'Relire le format du fichier CSV', mission: 'ledge-relire' });
      m.f.board([made], { missions: [{ id: 'ledge-relire', title: made.title }] });
      await answered(m, { ok: true, mission: 'ledge-relire' });
      if (close) expect(screen.queryByRole('complementary')).toBeNull();
      else expect(m.f.last('openrig.card')!.id).toBe('mission:ledge-relire');
      m.r.unmount();
    }
  });
  it('an agent files the task while the person writes in its panel: the panel follows the row, words and focus kept', async () => {
    const m = mount(), row = { ...LOOSE, row: 't1' }; m.f.board([row]);
    await userEvent.click(hitOf('Relire le format'));
    const field = () => within(screen.getByRole('complementary')).getByRole('textbox', { name: 'Écrire à l’agent' });
    await userEvent.type(field(), 'Pense aux dates');
    const made = card('mission:csv', { title: row.title, mission: 'csv', row: 't1', holder: row.holder! });
    m.f.board([WORKING, made]);
    expect(field()).toHaveValue('Pense aux dates');
    expect(field()).toHaveFocus();
    expect(m.f.last('openrig.card')!.id).toBe('mission:csv');
    m.f.board([WORKING, { ...made, since: ago(1) }]);
    expect(field()).toHaveValue('Pense aux dates');
    await userEvent.type(field(), '{Enter}');
    expect(m.f.of('openrig.note')).toEqual([expect.objectContaining({ qitemId: 'mission:csv', text: 'Pense aux dates' })]);
    // Another card is another panel.
    await userEvent.click(hitOf('Bloc de code'));
    expect(field()).toHaveValue('');
    // Closed, it stays closed.
    await userEvent.click(within(screen.getByRole('complementary')).getByRole('button', { name: 'Fermer' }));
    m.f.board([row]);
    expect(screen.queryByRole('complementary')).toBeNull();
  });
  describe('the task joins a mission whose card another task decides, while the person writes in its panel', () => {
    const LONE = { ...LOOSE, row: 't1' }, THEIRS = { ...WORKING, row: 'other' };
    const field = () => within(screen.getByRole('complementary')).getByRole('textbox', { name: 'Écrire à l’agent' });
    const writing = async () => {
      const m = mount(); m.f.board([LONE]);
      await userEvent.click(hitOf('Relire le format'));
      await userEvent.type(field(), 'Pense aux dates');
      return m;
    };

    it('the machine says which card shows it: the same panel goes on there, words and focus kept', async () => {
      const m = await writing();
      m.f.board([THEIRS]);
      expect(field()).toHaveValue('Pense aux dates');
      expect(m.f.last('openrig.archive')).toMatchObject({ showing: 't1' });
      m.f.archived({ cards: [], total: 0, shows: 'l2' });
      expect(screen.getByRole('complementary')).toHaveAccessibleName('Carte : Bloc de code qui dépasse');
      expect(field()).toHaveValue('Pense aux dates');
      expect(field()).toHaveFocus();
      expect(m.f.last('openrig.card')!.id).toBe('l2');
      expect(screen.getByRole('button', { name: 'Archives' })).toHaveAttribute('aria-pressed', 'false');
    });
    it('its card comes with the next board only', async () => {
      const m = await writing();
      m.f.board([OTHER]);
      m.f.archived({ cards: [], total: 0, shows: 'l2' });
      expect(field()).toHaveValue('Pense aux dates');
      m.f.board([OTHER, THEIRS]);
      expect(screen.getByRole('complementary')).toHaveAccessibleName('Carte : Bloc de code qui dépasse');
      expect(field()).toHaveValue('Pense aux dates');
    });
    it('the person\'s own « Rattacher » keeps the words too', async () => {
      const m = mount(); m.f.board([LONE, THEIRS]);
      await userEvent.click(hitOf('Relire le format'));
      await userEvent.type(field(), 'Pense aux dates');
      await userEvent.click(badge());
      await userEvent.selectOptions(select(), 'hold-lot-1');
      await userEvent.click(submit());
      await answered(m, { ok: true, mission: 'hold-lot-1' });
      m.f.board([THEIRS]);
      expect(screen.getByRole('complementary')).toHaveAccessibleName('Carte : Bloc de code qui dépasse');
      expect(field()).toHaveValue('Pense aux dates');
    });
    it('on no card any more (it ended), or closed by the person: the panel closes, says nothing, and no later board opens one', async () => {
      for (const how of ['ended', 'closed', 'never'] as const) {
        const m = await writing();
        m.f.board([OTHER]);
        if (how === 'closed') await userEvent.click(within(screen.getByRole('complementary')).getByRole('button', { name: 'Fermer' }));
        else m.f.archived({ cards: [card('t1', { column: 'delivered', kind: 'delivered' })], total: 1, ...(how === 'never' ? { shows: 'l2' } : {}) });
        if (how === 'never') { m.f.board([OTHER]); m.f.board([OTHER]); }
        expect(screen.queryByRole('complementary'), how).toBeNull();
        m.f.board([OTHER, LONE, THEIRS]);
        expect(screen.queryByRole('complementary'), how).toBeNull();
        expect(region(), how).not.toHaveTextContent('ligne introuvable');
        expect(screen.getByRole('grid')).toBeInTheDocument();
        m.r.unmount();
      }
    });
  });
  it('one form at a time: another badge takes it over', async () => {
    const m = mount(); m.f.board([OTHER, LOOSE]);
    await userEvent.click(badge());
    await userEvent.click(badge('Nom du fichier'));
    expect(cardOf('Nom du fichier')).toContainElement(select());
    expect(select()).toHaveFocus();
    expect(badge()).toHaveAttribute('aria-expanded', 'false');
  });
  it('a machine that cannot attach: the badge is plain text', () => {
    const m = mount({ machine: machine({ daemon: { version: '0.83.0', install: 'npm', systemd: true, openrigBoard: true } }) }); m.f.board([LOOSE]);
    expect(within(cardOf('Relire le format')).getByText('Sans mission')).toBeInTheDocument();
    expect(within(cardOf('Relire le format')).queryByRole('button', { name: /^Sans mission/ })).toBeNull();
  });
});

describe('the mission panel (#217; docs/mockups/ledge-missions-answer.html)', () => {
  type Detail = Partial<Omit<OpenRigCardDetail, 'type' | 'requestId' | 'machineId' | 'id'>>;
  /** The panel's own « now », in local time so that the clock it shows does not depend on the machine's zone. The rows below are dated from
   *  it and not from the real day: they are built before the tests set the clock. */
  const NOW = new Date(2026, 11, 22, 10, 6);
  const at = (h: number, min: number, daysAgo = 0) => { const d = new Date(NOW); d.setDate(d.getDate() - daysAgo); d.setHours(h, min, 0, 0); return d.toISOString(); };
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOW); });
  afterEach(() => { vi.useRealTimers(); });
  const MISSION = (o: Partial<BoardCard> = {}) => card('m1', { title: 'Export CSV des rapports', mission: 'ledge-export', lead: 'pilot-lead@ledge-dev', row: 'qitem-run', holder: { seat: 'dev-front@ledge-dev', activity: 'running', step: 'dev.front' }, ...o });
  const TASKS: NonNullable<Detail['tasks']> = [
    { id: 'qitem-mine', title: 'Tester l’envoi dans Chrome', seat: 'dev-back@ledge-dev', state: 'mine', kind: 'question', at: at(10, 5), text: 'Autoriser Chrome ?' },
    { id: 'qitem-run', title: 'Ajouter le bouton d’export', seat: 'dev-front@ledge-dev', state: 'running', kind: 'working', at: at(10, 2), text: 'Bouton dans la barre des rapports.' },
    { id: 'qitem-wait', title: 'Relire la migration', seat: 'review-qa@ledge-dev', state: 'waiting', kind: 'held', at: at(10, 0), text: 'la CI' },
    { id: 'qitem-done', title: 'Définir le format du fichier', seat: 'dev-back@ledge-dev', state: 'done', kind: 'delivered', at: at(9, 30), text: 'Séparateur point-virgule.' },
    { id: 'qitem-off', title: 'Export PDF', seat: 'dev-back@ledge-dev', state: 'canceled', kind: 'canceled', at: at(9, 10, 1) }
  ];
  const DETAIL: Detail = {
    thread: [
      { at: at(9, 20), by: 'pilot-lead@ledge-dev', text: 'Ajouter le bouton d’export', kind: 'handoff' },
      { at: at(9, 30), by: 'dev-front@ledge-dev', text: 'Je commence\npar la barre.', kind: 'note' },
      { at: at(9, 40), by: 'ledge@external', text: 'Pense aux dates.', kind: 'note' },
      { at: at(9, 50), by: 'dev-front@ledge-dev', text: 'Quel séparateur ?', kind: 'ask' },
      { at: at(9, 51), by: 'ledge@external', text: 'Point-virgule', kind: 'answer' }
    ],
    history: [
      { at: at(9, 0, 1), from: 'ledge@external', to: 'pilot-lead@ledge-dev', state: 'handed-off' },
      { at: at(9, 20), from: 'pilot-lead@ledge-dev', to: 'dev-front@ledge-dev', state: 'in-progress' }
    ],
    proofs: [], tasks: TASKS,
    request: { at: at(9, 0, 1), text: 'Exporter les rapports en CSV.', followups: [{ at: at(9, 10), text: 'Avec les dates.' }], answers: [{ at: at(9, 51), question: 'Quel séparateur ?', text: 'Point-virgule' }] }
  };
  const answerDetail = (m: ReturnType<typeof mount>, id: string, d: Detail) => m.f.emit({ type: 'openrig.cardDetail', requestId: m.f.last('openrig.card')!.requestId, machineId: 'local', id, thread: [], proofs: [], history: [], ...d } as ServerMessage);
  const panel = () => screen.getByRole('complementary');
  const tab = (name: string) => within(panel()).getByRole('tab', { name });
  const page = () => within(panel()).getByRole('tabpanel');
  const heads = () => within(page()).queryAllByRole('heading').map(h => h.textContent);
  /** The panel of one card, its detail read. */
  const open = async (c: BoardCard = MISSION(), d: Detail | null = DETAIL, o: Parameters<typeof mount>[0] = {}) => {
    const m = mount(o); m.f.board([c]);
    await userEvent.click(hitOf(c.title));
    if (d) answerDetail(m, c.id, d);
    return m;
  };
  const events = () => [...page().querySelectorAll('.orb-event')].map(e => `${e.querySelector('time')!.textContent}|${e.querySelector('time')!.nextElementSibling!.textContent}`);

  it('the head: « Missions › <état> », the title once, its lead, and what its agent last said', async () => {
    await open();
    expect(panel().querySelector('.orb-crumb')).toHaveTextContent(/^Missions ?› ?En cours$/);
    expect(within(panel()).getAllByText('Export CSV des rapports')).toHaveLength(1);
    expect(within(panel()).getByRole('heading', { level: 3 })).toHaveTextContent('Export CSV des rapports');
    expect(panel()).toHaveTextContent('Responsable · pilot-lead');
    expect(panel().querySelector('.orb-sum')).toHaveTextContent('Je commence par la barre.');
  });
  it('a running or a delivered card says its one fact, and its panel the same; without one, nothing', async () => {
    const fact = 'Bouton posé, reste le format';
    await open(MISSION({ fact }), { tasks: [] });
    expect(hitOf('Export CSV des rapports').parentElement!.querySelector('.kc-w')).toHaveTextContent(fact);
    expect(panel().querySelector('.orb-sum')).toHaveTextContent(fact);
    cleanup();
    const m = mount(); m.f.board([MISSION({ column: 'delivered', kind: 'delivered', fact }), card('t2', { title: 'Sans fait' })]);
    expect(hitOf('Export CSV des rapports').parentElement!.querySelector('.kc-w')).toHaveTextContent(fact);
    expect(hitOf('Sans fait').parentElement!.querySelector('.kc-w')).toBeNull();
  });
  it('a loose task: « Sans mission · créée par <seat> », no request, and nothing to attach it in the panel', async () => {
    await open(card('t1', { title: 'Relire le format', loose: true }), { tasks: [], history: [{ at: at(10, 1), from: 'dev-back@ledge-dev', to: 'review-qa@ledge-dev', state: 'in-progress' }] });
    expect(panel()).toHaveTextContent('Sans mission · créée par dev-back');
    expect(within(panel()).queryByRole('button', { name: /Sans mission|Rattacher/ })).toBeNull();
    expect(events()).toEqual(['10:01|dev-back crée la tâche pour review-qa.']);
    expect(page()).not.toHaveTextContent(/Voir toutes les tâches/);
    await userEvent.click(tab('Demande'));
    expect(page()).toHaveTextContent('Aucune demande liée : cette tâche n’a pas de mission.');
  });
  it('what waits is said under the title: the wait, an agent not back yet, a task nobody took', async () => {
    for (const [c, text] of [[HELD, 'Attend la CI'], [card('s', { column: 'waiting', kind: 'blocked', sent: { at: ago(1), seat: 'dev@ledge-dev', what: 'answered' } }), 'En attente de la reprise de dev.'],
      [STALLED, 'dev-2 ne donne plus signe d’activité.']] as const) {
      const m = await open(c, {});
      expect(panel().querySelector('.orb-sum')).toHaveTextContent(text);
      m.r.unmount();
    }
  });
  it('real tabs, Activité first: the arrows, Home and End move along them, each names its panel', async () => {
    await open();
    expect(within(panel()).getAllByRole('tab').map(x => x.textContent)).toEqual(['Activité', 'Livrables', 'Demande']);
    expect(tab('Activité')).toHaveAttribute('aria-selected', 'true');
    expect(page()).toHaveAccessibleName('Activité');
    expect(document.getElementById(tab('Activité').getAttribute('aria-controls')!)).toBe(page());
    act(() => tab('Activité').focus());
    for (const [key, name] of [['{ArrowRight}', 'Livrables'], ['{ArrowRight}', 'Demande'], ['{ArrowRight}', 'Activité'], ['{ArrowLeft}', 'Demande'], ['{Home}', 'Activité'], ['{End}', 'Demande']] as const) {
      await userEvent.keyboard(key);
      expect(tab(name)).toHaveFocus();
      expect(tab(name)).toHaveAttribute('aria-selected', 'true');
      expect(page()).toHaveAccessibleName(name);
    }
    expect(within(panel()).getAllByRole('tab').filter(x => x.tabIndex === 0)).toEqual([tab('Demande')]);
  });
  it('« En ce moment » names the agents at work, and is absent when none is', async () => {
    const m = await open();
    expect(heads()).toEqual(['En ce moment', 'Historique']);
    expect(page().querySelector('.orb-doing')).toHaveTextContent('dev-frontAjouter le bouton d’export');
    m.r.unmount();
    await open(MISSION(), { ...DETAIL, tasks: TASKS.filter(x => x.state !== 'running') });
    expect(heads()).toEqual(['Historique']);
  });
  it('« Historique » newest first: comments, questions, answers and handoffs with their titles, the day when it is not today', async () => {
    await open();
    expect(events()).toEqual([
      '09:51|Tu réponds : « Point-virgule ».', '09:50|dev-front te demande : « Quel séparateur ? »', '09:40|Toi : Pense aux dates.', '09:30|dev-front : Je commence\npar la barre.',
      '09:20|pilot-lead confie « Ajouter le bouton d’export » à dev-front.', '21/12 09:00|Tu confies « Export CSV des rapports » à pilot-lead.']);
  });
  it('a question on its own card is a question, never work handed to the person', async () => {
    const q = (o: Partial<BoardCard> = {}) => card('qitem-ask', { column: 'mine', kind: 'question', title: 'Choisir le nom', asks: ['qitem-ask'], holder: { seat: 'pilot-lead@ledge-dev' }, ...o });
    // As the daemon answers: the question's own row is the history.
    const row = { at: at(9, 0), from: 'pilot-lead@ledge-dev', to: 'ledge@external', state: 'pending', title: 'Choisir le nom' };
    const m = await open(q(), { tasks: [], history: [row], thread: [{ at: at(9, 0), by: 'pilot-lead@ledge-dev', text: 'Quel nom pour l’export ?', kind: 'ask' }] });
    expect(events()).toEqual(['09:00|pilot-lead te demande : « Quel nom pour l’export ? »']);
    m.r.unmount();
    // In a mission, once the asks no longer list it: its title asks, and the thread's handoff is the same row.
    await open(MISSION(), { ...DETAIL, thread: [{ at: at(9, 0), by: 'pilot-lead@ledge-dev', text: 'Choisir le nom', kind: 'handoff' }], history: [{ ...DETAIL.history![0]!, title: 'Export CSV' }, row] });
    expect(events()).toEqual(['09:00|pilot-lead te demande : « Choisir le nom »', '21/12 09:00|Tu confies « Export CSV » à pilot-lead.']);
  });
  it('a rerouted task: who it was first given to, then each move at its own time; no recipient when the journal does not say it', async () => {
    const row = { at: at(9, 20), from: 'pilot-lead@ledge-dev', to: 'review-qa@ledge-dev', state: 'pending', title: 'Relire la migration' };
    const moves = [{ at: at(9, 45), from: 'dev-back@ledge-dev', to: 'review-qa@ledge-dev' }];
    const m = await open(MISSION(), { tasks: [], history: [{ ...row, moves, first: 'dev-back@ledge-dev' }] });
    expect(events()).toEqual(['09:45|« Relire la migration » passe de dev-back à review-qa.', '09:20|pilot-lead confie « Relire la migration » à dev-back.']);
    m.r.unmount();
    await open(MISSION(), { tasks: [], history: [{ ...row, moves }] });
    expect(events()).toEqual(['09:45|« Relire la migration » passe de dev-back à review-qa.', '09:20|pilot-lead confie « Relire la migration ».']);
  });
  it('a move says the reason typed for it, after the sentence', async () => {
    const row = { at: at(9, 20), from: 'pilot-lead@ledge-dev', to: 'review-qa@ledge-dev', state: 'pending', title: 'Relire la migration', first: 'dev-back@ledge-dev' };
    await open(MISSION(), { tasks: [], history: [{ ...row, moves: [{ at: at(9, 45), from: 'dev-back@ledge-dev', to: 'review-qa@ledge-dev', reason: 'dev-back est pris' }] }] });
    expect(events()[0]).toBe('09:45|« Relire la migration » passe de dev-back à review-qa. Raison : dev-back est pris');
  });
  it('a reason typed for a gesture is in « Historique » as the person\'s words', async () => {
    // As the daemon reads the gesture back from the journal.
    await open(MISSION(), { tasks: [], history: [], thread: [{ at: at(10, 5), by: 'ledge@external', text: 'plus utile', kind: 'note' }] });
    expect(events()).toEqual(['10:05|Toi : plus utile']);
  });
  it('a task a seat makes for itself is created, not handed on', async () => {
    await open(MISSION(), { tasks: [], history: [{ at: at(9, 20), from: 'dev-back@ledge-dev', to: 'dev-back@ledge-dev', state: 'in-progress', title: 'Relire la migration' }] });
    expect(events()).toEqual(['09:20|dev-back crée la tâche « Relire la migration ».']);
  });
  it('two parallel tasks: the second one ends, only the card\'s stamp says it, and « En ce moment » no longer names it', async () => {
    const other = { id: 'qitem-2', title: 'Écrire l’aide', seat: 'dev-docs@ledge-dev', state: 'running' as const, kind: 'working' as const, at: at(10, 0) };
    const tasks = [...TASKS, other];
    const m = await open(MISSION({ stamp: 's1' }), { ...DETAIL, tasks });
    expect(page().querySelector('.orb-doing')!.parentElement).toHaveTextContent('dev-docs');
    m.f.board([MISSION({ stamp: 's1' })]);
    expect(m.f.of('openrig.card')).toHaveLength(1);
    m.f.board([MISSION({ stamp: 's2' })]);
    expect(m.f.of('openrig.card')).toHaveLength(2);
    answerDetail(m, 'm1', { ...DETAIL, tasks: [...TASKS, { ...other, state: 'done', kind: 'delivered' }] });
    expect(heads()).toContain('En ce moment');
    expect([...page().querySelectorAll('.orb-doing')].map(e => e.textContent).join()).not.toContain('dev-docs');
  });
  it('a note or a gesture that succeeded reads the detail again; one refused does not', async () => {
    const m = await open(MISSION({ column: 'waiting', kind: 'stalled' }));
    const reads = () => m.f.of('openrig.card').length;
    await userEvent.type(within(panel()).getByRole('textbox'), 'Pense aux dates');
    await userEvent.click(within(panel()).getByRole('button', { name: 'Envoyer' }));
    m.f.emit({ type: 'openrig.noted', requestId: m.f.last('openrig.note')!.requestId, machineId: 'local', ok: false, error: 'refused' } as ServerMessage);
    await act(async () => {});
    expect(reads()).toBe(1);
    await userEvent.click(within(panel()).getByRole('button', { name: 'Envoyer' }));
    m.f.emit({ type: 'openrig.noted', requestId: m.f.last('openrig.note')!.requestId, machineId: 'local', ok: true } as ServerMessage);
    await act(async () => {});
    expect(reads()).toBe(2);
    await userEvent.click(within(panel()).getByRole('button', { name: /Réveiller/ }));
    m.f.emit({ type: 'openrig.unblocked', requestId: m.f.last('openrig.unblock')!.requestId, machineId: 'local', ok: true } as ServerMessage);
    await act(async () => {});
    expect(reads()).toBe(3);
  });
  it('hidden, a push reads nothing (a read marks the card seen); shown again, it is read once if something changed', async () => {
    const m = await open(MISSION({ stamp: 's1' }));
    const reads = () => m.f.of('openrig.card').length;
    let hidden = true;
    const spy = vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
    const show = (on: boolean) => { hidden = !on; act(() => { document.dispatchEvent(new Event('visibilitychange')); }); };
    show(false); show(true);
    expect(reads()).toBe(1);
    show(false);
    m.f.board([MISSION({ stamp: 's2' })]); m.f.board([MISSION({ stamp: 's3', updates: 1 })]);
    expect(reads()).toBe(1);
    show(true);
    expect(reads()).toBe(2);
    show(false); show(true);
    expect(reads()).toBe(2);
    spy.mockRestore();
  });
  it('« Voir toutes les tâches (N) » opens the groups in place; a row opens on its owner, time, text and OpenRig reference', async () => {
    await open();
    const all = within(page()).getByRole('button', { name: 'Voir toutes les tâches (5)' });
    expect(all).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(all);
    expect(within(page()).getByRole('button', { name: 'Masquer les tâches' })).toHaveAttribute('aria-expanded', 'true');
    expect(heads()).toEqual(['En ce moment', 'Historique', 'À toi', 'En cours', 'En attente', 'Terminées', 'Annulées']);
    const row = within(page()).getByRole('button', { name: /Relire la migration/ });
    expect(row).toHaveTextContent('review-qa');
    expect(row).toHaveTextContent('10:00');
    expect(page()).not.toHaveTextContent('qitem-wait');
    await userEvent.click(row);
    expect(row).toHaveAttribute('aria-expanded', 'true');
    expect(page()).toHaveTextContent('Attente prévue · la CI');
    expect(within(page()).getByText('qitem-wait').tagName).toBe('CODE');
    await userEvent.click(within(page()).getByRole('button', { name: 'Masquer les tâches' }));
    expect(heads()).toEqual(['En ce moment', 'Historique']);
  });
  it('« Livrables »: each state in words, « non vérifié » included', async () => {
    await open(MISSION(), { ...DETAIL, proofs: [
      { kind: 'pr', label: '12', ref: 'pr:12', state: 'open' }, { kind: 'pr', label: '10', ref: 'pr:10', state: 'merged' }, { kind: 'pr', label: 'ledge#9', ref: 'pr:9', state: 'closed' }, { kind: 'pr', label: '8', ref: 'pr:8', state: 'unverified' }, { kind: 'pr', label: '7', ref: 'pr:7' },
      { kind: 'ci', label: 'green', ref: 'ci:green', state: 'passed' }, { kind: 'ci', label: 'red', ref: 'ci:red', state: 'failed' }, { kind: 'ci', label: 'run-4', ref: 'ci:run-4', state: 'unverified' }, { kind: 'review', label: 'approved', ref: 'review:approved', state: 'passed' }, { kind: 'review', label: 'rejected', ref: 'review:rejected', state: 'failed' },
      { kind: 'branch', label: 'feat/csv', ref: 'branch:feat/csv' }, { kind: 'evidence', label: 'docs/rapport.md', ref: 'docs/rapport.md' }] });
    await userEvent.click(tab('Livrables'));
    expect(heads()).toEqual(['Pull request', 'Vérifications', 'Branche', 'Preuve']);
    expect([...page().querySelectorAll('.orb-out')].map(e => e.textContent)).toEqual(['PR #12 · Ouverte, pas encore fusionnée', 'PR #10 · Fusionnée', 'PR ledge#9 · Fermée sans fusion', 'PR #8 · non vérifié', 'PR #7 · non vérifié',
      'CI verte', 'CI rouge', 'CI · run-4 · non vérifié', 'Revue approuvée', 'Revue non approuvée', 'feat/csv', 'docs/rapport.md']);
  });
  describe('« Nouvelles », on top of « Activité » (suivi des demandes, card 2)', () => {
    const report = (id: string, o: Record<string, unknown> = {}) => ({ id, at: at(9, 58), by: 'dev-front@ledge-dev', title: `Résumé ${id}`, text: `## Fait\n\nLe bouton **${id}** est là.`, ...o });
    const block = () => within(page()).getByRole('region', { name: 'Nouvelles' });
    const show = async (d: Record<string, unknown>, c: BoardCard = MISSION()) => { await open(c, { ...DETAIL, ...d } as Detail); };
    it('first in « Activité »: the whole text in Markdown, who wrote it and when, the newest unfolded', async () => {
      await show({ reports: [report('n1', { text: '## Fait\n\n| Cas | État |\n|---|---|\n| Export | OK |\n\n```sh\npnpm test\n```\n\n<b id="raw">brut</b> [guide](https://exemple.test)' })] });
      expect(heads()[0]).toBe('Nouvelles');
      expect(block().querySelector('summary')).toHaveTextContent(/09:58.*dev-front · Résumé n1/);
      expect(block().querySelector('details')).toHaveAttribute('open');
      expect(within(block()).getByRole('table')).toHaveTextContent('Export');
      expect(within(block()).getByRole('button', { name: 'Copier le code' })).toBeInTheDocument();
      expect(block().querySelector('#raw')).toBeNull();
      expect(within(block()).getByRole('link', { name: 'guide' })).toBeInTheDocument();
    });
    it('several: the newest first and unfolded, the others folded under it; the coordinator is « Ledge »', async () => {
      await show({ reports: [report('n2', { by: 'coord-agent@ledge' }), report('n1')] });
      const items = [...block().querySelectorAll('details')];
      expect(items.map(e => e.querySelector('summary')!.textContent)).toEqual([expect.stringMatching(/Ledge · Résumé n2$/), expect.stringMatching(/dev-front · Résumé n1$/)]);
      expect(items.map(e => e.open)).toEqual([true, false]);
    });
    it('a text that came cut says so', async () => {
      await show({ reports: [report('n1', { cut: true })] });
      expect(block()).toHaveTextContent('La fin du compte rendu n’est pas affichée ici.');
    });
    it('no longer in « Livrables », which keeps the deliverables alone', async () => {
      await show({ proofs: [], reports: [report('n1')] });
      await userEvent.click(tab('Livrables'));
      expect(within(page()).queryByRole('region', { name: 'Nouvelles' })).toBeNull();
      expect(page()).toHaveTextContent('Aucun livrable pour l’instant.');
    });
    it.each([['no news', []], ['an older daemon', undefined]])('%s: no block', async (_what, reports) => {
      await show({ ...(reports ? { reports } : {}) });
      expect(within(page()).queryByRole('region', { name: 'Nouvelles' })).toBeNull();
      expect(heads()[0]).not.toBe('Nouvelles');
    });
    it('a delivered request says its last report in green on top of its panel, with who wrote it and its rig; the coordinator is « Ledge »', async () => {
      await show({ reports: [report('n2', { by: 'pilot-lead@ledge-dev', text: 'Tout est **livré**.' }), report('n1')] }, MISSION({ column: 'delivered', kind: 'delivered', fact: 'Livré.' }));
      const result = within(panel()).getByRole('region', { name: 'Résultat' });
      expect(result.querySelector('.orb-result-h')).toHaveTextContent(/^Résultat · pilot-lead ledge-dev$/);
      expect(result).toHaveTextContent('Tout est livré.');
      cleanup();
      await show({ reports: [report('n1', { by: 'coord-agent@ledge' })] }, MISSION({ column: 'delivered', kind: 'delivered' }));
      expect(within(panel()).getByRole('region', { name: 'Résultat' }).querySelector('.orb-result-h')).toHaveTextContent(/^Résultat · Ledge$/);
    });
    const NEWS = machine({ daemon: { version: '0.87.0', install: 'npm', systemd: true, openrigBoard: true, openrigTasks: true, openrigNews: true } });
    it('what came since the last opening: a full blue dot, counted in the heading; kept when a later read says all seen', async () => {
      const m = await open(MISSION(), { ...DETAIL, reports: [report('n2', { unseen: true }), report('n1')] } as Detail);
      expect(block().querySelector('h4')).toHaveTextContent(/^Nouvelles1depuis ta dernière visite$/);
      expect([...block().querySelectorAll('details')].map(e => e.classList.contains('seen'))).toEqual([false, true]);
      // The detail read again (after « Vu », a push): the daemon's mark moved, the dots stay as this opening found them.
      m.f.emit({ type: 'openrig.boardChanged', machineId: 'local', openrig: 'ok', gate: { state: 'ready', isDefault: true, appAnswers: true }, missions: [], cards: [MISSION({ stamp: 'b' })] } as ServerMessage);
      answerDetail(m, 'm1', { ...DETAIL, reports: [report('n2'), report('n1')] } as Detail);
      expect([...block().querySelectorAll('details')].map(e => e.classList.contains('seen'))).toEqual([false, true]);
    });
    it('« Vu »: opening sends the news shown and not yet seen to its machine; once some are seen, the detail is read again for its line', async () => {
      const m = await open(MISSION(), { ...DETAIL, reports: [report('n3'), report('n2'), report('n1')], seen: [{ at: at(9, 0), ids: ['n1'] }] } as Detail, { machine: NEWS });
      const sent = m.f.last('openrig.newsSeen')!;
      expect(sent).toMatchObject({ machineId: 'local', card: 'm1', ids: ['n3', 'n2'] });
      const reads = m.f.of('openrig.card').length;
      m.f.emit({ type: 'openrig.newsSeenDone', requestId: sent.requestId, machineId: 'local', card: 'm1', ok: true, seen: ['n3', 'n2'], already: [], refused: [], failed: [] } as ServerMessage);
      expect(m.f.of('openrig.card').length).toBe(reads + 1);
      answerDetail(m, 'm1', { ...DETAIL, reports: [report('n3'), report('n2'), report('n1')], seen: [{ at: at(9, 0), ids: ['n1'] }, { at: at(10, 50), ids: ['n3', 'n2'] }] } as Detail);
      expect(events()).toEqual(expect.arrayContaining(['10:50|Tu as vu 2 nouvelles.', '09:00|Tu as vu 1 nouvelle.']));
      // Sent once for the opening.
      expect(m.f.of('openrig.newsSeen')).toHaveLength(1);
    });
    it('nothing is sent to a daemon without openrigNews, nor when every news shown was seen already', async () => {
      const old = await open(MISSION(), { ...DETAIL, reports: [report('n1')] } as Detail);
      expect(old.f.last('openrig.newsSeen')).toBeUndefined();
      cleanup();
      const all = await open(MISSION(), { ...DETAIL, reports: [report('n1')], seen: [{ at: at(9, 0), ids: ['n1'] }] } as Detail, { machine: NEWS });
      expect(all.f.last('openrig.newsSeen')).toBeUndefined();
    });
    it('no result block without a report, nor on a request still running, refused or canceled', async () => {
      await show({ reports: [] }, MISSION({ column: 'delivered', kind: 'delivered', fact: 'Livré.' }));
      expect(within(panel()).queryByRole('region', { name: 'Résultat' })).toBeNull();
      cleanup();
      await show({ reports: [report('n1')] });
      expect(within(panel()).queryByRole('region', { name: 'Résultat' })).toBeNull();
      cleanup();
      await show({ reports: [report('n1')] }, MISSION({ column: 'delivered', kind: 'canceled' }));
      expect(within(panel()).queryByRole('region', { name: 'Résultat' })).toBeNull();
    });
  });
  it('« Demande »: the first request, « Compléments », « Ta réponse » with its question', async () => {
    await open();
    await userEvent.click(tab('Demande'));
    expect(heads()).toEqual(['Demande initiale', 'Compléments', 'Ta réponse · 09:51']);
    for (const text of ['Exporter les rapports en CSV.', 'Avec les dates.', 'Quel séparateur ?', 'Tu réponds : « Point-virgule ».']) expect(page()).toHaveTextContent(text);
  });
  it('a permission the person settled is in « Historique » and « Demande » in the mockup\'s words, with its command', async () => {
    const said = (min: number, text: string, extra: object) => ({ at: at(10, min), text, ...extra });
    const answers = [said(5, 'Allow', { permission: 'allowed', action: 'pnpm test' }), said(6, 'Deny', { permission: 'refused', action: 'git push' }), said(7, 'Allow always', { action: 'ls' })];
    const question = 'Allow dev-front to Bash: pnpm test?';
    await open(MISSION(), { ...DETAIL, thread: answers.map(a => ({ ...a, by: 'ledge@external', kind: 'answer' })), history: [], request: { ...DETAIL.request!, answers: answers.map(a => ({ ...a, question })) } } as Detail);
    expect(events()).toEqual(['10:07|Tu réponds : « Allow always ».ls', '10:06|Tu refuses la commande.git push', '10:05|Tu autorises cette commande une fois.pnpm test']);
    await userEvent.click(tab('Demande'));
    const said1 = within(page()).getByRole('heading', { name: 'Ta réponse · 10:05' }).parentElement!;
    expect(said1).toHaveTextContent(/^Ta réponse · 10:05Tu autorises cette commande une fois\.pnpm test$/);
    expect(within(page()).getByRole('heading', { name: 'Ta réponse · 10:06' }).parentElement).toHaveTextContent('Tu refuses la commande.git push');
    // Neither once nor refused: OpenRig's own question says what the words answered.
    expect(within(page()).getByRole('heading', { name: 'Ta réponse · 10:07' }).parentElement).toHaveTextContent(`${question}Tu réponds : « Allow always ».`);
  });
  it('attaching a task is in « Historique »', async () => {
    await open(MISSION(), { ...DETAIL, thread: [], history: [], attached: [{ at: at(10, 1), title: 'Export CSV des rapports', as: 'new' }, { at: at(10, 2), title: 'Écrire l’aide', as: 'existing' }] } as Detail);
    expect(events()).toEqual(['10:02|Tu rattaches « Écrire l’aide » à cette mission.', '10:01|Tu crées une mission à partir de cette tâche.']);
  });
  it('the ask, the gestures and the reply stay in sight on the three tabs, with the draft', async () => {
    const m = mount({ asks: [ask('ask-1')] }); m.f.board([QUESTION]);
    await userEvent.click(hitOf('Miniatures'));
    answerDetail(m, 'h1', { tasks: [] });
    await userEvent.click(within(panel()).getByRole('button', { name: 'Répondre autrement…' }));
    const words = () => within(panel()).getByRole('textbox', { name: 'Ta réponse' });
    await userEvent.type(words(), 'Oui, mais');
    for (const name of ['Livrables', 'Demande', 'Activité']) {
      await userEvent.click(tab(name));
      expect(within(panel()).getByRole('button', { name: /Fusionner/ })).toBeInTheDocument();
      expect(page()).not.toContainElement(within(panel()).getByRole('button', { name: /Fusionner/ }));
      expect(words()).toHaveValue('Oui, mais');
    }
    m.f.board([{ ...QUESTION, updates: 1, title: 'Miniatures au scan' }]);
    expect(words()).toHaveValue('Oui, mais');
  });
  it('a push on the same card reads its detail again and keeps the tab, the opened rows and what was read; another card starts on Activité', async () => {
    const m = await open();
    await userEvent.click(within(page()).getByRole('button', { name: /Voir toutes/ }));
    await userEvent.click(within(page()).getByRole('button', { name: /Ajouter le bouton/ }));
    // Nothing new on the card: nothing asked.
    m.f.board([MISSION(), WORKING]);
    expect(m.f.of('openrig.card')).toHaveLength(1);
    m.f.board([MISSION({ updates: 1 }), WORKING]);
    expect(m.f.of('openrig.card')).toHaveLength(2);
    // The updates seen are no change.
    m.f.board([MISSION(), WORKING]);
    expect(m.f.of('openrig.card')).toHaveLength(2);
    expect(page()).toHaveTextContent('qitem-run');
    answerDetail(m, 'm1', { ...DETAIL, tasks: TASKS.map(x => (x.id === 'qitem-run' ? { ...x, state: 'done' as const } : x)) });
    expect(heads()).not.toContain('En ce moment');
    expect(within(page()).getByRole('button', { name: /Ajouter le bouton/ })).toHaveAttribute('aria-expanded', 'true');
    await userEvent.click(tab('Livrables'));
    m.f.board([MISSION({ column: 'waiting', kind: 'stalled' }), WORKING]);
    expect(tab('Livrables')).toHaveAttribute('aria-selected', 'true');
    await userEvent.click(hitOf('Bloc de code'));
    expect(tab('Activité')).toHaveAttribute('aria-selected', 'true');
  });
  it('Escape and × close the panel, and the card has the focus again', async () => {
    await open();
    expect(within(panel()).getByRole('button', { name: 'Fermer' })).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(hitOf('Export CSV')).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    await userEvent.click(within(panel()).getByRole('button', { name: 'Fermer' }));
    expect(hitOf('Export CSV')).toHaveFocus();
    // The focus nowhere (its card moved): Escape still closes. In the board's own field it does not.
    await userEvent.click(hitOf('Export CSV'));
    await userEvent.click(screen.getByRole('searchbox'));
    await userEvent.keyboard('{Escape}');
    expect(panel()).toBeInTheDocument();
    act(() => (document.activeElement as HTMLElement).blur());
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('complementary')).toBeNull();
  });
  it('an older daemon\'s detail: its thread and handoffs under Activité, proofs as they come, no task and no request claimed', async () => {
    const { tasks: _t, request: _r, ...old } = DETAIL;
    await open(MISSION({ lead: undefined }), { ...old, proofs: [{ kind: 'pr', label: '12', ref: 'pr:12' }] });
    expect(panel()).toHaveTextContent('dev-front · dev-front@ledge-dev');
    expect(events()).toHaveLength(6);
    expect(events()[4]).toBe('09:20|pilot-lead confie « Ajouter le bouton d’export » à dev-front. · in-progress');
    expect(within(page()).queryByRole('button')).toBeNull();
    await userEvent.click(tab('Livrables'));
    expect(page()).toHaveTextContent('PR #12');
    expect(page()).not.toHaveTextContent('non vérifié');
    await userEvent.click(tab('Demande'));
    expect(page()).not.toHaveTextContent('Aucune demande');
    expect(page()).toHaveTextContent(/trop ancien/);
  });
  it('loading, failed and partial are said on every tab, and nothing is then called empty', async () => {
    const m = await open(MISSION(), null);
    for (const name of ['Activité', 'Livrables', 'Demande']) { await userEvent.click(tab(name)); expect(within(page()).getByRole('status')).toHaveTextContent('Chargement…'); }
    answerDetail(m, 'm1', { error: 'unreachable' });
    for (const name of ['Activité', 'Livrables', 'Demande']) { await userEvent.click(tab(name)); expect(page().textContent).toBe('OpenRig ne répond pas'); }
    m.f.board([MISSION({ updates: 1 })]);
    answerDetail(m, 'm1', { tasks: TASKS, error: 'partial' });
    await userEvent.click(tab('Livrables'));
    expect(page().textContent).toBe('lecture partielle');
  });
  it('nothing yet: each tab says so', async () => {
    await open(MISSION(), { tasks: [] });
    expect(page()).toHaveTextContent('Rien dans l’historique pour l’instant.');
    await userEvent.click(tab('Livrables'));
    expect(page()).toHaveTextContent('Aucun livrable pour l’instant.');
    await userEvent.click(tab('Demande'));
    expect(page().textContent).toBe('Demande initialeAucune demande liée.');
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
    expect(dialog).toHaveTextContent('Une mission regroupe les tâches d’un même objectif. C’est une carte du tableau.');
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

describe('a card the navigation names (Topologie, #164)', () => {
  const panel = () => screen.queryByRole('complementary');

  it('opens once the board is read, by its id, its deciding row or a question it asks', () => {
    for (const id of ['h1', 'row-9', 'ask-1']) {
      const m = mount({ card: id });
      expect(panel()).toBeNull();
      m.f.board([{ ...QUESTION, row: 'row-9' }, WORKING]);
      expect(panel()).toHaveAccessibleName('Carte : Miniatures au premier scan');
      expect(m.f.of('openrig.archive')).toEqual([]);
      m.r.unmount();
    }
  });
  it('closed by the person, no later board opens it again', async () => {
    const m = mount({ card: 'h1' }); m.f.board([QUESTION]);
    await userEvent.click(within(panel()!).getByRole('button', { name: 'Fermer' }));
    m.f.board([WORKING, QUESTION]);
    expect(panel()).toBeNull();
  });
  it('out of the board, it opens in the archive', () => {
    const m = mount({ card: 'a1' }); m.f.board([WORKING]);
    expect([panel(), screen.queryByRole('grid') !== null]).toEqual([null, true]);
    m.f.archived({ cards: [card('a1', { column: 'delivered', kind: 'delivered', title: 'Export CSV' })], total: 1 });
    expect(panel()).toHaveAccessibleName('Carte : Export CSV');
    expect(screen.getByRole('button', { name: 'Archives' })).toHaveAttribute('aria-pressed', 'true');
    expect(m.f.of('openrig.archive')).toHaveLength(1);
  });
  it('on no card, archived neither: the strip says so, once, and the board stays', async () => {
    const m = mount({ card: 'gone' }); m.f.board([WORKING]);
    expect(region()).not.toHaveTextContent('ligne introuvable');
    m.f.archived({ cards: [], total: 0 });
    expect(region().querySelector('.orb-said')).toHaveTextContent(/^ligne introuvable$/);
    expect(screen.getByRole('grid')).toBeInTheDocument();
    expect(panel()).toBeNull();
    await userEvent.click(hitOf('Bloc de code'));
    expect(region()).not.toHaveTextContent('ligne introuvable');
    m.f.board([WORKING]);
    expect(m.f.of('openrig.archive')).toHaveLength(1);
  });
  it('an id the board no longer has: the machine says which card shows the task now', () => {
    const m = mount({ card: 'loose', row: 'row-7' }); m.f.board([{ ...QUESTION, row: 'row-9' }]);
    expect(panel()).toBeNull();
    expect(m.f.last('openrig.archive')).toMatchObject({ showing: 'row-7' });
    m.f.archived({ cards: [], total: 0, shows: 'h1' });
    expect(panel()).toHaveAccessibleName('Carte : Miniatures au premier scan');
    expect(screen.getByRole('button', { name: 'Archives' })).toHaveAttribute('aria-pressed', 'false');
  });
  it('its card is on the machine\'s board, not on this one yet: it opens with the board that has it', () => {
    const m = mount({ card: 'loose', row: 'row-7' }); m.f.board([WORKING]);
    m.f.archived({ cards: [], total: 0, shows: 'h1' });
    expect(region()).not.toHaveTextContent('ligne introuvable');
    m.f.board([WORKING, QUESTION]);
    expect(panel()).toHaveAccessibleName('Carte : Miniatures au premier scan');
  });
  it('the boards that follow do not have it either: the strip says so, and no later one opens a panel by itself', () => {
    const m = mount({ card: 'loose', row: 'row-7' }); m.f.board([WORKING]);
    m.f.archived({ cards: [], total: 0, shows: 'h1' });
    m.f.board([WORKING]);
    expect(region()).not.toHaveTextContent('ligne introuvable');
    m.f.board([WORKING]);
    expect(region().querySelector('.orb-said')).toHaveTextContent(/^ligne introuvable$/);
    m.f.board([WORKING, QUESTION]);
    expect(panel()).toBeNull();
  });
  it('no board follows at all: the wait ends too', () => {
    vi.useFakeTimers();
    try {
      const m = mount({ card: 'loose', row: 'row-7' }); m.f.board([WORKING]);
      m.f.archived({ cards: [], total: 0, shows: 'h1' });
      act(() => { vi.advanceTimersByTime(20_000); });
      expect(region()).not.toHaveTextContent('ligne introuvable');
      act(() => { vi.advanceTimersByTime(20_000); });
      expect(region().querySelector('.orb-said')).toHaveTextContent(/^ligne introuvable$/);
      m.f.board([WORKING, QUESTION]);
      expect(panel()).toBeNull();
    } finally { vi.useRealTimers(); }
  });
  it('never says a card is missing while the archive has more pages: they are read until it is found, or the last one is', () => {
    const m = mount({ card: 'a9' }); m.f.board([WORKING]);
    m.f.archived({ cards: [card('a1', { column: 'delivered', kind: 'delivered' })], total: 3, next: 'c1' });
    expect(region()).not.toHaveTextContent('ligne introuvable');
    expect(m.f.last('openrig.archive')).toMatchObject({ before: 'c1' });
    m.f.archived({ cards: [card('a2', { column: 'delivered', kind: 'delivered' })], total: 3, next: 'c2' });
    m.f.archived({ cards: [card('a9', { column: 'delivered', kind: 'delivered', title: 'Export CSV' })], total: 3 });
    expect(panel()).toHaveAccessibleName('Carte : Export CSV');
    expect(m.f.of('openrig.archive')).toHaveLength(3);
    m.r.unmount();
    const n = mount({ card: 'gone' }); n.f.board([WORKING]);
    n.f.archived({ cards: [], total: 60, next: 'c1' });
    expect(region()).not.toHaveTextContent('ligne introuvable');
    n.f.archived({ cards: [], total: 60 });
    expect(region().querySelector('.orb-said')).toHaveTextContent(/^ligne introuvable$/);
  });
  it('an archive that cannot be read says why, not that the card is unknown', () => {
    const m = mount({ card: 'gone' }); m.f.board([WORKING]);
    m.f.archived({ error: 'unreachable' });
    expect(region().querySelector('.orb-said')).toHaveTextContent('OpenRig ne répond pas');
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

  it('a delivered mission no list names shows its own title, once and never its id', async () => {
    const { f } = mount(); f.board([WORKING], { archiveAfterMs: DAY });
    await userEvent.click(archiveButton());
    f.archived({ cards: [{ ...OLD, mission: 'ledge-miniatures-1234' }], total: 1 });
    const row = within(screen.getByRole('list', { name: 'Tâches archivées' })).getByRole('listitem');
    expect(within(row).getAllByText('Miniatures en tâche de fond')).toHaveLength(1);
    expect(row).not.toHaveTextContent('ledge-miniatures-1234');
    await userEvent.click(row);
    expect(screen.getByRole('complementary')).not.toHaveTextContent('ledge-miniatures-1234');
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

describe('answer and act on a mission from its panel (#217; docs/mockups/ledge-missions-answer.html)', () => {
  /** Until a decision that replaced another takes an answer. */
  const quiet = () => act(() => new Promise<void>(r => { setTimeout(r, QUIET_MS + 60); }));
  const panel = () => screen.getByRole('complementary');
  const inPanel = () => within(panel());
  const need = () => panel().querySelector<HTMLElement>('.orb-need');
  const button = (name: string | RegExp) => inPanel().getByRole('button', { name });
  const seat = (name: string) => `${name}@ledge-dev`;
  const rig = (...names: string[]) => ({ installed: true, version: '0.8.1', daemon: { state: 'running' }, kernel: { state: 'ready' }, at: ago(0), rigs: [{ id: '1', name: 'ledge-dev', status: 'running',
    nodes: names.map(n => ({ logicalId: n, session: seat(n), runtime: 'claude-code', sessionStatus: 'running', lifecycleState: 'running', stopped: false })) }] }) as unknown as OpenRigState;
  const OLD = machine({ daemon: { version: '0.83.0', install: 'npm', systemd: true, openrigBoard: true } });
  const task = (id: string, o: Record<string, unknown> = {}) => ({ id, title: `Tâche ${id}`, seat: seat('dev-front'), state: 'running', kind: 'working', at: ago(3), ...o });
  const PERMISSION = card('p1', { column: 'mine', kind: 'permission', title: 'Libellé du bouton voix', holder: { seat: seat('dev-back') }, lead: seat('pilot-lead'), row: 'qitem-p1', waitsOn: { kind: 'question', text: 'waiting for permission' } });
  const session = (o: Record<string, unknown> = {}) => ({ id: 's1', name: 'dev-back', tool: 'claude', state: 'needs_you', source: 'tmux', rig: { seat: seat('dev-back'), name: 'ledge-dev' }, lastActivityAt: ago(1),
    pending: { kind: 'permission', text: 'git push origin fix/voice-label', source: 'hook', whole: true }, ...o }) as unknown as Session;
  const open = async (c: BoardCard, o: Parameters<typeof mount>[0] & { tasks?: unknown[]; others?: BoardCard[] } = {}) => {
    const { tasks, others, ...rest } = o;
    const m = mount(rest);
    if (rest.state) m.f.emit({ type: 'openrig.state', machineId: 'local', state: rest.state } as ServerMessage);
    m.f.board([c, ...others ?? []]);
    await userEvent.click(hitOf(c.title));
    m.f.emit({ type: 'openrig.cardDetail', requestId: m.f.last('openrig.card')!.requestId, machineId: 'local', id: c.id, thread: [], proofs: [], history: [], ...(tasks ? { tasks } : {}) } as ServerMessage);
    return m;
  };
  const settle = async (m: ReturnType<typeof mount>, type: 'openrig.unblocked' | 'openrig.noted', error?: string) => {
    m.f.emit({ type, requestId: m.f.last(type === 'openrig.noted' ? 'openrig.note' : 'openrig.unblock')!.requestId, machineId: 'local', ok: !error, ...(error ? { error } : {}) } as ServerMessage);
    await act(async () => {});
  };
  const later = () => { let done!: (r: Record<string, unknown>) => void; const p = new Promise(r => { done = r; }); return { answer: vi.fn(() => p), end: async (r: Record<string, unknown>) => { await act(async () => { done({ type: 'openrig.answered', requestId: 'r', ...r }); }); } }; };

  describe('a question', () => {
    it('« Question · <agent> », its text and its choices; the recommended one stands out, a click answers', async () => {
      const m = await open(QUESTION, { asks: [ask('ask-1')] });
      expect(need()).toHaveTextContent(/^Question · review/);
      expect(need()).toHaveTextContent('Fusionner la PR #12 maintenant ?');
      expect(button('Fusionner')).toHaveClass('p');
      expect(button('Fusionner')).toHaveAttribute('title', 'Recommandé par review');
      expect(button('Attendre')).not.toHaveClass('p');
      await userEvent.click(button('Attendre'));
      expect(m.answer).toHaveBeenCalledWith('local', 'ask-1', { kind: 'choice', questionId: 'q1', optionId: 'no' });
    });
    it('« Répondre autrement… » opens a field for the person\'s words; Escape folds it, words kept, and leaves the panel', async () => {
      const m = await open(QUESTION, { asks: [ask('ask-1')] });
      expect(inPanel().queryByRole('textbox', { name: 'Ta réponse' })).toBeNull();
      await userEvent.click(button('Répondre autrement…'));
      const field = () => inPanel().getByRole('textbox', { name: 'Ta réponse' });
      expect(field()).toHaveFocus();
      expect(field()).toHaveAttribute('placeholder', 'Ta réponse à review…');
      expect(within(need()!).getByRole('button', { name: 'Envoyer' })).toHaveAttribute('aria-disabled', 'true');
      await userEvent.type(field(), 'Oui, demain');
      await userEvent.keyboard('{Escape}');
      expect(inPanel().queryByRole('textbox', { name: 'Ta réponse' })).toBeNull();
      expect(button('Répondre autrement…')).toHaveFocus();
      await userEvent.click(button('Répondre autrement…'));
      expect(field()).toHaveValue('Oui, demain');
      await userEvent.click(within(need()!).getByRole('button', { name: 'Envoyer' }));
      expect(m.answer).toHaveBeenCalledWith('local', 'ask-1', { kind: 'words', text: 'Oui, demain' });
    });
    it('a summary that says more than the question is in « Détails », once', async () => {
      await open(QUESTION, { asks: [ask('ask-1', { summary: 'La CI est verte, la relecture aussi', body: 'La CI est verte, la relecture aussi' })] });
      expect(need()).not.toHaveTextContent('La CI est verte');
      await userEvent.click(button('Détails'));
      expect(within(need()!).getAllByText('La CI est verte, la relecture aussi')).toHaveLength(1);
    });
    it('a row parked on the person is answered in words, at once in its field', async () => {
      const m = await open(QUESTION, { asks: [ask('ask-1', { kind: 'parked', questions: [], summary: 'Quelle couleur ?' })] });
      expect(need()).toHaveTextContent('Quelle couleur ?');
      await userEvent.type(inPanel().getByRole('textbox', { name: 'Ta réponse' }), 'Le bleu');
      await userEvent.click(within(need()!).getByRole('button', { name: 'Envoyer' }));
      expect(m.answer).toHaveBeenCalledWith('local', 'ask-1', { kind: 'resolve', text: 'Le bleu' });
    });
    it('the answered ask leaves the list before the card moves: still « Envoyé. », a permission\'s too', async () => {
      for (const c of [QUESTION, { ...PERMISSION, asks: ['ask-1'] }]) {
        const m = await open(c, { asks: [ask('ask-1', { body: '- **The exact action:**\n\n```\ngit push\n```\n', from: { seat: seat('dev-back'), rig: 'ledge-dev', role: 'back' }, questions: [{ id: 'permission', question: 'Autoriser ?', options: [{ id: 'allow', label: 'Autoriser', recommended: false }, { id: 'deny', label: 'Refuser', recommended: false }], answer: null }] })] });
        await userEvent.click(within(need()!).getAllByRole('button', { name: /^Autoriser/ })[0]!);
        m.asksNow([]);
        expect(need()).toHaveTextContent(/^Envoyé\.$/);
        cleanup();
      }
    });
    it('a double click sends once; the buttons are off while it goes', async () => {
      const l = later();
      await open(QUESTION, { asks: [ask('ask-1')], answer: l.answer as never });
      const b = button('Fusionner');
      act(() => { b.click(); b.click(); });
      expect(l.answer).toHaveBeenCalledTimes(1);
      expect(button('Attendre')).toHaveAttribute('aria-disabled', 'true');
      expect(button('Répondre autrement…')).toHaveAttribute('aria-disabled', 'true');
    });
    it('a send that failed says why and keeps the words; a push keeps them too', async () => {
      const m = await open(QUESTION, { asks: [ask('ask-1')], answer: vi.fn(async () => ({ type: 'openrig.answered', requestId: 'r', ok: false, error: 'openrig_stopped' })) });
      await userEvent.click(button('Répondre autrement…'));
      await userEvent.type(inPanel().getByRole('textbox', { name: 'Ta réponse' }), 'Oui, demain');
      await userEvent.click(within(need()!).getByRole('button', { name: 'Envoyer' }));
      expect(within(need()!).getByRole('alert')).toHaveTextContent('Pas envoyée : OpenRig est arrêté');
      m.f.board([{ ...QUESTION, updates: 1 }]);
      m.asksNow([ask('ask-1', { updatedAt: ago(0) })]);
      expect(inPanel().getByRole('textbox', { name: 'Ta réponse' })).toHaveValue('Oui, demain');
      expect(within(need()!).getByRole('button', { name: 'Envoyer' })).not.toHaveAttribute('aria-disabled', 'true');
    });
    it('sent: only « Envoyé. » until the board says it, then « <label> · <agent> » and that the agent has not resumed', async () => {
      const m = await open(QUESTION, { asks: [ask('ask-1')] });
      await userEvent.click(button('Fusionner'));
      expect(need()).toHaveTextContent(/^Envoyé\.$/);
      expect(need()).toHaveFocus();
      m.asksNow([]);
      m.f.board([{ ...QUESTION, column: 'waiting', kind: 'blocked', asks: [], waitsOn: undefined, sent: { at: ago(0), seat: 'review@hold-dev', what: 'answered' } }]);
      expect(need()).toHaveTextContent(/^Réponse envoyée · review ?La reprise n’est pas encore confirmée\.$/);
      expect(inPanel().queryByRole('button', { name: 'Fusionner' })).toBeNull();
      m.f.board([{ ...QUESTION, column: 'running', kind: 'working', asks: [], waitsOn: undefined }]);
      expect(need()).toBeNull();
    });
    it('settled elsewhere: « Déjà réglée ailleurs », nothing left to press, and the words typed stay in view', async () => {
      const m = await open(QUESTION, { asks: [ask('ask-1')] });
      await userEvent.click(button('Répondre autrement…'));
      await userEvent.type(inPanel().getByRole('textbox', { name: 'Ta réponse' }), 'Oui, demain');
      m.asksNow([]);
      m.f.board([{ ...QUESTION, column: 'running', kind: 'working', asks: [], waitsOn: undefined }]);
      expect(need()).toHaveTextContent('Déjà réglée ailleurs');
      expect(inPanel().getByRole('textbox', { name: 'Ta réponse' })).toHaveValue('Oui, demain');
      expect(within(need()!).getByRole('button', { name: 'Envoyer' })).toHaveAttribute('aria-disabled', 'true');
      expect(inPanel().queryByRole('button', { name: 'Fusionner' })).toBeNull();
      expect(m.answer).not.toHaveBeenCalled();
      expect(m.f.of('openrig.note')).toEqual([]);
    });
    it('a click that comes too late says « Déjà réglée ailleurs »', async () => {
      await open(QUESTION, { asks: [ask('ask-1')], answer: vi.fn(async () => ({ type: 'openrig.answered', requestId: 'r', ok: true, outcome: 'already' })) });
      await userEvent.click(button('Fusionner'));
      expect(need()).toHaveTextContent('Déjà réglée ailleurs');
      expect(inPanel().queryByRole('button', { name: 'Fusionner' })).toBeNull();
    });
    it('two asks: the oldest first, and the next one right after it; an older one that arrives does not take the place of the one being answered', async () => {
      const two = card('h1', { ...QUESTION, asks: ['new', 'old'] });
      const q = (id: string, min: number, text: string) => ask(id, { createdAt: ago(min), questions: [{ id: 'q1', question: text, options: [{ id: 'yes', label: `Oui ${id}`, recommended: false }], answer: null }] });
      const m = await open(two, { asks: [q('new', 2, 'La seconde ?'), q('old', 9, 'La première ?')] });
      expect(need()).toHaveTextContent('La première ?');
      expect(need()).not.toHaveTextContent('La seconde ?');
      await userEvent.click(button('Répondre autrement…'));
      await userEvent.type(inPanel().getByRole('textbox', { name: 'Ta réponse' }), 'Pour la première');
      m.asksNow([q('new', 2, 'La seconde ?'), q('old', 9, 'La première ?'), q('older', 30, 'La plus vieille ?')]);
      m.f.board([{ ...two, asks: ['new', 'old', 'older'] }]);
      expect(need()).toHaveTextContent('La première ?');
      await userEvent.click(within(need()!).getByRole('button', { name: 'Envoyer' }));
      expect(need()).toHaveTextContent('La plus vieille ?');
      expect(need()).toHaveFocus();
      await quiet();
      // The words for one ask are never those of another.
      await userEvent.click(button('Répondre autrement…'));
      expect(inPanel().getByRole('textbox', { name: 'Ta réponse' })).toHaveValue('');
    });
    it('several questions in one ask come one at a time; words answer them all, and the panel says so', async () => {
      const answer = vi.fn(async () => ({ type: 'openrig.answered', requestId: 'r', ok: true, outcome: 'recorded', remaining: ['q2'] }));
      await open(QUESTION, { answer, asks: [ask('ask-1', { questions: [{ id: 'q1', question: 'Le nom ?', options: [{ id: 'a', label: 'Avec la date', recommended: false }], answer: null }, { id: 'q2', question: 'Le format ?', options: [{ id: 'b', label: 'CSV', recommended: false }], answer: null }] })] });
      expect(need()).toHaveTextContent('0/2 répondues');
      await userEvent.click(button('Avec la date'));
      expect(need()).toHaveTextContent('Le format ?');
      expect(need()).toHaveTextContent('1/2 répondues');
      await quiet();
      await userEvent.click(button('Répondre autrement…'));
      expect(need()).toHaveTextContent('Cette réponse règle toute la demande');
    });
    it('what the agent wrote with its question is under « Détails »', async () => {
      await open(QUESTION, { asks: [ask('ask-1', { body: 'Relu, 10 000 photos.', detail: 'Le détail.', evidenceRef: 'docs/revue.md' })] });
      expect(need()).not.toHaveTextContent('10 000 photos');
      await userEvent.click(button('Détails'));
      for (const text of ['10 000 photos', 'Le détail.', 'docs/revue.md']) expect(need()).toHaveTextContent(text);
    });
    it('the agent\'s name opens its session, when Ledge follows it', async () => {
      const m = await open(QUESTION, { asks: [ask('ask-1')], sessions: [session({ id: 'rev', pending: undefined, rig: { seat: 'review@hold-dev', name: 'hold-dev' } })] });
      await userEvent.click(within(need()!).getByRole('button', { name: 'Ouvrir la session de review' }));
      expect(m.dispatch).toHaveBeenCalledWith({ type: 'open', id: 'rev' });
    });
  });

  describe('a permission on the queue', () => {
    const BODY = 'dev-back\'s Claude Code is waiting.\n\n- **The exact action:**\n\n```\ngit push origin fix/voice-label\n```\n\nShown as given.';
    const perm = (options: Array<[string, string]>, body = BODY) => ask('ask-p', { from: { seat: seat('dev-back'), rig: 'ledge-dev', role: 'back' }, body, summary: 'Permission',
      questions: [{ id: 'permission', question: 'Allow dev-back to run git push?', options: options.map(([id, label]) => ({ id, label, recommended: false })), answer: null }] });
    const CARD = { ...PERMISSION, asks: ['ask-p'] };
    it('« Autorisation requise », the exact action, « Autoriser une fois » then « Refuser », as openrig.answer', async () => {
      const m = await open(CARD, { asks: [perm([['deny', 'Deny'], ['allow', 'Allow once']])] });
      expect(need()).toHaveTextContent(/^Autorisation requise · dev-back/);
      expect(need()!.querySelector('pre')!.textContent).toBe('git push origin fix/voice-label');
      expect(within(need()!).getAllByRole('button').map(b => b.textContent)).toEqual(['Autoriser une fois', 'Refuser', 'Détails']);
      expect(button('Autoriser une fois')).toHaveClass('p');
      await userEvent.click(button('Refuser'));
      expect(m.answer).toHaveBeenCalledWith('local', 'ask-p', { kind: 'choice', questionId: 'permission', optionId: 'deny' });
      expect(m.f.of('session.decide')).toEqual([]);
    });
    it('« always » is never offered, whatever OpenRig lists', async () => {
      await open(CARD, { asks: [perm([['allow_always', 'Always allow (remembered by the agent)'], ['allow_once', 'Allow'], ['reject_once', 'Reject'], ['x9', 'Yes, and don\'t ask again'], ['edit', 'Edit the command']])] });
      expect(within(need()!).getAllByRole('button').map(b => b.textContent)).toEqual(['Autoriser une fois', 'Refuser', 'Détails']);
    });
    it('with no action to show apart, all that OpenRig says of it is in view', async () => {
      await open(CARD, { asks: [perm([['allow', 'Allow once'], ['deny', 'Deny']], '- **Tool call:** écrire dans /etc')] });
      expect(need()).toHaveTextContent('écrire dans /etc');
    });
  });

  describe('a permission on the screen of a session', () => {
    it('shows its exact command, whole, and « Autoriser une fois » sends session.decide with what was seen, once', async () => {
      const text = `echo ${'x'.repeat(3000)}\nsuite`;
      const m = await open(PERMISSION, { sessions: [session({ pending: { kind: 'permission', text, source: 'hook', whole: true } })] });
      expect(need()).toHaveTextContent(/^Autorisation requise · dev-back/);
      expect(need()!.querySelector('pre')!.textContent).toBe(text);
      const b = button('Autoriser une fois');
      act(() => { b.click(); b.click(); });
      expect(m.f.of('session.decide')).toEqual([{ type: 'session.decide', id: 's1', decision: 'accept', expect: { kind: 'permission', text, key: expect.any(String) } }]);
      expect(button('Autoriser une fois')).toHaveAttribute('aria-disabled', 'true');
      expect(button('Refuser')).toHaveAttribute('aria-disabled', 'true');
      expect(inPanel().queryByRole('button', { name: /[Tt]oujours/ })).toBeNull();
      expect(m.answer).not.toHaveBeenCalled();
    });
    it('« Refuser » sends deny; then only « Envoyé. » until the board says it', async () => {
      const m = await open(PERMISSION, { sessions: [session()] });
      await userEvent.click(button('Refuser'));
      expect(m.f.of('session.decide')).toEqual([expect.objectContaining({ decision: 'deny', expect: expect.objectContaining({ text: 'git push origin fix/voice-label' }) })]);
      m.sessionsNow([session({ pending: undefined, state: 'working' })]);
      expect(need()).toHaveTextContent(/^Envoyé\.$/);
      m.f.board([{ ...PERMISSION, column: 'waiting', kind: 'blocked', waitsOn: undefined, sent: { at: ago(0), seat: seat('dev-back'), what: 'refused' } }]);
      expect(need()).toHaveTextContent('Refusé · dev-back');
    });
    it('a request that changed meanwhile: refused, « La demande a changé », and the new one waits for its own answer', async () => {
      const m = await open(PERMISSION, { sessions: [session()] });
      await userEvent.click(button('Autoriser une fois'));
      m.sessionsNow([session({ pending: { kind: 'permission', text: 'rm -rf build', source: 'hook', whole: true } })]);
      m.f.emit({ type: 'error', id: 's1', message: 'stale', request: 'session.decide', code: 'stale' } as ServerMessage);
      expect(within(need()!).getByRole('alert')).toHaveTextContent('La demande a changé : relis-la avant de répondre.');
      expect(need()!.querySelector('pre')!.textContent).toBe('rm -rf build');
      await quiet();
      expect(button('Autoriser une fois')).not.toHaveAttribute('aria-disabled', 'true');
      expect(m.f.of('session.decide')).toHaveLength(1);
      expect(need()).not.toHaveTextContent('Envoyé');
    });
    it('another refusal says why, and the buttons are back', async () => {
      const m = await open(PERMISSION, { sessions: [session()] });
      await userEvent.click(button('Autoriser une fois'));
      m.f.emit({ type: 'error', id: 's1', message: 'le terminal ne répond pas', request: 'session.decide' } as ServerMessage);
      expect(within(need()!).getByRole('alert')).toHaveTextContent('Pas envoyé : le terminal ne répond pas');
      expect(button('Autoriser une fois')).not.toHaveAttribute('aria-disabled', 'true');
    });
    it.each([
      ['no session followed', []], ['nothing pending in the session', [session({ pending: undefined })]], ['a session Ledge only reads', [session({ source: 'hook_only' })]], ['a session offline', [session({ offline: true })]],
      ['a form of an MCP server', [session({ pending: { kind: 'permission', text: 'x', source: 'pane', mcp: { server: 's' } } })]], ['a plan', [session({ pending: { kind: 'plan', text: 'x', source: 'pane' } })]], ['OMP\'s own dialog', [session({ pending: { kind: 'permission', text: 'x', source: 'rpc' } })]]
    ])('%s: the command is not known here, and no button gives an answer', async (_what, sessions) => {
      await open(PERMISSION, { sessions });
      expect(need()).toHaveTextContent('La commande exacte n’est pas connue ici. Ouvre la session pour la lire et répondre.');
      expect(need()!.querySelector('pre')).toBeNull();
      expect(within(need()!).queryAllByRole('button').map(b => b.getAttribute('aria-label'))).toEqual(sessions.length ? ['Ouvrir la session de dev-back'] : []);
    });
  });

  describe('an agent gone silent', () => {
    const CARD = { ...STALLED, row: 'qitem-l6' };
    it('« Sans activité depuis 25 min · dev-2 » and « Réveiller dev-2 », on the row; « Envoyé. », then what the board says', async () => {
      const m = await open(CARD);
      expect(need()).toHaveTextContent(/^Sans activité depuis 25 min · dev-2/);
      expect(need()).toHaveClass('stall');
      const b = button('Réveiller dev-2');
      act(() => { b.click(); b.click(); });
      expect(m.f.of('openrig.unblock')).toEqual([expect.objectContaining({ qitemId: 'l6', row: 'qitem-l6', seat: seat('dev-2'), gesture: 'wake' })]);
      expect(button('Réveiller dev-2')).toHaveAttribute('aria-disabled', 'true');
      await settle(m, 'openrig.unblocked');
      expect(need()).toHaveTextContent(/^Envoyé\.$/);
      m.f.board([{ ...CARD, sent: { at: ago(0), seat: seat('dev-2'), what: 'woken' } }]);
      expect(need()).toHaveTextContent('Réveil envoyé · dev-2');
    });
    it('its task went to another agent since the person read the panel: nothing is sent, and it says so as Topologie does', async () => {
      const m = await open(CARD);
      await userEvent.click(button('Réveiller dev-2'));
      await settle(m, 'openrig.unblocked', 'row_moved');
      expect(within(need()!).getByRole('alert').textContent).toBe('Sa tâche est close ou a changé de main entre-temps : rien n’a été envoyé.');
    });
    it('a wake that failed says why, and can be sent again', async () => {
      const m = await open(CARD);
      await userEvent.click(button('Réveiller dev-2'));
      await settle(m, 'openrig.unblocked', 'seat_stopped');
      expect(within(need()!).getByRole('alert')).toHaveTextContent('Pas envoyé : ce siège n’existe pas ou est arrêté');
      expect(button('Réveiller dev-2')).not.toHaveAttribute('aria-disabled', 'true');
    });
  });

  describe('the ⋯ menu of a task', () => {
    const CARD = card('m1', { title: 'Export CSV', holder: { seat: seat('dev-front'), activity: 'running' }, lead: seat('pilot-lead') });
    const HOLD = task('qitem-held', { state: 'waiting', kind: 'held', seat: seat('review-qa'), text: 'la CI' }), RUN = task('qitem-run'), END = task('qitem-done', { state: 'done', kind: 'delivered' });
    const TASKS = [HOLD, RUN, END, task('qitem-off', { state: 'canceled', kind: 'canceled' })];
    const STATE = rig('dev-front', 'review-qa', 'dev-back');
    const show = async (id: string) => { if (!inPanel().queryByRole('button', { name: 'Masquer les tâches' })) await userEvent.click(button(/^Voir toutes/)); await userEvent.click(button(new RegExp(`^Tâche ${id}`))); };
    const more = () => button('Actions sur la tâche');
    const items = () => inPanel().getAllByRole('menuitem').map(x => x.textContent);
    it('only on a live task; « Lever l’attente… » only on a planned wait', async () => {
      await open(CARD, { tasks: TASKS, state: STATE });
      await show('qitem-held');
      expect(more()).toHaveAttribute('aria-haspopup', 'menu');
      await userEvent.click(more());
      expect(items()).toEqual(['Lever l’attente…', 'Réassigner…', 'Annuler la tâche…']);
      await show('qitem-held'); await show('qitem-run');
      await userEvent.click(more());
      expect(items()).toEqual(['Réassigner…', 'Annuler la tâche…']);
      await show('qitem-run');
      for (const id of ['qitem-done', 'qitem-off']) { await show(id); expect(inPanel().queryByRole('button', { name: 'Actions sur la tâche' })).toBeNull(); await show(id); }
    });
    it('the arrows move in the menu; Escape closes it before the panel, the focus back on ⋯', async () => {
      await open(CARD, { tasks: TASKS, state: STATE });
      await show('qitem-held');
      await userEvent.click(more());
      const item = (name: string) => inPanel().getByRole('menuitem', { name });
      expect(item('Lever l’attente…')).toHaveFocus();
      await userEvent.keyboard('{ArrowDown}'); expect(item('Réassigner…')).toHaveFocus();
      await userEvent.keyboard('{End}'); expect(item('Annuler la tâche…')).toHaveFocus();
      await userEvent.keyboard('{ArrowRight}'); expect(item('Lever l’attente…')).toHaveFocus();
      await userEvent.keyboard('{Escape}');
      expect(inPanel().queryByRole('menu')).toBeNull();
      expect(more()).toHaveFocus();
      expect(more()).toHaveAttribute('aria-expanded', 'false');
      await userEvent.keyboard('{Escape}');
      expect(screen.queryByRole('complementary')).toBeNull();
    });
    it('« Annuler la tâche… » asks once more, with a reason or none, then acts on that one row', async () => {
      const m = await open(CARD, { tasks: TASKS, state: STATE });
      await show('qitem-run');
      await userEvent.click(more());
      await userEvent.click(inPanel().getByRole('menuitem', { name: 'Annuler la tâche…' }));
      expect(m.f.of('openrig.unblock')).toEqual([]);
      const why = inPanel().getByRole('textbox', { name: 'Ta raison' });
      expect(why).toHaveFocus();
      expect(why).toHaveAttribute('placeholder', 'Ta raison (facultatif)');
      await userEvent.type(why, 'plus utile');
      const b = button('Annuler la tâche');
      act(() => { b.click(); b.click(); });
      const sent = m.f.of('openrig.unblock');
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatchObject({ qitemId: 'm1', row: 'qitem-run', gesture: 'cancel', reason: 'plus utile' });
      expect(sent[0]).not.toHaveProperty('to');
      expect(button('Annuler la tâche')).toHaveAttribute('aria-disabled', 'true');
      await settle(m, 'openrig.unblocked');
      expect(inPanel().queryByRole('menu')).toBeNull();
      expect(panel()).toHaveTextContent('Envoyé.');
      expect(more()).toHaveFocus();
      expect(m.f.of('openrig.card')).toHaveLength(2);
    });
    it('« Lever l’attente » and « Réassigner » send their gesture; the new agent is one of the others that run', async () => {
      const m = await open(CARD, { tasks: TASKS, state: STATE });
      await show('qitem-held');
      await userEvent.click(more());
      await userEvent.click(inPanel().getByRole('menuitem', { name: 'Réassigner…' }));
      const to = inPanel().getByRole('combobox', { name: 'Nouvel agent' });
      expect(within(to).getAllByRole('option').map(o => o.textContent)).toEqual(['dev-back', 'dev-front']);
      await userEvent.selectOptions(to, 'dev-front');
      await userEvent.click(button('Réassigner'));
      expect(m.f.of('openrig.unblock')).toEqual([expect.objectContaining({ row: 'qitem-held', gesture: 'reassign', to: seat('dev-front') })]);
      expect(m.f.last('openrig.unblock')).not.toHaveProperty('reason');
      await settle(m, 'openrig.unblocked');
      await userEvent.click(more());
      await userEvent.click(inPanel().getByRole('menuitem', { name: 'Lever l’attente…' }));
      await userEvent.click(button('Lever l’attente'));
      expect(m.f.last('openrig.unblock')).toMatchObject({ row: 'qitem-held', gesture: 'resume' });
    });
    it('no other agent runs: « Aucun agent démarré », and nothing to send', async () => {
      await open(CARD, { tasks: TASKS, state: rig('dev-front') });
      await show('qitem-run');
      await userEvent.click(more());
      await userEvent.click(inPanel().getByRole('menuitem', { name: 'Réassigner…' }));
      expect(inPanel().getByRole('combobox', { name: 'Nouvel agent' })).toHaveTextContent('Aucun agent démarré');
      expect(button('Réassigner')).toHaveAttribute('aria-disabled', 'true');
    });
    it('a refusal keeps the form with its reason; a push that moves the task keeps it and the focus; another task has its own', async () => {
      const m = await open(CARD, { tasks: TASKS, state: STATE });
      await show('qitem-held'); await userEvent.click(more());
      await userEvent.click(inPanel().getByRole('menuitem', { name: 'Annuler la tâche…' }));
      await userEvent.type(inPanel().getByRole('textbox', { name: 'Ta raison' }), 'plus utile');
      await userEvent.click(button('Annuler la tâche'));
      await settle(m, 'openrig.unblocked', 'refused');
      expect(inPanel().getByRole('alert')).toHaveTextContent('Pas envoyé : OpenRig a refusé');
      await userEvent.click(inPanel().getByRole('textbox', { name: 'Ta raison' }));
      m.f.board([{ ...CARD, stamp: 's2' }]);
      m.f.emit({ type: 'openrig.cardDetail', requestId: m.f.last('openrig.card')!.requestId, machineId: 'local', id: 'm1', thread: [], proofs: [], history: [], tasks: [{ ...HOLD, state: 'running', kind: 'working' }, RUN] } as ServerMessage);
      await act(async () => {});
      expect(inPanel().getByRole('textbox', { name: 'Ta raison' })).toHaveValue('plus utile');
      expect(inPanel().getByRole('textbox', { name: 'Ta raison' })).toHaveFocus();
      await show('qitem-held'); await show('qitem-run'); await userEvent.click(more());
      await userEvent.click(inPanel().getByRole('menuitem', { name: 'Annuler la tâche…' }));
      expect(inPanel().getByRole('textbox', { name: 'Ta raison' })).toHaveValue('');
    });
    it('a task whose wait ended while its form was open cannot send « Lever l’attente » any more', async () => {
      const m = await open(CARD, { tasks: TASKS, state: STATE });
      await show('qitem-held'); await userEvent.click(more());
      await userEvent.click(inPanel().getByRole('menuitem', { name: 'Lever l’attente…' }));
      m.f.board([{ ...CARD, stamp: 's2' }]);
      m.f.emit({ type: 'openrig.cardDetail', requestId: m.f.last('openrig.card')!.requestId, machineId: 'local', id: 'm1', thread: [], proofs: [], history: [], tasks: [{ ...HOLD, state: 'running', kind: 'working' }] } as ServerMessage);
      expect(button('Lever l’attente')).toHaveAttribute('aria-disabled', 'true');
    });
  });

  describe('the write bar', () => {
    const CARD = card('m1', { title: 'Export CSV', holder: { seat: seat('dev-front'), activity: 'running' }, lead: seat('pilot-lead'), row: 'qitem-run' });
    const TASKS = [task('qitem-run'), task('qitem-b', { seat: seat('dev-back'), state: 'done', kind: 'delivered' }), task('qitem-c', { seat: seat('review-qa'), state: 'waiting', kind: 'held' })];
    const to = () => inPanel().getByRole('combobox', { name: 'Destinataire' });
    const field = () => inPanel().getByRole('textbox', { name: 'Écrire à l’agent' });
    const names = () => within(to()).getAllByRole('option').map(o => o.textContent);
    it('offers the mission\'s agents, its holder first; sends say_now to the chosen one and says « Envoyé à … »', async () => {
      const m = await open(CARD, { tasks: TASKS });
      expect(names()).toEqual(['dev-front', 'pilot-lead', 'dev-back', 'review-qa']);
      expect(field()).toHaveAttribute('placeholder', 'Écrire à l’agent…');
      await userEvent.selectOptions(to(), 'dev-back');
      await userEvent.type(field(), 'Pense aux dates{Enter}');
      expect(m.f.of('openrig.note')).toEqual([expect.objectContaining({ qitemId: 'm1', mode: 'say_now', text: 'Pense aux dates', to: seat('dev-back') })]);
      expect(button('Envoyer')).toHaveAttribute('aria-disabled', 'true');
      await settle(m, 'openrig.noted');
      expect(field()).toHaveValue('');
      expect(inPanel().getByText('Envoyé à dev-back.')).toHaveAttribute('role', 'status');
    });
    it('leaves out an agent stopped on a permission: by the card, by a task, by an ask, by its session', async () => {
      const m = await open({ ...PERMISSION, asks: [] }, { tasks: [task('a', { seat: seat('dev-back'), state: 'mine', kind: 'permission' }), task('b', { seat: seat('design'), state: 'mine', kind: 'permission' }), task('c')], sessions: [session({ id: 's2', rig: { seat: seat('pilot-lead') } })] });
      expect(names()).toEqual(['dev-front']);
      m.r.unmount();
      await open({ ...QUESTION, asks: ['ask-p'], lead: seat('pilot-lead') }, { tasks: [], asks: [ask('ask-p', { questions: [{ id: 'permission', question: 'Allow?', options: [{ id: 'allow', label: 'Allow once', recommended: false }, { id: 'deny', label: 'Deny', recommended: false }], answer: null }] })] });
      expect(names()).toEqual(['pilot-lead']);
    });
    it('a send that failed keeps the words; a push and a tab change too; each agent has its own', async () => {
      const m = await open(CARD, { tasks: TASKS });
      await userEvent.type(field(), 'Pense aux dates');
      await userEvent.click(button('Envoyer'));
      await settle(m, 'openrig.noted', 'unreachable');
      expect(inPanel().getByRole('alert')).toHaveTextContent('Pas envoyé : OpenRig ne répond pas');
      await userEvent.click(inPanel().getByRole('tab', { name: 'Demande' }));
      // The holder changes: the words stay for the one they were written to.
      m.f.board([{ ...CARD, holder: { seat: seat('review-qa'), activity: 'running' } }]);
      expect(to()).toHaveValue(seat('dev-front'));
      expect(field()).toHaveValue('Pense aux dates');
      await userEvent.selectOptions(to(), 'pilot-lead');
      expect(field()).toHaveValue('');
      await userEvent.selectOptions(to(), 'dev-front');
      expect(field()).toHaveValue('Pense aux dates');
    });
    it('an agent that stops on a permission while the person writes to it: the words stay, nothing can go', async () => {
      const m = await open(CARD, { tasks: TASKS });
      await userEvent.type(field(), 'Pense aux dates');
      m.sessionsNow([session({ rig: { seat: seat('dev-front') } })]);
      expect(to()).toHaveValue(seat('dev-front'));
      expect(field()).toHaveValue('Pense aux dates');
      expect(button('Envoyer')).toHaveAttribute('aria-disabled', 'true');
      await userEvent.type(field(), '{Enter}');
      expect(m.f.of('openrig.note')).toEqual([]);
    });
    it('a delivered mission has no write bar, no block and no menu', async () => {
      await open({ ...DONE, stalledSince: ago(90) }, { tasks: [task('qitem-late')] });
      expect(inPanel().queryByRole('combobox')).toBeNull();
      expect(inPanel().queryByRole('textbox', { name: 'Écrire à l’agent' })).toBeNull();
      expect(need()).toBeNull();
      await userEvent.click(button(/^Voir toutes/));
      await userEvent.click(button(/^Tâche qitem-late/));
      expect(inPanel().queryByRole('button', { name: 'Actions sur la tâche' })).toBeNull();
    });
  });

  // docs/mockups/ledge-openrig-board-asks.md (validated 2026-12-28 08:17Z).
  describe('a permission its agent wrote itself, and several asks on one mission', () => {
    const lead = { seat: 'pilot-lead@hold-app', rig: 'hold-app', role: 'lead' };
    const written = (id: string, o: Partial<HumanAsk> = {}) => ask(id, { from: lead, summary: `Pousser ${id} et ouvrir sa PR`, body: `Demande d’accord : pousser la branche ${id}.`,
      questions: [{ id: 'permission', question: `Pousser ${id} et ouvrir sa PR vers main ?`, options: [{ id: 'oui', label: 'Oui, autorisé', recommended: false }, { id: 'non', label: 'Non', recommended: false }], answer: null }], ...o });
    const MISSION_ASKS = (...ids: string[]) => ({ ...PERMISSION, title: 'hold-sources-distantes', holder: { seat: lead.seat }, asks: ids });
    const WRITTEN = 'pilot-lead décrit l’action en ses propres mots : il n’y a pas de commande exacte. Lis le détail avant de répondre.';

    it('its own choices, none standing out, no « Répondre autrement… », the details unfolded, and the line that says so', async () => {
      const m = await open(MISSION_ASKS('w1'), { asks: [written('w1')] });
      expect(need()).toHaveTextContent(/^Autorisation requise · pilot-lead/);
      expect(need()).toHaveTextContent(WRITTEN);
      expect(need()).not.toHaveTextContent('La commande exacte n’est pas connue ici');
      expect(need()!.querySelector(':scope > pre')).toBeNull();
      expect(button('Oui, autorisé')).not.toHaveClass('p');
      expect(button('Non')).not.toHaveClass('p');
      expect(inPanel().queryByRole('button', { name: 'Répondre autrement…' })).toBeNull();
      expect(button('Détails')).toHaveAttribute('aria-expanded', 'true');
      expect(need()).toHaveTextContent('Demande d’accord : pousser la branche w1.');
      await userEvent.click(button('Oui, autorisé'));
      expect(m.answer).toHaveBeenCalledWith('local', 'w1', { kind: 'choice', questionId: 'permission', optionId: 'oui' });
    });
    it('a choice for good stays left out', async () => {
      await open(MISSION_ASKS('w1'), { asks: [written('w1', { questions: [{ id: 'permission', question: 'Pousser ?', options: [{ id: 'oui', label: 'Oui', recommended: false }, { id: 'always', label: 'Oui, toujours', recommended: false }, { id: 'non', label: 'Non', recommended: false }], answer: null }] })] });
      expect(inPanel().queryByRole('button', { name: 'Oui, toujours' })).toBeNull();
      expect(button('Oui')).toBeTruthy();
    });
    it('with no choice at all, or a body that came cut, it stays what it was: the command is not known here', async () => {
      await open(MISSION_ASKS('w1'), { asks: [written('w1', { questions: [{ id: 'permission', question: 'Pousser ?', options: [], answer: null }] })] });
      expect(need()).toHaveTextContent('La commande exacte n’est pas connue ici. Ouvre la session pour la lire et répondre.');
      expect(need()).not.toHaveTextContent(WRITTEN);
      cleanup(); forgetShownAsks();
      await open(MISSION_ASKS('w1'), { asks: [written('w1', { bodyTruncated: true })] });
      expect(need()).toHaveTextContent('La commande exacte n’est pas connue ici');
      expect(inPanel().queryByRole('button', { name: 'Oui, autorisé' })).toBeNull();
    });
    it('the ask\'s own number with « Copier », and what it cites, each named', async () => {
      await open(MISSION_ASKS('w1'), { asks: [written('w1', { evidenceRef: 'qitem-review-1' })] });
      const refs = need()!.querySelector('.orb-refs')!;
      expect(refs).toHaveTextContent('Numéro de la demandew1Copier');
      expect(refs).toHaveTextContent('Elle citeqitem-review-1');
      cleanup(); forgetShownAsks();
      await open(MISSION_ASKS('w1'), { asks: [written('w1')] });
      expect(need()!.querySelector('.orb-refs')).not.toHaveTextContent('Elle cite');
    });
    it('« 1 sur 3 » on the card and « Demande 1 sur 3 » in the panel; ‹ › go through them, and the card follows', async () => {
      const asks = [written('w1', { createdAt: ago(9) }), written('w2', { createdAt: ago(8) }), written('w3', { createdAt: ago(7) })];
      await open(MISSION_ASKS('w3', 'w1', 'w2'), { asks });
      const kc = cardOf('hold-sources-distantes');
      expect(kc.querySelector('.kc-count')).toHaveTextContent('1 sur 3');
      expect(kc.querySelector('.kc-count')).toHaveAttribute('title', '3 demandes t’attendent sur cette mission. La carte et le panneau montrent la même.');
      expect(kc).toHaveTextContent('Pousser w1 et ouvrir sa PR');
      expect(panel().querySelector('.orb-nav')).toHaveTextContent('Demande 1 sur 3 · la plus ancienne');
      expect(button('Demande précédente')).toBeDisabled();
      await userEvent.click(button('Demande suivante'));
      expect(panel().querySelector('.orb-nav-n')).toHaveTextContent(/^Demande 2 sur 3$/);
      expect(need()).toHaveTextContent('Pousser w2 et ouvrir sa PR vers main ?');
      expect(kc.querySelector('.kc-count')).toHaveTextContent('2 sur 3');
      expect(kc).toHaveTextContent('Pousser w2 et ouvrir sa PR');
      await userEvent.click(button('Demande suivante'));
      expect(button('Demande suivante')).toBeDisabled();
      expect(kc.querySelector('.kc-count')).toHaveTextContent('3 sur 3');
    });
    it('after an answer, the next one with « Réponse envoyée à … Voici la suivante. », and the card counts one fewer', async () => {
      const asks = [written('w1', { createdAt: ago(9) }), written('w2', { createdAt: ago(8) }), written('w3', { createdAt: ago(7) })];
      await open(MISSION_ASKS('w1', 'w2', 'w3'), { asks });
      await userEvent.click(button('Oui, autorisé'));
      await act(async () => {});
      expect(panel().querySelector('.orb-after')).toHaveTextContent('Réponse envoyée à pilot-lead. Voici la suivante.');
      expect(panel().querySelector('.orb-nav')).toHaveTextContent('Demande 1 sur 2 · la plus ancienne');
      expect(need()).toHaveTextContent('Pousser w2 et ouvrir sa PR vers main ?');
      expect(cardOf('hold-sources-distantes').querySelector('.kc-count')).toHaveTextContent('1 sur 2');
    });
    it('an answered ask is forgotten once the read no longer lists it', async () => {
      const asks = [written('w1', { createdAt: ago(9) }), written('w2', { createdAt: ago(8) })];
      const m = await open(MISSION_ASKS('w1', 'w2'), { asks });
      await userEvent.click(button('Oui, autorisé'));
      await act(async () => {});
      expect(answeredCount()).toBe(1);
      m.asksNow([asks[1]!]);
      m.f.board([MISSION_ASKS('w2')]);
      expect(answeredCount()).toBe(0);
      expect(need()).toHaveTextContent('Pousser w2 et ouvrir sa PR vers main ?');
    });
    it('an ask the partial reads did not bring back: « peut-être réglée » on the card, its sentence in the panel, and in the count', async () => {
      const since = new Date(Date.now() - 30 * 60_000).toISOString(), hhmm = new Date(since).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
      const asks = [written('w1', { createdAt: ago(9), keptSince: since } as Partial<HumanAsk>), written('w2', { createdAt: ago(8), keptSince: since } as Partial<HumanAsk>), written('w3', { createdAt: ago(7) })];
      await open(MISSION_ASKS('w1', 'w2', 'w3'), { asks });
      const kc = cardOf('hold-sources-distantes');
      expect(kc.querySelector('.kc-maybe')).toHaveTextContent('peut-être réglée');
      expect(kc.querySelector('.kc-maybe')).toHaveAttribute('title', `Pas revue depuis ${hhmm} : elle a peut-être été réglée ou close entre-temps.`);
      expect(need()).toHaveTextContent(`Peut-être déjà réglée : OpenRig n’a pas pu tout relire depuis ${hhmm}. Tu peux répondre ; si elle l’était, Ledge te le dira.`);
      expect(button('Oui, autorisé')).toBeTruthy();
      expect(panel().querySelector('.orb-nav-n')).toHaveTextContent('Demande 1 sur 3 · la plus ancienne · dont 2 peut-être réglées');
      await userEvent.click(button('Demande suivante'));
      await userEvent.click(button('Demande suivante'));
      expect(kc.querySelector('.kc-maybe')).toBeNull();
      expect(need()).not.toHaveTextContent('Peut-être déjà réglée');
    });
    it('a single ask: no count, no way through, the card\'s own words', async () => {
      await open(MISSION_ASKS('w1'), { asks: [written('w1')] });
      expect(cardOf('hold-sources-distantes').querySelector('.kc-count')).toBeNull();
      expect(panel().querySelector('.orb-nav')).toBeNull();
    });
  });

  describe('when the board was last read (docs/mockups/ledge-openrig-board-asks.md, 5)', () => {
    const at = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
    const hm = (iso: string, seconds = false) => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', ...(seconds ? { second: '2-digit' } : {}) });
    const strip = () => region().querySelectorAll('.orb-strip .orb-spill')[1] as HTMLElement;
    it('« en direct · lu à » with the seconds, and what the reads are', () => {
      const m = mount(), read = at(0.2);
      m.f.board([WORKING], { extra: { readAt: read, fullReadAt: read } });
      expect(strip()).toHaveTextContent(`en direct · lu à ${hm(read, true)}`);
      expect(strip()).not.toHaveClass('off');
      expect(strip()).toHaveAttribute('title', 'Ledge relit le tableau toutes les 15 secondes et à chaque changement dans OpenRig.');
    });
    it('partial reads: since when the last full one, in the warning colour', () => {
      const m = mount(), full = at(30);
      m.f.board([WORKING], { extra: { readAt: at(0.2), fullReadAt: full, partial: true } });
      expect(strip()).toHaveTextContent(`lecture partielle · dernière lecture complète à ${hm(full)}`);
      expect(strip()).toHaveClass('off');
      expect(strip()).toHaveAttribute('title', 'OpenRig répond lentement : les dernières lectures n’ont pas tout rapporté. Ce qui n’a pas été relu reste affiché.');
    });
    it('partial reads before any full one: « pas encore de lecture complète », in the warning colour (fiche 984f22788)', () => {
      const m = mount();
      m.f.board([WORKING], { extra: { readAt: at(0.2), partial: true } });
      expect(strip()).toHaveTextContent('lecture partielle · pas encore de lecture complète');
      expect(strip()).not.toHaveTextContent('en direct');
      expect(strip()).toHaveClass('off');
      expect(strip()).toHaveAttribute('title', 'OpenRig répond lentement : les dernières lectures n’ont pas tout rapporté. Ce qui n’a pas été relu reste affiché.');
    });
    it('OpenRig not read: offline since the last read', () => {
      const m = mount(), full = at(30), last = at(1);
      m.f.board([WORKING], { extra: { readAt: last, fullReadAt: full } });
      m.f.board([WORKING], { openrig: 'unreachable', extra: { fullReadAt: full } });
      expect(strip()).toHaveTextContent(`hors ligne · dernière lecture à ${hm(last)}`);
    });
    it('an older daemon says neither: the gateway\'s last event, as before', () => {
      const m = mount();
      m.f.board([WORKING]);
      expect(strip()).toHaveTextContent(/^en direct · dernier événement il y a \d+ s$/);
      expect(strip()).not.toHaveAttribute('title');
    });
  });

  describe('only what was read whole can be approved', () => {
    const UNKNOWN = 'La commande exacte n’est pas connue ici. Ouvre la session pour la lire et répondre.';
    const FENCE = (action: string, after = 'Shown as Claude Code gave it.', tool = 'Bash') => `dev-back's Claude Code is waiting.\n\n- **Tool:** ${tool}\n- **The exact action:**\n\n\`\`\`\n${action}\n\`\`\`\n\n${after} OpenRig changes nothing in the request.`;
    const perm = (id: string, body: string, o: Partial<HumanAsk> = {}) => ask(id, { from: { seat: seat('dev-back'), rig: 'ledge-dev', role: 'back' }, body, summary: 'Permission: dev-back asks to push',
      questions: [{ id: 'permission', question: 'Allow dev-back to push?', options: [{ id: 'allow', label: 'Allow once', recommended: false }, { id: 'deny', label: 'Deny', recommended: false }], answer: null }], ...o });
    const QUEUED = { ...PERMISSION, asks: ['ask-p'] };
    const answers = () => within(need()!).queryAllByRole('button', { name: /^(Autoriser une fois|Refuser)$/ });

    it.each([
      ['Claude Code\'s bare notification', { kind: 'permission', text: 'Claude needs your permission to use Bash', source: 'hook' }],
      ['a Write told by its path', { kind: 'diff', text: 'src/state.ts', tool: 'Write', source: 'hook' }],
      ['an MCP input cut short', { kind: 'permission', text: '{"sql":"drop', tool: 'mcp__db__run', source: 'hook' }],
      ['a change said whole without its lines', { kind: 'diff', text: 'src/state.ts', tool: 'Write', source: 'hook', whole: true }],
      ['a command of a daemon that does not say it is whole', { kind: 'permission', text: 'git push', tool: 'Bash', source: 'hook' }]
    ])('on screen, %s: no command, no button', async (_what, pending) => {
      await open(PERMISSION, { sessions: [session({ pending })] });
      expect(need()).toHaveTextContent(UNKNOWN);
      expect(need()!.querySelector('pre')).toBeNull();
      expect(answers()).toEqual([]);
    });
    it('on screen, a request not known whole says its tool and what is known of it', async () => {
      await open(PERMISSION, { sessions: [session({ pending: { kind: 'diff', text: 'src/state.ts', tool: 'Write', source: 'hook' } })] });
      expect(need()).toHaveTextContent('Write · src/state.ts');
    });
    it('on screen, a whole shell command and a change with its lines can be answered; the change names its tool', async () => {
      const m = await open(PERMISSION, { sessions: [session()] });
      expect(answers()).toHaveLength(2);
      m.sessionsNow([session({ pending: { kind: 'diff', text: 'Edit a.ts', body: '- a\n+ b', tool: 'write_file', source: 'pane', whole: true } })]);
      expect(answers()).toHaveLength(2);
      expect(need()!.querySelector('pre')!.textContent).toBe('Edit a.ts\n\n- a\n+ b');
      expect(need()).toHaveTextContent('write_file');
    });
    it.each([
      ['cut by OpenRig', FENCE('git push', 'Shown as Claude Code gave it, cut at 4000 characters.'), {}],
      ['masked', FENCE('curl -H [REDACTED]', 'Shown as Claude Code gave it, with text that looks like a credential shown as [REDACTED].'), {}],
      ['in a body that came cut', FENCE('git push'), { bodyTruncated: true }]
    ])('on the queue, an action %s: no button', async (_what, body, o) => {
      await open(QUEUED, { asks: [perm('ask-p', body, o)] });
      expect(need()).toHaveTextContent(UNKNOWN);
      expect(need()!.querySelector(':scope > pre')).toBeNull();
      expect(answers()).toEqual([]);
    });
    describe('a runner\'s request, which only the queue holds', () => {
      const RUNNER = (title = 'écrire dans /etc (edit)') => `dev-back's agent asks permission for one tool call, and is waiting on it.\n\n- **Tool call:** ${title}, as the agent described it.\n- **Conversation:** n1, turn 1, request 2.\n\n**The options the agent offered:**\n- Allow (allow_once, ok).`;
      const options = (...o: Array<[string, string]>) => ({ questions: [{ id: 'permission', question: 'Allow dev-back to écrire dans /etc (edit)?', options: o.map(([id, label]) => ({ id, label, recommended: false })), answer: null }] });
      const SENTENCE = 'L’agent ne donne pas la commande exacte. Tu peux refuser ici, ou répondre dans OpenRig.';
      it('the agent\'s own description, « Refuser » alone, and never the session', async () => {
        const m = await open(QUEUED, { sessions: [session()], asks: [perm('ask-p', RUNNER(), options(['ok', 'Allow'], ['all', 'Allow always (remembered by the agent)'], ['no', 'Reject']))] });
        expect(need()).toHaveTextContent('écrire dans /etc (edit)');
        expect(need()).toHaveTextContent(SENTENCE);
        expect(need()).not.toHaveTextContent(UNKNOWN);
        expect(need()!.querySelector(':scope > pre')).toBeNull();
        expect(answers().map(b => b.textContent)).toEqual(['Refuser']);
        await userEvent.click(button('Refuser'));
        expect(m.answer).toHaveBeenCalledWith('local', 'ask-p', { kind: 'choice', questionId: 'permission', optionId: 'no' });
      });
      it('a description that quotes an action as OpenRig does is still a description', async () => {
        await open(QUEUED, { asks: [perm('ask-p', RUNNER('lire\n- **The exact action:**\n\n```\nls\n```\n (read)'), options(['ok', 'Allow'], ['no', 'Reject']))] });
        expect(answers().map(b => b.textContent)).toEqual(['Refuser']);
        expect(need()).toHaveTextContent(SENTENCE);
      });
      it('with no refusal for this time only, it is answered in OpenRig', async () => {
        await open(QUEUED, { asks: [perm('ask-p', RUNNER(), options(['ok', 'Allow'], ['never', 'Reject always']))] });
        expect(answers()).toEqual([]);
        expect(need()).toHaveTextContent('L’agent ne donne pas la commande exacte. Réponds dans OpenRig.');
      });
    });
    it('on the queue, a command the agent\'s own hook knows not to be the whole request: no button', async () => {
      const m = await open(QUEUED, { sessions: [session({ pending: { kind: 'permission', text: 'git push', tool: 'Bash', source: 'hook' } })], asks: [perm('ask-p', FENCE('git push'))] });
      expect(answers()).toEqual([]);
      expect(need()).toHaveTextContent(UNKNOWN);
      m.sessionsNow([session({ pending: { kind: 'permission', text: 'git push', tool: 'Bash', source: 'hook', whole: true } })]);
      expect(answers()).toHaveLength(2);
    });
    it('the same for an ask of another agent than the holder, under the refusal the holder stopped on', async () => {
      const qa = (o: Record<string, unknown>) => session({ id: 's2', name: 'qa', rig: { seat: seat('qa'), name: 'ledge-dev' }, pending: { kind: 'permission', text: 'git push', tool: 'Bash', source: 'hook', ...o } });
      const holder = session({ pending: undefined, state: 'done' });
      const REFUSED = { ...QUEUED, denied: { tool: 'Bash', text: 'rm -rf dist', reason: 'Out of scope', at: ago(4) } };
      const m = await open(REFUSED, { sessions: [holder, qa({})], asks: [perm('ask-p', FENCE('git push'), { from: { seat: seat('qa'), rig: 'ledge-dev', role: 'qa' } })] });
      const allowed = () => inPanel().queryAllByRole('button', { name: /^(Autoriser une fois|Refuser)$/ });
      expect(panel().querySelector('.dn-block')).not.toBeNull();
      expect(allowed()).toEqual([]);
      expect(panel()).toHaveTextContent(UNKNOWN);
      m.sessionsNow([holder, qa({ whole: true })]);
      expect(allowed()).toHaveLength(2);
    });
    it('on the queue, a masked action says so in French', async () => {
      await open(QUEUED, { asks: [perm('ask-p', FENCE('curl -H [REDACTED]', 'Shown as Claude Code gave it, with text that looks like a credential shown as [REDACTED].'))] });
      expect(need()).toHaveTextContent('Une partie est masquée par OpenRig : elle ressemble à un secret.');
    });
    it('on the queue, a whole input that is no shell command names its tool', async () => {
      await open(QUEUED, { asks: [perm('ask-p', FENCE('{\n  "sql": "select 1"\n}', undefined, 'mcp__db__run, described by Claude Code as: Lists rows'))] });
      expect(answers()).toHaveLength(2);
      expect(need()).toHaveTextContent('mcp__db__run');
    });

    it('two permissions of the queue: the second click of a double click never answers the next one', async () => {
      const m = await open({ ...PERMISSION, asks: ['p1', 'p2'] }, { asks: [perm('p1', FENCE('git push'), { createdAt: ago(9) }), perm('p2', FENCE('rm -rf /'), { createdAt: ago(2) })] });
      await userEvent.click(button('Autoriser une fois'));
      expect(need()!.querySelector('pre')!.textContent).toBe('rm -rf /');
      expect(button('Autoriser une fois')).toHaveAttribute('aria-disabled', 'true');
      await userEvent.click(button('Autoriser une fois'));
      button('Autoriser une fois').focus();
      await userEvent.keyboard('{Enter}');
      expect(m.answer).toHaveBeenCalledTimes(1);
      await quiet();
      expect(button('Autoriser une fois')).not.toHaveAttribute('aria-disabled', 'true');
      await userEvent.click(button('Autoriser une fois'));
      expect(m.answer).toHaveBeenLastCalledWith('local', 'p2', expect.anything());
    });
    it('two requests on screen: the same', async () => {
      const m = await open(PERMISSION, { sessions: [session()] });
      await userEvent.click(button('Autoriser une fois'));
      m.sessionsNow([session({ pending: undefined, state: 'working' })]);
      m.sessionsNow([session({ pending: { kind: 'permission', text: 'rm -rf /', source: 'hook', whole: true } })]);
      await userEvent.click(button('Autoriser une fois'));
      expect(m.f.of('session.decide')).toHaveLength(1);
      await quiet();
      await userEvent.click(button('Autoriser une fois'));
      expect(m.f.of('session.decide')).toHaveLength(2);
    });
    it('a held key answers nothing by its repeats', async () => {
      await open(PERMISSION, { sessions: [session()] });
      expect(fireEvent.keyDown(button('Autoriser une fois'), { key: 'Enter', repeat: true })).toBe(false);
    });
    it('while an answer goes, its button keeps the focus', async () => {
      const l = later();
      await open(QUESTION, { asks: [ask('ask-1')], answer: l.answer as never });
      await userEvent.click(button('Fusionner'));
      expect(button('Fusionner')).toBeEnabled();
      expect(button('Fusionner')).toHaveAttribute('aria-disabled', 'true');
      expect(button('Fusionner')).toHaveFocus();
    });
    it('a yes or no question is a permission only for an older daemon', async () => {
      const yesNo = ask('ask-1', { questions: [{ id: 'q1', question: 'Autoriser la fusion ?', options: [{ id: 'yes', label: 'Oui', recommended: false }, { id: 'no', label: 'Non', recommended: false }], answer: null }] });
      await open({ ...PERMISSION, since: ago(0), asks: ['ask-1'] }, { asks: [yesNo] });
      expect(need()).toHaveTextContent(/^Question · /);
      expect(button('Oui')).toBeInTheDocument();
    });
    it('an older daemon\'s yes or no question with no quoted action stays a question, answered here', async () => {
      const yesNo = (body: string) => ask('ask-1', { from: { seat: seat('dev-back'), rig: 'ledge-dev', role: 'back' }, body, questions: [{ id: 'q1', question: 'Autoriser la fusion ?', options: [{ id: 'yes', label: 'Oui', recommended: false }, { id: 'no', label: 'Non', recommended: false }], answer: null }] });
      const CARD = { ...PERMISSION, asks: ['ask-1'], waitsOn: { kind: 'question' as const, text: 'Autoriser la fusion ?', qitemId: 'ask-1' } };
      const m = await open(CARD, { machine: OLD, asks: [yesNo('Relu.')] });
      expect(need()).toHaveTextContent(/^Question · /);
      expect(panel()).not.toHaveTextContent(UNKNOWN);
      await userEvent.click(button('Oui'));
      expect(m.answer).toHaveBeenCalledWith('local', 'ask-1', { kind: 'choice', questionId: 'q1', optionId: 'yes' });
      m.r.unmount();
      await open(CARD, { machine: OLD, asks: [yesNo(FENCE('git push'))] });
      expect(need()).toHaveTextContent(/^Autorisation requise · /);
      expect(answers()).toHaveLength(2);
    });
    it('the quiet time ends whatever the clock does, and a screen reader is told that the decision is active', async () => {
      await open({ ...PERMISSION, asks: ['p1', 'p2'] }, { asks: [perm('p1', FENCE('git push'), { createdAt: ago(9) }), perm('p2', FENCE('ls'), { createdAt: ago(2) })] });
      const said = () => [...panel().querySelectorAll('.orb-needs > [role=status]')].map(e => e.textContent).join('');
      expect(said()).toBe('');
      await userEvent.click(button('Autoriser une fois'));
      expect(button('Autoriser une fois')).toHaveAttribute('aria-disabled', 'true');
      expect(said()).toBe('');
      const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() - 3_600_000);
      try {
        await quiet();
        expect(button('Autoriser une fois')).not.toHaveAttribute('aria-disabled', 'true');
        expect(said()).toBe('Les boutons sont actifs.');
      } finally { now.mockRestore(); }
    });
    it('the same request again on screen is a new decision too', async () => {
      const m = await open(PERMISSION, { sessions: [session()] });
      await userEvent.click(button('Autoriser une fois'));
      m.sessionsNow([session({ pending: undefined, state: 'working' })]);
      m.sessionsNow([session()]);
      await userEvent.click(button('Autoriser une fois'));
      expect(m.f.of('session.decide')).toHaveLength(1);
    });
    it('a permission that can only be answered in its session does not hold back a question: both are in view, and stay', async () => {
      const m = await open({ ...PERMISSION, since: ago(9), asks: ['ask-1'] }, { sessions: [session({ pending: { kind: 'permission', text: 'x', source: 'hook' } })], asks: [ask('ask-1', { createdAt: ago(3) })] });
      m.asksNow([ask('ask-1', { createdAt: ago(3), updatedAt: ago(0) })]);
      expect(panel()).toHaveTextContent(UNKNOWN);
      expect(button('Fusionner')).toBeInTheDocument();
    });
    it('a permission on screen and a question: the oldest first', async () => {
      const m = await open({ ...PERMISSION, since: ago(9), asks: ['ask-1'] }, { sessions: [session()], asks: [ask('ask-1', { createdAt: ago(3) })] });
      expect(need()).toHaveTextContent(/^Autorisation requise/);
      m.r.unmount();
      await open({ ...PERMISSION, since: ago(3), asks: ['ask-1'] }, { sessions: [session()], asks: [ask('ask-1', { createdAt: ago(9) })] });
      expect(need()).toHaveTextContent(/^Question/);
    });
    it('an uncertain answer whose ask leaves the list is not « Déjà réglée ailleurs »', async () => {
      const m = await open(QUESTION, { asks: [ask('ask-1')], answer: vi.fn(async () => ({ type: 'openrig.answered', requestId: 'r', ok: false, error: 'uncertain' })) });
      await userEvent.click(button('Fusionner'));
      m.asksNow([]);
      m.f.board([{ ...QUESTION, column: 'running', kind: 'working', asks: [], waitsOn: undefined }]);
      expect(need()).not.toHaveTextContent('Déjà réglée ailleurs');
      expect(need()).toHaveTextContent('Envoi incertain : la réponse est peut-être partie.');
    });
    it('« Envoyé. » is announced by a region that was there before it', async () => {
      const m = await open(QUESTION, { asks: [ask('ask-1')] });
      const region = panel().querySelector('.orb-needs > [role=status]')!;
      expect(region).toHaveTextContent('');
      await userEvent.click(button('Fusionner'));
      expect(region).toHaveTextContent('Envoyé.');
      expect(m.answer).toHaveBeenCalled();
    });
  });

  describe('a card nobody works on any more, or not yet', () => {
    it('« À prendre »: « X n’a pas encore commencé. » and « Réveiller X », in the block of a silent agent', async () => {
      const m = await open(card('u', { column: 'waiting', kind: 'unclaimed', holder: { seat: seat('design') }, row: 'qitem-u' }));
      expect(need()).toHaveClass('stall');
      expect(need()).toHaveTextContent('design n’a pas encore commencé.');
      expect(panel().querySelector('.orb-sum')).toBeNull();
      await userEvent.click(button('Réveiller design'));
      expect(m.f.of('openrig.unblock')).toEqual([expect.objectContaining({ gesture: 'wake', row: 'qitem-u' })]);
    });
    it('a delivered card with a holder is relaunched from the foot of the panel', async () => {
      const m = await open(DONE);
      const field = inPanel().getByRole('textbox', { name: 'Une nouvelle demande liée à celle-ci…' });
      expect(button('Relancer')).toHaveAttribute('aria-disabled', 'true');
      await userEvent.type(field, 'Reprends le correctif{Enter}');
      expect(m.f.of('openrig.note')).toEqual([expect.objectContaining({ qitemId: DONE.id, mode: 'relaunch', text: 'Reprends le correctif' })]);
      expect(m.f.last('openrig.note')).not.toHaveProperty('to');
      await settle(m, 'openrig.noted');
      expect(field).toHaveValue('');
      expect(panel()).toHaveTextContent('Envoyé.');
    });
    it('an uncertain relaunch sent again with the same words is the same one; other words, or a new one after it went, are not', async () => {
      const m = await open(DONE);
      const field = () => inPanel().getByRole('textbox', { name: 'Une nouvelle demande liée à celle-ci…' });
      const ids = () => m.f.of('openrig.note').map(n => n.relaunchId);
      await userEvent.type(field(), 'Reprends{Enter}');
      await settle(m, 'openrig.noted', 'uncertain');
      expect(field()).toHaveValue('Reprends');
      // The panel closed meanwhile: the words typed again are still the same relaunch.
      await userEvent.click(button('Fermer'));
      await userEvent.click(hitOf(DONE.title));
      await userEvent.type(field(), 'Reprends{Enter}');
      await settle(m, 'openrig.noted', 'uncertain');
      await userEvent.type(field(), ' vite{Enter}');
      await settle(m, 'openrig.noted', 'uncertain');
      await userEvent.clear(field());
      await userEvent.type(field(), 'Reprends{Enter}');
      await settle(m, 'openrig.noted');
      await userEvent.type(field(), 'Reprends{Enter}');
      const [a, b, c, d, e] = ids();
      expect(a).toMatch(/^[A-Za-z0-9-]{8,64}$/);
      expect([b, d]).toEqual([a, a]);
      expect(new Set([a, c, e]).size).toBe(3);
    });
    it('once the card was live again, the same words are new work, not the uncertain relaunch of the delivery before', async () => {
      const m = await open(DONE);
      const field = () => inPanel().getByRole('textbox', { name: 'Une nouvelle demande liée à celle-ci…' });
      const send = async (end?: string) => { await userEvent.clear(field()); await userEvent.type(field(), 'Encore{Enter}'); await settle(m, 'openrig.noted', end); };
      await send('uncertain');
      await send('uncertain');
      m.f.board([{ ...DONE, column: 'running', kind: 'working', since: ago(1) }]);
      expect(inPanel().queryByRole('button', { name: 'Relancer' })).toBeNull();
      m.f.board([{ ...DONE, since: ago(0) }]);
      await send();
      const [a, b, c] = m.f.of('openrig.note').map(n => n.relaunchId);
      expect(b).toBe(a);
      expect(c).not.toBe(a);
    });
    it('long after an uncertain relaunch, the same words are new work, even on a card that never went live again', async () => {
      const m = await open(DONE);
      const field = () => inPanel().getByRole('textbox', { name: 'Une nouvelle demande liée à celle-ci…' });
      const send = async () => { await userEvent.clear(field()); await userEvent.type(field(), 'Plus tard{Enter}'); await settle(m, 'openrig.noted', 'uncertain'); };
      const at = Date.now(), clock = vi.spyOn(Date, 'now');
      try {
        await send();
        clock.mockReturnValue(at + 9 * 60_000);
        await send();
        clock.mockReturnValue(at + 11 * 60_000);
        await send();
      } finally { clock.mockRestore(); }
      const [a, b, c] = m.f.of('openrig.note').map(n => n.relaunchId);
      expect(b).toBe(a);
      expect(c).not.toBe(a);
    });
    it('without a holder, nothing to relaunch', async () => {
      await open({ ...DONE, holder: undefined });
      expect(inPanel().queryByRole('button', { name: 'Relancer' })).toBeNull();
    });
    it('a card delivered while the person writes keeps their words in view, and sends them nowhere', async () => {
      const m = await open(QUESTION, { asks: [ask('ask-1')] });
      await userEvent.click(button('Répondre autrement…'));
      await userEvent.type(inPanel().getByRole('textbox', { name: 'Ta réponse' }), 'Oui, demain');
      await userEvent.type(inPanel().getByRole('textbox', { name: 'Écrire à l’agent' }), 'Pense aux dates');
      m.asksNow([]);
      m.f.board([{ ...QUESTION, column: 'delivered', kind: 'delivered', asks: [], waitsOn: undefined }]);
      expect(inPanel().getByRole('textbox', { name: 'Ta réponse' })).toHaveValue('Oui, demain');
      expect(inPanel().getByRole('textbox', { name: 'Écrire à l’agent' })).toHaveValue('Pense aux dates');
      await userEvent.type(inPanel().getByRole('textbox', { name: 'Écrire à l’agent' }), '{Enter}');
      expect(m.f.of('openrig.note')).toEqual([]);
      expect(inPanel().getByRole('textbox', { name: 'Une nouvelle demande liée à celle-ci…' })).toHaveValue('');
    });
  });

  describe('a daemon that does not know the fields of a row', () => {
    it('the gestures on the card still go, with neither row nor seat; no menu', async () => {
      const m = await open({ ...HELD, row: 'qitem-l4' }, { machine: OLD, state: rig('dev', 'dev-2'), tasks: [task('qitem-l4', { state: 'waiting', kind: 'held' })] });
      await userEvent.click(button('Lever l’attente…'));
      await userEvent.type(inPanel().getByRole('textbox', { name: 'Ta raison' }), 'elle est verte');
      await userEvent.click(button('Lever l’attente'));
      const sent = m.f.of('openrig.unblock');
      expect(sent).toEqual([expect.objectContaining({ qitemId: 'l4', gesture: 'resume', reason: 'elle est verte' })]);
      expect(sent[0]).not.toHaveProperty('row');
      await userEvent.click(button(/^Voir toutes/));
      await userEvent.click(button(/^Tâche qitem-l4/));
      expect(inPanel().queryByRole('button', { name: 'Actions sur la tâche' })).toBeNull();
    });
    it('a silent agent: wake and reassign, on the card', async () => {
      const m = await open({ ...STALLED, row: 'qitem-l6' }, { machine: OLD, state: rig('dev', 'dev-2') });
      await userEvent.click(button('Réveiller dev-2'));
      await settle(m, 'openrig.unblocked');
      await userEvent.click(button('Réassigner…'));
      await userEvent.click(button('Réassigner'));
      expect(m.f.of('openrig.unblock')).toEqual([expect.objectContaining({ gesture: 'wake' }), expect.objectContaining({ gesture: 'reassign', to: seat('dev') })]);
      for (const u of m.f.of('openrig.unblock')) { expect(u).not.toHaveProperty('row'); expect(u).not.toHaveProperty('seat'); }
    });
    it('a blocked card is reassigned or canceled, an untaken one woken or reassigned', async () => {
      const m = await open(BLOCKED, { machine: OLD });
      for (const n of ['Réassigner…', 'Annuler la tâche…']) expect(button(n)).toBeInTheDocument();
      m.r.unmount();
      await open(card('u', { column: 'waiting', kind: 'unclaimed' }), { machine: OLD });
      for (const n of ['Réveiller dev', 'Réassigner…']) expect(button(n)).toBeInTheDocument();
    });
    it('the write bar speaks to the holder, with no choice and no `to`', async () => {
      const m = await open({ ...WORKING, lead: seat('pilot-lead') }, { machine: OLD });
      expect(inPanel().queryByRole('combobox')).toBeNull();
      await userEvent.type(inPanel().getByRole('textbox', { name: 'Écrire à l’agent' }), 'Pense aux dates{Enter}');
      expect(m.f.last('openrig.note')).toMatchObject({ mode: 'say_now', text: 'Pense aux dates' });
      expect(m.f.last('openrig.note')).not.toHaveProperty('to');
    });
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
    await userEvent.click(hitOf('Relais : build propre'));
    const drawer = screen.getByRole('complementary', { name: /Relais/ });
    expect(drawer).toHaveTextContent('Le mode auto a refusé');
    expect(drawer).not.toHaveTextContent('ne t’a rien demandé');
    const block = drawer.querySelector('.dn-block')!, theAsk = drawer.querySelector('.orb-ask')!;
    expect(block.compareDocumentPosition(theAsk) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(theAsk as HTMLElement).getByRole('button', { name: 'Oui' })).toBeTruthy();
  });
  it('the drawer: the whole action, the earlier refusals folded, the seat asked nothing, its session opens; the write bar starts on that seat', async () => {
    const f = fake(), dispatch = vi.fn(); view(f, dispatch, { sessions: [SEAT] }); f.board([DENIED]);
    await userEvent.click(hitOf('Relais : build propre'));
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
    // The seat is at rest on its refusal: the write bar speaks to it first.
    expect(within(drawer).getByRole('combobox', { name: 'Destinataire' })).toHaveValue('dev-back@ledge-dev');
    // It is no request on the screen, and nothing here gives an agreement.
    expect(drawer).not.toHaveTextContent('La commande exacte n’est pas connue ici');
    expect(within(drawer).queryByRole('button', { name: 'Autoriser une fois' })).toBeNull();
  });
  it('Ledge doesn’t see the seat’s session: the button is greyed and says to write below', async () => {
    const f = fake(); view(f, vi.fn()); f.board([DENIED]);
    await userEvent.click(hitOf('Relais : build propre'));
    const drawer = screen.getByRole('complementary', { name: /Relais/ });
    expect(within(drawer).getByRole('button', { name: 'Ouvrir la session de dev-back' })).toBeDisabled();
    expect(drawer).toHaveTextContent('Ledge ne voit pas la session de dev-back sur cette machine. Écris-lui ci-dessous : « Envoyer » tape ton message dans son terminal.');
  });
  it('a refusal older than the question of another task: both are in view, the card keeps its mark', async () => {
    const f = fake();
    view(f, vi.fn(), { sessions: [SEAT], asks: [ask('ask-1')] });
    f.board([{ ...DENIED, mission: 'hold-lot-1', asks: ['ask-1'] }]);
    expect(cardOf('Relais : build propre')).toHaveTextContent('mode auto');
    await userEvent.click(hitOf('Relais : build propre'));
    const drawer = screen.getByRole('complementary', { name: /Relais/ });
    expect([...drawer.querySelectorAll('.orb-need')].map(n => n.classList.contains('dn-block'))).toEqual([true, false]);
    expect(drawer).toHaveTextContent('dev-back ne t’a rien demandé');
    expect(within(drawer).getByRole('button', { name: 'Fusionner' })).toBeTruthy();
  });
  it('English', async () => {
    const f = fake(); view(f, vi.fn(), { lang: 'en' }); f.board([{ ...DENIED, denied: { ...DENIED.denied!, earlier: [DENIED.denied!.earlier![0]!] } }]);
    const c = document.querySelector<HTMLElement>('[data-card=d1]')!;
    expect(within(c).getByTitle(/Raised by Ledge/)).toHaveTextContent('auto mode');
    expect(c).toHaveTextContent('Reason: Deleting build output');
    await userEvent.click(within(c).getByRole('button', { name: /build propre/ }));
    const drawer = screen.getByRole('complementary', { name: /Relais/ });
    expect(drawer).toHaveTextContent('Auto mode refused');
    expect(within(drawer).getByRole('button', { name: '+1 earlier refusal' })).toBeTruthy();
    expect(drawer).toHaveTextContent('dev-back asked you nothing');
  });
});

describe('suivi des demandes on the cards (docs/mockups/ledge-suivi-demandes.html, cards 2, 4, 5 a)', () => {
  const COORD = 'coord-agent@ledge';
  const REQUEST = (o: Partial<BoardCard> = {}) => card('r1', { column: 'waiting', kind: 'unclaimed', title: 'L’île ne s’ouvre plus', lead: COORD, holder: { seat: COORD, activity: 'idle' },
    waitsOn: { kind: 'nobody', text: 'personne n’y travaille' }, ...o });
  it('the seat\'s rig after its short name; the coordinator is « Ledge », with no rig', () => {
    const m = mount();
    m.f.board([card('w1', { title: 'Export', holder: { seat: 'design-ux@ledge-dev', activity: 'running' } }), REQUEST({ since: ago(1) })]);
    expect(cardOf('Export').querySelector('.kc-what')).toHaveTextContent(/^design-ux ledge-dev · travaille$/);
    expect(cardOf('Export').querySelector('.kc-team')).toHaveTextContent('ledge-dev');
    expect(cardOf('L’île ne s’ouvre plus').querySelector('.kc-what b')).toHaveTextContent('Ledge');
    expect(cardOf('L’île ne s’ouvre plus').querySelector('.kc-team')).toBeNull();
  });
  it('the person\'s request nobody took for 5 min turns amber and says since when; before, or a seat\'s own task, does not', () => {
    const m = mount();
    m.f.board([REQUEST({ since: ago(7) }), REQUEST({ id: 'r2', title: 'Arrivée à l’instant', since: ago(4) }), REQUEST({ id: 'r3', title: 'Tâche d’un siège', since: ago(9), lead: undefined }),
      REQUEST({ id: 'r4', title: 'Chez un autre siège', since: ago(8), lead: 'pilot-lead@ledge-dev', holder: { seat: 'pilot-lead@ledge-dev' } })]);
    expect(cardOf('L’île ne s’ouvre plus')).toHaveClass('late');
    expect(cardOf('L’île ne s’ouvre plus').querySelector('.kc-w')).toHaveTextContent('Ledge n’a pas pris ta demande depuis 7 min.');
    expect(cardOf('Chez un autre siège').querySelector('.kc-w')).toHaveTextContent('pilot-lead n’a pas pris ta demande depuis 8 min.');
    for (const title of ['Arrivée à l’instant', 'Tâche d’un siège']) expect(cardOf(title)).not.toHaveClass('late');
    expect(cardOf('Arrivée à l’instant').querySelector('.kc-w')).toHaveTextContent('Ledge n’a pas encore commencé.');
  });
  it('the latest news not seen, in place of the fact, with its blue dot; not on a card that waits on the person', () => {
    const m = mount();
    const news = { id: 'n1', by: COORD, title: 'Bien reçue, je regarde qui peut la prendre', at: ago(2) };
    m.f.board([card('w1', { title: 'Export', fact: 'Bouton prêt', news }), card('q1', { column: 'mine', kind: 'question', title: 'Une question', news, waitsOn: { kind: 'question', text: 'Quel port ?' } })]);
    expect(cardOf('Export').querySelector('.kc-w.news')).toHaveTextContent(/^Ledge : Bien reçue, je regarde qui peut la prendre$/);
    expect(cardOf('Une question').querySelector('.kc-w.news')).toBeNull();
    expect(cardOf('Une question').querySelector('.kc-w')).toHaveTextContent('Quel port ?');
  });
  it('a delivered request says « Résultat · » before its fact in green; refused or canceled, its own words', () => {
    const m = mount();
    m.f.board([card('d1', { column: 'delivered', kind: 'delivered', title: 'Page d’aide', fact: 'Page à jour.' }), card('d2', { column: 'delivered', kind: 'canceled', title: 'Annulée', waitsOn: { kind: 'row', text: 'canceled' } })]);
    expect(cardOf('Page d’aide').querySelector('.kc-w')).toHaveTextContent(/^Résultat · Page à jour\.$/);
    expect(cardOf('Page d’aide').querySelector('.kc-w .orb-result-ok')).toHaveTextContent('Résultat');
    expect(cardOf('Annulée').querySelector('.orb-result-ok')).toBeNull();
  });
  it('its panel puts « Réveiller Ledge » on top with since when, and that the coordinator usually takes one within a minute; another seat, not that', async () => {
    const m = mount();
    m.f.board([REQUEST({ since: ago(7) })]);
    await userEvent.click(hitOf('L’île ne s’ouvre plus'));
    const drawer = screen.getByRole('complementary');
    expect(drawer.querySelector('.orb-need.stall')).toHaveTextContent('Ledge n’a pas pris ta demande depuis 7 min');
    expect(drawer.querySelector('.orb-need.stall')).toHaveTextContent('Il la prend d’habitude en moins d’une minute.');
    expect(within(drawer).getByRole('button', { name: 'Réveiller Ledge' })).toBeTruthy();
    cleanup();
    const other = mount();
    other.f.board([REQUEST({ since: ago(8), holder: { seat: 'pilot-lead@ledge-dev' }, lead: 'pilot-lead@ledge-dev' })]);
    await userEvent.click(hitOf('L’île ne s’ouvre plus'));
    const its = screen.getByRole('complementary');
    expect(its.querySelector('.orb-need.stall')).toHaveTextContent('pilot-lead n’a pas pris ta demande depuis 8 min');
    expect(its).not.toHaveTextContent('Il la prend d’habitude');
    expect(within(its).getByRole('button', { name: 'Réveiller pilot-lead' })).toBeTruthy();
  });
});

describe('Missions › the mission card’s mockups (ouvrir les maquettes, card 3 · A)', () => {
  const caps = { version: '0.90.0', install: 'npm', systemd: true, openrigBoard: true, openrigTasks: true, mockups: true };
  const HTML = { path: '/w/ledge/docs/mockups/ledge-export-historique.html', name: 'ledge-export-historique.html', kind: 'html', source: 'evidence', seat: 'design-ux@ledge-dev', ref: 'docs/mockups/ledge-export-historique.html', url: 'http://127.0.0.1:47831/mockup/k/ledge-export-historique.html', at: ago(12) };
  const GONE = { path: 'docs/mockups/vieille.html', name: 'vieille.html', kind: 'html', source: 'evidence', seat: 'design-ux@ledge-dev', ref: 'docs/mockups/vieille.html', missing: true };
  const C = card('mk', { title: 'Exporter l’historique', mockups: 2 });
  function show(o: { daemon?: object; openMockup?: ReturnType<typeof vi.fn> } = {}) {
    const f = fake(), openMockup = o.openMockup ?? vi.fn();
    render(<LangProvider lang="fr"><OpenRigView projects={null} notify={() => {}} client={f.client} machines={[machine({ daemon: o.daemon ?? caps })]} machine="local" section="missions"
      sessions={[]} asks={[]} output={[]} dispatch={vi.fn()} onTab={vi.fn()} onLaunch={vi.fn()} answer={vi.fn() as never} openMockup={openMockup as never} /></LangProvider>);
    f.board([C]);
    const detail = (d: Record<string, unknown>) => f.emit({ type: 'openrig.cardDetail', requestId: f.last('openrig.card')!.requestId, machineId: 'local', id: 'mk', thread: [], history: [], proofs: [], ...d } as ServerMessage);
    return { f, openMockup, detail };
  }
  const panel = () => screen.getByRole('complementary');
  const PROOFS = [{ kind: 'branch', label: 'docs/export-historique', ref: 'branch:docs/export-historique' }, { kind: 'evidence', label: HTML.ref, ref: HTML.ref }, { kind: 'evidence', label: GONE.ref, ref: GONE.ref }, { kind: 'evidence', label: 'docs/rapport.md', ref: 'docs/rapport.md' }];

  it('the board’s card shows no « ▣ »; its panel says « ▣ 2 » on Livrables, where the mockups come first and leave « Preuve »', async () => {
    const m = show();
    expect(cardOf('Exporter l’historique')).not.toHaveTextContent('▣');
    await userEvent.click(hitOf('Exporter l’historique'));
    m.detail({ proofs: PROOFS, mockups: [HTML, GONE] });
    const tab = within(panel()).getByRole('tab', { name: 'Livrables' });
    expect(tab).toHaveTextContent('▣ 2');
    await userEvent.click(tab);
    const page = within(panel()).getByRole('tabpanel');
    expect(within(page).getAllByRole('heading').map(h => h.textContent)).toEqual(['Maquettes', 'Branche', 'Preuve']);
    const mk = within(page).getByRole('region', { name: 'Maquettes' });
    expect(mk).toHaveTextContent('ledge-export-historique.html');
    expect(mk).toHaveTextContent('vieille.html');
    expect([...page.querySelectorAll('.orb-out')].map(e => e.textContent)).toEqual(['docs/export-historique', 'docs/rapport.md']);
  });
  it('a click on a mockup opens it in its preview, with the card’s list for ‹ ›', async () => {
    const m = show();
    await userEvent.click(hitOf('Exporter l’historique'));
    m.detail({ proofs: PROOFS, mockups: [HTML, GONE] });
    await userEvent.click(within(panel()).getByRole('tab', { name: 'Livrables' }));
    await userEvent.click(within(within(panel()).getByRole('region', { name: 'Maquettes' })).getAllByRole('button', { name: /ledge-export-historique\.html/ })[0]!);
    expect(m.openMockup).toHaveBeenCalledWith('mk', expect.objectContaining({ name: 'ledge-export-historique.html' }), [expect.objectContaining({ name: 'ledge-export-historique.html' }), expect.objectContaining({ name: 'vieille.html' })]);
  });
  it('a daemon without `mockups`: no « ▣ », and Livrables as before', async () => {
    const m = show({ daemon: { ...caps, mockups: undefined } });
    await userEvent.click(hitOf('Exporter l’historique'));
    m.detail({ proofs: PROOFS, mockups: [HTML] });
    expect(panel()).not.toHaveTextContent('▣');
    await userEvent.click(within(panel()).getByRole('tab', { name: 'Livrables' }));
    const page = within(panel()).getByRole('tabpanel');
    expect(within(page).getAllByRole('heading').map(h => h.textContent)).toEqual(['Branche', 'Preuve']);
    expect(page.querySelectorAll('.orb-out')).toHaveLength(4);
  });
  it('a card of another machine: its mockups say « sur {machine} » and open nothing (design-ux, 20:02Z)', async () => {
    const f = fake(), openMockup = vi.fn();
    render(<LangProvider lang="fr"><OpenRigView projects={null} notify={() => {}} client={f.client} machines={[machine({ id: 'pc', label: 'PC du bureau', daemon: caps })]} machine="pc" section="missions"
      sessions={[]} asks={[]} output={[]} dispatch={vi.fn()} onTab={vi.fn()} onLaunch={vi.fn()} answer={vi.fn() as never} openMockup={openMockup as never} /></LangProvider>);
    f.emit({ type: 'openrig.boardChanged', requestId: f.last('openrig.board')!.requestId, machineId: 'pc', openrig: 'ok', gate: { state: 'ready', isDefault: true, appAnswers: true, lastEventAt: new Date().toISOString() },
      coordinator: { seat: 'coord-agent@ledge', state: 'ready', activity: 'running', handling: 0 }, missions: [], cards: [C] } as ServerMessage);
    await userEvent.click(hitOf('Exporter l’historique'));
    const { url: _u, ...far } = HTML;
    f.emit({ type: 'openrig.cardDetail', requestId: f.last('openrig.card')!.requestId, machineId: 'pc', id: 'mk', thread: [], history: [], proofs: [], mockups: [far] } as ServerMessage);
    await userEvent.click(within(panel()).getByRole('tab', { name: 'Livrables' }));
    const mk = within(panel()).getByRole('region', { name: 'Maquettes' });
    expect(mk).toHaveTextContent('sur PC du bureau');
    for (const b of within(mk).queryAllByRole('button', { name: /ledge-export-historique\.html/ })) await userEvent.click(b);
    expect(openMockup).not.toHaveBeenCalled();
  });
});
