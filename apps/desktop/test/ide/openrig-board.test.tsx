import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { DaemonClient, MachineState } from '@ledge/fleet';
import type { BoardCard, ClientMessage, GateStatus, HumanAsk, OpenRigCardDetail, OpenRigState, ServerMessage, Session } from '@ledge/protocol';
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
    board: (cards: BoardCard[], o: { gate?: Partial<GateStatus>; openrig?: 'ok' | 'unreachable'; requestId?: string; archiveAfterMs?: number; missions?: Array<{ id: string; title: string }> } = {}) => emit({
      type: 'openrig.boardChanged', ...(o.requestId === undefined ? { requestId: last('openrig.board')!.requestId } : {}), machineId: 'local',
      openrig: o.openrig ?? 'ok', gate: { state: 'ready', isDefault: true, appAnswers: true, lastEventAt: new Date(Date.now() - 4000).toISOString(), ...o.gate },
      coordinator: { seat: 'coord-agent@ledge', state: 'ready', activity: 'running', handling: 2 },
      missions: o.missions ?? [{ id: 'hold-lot-1', title: 'Hold · lot 1' }], cards, ...(o.archiveAfterMs !== undefined ? { archiveAfterMs: o.archiveAfterMs } : {})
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

function mount(o: { machine?: MachineState; asks?: HumanAsk[]; state?: OpenRigState; answer?: ReturnType<typeof vi.fn>; sessions?: Session[] } = {}) {
  const f = fake(), dispatch = vi.fn();
  const answer = o.answer ?? vi.fn(async (_m: string, qitemId: string) => ({ type: 'openrig.answered', requestId: 'r', qitemId, ok: true, outcome: 'answered' }));
  const view = (asks: HumanAsk[]) => <LangProvider lang="fr"><OpenRigView client={f.client} machines={[o.machine ?? machine()]} machine="local" section="missions"
    sessions={o.sessions ?? []} asks={asks.map(a => ({ ...a, machineId: 'local' }))} output={[]} dispatch={dispatch} onTab={vi.fn()} onLaunch={vi.fn()} answer={answer as never} /></LangProvider>;
  const r = render(view(o.asks ?? []));
  /** The person's asks as a later `openrig.asksChanged` gives them. */
  const asksNow = (asks: HumanAsk[]) => act(() => { r.rerender(view(asks)); });
  return { f, dispatch, answer, r, asksNow };
}
const region = () => screen.getByRole('region', { name: 'Missions' });
/** A card opens by its « Détails » button, stretched over it; the card itself is what holds its texts. */
const hitOf = (title: string) => screen.getByRole('button', { name: new RegExp(`^Détails : .*${title}`) });
const cardOf = (title: string) => hitOf(title).closest<HTMLElement>('.kc')!;

describe('the Missions board', () => {
  it('is the first section of the sidebar\'s menu (#194), with the À toi count', () => {
    const f = fake();
    render(<LangProvider lang="fr"><OpenRigRail client={f.client} machines={[machine()]} machine="local" section={null} sessions={[]} asks={[]} output={[]} dispatch={vi.fn()} onLaunch={vi.fn()} /></LangProvider>);
    f.board([QUESTION, WORKING]);
    const nav = screen.getByRole('navigation');
    expect(within(nav).getAllByRole('button')[0]).toHaveTextContent(/^Missions\s*1$/);
  });
  it('an older daemon: the section shows today\'s Overview and asks for no board', () => {
    const m = mount({ machine: machine({ daemon: { version: '0.80.0', install: 'npm', systemd: true } }) });
    expect(m.f.of('openrig.board')).toEqual([]);
    m.f.emit({ type: 'openrig.state', requestId: m.f.last('openrig.status')!.requestId, machineId: 'local', state: {
      installed: true, version: '0.8.1', daemon: { state: 'running' }, kernel: { state: 'ready' }, at: ago(0), rigs: [] } } as ServerMessage);
    expect(screen.getByRole('heading', { name: 'Vue d’ensemble' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Vue d’ensemble' })).toBeInTheDocument();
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
  it('the machine offline: the last board stays, marked « hors ligne »', () => {
    const m = mount(); m.f.board([WORKING]);
    m.f.emit({ type: 'openrig.boardChanged', requestId: m.f.last('openrig.board')!.requestId, machineId: 'local', openrig: 'unreachable', gate: { state: 'unreachable', isDefault: false, appAnswers: false }, missions: [], cards: [], error: 'offline' } as ServerMessage);
    expect(cardOf('Bloc de code qui dépasse')).toBeInTheDocument();
    expect(region()).toHaveTextContent('hors ligne');
  });
  it('« Écrire à Ledge » opens the coordinator\'s thread', async () => {
    const f = fake(), dispatch = vi.fn();
    const coord = { id: 'coord-1', name: 'Ledge', tool: 'claude', cwd: '/w', title: 'Ledge', tmuxSession: 'coord-agent@ledge', rig: { seat: 'coord-agent@ledge' }, state: 'idle', helpers: [], startedAt: ago(9), lastActivityAt: ago(1), source: 'openrig' };
    render(<LangProvider lang="fr"><OpenRigView client={f.client} machines={[machine()]} machine="local" section="missions" sessions={[coord as never]} asks={[]} output={[]} dispatch={dispatch} onTab={vi.fn()} onLaunch={vi.fn()} /></LangProvider>);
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
    expect(cardOf('Miniatures')).toHaveTextContent('review · t’attend');
    expect(cardOf('Bloc de code')).toHaveTextContent('dev · travaille');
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

describe('the drawer', () => {
  it('the reply modes follow replyModes; « Répondre » sends openrig.answer, the others openrig.note', async () => {
    const m = mount({ asks: [ask('ask-1')] }); m.f.board([QUESTION, WORKING]);
    await userEvent.click(hitOf('Miniatures au premier scan'));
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
    await userEvent.click(hitOf('Bloc de code qui dépasse'));
    const modes = screen.getByRole('group', { name: 'Répondre' });
    expect(within(modes).getAllByRole('radio').map(b => b.textContent)).toEqual(['Commenter', 'Dire maintenant', 'Relancer']);
  });
  it('the ask\'s options are there; answered elsewhere, a late click shows « Déjà réglée ailleurs »', async () => {
    const m = mount({ asks: [ask('ask-1')], answer: vi.fn(async (_m: string, qitemId: string) => ({ type: 'openrig.answered', requestId: 'r', qitemId, ok: true, outcome: 'already' })) });
    m.f.board([QUESTION]);
    await userEvent.click(hitOf('Miniatures au premier scan'));
    const drawer = screen.getByRole('complementary', { name: /Miniatures/ });
    await userEvent.click(within(drawer).getByRole('button', { name: /Fusionner/ }));
    expect(m.answer).toHaveBeenCalledWith('local', 'ask-1', { kind: 'choice', questionId: 'q1', optionId: 'yes' });
    expect(drawer).toHaveTextContent('Déjà réglée ailleurs');
  });
  it('a question answered elsewhere greys its buttons', async () => {
    const answered = ask('ask-1', { questions: [{ id: 'q1', question: 'Fusionner ?', options: [{ id: 'yes', label: 'Fusionner', recommended: false }, { id: 'no', label: 'Attendre', recommended: false }], answer: { kind: 'option', id: 'yes' } }] });
    const m = mount({ asks: [answered] }); m.f.board([QUESTION]);
    await userEvent.click(hitOf('Miniatures au premier scan'));
    const drawer = screen.getByRole('complementary', { name: /Miniatures/ });
    expect(within(drawer).queryByRole('button', { name: /^Attendre$/ })).toBeNull();
  });
  it('a question settled elsewhere while the drawer is open stays greyed, and the « Répondre » draft never becomes a note', async () => {
    const m = mount({ asks: [ask('ask-1')] }); m.f.board([QUESTION]);
    await userEvent.click(hitOf('Miniatures au premier scan'));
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
    await userEvent.click(hitOf('Miniatures au premier scan'));
    const drawer = screen.getByRole('complementary', { name: /Miniatures/ });
    await userEvent.type(within(drawer).getByRole('textbox'), 'Oui.');
    m.asksNow([ask('ask-1', { questions: [{ id: 'q1', question: 'Fusionner ?', options: [{ id: 'yes', label: 'Fusionner', recommended: true }], answer: { kind: 'option', id: 'yes' } }] })]);
    expect(within(drawer).getAllByText('Déjà réglée ailleurs').length).toBeGreaterThan(0);
    expect(within(drawer).getByRole('button', { name: 'Envoyer' })).toBeDisabled();
    expect(m.f.of('openrig.note')).toEqual([]);
  });
  it('« Réassigner… » asks for the seat, then sends openrig.unblock', async () => {
    const m = mount(); m.f.board([STALLED]);
    await userEvent.click(hitOf('Doc d’installation'));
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
    await userEvent.click(hitOf('Jetons'));
    let drawer = screen.getByRole('complementary', { name: /Jetons/ });
    await userEvent.click(within(drawer).getByRole('button', { name: 'Lever l’attente' }));
    await userEvent.click(within(drawer).getByRole('button', { name: 'Confirmer' }));
    expect(m.f.of('openrig.unblock')).toEqual([expect.objectContaining({ qitemId: 'l4', gesture: 'resume' })]);
    await userEvent.click(hitOf('Tests Mica'));
    drawer = screen.getByRole('complementary', { name: /Tests Mica/ });
    expect(within(drawer).queryByRole('button', { name: 'Lever l’attente' })).toBeNull();
    await userEvent.click(within(drawer).getByRole('button', { name: 'Aller à ce qui bloque' }));
    expect(screen.getByRole('complementary', { name: /Miniatures au premier scan/ })).toBeInTheDocument();
  });
});

describe('the mission panel (#217; docs/mockups/ledge-missions-answer.html)', () => {
  type Detail = Partial<Omit<OpenRigCardDetail, 'type' | 'requestId' | 'machineId' | 'id'>>;
  /** Local times, so the clock the panel shows does not depend on the machine's zone. */
  const at = (h: number, min: number, daysAgo = 0) => { const d = new Date(); d.setDate(d.getDate() - daysAgo); d.setHours(h, min, 0, 0); return d.toISOString(); };
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(2026, 11, 22, 10, 6)); });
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
      [card('u', { column: 'waiting', kind: 'unclaimed' }), 'dev n’a pas encore commencé.'], [STALLED, 'dev-2 ne donne plus signe d’activité.']] as const) {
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
  it.each([
    ['Lever l’attente', 'resume', HELD, 'elle est verte'], ['Lever l’attente', 'resume', HELD, null], ['Annuler la tâche', 'cancel', BLOCKED, 'plus utile'], ['Annuler la tâche', 'cancel', BLOCKED, null]
  ] as const)('« %s » (%s, case %#): « Historique » then says the reason typed as the person\'s words, nothing without one', async (name, gesture, c, reason) => {
    const m = await open(c, { tasks: [], history: [], thread: [] });
    await userEvent.click(within(panel()).getByRole('button', { name }));
    if (reason) await userEvent.type(within(panel()).getByLabelText('Ta raison (facultatif)'), reason);
    await userEvent.click(within(panel()).getByRole('button', { name: 'Confirmer' }));
    const sent = m.f.last('openrig.unblock')!;
    expect(sent).toMatchObject({ gesture });
    expect(sent.reason).toBe(reason ?? undefined);
    m.f.emit({ type: 'openrig.unblocked', requestId: sent.requestId, machineId: 'local', ok: true } as ServerMessage);
    await act(async () => {});
    // As the daemon reads the gesture back from the journal.
    answerDetail(m, c.id, { tasks: [], thread: reason ? [{ at: at(10, 5), by: 'ledge@external', text: reason, kind: 'note' }] : [] });
    expect(events()).toEqual(reason ? [`10:05|Toi : ${reason}`] : []);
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
    // The gestures on a task come with the next lot.
    expect(within(page()).queryByRole('button', { name: /Actions|Réassigner|Annuler/ })).toBeNull();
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
  it('« Demande »: the first request, « Compléments », « Ta réponse » with its question', async () => {
    await open();
    await userEvent.click(tab('Demande'));
    expect(heads()).toEqual(['Demande initiale', 'Compléments', 'Ta réponse · 09:51']);
    for (const text of ['Exporter les rapports en CSV.', 'Avec les dates.', 'Quel séparateur ?', 'Tu réponds : « Point-virgule ».']) expect(page()).toHaveTextContent(text);
  });
  it('the ask, the gestures and the reply stay in sight on the three tabs, with the draft', async () => {
    const m = mount({ asks: [ask('ask-1')] }); m.f.board([QUESTION]);
    await userEvent.click(hitOf('Miniatures'));
    answerDetail(m, 'h1', { tasks: [] });
    await userEvent.type(within(panel()).getByRole('textbox'), 'Oui, mais');
    for (const name of ['Livrables', 'Demande', 'Activité']) {
      await userEvent.click(tab(name));
      expect(within(panel()).getByRole('button', { name: /Fusionner/ })).toBeInTheDocument();
      expect(page()).not.toContainElement(within(panel()).getByRole('button', { name: /Fusionner/ }));
      expect(within(panel()).getByRole('textbox')).toHaveValue('Oui, mais');
    }
    m.f.board([{ ...QUESTION, updates: 1, title: 'Miniatures au scan' }]);
    expect(within(panel()).getByRole('textbox')).toHaveValue('Oui, mais');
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
    render(<LangProvider lang="en"><OpenRigView client={f.client} machines={[machine()]} machine="local" section="missions" sessions={[]} asks={[]} output={[]} dispatch={vi.fn()} onTab={vi.fn()} onLaunch={vi.fn()} /></LangProvider>);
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
