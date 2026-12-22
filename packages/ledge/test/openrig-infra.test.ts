import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OpenRigInfraSchema, type OpenRigState, type RigSeat } from '@ledge/protocol';
import { createInfra, healthOf, supervisionOf, usageOf } from '../src/daemon/openrigInfra.js';
import type { Exec, ExecResult } from '../src/daemon/openrigService.js';

const cg = (unit: string) => `0::/user.slice/user-1000.slice/user@1000.service/app.slice/${unit}\n`;

describe('supervisionOf', () => {
  it.each([['openrig-daemon.service', 'unit'], ['openrig-daemon-1766.scope', 'scope'], ['ledge-daemon.service', 'ledge'], ['tmux-spawn-1.scope', 'session']])(
    '%s is %s', (unit, kind) => { expect(supervisionOf([{ pid: '7', cgroup: cg(unit) }], true).kind).toBe(kind); });
  it('unreadable is unknown, no daemon is none', () => {
    expect(supervisionOf([{ pid: '7', cgroup: null }], true).kind).toBe('unknown');
    expect(supervisionOf([{ pid: '7', cgroup: '' }], true).kind).toBe('unknown');
    expect(supervisionOf([], true).kind).toBe('none');
    expect(supervisionOf([], false)).toEqual({ kind: 'none', unitInstalled: false });
  });
  it('one of two daemons in Ledge is red', () => {
    expect(supervisionOf([{ pid: '7', cgroup: cg('openrig-daemon.service') }, { pid: '8', cgroup: cg('ledge-daemon.service') }], true)).toMatchObject({ kind: 'ledge', pid: 8 });
  });
  it('the worst of several daemons wins', () => {
    const of = (...units: (string | null)[]) => supervisionOf(units.map((u, i) => ({ pid: String(i + 1), cgroup: u === null ? null : cg(u) })), true).kind;
    expect(of('tmux-spawn-1.scope', null)).toBe('unknown');
    expect(of('openrig-daemon-5.scope', 'tmux-spawn-1.scope')).toBe('session');
    expect(of('openrig-daemon.service', 'openrig-daemon-5.scope')).toBe('scope');
  });
});

/** What OpenRig answers in `unknown`: every seat it ever knew without a measure, stopped, archived and removed ones included. */
const UNMEASURED = ['ux@dev', 'qa@dev', 'lead@old', 'dev-back@3f2b9c1e-7a54-4c0d-9e61-0b8d2f6a1c77'].map(seatSession => ({ seatSession, reason: 'no_fresh_samples' }));

describe('usageOf', () => {
  const seat = (seatSession: string, tokensPerHour: number, tokensDelta: number) => ({ seatSession, tokensPerHour, tokensDelta });
  it('usage ranks by tokens, not by tokens per hour', () => {
    expect(usageOf({ windowHours: 24, ranked: [seat('a@r', 900, 10), seat('b@r', 5, 100), seat('c@r', 0, 0)], unknown: [] }, new Set()))
      .toEqual({ hours: 24, seats: [{ seat: 'b@r', tokens: 100 }, { seat: 'a@r', tokens: 10 }], unknown: 0 });
  });
  it('counts without a measure the running seats that are not ranked, OpenRig naming them or not; a ranked one stays, running or not', () => {
    const raw = { windowHours: 24, ranked: [seat('gone@old', 5, 100)], unknown: [...UNMEASURED, null, { seatSession: 7 }] };
    expect(usageOf(raw, new Set(['ux@dev', 'lead@dev']))).toEqual({ hours: 24, seats: [{ seat: 'gone@old', tokens: 100 }], unknown: 2 });
    expect(usageOf({ windowHours: 24, ranked: [seat('ux@dev', 0, 0)], unknown: [] }, new Set(['ux@dev', 'never-sampled@dev']))).toEqual({ hours: 24, seats: [], unknown: 1 });
    expect(usageOf(raw, new Set())).toMatchObject({ unknown: 0 });
  });
  it('keeps five seats', () => {
    expect(usageOf({ windowHours: 24, ranked: [1, 2, 3, 4, 5, 6, 7].map(n => seat(`s${n}@r`, n, n)), unknown: [] }, new Set())?.seats.map(s => s.tokens)).toEqual([7, 6, 5, 4, 3]);
  });
  it.each([undefined, 'no', {}, { windowHours: 24, ranked: {}, unknown: [] }, { windowHours: 24, ranked: [] }, { windowHours: 'x', ranked: [], unknown: [] },
    { windowHours: 24, ranked: [{ seatSession: 'a@r', tokensDelta: 'many' }], unknown: [] }, { windowHours: 24, ranked: [null], unknown: [] }])(
    'is null for %j', raw => { expect(usageOf(raw, new Set())).toBeNull(); });
});

/** A record as OpenRig's `/api/health` lists it (health-detectors.js `record`). */
const finding = (id: string, over: Record<string, unknown> = {}) => ({
  id, detector: 'context.pressure', severity: 'warning', status: 'active', summary: `summary ${id}`, scope: { type: 'rig', rigId: 'r1' }, ...over
});
const list = (...records: unknown[]) => ({ schema: 'openrig.health-list.v1', total: records.length, limit: 200, truncated: false, records });
const healthz = { status: 'ok', pid: 42, eventLoop: { lagMeanMs: 10.5 }, stuckSweep: { lastSweepAt: '2026-12-22T10:00:00Z', lastOutcome: 'clean', findingsOpen: 2 },
  terminals: { state: 'ok', servers: [{ socket: '/tmp/tmux-1000/default', state: 'reachable' }] } };

describe('healthOf', () => {
  it('drops cleared, sorts active first then by severity, and keeps 50', () => {
    const many = Array.from({ length: 60 }, (_, i) => finding(`i${i}`, { severity: 'info' }));
    const got = healthOf(list(finding('cleared', { status: 'cleared' }), finding('maybe', { status: 'indeterminate', severity: 'critical' }),
      ...many, finding('warn'), finding('crit', { severity: 'critical' })), healthz, new Map())!;
    expect(got.findings).toHaveLength(50);
    expect(got.findings.slice(0, 3).map(f => f.id)).toEqual(['crit', 'warn', 'i0']);
    expect(got.stuckOpen).toBe(2);
  });
  it('a long summary is cut and unknown words are not read as fine or bad', () => {
    const got = healthOf(list(finding('a', { summary: 'x'.repeat(9000), severity: 'dire', status: 'odd' })), healthz, new Map())!;
    expect(got.findings[0]).toMatchObject({ severity: 'info', status: 'indeterminate' });
    expect(got.findings[0]!.summary).toHaveLength(500);
  });
  it.each([undefined, 'x', {}, { records: 'none' }, list(null), list(finding('a', { summary: 7 })), list({ id: 'a' }),
    { ...list(), coverage: [{ source: 'live-context', status: 'unavailable', reason: 'boom' }] }])('is null for %j', raw => {
    expect(healthOf(raw, healthz, new Map())).toBeNull();
  });
  it.each([undefined, {}, { stuckSweep: { lastSweepAt: null, findingsOpen: 0 } }, { stuckSweep: { lastSweepAt: 'x', lastOutcome: 'failed', findingsOpen: 0 } },
    { stuckSweep: { lastSweepAt: 'x', findingsOpen: 'two' } }])('stuckOpen is null when no sweep says so: %j', h => {
    expect(healthOf(list(), h, new Map())).toEqual({ findings: [], stuckOpen: null });
  });
});

const node = (session: string, o: Partial<RigSeat> = {}): RigSeat => ({
  logicalId: session.replace('@', '.'), session, runtime: 'claude-code', model: null, sessionStatus: 'running', lifecycleState: 'running', activity: 'idle', stopped: false, work: 0, ...o
});
/** `lead` and `ux` run; `qa` was stopped, which its session's last status may not say. */
const running: OpenRigState = {
  installed: true, daemon: { state: 'running', pid: 42, port: 7500 }, kernel: { state: 'ready' },
  rigs: [{ id: 'r1', name: 'dev', status: 'running', lifecycleState: 'running', seats: 4, running: 2, attention: 0, uptime: null, snapshot: null,
    nodes: [node('lead@dev'), node('ux@dev'), node('qa@dev', { stopped: true }), node('old@dev', { sessionStatus: 'exited' })] }], at: 'now'
};
const stopped: OpenRigState = { installed: true, daemon: { state: 'stopped' }, kernel: { state: 'stopped' }, rigs: [], at: 'now' };

type Answer = { status: number; json: unknown };
const ok = (json: unknown): Answer => ({ status: 200, json });

function fake(o: {
  state?: OpenRigState; answers?: Record<string, Answer | 'throw'>; pids?: string[]; cgroup?: (pid: string) => Promise<string>;
  exe?: string; tmux?: ExecResult; clock?: { t: number }; platform?: NodeJS.Platform; openrigHome?: string; http?: () => Promise<void>;
} = {}) {
  const urls: string[] = [], runs: { file: string; args: string[]; env: NodeJS.ProcessEnv }[] = [];
  const answers: Record<string, Answer | 'throw'> = {
    '/healthz': ok(healthz), '/api/health?limit=200': ok(list()),
    '/api/telemetry/usage/top?window_hours=24': ok({ windowHours: 24, ranked: [], unknown: [...UNMEASURED, { seatSession: 'old@dev', reason: 'no_fresh_samples' }] }), ...o.answers
  };
  const exec: Exec = async (file, args, opts) => {
    runs.push({ file, args, env: opts.env });
    if (args[0] === '--version') return { code: 0, stdout: 'v24.15.0\n', stderr: '' };
    return o.tmux ?? { code: 0, stdout: '900 lead@dev\n900 ux@dev\n900 scratch\n', stderr: '' };
  };
  const clock = o.clock ?? { t: Date.parse('2026-12-22T10:00:00Z') };
  const infra = createInfra({
    platform: o.platform ?? 'linux',
    state: async () => o.state ?? running,
    http: async (_method, url) => {
      urls.push(url);
      await o.http?.();
      const a = answers[url.replace(/^http:\/\/127\.0\.0\.1:\d+/, '')] ?? { status: 404, json: undefined };
      if (a === 'throw') throw new Error('boom');
      return a;
    },
    env: async () => ({ PATH: '/usr/bin', TMUX: '/tmp/ledge,1,0', HOME: '/nowhere' }),
    home: '/nowhere', openrigHome: o.openrigHome ?? '/nowhere/.openrig', unitPath: '/nowhere/openrig-daemon.service',
    now: () => clock.t, system: () => 'wsl2',
    daemonPids: async () => o.pids ?? ['42'],
    cgroup: o.cgroup ?? (async pid => cg(pid === '900' ? 'openrig-tmux-1.scope' : 'openrig-daemon.service')),
    exe: async () => o.exe ?? '/opt/node/bin/node',
    exec
  });
  return { infra, urls, runs, clock };
}

describe('createInfra', () => {
  it('names the system when OpenRig is stopped too', async () => {
    expect((await fake({ state: stopped, pids: [] }).infra.read()).system).toBe('wsl2');
  });
  it('reads every part of a running OpenRig', async () => {
    const f = fake();
    const got = await f.infra.read();
    expect(OpenRigInfraSchema.parse(got)).toEqual(got);
    expect(got).toEqual({
      at: '2026-12-22T10:00:00.000Z', system: 'wsl2',
      supervision: { kind: 'unit', unitInstalled: false, pid: 42 },
      daemon: { state: 'ready', lagMs: 10.5, node: 'v24.15.0' },
      tmux: { state: 'ok', sessions: 2, inLedge: false },
      health: { findings: [], stuckOpen: 2 },
      usage: { hours: 24, seats: [], unknown: 2 },
      failed: []
    });
    expect(f.urls[0]).toBe('http://127.0.0.1:7500/healthz');
    const tmux = f.runs.find(r => r.file === 'tmux')!;
    expect(tmux.args).toEqual(['-S', '/tmp/tmux-1000/default', 'list-sessions', '-F', '#{pid} #{session_name}']);
    expect(tmux.env.TMUX).toBeUndefined();
  });

  it('gives no count of seats without a measure when the running ones are not known, and the usage still reads', async () => {
    const got = await fake({ state: { ...running, rigs: running.rigs.map(r => ({ ...r, nodes: [] })) } }).infra.read();
    expect(got.usage).toEqual({ hours: 24, seats: [], unknown: 0 });
    expect(got.failed).toEqual([]);
  });

  it('503 starting gives daemon.state starting and health absent', async () => {
    const got = await fake({ answers: { '/healthz': { status: 503, json: { status: 'starting', pid: 42 } } } }).infra.read();
    expect(got.daemon?.state).toBe('starting');
    expect(got.health).toBeUndefined();
    expect(got.usage).toBeUndefined();
    expect(got.failed).toEqual([]);
  });

  it('a part that times out is in failed, the others are there', async () => {
    const got = await fake({ answers: { '/api/telemetry/usage/top?window_hours=24': { status: 0, json: undefined }, '/healthz': 'throw' } }).infra.read();
    expect(got.failed.sort()).toEqual(['daemon', 'usage']);
    expect(got.daemon).toBeUndefined();
    expect(got.usage).toBeUndefined();
    expect(got.health).toEqual({ findings: [], stuckOpen: null });
    expect(got.supervision?.kind).toBe('unit');
    expect(got.tmux?.sessions).toBe(2);
  });

  it('malformed JSON is failed, never an empty health', async () => {
    for (const json of [undefined, 'oops', { findings: [] }]) {
      const got = await fake({ answers: { '/api/health?limit=200': ok(json) } }).infra.read();
      expect(got.health).toBeUndefined();
      expect(got.failed).toEqual(['health']);
    }
    const got = await fake({ answers: { '/healthz': ok('<html>') } }).infra.read();
    expect(got.failed).toEqual(['daemon']);
    expect(got.daemon).toBeUndefined();
  });

  it('a seat finding carries its session', async () => {
    const at = (rigId: string, seatId: string) => ({ scope: { type: 'seat', rigId, seatId } });
    const f = fake({ answers: {
      '/api/health?limit=200': ok(list(finding('a', at('r1', 'n1')), finding('b', at('r1', 'n2')), finding('c'), finding('d', at('..', 'n3')))),
      '/api/rigs/r1/nodes?model=false': ok([{ nodeId: 'n1', rigId: 'r1', canonicalSessionName: 'dev-lead@dev' }, { nodeId: 'n2', canonicalSessionName: null }])
    } });
    const got = await f.infra.read();
    expect(got.health?.findings.map(x => [x.id, x.seat, x.rig])).toEqual([['a', 'dev-lead@dev', 'dev'], ['b', undefined, 'dev'], ['c', undefined, 'dev'], ['d', undefined, '..']]);
    expect(f.urls.filter(u => u.includes('/nodes'))).toEqual(['http://127.0.0.1:7500/api/rigs/r1/nodes?model=false']);
  });

  it('stopped makes no HTTP call', async () => {
    for (const state of [stopped, { ...stopped, daemon: { state: 'stale' as const } }, { ...stopped, installed: false, daemon: { state: 'unknown' as const } }]) {
      const f = fake({ state, pids: [] });
      const got = await f.infra.read();
      expect(f.urls).toEqual([]);
      expect(got).toEqual({ at: got.at, system: 'wsl2', supervision: { kind: 'none', unitInstalled: false }, tmux: { state: 'ok', sessions: 2, inLedge: false }, failed: [] });
      expect(f.runs.map(r => r.args[0])).toEqual(['list-sessions']);
    }
  });

  it('native Windows: only the system is said, nothing is run, read or called, and no part is told failed or fine', async () => {
    const cgroups: string[] = [];
    const f = fake({ platform: 'win32', state: { ...stopped, installed: false, daemon: { state: 'unknown' } }, cgroup: async pid => { cgroups.push(pid); return ''; } });
    const got = await f.infra.read();
    expect(got).toEqual({ at: '2026-12-22T10:00:00.000Z', system: 'wsl2', failed: [] });
    expect([f.runs, f.urls, cgroups]).toEqual([[], [], []]);
  });

  it('two reads within 10 s ask once', async () => {
    const f = fake();
    const [a, b] = await Promise.all([f.infra.read(), f.infra.read()]);
    expect(b).toBe(a);
    f.clock.t += 9_000;
    await f.infra.read();
    expect(f.urls).toHaveLength(3);
    f.clock.t += 2_000;
    await f.infra.read();
    expect(f.urls).toHaveLength(6);
    // The Node version of one process is asked once.
    expect(f.runs.filter(r => r.args[0] === '--version')).toEqual([expect.objectContaining({ file: '/opt/node/bin/node' })]);
  });

  it('forget: the kept reading is read again, and one under way is neither shared nor kept', async () => {
    const f = fake();
    const before = await f.infra.read();
    f.infra.forget();
    const after = await f.infra.read();
    expect(after).not.toBe(before);
    expect(f.urls).toHaveLength(6);

    const holds: Array<() => void> = [];
    let hold = true;
    const g = fake({ http: () => (hold ? new Promise<void>(r => { holds.push(r); }) : Promise.resolve()) });
    const early = g.infra.read();
    await vi.waitFor(() => expect(holds).toHaveLength(3));
    g.infra.forget();
    hold = false;
    const late = g.infra.read();
    expect(late).not.toBe(early);
    const kept = await late;
    holds.forEach(r => r());
    await early;
    expect(await g.infra.read()).toBe(kept);
  });

  describe('the seats\' tmux server while OpenRig does not name it', () => {
    const homes: string[] = [];
    afterEach(() => { for (const h of homes.splice(0)) rmSync(h, { recursive: true, force: true }); });
    const args = async (record: string | undefined, over: Parameters<typeof fake>[0] = { state: stopped, pids: [] }) => {
      const openrigHome = mkdtempSync(join(tmpdir(), 'ledge-openrig-'));
      homes.push(openrigHome);
      if (record !== undefined) writeFileSync(join(openrigHome, 'tmux-server.json'), record);
      const f = fake({ ...over, openrigHome });
      expect((await f.infra.read()).tmux?.state).toBe('ok');
      return f.runs.find(r => r.file === 'tmux')!.args.slice(0, -3);
    };
    it('is the one OpenRig recorded: stopped, or silent', async () => {
      const record = JSON.stringify({ version: 1, mode: 'inherit', socketPath: '/run/rig/seats' });
      expect(await args(record)).toEqual(['-S', '/run/rig/seats']);
      expect(await args(record, { answers: { '/healthz': 'throw' } })).toEqual(['-S', '/run/rig/seats']);
      // What the running OpenRig says comes first.
      expect(await args(record, {})).toEqual(['-S', '/tmp/tmux-1000/default']);
    });
    it.each([undefined, '', 'not json', 'null', '[]', '{}', '{"socketPath":7}', '{"socketPath":"seats"}', '{"socketPath":"/run/a\\nb"}', `{"socketPath":"/${'x'.repeat(5000)}"}`])(
      'is the default one for a record that names none: %#', async record => { expect(await args(record)).toEqual([]); });
  });

  it('runs no other program than a node for the version', async () => {
    const f = fake({ exe: '/usr/bin/python3' });
    expect((await f.infra.read()).daemon).toEqual({ state: 'ready', lagMs: 10.5 });
    expect(f.runs.map(r => r.file)).toEqual(['tmux']);
  });

  it('tmux server inside ledge-daemon.service gives inLedge true, unreadable gives null', async () => {
    const inside = await fake({ cgroup: async () => cg('ledge-daemon.service') }).infra.read();
    expect(inside.tmux?.inLedge).toBe(true);
    const unreadable = await fake({ cgroup: async () => { throw new Error('EACCES'); } }).infra.read();
    expect(unreadable.tmux).toEqual({ state: 'ok', sessions: 2, inLedge: null });
    expect(unreadable.supervision?.kind).toBe('unknown');
  });

  it('no tmux server is no session, a tmux that does not answer is failed', async () => {
    const none = await fake({ state: stopped, tmux: { code: 1, stdout: '', stderr: 'no server running on /tmp/tmux-1000/default' } }).infra.read();
    expect(none.tmux).toEqual({ state: 'ok', sessions: 0, inLedge: false });
    for (const tmux of [{ code: null, stdout: '', stderr: '' }, { code: 1, stdout: '', stderr: 'error connecting to /tmp/x (Permission denied)' }, { code: 0, stdout: 'garbage', stderr: '' }]) {
      const got = await fake({ tmux }).infra.read();
      expect(got.tmux).toBeUndefined();
      expect(got.failed).toEqual(['tmux']);
    }
  });

  it('a healthz of wrong types never makes a read reject', async () => {
    const got = await fake({ answers: { '/healthz': ok({ status: 'ok', pid: { toString: 1, valueOf: 1 }, eventLoop: 'x', terminals: { servers: 'x' } }) } }).infra.read();
    expect(got.daemon).toEqual({ state: 'ready', node: 'v24.15.0' });
    expect(got.failed).toEqual([]);
  });

  it('a source OpenRig could not read marks health partial, its findings kept', async () => {
    const coverage = [{ source: 'live-context', status: 'unavailable', reason: 'boom' }];
    const got = await fake({ answers: { '/api/health?limit=200': ok({ ...list(finding('a', { status: 'indeterminate' })), coverage }) } }).infra.read();
    expect(got.health?.findings).toHaveLength(1);
    expect(got.failed).toEqual(['health']);
  });

  it('a stale record with a daemon still running is read', async () => {
    const state = { ...stopped, daemon: { state: 'stale' as const } };
    const f = fake({ state, pids: ['42'], answers: { '/healthz': { status: 503, json: { status: 'starting', pid: 42 } } } });
    expect((await f.infra.read()).daemon?.state).toBe('starting');
  });

  it('takes OpenRig at its word when it says its tmux is degraded', async () => {
    const got = await fake({ answers: { '/healthz': ok({ ...healthz, terminals: { state: 'degraded', servers: [{ socket: 'default' }] } }) } }).infra.read();
    expect(got.tmux?.state).toBe('degraded');
  });
});

describe('log', () => {
  const folders: string[] = [];
  afterEach(() => { for (const f of folders.splice(0)) rmSync(f, { recursive: true, force: true }); });
  const service = (content?: string | Buffer, home = '/home/someone') => {
    const openrigHome = mkdtempSync(join(tmpdir(), 'ledge-openrig-'));
    folders.push(openrigHome);
    if (content !== undefined) writeFileSync(join(openrigHome, 'daemon.log'), content);
    const never = async (): Promise<never> => { throw new Error('the log asks nothing of OpenRig'); };
    return createInfra({ state: never, http: never, env: never, openrigHome, home });
  };
  const read = (content?: string | Buffer, home?: string) => service(content, home).log();
  const textOf = async (content: string | Buffer, home?: string) => ((await read(content, home)) as { text: string }).text;

  it('gives the last 500 lines', async () => {
    const got = await textOf(Array.from({ length: 600 }, (_, i) => `line ${i + 1}\n`).join(''));
    expect(got.split('\n')).toHaveLength(500);
    expect(got.startsWith('line 101\n')).toBe(true);
    expect(got.endsWith('\nline 600')).toBe(true);
  });

  it('strips escape sequences and control characters, keeping newlines and tabs', async () => {
    expect(await textOf('\x1b[31mred\x1b[0m\n')).toBe('red');
    expect(await textOf('\x1b]0;title\x07a\x1b]8;;http://x\x1b\\b\x1bPq#0\x1b\\c\x1b(Bd\x1b7e\x1b\x00\x08\x9b\r\n\tf\x1b')).toMatch(/^ *a +b +cd +e +\n\tf *$/);
    expect(await textOf('\x1b]0;never closed\nnext line\n')).toContain('\nnext line');
  });

  it('redacts credentials, OpenRig\'s own tokens included, also when colour splits them', async () => {
    expect(await textOf('token orapp_abcdef123456 end')).not.toContain('abcdef');
    expect(await textOf('app=orapp_abcdef123456')).toBe('app=[redacted]');
    expect(await textOf('sent Bearer abc')).toBe('sent Bearer [redacted]');
    expect(await textOf('orapp_\x1b[1mabcdef123456')).toBe('[redacted]');
  });

  const ORAPP = 'orapp_SECRET123456', GHP = 'ghp_SECRETSECRET123456';

  it.each([
    ['a lone carriage return', 'loading\r'], ['a cursor escape', 'loading\x1b[2K\x1b[1G'], ['a colour', 'loading\x1b[1m'], ['a backspace', 'loading\b'],
    ['an escaped newline', String.raw`x\n`], ['an escaped colour', String.raw`x\u001b[1m`], ['an escaped cursor move', String.raw`x\u001b[2K`]
  ])('masks a token joined to the text before it by %s', async (_, before) => {
    for (const token of [ORAPP, GHP, `Bearer ${ORAPP.slice(6)}`, `password=${ORAPP.slice(6)}`]) {
      const got = await textOf(before + token);
      expect(got).not.toContain('SECRET');
      expect(got).toContain('[redacted]');
    }
  });

  it('masks a token that a colour splits, escaped or not', async () => {
    for (const colour of ['\x1b[1m', '\x1b(B\x1b[m', String.raw`\u001b[1m`]) {
      expect(await textOf(`ghp_SECRET${colour}SECRET123456`)).toBe('[redacted]');
      expect(await textOf(`orapp_${colour}SECRET123456`)).toBe('[redacted]');
    }
  });

  it('leaves words that only look like a token\'s start', async () => {
    const line = 'single-quoted-arguments-are-kept access_token=';
    expect(await textOf(line)).toBe(line);
  });

  /** One line whose last 256 KiB start with `seen`, after `lost`. */
  const cutAt = (lost: string, seen: string) => {
    const rest = ' w'.repeat(128 * 1024).slice(0, 256 * 1024 - seen.length);
    return `head ${lost}${seen}${rest}`;
  };

  it.each([
    ['inside the token', 'orapp_AB', 'SECRETTAIL'], ['just after « Bearer  »', 'Bearer ', 'SECRETTAIL'], ['before the space after « Bearer »', 'Bearer', ' SECRETTAIL'],
    ['inside « Bearer »', 'Bea', 'rer SECRETTAIL'], ['inside « token »', 'to', 'ken SECRETTAIL']
  ])('shows nothing of a token when the only line is cut %s', async (_, lost, seen) => {
    const got = await textOf(cutAt(lost, seen));
    expect(got).not.toContain('SECRETTAIL');
    expect(got.startsWith('… w')).toBe(true);
  });

  it.each([
    '"Bearer', '"authorization":"Bearer', 'n:Bearer', 'bearer', 'basic', 'Token', 'TOKEN', '=token', 'zation": "Bearer', 'x y: Bearer', 'ken =', 'token :'
  ])('shows no token after the cut line\'s « %s »', async seen => {
    expect(await textOf(cutAt('head', `${seen} SECRETTAIL`))).not.toContain('SECRETTAIL');
  });

  it('hides what a run too long to search was announcing', async () => {
    for (const word of ['"Bearer', ':token', 'password=', '"x-api-key":', 'private_key:', 'credentials:']) {
      expect(await textOf(`a ${'x'.repeat(3000)}${word} SECRETTAIL b`)).toBe('a …');
      expect(await textOf(`a ${'x'.repeat(3000)}${word}\nSECRETTAIL b\nc`)).toBe('a …\n…\nc');
    }
    expect(await textOf(`a ${'x'.repeat(3000)}token = SECRETTAIL b`)).toBe('a …');
  });

  it.each([
    "{ token: 'SECRET1' }", 'password: SECRET1', '"token":"SECRET1"', String.raw`{\"password\":\"SECRET1\"}`, 'x-api-key: SECRET1', 'apiKey: "SECRET1 SECRET2"',
    'GITHUB_TOKEN=SECRET1', 'client_secret=SECRET1', String.raw`x\nTOKEN=SECRET1`, 'cookie: sid=SECRET1; other=SECRET2',
    "'set-cookie': ['sid=SECRET1; Path=/']", 'Authorization: Custom SECRET1', '"authorization":"SECRET1"', 'key sk-ant-api03-SECRET1_x-y'
  ])('masks the value in %s', async line => {
    const got = await textOf(line);
    expect(got).not.toContain('SECRET');
    expect(got).toContain('[redacted]');
  });

  // Built by pieces: a scanner would take a whole one for a leak.
  const VALUE = ['SECRET', '1234567890', 'abcdef'].join('');
  it.each([
    ['token = ', ''], ['password = ', ''], ['token : ', ''], ['token = "', '"'], ['token "', '"'], ["secret '", "'"], ['secret "', ' SECRET two words"'], [String.raw`token \"`, String.raw`\"`],
    ['Bearer: ', ''], ['Bearer = ', ''], ['private_key: ', ''], ['privateKey="', '"'], ['credentials: ', ''], ['"credential":"', '"'], ['token = Bearer ', ''],
    ['https://host/v1?key=', '&alt=json'], ['https://host/v1?alt=json&key=', ''],
    ['x' + 'oxb-', ''], ['s' + 'k-', ''], ['s' + 'k-proj-', '_x-y'], ['n' + 'pm_', ''], ['A' + 'KIA', ''], ['ey' + 'JhbGciOi', '.' + 'eyJzdWIiSECRET.SECRET_x-y'],
    // Glued to what a colour or an escaped newline left before it.
    ['loading\x1b[1m' + 's' + 'k-proj-', ''], ['loading\x1b[1m' + 'x' + 'oxp-', ''], [String.raw`x\n` + 's' + 'k-', '']
  ])('masks the value in %s…%s', async (before, after) => {
    const value = before.endsWith('KIA') ? VALUE.toUpperCase() : VALUE;
    const got = await textOf(`a ${before}${value}${after} end`);
    expect(got).not.toMatch(/SECRET|1234567890/);
    expect(got).toContain('[redacted]');
    expect(got.startsWith('a ') || got.startsWith('loading')).toBe(true);
    expect(got.endsWith(' end')).toBe(true);
  });

  it('what an earlier rule hides stays hidden when the forms meet', async () => {
    for (const line of ['token: Bearer SECRET1', 'Authorization: Bearer\nSECRET1', 'password=my-token SECRET1', 'client_secret=https://u:a,SECRET1@host', 'token =VAL,SECRET1',
      // A name whose value is another name.
      'invalid credentials: password: SECRET1', 'credentials: token: SECRET1', 'private_key: password: SECRET1', 'Basic: password: SECRET1', 'missing secret "api_key": "SECRET1"',
      'token "password": "SECRET1"', "secret 'password' = SECRET1", 'credentials: "private_key": "SECRET1"', 's' + 'k-service-password: SECRET1', '?key=a,password: SECRET1', `https://u:abc${'x' + 'oxb-'}SECRET1@h`,
      // A run too long to search holds the start of what the rest of its line goes on with.
      `{"msg":"${'m'.repeat(600)}","cookie":"a=SECRET1; b=SECRET2"}`, `{"msg":"${'m'.repeat(600)}","password":"two SECRET2 words"}`, `${'m'.repeat(600)},Authorization: Digest username="SECRET1", response="SECRET2"`,
      `${'m'.repeat(600)} token\n{"password":"two SECRET2 words"}`,
      // Escaped twice.
      String.raw`{\\\"token\\\":\\\"SECRET1 SECRET2\\\"}`, String.raw`\\\"cookie\\\":\\\"a=SECRET1; b=SECRET2`
    ]) expect(await textOf(line), line).not.toContain('SECRET');
  });

  it('hides a private key whole, on its lines or escaped in one', async () => {
    const mark = (end: string, kind = 'RSA ') => ['-----', end, ` ${kind}PRIVATE `, 'KEY-----'].join('');
    const body = 'SECRETBODY+/=\n'.repeat(3);
    expect(await textOf(`before\n${mark('BEGIN')}\n${body}${mark('END')}\nafter\n${mark('BEGIN', '')}\n${body}${mark('END', '')}\nend`)).toBe('before\n-----BEGIN [redacted]\nafter\n-----BEGIN [redacted]\nend');
    expect(await textOf(`{"key":"${`${mark('BEGIN')}\n${body}${mark('END')}`.replaceAll('\n', String.raw`\n`)}","port":1}`)).toBe('{"key":"-----BEGIN [redacted]');
    expect(await textOf(`before\n${mark('BEGIN', 'OPENSSH ')}\n${body}`)).toBe('before\n-----BEGIN [redacted]');
    expect(await textOf(`${mark('BEGIN')}\n${body}${mark('END')}${mark('BEGIN')}\n${body}`)).not.toContain('SECRET');
    expect(await textOf(`Cookie: ${mark('BEGIN')}${mark('END')} a=SECRET1 token\nSECRET2`)).not.toContain('SECRET');
    // The read begins inside the block.
    const got = await textOf(`${mark('BEGIN')}\n${'SECRETBODY+/=\n'.repeat(30 * 1024)}${mark('END')}\nafter`);
    expect(got).not.toContain('SECRET');
    expect(got.endsWith('after')).toBe(true);
    // In a file read whole, what precedes a lone end is not a key.
    expect(await textOf(`before\n${mark('END')}`)).toContain('before');
  });

  it('keeps the key and what follows the value', async () => {
    expect(await textOf("{ token: 'abc', port: 1 }\nnext")).toBe("{ token: '[redacted]', port: 1 }\nnext");
    expect(await textOf('GITHUB_TOKEN=abc done')).toBe('GITHUB_TOKEN=[redacted] done');
    expect(await textOf('token=abc password=def')).toBe('token=[redacted] password=[redacted]');
    expect(await textOf('token:\nnext')).toBe('token:\nnext');
  });

  it('leaves counts and ordinary words readable', async () => {
    const lines = 'tokens: 1200\ntokensDelta: 5\nmax_tokens=300\n"tokens": 7\nsecrets: 2\ncookies: 3\nthe api key is missing\nthe secret is out\nnpm_config_registry\nrun task-2026-12-22-openrig-screens\nrisk-assessment-of-everything\nUnexpected token \'<\' in JSON\nmonkey=1 ?keys=2\nno credentials here';
    expect(await textOf(lines)).toBe(lines);
  });

  it('cleans the worst shapes known in good time', async () => {
    for (const unit of ['x', `a@${'a'.repeat(490)} `, `${'eyJ'.repeat(160)} `, 'token: ', 'token ', 'token=token ', 'token   ', 'token "', 'cookie ', `${'sk-'.repeat(160)} `, '?key=']) {
      const t = Date.now();
      await textOf(unit.repeat(Math.ceil((300 * 1024) / unit.length)));
      expect(Date.now() - t).toBeLessThan(5000);
    }
  }, 30_000);

  it('keeps 256 KiB at most, its end, once masked', async () => {
    const got = await textOf('token a '.repeat(40 * 1024) + 'é the end');
    expect(Buffer.byteLength(got)).toBeLessThanOrEqual(256 * 1024);
    expect(Buffer.byteLength(got)).toBeGreaterThan(255 * 1024);
    expect(got.endsWith('é the end')).toBe(true);
    expect(got).not.toContain('�');
  });

  it('reads once for two askers at the same time, and again afterwards', async () => {
    const infra = service('a\n');
    const first = infra.log(), second = infra.log();
    expect(second).toBe(first);
    expect(await first).toEqual({ text: 'a' });
    expect(infra.log()).not.toBe(first);
  });

  it('writes the home as ~', async () => {
    expect(await textOf('read /srv/me/.openrig/x', '/srv/me')).toBe('read ~/.openrig/x');
  });

  it('says missing without a file, and nothing for an empty one', async () => {
    expect(await read()).toEqual({ error: 'missing' });
    expect(await read('')).toEqual({ text: '' });
  });

  it('leaves out an unbroken run too long to be searched for secrets in good time', async () => {
    expect(await textOf(`before ${'x'.repeat(501)} after\nnext`)).toBe('before …\nnext');
    expect(await textOf(`before ${'x'.repeat(500)} after`)).toBe(`before ${'x'.repeat(500)} after`);
  });

  it('reads the end only: a line cut at its start is dropped, unless it is the only one', async () => {
    const max = 256 * 1024;
    const one = await textOf('x'.repeat(300 * 1024) + '\n');
    expect(one.length).toBeGreaterThan(0);
    expect(Buffer.byteLength(one)).toBeLessThanOrEqual(max);
    expect(await textOf(`${'x'.repeat(300 * 1024)}\nlast\n`)).toBe('last');
    // The cut falls inside a two-byte character.
    const cut = await textOf('é '.repeat(100 * 1024) + 'ab');
    expect(cut).not.toContain('�');
    expect(cut.endsWith('é ab')).toBe(true);
    expect(Buffer.byteLength(cut)).toBeLessThanOrEqual(max);
  });
});
