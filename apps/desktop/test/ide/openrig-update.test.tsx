import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { DaemonClient, DaemonStatus, MachineState } from '@ledge/fleet';
import type { ClientMessage, DaemonInfo, OpenRigInfra, OpenRigState, OpenRigUpdateAsk, OpenRigUpdateRun, OpenRigUpdateState, OpenRigUpdateView, Rig, RigSeat, ServerMessage } from '@ledge/protocol';
import { LangProvider } from '../../src/i18n/lang';
import { OpenRigRail } from '../../src/ide/openrig/OpenRigRail';
import { OpenRigView } from '../../src/ide/openrig/OpenRigView';
import { saveDaemonPrefs } from '../../src/ide/openrig/prefs';
import { TabPlaceContext } from '../../src/workspace/tabPlace';

// OpenRig's update and backups on Infrastructure (#164), against docs/mockups/ledge-openrig-screens-complete.html
// (`#infra-maj*`, `#infra-sauvegardes`), in French, with the design's differences.

const bridge = vi.hoisted(() => ({ terminal: vi.fn(async (_t: string, _c: string[]) => true), url: vi.fn() }));
vi.mock('../../src/tauri/bridge', async orig => ({ ...(await orig<typeof import('../../src/tauri/bridge')>()), openTerminal: bridge.terminal, openUrl: bridge.url }));

const NOW = new Date(2026, 11, 22, 14, 32), at = (d: number, h: number, m: number, month = 11) => new Date(2026, month, d, h, m).getTime();
beforeEach(() => { localStorage.clear(); bridge.terminal.mockClear().mockResolvedValue(true); bridge.url.mockClear(); vi.useFakeTimers({ toFake: ['Date'], now: NOW }); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

const seat = (logicalId: string, activity = 'idle'): RigSeat => ({ logicalId, session: `${logicalId}@dev`, runtime: 'claude-code', model: null, sessionStatus: 'running', lifecycleState: 'running', activity, stopped: false, work: 0 } as RigSeat);
const nodes = Array.from({ length: 9 }, (_, n) => seat(`s${n}`, n < 2 ? 'running' : 'idle'));
const RIG: Rig = { id: 'dev', name: 'dev', status: 'running', lifecycleState: 'running', seats: 9, running: 9, attention: 0, uptime: null, snapshot: null, nodes };
const state = (o: Partial<OpenRigState> = {}): OpenRigState => ({ installed: true, version: '0.8.1', daemon: { state: 'running', port: 7433, pid: 42 }, kernel: { state: 'stopped' }, at: NOW.toISOString(), rigs: [RIG], ...o });
const STOPPED = state({ daemon: { state: 'stopped' }, rigs: [] });
const INFRA: OpenRigInfra = { at: NOW.toISOString(), supervision: { kind: 'unit', unitInstalled: true, pid: 42 }, daemon: { state: 'ready' }, tmux: { state: 'ok', sessions: 9, inLedge: false }, failed: [] };
const B1 = { id: 'ledge-1', at: at(21, 17, 58), bytes: 38e6, by: 'ledge' as const, from: '0.7.7', to: '0.8.1', deletable: true };
const B2 = { id: 'openrig.sqlite.before-x', at: at(2, 16, 54, 10), bytes: 5.4e6, by: 'hand' as const, deletable: true };
const B0 = { id: 'ledge-0', at: at(22, 14, 12), bytes: 65e6, by: 'ledge' as const, from: '0.8.1', to: '0.8.3', deletable: false };
const CALM: OpenRigUpdateView = { installed: '0.8.3', running: '0.8.3', latest: '0.8.3', checkedAt: at(22, 13, 32), available: false, notify: true, backups: [B1, B2], bytes: 43.4e6 };
const NEW: OpenRigUpdateView = { ...CALM, installed: '0.8.1', running: '0.8.1', available: true };
type StepState = OpenRigUpdateRun['steps'][number];
const steps = (...s: [StepState['state'], Partial<StepState>?][]): StepState[] => ['prepare', 'stop', 'backup', 'install', 'start'].map((id, n) => ({ id, state: s[n]?.[0] ?? 'waiting', ...s[n]?.[1] }));
const run = (o: Partial<OpenRigUpdateRun> = {}): OpenRigUpdateRun => ({ from: '0.8.1', to: '0.8.3', startedAt: at(22, 14, 10), phase: 'running', allowed: [], steps: steps(['done', { ms: 41_000 }], ['done', { ms: 6000 }], ['done', { ms: 2000 }], ['running']), ...o });
const FAILED_START = run({ phase: 'start_failed', reason: 'no_answer', backupId: 'ledge-0', allowed: ['retryStart', 'comeBack'], steps: steps(['done'], ['done'], ['done'], ['done'], ['failed', { ms: 240_000 }]) });
const during = (r: OpenRigUpdateRun, o: Partial<OpenRigUpdateView> = {}): OpenRigUpdateView => ({ ...NEW, running: undefined, backups: [B0, B1, B2], run: r, ...o });

function fake() {
  const listeners = new Set<(m: ServerMessage) => void>(), sent: ClientMessage[] = [];
  let status: DaemonStatus = 'open';
  const statuses = new Set<(s: DaemonStatus) => void>();
  const client = {
    send: (m: ClientMessage) => { sent.push(m); }, status: () => status, onStatus: (f: (s: DaemonStatus) => void) => { statuses.add(f); return () => { statuses.delete(f); }; },
    onMessage: (f: (m: ServerMessage) => void) => { listeners.add(f); return () => { listeners.delete(f); }; }
  } as unknown as DaemonClient;
  const emit = (m: ServerMessage) => act(async () => { listeners.forEach(f => f(m)); });
  const last = (type: ClientMessage['type'], kind?: string) => [...sent].reverse().find(m => m.type === type && (m as { machineId?: string }).machineId === 'local' && (!kind || (m as { ask?: { kind: string } }).ask?.kind === kind)) as { requestId: string } | undefined;
  const asks = () => sent.filter(m => m.type === 'openrig.update').map(m => (m as { ask: OpenRigUpdateAsk }).ask);
  return {
    client, sent, emit,
    state: (s: OpenRigState) => emit({ type: 'openrig.state', requestId: last('openrig.status')!.requestId, machineId: 'local', state: s }),
    infra: () => emit({ type: 'openrig.infraState', requestId: last('openrig.infra')!.requestId, machineId: 'local', infra: INFRA }),
    changed: (view: OpenRigUpdateView) => emit({ type: 'openrig.updateChanged', machineId: 'local', view }),
    answer: (kind: OpenRigUpdateAsk['kind'], o: Partial<OpenRigUpdateState>) => emit({ type: 'openrig.updateState', requestId: last('openrig.update', kind)!.requestId, machineId: 'local', ...o }),
    asks, acts: () => asks().filter(a => a.kind !== 'read'), count: (type: ClientMessage['type']) => sent.filter(m => m.type === type).length,
    drop: (s: DaemonStatus) => act(async () => { status = s; statuses.forEach(f => f(s)); })
  };
}
const machine = (id: string, label: string, daemon: Partial<DaemonInfo> = {}) => ({ id, label, ready: true, status: 'open', recents: [], sessions: [], launcher: null, daemon: { openrigInfra: true, openrigUpdate: true, ...daemon } }) as unknown as MachineState;
type Opts = { view?: OpenRigUpdateView; state?: OpenRigState; daemon?: Partial<DaemonInfo>; machine?: string; visible?: boolean; rail?: boolean; lang?: 'fr' | 'en' };
async function mount(o: Opts = {}) {
  const f = fake(), machines = [machine('local', 'Laptop', o.daemon), machine('srv', 'legion')];
  const tree = (p: Opts) => <LangProvider lang={p.lang ?? 'fr'}><TabPlaceContext.Provider value={{ key: 'k', group: 'g', visible: p.visible ?? true, active: true }}>
    {p.rail && <OpenRigRail client={f.client} machines={machines} machine="local" section={null} sessions={[]} asks={[]} dispatch={vi.fn()} onLaunch={vi.fn()} />}
    <OpenRigView projects={null} notify={() => {}} client={f.client} machines={machines} machine={p.machine ?? 'local'} section="infrastructure" sessions={[]} asks={[]} output={[]} dispatch={vi.fn()} onTab={vi.fn()} onLaunch={vi.fn()} />
  </TabPlaceContext.Provider></LangProvider>;
  const r = render(tree(o));
  await f.state(o.state ?? state());
  if ((o.state ?? state()).installed) await f.infra();
  if (o.view) await f.answer('read', { view: o.view });
  return { f, user: userEvent, again: (p: Opts) => r.rerender(tree({ ...o, ...p })) };
}
const cards = () => [...document.querySelectorAll('[data-card]')].map(e => e.getAttribute('data-card'));
const card = () => document.querySelector<HTMLElement>('[data-card=updates]')!;
const dialog = () => screen.getByRole('dialog');
const btn = (name: string | RegExp, root: HTMLElement = document.body) => within(root).getByRole('button', { name });
const none = (name: string | RegExp, root: HTMLElement = document.body) => expect(within(root).queryByRole('button', { name })).toBeNull();
const lines = () => within(dialog()).getAllByRole('listitem').map(l => l.textContent);

describe('the card', () => {
  it('calm: the mockup’s words, last', async () => {
    await mount({ view: CALM });
    expect(cards().at(-1)).toBe('updates');
    expect(card()).toHaveAccessibleName('Mises à jour et sauvegardes');
    expect(card()).toHaveTextContent('à jourOpenRig0.8.3Vérifiéil y a 1 hSauvegardehier à 17:58Place prise43 Mo, 2 sauvegardes');
    btn('Vérifier', card()); btn('Sauvegardes…', card());
  });
  it('nothing on a daemon without the capability, on native Windows, nor once the machine says its Ledge is too old', async () => {
    const m = await mount({ daemon: { openrigUpdate: false } });
    expect(card()).toBeNull();
    expect(m.f.asks()).toEqual([]);
    cleanup();
    const w = await mount({ daemon: { platform: 'win32' } });
    expect(card()).toBeNull();
    expect(w.f.asks()).toEqual([]);
    cleanup();
    const o = await mount({ view: NEW });
    await o.f.answer('read', { error: 'outdated' });
    expect(card()).toBeNull();
  });
  it('« Vérifier » asks the registry; no answer reads « non vérifié », never « à jour »', async () => {
    const m = await mount({ view: CALM });
    await userEvent.click(btn('Vérifier'));
    expect(m.f.acts()).toEqual([{ kind: 'check' }]);
    expect(btn('Vérification…')).toBeDisabled();
    await m.f.answer('check', { view: { ...CALM, checkFailed: true } });
    expect(card()).toHaveTextContent('non vérifié');
    expect(card().querySelector('.inf-pill')).toHaveTextContent(/^non vérifié$/);
    expect(card()).toHaveTextContent('Le registre npm n’a pas répondu');
  });
  it('stopped: after Machines, checked « avant l’arrêt »', async () => {
    await mount({ view: CALM, state: STOPPED });
    expect(cards()[cards().indexOf('updates') - 1]).toBe('machines');
    expect(card()).toHaveTextContent('non vérifiéOpenRig0.8.3Vérifiéavant l’arrêt');
  });
  it('available: first, amber in the menu, « Nouveautés » opens the version’s page', async () => {
    await mount({ view: NEW, rail: true });
    expect(cards()[0]).toBe('updates');
    expect(card()).toHaveTextContent('Mise à jour d’OpenRig0.8.3 disponibleTu as la 0.8.1. Ledge sauvegarde la base, installe et redémarre, sur ton accord.Sauvegardehier à 17:58');
    expect(screen.getByRole('button', { name: 'Infrastructure, à régler' }).querySelector('.warn')).not.toBeNull();
    expect(screen.getByText('1 point à régler')).toBeInTheDocument();
    await userEvent.click(btn('Nouveautés'));
    expect(bridge.url).toHaveBeenCalledWith('https://github.com/mvschwarz/openrig/releases/tag/v0.8.3');
  });
  it('with « Me signaler une nouvelle version » off: still said, last, no dot', async () => {
    await mount({ view: { ...NEW, notify: false }, rail: true });
    expect(cards().at(-1)).toBe('updates');
    btn('Mettre à jour…');
    btn('Infrastructure');
  });
  it('each refusal says why, gives its command, and offers no update', async () => {
    const m = await mount({ view: { ...NEW, refused: 'unit_outdated', command: 'ledge setup' } });
    none('Mettre à jour…');
    expect(card()).toHaveTextContent('Le service d’OpenRig date d’un ancien Ledge');
    expect(card().querySelector('code')).toHaveTextContent('ledge setup');
    btn('Copier', card());
    for (const [refused, said] of [['no_space', 'Il faut 500 Mo libres'], ['other_install', 'n’est pas celui de la commande rig'], ['no_database', 'ne trouve pas la base'], ['from_the_future', 'pour l’instant']]) {
      await m.f.changed({ ...NEW, refused });
      expect(card()).toHaveTextContent(said!);
      none('Mettre à jour…');
    }
    await m.f.changed({ ...CALM, latest: undefined, checkedAt: undefined, available: undefined, refused: 'not_npm', command: 'pnpm add -g @openrig/cli@latest' });
    expect(card()).toHaveTextContent('npm ne l’a pas installé');
    expect(card()).toHaveTextContent('pnpm add -g @openrig/cli@latest');
  });
  it('in English too', async () => {
    await mount({ view: NEW, lang: 'en' });
    expect(card()).toHaveTextContent('0.8.3 available');
    // The hours are written as the rest of the screen writes them.
    await userEvent.click(btn('Backups…'));
    expect(within(dialog()).getAllByRole('listitem')[0]).toHaveTextContent('21 December, 17:58');
  });
});

describe('the confirmation', () => {
  it('says what happens, the seats and those at work, and the five steps', async () => {
    const m = await mount({ view: NEW });
    await userEvent.click(btn('Mettre à jour…'));
    expect(dialog()).toHaveAccessibleName('Mettre à jour OpenRig sur Laptop ?');
    expect(dialog()).toHaveTextContent('De la 0.8.1 à la 0.8.3. OpenRig est arrêté environ une minute.');
    expect(lines()).toEqual(['Les 9 sièges continuent dans tmux ; 2 travaillent en ce moment.', 'Rien ne passe d’un siège à l’autre pendant l’arrêt.', 'La nouvelle version peut convertir la base : la sauvegarde sert à revenir en arrière.',
      '○à faireTélécharger et essayer la 0.8.3', '○à faireArrêter OpenRig', '○à faireSauvegarder la base', '○à faireInstaller @openrig/cli@0.8.3', '○à faireRedémarrer et vérifier']);
    expect(m.f.acts()).toEqual([]);
    await userEvent.click(btn('Annuler'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(btn('Mettre à jour…')).toHaveFocus();
  });
  it('already stopped: says so, and claims no seat', async () => {
    await mount({ view: { ...NEW, running: undefined }, state: STOPPED });
    await userEvent.click(btn('Mettre à jour…'));
    expect(dialog()).toHaveTextContent('OpenRig est déjà arrêté ; la mise à jour le démarre.');
    expect(dialog()).not.toHaveTextContent('siège continu');
  });
  it('sends the machine’s choice for a start, then follows', async () => {
    saveDaemonPrefs('local', { relaunch: false, noKernel: true });
    const m = await mount({ view: NEW });
    await userEvent.click(btn('Mettre à jour…'));
    await userEvent.click(btn('Mettre à jour', dialog()));
    expect(m.f.acts()).toEqual([{ kind: 'start', to: '0.8.3', restore: 'none', noKernel: true }]);
    expect(btn('Mettre à jour', dialog())).toBeDisabled();
    await m.f.answer('start', { result: 'started', view: during(run({ steps: steps(['running']) })) });
    expect(dialog()).toHaveAccessibleName('Mise à jour d’OpenRig');
    expect(lines()[0]).toContain('Téléchargement et essai de la 0.8.3…');
  });
  it.each([['busy', 'Une autre action OpenRig est en cours'], ['refused', 'l’état d’OpenRig a changé'], ['no_space', 'plus de place sur le disque'], ['failed', 'Ledge n’a pas pu le faire']])('answered « %s »: says why, and nothing is shown as begun', async (result, said) => {
    const m = await mount({ view: NEW });
    await userEvent.click(btn('Mettre à jour…'));
    await userEvent.click(btn('Mettre à jour', dialog()));
    await m.f.answer('start', { result, view: { ...NEW } });
    expect(within(dialog()).getByRole('alert')).toHaveTextContent(said);
    expect(btn('Mettre à jour', dialog())).toBeEnabled();
  });
  it('« uncertain »: read again before it is offered again', async () => {
    const m = await mount({ view: NEW });
    await userEvent.click(btn('Mettre à jour…'));
    await userEvent.click(btn('Mettre à jour', dialog()));
    const reads = m.f.asks().filter(a => a.kind === 'read').length;
    await m.f.answer('start', { error: 'uncertain' });
    expect(dialog()).toHaveTextContent('c’est peut-être fait');
    expect(btn('Mettre à jour', dialog())).toBeDisabled();
    expect(m.f.asks().filter(a => a.kind === 'read')).toHaveLength(reads + 1);
    // Closed and opened again, it is still not offered.
    await userEvent.click(btn('Annuler'));
    expect(btn('Mettre à jour…')).toBeDisabled();
    await m.f.answer('read', { view: { ...NEW } });
    expect(btn('Mettre à jour…')).toBeEnabled();
  });
});

describe('under way', () => {
  it('the mockup’s steps; closing leaves the card on the current step, which opens them again', async () => {
    const m = await mount({ view: during(run()), state: STOPPED });
    // This front came in the middle: no button to begin another.
    none('Mettre à jour…');
    expect(cards()[0]).toBe('updates');
    expect(card()).toHaveTextContent('en cours');
    expect(card()).toHaveTextContent('Installation de la 0.8.3…');
    await userEvent.click(btn('Voir les étapes'));
    expect(lines()).toEqual(['✓fait0.8.3 téléchargée et essayée41 s', '✓faitOpenRig arrêté6 s', '✓faitBase sauvegardée2 s', '◐en coursInstallation de la 0.8.3…', '○à faireRedémarrer et vérifier']);
    expect(dialog()).toHaveTextContent('Tu peux fermer cette fenêtre : la carte de l’écran Infrastructure continue de suivre.');
    await userEvent.click(btn('Continuer en arrière-plan'));
    expect(screen.queryByRole('dialog')).toBeNull();
    await m.f.changed(during(run({ steps: steps(['done'], ['done'], ['done'], ['done'], ['running']) })));
    expect(card()).toHaveTextContent('Redémarrage et vérification…');
  });
  it('another front begins it while the confirmation is open: the steps take its place', async () => {
    const m = await mount({ view: NEW });
    await userEvent.click(btn('Mettre à jour…'));
    await m.f.changed(during(run()));
    expect(dialog()).toHaveAccessibleName('Mise à jour d’OpenRig');
    none('Mettre à jour');
  });
  it('a phase or a step of a newer Ledge reads « en cours », without a false detail nor an end', async () => {
    const m = await mount({ view: during(run({ phase: 'unknown' })) });
    expect(card()).toHaveTextContent('en cours');
    none('Mettre à jour…');
    await userEvent.click(btn('Voir les étapes'));
    expect(lines()).toEqual(['◐en coursEn cours…']);
    await m.f.changed(during(run({ steps: [{ id: 'prepare', state: 'done' }, { id: 'polish', state: 'running' }] })));
    expect(lines()).toEqual(['✓fait0.8.3 téléchargée et essayée', '◐en coursEn cours…']);
  });
  it('« not installed », which npm’s work reads as for a moment, does not take the screen away', async () => {
    const m = await mount({ view: during(run()) });
    await m.f.emit({ type: 'openrig.state', machineId: 'local', state: { installed: false, daemon: { state: 'unknown' }, kernel: { state: 'absent' }, rigs: [], at: NOW.toISOString() } as OpenRigState });
    expect(screen.queryByText(/n’est pas installé/)).toBeNull();
    expect(cards()[0]).toBe('updates');
  });
  it('OpenRig is not started by hand meanwhile', async () => {
    const m = await mount({ view: during(run()), state: STOPPED, rail: true });
    expect(btn('Démarrer OpenRig')).toBeDisabled();
    expect(btn('Démarrer le daemon')).toBeDisabled();
    await m.f.changed(NEW);
    expect(btn('Démarrer OpenRig')).toBeEnabled();
  });
  it('its end is read again from OpenRig, and said', async () => {
    const m = await mount({ view: during(run()), state: STOPPED });
    await userEvent.click(btn('Voir les étapes'));
    vi.setSystemTime(NOW.getTime() + 60_000);
    const before = m.f.count('openrig.status');
    await m.f.changed({ ...CALM, run: run({ phase: 'done', steps: steps(['done'], ['done'], ['done'], ['done'], ['done']) }) });
    expect(m.f.count('openrig.status')).toBeGreaterThan(before);
    expect(dialog()).toHaveAccessibleName('OpenRig 0.8.3 est installé');
    await userEvent.click(btn('Fermer', dialog().querySelector<HTMLElement>('.inf-dlg-f')!));
    expect(card()).toHaveTextContent('à jour');
    // The button that opened it has left: the focus waits on the card.
    await waitFor(() => expect(card()).toHaveFocus());
  });
  it('the machine drops: the last step stays, dated as the last read', async () => {
    const m = await mount({ view: during(run()) });
    await userEvent.click(btn('Voir les étapes'));
    await m.f.drop('unreachable');
    expect(dialog()).toHaveTextContent('Laptop est hors ligne : ce qui s’affiche est la dernière lecture.');
    expect(lines()).toHaveLength(5);
  });
});

describe('it failed before the start', () => {
  const failed = (o: Partial<OpenRigUpdateRun>, v: Partial<OpenRigUpdateView> = {}) => during(run({ phase: 'failed', ...o }), { running: '0.8.1', ...v });
  const NPM = failed({ reason: 'install_failed', output: 'npm error network', steps: steps(['done'], ['done'], ['done'], ['failed', { detail: 'request to https://registry.npmjs.org failed, reason: getaddrinfo ENOTFOUND' }]) });
  it('as drawn, and the card says it too', async () => {
    const m = await mount({ view: NPM });
    expect(card()).toHaveTextContent('La mise à jour vers la 0.8.3 n’a pas abouti.');
    await userEvent.click(btn('Voir le détail', card()));
    expect(dialog()).toHaveAccessibleName('La mise à jour n’a pas abouti');
    expect(lines()).toEqual(['✓fait0.8.3 téléchargée et essayée', '✓faitOpenRig arrêté', '✓faitBase sauvegardée', '✕échecInstallation de la 0.8.3npm : réseau injoignable', '✓faitOpenRig 0.8.1 relancé']);
    expect(dialog()).toHaveTextContent('Rien n’a changé : OpenRig tourne en 0.8.1 et ta base est intacte.');
    await userEvent.click(btn('Réessayer', dialog()));
    expect(m.f.acts()).toEqual([{ kind: 'start', to: '0.8.3', restore: 'last' }]);
  });
  it('« Voir le journal » opens what npm printed, under « Commandes de Ledge »', async () => {
    await mount({ view: NPM });
    await userEvent.click(btn('Voir le détail', card()));
    await userEvent.click(btn('Voir le journal'));
    expect(dialog()).toHaveAccessibleName('Journal');
    expect(within(dialog()).getByRole('log')).toHaveTextContent('npm install @openrig/cli@0.8.3 ✗ npm error network');
  });
  it('at the first step OpenRig was never stopped: it is not said started again', async () => {
    await mount({ view: failed({ reason: 'prepare_failed', steps: steps(['failed', { detail: 'the trial printed 0.8.2' }]) }) });
    await userEvent.click(btn('Voir le détail', card()));
    expect(lines()).toEqual(['✕échecTéléchargement et essai de la 0.8.3the trial printed 0.8.2']);
    expect(dialog()).toHaveTextContent('Rien n’a changé');
  });
  it('an OpenRig that was stopped is said stopped', async () => {
    await mount({ view: failed({ reason: 'backup_failed', steps: steps(['done'], ['done'], ['failed', { detail: 'no_space' }]) }, { running: undefined }), state: STOPPED });
    await userEvent.click(btn('Voir le détail', card()));
    expect(dialog()).toHaveTextContent('OpenRig est arrêté, en 0.8.1, et ta base est intacte.');
    expect(dialog()).toHaveTextContent('pas assez de place sur le disque pour la sauvegarde');
    expect(dialog()).not.toHaveTextContent('relancé');
  });
  it.each<[Partial<OpenRigUpdateRun>, string]>([
    [{ reason: 'not_stopped', detail: 'pid 123' }, 'OpenRig ne s’est pas arrêté (pid 123) : Ledge n’a rien installé.'],
    [{ reason: 'backup_failed', detail: 'changing' }, 'Un fichier d’OpenRig a changé pendant chaque copie.'],
    [{ reason: 'started_meanwhile' }, 'Un siège ou un terminal a relancé OpenRig'],
    [{ reason: 'from_the_future' }, 'Ledge n’a pas pu aller au bout.']
  ])('%o: says what is true and what to do', async (o, said) => {
    await mount({ view: failed(o) });
    await userEvent.click(btn('Voir le détail', card()));
    expect(dialog()).toHaveTextContent(said);
  });
  it('changed by hand: never « rien n’a changé »', async () => {
    await mount({ view: failed({ reason: 'changed_by_hand', detail: '0.8.2', steps: [] }, { installed: '0.8.2', running: '0.8.2' }) });
    await userEvent.click(btn('Voir le détail', card()));
    expect(dialog()).toHaveTextContent('installée entre-temps : la 0.8.2');
    expect(dialog()).not.toHaveTextContent('Rien n’a changé');
    none('Réessayer', dialog());
  });
});

describe('the new version does not start', () => {
  const VIEW = during(FAILED_START, { installed: '0.8.3', available: false });
  it('as drawn: the silence, the saved database, the two ways out; red in the menu', async () => {
    const m = await mount({ view: VIEW, state: STOPPED, rail: true });
    expect(screen.getByRole('button', { name: 'Infrastructure, à régler' }).querySelector('.bad')).not.toBeNull();
    expect(cards()[0]).toBe('updates');
    await userEvent.click(btn('Voir le détail', card()));
    expect(dialog()).toHaveAccessibleName('OpenRig 0.8.3 ne démarre pas');
    expect(lines().at(-1)).toBe('✕échecDémarrageaucune réponse après 4 min');
    expect(dialog()).toHaveTextContent('La base a pu être convertie. Revenir à la 0.8.1 remet la base sauvegardée à 14:12. Ce qu’OpenRig a écrit depuis serait perdu ; la base actuelle est gardée à côté.');
    expect(dialog()).toHaveTextContent('Les sièges continuent dans tmux.');
    await userEvent.click(btn('Réessayer le démarrage'));
    expect(m.f.acts()).toEqual([{ kind: 'retryStart' }]);
  });
  it.each<[Partial<StepState>, string]>([[{ ms: 3200 }, 's’est arrêté au bout de 3 s'], [{}, 'aucune réponse']])('one that died at its start, %o: no four minutes are claimed', async (o, said) => {
    await mount({ view: during({ ...FAILED_START, steps: steps(['done'], ['done'], ['done'], ['done'], ['failed', o]) }), state: STOPPED });
    await userEvent.click(btn('Voir le détail', card()));
    expect(lines().at(-1)).toBe(`✕échecDémarrage${said}`);
  });
  it('« Revenir à » asks once more, says what is kept aside; Escape goes back one step', async () => {
    const m = await mount({ view: VIEW, state: STOPPED });
    await userEvent.click(btn('Voir le détail', card()));
    await userEvent.click(btn('Revenir à 0.8.1…'));
    expect(m.f.acts()).toEqual([]);
    expect(dialog()).toHaveAccessibleName('Revenir à OpenRig 0.8.1 ?');
    // A second Enter would not say yes.
    expect(btn('Annuler', dialog())).toHaveFocus();
    expect(dialog()).toHaveTextContent('La base sauvegardée à 14:12 est remise');
    expect(dialog()).toHaveTextContent('Les skills que la 0.8.3 a installés pour tes agents restent dans leur nouvelle version.');
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(dialog()).toHaveAccessibleName('OpenRig 0.8.3 ne démarre pas');
    await userEvent.click(btn('Revenir à 0.8.1…'));
    await userEvent.click(btn('Revenir à 0.8.1'));
    expect(m.f.acts()).toEqual([{ kind: 'comeBack' }]);
    await m.f.answer('comeBack', { result: 'started', view: during({ ...FAILED_START, phase: 'returning', allowed: [] }) });
    expect(dialog()).toHaveAccessibleName('Retour à OpenRig 0.8.1');
    expect(lines()).toEqual(['◐en coursRemise de la 0.8.1 et de la base sauvegardée…']);
    await m.f.changed(during({ ...FAILED_START, phase: 'returned', allowed: [], dataReturned: { aside: 'gone' } }, { running: '0.8.1' }));
    expect(dialog()).toHaveAccessibleName('OpenRig est revenu à la 0.8.1');
    expect(dialog()).toHaveTextContent('Ce qu’OpenRig avait écrit depuis est gardé dans « Sauvegardes ».');
  });
  it('the new version answered: no way back is offered any more, even from the question already open', async () => {
    const m = await mount({ view: VIEW, state: STOPPED });
    await userEvent.click(btn('Voir le détail', card()));
    await userEvent.click(btn('Revenir à 0.8.1…'));
    await m.f.changed({ ...VIEW, running: '0.8.3', run: { ...FAILED_START, allowed: [] } });
    none(/Revenir à/);
    none('Réessayer le démarrage');
    expect(dialog()).toHaveTextContent('OpenRig 0.8.3 répond maintenant');
  });
  it('a return half made: OpenRig stays stopped, and only its end is offered', async () => {
    const m = await mount({ view: during({ ...FAILED_START, reason: 'return_failed', detail: 'no_space', halfReturned: true, allowed: ['comeBack'] }), state: STOPPED });
    expect(btn('Démarrer OpenRig')).toBeDisabled();
    await userEvent.click(btn('Voir le détail', card()));
    expect(dialog()).toHaveTextContent('OpenRig reste arrêté tant que le retour à la 0.8.1 n’est pas terminé.');
    expect(dialog()).toHaveTextContent('il n’y a plus assez de place sur le disque');
    none('Réessayer le démarrage');
    none('Revenir à 0.8.1…');
    await userEvent.click(btn('Terminer le retour'));
    expect(m.f.acts()).toEqual([{ kind: 'comeBack' }]);
  });
});

describe('the data went back to the backup', () => {
  const ASIDE = { ...B1, id: 'aside-1', by: 'aside' as const, at: at(22, 14, 20) };
  it('after a failed update too: said, with the entry that keeps the rest, and never « rien n’a changé »', async () => {
    await mount({ view: during(run({ phase: 'failed', reason: 'install_failed', backupId: 'ledge-0', dataReturned: { aside: 'aside-1' }, steps: steps(['done'], ['done'], ['done'], ['failed']) }), { running: '0.8.1', backups: [ASIDE, B0, B1] }) });
    await userEvent.click(btn('Voir le détail', card()));
    expect(dialog()).toHaveTextContent('OpenRig tourne en 0.8.1, avec la base sauvegardée à 14:12.');
    expect(dialog()).toHaveTextContent('Ce qu’OpenRig avait écrit depuis est gardé dans « Sauvegardes », à la date du 22 décembre, 14:20.');
    expect(dialog()).not.toHaveTextContent('Rien n’a changé');
  });
  it('nothing is said kept when nothing was', async () => {
    await mount({ view: during({ ...FAILED_START, phase: 'returned', allowed: [], dataReturned: {} }, { running: '0.8.1' }) });
    await userEvent.click(btn('Voir le détail', card()));
    expect(dialog()).toHaveTextContent('avec la base sauvegardée à 14:12');
    expect(dialog()).not.toHaveTextContent('est gardé');
  });
  it('a return that cannot be finished: the backup is gone, and what is left is named', async () => {
    await mount({ view: during({ ...FAILED_START, reason: 'return_failed', detail: 'not_found', halfReturned: true, allowed: ['comeBack'], kept: { backup: 'ledge-9', aside: 'aside-1' } }, { backups: [ASIDE, B1] }), state: STOPPED });
    await userEvent.click(btn('Voir le détail', card()));
    expect(dialog()).toHaveTextContent('la sauvegarde n’est plus là');
    expect([...dialog().querySelectorAll('code')].map(c => c.textContent)).toEqual(['ledge-9', 'aside-1']);
    btn('Terminer le retour');
  });
});

describe('stuck: OpenRig is stopped and Ledge tries nothing', () => {
  const stuck = (o: Partial<OpenRigUpdateRun>, v: Partial<OpenRigUpdateView> = {}) => during(run({ phase: 'stuck', steps: steps(['done'], ['done'], ['done'], ['failed']), ...o }), v);
  it('the package is missing: the repair is shown, not « OpenRig n’est pas installé »', async () => {
    await mount({ rail: true, view: stuck({ reason: 'journal_unreadable', detail: 'no_package', steps: [] }, { installed: undefined }), state: { installed: false, daemon: { state: 'unknown' }, kernel: { state: 'absent' }, rigs: [], at: NOW.toISOString() } as OpenRigState });
    expect(cards()[0]).toBe('updates');
    expect(screen.getByRole('button', { name: 'Infrastructure, à régler' })).toBeInTheDocument();
  });
  it.each<[string, OpenRigUpdateView, string, string | null]>([
    ['the old version is silent too', stuck({ reason: 'no_answer' }), 'La 0.8.1 ne répond pas non plus.', null],
    ['the package could not go back', stuck({ reason: 'put_back_failed' }, { command: 'npm i -g @openrig/cli@0.8.1' }), 'Ledge n’a pas pu remettre la 0.8.1 en place', 'npm i -g @openrig/cli@0.8.1'],
    ['npm still at work', stuck({ reason: 'npm_running' }), 'npm travaille encore sur OpenRig', null],
    ['nothing readable, no package', stuck({ reason: 'journal_unreadable', detail: 'no_package', from: 'unknown', to: 'unknown', steps: [] }), 'Ledge reprend seul dès qu’il est là', null],
    ['nothing readable, no database', stuck({ reason: 'journal_unreadable', detail: 'no_database', steps: [] }), 'Ledge reprend seul dès qu’elle est là', null],
    ['the disk does not read it for now', stuck({ reason: 'journal_unreadable', detail: 'EIO: i/o error', steps: [] }), 'Il réessaie seul', null]
  ])('%s: what is true, what to do, and nothing that would do harm', async (_n, view, said, command) => {
    await mount({ view, state: STOPPED });
    none('Mettre à jour…');
    await userEvent.click(btn('Voir le détail', card()));
    expect(dialog()).toHaveTextContent(said);
    expect(dialog()).not.toHaveTextContent('unknown');
    if (command) { expect(dialog().querySelector('code')).toHaveTextContent(command); btn('Copier', dialog()); }
    for (const n of ['Réessayer', 'Réessayer le démarrage', /Revenir/]) none(n, dialog());
  });
});

describe('the backups', () => {
  const open = async (o: Opts = {}) => { const m = await mount({ view: CALM, ...o }); await userEvent.click(btn('Sauvegardes…')); return m; };
  const row = (n: number) => within(dialog()).getAllByRole('listitem')[n]!;
  it('the mockup’s list, each its size and where it comes from', async () => {
    await open({ view: { ...CALM, backups: [B1, B2, { ...B1, id: 'a', by: 'aside', at: at(1, 9, 5, 9) }], bytes: 200e6 } });
    expect(dialog()).toHaveAccessibleName('Sauvegardes de la base');
    expect(row(0)).toHaveTextContent('21 décembre, 17:58avant la 0.8.1 · 38 Mo');
    expect(row(1)).toHaveTextContent('2 novembre, 16:54faite à la main · 5,4 Mo');
    expect(row(2)).toHaveTextContent('mise de côté par un retour');
    expect(dialog()).toHaveTextContent('Ledge ne supprime jamais une sauvegarde seul.');
    expect(dialog()).toHaveTextContent('L’ancienne version d’OpenRig, gardée pour revenir en arrière, prend 119 Mo.');
  });
  it('« Supprimer… » asks, and Escape only leaves the question', async () => {
    const m = await open();
    await userEvent.click(btn('Supprimer…', row(0)));
    expect(m.f.acts()).toEqual([]);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(btn('Supprimer…', row(0))).toHaveFocus();
    await userEvent.click(btn('Supprimer…', row(0)));
    await userEvent.click(btn('Supprimer', row(0)));
    expect(m.f.acts()).toEqual([{ kind: 'removeBackup', id: 'ledge-1' }]);
    await m.f.answer('removeBackup', { result: 'removed', view: { ...CALM, backups: [B2] } });
    expect(within(dialog()).getAllByRole('listitem')).toHaveLength(1);
  });
  it('the one an unfinished update needs cannot be deleted, and says why', async () => {
    await open({ view: during(FAILED_START) });
    expect(btn('Supprimer…', row(0))).toBeDisabled();
    expect(row(0)).toHaveTextContent('une mise à jour non terminée en a besoin');
  });
  it('« Ouvrir le dossier » opens a terminal there, for this PC only', async () => {
    const m = await open();
    await userEvent.click(btn('Ouvrir le dossier', row(0)));
    await m.f.answer('folder', { folder: '/home/me/.openrig/backups/ledge-1' });
    expect(bridge.terminal).toHaveBeenCalledTimes(1);
    expect(bridge.terminal.mock.calls[0]![1].join(' ')).toContain('/home/me/.openrig/backups/ledge-1');
    cleanup();
    const f = fake();
    render(<LangProvider lang="fr"><OpenRigView projects={null} notify={() => {}} client={f.client} machines={[machine('srv', 'legion')]} machine="srv" section="infrastructure" sessions={[]} asks={[]} output={[]} dispatch={vi.fn()} onTab={vi.fn()} onLaunch={vi.fn()} /></LangProvider>);
    await f.emit({ type: 'openrig.state', machineId: 'srv', state: state() });
    await f.emit({ type: 'openrig.updateChanged', machineId: 'srv', view: CALM });
    await userEvent.click(btn('Sauvegardes…'));
    btn('Supprimer…', row(0));
    none('Ouvrir le dossier');
  });
  it('a folder that comes after the dialog closed opens nothing', async () => {
    const m = await open();
    await userEvent.click(btn('Ouvrir le dossier', row(0)));
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await m.f.answer('folder', { folder: '/x' });
    expect(bridge.terminal).not.toHaveBeenCalled();
  });
  it.each([['made', 'Sauvegarde faite.'], ['no_space', 'pas assez de place sur le disque'], ['changing', 'a changé pendant chaque copie'], ['busy', 'Une autre action OpenRig est en cours']])('« Sauvegarder maintenant », also when OpenRig is stopped: « %s »', async (result, said) => {
    const m = await open({ state: STOPPED });
    await userEvent.click(btn('Sauvegarder maintenant'));
    expect(m.f.acts()).toEqual([{ kind: 'backup' }]);
    expect(btn('Sauvegarde en cours…')).toBeDisabled();
    await m.f.answer('backup', { result, view: { ...CALM } });
    expect(dialog()).toHaveTextContent(said);
    expect(btn('Sauvegarder maintenant')).toBeEnabled();
  });
});

it('a dialog does not outlive its machine nor its tab', async () => {
  const m = await mount({ view: CALM });
  await userEvent.click(btn('Sauvegardes…'));
  m.again({ visible: false });
  expect(screen.queryByRole('dialog')).toBeNull();
  m.again({ visible: true });
  await userEvent.click(btn('Sauvegardes…'));
  m.again({ machine: 'srv' });
  expect(screen.queryByRole('dialog')).toBeNull();
});

describe('OpenRig’s state is told from its own reading, not from the update’s old one', () => {
  const NPM = { phase: 'failed' as const, reason: 'install_failed', steps: steps(['done'], ['done'], ['done'], ['failed']) };
  const reads = (f: ReturnType<typeof fake>) => f.asks().filter(a => a.kind === 'read').length;
  const SILENT = state({ daemon: { state: 'unknown' }, rigs: [] });
  it('a dialog that opens reads again', async () => {
    const m = await mount({ view: during(run(NPM), { running: '0.8.1' }) });
    const before = reads(m.f);
    await userEvent.click(btn('Voir le détail', card()));
    expect(reads(m.f)).toBe(before + 1);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await userEvent.click(btn('Sauvegardes…', card()));
    expect(reads(m.f)).toBe(before + 2);
  });
  it.each<[string, OpenRigState, Partial<OpenRigUpdateView>, string, boolean]>([
    ['it runs, though the view was made before it answered', state(), { running: undefined }, 'Rien n’a changé : OpenRig tourne en 0.8.1 et ta base est intacte.', true],
    ['stopped since', STOPPED, { running: '0.8.1' }, 'Rien n’a changé : OpenRig est arrêté, en 0.8.1, et ta base est intacte.', false],
    ['silent', SILENT, { running: '0.8.1' }, 'Rien n’a changé : OpenRig est en 0.8.1, mais ne répond pas. Ta base est intacte.', false]
  ])('after a failure, %s', async (_n, s, v, said, restarted) => {
    await mount({ view: during(run(NPM), v), state: s });
    await userEvent.click(btn('Voir le détail', card()));
    expect(dialog()).toHaveTextContent(said);
    expect(lines().some(l => l?.includes('relancé'))).toBe(restarted);
  });
  it('back on the backup, and silent', async () => {
    await mount({ view: during(run({ ...FAILED_START, phase: 'returned', allowed: [], dataReturned: {} }), { running: undefined }), state: SILENT });
    await userEvent.click(btn('Voir le détail', card()));
    expect(dialog()).toHaveTextContent('OpenRig est en 0.8.1, avec la base sauvegardée à 14:12, mais ne répond pas.');
    expect(dialog()).not.toHaveTextContent('relancé');
  });
  it('stuck: « arrêté » is not claimed of one that is only silent', async () => {
    const v = during(run({ phase: 'stuck', reason: 'no_answer', steps: steps(['done'], ['done'], ['done'], ['failed']) }));
    await mount({ view: v, state: SILENT });
    await userEvent.click(btn('Voir le détail', card()));
    expect(dialog()).toHaveAccessibleName('OpenRig ne répond pas');
    expect(document.body).not.toHaveTextContent('OpenRig est arrêté');
  });
  it('an update that could not be read: what OpenRig does now', async () => {
    const v = during(run({ phase: 'failed', reason: 'journal_unreadable', steps: [] }), { running: '0.8.1' });
    await mount({ view: v, state: STOPPED });
    await userEvent.click(btn('Voir le détail', card()));
    expect(dialog()).not.toHaveTextContent('OpenRig tourne');
    expect(dialog()).toHaveTextContent('OpenRig est arrêté');
  });
});

it('« not_stopped »: the old OpenRig never stopped, so it is not said started again', async () => {
  await mount({ view: during(run({ phase: 'failed', reason: 'not_stopped', detail: 'pid 123', steps: steps(['done'], ['failed', { detail: 'pid 123' }]) }), { running: '0.8.1' }) });
  await userEvent.click(btn('Voir le détail', card()));
  expect(lines()).toEqual(['✓fait0.8.3 téléchargée et essayée', '✕échecArrêt d’OpenRig']);
});

it('the start that failed is still being stopped: one line says the choices come', async () => {
  await mount({ view: during({ ...FAILED_START, allowed: [] }), state: STOPPED });
  await userEvent.click(btn('Voir le détail', card()));
  expect([...dialog().querySelectorAll('p')].map(p => p.textContent)).toEqual(['Ledge finit d’arrêter la nouvelle version ; les choix s’afficheront ensuite.']);
  none(/Revenir|Réessayer/, dialog());
});

it('a run that began and ended unseen takes the place of the question', async () => {
  const m = await mount({ view: NEW });
  await userEvent.click(btn('Mettre à jour…'));
  await m.f.changed(during(run({ phase: 'failed', reason: 'prepare_failed', steps: steps(['failed']) }), { running: '0.8.1' }));
  expect(dialog()).toHaveAccessibleName('La mise à jour n’a pas abouti');
});

it('changed by hand after the data went back: that is still said', async () => {
  await mount({ view: during(run({ phase: 'failed', reason: 'changed_by_hand', detail: '0.8.2', backupId: 'ledge-0', dataReturned: { aside: 'a' }, steps: [] }), { installed: '0.8.2' }) });
  await userEvent.click(btn('Voir le détail', card()));
  expect(dialog()).toHaveTextContent('La base sauvegardée à 14:12 a été remise. Ce qu’OpenRig avait écrit depuis est gardé dans « Sauvegardes ».');
});

describe('a backup that fails once its dialog is closed', () => {
  it('is told by the card, and opening another dialog does not hush it; seen in its own dialog, it goes', async () => {
    const m = await mount({ view: NEW });
    await userEvent.click(btn('Sauvegardes…'));
    await userEvent.click(btn('Sauvegarder maintenant'));
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await m.f.answer('backup', { result: 'no_space', view: { ...NEW } });
    const said = 'pas assez de place sur le disque';
    expect(within(card()).getByRole('alert')).toHaveTextContent(said);
    await userEvent.click(btn('Mettre à jour…'));
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(within(card()).getByRole('alert')).toHaveTextContent(said);
    await userEvent.click(btn('Sauvegardes…'));
    expect(within(dialog()).getByRole('alert')).toHaveTextContent(said);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(within(card()).queryByRole('alert')).toBeNull();
  });
  it('one that went through is not announced there: the card has its date', async () => {
    const m = await mount({ view: CALM });
    await userEvent.click(btn('Sauvegardes…'));
    await userEvent.click(btn('Sauvegarder maintenant'));
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await m.f.answer('backup', { result: 'made', view: { ...CALM } });
    expect(card()).not.toHaveTextContent('Sauvegarde faite');
  });
});

describe('the new version runs but its teams may not be all back', () => {
  const ALL = steps(['done'], ['done'], ['done'], ['done'], ['done']);
  const line = (v: string) => `OpenRig ${v} tourne. Certaines équipes ne sont peut-être pas encore revenues : vérifie-les dans Topologie.`;
  const DONE: OpenRigUpdateView = { ...CALM, backups: [B0, B1], run: run({ phase: 'done', steps: ALL, rigsNotBack: true }) };
  const PART = state({ version: '0.8.3', rigs: [{ ...RIG, running: 4 }] }), OLD_PART = state({ rigs: [{ ...RIG, running: 4 }] });

  it('the end of the dialog and the card say so', async () => {
    const m = await mount({ view: during(run()), state: STOPPED });
    await userEvent.click(btn('Voir les étapes', card()));
    await m.f.changed(DONE);
    await m.f.state(PART);
    expect(dialog()).toHaveTextContent(line('0.8.3'));
    expect(card()).toHaveTextContent(line('0.8.3'));
  });
  it('in English', async () => {
    await mount({ view: DONE, state: PART, lang: 'en' });
    expect(card()).toHaveTextContent('OpenRig 0.8.3 is running. Some teams may not be back yet: check them in Topology.');
  });
  it('nothing is said without the flag, of an OpenRig stopped since, once every seat runs, or a day later', async () => {
    const m = await mount({ view: { ...DONE, run: run({ phase: 'done', steps: ALL }) }, state: PART });
    expect(card()).not.toHaveTextContent('équipes');
    await m.f.changed(DONE);
    expect(card()).toHaveTextContent(line('0.8.3'));
    await m.f.state(state({ version: '0.8.3' }));
    expect(card()).not.toHaveTextContent('équipes');
    await m.f.state(STOPPED);
    expect(card()).not.toHaveTextContent('équipes');
    await m.f.state(PART);
    await m.f.changed({ ...DONE, run: { ...DONE.run!, startedAt: at(21, 14, 0) } });
    expect(card()).not.toHaveTextContent('équipes');
  });
  it('after a failed update it is the old version, and « Rien n’a changé » is not said beside it', async () => {
    await mount({ view: during(run({ phase: 'failed', reason: 'install_failed', rigsNotBack: true, steps: steps(['done'], ['done'], ['done'], ['failed']) }), { running: '0.8.1' }), state: OLD_PART });
    expect(card()).toHaveTextContent(line('0.8.1'));
    await userEvent.click(btn('Voir le détail', card()));
    expect(dialog()).toHaveTextContent(line('0.8.1'));
    expect(dialog()).not.toHaveTextContent('Rien n’a changé');
  });
  it('after a return too', async () => {
    await mount({ view: during({ ...FAILED_START, phase: 'returned', allowed: [], dataReturned: {}, rigsNotBack: true }, { running: '0.8.1' }), state: OLD_PART });
    expect(card()).toHaveTextContent(line('0.8.1'));
    await userEvent.click(btn('Voir le détail', card()));
    expect(dialog()).toHaveTextContent(line('0.8.1'));
    expect(dialog()).toHaveTextContent('avec la base sauvegardée à 14:12');
  });
});
