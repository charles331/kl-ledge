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
import { connect } from '../src/client.js';
import { createTerminalHost } from '../src/mobile/terminal.js';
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
  const waits = createAgentWaits({ store, now: () => new Date(clock).toISOString(), controlArgs: n => tmux.controlArgs!(n), agentPane: n => tmux.agentPane!(n) });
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
    await until(async () => (await run(['-L', socket, 'capture-pane', '-p', '-t', '=ledge-w1:'])).stdout.includes('OTHER'));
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

linuxOnly('tmux')('« Ouvrir le terminal » shows and types into agy\'s pane while it waits, another one active; otherwise the active one, as for any agent', async () => {
  const at = new Date().toISOString(), store = new Store();
  const pane = async (name: string, i: number) => (await run(['-L', socket, 'capture-pane', '-p', '-t', (await run(['-L', socket, 'list-panes', '-s', '-t', `=${name}`, '-F', '#{pane_id}'])).stdout.trim().split('\n')[i]!])).stdout;
  for (const [id, tool] of [['w3', 'agy'], ['w4', 'claude']] as const) {
    const n = `ledge-${id}`;
    await tmux.newSession({ name: n, cwd: '/tmp', env: {}, command: ['sh', '-c', 'echo AGENT; cat'] });
    await run(['-L', socket, 'split-window', '-t', `=${n}:`, 'sh', '-c', 'echo USER; cat']);
    await until(async () => (await pane(n, 0)).includes('AGENT') && (await pane(n, 1)).includes('USER'));
    store.upsert({ id, name: id, tool, cwd: '/tmp', project: 'tmp', title: 't', tmuxSession: n, state: 'waiting_permission', pending: { kind: 'question', text: 'Approve subagent action', source: 'pane', terminal: { why: 'unread', asks: 'permission', alert: 'a1' } }, helpers: [], startedAt: at, lastActivityAt: at, source: 'launcher' } as Session);
  }
  const server = await startServer({ store, tmux, port: 0 });
  const c = await connect({ port: server.port });
  try {
    for (const [id, mine, other] of [['w3', 0, 1], ['w4', 1, 0]] as const) {
      c.send({ type: 'term.watch', id, cols: 90, rows: 30 });
      const opened = await c.next('term.opened', 5000);
      expect(opened.screen).toContain(id === 'w3' ? 'AGENT' : 'USER');
      expect(opened.rows).toBeLessThan(30);
      c.send({ type: 'term.input', id, data: `for-${id}\r` });
      await until(async () => (await pane(`ledge-${id}`, mine)).includes(`for-${id}`));
      expect(await pane(`ledge-${id}`, other)).not.toContain(`for-${id}`);
    }
    // The window follows the watcher; what is said of the size is the pane's.
    c.send({ type: 'term.resize', id: 'w3', cols: 110, rows: 40 });
    const size = await c.next('term.size', 5000);
    expect(size.cols).toBe(110); expect(size.rows).toBeLessThan(40);
    // The wait over, the open view stays where it is; one opened then is the pane the user works in, and a new wait does not move it.
    store.apply('w3', { name: 'AgentWaitOver', at, source: 'daemon' });
    c.send({ type: 'term.input', id: 'w3', data: 'still\r' }); await until(async () => (await pane('ledge-w3', 0)).includes('still'));
    c.send({ type: 'term.watch', id: 'w3', cols: 90, rows: 30 });
    expect((await c.next('term.opened', 5000)).screen).toContain('USER');
    store.apply('w3', { name: 'AgentWaits', at, source: 'daemon', text: 'x', terminal: { why: 'unread', asks: 'permission', alert: 'a2' } });
    c.send({ type: 'term.input', id: 'w3', data: 'mine\r' }); await until(async () => (await pane('ledge-w3', 1)).includes('mine'));
    expect(await pane('ledge-w3', 0)).not.toContain('mine');
  } finally { await c.close(); await server.close(); }

  const sent: { type: string; screen?: string }[] = []; let waiting = true;
  const phone = createTerminalHost({ controlArgs: n => tmux.controlArgs!(n), agentPane: n => (waiting && n === 'ledge-w3' ? tmux.agentPane!(n) : null), send: (_d, m) => sent.push(m as never), queued: () => false, log: () => {} });
  try {
    const tid = phone.open('d1', 'o', { id: 'w3', tmuxName: 'ledge-w3' });
    await until(() => sent.some(m => m.type === 'term.opened')); expect(sent.find(m => m.type === 'term.opened')?.screen).toContain('AGENT');
    phone.hold('d1', tid); phone.input('d1', tid, 0, 'phone\r');
    await until(async () => (await pane('ledge-w3', 0)).includes('phone')); expect(await pane('ledge-w3', 1)).not.toContain('phone');
    // A fresh screen of the same view does not change its pane.
    waiting = false; phone.resync('d1', tid); await until(() => sent.filter(m => m.type === 'term.opened').length === 2);
    expect(sent.filter(m => m.type === 'term.opened')[1]?.screen).toContain('AGENT');
    phone.open('d1', 'o', { id: 'w4', tmuxName: 'ledge-w4' });
    await until(() => sent.filter(m => m.type === 'term.opened').length === 3); expect(sent.filter(m => m.type === 'term.opened')[2]?.screen).toContain('USER');
  } finally { phone.stop(); }
}, 20_000);
