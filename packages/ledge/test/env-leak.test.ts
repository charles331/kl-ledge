import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ensureLedgeDir } from '../src/paths.js';
import { envDir, envLoaderCommand, envScript, procEnv, realTmux, run, systemdAvailable, writeEnvFile, type runFile } from '../src/tmux.js';
import { agentEnv, agentIdArgs, spawnSession, unsetFor } from '../src/spawn.js';
import { presentedKey, sessionKey, sessionKeyFile, SESSION_KEY_FILE_VAR, SESSION_KEY_VAR } from '../src/auth.js';
import { killTestServer, until } from './helpers.js';
import { isWindows, linuxOnly, linuxOnlySuite } from './platform.js';

/** A value that must never show on a command line: fake, so a leak in a failing test exposes nothing. */
const CANARY = 'leak-canary';
const TOKEN = 'a'.repeat(64);

beforeEach(async () => {
  process.env.LEDGE_HOME = mkdtempSync(join(tmpdir(), 'ledge-'));
  await ensureLedgeDir();
});

type Call = { file: string; args: string[]; env?: NodeJS.ProcessEnv };
/** A runFile that records every command and answers like tmux with no server yet (so the start is scoped). */
function recorder(fail = false): { calls: Call[]; exec: typeof runFile } {
  const calls: Call[] = [];
  const exec: typeof runFile = async (file, args, env) => {
    calls.push({ file, args, ...(env ? { env } : {}) });
    if (args.includes('list-sessions')) return { code: 1, stdout: '', stderr: 'no server running' };
    return fail ? { code: 1, stdout: '', stderr: 'boom' } : { code: 0, stdout: '', stderr: '' };
  };
  return { calls, exec };
}

// The env file and its /bin/sh loader belong to tmux panes; ConPTY panes take the environment straight from the spawn.
linuxOnlySuite('tmux')('the environment never reaches a command line', () => {
  it('tmux and systemd-run get no KEY=VALUE: the values wait in a file only the user reads', async () => {
    const { calls, exec } = recorder();
    const tmux = realTmux('ledge-x', { scope: async () => true, runFile: exec });
    await tmux.newSession({ name: 'ledge-ab12', cwd: '/tmp', env: { FAKE_SECRET: CANARY, LEDGE_SESSION_KEY: CANARY, PATH: '/canary-bin:/usr/bin' }, unset: ['OPENRIG_SESSION_NAME'], command: ['claude', '--session-id', 'x'] });
    const start = calls.find(c => c.file === 'systemd-run')!;
    expect(start).toBeDefined();
    for (const c of calls) {
      expect(c.args.join('\n')).not.toContain(CANARY);
      expect(c.args).not.toContain('-e');
    }
    // The pane's command reads the file, then runs the agent with its argv untouched.
    const at = start.args.indexOf('/bin/sh');
    const file = start.args[at + 3]!;
    expect(start.args.slice(at + 4)).toEqual(['claude', '--session-id', 'x']);
    expect(file.startsWith(envDir())).toBe(true);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(statSync(envDir()).mode & 0o777).toBe(0o700);
    const script = readFileSync(file, 'utf8');
    expect(script).toContain(`export FAKE_SECRET='${CANARY}'`);
    expect(script).toContain('unset OPENRIG_SESSION_NAME');
    // Kept: the client carries the pane's PATH (tmux gives a detached pane the client's), and never a seat's identity.
    expect(start.env?.PATH).toBe('/canary-bin:/usr/bin');
  });

  it('a failed start leaves no file behind', async () => {
    const { exec } = recorder(true);
    const tmux = realTmux('ledge-x', { scope: async () => false, runFile: exec });
    await expect(tmux.newSession({ name: 'ledge-ab12', cwd: '/tmp', env: { FAKE_SECRET: CANARY }, command: ['cat'] })).rejects.toThrow(/new-session failed/);
    expect(readdirSync(envDir())).toEqual([]);
  });

  it('a file its pane never read is dropped by a later start', async () => {
    const old = await writeEnvFile({ FAKE_SECRET: CANARY }, []);
    const past = new Date(Date.now() - 11 * 60_000);
    utimesSync(old, past, past);
    const fresh = await writeEnvFile({}, []);
    expect(existsSync(fresh)).toBe(true);
    expect(existsSync(old)).toBe(false);
  });

  it('the loader gives the exact values, unsets, deletes the file before the agent runs', () => {
    const tricky = `it's $HOME \`id\` "q" \\ back\nnext line`;
    const file = join(mkdtempSync(join(tmpdir(), 'ledge-env-')), 'e');
    writeFileSync(file, envScript({ TRICKY: tricky, 'NOT-A-NAME': 'x', PPID: '1' }, ['DROP_ME']), { mode: 0o600 });
    const [cmd, ...args] = envLoaderCommand(file, ['/bin/sh', '-c', 'printf "%s|%s|%s" "$TRICKY" "${DROP_ME-unset}" "$(test -e "$0" && echo here || echo gone)"', file]);
    const r = spawnSync(cmd!, args, { encoding: 'utf8', env: { PATH: process.env.PATH, DROP_ME: 'still' } });
    expect(r.status).toBe(0);
    expect(r.stdout).toBe(`${tricky}|unset|gone`);
  });
});

describe('a Codex session names its key by a file, never on its command line', () => {
  it('agentIdArgs carries the file, spawnSession writes it for the user only', async () => {
    writeFileSync(join(process.env.LEDGE_HOME!, 'token'), `${TOKEN}\n`);
    const key = sessionKey('cd34')!;
    expect(agentIdArgs('codex', 'cd34').join(' ')).not.toContain(key);
    expect(agentIdArgs('codex', 'cd34')).toContain(`shell_environment_policy.set.${SESSION_KEY_FILE_VAR}=${JSON.stringify(sessionKeyFile('cd34'))}`);
    const created: Array<{ command: string[] }> = [];
    const tmux = { newSession: async (o: { command: string[] }) => { created.push(o); } } as never;
    await spawnSession({ tool: 'codex', args: [], cwd: '/tmp', tmux, id: 'cd34', taken: { names: [], ids: [] }, env: { PATH: '/usr/bin' } });
    expect(created[0]!.command.join(' ')).not.toContain(key);
    expect(readFileSync(sessionKeyFile('cd34'), 'utf8').trim()).toBe(key);
    if (!isWindows) expect(statSync(sessionKeyFile('cd34')).mode & 0o777).toBe(0o600);
  });

  it('presentedKey: the file first (a shared Codex daemon holds another session\'s key), else the environment', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'ledge-key-')), 'k');
    writeFileSync(file, `${'b'.repeat(64)}\n`);
    expect(presentedKey({ [SESSION_KEY_FILE_VAR]: file, [SESSION_KEY_VAR]: 'c'.repeat(64) })).toBe('b'.repeat(64));
    expect(presentedKey({ [SESSION_KEY_FILE_VAR]: join(file, 'gone'), [SESSION_KEY_VAR]: 'c'.repeat(64) })).toBe('c'.repeat(64));
    expect(presentedKey({})).toBeUndefined();
  });

  it('an agent launched from a Codex shell does not inherit that session\'s key file or id', () => {
    expect(agentEnv({ [SESSION_KEY_FILE_VAR]: '/x/keys/cd34', LEDGE_CODEX_HOOK_SESSION: 'cd34', HOME: '/h' }, {})).toEqual({ HOME: '/h' });
  });

  linuxOnly('tmux')('nor its pane from a tmux server a Codex shell started: the loader unsets them', () => {
    // review-qa: the server's global environment reaches the pane; envScript only adds, so these must be unset.
    const env = agentEnv({ HOME: '/h' }, { LEDGE_SESSION: 'ef56', [SESSION_KEY_VAR]: 'd'.repeat(64) });
    const file = join(mkdtempSync(join(tmpdir(), 'ledge-env-')), 'e');
    writeFileSync(file, envScript(env, unsetFor(env)), { mode: 0o600 });
    const [cmd, ...args] = envLoaderCommand(file, ['/bin/sh', '-c', 'printf "%s|%s|%s" "${LEDGE_SESSION_KEY_FILE-unset}" "${LEDGE_CODEX_HOOK_SESSION-unset}" "$LEDGE_SESSION"']);
    const r = spawnSync(cmd!, args, { encoding: 'utf8', env: { PATH: process.env.PATH, LEDGE_SESSION_KEY_FILE: '/previous/key', LEDGE_CODEX_HOOK_SESSION: 'cd34' } });
    expect(r.stdout).toBe('unset|unset|ef56');
  });

  it('a Codex pane does not keep them either: its thread override sets them for its own commands', () => {
    expect(unsetFor({ LEDGE_CODEX_SESSION: 'cd34' })).toEqual(expect.arrayContaining(['LEDGE_CODEX_HOOK_SESSION', 'LEDGE_SESSION_KEY_FILE']));
  });
});

describe('procEnv', () => {
  it('reads one variable of a process\'s starting environment', async () => {
    const read = async () => Buffer.from('A=1\0B=x=y\0');
    expect(await procEnv(7, 'B', read)).toBe('x=y');
    expect(await procEnv(7, 'C', read)).toBeNull();
    expect(await procEnv(7, 'A', async () => { throw new Error('gone'); })).toBeUndefined();
  });
});

const socket = `ledge-leak-${process.pid}-${Date.now()}`;
const scoped = `ledge-leak-scope-${process.pid}-${Date.now()}`;
afterAll(async () => { await killTestServer(socket); await killTestServer(scoped); });

/** Every process's command line on this machine that holds `text`. */
function cmdlinesWith(text: string): string[] {
  const found: string[] = [];
  for (const pid of readdirSync('/proc').filter(p => /^\d+$/.test(p))) {
    try { const c = readFileSync(`/proc/${pid}/cmdline`, 'utf8'); if (c.includes(text)) found.push(`${pid}: ${c.replaceAll('\0', ' ')}`); } catch { /* gone */ }
  }
  return found;
}

describe.skipIf(process.platform !== 'linux')('a real tmux on a private socket', () => {
  it('the pane has the value, no command line shows it, the file is gone', async () => {
    const canary = `${CANARY}-${process.pid}`;
    const tmux = realTmux(socket, { scope: async () => false });
    await tmux.newSession({ name: 'ledge-leak', cwd: '/tmp', env: { FAKE_SECRET: canary, PATH: process.env.PATH! }, command: ['sh', '-c', 'echo "V=$FAKE_SECRET"; exec cat'] });
    await until(async () => (await tmux.capture('ledge-leak', 5))?.includes(`V=${canary}`) ?? false);
    expect(cmdlinesWith(canary)).toEqual([]);
    expect(readdirSync(envDir())).toEqual([]);
    expect(await tmux.sessionEnv!('ledge-leak', 'FAKE_SECRET')).toBe(canary);
    expect((await run(['-L', socket, 'show-environment', '-t', '=ledge-leak'])).stdout).not.toContain(canary);
  });

  it.skipIf(!systemdAvailable())('nor the systemd scope that starts the server', async () => {
    const canary = `${CANARY}-scope-${process.pid}`;
    const tmux = realTmux(scoped, { scope: async () => true });
    await tmux.newSession({ name: 'ledge-leak', cwd: '/tmp', env: { FAKE_SECRET: canary, PATH: process.env.PATH! }, command: ['cat'] });
    const pid = (await run(['-L', scoped, 'list-sessions', '-F', '#{pid}'])).stdout.trim();
    const unit = /ledge-tmux-\d+\.scope/.exec(readFileSync(`/proc/${pid}/cgroup`, 'utf8'))![0];
    const shown = spawnSync('systemctl', ['--user', 'show', '-p', 'Description', unit], { encoding: 'utf8' }).stdout;
    expect(shown).toMatch(/Description=/);
    expect(shown).not.toContain(canary);
    expect(cmdlinesWith(canary)).toEqual([]);
  });
});
