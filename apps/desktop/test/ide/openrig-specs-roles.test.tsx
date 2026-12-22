import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { DaemonClient, MachineState } from '@ledge/fleet';
import { useOpenRigRoles, type OpenRigView } from '@ledge/fleet/openrig';
import type { ClientMessage, OpenRigState, RoleDetail, RoleSummary, ServerMessage, SpecDetail, SpecEntry } from '@ledge/protocol';
import { fakeSession } from '@ledge/fleet/test/mockDaemon';
import { LangProvider } from '../../src/i18n/lang';
import { DAEMON_PREFS_DEFAULT } from '../../src/ide/openrig/prefs';
import { SpecsView, type SpecSlots } from '../../src/ide/openrig/specs/SpecsView';
import { forgetRoleFiles } from '../../src/openrig/roles/bits';
import { forgetRoleDrafts } from '../../src/openrig/roles/RoleDetailView';
import { TabPlaceContext } from '../../src/workspace/tabPlace';
import { DEVELOPER, FILES, ROLES } from '../openrig-roles-fixture';

// OpenRig › Spécifications › « Rôles » and the group « Agents » (#164): all the former Roles page held, in French.

afterEach(() => { cleanup(); forgetRoleFiles(); forgetRoleDrafts(); });

const AT = '/home/u/.openrig/specs/openrig';
const entry = (id: string, name: string, group: SpecEntry['group'], path: string): SpecEntry => ({ id, name, group, path, mtime: 1 });
const TEAM = entry('t', 'ledge-dev', 'user', `${AT}/rig.yaml`);
const agents = (roles: readonly RoleSummary[]) => roles.map(r => entry(`a-${r.id}`, r.name, 'agent', r.path));
const m = (id: string, ref: string) => ({ id, runtime: 'claude-code', agent: id, ref });
const DETAIL: SpecDetail = { entry: TEAM, yaml: 'name: ledge-dev', folders: [], pods: [
  { id: 'pilot', members: [m('lead', 'local:agents/ledge-lead')] },
  { id: 'dev', members: [m('front', 'local:agents/ledge-developer'), m('back', 'local:agents/ledge-developer'), m('ghost', 'local:agents/ghost')] }] };
const SEAT = { logicalId: 'dev.front', session: 'dev-front@ledge-dev', runtime: 'claude-code', model: null, sessionStatus: 'running', lifecycleState: 'running', activity: 'idle', stopped: false, work: 0 };
const STATE = { installed: true, daemon: { state: 'running' }, kernel: { state: 'absent' }, at: '', rigs: [{ id: 'r', name: 'ledge-dev', status: 'running', lifecycleState: 'running', seats: 1, running: 1, attention: 0, uptime: null, snapshot: null, nodes: [SEAT], specPath: TEAM.path }] } as unknown as OpenRigState;
const LEAD: RoleDetail = { ...DEVELOPER, summary: ROLES[1]!, seats: [], role: null, profiles: [] };

interface Opts { roles?: RoleSummary[]; listed?: SpecEntry[]; details?: Record<string, RoleDetail>; error?: string; specError?: string; link?: { role: string; seat?: string }; slots?: SpecSlots; state?: OpenRigState }
function mount(o: Opts = {}) {
  const listeners = new Set<(m: ServerMessage) => void>(), sent: ClientMessage[] = [], now = { roles: o.roles ?? ROLES, error: o.error }, roles = now.roles;
  const emit = (x: object) => queueMicrotask(() => act(() => [...listeners].forEach(f => f(x as ServerMessage))));
  const client = {
    status: () => 'open', onStatus: () => () => {}, onMessage: (f: (x: ServerMessage) => void) => { listeners.add(f); return () => { listeners.delete(f); }; },
    send: (x: ClientMessage) => {
      sent.push(x);
      const at = { requestId: (x as { requestId: string }).requestId, machineId: 'local' };
      if (x.type === 'openrig.specList') emit({ ...at, type: 'openrig.specListed', ...(o.specError ? { error: o.specError } : { list: { specs: o.listed ?? [TEAM, ...agents(roles)], library: 'ok', searchRepos: true } }) });
      if (x.type === 'openrig.specDetail') emit({ ...at, type: 'openrig.specDetailed', detail: x.id === 't' ? DETAIL : { entry: agents(roles).find(a => a.id === x.id)!, yaml: 'name: agent-file', pods: [], folders: [] } });
      if (x.type === 'openrig.roles') emit({ ...at, type: 'openrig.roleList', roles: now.error ? [] : now.roles, ...(now.error ? { error: now.error } : {}) });
      if (x.type === 'openrig.role') { const role = (o.details ?? { u1: DEVELOPER, u2: LEAD })[x.roleId]; emit({ ...at, type: 'openrig.roleDetail', roleId: x.roleId, ...(role ? { role } : { error: 'role_not_found' }) }); }
      if (x.type === 'openrig.roleFile') emit({ ...at, type: 'openrig.roleFileContent', roleId: x.roleId, path: x.path, ...(FILES[x.path] !== undefined ? { content: FILES[x.path] } : { error: 'missing' }) });
      if (x.type === 'openrig.role.write') emit({ ...at, type: 'openrig.role.written', ok: true });
    }
  } as unknown as DaemonClient;
  const onLinked = vi.fn();
  const view = { state: o.state ?? STATE, pending: null, last: null, act: vi.fn(), refresh: vi.fn() } as unknown as OpenRigView;
  const sessions = [fakeSession('s', { name: 'Dev front', machineId: 'local', rig: { seat: SEAT.session, name: 'ledge-dev' } })];
  function Page({ visible, link }: { visible: boolean; link?: Opts['link'] }) {
    const read = useOpenRigRoles(client, 'local');
    return <TabPlaceContext.Provider value={{ key: 'k', group: 'g', visible, active: true }}><SpecsView client={client} machines={[{ id: 'local', label: 'Laptop', ready: true }] as unknown as MachineState[]} machine="local" view={view} prefs={DAEMON_PREFS_DEFAULT} sessions={sessions} roles={read} {...(link ? { link } : {})} onLinked={onLinked} {...(o.slots ? { slots: o.slots } : {})} /></TabPlaceContext.Provider>;
  }
  const page = (p: { visible?: boolean; link?: Opts['link'] } = {}) => <LangProvider lang="fr"><Page visible={p.visible ?? true} {...(p.link ? { link: p.link } : {})} /></LangProvider>;
  const r = render(page(o.link ? { link: o.link } : {}));
  return { sent, now, onLinked, unmount: r.unmount, again: async (p: { visible?: boolean; link?: Opts['link'] }) => { await act(async () => r.rerender(page(p))); }, asked: (type: string) => sent.filter(x => x.type === type).length };
}
const names = () => screen.findByRole('navigation', { name: 'Specs' });
const pick = async (name: string) => userEvent.click(within(await names()).getByRole('button', { name: new RegExp(`^${name}`) }));
const toRoles = async () => userEvent.click(await screen.findByRole('tab', { name: 'Rôles' }));
const list = () => screen.findByRole('navigation', { name: 'Rôles de la spec' });
const press = async (name: string) => userEvent.click(await screen.findByRole('button', { name }));

const MD = '/home/u/.ledge/rigs/ledge/agents/coordinator/guidance/role.md';
const COORD: RoleSummary = { ...ROLES[1]!, id: 'c1', path: '/home/u/.ledge/rigs/ledge/agents/coordinator/agent.yaml', name: 'ledge-coordinator' };
/** The coordinator's role.md, open and changed. */
async function editing() {
  FILES[MD] = '# Ledge';
  const x = mount({ roles: [COORD, ROLES[0]!], details: { u1: DEVELOPER, c1: { ...DEVELOPER, summary: COORD, seats: [], role: { ...DEVELOPER.role!, absolutePath: MD } } } });
  await pick('ledge-coordinator');
  await press('Ouvrir la page du rôle');
  await press('Modifier');
  await userEvent.type(await screen.findByRole('textbox'), ' !');
  return x;
}

describe('« Rôles »', () => {
  it('lists only the roles of the spec, each under its member’s name, with what it does', async () => {
    mount(); await toRoles();
    expect(within(await list()).getAllByRole('button').map(b => b.textContent)).toEqual(['lead', 'Dev front, en marche', 'back', 'ghost']);
    await userEvent.click(within(await list()).getByRole('button', { name: /^Dev front/ }));
    const card = await screen.findByRole('region', { name: /^Dev front/ });
    expect(card).toHaveTextContent('agents/ledge-developer');
    expect(card).toHaveTextContent('Dev de ledge-dev — implémente dans un worktree');
    expect(card).toHaveTextContent('Ce qu’il fait');
    expect(await within(card).findByRole('heading', { name: 'Rôle : développeur de ledge-dev' })).toBeInTheDocument();
  });
  it('Contexte, Compétences and Paramètres open the role’s page there, seen from its seat; « Retour » comes back', async () => {
    mount(); await toRoles();
    await userEvent.click(within(await list()).getByRole('button', { name: /^Dev front/ }));
    await press('Contexte');
    expect(await screen.findByRole('tab', { name: /Contexte de démarrage/, selected: true })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /dev\.front/, pressed: true })).toBeInTheDocument();
    await press('selon la spec');
    expect(screen.getByRole('button', { name: 'selon la spec', pressed: true })).toBeInTheDocument();
    await press('Retour');
    for (const name of ['Compétences', 'Paramètres']) {
      await screen.findByRole('region', { name: /^Dev front/ });
      await press(name);
      expect(await screen.findByRole('tab', { name: /Paramètres/, selected: true })).toBeInTheDocument();
      await press('Retour');
    }
  });
  it('a role OpenRig does not have says so', async () => {
    mount(); await toRoles();
    await userEvent.click(within(await list()).getByRole('button', { name: 'ghost' }));
    expect(screen.getByRole('region', { name: 'ghost' })).toHaveTextContent('Ce rôle n’est pas dans la bibliothèque d’OpenRig : Ledge ne peut pas le montrer.');
  });
  it('OpenRig stopped: the roles are not known, and that is said', async () => {
    mount({ error: 'daemon_stopped', state: { ...STATE, daemon: { state: 'stopped' }, rigs: [] } as unknown as OpenRigState }); await toRoles();
    expect(await screen.findByText('Les rôles viennent de la bibliothèque d’OpenRig, illisible tant qu’il est arrêté.')).toBeInTheDocument();
  });
  it('the coordinator’s role is still edited and saved', async () => {
    const x = await editing();
    await press('Enregistrer');
    expect(x.sent.find(q => q.type === 'openrig.role.write')).toMatchObject({ text: '# Ledge !' });
  });
});

describe('« Agents »', () => {
  it('an agent’s role, its files, and the teams that use it', async () => {
    mount(); await pick('ledge-developer');
    const role = await screen.findByRole('region', { name: 'Rôle' });
    expect(role).toHaveTextContent('Dev de ledge-dev — implémente dans un worktree');
    expect((await within(role).findByText(/guidance\/role\.md/)).tagName).toBe('PRE');
    const where = screen.getByRole('region', { name: 'Où il sert' });
    expect(within(where).getAllByRole('button').map(b => b.textContent)).toEqual(['ledge-devdev.front, dev.back']);
    await userEvent.click(within(where).getByRole('button'));
    expect(await screen.findByRole('tab', { name: 'Composition', selected: true })).toBeInTheDocument();
  });
  it('« Ouvrir la page du rôle » shows it whole; nobody uses another', async () => {
    mount(); await pick('ledge-developer');
    await press('Ouvrir la page du rôle');
    expect((await screen.findAllByRole('tab')).map(t => t.textContent!.replace(/\d+$/, ''))).toEqual(['Rôle', 'Paramètres', 'Contexte de démarrage', 'YAML source']);
    await pick('pm');
    expect(await screen.findByRole('region', { name: 'Où il sert' })).toHaveTextContent('Aucune équipe connue ne l’utilise.');
  });
  it('every role the former page listed opens here, also one the list of specs lacks', async () => {
    mount({ listed: [TEAM, ...agents(ROLES.slice(0, 2))] });
    await screen.findByRole('tab', { name: 'Composition' });
    for (const r of ROLES) {
      await pick(r.name);
      const card = await screen.findByRole('region', { name: 'Rôle' });
      if (r.description) expect(card).toHaveTextContent(r.description);
      expect(within(card).getByRole('button', { name: 'Ouvrir la page du rôle' })).toBeInTheDocument();
    }
  });
  it('without its role, the file itself', async () => {
    mount({ error: 'failed', listed: [TEAM, ...agents(ROLES)] }); await pick('ledge-lead');
    expect(await screen.findByText('name: agent-file')).toBeInTheDocument();
  });
  it('the header’s slot is given the role, to duplicate it', async () => {
    mount({ slots: { head: (_e, _d, _c, role) => <i data-testid="role">{role?.id ?? 'none'}</i> } });
    expect(await screen.findByTestId('role')).toHaveTextContent('none');
    await pick('ledge-developer');
    expect(await screen.findByTestId('role')).toHaveTextContent('u1');
  });
});

describe('links and older machines', () => {
  it('a link to a role, seen from a seat, opens its page', async () => {
    mount({ link: { role: 'u1', seat: 'ledge-dev/dev.back' } });
    expect(await screen.findByRole('button', { name: /dev\.back/, pressed: true })).toBeInTheDocument();
    await pick('ledge-dev(?!eloper)');
    expect(await screen.findByRole('tab', { name: 'Composition' })).toBeInTheDocument();
  });
  it('an older Ledge keeps the roles, under its notice', async () => {
    mount({ specError: 'outdated' });
    expect(await screen.findByText('Le Ledge de Laptop est trop ancien')).toBeInTheDocument();
    const box = await screen.findByRole('listbox', { name: 'Rôles de la machine' });
    await userEvent.click(within(box).getByRole('option', { name: /ledge-lead/ }));
    expect(within(box).getByRole('option', { name: /ledge-lead/ })).toHaveAttribute('aria-selected', 'true');
  });
});

describe('reading again', () => {
  it('back on show, or « Réessayer », reads the roles, the open one and its files again', async () => {
    const x = mount(); await pick('ledge-developer');
    await press('Ouvrir la page du rôle');
    await screen.findByRole('heading', { name: 'Rôle : développeur de ledge-dev' });
    const before = ['openrig.roles', 'openrig.role', 'openrig.roleFile'].map(x.asked);
    await x.again({ visible: false });
    expect(['openrig.roles', 'openrig.role', 'openrig.roleFile'].map(x.asked)).toEqual(before);
    await x.again({ visible: true });
    await vi.waitFor(() => expect(['openrig.roles', 'openrig.role', 'openrig.roleFile'].map(x.asked).every((n, i) => n > before[i]!)).toBe(true));
  });
  it('a list of specs that failed at once: the roles all the same, and « Réessayer » reads both', async () => {
    const x = mount({ specError: 'failed' });
    expect(await screen.findByText('Ledge n’a pas pu lire les specs de Laptop.')).toBeInTheDocument();
    expect(await screen.findByRole('listbox', { name: 'Rôles de la machine' })).toBeInTheDocument();
    const before = x.asked('openrig.roles');
    await press('Réessayer');
    expect(x.asked('openrig.roles')).toBe(before + 1);
  });
});

describe('an unsaved role.md', () => {
  const box = () => screen.queryByRole('textbox');
  it('its page stays when the role stops matching, or the roles cannot be read', async () => {
    const x = await editing();
    x.now.roles = [ROLES[0]!];
    await x.again({ visible: false }); await x.again({ visible: true });
    await vi.waitFor(() => expect(x.asked('openrig.roles')).toBeGreaterThan(1));
    expect(box()).toHaveValue('# Ledge !');
    x.now.error = 'daemon_stopped';
    await x.again({ visible: false }); await x.again({ visible: true });
    await vi.waitFor(() => expect(x.asked('openrig.roles')).toBeGreaterThan(2));
    expect(box()).toHaveValue('# Ledge !');
  });
  it('« Retour » and another spec ask first: stay, leave it, or save it', async () => {
    const x = await editing();
    await press('Retour');
    const ask = await screen.findByRole('dialog', { name: /Modifications non enregistrées/ });
    await userEvent.click(within(ask).getByRole('button', { name: 'Annuler' }));
    expect(box()).toHaveValue('# Ledge !');
    await pick('ledge-developer');
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Ne pas enregistrer' }));
    expect(await screen.findByRole('region', { name: 'ledge-developer' })).toBeInTheDocument();
    expect(x.asked('openrig.role.write')).toBe(0);
    await pick('ledge-coordinator'); await press('Ouvrir la page du rôle'); await press('Modifier');
    expect(await screen.findByRole('textbox')).toHaveValue('# Ledge');
    await userEvent.type(box()!, ' 2');
    await press('Retour');
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Enregistrer' }));
    expect(await screen.findByRole('region', { name: 'Rôle' })).toBeInTheDocument();
    expect(x.sent.find(q => q.type === 'openrig.role.write')).toMatchObject({ text: '# Ledge 2' });
  });
  it('the file changed while it was open: said, and written over only when asked again', async () => {
    const x = await editing();
    FILES[MD] = '# Autre';
    await press('Enregistrer');
    expect(await screen.findByText('Le fichier a changé depuis tes modifications : enregistrer le remplace.')).toBeInTheDocument();
    expect(x.asked('openrig.role.write')).toBe(0);
    expect(box()).toHaveValue('# Ledge !');
    await press('Enregistrer');
    await vi.waitFor(() => expect(x.sent.find(q => q.type === 'openrig.role.write')).toMatchObject({ text: '# Ledge !' }));
  });
  it('an unchanged text whose file changed is not written over it either', async () => {
    const x = await editing(); await userEvent.type(box()!, '{Backspace}{Backspace}');
    FILES[MD] = '# Autre';
    await press('Enregistrer');
    expect(await screen.findByText(/Le fichier a changé depuis/)).toBeInTheDocument();
    expect(x.asked('openrig.role.write')).toBe(0);
  });
  it('a kept text whose file cannot be read is shown, and not saved until « Actualiser » reads it', async () => {
    const x = await editing(); x.unmount(); forgetRoleFiles();
    const was = FILES[MD]!; delete FILES[MD];
    const y = mount({ roles: [COORD], details: { c1: { ...DEVELOPER, summary: COORD, seats: [], role: { ...DEVELOPER.role!, absolutePath: MD } } } });
    await pick('ledge-coordinator'); await press('Ouvrir la page du rôle');
    expect(await screen.findByRole('textbox')).toHaveValue('# Ledge !');
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeDisabled();
    FILES[MD] = was;
    await y.again({ visible: false }); await y.again({ visible: true });
    await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeEnabled());
    expect(screen.queryByRole('alert')).toBeNull();
    expect(box()).toHaveValue('# Ledge !');
  });
  it('unchanged, nothing is asked', async () => {
    await editing(); await userEvent.type(box()!, '{Backspace}{Backspace}');
    await press('Retour');
    expect(await screen.findByRole('region', { name: 'Rôle' })).toBeInTheDocument();
  });
  it('the whole screen left: the text is there on the way back, with what changed under it', async () => {
    const x = await editing(); x.unmount(); forgetRoleFiles();
    FILES[MD] = '# Autre';
    mount({ roles: [COORD], details: { c1: { ...DEVELOPER, summary: COORD, seats: [], role: { ...DEVELOPER.role!, absolutePath: MD } } } });
    await pick('ledge-coordinator'); await press('Ouvrir la page du rôle');
    expect(await screen.findByRole('textbox')).toHaveValue('# Ledge !');
    expect(await screen.findByText('Le fichier a changé depuis tes modifications : enregistrer le remplace.')).toBeInTheDocument();
  });
});

describe('the same link, and roles of one name', () => {
  it('a link is told once followed, and works again', async () => {
    const link = { role: 'u1' }, x = mount({ link });
    await screen.findByRole('button', { name: 'Retour' });
    expect(x.onLinked).toHaveBeenCalledTimes(1);
    await x.again({}); await pick('pm');
    await x.again({ link });
    expect(await screen.findByRole('button', { name: 'Retour' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'ledge-developer' })).toBeInTheDocument();
  });
  it('two roles of one name through a link: said, and both open; listed once', async () => {
    const two = [{ ...ROLES[0]!, id: 'u1', name: 'qa', path: '/real/a/qa/agent.yaml' }, { ...ROLES[1]!, id: 'u2', name: 'qa', path: '/real/b/qa/agent.yaml' }];
    mount({ roles: two, listed: [TEAM, { ...agents([ROLES[0]!])[0]!, id: 'a-u1', name: 'qa', path: '/link/qa/agent.yaml' }] });
    await pick('qa');
    expect(within(await names()).getAllByRole('button', { name: /^qa/ })).toHaveLength(1);
    expect(await screen.findByText('Plusieurs rôles portent ce nom, et Ledge ne sait pas lequel est dans ce fichier :')).toBeInTheDocument();
    await press('/real/b/qa/agent.yaml');
    expect(await screen.findByRole('region', { name: 'Rôle' })).toHaveTextContent('Lead de ledge-dev');
  });
  it('a long role.md scrolls from the keyboard, with a name', async () => {
    mount(); await toRoles();
    await userEvent.click(within(await list()).getByRole('button', { name: /^Dev front/ }));
    expect(await screen.findByRole('group', { name: 'guidance/role.md' })).toHaveAttribute('tabindex', '0');
  });
});
