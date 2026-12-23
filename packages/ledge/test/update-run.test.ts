import { describe, it, expect, vi } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { execFile } from 'node:child_process';
import { dirname, join } from 'node:path';
import type { DaemonInfo, ServerMessage } from '@ledge/protocol';
import { checkCommand, createDaemonUpdater, npmCommand, npmEnv, lastLines, realUpdaterDeps, requestRestart, restartCommand, setupCommand, redactNetwork, errorLine, installedRoot, rootOf, SETUP_COMMAND, shellWord, type UpdaterDeps } from '../src/update/run-update.js';
import { linuxOnly } from './platform.js';

const NPM_INFO: DaemonInfo = { version: '0.2.2', install: 'npm', systemd: true };
function deps(over: Partial<UpdaterDeps> = {}): UpdaterDeps & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls, execPath: '/home/u/.local/share/nvm/v26.7.0/bin/node',
    info: () => NPM_INFO, atRisk: async () => false,
    npm: async cmd => { calls.push(`npm ${cmd.file} ${cmd.args.join(' ')}`); return { code: 0, output: 'added 1 package' }; },
    npmRoot: async (npm, version) => { calls.push(`root ${npm} ${version}`); return '/home/u/.local/share/nvm/v26.7.0/lib/node_modules'; },
    setup: async cmd => { calls.push(`setup ${cmd.file} ${cmd.args.join(' ')}`); return { code: 0, output: 'Claude Code hooks already present' }; },
    check: async cmd => { calls.push(`check ${cmd.file} ${cmd.args.join(' ')}`); // The copy on disk answers: the new one, or the running one once npm put it back.
      const v = calls.some(c => c.endsWith('@0.2.2')) ? '0.2.2' : '0.3.0'; return { code: 0, stdout: `${v}\n`, output: `${v}\n` }; },
    restart: async () => { calls.push('restart'); return 0; }, save: async () => { calls.push('save'); },
    ...over
  };
}
/** Runs a command for real, as the daemon's `check` does: its exit code, its stdout and both streams. */
const run = (cmd: { file: string; args: string[] }) => new Promise<{ code: number; stdout: string; output: string }>(res =>
  execFile(cmd.file, cmd.args, (e, stdout, stderr) => res({ code: e ? (typeof e.code === 'number' ? e.code : 1) : 0, stdout, output: `${stdout}\n${stderr}` })));
/** A global `node_modules` holding `version` of the package, its CLI made of `cli`. */
function installed(cli: string, version = '0.3.0'): string {
  const root = mkdtempSync(join(tmpdir(), 'ledge-update-'));
  mkdirSync(join(root, '@paradow', 'ledge', 'dist', 'cli'), { recursive: true });
  writeFileSync(join(root, '@paradow', 'ledge', 'package.json'), `{"version":"${version}","type":"module"}`);
  writeFileSync(join(root, '@paradow', 'ledge', 'dist', 'cli', 'index.js'), cli);
  return root;
}
/** npm's root per version: the new copy in `root`, the running 0.2.2 put back in a copy that loads. */
const roots = (root: string) => { const old = installed("console.log('0.2.2');\n", '0.2.2'); return async (_npm: string, v: string) => v === '0.2.2' ? old : root; };
/**
 * Two node folders with a space in their names, B meant to come first on the person's PATH, and the daemon's npm next to A
 * with npm's own `#!/usr/bin/env node` shebang: `sh(command)` runs a shown command in a real shell and returns what ran.
 */
function shellHarness() {
  const tmp = mkdtempSync(join(tmpdir(), 'ledge-way-back-'));
  const log = join(tmp, 'log');
  const nodeDir = (name: string) => {
    const bin = join(tmp, name, 'bin'); mkdirSync(bin, { recursive: true });
    // A node that says which one it is, then runs the script it was given (these fakes are shell scripts).
    writeFileSync(join(bin, 'node'), `#!/bin/sh\necho "${name} $*" >> "$LOG"\nexec /bin/sh "$@"\n`, { mode: 0o755 });
    return bin;
  };
  const a = nodeDir('node A'); const b = nodeDir('node B');
  // npm's own shebang; it records its arguments and the prefix npm derives from the node that runs it.
  writeFileSync(join(a, 'npm'), '#!/usr/bin/env node\necho "npm $* prefix=$(dirname "$(dirname "$(command -v node)")")" >> "$LOG"\n', { mode: 0o755 });
  const sh = (command: string) => new Promise<{ code: number; output: string; ran: string[] }>(res => execFile('/bin/sh', ['-c', command], { env: { PATH: `${b}:/usr/bin:/bin`, LOG: log } },
    (e, stdout, stderr) => res({ code: e ? 1 : 0, output: `${stdout}${stderr}`, ran: (() => { try { return readFileSync(log, 'utf8').trimEnd().split('\n'); } catch { return []; } })() })));
  return { tmp, a, b, sh };
}
const collect = () => { const sent: ServerMessage[] = []; return { sent, send: (m: ServerMessage) => { sent.push(m); } }; };

describe('npmCommand', () => {
  linuxOnly('linux-flow')('uses the npm next to the running node, not the one on PATH', () => {
    expect(npmCommand('/home/u/.local/share/nvm/v26.7.0/bin/node', '0.3.0')).toEqual({ file: '/home/u/.local/share/nvm/v26.7.0/bin/npm', args: ['i', '-g', '--prefer-online', '@paradow/ledge@0.3.0'] });
  });
});

describe('npmEnv', () => {
  it('puts the daemon node dir first in PATH and keeps the other variables', () => {
    const env = npmEnv('/n/v26/bin/node', { PATH: '/usr/bin:/bin', HTTPS_PROXY: 'http://p:1' });
    expect(env.PATH).toBe('/n/v26/bin:/usr/bin:/bin');
    expect(env.HTTPS_PROXY).toBe('http://p:1');
  });
});

describe('setupCommand', () => {
  linuxOnly('linux-flow')('runs the setup of the package npm just installed, with the daemon node, in update mode', () => {
    expect(setupCommand('/n/v26/bin/node', '/n/v26/lib/node_modules')).toEqual({ file: '/n/v26/bin/node', args: ['/n/v26/lib/node_modules/@paradow/ledge/dist/cli/index.js', 'setup', '--from-update'] });
  });
});

describe('errorLine', () => {
  it('takes setup\'s own message, else the error of a Node crash, never Node\'s version line', () => {
    expect(errorLine('Claude Code hooks already present\nledge: settings.json is not valid JSON, not modified\n')).toBe('ledge: settings.json is not valid JSON, not modified');
    const crash = "node:internal/modules/cjs/loader:1520\n  throw err;\n  ^\n\nError: Cannot find module '/p/index.js'\n    at Module._resolveFilename (node:internal:1:1) {\n  code: 'MODULE_NOT_FOUND'\n}\n\nNode.js v24.19.0\n";
    expect(errorLine(crash)).toBe("Error: Cannot find module '/p/index.js'");
    expect(errorLine('ledge setup timed out after 1 minute')).toBe('ledge setup timed out after 1 minute');
  });
});

describe('installedRoot', () => {
  const files: Record<string, string> = { '/a/node_modules/@paradow/ledge/package.json': '{"version":"0.3.0"}', '/b/node_modules/@paradow/ledge/package.json': '{"version":"0.2.2"}' };
  const read = async (p: string) => { if (p in files) return files[p]!; throw new Error('ENOENT'); };
  linuxOnly('linux-flow')('takes the first folder that holds the version asked for', async () => {
    expect(await installedRoot(['/b/node_modules', '/a/node_modules'], '0.3.0', read)).toBe('/a/node_modules');
    expect(await installedRoot(['/b/node_modules', null], '0.3.0', read)).toBeNull();
  });
  linuxOnly('linux-flow')('skips an unreadable or malformed candidate and looks at the next', async () => {
    files['/bad/node_modules/@paradow/ledge/package.json'] = '{bad';
    expect(await installedRoot(['/bad/node_modules', '/missing', '/a/node_modules'], '0.3.0', read)).toBe('/a/node_modules');
  });
  linuxOnly('linux-flow')('skips a path npm printed with a part masked as ***', async () => {
    expect(await installedRoot(['/tmp/***/node_modules', '/a/node_modules'], '0.3.0', read)).toBe('/a/node_modules');
  });
  it('rootOf: the global node_modules an npm-installed script runs from', () => {
    expect(rootOf('/n/v26/lib/node_modules/@paradow/ledge/dist/cli/index.js')).toBe('/n/v26/lib/node_modules');
    expect(rootOf('/repo/packages/ledge/dist/cli/index.js')).toBeNull();
  });
});

describe('redactNetwork', () => {
  it('replaces the network values by their names and leaves the rest', () => {
    const env = { HTTPS_PROXY: 'http://user:pw@proxy:8080', no_proxy: 'localhost', PATH: '/usr/bin' };
    expect(redactNetwork('via http://user:pw@proxy:8080 and localhost in /usr/bin', env)).toBe('via <HTTPS_PROXY> and <no_proxy> in /usr/bin');
  });
});

describe('lastLines', () => {
  it('keeps the end of npm output, without blank lines', () => {
    expect(lastLines('a\n\nnpm ERR! code EACCES\nnpm ERR! path /usr/local/lib/node_modules\n\n', 2)).toBe('npm ERR! code EACCES\nnpm ERR! path /usr/local/lib/node_modules');
  });
});

describe('createDaemonUpdater', () => {
  linuxOnly('linux-flow')('installs, runs the new version\'s setup, says so, saves the journal, then restarts', async () => {
    const d = deps(); const { sent, send } = collect();
    await createDaemonUpdater(d).update('0.3.0', send);
    expect(sent).toEqual([{ type: 'update.progress', version: '0.3.0', step: 'installing' }, { type: 'update.progress', version: '0.3.0', step: 'restarting' }]);
    expect(d.calls).toEqual([
      'npm /home/u/.local/share/nvm/v26.7.0/bin/npm i -g --prefer-online @paradow/ledge@0.3.0',
      'root /home/u/.local/share/nvm/v26.7.0/bin/npm 0.3.0',
      // #82: the new version is run once, as the service will run it, before its setup points anything at it.
      'check /home/u/.local/share/nvm/v26.7.0/bin/node /home/u/.local/share/nvm/v26.7.0/lib/node_modules/@paradow/ledge/dist/cli/index.js --version',
      'setup /home/u/.local/share/nvm/v26.7.0/bin/node /home/u/.local/share/nvm/v26.7.0/lib/node_modules/@paradow/ledge/dist/cli/index.js setup --from-update',
      'save', 'restart'
    ]);
  });
  it('reports a failed setup with its last line and ledge setup, does not restart, and is no longer busy', async () => {
    const d = deps({ setup: async () => ({ code: 1, output: 'Claude Code hooks already present\n\nledge: settings.json is not valid JSON, not modified\n' }) });
    const u = createDaemonUpdater(d); const { sent, send } = collect();
    await u.update('0.3.0', send);
    expect(sent.at(-1)).toEqual({ type: 'update.failed', version: '0.3.0', reason: 'no-systemd', setup: true, detail: 'ledge: settings.json is not valid JSON, not modified', command: SETUP_COMMAND });
    expect(SETUP_COMMAND).toBe('ledge setup');
    expect(d.calls).not.toContain('save');
    expect(d.calls).not.toContain('restart');
    expect(u.running()).toBe(false);
  });
  // Review of 851337b1: npm succeeded, so the service's files may already be the new ones; a new copy that cannot be found
  // was reported as a failed setup, with `ledge setup`, and left in place.
  linuxOnly('linux-flow')('a new copy npm cannot find is put back like one that does not load, no restart (#82, review of 851337b1)', async () => {
    const d = deps(); d.npmRoot = async (npm, v) => { d.calls.push(`root ${v}`); return v === '0.3.0' ? null : '/n/lib/node_modules'; };
    const { sent, send } = collect();
    await createDaemonUpdater(d).update('0.3.0', send);
    expect(d.calls.filter(c => !c.startsWith('check'))).toEqual(['npm /home/u/.local/share/nvm/v26.7.0/bin/npm i -g --prefer-online @paradow/ledge@0.3.0', 'root 0.3.0',
      'npm /home/u/.local/share/nvm/v26.7.0/bin/npm i -g --prefer-online @paradow/ledge@0.2.2', 'root 0.2.2',
      'setup /home/u/.local/share/nvm/v26.7.0/bin/node /n/lib/node_modules/@paradow/ledge/dist/cli/index.js setup --from-update']);
    expect(sent.at(-1)).toEqual({ type: 'update.failed', version: '0.3.0', reason: 'npm-failed', detail: '@paradow/ledge@0.3.0 not found where npm installs it' });
  });
  linuxOnly('linux-flow')('a new root that cannot be asked for is put back too, its error kept (#82, review of 851337b1)', async () => {
    const d = deps(); d.npmRoot = async (npm, v) => { if (v === '0.3.0') throw new Error('spawn npm EACCES'); return '/n/lib/node_modules'; };
    const { sent, send } = collect();
    await createDaemonUpdater(d).update('0.3.0', send);
    expect(d.calls).toContain('npm /home/u/.local/share/nvm/v26.7.0/bin/npm i -g --prefer-online @paradow/ledge@0.2.2');
    expect(d.calls).not.toContain('restart');
    expect(sent.at(-1)).toMatchObject({ reason: 'npm-failed', detail: 'npm root failed: spawn npm EACCES' });
  });
  // Issue #82: the restart is requested with `--no-block` (its exit code says the job was queued, not that the daemon came
  // back) and nothing runs the new version before it. A new daemon that cannot start (here its CLI throws
  // MODULE_NOT_FOUND on load, as in the issue) replaces a working one, and systemd restarts it in a loop.
  it('does not restart into a new version whose daemon cannot start, and says so (#82)', async () => {
    const root = installed("import './missing-module.js';\n");
    const d = deps({ execPath: process.execPath, npmRoot: roots(root), check: run });
    const u = createDaemonUpdater(d); const { sent, send } = collect();
    await u.update('0.3.0', send);
    expect(d.calls).not.toContain('restart');
    expect(sent.at(-1)).toMatchObject({ type: 'update.failed', version: '0.3.0' });
    expect(u.running()).toBe(false);
  });
  linuxOnly('linux-flow')('a new version that does not load: the running one is put back, its setup run, the old daemon never stopped (#82)', async () => {
    const d = deps({ check: async cmd => { d.calls.push(`check ${cmd.args.at(-1)}`); return d.calls.some(c => c.endsWith('0.2.2')) ? { code: 0, stdout: '0.2.2\n', output: '0.2.2\n' }
      : { code: 1, stdout: '', output: "ledge: Cannot find package 'ws' imported from /n/lib/node_modules/@paradow/ledge/dist/cli/main.js\n" }; } });
    const u = createDaemonUpdater(d); const { sent, send } = collect();
    await u.update('0.3.0', send);
    expect(d.calls).toEqual([
      'npm /home/u/.local/share/nvm/v26.7.0/bin/npm i -g --prefer-online @paradow/ledge@0.3.0',
      'root /home/u/.local/share/nvm/v26.7.0/bin/npm 0.3.0',
      'check --version',
      // The running version (0.2.2) installed again, and its own setup: the unit, the hooks and the launcher back on it.
      'npm /home/u/.local/share/nvm/v26.7.0/bin/npm i -g --prefer-online @paradow/ledge@0.2.2',
      'root /home/u/.local/share/nvm/v26.7.0/bin/npm 0.2.2',
      // The copy put back is run once too before its setup points the unit at it.
      'check --version',
      'setup /home/u/.local/share/nvm/v26.7.0/bin/node /home/u/.local/share/nvm/v26.7.0/lib/node_modules/@paradow/ledge/dist/cli/index.js setup --from-update'
    ]);
    // Neither the journal's save nor the restart: the old daemon keeps running.
    expect(d.calls).not.toContain('save');
    expect(d.calls).not.toContain('restart');
    expect(sent.at(-1)).toEqual({ type: 'update.failed', version: '0.3.0', reason: 'npm-failed', detail: "ledge: Cannot find package 'ws' imported from /n/lib/node_modules/@paradow/ledge/dist/cli/main.js" });
    expect(u.running()).toBe(false);
  });
  it('update.failed carries the error line of the new version that crashed on load (#82)', async () => {
    const root = installed("import './missing-module.js';\n");
    const d = deps({ execPath: process.execPath, npmRoot: roots(root), check: run });
    const { sent, send } = collect();
    await createDaemonUpdater(d).update('0.3.0', send);
    const failed = sent.at(-1) as Extract<ServerMessage, { type: 'update.failed' }>;
    expect(failed.reason).toBe('npm-failed');
    // The running version is back: nothing is left to run by hand (review of 5decc941).
    expect(failed).not.toHaveProperty('command');
    expect(failed.detail).toMatch(/^Error \[ERR_MODULE_NOT_FOUND\]: Cannot find module '.*missing-module\.js'/);
  });
  it('a new version that runs as another one is put back too (#82)', async () => {
    const root = installed("console.log('0.2.9');\n");
    const d = deps({ execPath: process.execPath, npmRoot: roots(root), check: run });
    const { sent, send } = collect();
    await createDaemonUpdater(d).update('0.3.0', send);
    expect(d.calls).toContain(`npm ${npmCommand(process.execPath, '0.2.2').file} i -g --prefer-online @paradow/ledge@0.2.2`);
    expect(d.calls).not.toContain('restart');
    expect(sent.at(-1)).toMatchObject({ reason: 'npm-failed', detail: '@paradow/ledge@0.3.0 runs as 0.2.9' });
  });
  it('a new version that loads and says its version is set up and restarted into (#82)', async () => {
    const root = installed("console.log('0.3.0');\n");
    const d = deps({ execPath: process.execPath, npmRoot: roots(root), check: run });
    await createDaemonUpdater(d).update('0.3.0', collect().send);
    expect(d.calls.at(-1)).toBe('restart');
    expect(d.calls.filter(c => c.startsWith('npm'))).toHaveLength(1);
  });
  // The way back names the daemon's own node and the copy's index.js: never a `ledge` from the person's PATH (review of 851337b1).
  // Each half runs with the daemon's node first on PATH: npm's bin is `#!/usr/bin/env node` (review of 4235101a).
  const VIA = `PATH=/home/u/.local/share/nvm/v26.7.0/bin:"$PATH" `;
  const NPM_BACK = `${VIA}/home/u/.local/share/nvm/v26.7.0/bin/npm i -g --prefer-online @paradow/ledge@0.2.2`;
  const RECOVERY = `${NPM_BACK} && ${VIA}/home/u/.local/share/nvm/v26.7.0/bin/node /home/u/.local/share/nvm/v26.7.0/lib/node_modules/@paradow/ledge/dist/cli/index.js setup`;
  const UNKNOWN = "; npm's global root is unknown, its setup cannot be given";
  linuxOnly('linux-flow')('the running version not put back either: no restart, the failure of the way back and the whole way back are given (#82)', async () => {
    const d = deps({ check: async () => ({ code: 1, stdout: '', output: 'Error: boom\n' }),
      npm: async cmd => { d.calls.push(`npm ${cmd.args.at(-1)}`); return cmd.args.at(-1)!.endsWith('0.2.2') ? { code: 1, output: 'npm error code ETIMEDOUT\nnpm error network request failed' } : { code: 0, output: '' }; } });
    const u = createDaemonUpdater(d); const { sent, send } = collect();
    await u.update('0.3.0', send);
    expect(d.calls).not.toContain('restart');
    expect(d.calls.filter(c => c.startsWith('setup'))).toEqual([]);
    expect(sent.at(-1)).toEqual({ type: 'update.failed', version: '0.3.0', reason: 'npm-failed',
      detail: `Error: boom; 0.2.2 not put back: npm failed (1): npm error network request failed${UNKNOWN}`, command: NPM_BACK });
    expect(u.running()).toBe(false);
  });
  linuxOnly('linux-flow')('a check that throws is a failed check: the running version is put back (#82, review of 09189bd7)', async () => {
    let first = true;
    const d = deps({ check: async () => { if (first) { first = false; throw new Error('spawn /n/node EACCES'); } return { code: 0, stdout: '0.2.2\n', output: '0.2.2\n' }; } });
    const u = createDaemonUpdater(d); const { sent, send } = collect();
    await u.update('0.3.0', send);
    expect(d.calls).toContain('npm /home/u/.local/share/nvm/v26.7.0/bin/npm i -g --prefer-online @paradow/ledge@0.2.2');
    expect(d.calls.at(-1)).toMatch(/ setup --from-update$/);
    expect(d.calls).not.toContain('restart');
    expect(sent.at(-1)).toEqual({ type: 'update.failed', version: '0.3.0', reason: 'npm-failed', detail: 'spawn /n/node EACCES' });
    expect(u.running()).toBe(false);
  });
  linuxOnly('linux-flow')('the npm of the way back throws: the failure and the whole way back are given (#82, review of 09189bd7)', async () => {
    const d = deps({ check: async () => ({ code: 1, stdout: '', output: 'Error: boom\n' }),
      npm: async cmd => { if (cmd.args.at(-1)!.endsWith('0.2.2')) throw new Error('spawn npm ENOENT'); return { code: 0, output: '' }; } });
    const { sent, send } = collect();
    await createDaemonUpdater(d).update('0.3.0', send);
    expect(sent.at(-1)).toEqual({ type: 'update.failed', version: '0.3.0', reason: 'npm-failed', detail: `Error: boom; 0.2.2 not put back: npm failed (-1): spawn npm ENOENT${UNKNOWN}`, command: NPM_BACK });
  });
  linuxOnly('linux-flow')('the setup of the way back fails: its error and the whole way back (npm, then setup) are given (#82, review of 09189bd7)', async () => {
    const d = deps({ check: async () => ({ code: 1, stdout: '', output: 'Error: boom\n' }) });
    d.check = async () => d.calls.some(c => c.endsWith('0.2.2')) ? { code: 0, stdout: '0.2.2\n', output: '0.2.2\n' } : { code: 1, stdout: '', output: 'Error: boom\n' };
    d.setup = async () => ({ code: 1, output: 'Claude Code hooks already present\nledge: systemctl --user daemon-reload failed\n' });
    const { sent, send } = collect();
    await createDaemonUpdater(d).update('0.3.0', send);
    expect(d.calls).not.toContain('restart');
    expect(sent.at(-1)).toEqual({ type: 'update.failed', version: '0.3.0', reason: 'npm-failed',
      detail: 'Error: boom; 0.2.2 not put back: setup failed (1): ledge: systemctl --user daemon-reload failed', command: RECOVERY });
  });
  linuxOnly('linux-flow')('the way back names the daemon\'s node and the restored copy\'s index.js, whatever PATH and launcher say (#82, review of 851337b1)', async () => {
    // A PATH whose first `ledge` and `node` are other installs, as with a launcher pointing elsewhere.
    const bin = mkdtempSync(join(tmpdir(), 'ledge-path-'));
    writeFileSync(join(bin, 'ledge'), '#!/bin/sh\necho other\n', { mode: 0o755 }); writeFileSync(join(bin, 'node'), '#!/bin/sh\n', { mode: 0o755 });
    const path = process.env.PATH; process.env.PATH = `${bin}:${path}`;
    try {
      const d = deps({ execPath: '/opt/my node/bin/node' });
      d.npmRoot = async (npm, v) => v === '0.3.0' ? '/opt/my node/lib/node_modules' : '/opt/restored/lib/node_modules';
      d.check = async () => d.calls.some(c => c.endsWith('0.2.2')) ? { code: 0, stdout: '0.2.2', output: '0.2.2' } : { code: 1, stdout: '', output: 'Error: boom' };
      d.setup = async () => ({ code: 1, output: 'ledge: unit not written' });
      const { sent, send } = collect();
      await createDaemonUpdater(d).update('0.3.0', send);
      expect(sent.at(-1)).toEqual({ type: 'update.failed', version: '0.3.0', reason: 'npm-failed',
        detail: 'Error: boom; 0.2.2 not put back: setup failed (1): ledge: unit not written',
        command: `PATH='/opt/my node/bin':"$PATH" '/opt/my node/bin/npm' i -g --prefer-online @paradow/ledge@0.2.2 && PATH='/opt/my node/bin':"$PATH" '/opt/my node/bin/node' /opt/restored/lib/node_modules/@paradow/ledge/dist/cli/index.js setup` });
    } finally { process.env.PATH = path; }
  });
  linuxOnly('linux-flow')('a root of the way back that cannot be asked for is not « not found »: its error is kept (#82, review of 851337b1)', async () => {
    const d = deps({ check: async () => ({ code: 1, stdout: '', output: 'Error: boom' }) });
    d.npmRoot = async (npm, v) => { if (v === '0.2.2') throw new Error('EACCES: permission denied, scandir'); return '/n/lib/node_modules'; };
    const { sent, send } = collect();
    await createDaemonUpdater(d).update('0.3.0', send);
    expect(sent.at(-1)).toEqual({ type: 'update.failed', version: '0.3.0', reason: 'npm-failed',
      // The new copy's root is not where npm reinstalls the running one: only npm's own answer would say (review of 4235101a).
      detail: `Error: boom; 0.2.2 not put back: npm root failed: EACCES: permission denied, scandir${UNKNOWN}`, command: NPM_BACK });
  });
  linuxOnly('linux-flow')('no root known at all: npm\'s half of the way back is given and the detail says why setup\'s is not (#82, review of 851337b1)', async () => {
    const d = deps(); d.npmRoot = async () => null;
    d.npm = async cmd => cmd.args.at(-1)!.endsWith('0.2.2') ? { code: 1, output: 'npm error network' } : { code: 0, output: '' };
    const { sent, send } = collect();
    await createDaemonUpdater(d).update('0.3.0', send);
    expect(sent.at(-1)).toEqual({ type: 'update.failed', version: '0.3.0', reason: 'npm-failed',
      detail: `@paradow/ledge@0.3.0 not found where npm installs it; 0.2.2 not put back: npm failed (1): npm error network${UNKNOWN}`, command: NPM_BACK });
  });
  it('the copy put back does not load either: said, its setup not run, the whole way back given (#82, review of 09189bd7)', async () => {
    const root = installed("import './missing-module.js';\n");
    const d = deps({ execPath: process.execPath, npmRoot: async () => root, check: run });
    const { sent, send } = collect();
    await createDaemonUpdater(d).update('0.3.0', send);
    expect(d.calls.filter(c => c.startsWith('setup'))).toEqual([]);
    const failed = sent.at(-1) as Extract<ServerMessage, { type: 'update.failed' }>;
    const via = `PATH=${shellWord(dirname(process.execPath))}:"$PATH" `;
    expect(failed.command).toBe(`${via}${shellWord(npmCommand(process.execPath, '0.2.2').file)} i -g --prefer-online @paradow/ledge@0.2.2 && ${via}${shellWord(process.execPath)} ${shellWord(join(root, '@paradow/ledge/dist/cli/index.js'))} setup`);
    expect(failed.detail).toMatch(/^Error \[ERR_MODULE_NOT_FOUND\].*missing-module\.js.*; 0\.2\.2 not put back: Error \[ERR_MODULE_NOT_FOUND\]/);
  });
  it('the right version on stdout with a Node warning on stderr is a success, not a reinstall (#82, review of 09189bd7)', async () => {
    const root = installed("process.emitWarning('the punycode module is deprecated', 'DeprecationWarning');\nconsole.log('0.3.0');\n");
    const d = deps({ execPath: process.execPath, npmRoot: roots(root), check: run });
    const { sent, send } = collect();
    await createDaemonUpdater(d).update('0.3.0', send);
    expect(d.calls.filter(c => c.startsWith('npm'))).toHaveLength(1);
    expect(d.calls.at(-1)).toBe('restart');
    expect(sent.at(-1)).toEqual({ type: 'update.progress', version: '0.3.0', step: 'restarting' });
  });
  // Review of 4235101a: npm's bin is `#!/usr/bin/env node`, so the daemon's npm retyped in a shell whose PATH starts with
  // another node ran under that node. The command is run here by a real shell, with node B first on PATH.
  linuxOnly('linux-flow')('the way back, run by a shell whose PATH starts with another node, runs npm and setup with the daemon\'s node (#82, review of 4235101a)', async () => {
    const { tmp, a, sh } = shellHarness();
    const restored = join(tmp, 'restored lib', 'node_modules');
    mkdirSync(join(restored, '@paradow', 'ledge', 'dist', 'cli'), { recursive: true });
    const cli = join(restored, '@paradow', 'ledge', 'dist', 'cli', 'index.js');
    writeFileSync(cli, 'echo "cli $*" >> "$LOG"\n');
    const d = deps({ execPath: join(a, 'node') });
    d.npmRoot = async (npm, v) => v === '0.2.2' ? restored : '/n/lib/node_modules';
    d.check = async () => d.calls.some(c => c.endsWith('0.2.2')) ? { code: 0, stdout: '0.2.2', output: '0.2.2' } : { code: 1, stdout: '', output: 'Error: boom' };
    d.setup = async () => ({ code: 1, output: 'ledge: unit not written' });
    const { sent, send } = collect();
    await createDaemonUpdater(d).update('0.3.0', send);
    const failed = sent.at(-1) as Extract<ServerMessage, { type: 'update.failed' }>;
    expect(await sh(failed.command!)).toEqual({ code: 0, output: '', ran: [
      `node A ${join(a, 'npm')} i -g --prefer-online @paradow/ledge@0.2.2`,
      `npm i -g --prefer-online @paradow/ledge@0.2.2 prefix=${join(tmp, 'node A')}`,
      `node A ${cli} setup`,
      'cli setup'
    ] });
  });
  // Review of 5decc941: the retry offered when the first npm fails, and the npm command given without systemd, were the bare
  // `<npm> i -g …`, unquoted and run by whatever node comes first on the person's PATH.
  linuxOnly('linux-flow')('the retry given when npm fails, run by a shell whose PATH starts with another node, runs with the daemon\'s node (#82, review of 5decc941)', async () => {
    const { tmp, a, sh } = shellHarness();
    const d = deps({ execPath: join(a, 'node'), npm: async () => ({ code: 1, output: 'npm error code ETIMEDOUT' }) });
    const { sent, send } = collect();
    await createDaemonUpdater(d).update('0.3.0', send);
    const failed = sent.at(-1) as Extract<ServerMessage, { type: 'update.failed' }>;
    expect(failed.reason).toBe('npm-failed');
    expect(await sh(failed.command!)).toEqual({ code: 0, output: '', ran: [`node A ${join(a, 'npm')} i -g --prefer-online @paradow/ledge@0.3.0`, `npm i -g --prefer-online @paradow/ledge@0.3.0 prefix=${join(tmp, 'node A')}`] });
  });
  linuxOnly('linux-flow')('the npm command given without systemd, run by a shell whose PATH starts with another node, runs with the daemon\'s node (#82, review of 5decc941)', async () => {
    const { tmp, a, sh } = shellHarness();
    const d = deps({ execPath: join(a, 'node'), info: () => ({ ...NPM_INFO, systemd: false }) });
    const { sent, send } = collect();
    await createDaemonUpdater(d).update('0.3.0', send);
    const failed = sent.at(-1) as Extract<ServerMessage, { type: 'update.failed' }>;
    expect(failed.reason).toBe('no-systemd');
    expect(await sh(failed.command!)).toEqual({ code: 0, output: '', ran: [`node A ${join(a, 'npm')} i -g --prefer-online @paradow/ledge@0.3.0`, `npm i -g --prefer-online @paradow/ledge@0.3.0 prefix=${join(tmp, 'node A')}`] });
  });
  linuxOnly('linux-flow')('a way back where npm reported no root names no setup, even when the daemon\'s own copy was run and set up (#82, review of 4235101a)', async () => {
    // npm 11 masks its answer as ***: the daemon's own folder holds the running version, good enough to run it, not to retype.
    const d = deps({ ownRoot: async v => v === '0.2.2' ? '/own/lib/node_modules' : null });
    d.npmRoot = async (npm, v) => { d.calls.push(`root ${v}`); return v === '0.3.0' ? '/home/u/.local/share/nvm/v26.7.0/lib/node_modules' : null; };
    d.check = async () => d.calls.some(c => c.endsWith('0.2.2')) ? { code: 0, stdout: '0.2.2', output: '0.2.2' } : { code: 1, stdout: '', output: 'Error: boom' };
    d.setup = async cmd => { d.calls.push(`setup ${cmd.args[0]}`); return { code: 1, output: 'ledge: unit not written' }; };
    const { sent, send } = collect();
    await createDaemonUpdater(d).update('0.3.0', send);
    expect(d.calls).toContain('setup /own/lib/node_modules/@paradow/ledge/dist/cli/index.js');
    expect(sent.at(-1)).toEqual({ type: 'update.failed', version: '0.3.0', reason: 'npm-failed',
      detail: `Error: boom; 0.2.2 not put back: setup failed (1): ledge: unit not written${UNKNOWN}`, command: NPM_BACK });
  });
  linuxOnly('linux-flow')('the real npm root keeps npm\'s failure, its stderr line included, and reads a good answer (#82, review of 4235101a)', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'ledge-npm-root-'));
    const failing = join(tmp, 'npm-fails'); const answering = join(tmp, 'npm-answers');
    writeFileSync(failing, '#!/bin/sh\necho "npm error code EACCES" >&2\necho "npm error path /usr/lib/node_modules" >&2\nexit 1\n', { mode: 0o755 });
    const root = installed("console.log('0.2.2');\n", '0.2.2');
    writeFileSync(answering, `#!/bin/sh\necho "${root}"\n`, { mode: 0o755 });
    const real = realUpdaterDeps({ info: NPM_INFO, save: async () => {} });
    await expect(real.npmRoot(failing, '0.2.2')).rejects.toThrow('npm root -g exited 1: npm error path /usr/lib/node_modules');
    expect(await real.npmRoot(answering, '0.2.2')).toBe(root);
    expect(await real.npmRoot(answering, '0.3.0')).toBeNull();
  }, 20_000);
  it('shellWord leaves a plain word as is and single-quotes the rest', () => {
    expect(shellWord('/n/v26/bin/node')).toBe('/n/v26/bin/node');
    expect(shellWord('@paradow/ledge@0.2.2')).toBe('@paradow/ledge@0.2.2');
    expect(shellWord('/opt/my node/bin/node')).toBe("'/opt/my node/bin/node'");
    expect(shellWord("/o'k/$x")).toBe("'/o'\\''k/$x'");
  });
  linuxOnly('linux-flow')('checkCommand runs the installed copy\'s CLI with the daemon node, as the unit does', () => {
    expect(checkCommand('/n/v26/bin/node', '/n/v26/lib/node_modules')).toEqual({ file: '/n/v26/bin/node', args: ['/n/v26/lib/node_modules/@paradow/ledge/dist/cli/index.js', '--version'] });
  });
  it('runs no setup when npm failed', async () => {
    const d = deps({ npm: async () => ({ code: 1, output: 'npm ERR!' }) });
    await createDaemonUpdater(d).update('0.3.0', collect().send);
    expect(d.calls.some(c => c.startsWith('setup') || c.startsWith('root'))).toBe(false);
  });
  it('stays busy once the restart is requested', async () => {
    const u = createDaemonUpdater(deps()); const b = collect();
    await u.update('0.3.0', collect().send);
    await u.update('0.3.0', b.send);
    expect(b.sent).toEqual([{ type: 'update.failed', version: '0.3.0', reason: 'busy' }]);
  });
  it('refuses a clone and gives its command, touching nothing', async () => {
    const d = deps({ info: () => ({ version: '0.2.2', install: 'git', systemd: true, manual: 'cd /c && git pull' }) }); const { sent, send } = collect();
    await createDaemonUpdater(d).update('0.3.0', send);
    expect(sent).toEqual([{ type: 'update.failed', version: '0.3.0', reason: 'git-install', command: 'cd /c && git pull' }]);
    expect(d.calls).toEqual([]);
  });
  linuxOnly('linux-flow')('refuses without systemd and gives the npm command', async () => {
    const d = deps({ info: () => ({ ...NPM_INFO, systemd: false }) }); const { sent, send } = collect();
    await createDaemonUpdater(d).update('0.3.0', send);
    expect(sent[0]).toMatchObject({ reason: 'no-systemd', command: 'PATH=/home/u/.local/share/nvm/v26.7.0/bin:"$PATH" /home/u/.local/share/nvm/v26.7.0/bin/npm i -g --prefer-online @paradow/ledge@0.3.0' });
    expect(d.calls).toEqual([]);
  });
  it('refuses when the tmux server lives in the daemon service', async () => {
    const d = deps({ atRisk: async () => true }); const { sent, send } = collect();
    await createDaemonUpdater(d).update('0.3.0', send);
    expect(sent).toEqual([{ type: 'update.failed', version: '0.3.0', reason: 'sessions-at-risk' }]);
    expect(d.calls).toEqual([]);
  });
  linuxOnly('linux-flow')('reports npm failures with its output and never restarts', async () => {
    const d = deps({ npm: async () => ({ code: 243, output: 'npm ERR! code EACCES\nnpm ERR! path /usr/local/lib/node_modules\n' }) }); const { sent, send } = collect();
    await createDaemonUpdater(d).update('0.3.0', send);
    expect(sent.at(-1)).toMatchObject({ type: 'update.failed', reason: 'npm-failed', detail: expect.stringContaining('EACCES'),
      command: 'PATH=/home/u/.local/share/nvm/v26.7.0/bin:"$PATH" /home/u/.local/share/nvm/v26.7.0/bin/npm i -g --prefer-online @paradow/ledge@0.3.0' });
    expect(d.calls).not.toContain('restart');
  });
  it('answers busy while an update runs', async () => {
    let release!: () => void;
    const d = deps({ npm: () => new Promise(r => { release = () => r({ code: 1, output: 'x' }); }) });
    const u = createDaemonUpdater(d); const a = collect(); const b = collect();
    const first = u.update('0.3.0', a.send);
    await vi.waitFor(() => expect(u.running()).toBe(true));
    await u.update('0.3.0', b.send);
    expect(b.sent).toEqual([{ type: 'update.failed', version: '0.3.0', reason: 'busy' }]);
    release(); await first;
    expect(u.running()).toBe(false);
  });
  it('reports a failed systemctl restart with its command and is no longer busy', async () => {
    const d = deps({ restart: async () => 1 }); const u = createDaemonUpdater(d); const { sent, send } = collect();
    await u.update('0.3.0', send);
    expect(sent.at(-1)).toEqual({ type: 'update.failed', version: '0.3.0', reason: 'no-systemd', command: 'systemctl --user restart ledge-daemon' });
    expect(u.running()).toBe(false);
  });
  it('turns a throw before npm succeeded into npm-failed with a detail, and is no longer busy', async () => {
    for (const over of [{ atRisk: async () => { throw new Error('no proc'); } }, { npm: async () => { throw new Error('spawn EACCES'); } }] as Partial<UpdaterDeps>[]) {
      const u = createDaemonUpdater(deps(over)); const { sent, send } = collect();
      await u.update('0.3.0', send);
      expect(sent.at(-1)).toMatchObject({ type: 'update.failed', version: '0.3.0', reason: 'npm-failed', detail: expect.stringMatching(/no proc|EACCES/) });
      expect(u.running()).toBe(false);
    }
  });
  it('after npm succeeded, a throw never says npm failed: setup\'s own steps report the setup, the restart\'s the restart', async () => {
    // A root that throws is put back instead (#82, review of 851337b1): see « a new root that cannot be asked for ».
    for (const over of [{ setup: async () => { throw new Error('spawn E2BIG'); } }] as Partial<UpdaterDeps>[]) {
      const d = deps(over); const u = createDaemonUpdater(d); const { sent, send } = collect();
      await u.update('0.3.0', send);
      expect(sent.at(-1)).toEqual({ type: 'update.failed', version: '0.3.0', reason: 'no-systemd', setup: true, detail: expect.stringMatching(/ENOMEM|E2BIG/), command: 'ledge setup' });
      expect(d.calls).not.toContain('restart');
      expect(u.running()).toBe(false);
    }
    const u = createDaemonUpdater(deps({ save: async () => { throw new Error('disk full'); } })); const { sent, send } = collect();
    await u.update('0.3.0', send);
    expect(sent.at(-1)).toEqual({ type: 'update.failed', version: '0.3.0', reason: 'no-systemd', detail: 'disk full', command: 'systemctl --user restart ledge-daemon' });
    expect(u.running()).toBe(false);
  });
  it('answers busy to the asking client only, not to the running flow', async () => {
    let release!: () => void;
    const u = createDaemonUpdater(deps({ npm: () => new Promise(r => { release = () => r({ code: 1, output: 'x' }); }) }));
    const all = collect(); const asker = collect();
    const first = u.update('0.3.0', all.send);
    await vi.waitFor(() => expect(u.running()).toBe(true));
    await u.update('0.3.0', all.send, asker.send);
    expect(asker.sent).toEqual([{ type: 'update.failed', version: '0.3.0', reason: 'busy' }]);
    expect(all.sent).not.toContainEqual(expect.objectContaining({ reason: 'busy' }));
    release(); await first;
  });
});

describe('requestRestart', () => {
  const sh = (script: string) => ({ file: '/bin/sh', args: ['-c', script] });
  it('queues the job without waiting for it', () => {
    expect(restartCommand).toEqual({ file: 'systemctl', args: ['--user', 'restart', '--no-block', 'ledge-daemon.service'] });
  });
  linuxOnly('linux-flow')('a systemctl ended by the SIGTERM systemd sends the whole service is a restart under way, not a refusal', async () => {
    expect(await requestRestart(sh('kill -TERM $$'))).toBe(0);
  });
  linuxOnly('linux-flow')('keeps a refusal: its exit code, another signal, a systemctl that cannot be run', async () => {
    expect(await requestRestart(sh('exit 0'))).toBe(0);
    expect(await requestRestart(sh('exit 5'))).toBe(5);
    expect(await requestRestart(sh('kill -KILL $$'))).toBe(1);
    expect(await requestRestart({ file: '/nonexistent/systemctl', args: [] })).toBe(1);
  });
});

describe('createDaemonUpdater: restart alone', () => {
  it('says so, saves the journal, then restarts, without npm; and stays busy', async () => {
    const d = deps(); const u = createDaemonUpdater(d); const { sent, send } = collect();
    await u.restart(send);
    expect(sent).toEqual([{ type: 'update.progress', version: '0.2.2', step: 'restarting' }]);
    expect(d.calls).toEqual(['save', 'restart']);
    const b = collect();
    await u.update('0.3.0', b.send);
    expect(b.sent).toEqual([{ type: 'update.failed', version: '0.3.0', reason: 'busy' }]);
  });
  it('refuses without systemd, with sessions at risk, and while an update runs, touching nothing', async () => {
    const noSystemd = deps({ info: () => ({ ...NPM_INFO, systemd: false }) }); const a = collect();
    await createDaemonUpdater(noSystemd).restart(a.send);
    expect(a.sent).toEqual([{ type: 'update.failed', version: '0.2.2', reason: 'no-systemd', command: 'systemctl --user restart ledge-daemon' }]);
    const risky = deps({ atRisk: async () => true }); const b = collect();
    await createDaemonUpdater(risky).restart(b.send);
    expect(b.sent).toEqual([{ type: 'update.failed', version: '0.2.2', reason: 'sessions-at-risk' }]);
    let release!: () => void;
    const slow = deps({ npm: () => new Promise(r => { release = () => r({ code: 0, output: '' }); }) });
    const u = createDaemonUpdater(slow); const c = collect(); const asker = collect();
    const running = u.update('0.3.0', c.send);
    await new Promise(r => setTimeout(r, 0));
    await u.restart(c.send, asker.send);
    expect(asker.sent).toEqual([{ type: 'update.failed', version: '0.2.2', reason: 'busy' }]);
    release(); await running;
    expect([...noSystemd.calls, ...risky.calls]).toEqual([]);
  });
  it('a refused systemctl lets a later restart through', async () => {
    let code = 1;
    const d = deps({ restart: async () => code }); const u = createDaemonUpdater(d); const a = collect();
    await u.restart(a.send);
    expect(a.sent.at(-1)).toMatchObject({ type: 'update.failed', reason: 'no-systemd' });
    code = 0; const b = collect();
    await u.restart(b.send);
    expect(b.sent).toEqual([{ type: 'update.progress', version: '0.2.2', step: 'restarting' }]);
  });
});

describe('realUpdaterDeps: OMP processes the daemon owns', () => {
  it('a live OMP session puts the update at risk (a restart would end it), whatever tmux says; none, tmux decides', async () => {
    const live = realUpdaterDeps({ info: NPM_INFO, save: async () => {}, ownedLive: () => 1 });
    expect(await live.atRisk()).toBe(true);
  });
});

describe('while OpenRig is being updated (#164)', () => {
  it('neither an update nor a restart of Ledge begins: only the asker is told, busy', async () => {
    let updating = true;
    const d = deps({ openrigUpdating: () => updating }), u = createDaemonUpdater(d), all = collect(), asker = collect();
    await u.update('0.3.0', all.send, asker.send);
    await u.restart(all.send, asker.send);
    expect(all.sent).toEqual([]);
    expect(asker.sent).toEqual([{ type: 'update.failed', version: '0.3.0', reason: 'busy' }, { type: 'update.failed', version: '0.2.2', reason: 'busy' }]);
    expect(d.calls).toEqual([]);
    updating = false;
    await u.restart(all.send, asker.send);
    expect(d.calls).toContain('restart');
  });
});
