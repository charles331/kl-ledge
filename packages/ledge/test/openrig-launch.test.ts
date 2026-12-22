// #164: a team is launched, checked and aligned with its own spec file. Temporary folders and a fake `rig`, never the real ones.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { parse } from 'yaml';
import { COORDINATOR_ID, COORDINATOR_SEAT, type RigLaunch, type SpecEntry } from '@ledge/protocol';
import { createOpenRig, execRun, type RigRun } from '../src/daemon/openrig.js';
import { linuxOnly } from './platform.js';

let root: string, rigsDir: string, tmp: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'ledge-launch-')); rigsDir = join(root, 'home', '.ledge', 'rigs'); tmp = join(root, 'tmp'); mkdirSync(tmp); mkdirSync(join(root, 'work')); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

const yamlOf = (name: string, policy = 'builtin:auto', member = 'build') =>
  `version: "0.2"\nname: ${name}\npermission_policy: ${policy}\npods:\n  - id: dev\n    members:\n      - id: ${member}\n        agent_ref: "local:agents/dev"\n        runtime: claude-code\n`;
function put(path: string, text: string): string { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); return path; }
type Rig = { name: string; status?: string; running?: number };
type Node = { rig: string; id: string; status?: string; stopped?: boolean };
type Said = { code: number | null; stdout?: string; stderr?: string; timedOut?: true };
const sessionOf = (n: Node) => `${n.id.replace('.', '-')}@${n.rig}`;

function bench(o: { specs?: Record<string, Partial<SpecEntry> & { path: string; name: string }>; library?: { name: string; path: string }[]; rigs?: Rig[]; nodes?: Node[]; up?: Said; ps?: Said; help?: string } = {}) {
  const calls: string[][] = [], limits: number[] = [], entries = o.specs ?? {}, at = { rigs: o.rigs ?? [], up: o.up };
  const said = (j: unknown): Said => ({ code: 0, stdout: JSON.stringify(j) });
  const answer = (a: string[]): Said => {
    const k = a.slice(0, 2).join(' ');
    if (k === '--version') return { code: 0, stdout: '0.8.1\n' };
    if (k === 'up --help') return { code: 0, stdout: o.help ?? '  --timeout <seconds>\n  --name <rig>\n' };
    if (k === 'help') return { code: 0, stdout: '  edge   Add or remove typed edges\n' };
    if (k === 'status --json') return said({ daemon: { state: 'running', reachable: true, port: 1 }, kernel: { state: 'ready' } });
    if (k === 'ps --json') return o.ps ?? said(at.rigs.map(r => ({ rigId: `id-${r.name}`, name: r.name, status: r.status ?? 'running', runningCount: r.running ?? 1 })));
    if (k === 'ps --nodes') return said((o.nodes ?? []).map(n => ({ rigId: `id-${n.rig}`, logicalId: n.id, canonicalSessionName: sessionOf(n), sessionStatus: n.status ?? 'running', intentionallyStopped: n.stopped === true })));
    if (k === 'config get') return { code: 0 };
    if (k === 'specs ls') return said((o.library ?? []).map(l => ({ kind: 'rig', name: l.name, sourceType: 'user_file', resolvedSourcePath: l.path })));
    if (a[0] === 'up') return at.up ?? said({ status: a.includes('--plan') ? 'planned' : 'completed' });
    return said({});
  };
  const run: RigRun = async (args, ms) => { calls.push(args); if (args[0] === 'up' && args[1] !== '--help') limits.push(ms); const r = answer(args); return { stdout: '', stderr: '', ...r }; };
  const rig = createOpenRig({
    run, home: join(root, 'home'), rigsDir, tmpDir: tmp, openrigHome: join(root, 'openrig'), daemonRecord: async () => undefined, http: async () => undefined,
    resolveSpec: async id => { const e = entries[id]; return e ? { id, group: 'repo', mtime: 1, ...e } : null; }
  });
  const ups = () => calls.filter(c => c[0] === 'up' && c[1] !== '--help');
  return { rig, calls, limits, entries, at, ups };
}
const launch = (l: Partial<RigLaunch> = {}): RigLaunch => ({ spec: 'team', name: 'team', cwd: join(root, 'work'), ...l });
const marker = (rig: string) => JSON.parse(readFileSync(join(rigsDir, rig, 'source.json'), 'utf8')) as { path: string };

describe('a launch by spec id', () => {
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

describe('a check', () => {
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

describe('a team of that name', () => {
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

describe('a launch longer than its limit', () => {
  const STILL = 'The CLI timed out waiting for the daemon, but the operation may STILL BE IN PROGRESS.\nVerify the actual state with: rig ps\n(underlying: Request timed out after 290000ms)\n';
  it('answers launch_slow, whether OpenRig says it or Ledge stopped waiting', async () => {
    const path = put(join(root, 'repo', 'rig.yaml'), yamlOf('team'));
    for (const up of [{ code: 1, stderr: STILL }, { code: 1, stderr: 'Command failed', timedOut: true as const }]) {
      const b = bench({ specs: { a: { name: 'team', path } }, up });
      expect(await b.rig.launch(launch({ specId: 'a' }))).toMatchObject({ ok: false, error: 'launch_slow' });
      expect(await b.rig.act({ kind: 'rig.resumeTeam', rig: 'team' })).toMatchObject({ ok: false, error: 'launch_slow' });
    }
    const failed = bench({ specs: { a: { name: 'team', path } }, up: { code: 2, stderr: 'preflight failed' } });
    expect(await failed.rig.launch(launch({ specId: 'a' }))).toMatchObject({ ok: false, error: 'preflight failed' });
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

describe('which file a team is compared to', () => {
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
  const removed = (b: ReturnType<typeof bench>) => b.calls.filter(c => c[0] === 'remove');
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
  it('is refused, before anything runs, when no seat lives to take them', async () => {
    const b = bench({ rigs, nodes: team.map(n => ({ ...n, status: n.id === 'dev.build-2' ? 'running' : 'detached' })) });
    expect(await b.rig.reseat('team', { 'dev.build': 1, 'dev.qa': 2 })).toEqual({ ok: false, commands: [], added: [], removed: [], error: 'no_fallback' });
    expect(b.calls.some(c => ['add', 'remove', 'snapshot'].includes(c[0]!))).toBe(false);
  });
});
