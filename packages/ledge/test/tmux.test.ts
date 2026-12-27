import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { realTmux, run } from '../src/tmux.js';
import { killTestServer, testSocketPath, until } from './helpers.js';
import { ensureLedgeDir } from '../src/paths.js';
import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { linuxOnly } from './platform.js';

const socket = `ledge-test-${process.pid}-${Date.now()}`;
const tmux = realTmux(socket, { scope: async () => false });
const name = 'ledge-t1';
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
/** The pane runs its command only once the env loader has exec'd it (#74): wait for what it shows, or for the command itself. */
const shows = (n: string, text: string) => until(async () => (await tmux.capture(n, 50))?.includes(text) ?? false);
const runs = (n: string, cmd: string) => until(async () => (await run(['-L', socket, 'display-message', '-p', '-t', `=${n}:`, '#{pane_current_command}'])).stdout.trim() === cmd);

beforeAll(async () => { process.env.LEDGE_HOME = mkdtempSync(join(tmpdir(), 'ledge-')); await ensureLedgeDir(); });
afterAll(async () => { await killTestServer(socket); });

describe('tmux', () => {
  linuxOnly('tmux')('creates a session running a command with env and cwd', async () => {
    await tmux.newSession({ name, cwd: '/tmp', env: { LEDGE_SESSION: 't1' }, command: ['sh', '-c', 'echo "LS=$LEDGE_SESSION PWD=$(pwd)"; cat'] });
    await shows(name, 'LS=');
    expect(await tmux.hasSession(name)).toBe(true);
    expect(await tmux.listSessions()).toContain(name);
    const out = await tmux.capture(name, 5);
    expect(out).toContain('LS=t1 PWD=/tmp');
  });
  linuxOnly('tmux')('gives a detached pane the PATH of its env (tmux hands it the client PATH otherwise)', async () => {
    const n = 'ledge-path';
    await tmux.newSession({ name: n, cwd: '/tmp', env: { PATH: '/ledge-test-first:/usr/bin:/bin' }, command: ['/bin/sh', '-c', 'echo "P=$PATH"; cat'] });
    await shows(n, 'P=');
    expect(await tmux.capture(n, 5)).toContain('P=/ledge-test-first:/usr/bin:/bin');
    await tmux.killSession(n);
  });
  linuxOnly('tmux')('sets a session option the terminal title can show', async () => {
    await tmux.setOption(name, '@ledge_title', 'Otto · x');
    expect((await run(['-L', socket, 'show-option', '-v', '-t', `=${name}:`, '@ledge_title'])).stdout.trim()).toBe('Otto · x');
  });
  linuxOnly('tmux')('sends text literally, then Enter separately', async () => {
    await tmux.sendText(name, '-n ; echo not-a-flag');
    await tmux.sendKeys(name, ['Enter']);
    await sleep(300);
    const out = await tmux.capture(name, 5);
    expect(out).toContain('-n ; echo not-a-flag');
  });
  linuxOnly('tmux')('capture returns only the last N lines', async () => {
    const n = 'ledge-t2';
    await tmux.newSession({ name: n, cwd: '/tmp', env: {}, command: ['sh', '-c', 'for i in $(seq 1 40); do echo line$i; done; cat'] });
    await shows(n, 'line40');
    const out = await tmux.capture(n, 5);
    expect(out!.split('\n')).toEqual(['line36', 'line37', 'line38', 'line39', 'line40']);
    await tmux.killSession(n);
  });
  linuxOnly('tmux')('sends a trailing or lone semicolon literally', async () => {
    const n = 'ledge-t3';
    await tmux.newSession({ name: n, cwd: '/tmp', env: {}, command: ['cat'] });
    await runs(n, 'cat');
    await tmux.sendText(n, 'echo hi;');
    await tmux.sendKeys(n, ['Enter']);
    await tmux.sendText(n, ';');
    await tmux.sendKeys(n, ['Enter']);
    await sleep(300);
    expect((await tmux.capture(n, 10))!.split('\n')).toEqual(['echo hi;', 'echo hi;', ';', ';']);
    await tmux.killSession(n);
  });
  linuxOnly('tmux')('sends a key name as a key: C-u is Ctrl+U (here the line kill of a cooked tty), never the text « C-u »', async () => {
    const n = 'ledge-t4';
    await tmux.newSession({ name: n, cwd: '/tmp', env: {}, command: ['cat'] });
    await runs(n, 'cat');
    await tmux.sendText(n, 'brouillon');
    await tmux.sendKeys(n, ['C-u']);
    await tmux.sendText(n, 'note');
    await tmux.sendKeys(n, ['Enter']);
    await sleep(300);
    expect((await tmux.capture(n, 10))!.split('\n').map(l => l.trimEnd())).toEqual(['note', 'note']);
    await tmux.killSession(n);
  });
  it('rejects text containing newlines', async () => {
    await expect(tmux.sendText(name, 'a\nb')).rejects.toThrow(/newline/);
    await expect(tmux.sendText(name, 'a\rb')).rejects.toThrow(/newline/);
  });
  linuxOnly('tmux')('does not prefix-match other sessions', async () => {
    for (const n of ['ledge-p1', 'ledge-p10']) await tmux.newSession({ name: n, cwd: '/tmp', env: {}, command: ['cat'] });
    await sleep(200);
    await tmux.killSession('ledge-p1');
    await sleep(100);
    await expect(tmux.sendText('ledge-p1', 'leak')).rejects.toThrow();
    await expect(tmux.sendKeys('ledge-p1', ['Enter'])).rejects.toThrow();
    expect(await tmux.capture('ledge-p1', 5)).toBeNull();
    await tmux.sendText('ledge-p10', 'ok');
    await sleep(200);
    expect(await tmux.capture('ledge-p10', 5)).toBe('ok');
    await tmux.killSession('ledge-p10');
  });
  it('reports a missing session', async () => {
    expect(await tmux.hasSession('ledge-nope')).toBe(false);
  });
  it('kills a session', async () => {
    await tmux.killSession(name);
    await sleep(100);
    expect(await tmux.hasSession(name)).toBe(false);
  });
  it('builds attach args for the dedicated server', () => {
    expect(tmux.attachArgs('ledge-a', { readOnly: true }).slice(-4)).toEqual(['attach-session', '-r', '-t', '=ledge-a']);
    expect(tmux.attachArgs('ledge-x')).toEqual(['-L', socket, '-f', expect.stringContaining('tmux.conf'), 'attach-session', '-t', '=ledge-x']);
  });
});

describe('the agent\'s pane', () => {
  linuxOnly('tmux')('is followed whichever pane is active, and found again in a session made anew', async () => {
    const n = 'ledge-follow', panes = async () => (await run(['-L', socket, 'list-panes', '-s', '-t', `=${n}`, '-F', '#{pane_id}'])).stdout.trim().split('\n');
    // Another session keeps the server, so its pane numbers go on.
    await run(['-L', socket, 'new-session', '-d', '-s', 'keeper', 'cat']);
    const make = (word: string) => tmux.newSession({ name: n, cwd: '/tmp', env: {}, command: ['sh', '-c', `echo ${word}; cat`] });
    await make('AGENT'); await shows(n, 'AGENT');
    await run(['-L', socket, 'split-window', '-t', `=${n}:`, 'sh', '-c', 'echo USER; cat']); await shows(n, 'USER');
    tmux.followAgent!(n);
    expect(await tmux.capture(n, 20)).toContain('AGENT');
    await run(['-L', socket, 'new-window', '-t', `=${n}:`, 'sh', '-c', 'echo WINDOW; cat']);
    expect(await tmux.capture(n, 20)).toContain('AGENT');
    await run(['-L', socket, 'kill-session', '-t', `=${n}`]); expect(await tmux.capture(n, 20)).toBeNull(); expect(await tmux.hasSession(n)).toBe(false);
    await make('AGAIN'); await shows(n, 'AGAIN'); expect(await panes()).toHaveLength(1);
    // Another Ledge process makes the session anew: its keys were for the agent before.
    await run(['-L', socket, 'kill-session', '-t', `=${n}`]);
    await realTmux(socket, { scope: async () => false }).newSession({ name: n, cwd: '/tmp', env: {}, command: ['sh', '-c', 'echo OTHER; cat'] });
    await expect(tmux.sendText(n, 'late')).rejects.toThrow();
    await shows(n, 'OTHER'); expect(await tmux.capture(n, 20)).not.toContain('late');
  });
  linuxOnly('tmux')('once gone, no other pane of the session is read or typed into, and the agent counts as gone', async () => {
    const n = 'ledge-gone';
    await tmux.newSession({ name: n, cwd: '/tmp', env: {}, command: ['sh', '-c', 'echo AGENT; read x'] }); await shows(n, 'AGENT');
    tmux.followAgent!(n); expect(await tmux.agentPane!(n)).toMatchObject({ pane: expect.stringMatching(/^%\d+$/), window: expect.stringMatching(/^@\d+$/) });
    await run(['-L', socket, 'split-window', '-t', `=${n}:`, 'sh', '-c', 'echo SHELL; cat']);
    expect(await tmux.hasSession(n)).toBe(true);
    await tmux.sendKeys(n, ['Enter']);
    await until(async () => (await tmux.capture(n, 20)) === null);
    await expect(tmux.sendText(n, 'rm x')).rejects.toThrow(); await expect(tmux.sendKeys(n, ['Enter'])).rejects.toThrow();
    expect(await tmux.agentPane!(n)).toBeNull(); expect(await tmux.hasSession(n)).toBe(false);
    const shell = (await run(['-L', socket, 'capture-pane', '-p', '-t', `=${n}:`])).stdout;
    expect(shell).toContain('SHELL'); expect(shell).not.toContain('rm x');
    // A daemon started since, or `ledge attach`, knows nothing of the pane that was there: the one left is still not the agent's.
    const later = realTmux(socket, { scope: async () => false }); later.followAgent!(n);
    expect(await later.hasSession(n)).toBe(false); expect(await later.capture(n, 20)).toBeNull(); expect(await later.agentPane!(n)).toBeNull();
    await expect(later.sendText(n, 'rm x')).rejects.toThrow(); await expect(later.sendKeys(n, ['Enter'])).rejects.toThrow();
    expect((await run(['-L', socket, 'capture-pane', '-p', '-t', `=${n}:`])).stdout).toBe(shell);
  });
  linuxOnly('tmux')('is found again by a daemon started since, whatever its command says', async () => {
    const n = 'ledge-later';
    await tmux.newSession({ name: n, cwd: '/tmp', env: {}, command: ['sh', '-c', 'echo AGENT; cat', 'a, b}\n%9 @9 0 #{pane_id}'] }); await shows(n, 'AGENT');
    const mine = (await run(['-L', socket, 'display-message', '-p', '-t', `=${n}:`, '#{pane_id}'])).stdout.trim();
    await run(['-L', socket, 'split-window', '-t', `=${n}:`, 'sh', '-c', 'echo USER; cat']); await shows(n, 'USER');
    const later = realTmux(socket, { scope: async () => false }); later.followAgent!(n);
    expect((await later.agentPane!(n))?.pane).toBe(mine); expect(await later.hasSession(n)).toBe(true); expect(await later.capture(n, 20)).toContain('AGENT');
  });
});

describe('test helpers', () => {
  linuxOnly('tmux')('killTestServer kills the throwaway server and removes its socket file', async () => {
    const sock = `ledge-test-helper-${process.pid}-${Date.now()}`;
    const t = realTmux(sock, { scope: async () => false });
    await t.newSession({ name: 'h', cwd: '/tmp', env: {}, command: ['sleep', '60'] });
    expect(existsSync(testSocketPath(sock))).toBe(true);
    await killTestServer(sock);
    expect(await t.listSessions()).toEqual([]);
    expect(existsSync(testSocketPath(sock))).toBe(false);
  });
});

describe('tmux no server', () => {
  linuxOnly('tmux')('listSessions is empty when no server runs on the socket', async () => {
    expect(await realTmux(`ledge-test-none-${process.pid}`).listSessions()).toEqual([]);
  });
});
