import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { DaemonClient, MachineState } from '@ledge/fleet';
import type { ClientMessage, OpenRigUpdateAsk, OpenRigUpdateState, OpenRigUpdateView, ServerMessage } from '@ledge/protocol';
import { LangProvider } from '../src/i18n/lang';
import { loadDaemonPrefs, saveDaemonPrefs } from '../src/ide/openrig/prefs';
import { OpenRigMachine, OpenRigSettings } from '../src/settings/OpenRig';
import { loadRigsMachine, saveRigsMachine } from '../src/workspace/prefs';

beforeEach(() => localStorage.clear());
afterEach(() => cleanup());

const machine = (id: string, label: string) => ({ id, label, ready: true, status: 'open' }) as unknown as MachineState;
function fake() {
  const listeners = new Set<(m: ServerMessage) => void>(), sent: ClientMessage[] = [];
  const client = { send: (m: ClientMessage) => { sent.push(m); }, status: () => 'open', onStatus: () => () => {}, onMessage: (f: (m: ServerMessage) => void) => { listeners.add(f); return () => { listeners.delete(f); }; } } as unknown as DaemonClient;
  const updates = () => sent.filter(m => m.type === 'openrig.update') as unknown as { requestId: string; machineId: string; ask: OpenRigUpdateAsk }[];
  const reply = (ask: string, o: object) => act(async () => { const m = { ...sent.filter(x => x.type === ask).at(-1) as object, ...o } as ServerMessage; [...listeners].forEach(f => f(m)); });
  return {
    client, sent, reply, updates,
    answer: (kind: OpenRigUpdateAsk['kind'], o: Partial<OpenRigUpdateState>) => { const m = [...updates()].reverse().find(x => x.ask.kind === kind)!; return act(async () => { listeners.forEach(f => f({ type: 'openrig.updateState', requestId: m.requestId, machineId: m.machineId, ...o })); }); }
  };
}
const quiet = fake().client;
const MACHINES = [machine('local', 'Laptop'), machine('srv', 'legion')];
// The Settings page draws the chooser in its header, apart from the cards.
const mount = () => render(<LangProvider lang="fr"><OpenRigMachine machines={MACHINES} /><OpenRigSettings client={quiet} machines={MACHINES} /></LangProvider>);
const box = (name: string) => screen.getByRole('checkbox', { name });
const perms = () => within(screen.getByRole('radiogroup', { name: 'Permissions au lancement' }));
const RELAUNCH = 'Relancer les rigs qui tournaient', NO_KERNEL = 'Démarrer sans le kernel', SNAPSHOT = 'Prendre un snapshot du rig', ASK = 'Demander confirmation même si aucun siège ne travaille';

describe('Settings › OpenRig', () => {
  const on = (id: string, label: string, platform?: string) => ({ ...machine(id, label), daemon: platform === undefined ? undefined : { platform } }) as unknown as MachineState;
  const options = () => within(screen.getByRole('combobox', { name: 'Machine' })).getAllByRole('option').map(o => o.textContent);
  const mountWith = (machines: MachineState[]) => render(<LangProvider lang="fr"><OpenRigMachine machines={machines} /><OpenRigSettings client={quiet} machines={machines} /></LangProvider>);

  it('leaves out of the chooser the machines whose daemon is native Windows; WSL, macOS and unknown ones stay', () => {
    mountWith([on('local', 'Laptop', 'linux'), on('pc', 'PC', 'win32'), on('mac', 'Mac', 'darwin'), on('old', 'Ancien')]);
    expect(options()).toEqual(['Laptop', 'Mac', 'Ancien']);
  });
  it('when the sidebar’s machine is native Windows, shows and writes the first one left', async () => {
    saveDaemonPrefs('srv', { snapshotBeforeStop: false });
    mountWith([on('local', 'PC', 'win32'), on('srv', 'legion', 'linux')]);
    expect(screen.getByRole('combobox', { name: 'Machine' })).toHaveValue('srv');
    expect(box(SNAPSHOT)).not.toBeChecked();
    await userEvent.click(box(ASK));
    expect(loadDaemonPrefs('srv').askAlways).toBe(false);
    expect(loadDaemonPrefs('local').askAlways).toBe(true);
  });

  it('shows the five preferences with the mockup’s words, at their defaults', () => {
    mount();
    expect(screen.getByRole('group', { name: 'Au démarrage' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Avant un arrêt' })).toBeInTheDocument();
    expect(screen.getAllByRole('checkbox')).toHaveLength(4);
    expect(box(RELAUNCH)).toBeChecked();
    expect(box(NO_KERNEL)).not.toBeChecked();
    expect(box(SNAPSHOT)).toBeChecked();
    expect(box(ASK)).toBeChecked();
    expect(perms().getByRole('radio', { name: 'Spec' })).toHaveAttribute('aria-checked', 'true');
    const hint = screen.getByText('Valeur proposée quand tu lances un rig. Chaque rig garde la sienne.');
    const group = screen.getByRole('radiogroup', { name: 'Permissions au lancement' });
    expect(group).toHaveAccessibleDescription(hint.textContent!);
    expect(group.compareDocumentPosition(hint) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
  it('a value saved before is shown, from the same storage key', () => {
    localStorage.setItem('ledge.ide.daemonPrefs', JSON.stringify({ local: { relaunch: false, noKernel: true, perm: 'yolo', snapshotBeforeStop: false, askAlways: false } }));
    mount();
    expect(box(RELAUNCH)).not.toBeChecked();
    expect(box(NO_KERNEL)).toBeChecked();
    expect(box(SNAPSHOT)).not.toBeChecked();
    expect(box(ASK)).not.toBeChecked();
    expect(perms().getByRole('radio', { name: 'YOLO' })).toHaveAttribute('aria-checked', 'true');
  });
  it('each control writes its preference, for the shown machine only', async () => {
    mount();
    await userEvent.click(box(SNAPSHOT));
    await userEvent.click(box(ASK));
    await userEvent.click(box(RELAUNCH));
    await userEvent.click(box(NO_KERNEL));
    await userEvent.click(perms().getByRole('radio', { name: 'YOLO' }));
    expect(loadDaemonPrefs('local')).toMatchObject({ relaunch: false, noKernel: true, perm: 'yolo', snapshotBeforeStop: false, askAlways: false });
    expect(loadDaemonPrefs('srv')).toMatchObject({ relaunch: true, noKernel: false, perm: 'spec', snapshotBeforeStop: true, askAlways: true });
  });
  it('« Démarrer sans le kernel » is off while « Relancer » is ticked', async () => {
    mount();
    expect(box(NO_KERNEL)).toBeDisabled();
    await userEvent.click(box(RELAUNCH));
    expect(box(NO_KERNEL)).toBeEnabled();
  });
  it('the machine is the sidebar’s: the chooser changes it and shows its preferences', async () => {
    saveDaemonPrefs('srv', { snapshotBeforeStop: false });
    saveRigsMachine('local');
    mount();
    expect(box(SNAPSHOT)).toBeChecked();
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Machine' }), 'srv');
    expect(loadRigsMachine()).toBe('srv');
    expect(box(SNAPSHOT)).not.toBeChecked();
  });
});

describe('Settings › OpenRig › the specs of the repositories (#164)', () => {
  const SEARCH = 'Chercher openrig/*.yaml dans les dossiers de mes projets';
  const specs = (id: string, on = true) => ({ ...machine(id, id), daemon: { openrigSpecs: on } }) as unknown as MachineState;
  const open = (machines: MachineState[]) => {
    const f = fake();
    render(<LangProvider lang="fr"><OpenRigSettings client={f.client} machines={machines} /></LangProvider>);
    const listed = (searchRepos: boolean) => f.reply('openrig.specList', { type: 'openrig.specListed', list: { specs: [], library: 'ok', searchRepos } });
    return { ...f, listed };
  };
  const asks = (f: { sent: ClientMessage[] }) => f.sent.filter(m => m.type === 'openrig.specSearch');

  it('shows what the machine keeps, waits for it to be read, and sends the choice', async () => {
    const f = open([specs('local')]);
    expect(screen.getByRole('group', { name: 'Specs des dépôts' })).toBeInTheDocument();
    expect(box(SEARCH)).toBeDisabled();
    await f.listed(true);
    expect(box(SEARCH)).toBeEnabled();
    expect(box(SEARCH)).toBeChecked();
    await userEvent.click(box(SEARCH));
    expect(asks(f)).toMatchObject([{ machineId: 'local', on: false }]);
    expect(box(SEARCH)).toBeDisabled();
    await f.reply('openrig.specSearch', { type: 'openrig.specSearched', ok: true, searchRepos: false });
    expect(box(SEARCH)).not.toBeChecked();
    expect(box(SEARCH)).toBeEnabled();
  });
  it('a choice that was not kept says so, and the box shows what the machine has', async () => {
    const f = open([specs('local')]);
    await f.listed(true);
    await userEvent.click(box(SEARCH));
    await f.reply('openrig.specSearch', { type: 'openrig.specSearched', ok: false, error: 'failed' });
    expect(screen.getByRole('alert')).toHaveTextContent('Ledge n’a pas pu garder ce choix.');
    expect(f.sent.filter(m => m.type === 'openrig.specList')).toHaveLength(2);
    await f.listed(true);
    expect(box(SEARCH)).toBeChecked();
  });
  it('a machine that cannot say what it keeps shows no answer, and why', async () => {
    const f = open([specs('local')]);
    await f.reply('openrig.specList', { type: 'openrig.specListed', error: 'offline' });
    expect(box(SEARCH)).toBeDisabled();
    expect((box(SEARCH) as HTMLInputElement).indeterminate).toBe(true);
    expect(screen.getByText('Ledge n’a pas pu lire ce réglage sur cette machine.')).toBeInTheDocument();
  });
  it('is not shown for a machine whose Ledge does not have it', () => {
    const f = open([specs('local', false)]);
    expect(screen.queryByRole('group', { name: 'Specs des dépôts' })).toBeNull();
    expect(f.sent).toEqual([]);
  });
});

describe('« Me signaler une nouvelle version »', () => {
  const NOTIFY = 'Me signaler une nouvelle version';
  const VIEW: OpenRigUpdateView = { notify: true, backups: [], bytes: 0 };
  const able = (id: string, label: string, platform = 'linux') => ({ ...machine(id, label), daemon: { openrigUpdate: true, platform } }) as unknown as MachineState;
  const show = (machines: MachineState[]) => { const f = fake(); render(<LangProvider lang="fr"><OpenRigSettings client={f.client} machines={machines} /></LangProvider>); return f; };

  it('is the machine’s own setting: read from it, written to it, shown once it took', async () => {
    const f = show([able('local', 'Laptop')]);
    expect(screen.getByRole('group', { name: 'Mises à jour d’OpenRig' })).toHaveTextContent('Ledge n’installe rien sans ton accord.');
    // Not known yet: nothing to change.
    expect(box(NOTIFY)).toBeDisabled();
    await f.answer('read', { view: VIEW });
    expect(box(NOTIFY)).toBeChecked();
    await userEvent.click(box(NOTIFY));
    expect(f.updates().at(-1)).toMatchObject({ machineId: 'local', ask: { kind: 'notify', on: false } });
    expect(box(NOTIFY)).toBeDisabled();
    await f.answer('notify', { result: 'saved', view: { ...VIEW, notify: false } });
    expect(box(NOTIFY)).not.toBeChecked();
    expect(box(NOTIFY)).toBeEnabled();
  });
  it('not saved: says so, and shows what the machine still has', async () => {
    const f = show([able('local', 'Laptop')]);
    await f.answer('read', { view: VIEW });
    await userEvent.click(box(NOTIFY));
    await f.answer('notify', { error: 'failed' });
    expect(screen.getByRole('alert')).toHaveTextContent('Non enregistré.');
    expect(box(NOTIFY)).toBeChecked();
  });
  it('an answer lost: it is read again, neither saved nor refused is claimed meanwhile', async () => {
    const f = show([able('local', 'Laptop')]);
    await f.answer('read', { view: VIEW });
    await userEvent.click(box(NOTIFY));
    await f.answer('notify', { error: 'uncertain' });
    expect(box(NOTIFY)).toBeDisabled();
    await f.answer('read', { view: { ...VIEW, notify: false } });
    expect(box(NOTIFY)).not.toBeChecked();
    expect(box(NOTIFY)).toBeEnabled();
  });
  it('is absent on a daemon without the capability, and nothing is asked of it', () => {
    const f = show([machine('local', 'Laptop')]);
    expect(screen.queryByRole('checkbox', { name: NOTIFY })).toBeNull();
    expect(f.updates()).toEqual([]);
  });
});

describe('Settings › OpenRig › your person (suivi des demandes 8B, card 8 · B)', () => {
  const caps = { openrigPersonClass: true };
  const at = (daemon?: object) => [{ ...machine('local', 'Laptop'), daemon }] as unknown as MachineState[];
  const board = (f: ReturnType<typeof fake>, person: object | undefined) => f.reply('openrig.board', { type: 'openrig.boardChanged', openrig: 'ok', gate: { ...(person ? { person } : {}) }, cards: [] });
  const show = (f: ReturnType<typeof fake>, daemon: object | undefined = caps) => render(<LangProvider lang="fr"><OpenRigSettings client={f.client} machines={at(daemon)} /></LangProvider>);

  it('class D: the person, the class in amber, the help, and « Recevoir tout de suite (B) », which sets class B on its machine', async () => {
    const f = fake(); show(f);
    await board(f, { id: 'ledge', deliveryClass: 'D', default: true });
    const card = screen.getByRole('region', { name: 'Ta personne' });
    expect(card).toHaveTextContent('Personneledge · par défaut');
    expect(within(card).getByText('● Résumé quotidien (D)')).toBeInTheDocument();
    expect(card).toHaveTextContent('En classe C ou D, OpenRig garde les nouvelles et les décisions pour le résumé : elles n’arrivent pas dans Ledge entre deux résumés.');
    expect(card).not.toHaveTextContent('Urgent');
    await userEvent.click(within(card).getByRole('button', { name: 'Recevoir tout de suite (B)' }));
    expect(f.sent.filter(m => m.type === 'openrig.personClass')).toEqual([expect.objectContaining({ machineId: 'local', person: 'ledge', deliveryClass: 'B' })]);
  });
  it('class C says « Résumé toutes les 4 h (C) »; a refusal is said under the row', async () => {
    const f = fake(); show(f);
    await board(f, { id: 'ledge', deliveryClass: 'C', default: true });
    expect(screen.getByText('● Résumé toutes les 4 h (C)')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Recevoir tout de suite (B)' }));
    await f.reply('openrig.personClass', { type: 'openrig.personClassSet', ok: false, error: 'refused', message: 'unknown human' });
    expect(screen.getByRole('alert')).toHaveTextContent('OpenRig a refusé : unknown human');
  });
  it('class B and A: the class, no amber, no link, no help (design-ux)', async () => {
    const f = fake(); show(f);
    await board(f, { id: 'ledge', deliveryClass: 'B', default: true });
    const card = screen.getByRole('region', { name: 'Ta personne' });
    expect(card).toHaveTextContent('Remise des nouvellesTout de suite (B)');
    expect(card.querySelector('b')).toBeNull();
    expect(within(card).queryByRole('button')).toBeNull();
    expect(card).not.toHaveTextContent('En classe C ou D');
    await board(f, { id: 'ledge', deliveryClass: 'A', default: true });
    expect(card).toHaveTextContent('Tout de suite, en alerte (A)');
  });
  it('a person that is not the default one: no « par défaut », no link', async () => {
    const f = fake(); show(f);
    await board(f, { id: 'ledge', deliveryClass: 'D', default: false });
    const card = screen.getByRole('region', { name: 'Ta personne' });
    expect(card).toHaveTextContent('Personneledge');
    expect(card).not.toHaveTextContent('par défaut');
    expect(within(card).queryByRole('button')).toBeNull();
  });
  it('while sending: « Envoi… », off; the fleet’s « offline » and « uncertain » in design-ux’s words', async () => {
    const f = fake(); show(f);
    await board(f, { id: 'ledge', deliveryClass: 'D', default: true });
    await userEvent.click(screen.getByRole('button', { name: 'Recevoir tout de suite (B)' }));
    expect(screen.getByRole('button', { name: 'Envoi…' })).toBeDisabled();
    await f.reply('openrig.personClass', { type: 'openrig.personClassSet', ok: false, error: 'offline' });
    expect(screen.getByRole('alert')).toHaveTextContent('La machine est hors ligne.');
    await userEvent.click(screen.getByRole('button', { name: 'Recevoir tout de suite (B)' }));
    await f.reply('openrig.personClass', { type: 'openrig.personClassSet', ok: false, error: 'uncertain' });
    expect(screen.getByRole('alert')).toHaveTextContent('Pas de réponse : la classe a peut-être changé. Réessaie.');
  });
  it('nothing without the class, or from a daemon without openrigPersonClass', async () => {
    const f = fake(); show(f);
    await board(f, undefined);
    expect(screen.queryByRole('region', { name: 'Ta personne' })).toBeNull();
    cleanup();
    const g = fake(); show(g, {});
    expect(g.sent.filter(m => m.type === 'openrig.board')).toEqual([]);
  });
});
