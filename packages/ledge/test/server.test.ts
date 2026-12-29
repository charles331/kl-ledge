import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { styledCodex } from './helpers/codex-box.js';
import { mkdtempSync, readFileSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { connect as tcp } from 'node:net';
import type { ChatAction, Projects, ServerMessage, Session, SessionEvent } from '@ledge/protocol';
import { DEFAULT_ISLAND_PREFS, pendingKey } from '@ledge/protocol';
import { sessionKey, sessionKeyFile } from '../src/auth.js';
import { resolveAction } from '../src/daemon/actions.js';
import { Store } from '../src/daemon/store.js';
import WebSocket from 'ws';
import { startServer, ALLOWED_ORIGINS, launchArgs, resolveFolder } from '../src/daemon/server.js';
import { mkdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { connect } from '../src/client.js';
import type { Tmux } from '../src/tmux.js';
import { createDaemonUpdater } from '../src/update/run-update.js';
import { History } from '../src/daemon/history.js';
import { authHeaders, until } from './helpers.js';
import { paths } from '../src/paths.js';
import { writeMachines } from '../src/daemon/machines.js';
import { writeProjects } from '../src/daemon/projects.js';
import { createMobileService } from '../src/mobile/service.js';
import { mailId } from '../src/daemon/crossSession.js';
import { linuxOnly, isWindows } from './platform.js';

const T0 = '2026-10-09T18:00:00.000Z';
const fx = (n: string) => readFileSync(new URL(`./fixtures/panes/${n}.txt`, import.meta.url), 'utf8');
const tmpDir = () => mkdtempSync(join(tmpdir(), 'ledge-history-'));
const mk = (id: string, extra: Partial<Session> = {}): Session => ({
  id, name: 'Otto', tool: 'claude', cwd: '/w/harness-assistant', project: 'harness-assistant', title: 'Otto · harness-assistant',
  tmuxSession: `ledge-${id}`, state: 'working', helpers: [], startedAt: T0, lastActivityAt: T0, source: 'launcher', ...extra
});

type NewSession = { name: string; cwd: string; env: Record<string, string>; command: string[] };
function fakeTmux(panes: Record<string, string[]>): Tmux & { sent: string[][]; options: string[][]; created: NewSession[] } {
  // Options are kept apart from `sent`: every session update may set a tab title, and the tests on `sent` assert what was typed.
  const sent: string[][] = []; const options: string[][] = []; const created: NewSession[] = [];
  return {
    sent, options, created,
    async newSession(o) { created.push(o); panes[o.name] = ['']; }, async sendText(n, t) { sent.push(['text', n, t]); }, async sendKeys(n, k) { sent.push(['keys', n, ...k]); },
    async capture(n) { const q = panes[n] ?? ['']; return q.length > 1 ? q.shift()! : q[0]!; },
    // The Codex input box read with its colours (#85): what `capture` gives, its placeholder dim.
    async captureStyled(n, lines) { const p = await this.capture(n, lines); return p === null ? null : styledCodex(p); },
    async hasSession(n) { return n in panes; }, async listSessions() { return Object.keys(panes); },
    async setOption(n, o, v) { options.push(['option', n, o, v]); },
    async killSession(n) { delete panes[n]; sent.push(['kill', n]); }, attachArgs: n => ['attach', n]
  };
}

let srv: Awaited<ReturnType<typeof startServer>>; let store: Store; let tmux: ReturnType<typeof fakeTmux>;
// The bottom of a Claude Code 2.x permission dialog.
const PROMPT = 'x\n' + '─'.repeat(40) + '\n Bash command\n\n Do you want to proceed?\n ❯ 1. Yes\n   2. No\n\n Esc to cancel · Tab to amend';
/** The same dialog showing `command` between its dashed rules, its lines drawn as they are. */
const bashPrompt = (command: string) => ['x', '─'.repeat(80), ' Bash command', '╌'.repeat(80), ...command.split('\n').map(l => ` ${l}`), '╌'.repeat(80),
  ' Do you want to proceed?', ' ❯ 1. Yes', '   2. No', '', ' Esc to cancel · Tab to amend'].join('\n');
/** A Claude Code 2.x question dialog (« Which? »), its third option the one the hook does not list. */
const QUESTION = 'x\n' + '─'.repeat(40) + '\n Which?\n\n ❯ 1. Red\n   2. Blue\n   3. Type something.\n\n Enter to select · ↑/↓ to navigate · Esc to cancel';
beforeEach(async () => {
  process.env.LEDGE_HOME = mkdtempSync(join(tmpdir(), 'ledge-'));
  store = new Store();
  tmux = fakeTmux({ 'ledge-a': [PROMPT, PROMPT, 'Running…'] });
  srv = await startServer({ store, tmux, port: 0, agentEnv: async () => ({ ...process.env, PATH: '/login/bin:/usr/bin', HTTPS_PROXY: 'http://proxy:8080' }), claudeBin: [process.execPath, fileURLToPath(new URL('./fake-claude.mjs', import.meta.url))] });
});
afterEach(async () => { await srv.close(); });

/** Opens a raw WebSocket with the given Origin; resolves with 'open' or the HTTP status of the refusal. */
function handshake(port: number, origin?: string): Promise<'open' | number> {
  return new Promise(res => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`, { headers: authHeaders(), ...(origin ? { origin } : {}) });
    ws.once('open', () => { ws.terminate(); res('open'); });
    ws.once('unexpected-response', (_req, r) => { res(r.statusCode ?? 0); ws.terminate(); });
    ws.once('error', () => {});
  });
}

describe('launchArgs and resolveFolder', () => {
  it('renames a session and tells tmux the new tab title', async () => {
    store.upsert(mk('a'));
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.rename', id: 'a', topic: 'Hooks Codex' });
    const m = await c.next('session.updated');
    expect(m.session).toMatchObject({ topic: 'Hooks Codex', topicSource: 'user', title: 'Otto · Hooks Codex' });
    expect(tmux.options).toContainEqual(['option', 'ledge-a', '@ledge_title', 'Otto · Hooks Codex']);
    c.send({ type: 'session.rename', id: 'zz', topic: 'x' });
    expect((await c.next('error')).id).toBe('zz');
    await c.close();
  });
  it('builds the agent arguments: resume flag first, then the trimmed prompt; nothing for an empty form', () => {
    expect(launchArgs({ tool: 'claude' })).toEqual([]);
    expect(launchArgs({ tool: 'claude', prompt: '  ' })).toEqual([]);
    expect(launchArgs({ tool: 'claude', prompt: 'fix the build', continue: true })).toEqual(['--continue', 'fix the build']);
    expect(launchArgs({ tool: 'codex', continue: true })).toEqual(['resume', '--last']);
  });
  it('extra folders go to Claude with --add-dir, the prompt after --', () => {
    expect(launchArgs({ tool: 'claude', prompt: 'Relis', dirs: ['/w/a', '/w/b'] })).toEqual(['--add-dir', '/w/a', '/w/b', '--', 'Relis']);
    expect(launchArgs({ tool: 'claude', prompt: 'Relis' })).toEqual(['Relis']);
    expect(launchArgs({ tool: 'claude', continue: true, dirs: ['/w/a'] })).toEqual(['--continue', '--add-dir', '/w/a']);
    expect(launchArgs({ tool: 'claude', prompt: 'Relis', dirs: [] })).toEqual(['Relis']);
  });
  it('model and effort go before the folders and the prompt, each agent its own way (#58)', () => {
    expect(launchArgs({ tool: 'claude', prompt: 'Relis', model: 'opus', effort: 'high', dirs: ['/w/a'] })).toEqual(['--model', 'opus', '--effort', 'high', '--add-dir', '/w/a', '--', 'Relis']);
    expect(launchArgs({ tool: 'codex', prompt: 'Relis', model: 'gpt-6.1-sol', effort: 'ultra', continue: true })).toEqual(['resume', '--last', '-m', 'gpt-6.1-sol', '-c', 'model_reasoning_effort="ultra"', 'Relis']);
    expect(launchArgs({ tool: 'cursor', model: 'gpt-5.3-codex-high' })).toEqual(['--model', 'gpt-5.3-codex-high']);
    expect(launchArgs({ tool: 'claude', effort: 'low' })).toEqual(['--effort', 'low']);
  });
  it('resolves a folder: ~ against the given home, absolute paths normalised', async () => {
    const home = mkdtempSync(join(tmpdir(), 'ledge-home-')); mkdirSync(join(home, 'w'));
    expect(await resolveFolder('~', home)).toBe(home);
    expect(await resolveFolder(' ~/w ', home)).toBe(join(home, 'w'));
    expect(await resolveFolder(`${home}/w/../w/`, home)).toBe(join(home, 'w'));
    await expect(resolveFolder('w', home)).rejects.toThrow(/not an absolute path/);
  });
});

describe('server: extra folders and repos.inspect', () => {
  const home = () => process.env.LEDGE_HOME!;
  it('a harness that takes one folder refuses extra ones, spawning nothing', async () => {
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.launch', tool: 'codex', cwd: home(), dirs: [tmpdir()] });
    expect(await c.next('error')).toEqual({ type: 'error', message: 'launch: codex takes one folder', request: 'session.launch' });
    expect(tmux.created).toEqual([]);
    c.close();
  });
  it('a launch records the model and effort asked; Cursor refuses an effort apart from its model (#58)', async () => {
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.launch', tool: 'claude', cwd: home(), model: 'sonnet', effort: 'max' });
    const { id } = await c.next('session.launched');
    expect(store.get(id)).toMatchObject({ model: 'sonnet', effort: 'max' });
    expect(tmux.created[0]!.command).toEqual(expect.arrayContaining(['--model', 'sonnet', '--effort', 'max']));
    c.send({ type: 'session.launch', tool: 'cursor', cwd: home(), model: 'auto', effort: 'high' });
    expect(await c.next('error')).toEqual({ type: 'error', message: 'launch: cursor takes its effort in the model id', request: 'session.launch' });
    expect(tmux.created).toHaveLength(1);
    c.close();
  });
  it('an extra folder is resolved like the cwd: a missing one is refused', async () => {
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.launch', tool: 'claude', cwd: home(), dirs: ['~/nope'] });
    const err = await c.next('error');
    expect(err.message).toMatch(/no such folder/); expect(err.request).toBe('session.launch');
    expect(tmux.created).toEqual([]);
    c.close();
  });
  it('repos.inspect answers each path: Git branch, plain folder, missing, in order', async () => {
    const repo = mkdtempSync(join(tmpdir(), 'ledge-repo-')); const plain = mkdtempSync(join(tmpdir(), 'ledge-plain-'));
    execFileSync('git', ['init', '-b', 'trunk', repo]);
    execFileSync('git', ['-C', repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '--allow-empty', '-m', 'one']);
    const missing = join(plain, 'missing');
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'repos.inspect', requestId: 'r1', paths: [repo, plain, missing] });
    expect(await c.next('repos.info')).toEqual({ type: 'repos.info', requestId: 'r1', repos: [
      { path: repo, exists: true, branch: 'trunk' }, { path: plain, exists: true, branch: null }, { path: missing, exists: false, branch: null }
    ] });
    c.close();
  });
  it('repos.scan answers repos.found on the same socket: home, then the parents of recent and live folders outside home', async () => {
    const home = mkdtempSync(join(tmpdir(), 'ledge-scan-home-')); const away = mkdtempSync(join(tmpdir(), 'ledge-scan-away-')); const far = mkdtempSync(join(tmpdir(), 'ledge-scan-far-'));
    const init = (p: string, remote?: string) => { mkdirSync(p, { recursive: true }); execFileSync('git', ['init', '-q', '-b', 'main', p]); if (remote) execFileSync('git', ['-C', p, 'remote', 'add', 'origin', remote]); };
    init(join(home, 'w/app'), 'https://bob:secret@github.com/paradow/app.git');
    init(join(away, 'sib')); mkdirSync(join(away, 'recent'));
    init(join(far, 'other')); mkdirSync(join(far, 'live'));
    store.touchRecent(join(away, 'recent'), 'recent', T0);
    store.upsert(mk('a', { cwd: join(far, 'live') }));
    const srv2 = await startServer({ store, tmux, port: 0, home });
    const c = await connect({ port: srv2.port }); await c.next('snapshot');
    c.send({ type: 'repos.scan', requestId: 's1' });
    const found = await c.next('repos.found', 5000);
    expect({ ...found, repos: [...found.repos].sort((a, b) => a.path.localeCompare(b.path)) }).toEqual({ type: 'repos.found', requestId: 's1', truncated: false, repos: [
      { path: join(home, 'w/app'), branch: 'main', remote: 'github.com/paradow/app' },
      { path: join(away, 'sib'), branch: 'main' }, { path: join(far, 'other'), branch: 'main' }
    ].sort((a, b) => a.path.localeCompare(b.path)) });
    c.close(); await srv2.close();
  });
  it('concurrent repos.scan share one walk: each request gets the same result under its own requestId', async () => {
    let calls = 0; let finish!: (v: { repos: { path: string; branch: string | null }[]; truncated: boolean }) => void;
    const scan = async () => { calls++; return new Promise<{ repos: { path: string; branch: string | null }[]; truncated: boolean }>(r => { finish = r; }); };
    const srv2 = await startServer({ store, tmux, port: 0, home: mkdtempSync(join(tmpdir(), 'ledge-scan-home-')), scan });
    const a = await connect({ port: srv2.port }); await a.next('snapshot');
    const b = await connect({ port: srv2.port }); await b.next('snapshot');
    a.send({ type: 'repos.scan', requestId: 's1' }); b.send({ type: 'repos.scan', requestId: 's2' }); a.send({ type: 'repos.scan', requestId: 's3' });
    await until(() => calls === 1); await new Promise(r => setTimeout(r, 50));
    expect(calls).toBe(1);
    const repos = [{ path: '/w/x', branch: 'main' }];
    finish({ repos, truncated: true });
    expect(await a.next('repos.found')).toEqual({ type: 'repos.found', requestId: 's1', repos, truncated: true });
    expect(await b.next('repos.found')).toEqual({ type: 'repos.found', requestId: 's2', repos, truncated: true });
    expect(await a.next('repos.found')).toEqual({ type: 'repos.found', requestId: 's3', repos, truncated: true });
    a.send({ type: 'repos.scan', requestId: 's4' }); // the walk is over: a new one starts
    await until(() => calls === 2);
    finish({ repos: [], truncated: false });
    expect(await a.next('repos.found')).toEqual({ type: 'repos.found', requestId: 's4', repos: [], truncated: false });
    a.close(); b.close(); await srv2.close();
  });
});

describe('server: origin check', () => {
  it('refuses a handshake from a foreign web page', async () => {
    expect(await handshake(srv.port, 'https://evil.example')).toBe(401);
    expect(await handshake(srv.port, 'http://localhost:3000')).toBe(401);
    expect(await handshake(srv.port, 'null')).toBe(401);
  });
  it('accepts every allowlisted overlay origin', async () => {
    expect(ALLOWED_ORIGINS).toEqual(['tauri://localhost', 'http://tauri.localhost', 'https://tauri.localhost', 'http://localhost:1420', 'http://127.0.0.1:1420', 'http://localhost:1421', 'http://127.0.0.1:1421']);
    for (const o of ALLOWED_ORIGINS) expect(await handshake(srv.port, o)).toBe('open');
  });
  it('accepts the Desktop dev origin on 1421 only', async () => {
    expect(await handshake(srv.port, 'http://localhost:1421')).toBe('open');
    expect(await handshake(srv.port, 'http://127.0.0.1:1421')).toBe('open');
    expect(await handshake(srv.port, 'http://localhost:1422')).not.toBe('open');
    expect(await handshake(srv.port, 'http://evil:1421')).not.toBe('open');
    expect(ALLOWED_ORIGINS).toContain('http://localhost:1421');
  });
  it('accepts a Node client that sends no Origin', async () => {
    expect(await handshake(srv.port)).toBe('open');
  });
});

describe('server', () => {
  linuxOnly('hidden-in-native')('returns document content and errors only to the requesting socket without touching tmux', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'ledge-doc-')), 'plan.md');
    writeFileSync(file, '# Plan\n');
    const first = await connect({ port: srv.port }); await first.next('snapshot');
    const other = await connect({ port: srv.port }); await other.next('snapshot');
    first.send({ type: 'document.read', requestId: 'doc-1', path: file });
    expect(await first.next('document.content')).toMatchObject({ requestId: 'doc-1', path: file, text: '# Plan\n' });
    await expect(other.next('document.content', 100)).rejects.toThrow(/timeout/);
    first.send({ type: 'document.read', requestId: 'doc-2', path: 'relative.md' });
    expect(await first.next('document.error')).toMatchObject({ requestId: 'doc-2', code: 'ambiguous_path' });
    await expect(other.next('document.error', 100)).rejects.toThrow(/timeout/);
    expect(tmux.sent).toEqual([]);
    await first.close(); await other.close();
  });
  it('sends a snapshot on connect and broadcasts updates', async () => {
    store.upsert(mk('a'));
    const c = await connect({ port: srv.port });
    const snap = await c.next('snapshot');
    expect(snap.sessions.map(s => s.id)).toEqual(['a']);
    store.apply('a', { name: 'Stop', at: T0, source: 'hook' });
    const upd = await c.next('session.updated');
    expect(upd.session.state).toBe('idle');
    c.close();
  });

  it('a PostToolUse clears a stale pending answered in the terminal and broadcasts working', async () => {
    store.upsert(mk('a', { state: 'waiting_permission', pending: { kind: 'permission', text: 'npm test', tool: 'Bash', source: 'hook' } }));
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.event', id: 'a', event: { name: 'PostToolUse', at: T0, source: 'hook', tool: 'Bash' } });
    const upd = await c.next('session.updated');
    expect(upd.session.state).toBe('working');
    expect(upd.session.pending).toBeUndefined();
    await c.close();
  });

  it('logs a helper permission that is not routed because the parent already has a pending', async () => {
    const pending = { kind: 'permission', text: 'npm test', tool: 'Bash', source: 'hook' } as const;
    store.upsert(mk('a', { state: 'waiting_permission', pending }));
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.event', id: 'a', event: { name: 'PermissionRequest', at: T0, source: 'hook', tool: 'Edit', text: 'a.ts', helperId: 'h1' } });
    await c.next('session.updated');
    expect(store.get('a')?.pending).toEqual(pending);
    expect(readFileSync(join(process.env.LEDGE_HOME!, 'daemon.log'), 'utf8')).toContain('helper h1 permission for Edit on a not routed: the main thread already holds the pending request');
    await c.close();
  });

  describe('logs a dropped permission request from the pending before and after', () => {
    const logText = () => { try { return readFileSync(join(process.env.LEDGE_HOME!, 'daemon.log'), 'utf8'); } catch { return ''; } };
    const send = async (event: Record<string, unknown>) => {
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      c.send({ type: 'session.event', id: 'a', event: { at: T0, source: 'hook', ...event } as never });
      await new Promise(r => setTimeout(r, 50));
      await c.close();
    };
    const helperPending = { kind: 'permission', text: 'one', tool: 'Bash', source: 'hook', helperId: 'h1', parentState: 'working' } as const;
    it('a main-thread request while a helper holds the card', async () => {
      store.upsert(mk('a', { state: 'waiting_permission', pending: helperPending }));
      await send({ name: 'PermissionRequest', tool: 'Write', text: 'b.ts' });
      expect(store.get('a')?.pending).toEqual(helperPending);
      expect(logText()).toContain('main thread permission for Write on a not routed: helper h1 already holds the pending request');
    });
    it('the same helper asking twice', async () => {
      store.upsert(mk('a', { state: 'waiting_permission', pending: helperPending }));
      await send({ name: 'PermissionRequest', tool: 'Bash', text: 'two', helperId: 'h1' });
      expect(logText()).toContain('helper h1 permission for Bash on a not routed: helper h1 already holds the pending request');
    });
    it('a request on an exited session', async () => {
      store.upsert(mk('a', { state: 'exited', exitCode: 0 }));
      await send({ name: 'PermissionRequest', tool: 'Bash', text: 'x', helperId: 'h1' });
      expect(logText()).toContain('helper h1 permission for Bash on a not routed: the session has exited');
    });
    it('nothing for a routed request or the main thread refining its own card', async () => {
      store.upsert(mk('a'));
      await send({ name: 'PermissionRequest', tool: 'Bash', text: 'x', helperId: 'h1' });
      store.upsert(mk('a', { state: 'waiting_permission', pending: { kind: 'plan', text: 'the plan', source: 'hook' } }));
      await send({ name: 'PermissionRequest', tool: 'ExitPlanMode', text: 'plan' });
      expect(logText()).not.toContain('not routed');
    });
  });

  it('routes the first event of a hook-only session through the store, so event listeners see it', async () => {
    const seen: string[] = [];
    store.onEvent((id, ev) => seen.push(`${id}:${ev.name}`));
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.event', id: 'h1', cwd: '/w/x', event: { name: 'UserPromptSubmit', at: T0, source: 'hook', text: 'Fais le plan' } });
    await c.next('session.updated');
    expect(seen).toEqual(['h1:UserPromptSubmit']);
    expect(store.get('h1')?.source).toBe('hook_only');
    c.close();
  });

  it('a hook-only session on native Windows keeps its folder in one written form (projects match it whatever the shell typed)', async () => {
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.event', id: 'hw', cwd: 'c:/Users/po/work/', event: { name: 'UserPromptSubmit', at: T0, source: 'hook', text: 'go' } });
    await c.next('session.updated');
    expect(store.get('hw')?.cwd).toBe('C:\\Users\\po\\work');
    expect(store.get('hw')?.project).toBe('work');
    c.close();
  });

  it('reads a session document from the folder its hooks report, once the agent moved into a worktree', async () => {
    const root = mkdtempSync(join(tmpdir(), 'ledge-doc-')); const workdir = join(root, 'wt'); mkdirSync(join(workdir, 'docs'), { recursive: true });
    writeFileSync(join(workdir, 'docs', 'plan.md'), '# Plan\n');
    store.upsert(mk('a', { cwd: root }));
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.event', id: 'a', cwd: workdir, event: { name: 'UserPromptSubmit', at: T0, source: 'hook', text: 'écris le plan' } });
    await c.next('session.updated');
    expect(store.get('a')).toMatchObject({ cwd: root, workdir });
    c.send({ type: 'document.read', requestId: 'doc-wt', path: 'docs/plan.md', sessionId: 'a' });
    expect(await c.next('document.content')).toMatchObject({ requestId: 'doc-wt', path: join(workdir, 'docs', 'plan.md') });
    c.close();
  });

  it('lists a session’s project mockups and serves each on its keyed URL, nothing else over HTTP', async () => {
    const root = mkdtempSync(join(tmpdir(), 'ledge-mk-'));
    mkdirSync(join(root, 'docs', 'mockups'), { recursive: true });
    writeFileSync(join(root, 'docs', 'mockups', 'ledge-x.html'), '<p>x</p>');
    writeFileSync(join(root, 'docs', 'mockups', 'ledge-x-s1.png'), 'png');
    store.upsert(mk('a', { cwd: root }));
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'mockups.list', requestId: 'mk-1', id: 'a' });
    const l = await c.next('mockups.listing');
    expect(l).toMatchObject({ requestId: 'mk-1', id: 'a', more: 0, items: [{ name: 'ledge-x.html', source: 'project', kind: 'html', shots: [{ name: 'ledge-x-s1.png' }] }] });
    const url = l.items[0]!.url!;
    expect(url.startsWith(`http://127.0.0.1:${srv.port}/mockup/`)).toBe(true);
    const page = await fetch(url);
    expect(page.status).toBe(200);
    expect(await page.text()).toBe('<p>x</p>');
    expect((await fetch(`http://127.0.0.1:${srv.port}/`)).status).toBe(401);
    c.send({ type: 'mockups.list', requestId: 'mk-2', id: 'nobody' });
    expect(await c.next('mockups.listing')).toMatchObject({ requestId: 'mk-2', items: [], more: 0, error: 'unknown session' });
    c.close();
  });

  it('a hook from an archived hook_only session brings it back', async () => {
    store.upsert(mk('h', { source: 'hook_only', tmuxSession: null, archivedAt: T0 }));
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.event', id: 'h', event: { name: 'UserPromptSubmit', at: T0, source: 'hook', text: 'encore' } });
    await c.next('session.updated');
    expect(store.get('h')!.archivedAt).toBeUndefined();
    c.close();
  });

  it('register upgrades a hook_only session created by an early hook', async () => {
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.event', id: 'b', event: { name: 'PermissionRequest', at: T0, source: 'hook', tool: 'Bash', text: 'npm test' } });
    await c.next('session.updated'); // the bare session, then the event applied to it
    const first = await c.next('session.updated');
    expect(first.session.source).toBe('hook_only');
    expect(first.session.pending?.text).toBe('npm test');
    c.send({ type: 'session.register', session: mk('b', { name: 'Pim', source: 'launcher' }) });
    const second = await c.next('session.updated');
    expect(second.session.source).toBe('launcher');
    expect(second.session.name).toBe('Pim');
    expect(second.session.pending?.text).toBe('npm test');
    expect(store.all().length).toBe(1);
    c.close();
  });

  describe('resume label', () => {
    const transcript = () => { const p = join(mkdtempSync(join(tmpdir(), 'ledge-tr-')), 'abc.jsonl'); writeFileSync(p, '{"type":"user"}\n'); return p; };
    const lines = (p: string) => readFileSync(p, 'utf8').trimEnd().split('\n');

    it('labels the transcript of an exited launched Claude once per exit', async () => {
      const p = transcript();
      store.upsert(mk('a', { name: 'Pim', topic: 'Sujet', transcriptPath: p }));
      store.upsert(mk('a', { name: 'Pim', topic: 'Sujet', transcriptPath: p, state: 'exited', exitedAt: T0 }));
      await until(() => lines(p).length === 2);
      expect(JSON.parse(lines(p)[1]!)).toEqual({ type: 'custom-title', customTitle: 'Pim - Sujet', sessionId: 'abc', ledge: true });
      store.upsert(mk('a', { name: 'Pim', topic: 'Sujet', transcriptPath: p, state: 'exited', exitedAt: T0, lastActivityAt: '2026-10-09T18:05:00.000Z' }));
      await new Promise(r => setTimeout(r, 50));
      expect(lines(p)).toHaveLength(2);
    });

    it('a session resumed and exited again is relabelled with its new topic', async () => {
      const p = transcript();
      store.upsert(mk('a', { name: 'Pim', topic: 'Sujet', transcriptPath: p, state: 'exited', exitedAt: T0 }));
      await until(() => lines(p).length === 2);
      store.upsert(mk('a', { name: 'Pim', topic: 'Autre', transcriptPath: p }));
      store.upsert(mk('a', { name: 'Pim', topic: 'Autre', transcriptPath: p, state: 'exited', exitedAt: '2026-10-09T19:00:00.000Z' }));
      await until(() => lines(p).length === 3);
      expect(JSON.parse(lines(p)[2]!).customTitle).toBe('Pim - Autre');
    });

    it('waits for the Claude process to end: no label while a live peer holds the transcript, written on the next retry', async () => {
      const p = transcript(); const q = transcript(); const st = new Store();
      let peers = [{ pid: 1, sessionId: 'abc', name: 'Pim', address: 'uds:/x/1.sock' }];
      const s2 = await startServer({ store: st, tmux: fakeTmux({}), port: 0, peers: () => peers });
      try {
        st.upsert(mk('a', { name: 'Pim', topic: 'Sujet', transcriptPath: p, state: 'exited', exitedAt: T0 }));
        st.upsert(mk('b', { name: 'Nova', topic: 'Sujet', transcriptPath: q, state: 'exited', exitedAt: T0 }));
        await new Promise(r => setTimeout(r, 50));
        s2.labelExited();
        expect(lines(p)).toHaveLength(1); expect(lines(q)).toHaveLength(1);
        st.upsert(mk('b', { name: 'Nova', topic: 'Sujet', transcriptPath: q })); // respawned before the retry: not this exit's label
        peers = [];
        s2.labelExited();
        expect(lines(p)).toHaveLength(2); expect(JSON.parse(lines(p)[1]!).customTitle).toBe('Pim - Sujet');
        expect(lines(q)).toHaveLength(1);
      } finally { await s2.close(); }
    });

    it('a label that cannot be written is logged', async () => {
      const p = join(mkdtempSync(join(tmpdir(), 'ledge-tr-')), 'gone.jsonl');
      store.upsert(mk('a', { name: 'Pim', topic: 'Sujet', transcriptPath: p, state: 'exited', exitedAt: T0 }));
      await until(() => { try { return readFileSync(paths().log, 'utf8').includes('resume label of a not written'); } catch { return false; } });
    });

    it('writes no label while the topic is still the name (a session launched before the change)', async () => {
      const p = transcript();
      store.upsert(mk('a', { name: 'Pim', topic: 'Pim', transcriptPath: p, state: 'exited', exitedAt: T0 }));
      await new Promise(r => setTimeout(r, 50));
      expect(lines(p)).toHaveLength(1);
    });
    it('leaves Codex and hook-only sessions alone', async () => {
      const p = transcript(); const q = transcript();
      store.upsert(mk('c', { tool: 'codex', topic: 'Sujet', transcriptPath: p, state: 'exited', exitedAt: T0 }));
      store.upsert(mk('h', { source: 'hook_only', topic: 'Sujet', transcriptPath: q, state: 'exited', exitedAt: T0 }));
      await new Promise(r => setTimeout(r, 50));
      expect(lines(p)).toHaveLength(1); expect(lines(q)).toHaveLength(1);
    });
  });

  it('register re-picks a name already held by another live session and broadcasts the stored one', async () => {
    store.upsert(mk('a', { name: 'Otto' }));
    store.upsert(mk('x', { name: 'Pim', state: 'exited' }));
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.register', session: mk('b', { name: 'Otto', title: 'Otto · harness-assistant' }) });
    const upd = await c.next('session.updated');
    expect(upd.session.id).toBe('b');
    // An ended session no longer holds its name (namesInUse): only the live Otto is skipped.
    expect(upd.session.name).toBe('Pim');
    expect(upd.session.title).toBe('Pim · harness-assistant');
    expect(store.get('b')?.name).toBe('Pim');
    c.close();
  });

  it('register keeps a name only held by an exited session', async () => {
    store.upsert(mk('a', { name: 'Otto', state: 'exited' }));
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.register', session: mk('b', { name: 'Otto' }) });
    expect((await c.next('session.updated')).session.name).toBe('Otto');
    c.close();
  });

  it('decide accept types 1 alone, verifies the prompt is gone and applies Decided', async () => {
    store.upsert(mk('a', { state: 'waiting_permission', pending: { kind: 'permission', text: 'npm test', source: 'hook' } }));
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.decide', id: 'a', decision: 'accept' });
    const upd = await c.next('session.updated', 3000);
    expect(upd.session.state).toBe('working');
    expect(upd.session.pending).toBeUndefined();
    expect(tmux.sent).toEqual([['text', 'ledge-a', '1']]);
    c.close();
  });

  it('a decide from a local front is applied as Decided by the PC', async () => {
    store.upsert(mk('a', { state: 'waiting_permission', pending: { kind: 'permission', text: 'npm test', source: 'hook' } }));
    const applied: SessionEvent[] = [];
    const apply = store.apply.bind(store);
    store.apply = (id, ev) => { applied.push(ev); return apply(id, ev); };
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.decide', id: 'a', decision: 'accept' });
    await c.next('session.updated', 3000);
    expect(applied.find(e => e.name === 'Decided')).toMatchObject({ decision: 'accept', by: { kind: 'pc' } });
    c.close();
  });

  it('decide accept on a plan picks "manually approve edits" read from the dialog, never auto mode', async () => {
    const plan = readFileSync(new URL('./fixtures/panes/claude2-plan.txt', import.meta.url), 'utf8').replace(/\s+$/, ''); // trimmed like Tmux.capture
    tmux = fakeTmux({ 'ledge-a': [plan, plan, 'Running…'] }); await srv.close();
    srv = await startServer({ store, tmux, port: 0 });
    store.upsert(mk('a', { state: 'waiting_permission', pending: { kind: 'plan', text: '# Plan', source: 'hook' } }));
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.decide', id: 'a', decision: 'accept' });
    expect((await c.next('session.updated', 3000)).session.state).toBe('working');
    expect(tmux.sent).toEqual([['text', 'ledge-a', '2']]);
    c.close();
  });

  it('decide accept on the workspace trust dialog moves to the trust option and confirms', async () => {
    const trust = readFileSync(new URL('./fixtures/panes/claude2-trust.txt', import.meta.url), 'utf8').replace(/\s+$/, '');
    tmux = fakeTmux({ 'ledge-a': [trust, trust, 'Welcome'] }); await srv.close();
    srv = await startServer({ store, tmux, port: 0 });
    store.upsert(mk('a', { state: 'waiting_permission', pending: { kind: 'permission', text: 'Trust this folder? /home/dev/demo', source: 'pane' } }));
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.decide', id: 'a', decision: 'accept' });
    expect((await c.next('session.updated', 3000)).session.state).toBe('working');
    expect(tmux.sent).toEqual([['keys', 'ledge-a', 'Down', 'Enter']]);
    c.close();
  });

  it('decide fails to error when the prompt stays, and nothing is re-sent', async () => {
    tmux = fakeTmux({ 'ledge-a': [PROMPT] }); await srv.close(); srv = await startServer({ store, tmux, port: 0 });
    store.upsert(mk('a', { state: 'waiting_permission', pending: { kind: 'permission', text: 'npm test', source: 'hook' } }));
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.decide', id: 'a', decision: 'accept' });
    const upd = await c.next('session.updated', 3000);
    expect(upd.session.state).toBe('error');
    expect(upd.session.pending?.text).toBe('npm test');
    expect(tmux.sent.length).toBe(1);
    expect(await c.next('error', 3000)).toEqual({ type: 'error', id: 'a', message: 'the terminal did not take it', request: 'session.decide', code: 'not_taken' });
    c.close();
  });

  it('a retry from error that the terminal still does not take replies with an error for that id', async () => {
    tmux = fakeTmux({ 'ledge-a': [PROMPT] }); await srv.close(); srv = await startServer({ store, tmux, port: 0 });
    store.upsert(mk('a', { state: 'waiting_permission', pending: { kind: 'permission', text: 'npm test', source: 'hook' } }));
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.decide', id: 'a', decision: 'accept' });
    expect(await c.next('error', 3000)).toMatchObject({ id: 'a' });
    expect(store.get('a')?.state).toBe('error');
    c.send({ type: 'session.decide', id: 'a', decision: 'accept' });
    expect(await c.next('error', 3000)).toEqual({ type: 'error', id: 'a', message: 'the terminal did not take it', request: 'session.decide', code: 'not_taken' });
    expect(tmux.sent.length).toBe(2);
    c.close();
  });

  it('a failed capture after injecting is not read as prompt gone: session goes to error, nothing re-sent', async () => {
    tmux = fakeTmux({ 'ledge-a': [PROMPT] });
    const realCapture = tmux.capture; let captures = 0;
    tmux.capture = async (n, l) => (captures++ === 0 ? realCapture(n, l) : null);
    await srv.close(); srv = await startServer({ store, tmux, port: 0 });
    store.upsert(mk('a', { state: 'waiting_permission', pending: { kind: 'permission', text: 'npm test', source: 'hook' } }));
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.decide', id: 'a', decision: 'accept' });
    const upd = await c.next('session.updated', 3000);
    expect(upd.session.state).toBe('error');
    expect(tmux.sent.length).toBe(1);
    c.close();
  });

  it('a /clear in the agent empties the thread of every front, a resume or a compaction does not', async () => {
    await srv.close();
    const history = new History({ dir: tmpDir() }); srv = await startServer({ store, tmux, port: 0, history });
    store.upsert(mk('a', { state: 'idle' }));
    store.apply('a', { name: 'UserPromptSubmit', at: T0, source: 'hook', text: 'Avant' });
    const after = (s: number) => new Date(Date.parse(T0) + s * 1000).toISOString();
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.event', id: 'a', agent: 'claude', event: { name: 'SessionStart', at: after(1), source: 'hook' } });
    await expect(c.next('session.thread', 300)).rejects.toThrow(/timeout/);
    expect(history.items('a')).toHaveLength(1);
    c.send({ type: 'session.event', id: 'a', agent: 'claude', event: { name: 'SessionStart', at: after(2), source: 'hook', cleared: true } });
    expect(await c.next('session.thread', 3000)).toEqual({ type: 'session.thread', id: 'a', items: [] });
    c.close();
  });

  it('Codex\'s /new (a fresh start on another conversation, at rest) empties the thread; a launch, a fork or a nested run does not', async () => {
    await srv.close();
    const history = new History({ dir: tmpDir() }); srv = await startServer({ store, tmux, port: 0, history });
    const after = (s: number) => new Date(Date.parse(T0) + s * 1000).toISOString();
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    const start = (s: number, agentSessionId: string, extra = {}) => c.send({ type: 'session.event', id: 'a', agent: 'codex', event: { name: 'SessionStart', at: after(s), source: 'hook', agentSessionId, ...extra } });
    const kept = async () => { await expect(c.next('session.thread', 300)).rejects.toThrow(/timeout/); expect(history.items('a')).toHaveLength(1); };
    store.upsert(mk('a', { tool: 'codex', state: 'idle' }));
    store.apply('a', { name: 'UserPromptSubmit', at: T0, source: 'hook', text: 'Avant' });
    store.upsert({ ...store.get('a')!, state: 'idle' });
    start(1, 'one', { fresh: true }); await kept(); // the first conversation Ledge hears of
    start(2, 'one', { fresh: true }); await kept(); // the same one again
    start(3, 'two'); await kept(); // a fork or a resume
    store.upsert({ ...store.get('a')!, state: 'working' });
    start(4, 'nested', { fresh: true }); await kept(); // `codex exec` run by the agent, mid-turn
    store.upsert({ ...store.get('a')!, state: 'idle' });
    start(5, 'three', { fresh: true });
    expect(await c.next('session.thread', 3000)).toEqual({ type: 'session.thread', id: 'a', items: [] });
    c.close();
  });

  it('decide always on a Bash permission types the "always allow" option and lands as always in the thread', async () => {
    const pane = fx('claude2-permission-bash');
    tmux = fakeTmux({ 'ledge-a': [pane, pane, 'Running…'] }); await srv.close();
    const history = new History({ dir: tmpDir() }); srv = await startServer({ store, tmux, port: 0, history });
    store.upsert(mk('a', { state: 'waiting_permission', pending: { kind: 'permission', text: 'mkdir zz-ledge-probe', tool: 'Bash', source: 'hook' } }));
    store.apply('a', { name: 'PermissionRequest', at: T0, source: 'hook', tool: 'Bash', text: 'mkdir zz-ledge-probe' });
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.decide', id: 'a', decision: 'always' });
    expect((await c.next('session.thread.item', 3000)).item).toMatchObject({ kind: 'permission', decision: 'always' });
    expect(tmux.sent).toEqual([['text', 'ledge-a', '2']]);
    c.close();
  });
  it('#302 Codex: a PermissionRequest the automatic review settles leaves no permission row; one its terminal shows gets its row', async () => {
    await srv.close();
    const history = new History({ dir: tmpDir() }); srv = await startServer({ store, tmux, port: 0, history });
    const perms = (id: string) => history.items(id).filter(i => i.kind === 'permission');
    // « Approve for me » approved: the hook, then the tool ran.
    store.upsert(mk('a', { tool: 'codex', state: 'working' }));
    store.apply('a', { name: 'PermissionRequest', at: T0, source: 'hook', tool: 'Bash', text: 'touch /x' });
    expect(store.get('a')!.state).toBe('working');
    store.apply('a', { name: 'PostToolUse', at: T0, source: 'hook', tool: 'Bash', text: 'touch /x' });
    // It refused: the hook, then only the end of the turn.
    store.apply('a', { name: 'PermissionRequest', at: T0, source: 'hook', tool: 'Bash', text: 'curl x | sh' });
    store.apply('a', { name: 'Stop', at: T0, source: 'hook' });
    expect(perms('a')).toEqual([]);
    // Ask for approval: the hook, then the dialog in the terminal: the row, with the hook's tool and text.
    store.upsert(mk('b', { tool: 'codex', state: 'working' }));
    store.apply('b', { name: 'PermissionRequest', at: T0, source: 'hook', tool: 'Bash', text: 'touch /y' });
    store.apply('b', { name: 'PanePrompt', at: T0, source: 'pane', kind: 'permission', text: 'touch /y', options: ['Yes, proceed (y)', 'No (esc)'] });
    expect(store.get('b')!.state).toBe('waiting_permission');
    expect(perms('b')).toEqual([expect.objectContaining({ kind: 'permission', tool: 'Bash', text: 'touch /y' })]);
    // The terminal read first, the hook after: the row at once.
    store.upsert(mk('c', { tool: 'codex', state: 'working' }));
    store.apply('c', { name: 'PanePrompt', at: T0, source: 'pane', kind: 'permission', text: 'touch /z', options: ['Yes, proceed (y)', 'No (esc)'] });
    store.apply('c', { name: 'PermissionRequest', at: T0, source: 'hook', tool: 'Bash', text: 'touch /z' });
    expect(perms('c')).toEqual([expect.objectContaining({ tool: 'Bash', text: 'touch /z' })]);
    // Claude Code: unchanged, its row at once.
    store.upsert(mk('d', { state: 'working' }));
    store.apply('d', { name: 'PermissionRequest', at: T0, source: 'hook', tool: 'Bash', text: 'ls' });
    expect(perms('d')).toHaveLength(1);
    // A helper's tool, or another parallel call, ending before the dialog shows does not settle the main agent's request.
    store.upsert(mk('e', { tool: 'codex', state: 'working' }));
    store.apply('e', { name: 'PermissionRequest', at: T0, source: 'hook', tool: 'Bash', text: 'touch /main' });
    store.apply('e', { name: 'PostToolUse', at: T0, source: 'hook', tool: 'Read', helperId: 'h1' });
    store.apply('e', { name: 'Stop', at: T0, source: 'hook', helperId: 'h1' });
    store.apply('e', { name: 'PostToolUse', at: T0, source: 'hook', tool: 'Read' });
    store.apply('e', { name: 'PanePrompt', at: T0, source: 'pane', kind: 'permission', text: 'touch /main', options: ['Yes, proceed (y)', 'No (esc)'] });
    expect(store.get('e')).toMatchObject({ state: 'waiting_permission', pending: { source: 'hook', tool: 'Bash', text: 'touch /main' } });
    expect(perms('e')).toEqual([expect.objectContaining({ tool: 'Bash', text: 'touch /main' })]);
    // Its terminal cannot be captured while a request is held: the request waits now, its row with it.
    store.upsert(mk('g', { tool: 'codex', state: 'working' }));
    store.apply('g', { name: 'PermissionRequest', at: T0, source: 'hook', tool: 'Bash', text: 'touch /g' });
    store.apply('g', { name: 'PaneUnreadable', at: T0, source: 'daemon' });
    expect(store.get('g')!.state).toBe('waiting_permission');
    expect(perms('g')).toEqual([expect.objectContaining({ tool: 'Bash', text: 'touch /g' })]);
    // Two calls of the same tool at once: the other call's end does not settle this one's request.
    store.upsert(mk('h', { tool: 'codex', state: 'working' }));
    store.apply('h', { name: 'PreToolUse', at: T0, source: 'hook', tool: 'Bash', text: 'touch /main', toolUseId: 'main-call' });
    store.apply('h', { name: 'PreToolUse', at: T0, source: 'hook', tool: 'Bash', text: 'ls', toolUseId: 'other-call' });
    store.apply('h', { name: 'PermissionRequest', at: T0, source: 'hook', tool: 'Bash', text: 'touch /main' });
    expect(store.get('h')!.codexAskCall).toBe('main-call');
    store.apply('h', { name: 'PostToolUse', at: T0, source: 'hook', tool: 'Bash', toolUseId: 'other-call' });
    store.apply('h', { name: 'PanePrompt', at: T0, source: 'pane', kind: 'permission', text: 'touch /main', options: ['Yes, proceed (y)', 'No (esc)'] });
    expect(store.get('h')!.pending).toMatchObject({ source: 'hook', text: 'touch /main' });
    expect(perms('h')).toEqual([expect.objectContaining({ tool: 'Bash', text: 'touch /main' })]);
    // Its own call's end does.
    store.upsert(mk('i', { tool: 'codex', state: 'working' }));
    store.apply('i', { name: 'PreToolUse', at: T0, source: 'hook', tool: 'Bash', text: 'touch /i', toolUseId: 'c1' });
    store.apply('i', { name: 'PermissionRequest', at: T0, source: 'hook', tool: 'Bash', text: 'touch /i' });
    store.apply('i', { name: 'PostToolUse', at: T0, source: 'hook', tool: 'Bash', toolUseId: 'c1' });
    expect(store.get('i')!.codexAsk).toBeUndefined();
    expect(perms('i')).toEqual([]);
    // A session Ledge only hears through hooks (no terminal to read): its request waits at once, as before.
    store.upsert(mk('f', { tool: 'codex', state: 'working', tmuxSession: null, source: 'hook_only' }));
    store.apply('f', { name: 'PermissionRequest', at: T0, source: 'hook', tool: 'Bash', text: 'touch /f' });
    expect(store.get('f')!.state).toBe('waiting_permission');
    expect(perms('f')).toHaveLength(1);
  });
  it('a sent message becomes the session\'s last message, once, when it lands', async () => {
    await srv.close();
    const history = new History({ dir: tmpDir() }); srv = await startServer({ store, tmux, port: 0, history });
    store.upsert(mk('a'));
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    store.apply('a', { name: 'PreToolUse', at: T0, source: 'hook', tool: 'SendMessage', toolUseId: 'toolu_1', toolInput: { to: 'a-bf', summary: 'OK for Nova', message: 'Long text' } });
    const lastOf = async () => { for (;;) { const m = await c.next('session.updated', 3000); if (m.session.lastMessage) return m.session.lastMessage; } };
    expect(await lastOf()).toMatchObject({ id: 'toolu_1', to: 'a-bf', summary: 'OK for Nova', at: T0 });
    store.apply('a', { name: 'PostToolUse', at: '2026-10-09T18:00:05.000Z', source: 'hook', tool: 'SendMessage', toolUseId: 'toolu_1' });
    expect(store.get('a')!.lastMessage!.at).toBe(T0);
    store.apply('a', { name: 'PreToolUse', at: '2026-10-09T18:00:09.000Z', source: 'hook', tool: 'SendMessage', toolUseId: 'toolu_2', toolInput: { to: 'a-bf', message: 'Première ligne\nSuite' } });
    expect(store.get('a')!.lastMessage).toMatchObject({ id: 'toolu_2', summary: 'Première ligne' });
    c.close();
  });
  it('a result that lands before its call still sets the last message, at from that item', async () => {
    await srv.close();
    const history = new History({ dir: tmpDir() }); srv = await startServer({ store, tmux, port: 0, history });
    store.upsert(mk('a'));
    store.apply('a', { name: 'PostToolUse', at: T0, source: 'hook', tool: 'SendMessage', toolUseId: 'toolu_1', toolInput: { to: 'a-bf', message: 'Vite' } });
    expect(store.get('a')!.lastMessage).toMatchObject({ id: 'toolu_1', summary: 'Vite', at: T0 });
  });
  it('an older sent message turning read does not replace a newer last message', async () => {
    await srv.close();
    const history = new History({ dir: tmpDir(), peerOf: t => ({ 'a-bf': 'b', 'a-2d': 'a' } as Record<string, string>)[t] }); srv = await startServer({ store, tmux, port: 0, history });
    store.upsert(mk('a')); store.upsert(mk('b'));
    store.apply('a', { name: 'PreToolUse', at: T0, source: 'hook', tool: 'SendMessage', toolUseId: 'toolu_1', toolInput: { to: 'a-bf', message: 'Un' } });
    store.apply('a', { name: 'PreToolUse', at: '2026-10-09T18:00:02.000Z', source: 'hook', tool: 'SendMessage', toolUseId: 'toolu_2', toolInput: { to: 'a-bf', message: 'Deux' } });
    store.apply('b', { name: 'UserPromptSubmit', at: '2026-10-09T18:00:04.000Z', source: 'hook', text: '<cross-session-message from="x" from-name="a-2d">\nUn\n</cross-session-message>' });
    expect(history.items('a')[0]).toMatchObject({ id: 'toolu_1', status: 'read' });
    expect(store.get('a')!.lastMessage).toMatchObject({ id: 'toolu_2', summary: 'Deux' });
  });
  it('parallel sends: a late result of the older call never takes the last message back', async () => {
    await srv.close();
    const history = new History({ dir: tmpDir() }); srv = await startServer({ store, tmux, port: 0, history });
    store.upsert(mk('a'));
    const T1 = '2026-10-09T18:00:02.000Z';
    const call = (name: 'PreToolUse' | 'PostToolUse', at: string, id: string) => store.apply('a', { name, at, source: 'hook', tool: 'SendMessage', toolUseId: id, toolInput: { to: 'a-bf', message: id } });
    call('PreToolUse', T0, 'toolu_1'); call('PreToolUse', T1, 'toolu_2'); call('PostToolUse', '2026-10-09T18:00:03.000Z', 'toolu_2'); call('PostToolUse', '2026-10-09T18:00:04.000Z', 'toolu_1');
    expect(store.get('a')!.lastMessage).toMatchObject({ id: 'toolu_2', at: T1 });
  });
  it('a failed send never becomes the last message', async () => {
    await srv.close();
    const history = new History({ dir: tmpDir() }); srv = await startServer({ store, tmux, port: 0, history });
    store.upsert(mk('a'));
    store.apply('a', { name: 'PostToolUseFailure', at: T0, source: 'hook', tool: 'SendMessage', toolUseId: 'toolu_1', toolInput: { to: 'a-bf', message: 'Raté' }, error: 'no such peer' });
    expect(history.items('a')[0]).toMatchObject({ kind: 'sent', status: 'failed' });
    expect(store.get('a')!.lastMessage).toBeUndefined();
  });
  it('a decision from Ledge settles only its own permission, never an older one answered in the terminal', async () => {
    const pane = fx('claude2-permission-bash');
    tmux = fakeTmux({ 'ledge-a': [pane, pane, 'Running…'] }); await srv.close();
    const history = new History({ dir: tmpDir() }); srv = await startServer({ store, tmux, port: 0, history });
    history.record('a', { name: 'PermissionRequest', at: T0, source: 'hook', tool: 'Bash', text: 'ls' });
    // `ls` was answered in the terminal: never decided here.
    store.upsert(mk('a', { state: 'waiting_permission', pending: { kind: 'permission', text: 'mkdir zz-ledge-probe', tool: 'Bash', source: 'hook' } }));
    store.apply('a', { name: 'PermissionRequest', at: '2026-10-09T18:00:05.000Z', source: 'hook', tool: 'Bash', text: 'mkdir zz-ledge-probe' });
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.decide', id: 'a', decision: 'always' });
    expect((await c.next('session.thread.item', 3000)).item).toMatchObject({ text: 'mkdir zz-ledge-probe', decision: 'always' });
    await expect(c.next('session.thread.item', 300)).rejects.toThrow(/timeout/);
    expect(history.items('a').map(i => i.kind === 'permission' && [i.text, i.decision])).toEqual([['ls', undefined], ['mkdir zz-ledge-probe', 'always']]);
    c.close();
  });
  it('an answer the harness does not offer is refused before any key, and the refusal names its request', async () => {
    store.upsert(mk('a', { tool: 'cursor', state: 'waiting_permission', pending: { kind: 'permission', text: 'echo hi', source: 'pane' } }));
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.decide', id: 'a', decision: 'always' });
    expect(await c.next('error', 3000)).toEqual({ type: 'error', id: 'a', message: 'this answer is not offered for this request, answer in the terminal', request: 'session.decide', code: 'not_offered' });
    c.send({ type: 'session.decide', id: 'a', decision: 'accept', note: 'why' });
    expect((await c.next('error', 3000)).message).toBe('this answer is not offered for this request, answer in the terminal');
    expect(tmux.sent).toEqual([]);
    c.close();
  });
  it('a decision for a request that changed is refused before any key; the request it saw lets it through; none keeps today', async () => {
    const plan = fx('claude2-plan');
    tmux = fakeTmux({ 'ledge-a': [plan, plan, 'Running…'] }); await srv.close();
    srv = await startServer({ store, tmux, port: 0 });
    store.upsert(mk('a', { state: 'waiting_permission', pending: { kind: 'plan', text: '# Plan', source: 'hook' } }));
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    // The user saw a Bash permission; the plan dialog is up now: « always » would type « Yes, and use auto mode ».
    c.send({ type: 'session.decide', id: 'a', decision: 'always', expect: { kind: 'permission', text: 'npm test' } });
    expect(await c.next('error', 3000)).toEqual({ type: 'error', id: 'a', message: 'the request changed, look again', request: 'session.decide', code: 'stale' });
    c.send({ type: 'session.decide', id: 'a', decision: 'accept', expect: { kind: 'plan', text: '# Plan, v2' } });
    expect((await c.next('error', 3000)).message).toBe('the request changed, look again');
    expect(tmux.sent).toEqual([]);
    c.send({ type: 'session.decide', id: 'a', decision: 'accept', expect: { kind: 'plan', text: '# Plan' } });
    expect((await c.next('session.updated', 3000)).session.state).toBe('working');
    expect(tmux.sent).toEqual([['text', 'ledge-a', '2']]);
    // No request left: a decision that saw one is stale, not « nothing to decide ».
    c.send({ type: 'session.decide', id: 'a', decision: 'accept', expect: { kind: 'plan', text: '# Plan' } });
    expect((await c.next('error', 3000)).message).toBe('the request changed, look again');
    c.send({ type: 'session.decide', id: 'a', decision: 'accept' });
    expect((await c.next('error', 3000)).message).toBe('nothing to decide');
    expect(tmux.sent).toEqual([['text', 'ledge-a', '2']]);
    c.close();
  });
  it('a request that changes while the terminal is read gets no key: the decision is stale', async () => {
    const realCapture = tmux.capture;
    // The capture that looks for the prompt is when the agent swaps the request the user saw for another.
    tmux.capture = async (n, l) => {
      store.apply('a', { name: 'PermissionRequest', at: '2026-10-09T18:00:09.000Z', source: 'hook', tool: 'Bash', text: 'rm -rf dist' });
      tmux.capture = realCapture;
      return realCapture(n, l);
    };
    store.upsert(mk('a', { state: 'waiting_permission', pending: { kind: 'permission', text: 'npm test', tool: 'Bash', source: 'hook' } }));
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.decide', id: 'a', decision: 'accept', expect: { kind: 'permission', text: 'npm test' } });
    expect(await c.next('error', 3000)).toEqual({ type: 'error', id: 'a', message: 'the request changed, look again', request: 'session.decide', code: 'stale' });
    expect(tmux.sent).toEqual([]);
    expect(store.get('a')).toMatchObject({ state: 'waiting_permission', pending: { text: 'rm -rf dist' } });
    c.close();
  });
  it('a plan whose content changes under the same label gets no key, at the click or while the terminal is read', async () => {
    const plan = fx('claude2-plan');
    tmux = fakeTmux({ 'ledge-a': [plan, plan, 'Running…'] }); await srv.close();
    srv = await startServer({ store, tmux, port: 0 });
    const seen = { kind: 'plan' as const, text: 'Implement this plan?', body: '1. Add tests', source: 'hook' as const };
    store.upsert(mk('a', { state: 'waiting_permission', pending: { ...seen, body: '1. Delete the tests' } }));
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    // Same label, another plan: the key the front computed on the plan it showed tells them apart.
    c.send({ type: 'session.decide', id: 'a', decision: 'accept', expect: { kind: 'plan', text: seen.text, key: pendingKey(seen) } });
    expect((await c.next('error', 3000)).message).toBe('the request changed, look again');
    expect(tmux.sent).toEqual([]);
    // The plan the user saw is pending; it is rewritten while the terminal is read.
    store.upsert(mk('a', { state: 'waiting_permission', pending: seen }));
    const realCapture = tmux.capture;
    tmux.capture = async (n, l) => {
      store.upsert(mk('a', { state: 'waiting_permission', pending: { ...seen, body: '1. Delete the tests' } }));
      tmux.capture = realCapture;
      return realCapture(n, l);
    };
    c.send({ type: 'session.decide', id: 'a', decision: 'accept', expect: { kind: 'plan', text: seen.text, key: pendingKey(seen) } });
    expect((await c.next('error', 3000)).message).toBe('the request changed, look again');
    expect(tmux.sent).toEqual([]);
    c.close();
  });
  it('another command already on screen, its hook not come yet, gets no key though the request is the one seen', async () => {
    const pane = fx('claude2-permission-bash');
    tmux = fakeTmux({ 'ledge-a': [pane, pane, 'Running…'] }); await srv.close();
    srv = await startServer({ store, tmux, port: 0 });
    const seen = { kind: 'permission' as const, text: 'pnpm test', tool: 'Bash', source: 'hook' as const };
    store.upsert(mk('a', { state: 'waiting_permission', pending: seen }));
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    // The terminal asks for `mkdir zz-ledge-probe`; the daemon still holds `pnpm test`, the request the user approves.
    c.send({ type: 'session.decide', id: 'a', decision: 'accept', expect: { kind: 'permission', text: 'pnpm test', key: pendingKey(seen) } });
    expect(await c.next('error', 3000)).toEqual({ type: 'error', id: 'a', message: 'the request changed, look again', request: 'session.decide', code: 'stale' });
    expect(tmux.sent).toEqual([]);
    expect(store.get('a')).toMatchObject({ state: 'waiting_permission', pending: { text: 'pnpm test' } });
    c.close();
  });
  describe('Claude Code 2.1.318: the command behind a gutter (« the request changed » on a request still on screen)', () => {
    const one = `D=/tmp; ls -la $D | head -3; echo ---; python3 -c "import json;print(json.dumps({\\"a\\":1},indent=1))" | head -150`;
    const seen = { kind: 'permission' as const, text: one, tool: 'Bash', source: 'hook' as const };
    /** A transcript its Claude Code wrote last (`version` on each entry), or one with no version. */
    const transcript = (version?: string) => {
      const p = join(tmpDir(), 'session.jsonl');
      writeFileSync(p, `${JSON.stringify({ type: 'user', ...(version ? { version } : {}) })}\n`);
      return p;
    };
    const v318 = transcript('2.1.318');
    const start = async (panes: string[]) => {
      tmux = fakeTmux({ 'ledge-a': panes }); await srv.close();
      srv = await startServer({ store, tmux, port: 0 });
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      return c;
    };
    it('the request on screen, unchanged, is approved or refused from Ledge', async () => {
      const pane = fx('claude2-318-permission-bash');
      for (const [decision, keys] of [['accept', ['text', 'ledge-a', '1']], ['deny', ['keys', 'ledge-a', 'Escape']]] as const) {
        const c = await start([pane, pane, 'Running…']);
        store.upsert(mk('a', { state: 'waiting_permission', pending: seen, transcriptPath: v318 }));
        c.send({ type: 'session.decide', id: 'a', decision, expect: { kind: 'permission', text: one, key: pendingKey(seen) } });
        await until(() => tmux.sent.length > 0);
        expect(tmux.sent).toEqual([keys]);
        c.close();
      }
    });
    it('always on a dialog whose only lasting option is auto mode: refused, no key (never « switch to auto mode »)', async () => {
      const pane = fx('claude2-318-permission-bash');
      const c = await start([pane, pane, 'Running…']);
      store.upsert(mk('a', { state: 'waiting_permission', pending: seen, transcriptPath: v318 }));
      c.send({ type: 'session.decide', id: 'a', decision: 'always', expect: { kind: 'permission', text: one, key: pendingKey(seen) } });
      expect(await c.next('error', 3000)).toMatchObject({ id: 'a', code: 'not_offered', message: 'no "always" option in this dialog, answer in the terminal' });
      expect(tmux.sent).toEqual([]);
      expect(store.get('a')).toMatchObject({ state: 'waiting_permission', pending: { text: one } });
      c.close();
    });
    it('the version not known, or older than the gutter: the same screen gets no key (`│` may be the command\'s own)', async () => {
      const pane = fx('claude2-318-permission-bash');
      for (const [path, code] of [[undefined, 'no_prompt'], [transcript(), 'no_prompt'], [transcript('2.1.317'), 'stale']] as const) {
        const c = await start([pane, pane, 'Running…']);
        store.upsert(mk('a', { state: 'waiting_permission', pending: seen, ...(path ? { transcriptPath: path } : {}) }));
        c.send({ type: 'session.decide', id: 'a', decision: 'accept', expect: { kind: 'permission', text: one, key: pendingKey(seen) } });
        expect(await c.next('error', 3000)).toMatchObject({ id: 'a', code });
        expect(tmux.sent).toEqual([]);
        c.close();
      }
    });
    it('the same text but another request (its key differs): refused before any key', async () => {
      const pane = fx('claude2-318-permission-bash');
      const c = await start([pane, pane, 'Running…']);
      // A helper's request for the same command replaced the one the user saw: it looks the same on the card.
      store.upsert(mk('a', { state: 'waiting_permission', pending: { ...seen, helperId: 'h1' }, transcriptPath: v318 }));
      c.send({ type: 'session.decide', id: 'a', decision: 'accept', expect: { kind: 'permission', text: one, key: pendingKey(seen) } });
      expect(await c.next('error', 3000)).toMatchObject({ id: 'a', code: 'stale' });
      expect(tmux.sent).toEqual([]);
      c.close();
    });
    it('answered in the terminal first, then a new request: Ledge types nothing, the new request is the one held', async () => {
      const next = { ...seen, text: 'rm -rf build' };
      const c = await start([bashPrompt('rm -rf build')]);
      store.upsert(mk('a', { state: 'waiting_permission', pending: next, transcriptPath: v318 }));
      c.send({ type: 'session.decide', id: 'a', decision: 'accept', expect: { kind: 'permission', text: one, key: pendingKey(seen) } });
      expect(await c.next('error', 3000)).toMatchObject({ id: 'a', code: 'stale' });
      // Nor when the client sends no expectation: the dialog on screen is not the request the daemon holds.
      store.upsert(mk('a', { state: 'waiting_permission', pending: seen, transcriptPath: v318 }));
      c.send({ type: 'session.decide', id: 'a', decision: 'accept' });
      expect(await c.next('error', 3000)).toMatchObject({ id: 'a', code: 'stale' });
      expect(tmux.sent).toEqual([]);
      c.close();
    });
  });
  describe('« allow and switch to auto mode » (Claude Code 2.1.353, docs/mockups/ledge-claude-auto-mode.md)', () => {
    const bash = fx('claude2-353-permission-bash');
    const offered = { kind: 'permission' as const, text: 'touch zz-probe && ls', tool: 'Bash', source: 'hook' as const, autoMode: true as const };
    const start = async (panes: string[]) => {
      tmux = fakeTmux({ 'ledge-a': panes }); await srv.close();
      srv = await startServer({ store, tmux, port: 0 });
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      return c;
    };
    const expect_ = (p: typeof offered | Omit<typeof offered, 'autoMode'>) => ({ kind: p.kind, text: p.text, key: pendingKey(p) });
    it('types the dialog\'s auto-mode row; the Decided it lands carries the marker (the thread reads it)', async () => {
      const c = await start([bash, bash, 'Running…']);
      const decided: SessionEvent[] = [];
      store.onEvent((_id, ev) => { if (ev.name === 'Decided') decided.push(ev); });
      store.upsert(mk('a', { state: 'waiting_permission', pending: offered }));
      c.send({ type: 'session.decide', id: 'a', decision: 'accept', toAuto: true, expect: expect_(offered) });
      await until(() => decided.length > 0);
      expect(tmux.sent).toEqual([['text', 'ledge-a', '3']]);
      expect(decided[0]).toMatchObject({ decision: 'accept', toAuto: true });
      c.close();
    });
    it('refused before any key: no offer on the request, a deny or always with the marker, a dialog without the row', async () => {
      const { autoMode: _o, ...plain } = offered;
      for (const [pending, decision, pane] of [[plain, 'accept', bash], [offered, 'deny', bash], [offered, 'always', bash]] as const) {
        const c = await start([pane, pane, 'Running…']);
        store.upsert(mk('a', { state: 'waiting_permission', pending }));
        c.send({ type: 'session.decide', id: 'a', decision, toAuto: true, expect: expect_(pending) });
        expect(await c.next('error', 3000)).toMatchObject({ id: 'a', code: 'not_offered' });
        expect(tmux.sent).toEqual([]);
        c.close();
      }
      // The offer held, but the dialog on screen has lost the row (another layout): its row is never guessed.
      const without = bash.replace(/ +3\. Yes, and switch to auto mode[^\n]*\n/, '').replace('4. No', '3. No');
      const c = await start([without, without, 'Running…']);
      store.upsert(mk('a', { state: 'waiting_permission', pending: offered }));
      c.send({ type: 'session.decide', id: 'a', decision: 'accept', toAuto: true, expect: expect_(offered) });
      expect(await c.next('error', 3000)).toMatchObject({ id: 'a', code: 'not_offered', message: 'no "auto mode" option in this dialog, answer in the terminal' });
      expect(tmux.sent).toEqual([]);
      c.close();
    });
    it('the dialog is still checked first: a newline drawn like a wrap needs the transcript\'s proof, auto mode or not (#157)', async () => {
      const held = `true ${'a'.repeat(70)}\n&& touch /tmp/ledge-review-example`;
      const newer = held.replace('\n', ' ');
      const pane = ['x', '─'.repeat(80), ' Bash command', '', '╌'.repeat(80), ...held.split('\n').map(l => ` │ ${l}`), '╌'.repeat(80), '',
        ' Do you want to proceed?', ' ❯ 1. Yes', '   2. Yes, and switch to auto mode · auto mode handles these prompts for you', '   3. No', '',
        ' tab to amend · ctrl+x r to report unwanted prompt · esc to cancel'].join('\n');
      const transcript = (command: string) => {
        const p = join(tmpDir(), 'session.jsonl');
        writeFileSync(p, `${JSON.stringify({ type: 'assistant', version: '2.1.353', message: { content: [{ type: 'tool_use', id: 't0', name: 'Bash', input: { command } }] } })}\n`);
        return p;
      };
      const seen = { kind: 'permission' as const, text: held, tool: 'Bash', source: 'hook' as const, autoMode: true as const };
      // The open call is a newer command drawn the same: no key. The held one: its auto-mode row, 2 on this dialog.
      for (const [path, keys] of [[transcript(newer), []], [transcript(held), [['text', 'ledge-a', '2']]]] as const) {
        tmux = fakeTmux({ 'ledge-a': [pane, pane, 'Running…'] }); tmux.width = async () => 80; await srv.close();
        srv = await startServer({ store, tmux, port: 0 });
        const c = await connect({ port: srv.port }); await c.next('snapshot');
        store.upsert(mk('a', { state: 'waiting_permission', pending: seen, transcriptPath: path }));
        c.send({ type: 'session.decide', id: 'a', decision: 'accept', toAuto: true, expect: expect_(seen) });
        if (keys.length) await until(() => tmux.sent.length > 0);
        else expect(await c.next('error', 3000)).toMatchObject({ id: 'a', code: 'stale' });
        expect(tmux.sent).toEqual(keys);
        c.close();
      }
    });
  });
  it('a newer command whose hook is late, drawn the same but for a space where the request held has a newline: no key (review 7758bccc)', async () => {
    // The request held runs nothing (a syntax error); the one on screen runs `touch`. At 80 columns both draw these two lines.
    const held = `true ${'a'.repeat(70)}\n&& touch /tmp/ledge-review-example`;
    const newer = held.replace('\n', ' ');
    const pane = ['x', '─'.repeat(80), ' Bash command', '', '╌'.repeat(80), ...held.split('\n').map(l => ` │ ${l}`), '╌'.repeat(80), '',
      ' Do you want to proceed?', ' ❯ 1. Yes', '   2. Yes, and switch to auto mode · auto mode handles these prompts for you', '   3. No', '',
      ' tab to amend · ctrl+x r to report unwanted prompt · esc to cancel'].join('\n');
    /** Claude Code 2.1.353's transcript with these Bash calls, all still open (none has its result). */
    const transcript = (...calls: string[]) => {
      const p = join(tmpDir(), 'session.jsonl');
      writeFileSync(p, calls.map((command, i) => JSON.stringify({ type: 'assistant', version: '2.1.353', message: { content: [{ type: 'tool_use', id: `t${i}`, name: 'Bash', input: { command } }] } })).join('\n') + '\n');
      return p;
    };
    const seen = { kind: 'permission' as const, text: held, tool: 'Bash', source: 'hook' as const };
    // Two calls open in parallel, in either order: nothing says which one the dialog asks about (re-review e65ece05).
    for (const [path, keys] of [[transcript(newer), []], [transcript(held, newer), []], [transcript(newer, held), []], [transcript(held), [['text', 'ledge-a', '1']]]] as const) {
      tmux = fakeTmux({ 'ledge-a': [pane, pane, 'Running…'] }); tmux.width = async () => 80; await srv.close();
      srv = await startServer({ store, tmux, port: 0 });
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      store.upsert(mk('a', { state: 'waiting_permission', pending: seen, transcriptPath: path }));
      c.send({ type: 'session.decide', id: 'a', decision: 'accept', expect: { kind: 'permission', text: held, key: pendingKey(seen) } });
      if (keys.length) await until(() => tmux.sent.length > 0);
      else expect(await c.next('error', 3000)).toMatchObject({ id: 'a', code: 'stale' });
      expect(tmux.sent).toEqual(keys);
      c.close();
    }
    // Another open call far back, out of any tail window (re-review d67e4f13), a subagent's open call in its own file, or an
    // open call of another tool: any of them may be the one asking. No key.
    const far = transcript(newer, held);
    writeFileSync(far, [JSON.stringify({ type: 'assistant', version: '2.1.353', message: { content: [{ type: 'tool_use', id: 'old', name: 'Bash', input: { command: newer } }] } }),
      JSON.stringify({ type: 'user', message: { content: 'x'.repeat(530_000) } }),
      JSON.stringify({ type: 'assistant', version: '2.1.353', message: { content: [{ type: 'tool_use', id: 'held', name: 'Bash', input: { command: held } }] } })].join('\n') + '\n');
    const sub = transcript(held);
    mkdirSync(join(dirname(sub), 'session', 'subagents'), { recursive: true });
    writeFileSync(join(dirname(sub), 'session', 'subagents', 'agent-a1.jsonl'), `${JSON.stringify({ isSidechain: true, type: 'assistant', message: { content: [{ type: 'tool_use', id: 's1', name: 'Bash', input: { command: newer } }] } })}\n`);
    const read = transcript(held);
    writeFileSync(read, readFileSync(read, 'utf8') + `${JSON.stringify({ type: 'assistant', version: '2.1.353', message: { content: [{ type: 'tool_use', id: 'r1', name: 'Read', input: { file_path: '/tmp/x' } }] } })}\n`);
    for (const path of [far, sub, read]) {
      tmux = fakeTmux({ 'ledge-a': [pane, pane, 'Running…'] }); tmux.width = async () => 80; await srv.close();
      srv = await startServer({ store, tmux, port: 0 });
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      store.upsert(mk('a', { state: 'waiting_permission', pending: seen, transcriptPath: path }));
      c.send({ type: 'session.decide', id: 'a', decision: 'accept', expect: { kind: 'permission', text: held, key: pendingKey(seen) } });
      expect(await c.next('error', 3000)).toMatchObject({ id: 'a', code: 'stale' });
      expect(tmux.sent).toEqual([]);
      c.close();
    }
    // The held call alone open, but a helper at work: its calls (not in this transcript) may be the dialog's. No key.
    tmux = fakeTmux({ 'ledge-a': [pane, pane, 'Running…'] }); tmux.width = async () => 80; await srv.close();
    srv = await startServer({ store, tmux, port: 0 });
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    store.upsert(mk('a', { state: 'waiting_permission', pending: seen, transcriptPath: transcript(held), helpers: [{ id: 'h1', kind: 'subagent', task: 'look', state: 'working' }] }));
    c.send({ type: 'session.decide', id: 'a', decision: 'accept', expect: { kind: 'permission', text: held, key: pendingKey(seen) } });
    expect(await c.next('error', 3000)).toMatchObject({ id: 'a', code: 'stale' });
    expect(tmux.sent).toEqual([]);
    c.close();
  });
  it('a dialog taller than the capture is read whole before any key, or gets none', async () => {
    const command = ['cat > notes.txt <<EOF', ...Array.from({ length: 70 }, (_, i) => `line ${i}`), 'EOF'].join('\n');
    const tall = bashPrompt(command);
    let pane = tall; let deepest = Infinity;
    tmux = fakeTmux({}); await srv.close();
    // The capture reads the last `lines` lines of the pane, no more than tmux keeps (`deepest`).
    tmux.capture = async (_n, lines) => pane.split('\n').slice(-Math.min(lines, deepest)).join('\n');
    tmux.sendText = async (n, t) => { tmux.sent.push(['text', n, t]); pane = 'Running…'; };
    tmux.sendKeys = async (n, k) => { tmux.sent.push(['keys', n, ...k]); pane = 'Running…'; };
    tmux.width = async () => 80;
    srv = await startServer({ store, tmux, port: 0 });
    const pending = { kind: 'permission' as const, text: command, tool: 'Bash', source: 'hook' as const };
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    // Its top out of every capture: the command on screen cannot be checked, nothing is typed.
    deepest = 60;
    store.upsert(mk('a', { state: 'waiting_permission', pending }));
    c.send({ type: 'session.decide', id: 'a', decision: 'accept' });
    expect((await c.next('error', 3000)).message).toBe('the request on screen cannot be checked, answer in the terminal');
    expect(tmux.sent).toEqual([]);
    // Read whole, it is another command than the one approved.
    deepest = Infinity;
    store.upsert(mk('a', { state: 'waiting_permission', pending: { ...pending, text: command.replace('line 3\n', 'line 3 ') } }));
    c.send({ type: 'session.decide', id: 'a', decision: 'accept' });
    expect((await c.next('error', 3000)).message).toBe('the request changed, look again');
    expect(tmux.sent).toEqual([]);
    // Read whole, it is the one approved.
    store.upsert(mk('a', { state: 'waiting_permission', pending }));
    c.send({ type: 'session.decide', id: 'a', decision: 'accept' });
    await until(() => store.get('a')?.state === 'working', 3000);
    expect(tmux.sent).toEqual([['text', 'ledge-a', '1']]);
    c.close();
  });
  it('a note on a question is refused for every harness, and a reply refusal names session.reply', async () => {
    store.upsert(mk('a', { state: 'waiting_input', pending: { kind: 'question', text: 'Which?', source: 'hook' } }));
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.decide', id: 'a', decision: 'deny', note: 'Neither' });
    expect(await c.next('error', 3000)).toMatchObject({ message: 'this answer is not offered for this request, answer in the terminal', request: 'session.decide' });
    c.send({ type: 'session.reply', id: 'a', text: '   ' });
    expect(await c.next('error', 3000)).toEqual({ type: 'error', id: 'a', message: 'empty reply', request: 'session.reply', code: 'invalid' });
    expect(tmux.sent).toEqual([]);
    c.close();
  });
  it('a slash command that opens a terminal panel, or ends the session, is refused before any key', async () => {
    store.upsert(mk('a', { state: 'idle' }));
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.reply', id: 'a', text: '/model' });
    expect(await c.next('error', 3000)).toMatchObject({ id: 'a', request: 'session.reply', code: 'not_offered', message: expect.stringMatching(/^\/model without arguments opens a panel/) });
    c.send({ type: 'session.reply', id: 'a', text: '/exit' });
    expect(await c.next('error', 3000)).toMatchObject({ code: 'not_offered', message: expect.stringMatching(/close it from Ledge/) });
    expect(tmux.sent).toEqual([]);
    c.close();
  });
  it('session.commands answers with the agent\'s commands in the session\'s folder, or why there are none', async () => {
    const asked: string[] = [];
    await srv.close();
    srv = await startServer({ store, tmux, port: 0, commands: { list: async (tool, cwd) => { asked.push(`${tool} ${cwd}`); return { commands: [{ name: 'compact', source: 'builtin' }] }; } } });
    const dir = mkdtempSync(join(tmpdir(), 'ledge-commands-'));
    store.upsert(mk('a', { state: 'idle', cwd: dir })); store.upsert(mk('b', { state: 'idle', cwd: join(dir, 'gone') }));
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.commands', requestId: 'r1', id: 'a' });
    expect(await c.next('session.commands.listing', 3000)).toEqual({ type: 'session.commands.listing', requestId: 'r1', id: 'a', tool: 'claude', commands: [{ name: 'compact', source: 'builtin' }] });
    expect(asked).toEqual([`claude ${dir}`]);
    c.send({ type: 'session.commands', requestId: 'r2', id: 'b' });
    expect(await c.next('session.commands.listing', 3000)).toMatchObject({ requestId: 'r2', commands: [], error: 'folder not found' });
    c.send({ type: 'session.commands', requestId: 'r3', id: 'nope' });
    expect(await c.next('session.commands.listing', 3000)).toMatchObject({ requestId: 'r3', commands: [], error: 'unknown session' });
    c.close();
  });
  it('deny with a note: Escape, the note once the input is back, Enter; the thread says denied', async () => {
    const pane = fx('claude2-permission-bash'); const rest = fx('claude2-rest-after-deny');
    tmux = fakeTmux({ 'ledge-a': [pane, rest, rest] }); await srv.close();
    const history = new History({ dir: tmpDir() }); srv = await startServer({ store, tmux, port: 0, history });
    store.upsert(mk('a', { state: 'waiting_permission', pending: { kind: 'permission', text: 'mkdir zz-ledge-probe', tool: 'Bash', source: 'hook' } }));
    store.apply('a', { name: 'PermissionRequest', at: T0, source: 'hook', tool: 'Bash', text: 'mkdir zz-ledge-probe' });
    const decided: SessionEvent[] = [];
    store.onEvent((_id, e) => { if (e.name === 'Decided') decided.push(e); });
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.decide', id: 'a', decision: 'deny', note: 'Use\npnpm' });
    // The note typed rides on the decision (issue #64's card shows it), as the agent got it: on one line.
    expect((await c.next('session.thread.item', 3000)).item).toMatchObject({ kind: 'permission', decision: 'deny', note: 'Use\npnpm' });
    // Typed after the refusal (Escape, then the input box): the agent's next prompt, which the thread will mark as the note.
    await until(() => decided.length > 0);
    expect(decided[0]).toMatchObject({ decision: 'deny', note: 'Use\npnpm', notePrompt: true });
    expect(tmux.sent).toEqual([['keys', 'ledge-a', 'Escape'], ['keys', 'ledge-a', 'C-u'], ['text', 'ledge-a', 'Use pnpm'], ['keys', 'ledge-a', 'Enter']]);
    c.close();
  });

  describe('session.message', () => {
    const line = 'Salut';
    linuxOnly('hidden-in-native')('task.cmd gives a task and the owner gets its pointer typed', async () => {
      tmux = fakeTmux({ 'ledge-b': [fx('codex-idle-after-turn')] }); await srv.close();
      srv = await startServer({ store, tmux, port: 0 });
      store.upsert(mk('a')); store.upsert(mk('b', { name: 'Pim', tool: 'codex', state: 'idle' }));
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      c.send({ type: 'task.cmd', rid: 't-r1', by: 'a', key: sessionKey('a'), op: 'give', to: 'Pim', title: 'Lance les tests' });
      const r = await c.next('task.result', 3000);
      expect(r.task).toMatchObject({ owner: 'b', state: 'open', title: 'Lance les tests' });
      await until(() => tmux.sent.some(x => x[0] === 'keys' && x[2] === 'Enter'), 3000);
      expect(tmux.sent[0]).toEqual(['text', 'ledge-b', expect.stringContaining(`<ledge-task id="${r.task!.id}" from="Otto">Tâche de Otto : « Lance les tests »`)]);
      c.send({ type: 'task.cmd', rid: 't-r2', by: 'b', op: 'list' });
      expect((await c.next('task.result', 3000)).tasks!.map(t => t.id)).toEqual([r.task!.id]);
      c.close();
    });
    it('an empty session name is refused as the routine refuses, field session; a bad preview too; an unknown type stays a generic error (issue #22)', async () => {
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      // The very message Desktop sent: « Une nouvelle session », its name left empty.
      c.send({ type: 'routine.cmd', rid: 'e1', op: 'add', spec: { name: 'veille', target: { name: '', cwd: '/w/assistant', tool: 'claude' }, schedule: { kind: 'recurring', times: ['08:00'], days: ['mon'] }, prompt: 'p', catchUp: 'once' } } as never);
      expect(await c.next('routine.result', 3000)).toEqual({ type: 'routine.result', rid: 'e1', code: 'invalid', reason: 'nom de session vide', field: 'session' });
      c.send({ type: 'routine.preview', rid: 'e2', schedule: { kind: 'recurring', times: ['08:00'], days: [] } } as never);
      expect(await c.next('routine.previewed', 3000)).toMatchObject({ rid: 'e2', nextRuns: [], field: 'schedule' });
      // A type this daemon does not know is still the generic error a front reads as « too old ».
      c.send({ type: 'routine.frobnicate', rid: 'e3' } as never);
      expect(await c.next('error', 3000)).toMatchObject({ message: 'invalid message', request: 'routine.frobnicate', code: 'invalid' });
      c.close();
    });
    it('routines: anyone reads them, a session adds in its own name only, its routine waits for the owner (routines spec)', async () => {
      store.upsert(mk('a'));
      const dir = tmpDir();
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      c.send({ type: 'routine.list', rid: 'l1' });
      expect(await c.next('routine.listed', 3000)).toMatchObject({ rid: 'l1', routines: [] });
      const spec = { name: 'briefing', target: { name: 'Otto', cwd: dir, tool: 'claude' as const }, schedule: { kind: 'recurring' as const, times: ['08:00'], days: ['mon' as const] }, prompt: 'Briefing.' };
      c.send({ type: 'routine.cmd', rid: 'a0', op: 'add', by: 'a', spec });
      expect(await c.next('routine.result', 3000)).toMatchObject({ rid: 'a0', code: 'forbidden' });
      c.send({ type: 'routine.cmd', rid: 'a1', op: 'add', by: 'a', key: sessionKey('a'), spec });
      const added = await c.next('routine.result', 3000);
      expect(added.routine).toMatchObject({ state: 'pending', createdBy: { kind: 'session', id: 'a', name: 'Otto' }, target: { cwd: dir } });
      c.send({ type: 'routine.cmd', rid: 'a2', op: 'approve', routine: added.routine!.id });
      expect((await c.next('routine.result', 3000)).routine).toMatchObject({ state: 'enabled', nextRuns: expect.any(Array) });
      expect((await c.next('routine.changed', 3000)).routine).toMatchObject({ id: added.routine!.id });
      // Adding or activating a routine starts nothing: a session is resumed or launched only when the routine fires.
      await new Promise(r => setTimeout(r, 200));
      expect(tmux.created).toEqual([]);
      c.send({ type: 'routine.preview', rid: 'p1', schedule: { kind: 'once', at: ['2099-01-01T08:00'] } });
      expect((await c.next('routine.previewed', 3000)).nextRuns).toHaveLength(1);
      c.close();
    });
    it('session.label gives a session a nickname: trimmed and cut at 40, empty removes it; its name and its routines stay (sidebar rename, v2)', async () => {
      store.upsert(mk('a')); store.upsert(mk('b', { name: 'Pim', title: 'Pim · relais' }));
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      c.send({ type: 'session.label', id: 'a', label: '  KB Projet 1  ' });
      expect((await c.next('session.updated')).session).toMatchObject({ id: 'a', name: 'Otto', label: 'KB Projet 1', title: 'Otto · harness-assistant' });
      // The same nickname again changes nothing; another session may carry it too (no clash: the names tell them apart).
      c.send({ type: 'session.label', id: 'b', label: 'KB Projet 1' });
      expect((await c.next('session.updated')).session).toMatchObject({ id: 'b', name: 'Pim', label: 'KB Projet 1' });
      c.send({ type: 'session.label', id: 'a', label: 'x'.repeat(60) });
      expect((await c.next('session.updated')).session.label).toBe('x'.repeat(40));
      c.send({ type: 'session.label', id: 'a', label: '   ' });
      const cleared = (await c.next('session.updated')).session;
      expect(cleared).toMatchObject({ id: 'a', name: 'Otto' });
      expect(cleared).not.toHaveProperty('label');
      c.send({ type: 'session.label', id: 'zz', label: 'Revue' });
      expect(await c.next('error')).toMatchObject({ id: 'zz', request: 'session.label' });
      c.close();
    });
    it('a task given between two sessions reaches the fronts with its transmission, and Ledge lists it (#92)', async () => {
      store.upsert(mk('a')); store.upsert(mk('b', { name: 'Pim', tool: 'codex', state: 'idle' }));
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      c.send({ type: 'task.cmd', rid: 't-r1', by: 'a', key: sessionKey('a'), op: 'give', to: 'Pim', title: 'Lance les tests' });
      const { task } = await c.next('task.updated', 3000);
      await c.next('task.result', 3000);
      expect(task).toMatchObject({ giver: 'a', owner: 'b' });
      expect(task.log.at(-1)).toMatchObject({ op: 'give', from: 'a', to: 'b', fromName: 'Otto', toName: 'Pim' });
      c.send({ type: 'task.cmd', rid: 't-r2', by: 'ledge', op: 'list' });
      expect((await c.next('task.result', 3000)).tasks!.map(t => t.id)).toEqual([task.id]);
      c.close();
    });
    it('the sender’s thread gets the card of the task it handed over (#92)', async () => {
      await srv.close();
      const history = new History({ dir: tmpDir() }); srv = await startServer({ store, tmux, port: 0, history });
      store.upsert(mk('a')); store.upsert(mk('b', { name: 'Pim', tool: 'codex', state: 'idle' }));
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      c.send({ type: 'task.cmd', rid: 'g1', by: 'a', key: sessionKey('a'), op: 'give', to: 'Pim', title: 'Lance les tests' });
      const given = (await c.next('task.result', 3000)).task!;
      expect(history.items('a')).toEqual([expect.objectContaining({ kind: 'notice', id: `task-${given.id}-0`, taskOp: 'give', outgoing: true, name: 'Pim', peer: 'b' })]);
      c.close();
    });
    it('the giver’s thread gets the card of the task it cancelled, as of the one it refused (#92)', async () => {
      await srv.close();
      const history = new History({ dir: tmpDir() }); srv = await startServer({ store, tmux, port: 0, history });
      store.upsert(mk('a')); store.upsert(mk('b', { name: 'Pim', tool: 'codex', state: 'idle' }));
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      c.send({ type: 'task.cmd', rid: 'g1', by: 'a', key: sessionKey('a'), op: 'give', to: 'Pim', title: 'A' });
      const a = (await c.next('task.result', 3000)).task!;
      c.send({ type: 'task.cmd', rid: 'g2', by: 'a', key: sessionKey('a'), op: 'give', to: 'Pim', title: 'B' });
      const b = (await c.next('task.result', 3000)).task!;
      c.send({ type: 'task.cmd', rid: 'r', by: 'a', key: sessionKey('a'), op: 'refuse', task: a.id, text: 'plus besoin' });
      await c.next('task.result', 3000);
      c.send({ type: 'task.cmd', rid: 'x', by: 'a', key: sessionKey('a'), op: 'cancel', task: b.id, text: 'plus besoin' });
      await c.next('task.result', 3000);
      const cancels = history.items('a').filter(i => i.kind === 'notice' && i.taskOp === 'cancel');
      expect(cancels.map(i => i.id)).toEqual([`task-${a.id}-1`, `task-${b.id}-1`]);
      c.close();
    });
    it('a task a session gave, cancelled by Ledge, reaches its giver’s thread (#92)', async () => {
      await srv.close();
      const history = new History({ dir: tmpDir() }); srv = await startServer({ store, tmux, port: 0, history });
      store.upsert(mk('a')); store.upsert(mk('b', { name: 'Pim', tool: 'codex', state: 'idle' }));
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      c.send({ type: 'task.cmd', rid: 'g1', by: 'a', key: sessionKey('a'), op: 'give', to: 'Pim', title: 'A' });
      const a = (await c.next('task.result', 3000)).task!;
      // Ledge cancels over a session's head only as the user's action (action.run), never as a client's task.cmd.
      const cancel = async (task: string) => {
        c.send({ type: 'action.run', rid: `x-${task}`, action: 'task.cancel', args: { task }, confirmed: true } as never);
        expect((await c.next('action.result', 3000)).reason).toBeUndefined();
        c.send({ type: 'task.cmd', rid: `s-${task}`, by: 'ledge', op: 'show', task });
        return (await c.next('task.result', 3000)).task!;
      };
      expect((await cancel(a.id)).log.at(-1)).toMatchObject({ by: 'Ledge', op: 'cancel', from: 'a', to: 'b' });
      expect(history.items('a').filter(i => i.kind === 'notice' && i.taskOp === 'cancel')).toEqual([expect.objectContaining({ id: `task-${a.id}-1`, outgoing: true, name: 'Pim', peer: 'b' })]);
      c.close();
    });
    it('message.read gives a long body whole to its receiver, and refuses anyone else', async () => {
      store.upsert(mk('a')); store.upsert(mk('b', { name: 'Pim', tool: 'codex', state: 'working' }));
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      const long = 'ligne\n'.repeat(30);
      c.send({ type: 'session.message', rid: 'r-long', from: 'a', to: 'Pim', text: long });
      expect(await c.next('message.ack', 3000)).toMatchObject({ outcome: 'queued' });
      const id = mailId('r-long');
      c.send({ type: 'message.read', id, by: 'b' });
      expect(await c.next('message.body', 3000)).toMatchObject({ id, from: 'Otto', to: 'Pim', text: long });
      c.send({ type: 'message.read', id, by: 'z' });
      expect(await c.next('message.body', 3000)).toMatchObject({ id, reason: expect.stringContaining("ne t'est pas adressé") });
      c.close();
    });
    linuxOnly('hidden-in-native')('to a free Codex is acked accepted and typed', async () => {
      tmux = fakeTmux({ 'ledge-b': [fx('codex-idle-after-turn')] }); await srv.close();
      srv = await startServer({ store, tmux, port: 0 });
      store.upsert(mk('a')); store.upsert(mk('b', { name: 'Pim', tool: 'codex', state: 'idle' }));
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      c.send({ type: 'session.message', rid: 'r1', from: 'a', to: 'Pim', text: line });
      expect(await c.next('message.ack', 3000)).toEqual({ type: 'message.ack', rid: 'r1', outcome: 'accepted' });
      await until(() => tmux.sent.some(x => x[0] === 'keys' && x[2] === 'Enter'), 3000);
      expect(tmux.sent[0]).toEqual(['text', 'ledge-b', expect.stringMatching(new RegExp(`^<ledge-message from="Otto" tool="claude" id="m[0-9a-f]{6}">\\(message de la session Otto, .*\\) ${line}</ledge-message>$`))]);
      expect(tmux.sent.at(-1)).toEqual(['keys', 'ledge-b', 'Enter']);
      c.close();
    });
    it('intercept to a Claude is native, nothing typed', async () => {
      store.upsert(mk('a')); store.upsert(mk('b', { name: 'Pim', state: 'idle' }));
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      c.send({ type: 'session.message', rid: 'r1', from: 'a', to: 'Pim', text: line, intercept: true });
      expect(await c.next('message.ack', 3000)).toEqual({ type: 'message.ack', rid: 'r1', outcome: 'native' });
      expect(tmux.sent).toEqual([]);
      c.close();
    });
    linuxOnly('hidden-in-native')("the card in the sender's thread goes sending → delivered", async () => {
      tmux = fakeTmux({ 'ledge-b': [fx('codex-idle-after-turn')] }); await srv.close();
      const history = new History({ dir: tmpDir() }); srv = await startServer({ store, tmux, port: 0, history });
      store.upsert(mk('a')); store.upsert(mk('b', { name: 'Pim', tool: 'codex', state: 'idle' }));
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      c.send({ type: 'session.message', rid: 'r1', from: 'a', to: 'Pim', text: line });
      expect((await c.next('session.thread.item', 3000)).item).toMatchObject({ kind: 'sent', id: 'r1', to: 'Pim', peer: 'b', status: 'sending' });
      expect((await c.next('session.thread.item', 3000)).item).toMatchObject({ kind: 'sent', id: 'r1', status: 'delivered' });
      c.close();
    });
    // Issue #85: a loaded Codex reads the Enter inside the paste burst of the typed text, so the message stays in its draft.
    // Measured on codex-cli 0.173 in tmux: with the text and Enter 300 ms apart, an idle Codex pinned to a CPU shared with
    // three busy loops kept a `<ledge-message>` line in its draft 5 times out of 5, a short `<ledge-routine>` line 0 out of 5.
    it('a message Codex leaves in its draft after Enter is not reported delivered (#85)', async () => {
      const idle = fx('codex-idle-after-turn');
      // Whatever was typed is still on the input line after Enter: Codex took the Enter as a newline in the draft.
      tmux = fakeTmux({}); await srv.close();
      const draft = () => { const t = tmux.sent.find(x => x[0] === 'text')?.[2]; return t ? idle.replace('› Ask Codex to do anything', `› ${t}`) : idle; };
      tmux.capture = async () => draft(); tmux.hasSession = async () => true;
      const history = new History({ dir: tmpDir() }); srv = await startServer({ store, tmux, port: 0, history, verify: { attempts: 2, intervalMs: 20 } });
      store.upsert(mk('a')); store.upsert(mk('b', { name: 'Pim', tool: 'codex', state: 'idle' }));
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      c.send({ type: 'session.message', rid: 'r1', from: 'a', to: 'Pim', text: line });
      expect((await c.next('session.thread.item', 3000)).item).toMatchObject({ kind: 'sent', id: 'r1', status: 'sending' });
      // The draft still holds the message after every Enter: the sender's card fails, it never says it reached Pim.
      expect((await c.next('session.thread.item', 6000)).item).toMatchObject({ kind: 'sent', id: 'r1', status: 'failed' });
      // Enter, pressed again twice, and nothing cleared: the input line may hold the user's own draft too (review of 1614f3c1).
      const keys = tmux.sent.filter(x => x[0] === 'keys').map(x => x[2]);
      expect(keys).toEqual(['Enter', 'Enter', 'Enter']);
      c.close();
    }, 10_000);
    linuxOnly('linux-flow')('a reading of the pane that fails never confirms a message to Codex (#85, review of 1614f3c1)', async () => {
      tmux = fakeTmux({}); await srv.close();
      // Every capture after the text was typed fails: nothing says the message left the input line.
      tmux.capture = async () => (tmux.sent.some(x => x[0] === 'text') ? null : fx('codex-idle-after-turn')); tmux.hasSession = async () => true;
      const history = new History({ dir: tmpDir() }); srv = await startServer({ store, tmux, port: 0, history, verify: { attempts: 2, intervalMs: 20 } });
      store.upsert(mk('a')); store.upsert(mk('b', { name: 'Pim', tool: 'codex', state: 'idle' }));
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      c.send({ type: 'session.message', rid: 'r1', from: 'a', to: 'Pim', text: line });
      expect((await c.next('session.thread.item', 3000)).item).toMatchObject({ kind: 'sent', id: 'r1', status: 'sending' });
      expect((await c.next('session.thread.item', 8000)).item).toMatchObject({ kind: 'sent', id: 'r1', status: 'failed' });
      // Unseen, it is not pressed again: an Enter is sent only on a draft seen to hold the message.
      expect(tmux.sent.filter(x => x[0] === 'keys').map(x => x[2])).toEqual(['Enter']);
      c.close();
    }, 12_000);
    it('a message Codex took at the second Enter is delivered (#85)', async () => {
      const idle = fx('codex-idle-after-turn');
      tmux = fakeTmux({}); await srv.close();
      // The first Enter became a newline in the draft; the next one sends it.
      const enters = () => tmux.sent.filter(x => x[0] === 'keys' && x[2] === 'Enter').length;
      const draft = () => { const t = tmux.sent.find(x => x[0] === 'text')?.[2]; return t && enters() < 2 ? idle.replace('› Ask Codex to do anything', `› ${t}`) : idle; };
      tmux.capture = async () => draft(); tmux.hasSession = async () => true;
      const history = new History({ dir: tmpDir() }); srv = await startServer({ store, tmux, port: 0, history, verify: { attempts: 2, intervalMs: 20 } });
      store.upsert(mk('a')); store.upsert(mk('b', { name: 'Pim', tool: 'codex', state: 'idle' }));
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      c.send({ type: 'session.message', rid: 'r1', from: 'a', to: 'Pim', text: line });
      expect((await c.next('session.thread.item', 3000)).item).toMatchObject({ kind: 'sent', id: 'r1', status: 'sending' });
      expect((await c.next('session.thread.item', 6000)).item).toMatchObject({ kind: 'sent', id: 'r1', status: 'delivered' });
      expect(tmux.sent.filter(x => x[0] === 'keys').map(x => x[2])).toEqual(['Enter', 'Enter']);
      c.close();
    }, 10_000);
    // Review of bdaa0262: a running turn or a dialog is no proof the message left the input line.
    it('a message left in the draft of a Codex already running a turn is not reported delivered (#85, review of bdaa0262)', async () => {
      const working = fx('codex-working');
      tmux = fakeTmux({}); await srv.close();
      const draft = () => { const t = tmux.sent.find(x => x[0] === 'text')?.[2]; return t ? working.replace('› Ask Codex to do anything', `› ${t}`) : working; };
      tmux.capture = async () => draft(); tmux.hasSession = async () => true;
      const history = new History({ dir: tmpDir() }); srv = await startServer({ store, tmux, port: 0, history, verify: { attempts: 2, intervalMs: 20 } });
      store.upsert(mk('a')); store.upsert(mk('b', { name: 'Pim', tool: 'codex', state: 'idle' }));
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      c.send({ type: 'session.message', rid: 'r1', from: 'a', to: 'Pim', text: line });
      expect((await c.next('session.thread.item', 3000)).item).toMatchObject({ kind: 'sent', id: 'r1', status: 'sending' });
      expect((await c.next('session.thread.item', 6000)).item).toMatchObject({ kind: 'sent', id: 'r1', status: 'failed' });
      expect(tmux.sent.filter(x => x[0] === 'keys').map(x => x[2])).toEqual(['Enter', 'Enter', 'Enter']);
      c.close();
    }, 10_000);
    linuxOnly('linux-flow')('a dialog that comes up over the draft never confirms a message to Codex (#85, review of bdaa0262)', async () => {
      tmux = fakeTmux({}); await srv.close();
      tmux.capture = async () => (tmux.sent.some(x => x[0] === 'text') ? fx('codex-permission-exec') : fx('codex-idle-after-turn')); tmux.hasSession = async () => true;
      const history = new History({ dir: tmpDir() }); srv = await startServer({ store, tmux, port: 0, history, verify: { attempts: 2, intervalMs: 20 } });
      store.upsert(mk('a')); store.upsert(mk('b', { name: 'Pim', tool: 'codex', state: 'idle' }));
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      c.send({ type: 'session.message', rid: 'r1', from: 'a', to: 'Pim', text: line });
      expect((await c.next('session.thread.item', 3000)).item).toMatchObject({ kind: 'sent', id: 'r1', status: 'sending' });
      expect((await c.next('session.thread.item', 8000)).item).toMatchObject({ kind: 'sent', id: 'r1', status: 'failed' });
      // Nothing seen to hold the message: no Enter pressed on the dialog.
      expect(tmux.sent.filter(x => x[0] === 'keys').map(x => x[2])).toEqual(['Enter']);
      c.close();
    }, 12_000);
    /** A Codex whose input line keeps the first text Ledge typed until `sent` (the user pressed Enter, or cleared it). */
    function stuckDraft() {
      const idle = fx('codex-idle-after-turn');
      const st = { sent: false };
      tmux.capture = async () => { const t = tmux.sent.find(x => x[0] === 'text')?.[2]; return t && !st.sent ? idle.replace('› Ask Codex to do anything', `› ${t}`) : idle; };
      tmux.hasSession = async () => true;
      return st;
    }
    const texts = () => tmux.sent.filter(x => x[0] === 'text').map(x => x[2] as string);
    // Option B of #85 (the owner's choice, 2026-12-04): Ledge types only into an empty input box, else the message fails at
    // once; nothing is remembered between sends, so a restart changes nothing and no message waits.
    it('after a batch left in the draft, the next message is not typed: it fails at once, it never waits (#85, option B)', async () => {
      tmux = fakeTmux({}); await srv.close();
      stuckDraft();
      const history = new History({ dir: tmpDir() }); srv = await startServer({ store, tmux, port: 0, history, verify: { attempts: 2, intervalMs: 20 } });
      store.upsert(mk('a')); store.upsert(mk('b', { name: 'Pim', tool: 'codex', state: 'working' }));
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      for (let i = 1; i <= 7; i++) { c.send({ type: 'session.message', rid: `r${i}`, from: 'a', to: 'Pim', text: `message ${i}` }); await c.next('message.ack', 3000); }
      store.upsert(mk('b', { name: 'Pim', tool: 'codex', state: 'idle' }));
      // The batch of six fails, its text left on the input line; the seventh fails too, at the next free moment, untyped.
      await until(() => history.items('a').filter(i => i.kind === 'sent' && i.status === 'failed').length === 7, 8000);
      expect(texts()).toHaveLength(1);
      expect(texts()[0]).not.toContain('message 7');
      c.close();
    }, 15_000);
    /** A Codex at rest whose input box shows `line` (plain text: a draft, in normal intensity), from the start. */
    function boxWith(line: string) {
      tmux.capture = async () => fx('codex-idle-after-turn').replace('› Ask Codex to do anything', `› ${line}`);
      tmux.hasSession = async () => true;
    }
    it('a daemon that restarts with a text it left in the draft types nothing more there: the next message fails (#85, option B)', async () => {
      tmux = fakeTmux({}); await srv.close();
      // A fresh server, nothing in memory: only the pane shows the leftover.
      boxWith('<ledge-message from="Otto" tool="claude" id="m1a2b3c">(message de la session Otto, pas de l\'utilisateur) Salut</ledge-message>');
      const history = new History({ dir: tmpDir() }); srv = await startServer({ store, tmux, port: 0, history, verify: { attempts: 2, intervalMs: 20 } });
      store.upsert(mk('a')); store.upsert(mk('b', { name: 'Pim', tool: 'codex', state: 'idle' }));
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      c.send({ type: 'session.message', rid: 'r1', from: 'a', to: 'Pim', text: line });
      expect((await c.next('session.thread.item', 3000)).item).toMatchObject({ kind: 'sent', id: 'r1', status: 'sending' });
      expect((await c.next('session.thread.item', 3000)).item).toMatchObject({ kind: 'sent', id: 'r1', status: 'failed' });
      expect(tmux.sent).toEqual([]);
      c.close();
    }, 10_000);
    it('a draft of the user in the input box: the message fails and the draft is left as it is (#85, option B)', async () => {
      tmux = fakeTmux({}); await srv.close();
      boxWith('my own half-written question');
      const history = new History({ dir: tmpDir() }); srv = await startServer({ store, tmux, port: 0, history, verify: { attempts: 2, intervalMs: 20 } });
      store.upsert(mk('a')); store.upsert(mk('b', { name: 'Pim', tool: 'codex', state: 'idle' }));
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      c.send({ type: 'session.message', rid: 'r1', from: 'a', to: 'Pim', text: line });
      expect((await c.next('session.thread.item', 3000)).item).toMatchObject({ kind: 'sent', id: 'r1', status: 'sending' });
      expect((await c.next('session.thread.item', 3000)).item).toMatchObject({ kind: 'sent', id: 'r1', status: 'failed' });
      // No text, no key: not a character added to the draft, none erased.
      expect(tmux.sent).toEqual([]);
      c.close();
    }, 10_000);
    it('a draft of the user drawn in RGB colour: the message fails and nothing is typed (#85, review of 0823aee5)', async () => {
      tmux = fakeTmux({}); await srv.close();
      const idle = fx('codex-idle-after-turn');
      tmux.capture = async () => idle; tmux.hasSession = async () => true;
      // The colour's `38;2;…` is no dim: the box holds a draft, whatever its colour.
      tmux.captureStyled = async () => idle.replace('› Ask Codex to do anything', '\x1b[1m›\x1b[0m \x1b[38;2;255;255;255mmon brouillon\x1b[0m');
      const history = new History({ dir: tmpDir() }); srv = await startServer({ store, tmux, port: 0, history, verify: { attempts: 2, intervalMs: 20 } });
      store.upsert(mk('a')); store.upsert(mk('b', { name: 'Pim', tool: 'codex', state: 'idle' }));
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      c.send({ type: 'session.message', rid: 'r1', from: 'a', to: 'Pim', text: line });
      expect((await c.next('session.thread.item', 3000)).item).toMatchObject({ kind: 'sent', id: 'r1', status: 'sending' });
      expect((await c.next('session.thread.item', 3000)).item).toMatchObject({ kind: 'sent', id: 'r1', status: 'failed' });
      expect(tmux.sent).toEqual([]);
      c.close();
    }, 10_000);
    linuxOnly('linux-flow')('an empty input box, its placeholder showing: the message is typed and delivered (#85, option B)', async () => {
      tmux = fakeTmux({}); await srv.close();
      const idle = fx('codex-idle-after-turn');
      tmux.capture = async () => idle; tmux.hasSession = async () => true;
      const history = new History({ dir: tmpDir() }); srv = await startServer({ store, tmux, port: 0, history, verify: { attempts: 2, intervalMs: 20 } });
      store.upsert(mk('a')); store.upsert(mk('b', { name: 'Pim', tool: 'codex', state: 'idle' }));
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      c.send({ type: 'session.message', rid: 'r1', from: 'a', to: 'Pim', text: line });
      expect((await c.next('session.thread.item', 3000)).item).toMatchObject({ kind: 'sent', id: 'r1', status: 'sending' });
      expect((await c.next('session.thread.item', 3000)).item).toMatchObject({ kind: 'sent', id: 'r1', status: 'delivered' });
      expect(texts()).toHaveLength(1);
      c.close();
    }, 10_000);
  });

  describe('deny with a note whose input box does not come back', () => {
    async function denyWithNote(panes: string[]) {
      tmux = fakeTmux({ 'ledge-a': panes }); await srv.close();
      const history = new History({ dir: tmpDir() });
      srv = await startServer({ store, tmux, port: 0, history, untilMs: 300, verify: { attempts: 2, intervalMs: 20 }, confirmMs: 400 });
      store.upsert(mk('a', { state: 'waiting_permission', pending: { kind: 'permission', text: 'mkdir zz-ledge-probe', tool: 'Bash', source: 'hook' } }));
      store.apply('a', { name: 'PermissionRequest', at: T0, source: 'hook', tool: 'Bash', text: 'mkdir zz-ledge-probe' });
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      c.send({ type: 'session.decide', id: 'a', decision: 'deny', note: 'Use pnpm' });
      return { c, history };
    }
    it('Esc taken, the note not typed: the thread says denied and the refusal has its own code', async () => {
      const { c, history } = await denyWithNote([fx('claude2-permission-bash'), '● Bash(mkdir zz-ledge-probe)\n  ⎿  Interrupted by user']);
      expect(await c.next('error', 3000)).toEqual({ type: 'error', id: 'a', message: 'denied, but the note could not be typed', request: 'session.decide', code: 'note_not_typed' });
      expect(tmux.sent).toEqual([['keys', 'ledge-a', 'Escape']]);
      expect(history.items('a').at(-1)).toMatchObject({ kind: 'permission', decision: 'deny' });
      // The note never reached the agent: the refusal claims none.
      expect(history.items('a').at(-1)).not.toHaveProperty('note');
      expect(store.get('a')).toMatchObject({ state: 'working' });
      expect(store.get('a')?.pending).toBeUndefined();
      c.close();
    });
    it('Esc taken while a newer request came: the code still says the note was not typed, the newer request is left alone', async () => {
      const after = '● Bash(mkdir zz-ledge-probe)\n  ⎿  Interrupted by user';
      tmux = fakeTmux({ 'ledge-a': [fx('claude2-permission-bash'), after] });
      const realCapture = tmux.capture; let captures = 0;
      // While the plan waits for the input box, the agent asks something else.
      tmux.capture = async (n, l) => {
        if (++captures === 3) store.apply('a', { name: 'PermissionRequest', at: '2026-10-09T18:00:09.000Z', source: 'hook', tool: 'Bash', text: 'rm -rf dist' });
        return realCapture(n, l);
      };
      await srv.close();
      const history = new History({ dir: tmpDir() });
      srv = await startServer({ store, tmux, port: 0, history, untilMs: 300, verify: { attempts: 2, intervalMs: 20 } });
      store.upsert(mk('a', { state: 'waiting_permission', pending: { kind: 'permission', text: 'mkdir zz-ledge-probe', tool: 'Bash', source: 'hook' } }));
      store.apply('a', { name: 'PermissionRequest', at: T0, source: 'hook', tool: 'Bash', text: 'mkdir zz-ledge-probe' });
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      c.send({ type: 'session.decide', id: 'a', decision: 'deny', note: 'Use pnpm' });
      expect(await c.next('error', 3000)).toEqual({ type: 'error', id: 'a', message: 'denied, but the note could not be typed', request: 'session.decide', code: 'note_not_typed' });
      expect(tmux.sent).toEqual([['keys', 'ledge-a', 'Escape']]);
      expect(store.get('a')).toMatchObject({ state: 'waiting_permission', pending: { text: 'rm -rf dist' } });
      expect(history.items('a').filter(i => i.kind === 'permission').map(i => i.kind === 'permission' && i.decision)).toEqual([undefined, undefined]);
      c.close();
    });
    it('Esc not taken (the dialog stays): nothing was denied, the usual failure', async () => {
      const { c } = await denyWithNote([fx('claude2-permission-bash')]);
      expect(await c.next('error', 3000)).toEqual({ type: 'error', id: 'a', message: 'the terminal did not take it', request: 'session.decide', code: 'not_taken' });
      expect(tmux.sent).toEqual([['keys', 'ledge-a', 'Escape']]);
      expect(store.get('a')).toMatchObject({ state: 'error', pending: { text: 'mkdir zz-ledge-probe' } });
      c.close();
    });
  });

  describe('fail closed when no prompt is on screen', () => {
    const NO_PROMPT = 'no prompt visible in the terminal, open the tab';
    async function expectRefused(pane: string | null, msg: object, pending: Session['pending']) {
      tmux = fakeTmux({ 'ledge-a': [pane ?? ''] }); if (pane === null) tmux.capture = async () => null;
      await srv.close(); srv = await startServer({ store, tmux, port: 0 });
      const before = mk('a', { state: pending?.kind === 'question' ? 'waiting_input' : 'waiting_permission', pending });
      store.upsert(before);
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      c.send(msg as never);
      expect(await c.next('error', 3000)).toEqual({ type: 'error', id: 'a', message: NO_PROMPT, request: (msg as { type: string }).type, code: 'no_prompt' });
      expect(tmux.sent).toEqual([]);
      expect(store.get('a')).toEqual(before);
      await expect(c.next('session.updated', 200)).rejects.toThrow(/timeout/);
      c.close();
    }
    const perm = { kind: 'permission' as const, text: 'npm test', source: 'hook' as const };
    const question = { kind: 'question' as const, text: 'Which?', source: 'hook' as const };
    it('decide on a stale pending (agent already working) injects nothing', () =>
      expectRefused('● Bash(npm test)\n  Running…', { type: 'session.decide', id: 'a', decision: 'accept' }, perm));
    it('decide when the capture fails injects nothing', () =>
      expectRefused(null, { type: 'session.decide', id: 'a', decision: 'deny' }, perm));
    it('reply to a question whose dialog is not on screen injects nothing', () =>
      expectRefused('> ', { type: 'session.reply', id: 'a', text: '2' }, question));
  });

  describe('a plan step that waits for its screen (Cursor Agent deny)', () => {
    const fx = (n: string) => readFileSync(new URL(`./fixtures/panes/${n}.txt`, import.meta.url), 'utf8');
    const pending = { kind: 'permission' as const, text: 'echo ledge-perm-probe', source: 'pane' as const };
    async function deny(panes: string[]) {
      tmux = fakeTmux({ 'ledge-a': panes }); await srv.close();
      srv = await startServer({ store, tmux, port: 0, untilMs: 300, verify: { attempts: 2, intervalMs: 20 } });
      store.upsert(mk('a', { tool: 'cursor', state: 'waiting_permission', pending }));
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      c.send({ type: 'session.decide', id: 'a', decision: 'deny' });
      return c;
    }
    it('sends Enter only once the skip field is on screen, then the prompt is gone', async () => {
      const c = await deny([fx('cursor-permission'), fx('cursor-permission'), fx('cursor-skip-field'), fx('cursor-working')]);
      await vi.waitFor(() => expect(store.get('a')?.state).toBe('working'), { timeout: 2000 });
      expect(tmux.sent).toEqual([['text', 'ledge-a', 'n'], ['keys', 'ledge-a', 'Enter']]);
      c.close();
    });
    it('never sends Enter when the skip field does not come: the decision fails', async () => {
      const c = await deny([fx('cursor-permission')]);
      expect(await c.next('error', 3000)).toEqual({ type: 'error', id: 'a', message: 'the terminal did not take it', request: 'session.decide', code: 'not_taken' });
      expect(tmux.sent).toEqual([['text', 'ledge-a', 'n']]);
      expect(store.get('a')?.state).toBe('error');
      c.close();
    });
  });

  it('Cursor Agent: answering question 1 of 2 ticks the option on screen, and question 2 coming up is success', async () => {
    // Trimmed at the end, as tmux.capture returns it.
    const fx = (n: string) => readFileSync(new URL(`./fixtures/panes/${n}.txt`, import.meta.url), 'utf8').replace(/\s+$/, '');
    const q1 = fx('cursor-question-two'); const ticked = q1.replace('› [ ] c', '› [x] c');
    tmux = fakeTmux({ 'ledge-a': [q1, q1, ticked, fx('cursor-question-second')] }); await srv.close();
    srv = await startServer({ store, tmux, port: 0, untilMs: 300, verify: { attempts: 2, intervalMs: 20 } });
    store.upsert(mk('a', { tool: 'cursor', state: 'waiting_input', pending: { kind: 'question', text: 'Which letter should be added to notes.txt?', options: ['c', 'd'], source: 'pane' } }));
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.reply', id: 'a', text: '1' });
    await vi.waitFor(() => expect(store.get('a')?.state).toBe('working'), { timeout: 2000 });
    expect(tmux.sent).toEqual([['text', 'ledge-a', ' '], ['keys', 'ledge-a', 'Enter']]);
    c.close();
  });

  it('Claude Code: a free-text answer goes through the "Type something." row, typed once that row has the cursor', async () => {
    const fx = (n: string) => readFileSync(new URL(`./fixtures/panes/${n}.txt`, import.meta.url), 'utf8').replace(/\s+$/, '');
    tmux = fakeTmux({ 'ledge-a': [fx('claude2-question'), fx('claude2-question'), fx('claude2-question-other-focused'), '● Thinking…'] }); await srv.close();
    srv = await startServer({ store, tmux, port: 0, untilMs: 300, verify: { attempts: 2, intervalMs: 20 } });
    store.upsert(mk('a', { tool: 'claude', state: 'waiting_input', pending: { kind: 'question', text: 'Which color do you prefer?', options: ['Red', 'Blue'], source: 'hook' } }));
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.reply', id: 'a', text: 'Vert pomme' });
    await vi.waitFor(() => expect(store.get('a')?.state).toBe('working'), { timeout: 2000 });
    expect(tmux.sent).toEqual([['text', 'ledge-a', '3'], ['keys', 'ledge-a', 'C-u'], ['text', 'ledge-a', 'Vert pomme'], ['keys', 'ledge-a', 'Enter']]);
    c.close();
  });

  describe('Claude Code: an AskUserQuestion with two questions, answered from Ledge', () => {
    const fx = (n: string) => readFileSync(new URL(`./fixtures/panes/${n}.txt`, import.meta.url), 'utf8').replace(/\s+$/, '');
    async function answer(panes: string[], pending: { kind: 'question'; text: string; source: 'hook' | 'pane' }) {
      tmux = fakeTmux({ 'ledge-a': panes }); await srv.close();
      srv = await startServer({ store, tmux, port: 0, verify: { attempts: 2, intervalMs: 20 } });
      store.upsert(mk('a', { tool: 'claude', state: 'waiting_input', pending }));
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      c.send({ type: 'session.reply', id: 'a', text: '1' });
      return c;
    }
    it('the first question of a launched session takes its answer: blank rows and the titled input rule under the dialog (#31)', async () => {
      const c = await answer([fx('claude2-question-fullscreen-gap'), fx('claude2-idle')], { kind: 'question', text: 'Quel est l objectif ?', source: 'pane' });
      await vi.waitFor(() => expect(store.get('a')?.state).toBe('working'), { timeout: 2000 });
      expect(tmux.sent).toEqual([['text', 'ledge-a', '1']]);
      c.close();
    });
    it('question 2 coming up after question 1 is success, not a refused answer', async () => {
      const c = await answer([fx('claude2-question-multi-first'), fx('claude2-question-multi-second')], { kind: 'question', text: 'Color?', source: 'hook' });
      await vi.waitFor(() => expect(store.get('a')?.state).toBe('working'), { timeout: 2000 });
      expect(store.get('a')?.pending).toBeUndefined();
      expect(tmux.sent).toEqual([['text', 'ledge-a', '1']]);
      c.close();
    });
    it('the review screen takes its answer: Submit answers', async () => {
      const c = await answer([fx('claude2-question-multi-review'), fx('claude2-idle')], { kind: 'question', text: 'Ready to submit your answers?', source: 'pane' });
      await vi.waitFor(() => expect(store.get('a')?.state).toBe('working'), { timeout: 2000 });
      expect(tmux.sent).toEqual([['text', 'ledge-a', '1']]);
      c.close();
    });
  });

  describe('Claude Code 2.1.353: a form of questions answered from Ledge (session.answer)', () => {
    const fx = (n: string) => readFileSync(new URL(`./fixtures/panes/claude2-353-${n}.txt`, import.meta.url), 'utf8').replace(/\s+$/, '');
    const idle = readFileSync(new URL('./fixtures/panes/claude2-idle.txt', import.meta.url), 'utf8');
    const questions = [
      { id: '1', question: 'Quelle taille ?', options: [{ label: 'S' }, { label: 'M' }, { label: 'L' }] },
      { id: '2', question: 'Quels extras ?', multi: true, options: [{ label: 'Sucre' }, { label: 'Lait' }] }
    ];
    const pending = { kind: 'question' as const, text: 'Quelle taille ?', source: 'hook' as const, requestId: 'toolu_9', questions };
    async function open(panes: string[]) {
      tmux = fakeTmux({ 'ledge-a': panes }); await srv.close();
      srv = await startServer({ store, tmux, port: 0, untilMs: 300, verify: { attempts: 2, intervalMs: 20 } });
      store.upsert(mk('a', { tool: 'claude', state: 'waiting_input', pending }));
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      return c;
    }
    it('types each answer once its question is on screen, then sends the review', async () => {
      const c = await open([fx('questions-first'), fx('questions-second'), fx('multiselect-submit-focused'), fx('questions-review'), idle]);
      c.send({ type: 'session.answer', id: 'a', requestId: 'toolu_9', answers: [{ id: '1', selected: ['M'] }, { id: '2', selected: ['Sucre'] }] });
      await vi.waitFor(() => expect(store.get('a')?.state).toBe('working'), { timeout: 3000 });
      expect(tmux.sent).toEqual([['text', 'ledge-a', '2'], ['text', 'ledge-a', '1'], ['keys', 'ledge-a', 'Down', 'Down', 'Down'], ['keys', 'ledge-a', 'Enter'], ['text', 'ledge-a', '1']]);
      c.close();
    });
    it('refuses answers meant for another request, typing nothing', async () => {
      const c = await open([fx('questions-first')]);
      c.send({ type: 'session.answer', id: 'a', requestId: 'toolu_other', answers: [{ id: '1', selected: ['M'] }, { id: '2', selected: ['Sucre'] }] });
      expect(await c.next('error')).toMatchObject({ code: 'stale' });
      expect(tmux.sent).toEqual([]);
      c.close();
    });
    it('stops before the next question when the terminal did not move on to it', async () => {
      const c = await open([fx('questions-first')]);
      c.send({ type: 'session.answer', id: 'a', requestId: 'toolu_9', answers: [{ id: '1', selected: ['M'] }, { id: '2', selected: ['Sucre'] }] });
      expect(await c.next('error', 3000)).toMatchObject({ code: 'not_taken' });
      expect(tmux.sent).toEqual([['text', 'ledge-a', '2']]);
      c.close();
    });
  });

  describe('Codex: its asynchronous questions are answered with one message (request_user_input_async)', () => {
    const idle = readFileSync(new URL('./fixtures/panes/codex179-idle.txt', import.meta.url), 'utf8');
    const questions = [
      { id: '1', question: 'Choose a color', options: [{ label: 'Blue' }, { label: 'Green' }] },
      { id: '2', question: 'Choose a size', options: [{ label: 'Small' }, { label: 'Large' }] }
    ];
    const pending = { kind: 'question' as const, text: 'Choose a color', tool: 'request_user_input_async', source: 'hook' as const, requestId: 'call_9', questions };
    async function open() {
      tmux = fakeTmux({ 'ledge-a': [idle] }); await srv.close();
      srv = await startServer({ store, tmux, port: 0, untilMs: 300, verify: { attempts: 2, intervalMs: 20 } });
      store.upsert(mk('a', { tool: 'codex', state: 'waiting_input', pending }));
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      return c;
    }
    linuxOnly('linux-flow')('types the answers as one message into the empty input box: no dialog is looked for', async () => {
      const c = await open();
      c.send({ type: 'session.answer', id: 'a', requestId: 'call_9', answers: [{ id: '1', selected: ['Blue'] }, { id: '2', selected: [], text: 'XL' }] });
      await vi.waitFor(() => expect(store.get('a')?.pending).toBeUndefined(), { timeout: 3000 });
      expect(tmux.sent).toEqual([['text', 'ledge-a', 'Choose a color → Blue · Choose a size → XL'], ['keys', 'ledge-a', 'Enter']]);
      expect(store.get('a')?.lastAnswer).toMatchObject({ decision: 'accept', by: { kind: 'pc' } });
      c.close();
    });
    it('declined, the card goes and nothing is typed', async () => {
      const c = await open();
      c.send({ type: 'session.answer', id: 'a', requestId: 'call_9', answers: [], cancel: true });
      await vi.waitFor(() => expect(store.get('a')?.pending).toBeUndefined(), { timeout: 3000 });
      expect(tmux.sent).toEqual([]);
      c.close();
    });
    linuxOnly('linux-flow')('a reply of one\'s own answers them as a message too', async () => {
      const c = await open();
      c.send({ type: 'session.reply', id: 'a', text: 'Green, and small' });
      await vi.waitFor(() => expect(store.get('a')?.pending).toBeUndefined(), { timeout: 3000 });
      expect(tmux.sent).toEqual([['text', 'ledge-a', 'Green, and small'], ['keys', 'ledge-a', 'Enter']]);
      c.close();
    });
  });

  describe('Claude Code 2.1.353: an MCP server\'s form waits in the terminal (docs/mockups/ledge-claude-mcp-forms.html)', () => {
    const pane = readFileSync(new URL('./fixtures/panes/claude2-353-mcp-form.txt', import.meta.url), 'utf8');
    const pending = { kind: 'question' as const, text: 'Sign in so I can read the internal documentation.', tool: 'docs', source: 'hook' as const,
      mcp: { server: 'docs', mode: 'form' as const, fields: [{ name: 'token', title: 'Access token', required: true as const }] } };
    it('a reply or a decision from Ledge is refused: typed blind, it would fill the form', async () => {
      tmux = fakeTmux({ 'ledge-a': [pane] }); await srv.close();
      srv = await startServer({ store, tmux, port: 0, verify: { attempts: 2, intervalMs: 20 } });
      store.upsert(mk('a', { tool: 'claude', state: 'waiting_input', pending }));
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      c.send({ type: 'session.reply', id: 'a', text: 'abc123' });
      expect(await c.next('error')).toMatchObject({ code: 'not_offered' });
      c.send({ type: 'session.decide', id: 'a', decision: 'accept' });
      expect(await c.next('error')).toMatchObject({ code: 'not_offered' });
      expect(tmux.sent).toEqual([]);
      expect(store.get('a')?.pending?.mcp?.server).toBe('docs');
      c.close();
    });
  });

  describe('Claude Code: a reply confirmed by its PostToolUse or its tool_result, not by the screen (#35)', () => {
    // The dialog stays drawn as it was: read alone, the screen would call every answer not taken.
    const question = { kind: 'question' as const, text: 'Which?', options: ['Red', 'Blue'], source: 'hook' as const };
    const call = (id: string) => JSON.stringify({ type: 'assistant', uuid: 'u1', timestamp: T0, message: { role: 'assistant', content: [{ type: 'tool_use', id, name: 'AskUserQuestion', input: {} }] } });
    const result = (id: string) => JSON.stringify({ type: 'user', uuid: 'u2', timestamp: T0, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'Your questions have been answered' }] } });
    async function reply(pending: Session['pending'], extra: Partial<Session> = {}) {
      tmux = fakeTmux({ 'ledge-a': [QUESTION] }); await srv.close();
      srv = await startServer({ store, tmux, port: 0, verify: { attempts: 2, intervalMs: 20 }, confirmMs: 400 });
      store.upsert(mk('a', { state: 'waiting_input', pending, ...extra }));
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      c.send({ type: 'session.reply', id: 'a', text: '1' });
      await vi.waitFor(() => expect(tmux.sent).toEqual([['text', 'ledge-a', '1']]), { timeout: 2000 });
      return c;
    }
    /** Past the confirmation window: a reply not confirmed by then is an error. */
    const settle = () => new Promise(r => setTimeout(r, 600));
    it('a question is answered once its PostToolUse comes, whatever the screen shows', async () => {
      const c = await reply(question);
      c.send({ type: 'session.event', id: 'a', event: { name: 'PostToolUse', at: T0, source: 'hook', tool: 'AskUserQuestion' } });
      await vi.waitFor(() => expect(store.get('a')?.state).toBe('working'), { timeout: 2000 });
      await settle();
      expect(store.get('a')).toMatchObject({ state: 'working' });
      expect(store.get('a')?.lastError).toBeUndefined();
      c.close();
    });
    it('or once its tool_result is in the transcript', async () => {
      const transcriptPath = join(mkdtempSync(join(tmpdir(), 'ledge-tr-')), 't.jsonl');
      writeFileSync(transcriptPath, call('toolu_1') + '\n');
      const c = await reply(question, { transcriptPath });
      writeFileSync(transcriptPath, [call('toolu_1'), result('toolu_1')].join('\n') + '\n');
      await vi.waitFor(() => expect(store.get('a')?.state).toBe('working'), { timeout: 2000 });
      await settle();
      expect(store.get('a')?.state).toBe('working');
      expect(store.get('a')?.pending).toBeUndefined();
      c.close();
    });
    it('a permission decided from Ledge lands in the thread once its PostToolUse comes', async () => {
      const history = new History({ dir: tmpDir() });
      tmux = fakeTmux({ 'ledge-a': [bashPrompt('mkdir x')] }); await srv.close();
      srv = await startServer({ store, tmux, port: 0, history, verify: { attempts: 2, intervalMs: 20 }, confirmMs: 400 });
      store.upsert(mk('a', { state: 'working' }));
      store.apply('a', { name: 'PermissionRequest', at: T0, source: 'hook', tool: 'Bash', text: 'mkdir x' });
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      c.send({ type: 'session.decide', id: 'a', decision: 'accept' });
      await vi.waitFor(() => expect(tmux.sent.length).toBeGreaterThan(0), { timeout: 2000 });
      c.send({ type: 'session.event', id: 'a', event: { name: 'PostToolUse', at: T0, source: 'hook', tool: 'Bash' } });
      await vi.waitFor(() => expect(history.items('a').find(i => i.kind === 'permission')).toMatchObject({ decision: 'accept' }), { timeout: 2000 });
      await settle();
      expect(store.get('a')?.state).toBe('working');
      c.close();
    });
    it('another tool\'s PostToolUse confirms nothing: not taken, as before', async () => {
      const c = await reply(question);
      c.send({ type: 'session.event', id: 'a', event: { name: 'PostToolUse', at: T0, source: 'hook', tool: 'Read', helperId: 'h1' } });
      await vi.waitFor(() => expect(store.get('a')?.state).toBe('error'), { timeout: 2000 });
      expect(store.get('a')?.lastError).toBe('the terminal did not take it');
      c.close();
    });
    it('a pane request keeps the screen\'s answer: no hook can name it', async () => {
      const c = await reply({ ...question, source: 'pane' });
      await vi.waitFor(() => expect(store.get('a')?.state).toBe('error'), { timeout: 2000 });
      c.close();
    });
  });

  it('a reply with no pending (your turn) is typed without a prompt check', async () => {
    tmux = fakeTmux({ 'ledge-a': ['> '] }); await srv.close(); srv = await startServer({ store, tmux, port: 0 });
    store.upsert(mk('a', { state: 'idle' }));
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.reply', id: 'a', text: 'run the tests' });
    await c.next('session.updated', 3000);
    expect(tmux.sent).toEqual([['text', 'ledge-a', 'run the tests'], ['keys', 'ledge-a', 'Enter']]);
    c.close();
  });

  it('a reply still in the input box after Enter is one the terminal did not take (#76): an error, never working', async () => {
    const box = (draft: string) => ['● done', '─'.repeat(80), `❯ ${draft}`, '─'.repeat(80), '  ⏵⏵ auto mode on'].join('\n');
    tmux = fakeTmux({ 'ledge-a': [box('[Pasted text #2 +1 lines]')] }); await srv.close(); srv = await startServer({ store, tmux, port: 0, untilMs: 300 });
    store.upsert(mk('a', { state: 'idle' }));
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.reply', id: 'a', text: 'run the tests' });
    expect(await c.next('error', 3000)).toMatchObject({ id: 'a', message: 'the terminal did not take it', code: 'not_taken' });
    expect(store.get('a')?.state).toBe('error');
    c.close();
  });

  it.each(['permission', 'diff', 'plan'] as const)('refuses a reply to a %s prompt, nothing injected', async kind => {
    const before = mk('a', { state: 'waiting_permission', pending: { kind, text: 'x', source: 'hook' } });
    store.upsert(before);
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.reply', id: 'a', text: 'yes please' });
    const err = await c.next('error');
    expect(err.id).toBe('a'); expect(err.message).toMatch(/accept or deny/);
    expect(tmux.sent).toEqual([]);
    expect(store.get('a')).toEqual(before);
    c.close();
  });

  it.each(['   ', '\n\n', ' \r\n \n\t'])('refuses a reply that is empty once flattened (%j)', async text => {
    store.upsert(mk('a', { state: 'waiting_input', pending: { kind: 'question', text: 'Which?', source: 'hook' } }));
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.reply', id: 'a', text });
    expect((await c.next('error')).message).toBe('empty reply');
    expect(tmux.sent).toEqual([]);
    c.close();
  });

  it('reply with no pending types the text literally then Enter', async () => {
    store.upsert(mk('a', { state: 'idle' }));
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.reply', id: 'a', text: '-n ; backfill' });
    await c.next('session.updated', 3000);
    expect(tmux.sent[0]).toEqual(['text', 'ledge-a', '-n ; backfill']);
    expect(tmux.sent[1]).toEqual(['keys', 'ledge-a', 'Enter']);
    c.close();
  });

  it.each(['shadow table', '12', '0', '2 please'])('refuses a free-text reply (%j) to a question of a tool that cannot take one, nothing injected (fail closed)', async text => {
    const before = mk('a', { tool: 'codex', state: 'waiting_input', pending: { kind: 'question', text: 'Which?', options: ['Red', 'Blue'], source: 'pane' } });
    store.upsert(before);
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.reply', id: 'a', text });
    expect(await c.next('error')).toEqual({ type: 'error', id: 'a', message: 'free-text answers are not supported yet, answer in the terminal', request: 'session.reply', code: 'free_text' });
    expect(tmux.sent).toEqual([]);
    expect(store.get('a')).toEqual(before);
    await expect(c.next('session.updated', 200)).rejects.toThrow(/timeout/);
    c.close();
  });

  it('a digit past the known options is still a selection (hook options omit the dialog extras)', async () => {
    tmux = fakeTmux({ 'ledge-a': [QUESTION, QUESTION, 'Running…'] }); await srv.close();
    srv = await startServer({ store, tmux, port: 0 });
    store.upsert(mk('a', { state: 'waiting_input', pending: { kind: 'question', text: 'Which?', options: ['Red', 'Blue'], source: 'hook' } }));
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.reply', id: 'a', text: '3' });
    await c.next('session.updated', 3000);
    expect(tmux.sent).toEqual([['text', 'ledge-a', '3']]);
    c.close();
  });

  it('reply with an option number to a question sends the digit alone (2.x selects on the digit)', async () => {
    tmux = fakeTmux({ 'ledge-a': [QUESTION, QUESTION, 'Running…'] }); await srv.close();
    srv = await startServer({ store, tmux, port: 0 });
    store.upsert(mk('a', { state: 'waiting_input', pending: { kind: 'question', text: 'Which?', options: ['Red', 'Blue'], source: 'pane' } }));
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.reply', id: 'a', text: '2' });
    expect((await c.next('session.updated', 3000)).session.state).toBe('working');
    expect(tmux.sent).toEqual([['text', 'ledge-a', '2']]);
    c.close();
  });

  describe('terminal preview delivery', () => {
    /** A raw socket that records every message type (and id) in arrival order. */
    async function recorder() {
      const ws = new WebSocket(`ws://127.0.0.1:${srv.port}`, { headers: authHeaders() });
      const got: Array<{ type: string; id?: string; lines?: string[] }> = [];
      ws.on('message', d => got.push(JSON.parse(String(d))));
      await new Promise(res => ws.once('open', res));
      const until = async (n: number) => { for (let i = 0; i < 100 && got.length < n; i++) await new Promise(r => setTimeout(r, 10)); };
      return { ws, got, until };
    }
    it('broadcasts a preview to connected clients', async () => {
      store.upsert(mk('a'));
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      srv.preview('a', ['● hi']);
      expect(await c.next('session.preview')).toEqual({ type: 'session.preview', id: 'a', lines: ['● hi'] });
      c.close();
    });
    it('a client that connects later gets the last preview right after the snapshot', async () => {
      store.upsert(mk('a')); store.upsert(mk('b', { name: 'Pim' }));
      srv.preview('a', ['old']); srv.preview('a', ['● latest']);
      const r = await recorder(); await r.until(7);
      // The island's notices come last, always (#40, D11): the daemon's own, operator or not.
      expect(r.got.map(m => m.type)).toEqual(['snapshot', 'machines', 'projects', 'island', 'session.preview', 'context.prefs', 'operator.state']);
      expect(r.got[4]).toEqual({ type: 'session.preview', id: 'a', lines: ['● latest'] });
      r.ws.terminate();
    });
    it('a snapshot.request gets the previews again after the snapshot', async () => {
      store.upsert(mk('a')); srv.preview('a', ['● hi']);
      const r = await recorder(); await r.until(3);
      r.ws.send(JSON.stringify({ type: 'snapshot.request' })); await r.until(14);
      expect(r.got.map(m => m.type)).toEqual(['snapshot', 'machines', 'projects', 'island', 'session.preview', 'context.prefs', 'operator.state', 'snapshot', 'machines', 'projects', 'island', 'session.preview', 'context.prefs', 'operator.state']);
      r.ws.terminate();
    });
    it('a removed session drops its preview; a preview for an unknown session is ignored', async () => {
      store.upsert(mk('a')); srv.preview('a', ['● hi']); srv.preview('ghost', ['boo']);
      store.remove('a');
      const r = await recorder(); await r.until(1); await new Promise(res => setTimeout(res, 50));
      expect(r.got.map(m => m.type)).toEqual(['snapshot', 'machines', 'projects', 'island', 'context.prefs', 'operator.state']);
      store.upsert(mk('a'));
      r.ws.send(JSON.stringify({ type: 'snapshot.request' })); await r.until(8); await new Promise(res => setTimeout(res, 50));
      expect(r.got.filter(m => m.type === 'session.preview')).toEqual([]);
      r.ws.terminate();
    });
  });

  describe('dismiss', () => {
    it('removes an exited session: session.removed is broadcast and the journal forgets it', async () => {
      store.upsert(mk('a', { state: 'exited', exitCode: 0, exitedAt: T0 })); srv.preview('a', ['● bye']);
      const c = await connect({ port: srv.port }); await c.next('snapshot'); await c.next('session.preview');
      const other = await connect({ port: srv.port }); await other.next('snapshot');
      c.send({ type: 'session.dismiss', id: 'a' });
      expect(await c.next('session.removed')).toEqual({ type: 'session.removed', id: 'a' });
      expect(await other.next('session.removed')).toEqual({ type: 'session.removed', id: 'a' });
      expect(store.get('a')).toBeUndefined();
      await store.save();
      const journal = JSON.parse(readFileSync(join(process.env.LEDGE_HOME!, 'sessions.json'), 'utf8'));
      expect(journal.sessions.map((s: Session) => s.id)).not.toContain('a');
      // Its preview is gone: a new client gets none.
      c.send({ type: 'snapshot.request' }); await c.next('snapshot');
      await expect(c.next('session.preview', 150)).rejects.toThrow(/timeout/);
      c.close(); other.close();
    });
    it('removes a read-only (hook_only) session even while it runs', async () => {
      store.upsert(mk('h', { source: 'hook_only', tmuxSession: null, state: 'working' }));
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      c.send({ type: 'session.dismiss', id: 'h' });
      expect((await c.next('session.removed')).id).toBe('h');
      // A later hook brings it back through the hook-before-register path.
      c.send({ type: 'session.event', id: 'h', event: { name: 'Stop', at: T0, source: 'hook' } });
      expect((await c.next('session.updated')).session.id).toBe('h');
      c.close();
    });
    it('refuses a live launcher session and an unknown id with an error for that id', async () => {
      store.upsert(mk('a'));
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      c.send({ type: 'session.dismiss', id: 'a' });
      expect(await c.next('error')).toEqual({ type: 'error', id: 'a', message: 'the session is still running, kill it first', request: 'session.dismiss', code: 'busy' });
      expect(store.get('a')).toBeDefined();
      c.send({ type: 'session.dismiss', id: 'nope' });
      expect(await c.next('error')).toEqual({ type: 'error', id: 'nope', message: 'unknown session', request: 'session.dismiss', code: 'unknown_session' });
      await expect(c.next('session.removed', 100)).rejects.toThrow(/timeout/);
      c.close();
    });
  });

  describe('archive, restore and delete', () => {
    const withHistory = async (panes: Record<string, string[]>) => {
      tmux = fakeTmux(panes); await srv.close();
      const history = new History({ dir: tmpDir() }); srv = await startServer({ store, tmux, port: 0, history });
      return history;
    };
    const archived = async (c: Awaited<ReturnType<typeof connect>>) => {
      for (;;) { const m = await c.next('session.updated'); if (m.session.archivedAt) return m.session; }
    };
    it('archives a live launcher session: tmux killed, exited, archivedAt set, thread kept', async () => {
      const history = await withHistory({ 'ledge-ab12': [''] });
      store.upsert(mk('ab12')); history.record('ab12', { name: 'UserPromptSubmit', at: T0, source: 'hook', text: 'hello' });
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      c.send({ type: 'session.archive', id: 'ab12' });
      expect(await archived(c)).toMatchObject({ state: 'exited', archivedAt: expect.any(String) });
      expect(tmux.sent).toContainEqual(['kill', 'ledge-ab12']);
      expect(history.items('ab12')).not.toEqual([]);
      c.close();
    });
    it('archives a live session whose tmux is already gone', async () => {
      store.upsert(mk('a'));
      tmux.killSession = async () => { throw new Error('no such session'); };
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      c.send({ type: 'session.archive', id: 'a' });
      expect(await archived(c)).toMatchObject({ state: 'exited' });
      c.close();
    });
    it('archives a running hook_only session without stopping it', async () => {
      store.upsert(mk('h', { source: 'hook_only', tmuxSession: null }));
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      c.send({ type: 'session.archive', id: 'h' });
      expect(await archived(c)).toMatchObject({ state: 'working' });
      expect(tmux.sent.filter(m => m[0] === 'kill')).toEqual([]);
      c.close();
    });
    it('restore clears archivedAt and keeps the session exited', async () => {
      store.upsert(mk('a', { state: 'exited', exitCode: 0, exitedAt: T0, archivedAt: T0 }));
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      c.send({ type: 'session.restore', id: 'a' });
      const m = await c.next('session.updated');
      expect(m.session.archivedAt).toBeUndefined(); expect(m.session.state).toBe('exited');
      // The retirement clock restarts from the restore, so the poller does not archive it again at once.
      expect(m.session.restoredAt).toEqual(expect.any(String));
      c.close();
    });
    it('a late SessionEnd for an archived exited session leaves it archived', async () => {
      store.upsert(mk('a', { state: 'exited', exitCode: 0, exitedAt: T0, archivedAt: T0 }));
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      c.send({ type: 'session.event', id: 'a', event: { name: 'SessionEnd', at: T0, source: 'hook', exitCode: 0 } });
      c.send({ type: 'session.event', id: 'a', event: { name: 'Stop', at: T0, source: 'hook' } });
      c.send({ type: 'snapshot.request' }); await c.next('snapshot');
      expect(store.get('a')!.archivedAt).toBe(T0);
      c.close();
    });
    it('a late SessionEnd for an archived running hook_only session leaves it archived, and exited', async () => {
      store.upsert(mk('h', { source: 'hook_only', tmuxSession: null, archivedAt: T0 }));
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      c.send({ type: 'session.event', id: 'h', event: { name: 'SessionEnd', at: T0, source: 'hook', exitCode: 0 } });
      c.send({ type: 'snapshot.request' }); await c.next('snapshot');
      expect(store.get('h')).toMatchObject({ state: 'exited', archivedAt: T0 });
      c.close();
    });
    it('a running hook_only archived session comes back on its next hook', async () => {
      store.upsert(mk('h', { source: 'hook_only', tmuxSession: null, archivedAt: T0 }));
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      c.send({ type: 'session.event', id: 'h', event: { name: 'UserPromptSubmit', at: T0, source: 'hook', text: 'encore' } });
      await until(() => store.get('h')?.archivedAt === undefined);
      c.close();
    });
    it('a deleted session takes its own place in a project with it (#127)', async () => {
      const placed = { projects: [{ id: 'p', name: 'P', color: 'blue', description: '', repos: [{ machine: 'local', path: '/w/p' }] }], rules: [], sessions: [{ machine: 'local', session: 'a', project: 'p' }, { machine: 'local', session: 'b', project: 'p' }] };
      writeProjects(placed as Projects);
      await srv.close(); srv = await startServer({ store, tmux, port: 0 });
      store.upsert(mk('a', { state: 'exited', exitCode: 0, exitedAt: T0, tmuxSession: null }));
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      c.send({ type: 'session.delete', id: 'a' });
      for (;;) { const m = await c.next('projects'); if (m.projects.sessions?.length === 1) break; }
      expect(JSON.parse(readFileSync(paths().projects, 'utf8')).sessions).toEqual([{ machine: 'local', session: 'b', project: 'p' }]);
      c.close();
    });
    it('a late hook for a deleted session does not bring it back', async () => {
      store.upsert(mk('a', { state: 'exited', exitCode: 0, exitedAt: T0, tmuxSession: null }));
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      c.send({ type: 'session.delete', id: 'a' }); await c.next('session.removed');
      c.send({ type: 'session.event', id: 'a', event: { name: 'SessionEnd', at: T0, source: 'hook', exitCode: 0 } });
      c.send({ type: 'session.event', id: 'a', event: { name: 'Stop', at: T0, source: 'hook' } });
      c.send({ type: 'snapshot.request' }); await c.next('snapshot');
      expect(store.get('a')).toBeUndefined();
      c.close();
    });
    it('never creates a session from a SessionEnd for an unknown id', async () => {
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      c.send({ type: 'session.event', id: 'z', cwd: '/w/x', event: { name: 'SessionEnd', at: T0, source: 'hook', exitCode: 0 } });
      c.send({ type: 'snapshot.request' }); await c.next('snapshot');
      expect(store.get('z')).toBeUndefined();
      c.close();
    });
    it('delete kills a live launcher session, then removes it and its thread', async () => {
      const history = await withHistory({ 'ledge-a': [''] });
      store.upsert(mk('a')); history.record('a', { name: 'UserPromptSubmit', at: T0, source: 'hook', text: 'hello' });
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      c.send({ type: 'session.delete', id: 'a' });
      expect(await c.next('session.removed')).toEqual({ type: 'session.removed', id: 'a' });
      expect(tmux.sent).toContainEqual(['kill', 'ledge-a']);
      expect(history.items('a')).toEqual([]);
      c.close();
    });
    it('refuses an unknown id for each of archive, restore and delete', async () => {
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      for (const type of ['session.archive', 'session.restore', 'session.delete'] as const) {
        c.send({ type, id: 'nope' });
        expect(await c.next('error')).toEqual({ type: 'error', id: 'nope', message: 'unknown session', request: type, code: 'unknown_session' });
      }
      c.close();
    });
  });

  describe('resume', () => {
    const cwd = () => tmpdir();
    const ended = (id: string, extra: Partial<Session> = {}) => mk(id, { cwd: cwd(), project: 'p', state: 'exited', exitCode: 0, exitedAt: T0, archivedAt: T0, tmuxSession: null, topic: 'Fix the bug', topicSource: 'pane', ...extra });
    const resume = async (id: string) => { const c = await connect({ port: srv.port }); await c.next('snapshot'); c.send({ type: 'session.resume', id }); return c; };
    it('resumes an archived Claude session under the same id and name', async () => {
      store.upsert(ended('ab12', { agentSessionId: 'u-1', source: 'hook_only' }));
      const c = await resume('ab12');
      await until(() => !!store.get('ab12')?.tmuxSession);
      const m = { session: store.get('ab12')! };
      expect(tmux.created).toHaveLength(1);
      expect(tmux.created[0]!.name).toBe('ledge-ab12');
      expect(tmux.created[0]!.command.slice(-2)).toEqual(['--resume', 'u-1']);
      expect(tmux.created[0]!.command).not.toContain('--session-id');
      expect(m.session).toMatchObject({ id: 'ab12', name: 'Otto', state: 'starting', source: 'launcher', topic: 'Fix the bug' });
      expect(m.session.archivedAt).toBeUndefined(); expect(m.session.exitedAt).toBeUndefined(); expect(m.session.exitCode).toBeUndefined();
      c.close();
    });
    it('a resumed session keeps its nickname (sidebar rename, v2)', async () => {
      store.upsert(ended('lb1', { agentSessionId: 'u-7', label: 'KB Projet 1' }));
      const c = await resume('lb1'); await until(() => !!store.get('lb1')?.tmuxSession);
      expect(store.get('lb1')).toMatchObject({ name: 'Otto', label: 'KB Projet 1' });
      c.close();
    });
    it('resumes Codex with resume <id> and Cursor with --resume <id>', async () => {
      store.upsert(ended('c1', { tool: 'codex', agentSessionId: 'cx-1' })); store.upsert(ended('c2', { tool: 'cursor', name: 'Mia', agentSessionId: 'cu-1' }));
      const c = await resume('c1'); await until(() => tmux.created.length === 1); c.send({ type: 'session.resume', id: 'c2' }); await until(() => tmux.created.length === 2);
      expect(tmux.created[0]!.command.slice(-2)).toEqual(['resume', 'cx-1']);
      expect(tmux.created[1]!.command.slice(-2)).toEqual(['--resume', 'cu-1']);
      c.close();
    });
    it('a resumed session keeps the model and effort it was launched with (#58)', async () => {
      store.upsert(ended('m1', { tool: 'codex', agentSessionId: 'cx-1', model: 'gpt-6-luna', effort: 'high' }));
      const c = await resume('m1'); await until(() => !!store.get('m1')?.tmuxSession);
      expect(tmux.created[0]!.command.slice(-6)).toEqual(['resume', 'cx-1', '-m', 'gpt-6-luna', '-c', 'model_reasoning_effort="high"']);
      expect(store.get('m1')).toMatchObject({ model: 'gpt-6-luna', effort: 'high' });
      c.close();
    });
    it('falls back to the transcript name for Claude', async () => {
      store.upsert(ended('t1', { transcriptPath: '/h/.claude/projects/x/u-9.jsonl' }));
      const c = await resume('t1'); await until(() => tmux.created.length === 1);
      expect(tmux.created[0]!.command.slice(-2)).toEqual(['--resume', 'u-9']);
      c.close();
    });
    it('refuses a live session and one without a conversation id', async () => {
      store.upsert(mk('live', { cwd: cwd(), agentSessionId: 'u-1' })); store.upsert(ended('none')); store.upsert(ended('cx', { tool: 'codex', transcriptPath: '/h/u-9.jsonl' }));
      const c = await resume('live');
      expect(await c.next('error')).toEqual({ type: 'error', id: 'live', message: 'the session is still running', request: 'session.resume', code: 'busy' });
      c.send({ type: 'session.resume', id: 'none' });
      expect(await c.next('error')).toEqual({ type: 'error', id: 'none', message: 'no conversation to resume', request: 'session.resume', code: 'no_conversation' });
      c.send({ type: 'session.resume', id: 'cx' });
      expect(await c.next('error')).toMatchObject({ id: 'cx', message: 'no conversation to resume' });
      c.send({ type: 'session.resume', id: 'nope' });
      expect(await c.next('error')).toMatchObject({ id: 'nope', message: 'unknown session' });
      expect(tmux.created).toEqual([]);
      c.close();
    });
    it('a second resume right after the first is refused', async () => {
      store.upsert(ended('ab12', { agentSessionId: 'u-1' }));
      const c = await resume('ab12'); c.send({ type: 'session.resume', id: 'ab12' });
      expect(await c.next('error')).toMatchObject({ id: 'ab12', message: 'the session is still running' });
      await until(() => tmux.created.length === 1);
      expect(tmux.created).toHaveLength(1);
      c.close();
    });
    /** Holds the spawn inside tmux.newSession until `release` is called. */
    const holdSpawn = () => {
      const orig = tmux.newSession.bind(tmux); let entered = false; let release!: () => void;
      const gate = new Promise<void>(r => { release = r; });
      tmux.newSession = async o => { entered = true; await gate; return orig(o); };
      return { entered: () => entered, release: () => release() };
    };
    it('a delete during the spawn wins: no session, the new tmux killed', async () => {
      store.upsert(ended('ab12', { agentSessionId: 'u-1' }));
      const hold = holdSpawn();
      const c = await resume('ab12'); await until(hold.entered);
      c.send({ type: 'session.delete', id: 'ab12' }); await c.next('session.removed');
      hold.release();
      await until(() => tmux.sent.some(m => m[0] === 'kill' && m[1] === 'ledge-ab12'));
      expect(store.get('ab12')).toBeUndefined();
      c.send({ type: 'snapshot.request' }); const snap = await c.next('snapshot');
      expect(snap.sessions.map(x => x.id)).not.toContain('ab12');
      c.close();
    });
    it('an archive during the spawn wins: it stays archived and exited, the new tmux killed', async () => {
      store.upsert(ended('ab12', { agentSessionId: 'u-1' }));
      const hold = holdSpawn();
      const c = await resume('ab12'); await until(hold.entered);
      c.send({ type: 'session.archive', id: 'ab12' });
      await until(() => !!store.get('ab12')?.archivedAt);
      hold.release();
      await until(() => tmux.sent.some(m => m[0] === 'kill' && m[1] === 'ledge-ab12'));
      c.send({ type: 'snapshot.request' }); await c.next('snapshot');
      expect(store.get('ab12')).toMatchObject({ state: 'exited', archivedAt: expect.any(String) });
      c.close();
    });
    it('a failed spawn does not bring back a session deleted meanwhile', async () => {
      store.upsert(ended('ab12', { agentSessionId: 'u-1' }));
      let entered = false; let fail!: () => void;
      tmux.newSession = async () => { entered = true; await new Promise<void>((_, rej) => { fail = () => rej(new Error('tmux is gone')); }); };
      const c = await resume('ab12'); await until(() => entered);
      c.send({ type: 'session.delete', id: 'ab12' }); await c.next('session.removed');
      fail();
      expect(await c.next('error')).toMatchObject({ id: 'ab12', message: 'tmux is gone', request: 'session.resume' });
      expect(store.get('ab12')).toBeUndefined();
      c.close();
    });
    it('puts the session back and refuses with the reason when the launch fails', async () => {
      const before = ended('ab12', { agentSessionId: 'u-1' }); store.upsert(before);
      tmux.newSession = async () => { throw new Error('tmux is gone'); };
      const c = await resume('ab12');
      expect(await c.next('error')).toMatchObject({ id: 'ab12', message: 'tmux is gone', request: 'session.resume' });
      expect(store.get('ab12')).toEqual(before);
      c.close();
    });
  });

  describe('session.model: a live session changes model (#58, lot 2)', () => {
    const live = (id: string, extra: Partial<Session> = {}) => mk(id, { cwd: tmpdir(), project: 'p', agentSessionId: 'u-1', state: 'idle', model: 'opus', effort: 'high', ...extra });
    const ask = async (msg: { id: string; model: string | null; effort: string | null }) => {
      const c = await connect({ port: srv.port }); await c.next('snapshot'); c.send({ type: 'session.model', ...msg }); return c;
    };
    it('a free session is stopped and resumed on the same conversation with the new model and effort', async () => {
      store.upsert(live('ab12'));
      const c = await ask({ id: 'ab12', model: 'sonnet', effort: 'max' });
      await until(() => tmux.created.length === 1);
      expect(tmux.sent).toContainEqual(['kill', 'ledge-ab12']);
      expect(tmux.created[0]!.command.slice(-6)).toEqual(['--resume', 'u-1', '--model', 'sonnet', '--effort', 'max']);
      await until(() => store.get('ab12')?.model === 'sonnet');
      expect(store.get('ab12')).toMatchObject({ id: 'ab12', name: 'Otto', state: 'starting', model: 'sonnet', effort: 'max' });
      expect(store.get('ab12')?.modelNext).toBeUndefined();
      c.close();
    });
    it('null goes back to the agent\'s default: no --model, no --effort', async () => {
      store.upsert(live('cx', { tool: 'codex', agentSessionId: 'cx-1', model: 'gpt-6-astra', effort: 'ultra' }));
      const c = await ask({ id: 'cx', model: null, effort: null });
      await until(() => tmux.created.length === 1);
      expect(tmux.created[0]!.command.slice(-2)).toEqual(['resume', 'cx-1']);
      await until(() => store.get('cx')?.state === 'starting');
      expect(store.get('cx')?.model).toBeUndefined(); expect(store.get('cx')?.effort).toBeUndefined();
      c.close();
    });
    it('while the agent works the change waits, then applies at its next free moment', async () => {
      store.upsert(live('ab12', { state: 'working' }));
      const c = await ask({ id: 'ab12', model: 'fable', effort: null });
      await until(() => !!store.get('ab12')?.modelNext);
      expect(store.get('ab12')?.modelNext).toEqual({ model: 'fable' });
      expect(tmux.created).toEqual([]); expect(tmux.sent).not.toContainEqual(['kill', 'ledge-ab12']);
      store.apply('ab12', { name: 'Stop', at: T0, source: 'hook' });
      await until(() => tmux.created.length === 1);
      expect(tmux.created[0]!.command.slice(-4)).toEqual(['--resume', 'u-1', '--model', 'fable']);
      await until(() => store.get('ab12')?.model === 'fable');
      expect(store.get('ab12')?.modelNext).toBeUndefined();
      c.close();
    });
    it('asking for the model it runs drops a waiting change and restarts nothing', async () => {
      store.upsert(live('ab12', { state: 'working', modelNext: { model: 'haiku' } }));
      const c = await ask({ id: 'ab12', model: 'opus', effort: 'high' });
      await until(() => !store.get('ab12')?.modelNext);
      store.apply('ab12', { name: 'Stop', at: T0, source: 'hook' });
      await c.next('session.updated');
      expect(tmux.created).toEqual([]);
      c.close();
    });
    it('the replaced agent\'s late end hooks do not end the one resumed in its place', async () => {
      store.upsert(live('ab12'));
      const c = await ask({ id: 'ab12', model: 'sonnet', effort: null });
      await until(() => store.get('ab12')?.model === 'sonnet');
      c.send({ type: 'session.event', id: 'ab12', event: { name: 'SessionEnd', at: T0, source: 'hook', exitCode: null } });
      c.send({ type: 'session.unregister', id: 'ab12', exitCode: 0 });
      c.send({ type: 'session.event', id: 'ab12', event: { name: 'Stop', at: T0, source: 'hook' } });
      await until(() => store.get('ab12')?.state === 'idle');
      expect(store.get('ab12')?.state).toBe('idle');
      c.close();
    });
    it('refuses a read-only, an ended, an unknown session, one without a conversation, and an effort apart for Cursor', async () => {
      store.upsert(live('ro', { source: 'hook_only' })); store.upsert(live('end', { state: 'exited', tmuxSession: null }));
      store.upsert(live('nokey', { agentSessionId: undefined })); store.upsert(live('cu', { tool: 'cursor', model: 'auto', effort: undefined }));
      const c = await ask({ id: 'ro', model: 'opus', effort: null });
      expect(await c.next('error')).toMatchObject({ id: 'ro', request: 'session.model' });
      c.send({ type: 'session.model', id: 'end', model: 'opus', effort: null });
      expect(await c.next('error')).toMatchObject({ id: 'end', message: 'the session has ended' });
      c.send({ type: 'session.model', id: 'nope', model: 'opus', effort: null });
      expect(await c.next('error')).toMatchObject({ id: 'nope', message: 'unknown session' });
      c.send({ type: 'session.model', id: 'nokey', model: 'opus', effort: null });
      expect(await c.next('error')).toMatchObject({ id: 'nokey', message: 'no conversation to resume' });
      c.send({ type: 'session.model', id: 'cu', model: 'gpt-5.3-codex', effort: 'high' });
      expect(await c.next('error')).toMatchObject({ id: 'cu', message: 'cursor takes its effort in the model id' });
      expect(tmux.created).toEqual([]);
      c.close();
    });
    it('refuses a hook_only session with code not_launched', async () => {
      store.upsert(live('ro', { source: 'hook_only' }));
      const c = await ask({ id: 'ro', model: 'sonnet', effort: null });
      expect(await c.next('error')).toMatchObject({ type: 'error', id: 'ro', request: 'session.model', code: 'not_launched' });
      c.close();
    });
    it('refuses an exited session with code ended', async () => {
      store.upsert(live('end', { state: 'exited', tmuxSession: null }));
      const c = await ask({ id: 'end', model: 'sonnet', effort: null });
      expect(await c.next('error')).toMatchObject({ type: 'error', id: 'end', request: 'session.model', code: 'ended' });
      c.close();
    });
    it('refuses a session without conversation with code no_conversation', async () => {
      store.upsert(live('nokey', { agentSessionId: undefined }));
      const c = await ask({ id: 'nokey', model: 'sonnet', effort: null });
      expect(await c.next('error')).toMatchObject({ type: 'error', id: 'nokey', request: 'session.model', code: 'no_conversation' });
      c.close();
    });
    it('refuses an effort for cursor with code effort_in_model', async () => {
      store.upsert(live('cu', { tool: 'cursor', model: 'auto', effort: undefined }));
      const c = await ask({ id: 'cu', model: 'gpt-5.3-codex', effort: 'high' });
      expect(await c.next('error')).toMatchObject({ type: 'error', id: 'cu', request: 'session.model', code: 'effort_in_model' });
      expect(tmux.created).toEqual([]);
      c.close();
    });
    it('answers accepted now when the session is idle', async () => {
      store.upsert(live('ab12'));
      const c = await ask({ id: 'ab12', model: 'sonnet', effort: null });
      expect(await c.next('session.model.accepted')).toEqual({ type: 'session.model.accepted', id: 'ab12', when: 'now' });
      await until(() => tmux.created.length === 1);
      expect(tmux.created[0]!.command.slice(-4)).toEqual(['--resume', 'u-1', '--model', 'sonnet']);
      c.close();
    });
    it('answers accepted turn while the agent works', async () => {
      store.upsert(live('ab12', { state: 'working' }));
      const c = await ask({ id: 'ab12', model: 'sonnet', effort: null });
      expect(await c.next('session.model.accepted')).toEqual({ type: 'session.model.accepted', id: 'ab12', when: 'turn' });
      expect(store.get('ab12')?.modelNext).toEqual({ model: 'sonnet' });
      expect(tmux.created).toEqual([]);
      store.apply('ab12', { name: 'Stop', at: T0, source: 'hook' });
      await until(() => tmux.created.length === 1);
      c.close();
    });
    it('answers accepted none for a no-op and clears modelNext', async () => {
      store.upsert(live('ab12', { state: 'working', modelNext: { model: 'haiku' } }));
      const c = await ask({ id: 'ab12', model: 'opus', effort: 'high' });
      expect(await c.next('session.model.accepted')).toEqual({ type: 'session.model.accepted', id: 'ab12', when: 'none' });
      expect(store.get('ab12')?.modelNext).toBeUndefined();
      expect(tmux.created).toEqual([]);
      c.close();
    });
    it('a second change asked while the first is applied is kept, then applied after it', async () => {
      store.upsert(live('ab12'));
      let release!: () => void; const gate = new Promise<void>(r => { release = r; });
      let killing = false; const kill = tmux.killSession.bind(tmux);
      tmux.killSession = async n => { killing = true; await gate; return kill(n); };
      const c = await ask({ id: 'ab12', model: 'sonnet', effort: null });
      expect(await c.next('session.model.accepted')).toMatchObject({ when: 'now' });
      await until(() => killing);
      c.send({ type: 'session.model', id: 'ab12', model: 'haiku', effort: null });
      expect(await c.next('session.model.accepted')).toEqual({ type: 'session.model.accepted', id: 'ab12', when: 'turn' });
      release();
      await until(() => store.get('ab12')?.model === 'sonnet');
      expect(store.get('ab12')?.modelNext).toEqual({ model: 'haiku' });
      // Its next free moment applies the second one.
      store.apply('ab12', { name: 'Stop', at: T0, source: 'hook' });
      await until(() => store.get('ab12')?.model === 'haiku');
      expect(tmux.created.at(-1)!.command.slice(-4)).toEqual(['--resume', 'u-1', '--model', 'haiku']);
      expect(store.get('ab12')?.modelNext).toBeUndefined();
      c.close();
    });
    it('going back to the former model while a change is applied is kept for after it', async () => {
      store.upsert(live('ab12'));
      let release!: () => void; const gate = new Promise<void>(r => { release = r; });
      let killing = false; const kill = tmux.killSession.bind(tmux);
      tmux.killSession = async n => { killing = true; await gate; return kill(n); };
      const c = await ask({ id: 'ab12', model: 'sonnet', effort: null });
      expect(await c.next('session.model.accepted')).toMatchObject({ when: 'now' });
      await until(() => killing);
      c.send({ type: 'session.model', id: 'ab12', model: 'opus', effort: 'high' });
      expect(await c.next('session.model.accepted')).toMatchObject({ when: 'turn' });
      release();
      await until(() => store.get('ab12')?.model === 'sonnet');
      expect(store.get('ab12')?.modelNext).toEqual({ model: 'opus', effort: 'high' });
      c.close();
    });
    it('a change asked while a failing respawn runs is refused with code ended once it failed', async () => {
      store.upsert(live('ab12'));
      let release!: () => void; const gate = new Promise<void>(r => { release = r; });
      let killing = false; const kill = tmux.killSession.bind(tmux);
      tmux.killSession = async n => { killing = true; await gate; return kill(n); };
      tmux.newSession = async () => { throw new Error('tmux is gone'); };
      const c = await ask({ id: 'ab12', model: 'sonnet', effort: null });
      expect(await c.next('session.model.accepted')).toMatchObject({ when: 'now' });
      await until(() => killing);
      c.send({ type: 'session.model', id: 'ab12', model: 'haiku', effort: null });
      expect(await c.next('session.model.accepted')).toMatchObject({ when: 'turn' });
      release();
      expect(await c.next('error')).toMatchObject({ id: 'ab12', code: 'restart_failed' });
      expect(await c.next('error')).toMatchObject({ id: 'ab12', request: 'session.model', code: 'ended' });
      expect(store.get('ab12')?.modelNext).toBeUndefined();
      c.close();
    });
    it('broadcasts restart_failed when the respawn fails', async () => {
      store.upsert(live('ab12'));
      tmux.newSession = async () => { throw new Error('tmux is gone'); };
      const c = await ask({ id: 'ab12', model: 'sonnet', effort: null });
      expect(await c.next('session.model.accepted')).toMatchObject({ when: 'now' });
      expect(await c.next('error')).toMatchObject({ type: 'error', id: 'ab12', request: 'session.model', message: 'tmux is gone', code: 'restart_failed' });
      expect(store.get('ab12')?.modelNext).toBeUndefined();
      c.close();
    });
  });

  describe('launch from the overlay', () => {
    const home = () => process.env.LEDGE_HOME!;
    it('creates the tmux session in the folder, registers it starting, answers the requester and broadcasts', async () => {
      mkdirSync(join(home(), 'api-gateway'));
      const c = await connect({ port: srv.port }); const snap0 = await c.next('snapshot');
      expect(snap0.launcher).toEqual([process.execPath, process.argv[1]]);
      const other = await connect({ port: srv.port }); await other.next('snapshot');
      c.send({ type: 'session.launch', tool: 'claude', cwd: join(home(), 'api-gateway'), name: 'juno', prompt: ' run the tests ', continue: true });
      const launched = await c.next('session.launched');
      const s = store.get(launched.id)!;
      expect(s).toMatchObject({ name: 'Juno', tool: 'claude', cwd: join(home(), 'api-gateway'), project: 'api-gateway', title: 'Juno · api-gateway', state: 'starting', source: 'launcher', tmuxSession: `ledge-${launched.id}` });
      expect(tmux.created).toHaveLength(1);
      expect(tmux.created[0]).toMatchObject({ name: `ledge-${launched.id}`, cwd: join(home(), 'api-gateway'), command: ['claude', '--continue', 'run the tests'] });
      // The daemon runs with systemd's bare PATH: the agent gets the login shell's instead, so `claude` resolves as in a terminal.
      expect(tmux.created[0]!.env).toMatchObject({ LEDGE_SESSION: launched.id, LEDGE_NAME: 'Juno', PATH: '/login/bin:/usr/bin', HTTPS_PROXY: 'http://proxy:8080' });
      expect((await other.next('session.updated')).session.id).toBe(launched.id);
      // The other client never gets the launched reply; both learn the new recent folder.
      await expect(other.next('session.launched', 100)).rejects.toThrow(/timeout/);
      expect((await other.next('recents')).recents).toEqual([{ cwd: join(home(), 'api-gateway'), project: 'api-gateway', lastAt: s.startedAt }]);
      c.close(); other.close();
    });
    it('Claude Code gets its session id from the launch, so its transcript is known without hooks; a resume keeps its own', async () => {
      mkdirSync(join(home(), 'my_app.v2'));
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      c.send({ type: 'session.launch', tool: 'claude', cwd: join(home(), 'my_app.v2'), prompt: 'plan it' });
      const launched = await c.next('session.launched');
      const cmd = tmux.created[0]!.command;
      expect(cmd[0]).toBe('claude'); expect(cmd[1]).toBe('--session-id');
      const uuid = cmd[2]!;
      expect(uuid).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      expect(cmd.slice(3)).toEqual(['plan it']);
      const s = store.get(launched.id)!;
      expect(s.agentSessionId).toBe(uuid);
      const dir = join(home(), 'my_app.v2').replace(/[^a-zA-Z0-9]/g, '-');
      expect(s.transcriptPath).toMatch(new RegExp(`[\\\\/]projects[\\\\/]${dir}[\\\\/]${uuid}\\.jsonl$`));
      c.send({ type: 'session.launch', tool: 'claude', cwd: join(home(), 'my_app.v2'), continue: true });
      const resumed = await c.next('session.launched');
      expect(tmux.created[1]!.command).toEqual(['claude', '--continue']);
      expect(store.get(resumed.id)!.transcriptPath).toBeUndefined();
      c.close();
    });
    it('picks a free name when none is given, and never a live id; a name given and live is refused (#15)', async () => {
      mkdirSync(join(home(), 'p'));
      store.upsert(mk('a', { name: 'Otto' })); store.upsert(mk('b', { name: 'Pim', state: 'exited' }));
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      c.send({ type: 'session.launch', tool: 'codex', cwd: join(home(), 'p') });
      const first = await c.next('session.launched');
      expect(store.get(first.id)!.name).toBe('Pim'); // exited sessions free their name
      expect(['a', 'b']).not.toContain(first.id);
      // #15: the name given is the user's choice: taken (whatever its case), it is refused, never turned into « Otto-2 ».
      c.send({ type: 'session.launch', tool: 'cursor', cwd: join(home(), 'p'), name: 'otto' });
      expect(await c.next('error')).toEqual({ type: 'error', message: 'le nom Otto est déjà pris : Otto porte ce nom', request: 'session.launch', code: 'name_taken' });
      c.send({ type: 'session.launch', tool: 'cursor', cwd: join(home(), 'p'), name: 'Ida' });
      const second = await c.next('session.launched');
      expect(store.get(second.id)!.name).toBe('Ida');
      expect(tmux.created.map(x => x.command[0])).toEqual(['codex', 'cursor-agent']);
      // Codex hooks run in a shared daemon: the session id reaches them through a per-thread config override.
      // Its key goes the same way (#93), as the path of a file only the user reads: the key itself on Codex's command line
      // would be open to `ps`. The daemon checks the `by` of its commands against it.
      const key = sessionKey(first.id)!;
      expect(tmux.created[0]!.command).toEqual(['codex', '-c', `shell_environment_policy.set.LEDGE_CODEX_HOOK_SESSION="${first.id}"`, '-c', `shell_environment_policy.set.LEDGE_SESSION_KEY_FILE=${JSON.stringify(sessionKeyFile(first.id))}`]);
      expect(tmux.created[0]!.command.join(' ')).not.toContain(key);
      expect(readFileSync(sessionKeyFile(first.id), 'utf8').trim()).toBe(key);
      if (!isWindows) expect(statSync(sessionKeyFile(first.id)).mode & 0o777).toBe(0o600);
      expect(tmux.created[0]!.env).toMatchObject({ LEDGE_SESSION: first.id, LEDGE_SESSION_KEY: key, LEDGE_CODEX_SESSION: first.id });
      expect(tmux.created[1]!.env.LEDGE_SESSION_KEY).toBe(sessionKey(second.id));
      expect(tmux.created[1]!.env.LEDGE_CODEX_SESSION).toBeUndefined();
      c.close();
    });
    it('refuses a base name a numbered session holds and « ledge »; reuses a name once its session is archived; a name that cleans to nothing is no name (#15)', async () => {
      mkdirSync(join(home(), 'q'));
      store.upsert(mk('a', { name: 'Otto-2' }));
      store.upsert(mk('old', { name: 'Pim', state: 'idle', archivedAt: T0 }));
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      c.send({ type: 'session.launch', tool: 'cursor', cwd: join(home(), 'q'), name: 'Otto' });
      expect(await c.next('error')).toMatchObject({ code: 'name_taken', message: 'le nom Otto est déjà pris : Otto-2 porte ce nom' });
      c.send({ type: 'session.launch', tool: 'cursor', cwd: join(home(), 'q'), name: 'Ledge' });
      expect(await c.next('error')).toMatchObject({ code: 'name_taken', message: 'le nom Ledge est déjà pris' });
      expect(tmux.created).toHaveLength(0);
      c.send({ type: 'session.launch', tool: 'cursor', cwd: join(home(), 'q'), name: 'pim' });
      expect(store.get((await c.next('session.launched')).id)!.name).toBe('Pim');
      c.send({ type: 'session.launch', tool: 'cursor', cwd: join(home(), 'q'), name: ' @!, ' });
      expect(store.get((await c.next('session.launched')).id)!.name).toBe('Nova');
      c.close();
    });
    it('two launches of one name at once (the PC and the phone, a double send): one starts, the other is refused, never « Rex-2 » (#15)', async () => {
      mkdirSync(join(home(), 'race'));
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      c.send({ type: 'session.launch', tool: 'claude', cwd: join(home(), 'race'), name: 'Rex' });
      c.send({ type: 'session.launch', tool: 'claude', cwd: join(home(), 'race'), name: 'rex' });
      const launched = await c.next('session.launched');
      expect(await c.next('error')).toMatchObject({ request: 'session.launch', code: 'name_taken' });
      expect(store.all().map(x => x.name)).toEqual(['Rex']);
      expect(tmux.created).toHaveLength(1);
      // Once recorded, the name is the session's, and the hold is gone: another launch of it is refused by the store itself.
      expect(store.get(launched.id)!.name).toBe('Rex');
      c.send({ type: 'session.launch', tool: 'claude', cwd: join(home(), 'race'), name: 'Rex' });
      expect(await c.next('error')).toMatchObject({ code: 'name_taken', message: 'le nom Rex est déjà pris : Rex porte ce nom' });
      c.close();
    });
    it('expands ~ and refuses a missing folder or a file with an error for the requester', async () => {
      mkdirSync(join(home(), 'tilde')); writeFileSync(join(home(), 'file.txt'), 'x');
      const srv2 = await startServer({ store, tmux, port: 0, home: home() });
      const c = await connect({ port: srv2.port }); await c.next('snapshot');
      c.send({ type: 'session.launch', tool: 'claude', cwd: '~/tilde' });
      expect(store.get((await c.next('session.launched')).id)!.cwd).toBe(join(home(), 'tilde'));
      c.send({ type: 'session.launch', tool: 'claude', cwd: '~/nope' });
      expect(await c.next('error')).toEqual({ type: 'error', message: `no such folder: ${join(home(), 'nope')}`, request: 'session.launch' });
      c.send({ type: 'session.launch', tool: 'claude', cwd: join(home(), 'file.txt') });
      expect((await c.next('error')).message).toMatch(/not a folder/);
      c.send({ type: 'session.launch', tool: 'claude', cwd: 'relative/path' });
      expect((await c.next('error')).message).toMatch(/not an absolute path/);
      expect(tmux.created).toHaveLength(1);
      c.close(); await srv2.close();
    });
    it('browses folders for the requester only: lists home, creates a folder and lands in it, says why it cannot', async () => {
      mkdirSync(join(home(), 'api-gateway'));
      const srv2 = await startServer({ store, tmux, port: 0, home: home() });
      const c = await connect({ port: srv2.port }); await c.next('snapshot');
      const other = await connect({ port: srv2.port }); await other.next('snapshot');
      c.send({ type: 'folder.list' });
      expect(await c.next('folder.listing')).toMatchObject({ path: home(), entries: ['api-gateway'] });
      c.send({ type: 'folder.list', requestId: 'r-9' });
      expect(await c.next('folder.listing')).toMatchObject({ requestId: 'r-9', path: home() });
      c.send({ type: 'folder.create', parent: '~', name: 'new-project' });
      expect(await c.next('folder.listing')).toEqual({ type: 'folder.listing', path: join(home(), 'new-project'), parent: home(), entries: [], repos: [] });
      c.send({ type: 'folder.create', parent: '~', name: 'new-project' });
      expect(await c.next('folder.listing')).toMatchObject({ path: home(), error: 'already exists: new-project' });
      c.send({ type: 'folder.create', parent: '~', name: 'tagged', requestId: 'c-1' });
      expect(await c.next('folder.listing')).toMatchObject({ requestId: 'c-1', path: join(home(), 'tagged'), parent: home() });
      c.send({ type: 'folder.create', parent: '~', name: 'tagged', requestId: 'c-2' });
      expect(await c.next('folder.listing')).toMatchObject({ requestId: 'c-2', path: home(), error: 'already exists: tagged' });
      await expect(other.next('folder.listing', 100)).rejects.toThrow(/timeout/);
      c.close(); other.close(); await srv2.close();
    });
    it('a terminal launch records its folder among the recents too, most recent first', async () => {
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      c.send({ type: 'session.register', session: mk('a', { cwd: '/w/one', project: 'one', startedAt: '2026-10-10T09:00:00.000Z' }) });
      await c.next('session.updated');
      c.send({ type: 'session.register', session: mk('b', { name: 'Pim', cwd: '/w/two', project: 'two', startedAt: '2026-10-10T10:00:00.000Z' }) });
      await c.next('session.updated');
      c.send({ type: 'snapshot.request' });
      expect((await c.next('snapshot')).recents).toEqual([{ cwd: '/w/two', project: 'two', lastAt: '2026-10-10T10:00:00.000Z' }, { cwd: '/w/one', project: 'one', lastAt: '2026-10-10T09:00:00.000Z' }]);
      c.close();
    });
  });

  it('kill removes the tmux session and marks the bot exited', async () => {
    store.upsert(mk('a'));
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.kill', id: 'a' });
    const upd = await c.next('session.updated');
    expect(upd.session.state).toBe('exited');
    expect(tmux.sent).toContainEqual(['kill', 'ledge-a']);
    c.close();
  });

  it('caps the queue of unsolicited messages at the most recent 100', async () => {
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    for (let i = 0; i < 150; i++) srv.broadcast({ type: 'session.removed', id: `r${i}` });
    // The sync point is a reply with nothing after it: a snapshot is followed by chat.history, which would take a queue slot.
    c.send({ type: 'session.decide', id: 'zzz', decision: 'maybe' } as never); await c.next('error');
    const ids: string[] = [];
    for (let i = 0; i < 100; i++) ids.push((await c.next('session.removed', 200)).id);
    expect(ids[0]).toBe('r50'); expect(ids[99]).toBe('r149');
    await expect(c.next('session.removed', 100)).rejects.toThrow(/timeout/);
    c.close();
  });

  it('survives a protocol violation on a raw socket', async () => {
    await new Promise<void>(res => {
      const sock = tcp(srv.port, '127.0.0.1', () => {
        sock.write(`GET / HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n`);
        setTimeout(() => { sock.write(Buffer.from([0x81, 0x02, 0x68, 0x69])); setTimeout(() => { sock.destroy(); res(); }, 150); }, 100);
      });
    });
    const c = await connect({ port: srv.port });
    await c.next('snapshot'); c.close();
  });

  it('two decides back-to-back inject once', async () => {
    store.upsert(mk('a', { state: 'waiting_permission', pending: { kind: 'permission', text: 'npm test', source: 'hook' } }));
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.decide', id: 'a', decision: 'accept' });
    c.send({ type: 'session.decide', id: 'a', decision: 'accept' });
    const err = await c.next('error');
    expect(err.message).toMatch(/already in progress/);
    await c.next('session.updated', 3000);
    expect(tmux.sent).toEqual([['text', 'ledge-a', '1']]);
    c.close();
  });

  it('does not apply Decided over a newer pending', async () => {
    store.upsert(mk('a', { state: 'waiting_permission', pending: { kind: 'permission', text: 'npm test', source: 'hook' } }));
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.decide', id: 'a', decision: 'accept' });
    await new Promise(r => setTimeout(r, 100));
    store.apply('a', { name: 'PermissionRequest', at: T0, source: 'hook', tool: 'Bash', text: 'rm -rf x' });
    await new Promise(r => setTimeout(r, 800));
    expect(store.get('a')?.state).toBe('waiting_permission');
    expect(store.get('a')?.pending?.text).toBe('rm -rf x');
    c.close();
  });

  it('a failing key plan marks the session error and replies with an error', async () => {
    tmux = fakeTmux({ 'ledge-a': [QUESTION, QUESTION, 'Running…'] }); await srv.close();
    srv = await startServer({ store, tmux, port: 0 });
    store.upsert(mk('a', { state: 'waiting_input', pending: { kind: 'question', text: 'Which?', source: 'hook' } }));
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.reply', id: 'a', text: '2' });
    tmux.sendText = async () => { throw new Error('tmux send failed'); };
    const err = await c.next('error');
    expect(err.message).toMatch(/tmux send failed/);
    expect(store.get('a')?.state).toBe('error');
    c.close();
  });

  it('refuses decide, reply, interrupt and kill on a hook_only session, with no state change', async () => {
    const ro = mk('h', { tmuxSession: null, source: 'hook_only', state: 'waiting_permission', pending: { kind: 'permission', text: 'npm test', source: 'hook' } });
    store.upsert(ro);
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    const msgs = [
      { type: 'session.decide', id: 'h', decision: 'accept' },
      { type: 'session.reply', id: 'h', text: 'hello' },
      { type: 'session.interrupt', id: 'h' },
      { type: 'session.kill', id: 'h' }
    ] as const;
    for (const m of msgs) {
      c.send(m);
      const err = await c.next('error');
      expect(err).toEqual({ type: 'error', id: 'h', message: 'session started without ledge, read only', request: m.type, code: 'read_only' });
    }
    expect(store.get('h')).toEqual(ro);
    expect(tmux.sent).toEqual([]);
    await expect(c.next('session.updated', 200)).rejects.toThrow(/timeout/);
    c.close();
  });

  describe('refusal codes', () => {
    it('a decision whose expected key is not the current one is refused as stale, its text unchanged', async () => {
      store.upsert(mk('a', { state: 'waiting_permission', pending: { kind: 'permission', text: 'npm test', tool: 'Bash', source: 'hook' } }));
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      c.send({ type: 'session.decide', id: 'a', decision: 'accept', expect: { kind: 'permission', text: 'npm test', key: 'not-the-key' } });
      expect(await c.next('error', 3000)).toEqual({ type: 'error', id: 'a', message: 'the request changed, look again', request: 'session.decide', code: 'stale' });
      expect(tmux.sent).toEqual([]);
      c.close();
    });
    it('a reply to a hook_only session is refused as read_only', async () => {
      store.upsert(mk('h', { tmuxSession: null, source: 'hook_only' }));
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      c.send({ type: 'session.reply', id: 'h', text: 'hello' });
      expect(await c.next('error')).toEqual({ type: 'error', id: 'h', message: 'session started without ledge, read only', request: 'session.reply', code: 'read_only' });
      c.close();
    });
    it('a decision with no request is nothing_to_decide; one for an unknown id is unknown_session', async () => {
      store.upsert(mk('a'));
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      c.send({ type: 'session.decide', id: 'a', decision: 'accept' });
      expect(await c.next('error')).toEqual({ type: 'error', id: 'a', message: 'nothing to decide', request: 'session.decide', code: 'nothing_to_decide' });
      c.send({ type: 'session.decide', id: 'nope', decision: 'accept' });
      expect(await c.next('error')).toEqual({ type: 'error', id: 'nope', message: 'unknown session', request: 'session.decide', code: 'unknown_session' });
      expect(tmux.sent).toEqual([]);
      c.close();
    });
  });

  it('answers bad input with an error message and keeps serving', async () => {
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.decide', id: 'zzz', decision: 'maybe' } as never);
    const err = await c.next('error');
    expect(err.message).toMatch(/invalid/i);
    expect(err.request).toBe('session.decide'); // the type it carried, though the message did not parse
    expect(err.id).toBe('zzz'); // and its id: the front refuses that very send at once
    c.send({ type: 'session.reply', id: 'y'.repeat(201), text: 42 } as never);
    expect(await c.next('error')).toEqual({ type: 'error', message: 'invalid message', request: 'session.reply', code: 'invalid' }); // too long an id is not echoed
    c.send({ type: 'session.reply', id: 7, text: 'x' } as never);
    expect(await c.next('error')).toEqual({ type: 'error', message: 'invalid message', request: 'session.reply', code: 'invalid' }); // nor one that is not a string
    c.send({ type: 'snapshot.request' });
    await c.next('snapshot');
    c.close();
  });
});

describe('the chat, removed (#40)', () => {
  it('an older front gets a clean refusal: a question ends at once, a card or point message is refused by name, nothing else happens', async () => {
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'chat.ask', qid: 'q1', text: 'Où en sont les autres ?' } as never);
    expect(await c.next('chat.error')).toMatchObject({ qid: 'q1', message: expect.stringContaining('#40') });
    c.send({ type: 'point.act', qid: 'q1', item: 'x', answer: { id: 'allow' } } as never);
    expect(await c.next('error')).toMatchObject({ request: 'point.act', message: expect.stringContaining('#40') });
    c.send({ type: 'session.close', qid: 'q1' } as never);
    expect(await c.next('error')).toMatchObject({ request: 'session.close' });
    c.send({ type: 'session.launch', tool: 'claude', cwd: '/tmp', qid: 'q1' } as never);
    expect(await c.next('error')).toMatchObject({ request: 'session.launch', message: expect.stringContaining('#40') });
    c.send({ type: 'task.cmd', rid: 't', by: 'ledge', op: 'give', qid: 'q1', row: 0 } as never);
    expect((await c.next('task.result')).reason).toContain('#40');
    await c.close();
  });
  it('the snapshot no longer carries the chat: no chat.history, no routing', async () => {
    await srv.close();
    srv = await startServer({ store, tmux, port: 0, agentEnv: async () => ({ ...process.env }), daemon: { version: '0.2.2', install: 'npm', systemd: true } });
    const got: Array<{ type: string; daemon?: Record<string, unknown> }> = [];
    const ws = new WebSocket(`ws://127.0.0.1:${srv.port}`, { headers: authHeaders() });
    ws.on('message', d => got.push(JSON.parse(String(d))));
    await new Promise(r => ws.once('open', r));
    await until(() => got.some(m => m.type === 'operator.state'));
    expect(got.some(m => m.type === 'chat.history')).toBe(false);
    expect(got.find(m => m.type === 'snapshot')!.daemon).not.toHaveProperty('routing');
    ws.terminate();
  });
});

describe('snapshot capability', () => {
  it('the snapshot announces archive: true', async () => {
    await srv.close();
    srv = await startServer({ store, tmux, port: 0, agentEnv: async () => ({ ...process.env }), daemon: { version: '0.2.2', install: 'npm', systemd: true } });
    const c = await connect({ port: srv.port });
    expect((await c.next('snapshot')).daemon?.archive).toBe(true);
    c.close();
  });
});

describe('update.daemon', () => {
  it('sends the daemon info in the snapshot and routes update.daemon to the updater', async () => {
    await srv.close();
    const seen: string[] = [];
    srv = await startServer({ store, tmux, port: 0, platform: 'linux', agentEnv: async () => ({ ...process.env }), daemon: { version: '0.2.2', install: 'npm', systemd: true },
      updater: { running: () => false, update: async (v, send) => { seen.push(v); send({ type: 'update.progress', version: v, step: 'installing' }); }, restart: async () => {} } });
    const c = await connect({ port: srv.port });
    const snap = await c.next('snapshot');
    expect(snap.daemon).toEqual({ version: '0.2.2', install: 'npm', systemd: true, packs: true, packsFile: true, packsGallery: true, packsShare: true, archive: true, freeShell: true, models: true, modelSwitch: true, adopt: true, commands: true, omp: true, ompApproval: true, agy: true, clones: true, sshProjects: true, openrigRoleWrite: true, openrig: true, openrigRoles: true, openrigRig: true, openrigPolicy: true, openrigFresh: true, ping: true, openrigRows: true, broadcast: true, openrigAsks: true, openrigGoals: true, openrigMissions: true, openrigNews: true, openrigPersonClass: true, mockups: true, openrigBoard: true, openrigTasks: true, openrigArchive: true, openrigInfra: true, openrigSeats: true, openrigMap: true, openrigSpecs: true, browserLive: true, browserHand: true, routines: true, routineGroups: true, sessionLabel: true });
    c.send({ type: 'update.daemon', version: '0.3.0' });
    expect(await c.next('update.progress')).toMatchObject({ step: 'installing' });
    expect(seen).toEqual(['0.3.0']);
    await c.close();
  });
  it('answers busy to the second overlay only, the first keeps its flow', async () => {
    await srv.close();
    let release!: () => void;
    const updater = createDaemonUpdater({ info: () => ({ version: '0.2.2', install: 'npm', systemd: true }), atRisk: async () => false,
      npm: () => new Promise(r => { release = () => r({ code: 1, output: 'x' }); }), npmRoot: async () => '/lib', setup: async () => ({ code: 0, output: '' }), check: async () => ({ code: 0, stdout: '0.3.0', output: '0.3.0' }), restart: async () => 0, save: async () => {} });
    srv = await startServer({ store, tmux, port: 0, agentEnv: async () => ({ ...process.env }), daemon: { version: '0.2.2', install: 'npm', systemd: true }, updater });
    const a = await connect({ port: srv.port }); const b = await connect({ port: srv.port });
    await a.next('snapshot'); await b.next('snapshot');
    a.send({ type: 'update.daemon', version: '0.3.0' });
    await a.next('update.progress'); await b.next('update.progress');
    b.send({ type: 'update.daemon', version: '0.3.0' });
    expect(await b.next('update.failed')).toMatchObject({ reason: 'busy' });
    await expect(a.next('update.failed', 200)).rejects.toThrow(/timeout/);
    release();
    await a.close(); await b.close();
  });
});

describe('session thread (spec 2026-10-13 §5)', () => {
  it('answers a thread request, broadcasts each item, syncs the transcript, records the decision and forgets a removed session', async () => {
    const dir = process.env.LEDGE_HOME!;
    const store = new Store(); const history = new History({ dir: join(dir, 'history') });
    const transcript = join(dir, 'c.jsonl');
    writeFileSync(transcript, JSON.stringify({ uuid: 'u1', timestamp: '2026-10-09T18:00:30.000Z', type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'Je lance les tests.' }] } }) + '\n');
    store.upsert(mk('a'));
    const server = await startServer({ store, tmux: fakeTmux({ 'ledge-a': [bashPrompt('pnpm test'), ''] }), port: 0, history });
    const c = await connect({ port: server.port, host: '127.0.0.1', timeoutMs: 2000 });
    await c.next('snapshot', 2000);
    c.send({ type: 'session.thread', id: 'a' });
    expect(await c.next('session.thread', 2000)).toEqual({ type: 'session.thread', id: 'a', items: [] });
    c.send({ type: 'session.event', id: 'a', event: { name: 'UserPromptSubmit', at: T0, source: 'hook', text: 'Lance les tests', transcriptPath: transcript } });
    expect(await c.next('session.thread.item', 2000)).toMatchObject({ id: 'a', item: { kind: 'prompt', text: 'Lance les tests' } });
    c.send({ type: 'session.event', id: 'a', event: { name: 'PreToolUse', at: '2026-10-09T18:01:00.000Z', source: 'hook', tool: 'Bash', text: 'Bash · pnpm test', toolUseId: 'toolu_1', transcriptPath: transcript } });
    expect(await c.next('session.thread.item', 2000)).toMatchObject({ item: { kind: 'message', id: 'msg-u1' } }); // synced before the row
    expect(await c.next('session.thread.item', 2000)).toMatchObject({ item: { kind: 'tool', id: 'toolu_1', status: 'running' } });
    c.send({ type: 'session.event', id: 'a', event: { name: 'PermissionRequest', at: '2026-10-09T18:02:00.000Z', source: 'hook', tool: 'Bash', text: 'pnpm test' } });
    expect(await c.next('session.thread.item', 2000)).toMatchObject({ item: { kind: 'permission', text: 'pnpm test' } });
    await until(() => store.get('a')?.state === 'waiting_permission', 2000);
    c.send({ type: 'session.decide', id: 'a', decision: 'accept' });
    await until(() => history.items('a').some(i => i.kind === 'permission' && i.decision === 'accept'), 2000);
    store.remove('a');
    await until(() => history.items('a').length === 0, 1000);
    c.close(); await server.close();
  });
  it('records no decision when a newer prompt replaced the one decided while the keys were typed', async () => {
    const store = new Store(); const history = new History({ dir: join(process.env.LEDGE_HOME!, 'history') });
    const tmux = fakeTmux({ 'ledge-a': [bashPrompt('pnpm test'), bashPrompt('rm -rf dist')] });
    store.upsert(mk('a'));
    const server = await startServer({ store, tmux, port: 0, history, verify: { attempts: 2, intervalMs: 20 } });
    const c = await connect({ port: server.port, host: '127.0.0.1', timeoutMs: 2000 });
    await c.next('snapshot', 2000);
    c.send({ type: 'session.event', id: 'a', event: { name: 'PermissionRequest', at: T0, source: 'hook', tool: 'Bash', text: 'pnpm test' } });
    await until(() => store.get('a')?.state === 'waiting_permission', 2000);
    // The agent asks again while the answer is typed: the pane and the pending now show the newer prompt.
    const typed = tmux.sendText.bind(tmux);
    tmux.sendText = async (n, t) => {
      await typed(n, t);
      store.upsert({ ...store.get('a')!, pending: { kind: 'permission', text: 'rm -rf dist', tool: 'Bash', source: 'hook' } });
      history.record('a', { name: 'PermissionRequest', at: '2026-10-09T18:00:05.000Z', source: 'hook', tool: 'Bash', text: 'rm -rf dist' });
    };
    c.send({ type: 'session.decide', id: 'a', decision: 'accept' });
    await until(() => tmux.sent.length === 1, 2000);
    await new Promise(r => setTimeout(r, 200)); // past the verification
    expect(store.get('a')?.pending?.text).toBe('rm -rf dist');
    expect(history.items('a').filter(i => i.kind === 'permission').map(i => i.kind === 'permission' && [i.text, i.decision])).toEqual([['pnpm test', undefined], ['rm -rf dist', undefined]]);
    c.close(); await server.close();
  });
  it('answers an unknown session with an empty thread and works without a history', async () => {
    const store = new Store();
    const server = await startServer({ store, tmux: fakeTmux({}), port: 0 });
    const c = await connect({ port: server.port, host: '127.0.0.1', timeoutMs: 2000 });
    await c.next('snapshot', 2000);
    c.send({ type: 'session.thread', id: 'nope' });
    expect(await c.next('session.thread', 2000)).toEqual({ type: 'session.thread', id: 'nope', items: [] });
    c.close(); await server.close();
  });
});

// Messages are recorded from the moment the socket is created: a snapshot can land while the test awaits a second connection.
const inbox = new WeakMap<WebSocket, ServerMessage[]>();
const open = (port: number, path = '') => new Promise<WebSocket>(r => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`, { headers: { origin: 'tauri://localhost', ...authHeaders() } });
  const got: ServerMessage[] = []; inbox.set(ws, got); ws.on('message', d => got.push(JSON.parse(String(d))));
  ws.on('open', () => r(ws));
});
const collect = (ws: WebSocket) => inbox.get(ws)!;
const dev = { id: 'dev', label: 'Devbox', ssh: 'dev-server' };

const projectsState = {
  projects: [{ id: 'ledge', name: 'Ledge', color: 'blue', description: '', repos: [{ machine: 'local', path: '/w/ledge' }] }],
  rules: [{ machine: 'dev', path: '/srv/x', project: 'ledge' }]
};

describe('projects', () => {
  it('sends the stored projects right after the machines list', async () => {
    writeProjects(projectsState as Projects);
    const s = await startServer({ store: new Store(), tmux: fakeTmux({}), port: 0 });
    const ws = await open(s.port); const got = collect(ws);
    await until(() => got.some(m => m.type === 'projects'));
    expect(got.map(m => m.type).slice(0, 3)).toEqual(['snapshot', 'machines', 'projects']);
    expect(got.find(m => m.type === 'projects')).toEqual({ type: 'projects', projects: projectsState, rev: expect.any(String) });
    ws.close(); await s.close();
  });
  it('projects.set is validated, written first, and broadcast to every local client', async () => {
    const s = await startServer({ store: new Store(), tmux: fakeTmux({}), port: 0 });
    const a = await open(s.port), b = await open(s.port); const gotA = collect(a), gotB = collect(b);
    await until(() => gotB.some(m => m.type === 'projects'));
    expect(gotB.find(m => m.type === 'projects')).toEqual({ type: 'projects', projects: { projects: [], rules: [] }, rev: expect.any(String) });
    a.send(JSON.stringify({ type: 'projects.set', projects: projectsState }));
    await until(() => gotB.filter(m => m.type === 'projects').length === 2);
    expect(gotB.filter(m => m.type === 'projects').at(-1)).toEqual({ type: 'projects', projects: projectsState, rev: expect.any(String) });
    await until(() => gotA.filter(m => m.type === 'projects').length === 2);
    expect(JSON.parse(readFileSync(paths().projects, 'utf8'))).toEqual(projectsState);
    a.close(); b.close(); await s.close();
  });
  it('keeps the sessions placed on their own when a front from before #127 sends none, an empty list or a removed project forgets them', async () => {
    const placed = { ...projectsState, sessions: [{ machine: 'local', session: 's1', project: 'ledge' }] };
    writeProjects(placed as Projects);
    const s = await startServer({ store: new Store(), tmux: fakeTmux({}), port: 0 });
    const a = await open(s.port); const got = collect(a);
    await until(() => got.some(m => m.type === 'projects'));
    a.send(JSON.stringify({ type: 'projects.set', projects: projectsState }));
    await until(() => got.filter(m => m.type === 'projects').length === 2);
    expect(got.filter(m => m.type === 'projects').at(-1)).toEqual({ type: 'projects', projects: placed, rev: expect.any(String) });
    a.send(JSON.stringify({ type: 'projects.set', projects: { ...projectsState, sessions: [] } }));
    await until(() => got.filter(m => m.type === 'projects').length === 3);
    expect(got.filter(m => m.type === 'projects').at(-1)).toEqual({ type: 'projects', projects: projectsState, rev: expect.any(String) });
    writeProjects(placed as Projects);
    const s2 = await startServer({ store: new Store(), tmux: fakeTmux({}), port: 0 });
    const b = await open(s2.port); const got2 = collect(b);
    await until(() => got2.some(m => m.type === 'projects'));
    b.send(JSON.stringify({ type: 'projects.set', projects: { projects: [], rules: [] } }));
    await until(() => got2.filter(m => m.type === 'projects').length === 2);
    expect(got2.filter(m => m.type === 'projects').at(-1)).toEqual({ type: 'projects', projects: { projects: [], rules: [] }, rev: expect.any(String) });
    a.close(); b.close(); await s.close(); await s2.close();
  });
  // Issue #160 review: a clone found by its origin is merged into the projects as they are, never sent as a whole set that
  // would undo an edit on its way (a rename here).
  it('merges projects.clones into the projects as they are now, keeping an edit sent just before', async () => {
    const ORIGIN = 'github.com/kl-ledge/ledge';
    const withOrigin = { projects: [{ ...projectsState.projects[0]!, repos: [{ machine: 'local', path: '/w/ledge', origin: ORIGIN }] }], rules: [] };
    writeProjects(withOrigin as Projects);
    const s = await startServer({ store: new Store(), tmux: fakeTmux({}), port: 0, daemon: { version: '0.0.0', install: 'npm', systemd: false } });
    const a = await open(s.port); const got = collect(a);
    await until(() => got.some(m => m.type === 'projects'));
    expect((got.find(m => m.type === 'snapshot') as { daemon?: { clones?: boolean } }).daemon?.clones).toBe(true);
    const renamed = { projects: [{ ...withOrigin.projects[0]!, name: 'Renamed' }], rules: [] };
    a.send(JSON.stringify({ type: 'projects.set', projects: renamed }));
    a.send(JSON.stringify({ type: 'projects.clones', clones: [{ machine: 'vm', path: '/srv/ledge', origin: ORIGIN }] }));
    await until(() => got.filter(m => m.type === 'projects').length === 3);
    const last = got.filter(m => m.type === 'projects').at(-1) as { projects: Projects };
    expect(last.projects.projects[0]!.name).toBe('Renamed');
    expect(last.projects.projects[0]!.repos).toEqual([{ machine: 'local', path: '/w/ledge', origin: ORIGIN }, { machine: 'vm', path: '/srv/ledge', origin: ORIGIN, auto: true }]);
    expect(JSON.parse(readFileSync(paths().projects, 'utf8'))).toEqual(last.projects);
    // Nothing new: no broadcast.
    a.send(JSON.stringify({ type: 'projects.clones', clones: [{ machine: 'vm', path: '/srv/ledge', origin: ORIGIN }] }));
    a.send(JSON.stringify({ type: 'sessions.order', project: 'ledge', ids: [] }));
    await until(() => got.filter(m => m.type === 'projects').length === 4);
    await new Promise(r => setTimeout(r, 100));
    // The 4th is the order's answer: the clones already known made none.
    expect(got.filter(m => m.type === 'projects')).toHaveLength(4);
    a.close(); await s.close();
  });
  it('refuses a projects.set built on a set that changed since (#185: `stale`), never undoing that change; without `base`, as before', async () => {
    const s = await startServer({ store: new Store(), tmux: fakeTmux({}), port: 0 });
    const a = await open(s.port), b = await open(s.port); const gotA = collect(a), gotB = collect(b);
    await until(() => gotA.some(m => m.type === 'projects') && gotB.some(m => m.type === 'projects'));
    const first = gotA.find(m => m.type === 'projects') as { rev: string };
    // b edits first; a, still on the first set, saves on it.
    b.send(JSON.stringify({ type: 'projects.set', projects: projectsState, base: first.rev }));
    await until(() => gotA.filter(m => m.type === 'projects').length === 2);
    const second = gotA.filter(m => m.type === 'projects').at(-1) as { rev: string };
    expect(second.rev).not.toBe(first.rev);
    a.send(JSON.stringify({ type: 'projects.set', projects: { projects: [], rules: [] }, base: first.rev }));
    await until(() => gotA.some(m => m.type === 'error'));
    expect(gotA.find(m => m.type === 'error')).toMatchObject({ request: 'projects.set', code: 'stale' });
    expect(JSON.parse(readFileSync(paths().projects, 'utf8'))).toEqual(projectsState);
    // On the newer set: taken. Without base (an older front, the phone): the last set wins, as before.
    a.send(JSON.stringify({ type: 'projects.set', projects: projectsState, base: second.rev }));
    a.send(JSON.stringify({ type: 'projects.set', projects: { projects: [], rules: [] } }));
    await until(() => JSON.parse(readFileSync(paths().projects, 'utf8')).projects.length === 0);
    expect(gotA.filter(m => m.type === 'error')).toHaveLength(1);
    a.close(); b.close(); await s.close();
  });
  it('refuses an invalid projects.set: nothing written, nothing broadcast, an error to the sender', async () => {
    const s = await startServer({ store: new Store(), tmux: fakeTmux({}), port: 0 });
    const a = await open(s.port), b = await open(s.port); const gotA = collect(a), gotB = collect(b);
    await until(() => gotB.some(m => m.type === 'projects'));
    a.send(JSON.stringify({ type: 'projects.set', projects: { projects: [{ id: 'a', name: 'A', color: 'blue', repos: [] }, { id: 'b', name: 'a', color: 'blue', repos: [] }], rules: [] } }));
    await until(() => gotA.some(m => m.type === 'error'));
    expect(gotB.filter(m => m.type === 'projects')).toHaveLength(1);
    expect(existsSync(paths().projects)).toBe(false);
    a.close(); b.close(); await s.close();
  });
  it('refuses a project without a folder and the removal of a last folder, typed (issue #2); an old one without stays, and goes', async () => {
    const old = { projects: [...projectsState.projects, { id: 'site', name: 'Site', color: 'amber', description: '', repos: [] }], rules: projectsState.rules };
    writeProjects(old as Projects);
    const s = await startServer({ store: new Store(), tmux: fakeTmux({}), port: 0 });
    const a = await open(s.port); const got = collect(a);
    await until(() => got.some(m => m.type === 'projects'));
    const set = async (projects: object) => {
      const n = got.length;
      a.send(JSON.stringify({ type: 'projects.set', projects }));
      await until(() => got.slice(n).some(m => m.type === 'error' || m.type === 'projects'));
      return got.slice(n).find(m => m.type === 'error' || m.type === 'projects');
    };
    const fresh = { id: 'paper', name: 'Paper', color: 'red', description: '', repos: [] };
    expect(await set({ ...old, projects: [...old.projects, fresh] })).toMatchObject({ type: 'error', request: 'projects.set', code: 'folder_required', id: 'paper' });
    expect(await set({ ...old, projects: [{ ...old.projects[0], repos: [] }, old.projects[1]] })).toMatchObject({ type: 'error', code: 'last_folder', id: 'ledge' });
    expect(await set({ ...old, projects: [old.projects[0], { ...old.projects[1], name: 'Website' }] })).toMatchObject({ type: 'error', code: 'folder_required', id: 'site' });
    expect(JSON.parse(readFileSync(paths().projects, 'utf8'))).toEqual(old);
    // Left as it was (another project changed, or the order), it stays; deleted, it goes.
    const reordered = { ...old, projects: [old.projects[1], { ...old.projects[0], color: 'pink' }] };
    expect(await set(reordered)).toMatchObject({ type: 'projects', projects: reordered });
    expect(await set({ ...old, projects: [old.projects[0]] })).toMatchObject({ type: 'projects' });
    a.close(); await s.close();
  });
  it('keeps what this PC holds about other machines\' projects: their sessions\' order, and through a front that does not know them (#160 follow-up)', async () => {
    writeProjects(projectsState as Projects);
    const s = await startServer({ store: new Store(), tmux: fakeTmux({}), port: 0 });
    const a = await open(s.port); const got = collect(a);
    await until(() => got.some(m => m.type === 'projects'));
    const last = () => got.filter(m => m.type === 'projects').at(-1) as Extract<ServerMessage, { type: 'projects' }>;
    const count = () => got.filter(m => m.type === 'projects').length;
    let n = count();
    // Another machine's project, by its key: its sessions' order is kept here.
    a.send(JSON.stringify({ type: 'sessions.order', project: 'vm:paper', ids: ['vm:otto'] }));
    await until(() => count() > n);
    expect(last().projects.order).toEqual({ 'vm:paper': ['vm:otto'] });
    a.send(JSON.stringify({ type: 'sessions.order', project: 'vm:Bad Id', ids: ['vm:otto'] }));
    await until(() => got.some(m => m.type === 'error'));
    expect(got.find(m => m.type === 'error')).toMatchObject({ request: 'sessions.order', code: 'stale' });
    // Hidden, kept apart, placed: saved; a front that does not send them leaves them; an empty list clears one.
    const held = { projectOrder: ['vm:paper', 'ledge'], hiddenRemote: [{ machine: 'vm', id: 'ledge' }], keptApart: [{ machine: 'vm', id: 'ledge', project: 'ledge' }] };
    n = count(); a.send(JSON.stringify({ type: 'projects.set', projects: { ...projectsState, ...held } })); await until(() => count() > n);
    expect(last().projects).toMatchObject({ ...held, order: { 'vm:paper': ['vm:otto'] } });
    n = count(); a.send(JSON.stringify({ type: 'projects.set', projects: projectsState })); await until(() => count() > n);
    expect(last().projects).toMatchObject(held);
    expect(JSON.parse(readFileSync(paths().projects, 'utf8'))).toMatchObject(held);
    n = count(); a.send(JSON.stringify({ type: 'projects.set', projects: { ...projectsState, hiddenRemote: [] } })); await until(() => count() > n);
    expect(last().projects.hiddenRemote).toBeUndefined();
    expect(last().projects.keptApart).toEqual(held.keptApart);
    a.close(); await s.close();
  });
  it('sessions.order keeps a project\'s sessions\' order: written, broadcast, still there after a restart; a projects.set keeps it (#16)', async () => {
    writeProjects(projectsState as Projects);
    const s = await startServer({ store: new Store(), tmux: fakeTmux({}), port: 0 });
    const a = await open(s.port), b = await open(s.port); const gotA = collect(a), gotB = collect(b);
    await until(() => gotB.some(m => m.type === 'projects'));
    const last = (got: ServerMessage[]) => got.filter(m => m.type === 'projects').at(-1) as Extract<ServerMessage, { type: 'projects' }>;
    a.send(JSON.stringify({ type: 'sessions.order', project: 'ledge', ids: ['srv:b', 'local:a', 'local:a'] }));
    a.send(JSON.stringify({ type: 'sessions.order', project: '', ids: ['local:x'] }));
    await until(() => last(gotB)?.projects.order?.[''] !== undefined);
    expect(last(gotB).projects.order).toEqual({ ledge: ['srv:b', 'local:a'], '': ['local:x'] });
    // An unknown project: refused, nothing written.
    a.send(JSON.stringify({ type: 'sessions.order', project: 'nope', ids: ['local:a'] }));
    await until(() => gotA.some(m => m.type === 'error'));
    expect(gotA.find(m => m.type === 'error')).toMatchObject({ request: 'sessions.order', code: 'stale' });
    // Réglages saving its projects (without the order, or with an old one) never changes it.
    const n = gotB.filter(m => m.type === 'projects').length;
    a.send(JSON.stringify({ type: 'projects.set', projects: { ...projectsState, order: { ledge: ['local:old'] } } }));
    await until(() => gotB.filter(m => m.type === 'projects').length > n);
    expect(last(gotB).projects.order).toEqual({ ledge: ['srv:b', 'local:a'], '': ['local:x'] });
    expect(JSON.parse(readFileSync(paths().projects, 'utf8')).order).toEqual({ ledge: ['srv:b', 'local:a'], '': ['local:x'] });
    a.close(); b.close(); await s.close();
    // After a restart, the same order.
    const s2 = await startServer({ store: new Store(), tmux: fakeTmux({}), port: 0 });
    const c = await open(s2.port); const gotC = collect(c);
    await until(() => gotC.some(m => m.type === 'projects'));
    expect(last(gotC).projects.order).toEqual({ ledge: ['srv:b', 'local:a'], '': ['local:x'] });
    // The project deleted: its order goes, « Sans projet » keeps its own; an empty list clears one.
    c.send(JSON.stringify({ type: 'projects.set', projects: { projects: [], rules: [] } }));
    await until(() => gotC.filter(m => m.type === 'projects').length === 2);
    expect(last(gotC).projects.order).toEqual({ '': ['local:x'] });
    c.send(JSON.stringify({ type: 'sessions.order', project: '', ids: [] }));
    await until(() => gotC.filter(m => m.type === 'projects').length === 3);
    expect(last(gotC).projects.order).toEqual({});
    c.close(); await s2.close();
  });
  it('honours a projects file given at start', async () => {
    const f = join(mkdtempSync(join(tmpdir(), 'ledge-projects-srv-')), 'projects.json');
    writeProjects(projectsState as Projects, f);
    const s = await startServer({ store: new Store(), tmux: fakeTmux({}), port: 0, projectsFile: f });
    const ws = await open(s.port); const got = collect(ws);
    await until(() => got.some(m => m.type === 'projects'));
    expect(got.find(m => m.type === 'projects')).toEqual({ type: 'projects', projects: projectsState, rev: expect.any(String) });
    ws.close(); await s.close();
  });
});

describe('machines list', () => {
  it('follows the snapshot, defaulting to local', async () => {
    const s = await startServer({ store: new Store(), tmux: fakeTmux({}), port: 0 });
    const ws = await open(s.port); const got = collect(ws);
    await until(() => got.some(m => m.type === 'machines'));
    expect(got.map(m => m.type).slice(0, 2)).toEqual(['snapshot', 'machines']);
    expect(got.find(m => m.type === 'machines')).toEqual({ type: 'machines', machines: [{ id: 'local', label: 'Local' }] });
    ws.close(); await s.close();
  });
  it('machines.set is validated, written, and broadcast to every local client', async () => {
    const s = await startServer({ store: new Store(), tmux: fakeTmux({}), port: 0 });
    const a = await open(s.port), b = await open(s.port); const gotA = collect(a), gotB = collect(b);
    await until(() => gotB.some(m => m.type === 'machines'));
    a.send(JSON.stringify({ type: 'machines.set', machines: [{ id: 'local', label: 'Local' }, dev] }));
    await until(() => gotB.filter(m => m.type === 'machines').length === 2);
    expect(gotB.at(-1)).toEqual({ type: 'machines', machines: [{ id: 'local', label: 'Local' }, dev] });
    expect(gotA.at(-1)).toEqual(gotB.at(-1));
    expect(JSON.parse(readFileSync(paths().machines, 'utf8'))).toEqual([{ id: 'local', label: 'Local' }, dev]);
    a.close(); b.close(); await s.close();
  });
  it('an invalid list is refused with an error, nothing written nor broadcast', async () => {
    const s = await startServer({ store: new Store(), tmux: fakeTmux({}), port: 0 });
    const a = await open(s.port), b = await open(s.port); const gotA = collect(a), gotB = collect(b);
    await until(() => gotB.some(m => m.type === 'machines'));
    a.send(JSON.stringify({ type: 'machines.set', machines: [dev, { id: 'local', label: 'Local' }] }));
    a.send(JSON.stringify({ type: 'machines.set', machines: [{ id: 'local', label: 'Local' }, dev, { ...dev, id: 'dev2' }] }));
    await until(() => gotA.filter(m => m.type === 'error').length === 2);
    expect(gotB.filter(m => m.type === 'machines')).toHaveLength(1);
    expect(existsSync(paths().machines)).toBe(false);
    a.close(); b.close(); await s.close();
  });
  it('a second front connecting after a set sees the daemon list, not its own', async () => {
    const s = await startServer({ store: new Store(), tmux: fakeTmux({}), port: 0 });
    const a = await open(s.port); collect(a);
    a.send(JSON.stringify({ type: 'machines.set', machines: [{ id: 'local', label: 'Local' }, dev] }));
    await until(() => existsSync(paths().machines));
    const b = await open(s.port); const gotB = collect(b);
    await until(() => gotB.some(m => m.type === 'machines'));
    expect(gotB.find(m => m.type === 'machines')).toEqual({ type: 'machines', machines: [{ id: 'local', label: 'Local' }, dev] });
    a.close(); b.close(); await s.close();
  });
  it('is read back from the file at start', async () => {
    writeMachines([{ id: 'local', label: 'Local' }, dev]);
    const s = await startServer({ store: new Store(), tmux: fakeTmux({}), port: 0 });
    const ws = await open(s.port); const got = collect(ws);
    await until(() => got.some(m => m.type === 'machines'));
    expect(got.find(m => m.type === 'machines')).toEqual({ type: 'machines', machines: [{ id: 'local', label: 'Local' }, dev] });
    ws.close(); await s.close();
  });
  it('a failing write leaves the list unchanged, nothing broadcast, and reports the error to the sender', async () => {
    const bad = join(process.env.LEDGE_HOME!, 'missing-dir', 'machines.json');
    const s = await startServer({ store: new Store(), tmux: fakeTmux({}), port: 0, machinesFile: bad });
    const a = await open(s.port), b = await open(s.port); const gotA = collect(a), gotB = collect(b);
    await until(() => gotB.some(m => m.type === 'machines'));
    a.send(JSON.stringify({ type: 'machines.set', machines: [{ id: 'local', label: 'Local' }, dev] }));
    await until(() => gotA.some(m => m.type === 'error'));
    expect(gotB.filter(m => m.type === 'machines')).toHaveLength(1);
    const c = await open(s.port); const gotC = collect(c);
    await until(() => gotC.some(m => m.type === 'machines'));
    expect(gotC.find(m => m.type === 'machines')).toEqual({ type: 'machines', machines: [{ id: 'local', label: 'Local' }] });
    a.close(); b.close(); c.close(); await s.close();
  });
  it('refuses a /ssh/ client with an invalid alias at the upgrade and keeps serving', async () => {
    const s = await startServer({ store: new Store(), tmux: fakeTmux({}), port: 0, ssh: async () => {} });
    const bad = new WebSocket(`ws://127.0.0.1:${s.port}/ssh/bad%20alias!`, { headers: { origin: 'tauri://localhost', ...authHeaders() } });
    const err = await new Promise<Error>(r => bad.on('error', r));
    expect(err.message).toContain('401'); // verifyClient already rejects it, so the handler's 1008 branch is a defensive backstop
    const a = await open(s.port); const gotA = collect(a);
    await until(() => gotA.some(m => m.type === 'snapshot'));
    a.close(); await s.close();
  });
  it('routes /ssh/<alias>?q=1 like /ssh/<alias>', async () => {
    const aliases: string[] = [];
    const s = await startServer({ store: new Store(), tmux: fakeTmux({}), port: 0, ssh: async (_ws, alias) => { aliases.push(alias); } });
    const r = await open(s.port, '/ssh/dev-server?q=1');
    await until(() => aliases.length === 1);
    expect(aliases).toEqual(['dev-server']);
    r.close(); await s.close();
  });
  it('logs once when machines.json exists but is invalid', async () => {
    const f = join(process.env.LEDGE_HOME!, 'machines.json'); writeFileSync(f, '{"trunc');
    const s = await startServer({ store: new Store(), tmux: fakeTmux({}), port: 0, machinesFile: f });
    await s.close();
    const text = readFileSync(join(process.env.LEDGE_HOME!, 'daemon.log'), 'utf8');
    expect(text.match(/machines\.json is invalid/g)).toHaveLength(1);
  });
  it('ssh clients neither receive machines nor may set them', async () => {
    // The real chain (serveSsh/bridge) drops machines frames: see ssh-transport.test.ts. Here the daemon side only.
    const s = await startServer({ store: new Store(), tmux: fakeTmux({}), port: 0, ssh: async () => {} });
    const r = await open(s.port, '/ssh/dev-server'); const gotR = collect(r);
    const a = await open(s.port); const gotA = collect(a);
    await until(() => gotA.some(m => m.type === 'machines'));
    r.send(JSON.stringify({ type: 'machines.set', machines: [{ id: 'local', label: 'Local' }, dev] }));
    a.send(JSON.stringify({ type: 'snapshot.request' }));
    await until(() => gotA.filter(m => m.type === 'machines').length === 2);
    expect(gotR.some(m => m.type === 'machines')).toBe(false);
    expect(existsSync(paths().machines)).toBe(false);
    r.close(); a.close(); await s.close();
  });
});

describe('island settings', () => {
  const prefs = { ...DEFAULT_ISLAND_PREFS, position: 'left' as const, shows: { ...DEFAULT_ISLAND_PREFS.shows, say: false } };
  it('sends null after the projects while none was set', async () => {
    const s = await startServer({ store: new Store(), tmux: fakeTmux({}), port: 0 });
    const ws = await open(s.port); const got = collect(ws);
    await until(() => got.some(m => m.type === 'island'));
    expect(got.map(m => m.type).slice(0, 4)).toEqual(['snapshot', 'machines', 'projects', 'island']);
    expect(got.find(m => m.type === 'island')).toEqual({ type: 'island', prefs: null });
    ws.close(); await s.close();
  });
  it('island.set is written first, broadcast to every local client and read back on the next start', async () => {
    const s = await startServer({ store: new Store(), tmux: fakeTmux({}), port: 0 });
    const a = await open(s.port), b = await open(s.port); const gotB = collect(b);
    await until(() => gotB.some(m => m.type === 'island'));
    a.send(JSON.stringify({ type: 'island.set', prefs }));
    await until(() => gotB.filter(m => m.type === 'island').length === 2);
    expect(gotB.filter(m => m.type === 'island').at(-1)).toEqual({ type: 'island', prefs });
    expect(JSON.parse(readFileSync(paths().island, 'utf8'))).toEqual(prefs);
    a.close(); b.close(); await s.close();
    const again = await startServer({ store: new Store(), tmux: fakeTmux({}), port: 0 });
    const c = await open(again.port); const gotC = collect(c);
    await until(() => gotC.some(m => m.type === 'island'));
    expect(gotC.find(m => m.type === 'island')).toEqual({ type: 'island', prefs });
    c.close(); await again.close();
  });
  it('refuses an invalid island.set: nothing written, nothing broadcast', async () => {
    const s = await startServer({ store: new Store(), tmux: fakeTmux({}), port: 0 });
    const a = await open(s.port), b = await open(s.port); const gotA = collect(a), gotB = collect(b);
    await until(() => gotB.some(m => m.type === 'island'));
    a.send(JSON.stringify({ type: 'island.set', prefs: { ...prefs, islandScale: 3 } }));
    await until(() => gotA.some(m => m.type === 'error'));
    expect(gotB.filter(m => m.type === 'island')).toHaveLength(1);
    expect(existsSync(paths().island)).toBe(false);
    a.close(); b.close(); await s.close();
  });
});

describe('mobile access', () => {
  const withMobile = async () => {
    const mobile = await createMobileService();
    const s = await startServer({ store: new Store(), tmux: fakeTmux({}), port: 0, mobile, daemon: { version: '0.2.2', install: 'npm', systemd: true } });
    return { s, mobile, close: async () => { await s.close(); await mobile.stop(); } };
  };
  it('a local client gets the mobile state right after the island, and the daemon info says mobile: true', async () => {
    const m = await withMobile();
    const ws = await open(m.s.port); const got = collect(ws);
    await until(() => got.some(x => x.type === 'mobile'));
    expect(got.map(x => x.type).slice(0, 5)).toEqual(['snapshot', 'machines', 'projects', 'island', 'mobile']);
    expect(got.find(x => x.type === 'mobile')).toMatchObject({ type: 'mobile', state: { enabled: false, account: null, link: { state: 'off' }, devices: [], pairings: [] } });
    const snap = got.find(x => x.type === 'snapshot');
    expect(snap?.type === 'snapshot' && snap.daemon?.mobile).toBe(true);
    ws.close(); await m.close();
  });
  it('a mobile service that failed to start shows as unavailable, and its commands are refused with code unavailable and no id', async () => {
    const s = await startServer({ store: new Store(), tmux: fakeTmux({}), port: 0, mobileUnavailable: 'EACCES', daemon: { version: '0.2.2', install: 'npm', systemd: true } });
    const ws = await open(s.port); const got = collect(ws);
    await until(() => got.some(x => x.type === 'mobile'));
    expect(got.find(x => x.type === 'mobile')).toMatchObject({ state: { enabled: false, link: { state: 'unavailable', error: 'EACCES' }, devices: [], pairings: [] } });
    const snap = got.find(x => x.type === 'snapshot');
    expect(snap?.type === 'snapshot' && snap.daemon?.mobile).toBe(true);
    ws.send(JSON.stringify({ type: 'mobile.signin' }));
    await until(() => got.some(x => x.type === 'error'));
    const err = got.find(x => x.type === 'error');
    expect(err).toMatchObject({ type: 'error', request: 'mobile.signin', code: 'unavailable' });
    expect(err).not.toHaveProperty('id');
    ws.close(); await s.close();
  });
  it('mobile.pairing.approve on an unknown id is refused with request: mobile.pairing.approve', async () => {
    const m = await withMobile();
    const ws = await open(m.s.port); const got = collect(ws);
    await until(() => got.some(x => x.type === 'mobile'));
    ws.send(JSON.stringify({ type: 'mobile.pairing.approve', id: 'nope' }));
    await until(() => got.some(x => x.type === 'error'));
    const err = got.find(x => x.type === 'error');
    expect(err).toMatchObject({ type: 'error', request: 'mobile.pairing.approve' });
    expect(err).not.toHaveProperty('id'); // a pairing id is not a session's: a front must not fail a session with it
    ws.close(); await m.close();
  });
  it('a change is broadcast to local clients, never to a /ssh/ client', async () => {
    const mobile = await createMobileService();
    const s = await startServer({ store: new Store(), tmux: fakeTmux({}), port: 0, mobile, ssh: async () => {} });
    const r = await open(s.port, '/ssh/dev-server'); const gotR = collect(r);
    const a = await open(s.port); const gotA = collect(a);
    await until(() => gotA.some(x => x.type === 'mobile'));
    a.send(JSON.stringify({ type: 'mobile.set', enabled: false, relayUrl: 'http://localhost:1' }));
    await until(() => gotA.filter(x => x.type === 'mobile').length >= 2);
    expect(gotA.filter(x => x.type === 'mobile').at(-1)).toMatchObject({ state: { relayUrl: 'http://localhost:1' } });
    await new Promise(res => setTimeout(res, 100));
    expect(gotR.some(x => x.type === 'mobile')).toBe(false);
    r.close(); a.close(); await s.close(); await mobile.stop();
  });
  it('a request on a session pushes a hidden phone and not a visible one (store.onApply -> notifier -> gateway.visible)', async () => {
    const { createECDH, randomBytes } = await import('node:crypto');
    const ecdh = createECDH('prime256v1'); ecdh.generateKeys();
    const sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', p256dh: ecdh.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url'), key: 'K1' };
    const messageFns = new Set<(d: string, t: string) => void>();
    const sends: unknown[] = [];
    const state = { enabled: true, relayUrl: 'https://relay.test', account: null, signin: null, signinError: null, link: { state: 'online' }, devices: [{ id: 'dev1', label: 'dev1', approvedAt: T0, online: true }], pairings: [] };
    const mobile = {
      state: () => state, onChange: () => () => {}, onRecovery: () => () => {}, handle: async () => {}, send: async () => true, revoke: async () => {},
      credential: () => null, setCredential: () => {}, pushOf: (id: string) => (id === 'dev1' ? sub : null), setPush: () => {}, relayPushKey: () => 'K1',
      sendPush: async (m: unknown) => { sends.push(m); return { result: 'sent' as const }; },
      onMessage: (fn: (d: string, t: string) => void) => { messageFns.add(fn); return () => { messageFns.delete(fn); }; },
      stop: async () => {}
    } as unknown as Parameters<typeof startServer>[0]['mobile'];
    const store = new Store();
    store.upsert(mk('s1'));
    const s = await startServer({ store, tmux: fakeTmux({}), port: 0, mobile, daemon: { version: '0.2.2', install: 'npm', systemd: true } });
    const ask = (n: number) => {
      store.apply('s1', { name: 'PermissionRequest', at: `2026-10-09T18:0${n}:00.000Z`, source: 'hook', tool: 'Bash', toolInput: { command: `ls ${n}` } } as never);
    };
    const clear = (n: number) => { store.apply('s1', { name: 'Stop', at: `2026-10-09T18:0${n}:30.000Z`, source: 'hook' }); };
    const presence = (visible: boolean) => { for (const fn of messageFns) fn('dev1', JSON.stringify({ type: 'presence', visible })); };
    expect(store.get('s1')?.pending).toBeUndefined();
    ask(1);
    expect(store.get('s1')?.pending).toBeDefined();
    await until(() => sends.length === 1);
    clear(1);
    presence(true);
    ask(2);
    await new Promise(res => setTimeout(res, 100));
    expect(sends).toHaveLength(1); // the visible phone heard nothing
    clear(2);
    presence(false);
    ask(3);
    await until(() => sends.length === 2);
    await s.close();
    clear(3);
    ask(4);
    await new Promise(res => setTimeout(res, 100));
    expect(sends).toHaveLength(2); // closing removed the listener
  });
  it('the phone\'s Atelier: the daemon\'s projects in the snapshot, and a projects.set from the desktop reaches the phone placed', async () => {
    const messageFns = new Set<(d: string, t: string) => void>();
    const phone: Array<{ type: string; [k: string]: unknown }> = [];
    const raw: string[] = [];
    const state = { enabled: true, relayUrl: 'https://relay.test', account: null, signin: null, signinError: null, link: { state: 'online' }, devices: [{ id: 'dev1', label: 'dev1', approvedAt: T0, online: true }], pairings: [] };
    const mobile = {
      state: () => state, onChange: () => () => {}, onRecovery: () => () => {}, handle: async () => {}, revoke: async () => {},
      send: async (_d: string, t: string) => { raw.push(t); phone.push(JSON.parse(t)); return true; },
      credential: () => null, setCredential: () => {}, pushOf: () => null, setPush: () => {}, relayPushKey: () => 'K1',
      sendPush: async () => ({ result: 'sent' as const }),
      onMessage: (fn: (d: string, t: string) => void) => { messageFns.add(fn); return () => { messageFns.delete(fn); }; },
      stop: async () => {}
    } as unknown as Parameters<typeof startServer>[0]['mobile'];
    const store = new Store();
    store.upsert(mk('s1', { cwd: '/w/ledge/app' }));
    const s = await startServer({ store, tmux: fakeTmux({}), port: 0, mobile, daemon: { version: '0.2.2', install: 'npm', systemd: true } });
    for (const fn of messageFns) fn('dev1', JSON.stringify({ type: 'snapshot.request' }));
    await until(() => phone.some(m => m.type === 'snapshot'));
    expect(phone.find(m => m.type === 'snapshot')).toMatchObject({ daemon: { atelier: true }, projects: [] });
    expect((phone.find(m => m.type === 'snapshot')!.sessions as Array<object>)[0]).not.toHaveProperty('projectId');
    const ws = await open(s.port);
    ws.send(JSON.stringify({ type: 'projects.set', projects: projectsState }));
    await until(() => phone.some(m => m.type === 'session.updated'));
    const after = phone.slice(phone.findIndex(m => m.type === 'snapshot') + 1).filter(m => m.type !== 'tasks');
    expect(after.map(m => m.type)).toEqual(['projects', 'session.updated']);
    expect(after[0]).toEqual({ type: 'projects', projects: [{ id: 'ledge', name: 'Ledge', color: 'blue' }] });
    expect(after[1]).toMatchObject({ session: { id: 's1', projectId: 'ledge' } });
    for (const t of raw) for (const secret of ['/w/', '/srv/', '"rules"', '"repos"']) expect(t).not.toContain(secret);
    ws.close(); await s.close();
  });
  it('without the service, mobile messages are refused as not available', async () => {
    const ws = await open(srv.port); const got = collect(ws);
    await until(() => got.some(x => x.type === 'island'));
    ws.send(JSON.stringify({ type: 'mobile.signin' }));
    await until(() => got.some(x => x.type === 'error'));
    expect(got.find(x => x.type === 'error')).toMatchObject({ message: 'mobile access is not available', request: 'mobile.signin' });
    expect(got.some(x => x.type === 'mobile')).toBe(false);
    ws.close();
  });
});

describe('server: models.list (#58)', () => {
  it('answers with the machine\'s catalog, or its error, under the requestId; the snapshot says the daemon knows models', async () => {
    const asked: string[] = [];
    const srv2 = await startServer({ store, tmux, port: 0, daemon: { version: '1.0.0', install: 'npm', systemd: false }, models: { async list(tool) { asked.push(tool); return tool === 'codex' ? { models: [], error: 'not installed' } : { models: [{ id: 'opus', label: 'Opus', isDefault: true }] }; } } });
    const c = await connect({ port: srv2.port });
    expect((await c.next('snapshot')).daemon).toMatchObject({ models: true });
    c.send({ type: 'models.list', requestId: 'r1', tool: 'claude' });
    expect(await c.next('models.listing')).toEqual({ type: 'models.listing', requestId: 'r1', tool: 'claude', models: [{ id: 'opus', label: 'Opus', isDefault: true }] });
    c.send({ type: 'models.list', requestId: 'r2', tool: 'codex' });
    expect(await c.next('models.listing')).toEqual({ type: 'models.listing', requestId: 'r2', tool: 'codex', models: [], error: 'not installed' });
    expect(asked).toEqual(['claude', 'codex']);
    c.close(); await srv2.close();
  });
});

/** An OpenRig fake's roles, when a test does not look at them. */
const NO_ROLES = { async roles() { return { roles: [] }; }, async role() { return { error: 'role_not_found' }; }, async roleFile() { return { error: 'not_allowed' }; }, async duplicateRole() { return { ok: false, error: 'x' }; }, async graph() { return { error: 'unknown_rig' }; }, async snapshots() { return { error: 'unknown_rig' }; }, async permissions() { return { error: 'unknown_rig' }; }, async queue() { return { rows: [], truncated: false, error: 'unknown_rig' }; } };

describe('server: OpenRig', () => {
  it('answers a status under its requestId; an action answers its sender, then every front gets the fresh state', async () => {
    const acts: unknown[] = []; let fresh = 0;
    const state = (s: 'running' | 'stopped') => ({ installed: true, daemon: { state: s }, kernel: { state: 'stopped' as const }, rigs: [], at: '2026-11-02T09:00:00.000Z' });
    const srv2 = await startServer({ store, tmux, port: 0, daemon: { version: '1.0.0', install: 'npm', systemd: false }, openrig: { row: async () => ({ error: 'not_found' }),
      async state(f) { if (f) fresh++; return state(f ? 'stopped' : 'running'); },
      async act(a) { acts.push(a); return { ok: true, commands: ['rig daemon stop'] }; },
      async specs() { return { specs: [] }; },
      async launch() { return { ok: true, plan: true, commands: [] }; },
      async reseat() { return { ok: true, commands: [], added: [], removed: [] }; }, ...NO_ROLES
    } });
    const c = await connect({ port: srv2.port }), other = await connect({ port: srv2.port });
    expect((await c.next('snapshot')).daemon).toMatchObject({ openrig: true });
    await other.next('snapshot');
    c.send({ type: 'openrig.status', requestId: 'r1' });
    expect(await c.next('openrig.state')).toEqual({ type: 'openrig.state', requestId: 'r1', state: state('running') });
    c.send({ type: 'openrig.act', requestId: 'r2', action: { kind: 'daemon.stop' } });
    expect(await c.next('openrig.done')).toEqual({ type: 'openrig.done', requestId: 'r2', ok: true, commands: ['rig daemon stop'] });
    expect(await other.next('openrig.state')).toEqual({ type: 'openrig.state', state: state('stopped') });
    expect(acts).toEqual([{ kind: 'daemon.stop' }]);
    expect(fresh).toBe(1);
    c.close(); other.close(); await srv2.close();
  });
  it('a ping answers a pong with the same requestId, to its sender only', async () => {
    const c = await connect({ port: srv.port }), other = await connect({ port: srv.port });
    await c.next('snapshot'); await other.next('snapshot');
    c.send({ type: 'ping', requestId: 'p1', machineId: 'server' } as never);
    expect(await c.next('pong')).toEqual({ type: 'pong', requestId: 'p1' });
    c.close(); other.close();
  });
  it('roles, a role and a role file answer their asker only, under its requestId, with the id and path asked', async () => {
    const asked: string[] = [];
    const summary = { id: 'f95e', name: 'ledge-lead', source: 'user' as const, path: '/s/lead/agent.yaml', importOnly: false, seats: 1, running: 1, skills: [], startupFiles: ['guidance/role.md'], seatRefs: [{ rig: 'ledge-dev', logicalId: 'pilot.lead', session: 'pilot-lead@ledge-dev' }] };
    const srv2 = await startServer({ store, tmux, port: 0, daemon: { version: '1.0.0', install: 'npm', systemd: false }, openrig: { async graph() { return { error: 'unknown_rig' }; }, async snapshots() { return { error: 'unknown_rig' }; }, async permissions() { return { error: 'unknown_rig' }; }, async queue() { return { rows: [], truncated: false, error: 'unknown_rig' }; }, row: async () => ({ error: 'not_found' }),
      async state() { return { installed: true, daemon: { state: 'running' as const }, kernel: { state: 'ready' as const }, rigs: [], at: '2026-11-02T09:00:00.000Z' }; },
      async act() { return { ok: true, commands: [] }; }, async specs() { return { specs: [] }; },
      async launch() { return { ok: true, plan: true, commands: [] }; }, async reseat() { return { ok: true, commands: [], added: [], removed: [] }; },
      async roles() { asked.push('roles'); return { roles: [summary], openrigVersion: '0.7.7' }; },
      async role(id) { asked.push(`role ${id}`); return { error: 'role_not_found' }; },
      async roleFile(id, path) { asked.push(`file ${id} ${path}`); return { content: '# Rôle', size: 7 }; },
      async duplicateRole(id, name) { asked.push(`dup ${id} ${name}`); return { ok: true, roleId: 'abc1', path: '/p/mine' }; },
      async writeRole(text) { asked.push(`write ${text}`); return { ok: true }; }
    } });
    const c = await connect({ port: srv2.port }), other = await connect({ port: srv2.port });
    expect((await c.next('snapshot')).daemon).toMatchObject({ openrig: true, openrigRoles: true, openrigRoleWrite: true });
    await other.next('snapshot');
    // #163: the coordinator's role, written from its text alone; its end to the asker only.
    c.send({ type: 'openrig.role.write', requestId: 'r0', text: '# Coordinateur' });
    expect(await c.next('openrig.role.written')).toEqual({ type: 'openrig.role.written', requestId: 'r0', ok: true });
    await expect(other.next('openrig.role.written', 150)).rejects.toThrow();
    asked.length = 0;
    c.send({ type: 'openrig.roles', requestId: 'r1' });
    expect(await c.next('openrig.roleList')).toEqual({ type: 'openrig.roleList', requestId: 'r1', roles: [summary], openrigVersion: '0.7.7' });
    c.send({ type: 'openrig.role.duplicate', requestId: 'r9', roleId: 'f95e', name: 'mine' });
    expect(await c.next('openrig.roleDuplicated')).toEqual({ type: 'openrig.roleDuplicated', requestId: 'r9', ok: true, roleId: 'abc1', path: '/p/mine' });
    expect(asked).toContain('dup f95e mine');
    await expect(other.next('openrig.roleDuplicated', 150)).rejects.toThrow();
    c.send({ type: 'openrig.role', requestId: 'r2', roleId: 'nope' });
    expect(await c.next('openrig.roleDetail')).toEqual({ type: 'openrig.roleDetail', requestId: 'r2', roleId: 'nope', error: 'role_not_found' });
    c.send({ type: 'openrig.roleFile', requestId: 'r3', roleId: 'f95e', path: '/s/lead/guidance/role.md' });
    expect(await c.next('openrig.roleFileContent')).toEqual({ type: 'openrig.roleFileContent', requestId: 'r3', roleId: 'f95e', path: '/s/lead/guidance/role.md', content: '# Rôle', size: 7 });
    expect(asked).toEqual(['roles', 'dup f95e mine', 'role nope', 'file f95e /s/lead/guidance/role.md']);
    await expect(other.next('openrig.roleList', 150)).rejects.toThrow();
    c.close(); other.close(); await srv2.close();
  });
  it('a queue row answers its asker only, under its requestId', async () => {
    const asked: string[] = [];
    const row = { id: 'qitem-20261102205801-ae61eb9d7f1f4b49', state: 'in-progress', from: 'pilot-lead@ledge-dev-2', to: 'dev-back@ledge-dev-2', createdAt: 'a', updatedAt: 'b', at: 'c' };
    const srv2 = await startServer({ store, tmux, port: 0, daemon: { version: '1.0.0', install: 'npm', systemd: false }, openrig: { async graph() { return { error: 'unknown_rig' }; }, async snapshots() { return { error: 'unknown_rig' }; }, async permissions() { return { error: 'unknown_rig' }; }, async queue() { return { rows: [], truncated: false, error: 'unknown_rig' }; },
      async row(q) { asked.push(q); return q === row.id ? { row } : { error: 'not_found' }; },
      async state() { return { installed: true, daemon: { state: 'running' as const }, kernel: { state: 'ready' as const }, rigs: [], at: '2026-11-02T09:00:00.000Z' }; },
      async act() { return { ok: true, commands: [] }; }, async specs() { return { specs: [] }; },
      async launch() { return { ok: true, plan: true, commands: [] }; }, async reseat() { return { ok: true, commands: [], added: [], removed: [] }; },
      async roles() { return { roles: [] }; }, async role() { return { error: 'x' }; }, async roleFile() { return { error: 'x' }; }, async duplicateRole() { return { ok: false, error: 'x' }; }
    } });
    const c = await connect({ port: srv2.port }), other = await connect({ port: srv2.port });
    expect((await c.next('snapshot')).daemon).toMatchObject({ openrigRows: true });
    await other.next('snapshot');
    c.send({ type: 'openrig.row', requestId: 'w1', qitem: row.id });
    expect(await c.next('openrig.rowState')).toEqual({ type: 'openrig.rowState', requestId: 'w1', qitem: row.id, row });
    c.send({ type: 'openrig.row', requestId: 'w2', qitem: 'qitem-gone' });
    expect(await c.next('openrig.rowState')).toEqual({ type: 'openrig.rowState', requestId: 'w2', qitem: 'qitem-gone', error: 'not_found' });
    expect(asked).toEqual([row.id, 'qitem-gone']);
    await expect(other.next('openrig.rowState', 150)).rejects.toThrow();
    c.close(); other.close(); await srv2.close();
  });
});

describe('server: OpenRig queue', () => {
  it('a rig\'s queue answers its asker only, under its requestId, with the rig asked', async () => {
    const asked: string[] = [];
    const row = { id: 'qitem-20261108150012-1a2b3c4d5e6f7a8b', state: 'pending', from: 'a@kernel', to: 'dev-build@x', createdAt: 'a', updatedAt: 'b', at: 'c', needsInput: { count: 1, reason: 'permission_prompt' } };
    const srv2 = await startServer({ store, tmux, port: 0, daemon: { version: '1.0.0', install: 'npm', systemd: false }, openrig: { ...NO_ROLES, row: async () => ({ error: 'not_found' }),
      async queue(rig: string) { asked.push(rig); return { rows: [row], truncated: true }; },
      async state() { return { installed: true, daemon: { state: 'running' as const }, kernel: { state: 'ready' as const }, rigs: [], at: '2026-11-02T09:00:00.000Z' }; },
      async act() { return { ok: true, commands: [] }; }, async specs() { return { specs: [] }; },
      async launch() { return { ok: true, plan: true, commands: [] }; }, async reseat() { return { ok: true, commands: [], added: [], removed: [] }; }
    } });
    const c = await connect({ port: srv2.port }), other = await connect({ port: srv2.port });
    await c.next('snapshot'); await other.next('snapshot');
    c.send({ type: 'openrig.queue', requestId: 'q1', rig: 'x' });
    expect(await c.next('openrig.queueState')).toEqual({ type: 'openrig.queueState', requestId: 'q1', rig: 'x', rows: [row], truncated: true });
    expect(asked).toEqual(['x']);
    await expect(other.next('openrig.queueState', 150)).rejects.toThrow();
    c.close(); other.close(); await srv2.close();
  });
});

describe('server: « À toi »', () => {
  it('openrig.asks answers its asker and starts following; a change goes to every front; openrig.answer answers its asker', async () => {
    const list = { channel: { state: 'ready' as const, person: { address: 'ledge@external', name: 'Ledge' }, slack: false }, asks: [] };
    let push: ((l: typeof list) => void) | null = null;
    const answered: string[] = [];
    const srv2 = await startServer({ store, tmux, port: 0, human: {
      async list() { return list; },
      async answer(qitemId, a) { answered.push(`${qitemId} ${a.kind}`); return { qitemId, ok: true, outcome: 'answered' as const, replyId: 'qitem-reply' }; },
      start(fn) { push = fn; }, stop() {}
    } });
    const c = await connect({ port: srv2.port }), other = await connect({ port: srv2.port });
    await c.next('snapshot'); await other.next('snapshot');
    expect(push).toBeNull();
    c.send({ type: 'openrig.asks', requestId: 'r1' });
    expect(await c.next('openrig.asksChanged')).toEqual({ type: 'openrig.asksChanged', requestId: 'r1', ...list });
    expect(push).not.toBeNull();
    push!({ ...list, channel: { ...list.channel, slack: true } });
    expect((await other.next('openrig.asksChanged')).channel?.slack).toBe(true);
    c.send({ type: 'openrig.answer', requestId: 'r2', qitemId: 'qitem-1', answer: { kind: 'words', text: 'Oui' } });
    expect(await c.next('openrig.answered')).toEqual({ type: 'openrig.answered', requestId: 'r2', qitemId: 'qitem-1', ok: true, outcome: 'answered', replyId: 'qitem-reply' });
    expect(answered).toEqual(['qitem-1 words']);
    c.close(); other.close(); await srv2.close();
  });
});

describe('server: goals to Max', () => {
  it('openrig.goals answers its asker and is pushed after a send; goal.send and goal.reply answer their asker', async () => {
    const goal = (goalId: string) => ({ goalId, qitemId: `qitem-ledge-goal-${goalId}`, text: 'La pochette', folder: null, sentAt: 't', to: 'operator-agent@kernel',
      state: 'sent' as const, proposal: null, question: null, trail: [], current: null });
    let goals: Array<ReturnType<typeof goal>> = [];
    const sent: string[] = [];
    const srv2 = await startServer({ store, tmux, port: 0,
      human: { async list() { return { channel: { state: 'ready' as const, person: null, slack: false }, asks: [] }; }, async answer(q) { return { qitemId: q, ok: true }; }, start() {}, stop() {} },
      goals: {
        async send(goalId, text) { sent.push(`send ${goalId} ${text}`); goals = [goal(goalId)]; return { ok: true, qitemId: `qitem-ledge-goal-${goalId}` }; },
        async reply(goalId, replyId) { sent.push(`reply ${goalId} ${replyId}`); return { ok: false, error: 'uncertain' as const, message: 'lost' }; },
        async list() { return { goals }; }
      } });
    const c = await connect({ port: srv2.port }), other = await connect({ port: srv2.port });
    expect((await c.next('snapshot')).daemon).toBeUndefined();
    await other.next('snapshot');
    c.send({ type: 'openrig.goals', requestId: 'g1' });
    expect(await c.next('openrig.goalsChanged')).toEqual({ type: 'openrig.goalsChanged', requestId: 'g1', goals: [] });
    c.send({ type: 'openrig.goal.send', requestId: 'g2', goalId: 'abcdef12-0000', text: 'La pochette' });
    expect(await c.next('openrig.goal.sent')).toEqual({ type: 'openrig.goal.sent', requestId: 'g2', goalId: 'abcdef12-0000', ok: true, qitemId: 'qitem-ledge-goal-abcdef12-0000' });
    expect((await other.next('openrig.goalsChanged', 3000)).goals).toEqual([goal('abcdef12-0000')]);
    c.send({ type: 'openrig.goal.reply', requestId: 'g3', goalId: 'abcdef12-0000', replyId: 'fedcba98-0000', text: 'Prends Ida' });
    expect(await c.next('openrig.goal.replied')).toEqual({ type: 'openrig.goal.replied', requestId: 'g3', goalId: 'abcdef12-0000', replyId: 'fedcba98-0000', ok: false, error: 'uncertain', message: 'lost' });
    expect(sent).toEqual(['send abcdef12-0000 La pochette', 'reply abcdef12-0000 fedcba98-0000']);
    c.close(); other.close(); await srv2.close();
  });
});

describe('server: the operator thread\'s missions (#54)', () => {
  it('openrig.missions answers its asker, then is pushed to the fronts that asked on a queue event or the timer, only when it changed; reading stops when they leave', async () => {
    let reads = 0;
    let read: { openrig: 'ok'; operator: string; missions: never[]; exchanges: never[]; exchangesMore: boolean; partial?: boolean } =
      { openrig: 'ok', operator: 'operator-agent@kernel', missions: [], exchanges: [], exchangesMore: false };
    let event: (() => void) | null = null;
    const srv2 = await startServer({ store, tmux, port: 0, missionsPollMs: 50,
      human: { async list() { return { channel: { state: 'ready' as const, person: null, slack: false }, asks: [] }; }, async answer(q) { return { qitemId: q, ok: true }; },
        start(push) { event = () => push({ channel: { state: 'ready', person: null, slack: false }, asks: [] }); }, stop() {} },
      missions: { async list() { reads++; return read; } } });
    const c = await connect({ port: srv2.port }), other = await connect({ port: srv2.port }), idle = await connect({ port: srv2.port });
    await c.next('snapshot'); await other.next('snapshot'); await idle.next('snapshot');
    c.send({ type: 'openrig.missions', requestId: 'm1' });
    expect(await c.next('openrig.missionsChanged')).toEqual({ type: 'openrig.missionsChanged', requestId: 'm1', ...read });
    other.send({ type: 'openrig.missions', requestId: 'm2' });
    await other.next('openrig.missionsChanged');
    expect(reads).toBe(2);
    // Unchanged: the timer reads again, nothing is pushed.
    await new Promise(r => setTimeout(r, 800));
    expect(reads).toBeGreaterThan(2);
    read = { ...read, partial: true };
    event!();
    expect((await other.next('openrig.missionsChanged', 3000)).partial).toBe(true);
    // A front that never asked gets nothing.
    await expect(idle.next('openrig.missionsChanged', 300)).rejects.toThrow();
    // Both askers gone: the timer stops reading.
    c.close(); other.close();
    await new Promise(r => setTimeout(r, 300));
    const n = reads;
    await new Promise(r => setTimeout(r, 800));
    expect(reads).toBe(n);
    idle.close(); await srv2.close();
  });

  it('the daemon says it answers them', async () => {
    const srv2 = await startServer({ store, tmux, port: 0, daemon: { version: '0.2.2', install: 'npm', systemd: true } });
    const c = await connect({ port: srv2.port });
    expect((await c.next('snapshot')).daemon?.openrigMissions).toBe(true);
    c.close(); await srv2.close();
  });
});

describe('server: OpenRig seats as sessions', () => {
  it('a hook from an OpenRig seat tags its session with the rig, then the role OpenRig gives it', async () => {
    const node = { logicalId: 'dev.build', session: 'dev-build@first-factory', runtime: 'claude-code', model: null, sessionStatus: 'running', lifecycleState: 'running', activity: 'running', stopped: false, work: 0 };
    const srv2 = await startServer({ store, tmux, port: 0, openrig: { row: async () => ({ error: 'not_found' }),
      async state() { return { installed: true, daemon: { state: 'running' }, kernel: { state: 'ready' }, at: '2026-11-02T09:00:00.000Z', rigs: [{ id: 'R', name: 'first-factory', status: 'running', lifecycleState: 'running', seats: 1, running: 1, attention: 0, uptime: null, snapshot: null, nodes: [node] }] }; },
      async act() { return { ok: true, commands: [] }; }, async specs() { return { specs: [] }; },
      async launch() { return { ok: true, plan: true, commands: [] }; }, async reseat() { return { ok: true, commands: [], added: [], removed: [] }; }, ...NO_ROLES
    } });
    const c = await connect({ port: srv2.port });
    await c.next('snapshot');
    c.send({ type: 'session.event', id: 'seat-1', agent: 'claude', cwd: '/w/ledge', rigSeat: 'dev-build@first-factory', event: { name: 'UserPromptSubmit', at: '2026-11-02T10:57:00.000Z', source: 'hook', text: 'go' } });
    await vi.waitFor(() => expect(store.get('seat-1')?.rig).toEqual({ seat: 'dev-build@first-factory', name: 'first-factory', role: 'dev.build' }));
    expect(store.get('seat-1')?.source).toBe('hook_only');
    // A seat name rig could not have made is not taken.
    c.send({ type: 'session.event', id: 'seat-2', agent: 'claude', cwd: '/w', rigSeat: '--x', event: { name: 'UserPromptSubmit', at: '2026-11-02T10:57:00.000Z', source: 'hook', text: 'go' } } as never);
    await new Promise(r => setTimeout(r, 50));
    expect(store.get('seat-2')).toBeUndefined();
    c.close(); await srv2.close();
  });
});

describe('server: an OpenRig seat answered through its pane', () => {
  it('becomes a rig session on its pane: written to like Ledge\'s own, never killed, closed nor resumed by Ledge', async () => {
    const seatTmux = fakeTmux({ 'dev-build@first-factory': ['❯ '] });
    const srv2 = await startServer({ store, tmux: seatTmux, port: 0, openrig: { row: async () => ({ error: 'not_found' }),
      async state() { return { installed: true, daemon: { state: 'running' }, kernel: { state: 'ready' }, at: '2026-11-02T09:00:00.000Z', rigs: [] }; },
      async act() { return { ok: true, commands: [] }; }, async specs() { return { specs: [] }; },
      async launch() { return { ok: true, plan: true, commands: [] }; }, async reseat() { return { ok: true, commands: [], added: [], removed: [] }; }, ...NO_ROLES
    } });
    const c = await connect({ port: srv2.port });
    await c.next('snapshot');
    c.send({ type: 'session.event', id: 'seat-1', agent: 'claude', cwd: '/w/ledge', rigSeat: 'dev-build@first-factory', event: { name: 'UserPromptSubmit', at: '2026-11-02T10:57:00.000Z', source: 'hook', text: 'go' } });
    await vi.waitFor(() => expect(store.get('seat-1')).toMatchObject({ source: 'rig', tmuxSession: 'dev-build@first-factory' }));
    c.send({ type: 'session.kill', id: 'seat-1' });
    expect(await c.next('error')).toMatchObject({ id: 'seat-1', code: 'read_only' });
    expect(seatTmux.sent.some(x => x[0] === 'kill')).toBe(false);
    c.send({ type: 'session.reply', id: 'seat-1', text: 'continue' });
    await vi.waitFor(() => expect(seatTmux.sent.some(x => x[1] === 'dev-build@first-factory' && x.includes('continue'))).toBe(true));
    c.close(); await srv2.close();
  });
});

describe('server: an idle seat recognised before', () => {
  it('is put on its pane at start, without waiting for a hook', async () => {
    store.upsert({ id: 'seat-9', name: 'Otto-49', tool: 'claude', cwd: '/w/ledge', project: 'ledge', title: 'untracked session', tmuxSession: null, state: 'idle', helpers: [],
      startedAt: '2026-11-02T10:00:00.000Z', lastActivityAt: '2026-11-02T10:00:00.000Z', source: 'hook_only', rig: { seat: 'dev-build@first-factory', name: 'first-factory', role: 'dev.build' } });
    const srv2 = await startServer({ store, tmux: fakeTmux({ 'dev-build@first-factory': ['❯ '] }), port: 0 });
    await vi.waitFor(() => expect(store.get('seat-9')).toMatchObject({ source: 'rig', tmuxSession: 'dev-build@first-factory' }));
    await srv2.close();
  });
});

describe('server: a seat found again after its rig restarted', () => {
  it('comes back as the session it had, not a new one under a new name', async () => {
    store.upsert({ id: 'claude-conv-old', name: 'Bix', tool: 'claude', cwd: '/w/ledge', project: 'ledge', title: 'Bix', tmuxSession: 'dev-build@first-factory', state: 'exited', helpers: [],
      startedAt: '2026-11-02T10:00:00.000Z', lastActivityAt: '2026-11-02T10:30:00.000Z', exitedAt: '2026-11-02T10:30:00.000Z', source: 'rig', rig: { seat: 'dev-build@first-factory', name: 'first-factory', role: 'dev.build' } });
    const node = { logicalId: 'dev.build', session: 'dev-build@first-factory', runtime: 'claude-code', model: null, sessionStatus: 'running', lifecycleState: 'running', activity: 'idle', stopped: false, work: 0 };
    const state = { installed: true, daemon: { state: 'running' as const }, kernel: { state: 'ready' as const }, at: '2026-11-02T11:00:00.000Z', rigs: [{ id: 'F', name: 'first-factory', status: 'running', lifecycleState: 'running', seats: 1, running: 1, attention: 0, uptime: null, snapshot: null, nodes: [node] }] };
    const srv2 = await startServer({ store, tmux: fakeTmux({ 'dev-build@first-factory': ['❯ '] }), port: 0, openrig: { row: async () => ({ error: 'not_found' }),
      async state() { return state; }, async act() { return { ok: true, commands: [] }; }, async specs() { return { specs: [] }; },
      async launch() { return { ok: true, plan: true, commands: [] }; }, async reseat() { return { ok: true, commands: [], added: [], removed: [] }; }, ...NO_ROLES
    } });
    const c = await connect({ port: srv2.port });
    await c.next('snapshot');
    c.send({ type: 'openrig.status', requestId: 'r' });
    await c.next('openrig.state');
    await vi.waitFor(() => expect(store.get('claude-conv-old')).toMatchObject({ name: 'Bix', state: 'idle', source: 'rig' }));
    expect(store.get('rig-dev-build-first-factory')).toBeUndefined();
    c.close(); await srv2.close();
  });
});

describe('server: OpenRig seats found by Ledge itself', () => {
  it('follows each running Claude Code and Codex seat on its pane; a later hook of that seat is the same session', async () => {
    const node = (logicalId: string, session: string, runtime: string, sessionStatus = 'running') => ({ logicalId, session, runtime, model: null, sessionStatus, lifecycleState: 'running', activity: 'idle', stopped: false, work: 0 });
    const state = { installed: true, daemon: { state: 'running' as const }, kernel: { state: 'ready' as const }, at: '2026-11-02T09:00:00.000Z', rigs: [
      { id: 'K', name: 'kernel', status: 'running', lifecycleState: 'running', seats: 3, running: 3, attention: 0, uptime: null, snapshot: null,
        nodes: [node('operator.agent', 'operator-agent@kernel', 'codex'), node('operator.human', 'operator-human@kernel', 'terminal'), node('advisor.lead', 'advisor-lead@kernel', 'claude-code', 'detached')] },
      { id: 'F', name: 'first-factory', status: 'running', lifecycleState: 'running', seats: 1, running: 1, attention: 0, uptime: null, snapshot: null, nodes: [node('dev.build', 'dev-build@first-factory', 'claude-code')] }
    ] };
    const seatTmux = fakeTmux({ 'operator-agent@kernel': ['› '], 'operator-human@kernel': ['$ '], 'dev-build@first-factory': ['❯ '] });
    const srv2 = await startServer({ store, tmux: seatTmux, port: 0, openrig: { row: async () => ({ error: 'not_found' }),
      async state() { return state; }, async act() { return { ok: true, commands: [] }; }, async specs() { return { specs: [] }; },
      async launch() { return { ok: true, plan: true, commands: [] }; }, async reseat() { return { ok: true, commands: [], added: [], removed: [] }; }, ...NO_ROLES
    } });
    const c = await connect({ port: srv2.port });
    await c.next('snapshot');
    c.send({ type: 'openrig.status', requestId: 'r' });
    await c.next('openrig.state');
    await vi.waitFor(() => expect(store.get('rig-operator-agent-kernel')).toMatchObject({ tool: 'codex', source: 'rig', tmuxSession: 'operator-agent@kernel', rig: { seat: 'operator-agent@kernel', name: 'kernel', role: 'operator.agent' } }));
    await vi.waitFor(() => expect(store.get('rig-dev-build-first-factory')).toMatchObject({ tool: 'claude', source: 'rig' }));
    // A terminal seat and a detached one are not agents Ledge can answer.
    expect(store.get('rig-operator-human-kernel')).toBeUndefined();
    expect(store.get('rig-advisor-lead-kernel')).toBeUndefined();
    // The Claude seat's hook, under its own conversation id, lands on the seat's session.
    c.send({ type: 'session.event', id: 'claude-conv-1', agent: 'claude', cwd: '/w/ledge', rigSeat: 'dev-build@first-factory', event: { name: 'UserPromptSubmit', at: '2026-11-02T10:57:00.000Z', source: 'hook', text: 'go' } });
    await vi.waitFor(() => expect(store.get('rig-dev-build-first-factory')?.state).toBe('working'));
    expect(store.get('claude-conv-1')).toBeUndefined();
    c.close(); await srv2.close();
  });
});

describe('server: an OMP seat of OpenRig', () => {
  it('is followed as an OMP session under its rig, for its state only: nothing typed into its pane, nothing of its screen sent', async () => {
    const node = { logicalId: 'dev.agent', session: 'dev-agent@dev-omp', runtime: 'omp', model: 'anthropic/claude-sonnet-5-5', sessionStatus: 'running', lifecycleState: 'running', activity: 'unknown', stopped: false, work: 1 };
    const state = { installed: true, daemon: { state: 'running' as const }, kernel: { state: 'ready' as const }, at: '2026-11-03T09:00:00.000Z', rigs: [
      { id: 'D', name: 'dev-omp', status: 'running', lifecycleState: 'running', seats: 1, running: 1, attention: 0, uptime: null, snapshot: null, nodes: [node] }] };
    const seatTmux = fakeTmux({ 'dev-agent@dev-omp': ['you ▸ go', '  ⚙ bash …', '  ⚙ bash done'] });
    const ticks: string[] = [];
    const srv2 = await startServer({ store, tmux: seatTmux, port: 0, ompSeats: { tick: async () => {}, start: () => { ticks.push('start'); }, stop: () => { ticks.push('stop'); } }, openrig: { row: async () => ({ error: 'not_found' }),
      async state() { return state; }, async act() { return { ok: true, commands: [] }; }, async specs() { return { specs: [] }; },
      async launch() { return { ok: true, plan: true, commands: [] }; }, async reseat() { return { ok: true, commands: [], added: [], removed: [] }; }, ...NO_ROLES
    } });
    const c = await connect({ port: srv2.port });
    await c.next('snapshot');
    c.send({ type: 'openrig.status', requestId: 'r' });
    await c.next('openrig.state');
    await vi.waitFor(() => expect(store.get('rig-dev-agent-dev-omp')).toMatchObject({ tool: 'omp', source: 'rig', tmuxSession: 'dev-agent@dev-omp', state: 'idle', rig: { seat: 'dev-agent@dev-omp', name: 'dev-omp', role: 'dev.agent' } }));
    expect(store.get('rig-dev-agent-dev-omp')?.backend).toBeUndefined();
    c.send({ type: 'session.reply', id: 'rig-dev-agent-dev-omp', text: 'et les tests ?' });
    expect(await c.next('error')).toMatchObject({ id: 'rig-dev-agent-dev-omp', code: 'read_only' });
    c.send({ type: 'session.interrupt', id: 'rig-dev-agent-dev-omp' });
    expect(await c.next('error')).toMatchObject({ id: 'rig-dev-agent-dev-omp', code: 'read_only' });
    c.send({ type: 'session.kill', id: 'rig-dev-agent-dev-omp' });
    expect(await c.next('error')).toMatchObject({ code: 'read_only' });
    expect(seatTmux.sent.filter(x => x[1] === 'dev-agent@dev-omp')).toEqual([]);
    c.close(); await srv2.close();
    expect(ticks).toEqual(['start', 'stop']);
  });
});

describe('server: a seat known from its hooks only that now runs OMP', () => {
  it('waits for its pane, then becomes the OMP seat on it: followed, never typed into', async () => {
    const SEAT = 'dev-agent@dev-omp';
    store.upsert({ id: 'claude-conv', name: 'Bix', tool: 'claude', cwd: '/w', project: 'w', title: 'Bix', tmuxSession: null, state: 'idle', helpers: [],
      startedAt: '2026-11-03T09:00:00.000Z', lastActivityAt: '2026-11-03T09:00:00.000Z', source: 'hook_only', rig: { seat: SEAT, name: 'dev-omp', role: 'dev.agent' } });
    const node = { logicalId: 'dev.agent', session: SEAT, runtime: 'omp', model: null, sessionStatus: 'running', lifecycleState: 'running', activity: 'unknown', stopped: false, work: 0 };
    const state = { installed: true, daemon: { state: 'running' as const }, kernel: { state: 'ready' as const }, at: '2026-11-03T09:00:00.000Z', rigs: [
      { id: 'D', name: 'dev-omp', status: 'running', lifecycleState: 'running', seats: 1, running: 1, attention: 0, uptime: null, snapshot: null, nodes: [node] }] };
    const panes: Record<string, string[]> = {};
    const seatTmux = fakeTmux(panes);
    const srv2 = await startServer({ store, tmux: seatTmux, port: 0, ompSeats: { tick: async () => {}, start: () => {}, stop: () => {} }, openrig: { row: async () => ({ error: 'not_found' }),
      async state() { return state; }, async act() { return { ok: true, commands: [] }; }, async specs() { return { specs: [] }; },
      async launch() { return { ok: true, plan: true, commands: [] }; }, async reseat() { return { ok: true, commands: [], added: [], removed: [] }; }, ...NO_ROLES
    } });
    const c = await connect({ port: srv2.port });
    await c.next('snapshot');
    const discover = async () => { c.send({ type: 'openrig.status', requestId: 'r' }); await c.next('openrig.state'); await new Promise(r => setTimeout(r, 50)); };
    await discover();
    expect(store.get('claude-conv')).toMatchObject({ tool: 'claude', source: 'hook_only', tmuxSession: null });
    panes[SEAT] = ['you ▸ go'];
    await discover();
    await vi.waitFor(() => expect(store.get('claude-conv')).toMatchObject({ tool: 'omp', source: 'rig', tmuxSession: SEAT, state: 'idle' }));
    c.send({ type: 'session.reply', id: 'claude-conv', text: 'go' });
    expect(await c.next('error')).toMatchObject({ id: 'claude-conv', code: 'read_only' });
    expect(seatTmux.sent.filter(x => x[1] === SEAT)).toEqual([]);
    c.close(); await srv2.close();
  });
});

describe('server: a stopped OMP seat', () => {
  it('stays under its rig while OpenRig lists it, its rig stopped too, and goes once the seat is gone from it; a failed reading removes nothing', async () => {
    const seatNode = (session: string, logicalId: string, runtime = 'omp', sessionStatus = 'stopped') => ({ logicalId, session, runtime, model: null, sessionStatus, lifecycleState: 'stopped', activity: 'unknown', stopped: true, work: 0 });
    const rigOf = (name: string, nodes: ReturnType<typeof seatNode>[], seats = nodes.length) => ({ id: name, name, status: 'stopped', lifecycleState: 'stopped', seats, running: 0, attention: 0, uptime: null, snapshot: null, nodes });
    let rigs = [rigOf('split-omp', [seatNode('split-splitter@split-omp', 'split.splitter'), seatNode('review-reviewer@split-omp', 'review.reviewer')])];
    const seat = (id: string, s: string, o: Partial<Session> = {}): Session => ({ id, name: id, tool: 'omp', cwd: '/w', project: 'w', title: id, tmuxSession: s, state: 'exited', exitedAt: '2026-11-03T09:00:00.000Z', helpers: [],
      startedAt: '2026-11-03T08:00:00.000Z', lastActivityAt: '2026-11-03T09:00:00.000Z', source: 'rig', rig: { seat: s, name: s.split('@')[1]!, role: 'x.y' }, ...o });
    store.upsert(seat('splitter', 'split-splitter@split-omp'));
    store.upsert(seat('reviewer', 'review-reviewer@split-omp'));
    store.upsert(seat('claude-gone', 'dev-build@old', { tool: 'claude' }));
    const srv2 = await startServer({ store, tmux: fakeTmux({}), port: 0, ompSeats: { tick: async () => {}, start: () => {}, stop: () => {} }, openrig: { row: async () => ({ error: 'not_found' }),
      async state() { return { installed: true, daemon: { state: 'running' as const }, kernel: { state: 'ready' as const }, at: '2026-11-03T10:00:00.000Z', rigs }; },
      async act() { return { ok: true, commands: [] }; }, async specs() { return { specs: [] }; },
      async launch() { return { ok: true, plan: true, commands: [] }; }, async reseat() { return { ok: true, commands: [], added: [], removed: [] }; }, ...NO_ROLES
    } });
    const c = await connect({ port: srv2.port });
    await c.next('snapshot');
    const discover = async () => { c.send({ type: 'openrig.status', requestId: 'r' }); await c.next('openrig.state'); await new Promise(r => setTimeout(r, 50)); };
    await discover();
    for (const id of ['splitter', 'reviewer']) expect(store.get(id)).toMatchObject({ state: 'exited' });
    expect(store.get('splitter')?.archivedAt).toBeUndefined();
    // A failed `rig ps` (no rig), or a failed `rig ps --nodes` (a rig counting seats but listing none): nothing goes.
    rigs = []; await discover();
    rigs = [rigOf('split-omp', [], 2)]; await discover();
    expect(store.get('splitter')?.archivedAt).toBeUndefined();
    expect(store.get('reviewer')?.archivedAt).toBeUndefined();
    // The reviewer seat is removed from its rig: it goes; the other stays; a Claude seat is left to the retirement clock.
    rigs = [rigOf('split-omp', [seatNode('split-splitter@split-omp', 'split.splitter')])]; await discover();
    await vi.waitFor(() => expect(store.get('reviewer')?.archivedAt).toBeDefined());
    expect(store.get('splitter')?.archivedAt).toBeUndefined();
    expect(store.get('claude-gone')?.archivedAt).toBeUndefined();
    c.close(); await srv2.close();
  });
});

describe('server: a seat that changes harness under the same name', () => {
  it('follows it: Claude → OMP (read-only, never typed into), OMP → Codex (typed into again), and back from the archive as OMP', async () => {
    const SEAT = 'dev-agent@dev-omp';
    const node = { logicalId: 'dev.agent', session: SEAT, runtime: 'claude-code', model: null, sessionStatus: 'running', lifecycleState: 'running', activity: 'idle', stopped: false, work: 0 };
    const state = { installed: true, daemon: { state: 'running' as const }, kernel: { state: 'ready' as const }, at: '2026-11-03T09:00:00.000Z', rigs: [
      { id: 'D', name: 'dev-omp', status: 'running', lifecycleState: 'running', seats: 1, running: 1, attention: 0, uptime: null, snapshot: null, nodes: [node] }] };
    const panes: Record<string, string[]> = { [SEAT]: ['❯ '] };
    const seatTmux = fakeTmux(panes);
    const srv2 = await startServer({ store, tmux: seatTmux, port: 0, ompSeats: { tick: async () => {}, start: () => {}, stop: () => {} }, openrig: { row: async () => ({ error: 'not_found' }),
      async state() { return state; }, async act() { return { ok: true, commands: [] }; }, async specs() { return { specs: [] }; },
      async launch() { return { ok: true, plan: true, commands: [] }; }, async reseat() { return { ok: true, commands: [], added: [], removed: [] }; }, ...NO_ROLES
    } });
    const c = await connect({ port: srv2.port });
    await c.next('snapshot');
    const discover = async () => { c.send({ type: 'openrig.status', requestId: 'r' }); await c.next('openrig.state'); };
    const ID = 'rig-dev-agent-dev-omp';
    await discover();
    await vi.waitFor(() => expect(store.get(ID)).toMatchObject({ tool: 'claude', source: 'rig' }));
    store.upsert({ ...store.get(ID)!, model: 'opus', lastReply: { text: 'fini', at: '2026-11-03T09:00:00.000Z' }, transcriptPath: '/t.jsonl' });
    // Relaunched as an OMP seat under the same name.
    node.runtime = 'omp';
    await discover();
    await vi.waitFor(() => expect(store.get(ID)).toMatchObject({ tool: 'omp', state: 'idle', source: 'rig' }));
    for (const k of ['model', 'lastReply', 'transcriptPath']) expect(store.get(ID)).not.toHaveProperty(k);
    c.send({ type: 'session.reply', id: ID, text: 'go' });
    expect(await c.next('error')).toMatchObject({ id: ID, code: 'read_only' });
    expect(seatTmux.sent.filter(x => x[1] === SEAT)).toEqual([]);
    // And again as a Codex seat.
    node.runtime = 'codex';
    await discover();
    await vi.waitFor(() => expect(store.get(ID)?.tool).toBe('codex'));
    // Its pane is now a Codex at rest, its input box empty: only there is a reply typed (#85).
    panes[SEAT] = [fx('codex-idle-after-turn')];
    c.send({ type: 'session.reply', id: ID, text: 'go' });
    await vi.waitFor(() => expect(seatTmux.sent).toContainEqual(['text', SEAT, 'go']));
    // Its rig stops; it comes back from the archive running OMP.
    store.apply(ID, { name: 'PaneGone', at: '2026-11-03T09:30:00.000Z', source: 'daemon' }); store.archive(ID, '2026-11-03T09:31:00.000Z');
    node.runtime = 'omp';
    await discover();
    await vi.waitFor(() => expect(store.get(ID)).toMatchObject({ tool: 'omp', state: 'idle', source: 'rig' }));
    expect(store.get(ID)?.archivedAt).toBeUndefined();
    c.close(); await srv2.close();
  });
});

describe('close a session', () => {
  const CLOSE = { freeMs: 200, exitMs: 200 };
  /** A fake terminal whose agent leaves when the exit command is submitted (`leaves`): its pane goes, the poller sees it gone. */
  async function closing(panes: Record<string, string[]>, o: { leaves?: boolean; close?: { freeMs: number; exitMs: number }; history?: History; omp?: Parameters<typeof startServer>[0]['omp'] } = {}) {
    tmux = fakeTmux(panes);
    const keys = tmux.sendKeys.bind(tmux);
    tmux.sendKeys = async (n, k) => {
      // This pane's own last key: several sessions closing at once interleave in `sent`.
      const prev = tmux.sent.filter(x => x[1] === n).at(-1);
      await keys(n, k);
      if (o.leaves === false || !k.includes('Enter') || prev?.[0] !== 'text' || prev[2] !== '/exit') return;
      delete panes[n];
      const s = store.all().find(x => x.tmuxSession === n);
      if (s) store.apply(s.id, { name: 'PaneGone', at: new Date().toISOString(), source: 'pane' });
    };
    await srv.close();
    srv = await startServer({ store, tmux, port: 0, close: o.close ?? CLOSE, ...(o.history ? { history: o.history } : {}), ...(o.omp ? { omp: o.omp } : {}) });
  }
  const texts = () => tmux.sent.filter(x => x[0] === 'text');
  const logged = () => (existsSync(paths().log) ? readFileSync(paths().log, 'utf8') : '');

  it('is not taken as closed by the exit a model change\'s respawn passes through, and the session ends exited', async () => {
    await closing({ 'ledge-a': ['> '] }, { leaves: false, close: { freeMs: 700, exitMs: 200 } });
    store.upsert(mk('a', { state: 'idle', cwd: tmpdir(), project: 'p', agentSessionId: 'u-1', model: 'opus' }));
    let release!: () => void; const gate = new Promise<void>(r => { release = r; });
    let killing = false; const end = tmux.killSession.bind(tmux);
    tmux.killSession = async n => { killing = true; await gate; return end(n); };
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.model', id: 'a', model: 'sonnet', effort: null });
    await until(() => killing, 3000);
    // The model change holds the session (typing) while it ends the old agent; the close starts then and the agent reads exited.
    let settled = false;
    const closed = srv.closeSession('a').then(r => { settled = true; return r; });
    store.apply('a', { name: 'PaneGone', at: new Date().toISOString(), source: 'daemon' });
    await new Promise(r => setTimeout(r, 150));
    expect(settled).toBe(false);
    release();
    await closed;
    expect(store.get('a')!.state).toBe('exited');
    c.close();
  });

  it('refuses a direct reply to a session being closed', async () => {
    await closing({ 'ledge-a': ['Running…'] }, { close: { freeMs: 400, exitMs: 200 } });
    store.upsert(mk('a', { state: 'working' }));
    const closed = srv.closeSession('a');
    await until(() => tmux.sent.length > 0, 3000);
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.reply', id: 'a', text: 'hello' });
    expect(await c.next('error')).toMatchObject({ id: 'a', message: 'the session is being closed' });
    expect(texts()).toEqual([]);
    c.close();
    await closed;
  });

  it('closes an idle session with its exit command', async () => {
    await closing({ 'ledge-a': ['> '] });
    store.upsert(mk('a', { state: 'idle' }));
    expect(await srv.closeSession('a')).toEqual({ how: 'exit' });
    expect(tmux.sent).toEqual([['keys', 'ledge-a', 'C-u'], ['text', 'ledge-a', '/exit'], ['keys', 'ledge-a', 'Enter']]);
    expect(store.get('a')).toMatchObject({ state: 'exited' });
    expect(store.get('a')!.archivedAt).toBeUndefined();
  });

  it('interrupts a working session before it types the exit command', async () => {
    await closing({ 'ledge-a': ['Running…'] });
    store.upsert(mk('a', { state: 'working' }));
    const closed = srv.closeSession('a');
    await until(() => tmux.sent.length > 0, 3000);
    expect(tmux.sent).toEqual([['keys', 'ledge-a', 'Escape']]);
    store.upsert({ ...store.get('a')!, state: 'idle' });
    expect(await closed).toEqual({ how: 'exit' });
    expect(tmux.sent).toEqual([['keys', 'ledge-a', 'Escape'], ['keys', 'ledge-a', 'C-u'], ['text', 'ledge-a', '/exit'], ['keys', 'ledge-a', 'Enter']]);
  });

  it('refuses a pending permission, records the refusal and never types into the dialog', async () => {
    const history = new History({ dir: tmpDir() });
    await closing({ 'ledge-a': [PROMPT] }, { history });
    store.upsert(mk('a', { state: 'working' }));
    store.apply('a', { name: 'PermissionRequest', at: new Date().toISOString(), source: 'hook', tool: 'Bash', text: 'npm test' });
    expect(store.get('a')!.pending).toBeDefined();
    const closed = srv.closeSession('a');
    await until(() => tmux.sent.length > 0, 3000);
    expect(tmux.sent[0]).toEqual(['keys', 'ledge-a', 'Escape']);
    await until(() => history.items('a').some(i => i.kind === 'permission' && i.decision !== undefined), 3000);
    expect(history.items('a').find(i => i.kind === 'permission')).toMatchObject({ decision: 'deny', byClose: true });
    expect(texts()).toEqual([]);
    store.upsert({ ...store.get('a')!, state: 'idle' });
    expect(await closed).toEqual({ how: 'exit' });
    expect(texts()).toEqual([['text', 'ledge-a', '/exit']]);
  });

  it('dismisses a pending question without marking an older permission refused', async () => {
    const history = new History({ dir: tmpDir() });
    await closing({ 'ledge-a': [QUESTION] }, { history });
    store.upsert(mk('a', { state: 'working' }));
    history.record('a', { name: 'PermissionRequest', at: new Date().toISOString(), source: 'hook', tool: 'Bash', text: 'ls' });
    history.record('a', { name: 'PreToolUse', at: new Date().toISOString(), source: 'hook', tool: 'AskUserQuestion', text: 'Which?', toolUseId: 'toolu_q' });
    store.upsert({ ...store.get('a')!, state: 'waiting_input', pending: { kind: 'question', text: 'Which?', source: 'hook' } });
    const closed = srv.closeSession('a');
    await until(() => store.get('a')!.pending === undefined, 3000);
    expect(history.items('a').find(i => i.kind === 'permission')).not.toHaveProperty('decision');
    // The question's own tool row says the close dismissed it.
    await until(() => history.items('a').some(i => i.kind === 'tool' && i.byClose === true), 3000);
    store.upsert({ ...store.get('a')!, state: 'idle' });
    expect(await closed).toEqual({ how: 'exit' });
  });

  /** The names of the events the store applied to `id` from now on. */
  const eventsOf = (id: string) => { const seen: string[] = []; store.onEvent((i, ev) => { if (i === id) seen.push(ev.name); }); return seen; };
  const hookPermission = { kind: 'permission' as const, text: 'npm test', tool: 'Bash', source: 'hook' as const };

  it('a helper\'s request is not refused for the thread: no Decided, and the close ends in a kill', async () => {
    await closing({ 'ledge-a': [PROMPT] });
    store.upsert(mk('a', { state: 'waiting_permission', pending: { ...hookPermission, helperId: 'h1' } }));
    const events = eventsOf('a');
    expect(await srv.closeSession('a')).toEqual({ how: 'killed' });
    expect(tmux.sent).toEqual([['keys', 'ledge-a', 'Escape'], ['kill', 'ledge-a']]);
    expect(events).not.toContain('Decided');
  });

  it('a request the terminal showed (no hook) gets no deny', async () => {
    await closing({ 'ledge-a': [PROMPT] });
    store.upsert(mk('a', { state: 'waiting_permission', pending: { ...hookPermission, source: 'pane' } }));
    const events = eventsOf('a');
    const closed = srv.closeSession('a');
    await until(() => tmux.sent.length > 0, 3000);
    await new Promise(r => setTimeout(r, 100));
    expect(events).not.toContain('Decided');
    store.upsert({ ...store.get('a')!, state: 'idle', pending: undefined });
    expect(await closed).toEqual({ how: 'exit' });
  });

  it('a failed interrupt refuses nothing and ends in a kill', async () => {
    await closing({ 'ledge-a': [PROMPT] });
    const keys = tmux.sendKeys;
    tmux.sendKeys = async (n, k) => { if (k.includes('Escape')) throw new Error('no server running'); return keys(n, k); };
    store.upsert(mk('a', { state: 'waiting_permission', pending: hookPermission }));
    const events = eventsOf('a');
    expect(await srv.closeSession('a')).toEqual({ how: 'killed' });
    expect(events).not.toContain('Decided');
    expect(texts()).toEqual([]);
    expect(logged()).toMatch(/close of a: the interrupt failed: no server running/);
  });

  it('a request replaced while the interrupt went is left alone', async () => {
    await closing({ 'ledge-a': [PROMPT] });
    const keys = tmux.sendKeys;
    tmux.sendKeys = async (n, k) => {
      await keys(n, k);
      if (k.includes('Escape')) store.upsert({ ...store.get('a')!, pending: { ...hookPermission, text: 'rm -rf dist' } });
    };
    store.upsert(mk('a', { state: 'waiting_permission', pending: hookPermission }));
    const events = eventsOf('a');
    expect(await srv.closeSession('a')).toEqual({ how: 'killed' });
    expect(events).not.toContain('Decided');
    expect(store.get('a')).toMatchObject({ state: 'exited' });
  });

  it('an exit command that cannot be typed ends in a kill', async () => {
    await closing({ 'ledge-a': ['> '] });
    tmux.sendText = async () => { throw new Error('no server running'); };
    store.upsert(mk('a', { state: 'idle' }));
    expect(await srv.closeSession('a')).toEqual({ how: 'killed' });
    expect(tmux.sent.at(-1)).toEqual(['kill', 'ledge-a']);
    expect(logged()).toMatch(/close of a: killed \(its exit command could not be typed\)/);
  });

  it('a reply sent while the exit command is typed is refused, never typed into it', async () => {
    await closing({ 'ledge-a': ['> '] });
    store.upsert(mk('a', { state: 'idle' }));
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    const closed = srv.closeSession('a');
    await until(() => texts().length > 0, 3000);
    c.send({ type: 'session.reply', id: 'a', text: 'encore une chose' });
    expect(await c.next('error', 3000)).toMatchObject({ id: 'a', request: 'session.reply', code: 'busy' });
    expect(await closed).toEqual({ how: 'exit' });
    expect(tmux.sent).toEqual([['keys', 'ledge-a', 'C-u'], ['text', 'ledge-a', '/exit'], ['keys', 'ledge-a', 'Enter']]);
    c.close();
  });

  it('kills the session when the agent does not leave', async () => {
    await closing({ 'ledge-a': ['> '] }, { leaves: false });
    store.upsert(mk('a', { state: 'idle' }));
    expect(await srv.closeSession('a')).toEqual({ how: 'killed' });
    expect(texts()).toEqual([['text', 'ledge-a', '/exit']]);
    expect(tmux.sent.at(-1)).toEqual(['kill', 'ledge-a']);
    // Kept on the session: a front that did not close it can still say « Fermée de force ».
    expect(store.get('a')).toMatchObject({ state: 'exited', closedHow: 'killed' });
    expect(logged()).toMatch(/close of a: killed \(.+\)/);
  });

  it('a close the agent leaves on its own marks nothing', async () => {
    await closing({ 'ledge-a': ['> '] });
    store.upsert(mk('a', { state: 'idle' }));
    expect(await srv.closeSession('a')).toEqual({ how: 'exit' });
    expect(store.get('a')!.state).toBe('exited');
    expect(store.get('a')).not.toHaveProperty('closedHow');
  });

  it('a session its close had to kill resumes on its own conversation', async () => {
    await closing({ 'ledge-a': ['> '] }, { leaves: false });
    store.upsert(mk('a', { state: 'idle', cwd: tmpdir(), agentSessionId: 'u-1' }));
    expect(await srv.closeSession('a')).toEqual({ how: 'killed' });
    // The kill leaves the agent's conversation id: the resume continues it, not a new one.
    expect(store.get('a')).toMatchObject({ state: 'exited', agentSessionId: 'u-1', closedHow: 'killed' });
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.resume', id: 'a' });
    await until(() => tmux.created.length > 0, 3000);
    expect(tmux.created.at(-1)!.command.slice(-2)).toEqual(['--resume', 'u-1']);
    // Started again: the forced close belongs to its previous life.
    await until(() => store.get('a')!.state !== 'exited', 3000);
    expect(store.get('a')).not.toHaveProperty('closedHow');
    c.close();
  });

  it('kills without typing when the prompt is never freed', async () => {
    await closing({ 'ledge-a': ['Running…'] });
    store.upsert(mk('a', { state: 'working' }));
    expect(await srv.closeSession('a')).toEqual({ how: 'killed' });
    expect(texts()).toEqual([]);
    expect(tmux.sent).toEqual([['keys', 'ledge-a', 'Escape'], ['kill', 'ledge-a']]);
    expect(store.get('a')).toMatchObject({ state: 'exited' });
  });

  it('a session that exits by itself during the close is closed, not killed', async () => {
    await closing({ 'ledge-a': ['Running…'] });
    store.upsert(mk('a', { state: 'working' }));
    const closed = srv.closeSession('a');
    await until(() => tmux.sent.length > 0, 3000);
    store.apply('a', { name: 'PaneGone', at: new Date().toISOString(), source: 'pane' });
    expect(await closed).toEqual({ how: 'exit' });
    expect(tmux.sent).toEqual([['keys', 'ledge-a', 'Escape']]);
  });

  it('closes an OMP session through omp.close', async () => {
    const closed: string[] = [];
    const omp = { close: async (id: string) => { closed.push(id); }, closeAll: async () => {}, catalog: async () => ({}) } as unknown as NonNullable<Parameters<typeof startServer>[0]['omp']>;
    await closing({}, { omp });
    store.upsert(mk('o', { tool: 'omp', backend: 'omp-rpc', tmuxSession: undefined, state: 'working' }));
    expect(await srv.closeSession('o')).toEqual({ how: 'exit' });
    expect(closed).toEqual(['o']);
    expect(store.get('o')).toMatchObject({ state: 'exited' });
    expect(tmux.sent).toEqual([]);
  });

  it('refuses a read-only, an exited and an already closing session', async () => {
    await closing({ 'ledge-a': ['> '] });
    store.upsert(mk('h', { source: 'hook_only', tmuxSession: undefined }));
    store.upsert(mk('x', { state: 'exited' }));
    store.upsert(mk('a', { state: 'idle' }));
    await expect(srv.closeSession('zz')).rejects.toMatchObject({ code: 'unknown_session' });
    await expect(srv.closeSession('h')).rejects.toMatchObject({ code: 'read_only' });
    await expect(srv.closeSession('x')).rejects.toMatchObject({ code: 'busy', message: 'the session has already exited' });
    const first = srv.closeSession('a');
    await expect(srv.closeSession('a')).rejects.toMatchObject({ code: 'busy', message: 'a close is already in progress' });
    expect(await first).toEqual({ how: 'exit' });
    expect(texts()).toEqual([['text', 'ledge-a', '/exit']]);
  });

  it('delivers nothing to a closing session', async () => {
    const history = new History({ dir: tmpDir() });
    await closing({ 'ledge-a': ['Running…'] }, { history });
    store.upsert(mk('a', { state: 'working' })); store.upsert(mk('b', { name: 'Pim', state: 'idle' }));
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.message', rid: 'r1', from: 'b', to: 'Otto', text: 'Salut' });
    expect(await c.next('message.ack', 3000)).toMatchObject({ outcome: 'queued' });
    const closed = srv.closeSession('a');
    await until(() => tmux.sent.length > 0, 3000);
    store.upsert({ ...store.get('a')!, state: 'idle' });
    expect(await closed).toEqual({ how: 'exit' });
    expect(texts().filter(t => t[1] === 'ledge-a')).toEqual([['text', 'ledge-a', '/exit']]);
    await until(() => history.items('b').some(i => i.kind === 'sent' && i.status === 'failed'), 3000);
    // The sender, free, is told its message never reached Otto.
    await until(() => texts().some(t => t[1] === 'ledge-b'), 3000);
    expect(texts().filter(t => t[1] === 'ledge-b')).toEqual([['text', 'ledge-b', expect.stringMatching(/^<ledge-notice to="Otto">Ledge n'a pas pu remettre ton message à Otto \(« Salut »\) : /)]]);
    c.close();
  });
});

describe('server: a seat tag its session does not carry (Atelier empty, 2026-11-05)', () => {
  const SEAT = 'advisor-lead@kernel';
  const rig = { seat: SEAT, name: 'kernel', role: 'advisor.lead' };
  /** Each Ledge tmux session's own OPENRIG_SESSION_NAME: a value, null (not set), or absent (cannot be read). */
  const withEnv = (own: Record<string, string | null>) => {
    const t = fakeTmux({});
    t.sessionEnv = async (name: string, variable: string) => (variable === 'OPENRIG_SESSION_NAME' && name in own ? own[name] : undefined);
    return t;
  };
  const event = () => ({ name: 'SessionStart' as const, at: T0, source: 'hook' as const });
  it('at start, a saved tag is dropped from an agent whose session only inherited it; real seats and unreadable ones keep theirs', async () => {
    await srv.close();
    store.upsert(mk('ec85', { name: 'Max', cwd: '/w/payment', rig }));                     // Desktop's launch, the seat from the server's env
    store.upsert(mk('8566', { name: 'Advisor-lead@kernel-2', rig }));                       // OpenRig's `ledge claude`: its own session carries it
    store.upsert(mk('q', { source: 'rig', tmuxSession: 'queue-worker@kernel', rig: { seat: 'queue-worker@kernel', name: 'kernel' } }));
    store.upsert(mk('gone', { rig }));                                                      // its tmux cannot say
    tmux = withEnv({ 'ledge-ec85': null, 'ledge-8566': SEAT });
    srv = await startServer({ store, tmux, port: 0 });
    await until(() => store.get('ec85')?.rig === undefined);
    expect(store.get('8566')?.rig).toEqual(rig);
    expect(store.get('q')?.rig?.seat).toBe('queue-worker@kernel');
    expect(store.get('gone')?.rig).toEqual(rig);
    // A front that refreshes reads Max without a seat: back to his project.
    const c = await connect({ port: srv.port });
    expect((await c.next('snapshot')).sessions.find(s => s.id === 'ec85')).not.toHaveProperty('rig');
    c.close();
  });
  it('at the next hook: an agent still claiming the seat its process inherited gets no tag; a real seat gets it', async () => {
    await srv.close();
    tmux = withEnv({ 'ledge-max': null, 'ledge-lead': SEAT });
    srv = await startServer({ store, tmux, port: 0 });
    store.upsert(mk('max', { name: 'Max' }));
    store.upsert(mk('lead', { name: 'Lead' }));
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.event', id: 'lead', event: event(), agent: 'claude', rigSeat: SEAT });
    c.send({ type: 'session.event', id: 'max', event: event(), agent: 'claude', rigSeat: SEAT });
    await until(() => store.get('lead')?.rig?.seat === SEAT);
    await new Promise(r => setTimeout(r, 200));
    expect(store.get('max')?.rig).toBeUndefined();
    // A tag saved by an older daemon goes at its next hook too, not only at start.
    store.upsert(mk('max', { name: 'Max', rig }));
    c.send({ type: 'session.event', id: 'max', event: event(), agent: 'claude', rigSeat: SEAT });
    await until(() => store.get('max')?.rig === undefined);
    c.close();
  });
  it('two checks answered in reverse order: only the latest counts, a late failed read never tags again', async () => {
    await srv.close();
    // Each read waits until the test answers it: the first ends unreadable after the second said « not carried ».
    const pending: ((v: string | null | undefined) => void)[] = [];
    tmux = fakeTmux({});
    tmux.sessionEnv = () => new Promise(r => { pending.push(r); });
    srv = await startServer({ store, tmux, port: 0 });
    store.upsert(mk('max', { name: 'Max' }));
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.event', id: 'max', event: event(), agent: 'claude', rigSeat: SEAT });
    await until(() => pending.length === 1);
    c.send({ type: 'session.event', id: 'max', event: event(), agent: 'claude', rigSeat: SEAT });
    await until(() => pending.length === 2);
    pending[1]!(null);
    await new Promise(r => setTimeout(r, 50));
    pending[0]!(undefined);
    await new Promise(r => setTimeout(r, 100));
    expect(store.get('max')?.rig).toBeUndefined();
    // Nor an answer for a session that changed meanwhile (resumed in another tmux session).
    c.send({ type: 'session.event', id: 'max', event: event(), agent: 'claude', rigSeat: SEAT });
    await until(() => pending.length === 3);
    store.upsert({ ...store.get('max')!, tmuxSession: 'ledge-max2' });
    pending[2]!(SEAT);
    await new Promise(r => setTimeout(r, 100));
    expect(store.get('max')?.rig).toBeUndefined();
    c.close();
  });
  it('a seat whose session cannot be read, or another source, is taken at its hook\'s word as before', async () => {
    await srv.close();
    tmux = withEnv({});
    srv = await startServer({ store, tmux, port: 0 });
    store.upsert(mk('a'));
    store.upsert(mk('h', { source: 'hook_only', tmuxSession: null }));
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.event', id: 'a', event: event(), agent: 'claude', rigSeat: SEAT });
    c.send({ type: 'session.event', id: 'h', event: event(), agent: 'claude', rigSeat: 'dev-back@ledge-dev' });
    await until(() => store.get('a')?.rig?.seat === SEAT && store.get('h')?.rig?.seat === 'dev-back@ledge-dev');
    c.close();
  });

  it('ignores hook events whose agent does not match the stored session tool (inherited LEDGE_SESSION)', async () => {
    store.upsert(mk('a', { tool: 'claude', state: 'working', agentSessionId: 'claude-conv-1' }));
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.event', id: 'a', agent: 'agy', event: { name: 'SessionStart', at: T0, source: 'hook', agentSessionId: 'agy-conv-99' } });
    c.send({ type: 'session.event', id: 'a', agent: 'agy', event: { name: 'Stop', at: T0, source: 'hook', text: 'agy reply', agentSessionId: 'agy-conv-99' } });
    await new Promise(r => setTimeout(r, 80));
    expect(store.get('a')?.agentSessionId).toBe('claude-conv-1');
    expect(store.get('a')?.state).toBe('working');
    expect(store.get('a')?.lastReply).toBeUndefined();
    c.close();
  });

  it('follows an agy session onto another conversation (/resume, /switch in its terminal): its hooks still count', async () => {
    store.upsert(mk('a', { tool: 'agy', state: 'working', agentSessionId: 'agy-conv-1' }));
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.event', id: 'a', agent: 'agy', event: { name: 'SessionStart', at: T0, source: 'hook', agentSessionId: 'agy-conv-2' } });
    c.send({ type: 'session.event', id: 'a', agent: 'agy', event: { name: 'Stop', at: T0, source: 'hook', text: 'reply on the new one', agentSessionId: 'agy-conv-2' } });
    await new Promise(r => setTimeout(r, 80));
    // The resume key follows the conversation the session is on now, and its turn is heard.
    expect(store.get('a')?.agentSessionId).toBe('agy-conv-2');
    expect(store.get('a')?.lastReply?.text).toBe('reply on the new one');
    c.close();
  });

  it('never keeps a stale agy edit beside a newer one of the same file, and drops a finished edit by its file', async () => {
    store.upsert(mk('a', { tool: 'agy', state: 'working' }));
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    const pre = (id: string, path: string, t: string) => c.send({ type: 'session.event', id: 'a', agent: 'agy', event: { name: 'PreToolUse', at: T0, source: 'hook', tool: 'edit_file', toolUseId: id, toolInput: { Path: path, Target: `old ${t}`, Replacement: `new ${t}` } } });
    pre('c1', '/a.js', '1');            // its PostToolUse is lost
    pre('c2', '/b.js', '2');
    pre('c3', '/a.js', '3');            // a later edit of /a.js: the stale one goes
    await until(() => srv.hookEdits('a').some(e => e.body.includes('new 3')));
    expect(srv.hookEdits('a')).toEqual([{ path: '/b.js', body: '- old 2\n+ new 2', tool: 'edit_file' }, { path: '/a.js', body: '- old 3\n+ new 3', tool: 'edit_file' }]);
    // A PostToolUse with no call id ends the edit of its own file, not the oldest edit of the tool.
    c.send({ type: 'session.event', id: 'a', agent: 'agy', event: { name: 'PostToolUse', at: T0, source: 'hook', tool: 'edit_file', toolInput: { Path: '/a.js' } } });
    await until(() => srv.hookEdits('a').length === 1);
    expect(srv.hookEdits('a')).toEqual([{ path: '/b.js', body: '- old 2\n+ new 2', tool: 'edit_file' }]);
    // A read of a file being edited ends nothing: its edit is still held once a later hook has been handled.
    c.send({ type: 'session.event', id: 'a', agent: 'agy', event: { name: 'PostToolUse', at: T0, source: 'hook', tool: 'view_file', toolInput: { Path: '/b.js' } } });
    pre('c4', '/d.js', '4');
    await until(() => srv.hookEdits('a').some(e => e.path === '/d.js'));
    expect(srv.hookEdits('a').map(e => e.path)).toEqual(['/b.js', '/d.js']);
    c.close();
  });

  it('tracks full agy edit_file PreToolUse inputs on hookEdits and clears them on PostToolUse, PaneGone, and delete', async () => {
    store.upsert(mk('a', { tool: 'agy', state: 'working' }));
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.event', id: 'a', agent: 'agy', event: { name: 'PreToolUse', at: T0, source: 'hook', tool: 'edit_file', toolUseId: 'c1', toolInput: { Path: '/a.js', Target: 'old1', Replacement: 'new1' } } });
    c.send({ type: 'session.event', id: 'a', agent: 'agy', event: { name: 'PreToolUse', at: T0, source: 'hook', tool: 'edit_file', toolUseId: 'c2', toolInput: { Path: '/b.js', Target: 'old2', Replacement: 'new2' } } });
    await until(() => srv.hookEdits('a').length === 2);
    expect(srv.hookEdits('a')).toEqual([
      { path: '/a.js', body: '- old1\n+ new1', tool: 'edit_file' },
      { path: '/b.js', body: '- old2\n+ new2', tool: 'edit_file' }
    ]);
    c.send({ type: 'session.event', id: 'a', agent: 'agy', event: { name: 'PostToolUse', at: T0, source: 'hook', tool: 'edit_file', toolUseId: 'c1' } });
    await until(() => srv.hookEdits('a').length === 1);
    expect(srv.hookEdits('a')).toEqual([{ path: '/b.js', body: '- old2\n+ new2', tool: 'edit_file' }]);
    // PaneGone applied directly via store.apply (e.g. from the poller) also clears agyEdits.
    store.apply('a', { name: 'PaneGone', at: T0, source: 'daemon' });
    expect(srv.hookEdits('a')).toEqual([]);
    // Deleting a session clears agyEdits too.
    store.upsert(mk('b', { tool: 'agy', state: 'working' }));
    c.send({ type: 'session.event', id: 'b', agent: 'agy', event: { name: 'PreToolUse', at: T0, source: 'hook', tool: 'write_file', toolUseId: 'c3', toolInput: { Path: '/c.js', Content: 'hi' } } });
    await until(() => srv.hookEdits('b').length === 1);
    store.remove('b');
    expect(srv.hookEdits('b')).toEqual([]);
    c.close();
  });

  describe('agy: nothing typed for what was not read whole', () => {
    const fx = (n: string) => readFileSync(new URL(`./fixtures/panes/agy-${n}.txt`, import.meta.url), 'utf8');
    const full = ['date +%Y', ...Array.from({ length: 29 }, (_, i) => `echo ligne ${i + 1}`)].join('\n');
    const shown = 'date +%Y\necho ligne 1\necho ligne 2\necho ligne 3\n⋯ (26 lines hidden)';
    let pane = ''; let sent: string[] = [];
    const start = async () => {
      await srv.close();
      sent = [];
      srv = await startServer({ store, tmux: { ...tmux, async capture() { return pane; }, async sendText(_s: string, t: string) { sent.push(t); pane = fx('rest-ask').replace(/^>\s*$/m, `> ${t}`); }, async sendKeys(_s: string, k: string[]) { sent.push(...k); pane = fx('rest-ask'); } } as typeof tmux, port: 0, untilMs: 50, verify: { intervalMs: 5, attempts: 10 } });
      store.upsert(mk('a', { tool: 'agy', state: 'working' }));
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      return c;
    };
    const hook = (c: Awaited<ReturnType<typeof connect>>, name: 'PreToolUse' | 'PostToolUse', toolUseId: string, CommandLine: string) => c.send({ type: 'session.event', id: 'a', agent: 'agy', event: { name, at: T0, source: 'hook', tool: 'run_command', toolUseId, toolInput: { CommandLine } } });
    const asks = (text: string) => store.upsert(mk('a', { tool: 'agy', state: 'waiting_permission', pending: { kind: 'permission', text, source: 'pane' } }));

    it.each(['accept', 'always'] as const)('« %s » is refused on a command with hidden lines no hook gives whole; « deny » is typed', async decision => {
      const c = await start(); pane = fx('164-command-hidden-lines'); asks(shown);
      const err = c.next('error');
      c.send({ type: 'session.decide', id: 'a', decision });
      expect((await err).code).toBe('no_prompt');
      expect(sent).toEqual([]);
      expect(store.get('a')?.pending?.text).toBe(shown);
      c.send({ type: 'session.decide', id: 'a', decision: 'deny' });
      await until(() => store.get('a')?.pending === undefined);
      expect(sent).toEqual(['4']);
      c.close();
    });
    it('the whole command from its hook is approved; not once another held command could be the one on screen', async () => {
      const c = await start(); pane = fx('164-command-hidden-lines');
      hook(c, 'PreToolUse', 'c1', full); await until(() => srv.hookCommands('a').length === 1);
      asks(full);
      c.send({ type: 'session.decide', id: 'a', decision: 'accept' });
      await until(() => store.get('a')?.pending === undefined);
      expect(sent).toEqual(['1']);
      pane = fx('164-command-hidden-lines');
      hook(c, 'PreToolUse', 'c2', full.replace('ligne 29', 'autre')); await until(() => srv.hookCommands('a').length === 2);
      asks(full);
      for (const decision of ['accept', 'deny'] as const) {
        const err = c.next('error');
        c.send({ type: 'session.decide', id: 'a', decision });
        expect((await err).code).toBe('no_prompt');
      }
      expect(sent).toEqual(['1']);
      c.close();
    });
    it('holds a command until it is done or its turn ends, and says when the hook cut it', async () => {
      const c = await start();
      hook(c, 'PreToolUse', 'c1', 'date'); hook(c, 'PreToolUse', 'c2', 'x'.repeat(8000));
      await until(() => srv.hookCommands('a').length === 2);
      expect(srv.hookCommands('a').map(h => h.whole)).toEqual([true, false]);
      hook(c, 'PostToolUse', 'c1', 'date'); await until(() => srv.hookCommands('a').length === 1);
      c.send({ type: 'session.event', id: 'a', agent: 'agy', event: { name: 'Stop', at: T0, source: 'hook' } });
      await until(() => srv.hookCommands('a').length === 0);
      hook(c, 'PreToolUse', 'c3', 'date'); await until(() => srv.hookCommands('a').length === 1);
      store.remove('a');
      expect(srv.hookCommands('a')).toEqual([]);
      c.close();
    });
    it('a subagent is refused on the panel that shows « 2. No, deny »; on other choices or another request nothing answers and the request stays', async () => {
      await srv.close(); sent = [];
      const ask = { kind: 'permission' as const, text: 'self: File Writer: Create(Write: /tmp/agylot1-essai.txt)', noAlways: true as const, noNote: true as const, source: 'pane' as const };
      let panel = fx('164-subagent-panel');
      srv = await startServer({ store, tmux: { ...tmux,
        async capture(_s: string, lines: number) { return pane.replace(/\s+$/g, '').split('\n').slice(-lines).join('\n'); },
        async sendText(_s: string, t: string) { sent.push(t); pane = fx('rest-ask'); },
        async sendKeys(_s: string, k: string[]) { sent.push(...k); if (k[0] === 'M-j') pane = panel; } } as typeof tmux, port: 0, untilMs: 50, verify: { intervalMs: 5, attempts: 10 } });
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      pane = fx('164-subagent-create'); store.upsert(mk('a', { tool: 'agy', state: 'waiting_permission', pending: ask }));
      c.send({ type: 'session.decide', id: 'a', decision: 'deny' });
      await until(() => store.get('a')?.pending === undefined);
      expect(sent).toEqual(['M-j', '2', 'Escape']);
      const right = panel;
      for (const other of [
        right.replace('2. No, deny', '2. Yes, and always allow non-workspace access'),
        right.replace('main › self: File Writer', 'main › self: Command Runner'),
        right.replace('      Write: /tmp/agylot1-essai.txt', '      Write: /tmp/other.txt')
      ]) {
        sent = []; panel = other;
        pane = fx('164-subagent-create'); store.upsert(mk('a', { tool: 'agy', state: 'waiting_permission', pending: ask }));
        const err = c.next('error');
        c.send({ type: 'session.decide', id: 'a', decision: 'deny' });
        expect((await err).code).toBe('no_prompt');
        expect(sent).toEqual(['M-j']);
        expect(store.get('a')?.pending?.text).toBe(ask.text);
      }
      c.close();
    });
    const UNREAD = { kind: 'question' as const, text: 'Approve McpTool: search/get', noAlways: true as const, noNote: true as const, source: 'pane' as const, terminal: { why: 'unread' as const, asks: 'permission' as const, alert: 'a1' } };
    const CUT = { kind: 'permission' as const, text: shown, noAlways: true as const, noNote: true as const, source: 'pane' as const, terminal: { why: 'cut' as const, asks: 'permission' as const, hidden: 26 } };
    it('no key for an unread request, whatever a front sends, even over a window it could read', async () => {
      const c = await start();
      for (const screen of ['164-mcp', 'rest-ask', '164-subagent']) for (const m of [
        ...(['accept', 'deny', 'always'] as const).map(decision => ({ type: 'session.decide' as const, id: 'a', decision })),
        { type: 'session.decide' as const, id: 'a', decision: 'accept' as const, expect: { kind: UNREAD.kind, text: UNREAD.text } },
        ...['1', 'yes'].map(text => ({ type: 'session.reply' as const, id: 'a', text }))
      ]) {
        pane = fx(screen); store.upsert(mk('a', { tool: 'agy', state: 'waiting_permission', pending: UNREAD }));
        const err = c.next('error'); c.send(m);
        expect((await err).code, JSON.stringify(m)).toBe('not_offered');
      }
      expect(sent).toEqual([]); expect(store.get('a')?.pending).toEqual(UNREAD); expect(store.get('a')?.state).toBe('waiting_permission');
      c.close();
    });
    it('a cut command is only refused, and its card says how it ended', async () => {
      const c = await start(); pane = fx('164-command-hidden-lines');
      store.upsert(mk('a', { tool: 'agy', state: 'waiting_permission', pending: CUT }));
      for (const m of [{ type: 'session.decide' as const, id: 'a', decision: 'accept' as const }, { type: 'session.decide' as const, id: 'a', decision: 'always' as const }, { type: 'session.reply' as const, id: 'a', text: '1' }]) {
        const err = c.next('error'); c.send(m); expect((await err).code).toBe('not_offered');
      }
      expect(sent).toEqual([]);
      c.send({ type: 'session.decide', id: 'a', decision: 'deny' });
      await until(() => store.get('a')?.pending === undefined);
      expect(sent).toEqual(['4']);
      c.close();
    });
    it('hides the alert it names, and refuses another', async () => {
      const c = await start(); pane = fx('rest-ask');
      store.upsert(mk('a', { tool: 'agy', state: 'waiting_permission', pending: UNREAD }));
      const err = c.next('error'); c.send({ type: 'session.alert.hide', id: 'a', alert: 'a0' });
      expect((await err).code).toBe('stale'); expect(store.get('a')?.pending).toEqual(UNREAD);
      c.send({ type: 'session.alert.hide', id: 'a', alert: 'a1' });
      await until(() => store.get('a')?.pending === undefined);
      expect(sent).toEqual([]);
      c.close();
    });
    it('a reply with no request known is not typed into a window: a digit in it would answer', async () => {
      const c = await start(); pane = fx('164-mcp').replace(/^MCP$/m, 'Something new');
      const err = c.next('error');
      c.send({ type: 'session.reply', id: 'a', text: '1' });
      expect((await err).code).toBe('not_taken');
      expect(sent).toEqual([]);
      pane = fx('rest-ask');
      c.send({ type: 'session.reply', id: 'a', text: 'hello' });
      await until(() => sent.length === 2);
      expect(sent).toEqual(['hello', 'Enter']);
      c.close();
    });
  });

  it('decides on a headless tall agy edit dialog without failing STALE when the pane matches the full diff', async () => {
    const tall = readFileSync(new URL('./fixtures/panes/agy-permission-edit-tall.txt', import.meta.url), 'utf8');
    const headless = tall.split('\n').filter((_, i) => i !== 2).join('\n');
    const rest = readFileSync(new URL('./fixtures/panes/agy-rest-ask.txt', import.meta.url), 'utf8');
    const matchingBody = [
      '-   set(key, value) {',
      '-     this.map.set(key, { value, expires: this.now() + this.ttlMs });',
      '-     if (this.map.size > this.max) {',
      '-       const oldest = this.map.keys().next().value;',
      '-       this.map.delete(oldest);',
      '-     const e = this.map.get(key);',
      '-     if (e.expires <= this.now()) {',
      '-       this.map.delete(key);',
      '-       return undefined;',
      '-     }',
      '+   set(key, value, options) {',
      '+     const now = this.now();',
      '+     const ttl = options?.ttlMs ?? this.ttlMs;',
      '+     const expires = ttl === 0 ? Infinity : now + ttl;',
      '+ ',
      '+     if (this.map.has(key)) {',
      '+       this.map.delete(key);',
      '+     } else if (this.map.size >= this.max) {',
      '+       this.#purgeExpired(now);',
      '+       while (this.map.size >= this.max && this.map.size > 0) {',
      '+         const oldest = this.map.keys().next().value;',
      '+         this.map.delete(oldest);',
      '+       }',
      '+     }',
      '+ ',
      '+     if (this.max > 0) {',
      '+       this.map.set(key, { value, expires });',
      '+     const e = this.#getAlive(key);',
      '+     this.map.delete(key);',
      '+     this.map.set(key, e);'
    ].join('\n');
    await srv.close();
    let pane = headless;
    const sent: string[] = [];
    const customTmux = {
      ...tmux,
      async capture() { return pane; },
      async sendText(_s: string, t: string) { sent.push(t); pane = rest; }
    } as typeof tmux;
    srv = await startServer({ store, tmux: customTmux, port: 0, verify: { intervalMs: 5, attempts: 10 } });
    // The request a headless dialog gets comes from the edit its PreToolUse held (the poller offers nothing else).
    const lines = (sign: string) => matchingBody.split('\n').filter(l => l.startsWith(sign)).map(l => l.slice(2)).join('\n');
    const hold = (c: Awaited<ReturnType<typeof connect>>, id: string, path: string) => c.send({ type: 'session.event', id: 'a', agent: 'agy', event: { name: 'PreToolUse', at: T0, source: 'hook', tool: 'edit_file', toolUseId: id, toolInput: { Path: path, Target: lines('-'), Replacement: lines('+') } } });
    store.upsert(mk('a', { tool: 'agy', state: 'working' }));
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    hold(c, 'e1', '/home/dev/demo/src/cache.js');
    await until(() => srv.hookEdits('a').length === 1);
    // As the poller offers it: no tool on the request, the daemon takes it from the held edit.
    const pending = { kind: 'diff' as const, text: 'Edit /home/dev/demo/src/cache.js', body: srv.hookEdits('a')[0]!.body, source: 'pane' as const };
    store.upsert(mk('a', { tool: 'agy', state: 'waiting_permission', pending }));
    c.send({ type: 'session.decide', id: 'a', decision: 'accept' });
    await until(() => store.get('a')?.pending === undefined);
    expect(sent).toEqual(['1']);
    // A deny on the same headless dialog is typed too, after the same checks.
    pane = headless;
    store.upsert(mk('a', { tool: 'agy', state: 'waiting_permission', pending }));
    c.send({ type: 'session.decide', id: 'a', decision: 'deny' });
    await until(() => store.get('a')?.pending === undefined);
    expect(sent).toEqual(['1', '2']);
    sent.length = 0; sent.push('1');
    // A different headless edit on screen is still refused as stale.
    pane = headless.replace('set(key, value, options)', 'otherFn(options)');
    store.upsert(mk('a', { tool: 'agy', state: 'waiting_permission', pending }));
    const err = c.next('error');
    c.send({ type: 'session.decide', id: 'a', decision: 'accept' });
    expect((await err).code).toBe('stale');
    expect(sent).toEqual(['1']);
    // Two identical edits of two files held (a rename across files): the headless dialog could be either, the key would
    // answer the other one, so nothing is typed.
    pane = headless;
    hold(c, 'e2', '/home/dev/demo/src/other.js');
    await until(() => srv.hookEdits('a').length === 2);
    store.upsert(mk('a', { tool: 'agy', state: 'waiting_permission', pending }));
    const twice = c.next('error');
    c.send({ type: 'session.decide', id: 'a', decision: 'accept' });
    expect((await twice).code).toBe('no_prompt');
    expect(sent).toEqual(['1']);
    c.close();
  });
});
