import { describe, expect, it } from 'vitest';
import type { OpenRigLaunched, OpenRigState, Rig, RigSeat, RigSeatPermission, RoleSummary, SpecDetail, SpecEntry, SpecGroup } from '@ledge/protocol';
import { cwdOf, excerptOf, agentRoles, gapsOf, groupSpecs, liveOf, planOf, roleFor, rolesLeft, seatsRead, sourceDir, specOfRig, teamOf, wider } from '../../src/ide/openrig/specs/model';
import { fakeSession } from '@ledge/fleet/test/mockDaemon';

// #164: a spec beside the team that runs from it. What is not known is never a gap, and never a success.

type Member = SpecDetail['pods'][number]['members'][number];
const member = (id: string, o: Partial<Member> = {}): Member => ({ id, runtime: 'claude-code', agent: id, ...o });
const entry = (o: Partial<SpecEntry> = {}): SpecEntry => ({ id: '0123456789abcdef', name: 'ledge-dev', group: 'repo', path: '/home/me/ledge/openrig/rig.yaml', project: 'Ledge', mtime: 1, ...o });
const detail = (members: Member[], o: Partial<SpecDetail> = {}): SpecDetail => ({ entry: entry(), yaml: '', pods: [{ id: 'dev', members }], folders: [], ...o });
const seat = (logicalId: string, model: string | null = null): RigSeat => ({ logicalId, session: `${logicalId.replace('.', '-')}@ledge-dev`, runtime: 'claude-code', model, sessionStatus: 'running', lifecycleState: 'running', activity: 'idle', stopped: false, work: 0 });
const rig = (nodes: RigSeat[], o: Partial<Rig> = {}): Rig => ({ id: 'r', name: 'ledge-dev', status: 'running', lifecycleState: 'running', seats: nodes.length, running: nodes.length, attention: 0, uptime: null, snapshot: null, nodes, ...o });
const perm = (logicalId: string, o: Partial<RigSeatPermission>): RigSeatPermission => ({ logicalId, session: `${logicalId.replace('.', '-')}@ledge-dev`, ...o });
const memberPolicy = (logicalId: string, policy: string) => perm(logicalId, { policySource: 'member_policy', policy: `builtin:${policy}` });
const live = (logicalId: string, o: object) => liveOf([fakeSession('s', { rig: { seat: `${logicalId.replace('.', '-')}@ledge-dev`, name: 'ledge-dev' }, ...o })], 'local');

describe('gapsOf: the model', () => {
  const spec = detail([member('back', { model: 'claude-opus-5-5' })]);
  it('two known models that differ are a gap', () => {
    expect(gapsOf(spec, rig([seat('dev.back', 'claude-sonnet-5-5')]), null)).toEqual([{ kind: 'model', member: 'dev.back', seat: 'dev.back', spec: 'claude-opus-5-5', running: 'claude-sonnet-5-5' }]);
  });
  it('a model unknown on either side is none, whatever the session says', () => {
    expect(gapsOf(spec, rig([seat('dev.back', null)]), null, live('dev.back', { model: 'claude-sonnet-5-5' }))).toEqual([]);
    expect(gapsOf(detail([member('back')]), rig([seat('dev.back', 'claude-sonnet-5-5')]), null)).toEqual([]);
  });
  it('one model written two ways is none; an alias may be that version, so it is not known to differ', () => {
    expect(gapsOf(spec, rig([seat('dev.back', 'opus-5-5')]), null)).toEqual([]);
    expect(gapsOf(spec, rig([seat('dev.back', 'opus')]), null)).toEqual([]);
    expect(gapsOf(spec, rig([seat('dev.back', 'default')]), null)).toEqual([]);
    expect(gapsOf(spec, rig([seat('dev.back', 'sonnet')]), null)).toMatchObject([{ kind: 'model', running: 'sonnet' }]);
  });
  it('two harnesses known to differ have no model to compare: neither one’s model can be given to the other', () => {
    const codex = detail([member('back', { runtime: 'codex', model: 'gpt-5.5-codex' })]);
    expect(gapsOf(codex, rig([seat('dev.back', 'claude-sonnet-5-5')]), null)).toEqual([]);
    expect(gapsOf(detail([member('back', { runtime: 'codex', model: 'claude-sonnet-5-5' })]), rig([seat('dev.back', 'claude-sonnet-5-5')]), null, live('dev.back', { model: 'claude-opus-5-5' }))).toEqual([]);
    // A spec that names none is read `unknown`.
    expect(gapsOf(detail([member('back', { runtime: 'unknown', model: 'claude-opus-5-5' })]), rig([seat('dev.back', 'claude-sonnet-5-5')]), null)).toHaveLength(1);
  });
  it('already set, the agent still on the former one: pending', () => {
    expect(gapsOf(spec, rig([seat('dev.back', 'claude-opus-5-5')]), null, live('dev.back', { model: 'claude-sonnet-5-5' })))
      .toEqual([{ kind: 'model', member: 'dev.back', seat: 'dev.back', spec: 'claude-opus-5-5', running: 'claude-sonnet-5-5', pending: true }]);
    expect(gapsOf(detail([member('back', { model: 'claude-opus-5-5[1m]' })]), rig([seat('dev.back', 'claude-opus-5-5[1m]')]), null, live('dev.back', { model: 'claude-opus-5-5' }))).toEqual([]);
  });
});

describe('gapsOf: the access', () => {
  const spec = detail([member('qa', { policy: 'builtin:locked' })]);
  const running = rig([seat('dev.qa')]);
  it('two known policies that differ are a gap, the rig’s own standing for a member without one', () => {
    expect(gapsOf(spec, running, [memberPolicy('dev.qa', 'standard')])).toEqual([{ kind: 'access', member: 'dev.qa', seat: 'dev.qa', spec: 'locked', running: 'standard' }]);
    const byRig = perm('dev.qa', { policySource: 'rig_policy', summary: 'Next launch: --permission-mode auto, from the rig\'s policy builtin:auto.' });
    expect(gapsOf(detail([member('qa')], { policy: 'builtin:auto' }), running, [byRig])).toEqual([]);
    expect(gapsOf(detail([member('qa')], { policy: 'builtin:standard' }), running, [byRig])).toMatchObject([{ spec: 'standard', running: 'auto' }]);
  });
  it('a seat’s own choice and OpenRig’s default are known too', () => {
    expect(gapsOf(spec, running, [perm('dev.qa', { policySource: 'explicit', mode: 'full_bypass' })])).toMatchObject([{ running: 'yolo' }]);
    expect(gapsOf(spec, running, [perm('dev.qa', { policySource: 'team_default', mode: 'floor' })])).toMatchObject([{ running: 'none' }]);
    for (const mode of ['auto', 'acceptEdits', undefined]) expect(gapsOf(spec, running, [perm('dev.qa', { policySource: 'team_default', ...(mode ? { mode } : {}) })])).toEqual([]);
  });
  it('unknown is none: not read, a policy file, no policy in the spec, a source nothing names', () => {
    expect(gapsOf(spec, running, null)).toEqual([]);
    expect(gapsOf(spec, running, [])).toEqual([]);
    expect(gapsOf(spec, running, [perm('dev.qa', { error: 'failed' })])).toEqual([]);
    expect(gapsOf(spec, running, [perm('dev.qa', { policySource: 'rig_policy' })])).toEqual([]);
    expect(gapsOf(spec, running, [perm('dev.qa', { policySource: 'later' })])).toEqual([]);
    expect(gapsOf(detail([member('qa', { policy: './mine.yaml' })]), running, [memberPolicy('dev.qa', 'standard')])).toEqual([]);
    expect(gapsOf(detail([member('qa')]), running, [memberPolicy('dev.qa', 'yolo')])).toEqual([]);
  });
  it('already set, the agent still bypassing every prompt: pending', () => {
    expect(gapsOf(spec, running, [memberPolicy('dev.qa', 'locked')], live('dev.qa', { permissionMode: 'bypassPermissions' }))).toEqual([{ kind: 'access', member: 'dev.qa', seat: 'dev.qa', spec: 'locked', running: 'yolo', pending: true }]);
    expect(gapsOf(spec, running, [memberPolicy('dev.qa', 'locked')], live('dev.qa', { permissionMode: 'default' }))).toEqual([]);
  });
  it('« plus large » only for two levels that compare', () => {
    expect([wider('locked', 'standard'), wider('standard', 'open'), wider('auto', 'yolo'), wider('none', 'yolo')]).toEqual([true, true, true, true]);
    expect([wider('yolo', 'locked'), wider('standard', 'auto'), wider('none', 'standard')]).toEqual([false, false, false]);
  });
});

describe('gapsOf: the seats, by role and count', () => {
  const spec = detail([member('build', { model: 'claude-opus-5-5' }), member('front')]);
  it('build-2 of the role build is one seat too many, not compared further', () => {
    expect(gapsOf(spec, rig([seat('dev.build', 'claude-opus-5-5'), seat('dev.build-2', 'claude-sonnet-5-5'), seat('dev.front')]), null)).toEqual([{ kind: 'extra', seat: 'dev.build-2' }]);
  });
  it('a member no seat runs is missing; one of an unknown role is in excess', () => {
    expect(gapsOf(spec, rig([seat('dev.build'), seat('ops.night')]), null)).toEqual([{ kind: 'missing', member: 'dev.front' }, { kind: 'extra', seat: 'ops.night' }]);
  });
  it('members the spec itself numbers are its own', () => {
    expect(gapsOf(detail([member('build'), member('build-2')]), rig([seat('dev.build'), seat('dev.build-2')]), null)).toEqual([]);
    expect(gapsOf(detail([member('build'), member('build-2')]), rig([seat('dev.build'), seat('dev.build-3')]), null)).toEqual([]);
  });
  it('seats that were not read are not absent: none read, or a part only', () => {
    expect(gapsOf(spec, rig([], { seats: 2, running: 2 }), null)).toEqual([]);
    expect(gapsOf(spec, rig([], { seats: 0, running: 1 }), null)).toEqual([]);
    // `build` was not read: `build-2` does not stand for it, nor is it one too many; a role the spec lacks is.
    const part = rig([seat('dev.build-2', 'claude-sonnet-5-5'), seat('ops.night')], { seats: 4 });
    expect(gapsOf(spec, part, null)).toEqual([{ kind: 'extra', seat: 'ops.night' }]);
    expect([rig([], { seats: 2 }), part, rig([seat('dev.build')])].map(seatsRead)).toEqual(['none', 'part', 'all']);
  });
  it('what the person chose at launch is not compared, the rest is', () => {
    const wants = detail([member('back', { model: 'claude-opus-5-5', policy: 'builtin:locked' }), member('qa')]);
    const runs = [seat('dev.back', 'claude-sonnet-5-5'), seat('ops.night')], access = [memberPolicy('dev.back', 'standard')];
    const kinds = (chosen?: Rig['chosen']) => gapsOf(wants, rig(runs, chosen ? { chosen } : {}), access).map(g => g.kind);
    expect(kinds()).toEqual(['model', 'access', 'missing', 'extra']);
    expect(kinds(['model'])).toEqual(['access', 'missing', 'extra']);
    expect(kinds(['access'])).toEqual(['model', 'missing', 'extra']);
    expect(kinds(['seats'])).toEqual(['model', 'access']);
    expect(kinds(['model', 'access', 'seats'])).toEqual([]);
  });
  it('no team, or one that does not run: none', () => {
    expect(gapsOf(spec, null, null)).toEqual([]);
    expect(gapsOf(spec, rig([seat('dev.build', 'x')], { status: 'stopped', running: 0 }), null)).toEqual([]);
  });
});

describe('teamOf', () => {
  const state = (...rigs: Rig[]) => ({ installed: true, daemon: { state: 'running' }, kernel: { state: 'absent' }, rigs, at: '' }) as OpenRigState;
  it('the team launched from this very file, under any name', () => {
    const r = rig([], { name: 'copy', specPath: entry().path });
    expect(teamOf(entry(), state(rig([], { specPath: '/elsewhere/rig.yaml' }), r))).toEqual({ rig: r, known: true });
  });
  it('a namesake without a known file is compared, its origin unknown', () => {
    const r = rig([]);
    expect(teamOf(entry(), state(r))).toEqual({ rig: r, known: false });
  });
  it('a namesake from another file is not this spec’s', () => {
    const r = rig([], { specPath: '/elsewhere/rig.yaml' });
    expect(teamOf(entry(), state(r))).toEqual({ rig: null, other: r });
    expect(teamOf(entry(), state())).toEqual({ rig: null });
    expect(teamOf(entry(), null)).toBeNull();
    expect(teamOf(entry(), { ...state(r), daemon: { state: 'stopped' } } as OpenRigState)).toBeNull();
  });
  it('a team composed from this spec is its own, under its name or another', () => {
    const composed = { specPath: '/home/me/.ledge/rigs/x/rig.yaml', origin: entry().path };
    for (const name of ['ledge-dev', 'copy']) {
      const r = rig([], { name, ...composed });
      expect(teamOf(entry(), state(r))).toEqual({ rig: r, known: true });
    }
    // Its name's own team first, when two run from this file.
    const named = rig([], composed);
    expect(teamOf(entry(), state(rig([], { name: 'copy', specPath: entry().path }), named))).toEqual({ rig: named, known: true });
    // A namesake composed from another spec.
    const other = rig([], { ...composed, origin: '/elsewhere/rig.yaml' });
    expect(teamOf(entry(), state(other))).toEqual({ rig: null, other });
  });
  it('an agent never is a team', () => expect(teamOf(entry({ group: 'agent' }), state(rig([])))).toEqual({ rig: null }));
});

describe('planOf: what a check said', () => {
  const said = (o: Partial<OpenRigLaunched>): OpenRigLaunched => ({ type: 'openrig.launched', requestId: 'r', ok: true, plan: true, commands: ['rig up /p --plan'], ...o });
  const full = { runId: 'x', status: 'planned', stages: [{ stage: 'resolve_spec', status: 'ok' }, { stage: 'preflight', status: 'ok' }], errors: [], warnings: ['w'] };
  it('ready, with the stages OpenRig reported and no other', () => {
    expect(planOf(said({ check: { status: 'planned', errors: [], warnings: ['w'] }, output: JSON.stringify(full) }))).toEqual({ verdict: 'ready', stages: [{ stage: 'resolve_spec', ok: true }, { stage: 'preflight', ok: true }], errors: [], warnings: ['w'] });
    expect(planOf(said({ check: { status: 'planned', errors: [], warnings: [] }, output: 'cut…}' }))).toMatchObject({ verdict: 'ready', stages: [] });
  });
  it('refused: its errors, read from what it printed when the command failed', () => {
    const output = `${JSON.stringify({ ...full, status: 'failed', errors: ['review.codex: not signed in'], stages: [{ stage: 'preflight', status: 'blocked' }] })}\nwarning: x`;
    expect(planOf(said({ ok: false, error: 'warning: x', output }))).toEqual({ verdict: 'refused', stages: [{ stage: 'preflight', ok: false }], errors: ['review.codex: not signed in'], warnings: ['w'] });
  });
  it('no verdict is neither: a code, a silence, an unknown status', () => {
    expect(planOf(said({ ok: false, error: 'busy' }))).toEqual({ verdict: 'unknown', error: 'busy', stages: [], errors: [], warnings: [] });
    expect(planOf(said({}))).toMatchObject({ verdict: 'unknown' });
    expect(planOf(said({ check: { status: 'later', errors: [], warnings: [] } }))).toMatchObject({ verdict: 'unknown' });
    expect(planOf(said({ ok: false, error: '{"runId":"x","status":"fai', output: 'cut' }))).toMatchObject({ verdict: 'unknown', error: 'failed' });
  });
});

describe('the list and the file', () => {
  it('groups in the mockup’s order, each by name', () => {
    const of = (name: string, group: SpecGroup, id: string) => entry({ name, group, id });
    const all = [of('qa', 'agent', '1'), of('b', 'builtin', '2'), of('ledge', 'ledge', '3'), of('z', 'user', '4'), of('a', 'user', '5'), of('ledge-dev', 'repo', '6')];
    expect(groupSpecs(all).map(g => [g.group, g.specs.map(s => s.name)])).toEqual([['repo', ['ledge-dev']], ['user', ['a', 'z']], ['ledge', ['ledge']], ['builtin', ['b']], ['agent', ['qa']]]);
  });
  it('where a spec lives, without its own rig.yaml', () => {
    expect(sourceDir('/home/me/.openrig/specs/story-qa/rig.yaml')).toBe('~/.openrig/specs/story-qa');
    expect(sourceDir('/home/me/.openrig/specs/night.yaml')).toBe('~/.openrig/specs/night.yaml');
  });
  it('the folder a check starts in: the members’ only one, else the repository, else home', () => {
    expect(cwdOf(detail([], { folders: ['/home/me/ledge'] }))).toBe('/home/me/ledge');
    expect(cwdOf(detail([], { folders: ['/a', '/b'] }))).toBe('/home/me/ledge');
    expect(cwdOf(detail([], { folders: ['$PROJECT'], entry: entry({ group: 'user' }) }))).toBe('~');
  });
  it('the lines around an error, with their numbers', () => {
    const yaml = Array.from({ length: 50 }, (_, i) => `l${i + 1}`).join('\n');
    expect(excerptOf(yaml, 42)).toBe('40    l40\n41    l41\n42    l42\n43    l43');
    expect(excerptOf('a\nb', 1)).toBe('1    a\n2    b');
    expect(excerptOf('a', 9)).toBe('');
  });
});

describe('roles', () => {
  const role = (id: string, path: string, o: Partial<RoleSummary> = {}): RoleSummary => ({ id, name: id, source: 'user', path, importOnly: false, seats: 0, running: 0, skills: [], startupFiles: [], seatRefs: [], ...o });
  const lead = role('lead', '/home/me/ledge/openrig/agents/lead/agent.yaml');
  const m = (ref: string) => member('back', { ref });
  const mine = (o: Partial<SpecEntry> = {}) => entry({ id: 'lib', group: 'user', path: '/home/me/.openrig/specs/openrig/rig.yaml', ...o });
  it('a member’s role is the one its ref names, from the spec’s folder or whole', () => {
    expect(roleFor(entry(), 'dev.back', m('local:agents/lead'), null, [lead], [])).toEqual({ role: lead });
    expect(roleFor(entry(), 'dev.back', m('path:~/ledge/openrig/agents/lead'), null, [lead], [])).toEqual({ role: lead });
    expect(roleFor(entry(), 'dev.back', m('local:agents/le'), null, [lead], [])).toBeNull();
    expect(roleFor(entry(), 'dev.back', member('back'), null, [lead], [])).toBeNull();
  });
  it('else the one its running seat has, when the team is known to be this spec’s', () => {
    const run = role('run', '/x/agents/z/agent.yaml', { seatRefs: [{ rig: 'ledge-dev', logicalId: 'dev.back' }] }), team = { rig: rig([seat('dev.back')]), known: true };
    expect(roleFor(entry(), 'dev.back', m('local:agents/other'), team, [run], [])).toEqual({ role: run });
    expect(roleFor(entry(), 'dev.back', m('local:agents/other'), { ...team, known: false }, [run], [])).toBeNull();
  });
  it('else the copy beside the library’s spec of the same name, told as a copy', () => {
    const copy = role('copy', '/home/me/.openrig/specs/openrig/agents/lead/agent.yaml');
    expect(roleFor(entry(), 'dev.back', m('local:agents/lead'), null, [copy], [entry(), mine()])).toEqual({ role: copy, copy: true });
    expect(roleFor(entry(), 'dev.back', m('local:agents/lead'), null, [copy], [entry()])).toBeNull();
    // An agent of that name, or another repository's spec, is not the library's.
    expect(roleFor(entry(), 'dev.back', m('local:agents/lead'), null, [copy], [mine({ group: 'agent' }), mine({ group: 'repo' })])).toBeNull();
  });
  it('two projects with their specs in `openrig/`: one never gets the other’s role', () => {
    const copyOfB = role('b', '/home/me/.openrig/specs/openrig/agents/lead/agent.yaml');
    const a = entry({ id: 'a', name: 'shop', path: '/home/me/shop/openrig/rig.yaml' }), b = entry({ id: 'b', name: 'blog', path: '/home/me/blog/openrig/rig.yaml' }), lib = mine({ name: 'blog' });
    expect(roleFor(a, 'dev.back', m('local:agents/lead'), null, [copyOfB], [a, b, lib])).toBeNull();
    expect(roleFor(b, 'dev.back', m('local:agents/lead'), null, [copyOfB], [a, b, lib])).toEqual({ role: copyOfB, copy: true });
  });
  it('an agent of the list and its role are one; a role the list lacks is left to add', () => {
    const agent = entry({ id: 'a', group: 'agent', name: 'lead', path: lead.path }), twin = role('twin', '/real/agents/qa/agent.yaml', { name: 'qa' });
    expect(agentRoles(agent, [agent], [twin, lead])).toEqual([lead]);
    // The list's path is the real one, the role's may go through a link.
    const linked = entry({ id: 'q', group: 'agent', name: 'qa', path: '/elsewhere/qa/agent.yaml' });
    expect(agentRoles(linked, [linked], [twin, lead])).toEqual([twin]);
    expect(rolesLeft([agent], [twin, lead])).toEqual([twin]);
  });
  it('two roles of one name through a link: both are told, neither listed again; one another agent has is not this one’s', () => {
    const one = role('1', '/real/a/qa/agent.yaml', { name: 'qa' }), two = role('2', '/real/b/qa/agent.yaml', { name: 'qa' });
    const linked = entry({ id: 'q', group: 'agent', name: 'qa', path: '/elsewhere/qa/agent.yaml' }), exact = entry({ id: 'x', group: 'agent', name: 'qa', path: two.path });
    expect(agentRoles(linked, [linked], [one, two])).toEqual([one, two]);
    expect(rolesLeft([linked], [one, two])).toEqual([]);
    expect(agentRoles(linked, [linked, exact], [one, two])).toEqual([one]);
  });
  it('the spec of a team is never a namesake from another file', () => {
    const state = (...rigs: Rig[]) => ({ installed: true, daemon: { state: 'running' }, kernel: { state: 'absent' }, rigs, at: '' }) as OpenRigState;
    const here = entry(), other = mine();
    expect(specOfRig([here, other], state(rig([], { specPath: other.path })), 'ledge-dev')).toBe(other);
    expect(specOfRig([here], state(rig([], { specPath: '/x/rig.yaml' })), 'ledge-dev')).toBeUndefined();
    expect(specOfRig([here], state(rig([], { specPath: '/x/rig.yaml', status: 'stopped', running: 0, lifecycleState: 'stopped' })), 'ledge-dev')).toBeUndefined();
    // Of two rigs of one name, the one whose id is given.
    expect(specOfRig([here, other], state(rig([], { id: 'a', specPath: here.path }), rig([], { id: 'b', specPath: other.path })), 'ledge-dev', 'b')).toBe(other);
    // Its file is not known: the only spec of its name, and none of two.
    expect(specOfRig([here], null, 'ledge-dev')).toBe(here);
    expect(specOfRig([here, other], state(rig([])), 'ledge-dev')).toBeUndefined();
    expect(specOfRig([entry({ group: 'agent' })], null, 'ledge-dev')).toBeUndefined();
  });
});
