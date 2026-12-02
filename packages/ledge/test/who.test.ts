import { describe, it, expect, vi } from 'vitest';
import type { Session } from '@ledge/protocol';
import { formatWho, printWho } from '../src/cli/who.js';
import { spawnSession } from '../src/spawn.js';
import type { Tmux } from '../src/tmux.js';

const at = '2026-10-19T10:00:00.000Z';
const s = (id: string, extra: Partial<Session> = {}): Session => ({ id, name: id, tool: 'claude', cwd: `/w/${id}`, project: id, title: id, tmuxSession: `ledge-${id}`, state: 'idle', helpers: [], startedAt: at, lastActivityAt: at, source: 'launcher', ...extra });

describe('ledge who', () => {
  it('lists the live sessions: name, tool, state, project and worktree, branch, topic; this session marked', () => {
    const out = formatWho([
      s('a1', { name: 'Pim', repo: 'ledge', branch: 'feat/x', worktree: true, cwd: '/w/ledge-wt-pim', topic: 'Notices cross-session' }),
      s('b2', { name: 'Nova', tool: 'codex', state: 'working', project: 'api' }),
      s('c3', { name: 'Old', state: 'exited' }),
      s('d4', { name: 'Gone', archivedAt: at }),
      s('e5', { name: 'Seen', source: 'hook_only' })
    ], 'a1');
    const lines = out.split('\n');
    expect(lines[0]).toMatch(/^\s+NOM\s+OUTIL\s+ÉTAT\s+PROJET\s+BRANCHE\s+SUJET/);
    expect(lines[1]).toMatch(/^\* Pim\s+claude\s+idle\s+ledge \(ledge-wt-pim\)\s+feat\/x\s+Notices cross-session$/);
    expect(lines[2]).toMatch(/^ {2}Nova\s+codex\s+working\s+api\s+-\s+-$/);
    expect(lines[3]).toMatch(/^ {2}Seen .* · lecture seule$/);
    expect(out).not.toContain('Old');
    expect(out).not.toContain('Gone');
    expect(formatWho([s('c3', { state: 'exited' })])).toBe('aucune autre session');
  });

  it('shows the daemon\'s project, the name @projet: takes, when the session is in one', () => {
    const projects = { projects: [{ id: 'p1', name: 'Ledge Desktop', color: 'blue' as const, description: '', repos: [{ machine: 'local', path: '/w/ledge' }] }], rules: [] };
    const out = formatWho([
      s('a1', { name: 'Pim', repo: 'ledge', worktree: true, cwd: '/w/ledge/wt' }),
      s('b2', { name: 'Nova', project: 'api', cwd: '/w/api' })
    ], undefined, projects).split('\n');
    expect(out[1]).toMatch(/^ {2}Pim\s+claude\s+idle\s+Ledge Desktop\s+-/);
    expect(out[2]).toMatch(/^ {2}Nova\s+claude\s+idle\s+api\s+-/);
  });

  it('says so when the daemon is not running', async () => {
    expect(await printWho({ port: 1 })).toMatch(/daemon/);
  });
});

describe('spawnSession', () => {
  const launch = async (args: string[]) => {
    const newSession = vi.fn(async (_o: { command: string[] }) => {});
    await spawnSession({ tool: 'claude', args, cwd: '/w/ledge', tmux: { newSession } as unknown as Tmux, id: 'a1', taken: { names: [], ids: [] }, env: {} });
    return newSession.mock.calls[0]![0].command;
  };
  it('launches Claude Code without -n, so it titles its own conversation', async () => {
    const cmd = await launch(['--continue']);
    expect(cmd.slice(0, 1)).toEqual(['claude']);
    expect(cmd.filter(a => a === '-n' || a === '--name')).toEqual([]);
  });
  it('passes the user\'s own -n exactly once', async () => {
    const cmd = await launch(['-n', 'mine']);
    expect(cmd.slice(-2)).toEqual(['-n', 'mine']);
    expect(cmd.filter(a => a === '-n')).toHaveLength(1);
  });
});

describe('ledge who --json says who can be reached and how', () => {
  it('a launched session through Ledge, a read-only one not, a seat through OpenRig', async () => {
    const { WebSocketServer } = await import('ws');
    const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' }); await new Promise(r => wss.once('listening', r));
    const sessions = [s('Pim'), s('Zed', { source: 'hook_only', tmuxSession: null }), s('Max', { source: 'hook_only', tmuxSession: null, rig: { seat: 'operator-agent@kernel', name: 'kernel' } })];
    const state = { installed: true, daemon: { state: 'running' }, kernel: { state: 'ready' }, at: at, rigs: [{ id: 'k', name: 'kernel', status: 'running', lifecycleState: 'running', seats: 2, running: 2, attention: 0, uptime: null, snapshot: null,
      nodes: [{ logicalId: 'operator.agent', session: 'operator-agent@kernel', runtime: 'claude-code', model: null, sessionStatus: 'running', lifecycleState: 'running', activity: 'idle', stopped: false, work: 0 },
        { logicalId: 'dev.back', session: 'dev-back@kernel', runtime: 'codex', model: null, sessionStatus: 'running', lifecycleState: 'running', activity: 'working', stopped: false, work: 1 },
        { logicalId: 'dev.old', session: 'dev-old@kernel', runtime: 'codex', model: null, sessionStatus: 'stopped', lifecycleState: 'stopped', activity: 'unknown', stopped: true, work: 0 }] }] };
    wss.on('connection', ws => {
      ws.send(JSON.stringify({ type: 'snapshot', sessions }));
      ws.on('message', d => { const m = JSON.parse(String(d)); if (m.type === 'openrig.status') ws.send(JSON.stringify({ type: 'openrig.state', requestId: m.requestId, state })); });
    });
    try {
      const rows = JSON.parse(await printWho({ port: (wss.address() as { port: number }).port, json: true })) as Array<Record<string, unknown>>;
      expect(rows.map(r => ({ name: r.name, via: r.via, reachable: r.reachable, seat: r.seat, reason: r.reason }))).toEqual([
        { name: 'Pim', via: 'ledge', reachable: true, seat: undefined, reason: undefined },
        { name: 'Zed', via: 'ledge', reachable: false, seat: undefined, reason: "Zed n'a pas été lancée par Ledge : impossible de lui écrire" },
        { name: 'Max', via: 'openrig', reachable: true, seat: 'operator-agent@kernel', reason: undefined },
        // Seats only OpenRig knows (review of 75e688a2, finding 5): reachable through it by their name.
        { name: 'dev-back@kernel', via: 'openrig', reachable: true, seat: 'dev-back@kernel', reason: undefined },
        { name: 'dev-old@kernel', via: 'openrig', reachable: false, seat: 'dev-old@kernel', reason: 'dev-old@kernel est arrêté dans OpenRig' }
      ]);
      expect(rows[3]).toMatchObject({ id: 'dev-back@kernel', tool: 'codex', state: 'working', rig: 'kernel' });
      expect(rows[0]).toMatchObject({ id: 'Pim', tool: 'claude', readOnly: false });
    } finally { wss.close(); }
  });

  it('an ended session that was a seat does not hide that seat running again in OpenRig (review of 0c45410c, finding 3)', async () => {
    const { WebSocketServer } = await import('ws');
    const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' }); await new Promise(r => wss.once('listening', r));
    const sessions = [s('Old', { state: 'exited', source: 'rig', rig: { seat: 'dev-back@kernel', name: 'kernel' } })];
    const state = { installed: true, daemon: { state: 'running' }, kernel: { state: 'ready' }, at: at, rigs: [{ id: 'k', name: 'kernel', status: 'running', lifecycleState: 'running', seats: 1, running: 1, attention: 0, uptime: null, snapshot: null,
      nodes: [{ logicalId: 'dev.back', session: 'dev-back@kernel', runtime: 'codex', model: null, sessionStatus: 'running', lifecycleState: 'running', activity: 'idle', stopped: false, work: 0 }] }] };
    wss.on('connection', ws => {
      ws.send(JSON.stringify({ type: 'snapshot', sessions }));
      ws.on('message', d => { const m = JSON.parse(String(d)); if (m.type === 'openrig.status') ws.send(JSON.stringify({ type: 'openrig.state', requestId: m.requestId, state })); });
    });
    try {
      const rows = JSON.parse(await printWho({ port: (wss.address() as { port: number }).port, json: true })) as Array<Record<string, unknown>>;
      expect(rows).toEqual([expect.objectContaining({ name: 'dev-back@kernel', via: 'openrig', reachable: true, seat: 'dev-back@kernel' })]);
    } finally { wss.close(); }
  });
});
