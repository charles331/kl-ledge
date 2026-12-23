import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { DaemonClient, DaemonStatus } from '@ledge/fleet';
import { forgetModels } from '@ledge/fleet/models';
import type { ClientMessage, SeatAnswer, SeatAsk, ServerMessage } from '@ledge/protocol';
import { fr } from '../../src/i18n/fr';
import { LangProvider } from '../../src/i18n/lang';
import { CaptureDialog } from '../../src/ide/openrig/topology/Capture';
import { FreshDialog } from '../../src/ide/openrig/topology/Fresh';
import { ModelDialog } from '../../src/ide/openrig/topology/Model';
import { saidOf } from '../../src/ide/openrig/topology/said';
import type { TopoSeat } from '../../src/ide/openrig/topology/seat';
import { StopDialog } from '../../src/ide/openrig/topology/Stop';
import { WriteField } from '../../src/ide/openrig/topology/Write';
import { TabPlaceContext } from '../../src/workspace/tabPlace';

// What is said before, and after, a gesture on an agent (#164), against docs/mockups/ledge-openrig-screens-complete.html (`#topo-ecrire`,
// `capture`, `modele`, `neuf`, `arreter`) and the words of the design's §5, in French.

beforeEach(() => { localStorage.clear(); forgetModels(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function fake() {
  const listeners = new Set<(m: ServerMessage) => void>(), statuses = new Set<(s: DaemonStatus) => void>(), sent: ClientMessage[] = [];
  let status: DaemonStatus = 'open';
  const client = {
    send: (m: ClientMessage) => { sent.push(m); }, status: () => status, onStatus: (f: (s: DaemonStatus) => void) => { statuses.add(f); return () => { statuses.delete(f); }; },
    onMessage: (f: (m: ServerMessage) => void) => { listeners.add(f); return () => { listeners.delete(f); }; }
  } as unknown as DaemonClient;
  type Sent = { requestId: string; machineId?: string; seat: string; ask: SeatAsk };
  const seatAsks = () => sent.filter(m => m.type === 'openrig.seatAsk') as unknown as Sent[];
  const emit = (m: unknown) => act(async () => { listeners.forEach(f => f(m as ServerMessage)); });
  const reply = (to: Sent, o: { answer?: SeatAnswer; error?: string }) => emit({ type: 'openrig.seatAnswer', requestId: to.requestId, machineId: to.machineId, ...o });
  return {
    client, sent, seatAsks, reply, asks: () => seatAsks().map(m => m.ask),
    answer: (answer: SeatAnswer) => reply(seatAsks().at(-1)!, { answer }),
    error: (error: string) => reply(seatAsks().at(-1)!, { error }),
    models: (...ids: string[]) => emit({ type: 'models.listing', requestId: (sent.find(m => m.type === 'models.list') as { requestId: string }).requestId, tool: 'claude', models: ids.map(id => ({ id, label: id })) }),
    drop: () => act(async () => { status = 'reconnecting' as DaemonStatus; statuses.forEach(f => f(status)); })
  };
}

const BACK = 'dev-back@ledge-dev', COORD = 'coord-agent@ledge', FRONT = 'dev-front@ledge-dev';
const TASKS = [{ id: 'q1', title: 'Câbler le protocole', claimed: true }, { id: 'q2', title: 'Lire la supervision', claimed: false }];
const back = (o: Partial<TopoSeat> = {}): TopoSeat => ({ seat: BACK, name: 'Dev back', runtime: 'claude-code', model: 'claude-opus-5-5', specModel: 'claude-opus-5-5', held: TASKS.map(({ id, title }) => ({ id, title })), ...o });
const others = [{ seat: FRONT, name: 'Dev front' }, { seat: 'dev-front@epic-qa', name: 'Dev front' }];

type Kind = 'write' | 'capture' | 'model' | 'fresh' | 'stop';
interface Opts { seat?: TopoSeat; machine?: string; coordinator?: string | null; others?: typeof others; visible?: boolean; lang?: 'fr' | 'en'; container?: HTMLElement; doc?: Document }
function mount(kind: Kind, o: Opts = {}, f = fake()) {
  const onClose = vi.fn(), onDone = vi.fn(), onTerminal = vi.fn(), onRequest = vi.fn();
  const tree = (over: Opts) => {
    const p = { ...o, ...over };
    const common = { client: f.client, machine: p.machine ?? 'local', label: 'Laptop', seat: p.seat ?? back(), onClose, onDone, onTerminal, ...(p.doc ? { doc: p.doc } : {}) };
    return <LangProvider lang={p.lang ?? 'fr'}><TabPlaceContext.Provider value={{ key: 'k', group: 'g', visible: p.visible ?? true, active: true }}>
      {kind === 'write' ? <WriteField {...common} onRequest={onRequest} /> : kind === 'capture' ? <CaptureDialog {...common} /> : kind === 'model' ? <ModelDialog {...common} />
        : kind === 'fresh' ? <FreshDialog {...common} /> : <StopDialog {...common} coordinator={p.coordinator === undefined ? COORD : p.coordinator} others={p.others ?? others} />}
    </TabPlaceContext.Provider></LangProvider>;
  };
  const r = render(tree({}), o.container ? { container: o.container } : undefined);
  return { f, onClose, onDone, onTerminal, onRequest, again: (over: Opts) => r.rerender(tree(over)), unmount: r.unmount };
}
const dialog = () => screen.getByRole('dialog');
const btn = (name: string) => screen.getByRole('button', { name });
const noBtn = (name: string) => expect(screen.queryByRole('button', { name })).toBeNull();
const radio = (name: RegExp) => screen.getByRole('radio', { name });
const items = () => within(dialog()).getAllByRole('listitem').map(e => e.textContent);

describe('écrire', () => {
  const field = () => screen.getByRole('textbox', { name: 'Message à Dev back' });
  it('the mockup’s words; the text goes as typed, and the field says it arrived', async () => {
    const m = mount('write');
    expect(field()).toHaveFocus();
    expect(btn('Envoyer')).toBeDisabled();
    expect(document.body).toHaveTextContent('Arrive tout de suite dans son terminal. Il travaille peut-être : il le lira à la fin de son étape.');
    expect(document.body).toHaveTextContent('Pour confier un travail suivi, passe par « Nouvelle demande ».');
    await userEvent.type(field(), '  Relis le schéma.');
    await userEvent.click(btn('Envoyer'));
    expect(m.f.seatAsks()).toEqual([expect.objectContaining({ seat: BACK, machineId: 'local', ask: { kind: 'write', text: '  Relis le schéma.' } })]);
    expect(btn('Envoyer')).toBeDisabled();
    await m.f.answer({ ok: true });
    expect(screen.getByRole('status')).toHaveTextContent('Écrit dans son terminal.');
    expect(field()).toHaveValue('');
    expect(m.onDone).toHaveBeenCalledTimes(1);
    await userEvent.click(btn('Fermer'));
    expect(m.onClose).toHaveBeenCalledTimes(1);
  });
  it('« Nouvelle demande » opens it; Ctrl Enter sends; Escape cancels and goes no further', async () => {
    const m = mount('write'), heard = vi.fn();
    window.addEventListener('keydown', heard);
    await userEvent.click(btn('Nouvelle demande'));
    expect(m.onRequest).toHaveBeenCalledTimes(1);
    await userEvent.type(field(), 'a{Control>}{Enter}{/Control}');
    expect(m.f.asks()).toEqual([{ kind: 'write', text: 'a' }]);
    heard.mockClear();
    fireEvent.keyDown(field(), { key: 'Escape' });
    expect(m.onClose).toHaveBeenCalledTimes(1);
    expect(heard).not.toHaveBeenCalled();
    window.removeEventListener('keydown', heard);
  });
  it('refused at a prompt: nothing was written, the text stays, its terminal is offered', async () => {
    const m = mount('write');
    await userEvent.type(field(), 'Bonjour');
    await userEvent.click(btn('Envoyer'));
    await m.f.answer({ ok: false, reason: 'prompt_open' });
    expect(screen.getByRole('alert')).toHaveTextContent('Son terminal attend une réponse : rien n’a été écrit.');
    expect(field()).toHaveValue('Bonjour');
    expect(btn('Envoyer')).toBeEnabled();
    await userEvent.click(btn('Ouvrir son terminal'));
    expect(m.onTerminal).toHaveBeenCalledTimes(1);
  });
  it.each(['answer', 'lost'] as const)('perhaps arrived (%s): the same text cannot simply be sent again', async how => {
    const m = mount('write');
    await userEvent.type(field(), 'Bonjour');
    await userEvent.click(btn('Envoyer'));
    if (how === 'answer') await m.f.answer({ ok: false, reason: 'unconfirmed' }); else await m.f.drop();
    expect(screen.getByRole('alert')).toHaveTextContent('Le texte est peut-être arrivé : regarde son terminal avant de l’écrire à nouveau.');
    expect(btn('Envoyer')).toBeDisabled();
    expect(btn('Ouvrir son terminal')).toBeEnabled();
    fireEvent.keyDown(field(), { key: 'Enter', ctrlKey: true });
    expect(m.f.asks()).toHaveLength(1);
    await userEvent.type(field(), ' encore');
    expect(btn('Envoyer')).toBeEnabled();
  });
  it('a seat that does not run, and a machine that is offline or too old, say so', async () => {
    const m = mount('write');
    await userEvent.type(field(), 'x');
    for (const [answer, said] of [[{ answer: { ok: false, reason: 'not_live' } }, 'Dev back ne tourne pas.'], [{ error: 'offline' }, 'Laptop est hors ligne.'], [{ error: 'outdated' }, 'Le Ledge de Laptop est trop ancien'], [{ answer: { ok: false, reason: 'failed' } }, 'Le geste n’a pas abouti.']] as const) {
      await userEvent.click(btn('Envoyer'));
      await m.f.reply(m.f.seatAsks().at(-1)!, answer as { answer?: SeatAnswer; error?: string });
      expect(screen.getByRole('alert')).toHaveTextContent(said);
    }
  });
  it('gives the focus back to what opened it, and keeps no text once closed', async () => {
    const opener = document.body.appendChild(document.createElement('button'));
    opener.focus();
    const m = mount('write');
    await userEvent.type(field(), 'secret');
    m.unmount();
    expect(opener).toHaveFocus();
    expect(JSON.stringify({ ...localStorage })).not.toContain('secret');
    opener.remove();
  });
});

describe('capture', () => {
  it('asks for the screen on opening, shows it as text with its time, copies it, and takes another', async () => {
    const user = userEvent.setup(), write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
    const m = mount('capture');
    expect(dialog()).toHaveAccessibleName('Écran de Dev back');
    expect(within(dialog()).getByRole('status')).toHaveTextContent('Lecture…');
    expect(m.f.asks()).toEqual([{ kind: 'capture' }]);
    const text = '● Je lis\n\n<a href="https://x">lien</a>\n> ';
    await m.f.answer({ ok: true, text, at: new Date(2026, 11, 22, 14, 36, 8).getTime() });
    expect(dialog().querySelector('pre')!.textContent).toBe(text);
    expect(dialog().querySelector('a')).toBeNull();
    expect(dialog()).toHaveTextContent('Pris à 14:36:08.');
    await user.click(btn('Copier'));
    expect(write).toHaveBeenCalledWith(text);
    await user.click(btn('Reprendre une photo'));
    expect(m.f.asks()).toHaveLength(2);
    expect(dialog().querySelector('pre')).toBeNull();
    await m.f.answer({ ok: true, text: 'après', at: 1 });
    expect(dialog().querySelector('pre')!.textContent).toBe('après');
    expect(m.onDone).not.toHaveBeenCalled();
  });
  it('is forgotten once closed: a reopening asks again and stores nothing', async () => {
    const m = mount('capture');
    await m.f.answer({ ok: true, text: 'mot de passe', at: 1 });
    m.unmount();
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain('mot de passe');
    const n = mount('capture');
    expect(dialog()).not.toHaveTextContent('mot de passe');
    expect(n.f.asks()).toEqual([{ kind: 'capture' }]);
  });
  it('another machine drops the late answer and asks that one', async () => {
    const m = mount('capture'), first = m.f.seatAsks()[0]!;
    m.again({ machine: 'pc' });
    await m.f.reply(first, { answer: { ok: true, text: 'de Laptop', at: 1 } });
    expect(dialog()).not.toHaveTextContent('de Laptop');
    expect(m.f.seatAsks().at(-1)!.machineId).toBe('pc');
  });
  it('an empty screen, a stopped seat and a read without an answer each say so', async () => {
    const m = mount('capture');
    await m.f.answer({ ok: true, text: '', at: 1 });
    expect(dialog()).toHaveTextContent('Son écran est vide.');
    for (const [o, said] of [[{ answer: { ok: false, reason: 'not_live' } }, 'Dev back ne tourne pas.'], [{ error: 'offline' }, 'Laptop est hors ligne.'], [{ answer: { ok: false, reason: 'too_old' } }, 'Cet OpenRig est trop ancien pour ce geste.'], [{ answer: { ok: true } }, 'Le geste n’a pas abouti.']] as const) {
      await userEvent.click(btn('Reprendre une photo'));
      await m.f.reply(m.f.seatAsks().at(-1)!, o as { answer?: SeatAnswer; error?: string });
      expect(within(dialog()).getByRole('alert')).toHaveTextContent(said);
      expect(btn('Copier')).toBeDisabled();
    }
  });
});

describe('modèle', () => {
  const select = () => screen.getByRole('combobox', { name: 'Modèle' });
  it('« À sa prochaine reprise » is chosen in advance, and only saves', async () => {
    const m = mount('model');
    expect(dialog()).toHaveAccessibleName('Changer le modèle de Dev back');
    await m.f.models('claude-opus-5-5', 'claude-sonnet-5-5');
    expect(within(select()).getAllByRole('option').map(o => o.textContent)).toEqual(['claude-opus-5-5', 'claude-sonnet-5-5']);
    expect(dialog()).toHaveTextContent('Enregistré : claude-opus-5-5. Sa spec prévoit claude-opus-5-5.');
    expect(radio(/^À sa prochaine reprise/)).toBeChecked();
    expect(dialog()).toHaveTextContent('Rien n’est interrompu.');
    expect(dialog()).toHaveTextContent('Le siège redémarre et garde sa conversation. Le tour en cours est perdu. Après un /clear, une conversation plus ancienne peut revenir.');
    // Already the saved one: nothing to save.
    expect(btn('Changer')).toBeDisabled();
    await userEvent.selectOptions(select(), 'claude-sonnet-5-5');
    await userEvent.click(btn('Changer'));
    expect(m.f.asks()).toEqual([{ kind: 'model', model: 'claude-sonnet-5-5', when: 'next' }]);
    await m.f.answer({ ok: true });
    expect(m.onDone).toHaveBeenCalledTimes(1);
    expect(m.onClose).toHaveBeenCalledTimes(1);
  });
  it('a model OpenRig does not give is not guessed; an id this gesture cannot carry is not offered', async () => {
    const m = mount('model', { seat: back({ model: null, specModel: null }) });
    await m.f.models('claude-sonnet-5-5', 'x[effort=high]');
    expect(select()).toHaveDisplayValue('modèle non précisé');
    expect(within(select()).queryByRole('option', { name: 'x[effort=high]' })).toBeNull();
    expect(dialog()).not.toHaveTextContent('Sa spec prévoit');
    expect(btn('Changer')).toBeDisabled();
    await userEvent.click(radio(/^Tout de suite/));
    expect(btn('Changer')).toBeDisabled();
  });
  it('a saved model this gesture cannot carry is shown, and not sent', async () => {
    const m = mount('model', { seat: back({ model: 'x[effort=high]', specModel: null }) });
    await m.f.models('claude-sonnet-5-5');
    expect(select()).toHaveDisplayValue('x[effort=high]');
    expect(select()).toHaveValue('');
    await userEvent.click(radio(/^Tout de suite/));
    expect(btn('Changer')).toBeDisabled();
    await userEvent.selectOptions(select(), 'claude-sonnet-5-5');
    expect(btn('Changer')).toBeEnabled();
  });
  const now = async (o: Opts = {}) => {
    const m = mount('model', o);
    await userEvent.click(radio(/^Tout de suite/));
    await userEvent.click(btn('Changer'));
    expect(m.f.asks()).toEqual([{ kind: 'model', model: 'claude-opus-5-5', when: 'now' }]);
    expect(within(dialog()).getByRole('status')).toHaveTextContent('Relance avec ce modèle…');
    return m;
  };
  it('« Tout de suite » done on the same conversation closes; on a new one, it says so', async () => {
    const m = await now();
    await m.f.answer({ ok: true, stopped: false, conversation: 'same' });
    expect(m.onClose).toHaveBeenCalledTimes(1);
    cleanup();
    const n = await now();
    await n.f.answer({ ok: true, stopped: false, conversation: 'new' });
    expect(n.onClose).not.toHaveBeenCalled();
    expect(dialog()).toHaveTextContent('Dev back est reparti sur une nouvelle conversation.');
  });
  it('a launch that failed after the stop: « arrêté », then « Redémarrer ce siège »', async () => {
    const m = await now();
    await m.f.answer({ ok: false, reason: 'failed', stopped: true });
    expect(within(dialog()).getByRole('alert')).toHaveTextContent('Dev back est arrêté.');
    expect(dialog()).toHaveTextContent('Le nouveau modèle est enregistré.');
    noBtn('Changer');
    expect(m.onDone).toHaveBeenCalledTimes(1);
    await userEvent.click(btn('Redémarrer ce siège'));
    expect(m.f.asks().at(-1)).toEqual({ kind: 'launch' });
    expect(within(dialog()).getByRole('status')).toHaveTextContent('Redémarrage en cours…');
    await m.f.answer({ ok: true, stopped: false, conversation: 'same' });
    expect(m.onClose).toHaveBeenCalledTimes(1);
  });
  it('« stopped » absent is read neither as running nor as stopped', async () => {
    for (const a of [{ ok: true }, { ok: false, reason: 'unconfirmed' }] as SeatAnswer[]) {
      const m = await now();
      await m.f.answer(a);
      expect(m.onClose).not.toHaveBeenCalled();
      expect(dialog()).toHaveTextContent('OpenRig ne dit pas si Dev back tourne.');
      expect(dialog()).not.toHaveTextContent(/est arrêté|tourne toujours/);
      noBtn('Redémarrer ce siège'); noBtn('Changer');
      cleanup();
    }
  });
  it('it waits for someone in its terminal: that terminal is offered, no fresh start', async () => {
    const m = await now();
    await m.f.answer({ ok: false, reason: 'attention' });
    expect(within(dialog()).getByRole('alert')).toHaveTextContent('Dev back attend quelqu’un dans son terminal.');
    expect(dialog()).not.toHaveTextContent(/arrêté/);
    noBtn('Changer');
    await userEvent.click(btn('Ouvrir son terminal'));
    expect(m.onTerminal).toHaveBeenCalledTimes(1);
  });
  it('a new conversation is said though it waits in its terminal: the window had promised to keep it', async () => {
    const m = await now();
    await m.f.answer({ ok: false, reason: 'attention', conversation: 'new' });
    expect(within(dialog()).getByRole('alert')).toHaveTextContent('Dev back attend quelqu’un dans son terminal. Le nouveau modèle est enregistré. Dev back est reparti sur une nouvelle conversation.');
  });
  it('no snapshot: nothing was stopped, and it can be tried again', async () => {
    const m = await now();
    await m.f.answer({ ok: false, reason: 'no_snapshot', stopped: false });
    expect(within(dialog()).getByRole('alert')).toHaveTextContent('Sans snapshot de son équipe, sa conversation ne pourrait pas revenir. Dev back tourne toujours.');
    expect(btn('Changer')).toBeEnabled();
  });
  it('adopted: « Tout de suite » is greyed with its reason, the next resume stays', async () => {
    mount('model', { seat: back({ adopted: true }) });
    expect(radio(/^Tout de suite/)).toBeDisabled();
    expect(dialog()).toHaveTextContent('OpenRig n’a pas démarré cet agent : il refuse de l’arrêter.');
    expect(radio(/^À sa prochaine reprise/)).toBeEnabled();
  });
  it('found adopted only by the answer: greyed from then on, back on the next resume', async () => {
    const m = await now();
    await m.f.answer({ ok: false, reason: 'adopted', stopped: false });
    expect(radio(/^Tout de suite/)).toBeDisabled();
    expect(radio(/^À sa prochaine reprise/)).toBeChecked();
  });
});

describe('à neuf', () => {
  it('says what is lost and kept, and gives the last exchanges by default', async () => {
    const m = mount('fresh');
    expect(dialog()).toHaveAccessibleName('Relancer Dev back à neuf ?');
    expect(items()).toEqual(['Perdu : sa conversation en cours. Son journal reste lisible dans Ledge.', 'Gardé : son adresse, ses fichiers et ses 2 tâches, à reprendre. Une tâche commencée revient en attente.']);
    const recap = screen.getByRole('checkbox', { name: 'Lui redonner ses derniers échanges' });
    expect(recap).toBeChecked();
    await userEvent.click(btn('Relancer à neuf'));
    expect(m.f.asks()).toEqual([{ kind: 'fresh', recap: true }]);
    await m.f.answer({ ok: true, stopped: false, conversation: 'new', recap: 'given' });
    expect(m.onClose).toHaveBeenCalledTimes(1);
  });
  it('one task, and none', () => {
    mount('fresh', { seat: back({ held: [{ id: 'a', title: 'A' }] }) });
    expect(items()[1]).toBe('Gardé : son adresse, ses fichiers et sa tâche, à reprendre. Une tâche commencée revient en attente.');
    cleanup();
    mount('fresh', { seat: back({ held: [] }) });
    expect(items()[1]).toBe('Gardé : son adresse, ses fichiers et sa place dans l’équipe.');
  });
  it('without them when unticked; what became of them is said when it is not « given »', async () => {
    const m = mount('fresh');
    await userEvent.click(screen.getByRole('checkbox'));
    await userEvent.click(btn('Relancer à neuf'));
    expect(m.f.asks()).toEqual([{ kind: 'fresh', recap: false }]);
    cleanup();
    for (const [recap, said] of [['none', 'OpenRig n’avait pas d’échanges à lui redonner.'], ['unconfirmed', 'OpenRig ne dit pas si ses derniers échanges lui sont parvenus.']] as const) {
      const n = mount('fresh');
      await userEvent.click(btn('Relancer à neuf'));
      await n.f.answer({ ok: true, stopped: false, conversation: 'new', recap });
      expect(dialog()).toHaveTextContent(`Dev back est relancé à neuf. ${said}`);
      expect(n.onClose).not.toHaveBeenCalled();
      cleanup();
    }
  });
  it('adopted: greyed, with the reason', () => {
    mount('fresh', { seat: back({ adopted: true }) });
    expect(btn('Relancer à neuf')).toBeDisabled();
    expect(dialog()).toHaveTextContent('OpenRig n’a pas démarré cet agent : il refuse de l’arrêter.');
  });
  it('waiting in its terminal: the terminal comes before another fresh start', async () => {
    const m = mount('fresh');
    await userEvent.click(btn('Relancer à neuf'));
    await m.f.answer({ ok: false, reason: 'attention', conversation: 'new' });
    expect(btn('Ouvrir son terminal')).toBeEnabled();
    noBtn('Relancer à neuf');
  });
});

describe('arrêter', () => {
  const opened = async (o: Opts = {}, plan: SeatAnswer = { ok: true, plan: 'p1', tasks: TASKS }) => { const m = mount('stop', o); await m.f.answer(plan); return m; };
  it('lists the tasks before the stop, for the coordinator by default, and stops with that very list', async () => {
    const m = mount('stop');
    expect(dialog()).toHaveAccessibleName('Arrêter Dev back ?');
    expect(m.f.asks()).toEqual([{ kind: 'plan', to: COORD }]);
    expect(btn('Arrêter le siège')).toBeDisabled();
    await m.f.answer({ ok: true, plan: 'p1', tasks: TASKS });
    expect(dialog()).toHaveTextContent('Son agent se ferme. Il tient :');
    expect(items()).toEqual(['Câbler le protocole', 'Lire la supervision']);
    expect(radio(/^Les confier au coordinateur/)).toBeChecked();
    for (const s of ['Ledge les répartit.', 'Les confier à un siège précis', 'Les laisser à ce siège', 'Elles attendent qu’il redémarre.']) expect(dialog()).toHaveTextContent(s);
    await userEvent.click(btn('Arrêter le siège'));
    expect(m.f.asks().at(-1)).toEqual({ kind: 'stop', tasks: { to: COORD, plan: 'p1' } });
    expect(within(dialog()).getByRole('status')).toHaveTextContent('Arrêt en cours…');
    await m.f.answer({ ok: true, stopped: true, tasks: TASKS });
    expect(m.onDone).toHaveBeenCalledTimes(1);
    expect(m.onClose).toHaveBeenCalledTimes(1);
  });
  it('no task: says so', async () => {
    await opened({ seat: back({ held: [] }) }, { ok: true, plan: 'p', tasks: [] });
    expect(dialog()).toHaveTextContent('Son agent se ferme. Il ne tient aucune tâche.');
    expect(btn('Arrêter le siège')).toBeEnabled();
  });
  it('another seat: chosen by hand, told apart by its team, its list read again', async () => {
    const m = await opened();
    await userEvent.click(radio(/^Les confier à un siège précis/));
    expect(btn('Arrêter le siège')).toBeDisabled();
    const pick = screen.getByRole('combobox', { name: 'Siège qui reçoit ses tâches' });
    expect(within(pick).getAllByRole('option').map(o => o.textContent)).toEqual(['Choisir un siège…', 'Dev front · ledge-dev', 'Dev front · epic-qa']);
    await userEvent.selectOptions(pick, FRONT);
    expect(m.f.asks().at(-1)).toEqual({ kind: 'plan', to: FRONT });
    await m.f.answer({ ok: true, plan: 'p2', tasks: TASKS });
    await userEvent.click(btn('Arrêter le siège'));
    expect(m.f.asks().at(-1)).toEqual({ kind: 'stop', tasks: { to: FRONT, plan: 'p2' } });
  });
  it('a list still being read is not asked beside another: OpenRig does one thing at a time; the late one is dropped', async () => {
    const m = mount('stop');
    await userEvent.click(radio(/^Les confier à un siège précis/));
    await userEvent.selectOptions(screen.getByRole('combobox'), FRONT);
    expect(m.f.asks()).toHaveLength(1);
    await m.f.answer({ ok: true, plan: 'old', tasks: TASKS });
    expect(m.f.asks().at(-1)).toEqual({ kind: 'plan', to: FRONT });
    expect(btn('Arrêter le siège')).toBeDisabled();
    await m.f.answer({ ok: true, plan: 'new', tasks: TASKS });
    await userEvent.click(btn('Arrêter le siège'));
    expect(m.f.asks().at(-1)).toEqual({ kind: 'stop', tasks: { to: FRONT, plan: 'new' } });
  });
  it('no coordinator: « à un siège précis » is chosen in advance; no other seat either: « Les laisser »', async () => {
    const m = mount('stop', { coordinator: null });
    expect(radio(/^Les confier au coordinateur/)).toBeDisabled();
    expect(dialog()).toHaveTextContent('Aucun coordinateur ne tourne.');
    expect(radio(/^Les confier à un siège précis/)).toBeChecked();
    expect(m.f.asks()).toEqual([]);
    expect(items()).toEqual(['Câbler le protocole', 'Lire la supervision']);
    cleanup();
    const n = mount('stop', { coordinator: null, others: [] });
    expect(radio(/^Les confier à un siège précis/)).toBeDisabled();
    expect(radio(/^Les laisser à ce siège/)).toBeChecked();
    await userEvent.click(btn('Arrêter le siège'));
    expect(n.f.asks()).toEqual([{ kind: 'stop', tasks: 'leave' }]);
  });
  describe('no coordinator and no task', () => {
    const none: Opts = { coordinator: null, seat: back({ held: [] }) };
    it('its list is read towards the first other seat, and the stop goes with that list, not with « les laisser »', async () => {
      const m = mount('stop', none);
      expect(m.f.asks()).toEqual([{ kind: 'plan', to: FRONT }]);
      expect(btn('Arrêter le siège')).toBeDisabled();
      expect(radio(/^Les laisser à ce siège/)).not.toBeChecked();
      await m.f.answer({ ok: true, plan: 'p', tasks: [] });
      expect(dialog()).toHaveTextContent('Il ne tient aucune tâche.');
      await userEvent.click(btn('Arrêter le siège'));
      expect(m.f.asks().at(-1)).toEqual({ kind: 'stop', tasks: { to: FRONT, plan: 'p' } });
      await m.f.answer({ ok: true, stopped: true, tasks: [] });
      expect(m.onClose).toHaveBeenCalledTimes(1);
    });
    it('a task the map had not seen is listed, and who takes it is asked', async () => {
      const m = mount('stop', none);
      await m.f.answer({ ok: true, plan: 'p', tasks: [TASKS[0]!] });
      expect(items()).toEqual(['Câbler le protocole']);
      expect(btn('Arrêter le siège')).toBeDisabled();
      expect(screen.getByRole('combobox')).toHaveDisplayValue('Choisir un siège…');
      expect(radio(/^Les laisser à ce siège/)).not.toBeChecked();
      await userEvent.selectOptions(screen.getByRole('combobox'), FRONT);
      await m.f.answer({ ok: true, plan: 'p2', tasks: [TASKS[0]!] });
      await userEvent.click(btn('Arrêter le siège'));
      expect(m.f.asks().at(-1)).toEqual({ kind: 'stop', tasks: { to: FRONT, plan: 'p2' } });
    });
    it('a task come before the click: nothing stops, it is shown, and who takes it is asked', async () => {
      const m = mount('stop', none);
      await m.f.answer({ ok: true, plan: 'p', tasks: [] });
      await userEvent.click(btn('Arrêter le siège'));
      await m.f.answer({ ok: false, reason: 'changed', stopped: false });
      expect(m.f.asks().at(-1)).toEqual({ kind: 'plan', to: FRONT });
      await m.f.answer({ ok: true, plan: 'p2', tasks: [TASKS[1]!] });
      expect(items()).toEqual(['Lire la supervision']);
      expect(within(dialog()).getByRole('alert')).toHaveTextContent('Sa liste de tâches a changé : rien n’a bougé. Dev back tourne toujours. La voici à jour.');
      expect(btn('Arrêter le siège')).toBeDisabled();
    });
    it('no other seat runs: left as it is, and nothing is said of tasks', async () => {
      const m = mount('stop', { ...none, others: [] });
      expect(radio(/^Les laisser à ce siège/)).toBeChecked();
      await userEvent.click(btn('Arrêter le siège'));
      expect(m.f.asks()).toEqual([{ kind: 'stop', tasks: 'leave' }]);
      await m.f.answer({ ok: true, stopped: true });
      expect(m.onClose).toHaveBeenCalledTimes(1);
      expect(within(dialog()).queryByRole('status')).toBeNull();
    });
  });
  it('who was to take the tasks stops meanwhile: the stop is greyed until the person chooses, never « les laisser » by itself', async () => {
    const lost = () => { expect(btn('Arrêter le siège')).toBeDisabled(); expect(radio(/^Les laisser à ce siège/)).not.toBeChecked(); };
    for (const held of [TASKS, []]) {
      const seat = back({ held }), plan = { ok: true, plan: 'p', tasks: held };
      // The coordinator, others or not.
      for (const left of [others, []]) {
        const m = await opened({ seat }, plan);
        m.again({ coordinator: null, others: left });
        lost();
        await userEvent.click(radio(/^Les laisser à ce siège/));
        await userEvent.click(btn('Arrêter le siège'));
        expect(m.f.asks().at(-1)).toEqual({ kind: 'stop', tasks: 'leave' });
        cleanup();
      }
      // The seat chosen, others or not.
      for (const left of [others.slice(1), []]) {
        const m = await opened({ seat }, plan);
        await userEvent.click(radio(/^Les confier à un siège précis/));
        await userEvent.selectOptions(screen.getByRole('combobox'), FRONT);
        for (const x of m.f.seatAsks().slice(1)) await m.f.reply(x, { answer: plan });
        if (btn('Arrêter le siège').hasAttribute('disabled')) await m.f.answer(plan);
        expect(btn('Arrêter le siège')).toBeEnabled();
        m.again({ others: left });
        lost();
        expect(screen.getByRole('combobox')).toHaveDisplayValue('Choisir un siège…');
        cleanup();
      }
    }
  });
  it('a task that cannot move holds the stop back, and says which', async () => {
    const m = await opened({}, { ok: true, plan: 'p', tasks: [TASKS[0]!, { ...TASKS[1]!, skipped: 'seat_address_conflict' }] });
    expect(items()).toEqual(['Câbler le protocole', 'Lire la supervision : ne peut pas changer de main (seat_address_conflict)']);
    expect(btn('Arrêter le siège')).toBeDisabled();
    await userEvent.click(radio(/^Les laisser à ce siège/));
    await userEvent.click(btn('Arrêter le siège'));
    expect(m.f.asks().at(-1)).toEqual({ kind: 'stop', tasks: 'leave' });
  });
  const stopped = async (a: SeatAnswer, o: Opts = {}) => { const m = await opened(o); await userEvent.click(btn('Arrêter le siège')); await m.f.answer(a); return m; };
  it('the list changed: nothing moved, nothing stopped, and it is read and shown again', async () => {
    const m = await stopped({ ok: false, reason: 'changed', stopped: false, tasks: [{ id: 'q3', title: 'Nouvelle', claimed: false, skipped: 'added' }] });
    expect(within(dialog()).getByRole('alert')).toHaveTextContent('Sa liste de tâches a changé : rien n’a bougé. Dev back tourne toujours.');
    // Not before it has arrived.
    expect(dialog()).not.toHaveTextContent('La voici à jour.');
    expect(m.f.asks().at(-1)).toEqual({ kind: 'plan', to: COORD });
    expect(btn('Arrêter le siège')).toBeDisabled();
    await m.f.answer({ ok: true, plan: 'p2', tasks: [...TASKS, { id: 'q3', title: 'Nouvelle', claimed: false }] });
    expect(items()).toContain('Nouvelle');
    expect(within(dialog()).getByRole('alert')).toHaveTextContent('Sa liste de tâches a changé : rien n’a bougé. Dev back tourne toujours. La voici à jour.');
    await userEvent.click(btn('Arrêter le siège'));
    expect(m.f.asks().at(-1)).toEqual({ kind: 'stop', tasks: { to: COORD, plan: 'p2' } });
  });
  it.each(['failed', 'changed', 'protected'] as const)('tasks moved but the agent not stopped (%s): both are said', async reason => {
    await stopped({ ok: false, reason, stopped: false, tasks: TASKS });
    const said = within(dialog()).getByRole('alert');
    expect(said).toHaveTextContent('2 tâches ont changé de main, mais Dev back tourne toujours.');
    expect(said).not.toHaveTextContent('rien n’a bougé');
    noBtn('Redémarrer ce siège');
  });
  it('some tasks moved and one did not: which one, and no stop', async () => {
    await stopped({ ok: false, reason: 'skipped', stopped: false, tasks: [TASKS[0]!, { ...TASKS[1]!, skipped: 'busy' }] });
    const said = within(dialog()).getByRole('alert');
    expect(said).toHaveTextContent('N’a pas changé de main : Lire la supervision (busy).');
    expect(said).toHaveTextContent('1 tâche a changé de main, mais Dev back tourne toujours.');
  });
  it('it had already stopped: said so, not « échec »; its tasks stayed when none is named', async () => {
    await stopped({ ok: false, reason: 'not_live', stopped: true });
    expect(within(dialog()).getByRole('alert')).toHaveTextContent('Dev back s’était déjà arrêté. Ses tâches sont restées à ce siège.');
    expect(btn('Redémarrer ce siège')).toBeEnabled();
    cleanup();
    await stopped({ ok: false, reason: 'not_live', stopped: true, tasks: TASKS });
    expect(within(dialog()).getByRole('alert')).toHaveTextContent('Dev back s’était déjà arrêté. 2 tâches ont changé de main.');
  });
  it('the seat that receives stopped meanwhile: not said of the one to stop', async () => {
    await stopped({ ok: false, reason: 'not_live', stopped: false });
    expect(within(dialog()).getByRole('alert')).toHaveTextContent('Le siège qui reçoit ses tâches ne tourne pas. Dev back tourne toujours.');
  });
  it('no confirmation: neither « arrêté » nor « tourne »; the tasks have perhaps moved', async () => {
    const m = await stopped({ ok: false, reason: 'unconfirmed' });
    const said = within(dialog()).getByRole('alert');
    expect(said).toHaveTextContent('Ses tâches ont peut-être changé de main. OpenRig ne dit pas si Dev back tourne.');
    expect(said).not.toHaveTextContent(/est arrêté|tourne toujours/);
    noBtn('Arrêter le siège');
    await userEvent.click(screen.getAllByRole('button', { name: 'Fermer' }).at(-1)!);
    expect(m.onClose).toHaveBeenCalled();
  });
  it('stopped, with tasks come late and reminders left: said before closing', async () => {
    const m = await stopped({ ok: true, stopped: true, tasks: TASKS, late: [{ id: 'q9', title: 'Arrivée tard', claimed: false }], reminders: [{ id: 'j', policy: 'periodic' }] });
    expect(m.onClose).not.toHaveBeenCalled();
    expect(dialog()).toHaveTextContent('Dev back est arrêté.');
    expect(dialog()).toHaveTextContent('Arrivée pendant l’arrêt, restée à ce siège : Arrivée tard.');
    expect(dialog()).toHaveTextContent('1 rappel posé par un autre outil reste sur ce siège.');
    expect(btn('Redémarrer ce siège')).toBeEnabled();
  });
  it('a success that does not say « stopped » is not called stopped', async () => {
    const m = await stopped({ ok: true });
    expect(m.onClose).not.toHaveBeenCalled();
    expect(dialog()).toHaveTextContent('OpenRig ne dit pas si Dev back tourne.');
    expect(dialog()).not.toHaveTextContent('est arrêté');
  });
  it('protected, busy: nothing moved, and it can be tried again', async () => {
    await stopped({ ok: false, reason: 'protected', stopped: false });
    expect(within(dialog()).getByRole('alert')).toHaveTextContent('La protection de saisie de Dev back refuse l’arrêt : rien n’a bougé.');
    cleanup();
    const m = await stopped({ ok: false, reason: 'busy' });
    expect(within(dialog()).getByRole('alert')).toHaveTextContent('Une autre action OpenRig est en cours sur cette machine : rien n’a bougé.');
    await m.f.answer({ ok: true, plan: 'p2', tasks: TASKS });
    expect(btn('Arrêter le siège')).toBeEnabled();
  });
  it('a list that cannot be read: said, « Réessayer » reads it again', async () => {
    const m = await opened({}, { ok: false, reason: 'busy' });
    expect(within(dialog()).getByRole('alert')).toHaveTextContent('Une autre action OpenRig est en cours sur cette machine.');
    expect(btn('Arrêter le siège')).toBeDisabled();
    await userEvent.click(btn('Réessayer'));
    await m.f.answer({ ok: false, reason: 'not_live' });
    expect(within(dialog()).getByRole('alert')).toHaveTextContent('Le siège qui reçoit ses tâches ne tourne pas.');
    await userEvent.click(btn('Réessayer'));
    await m.f.answer({ ok: true, plan: 'p', tasks: TASKS });
    expect(btn('Arrêter le siège')).toBeEnabled();
    expect(within(dialog()).queryByRole('alert')).toBeNull();
  });
  it('adopted: greyed with its reason, and nothing is asked', () => {
    const m = mount('stop', { seat: back({ adopted: true }) });
    expect(btn('Arrêter le siège')).toBeDisabled();
    expect(dialog()).toHaveTextContent('OpenRig n’a pas démarré cet agent : il refuse de l’arrêter.');
    expect(m.f.asks()).toEqual([]);
    expect(items()).toEqual(['Câbler le protocole', 'Lire la supervision']);
  });
  it('closing, or another machine, drops a late answer', async () => {
    const m = await opened();
    await userEvent.click(btn('Arrêter le siège'));
    const late = m.f.seatAsks().at(-1)!;
    m.again({ machine: 'pc' });
    await m.f.reply(late, { answer: { ok: false, reason: 'failed', stopped: true, tasks: TASKS } });
    expect(m.onDone).not.toHaveBeenCalled();
    expect(dialog()).not.toHaveTextContent('est arrêté');
    cleanup();
    const n = await opened();
    await userEvent.click(btn('Arrêter le siège'));
    n.unmount();
    await n.f.answer({ ok: true, stopped: true });
    expect(n.onDone).not.toHaveBeenCalled();
    expect(n.onClose).not.toHaveBeenCalled();
  });
});

describe('once a gesture is over', () => {
  // The window, the button that ran it, and an answer that leaves the seat stopped.
  const HALF: [Kind, string, SeatAnswer][] = [
    ['model', 'Changer', { ok: false, reason: 'failed', stopped: true }], ['fresh', 'Relancer à neuf', { ok: false, reason: 'failed', stopped: true }],
    ['stop', 'Arrêter le siège', { ok: false, reason: 'not_live', stopped: true, tasks: TASKS }]
  ];
  const start = async (kind: Kind, action: string) => {
    const m = mount(kind);
    if (kind === 'stop') await m.f.answer({ ok: true, plan: 'p', tasks: TASKS });
    if (kind === 'model') await userEvent.click(radio(/^Tout de suite/));
    await userEvent.click(btn(action));
    return m;
  };
  const gone = (kind: Kind, action: string) => { noBtn(action); if (kind === 'stop') { expect(screen.queryAllByRole('radio')).toEqual([]); expect(dialog()).not.toHaveTextContent('Son agent se ferme.'); } };
  it.each(HALF)('%s: a restart that did nothing leaves « arrêté » and « Redémarrer ce siège », and never « %s »', async (kind, action, half) => {
    const m = await start(kind, action);
    await m.f.answer(half);
    for (const [o, said] of [[{ answer: { ok: false, reason: 'busy' } }, 'Une autre action OpenRig est en cours sur cette machine.'], [{ error: 'offline' }, 'Laptop est hors ligne.'], [{ error: 'outdated' }, 'Le Ledge de Laptop est trop ancien'], [{ answer: { ok: false, reason: 'too_old' } }, 'Cet OpenRig est trop ancien']] as const) {
      await userEvent.click(btn('Redémarrer ce siège'));
      expect(m.f.asks().at(-1)).toEqual({ kind: 'launch' });
      expect(within(dialog()).getByRole('status')).toHaveTextContent('Redémarrage en cours…');
      gone(kind, action);
      await m.f.reply(m.f.seatAsks().at(-1)!, o as { answer?: SeatAnswer; error?: string });
      const alert = within(dialog()).getByRole('alert');
      expect(alert).toHaveTextContent(said);
      expect(alert).toHaveTextContent('Dev back est arrêté.');
      gone(kind, action);
    }
    expect(btn('Redémarrer ce siège')).toBeEnabled();
  });
  it.each(HALF)('%s: a restart whose result is not known leaves only « Fermer »', async (kind, action, half) => {
    for (const o of [{ answer: { ok: false, reason: 'failed' } }, { error: 'uncertain' }] as const) {
      const m = await start(kind, action);
      await m.f.answer(half);
      await userEvent.click(btn('Redémarrer ce siège'));
      await m.f.reply(m.f.seatAsks().at(-1)!, o as { answer?: SeatAnswer; error?: string });
      expect(dialog()).toHaveTextContent('OpenRig ne dit pas si Dev back tourne.');
      expect(dialog()).not.toHaveTextContent('est arrêté');
      gone(kind, action); noBtn('Redémarrer ce siège');
      expect(within(dialog()).getAllByRole('button').map(b => b.getAttribute('aria-label') ?? b.textContent)).toEqual(['Fermer', 'Fermer']);
      cleanup();
    }
  });
  it.each(HALF)('%s: a restart that waits in its terminal offers that terminal, not the gesture', async (kind, action, half) => {
    const m = await start(kind, action);
    await m.f.answer(half);
    await userEvent.click(btn('Redémarrer ce siège'));
    await m.f.answer({ ok: false, reason: 'attention', conversation: 'new' });
    expect(dialog()).toHaveTextContent('Dev back attend quelqu’un dans son terminal. Dev back est reparti sur une nouvelle conversation.');
    expect(btn('Ouvrir son terminal')).toBeEnabled();
    gone(kind, action); noBtn('Redémarrer ce siège');
  });
});

describe('the four windows', () => {
  it.each(['capture', 'model', 'fresh', 'stop'] as const)('%s: keys stay in it, Escape closes, the focus comes back', async kind => {
    const opener = document.body.appendChild(document.createElement('button')), heard = vi.fn();
    opener.focus();
    window.addEventListener('keydown', heard);
    const m = mount(kind);
    for (let i = 0; i < 8; i++) { await userEvent.tab(); expect(dialog().contains(document.activeElement)).toBe(true); }
    expect(fireEvent.keyDown(document.body, { key: 'w', ctrlKey: true })).toBe(false);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(heard).not.toHaveBeenCalled();
    expect(m.onClose).toHaveBeenCalledTimes(1);
    m.unmount();
    expect(opener).toHaveFocus();
    window.removeEventListener('keydown', heard); opener.remove();
  });
  it('closes when its tab goes to the back, and leaves the focus where it was put', () => {
    const opener = document.body.appendChild(document.createElement('button')), front = document.body.appendChild(document.createElement('textarea'));
    opener.focus();
    const m = mount('fresh');
    front.focus();
    m.again({ visible: false });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(m.onClose).toHaveBeenCalledTimes(1);
    expect(front).toHaveFocus();
    opener.remove(); front.remove();
  });
  it('in a detached window, the keys and the clipboard are that window’s', async () => {
    const frame = document.body.appendChild(document.createElement('iframe')), doc = frame.contentDocument!;
    const m = mount('capture', { doc, container: doc.body.appendChild(doc.createElement('div')) }), mine = vi.fn(async () => {});
    const user = userEvent.setup({ document: doc });
    Object.defineProperty(doc.defaultView!.navigator, 'clipboard', { configurable: true, value: { writeText: mine } });
    await m.f.answer({ ok: true, text: 'écran', at: 1 });
    const box = doc.querySelector<HTMLElement>('[role=dialog]')!;
    expect(box.contains(doc.activeElement)).toBe(true);
    await user.click(within(box).getByRole('button', { name: 'Copier' }));
    expect(mine).toHaveBeenCalledWith('écran');
    fireEvent.keyDown(doc.body, { key: 'Escape' });
    expect(m.onClose).toHaveBeenCalledTimes(1);
    cleanup(); frame.remove();
  });
  it('in English too', async () => {
    const m = mount('stop', { lang: 'en' });
    await m.f.answer({ ok: true, plan: 'p', tasks: TASKS });
    expect(dialog()).toHaveAccessibleName('Stop Dev back?');
    await userEvent.click(btn('Stop the seat'));
    await m.f.answer({ ok: false, reason: 'failed', stopped: false, tasks: TASKS });
    expect(within(dialog()).getByRole('alert')).toHaveTextContent('2 tasks changed hands, but Dev back is still running.');
  });
});

describe('what came of it', () => {
  const page = fr.ide.openrigPage, move: SeatAsk = { kind: 'stop', tasks: { to: COORD, plan: 'p' } }, now: SeatAsk = { kind: 'model', model: 'm', when: 'now' };
  const said = (ask: SeatAsk, a: Parameters<typeof saidOf>[3], held = 2) => { const x = saidOf(page, { name: 'Dev back', label: 'Laptop', held }, ask, a); return x && { ...x, lines: x.lines.join(' ') }; };
  it('a read that took too long', () => { expect(said({ kind: 'capture' }, { ok: false, error: 'timeout' })!.lines).toBe('Laptop n’a pas répondu à temps.'); });
  it('a gesture whose answer was lost is not offered again, and claims nothing of the agent', () => {
    for (const ask of [move, now, { kind: 'fresh', recap: true }, { kind: 'launch' }] as SeatAsk[]) {
      const x = said(ask, { ok: false, error: 'uncertain' })!;
      expect(x.lines).toMatch(/^La réponse s’est perdue : le geste a peut-être été fait\..*OpenRig ne dit pas si Dev back tourne\./);
      expect(x).toMatchObject({ over: true, restart: false });
    }
  });
  it('the move’s answer lost while the agent runs: both, and it can be asked again', () => {
    expect(said(move, { ok: false, reason: 'unconfirmed', stopped: false })).toMatchObject({ lines: 'Ses tâches ont peut-être changé de main. Dev back tourne toujours.', over: false });
  });
  it('ended by itself after the move, with a task come late', () => {
    expect(said(move, { ok: false, reason: 'not_live', stopped: true, tasks: TASKS, late: [{ id: 'z', title: 'Tard', claimed: false }] })!.lines)
      .toBe('Dev back s’était déjà arrêté. 2 tâches ont changé de main. Arrivée pendant l’arrêt, restée à ce siège : Tard.');
  });
  it('a seat that held nothing has no task that stayed', () => { expect(said(move, { ok: false, reason: 'not_live', stopped: true }, 0)!.lines).toBe('Dev back s’était déjà arrêté.'); });
  it('a model saved before what failed is not kept silent', () => {
    expect(said(now, { ok: false, reason: 'changed', stopped: false })!.lines).toBe('Le siège a changé entre-temps. Dev back tourne toujours. Le nouveau modèle est peut-être déjà enregistré.');
    expect(said(now, { ok: false, reason: 'protected', stopped: false })!.lines).not.toContain('rien n’a bougé');
  });
  it('a restart that is refused while the agent runs does not say « toujours »', () => { expect(said({ kind: 'launch' }, { ok: false, reason: 'failed', stopped: false })!.lines).toBe('Le geste n’a pas abouti. Dev back tourne.'); });
  it('two rigs of one name: whom it would talk to is not known', () => {
    expect(said({ kind: 'write', text: 'x' }, { ok: false, reason: 'ambiguous' })!.lines).toBe('Deux rigs portent ce nom : Ledge ne sait pas à quel agent parler.');
    expect(said({ kind: 'stop', tasks: 'leave' }, { ok: false, reason: 'ambiguous' })!.over).toBe(false);
  });
  it('a conversation that cannot be found is said, with the only way out', () => {
    expect(said({ kind: 'launch' }, { ok: false, reason: 'no_conversation', stopped: true })).toMatchObject({ fresh: true, restart: false });
    expect(said({ kind: 'launch' }, { ok: false, reason: 'no_snapshot', stopped: true })!.fresh).toBeUndefined();
    expect(said({ kind: 'launch' }, { ok: false, reason: 'no_conversation', stopped: true })!.lines).toBe('Sa conversation est introuvable. Dev back est arrêté.');
    expect(said(now, { ok: false, reason: 'no_conversation', stopped: true })!.lines).toBe('Sa conversation est introuvable. Dev back est arrêté. Le nouveau modèle est enregistré.');
    expect(said({ kind: 'launch' }, { ok: false, reason: 'no_conversation' })!.lines).toBe('Sa conversation est introuvable. OpenRig ne dit pas si Dev back tourne.');
  });
  it('a new conversation is said on a failure too, unless it was asked for', () => {
    for (const ask of [now, { kind: 'launch' }] as SeatAsk[]) expect(said(ask, { ok: false, reason: 'attention', conversation: 'new' })!.lines).toContain('Dev back est reparti sur une nouvelle conversation.');
    expect(said({ kind: 'fresh', recap: false }, { ok: false, reason: 'attention', conversation: 'new' })!.lines).toBe('Dev back attend quelqu’un dans son terminal.');
  });
  it('a conversation OpenRig does not name is not taken for the same one', () => {
    for (const ask of [now, { kind: 'launch' }] as SeatAsk[]) {
      expect(said(ask, { ok: true, stopped: false })!.lines).toBe('OpenRig ne dit pas sur quelle conversation il est.');
      expect(said(ask, { ok: true, stopped: false, conversation: 'same' })).toBeNull();
    }
  });
  it('nothing to move is not a move that is unknown', () => {
    expect(said(move, { ok: false, reason: 'changed', stopped: false, tasks: [] }, 0)!.lines).toBe('Le siège a changé entre-temps. Dev back tourne toujours.');
    expect(said(move, { ok: false, reason: 'changed', stopped: false })!.lines).toBe('Sa liste de tâches a changé : rien n’a bougé. Dev back tourne toujours.');
    expect(said(move, { ok: false, reason: 'unconfirmed', tasks: [] }, 0)!.lines).toBe('OpenRig n’a pas confirmé le geste. OpenRig ne dit pas si Dev back tourne.');
  });
});
