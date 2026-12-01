import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentWhere } from '@ledge/protocol';
import { Store } from '../src/daemon/store.js';
import { startServer } from '../src/daemon/server.js';
import { connect } from '../src/client.js';
import { runHook } from '../src/cli/hook.js';
import { procStat } from '../src/cli/where.js';
import { realProcesses } from '../src/daemon/processes.js';
import type { Tmux } from '../src/tmux.js';
import { until } from './helpers.js';

// Through the daemon (spec 2026-12-01 rattacher): the hook's `where` kept, a pane adopted, its agent stopped by its process.
let store: Store; let srv: Awaited<ReturnType<typeof startServer>>; let agent: ChildProcess; let where: AgentWhere;
const procs = realProcesses();
const typed: string[] = [];
const tmux = {
  // The pane's shell: this test process, the agent's parent.
  panePid: async () => process.pid,
  hasSession: async () => true, capture: async () => null, listSessions: async () => [],
  sendText: async (n: string, t: string) => { typed.push(`${n} ${t}`); }, sendKeys: async () => {},
  killSession: async (n: string) => { throw new Error(`killSession ${n}`); }, setOption: async () => {}
} as unknown as Tmux;

beforeEach(async () => {
  process.env.LEDGE_HOME = mkdtempSync(join(tmpdir(), 'ledge-adopt-'));
  delete process.env.LEDGE_SESSION; delete process.env.OPENRIG_SESSION_NAME;
  agent = spawn('bash', ['-c', 'echo ready; while :; do sleep 0.05; done'], { stdio: ['ignore', 'pipe', 'ignore'] });
  await new Promise<void>(r => agent.stdout!.once('data', () => r()));
  where = { pid: agent.pid!, pidStart: procStat(agent.pid!)!.start, tmux: { socket: '/tmp/tmux-test/default', pane: '%3' } };
  store = new Store();
  srv = await startServer({ store, tmux, port: 0, processes: procs });
});
afterEach(async () => { agent.kill('SIGKILL'); await srv.close(); });

describe('« Rattacher à Ledge » through the daemon', () => {
  it('a hook says where its agent runs; a launched or seat agent\'s does not', async () => {
    await runHook('Stop', JSON.stringify({ session_id: 'rex-1', cwd: '/w/review' }), { port: srv.port, where: () => where });
    await until(() => !!store.get('rex-1'));
    expect(store.get('rex-1')).toMatchObject({ source: 'hook_only', where });
    process.env.LEDGE_SESSION = 'launched-1';
    await runHook('Stop', JSON.stringify({ session_id: 'x' }), { port: srv.port, where: () => where });
    await until(() => !!store.get('launched-1'));
    expect(store.get('launched-1')?.where).toBeUndefined();
    delete process.env.LEDGE_SESSION;
    process.env.OPENRIG_SESSION_NAME = 'dev-back@ledge-dev';
    await runHook('Stop', JSON.stringify({ session_id: 'seat-1' }), { port: srv.port, where: () => where });
    await until(() => !!store.get('seat-1'));
    expect(store.get('seat-1')?.where).toBeUndefined();
  });

  it('adopts its pane, drives it, and ends its agent by its process, never by killing the pane', async () => {
    await runHook('Stop', JSON.stringify({ session_id: 'rex-1', cwd: '/w/review' }), { port: srv.port, where: () => where });
    await until(() => !!store.get('rex-1'));
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.adopt', id: 'rex-1' });
    expect(await c.next('session.adopted')).toEqual({ type: 'session.adopted', id: 'rex-1', path: 'pane' });
    expect(store.get('rex-1')).toMatchObject({ source: 'launcher', tmuxSession: '%3:/tmp/tmux-test/default', where });
    c.send({ type: 'session.kill', id: 'rex-1' });
    await until(() => store.get('rex-1')?.state === 'exited');
    expect(procs.alive(where.pid, where.pidStart)).toBe(false);
    await c.close();
  });

  it('refuses at once with its code what it cannot do', async () => {
    await runHook('Stop', JSON.stringify({ session_id: 'nowhere', cwd: '/w' }), { port: srv.port, where: () => undefined });
    await until(() => !!store.get('nowhere'));
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.adopt', id: 'nowhere' });
    expect(await c.next('error')).toMatchObject({ id: 'nowhere', request: 'session.adopt', code: 'not_located' });
    c.send({ type: 'session.adopt', id: 'ghost' });
    expect(await c.next('error')).toMatchObject({ id: 'ghost', code: 'unknown_session' });
    await c.close();
  });
});
