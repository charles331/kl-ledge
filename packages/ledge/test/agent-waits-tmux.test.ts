import { afterAll, beforeAll, expect } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Session } from '@ledge/protocol';
import { readFileSync } from 'node:fs';
import { startPoller } from '../src/daemon/poller.js';
import { startServer } from '../src/daemon/server.js';
import { ensureLedgeDir } from '../src/paths.js';
import { realTmux, run } from '../src/tmux.js';
import { Store } from '../src/daemon/store.js';
import { createAgentWaits } from '../src/daemon/agentWaits.js';
import { killTestServer, until } from './helpers.js';
import { linuxOnly } from './platform.js';

const socket = `ledge-test-waits-${process.pid}-${Date.now()}`;
const tmux = realTmux(socket, { scope: async () => false });
const dir = mkdtempSync(join(tmpdir(), 'ledge-waits-'));
beforeAll(async () => { process.env.LEDGE_HOME = mkdtempSync(join(tmpdir(), 'ledge-')); await ensureLedgeDir(); });
afterAll(async () => { await killTestServer(socket); rmSync(dir, { recursive: true, force: true }); });

linuxOnly('tmux')('a real tmux hands over what agy says, and shows nothing of it', async () => {
  const go = join(dir, 'go');
  const say = (state: string) => `printf '\\033]7501;state=${state}:app=antigravity:msg=QXBwcm92ZSBzdWJhZ2VudCBhY3Rpb24=\\007'`;
  const wait = (n: number) => `while [ ! -e ${go}${n} ]; do sleep 0.05; done`;
  await tmux.newSession({ name: 'ledge-w1', cwd: '/tmp', env: {}, command: ['sh', '-c', `echo READY; ${wait(1)}; ${say('blocked:kind=permission')}; echo ASKED; ${wait(2)}; ${say('working')}; echo WENT; cat`] });
  await until(async () => (await tmux.capture('ledge-w1', 20))?.includes('READY') ?? false);
  let clock = Date.now();
  const store = new Store(), at = new Date(clock).toISOString();
  store.upsert({ id: 'w1', name: 'Nova', tool: 'agy', cwd: '/tmp', project: 'tmp', title: 't', tmuxSession: 'ledge-w1', state: 'working', helpers: [], startedAt: at, lastActivityAt: at, source: 'launcher' } as Session);
  const waits = createAgentWaits({ store, now: () => new Date(clock).toISOString(), controlArgs: n => tmux.controlArgs!(n) });
  const look = () => { clock += 500; waits.step('w1', { read: false, rest: false }); };
  try {
    look();
    await new Promise(r => setTimeout(r, 300));
    writeFileSync(`${go}1`, '');
    await until(() => { look(); return store.get('w1')?.pending !== undefined; });
    expect(store.get('w1')?.pending).toMatchObject({ text: 'Approve subagent action', terminal: { why: 'unread', asks: 'permission' } });
    expect(await tmux.capture('ledge-w1', 20)).not.toContain('7501');
    // The user splits the window: another agy there, now the active pane, speaks for itself only.
    const other = `${say('working')}; ${say('idle')}; echo OTHER; cat`;
    expect((await run(['-L', socket, 'split-window', '-t', '=ledge-w1:', 'sh', '-c', other])).code).toBe(0);
    await until(async () => (await tmux.capture('ledge-w1', 20))?.includes('OTHER') ?? false);
    await new Promise(r => setTimeout(r, 300)); look();
    expect(store.get('w1')?.pending?.text).toBe('Approve subagent action');
    writeFileSync(`${go}2`, '');
    await until(() => store.get('w1')?.pending === undefined);
    expect(store.get('w1')?.state).toBe('working');
  } finally { waits.stop(); }
});

linuxOnly('tmux')('the screen read, the signal and the keys are agy\'s pane\'s, with another one active', async () => {
  const go = join(dir, 'b'), mcp = join(import.meta.dirname, 'fixtures/panes/agy-164-mcp.txt');
  expect(readFileSync(mcp, 'utf8')).toContain('Allow calling');
  const say = `printf '\\033]7501;state=blocked:kind=permission:app=antigravity:msg=QXBwcm92ZSBzdWJhZ2VudCBhY3Rpb24=\\007'`;
  await tmux.newSession({ name: 'ledge-w2', cwd: '/tmp', env: {}, command: ['sh', '-c', `echo FIRST; while [ ! -e ${go} ]; do sleep 0.05; done; ${say}; cat`] });
  await until(async () => (await tmux.capture('ledge-w2', 20))?.includes('FIRST') ?? false);
  const store = new Store(), at = new Date().toISOString();
  store.upsert({ id: 'w2', name: 'Iris', tool: 'agy', cwd: '/tmp', project: 'tmp', title: 't', tmuxSession: 'ledge-w2', state: 'working', helpers: [], startedAt: at, lastActivityAt: at, source: 'launcher' } as Session);
  const server = await startServer({ store, tmux, port: 0 });
  const poller = startPoller({ store, tmux, intervalMs: 100, waits: server.waits });
  const active = async () => (await run(['-L', socket, 'capture-pane', '-p', '-t', '=ledge-w2:'])).stdout;
  try {
    // The new pane is the active one, and shows a dialog the adapter reads.
    expect((await run(['-L', socket, 'split-window', '-t', '=ledge-w2:', '-l', '35', 'sh', '-c', `cat '${mcp}'; cat`])).code).toBe(0);
    await until(async () => (await active()).includes('Allow calling'));
    await new Promise(r => setTimeout(r, 400));
    expect(store.get('w2')?.pending).toBeUndefined();
    writeFileSync(go, '');
    await until(() => store.get('w2')?.pending !== undefined, 6000);
    expect(store.get('w2')?.pending).toMatchObject({ text: 'Approve subagent action', terminal: { why: 'unread' } });
    await tmux.sendText('ledge-w2', 'typed'); await tmux.sendKeys('ledge-w2', ['Enter']);
    await until(async () => (await tmux.capture('ledge-w2', 50))?.includes('typed') ?? false);
    expect(await active()).not.toContain('typed');
  } finally { poller.stop(); await server.close(); }
}, 15_000);
