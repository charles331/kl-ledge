import { execFileSync, spawn } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { it, expect } from 'vitest';
import { mkdir, mkdtemp, readdir, readFile, readlink, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createOpenRig, rigEnv, type RigRun } from '../src/daemon/openrig.js';
import {
  archiveName, archiveStaleRecord, bootTimeOf, cleanRigEnv, createDaemonControl, flagsFileText, isOpenrigDaemon, mergeNoProxy, OPENRIG_UNIT, OPENRIG_UNSET,
  openrigDaemonPids, openrigDaemons, openrigFiles, openrigInService, openrigUnit, restoreDue, signalDaemon, staleVerdict, startStep, stopStep, supervisorOf, updatingCondition, type Exec, type OpenRigProcess, type RecordFacts
} from '../src/daemon/openrigService.js';
import { inDaemonService, openrigAtRisk } from '../src/update/guard.js';
import { installOpenrigService, SERVICE } from '../src/cli/setup.js';
import { linuxOnlySuite } from './platform.js';

// #161: OpenRig's daemon is never a child of Ledge's, nor gets its TMUX; it keeps the proxy, with the loopback off it.

const DIRTY = { HOME: '/h', PATH: '/usr/bin', TMUX: '/tmp/tmux-1000/ledge,1,0', TMUX_PANE: '%3', http_proxy: 'http://p:3128', https_proxy: 'http://p:3128', HTTP_PROXY: 'http://p:3128', HTTPS_PROXY: 'http://p:3128', no_proxy: 'corp.example,LOCALHOST', XDG_RUNTIME_DIR: '/run/user/1000' };

// OpenRig's daemon in its own systemd user unit (#206): units, setsid, POSIX paths. OpenRig is not on native Windows' PC.
linuxOnlySuite('linux-flow')('the environment rig gets', () => {
  it('has no TMUX, keeps the proxy with the loopback merged into no_proxy, and rig\'s folder first on the PATH', () => {
    expect(OPENRIG_UNSET).toEqual(['TMUX', 'TMUX_PANE']);
    for (const e of [rigEnv(DIRTY, '/opt/rig'), cleanRigEnv(DIRTY, '/opt/rig')]) {
      expect(e).not.toHaveProperty('TMUX');
      expect(e).not.toHaveProperty('TMUX_PANE');
      expect(e.https_proxy).toBe('http://p:3128');
      expect(e.HTTPS_PROXY).toBe('http://p:3128');
      expect(e.no_proxy).toBe('corp.example,LOCALHOST,127.0.0.1,::1');
      expect(e.NO_PROXY).toBe('corp.example,LOCALHOST,127.0.0.1,::1');
      expect(e.PATH).toBe('/opt/rig:/usr/bin');
      expect(e.HOME).toBe('/h');
    }
    expect(cleanRigEnv({ PATH: '/opt/rig:/usr/bin' }, '/opt/rig').PATH).toBe('/opt/rig:/usr/bin');
  });
  it('adds no no_proxy when no proxy is set, and never duplicates an address', () => {
    expect(cleanRigEnv({ PATH: '/usr/bin' }, '/r')).not.toHaveProperty('no_proxy');
    expect(mergeNoProxy(undefined)).toBe('127.0.0.1,localhost,::1');
    expect(mergeNoProxy(' 127.0.0.1 , .corp ')).toBe('127.0.0.1,.corp,localhost,::1');
    expect(mergeNoProxy('127.0.0.1,localhost,::1')).toBe('127.0.0.1,localhost,::1');
  });
});

linuxOnlySuite('linux-flow')('openrig-daemon.service', () => {
  const unit = openrigUnit({ rigDir: '/h/.nvm/v26/bin', node: '/usr/bin/node', script: '/l/dist/cli/index.js', home: '/h', path: '/usr/bin:/h/.nvm/v26/bin', flagsFile: '/h/.ledge/openrig/daemon.env', restoredFile: '/h/.ledge/openrig/restored-boot', updatingFile: '/h/.ledge/openrig/updating' });
  it('is not started by systemd while Ledge updates OpenRig', () => {
    expect(unit.split('[Service]')[0]).toContain('ConditionPathExists=!/h/.ledge/openrig/updating\n');
    expect(updatingCondition('/h/100% mine/updating')).toBe('ConditionPathExists=!/h/100%% mine/updating');
  });
  it('runs rig daemon start from the home folder, forking, outside Ledge, without TMUX or proxy, enabled at boot', () => {
    expect(unit).toContain('Type=forking\n');
    expect(unit).toContain('WorkingDirectory=/h\n');
    expect(unit).toContain('Environment="PATH=/h/.nvm/v26/bin:/usr/bin"\n');
    expect(unit).toContain('EnvironmentFile=-/h/.ledge/openrig/daemon.env\n');
    expect(unit).toContain('UnsetEnvironment=TMUX TMUX_PANE\n');
    expect(unit).not.toMatch(/proxy/i);
    expect(unit).toContain('ExecStartPre=-/usr/bin/node /l/dist/cli/index.js openrig-service pre\n');
    expect(unit).toContain('ExecStart=/h/.nvm/v26/bin/rig daemon start $OPENRIG_DAEMON_FLAGS\n');
    expect(unit).toContain('ExecStartPost=-/usr/bin/node /l/dist/cli/index.js openrig-service post /h/.ledge/openrig/restored-boot\n');
    expect(unit).toContain('ExecStop=-/h/.nvm/v26/bin/rig daemon stop\n');
    expect(unit).toContain('KillMode=process\n');
    expect(unit).toContain('WantedBy=default.target\n');
  });
  it('carries the network settings it is given, the loopback merged into no_proxy', () => {
    const u = openrigUnit({ rigDir: '/r', node: '/n', script: '/s', home: '/h', flagsFile: '/f', restoredFile: '/x', updatingFile: '/u', network: [['https_proxy', 'http://p:3128'], ['NO_PROXY', '.corp']] });
    expect(u).toContain('Environment="https_proxy=http://p:3128"\n');
    expect(u).toContain('Environment="NO_PROXY=.corp,127.0.0.1,localhost,::1"\n');
    expect(u).toContain('Environment="no_proxy=.corp,127.0.0.1,localhost,::1"\n');
    expect(u.indexOf('Environment="https_proxy')).toBeLessThan(u.indexOf('EnvironmentFile='));
  });
  it('quotes a path with a space and doubles a %', () => {
    const u = openrigUnit({ rigDir: '/h/my bin', node: '/n', script: '/s', home: '/h/100%', flagsFile: '/f', restoredFile: '/r', updatingFile: '/u' });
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
    expect(await readFile(join(dir, OPENRIG_UNIT), 'utf8')).toContain(updatingCondition(openrigFiles().updating));
    // The proxy of Ledge's own unit, next to it, wins over this process's environment.
    await writeFile(join(dir, SERVICE), '[Service]\nEnvironment="https_proxy=http://unit:3128"\n');
    await installOpenrigService({ unitDir: dir, node: '/n', script: '/s', run, env: { HOME: '/h', PATH: bin, https_proxy: 'http://shell:1' }, home: '/h' });
    const withProxy = await readFile(join(dir, OPENRIG_UNIT), 'utf8');
    expect(withProxy).toContain('Environment="https_proxy=http://unit:3128"\n');
    expect(withProxy).toContain('Environment="no_proxy=127.0.0.1,localhost,::1"\n');
    expect(withProxy).not.toContain('shell:1');
    expect((await installOpenrigService({ unitDir: dir, node: '/n', script: '/s', run, env: { HOME: await mkdtemp(join(tmpdir(), 'h-')), PATH: '' } })).join('\n')).toContain('not installed');
  }, 20_000);
});

linuxOnlySuite('linux-flow')('starting and stopping the daemon', () => {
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
  function control(o: { unit: boolean; systemd?: boolean; running?: boolean; missing?: string[]; code?: number; rigCode?: number; recorded?: number; package?: string; daemons?: OpenRigProcess[]; /** What ends the daemons. */ endedBy?: string }) {
    const calls: Array<{ cmd: string; env: NodeJS.ProcessEnv; cwd?: string }> = [];
    const written: Record<string, string> = {};
    const exec: Exec = async (file, args, opts) => {
      calls.push({ cmd: [file, ...args].join(' '), env: opts.env, cwd: opts.cwd });
      ends(file);
      return o.missing?.includes(file) ? { code: null, stdout: '', stderr: '' } : { code: file === 'systemctl' ? o.code ?? 0 : o.rigCode ?? 0, stdout: '', stderr: '' };
    };
    let living = o.daemons ?? [], time = 0;
    const ends = (by: string) => { if (by === o.endedBy) living = []; };
    const files = new Set([...(o.unit ? ['/h/.config/systemd/user/openrig-daemon.service'] : []), ...(o.systemd ?? true ? ['/run/user/1000/systemd/private'] : [])]);
    const c = createDaemonControl({
      env: async () => DIRTY, findRig: () => '/r', running: async () => o.running ?? false, daemons: async () => living, packageOf: async () => o.package ?? null, recordedPid: async () => o.recorded,
      signal: async (p, name) => { calls.push({ cmd: `${name} ${p.pid}`, env: {} }); ends(name); return true; }, sleep: async ms => { time += ms; }, exec, exists: p => files.has(p),
      writeFile: async (p, t) => { written[p] = t; }, archive: async () => null, home: '/h', flagsFile: '/h/.ledge/openrig/daemon.env',
      restoredFile: '/h/.ledge/openrig/restored-boot', bootId: async () => 'boot-1\n', now: () => 7 + time
    });
    return { c, calls, written };
  }

  it('with the unit: start writes the flags then systemctl start; stop is systemctl stop; rig never gets TMUX or a proxy', async () => {
    const { c, calls, written } = control({ unit: true });
    await c.start(['--no-kernel']);
    await c.stop();
    expect(calls.map(x => x.cmd)).toEqual([`systemctl --user start ${OPENRIG_UNIT}`, `systemctl --user stop ${OPENRIG_UNIT}`]);
    expect(written['/h/.ledge/openrig/daemon.env']).toBe('OPENRIG_DAEMON_FLAGS=--no-kernel\n');
    for (const x of calls) { for (const k of OPENRIG_UNSET) expect(x.env).not.toHaveProperty(k); expect(x.env.no_proxy).toContain('127.0.0.1'); expect(x.cwd).toBe('/h'); }
  });
  it('with the unit: start marks this boot restored first, so the unit\'s post-start leaves the restore to Ledge\'s plan', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'restored-'));
    const file = join(dir, 'restored-boot');
    const c = createDaemonControl({
      env: async () => DIRTY, findRig: () => '/r', running: async () => false, exec: async () => ({ code: 0, stdout: '', stderr: '' }),
      exists: p => p.endsWith(OPENRIG_UNIT) || p.endsWith('/systemd/private'), archive: async () => null, home: '/h', flagsFile: join(dir, 'daemon.env'),
      restoredFile: file, bootId: async () => 'b00t\n'
    });
    expect(restoreDue('b00t\n', null)).toBe(true);
    await c.start([]);
    expect(restoreDue('b00t\n', await readFile(file, 'utf8'))).toBe(false);
    const scope = control({ unit: false });
    await scope.c.start([]);
    expect(scope.written).toEqual({});
  });
  it('a daemon already running (outside the unit, or by hand) is left as it is: no start, no failed unit', async () => {
    const { c, calls, written } = control({ unit: true, running: true });
    const r = await c.start(['--no-kernel']);
    expect(r.code).toBe(0);
    expect(calls).toEqual([]);
    expect(written).toEqual({});
  });
  const PACKAGE = '/n/lib/node_modules/@openrig/cli', HUNG: OpenRigProcess = { pid: '5', script: `${PACKAGE}/daemon/dist/index.js`, home: '/h/.openrig', started: '1' };
  const commands = (x: { calls: Array<{ cmd: string }> }) => x.calls.map(c => c.cmd);
  const UNIT_STOP = `systemctl --user stop ${OPENRIG_UNIT}`;
  it('a daemon that no daemon.json names (a start that hangs) is ended by signals, never by rig daemon stop, which would keep its start reserved', async () => {
    for (const unit of [true, false]) for (const recorded of [undefined, 4]) {
      const first = unit ? [UNIT_STOP] : [];
      const soft = control({ unit, systemd: unit, recorded, package: PACKAGE, daemons: [HUNG], code: 1, endedBy: 'SIGTERM' });
      expect((await soft.c.stop()).code).toBe(0);
      expect(commands(soft)).toEqual([...first, 'SIGTERM 5']);
      const hard = control({ unit, systemd: unit, recorded, package: PACKAGE, daemons: [HUNG], endedBy: 'SIGKILL' });
      expect((await hard.c.stop()).code).toBe(0);
      expect(commands(hard)).toEqual([...first, 'SIGTERM 5', 'SIGKILL 5']);
    }
    const never = control({ unit: true, package: PACKAGE, daemons: [HUNG] });
    expect(await never.c.stop()).toMatchObject({ code: 1, stderr: expect.stringContaining('pid 5') });
    expect(commands(never)).toEqual([UNIT_STOP, 'SIGTERM 5', 'SIGKILL 5']);
  });
  it('a daemon that daemon.json names, or of another package, is never signalled: rig daemon stop, and the answer is whether it is gone', async () => {
    for (const o of [{ recorded: 5, package: PACKAGE }, { package: '/other/cli' }, {}]) {
      const gone = control({ unit: true, daemons: [HUNG], endedBy: '/r/rig', rigCode: 1, ...o });
      expect((await gone.c.stop()).code).toBe(0);
      expect(commands(gone)).toEqual([UNIT_STOP, '/r/rig daemon stop']);
      const left = control({ unit: true, daemons: [HUNG], ...o });
      expect(await left.c.stop()).toMatchObject({ code: 1, stderr: expect.stringContaining('pid 5') });
    }
    const other = control({ unit: true, package: PACKAGE, daemons: [{ ...HUNG, home: '/x/.openrig' }] });
    await other.c.stop();
    expect(commands(other)).toEqual([UNIT_STOP]);
    const unknown = control({ unit: true, running: true, rigCode: 1, package: PACKAGE, daemons: [{ pid: '5', script: HUNG.script }] });
    expect((await unknown.c.stop()).code).toBe(1);
    expect(commands(unknown)).toEqual([UNIT_STOP, '/r/rig daemon stop']);
  });
  /** The lock of the OpenRig installed on this machine, when there is one: the module alone, on a home of the test's. */
  const LOCK = (process.env.PATH ?? '').split(':').flatMap(d => { try { return [join(dirname(realpathSync(join(d, 'rig'))), 'daemon-start-lock.js')]; } catch { return []; } }).find(p => existsSync(p));
  it.skipIf(!LOCK)('with rig\'s own start lock: once a hung child is stopped, the next start is allowed', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'hung-'))), home = join(root, '.openrig'), cli = join(root, 'lib/node_modules/@openrig/cli'), script = join(cli, 'daemon/dist/index.js');
    const lock = await import(pathToFileURL(LOCK!).href) as {
      acquireDaemonStartLock(home: string, stale: object): { archived?: string; release(): void }; markReservationRetained(file: string, expected: string, reason: string): object; currentBootId(): string; bootedAtMs(): number;
    };
    const pidNamespace = await readlink('/proc/self/ns/pid'), file = join(home, 'daemon-start.lock');
    const next = () => lock.acquireDaemonStartLock(home, { bootId: lock.currentBootId(), bootedAtMs: lock.bootedAtMs(), pidNamespace, processLiveness: (pid: number) => { try { process.kill(pid, 0); return 'alive'; } catch { return 'dead'; } } });
    await mkdir(dirname(script), { recursive: true }); await mkdir(join(cli, 'dist')); await mkdir(join(root, 'bin'));
    await writeFile(join(cli, 'package.json'), '{"type":"commonjs"}');
    await writeFile(join(cli, 'dist/index.js'), ''); await symlink(join(cli, 'dist/index.js'), join(root, 'bin/rig'));
    await writeFile(script, 'setInterval(() => {}, 1000);');
    // As `rig daemon start` at its time limit: the lock names it and its child, it is gone, the child lives on.
    await writeFile(join(root, 'launch.mjs'), `import { spawn } from 'node:child_process';
      import { acquireDaemonStartLock, currentBootId, processStartToken } from ${JSON.stringify(pathToFileURL(LOCK!).href)};
      const lock = acquireDaemonStartLock(${JSON.stringify(home)}, { bootId: currentBootId() });
      const child = spawn(process.execPath, [${JSON.stringify(script)}], { env: { HOME: ${JSON.stringify(root)} }, detached: true, stdio: 'ignore' });
      lock.recordChild(child.pid, { startToken: processStartToken(child.pid), pidNamespace: ${JSON.stringify(pidNamespace)}, host: '127.0.0.1', port: 1 });
      child.unref(); console.log(child.pid);`);
    const pid = Number(execFileSync(process.execPath, [join(root, 'launch.mjs')], { encoding: 'utf8' }));
    try {
      expect(next).toThrow(/already reserved/);
      const c = createDaemonControl({
        env: async () => ({ PATH: '/usr/bin' }), findRig: () => join(root, 'bin'), running: async () => false, home: root, openrigHome: home, unitPath: join(root, 'rig-unit'), flagsFile: join(root, 'flags'), exists: () => true,
        // What the real `rig daemon stop` does to such a child: marked, ended without a clean shutdown, its reservation kept.
        exec: async (cmd: string) => {
          if (cmd === 'systemctl') return { code: 0, stdout: '', stderr: '' };
          lock.markReservationRetained(file, await readFile(file, 'utf8'), 'stopping'); process.kill(pid, 'SIGTERM');
          await new Promise(r => setTimeout(r, 300));
          return { code: 1, stdout: '', stderr: 'no-receipt' };
        }
      });
      expect((await c.stop()).code).toBe(0);
      const started = next();
      expect(started.archived).toContain('abandoned');
      started.release();
    } finally {
      try { process.kill(pid, 'SIGKILL'); } catch { /* ended by the stop */ }
      await rm(root, { recursive: true, force: true });
    }
  });
  it('with the unit, a daemon started before it (still running after systemctl stop) is stopped by rig daemon stop', async () => {
    const { c, calls } = control({ unit: true, running: true });
    await c.stop();
    expect(calls.map(x => x.cmd)).toEqual([`systemctl --user stop ${OPENRIG_UNIT}`, '/r/rig daemon stop']);
  });
  it('while an update holds OpenRig stopped, no start goes through, with or without the unit', async () => {
    for (const unit of [true, false]) {
      const calls: string[] = [];
      const c = createDaemonControl({
        env: async () => DIRTY, findRig: () => '/r', running: async () => false, exec: async f => { calls.push(f); return { code: 0, stdout: '', stderr: '' }; }, archive: async () => null,
        exists: p => p === '/u/updating' || p.endsWith('/systemd/private') || (unit && p.endsWith(OPENRIG_UNIT)), home: '/h', flagsFile: '/f', updatingFile: '/u/updating'
      });
      expect((await c.start([])).code).toBe(1);
      expect(calls).toEqual([]);
    }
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
  it('exclusive: every action waits outside, the holder starts and stops as an action does', async () => {
    const calls: string[] = [];
    const run: RigRun = async args => { calls.push(`rig ${args.join(' ')}`); return { code: 0, stdout: '', stderr: '' }; };
    const daemon = { start: async (f: string[]) => { calls.push(`control start ${f.join(' ')}`.trim()); return { code: 0, stdout: '', stderr: '' }; }, stop: async () => { calls.push('control stop'); return { code: 0, stdout: '', stderr: '' }; } };
    const rig = createOpenRig({ run, daemon, daemonRecord: async () => undefined });
    const r = await rig.exclusive!(async act => {
      expect(await rig.act({ kind: 'daemon.stop' })).toMatchObject({ ok: false, error: 'busy' });
      expect(await rig.exclusive!(async () => 1)).toBeNull();
      expect((await act({ kind: 'daemon.stop' })).ok).toBe(true);
      expect((await act({ kind: 'daemon.start', restore: 'none', noKernel: true })).ok).toBe(true);
      expect(await rig.exclusive!(async () => 1)).toBeNull();
      return 'done';
    });
    expect(r).toBe('done');
    expect(calls.filter(c => c.startsWith('control'))).toEqual(['control stop', 'control start --no-kernel']);
    await expect(rig.exclusive!(async () => { throw new Error('x'); })).rejects.toThrow('x');
    expect(await rig.exclusive!(async () => 2)).toBe(2);
  });
  it('act: a start that fails stops the plan before start --last', async () => {
    const calls: string[] = [];
    const run: RigRun = async args => { calls.push(args.join(' ')); return { code: 0, stdout: '', stderr: '' }; };
    const daemon = { start: async () => ({ code: 1, stdout: '', stderr: 'Job for openrig-daemon.service failed' }), stop: async () => ({ code: 0, stdout: '', stderr: '' }) };
    const r = await createOpenRig({ run, daemon, daemonRecord: async () => undefined }).act({ kind: 'daemon.start', restore: 'last' });
    expect(r).toMatchObject({ ok: false, error: 'Job for openrig-daemon.service failed' });
    // OpenRig is asked whether it runs all the same; it does not.
    expect(calls).toEqual(['status --json']);
  });
});

linuxOnlySuite('linux-flow')('a stale daemon.json', () => {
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

linuxOnlySuite('linux-flow')('restore at boot', () => {
  it('is due once per boot id', () => {
    expect(restoreDue('abc\n', null)).toBe(true);
    expect(restoreDue('abc\n', 'old\n')).toBe(true);
    expect(restoreDue('abc\n', 'abc\n')).toBe(false);
    expect(restoreDue('', null)).toBe(false);
  });
});

linuxOnlySuite('linux-flow')('the guard before Ledge restarts itself', () => {
  const SERVICE_CG = '0::/user.slice/user-1000.slice/user@1000.service/app.slice/ledge-daemon.service\n';
  const SCOPE_CG = '0::/user.slice/user-1000.slice/user@1000.service/app.slice/openrig-daemon.service\n';
  const io = (cg: string | null) => ({
    pids: () => ['10', '20'],
    argv: async (pid: string) => (pid === '10' ? ['/n/node', '/n/lib/node_modules/@openrig/cli/daemon/dist/index.js'] : ['/usr/bin/tmux', '-L', 'ledge']),
    cgroup: async () => { if (cg === null) throw new Error('gone'); return cg; }
  });
  it('finds an OpenRig daemon inside Ledge\'s unit, not one in its own', async () => {
    expect(await openrigInService(inDaemonService, io(SERVICE_CG))).toEqual(['10']);
    expect(await openrigInService(inDaemonService, io(SCOPE_CG))).toEqual([]);
    expect(await openrigInService(inDaemonService, io(null))).toEqual(['10']);
    expect(await openrigAtRisk(io(SERVICE_CG))).toBe(true);
    expect(await openrigAtRisk(io(SCOPE_CG))).toBe(false);
  });
  it('a daemon is its argv[1], not a seat whose arguments name the daemon\'s path', async () => {
    const daemon = ['/n/bin/node', '/n/lib/node_modules/@openrig/cli/daemon/dist/index.js'];
    const seat = ['/h/.local/bin/claude', '--settings', '{"permissions":{"allow":["Read(/n/lib/node_modules/@openrig/cli/daemon/dist/index.js)"]}}'];
    const front = ['/n/bin/node', '/n/lib/node_modules/@openrig/cli/daemon/dist/index.js', '--instance', 'kernel'];
    expect(isOpenrigDaemon(daemon)).toBe(true);
    expect(isOpenrigDaemon(front)).toBe(true);
    expect(isOpenrigDaemon(seat)).toBe(false);
    expect(isOpenrigDaemon(['/n/bin/node', '/n/lib/node_modules/@openrig/cli/dist/index.js', 'daemon', 'start'])).toBe(false);
    expect(isOpenrigDaemon([])).toBe(false);
    const argvs: Record<string, string[]> = { '1': daemon, '2': seat, '3': front };
    expect(await openrigDaemonPids({ pids: () => ['1', '2', '3'], argv: async p => argvs[p] ?? [] })).toEqual(['1', '3']);
    const environ = async (p: string): Promise<Record<string, string>> => { if (p === '3') throw new Error('EACCES'); return { HOME: '/h' }; };
    expect(await openrigDaemons({ pids: () => ['1', '2', '3'], argv: async p => argvs[p] ?? [], environ, started: async () => undefined })).toEqual([{ pid: '1', script: daemon[1], home: '/h/.openrig' }, { pid: '3', script: daemon[1] }]);
  });
  it('a daemon is signalled only if its pid is still the same process: same start, same script, same home', async () => {
    const script = '/n/lib/node_modules/@openrig/cli/daemon/dist/index.js';
    const now = { argv: ['/n/bin/node', script], home: '/h', started: '42' }, sent: string[] = [];
    const io = { argv: async () => now.argv, environ: async () => ({ HOME: now.home }), started: async () => now.started, kill: (pid: number, s: string) => { sent.push(`${pid} ${s}`); } };
    const [p] = await openrigDaemons({ pids: () => ['7'], ...io });
    expect(p).toEqual({ pid: '7', script, home: '/h/.openrig', started: '42' });
    expect(await signalDaemon(p!, 'SIGTERM', io)).toBe(true);
    for (const change of [{ started: '43' }, { home: '/x' }, { argv: ['claude', '--settings', script] }, { argv: ['/n/bin/node', `/other${script}`] }, { argv: [] }]) {
      expect(await signalDaemon(p!, 'SIGKILL', { ...io, argv: async () => change.argv ?? now.argv, environ: async () => ({ HOME: change.home ?? '/h' }), started: async () => change.started ?? '42' })).toBe(false);
    }
    expect(await signalDaemon({ pid: '7', script }, 'SIGKILL', { ...io, started: async () => undefined })).toBe(false);
    expect(await signalDaemon(p!, 'SIGKILL', { ...io, kill: () => { throw new Error('ESRCH'); } })).toBe(false);
    expect(sent).toEqual(['7 SIGTERM']);
  });
  it('a real process that ignores SIGTERM is found by its pid, and ended by SIGKILL', async () => {
    const home = await mkdtemp(join(tmpdir(), 'signal-')), script = join(home, '@openrig/cli/daemon/dist/index.js');
    await mkdir(dirname(script), { recursive: true });
    await writeFile(script, "process.on('SIGTERM', () => console.log('no')); setInterval(() => {}, 1000); console.log('up');");
    const child = spawn(process.execPath, [script], { env: { HOME: home }, stdio: ['ignore', 'pipe', 'ignore'] });
    const said = () => new Promise<string>(res => child.stdout.once('data', d => res(String(d).trim())));
    const ended = new Promise(res => child.once('exit', (_c, s) => res(s)));
    try {
      expect(await said()).toBe('up');
      const [p] = await openrigDaemons({ pids: () => [String(child.pid)] });
      expect(p).toMatchObject({ pid: String(child.pid), script, home: join(home, '.openrig'), started: expect.stringMatching(/^\d+$/) });
      const answer = said();
      expect(await signalDaemon(p!, 'SIGTERM')).toBe(true);
      expect(await answer).toBe('no');
      expect(await signalDaemon({ ...p!, started: '1' }, 'SIGKILL')).toBe(false);
      expect(await signalDaemon(p!, 'SIGKILL')).toBe(true);
      expect(await ended).toBe('SIGKILL');
    } finally { child.kill('SIGKILL'); await rm(home, { recursive: true, force: true }); }
  });
});
