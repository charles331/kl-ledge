import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { DaemonClient, DaemonStatus, MachineState } from '@ledge/fleet';
import type { OpenRigView } from '@ledge/fleet/openrig';
import { fakeSession } from '@ledge/fleet/test/mockDaemon';
import type { ClientMessage, OpenRigLaunched, OpenRigState, Rig, RigSeat, RigSeatPermission, ServerMessage, Session, SpecCheck, SpecDetail, SpecEntry, SpecList } from '@ledge/protocol';
import { LangProvider } from '../../src/i18n/lang';
import { DAEMON_PREFS_DEFAULT } from '../../src/ide/openrig/prefs';
import { SPEC_POLL_MS } from '../../src/ide/openrig/specs/reading';
import { SpecsView, type SpecSlots } from '../../src/ide/openrig/specs/SpecsView';
import { TabPlaceContext } from '../../src/workspace/tabPlace';

// OpenRig › Spécifications (#164), against docs/mockups/ledge-openrig-screens-complete.html (`#spec-<state>`), in French.

const NOW = new Date(2026, 11, 22, 14, 32);
beforeEach(() => { localStorage.clear(); vi.useFakeTimers({ now: NOW }); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); });
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const settle = () => wait(0);

function fake() {
  const listeners = new Set<(m: ServerMessage) => void>(), statuses = new Set<(s: DaemonStatus) => void>(), sent: ClientMessage[] = [];
  let status: DaemonStatus = 'open';
  const set = (s: DaemonStatus) => act(() => { status = s; [...statuses].forEach(f => f(s)); });
  const client = {
    send: (m: ClientMessage) => { sent.push(m); }, status: () => status, onStatus: (f: (s: DaemonStatus) => void) => { statuses.add(f); return () => { statuses.delete(f); }; },
    onMessage: (f: (m: ServerMessage) => void) => { listeners.add(f); return () => { listeners.delete(f); }; }
  } as unknown as DaemonClient;
  type Ask = { requestId: string; id: string } & Record<string, unknown>;
  const all = (type: string, machineId?: string) => sent.filter(m => m.type === type && (machineId === undefined || (m as { machineId?: string }).machineId === machineId)) as unknown as Ask[];
  const answer = (ask: string, type: string) => async (o: object, machineId = 'local', asked?: Ask) => {
    const m = { type, requestId: (asked ?? all(ask, machineId).at(-1)!).requestId, machineId, ...o } as unknown as ServerMessage;
    act(() => [...listeners].forEach(f => f(m)));
    await settle();
  };
  const launched = answer('openrig.launch', 'openrig.launched');
  return {
    client, sent, all, listeners, set,
    list: answer('openrig.specList', 'openrig.specListed'), detail: answer('openrig.specDetail', 'openrig.specDetailed'), validated: answer('openrig.specValidate', 'openrig.specValidated'),
    perms: answer('openrig.permissions', 'openrig.permissionList'),
    planned: (o: Partial<OpenRigLaunched>, machineId = 'local', asked?: Ask) => launched({ ok: true, plan: true, commands: [], ...o }, machineId, asked)
  };
}

const hex = (n: number) => n.toString(16).padStart(16, '0');
const spec = (n: number, name: string, group: SpecEntry['group'], o: Partial<SpecEntry> = {}): SpecEntry => ({ id: hex(n), name, group, path: `/home/me/.openrig/specs/${name}/rig.yaml`, mtime: 1000, ...o });
const REPO = spec(1, 'ledge-dev', 'repo', { path: '/home/me/ledge/openrig/rig.yaml', project: 'Ledge' });
const QA = spec(4, 'story-qa', 'user', { unreadable: { line: 42, message: 'une valeur attendue après « members: ».' } });
const REVIEW = spec(6, 'code-review', 'builtin', { path: '/opt/openrig/specs/code-review/rig.yaml' });
const ALL = [REPO, spec(2, 'story-development', 'user'), spec(3, 'bugfix', 'user'), QA, spec(5, 'ledge', 'ledge'), REVIEW, spec(7, 'independent-reviewer', 'agent')];
const list = (o: Partial<SpecList> = {}): SpecList => ({ specs: ALL, library: 'ok', searchRepos: true, ...o });
const m = (id: string, agent: string, o: object = {}) => ({ id, runtime: 'claude-code', model: 'claude-opus-5-5', policy: 'builtin:auto', agent, ref: `local:agents/${agent}`, ...o });
const TEAM: SpecDetail = {
  entry: REPO, yaml: 'version: "0.2"\nname: ledge-dev\n', folders: ['/home/me/ledge'],
  pods: [{ id: 'pilot', label: 'Pilotage', members: [m('lead', 'lead', { policy: 'builtin:standard' })] },
    { id: 'dev', label: 'Développement', members: [m('front', 'developer'), m('back', 'developer')] },
    { id: 'review', label: 'Relecture', members: [m('codex', 'reviewer', { runtime: 'codex', model: 'gpt-5.6', policy: 'builtin:locked' })] }]
};
const seat = (logicalId: string, model: string | null, runtime = 'claude-code'): RigSeat => ({ logicalId, session: `${logicalId.replace('.', '-')}@ledge-dev`, runtime, model, sessionStatus: 'running', lifecycleState: 'running', activity: 'idle', stopped: false, work: 0 });
const SEATS = [seat('pilot.lead', 'claude-opus-5-5'), seat('dev.front', 'claude-opus-5-5'), seat('dev.back', 'claude-sonnet-5-5'), seat('review.codex', 'gpt-5.6', 'codex')];
const rig = (o: Partial<Rig> = {}): Rig => ({ id: 'r', name: 'ledge-dev', status: 'running', lifecycleState: 'running', seats: 4, running: 4, attention: 0, uptime: null, snapshot: null, nodes: SEATS, specPath: REPO.path, ...o });
const state = (o: Partial<OpenRigState> = {}): OpenRigState => ({ installed: true, daemon: { state: 'running' }, kernel: { state: 'absent' }, rigs: [rig()], at: '', ...o });
const STOPPED = state({ daemon: { state: 'stopped' }, rigs: [] });
const perm = (logicalId: string, policy: string): RigSeatPermission => ({ logicalId, session: `${logicalId.replace('.', '-')}@ledge-dev`, policySource: 'member_policy', policy: `builtin:${policy}` });
const PERMS = [perm('pilot.lead', 'standard'), perm('dev.front', 'auto'), perm('dev.back', 'auto'), perm('review.codex', 'standard')];
const VALID: SpecCheck = { kind: 'validate', at: 2000, ok: true, stages: [], errors: [], warnings: [] };
const SESSIONS = [['Dev back', 'dev-back'], ['Relecteur', 'review-codex']].map(([name, s]) => fakeSession(s!, { name: name!, machineId: 'local', rig: { seat: `${s}@ledge-dev`, name: 'ledge-dev' } }));

type Opts = { machine?: string; state?: OpenRigState | null; visible?: boolean; daemon?: object; lang?: 'fr' | 'en'; sessions?: Session[]; slots?: SpecSlots; show?: { id?: string; n: number }; team?: { rig: string; id?: string } };
function mount(o: Opts = {}) {
  const f = fake(), doing = vi.fn(), onLinked = vi.fn();
  const machines = [{ id: 'local', label: 'Laptop', ready: true, ...(o.daemon ? { daemon: o.daemon } : {}) }, { id: 'pc', label: 'PC du bureau', ready: true }] as unknown as MachineState[];
  const tree = (p: Opts) => {
    const view = { state: p.state === undefined ? state() : p.state, pending: null, last: null, act: doing, refresh: vi.fn() } as unknown as OpenRigView;
    return <LangProvider lang={p.lang ?? 'fr'}><TabPlaceContext.Provider value={{ key: 'k', group: 'g', visible: p.visible ?? true, active: true }}>
      <SpecsView client={f.client} machines={machines} machine={p.machine ?? 'local'} view={view} prefs={DAEMON_PREFS_DEFAULT} sessions={p.sessions ?? SESSIONS} {...(p.slots ? { slots: p.slots } : {})} {...(p.show ? { show: p.show } : {})} {...(p.team ? { team: p.team } : {})} onLinked={onLinked} />
    </TabPlaceContext.Provider></LangProvider>;
  };
  let now = o;
  const r = render(tree(o));
  return { f, doing, onLinked, r, again: async (over: Opts) => { now = { ...now, ...over }; r.rerender(tree(now)); await settle(); } };
}
/** The list read, and the first spec opened with everything known of it. */
async function opened(o: Opts = {}, d: SpecDetail = TEAM) {
  const x = mount(o);
  await x.f.list({ list: list() });
  await x.f.detail({ detail: d });
  if (x.f.all('openrig.permissions').length) await x.f.perms({ rig: 'ledge-dev', seats: PERMS });
  await x.f.validated({ check: VALID });
  return x;
}
const names = () => screen.getByRole('navigation', { name: 'Specs' });
const pick = async (name: string) => { fireEvent.click(within(names()).getByRole('button', { name: new RegExp(`^${name}`) })); await settle(); };
const tab = async (name: string) => { fireEvent.click(screen.getByRole('tab', { name })); await settle(); };
const panel = () => screen.getByRole('tabpanel');
const press = async (name: string) => { fireEvent.click(screen.getByRole('button', { name })); await settle(); };
const PLAN = JSON.stringify({ status: 'planned', stages: [{ stage: 'resolve_spec', status: 'ok' }, { stage: 'preflight', status: 'ok' }], errors: [], warnings: [] });
const READY: Partial<OpenRigLaunched> = { check: { status: 'planned', errors: [], warnings: [] }, output: PLAN };
const lines = () => within(panel()).getAllByRole('listitem').map(l => l.textContent);

describe('a team’s spec, asked from Topologie', () => {
  const STORY = ALL[1]!, title = () => document.querySelector('.spc-main h3')!.textContent;
  const two = state({ rigs: [rig(), rig({ id: 'r2', name: 'export', specPath: STORY.path })] });
  it('opens once the list is read, tells it once, and leaves the choice after that', async () => {
    const x = mount({ state: two, team: { rig: 'export', id: 'r2' } });
    expect(x.onLinked).not.toHaveBeenCalled();
    await x.f.list({ list: list() });
    expect(title()).toBe('story-development'); expect(x.onLinked).toHaveBeenCalledTimes(1);
    await pick('bugfix');
    expect(title()).toBe('bugfix'); expect(x.onLinked).toHaveBeenCalledTimes(1);
    // The same button, pressed again.
    await x.again({ team: { rig: 'export', id: 'r2' } });
    expect(title()).toBe('story-development'); expect(x.onLinked).toHaveBeenCalledTimes(2);
  });
  it('waits for OpenRig to say which file the team comes from', async () => {
    const x = mount({ state: null, team: { rig: 'bugfix' } });
    await x.f.list({ list: list() });
    expect(x.onLinked).not.toHaveBeenCalled();
    await x.again({ state: state({ rigs: [rig({ name: 'bugfix', specPath: STORY.path })] }) });
    expect(title()).toBe('story-development');
  });
  it('a spec that is not in the list is said, until another one is picked', async () => {
    const x = mount({ state: state({ rigs: [rig({ specPath: '/elsewhere/rig.yaml' })] }), team: { rig: 'ledge-dev', id: 'r' } });
    await x.f.list({ list: list() });
    expect(screen.getByText('Ledge n’a pas trouvé la spec de ledge-dev dans cette liste.')).toBeInTheDocument();
    expect(x.onLinked).toHaveBeenCalledTimes(1);
    await pick('bugfix');
    expect(screen.queryByText(/n’a pas trouvé la spec/)).toBeNull();
  });
  it('an older Ledge, which has no list, forgets it', async () => {
    const x = mount({ team: { rig: 'ledge-dev' } });
    await x.f.list({ error: 'outdated' });
    expect(x.onLinked).toHaveBeenCalledTimes(1);
  });
});

describe('the list', () => {
  it('groups the specs in the mockup’s order, with what each one is', async () => {
    await opened();
    expect([...names().querySelectorAll('h4')].map(h => h.textContent)).toEqual(['Dans tes dépôts', 'À toi', 'De Ledge', 'Livrées avec OpenRig', 'Agents']);
    expect(within(names()).getAllByRole('button').map(b => b.textContent)).toEqual(['ledge-dev, en marcheLedge', 'bugfixrig', 'story-developmentrig', 'story-qaillisible', 'ledgecoordinateur', 'code-reviewrig', 'independent-revieweragent']);
    expect(within(names()).getByRole('button', { name: /^ledge-dev/ })).toHaveAttribute('aria-current', 'true');
    expect(screen.queryByText(/pas répondu/)).toBeNull();
  });
  it('names the projects whose folder did not answer, under « Dans tes dépôts »', async () => {
    const x = mount();
    await x.f.list({ list: list({ unread: ['Ledge', 'Site'] }) });
    const said = screen.getByText('N’a pas répondu à temps : Ledge, Site.');
    expect(said).toHaveClass('warn');
    expect(said.previousElementSibling).toHaveTextContent('Dans tes dépôts');
    await x.again({ lang: 'en' });
    expect(screen.getByText('No answer in time from: Ledge, Site.')).toBeInTheDocument();
  });
  it('a project that did not answer is told with no repository spec left, never as « none »', async () => {
    const x = mount();
    await x.f.list({ list: list({ specs: [REVIEW], unread: ['Ledge'] }) });
    expect(screen.getByText('N’a pas répondu à temps : Ledge.')).toBeInTheDocument();
    expect(screen.queryByText(/dans les dossiers de tes projets/)).toBeNull();
  });
  it('the list is read again while a project has not answered, and no more once it has', async () => {
    const x = mount();
    await x.f.list({ list: list({ unread: ['Ledge'] }) });
    await x.f.detail({ detail: TEAM });
    await wait(SPEC_POLL_MS);
    expect(x.f.all('openrig.specList')).toHaveLength(2);
    expect(screen.getByText('N’a pas répondu à temps : Ledge.')).toBeInTheDocument();
    await x.f.list({ list: list() });
    expect(screen.queryByText(/pas répondu/)).toBeNull();
    await wait(SPEC_POLL_MS * 3);
    expect(x.f.all('openrig.specList')).toHaveLength(2);
  });
  it('a library not read whole shows what was read, and says so', async () => {
    const x = mount();
    await x.f.list({ list: list({ library: 'failed' }) });
    expect(within(names()).getAllByRole('button')).toHaveLength(ALL.length);
    expect(names()).toHaveTextContent('Ledge n’a pas pu lire toute la bibliothèque d’OpenRig : il peut en manquer ici.');
    await x.again({ machine: 'pc' });
    await x.f.list({ list: list({ specs: [], library: 'failed' }) }, 'pc');
    expect(screen.queryByText('Aucune spec sur cette machine')).toBeNull();
    expect(names()).toHaveTextContent('Ledge n’a pas pu lire toute la bibliothèque');
  });
  it('says so when no project has one, or when they are not looked at', async () => {
    const x = mount();
    await x.f.list({ list: list({ specs: [REVIEW] }) });
    expect(names()).toHaveTextContent('Dans tes dépôtsAucun openrig/*.yaml dans les dossiers de tes projets.');
    await x.again({ machine: 'pc' });
    await x.f.list({ list: list({ specs: [REVIEW], searchRepos: false }) }, 'pc');
    expect(names()).toHaveTextContent('Ledge ne cherche pas dans les dossiers de tes projets.');
  });
  it('an empty list is said, not left blank', async () => {
    const x = mount();
    expect(screen.getByRole('status')).toHaveTextContent('Lecture des specs…');
    await x.f.list({ list: list({ specs: [] }) });
    expect(screen.getByText('Aucune spec sur cette machine')).toBeInTheDocument();
    expect(x.f.all('openrig.specDetail')).toEqual([]);
  });
  it('an older Ledge: the drawn notice, and nothing asked again', async () => {
    const x = mount();
    await x.f.list({ error: 'outdated' });
    expect(screen.getByText('Le Ledge de Laptop est trop ancien')).toBeInTheDocument();
    await wait(SPEC_POLL_MS * 3);
    expect(x.f.all('openrig.specDetail')).toEqual([]);
  });
  it('a Windows machine has no OpenRig: said so, never as an old Ledge, with nothing asked and nothing to install', async () => {
    const x = mount({ daemon: { platform: 'win32' } });
    expect(screen.getByText('OpenRig n’est pas installé sur Laptop')).toBeInTheDocument();
    expect(screen.queryByText(/trop ancien/)).toBeNull();
    expect(screen.queryAllByRole('button')).toEqual([]);
    await wait(SPEC_POLL_MS * 3);
    expect(x.f.sent).toEqual([]);
  });
  it('a read that failed offers another', async () => {
    const x = mount();
    await x.f.list({ error: 'failed' });
    expect(screen.getByText('Ledge n’a pas pu lire les specs de Laptop.')).toBeInTheDocument();
    await press('Réessayer');
    await x.f.list({ list: list() });
    expect(screen.queryByText(/n’a pas pu lire les specs/)).toBeNull();
    expect(x.f.all('openrig.specList')).toHaveLength(2);
  });
  it('the slots of the next tasks have their place', async () => {
    await opened({ slots: { list: <button type="button">+ Nouvelle</button>, head: () => <button type="button">Lancer…</button>, align: () => <button type="button">Aligner…</button> } });
    for (const name of ['+ Nouvelle', 'Lancer…', 'Aligner…']) expect(screen.getByRole('button', { name })).toBeInTheDocument();
  });
});

describe('composition', () => {
  it('the spec beside what runs: two gaps, each on its card', async () => {
    await opened();
    expect(screen.getByText('dépôt Ledge · openrig/rig.yaml')).toBeInTheDocument();
    expect(screen.getAllByRole('tab').map(t => t.textContent)).toEqual(['Composition', 'YAML', 'Vérifier']);
    expect(panel()).toHaveTextContent('2 écarts avec ce qui tourne. Dev back a un autre modèle ; Relecteur a un accès plus large.');
    expect(panel()).toHaveTextContent('Pilotage 1 membre');
    expect(panel()).toHaveTextContent('Développement 2 membres');
    const back = screen.getByRole('region', { name: 'Dev back' });
    expect(back).toHaveTextContent('Dev backCCRôledev.backModèleopus-5-5tourne sur sonnet-5-5AccèsAuto');
    expect(back).toHaveClass('warn');
    expect(screen.getByRole('region', { name: 'Relecteur' })).toHaveTextContent('RelecteurCXRôlereview.codexModèlegpt-5.6AccèsVerrouilléaccès réel : Standard');
    expect(screen.getByRole('region', { name: 'lead' })).not.toHaveClass('warn');
  });
  it('already set: « à sa prochaine reprise », not a gap', async () => {
    const x = mount({ state: state({ rigs: [rig({ nodes: [seat('dev.back', 'claude-opus-5-5')] })] }), sessions: [{ ...SESSIONS[0]!, model: 'claude-sonnet-5-5' }] });
    await x.f.list({ list: list() });
    await x.f.detail({ detail: { ...TEAM, pods: [{ id: 'dev', members: [m('back', 'developer')] }] } });
    await x.f.perms({ rig: 'ledge-dev', seats: [perm('dev.back', 'auto')] });
    const card = screen.getByRole('region', { name: 'Dev back' });
    expect(card).toHaveTextContent('opus-5-5à sa prochaine reprise ; tourne sur sonnet-5-5');
    expect(card).not.toHaveClass('warn');
    expect(panel()).not.toHaveTextContent('écart');
  });
  it('a seat too many and one missing are told', async () => {
    await opened({ state: state({ rigs: [rig({ nodes: [SEATS[0]!, SEATS[1]!, seat('dev.front-2', null), SEATS[3]!] })] }) });
    expect(panel()).toHaveTextContent('3 écarts avec ce qui tourne. back est absent ; Relecteur a un accès plus large ; dev.front-2 est en trop.');
    expect(screen.getByRole('region', { name: 'back' })).toHaveTextContent('absent de l’équipe qui tourne');
  });
  it('an unknown origin names the file it is compared to; another file is not compared', async () => {
    const { specPath: _, ...unknown } = rig();
    const x = await opened({ state: state({ rigs: [unknown] }) });
    expect(panel()).toHaveTextContent('Ledge ne sait pas de quel fichier vient l’équipe ledge-dev. Elle est comparée à ~/ledge/openrig/rig.yaml');
    await x.again({ state: state({ rigs: [rig({ specPath: '/home/me/.openrig/specs/openrig/rig.yaml' })] }) });
    expect(panel()).toHaveTextContent('Une équipe ledge-dev tourne, mais elle vient d’un autre fichier : ~/.openrig/specs/openrig/rig.yaml');
    expect(panel()).not.toHaveTextContent('écart');
    expect(names()).not.toHaveTextContent('en marche');
  });
  it('seats that OpenRig did not give are not told absent', async () => {
    const x = await opened({ state: state({ rigs: [rig({ nodes: [] })] }) });
    expect(panel()).toHaveTextContent('Ledge n’a pas pu lire les sièges de l’équipe : ils ne sont pas comparés.');
    expect(panel()).not.toHaveTextContent(/écart|absent/);
    await x.again({ state: state({ rigs: [rig({ nodes: SEATS.slice(0, 3) })] }) });
    expect(panel()).toHaveTextContent('Ledge n’a pas pu lire tous les sièges de l’équipe : ceux qui manquent ne sont pas comparés.');
    expect(panel()).toHaveTextContent('1 écart avec ce qui tourne. Dev back a un autre modèle.');
  });
  it('what was chosen at launch is said, not told as a gap', async () => {
    const x = await opened({ state: state({ rigs: [rig({ chosen: ['model', 'seats'] })] }) });
    expect(panel()).toHaveTextContent('Choisi au lancement, non comparé pour toute l’équipe : les modèles, le nombre de sièges.');
    expect(panel()).not.toHaveTextContent('a un autre modèle');
    await x.again({ state: state() });
    expect(panel()).not.toHaveTextContent('Choisi au lancement');
  });
  it('one seat’s access that could not be read is said, the others compared', async () => {
    const x = mount();
    await x.f.list({ list: list() });
    await x.f.detail({ detail: TEAM });
    await x.f.perms({ rig: 'ledge-dev', seats: [{ ...PERMS[0]!, policySource: undefined, policy: undefined, error: 'failed' }, ...PERMS.slice(1)] });
    expect(panel()).toHaveTextContent('2 écarts avec ce qui tourne.');
    expect(panel()).toHaveTextContent('Ledge n’a pas pu lire les accès de certains sièges : ils ne sont pas comparés.');
  });
  it('an access that could not be read is said, not taken for the same', async () => {
    const x = mount();
    await x.f.list({ list: list() });
    await x.f.detail({ detail: TEAM });
    await x.f.perms({ rig: 'ledge-dev', seats: [], error: 'failed' });
    expect(panel()).toHaveTextContent('1 écart avec ce qui tourne. Dev back a un autre modèle.');
    expect(panel()).toHaveTextContent('Ledge n’a pas pu lire les accès de l’équipe : ils ne sont pas comparés.');
  });
  it('an agent of OpenRig’s own specs says so, another one its path', async () => {
    const own = spec(20, 'qa', 'agent', { path: '/n/lib/node_modules/@openrig/cli/daemon/specs/agents/qa/agent.yaml' });
    const x = mount();
    await x.f.list({ list: list({ specs: [REPO, own, spec(21, 'mine', 'agent', { path: '/home/me/.openrig/specs/agents/mine/agent.yaml' })] }) });
    await pick('qa');
    expect(screen.getByText('agent livré avec OpenRig')).toBeInTheDocument();
    await pick('mine');
    expect(screen.getByText('agent · ~/.openrig/specs/agents/mine/agent.yaml')).toBeInTheDocument();
  });
  it('livree: read-only, nothing compared, « par défaut » where the spec says nothing', async () => {
    const x = await opened();
    await pick('code-review');
    await x.f.detail({ detail: { entry: REVIEW, yaml: 'name: code-review', folders: [], pods: [{ id: 'relecture', members: [{ id: 'peer', runtime: 'codex', agent: 'peer' }] }] } });
    expect(screen.getByText('livrée avec OpenRig · lecture seule')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'peer' })).toHaveTextContent('Modèlepar défautAccèspar défaut');
    expect(panel()).not.toHaveTextContent('écart');
  });
  it('arrete: the repositories’ specs stay, whether the team runs is not known', async () => {
    const x = mount({ state: STOPPED });
    await x.f.list({ list: list({ specs: [REPO], library: 'stopped' }) });
    await x.f.detail({ detail: TEAM });
    expect(names()).toHaveTextContent('Les autres specs viennent de la bibliothèque d’OpenRig, illisible tant qu’il est arrêté.');
    expect(panel()).toHaveTextContent('OpenRig est arrêté : on ne sait pas si ce rig tourne, et rien ne peut être lancé.');
    expect(panel()).not.toHaveTextContent('écart');
    await press('Démarrer OpenRig');
    expect(x.doing).toHaveBeenCalledWith(expect.objectContaining({ kind: 'daemon.start' }));
    await x.again({ state: state() });
    expect(x.f.all('openrig.specList')).toHaveLength(2);
  });
});

describe('yaml and illisible', () => {
  it('yaml: the file’s text', async () => {
    await opened();
    await tab('YAML');
    expect(panel().querySelector('pre')!.textContent).toBe(TEAM.yaml);
  });
  it('illisible: the line, its surroundings, no tabs; read again when the file is mended', async () => {
    const x = await opened();
    await pick('story-qa');
    const yaml = Array.from({ length: 44 }, (_, i) => `l${i + 1}`).join('\n');
    const checks = x.f.all('openrig.specValidate').length;
    await x.f.detail({ detail: { entry: QA, yaml, pods: [], folders: [] } });
    const region = screen.getByRole('region', { name: 'story-qa' });
    expect(region).toHaveTextContent('~/.openrig/specs/story-qa');
    expect(region).toHaveTextContent('Ledge ne peut pas lire cette spec. Ligne 42 : une valeur attendue après « members: ».');
    expect(region.querySelector('pre')!.textContent).toBe('40    l40\n41    l41\n42    l42\n43    l43');
    expect(region).toHaveTextContent('Elle se relit dès que le fichier change.');
    expect(screen.queryByRole('tab')).toBeNull();
    expect(x.f.all('openrig.specValidate')).toHaveLength(checks);
    const lists = x.f.all('openrig.specList').length;
    const { unreadable: _, ...mended } = QA;
    await wait(SPEC_POLL_MS);
    await x.f.detail({ detail: { ...TEAM, entry: { ...mended, mtime: 3000 } } });
    expect(screen.getAllByRole('tab')).toHaveLength(3);
    expect(x.f.all('openrig.specList')).toHaveLength(lists + 1);
  });
  it('a read that failed is « Lecture impossible », never a file that is gone', async () => {
    const x = mount();
    await x.f.list({ list: list() });
    await x.f.detail({ error: 'failed' });
    const region = screen.getByRole('region', { name: 'ledge-dev' });
    expect(region).toHaveTextContent('Lecture impossible. Ledge réessaie tant que cette spec est affichée.');
    await wait(SPEC_POLL_MS);
    await x.f.detail({ detail: TEAM });
    await wait(SPEC_POLL_MS);
    await x.f.detail({ error: 'failed' });
    expect(region).toHaveTextContent('Lecture impossible. Ce qui suit date de la dernière lecture.');
    expect(region).toHaveTextContent('Pilotage');
    expect(region).not.toHaveTextContent('n’est plus');
    expect(x.f.all('openrig.specList')).toHaveLength(1);
  });
  it('a file that is gone leaves the list, and the next spec opens', async () => {
    const x = await opened();
    await wait(SPEC_POLL_MS);
    await x.f.detail({ error: 'unknown_spec' });
    expect(screen.getByRole('region', { name: 'ledge-dev' })).toHaveTextContent('Cette spec n’est plus dans la liste.');
    await x.f.list({ list: list({ specs: ALL.slice(2) }) });
    expect(within(names()).getByRole('button', { name: /^bugfix/ })).toHaveAttribute('aria-current', 'true');
  });
});

describe('verifier', () => {
  it('opening a spec validates it once; the check itself runs only on a click', async () => {
    const x = await opened();
    await wait(SPEC_POLL_MS);
    await x.f.detail({ detail: TEAM });
    expect(x.f.all('openrig.specValidate').map(v => v.id)).toEqual([REPO.id]);
    await tab('Vérifier');
    expect(panel()).toHaveTextContent('Pas encore vérifiée.');
    expect(lines()).toEqual(['✓réussi : Spec valide']);
    expect(panel()).not.toHaveTextContent('Prête à lancer');
    expect(x.f.all('openrig.launch')).toEqual([]);
    expect(panel()).toHaveTextContent('Sièges4Groupes3Dossier~/ledgeÀ savoirce rig tourne déjà');
  });
  it('ready: dated, with the stages OpenRig reported', async () => {
    const x = await opened();
    await tab('Vérifier');
    await press('Vérifier');
    expect(x.f.all('openrig.launch')[0]!.launch).toEqual({ spec: 'ledge-dev', name: 'ledge-dev', cwd: '/home/me/ledge', plan: true, specId: REPO.id, mtime: 1000 });
    expect(panel()).toHaveTextContent('Vérification en cours…');
    await x.f.planned({ ...READY, check: { status: 'planned', errors: [], warnings: ['dev.back: permission_policy absent; launch_posture=floor', 'cmux is not available'] } });
    expect(panel()).toHaveTextContent('Prête à lancer. Vérifiée à 14:32.');
    expect(lines()).toEqual(['✓réussi : Spec valide', '✓réussi : Spec lue par OpenRig', '✓réussi : Contrôles avant lancement', '○à savoir : 1 siège sans politique de permissions : la posture par défaut s’applique.', '○à savoir : cmux is not available']);
    expect(screen.getByRole('button', { name: 'Revérifier' })).toBeEnabled();
  });
  it('two specs of one name: each is read, compared and checked by its own file', async () => {
    const twin = spec(9, 'ledge-dev', 'user');
    const x = mount();
    await x.f.list({ list: list({ specs: [REPO, twin] }) });
    expect(within(names()).getAllByRole('button').map(b => b.textContent)).toEqual(['ledge-dev, en marcheLedge', 'ledge-devrig']);
    fireEvent.click(within(names()).getAllByRole('button')[1]!);
    await settle();
    expect(x.f.all('openrig.specDetail').at(-1)!.id).toBe(twin.id);
    await x.f.detail({ detail: { ...TEAM, entry: twin, folders: [] } });
    expect(panel()).toHaveTextContent('elle vient d’un autre fichier : ~/ledge/openrig/rig.yaml');
    await tab('Vérifier');
    await press('Vérifier');
    expect(x.f.all('openrig.launch')[0]!.launch).toMatchObject({ specId: twin.id, cwd: '~' });
  });
  it('refuse: the errors first', async () => {
    const x = await opened();
    await tab('Vérifier');
    await press('Vérifier');
    await x.f.planned({ ok: false, error: '{"status":…', output: JSON.stringify({ status: 'failed', stages: [{ stage: 'resolve_spec', status: 'ok' }, { stage: 'preflight', status: 'blocked' }], errors: ['review.codex: not signed in', 'dev.back: no such file'], warnings: [] }) });
    expect(panel()).toHaveTextContent('OpenRig refuse cette spec. 2 erreurs.');
    expect(lines()).toEqual(['✕échoué : review.codex: not signed in', '✕échoué : dev.back: no such file', '✓réussi : Spec valide', '✓réussi : Spec lue par OpenRig']);
    expect(panel()).not.toHaveTextContent('Prête');
  });
  it('refused without a word: the stage that failed', async () => {
    const x = await opened();
    await tab('Vérifier');
    await press('Vérifier');
    await x.f.planned({ ok: false, output: JSON.stringify({ status: 'failed', stages: [{ stage: 'preflight', status: 'blocked' }], errors: [], warnings: [] }) });
    expect(panel()).toHaveTextContent('OpenRig refuse cette spec.');
    expect(lines()).toEqual(['✕échoué : Contrôles avant lancement', '✓réussi : Spec valide']);
  });
  it('a check that gave no verdict is neither ready nor refused', async () => {
    const x = await opened();
    await tab('Vérifier');
    await press('Vérifier');
    await x.f.planned({ ok: false, error: 'busy' });
    expect(panel()).toHaveTextContent('La vérification n’a pas abouti. Une autre action OpenRig est en cours sur cette machine.');
    expect(panel()).not.toHaveTextContent(/Prête|refuse/);
  });
  it('the file changes while on show: validated again, and the check reads « à revérifier »', async () => {
    const x = await opened();
    await tab('Vérifier');
    await press('Vérifier');
    await x.f.planned(READY);
    await wait(SPEC_POLL_MS);
    await x.f.detail({ detail: { ...TEAM, entry: { ...REPO, mtime: 5000 } } });
    expect(x.f.all('openrig.specValidate')).toHaveLength(2);
    expect(panel()).toHaveTextContent('À revérifier. Le fichier a changé depuis la vérification faite à 14:32.');
    expect(panel()).not.toHaveTextContent('Spec valide');
    await x.f.validated({ check: { ...VALID, ok: false, errors: ['pods: required'] } });
    expect(panel()).toHaveTextContent('OpenRig refuse cette spec. 1 erreur.');
    expect(lines()).toEqual(['✕échoué : pods: required']);
  });
  it('a validation without a verdict is said, says nothing of the spec, and is asked again when the machine is back', async () => {
    const x = mount();
    await x.f.list({ list: list() });
    await x.f.detail({ detail: TEAM });
    await x.f.validated({ error: 'timeout' });
    await tab('Vérifier');
    expect(panel()).toHaveTextContent('Pas encore vérifiée.');
    expect(panel()).toHaveTextContent('OpenRig n’a pas pu valider le fichier : OpenRig n’a pas répondu à temps.');
    expect(panel()).not.toHaveTextContent(/Spec valide|refuse/);
    await wait(SPEC_POLL_MS);
    await x.f.detail({ detail: TEAM });
    expect(x.f.all('openrig.specValidate')).toHaveLength(1);
    x.f.set('unreachable'); await settle();
    x.f.set('open'); await settle();
    await x.f.list({ list: list() });
    expect(x.f.all('openrig.specValidate')).toHaveLength(2);
    await x.f.validated({ check: VALID });
    expect(panel()).toHaveTextContent('Spec valide');
    expect(panel()).not.toHaveTextContent('n’a pas pu valider');
  });
  it('a check whose connection drops, or that nobody waits for any more, leaves nothing behind', async () => {
    const x = await opened();
    await tab('Vérifier');
    const quiet = x.f.listeners.size;
    await press('Vérifier');
    expect(x.f.listeners.size).toBe(quiet + 1);
    x.f.set('unreachable'); await settle();
    x.f.set('open'); await settle();
    await x.f.list({ list: list() });
    await x.f.detail({ detail: TEAM });
    expect(panel()).toHaveTextContent('La vérification n’a pas abouti.');
    const now = x.f.listeners.size;
    await press('Revérifier');
    expect(x.f.listeners.size).toBe(now + 1);
    x.r.unmount();
    await wait(40_000); // less than a check's own limit
    expect(x.f.listeners.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
  it('a namesake from another file runs: « ce rig tourne déjà » all the same', async () => {
    await opened({ state: state({ rigs: [rig({ specPath: '/elsewhere/rig.yaml' })] }) });
    await tab('Vérifier');
    expect(panel()).toHaveTextContent('À savoirce rig tourne déjà');
  });
  it('the slots are given the verdict: ready, refused, or unknown once the file has changed', async () => {
    const x = await opened({ slots: { head: (_e, _d, checked) => <i data-testid="head">{checked}</i>, align: (_d, _g, checked) => <i data-testid="align">{checked}</i> } });
    const said = () => screen.getByTestId('head').textContent;
    expect(said()).toBe('unknown');
    expect(screen.getByTestId('align')).toHaveTextContent('unknown');
    await tab('Vérifier');
    await press('Vérifier');
    await x.f.planned(READY);
    expect(said()).toBe('ready');
    await wait(SPEC_POLL_MS);
    await x.f.detail({ detail: { ...TEAM, entry: { ...REPO, mtime: 5000 } } });
    expect(said()).toBe('unknown');
    await x.f.validated({ check: { ...VALID, ok: false, errors: ['x'] } });
    expect(said()).toBe('refused');
  });
  it('members in several folders: a launch puts them in one', async () => {
    await opened({}, { ...TEAM, folders: ['/home/me/ledge', '/home/me/site'] });
    await tab('Vérifier');
    expect(panel()).toHaveTextContent('Dossier~/ledgeÀ savoirce rig tourne déjà ; ses membres ont 2 dossiers différents : un lancement depuis Ledge les met tous dans celui-ci');
  });
  it('OpenRig stopped: the check waits for it', async () => {
    const x = mount({ state: STOPPED });
    await x.f.list({ list: list({ specs: [REPO], library: 'stopped' }) });
    await x.f.detail({ detail: TEAM });
    await tab('Vérifier');
    expect(panel()).toHaveTextContent('OpenRig doit tourner pour la vérifier.');
    expect(within(panel()).getByRole('button', { name: 'Vérifier' })).toBeDisabled();
  });
});

describe('what is asked, and whose answer counts', () => {
  it('reads the spec on show every 2 s, and nothing while hidden or closed', async () => {
    const x = await opened();
    const asked = () => x.f.all('openrig.specDetail').length;
    await wait(SPEC_POLL_MS);
    expect(asked()).toBe(2);
    await wait(SPEC_POLL_MS * 2);
    expect(asked()).toBe(2); // one ask at a time
    await x.again({ visible: false });
    await x.f.detail({ detail: TEAM });
    await wait(SPEC_POLL_MS * 5);
    expect(asked()).toBe(2);
    await x.again({ visible: true });
    expect(asked()).toBe(3);
    x.r.unmount();
    await wait(60_000); // an ask still out ends with its own limit
    expect(asked()).toBe(3);
    expect(x.f.listeners.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
  it('a machine switched during a check: its answers never land on the other one', async () => {
    const x = await opened();
    await tab('Vérifier');
    await press('Vérifier');
    const plan = x.f.all('openrig.launch', 'local')[0]!;
    await x.again({ machine: 'pc', state: state({ rigs: [] }) });
    await x.f.list({ list: list() }, 'pc');
    await x.f.detail({ detail: TEAM }, 'pc');
    await tab('Vérifier');
    await x.f.planned(READY, 'local', plan);
    expect(panel()).toHaveTextContent('Pas encore vérifiée.');
    expect(panel()).not.toHaveTextContent('Prête');
    expect(screen.getByRole('button', { name: 'Vérifier' })).toBeEnabled();
  });
  it('another spec opened during a read or a validation: the former one’s answers are dropped', async () => {
    const x = mount();
    await x.f.list({ list: list() });
    await x.f.detail({ detail: TEAM });
    const check = x.f.all('openrig.specValidate').at(-1)!;
    await wait(SPEC_POLL_MS);
    const read = x.f.all('openrig.specDetail').at(-1)!;
    await pick('code-review');
    await x.f.detail({ detail: TEAM }, 'local', read);
    expect(screen.queryByText('Pilotage')).toBeNull();
    await x.f.validated({ check: { ...VALID, ok: false, errors: ['old'] } }, 'local', check);
    await x.f.detail({ detail: { ...TEAM, entry: REVIEW } });
    await tab('Vérifier');
    expect(panel()).not.toHaveTextContent('refuse');
  });
});

describe('something was changed from here (`show`)', () => {
  const COPY = spec(9, 'copie', 'user');
  it('reads the list, the spec and the accesses again, and opens the new spec once it is listed', async () => {
    const x = await opened();
    const n = (t: string) => x.f.all(t).length, before = ['openrig.specList', 'openrig.specDetail', 'openrig.permissions'].map(n);
    await x.again({ show: { id: COPY.id, n: 1 } });
    expect(['openrig.specList', 'openrig.specDetail', 'openrig.permissions'].map(n)).toEqual(before.map(b => b + 1));
    // Until then, what was on show stays.
    expect(within(names()).getByRole('button', { name: /^ledge-dev/ })).toHaveAttribute('aria-current', 'true');
    await x.f.list({ list: list({ specs: [...ALL, COPY] }) });
    expect(within(names()).getByRole('button', { name: /^copie/ })).toHaveAttribute('aria-current', 'true');
    // Once only: another spec can be picked after it.
    await pick('bugfix');
    await x.f.list({ list: list({ specs: [...ALL, COPY] }) });
    expect(within(names()).getByRole('button', { name: /^bugfix/ })).toHaveAttribute('aria-current', 'true');
  });
  it('without a spec, the one on show stays; a change from before the screen opened asks nothing more', async () => {
    const x = await opened({ show: { n: 3 } });
    expect(x.f.all('openrig.specList')).toHaveLength(1);
    await x.again({ show: { n: 4 } });
    expect(x.f.all('openrig.specList')).toHaveLength(2);
    expect(within(names()).getByRole('button', { name: /^ledge-dev/ })).toHaveAttribute('aria-current', 'true');
  });
  it('another spec picked before the new one is listed stays on show', async () => {
    const x = await opened();
    await x.again({ show: { id: COPY.id, n: 1 } });
    await pick('bugfix');
    await x.f.list({ list: list({ specs: [...ALL, COPY] }) });
    expect(within(names()).getByRole('button', { name: /^bugfix/ })).toHaveAttribute('aria-current', 'true');
  });
});
