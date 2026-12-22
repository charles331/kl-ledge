import { describe, it, expect } from 'vitest';
import { mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createOpenRig, rigEnv, type RigRun } from '../src/daemon/openrig.js';
import {
  archiveName, archiveStaleRecord, bootTimeOf, cleanRigEnv, createDaemonControl, flagsFileText, OPENRIG_UNIT, OPENRIG_UNSET, openrigInService,
  openrigUnit, restoreDue, staleVerdict, startStep, stopStep, supervisorOf, type Exec, type RecordFacts
} from '../src/daemon/openrigService.js';
import { inDaemonService, openrigAtRisk } from '../src/update/guard.js';
import { installOpenrigService } from '../src/cli/setup.js';

// #161: OpenRig's daemon is never a child of Ledge's, nor gets its TMUX or its proxy.

const DIRTY = { HOME: '/h', PATH: '/usr/bin', TMUX: '/tmp/tmux-1000/ledge,1,0', TMUX_PANE: '%3', http_proxy: 'http://p:3128', https_proxy: 'http://p:3128', HTTP_PROXY: 'http://p:3128', HTTPS_PROXY: 'http://p:3128', XDG_RUNTIME_DIR: '/run/user/1000' };

describe('the environment rig gets', () => {
  it('has neither TMUX nor a proxy, and rig\'s folder first on the PATH', () => {
    for (const e of [rigEnv(DIRTY, '/opt/rig'), cleanRigEnv(DIRTY, '/opt/rig')]) {
      for (const k of OPENRIG_UNSET) expect(e).not.toHaveProperty(k);
      expect(e.PATH).toBe('/opt/rig:/usr/bin');
      expect(e.HOME).toBe('/h');
    }
    expect(cleanRigEnv({ PATH: '/opt/rig:/usr/bin' }, '/opt/rig').PATH).toBe('/opt/rig:/usr/bin');
  });
});

describe('openrig-daemon.service', () => {
  const unit = openrigUnit({ rigDir: '/h/.nvm/v26/bin', node: '/usr/bin/node', script: '/l/dist/cli/index.js', home: '/h', path: '/usr/bin:/h/.nvm/v26/bin', flagsFile: '/h/.ledge/openrig/daemon.env', restoredFile: '/h/.ledge/openrig/restored-boot' });
  it('runs rig daemon start from the home folder, forking, outside Ledge, without TMUX or proxy, enabled at boot', () => {
    expect(unit).toContain('Type=forking\n');
    expect(unit).toContain('WorkingDirectory=/h\n');
    expect(unit).toContain('Environment="PATH=/h/.nvm/v26/bin:/usr/bin"\n');
    expect(unit).toContain('EnvironmentFile=-/h/.ledge/openrig/daemon.env\n');
    expect(unit).toContain('UnsetEnvironment=TMUX TMUX_PANE http_proxy https_proxy HTTP_PROXY HTTPS_PROXY\n');
    expect(unit).toContain('ExecStartPre=-/usr/bin/node /l/dist/cli/index.js openrig-service pre\n');
    expect(unit).toContain('ExecStart=/h/.nvm/v26/bin/rig daemon start $OPENRIG_DAEMON_FLAGS\n');
    expect(unit).toContain('ExecStartPost=-/usr/bin/node /l/dist/cli/index.js openrig-service post /h/.ledge/openrig/restored-boot\n');
    expect(unit).toContain('ExecStop=-/h/.nvm/v26/bin/rig daemon stop\n');
    expect(unit).toContain('KillMode=process\n');
    expect(unit).toContain('WantedBy=default.target\n');
  });
  it('quotes a path with a space and doubles a %', () => {
    const u = openrigUnit({ rigDir: '/h/my bin', node: '/n', script: '/s', home: '/h/100%', flagsFile: '/f', restoredFile: '/r' });
    expect(u).toContain('ExecStart="/h/my bin/rig" daemon start $OPENRIG_DAEMON_FLAGS');
    expect(u).toContain('WorkingDirectory=/h/100%%');
  });
  it('the flags file carries only flags', () => {
    expect(flagsFileText(['--no-kernel'])).toBe('OPENRIG_DAEMON_FLAGS=--no-kernel\n');
    expect(flagsFileText([])).toBe('OPENRIG_DAEMON_FLAGS=\n');
    expect(flagsFileText(['--no-kernel', '; rm -rf /'])).toBe('OPENRIG_DAEMON_FLAGS=--no-kernel\n');
  });
  it('setup writes and enables it, never starts, stops or restarts it', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'unit-'));
    const calls: string[] = [];
    const run = async (cmd: string, args: string[]) => { calls.push([cmd, ...args].join(' ')); return { code: 0, stdout: '', stderr: '' }; };
    const bin = await mkdtemp(join(tmpdir(), 'rigbin-'));
    await writeFile(join(bin, 'rig'), '#!/usr/bin/env node\n');
    const out = await installOpenrigService({ unitDir: dir, node: '/n', script: '/s', run, env: { HOME: '/h', PATH: bin }, home: '/h' });
    expect(calls).toEqual(['systemctl --user daemon-reload', `systemctl --user enable ${OPENRIG_UNIT}`]);
    expect(out.join('\n')).toContain('enabled');
    expect(await readFile(join(dir, OPENRIG_UNIT), 'utf8')).toContain(`ExecStart=${join(bin, 'rig')} daemon start`);
    expect((await installOpenrigService({ unitDir: dir, node: '/n', script: '/s', run, env: { HOME: await mkdtemp(join(tmpdir(), 'h-')), PATH: '' } })).join('\n')).toContain('not installed');
  }, 20_000);
});

describe('starting and stopping the daemon', () => {
  it('goes through systemctl when the unit is installed, systemd-run without it, setsid without systemd', () => {
    expect(supervisorOf({ unitInstalled: true, userSystemd: true })).toBe('unit');
    expect(supervisorOf({ unitInstalled: false, userSystemd: true })).toBe('scope');
    expect(supervisorOf({ unitInstalled: true, userSystemd: false })).toBe('setsid');
    expect(startStep('unit', '/r', ['--no-kernel'], 1)).toEqual({ file: 'systemctl', args: ['--user', 'start', OPENRIG_UNIT] });
    expect(stopStep('unit', '/r')).toEqual({ file: 'systemctl', args: ['--user', 'stop', OPENRIG_UNIT] });
    expect(startStep('scope', '/r', ['--no-kernel'], 42)).toEqual({ file: 'systemd-run', args: ['--user', '--scope', '--quiet', '--collect', '--unit=openrig-daemon-42', '--', '/r/rig', 'daemon', 'start', '--no-kernel'] });
    expect(startStep('setsid', '/r', [], 1)).toEqual({ file: 'setsid', args: ['-w', '/r/rig', 'daemon', 'start'] });
    expect(stopStep('scope', '/r')).toEqual({ file: '/r/rig', args: ['daemon', 'stop'] });
  });

  /** A control on fakes: `unit` installed or not, systemd there or not; records each command and the env it got. */
  function control(o: { unit: boolean; systemd?: boolean; running?: boolean; missing?: string[] }) {
    const calls: Array<{ cmd: string; env: NodeJS.ProcessEnv; cwd?: string }> = [];
    const written: Record<string, string> = {};
    const exec: Exec = async (file, args, opts) => {
      calls.push({ cmd: [file, ...args].join(' '), env: opts.env, cwd: opts.cwd });
      return o.missing?.includes(file) ? { code: null, stdout: '', stderr: '' } : { code: 0, stdout: '', stderr: '' };
    };
    const files = new Set([...(o.unit ? ['/h/.config/systemd/user/openrig-daemon.service'] : []), ...(o.systemd ?? true ? ['/run/user/1000/systemd/private'] : [])]);
    const c = createDaemonControl({
      env: async () => DIRTY, findRig: () => '/r', running: async () => o.running ?? false, exec, exists: p => files.has(p),
      writeFile: async (p, t) => { written[p] = t; }, archive: async () => null, home: '/h', flagsFile: '/h/.ledge/openrig/daemon.env', now: () => 7
    });
    return { c, calls, written };
  }

  it('with the unit: start writes the flags then systemctl start; stop is systemctl stop; rig never gets TMUX or a proxy', async () => {
    const { c, calls, written } = control({ unit: true });
    await c.start(['--no-kernel']);
    await c.stop();
    expect(calls.map(x => x.cmd)).toEqual([`systemctl --user start ${OPENRIG_UNIT}`, `systemctl --user stop ${OPENRIG_UNIT}`]);
    expect(written['/h/.ledge/openrig/daemon.env']).toBe('OPENRIG_DAEMON_FLAGS=--no-kernel\n');
    for (const x of calls) { for (const k of OPENRIG_UNSET) expect(x.env).not.toHaveProperty(k); expect(x.cwd).toBe('/h'); }
  });
  it('with the unit, a daemon started before it (still running after systemctl stop) is stopped by rig daemon stop', async () => {
    const { c, calls } = control({ unit: true, running: true });
    await c.stop();
    expect(calls.map(x => x.cmd)).toEqual([`systemctl --user stop ${OPENRIG_UNIT}`, '/r/rig daemon stop']);
  });
  it('without the unit: a scope of its own, else setsid; never rig daemon start directly', async () => {
    const scope = control({ unit: false });
    await scope.c.start([]);
    expect(scope.calls.map(x => x.cmd)).toEqual(['systemd-run --user --scope --quiet --collect --unit=openrig-daemon-7 -- /r/rig daemon start']);
    for (const k of OPENRIG_UNSET) expect(scope.calls[0]!.env).not.toHaveProperty(k);
    const noRun = control({ unit: false, missing: ['systemd-run'] });
    await noRun.c.start([]);
    expect(noRun.calls.map(x => x.cmd)).toEqual(['systemd-run --user --scope --quiet --collect --unit=openrig-daemon-7 -- /r/rig daemon start', 'setsid -w /r/rig daemon start']);
    const bare = control({ unit: true, systemd: false });
    await bare.c.start(['--no-kernel']);
    expect(bare.calls.map(x => x.cmd)).toEqual(['setsid -w /r/rig daemon start --no-kernel']);
    expect((await control({ unit: false, systemd: false, missing: ['setsid'] }).c.start([])).code).toBe(1);
  });

  it('act: daemon.start/stop/restart go through the control, start --last after the daemon is up, the coordinator rule kept', async () => {
    const calls: string[] = [];
    const run: RigRun = async args => { calls.push(`rig ${args.filter(a => a !== '--json').join(' ')}`); return args[1] === 'get' ? { code: 0, stdout: 'coord-agent@ledge\n', stderr: '' } : { code: 0, stdout: '', stderr: '' }; };
    const daemon = { start: async (f: string[]) => { calls.push(`control start ${f.join(' ')}`.trim()); return { code: 0, stdout: '', stderr: '' }; }, stop: async () => { calls.push('control stop'); return { code: 0, stdout: '', stderr: '' }; } };
    const rig = createOpenRig({ run, daemon, daemonRecord: async () => undefined });
    const r = await rig.act({ kind: 'daemon.restart' });
    expect(calls).toEqual(['rig config get agents.operator_session', 'control stop', 'control start --no-kernel', 'rig up ledge --existing --yes']);
    expect(r.commands).toEqual(['rig daemon stop', 'rig daemon start --no-kernel', 'rig up ledge --existing --yes']);
    calls.length = 0;
    await rig.act({ kind: 'daemon.start', restore: 'last' });
    expect(calls).toEqual(['control start', 'rig start --last']);
    calls.length = 0;
    await rig.act({ kind: 'daemon.stop' });
    expect(calls).toEqual(['control stop']);
  });
  it('act: a start that fails stops the plan before start --last', async () => {
    const calls: string[] = [];
    const run: RigRun = async args => { calls.push(args.join(' ')); return { code: 0, stdout: '', stderr: '' }; };
    const daemon = { start: async () => ({ code: 1, stdout: '', stderr: 'Job for openrig-daemon.service failed' }), stop: async () => ({ code: 0, stdout: '', stderr: '' }) };
    const r = await createOpenRig({ run, daemon, daemonRecord: async () => undefined }).act({ kind: 'daemon.start', restore: 'last' });
    expect(r).toMatchObject({ ok: false, error: 'Job for openrig-daemon.service failed' });
    expect(calls).toEqual([]);
  });
});

describe('a stale daemon.json', () => {
  const STARTED = '2026-12-21T14:32:00.000Z';
  const BOOT_AFTER = Date.parse('2026-12-21T23:31:00Z'), BOOT_BEFORE = Date.parse('2026-12-20T08:00:00Z');
  const RECORD = { pid: 4242, port: 7433, startedAt: STARTED, pidNamespace: 'pid:[1]' };
  const facts = (more: Partial<RecordFacts> = {}, ...record: unknown[]): RecordFacts =>
    ({ record: record.length ? record[0] : RECORD, bootTimeMs: BOOT_BEFORE, pidNamespace: 'pid:[1]', pidAlive: true, portInUse: false, daemonRunning: false, ...more });

  it('fresh (its daemon alive, the machine booted before it) is left alone', () => {
    expect(staleVerdict(facts())).toEqual({ stale: false, reason: 'unproven' });
  });
  it('written before this boot is stale', () => {
    expect(staleVerdict(facts({ bootTimeMs: BOOT_AFTER }))).toEqual({ stale: true, reason: 'boot' });
  });
  it('its pid gone from its namespace, which is ours, is stale; from another namespace, unproven', () => {
    expect(staleVerdict(facts({ pidAlive: false }))).toEqual({ stale: true, reason: 'namespace' });
    expect(staleVerdict(facts({ pidAlive: false, pidNamespace: 'pid:[2]' }))).toEqual({ stale: false, reason: 'unproven' });
  });
  it('a live daemon (port answering, or an OpenRig daemon process) is never touched, whatever the record says', () => {
    expect(staleVerdict(facts({ bootTimeMs: BOOT_AFTER, pidAlive: false, portInUse: true }))).toEqual({ stale: false, reason: 'live' });
    expect(staleVerdict(facts({ bootTimeMs: BOOT_AFTER, pidAlive: false, daemonRunning: true }))).toEqual({ stale: false, reason: 'live' });
  });
  it('no record, or one it cannot read, is left alone', () => {
    expect(staleVerdict(facts({}, undefined))).toEqual({ stale: false, reason: 'none' });
    expect(staleVerdict(facts({ bootTimeMs: BOOT_AFTER }, null))).toEqual({ stale: false, reason: 'unreadable' });
    expect(staleVerdict(facts({ bootTimeMs: BOOT_AFTER }, { startedAt: STARTED }))).toEqual({ stale: false, reason: 'unreadable' });
  });
  it('reads the boot time from /proc/stat and names the archive without overwriting one', () => {
    expect(bootTimeOf('cpu 1 2\nbtime 1797892278\nprocesses 9\n')).toBe(1797892278000);
    expect(bootTimeOf('cpu 1')).toBeUndefined();
    const at = new Date(2026, 11, 22, 8, 5, 9);
    expect(archiveName(at, () => false)).toBe('daemon.json.stale-before-boot-20261222');
    expect(archiveName(at, n => n === 'daemon.json.stale-before-boot-20261222')).toBe('daemon.json.stale-before-boot-20261222-080509');
  });
  it('archives a stale one in place, leaves a live one', async () => {
    const home = await mkdtemp(join(tmpdir(), 'openrig-'));
    await writeFile(join(home, 'daemon.json'), JSON.stringify({ pid: 4242, startedAt: STARTED }));
    expect(await archiveStaleRecord(home, { facts: async () => facts({ portInUse: true, bootTimeMs: BOOT_AFTER }) })).toBeNull();
    expect(await readdir(home)).toEqual(['daemon.json']);
    const to = await archiveStaleRecord(home, { facts: async () => facts({ bootTimeMs: BOOT_AFTER }), now: () => new Date(2026, 11, 22) });
    expect(to).toBe(join(home, 'daemon.json.stale-before-boot-20261222'));
    expect(await readdir(home)).toEqual(['daemon.json.stale-before-boot-20261222']);
  });
});

describe('restore at boot', () => {
  it('is due once per boot id', () => {
    expect(restoreDue('abc\n', null)).toBe(true);
    expect(restoreDue('abc\n', 'old\n')).toBe(true);
    expect(restoreDue('abc\n', 'abc\n')).toBe(false);
    expect(restoreDue('', null)).toBe(false);
  });
});

describe('the guard before Ledge restarts itself', () => {
  const SERVICE_CG = '0::/user.slice/user-1000.slice/user@1000.service/app.slice/ledge-daemon.service\n';
  const SCOPE_CG = '0::/user.slice/user-1000.slice/user@1000.service/app.slice/openrig-daemon.service\n';
  const io = (cg: string | null) => ({
    pids: () => ['10', '20'],
    cmdline: async (pid: string) => (pid === '10' ? '/n/node /n/lib/node_modules/@openrig/cli/daemon/dist/index.js ' : '/usr/bin/tmux -L ledge'),
    cgroup: async () => { if (cg === null) throw new Error('gone'); return cg; }
  });
  it('finds an OpenRig daemon inside Ledge\'s unit, not one in its own', async () => {
    expect(await openrigInService(inDaemonService, io(SERVICE_CG))).toEqual(['10']);
    expect(await openrigInService(inDaemonService, io(SCOPE_CG))).toEqual([]);
    expect(await openrigInService(inDaemonService, io(null))).toEqual(['10']);
    expect(await openrigAtRisk(io(SERVICE_CG))).toBe(true);
    expect(await openrigAtRisk(io(SCOPE_CG))).toBe(false);
  });
});
