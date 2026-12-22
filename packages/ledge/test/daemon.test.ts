import { describe, it, expect } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Session } from '@ledge/protocol';
import { Store } from '../src/daemon/store.js';
import { startDaemon } from '../src/daemon/index.js';
import { realTmux, type Tmux } from '../src/tmux.js';
import { killTestServer } from './helpers.js';
import { connect } from '../src/client.js';
import { ensureLedgeDir, paths } from '../src/paths.js';
import { linuxOnly } from './platform.js';

const T0 = '2026-10-09T18:00:00.000Z';
const mk = (id: string, extra: Partial<Session> = {}): Session => ({
  id, name: 'Otto', tool: 'claude', cwd: '/w', project: 'w', title: 'Otto · w', tmuxSession: `ledge-${id}`,
  state: 'working', helpers: [], startedAt: T0, lastActivityAt: T0, source: 'launcher', ...extra
});

describe('startDaemon: OMP sessions', () => {
  it('an OMP session that was live when the daemon stopped is over after the restart (its process ended with the daemon), resumable from its journal', async () => {
    process.env.LEDGE_HOME = mkdtempSync(join(tmpdir(), 'ledge-'));
    await ensureLedgeDir();
    const seed = new Store();
    seed.upsert(mk('omp1', { tool: 'omp', backend: 'omp-rpc', tmuxSession: null, state: 'working', agentSessionFile: '/s/omp1/a.jsonl' }));
    seed.upsert(mk('omp2', { tool: 'omp', backend: 'omp-rpc', tmuxSession: null, state: 'exited', exitCode: 0, exitedAt: T0 }));
    await seed.save();
    const tmux = { async listSessions() { return []; } } as unknown as Tmux;
    const d = await startDaemon({ port: 0, tmux });
    try {
      const c = await connect({ port: d.port });
      const snap = (await c.next('snapshot')).sessions; c.close();
      expect(snap.find(s => s.id === 'omp1')).toMatchObject({ state: 'exited', exitCode: null, agentSessionFile: '/s/omp1/a.jsonl', lastError: 'Ledge restarted: the OMP process ended with it' });
      expect(snap.find(s => s.id === 'omp2')).toMatchObject({ state: 'exited', exitCode: 0 });
    } finally { await d.stop(); }
  });
});

describe('startDaemon', () => {
  linuxOnly('tmux')('restores live sessions, marks dead ones exited, keeps hook-only ones and serves a snapshot', async () => {
    process.env.LEDGE_HOME = mkdtempSync(join(tmpdir(), 'ledge-'));
    const socket = `ledge-test-${process.pid}-${Date.now()}`;
    const tmux = realTmux(socket, { scope: async () => false });
    await ensureLedgeDir();
    await tmux.newSession({ name: 'ledge-live', cwd: '/tmp', env: {}, command: ['sleep', '60'] });
    try {
      const seed = new Store();
      seed.upsert(mk('live')); seed.upsert(mk('dead')); seed.upsert(mk('hook', { tmuxSession: null, source: 'hook_only' }));
      await seed.save();

      const d1 = await startDaemon({ port: 0, tmux });
      await d1.stop();
      const d2 = await startDaemon({ port: 0, tmux });
      try {
        const c = await connect({ port: d2.port });
        const snap = (await c.next('snapshot')).sessions;
        c.close();
        expect(snap.map(s => s.id).sort()).toEqual(['dead', 'hook', 'live']);
        expect(snap.find(s => s.id === 'dead')).toMatchObject({ state: 'exited' });
      } finally { await d2.stop(); }
    } finally { await killTestServer(socket); }
  });

  it('a session whose tmux died while the daemon was down becomes exited and keeps its thread', async () => {
    process.env.LEDGE_HOME = mkdtempSync(join(tmpdir(), 'ledge-'));
    await ensureLedgeDir();
    const seed = new Store();
    seed.upsert(mk('dead')); await seed.save();
    const dir = paths().history; mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'dead.jsonl'), JSON.stringify({ kind: 'prompt', id: 'prompt-1', at: T0, turn: 1, text: 'x' }) + '\n');
    const tmux: Tmux = {
      async newSession() {}, async sendText() {}, async sendKeys() {}, async capture() { return ''; },
      async hasSession() { return false; }, async listSessions() { return []; },
      async killSession() {}, async setOption() {}, attachArgs: n => ['attach', n]
    };
    const d = await startDaemon({ port: 0, tmux });
    await d.stop();
    const after = new Store(); await after.load();
    expect(after.get('dead')).toMatchObject({ state: 'exited' });
    expect(existsSync(join(dir, 'dead.jsonl'))).toBe(true);
  });

  describe('an unclean journal keeps every thread', () => {
    const tmux: Tmux = {
      async newSession() {}, async sendText() {}, async sendKeys() {}, async capture() { return ''; },
      async hasSession() { return false; }, async listSessions() { return []; },
      async killSession() {}, async setOption() {}, attachArgs: n => ['attach', n]
    };
    const threads = (ids: string[]) => {
      const dir = paths().history; mkdirSync(dir, { recursive: true });
      const line = JSON.stringify({ kind: 'prompt', id: 'prompt-1', at: T0, turn: 1, text: 'x' }) + '\n';
      for (const id of ids) writeFileSync(join(dir, `${id}.jsonl`), line);
      return () => ids.filter(id => existsSync(join(dir, `${id}.jsonl`)));
    };
    it('a corrupt sessions.json keeps every history file, on this start and the next', async () => {
      process.env.LEDGE_HOME = mkdtempSync(join(tmpdir(), 'ledge-'));
      await ensureLedgeDir();
      writeFileSync(paths().journal, '{"sessions": [ {"id": "a", ');
      const kept = threads(['a', 'b']);
      const d = await startDaemon({ port: 0, tmux }); await d.stop();
      expect(kept()).toEqual(['a', 'b']);
      const d2 = await startDaemon({ port: 0, tmux }); await d2.stop();
      expect(kept()).toEqual(['a', 'b']);
    });
    it('an entry that fails the schema keeps the history files', async () => {
      process.env.LEDGE_HOME = mkdtempSync(join(tmpdir(), 'ledge-'));
      await ensureLedgeDir();
      writeFileSync(paths().journal, JSON.stringify({ sessions: [mk('ok', { state: 'exited', tmuxSession: null }), { id: 'bad', state: 'sleeping' }] }));
      const kept = threads(['ok', 'bad', 'orphan']);
      const d = await startDaemon({ port: 0, tmux }); await d.stop();
      expect(kept()).toEqual(['ok', 'bad', 'orphan']);
    });
  });

  it('removes the history journals of the orphans at startup, and keeps those of the sessions in the store', async () => {
    process.env.LEDGE_HOME = mkdtempSync(join(tmpdir(), 'ledge-'));
    await ensureLedgeDir();
    const seed = new Store();
    seed.upsert(mk('live', { tmuxSession: 'ledge-live' })); seed.upsert(mk('dead'));
    await seed.save();
    const dir = paths().history; mkdirSync(dir, { recursive: true });
    const line = JSON.stringify({ kind: 'prompt', id: 'prompt-1', at: T0, turn: 1, text: 'x' }) + '\n';
    for (const id of ['live', 'dead', 'orphan']) writeFileSync(join(dir, `${id}.jsonl`), line);
    const tmux: Tmux = {
      async newSession() {}, async sendText() {}, async sendKeys() {}, async capture() { return ''; },
      async hasSession(n) { return n === 'ledge-live'; }, async listSessions() { return ['ledge-live']; },
      async killSession() {}, async setOption() {}, attachArgs: n => ['attach', n]
    };
    const d = await startDaemon({ port: 0, tmux });
    await d.stop(); // flushes the history writes
    expect(['live', 'dead', 'orphan'].filter(id => existsSync(join(dir, `${id}.jsonl`)))).toEqual(['live', 'dead']);
  });
});

describe('startDaemon: a program\'s retry keys (external senders spec §5.1)', () => {
  it('a give answered under its key is in keys.json once the daemon has stopped, after tasks.json (review of c80a62bd, finding 2)', async () => {
    process.env.LEDGE_HOME = mkdtempSync(join(tmpdir(), 'ledge-'));
    await ensureLedgeDir();
    const seed = new Store();
    seed.upsert(mk('o1', { name: 'Otto', state: 'working' }));
    await seed.save();
    const tmux = { async listSessions() { return ['ledge-o1']; }, async hasSession() { return true; }, async capture() { return ''; }, async setOption() {}, async sendText() {}, async sendKeys() {} } as unknown as Tmux;
    const d = await startDaemon({ port: 0, tmux });
    let given: unknown;
    try {
      const c = await connect({ port: d.port }); await c.next('snapshot');
      c.send({ type: 'task.cmd', rid: 'ext:gw:mr118', by: 'ext:gw', external: 'gw', op: 'give', to: 'Otto', title: 'Relis !118', seatRows: true });
      given = await c.next('task.result', 5000); c.close();
    } finally { await d.stop(); }
    expect(given).toMatchObject({ task: { owner: 'o1', key: 'ext:gw:mr118' } });
    const { readFileSync } = await import('node:fs');
    const keys = JSON.parse(readFileSync(paths().keys, 'utf8')) as Array<{ rid: string }>;
    expect(keys.map(k => k.rid)).toEqual(['ext:gw:mr118']);
    expect((JSON.parse(readFileSync(paths().tasks, 'utf8')) as Array<{ key?: string }>).some(t => t.key === 'ext:gw:mr118')).toBe(true);
  });
});

describe('startDaemon: open tasks of a session that ended while the daemon was down', () => {
  it('starts, and drops the decision an ended session had put to the user', async () => {
    process.env.LEDGE_HOME = mkdtempSync(join(tmpdir(), 'ledge-'));
    await ensureLedgeDir();
    const seed = new Store();
    seed.upsert(mk('m1', { name: 'Max', state: 'exited', tmuxSession: null, exitedAt: T0 }));
    await seed.save();
    const log = [{ at: T0, by: 'Max', what: 'confiée à Ledge (décision)', op: 'give', from: 'm1', to: 'ledge', fromName: 'Max', toName: 'Ledge' }];
    writeFileSync(paths().tasks, JSON.stringify([{ id: 'td1', title: 'Une décision ?', text: 'oui\nnon', giver: 'm1', giverName: 'Max', owner: 'ledge', ownerName: 'Ledge', state: 'open', at: T0, updatedAt: T0, log }]));
    const tmux = { async listSessions() { return []; } } as unknown as Tmux;
    const d = await startDaemon({ port: 0, tmux });
    await d.stop();
    const { readFileSync } = await import('node:fs');
    expect((JSON.parse(readFileSync(paths().tasks, 'utf8')) as Array<{ id: string; state: string }>).find(t => t.id === 'td1')).toMatchObject({ state: 'dropped' });
  });
});
