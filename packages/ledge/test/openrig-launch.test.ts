// #164: a team is launched, checked and aligned with its own spec file. Temporary folders and a fake `rig`, never the real ones.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { parse } from 'yaml';
import { COORDINATOR_ID, COORDINATOR_SEAT, type RigLaunch, type SpecEntry } from '@ledge/protocol';
import { createOpenRig, execRun, SLOW_LAUNCH_MS, type RigRun } from '../src/daemon/openrig.js';
import { linuxOnly, linuxOnlySuite } from './platform.js';

/** Native Windows launches no team; refusals and changes of seats, all on a fake `rig`, run there too. */
const launches = linuxOnlySuite('hidden-in-native');

let root: string, rigsDir: string, tmp: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'ledge-launch-')); rigsDir = join(root, 'home', '.ledge', 'rigs'); tmp = join(root, 'tmp'); mkdirSync(tmp); mkdirSync(join(root, 'work')); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

const yamlOf = (name: string, policy = 'builtin:auto', member = 'build') =>
  `version: "0.2"\nname: ${name}\npermission_policy: ${policy}\npods:\n  - id: dev\n    members:\n      - id: ${member}\n        agent_ref: "local:agents/dev"\n        runtime: claude-code\n`;
function put(path: string, text: string): string { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); return path; }
type Rig = { name: string; status?: string; running?: number; id?: string };
type Node = { rig: string; id: string; status?: string; stopped?: boolean };
type Said = { code: number | null; stdout?: string; stderr?: string; timedOut?: true };
const sessionOf = (n: Node) => `${n.id.replace('.', '-')}@${n.rig}`;

function bench(o: { unread?: boolean; specs?: Record<string, Partial<SpecEntry> & { path: string; name: string }>; library?: { name: string; path: string }[]; rigs?: Rig[]; nodes?: Node[]; up?: Said; ps?: Said; help?: string; removeHelp?: string; removes?: (id: string, to: string) => Said; send?: Said } = {}) {
  const calls: string[][] = [], limits: number[] = [], entries = o.specs ?? {};
  const at: { rigs: Rig[]; nodes: Node[]; up: Said | undefined; clock: number; hook?: (a: string[]) => void } = { rigs: o.rigs ?? [], nodes: o.nodes ?? [], up: o.up, clock: 1_000_000 };
  const said = (j: unknown): Said => ({ code: 0, stdout: JSON.stringify(j) });
  const answer = (a: string[]): Said => {
    const k = a.slice(0, 2).join(' ');
    if (k === '--version') return { code: 0, stdout: '0.8.1\n' };
    if (k === 'up --help') return { code: 0, stdout: o.help ?? '  --timeout <seconds>\n  --name <rig>\n' };
    if (k === 'remove --help') return { code: 0, stdout: o.removeHelp ?? '  --fallback <live-seat>\n' };
    if (a[0] === 'remove') return o.removes?.(a[2]!, a[4]!) ?? said({ ok: true, reroutedQitemIds: [] });
    if (a[0] === 'send') return o.send ?? { code: 0 };
    if (k === 'help') return { code: 0, stdout: '  edge   Add or remove typed edges\n' };
    if (k === 'status --json') return said({ daemon: { state: 'running', reachable: true, port: 1 }, kernel: { state: 'ready' } });
    if (k === 'ps --json') return o.ps ?? said(at.rigs.map(r => ({ rigId: r.id ?? `id-${r.name}`, name: r.name, status: r.status ?? 'running', runningCount: r.running ?? 1 })));
    if (k === 'ps --nodes') return said(at.nodes.map(n => ({ rigId: at.rigs.find(x => x.name === n.rig)?.id ?? `id-${n.rig}`, logicalId: n.id, canonicalSessionName: sessionOf(n), sessionStatus: n.status ?? 'running', intentionallyStopped: n.stopped === true })));
    if (k === 'config get') return { code: 0 };
    if (k === 'specs ls') return said((o.library ?? []).map(l => ({ kind: 'rig', name: l.name, sourceType: 'user_file', resolvedSourcePath: l.path })));
    if (a[0] === 'up') return at.up ?? said({ status: a.includes('--plan') ? 'planned' : 'completed' });
    return said({});
  };
  const run: RigRun = async (args, ms) => { at.hook?.(args); calls.push(args); if (args[0] === 'up' && args[1] !== '--help') limits.push(ms); const r = answer(args); return { stdout: '', stderr: '', ...r }; };
  const rig = createOpenRig({
    run, now: () => at.clock, home: join(root, 'home'), rigsDir, tmpDir: tmp, openrigHome: join(root, 'openrig'), daemonRecord: async () => undefined, http: async () => undefined,
    resolveSpec: async id => { if (o.unread) throw new Error('not read'); const e = entries[id]; return e ? { id, group: 'repo', mtime: 1, ...e } : null; }
  });
  const ups = () => calls.filter(c => c[0] === 'up' && c[1] !== '--help');
  return { rig, calls, limits, entries, at, ups };
}
const launch = (l: Partial<RigLaunch> = {}): RigLaunch => ({ spec: 'team', name: 'team', cwd: join(root, 'work'), ...l });
const marker = (rig: string) => JSON.parse(readFileSync(join(rigsDir, rig, 'source.json'), 'utf8')) as { path: string };

launches('a launch by spec id', () => {
  it('launches that file by its path, never by a name two specs may bear', async () => {
    const mine = put(join(root, 'repo', 'openrig', 'rig.yaml'), yamlOf('team')), other = put(join(root, 'lib', 'rig.yaml'), yamlOf('team'));
    const b = bench({ specs: { a: { name: 'team', path: mine }, b: { name: 'team', path: other } }, library: [{ name: 'team', path: other }] });
    expect(await b.rig.launch(launch({ specId: 'a' }))).toMatchObject({ ok: true, seats: 1 });
    expect(b.ups()).toEqual([['up', mine, '--cwd', join(root, 'work'), '--yes', '--timeout', '290', '--json']]);
    // OpenRig's CLI gives up first, so that its own words are heard.
    expect(b.limits[0]).toBeGreaterThan(290_000);
    // The spec's own file is kept with the rig, under its own name too.
    expect(marker('team').path).toBe(mine);
    await b.rig.launch(launch({ specId: 'b', name: 'copy' }));
    expect(b.ups()[1]).toEqual(['up', other, '--name', 'copy', '--cwd', join(root, 'work'), '--yes', '--timeout', '290', '--json']);
    expect(marker('copy').path).toBe(other);
  });
  it('without an id, the library spec of that name, as before', async () => {
    const path = put(join(root, 'lib', 'rig.yaml'), yamlOf('team'));
    const b = bench({ library: [{ name: 'team', path }] });
    expect((await b.rig.launch(launch())).ok).toBe(true);
    expect(b.ups()[0]!.slice(0, 2)).toEqual(['up', 'team']);
    expect(existsSync(rigsDir)).toBe(false);
  });
  it('a `rig` without --timeout does not get it', async () => {
    const path = put(join(root, 'repo', 'rig.yaml'), yamlOf('team'));
    const b = bench({ specs: { a: { name: 'team', path } }, help: '  --name <rig>\n' });
    await b.rig.launch(launch({ specId: 'a' }));
    expect(b.ups()[0]).not.toContain('--timeout');
  });
  it('refuses an id that is not in the list, an agent, and Ledge\'s own spec', async () => {
    const path = put(join(root, 'repo', 'rig.yaml'), yamlOf('team'));
    const b = bench({ specs: { agent: { name: 'team', path, group: 'agent' }, ledge: { name: 'team', path, group: 'ledge' } }, library: [{ name: 'team', path }] });
    for (const specId of ['gone', 'agent', 'ledge']) expect(await b.rig.launch(launch({ specId })), specId).toMatchObject({ ok: false, error: 'spec_not_found', commands: [] });
    expect(b.ups()).toEqual([]);
  });
  it('refuses a file that changed: another name, a role that left, no longer a team, or other than the one checked', async () => {
    const path = put(join(root, 'repo', 'rig.yaml'), yamlOf('team'));
    const b = bench({ specs: { a: { name: 'team', path } } });
    expect(await b.rig.launch(launch({ specId: 'a', spec: 'before' }))).toMatchObject({ ok: false, error: 'spec_changed' });
    expect(await b.rig.launch(launch({ specId: 'a', seats: { 'dev.gone': 1 } }))).toMatchObject({ ok: false, error: 'spec_changed' });
    expect((await b.rig.launch(launch({ specId: 'a', plan: true }))).ok).toBe(true);
    writeFileSync(path, yamlOf('team', 'builtin:yolo'));
    expect(await b.rig.launch(launch({ specId: 'a' }))).toMatchObject({ ok: false, error: 'spec_changed' });
    expect(b.ups()).toHaveLength(1);
    // Checked again as it is now, it launches.
    await b.rig.launch(launch({ specId: 'a', plan: true }));
    expect((await b.rig.launch(launch({ specId: 'a' }))).ok).toBe(true);
    b.at.rigs = []; writeFileSync(path, 'name: team\n');
    expect(await b.rig.launch(launch({ specId: 'a', plan: true }))).toMatchObject({ ok: false, error: 'spec_changed' });
    b.entries.a = { name: 'team', path, unreadable: { message: 'x' } };
    expect(await b.rig.launch(launch({ specId: 'a' }))).toMatchObject({ ok: false, error: 'spec_changed' });
    rmSync(path); b.entries.a = { name: 'team', path };
    expect(await b.rig.launch(launch({ specId: 'a' }))).toMatchObject({ ok: false, error: 'spec_changed' });
  });
});

launches('a check', () => {
  it('writes nothing in Ledge\'s own folder, even with a changed composition under a running team\'s name', async () => {
    const path = put(join(root, 'repo', 'rig.yaml'), yamlOf('team')), own = put(join(rigsDir, 'team', 'rig.yaml'), 'the running team\'s own');
    put(join(root, 'repo', 'CULTURE.md'), 'culture');
    const b = bench({ specs: { a: { name: 'team', path } }, library: [{ name: 'team', path }], rigs: [{ name: 'team' }] });
    for (const l of [launch({ specId: 'a', seats: { 'dev.build': 3 }, plan: true }), launch({ seats: { 'dev.build': 3 }, plan: true })]) {
      const r = await b.rig.launch(l);
      expect(r).toMatchObject({ ok: true, plan: true, seats: 3, check: { status: 'planned' } });
      expect(parse(r.yaml!).pods[0].members).toHaveLength(3);
      const asked = b.ups().at(-1)!;
      expect(asked[1]!.startsWith(tmp)).toBe(true);
      expect(asked).toEqual(expect.arrayContaining(['--plan', '--timeout', '55']));
    }
    expect(readFileSync(own, 'utf8')).toBe('the running team\'s own');
    expect(readdirSync(join(rigsDir, 'team'))).toEqual(['rig.yaml']);
    // The temporary folder is gone.
    expect(readdirSync(tmp)).toEqual([]);
  });
});

launches('what a check concluded', () => {
  // As `rig up --plan --json` prints it: one line, the status before the stages, whose detail repeats each error and each warning.
  const plan = (status: string, errors: string[], warnings: string[]) => JSON.stringify({ runId: '01M', status, stages: [
    { stage: 'resolve_spec', status: 'ok', detail: { specName: 'team', specVersion: '0.2' } }, { stage: 'preflight', status: errors.length ? 'blocked' : 'ok', detail: { errors, warnings } }], errors, warnings });
  const seats = Array.from({ length: 15 }, (_, i) => `dev.build-${i + 1}`);
  const checked = async (up: Said) => {
    const path = put(join(root, 'repo', 'rig.yaml'), yamlOf('team'));
    return bench({ specs: { a: { name: 'team', path } }, up }).rig.launch(launch({ specId: 'a', plan: true }));
  };
  it('is read whole for a team of 15 seats, however long its warnings', async () => {
    const warnings = seats.flatMap(s => [`${s}: permission_policy absent; launch_posture=floor`, `${s}: the working folder /home/me/Workspace/a-long-project-name/packages/one is not registered as a project`]);
    const stdout = plan('planned', [], warnings);
    expect(stdout.length).toBeGreaterThan(4000);
    const r = await checked({ code: 0, stdout, stderr: 'a notice\n' });
    expect(r).toMatchObject({ ok: true, check: { status: 'planned', errors: [] } });
    // What is passed on still reads as a whole, with its stages.
    expect(JSON.parse(r.output!)).toEqual({ status: 'planned', stages: [{ stage: 'resolve_spec', status: 'ok' }, { stage: 'preflight', status: 'ok' }] });
  });
  it('a refusal too, with its errors, though `rig` ends on an error code', async () => {
    const errors = seats.map(s => `${s}: agent_ref resolution failed: no agent.yaml found in /home/me/Workspace/a-long-project-name/openrig/agents/builder`);
    const r = await checked({ code: 1, stdout: plan('failed', errors, []) });
    expect(r).toMatchObject({ ok: false, check: { status: 'failed', errors } });
    expect(JSON.parse(r.output!)).toMatchObject({ status: 'failed' });
  });
  it('a short one is passed on as printed; no JSON is no conclusion', async () => {
    const stdout = plan('planned', [], []);
    expect((await checked({ code: 0, stdout })).output).toBe(stdout);
    const r = await checked({ code: 0, stdout: 'x'.repeat(5000) });
    expect(r.check).toBeUndefined();
    expect(r.output).toHaveLength(4000);
  });
});

launches('a team of that name', () => {
  it('is refused by the daemon, running or stopped, checked before or not, and before anything is written', async () => {
    const path = put(join(root, 'repo', 'rig.yaml'), yamlOf('team'));
    const cases: [Rig, string][] = [[{ name: 'team' }, 'rig_exists_running'], [{ name: 'team', status: 'partial', running: 1 }, 'rig_exists_running'], [{ name: 'team', status: 'stopped', running: 0 }, 'rig_exists_stopped']];
    for (const [there, error] of cases) {
      const b = bench({ specs: { a: { name: 'team', path } }, library: [{ name: 'team', path }], rigs: [there] });
      expect((await b.rig.launch(launch({ specId: 'a', plan: true }))).ok).toBe(true);
      for (const l of [launch({ specId: 'a' }), launch(), launch({ specId: 'a', seats: { 'dev.build': 2 } })]) expect(await b.rig.launch(l)).toMatchObject({ ok: false, error, commands: [] });
      expect(b.ups()).toHaveLength(1);
      expect(existsSync(join(rigsDir, 'team'))).toBe(false);
      expect((await b.rig.launch(launch({ specId: 'a', name: 'copy' }))).ok).toBe(true);
    }
  });
  it('nothing is launched while OpenRig cannot say which teams there are', async () => {
    const path = put(join(root, 'repo', 'rig.yaml'), yamlOf('team'));
    const told: [Said, string][] = [[{ code: 1, stderr: 'Daemon not running. Start it with: rig daemon start' }, 'daemon_stopped'], [{ code: null }, 'not_installed'], [{ code: 2, stderr: 'HTTP 503' }, 'HTTP 503'], [{ code: 0, stdout: 'x' }, 'failed']];
    for (const [ps, error] of told) {
      const b = bench({ specs: { a: { name: 'team', path } }, ps });
      expect(await b.rig.launch(launch({ specId: 'a' }))).toMatchObject({ ok: false, error });
      expect(b.ups()).toEqual([]);
    }
  });
});

launches('a launch longer than its limit', () => {
  const STILL = 'The CLI timed out waiting for the daemon, but the operation may STILL BE IN PROGRESS.\nVerify the actual state with: rig ps\n(underlying: Request timed out after 290000ms)\n';
  it('answers launch_slow, whether OpenRig says it or Ledge stopped waiting', async () => {
    const path = put(join(root, 'repo', 'rig.yaml'), yamlOf('team'));
    for (const up of [{ code: 1, stderr: STILL }, { code: 1, stderr: 'Command failed', timedOut: true as const }]) {
      const b = bench({ specs: { a: { name: 'team', path } }, up });
      expect(await b.rig.launch(launch({ specId: 'a' }))).toMatchObject({ ok: false, error: 'launch_slow' });
      const back = bench({ rigs: [{ name: 'team', status: 'stopped', running: 0 }], up });
      expect(await back.rig.act({ kind: 'rig.resumeTeam', rig: 'team' })).toMatchObject({ ok: false, error: 'launch_slow' });
    }
    const failed = bench({ specs: { a: { name: 'team', path } }, up: { code: 2, stderr: 'preflight failed' } });
    expect(await failed.rig.launch(launch({ specId: 'a' }))).toMatchObject({ ok: false, error: 'preflight failed' });
  });
  // On native Windows the user's environment comes from reg.exe, which Kaspersky blocked and reported at every poll.
  it('execRun on native Windows answers « not found » without reading the environment', async () => {
    const env = vi.fn(async () => ({ ...process.env }));
    const run = execRun(env, 'win32');
    expect(await run(['status', '--json'], 1000)).toEqual({ code: null, stdout: '', stderr: 'rig: command not found' });
    expect(env).not.toHaveBeenCalled();
  });
  linuxOnly('shebang')('execRun says when it stopped waiting, and only then', async () => {
    const bin = join(root, 'bin'); put(join(bin, 'rig'), '#!/bin/sh\n[ "$1" = slow ] && exec sleep 5\nexit 3\n');
    chmodSync(join(bin, 'rig'), 0o755);
    const run = execRun(async () => ({ ...process.env, PATH: `${bin}:${process.env.PATH}` }));
    expect(await run(['slow'], 200)).toMatchObject({ code: 1, timedOut: true });
    expect(await run(['fails'], 5_000)).not.toHaveProperty('timedOut');
  });
});

it('rig.resumeTeam brings the stopped team back by its name, with the time a launch has', async () => {
  const b = bench({ rigs: [{ name: 'team', status: 'stopped', running: 0 }] });
  expect((await b.rig.act({ kind: 'rig.resumeTeam', rig: 'team' })).ok).toBe(true);
  expect(b.ups()).toEqual([['up', 'team', '--existing', '--yes', '--timeout', '290', '--json']]);
});

launches('which file a team is compared to', () => {
  const seats = [{ rig: 'team', id: 'dev.build' }], policy = { kind: 'rig.policy' as const, rig: 'team', policy: 'spec' as const, seats: ['dev-build@team'] };
  const applied = (r: { commands: string[] }) => r.commands.filter(c => c.startsWith('rig policy apply')).map(c => c.split(' ')[3]);
  it('its own, not a namesake\'s, for the policy shown and the one applied', async () => {
    const mine = put(join(root, 'repo', 'team.yaml'), yamlOf('team', 'builtin:locked')), other = put(join(root, 'lib', 'rig.yaml'), yamlOf('team', 'builtin:yolo'));
    const b = bench({ specs: { a: { name: 'team', path: mine } }, library: [{ name: 'team', path: other }], nodes: seats });
    await b.rig.launch(launch({ specId: 'a' }));
    b.at.rigs = [{ name: 'team' }];
    expect((await b.rig.state(true)).rigs[0]!.specPath).toBe(mine);
    expect((await b.rig.permissions('team')).policy).toBe('builtin:locked');
    expect(applied(await b.rig.act(policy))).toEqual(['locked']);
    // Its file is gone: unknown, never the namesake's.
    rmSync(mine);
    expect(await b.rig.act(policy)).toMatchObject({ ok: false, error: 'spec_unknown' });
  });
  it('the last one launched under that name, whichever way it was launched', async () => {
    const path = put(join(root, 'repo', 'rig.yaml'), yamlOf('team', 'builtin:locked'));
    const b = bench({ specs: { a: { name: 'team', path } }, library: [{ name: 'team', path }], nodes: seats });
    const composed = join(rigsDir, 'team', 'rig.yaml');
    const now = async () => { b.at.rigs = [{ name: 'team' }]; const p = (await b.rig.state(true)).rigs[0]!.specPath; b.at.rigs = []; return p; };
    await b.rig.launch(launch({ specId: 'a', policy: 'open' }));
    expect(await now()).toBe(composed);
    await b.rig.launch(launch({ specId: 'a' }));
    expect(await now()).toBe(path);
    await b.rig.launch(launch({ policy: 'open' }));
    expect(await now()).toBe(composed);
    await b.rig.launch(launch());
    expect(await now()).toBe(path);
  });
  it('none when two library specs bear the name of a team Ledge did not launch', async () => {
    const one = put(join(root, 'l1', 'rig.yaml'), yamlOf('team', 'builtin:locked')), two = put(join(root, 'l2', 'rig.yaml'), yamlOf('team', 'builtin:yolo'));
    const b = bench({ library: [{ name: 'team', path: one }, { name: 'team', path: two }], rigs: [{ name: 'team' }], nodes: seats });
    expect(await b.rig.act(policy)).toMatchObject({ ok: false, error: 'spec_unknown' });
    expect(await b.rig.permissions('team')).not.toHaveProperty('policy');
  });
});

describe('removing a seat', () => {
  const team = [{ rig: 'team', id: 'dev.build' }, { rig: 'team', id: 'dev.build-2' }, { rig: 'team', id: 'dev.qa' }];
  const removed = (b: ReturnType<typeof bench>) => b.calls.filter(c => c[0] === 'remove' && c[1] !== '--help');
  const rigs = [{ name: 'team' }, { name: 'ledge' }, { name: 'kernel' }];
  it('hands its tasks to the coordinator when it lives', async () => {
    const b = bench({ rigs, nodes: [...team, { rig: 'ledge', id: COORDINATOR_ID }] });
    await b.rig.reseat('team', { 'dev.build': 1 });
    expect(removed(b)).toEqual([['remove', 'id-team', 'dev.build-2', '--fallback', COORDINATOR_SEAT, '--json']]);
  });
  it('else to the seat that receives, else to one of its role, its pod, its team; never to one that leaves or is stopped', async () => {
    const to = async (nodes: Node[], seats: Record<string, number>) => { const b = bench({ rigs, nodes }); await b.rig.reseat('team', seats); return removed(b).map(c => c[c.indexOf('--fallback') + 1]); };
    expect(await to([...team, { rig: 'kernel', id: 'operator.agent' }], { 'dev.build': 1 })).toEqual(['operator-agent@kernel']);
    expect(await to([{ rig: 'team', id: 'ops.lead' }, ...team], { 'dev.build': 1 })).toEqual(['dev-build@team']);
    expect(await to([{ rig: 'team', id: 'ops.lead' }, ...team], { 'dev.build': 0 })).toEqual(['dev-qa@team', 'dev-qa@team']);
    expect(await to([...team.map(n => ({ ...n, stopped: n.id === 'dev.qa' })), { rig: 'team', id: 'ops.lead' }], { 'dev.build': 0 })).toEqual(['ops-lead@team', 'ops-lead@team']);
  });
  it('to the seat asked for, when it lives and stays', async () => {
    const b = bench({ rigs, nodes: team });
    expect(await b.rig.reseat('team', { 'dev.build': 1 }, 'pairs', { fallback: 'dev-qa@team' })).toMatchObject({ ok: true, removed: ['dev.build-2'] });
    expect(removed(b)).toEqual([['remove', 'id-team', 'dev.build-2', '--fallback', 'dev-qa@team', '--json']]);
    for (const fallback of ['dev-build-2@team', 'nobody@team']) expect(await bench({ rigs, nodes: team }).rig.reseat('team', { 'dev.build': 1 }, 'pairs', { fallback })).toMatchObject({ ok: false, error: 'no_fallback', removed: [] });
  });
  it('is refused, before anything runs, when it would remove or add other seats than the ones shown', async () => {
    const b = bench({ rigs, nodes: team }), changed = { ok: false, commands: [], added: [], removed: [], error: 'changed' };
    const reseat = (seats: Record<string, number>, opts: { remove?: string[]; add?: string[]; noRemove?: boolean }) => b.rig.reseat('team', seats, 'pairs', opts);
    // `build-2` came while the window was open; a seat shown is gone; another one would leave in its place.
    for (const remove of [[], ['dev.build-3', 'dev.build-2'], ['dev.build-3']]) expect(await reseat({ 'dev.build': 1 }, { remove })).toEqual(changed);
    // Another window has added it already.
    expect(await reseat({ 'dev.build': 2 }, { add: ['dev.build-2'] })).toEqual(changed);
    expect(await reseat({ 'dev.build': 3 }, { remove: [], add: ['dev.build-2'] })).toEqual(changed);
    expect(await reseat({ 'dev.build': 1 }, { noRemove: true, remove: [] })).toEqual({ ...changed, error: 'remove_unconfirmed' });
    expect(b.calls.some(c => ['add', 'remove', 'edge', 'snapshot', 'send'].includes(c[0]!))).toBe(false);
    expect(await reseat({ 'dev.build': 1 }, { remove: ['dev.build-2'], add: [] })).toMatchObject({ ok: true, removed: ['dev.build-2'] });
  });
  it('is refused, before anything runs, when no seat lives to take them', async () => {
    const b = bench({ rigs, nodes: team.map(n => ({ ...n, status: n.id === 'dev.build-2' ? 'running' : 'detached' })) });
    expect(await b.rig.reseat('team', { 'dev.build': 1, 'dev.qa': 2 })).toEqual({ ok: false, commands: [], added: [], removed: [], error: 'no_fallback' });
    expect(b.calls.some(c => ['add', 'remove', 'snapshot'].includes(c[0]!) && c[1] !== '--help')).toBe(false);
  });
  it('chooses for each removed seat, nearest to it', async () => {
    const b = bench({ rigs, nodes: [{ rig: 'team', id: 'ops.lead' }, { rig: 'team', id: 'ops.lead-2' }, ...team] });
    await b.rig.reseat('team', { 'dev.build': 1, 'ops.lead': 1 });
    expect(removed(b).map(c => [c[2], c[4]])).toEqual([['dev.build-2', 'dev-build@team'], ['ops.lead-2', 'ops-lead@team']]);
  });
  it('is refused before the adds by an OpenRig that cannot move the tasks', async () => {
    const b = bench({ rigs, nodes: team, removeHelp: '  --json\n' });
    expect(await b.rig.reseat('team', { 'dev.build': 1, 'dev.qa': 2 })).toMatchObject({ ok: false, error: 'openrig_too_old', added: [], removed: [] });
    expect(b.calls.some(c => ['add', 'remove', 'snapshot'].includes(c[0]!) && c[1] !== '--help')).toBe(false);
  });
  const moves = (id: string, to: string): Said => ({ code: 0, stdout: JSON.stringify({ ok: true, reroutedQitemIds: id === 'dev.build-3' ? ['q-1', 'q-2'] : ['q-2', 'q-3'], fallbackDestination: to }) });
  const four = [...team, { rig: 'team', id: 'dev.build-3' }];
  it('says which tasks moved and to whom, and tells that seat once; its deafness fails nothing', async () => {
    for (const send of [{ code: 0 }, { code: 1, stderr: 'no such seat' }]) {
      const b = bench({ rigs, nodes: four, removes: moves, send });
      expect(await b.rig.reseat('team', { 'dev.build': 1 }, 'pairs', { fallback: 'dev-qa@team' })).toMatchObject({ ok: true, rerouted: [{ to: 'dev-qa@team', qitems: ['q-1', 'q-2', 'q-3'] }] });
      await vi.waitFor(() => expect(b.calls.filter(c => c[0] === 'send')).toEqual([['send', '--', 'dev-qa@team', expect.stringMatching(/^Ledge: 3 open tasks .*team/)]]));
    }
  });
  it('says it even when a later removal fails; nothing moved, nothing said', async () => {
    const b = bench({ rigs, nodes: four, removes: (id, to) => (id === 'dev.build-3' ? moves(id, to) : { code: 1, stdout: JSON.stringify({ ok: false, code: 'kill_failed', error: 'Failed to kill', reroutedQitemIds: ['q-9'], fallbackDestination: to }) }) });
    expect(await b.rig.reseat('team', { 'dev.build': 1 })).toMatchObject({ ok: false, error: 'Failed to kill', rerouted: [{ to: 'dev-build@team', qitems: ['q-1', 'q-2', 'q-9'] }] });
    await vi.waitFor(() => expect(b.calls.filter(c => c[0] === 'send')).toHaveLength(1));
    const quiet = bench({ rigs, nodes: team });
    expect(await quiet.rig.reseat('team', { 'dev.build': 1 })).not.toHaveProperty('rerouted');
    expect(quiet.calls.some(c => c[0] === 'send')).toBe(false);
  });
});

launches('a launch that did not make a team', () => {
  const nodes = [{ rig: 'team', id: 'dev.build' }], policy = { kind: 'rig.policy' as const, rig: 'team', policy: 'spec' as const, seats: ['dev-build@team'] };
  const applied = (r: { commands: string[] }) => r.commands.filter(c => c.startsWith('rig policy apply')).map(c => c.split(' ')[3]);
  const two = () => ({ a: put(join(root, 'repo', 'rig.yaml'), yamlOf('team', 'builtin:yolo')), b: put(join(root, 'lib', 'rig.yaml'), yamlOf('team', 'builtin:locked')) });
  const FAILED: Said = { code: 2, stdout: JSON.stringify({ status: 'failed', errors: ['preflight failed'], stages: [{ stage: 'import_rig', status: 'failed', detail: { code: 'preflight_failed' } }] }) };
  const files = () => (existsSync(join(rigsDir, 'team')) ? Object.fromEntries(['rig.yaml', 'source.json'].filter(f => existsSync(join(rigsDir, 'team', f))).map(f => [f, readFileSync(join(rigsDir, 'team', f), 'utf8')])) : {});
  it('leaves no trace: the team started by hand after it is not compared to its file', async () => {
    const f = two(), b = bench({ specs: { a: { name: 'team', path: f.a } }, library: [{ name: 'team', path: f.b }], nodes, up: FAILED });
    for (const l of [launch({ specId: 'a' }), launch({ specId: 'a', policy: 'open' })]) {
      expect((await b.rig.launch(l)).ok).toBe(false);
      expect(files()).toEqual({});
    }
    b.at.rigs = [{ name: 'team' }];
    expect(applied(await b.rig.act(policy))).toEqual(['locked']);
  });
  it('gives back the marker and the composed spec of before', async () => {
    const f = two(), b = bench({ specs: { a: { name: 'team', path: f.a } } });
    await b.rig.launch(launch({ specId: 'a', policy: 'open' }));
    const before = files();
    expect(Object.keys(before)).toEqual(['rig.yaml', 'source.json']);
    b.at.up = FAILED;
    for (const l of [launch({ specId: 'a' }), launch({ specId: 'a', policy: 'yolo' })]) { await b.rig.launch(l); expect(files()).toEqual(before); }
  });
  it('a partial launch and a slow one keep theirs', async () => {
    const f = two();
    const said: [Said, Rig[]][] = [
      [{ code: 1, stdout: JSON.stringify({ status: 'partial', rigId: 'R1', stages: [] }) }, []],
      [{ code: 2, stdout: JSON.stringify({ status: 'failed', stages: [{ stage: 'import_rig', status: 'failed', detail: { rigId: 'R1' } }] }) }, []],
      [{ code: 2, stderr: 'socket hang up' }, [{ name: 'team', id: 'R1' }]],
      [{ code: 1, stderr: 'the operation may STILL BE IN PROGRESS' }, []]
    ];
    for (const [up, after] of said) {
      const b = bench({ specs: { a: { name: 'team', path: f.a } }, up });
      b.at.hook = a => { if (a[0] === 'up' && a[1] !== '--help') b.at.rigs = after; };
      expect((await b.rig.launch(launch({ specId: 'a' }))).ok).toBe(false);
      expect(marker('team')).toMatchObject({ path: f.a, ...(up.stderr?.includes('STILL') ? {} : { rigId: 'R1' }) });
      rmSync(rigsDir, { recursive: true });
    }
  });
  it('a namesake started by hand meanwhile does not take the file of a launch OpenRig said it refused', async () => {
    const f = two(), b = bench({ specs: { a: { name: 'team', path: f.a } }, up: FAILED });
    b.at.hook = a => { if (a[0] === 'up' && a[1] !== '--help') b.at.rigs = [{ name: 'team', id: 'HAND' }]; };
    expect((await b.rig.launch(launch({ specId: 'a' }))).ok).toBe(false);
    expect(files()).toEqual({});
  });
  it('a marker of another team of that name is not this one\'s', async () => {
    const f = two(), b = bench({ specs: { a: { name: 'team', path: f.a } }, library: [{ name: 'team', path: f.b }], nodes, up: { code: 0, stdout: JSON.stringify({ status: 'completed', rigId: 'R1' }) } });
    await b.rig.launch(launch({ specId: 'a' }));
    expect(marker('team')).toMatchObject({ path: f.a, rigId: 'R1' });
    b.at.rigs = [{ name: 'team', id: 'R1' }];
    expect((await b.rig.state(true)).rigs[0]!.specPath).toBe(f.a);
    expect(applied(await b.rig.act(policy))).toEqual(['yolo']);
    b.at.rigs = [{ name: 'team', id: 'R2' }];
    expect((await b.rig.state(true)).rigs[0]).not.toHaveProperty('specPath');
    expect(applied(await b.rig.act(policy))).toEqual(['locked']);
  });
});

launches('the spec a team was composed from', () => {
  const MADE: Said = { code: 0, stdout: JSON.stringify({ status: 'completed', rigId: 'R1' }) };
  const ran = async (l: Partial<RigLaunch>, up = MADE) => {
    const path = put(join(root, 'repo', 'rig.yaml'), yamlOf('team', 'builtin:locked')), b = bench({ specs: { a: { name: 'team', path } }, nodes: [{ rig: 'team', id: 'dev.build' }], up });
    await b.rig.launch(launch({ specId: 'a', ...l }));
    const read = async (id: string) => { b.at.rigs = [{ name: 'team', id }]; return (await b.rig.state(true)).rigs[0]!; };
    return { b, path, read };
  };
  it('is told beside the composed file, which aligning still follows', async () => {
    for (const l of [{ policy: 'yolo' }, { seats: { 'dev.build': 2 } }, { models: { 'dev.build': 'opus' } }] as Partial<RigLaunch>[]) {
      const { path, read } = await ran(l);
      expect(await read('R1')).toMatchObject({ specPath: join(rigsDir, 'team', 'rig.yaml'), origin: path });
    }
    const { b, read } = await ran({ policy: 'yolo' });
    await read('R1');
    expect((await b.rig.act({ kind: 'rig.policy', rig: 'team', policy: 'spec', seats: ['dev-build@team'] })).commands.join()).toContain('yolo');
  });
  it('says which kinds of things the person changed, against what that spec gives', async () => {
    const told: [Partial<RigLaunch>, string[] | undefined][] = [
      [{ policy: 'yolo' }, ['access']], [{ policies: { 'dev.build': 'open' } }, ['access']], [{ models: { 'dev.build': 'opus' } }, ['model']],
      [{ runtimes: { 'dev.build': 'codex' } }, ['model']], [{ seats: { 'dev.build': 2 } }, ['seats']],
      [{ seats: { 'dev.build': 2 }, models: { 'dev.build': 'opus' }, policy: 'open' }, ['model', 'access', 'seats']],
      // Named in the launch, but as the spec has it: nothing was chosen.
      [{ seats: { 'dev.build': 1 }, runtimes: { 'dev.build': 'claude-code' }, policy: 'locked', policies: { 'dev.build': 'locked' }, save: true }, undefined]
    ];
    for (const [l, chosen] of told) {
      const { path, read } = await ran(l), rig = await read('R1');
      expect(rig.origin).toBe(path);
      expect(rig.chosen).toEqual(chosen);
      expect(await read('R2')).not.toHaveProperty('chosen');
    }
  });
  it('only for the very team that was launched, and while that spec is there', async () => {
    const { path, read } = await ran({ policy: 'yolo' });
    expect(await read('R2')).not.toHaveProperty('origin');
    rmSync(path);
    expect(await read('R1')).not.toHaveProperty('origin');
    // Nothing says whose marker this is: its spec file is believed as before, not more.
    const unnamed = await ran({ policy: 'yolo' }, { code: 0, stdout: 'ok' });
    expect(await unnamed.read('R1')).not.toHaveProperty('origin');
  });
  it('a spec launched as it is has none: specPath says it', async () => {
    const { path, read } = await ran({});
    const rig = await read('R1');
    expect(rig.specPath).toBe(path);
    expect(rig).not.toHaveProperty('origin');
  });
});

launches('after launch_slow', () => {
  const SLOW: Said = { code: 1, stderr: 'the operation may STILL BE IN PROGRESS' };
  it('the same answer to a launch or a resume of that name, before anything is written, until a seat runs or the time is up', async () => {
    const path = put(join(root, 'repo', 'rig.yaml'), yamlOf('team')), b = bench({ specs: { a: { name: 'team', path } }, up: SLOW });
    await b.rig.launch(launch({ specId: 'a' }));
    const kept = readFileSync(join(rigsDir, 'team', 'source.json'), 'utf8');
    for (const rigs of [[], [{ name: 'team', status: 'stopped', running: 0 }]]) {
      b.at.rigs = rigs;
      expect(await b.rig.launch(launch({ specId: 'a', policy: 'open' }))).toMatchObject({ ok: false, error: 'launch_slow', commands: [] });
      expect(await b.rig.act({ kind: 'rig.resumeTeam', rig: 'team' })).toMatchObject({ ok: false, error: 'launch_slow' });
    }
    expect(b.ups()).toHaveLength(1);
    expect(readdirSync(join(rigsDir, 'team'))).toEqual(['source.json']);
    // Its team showed, so only the team's id came in.
    expect(marker('team')).toEqual({ ...JSON.parse(kept), rigId: 'id-team' });
    b.at.up = undefined;
    // Another name is free.
    expect((await b.rig.launch(launch({ specId: 'a', name: 'copy' }))).ok).toBe(true);
    b.at.clock += SLOW_LAUNCH_MS + 1;
    expect(await b.rig.launch(launch({ specId: 'a' }))).toMatchObject({ error: 'rig_exists_stopped' });
    expect((await b.rig.act({ kind: 'rig.resumeTeam', rig: 'team' })).ok).toBe(true);
  });
  const slowly = async (l: Partial<RigLaunch> = {}) => {
    const path = put(join(root, 'repo', 'rig.yaml'), yamlOf('team')), b = bench({ specs: { a: { name: 'team', path } }, up: SLOW });
    await b.rig.launch(launch({ specId: 'a', ...l }));
    expect(marker('team')).not.toHaveProperty('rigId');
    return b;
  };
  it('its file is bound to the team when it first shows, even one still read as stopped', async () => {
    const b = await slowly();
    await b.rig.state(true);
    expect(marker('team')).not.toHaveProperty('rigId');
    b.at.rigs = [{ name: 'team', id: 'R1', status: 'stopped', running: 0 }];
    expect((await b.rig.state(true)).rigs[0]!.specPath).toBe(marker('team').path);
    expect(marker('team')).toMatchObject({ rigId: 'R1' });
    b.at.clock += SLOW_LAUNCH_MS + 1;
    b.at.rigs = [{ name: 'team', id: 'R2' }];
    expect((await b.rig.state(true)).rigs[0]).not.toHaveProperty('specPath');
  });
  it('a team that never showed leaves no origin once the time is up; its role files stay', async () => {
    const b = await slowly({ policy: 'open' });
    put(join(rigsDir, 'team', 'agents', 'dev', 'agent.yaml'), 'name: dev\n');
    b.at.clock += SLOW_LAUNCH_MS + 1;
    b.at.rigs = [{ name: 'team', id: 'HAND' }];
    expect((await b.rig.state(true)).rigs[0]).not.toHaveProperty('specPath');
    expect(readdirSync(join(rigsDir, 'team'))).toEqual(['agents']);
  });
  it('looks once itself before the time is up, when no front asked', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const b = await slowly();
      b.at.rigs = [{ name: 'team', id: 'R1' }];
      vi.advanceTimersByTime(SLOW_LAUNCH_MS);
      vi.useRealTimers();
      await vi.waitFor(() => expect(marker('team')).toMatchObject({ rigId: 'R1' }));
    } finally { vi.useRealTimers(); }
  });
  it('a new launch of the name, once the daemon was restarted, does not inherit it', async () => {
    const b = await slowly();
    await b.rig.act({ kind: 'daemon.restart', restore: 'none' } as never);
    b.at.up = { code: 2, stdout: JSON.stringify({ status: 'failed', stages: [] }) };
    await b.rig.launch(launch({ specId: 'a' }));
    expect(existsSync(join(rigsDir, 'team', 'source.json'))).toBe(false);
  });
  it('the same answer while OpenRig is too busy to list its teams; a stopped OpenRig says so', async () => {
    const path = put(join(root, 'repo', 'rig.yaml'), yamlOf('team'));
    for (const [ps, error] of [[{ code: 1, stderr: 'The OpenRig daemon did not respond in time' }, 'launch_slow'], [{ code: 1, stderr: 'Daemon not running' }, 'daemon_stopped']] as [Said, string][]) {
      const o: Parameters<typeof bench>[0] = { specs: { a: { name: 'team', path } }, up: SLOW }, b = bench(o);
      await b.rig.launch(launch({ specId: 'a' }));
      o.ps = ps;
      expect(await b.rig.launch(launch({ specId: 'a' }))).toMatchObject({ ok: false, error, commands: [] });
      expect(await b.rig.act({ kind: 'rig.resumeTeam', rig: 'team' })).toMatchObject({ ok: false, error });
      expect(b.ups()).toHaveLength(1);
      expect((await b.rig.launch(launch({ specId: 'a', name: 'copy' }))).error).not.toBe('launch_slow');
    }
  });
  it('a seat that ran, or the team stopped by hand, ends it', async () => {
    const path = put(join(root, 'repo', 'rig.yaml'), yamlOf('team'));
    const b = bench({ specs: { a: { name: 'team', path } }, up: SLOW });
    await b.rig.launch(launch({ specId: 'a' }));
    b.at.rigs = [{ name: 'team' }];
    expect(await b.rig.launch(launch({ specId: 'a' }))).toMatchObject({ error: 'rig_exists_running' });
    b.at.rigs = [{ name: 'team', status: 'stopped', running: 0 }];
    expect(await b.rig.launch(launch({ specId: 'a' }))).toMatchObject({ error: 'rig_exists_stopped' });
    const c = bench({ specs: { a: { name: 'team', path } }, up: SLOW });
    await c.rig.launch(launch({ specId: 'a' }));
    await c.rig.act({ kind: 'rig.stop', rig: 'team' });
    c.at.rigs = [{ name: 'team', status: 'stopped', running: 0 }];
    expect(await c.rig.launch(launch({ specId: 'a' }))).toMatchObject({ error: 'rig_exists_stopped' });
  });
});

linuxOnly('hidden-in-native')('a file newer than the one shown, or changed while the launch is prepared, is refused', async () => {
  const path = put(join(root, 'repo', 'rig.yaml'), yamlOf('team')), b = bench({ specs: { a: { name: 'team', path, mtime: 7 } } });
  for (const plan of [false, true]) expect(await b.rig.launch(launch({ specId: 'a', mtime: 6, plan }))).toMatchObject({ ok: false, error: 'spec_changed' });
  b.at.hook = a => { if (a[0] === 'ps') writeFileSync(path, yamlOf('team', 'builtin:yolo')); };
  expect(await b.rig.launch(launch({ specId: 'a', mtime: 7 }))).toMatchObject({ ok: false, error: 'spec_changed' });
  expect(b.ups()).toEqual([]);
  expect(existsSync(join(rigsDir, 'team'))).toBe(false);
  delete b.at.hook;
  expect((await b.rig.launch(launch({ specId: 'a', mtime: 7 }))).ok).toBe(true);
});

linuxOnly('hidden-in-native')('a spec whose folder was not read in time is a failure, never a spec that is gone', async () => {
  const b = bench({ unread: true });
  for (const plan of [false, true]) expect(await b.rig.launch(launch({ specId: 'a', plan }))).toMatchObject({ ok: false, error: 'failed', commands: [] });
  expect(b.ups()).toEqual([]);
  expect(existsSync(rigsDir)).toBe(false);
});

it('never launches a team under Ledge’s own name or the kernel’s, whose folder a composed launch would write over', async () => {
  const path = put(join(root, 'repo', 'rig.yaml'), yamlOf('team')), own = put(join(rigsDir, 'ledge', 'rig.yaml'), yamlOf('ledge'));
  const b = bench({ specs: { a: { name: 'team', path } }, library: [{ name: 'team', path }] });
  for (const name of ['ledge', 'kernel', 'Ledge']) for (const by of [{ specId: 'a' }, {}]) {
    expect(await b.rig.launch(launch({ ...by, name, models: { 'dev.build': 'sonnet' } }))).toEqual({ ok: false, plan: false, commands: [], error: 'reserved_name' });
  }
  expect(b.calls).toEqual([]);
  expect([readFileSync(own, 'utf8'), readdirSync(rigsDir)]).toEqual([yamlOf('ledge'), ['ledge']]);
});
linuxOnly('hidden-in-native')('the coordinator’s spec and the kernel’s can still be checked', async () => {
  const path = put(join(root, 'lib', 'rig.yaml'), yamlOf('kernel')), b = bench({ specs: { k: { name: 'kernel', path } } });
  expect(await b.rig.launch(launch({ spec: 'kernel', name: 'kernel', specId: 'k', plan: true }))).toMatchObject({ ok: true, plan: true });
});

linuxOnly('hidden-in-native')('a launch or a check that OpenRig refuses says why in its words, not in its JSON', async () => {
  const path = put(join(root, 'repo', 'rig.yaml'), yamlOf('team')), errors = ['dev.build: agent_ref resolution failed: No agent.yaml found', 'dev.build: another'];
  const b = bench({ specs: { a: { name: 'team', path } }, up: { code: 2, stdout: JSON.stringify({ runId: 'x', status: 'failed', stages: [{ stage: 'import_rig', status: 'failed', detail: { code: 'preflight_failed' } }], errors, warnings: ['w'] }), stderr: 'Command failed: rig up' } });
  for (const plan of [false, true]) expect((await b.rig.launch(launch({ specId: 'a', plan }))).error).toBe(errors.join(' · '));
});

it('rig.resumeTeam never starts a stopped OpenRig: it asks which teams there are first', async () => {
  const b = bench({ ps: { code: 1, stderr: 'Daemon not running. Start it with: rig daemon start' } });
  expect(await b.rig.act({ kind: 'rig.resumeTeam', rig: 'team' })).toMatchObject({ ok: false, error: 'daemon_stopped' });
  expect(b.ups()).toEqual([]);
});
