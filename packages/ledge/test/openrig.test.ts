import { describe, it, expect, vi } from 'vitest';
import { delimiter } from 'node:path';
import { OpenRigActionSchema, OpenRigStateSchema, parseClientMessage } from '@ledge/protocol';
import { createOpenRig, readRow, toSeat, ROW_TTL_MS, failure, findRig, rigEnv, stripAnsi, planAction, readState, showCommand, type RigRun } from '../src/daemon/openrig.js';
import { linuxOnly } from './platform.js';

// What OpenRig 0.6.14 printed on 2026-11-02, daemon started with --no-kernel (trimmed to the fields Ledge reads, plus a few it ignores).
const STATUS = {
  daemon: { state: 'running', reachable: true, pid: 382882, port: 7433, healthy: true },
  kernel: { state: 'skipped', lastBootFailure: null },
  workspaceRoot: { value: '/home/u/openrigdev', source: 'file' },
  rigs: [{ id: '01K', name: 'kernel', nodeCount: 4 }], cmux: { available: false }
};
const STOPPED = { daemon: { state: 'stopped', reachable: false, message: 'Daemon not running.', lifecycle: { kind: 'clean-shutdown' } }, kernel: null, rigs: null };
const PS = [
  { rigId: '01E', name: 'epic-split', rigName: 'epic-split', nodeCount: 3, runningCount: 0, status: 'stopped', lifecycleState: 'recoverable', uptime: null, latestSnapshot: '2d 18h ago', isArchived: false, attentionCount: 0 },
  { rigId: '01K', name: 'kernel', rigName: 'kernel', nodeCount: 4, runningCount: 0, status: 'stopped', lifecycleState: 'recoverable', uptime: null, latestSnapshot: '2d 18h ago', isArchived: false, attentionCount: 0 },
  { rigId: '01S', name: 'starter', nodeCount: 2, runningCount: 2, status: 'running', lifecycleState: 'running', uptime: '2h 12m', latestSnapshot: '5m ago', attentionCount: 1 },
  { rigId: '01A', name: 'old', nodeCount: 1, status: 'stopped', isArchived: true }
];
const NODES = [
  { rigId: '01S', rigName: 'starter', logicalId: 'dev.build', canonicalSessionName: 'dev-build@starter', runtime: 'claude-code', model: 'opus', sessionStatus: 'running', lifecycleState: 'running', agentActivity: { state: 'running' }, assignedWorkCount: 2, intentionallyStopped: false },
  { rigId: '01S', rigName: 'starter', logicalId: 'dev.review', canonicalSessionName: 'dev-review@starter', runtime: 'codex', model: null, sessionStatus: 'running', lifecycleState: 'running', agentActivity: { state: 'idle' }, assignedWorkCount: 0, intentionallyStopped: false },
  { rigId: '01E', logicalId: 'analysis.analyst', canonicalSessionName: 'analysis-analyst@epic-split', runtime: 'claude-code', model: null, sessionStatus: 'detached', lifecycleState: 'recoverable', agentActivity: { state: 'unknown' }, intentionallyStopped: true },
  { rigId: '01E', logicalId: 'broken' }
];
const AT = '2026-11-02T09:00:00.000Z';

describe('OpenRig state', () => {
  it('reads the daemon, the kernel and the rigs with their seats, archived rigs left out, the kernel last', () => {
    const s = readState({ status: STATUS, rigs: PS, nodes: NODES, version: '0.6.14', at: AT });
    expect(OpenRigStateSchema.parse(s)).toEqual(s);
    expect(s.daemon).toEqual({ state: 'running', pid: 382882, port: 7433 });
    expect(s.kernel.state).toBe('skipped');
    expect(s.rigs.map(r => r.name)).toEqual(['epic-split', 'starter', 'kernel']);
    const starter = s.rigs.find(r => r.name === 'starter')!;
    expect(starter).toMatchObject({ status: 'running', seats: 2, running: 2, attention: 1, uptime: '2h 12m', snapshot: '5m ago' });
    expect(starter.nodes[0]).toEqual({ logicalId: 'dev.build', session: 'dev-build@starter', runtime: 'claude-code', model: 'opus', sessionStatus: 'running', lifecycleState: 'running', activity: 'running', stopped: false, work: 2 });
    // A seat without a session name is not a seat Ledge can show.
    expect(s.rigs.find(r => r.name === 'epic-split')!.nodes).toHaveLength(1);
    expect(s.rigs.find(r => r.name === 'epic-split')!.nodes[0]!.stopped).toBe(true);
  });
  it('the kernel: ready when its rig runs, stopped when it does not, absent with no such rig, stopped with the daemon', () => {
    const running = PS.map(r => (r.name === 'kernel' ? { ...r, status: 'running', runningCount: 4 } : r));
    expect(readState({ status: { daemon: STATUS.daemon, kernel: { state: 'ready' } }, rigs: running, at: AT }).kernel.state).toBe('ready');
    expect(readState({ status: { daemon: STATUS.daemon, kernel: {} }, rigs: PS, at: AT }).kernel.state).toBe('stopped');
    expect(readState({ status: { daemon: STATUS.daemon }, rigs: PS.filter(r => r.name !== 'kernel'), at: AT }).kernel.state).toBe('absent');
    expect(readState({ status: STOPPED, at: AT }).kernel.state).toBe('stopped');
  });
  it('OpenRig 0.7: `rig status` says kernel.state "skipped" while the kernel runs; the running `kernel` rig in `rig ps` wins', () => {
    const running = PS.map(r => (r.name === 'kernel' ? { ...r, status: 'running', runningCount: 4 } : r));
    expect(STATUS.kernel.state).toBe('skipped');
    expect(readState({ status: STATUS, rigs: running, at: AT }).kernel.state).toBe('ready');
  });
  it('a stopped daemon: its message, no pid, no rigs even if some were printed', () => {
    const s = readState({ status: STOPPED, rigs: PS, at: AT });
    expect(s.daemon).toEqual({ state: 'stopped', message: 'Daemon not running.' });
    expect(s.rigs).toEqual([]);
  });
  it('anything that is not OpenRig JSON reads as an unknown daemon, never a throw', () => {
    for (const status of [undefined, null, 'x', [], { daemon: 'up' }]) expect(readState({ status, at: AT }).daemon.state).toBe('unknown');
  });
});

describe('OpenRig actions', () => {
  it('each action is the rig commands the mockup shows', () => {
    const cmds = (a: unknown) => planAction(OpenRigActionSchema.parse(a)).map(showCommand);
    expect(cmds({ kind: 'daemon.start' })).toEqual(['rig daemon start']);
    expect(cmds({ kind: 'daemon.start', restore: 'last' })).toEqual(['rig start --last']);
    expect(cmds({ kind: 'daemon.start', noKernel: true })).toEqual(['rig daemon start --no-kernel']);
    expect(cmds({ kind: 'daemon.restart', restore: 'last' })).toEqual(['rig daemon stop', 'rig start --last']);
    expect(cmds({ kind: 'kernel.stop' })).toEqual(['rig down kernel']);
    expect(cmds({ kind: 'kernel.restart' })).toEqual(['rig down kernel --snapshot', 'rig up kernel --existing --yes']);
    expect(cmds({ kind: 'rig.start', rig: 'starter' })).toEqual(['rig up starter --existing --yes']);
    expect(cmds({ kind: 'rig.stop', rig: 'starter', snapshot: true, force: true })).toEqual(['rig down starter --snapshot --force']);
    expect(cmds({ kind: 'rig.restart', rig: 'starter' })).toEqual(['rig down starter --snapshot', 'rig up starter --existing --yes']);
  });
  it('a rig name that rig would read as a flag never reaches it', () => {
    expect(OpenRigActionSchema.safeParse({ kind: 'rig.stop', rig: '--delete' }).success).toBe(false);
    expect(OpenRigActionSchema.safeParse({ kind: 'rig.stop', rig: 'a b' }).success).toBe(false);
    expect(() => parseClientMessage({ type: 'openrig.act', requestId: 'r', action: { kind: 'rig.start', rig: '-x' } })).toThrow();
    expect(parseClientMessage({ type: 'openrig.status', requestId: 'r', machineId: 'ec2' })).toMatchObject({ type: 'openrig.status' });
  });
  it('why a command failed: its JSON error, else its last line, else its exit code', () => {
    expect(failure({ code: 1, stdout: '{"error":"rig not found"}', stderr: '' })).toBe('rig not found');
    expect(failure({ code: 1, stdout: 'starting\n', stderr: 'boom\nError: Daemon not running.\n' })).toBe('starting');
    expect(failure({ code: 1, stdout: '', stderr: 'boom\nError: Daemon not running.\n\n' })).toBe('Error: Daemon not running.');
    expect(failure({ code: 3, stdout: '', stderr: '' })).toBe('exit 3');
  });
});

/** A fake `rig`: answers by its first arguments, records every call. */
function fakeRig(answers: Record<string, { code: number | null; stdout?: string; stderr?: string }>, hold?: Promise<void>) {
  const calls: string[] = [];
  const run: RigRun = async args => {
    const key = args.filter(a => a !== '--json').join(' ');
    calls.push(key);
    if (hold && args[0] === 'up') await hold;
    const a = answers[key] ?? Object.entries(answers).find(([k]) => key.startsWith(k))?.[1] ?? { code: 0 };
    return { code: a.code, stdout: a.stdout ?? '', stderr: a.stderr ?? '' };
  };
  return { run, calls };
}

describe('createOpenRig', () => {
  it('reads status, version and both ps listings while the daemon runs, and keeps the read for a moment', async () => {
    let t = 0;
    const { run, calls } = fakeRig({ 'status': { code: 0, stdout: JSON.stringify(STATUS) }, '--version': { code: 0, stdout: '0.6.14 (df1c1517)\n' }, 'ps -A': { code: 0 }, 'ps': { code: 0, stdout: JSON.stringify(PS) }, 'ps --nodes -A': { code: 0, stdout: JSON.stringify(NODES) } });
    const rig = createOpenRig({ run, now: () => t });
    const s = await rig.state();
    expect(s).toMatchObject({ installed: true, version: '0.6.14' });
    expect(s.rigs).toHaveLength(3);
    expect(calls.sort()).toEqual(['--version', 'config get agents.operator_session', 'ps', 'ps --nodes -A', 'status'].sort());
    t = 1000; await rig.state(); expect(calls).toHaveLength(5);
    t = 5000; await rig.state(); expect(calls.filter(c => c === 'status')).toHaveLength(2);
    // The version is asked once.
    expect(calls.filter(c => c === '--version')).toHaveLength(1);
  });
  it('a read asked for as fresh begins after the ask, and one from before a change is not kept', async () => {
    let version = '0.8.1', held: (() => void) | undefined, hold = false;
    const run: RigRun = async args => {
      const said = args[0] === '--version' ? version : args[0] === 'status' ? JSON.stringify(STATUS) : '[]';
      if (hold && args[0] === '--version') await new Promise<void>(r => { held = r; });
      return { code: 0, stdout: said, stderr: '' };
    };
    let t = 0;
    const rig = createOpenRig({ run, now: () => t });
    hold = true;
    const before = rig.state();
    await vi.waitFor(() => expect(held).toBeDefined());
    // An update ends while that read is under way.
    await rig.exclusive!(async () => { version = '0.8.3'; });
    const after = rig.state(true), same = rig.state(true), plain = rig.state();
    hold = false; held!();
    expect((await before).version).toBe('0.8.1');
    expect((await after).version).toBe('0.8.3');
    expect(await same).toBe(await after);
    expect(await plain).toBe(await after);
    expect((await rig.state()).version).toBe('0.8.3');
  });
  it('OpenRig\'s version is asked again during an update, and at once after it', async () => {
    let version = '0.8.1', t = 0;
    const run: RigRun = async args => ({ code: 0, stdout: args[0] === '--version' ? version : args[0] === 'status' ? JSON.stringify(STATUS) : '[]', stderr: '' });
    const rig = createOpenRig({ run, now: () => t });
    expect((await rig.state()).version).toBe('0.8.1');
    await rig.exclusive!(async () => {
      version = '0.8.3'; t += 3000;
      expect((await rig.state()).version).toBe('0.8.3');
      version = '0.8.4';
    });
    expect((await rig.state()).version).toBe('0.8.4');
  });
  it('the last rigs come back although the start said no, when OpenRig runs all the same (Studio is late)', async () => {
    const SILENT = { ...STATUS, daemon: { ...STATUS.daemon, reachable: false } };
    for (const [status, runs] of [[STATUS, true], [STOPPED, false], [SILENT, false]] as const) {
      const { run, calls } = fakeRig({ status: { code: 0, stdout: JSON.stringify(status) }, 'start --last': { code: 0 } });
      const rig = createOpenRig({ run, daemon: { start: async () => ({ code: 1, stdout: '', stderr: 'Studio is late' }), stop: async () => ({ code: 0, stdout: '', stderr: '' }) } });
      expect(await rig.act({ kind: 'daemon.start', restore: 'last' })).toMatchObject(runs ? { ok: true } : { ok: false, error: 'Studio is late' });
      expect(calls.includes('start --last')).toBe(runs);
    }
  });
  it('an OpenRig too slow for `rig status`\'s 5 s check (`unverified`) keeps the port of the same process, so its readers still try it', async () => {
    // What `rig status --json` prints when its health check did not answer in time (OpenRig 0.8.4): no port.
    const UNVERIFIED = { daemon: { state: 'unverified', reachable: null, message: 'OpenRig could not confirm the daemon', pid: STATUS.daemon.pid }, kernel: null, rigs: null };
    let t = 0;
    const answers: Record<string, { code: number | null; stdout?: string }> = { 'status': { code: 0, stdout: JSON.stringify(STATUS) }, '--version': { code: 0, stdout: '0.8.4' }, 'ps': { code: 0, stdout: JSON.stringify(PS) }, 'ps --nodes -A': { code: 0, stdout: JSON.stringify(NODES) } };
    const rig = createOpenRig({ run: fakeRig(answers).run, now: () => t });
    expect((await rig.state()).daemon).toEqual({ state: 'running', pid: STATUS.daemon.pid, port: 7433 });
    answers.status = { code: 0, stdout: JSON.stringify(UNVERIFIED) };
    t += 5000;
    expect((await rig.state()).daemon).toEqual({ state: 'running', pid: STATUS.daemon.pid, port: 7433 });
    // Another process, or none named, keeps nothing: that is not the OpenRig whose port Ledge knew.
    for (const daemon of [{ ...UNVERIFIED.daemon, pid: 999 }, { state: 'unverified', reachable: null }]) {
      answers.status = { code: 0, stdout: JSON.stringify({ ...UNVERIFIED, daemon }) };
      t += 5000;
      const s = await rig.state();
      expect(s.daemon.state, JSON.stringify(daemon)).toBe('unknown');
      expect(s.daemon.port).toBeUndefined();
    }
    // Nor does a stop it confirmed, even for the same pid read before.
    answers.status = { code: 0, stdout: JSON.stringify(STATUS) };
    t += 5000; await rig.state();
    answers.status = { code: 0, stdout: JSON.stringify(STOPPED) };
    t += 5000; expect((await rig.state()).daemon.state).toBe('stopped');
    answers.status = { code: 0, stdout: JSON.stringify(UNVERIFIED) };
    t += 5000; expect((await rig.state()).daemon.state).toBe('unknown');
  });
  it('a running OpenRig whose health check did not answer (`healthy: false`, `reachable: null`) is running, with its port', () => {
    const slow = { daemon: { state: 'running', reachable: null, pid: STATUS.daemon.pid, port: 7433, healthy: false, reason: 'unresponsive' }, kernel: null, rigs: null };
    expect(readState({ status: slow, at: AT }).daemon).toEqual({ state: 'running', pid: STATUS.daemon.pid, port: 7433 });
  });
  it('a stopped daemon is read from status alone', async () => {
    const { run, calls } = fakeRig({ 'status': { code: 0, stdout: JSON.stringify(STOPPED) }, '--version': { code: 0, stdout: '0.6.14' } });
    expect((await createOpenRig({ run }).state()).daemon.state).toBe('stopped');
    expect(calls).not.toContain('ps');
  });
  it('no rig command on the machine: not installed', async () => {
    const { run } = fakeRig({ 'status': { code: null }, 'daemon': { code: null } });
    expect(await createOpenRig({ run }).state()).toMatchObject({ installed: false, rigs: [] });
    expect((await createOpenRig({ run }).act({ kind: 'daemon.start' })).error).toBe('not_installed');
  });
  it('an action runs its commands in order; the first failure stops it and says why', async () => {
    const ok = fakeRig({});
    expect(await createOpenRig({ run: ok.run }).act({ kind: 'rig.restart', rig: 'starter' })).toMatchObject({ ok: true, commands: ['rig down starter --snapshot', 'rig up starter --existing --yes'] });
    expect(ok.calls).toEqual(['down starter --snapshot', 'up starter --existing --yes']);
    const bad = fakeRig({ 'down': { code: 1, stderr: 'Error: rig starter is busy' } });
    const r = await createOpenRig({ run: bad.run }).act({ kind: 'rig.restart', rig: 'starter' });
    expect(r).toMatchObject({ ok: false, error: 'Error: rig starter is busy' });
    expect(bad.calls).toEqual(['down starter --snapshot']);
  });
  it('one action at a time: a second one is refused busy, and the next read is fresh', async () => {
    let release!: () => void; const hold = new Promise<void>(r => { release = r; });
    let t = 0;
    const { run, calls } = fakeRig({ 'status': { code: 0, stdout: JSON.stringify(STOPPED) }, '--version': { code: 0, stdout: '1' } }, hold);
    const rig = createOpenRig({ run, now: () => t });
    await rig.state();
    const first = rig.act({ kind: 'rig.start', rig: 'starter' });
    expect(await rig.act({ kind: 'rig.stop', rig: 'starter' })).toMatchObject({ ok: false, error: 'busy' });
    release(); expect((await first).ok).toBe(true);
    await rig.state();
    expect(calls.filter(c => c === 'status')).toHaveLength(2);
  });
});

describe('findRig', () => {
  const home = '/h';
  const at = (...files: string[]) => (p: string) => files.includes(p);
  linuxOnly('hidden-in-native')('the PATH first, then the newest nvm Node (fish, then bash), then volta and npm', () => {
    const list = (dir: string) => (dir === '/h/.local/share/nvm' ? ['v22.1.0', 'v26.7.0', 'v9.0.0'] : dir === '/h/.nvm/versions/node' ? ['v24.0.0'] : []);
    expect(findRig({ HOME: home, PATH: '/usr/bin:/opt/rig' }, at('/opt/rig/rig', '/h/.local/share/nvm/v26.7.0/bin/rig'), list)).toBe('/opt/rig');
    expect(findRig({ HOME: home, PATH: '/usr/bin' }, at('/h/.local/share/nvm/v22.1.0/bin/rig', '/h/.local/share/nvm/v26.7.0/bin/rig'), list)).toBe('/h/.local/share/nvm/v26.7.0/bin');
    expect(findRig({ HOME: home, PATH: '/usr/bin' }, at('/h/.nvm/versions/node/v24.0.0/bin/rig'), list)).toBe('/h/.nvm/versions/node/v24.0.0/bin');
    expect(findRig({ HOME: home, PATH: '' }, at('/h/.volta/bin/rig'), () => [])).toBe('/h/.volta/bin');
    expect(findRig({ HOME: home, PATH: '/usr/bin' }, at(), list)).toBeNull();
  });
  it('native Windows: none, without a look, even where npm left its `rig` script', () => {
    const looked: string[] = [];
    expect(findRig({ PATH: 'C:\\npm', HOME: 'C:\\Users\\po' }, p => { looked.push(p); return true; }, d => { looked.push(d); return ['v24.0.0']; }, 'win32')).toBeNull();
    expect(looked).toEqual([]);
  });
});

describe('rigEnv and stripAnsi', () => {
  it('rig gets no colour-off variable: the daemon it may start hands its environment to every seat', () => {
    const e = rigEnv({ HOME: '/h', PATH: '/usr/bin', COLORTERM: 'truecolor' }, '/opt/rig');
    expect(e.PATH).toBe(`/opt/rig${delimiter}/usr/bin`);
    expect(e.COLORTERM).toBe('truecolor');
    for (const k of ['NO_COLOR', 'CLICOLOR', 'FORCE_COLOR']) expect(e).not.toHaveProperty(k);
  });
  it('its output loses colours, styles, titles and links', () => {
    expect(stripAnsi('\u001b[1;32mok\u001b[0m \u001b]0;title\u0007\u001b]8;;https://x\u001b\\link\u001b]8;;\u001b\\ {"a":1}')).toBe('ok link {"a":1}');
    expect(stripAnsi('plain')).toBe('plain');
  });
});

describe('routedTmux', () => {
  it('a seat (`pod-member@rig`) goes to the default server, everything else to Ledge\'s; the list is both', async () => {
    const { routedTmux } = await import('../src/tmux.js');
    const calls: string[] = [];
    const fake = (who: string, list: string[] | Error) => ({
      newSession: async () => { calls.push(`${who}:new`); }, sendText: async (n: string) => { calls.push(`${who}:text:${n}`); }, sendKeys: async (n: string) => { calls.push(`${who}:keys:${n}`); },
      capture: async (n: string) => `${who}:${n}`, hasSession: async () => true, killSession: async (n: string) => { calls.push(`${who}:kill:${n}`); },
      setOption: async () => {}, attachArgs: (n: string) => [who, n], controlArgs: (n: string) => [who, '-C', n],
      listSessions: async () => { if (list instanceof Error) throw list; return list; }
    });
    const t = routedTmux(fake('ledge', ['ledge-a']), fake('default', ['dev-build@starter', 'my-own-shell']));
    await t.sendText('dev-build@starter', 'x'); await t.sendKeys('ledge-a', ['C-c']);
    expect(calls).toEqual(['default:text:dev-build@starter', 'ledge:keys:ledge-a']);
    expect(await t.capture('dev-build@starter', 5)).toBe('default:dev-build@starter');
    expect(t.attachArgs('dev-build@starter')).toEqual(['default', 'dev-build@starter']);
    // The control client of a seat attaches on the seat's own server, Ledge's sessions on Ledge's.
    expect(t.controlArgs?.('dev-build@starter')).toEqual(['default', '-C', 'dev-build@starter']);
    expect(t.controlArgs?.('ledge-a')).toEqual(['ledge', '-C', 'ledge-a']);
    expect(await t.listSessions()).toEqual(['ledge-a', 'dev-build@starter']);
    const down = routedTmux(fake('ledge', ['ledge-a']), fake('default', new Error('no server')));
    expect(await down.listSessions()).toEqual(['ledge-a']);
  });
});

describe('a seat\'s settings', () => {
  const cmds = (a: unknown) => planAction(OpenRigActionSchema.parse(a)).map(showCommand);
  it('another harness moves the seat now, model and effort going with it; the plan first with --dry-run', () => {
    expect(cmds({ kind: 'seat.set', seat: 'operator-agent@kernel', runtime: 'claude-code', model: 'opus', effort: 'high' }))
      .toEqual(['rig seat set-runtime operator-agent@kernel --runtime claude-code --model opus --effort high --reason Ledge']);
    expect(cmds({ kind: 'seat.set', seat: 'operator-agent@kernel', runtime: 'claude-code', dryRun: true }))
      .toEqual(['rig seat set-runtime operator-agent@kernel --runtime claude-code --dry-run --reason Ledge']);
  });
  it('without a harness change, model, effort and permissions are saved for the next resume', () => {
    expect(cmds({ kind: 'seat.set', seat: 'dev-build@starter', model: 'sonnet', effort: 'low', permissions: 'auto' })).toEqual([
      'rig seat set-model dev-build@starter --model sonnet --reason Ledge --operator ledge@external',
      'rig seat set-effort dev-build@starter --effort low --reason Ledge --operator ledge@external',
      'rig seat set-permissions dev-build@starter --mode auto --reason Ledge --operator ledge@external'
    ]);
  });
  it('a seat, a model or a mode rig would read as a flag never passes', () => {
    expect(OpenRigActionSchema.safeParse({ kind: 'seat.set', seat: '--x', model: 'opus' }).success).toBe(false);
    expect(OpenRigActionSchema.safeParse({ kind: 'seat.set', seat: 'a-b@c', model: '-opus' }).success).toBe(false);
    expect(OpenRigActionSchema.safeParse({ kind: 'seat.set', seat: 'a-b@c', permissions: 'root' }).success).toBe(false);
  });
});

describe('a queue row for an OpenRig task card', () => {
  // `rig queue show <id> --json` (0.7.7), trimmed to the fields Ledge reads.
  const ROW = { qitemId: 'qitem-20261102205801-ae61eb9d7f1f4b49', state: 'handed-off', summary: 'Build NSIS Windows de l\'overlay final', sourceSession: 'pilot-lead@ledge-dev-2',
    destinationSession: 'dev-back@ledge-dev-2', handedOffTo: 'pilot-lead@ledge-dev-2', blockedOn: null, tsCreated: '2026-11-02T20:58:01.114Z', tsUpdated: '2026-11-02T21:05:00.000Z',
    claimedAt: '2026-11-02T20:58:12.489Z', pickup: { state: 'working' } };
  const ID = ROW.qitemId;
  it('reads a row', () => {
    expect(readRow(JSON.stringify(ROW), 'now')).toEqual({ id: ID, state: 'handed-off', summary: 'Build NSIS Windows de l\'overlay final', from: 'pilot-lead@ledge-dev-2', to: 'dev-back@ledge-dev-2',
      handedOffTo: 'pilot-lead@ledge-dev-2', createdAt: '2026-11-02T20:58:01.114Z', claimedAt: '2026-11-02T20:58:12.489Z', updatedAt: '2026-11-02T21:05:00.000Z', at: 'now' });
    expect(readRow('{"error":"x"}', 'now')).toBeUndefined();
    expect(readRow('not json', 'now')).toBeUndefined();
    expect(readRow(JSON.stringify({ ...ROW, qitemId: '--flag' }), 'now')).toBeUndefined();
  });
  it('asks rig once per cadence and row, and says why not', async () => {
    let t = 0;
    const { run, calls } = fakeRig({ [`queue show ${ID}`]: { code: 0, stdout: JSON.stringify(ROW) },
      'queue show qitem-missing': { code: 1, stdout: '{"error":"qitem_not_found","hint":"Queue item was not found"}' } });
    const rig = createOpenRig({ run, now: () => t });
    const [a, b] = await Promise.all([rig.row(ID), rig.row(ID)]);
    expect(a.row?.state).toBe('handed-off'); expect(b).toBe(a);
    expect(calls).toEqual([`queue show ${ID}`]);
    t = ROW_TTL_MS - 1; await rig.row(ID); expect(calls).toHaveLength(1);
    t = ROW_TTL_MS; await rig.row(ID); expect(calls).toHaveLength(2);
    expect(await rig.row('qitem-missing')).toEqual({ error: 'not_found' });
    expect(await createOpenRig({ run: fakeRig({ queue: { code: null } }).run }).row(ID)).toEqual({ error: 'not_installed' });
    expect(await createOpenRig({ run: fakeRig({ queue: { code: 1, stderr: 'Error: Daemon not running.' } }).run }).row(ID)).toEqual({ error: 'daemon_stopped' });
    expect(await createOpenRig({ run: fakeRig({ queue: { code: 0, stdout: '[]' } }).run }).row(ID)).toEqual({ error: 'failed' });
  });
});

describe('daemon start, seat attention, spec path', () => {
  const ok = (j: unknown) => ({ code: 0, stdout: JSON.stringify(j), stderr: '' });
  const rigRun = (status: unknown = STATUS, nodes: unknown[] = NODES): RigRun => async args => {
    const a = args.join(' ');
    if (a === 'status --json') return ok(status);
    if (a === '--version') return { code: 0, stdout: '0.7.7\n', stderr: '' };
    if (a === 'ps --json') return ok(PS);
    if (a === 'ps --nodes -A --json') return ok(nodes);
    return { code: 1, stdout: '', stderr: 'unexpected' };
  };
  const STARTED = '2026-11-08T08:00:00.000Z';

  it('readState puts the started-at it is given in the daemon, only while it runs', () => {
    expect(readState({ status: STATUS, startedAt: STARTED, at: AT }).daemon).toEqual({ state: 'running', pid: 382882, port: 7433, startedAt: STARTED });
    expect(readState({ status: STATUS, at: AT }).daemon).not.toHaveProperty('startedAt');
    expect(readState({ status: STOPPED, startedAt: STARTED, at: AT }).daemon).not.toHaveProperty('startedAt');
    const s = readState({ status: STATUS, startedAt: STARTED, at: AT });
    expect(OpenRigStateSchema.parse(s)).toEqual(s);
  });
  it('state() reads startedAt from daemon.json when its pid is the running daemon\'s', async () => {
    const rig = createOpenRig({ run: rigRun(), daemonRecord: async () => ({ pid: 382882, port: 7433, host: '127.0.0.1', db: '/x', startedAt: STARTED }) });
    expect((await rig.state()).daemon.startedAt).toBe(STARTED);
  });
  it('a record of another pid (stale), without a startedAt, or unreadable, gives nothing', async () => {
    for (const record of [{ pid: 1, startedAt: STARTED }, { pid: 382882 }, { pid: 382882, startedAt: 5 }, 'junk', null]) {
      const rig = createOpenRig({ run: rigRun(), daemonRecord: async () => record });
      expect((await rig.state()).daemon).not.toHaveProperty('startedAt');
    }
    const boom = createOpenRig({ run: rigRun(), daemonRecord: async () => { throw new Error('ENOENT'); } });
    expect((await boom.state()).daemon).not.toHaveProperty('startedAt');
  });
  it('a stopped daemon never reads the record', async () => {
    let read = 0;
    const rig = createOpenRig({ run: rigRun(STOPPED), daemonRecord: async () => { read++; return { pid: 382882, startedAt: STARTED }; } });
    expect((await rig.state()).daemon).not.toHaveProperty('startedAt');
    expect(read).toBe(0);
  });

  it.each([
    ['claude-code', 'claude-sonnet-5-6', 'claude-opus-5-6', 'claude-opus-5-6'], ['codex', 'gpt-6.1-sol', 'gpt-6.1-terra', 'gpt-6.1-terra'],
    ['claude-code', 'claude-opus-5-6', 'claude-opus-5-6', undefined], ['claude-code', 'claude-opus-5-6[1m]', 'claude-opus-5-6', undefined], ['claude-code', 'claude-haiku-4-5', 'claude-haiku-4-5-20251001', undefined],
    ['claude-code', 'global.anthropic.claude-opus-5-6', 'claude-opus-5-6', undefined],
    // What an alias stands for is Claude Code's to say, and a seat without a saved model runs its own default.
    ['claude-code', 'opus', 'claude-opus-5-6', undefined], ['claude-code', null, 'claude-opus-5-6', undefined]
  ])('toSeat: on %s, saved %s and seen on %s, it runs on %s', (runtime, model, seen, want) => {
    const raw = { logicalId: 'dev.a', canonicalSessionName: 'dev-a@t', runtime, model };
    const got = toSeat({ ...raw, modelObservation: [seen, 'claude-assistant-response', '2026-12-22T23:22:55.252Z'] })!;
    expect([got.model, got.runningModel]).toEqual([model, want]);
    // The compact list of 0.8.1: a triple once the model is seen, else null or the reason why not.
    for (const modelObservation of [undefined, null, [], { status: 'unknown', reason: 'record-predates-current-occupant' }]) expect(toSeat({ ...raw, modelObservation })).not.toHaveProperty('runningModel');
  });

  it('toSeat: attention is needsAttention when it is a boolean', () => {
    const base = NODES[0]!;
    expect(toSeat({ ...base, needsAttention: true })!.attention).toBe(true);
    expect(toSeat({ ...base, needsAttention: false })!.attention).toBe(false);
    expect(toSeat(base)).not.toHaveProperty('attention');
    expect(toSeat({ ...base, needsAttention: 'yes' })).not.toHaveProperty('attention');
  });

  linuxOnly('hidden-in-native')('specPath: the spec Ledge composed for a rig, else the folder marker of a library spec launched under another name, else nothing', async () => {
    const files: Record<string, string> = {
      '/h/.ledge/rigs/starter/rig.yaml': 'pods: []',
      '/h/.ledge/rigs/epic-split/source.json': JSON.stringify({ path: '/lib/epic/rig.yaml' }),
      '/lib/epic/rig.yaml': 'pods: []'
    };
    const fs = { read: async (p: string) => { if (p in files) return files[p]!; throw new Error('ENOENT'); }, exists: (p: string) => p in files, copyDir: async () => {}, write: async () => {} };
    const rig = createOpenRig({ run: rigRun(), fs, home: '/h', rigsDir: '/h/.ledge/rigs', daemonRecord: async () => undefined, http: async () => undefined });
    const st = await rig.state();
    expect(st.rigs.find(r => r.name === 'starter')!.specPath).toBe('/h/.ledge/rigs/starter/rig.yaml');
    expect(st.rigs.find(r => r.name === 'epic-split')!.specPath).toBe('/lib/epic/rig.yaml');
    expect(st.rigs.find(r => r.name === 'kernel')).not.toHaveProperty('specPath');
    expect(OpenRigStateSchema.parse(st)).toEqual(st);
  });
});

describe('the coordinator (#163)', () => {
  const RECEIVER = 'config get agents.operator_session';
  const LEDGE_PS = [...PS, { rigId: '01L', name: 'ledge', nodeCount: 1, runningCount: 1, status: 'running', lifecycleState: 'running', uptime: '1m', latestSnapshot: null, attentionCount: 0 }];
  const LEDGE_NODES = [...NODES, { rigId: '01L', rigName: 'ledge', logicalId: 'coord.agent', canonicalSessionName: 'coord-agent@ledge', runtime: 'claude-code', model: 'claude-opus-5-5', sessionStatus: 'running', lifecycleState: 'running', agentActivity: { state: 'idle' }, assignedWorkCount: 0, intentionallyStopped: false }];
  const running = (more: Record<string, { code: number | null; stdout?: string; stderr?: string }> = {}) => fakeRig({
    'status': { code: 0, stdout: JSON.stringify(STATUS) }, '--version': { code: 0, stdout: '0.8.1' }, 'ps --nodes -A': { code: 0, stdout: JSON.stringify(NODES) }, 'ps': { code: 0, stdout: JSON.stringify(PS) }, ...more
  });
  const quiet = { daemonRecord: async () => undefined };
  const row = (id: string, state = 'pending') => ({ qitemId: id, state, sourceSession: 'ledge@external', destinationSession: 'operator-agent@kernel', tsCreated: '2026-12-21T09:00:00Z', summary: 's' });
  const MAX_ROWS = '/api/queue/list?state=pending,in-progress,blocked&destinationSession=operator-agent@kernel';
  const CHECK = 'queue create --source ledge@external --destination coord-agent@ledge --summary Ledge : essai du coordinateur --body Ledge vérifie que le coordinateur reçoit les demandes. Réponds en passant cette ligne à done. --tags ledge-check';
  async function rigsDir() { const { mkdtemp } = await import('node:fs/promises'); const { tmpdir } = await import('node:os'); const { join } = await import('node:path'); return mkdtemp(join(tmpdir(), 'ledge-coord-')); }
  /** An `http` that answers Max's rows and the check row, `in-progress` from its `pendingReads + 1`-th read. */
  function api(rows: unknown[], pendingReads = 1) {
    const paths: string[] = []; let reads = 0;
    const http = async (path: string) => {
      paths.push(path);
      if (path === MAX_ROWS) return rows;
      if (path === '/api/queue/qitem-check1') return { ...row('qitem-check1'), state: ++reads > pendingReads ? 'in-progress' : 'pending' };
      return undefined;
    };
    return { http, paths };
  }
  const created = { code: 0, stdout: `note\n${JSON.stringify({ qitemId: 'qitem-check1', state: 'pending' })}` };
  const COORD_ROWS = '/api/queue/list?state=pending,in-progress,blocked&destinationSession=coord-agent@ledge';
  const coordRow = (id: string, state = 'pending') => ({ ...row(id, state), destinationSession: 'coord-agent@ledge' });
  /** An `http` that answers the coordinator's open rows. */
  const coordApi = (rows: unknown[]) => { const paths: string[] = []; return { paths, http: async (path: string) => { paths.push(path); return path === COORD_ROWS ? rows : undefined; } }; };

  it('the receiver comes from rig config get', async () => {
    const set = running({ [RECEIVER]: { code: 0, stdout: 'coord-agent@ledge\n' } });
    expect((await createOpenRig({ run: set.run, ...quiet }).state()).receiver).toBe('coord-agent@ledge');
    const empty = running({ [RECEIVER]: { code: 0, stdout: '' } });
    expect((await createOpenRig({ run: empty.run, ...quiet }).state()).receiver).toBeUndefined();
    const old = running({ [RECEIVER]: { code: 1, stderr: 'Error: Unknown config key: agents.operator_session' } });
    const st = await createOpenRig({ run: old.run, ...quiet }).state();
    expect(st.receiver).toBeUndefined();
    expect(OpenRigStateSchema.parse(st)).toEqual(st);
  });
  it('the config read is cached 30 s and dropped after an action', async () => {
    let t = 0;
    const { run, calls } = running({ [RECEIVER]: { code: 0, stdout: 'coord-agent@ledge\n' } });
    const rig = createOpenRig({ run, now: () => t, ...quiet });
    await rig.state(true); t = 10_000; await rig.state(true);
    expect(calls.filter(c => c === RECEIVER)).toHaveLength(1);
    await rig.act({ kind: 'rig.snapshot', rig: 'starter' });
    await rig.state(true);
    expect(calls.filter(c => c === RECEIVER)).toHaveLength(2);
    t = 50_000; await rig.state(true);
    expect(calls.filter(c => c === RECEIVER)).toHaveLength(3);
  });
  it('coordinator state follows the ledge rig', () => {
    expect(readState({ status: STATUS, rigs: LEDGE_PS, nodes: LEDGE_NODES, at: AT }).coordinator).toEqual({ state: 'ready', runtime: 'claude-code', model: 'claude-opus-5-5' });
    const stopped = LEDGE_PS.map(r => (r.name === 'ledge' ? { ...r, status: 'stopped', runningCount: 0 } : r));
    expect(readState({ status: STATUS, rigs: stopped, nodes: LEDGE_NODES, at: AT }).coordinator?.state).toBe('stopped');
    expect(readState({ status: STATUS, rigs: PS, nodes: NODES, at: AT }).coordinator).toEqual({ state: 'absent' });
    const s = readState({ status: STATUS, rigs: LEDGE_PS, nodes: LEDGE_NODES, receiver: 'coord-agent@ledge', at: AT });
    expect(s.receiver).toBe('coord-agent@ledge');
    expect(OpenRigStateSchema.parse(s)).toEqual(s);
  });
  it('enable installs, lists Max\'s open rows, runs the switch, then checks', async () => {
    const { coordinatorSwitchCommands } = await import('@ledge/protocol');
    const { join } = await import('node:path'); const { readFile } = await import('node:fs/promises');
    const dir = await rigsDir();
    let t = 0;
    const { run, calls } = fakeRig({ [RECEIVER]: { code: 0, stdout: '' }, 'queue create': created });
    const { http, paths } = api([row('qitem-a1'), row('qitem-b2', 'blocked'), { ...row('qitem-other'), destinationSession: 'dev-build@starter' }]);
    const rig = createOpenRig({ run, http, rigsDir: dir, home: '/h', now: () => t, sleep: async (ms: number) => { t += ms; }, ...quiet });
    const r = await rig.act({ kind: 'coordinator.enable', runtime: 'codex', model: 'gpt-5.5', cwd: '/h/p' });
    const spec = join(dir, 'ledge', 'rig.yaml');
    expect(await readFile(spec, 'utf8')).toContain('codex');
    const switched = coordinatorSwitchCommands({ kind: 'coordinator.enable' }, { specPath: spec, rows: ['qitem-a1', 'qitem-b2'] }).map(a => a.filter(x => x !== '--json').join(' '));
    expect(calls).toEqual([RECEIVER, ...switched, CHECK]);
    expect(paths).toEqual([MAX_ROWS, '/api/queue/qitem-check1', '/api/queue/qitem-check1']);
    expect(r).toMatchObject({ ok: true, check: { ok: true } });
    expect(r.commands).toHaveLength(switched.length);
  });
  it('a failed step stops the switch and is named', async () => {
    const dir = await rigsDir();
    const { run, calls } = fakeRig({ [RECEIVER]: { code: 0, stdout: '' }, 'config set': { code: 1, stderr: 'Error: nope' } });
    const r = await createOpenRig({ run, http: api([row('qitem-a1')]).http, rigsDir: dir, home: '/h', ...quiet }).act({ kind: 'coordinator.enable', runtime: 'claude-code' });
    expect(r).toMatchObject({ ok: false, error: 'Error: nope', check: { ok: false, failed: 'receiver', step: 1 } });
    expect(calls.some(c => c.startsWith('queue fallback') || c.startsWith('down kernel'))).toBe(false);
  });
  it('a failed fallback step names the receiver, and the kernel stays up', async () => {
    const dir = await rigsDir();
    const { run, calls } = fakeRig({ [RECEIVER]: { code: 0, stdout: '' }, 'queue fallback qitem-b2': { code: 1, stderr: 'Error: gone' } });
    const r = await createOpenRig({ run, http: api([row('qitem-a1'), row('qitem-b2')]).http, rigsDir: dir, home: '/h', ...quiet }).act({ kind: 'coordinator.enable', runtime: 'claude-code' });
    expect(r).toMatchObject({ ok: false, check: { ok: false, failed: 'receiver', step: 3 } });
    expect(calls.some(c => c.startsWith('down kernel'))).toBe(false);
  });
  it('a row id rig would read as a flag, or with a space, is never passed: the switch stops there, the kernel up', async () => {
    for (const bad of ['--force', 'qitem a']) {
      const { run, calls } = fakeRig({ [RECEIVER]: { code: 0, stdout: '' } });
      const r = await createOpenRig({ run, http: api([row('qitem-a1'), { ...row('qitem-a1'), qitemId: bad }]).http, rigsDir: await rigsDir(), home: '/h', ...quiet })
        .act({ kind: 'coordinator.enable', runtime: 'claude-code' });
      expect(r).toMatchObject({ ok: false, error: 'bad_row_id', check: { ok: false, failed: 'receiver', step: 3 } });
      expect(calls.filter(c => c.startsWith('queue fallback'))).toEqual(['queue fallback qitem-a1 --destination coord-agent@ledge --reason coordinator replaces the kernel']);
      expect(calls.some(c => c.startsWith('down kernel'))).toBe(false);
    }
  });
  it('a model that is not a model id is refused before anything runs', async () => {
    const { run, calls } = fakeRig({});
    const r = await createOpenRig({ run, http: api([]).http, rigsDir: await rigsDir(), ...quiet }).act({ kind: 'coordinator.enable', runtime: 'claude-code', model: 'x\n  evil: 1' } as never);
    expect(r).toMatchObject({ ok: false, error: 'bad_model' });
    expect(calls).toEqual([]);
  });
  it('the round trip times out', async () => {
    const dir = await rigsDir();
    let t = 0;
    const { run, calls } = fakeRig({ [RECEIVER]: { code: 0, stdout: '' }, 'queue create': created });
    const { COORDINATOR_CHECK_MS } = await import('../src/daemon/openrig.js');
    const r = await createOpenRig({ run, http: api([], Infinity).http, rigsDir: dir, now: () => t, sleep: async (ms: number) => { t += ms; }, ...quiet })
      .act({ kind: 'coordinator.enable', runtime: 'claude-code' });
    expect(t).toBeGreaterThanOrEqual(COORDINATOR_CHECK_MS);
    expect(r).toMatchObject({ ok: false, error: 'round_trip', check: { ok: false, failed: 'round_trip' } });
    // The switch is not undone: nothing runs after the check.
    expect(calls.at(-1)).toBe(CHECK);
    expect(calls.some(c => c.startsWith('up kernel'))).toBe(false);
  });
  it('disable gives the receiver back to the kernel, then stops the coordinator', async () => {
    const { run, calls } = fakeRig({ [RECEIVER]: { code: 0, stdout: 'coord-agent@ledge\n' }, 'config reset': { code: 1, stderr: 'Error: no' } });
    const r = await createOpenRig({ run, http: coordApi([]).http, rigsDir: await rigsDir(), ...quiet }).act({ kind: 'coordinator.disable' });
    expect(calls).toEqual([RECEIVER, 'up kernel --existing --yes', 'config reset agents.operator_session']);
    expect(r).toMatchObject({ ok: false, check: { ok: false, failed: 'receiver', step: 1 } });
  });
  it("disable hands the coordinator's open rows back to Max after the kernel is up and the receiver reset", async () => {
    const { run, calls } = fakeRig({ [RECEIVER]: { code: 0, stdout: 'coord-agent@ledge\n' } });
    const { http, paths } = coordApi([coordRow('qitem-a1'), coordRow('qitem-b2', 'in-progress'), { ...coordRow('qitem-x'), destinationSession: 'dev-build@starter' }, coordRow('qitem-done', 'done')]);
    const r = await createOpenRig({ run, http, rigsDir: await rigsDir(), ...quiet }).act({ kind: 'coordinator.disable' });
    expect(paths).toEqual([COORD_ROWS]);
    expect(calls).toEqual([RECEIVER, 'up kernel --existing --yes', 'config reset agents.operator_session',
      'queue fallback qitem-a1 --destination operator-agent@kernel --reason back to the kernel',
      'queue fallback qitem-b2 --destination operator-agent@kernel --reason back to the kernel',
      'down ledge --snapshot']);
    expect(r).toMatchObject({ ok: true, check: { ok: true } });
  });
  it('disable: a failed hand-back names the receiver step, and the coordinator stays up', async () => {
    const { run, calls } = fakeRig({ [RECEIVER]: { code: 0, stdout: 'coord-agent@ledge\n' }, 'queue fallback qitem-b2': { code: 1, stderr: 'Error: gone' } });
    const r = await createOpenRig({ run, http: coordApi([coordRow('qitem-a1'), coordRow('qitem-b2')]).http, rigsDir: await rigsDir(), ...quiet }).act({ kind: 'coordinator.disable' });
    expect(r).toMatchObject({ ok: false, check: { ok: false, failed: 'receiver', step: 3 } });
    expect(calls.some(c => c.startsWith('down ledge'))).toBe(false);
  });
  it('disable refuses a row id that reads as a flag, and an unreadable queue before anything runs', async () => {
    const bad = fakeRig({ [RECEIVER]: { code: 0, stdout: 'coord-agent@ledge\n' } });
    const r = await createOpenRig({ run: bad.run, http: coordApi([coordRow('--force')]).http, rigsDir: await rigsDir(), ...quiet }).act({ kind: 'coordinator.disable' });
    expect(r).toMatchObject({ ok: false, error: 'bad_row_id', check: { ok: false, failed: 'receiver', step: 2 } });
    expect(bad.calls.some(c => c.startsWith('queue fallback') || c.startsWith('down ledge'))).toBe(false);
    const none = fakeRig({ [RECEIVER]: { code: 0, stdout: 'coord-agent@ledge\n' } });
    const u = await createOpenRig({ run: none.run, http: async () => undefined, rigsDir: await rigsDir(), ...quiet }).act({ kind: 'coordinator.disable' });
    expect(u).toMatchObject({ ok: false, error: 'queue_unreadable' });
    expect(none.calls).toEqual([RECEIVER]);
  });
  it('disable treats a missing ledge rig as already down', async () => {
    const gone = { code: 2, stderr: "Error: No rig found matching 'ledge'.\n  Nothing was torn down.\n  List rigs with: rig ps" };
    const { run, calls } = fakeRig({ [RECEIVER]: { code: 0, stdout: 'coord-agent@ledge\n' }, 'down ledge': gone });
    const r = await createOpenRig({ run, http: coordApi([]).http, rigsDir: await rigsDir(), ...quiet }).act({ kind: 'coordinator.disable' });
    expect(calls.at(-1)).toBe('down ledge --snapshot');
    expect(r).toMatchObject({ ok: true, check: { ok: true } });
    const other = fakeRig({ [RECEIVER]: { code: 0, stdout: 'coord-agent@ledge\n' }, 'down ledge': { code: 1, stderr: 'Error: daemon unreachable' } });
    expect(await createOpenRig({ run: other.run, http: coordApi([]).http, rigsDir: await rigsDir(), ...quiet }).act({ kind: 'coordinator.disable' }))
      .toMatchObject({ ok: false, check: { ok: false, failed: 'coordinator', step: 2 } });
  });
  it('enable refuses a cwd that is not absolute before anything runs', async () => {
    for (const cwd of ['p', '~/p', './p']) {
      const { run, calls } = fakeRig({ [RECEIVER]: { code: 0, stdout: '' } });
      const r = await createOpenRig({ run, http: api([]).http, rigsDir: await rigsDir(), home: '/h', ...quiet }).act({ kind: 'coordinator.enable', runtime: 'claude-code', cwd });
      expect(r).toMatchObject({ ok: false, error: 'bad_cwd', commands: [] });
      expect(calls).toEqual([]);
    }
  });
  it('a failed config read keeps the last known receiver; only an empty answer clears it', async () => {
    let t = 0, answer: { code: number; stdout?: string; stderr?: string } = { code: 0, stdout: 'coord-agent@ledge\n' };
    const base = running();
    const run: RigRun = async (args, ms) => (args[0] === 'config' ? { code: answer.code, stdout: answer.stdout ?? '', stderr: answer.stderr ?? '' } : base.run(args, ms));
    const rig = createOpenRig({ run, now: () => t, ...quiet });
    expect((await rig.state(true)).receiver).toBe('coord-agent@ledge');
    answer = { code: 1, stderr: 'Error: timed out' }; t = 40_000;
    expect((await rig.state(true)).receiver).toBe('coord-agent@ledge');
    answer = { code: 0, stdout: '' }; t = 80_000;
    expect((await rig.state(true)).receiver).toBeUndefined();
    answer = { code: 0, stdout: 'coord-agent@ledge\n' }; t = 120_000; await rig.state(true);
    answer = { code: 1, stderr: 'Error: Unknown config key: agents.operator_session' }; t = 160_000;
    expect((await rig.state(true)).receiver).toBeUndefined();
  });
  it('daemon.restart with the coordinator as receiver starts without the kernel and brings the coordinator up', async () => {
    const { run, calls } = fakeRig({ [RECEIVER]: { code: 0, stdout: 'coord-agent@ledge\n' } });
    const r = await createOpenRig({ run, ...quiet }).act({ kind: 'daemon.restart' });
    expect(calls).toEqual([RECEIVER, 'daemon stop', 'daemon start --no-kernel', 'up ledge --existing --yes']);
    expect(r).toMatchObject({ ok: true });
    const last = fakeRig({ [RECEIVER]: { code: 0, stdout: 'coord-agent@ledge\n' } });
    await createOpenRig({ run: last.run, ...quiet }).act({ kind: 'daemon.restart', restore: 'last' });
    expect(last.calls.some(c => c.includes('--no-kernel') || c.startsWith('up ledge'))).toBe(false);
  });
  it('daemon.start with the coordinator as receiver skips the kernel and brings the coordinator up', async () => {
    const { run, calls } = fakeRig({ [RECEIVER]: { code: 0, stdout: 'coord-agent@ledge\n' } });
    const r = await createOpenRig({ run, ...quiet }).act({ kind: 'daemon.start' });
    expect(calls).toEqual([RECEIVER, 'daemon start --no-kernel', 'up ledge --existing --yes']);
    expect(r).toMatchObject({ ok: true, commands: ['rig daemon start --no-kernel', 'rig up ledge --existing --yes'] });
    const kernel = fakeRig({ [RECEIVER]: { code: 0, stdout: '' } });
    await createOpenRig({ run: kernel.run, ...quiet }).act({ kind: 'daemon.start' });
    expect(kernel.calls).toEqual([RECEIVER, 'daemon start']);
  });
  it('enable refuses when OpenRig has no receiver key', async () => {
    const { run, calls } = fakeRig({ [RECEIVER]: { code: 1, stderr: 'Error: Unknown config key: agents.operator_session' } });
    const r = await createOpenRig({ run, http: api([]).http, rigsDir: await rigsDir(), ...quiet }).act({ kind: 'coordinator.enable', runtime: 'claude-code' });
    expect(r).toMatchObject({ ok: false, error: 'openrig_too_old' });
    expect(calls).toEqual([RECEIVER]);
  });
  it('the coordinator\'s rig is not a spec to launch', async () => {
    const listed = [{ kind: 'rig', name: 'ledge', sourcePath: '/s/ledge.yaml', sourceType: 'user_file' }, { kind: 'rig', name: 'kernel', sourcePath: '/s/k.yaml' }];
    const { run } = fakeRig({ 'specs ls': { code: 0, stdout: JSON.stringify(listed) } });
    const fs = { read: async () => 'name: x\npods: []', exists: () => true, copyDir: async () => {}, write: async () => {} };
    expect((await createOpenRig({ run, fs, ...quiet }).specs()).specs).toEqual([]);
  });
});
