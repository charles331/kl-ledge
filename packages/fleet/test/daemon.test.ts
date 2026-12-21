// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import WebSocket from 'ws';
import { createMockDaemon, fakeSession, T0 } from './mockDaemon';
import { createDaemonClient } from '../src/client';
import { daemonStore, attachClient, THREAD_MAX } from '../src/store';
import { createTokenSource, type TokenRead } from '../src/token';

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
let mock: Awaited<ReturnType<typeof createMockDaemon>>;
beforeEach(async () => { daemonStore.reset(); mock = await createMockDaemon(); });
afterEach(async () => { await mock.close(); });

describe('daemon client + store', () => {
  it('loads the snapshot, applies updates and removals in stable order', async () => {
    mock.sessions.set('a', fakeSession('a')); mock.sessions.set('b', fakeSession('b', { name: 'Pim', startedAt: '2026-10-09T18:01:00.000Z' }));
    const client = createDaemonClient({ url: mock.url, WebSocketImpl: WebSocket as never });
    const detach = attachClient(client); client.connect();
    await sleep(100);
    expect(daemonStore.getState().status).toBe('open');
    expect(daemonStore.getState().sessions.map(s => s.id)).toEqual(['a', 'b']);
    mock.upsert(fakeSession('a', { state: 'waiting_permission', pending: { kind: 'permission', text: 'npm test', source: 'hook' } }));
    await sleep(50);
    expect(daemonStore.getState().sessions.map(s => s.id)).toEqual(['a', 'b']);
    expect(daemonStore.getState().byId.get('a')?.state).toBe('waiting_permission');
    mock.remove('a'); await sleep(50);
    expect(daemonStore.getState().sessions.map(s => s.id)).toEqual(['b']);
    mock.preview('b', ['x', 'y']); await sleep(50);
    expect(daemonStore.getState().previews.get('b')).toEqual(['x', 'y']);
    detach(); client.close();
  });

  it('says client.hello first, naming the late thread item kinds it reads; an older daemon\'s refusal of it reaches no one', async () => {
    const client = createDaemonClient({ url: mock.url, WebSocketImpl: WebSocket as never });
    const detach = attachClient(client); client.connect(); await sleep(100);
    expect(mock.received[0]).toEqual({ type: 'client.hello', thread: ['shell'] });
    const seen: string[] = []; const off = client.onMessage(m => seen.push(m.type));
    mock.refuse('invalid message', undefined, 'client.hello'); await sleep(50);
    expect(seen).toEqual([]);
    expect(daemonStore.getState().lastError).toBeNull();
    off(); detach(); client.close();
  });

  it('an archived session leaves sessions for archived, and comes back on restore', async () => {
    mock.sessions.set('a', fakeSession('a')); mock.sessions.set('b', fakeSession('b', { archivedAt: '2026-10-09T19:00:00.000Z' })); mock.sessions.set('c', fakeSession('c', { archivedAt: '2026-10-09T20:00:00.000Z' }));
    const client = createDaemonClient({ url: mock.url, WebSocketImpl: WebSocket as never });
    const detach = attachClient(client); client.connect(); await sleep(100);
    expect(daemonStore.getState().sessions.map(s => s.id)).toEqual(['a']);
    expect(daemonStore.getState().archived.map(s => s.id)).toEqual(['c', 'b']);
    expect(daemonStore.getState().byId.size).toBe(3);
    mock.upsert(fakeSession('a', { archivedAt: '2026-10-09T21:00:00.000Z' })); await sleep(50);
    expect(daemonStore.getState().sessions).toEqual([]);
    expect(daemonStore.getState().archived.map(s => s.id)).toEqual(['a', 'c', 'b']);
    mock.upsert(fakeSession('a')); await sleep(50);
    expect(daemonStore.getState().sessions.map(s => s.id)).toEqual(['a']);
    expect(daemonStore.getState().archived.map(s => s.id)).toEqual(['c', 'b']);
    detach(); client.close();
  });

  it('reports unreachable, reconnects with backoff and reloads the snapshot', async () => {
    const client = createDaemonClient({ url: mock.url, WebSocketImpl: WebSocket as never, minBackoffMs: 50, maxBackoffMs: 100 });
    const statuses: string[] = []; client.onStatus(s => statuses.push(s));
    attachClient(client); client.connect(); await sleep(80);
    const port = mock.port; await mock.close(); await sleep(80);
    expect(daemonStore.getState().status).toBe('unreachable');
    mock = await createMockDaemon({ port }); mock.sessions.set('z', fakeSession('z'));
    await sleep(300);
    expect(daemonStore.getState().status).toBe('open');
    expect(daemonStore.getState().sessions.map(s => s.id)).toEqual(['z']);
    expect(statuses).toContain('unreachable');
    client.close();
  });

  it('connect() after a drop says « connecting » at once, until the socket opens (or drops again)', async () => {
    const client = createDaemonClient({ url: mock.url, WebSocketImpl: WebSocket as never, minBackoffMs: 5000, maxBackoffMs: 5000 });
    client.connect(); await sleep(80);
    const port = mock.port; await mock.close(); await sleep(80);
    expect(client.status()).toBe('unreachable');
    mock = await createMockDaemon({ port });
    const statuses: string[] = []; client.onStatus(s => statuses.push(s));
    client.connect();
    expect(client.status()).toBe('connecting');
    await sleep(100);
    expect(client.status()).toBe('open');
    expect(statuses).toEqual(['connecting', 'open']);
    client.close();
  });

  it('sends client messages as JSON the daemon can parse', async () => {
    const client = createDaemonClient({ url: mock.url, WebSocketImpl: WebSocket as never });
    client.connect(); await sleep(80);
    client.send({ type: 'session.decide', id: 'a', decision: 'accept' }); await sleep(50);
    expect(mock.received).toEqual([{ type: 'client.hello', thread: ['shell'] }, { type: 'session.decide', id: 'a', decision: 'accept' }]);
    client.close();
  });

  it('answers repos.inspect from repoInfo, an unknown path existing on main', async () => {
    mock.repoInfo.set('/w/gone', { path: '/w/gone', exists: false, branch: null });
    const client = createDaemonClient({ url: mock.url, WebSocketImpl: WebSocket as never });
    const got: unknown[] = []; client.onMessage(m => { if (m.type === 'repos.info') got.push(m); });
    client.connect(); await sleep(80);
    client.send({ type: 'repos.inspect', requestId: 'r', paths: ['/w/a', '/w/gone'] }); await sleep(50);
    expect(got).toEqual([{ type: 'repos.info', requestId: 'r', repos: [{ path: '/w/a', exists: true, branch: 'main' }, { path: '/w/gone', exists: false, branch: null }] }]);
    client.close();
  });

  it('answers repos.scan from found, empty by default', async () => {
    const client = createDaemonClient({ url: mock.url, WebSocketImpl: WebSocket as never });
    const got: unknown[] = []; client.onMessage(m => { if (m.type === 'repos.found') got.push(m); });
    client.connect(); await sleep(80);
    client.send({ type: 'repos.scan', requestId: 's1' }); await sleep(50);
    mock.found.push({ path: '/w/ledge', branch: 'main', remote: 'github.com/paradow/ledge' }, { path: '/w/new', branch: null });
    client.send({ type: 'repos.scan', requestId: 's2' }); await sleep(50);
    expect(got).toEqual([
      { type: 'repos.found', requestId: 's1', repos: [], truncated: false },
      { type: 'repos.found', requestId: 's2', repos: [{ path: '/w/ledge', branch: 'main', remote: 'github.com/paradow/ledge' }, { path: '/w/new', branch: null }], truncated: false }
    ]);
    client.close();
  });

  it('answers folder.list from folders, with error not found for an unknown path', async () => {
    mock.folders.set('/w', { entries: ['a', 'b'], repos: [{ name: 'a', branch: 'dev' }] });
    const client = createDaemonClient({ url: mock.url, WebSocketImpl: WebSocket as never });
    const got: unknown[] = []; client.onMessage(m => { if (m.type === 'folder.listing') got.push(m); });
    client.connect(); await sleep(80);
    client.send({ type: 'folder.list', path: '/w', requestId: 'q' }); client.send({ type: 'folder.list', path: '/nope', requestId: 'q2' }); await sleep(50);
    expect(got).toEqual([{ type: 'folder.listing', requestId: 'q', path: '/w', parent: '/', entries: ['a', 'b'], repos: [{ name: 'a', branch: 'dev' }] }, { type: 'folder.listing', requestId: 'q2', path: '/nope', parent: null, entries: [], error: 'not found' }]);
    client.close();
  });

  it('ignores a stale socket close after close() then connect()', async () => {
    const client = createDaemonClient({ url: mock.url, WebSocketImpl: WebSocket as never, minBackoffMs: 30, maxBackoffMs: 60 });
    const statuses: string[] = []; client.onStatus(s => statuses.push(s));
    client.connect(); await sleep(80);
    client.close(); client.connect(); await sleep(250);
    expect(client.status()).toBe('open');
    expect(statuses).not.toContain('unreachable');
    expect(mock.clientCount).toBe(1);
    client.close();
  });

  it('keeps the recents and the launcher command from the snapshot, follows recents updates, and counts launched answers', async () => {
    const recents = [{ cwd: '/w/api-gateway', project: 'api-gateway', lastAt: '2026-10-10T09:00:00.000Z' }];
    mock.extras.recents = recents; mock.extras.launcher = ['/usr/bin/node', '/opt/ledge/cli.js'];
    const client = createDaemonClient({ url: mock.url, WebSocketImpl: WebSocket as never });
    mock.options.autoLaunch = true;
    const detach = attachClient(client); client.connect(); await sleep(100);
    expect(daemonStore.getState().recents).toEqual(recents);
    expect(daemonStore.getState().launcher).toEqual(['/usr/bin/node', '/opt/ledge/cli.js']);
    expect(daemonStore.getState().lastLaunched).toBeNull();
    const more = [{ cwd: '/w/two', project: 'two', lastAt: '2026-10-10T10:00:00.000Z' }, ...recents];
    mock.recents(more); await sleep(50);
    expect(daemonStore.getState().recents).toEqual(more);
    client.send({ type: 'session.launch', tool: 'claude', cwd: '/w/two' }); await sleep(50);
    // The mock answers a launch itself: a starting session, then session.launched.
    expect(daemonStore.getState().lastLaunched).toEqual({ id: 'launch-1', seq: 1 });
    expect(daemonStore.getState().byId.get('launch-1')).toMatchObject({ state: 'starting', cwd: '/w/two', source: 'launcher' });
    mock.launched(fakeSession('n2', { name: 'Nova', state: 'starting' })); await sleep(50);
    expect(daemonStore.getState().lastLaunched).toEqual({ id: 'n2', seq: 2 });
    // An older daemon's snapshot: no recents, no launcher.
    daemonStore.apply({ type: 'snapshot', sessions: [] });
    expect(daemonStore.getState().recents).toEqual([]); expect(daemonStore.getState().launcher).toBeNull();
    detach(); client.close();
  });

  it('counts folder listings, an error one included, without touching the sessions or the launch error', () => {
    daemonStore.reset();
    daemonStore.apply({ type: 'folder.listing', path: '/w', parent: '/', entries: ['api'] });
    expect(daemonStore.getState().lastListing).toEqual({ path: '/w', parent: '/', entries: ['api'], seq: 1 });
    daemonStore.apply({ type: 'folder.listing', path: '~/nope', parent: null, entries: [], error: 'no such folder' });
    expect(daemonStore.getState().lastListing).toMatchObject({ error: 'no such folder', seq: 2 });
    expect(daemonStore.getState().lastError).toBeNull();
  });

  it('leaves the open state synchronously on a plain close()', async () => {
    const client = createDaemonClient({ url: mock.url, WebSocketImpl: WebSocket as never });
    const statuses: string[] = []; client.onStatus(s => statuses.push(s));
    attachClient(client); client.connect(); await sleep(80);
    expect(daemonStore.getState().status).toBe('open');
    client.close();
    expect(client.status()).not.toBe('open');
    expect(daemonStore.getState().status).toBe('connecting');
    expect(statuses).toEqual(['open', 'connecting']);
    await sleep(100);
    expect(client.status()).toBe('connecting');
  });

  it('keeps a session thread, updates its items in place, ignores items of a thread it never loaded, forgets removed ones', () => {
    daemonStore.reset();
    const at = '2026-10-13T10:00:00.000Z';
    daemonStore.apply({ type: 'snapshot', sessions: [fakeSession('a'), fakeSession('b')] });
    daemonStore.apply({ type: 'session.thread.item', id: 'b', item: { kind: 'prompt', id: 'p1', at, turn: 1, text: 'x' } });
    expect(daemonStore.getState().threads.has('b')).toBe(false);
    daemonStore.apply({ type: 'session.thread', id: 'a', items: [{ kind: 'prompt', id: 'p1', at, turn: 1, text: 'Lance les tests' }, { kind: 'tool', id: 'toolu_1', at, turn: 1, tool: 'Bash', label: 'Bash · pnpm test', status: 'running', files: [] }] });
    daemonStore.apply({ type: 'session.thread.item', id: 'a', item: { kind: 'tool', id: 'toolu_1', at, turn: 1, tool: 'Bash', label: 'Bash · pnpm test', status: 'success', output: 'ok', files: [] } });
    daemonStore.apply({ type: 'session.thread.item', id: 'a', item: { kind: 'reply', id: 'r1', at, turn: 1, text: 'Fini' } });
    const thread = daemonStore.getState().threads.get('a')!;
    expect(thread.map(i => i.id)).toEqual(['p1', 'toolu_1', 'r1']);
    expect(thread[1]).toMatchObject({ status: 'success', output: 'ok' });
    // A thread for a session that vanished meanwhile is kept harmlessly until its removal arrives.
    daemonStore.apply({ type: 'session.thread', id: 'gone', items: [] });
    daemonStore.apply({ type: 'session.removed', id: 'gone' });
    daemonStore.apply({ type: 'session.removed', id: 'a' });
    expect(daemonStore.getState().threads.size).toBe(0);
    daemonStore.apply({ type: 'session.thread', id: 'b', items: [] });
    daemonStore.apply({ type: 'snapshot', sessions: [fakeSession('b')] });
    expect(daemonStore.getState().threads.size).toBe(0);
  });

  it('keeps the thread of a session frozen by keepStale across fleet snapshots, until it comes back live (R10)', () => {
    daemonStore.reset();
    const at = '2026-10-13T10:00:00.000Z';
    const item = { kind: 'prompt' as const, id: 'p1', at, turn: 1, text: 'Vérifie le tunnel' };
    daemonStore.apply({ type: 'snapshot', sessions: [fakeSession('devbox:nova'), fakeSession('local:otto')] });
    daemonStore.apply({ type: 'session.thread', id: 'devbox:nova', items: [item] });
    daemonStore.apply({ type: 'session.thread', id: 'local:otto', items: [item] });
    // Devbox falls: the fleet republishes its sessions frozen; only live threads are dropped (they are asked again).
    daemonStore.apply({ type: 'snapshot', sessions: [fakeSession('devbox:nova', { offline: true }), fakeSession('local:otto')] });
    expect([...daemonStore.getState().threads.keys()]).toEqual(['devbox:nova']);
    daemonStore.apply({ type: 'snapshot', sessions: [fakeSession('devbox:nova', { offline: true }), fakeSession('local:otto')] });
    expect(daemonStore.getState().threads.get('devbox:nova')).toEqual([item]);
    // Devbox is back: its fresh snapshot replaces the frozen one, thread included.
    daemonStore.apply({ type: 'snapshot', sessions: [fakeSession('devbox:nova'), fakeSession('local:otto')] });
    expect(daemonStore.getState().threads.size).toBe(0);
  });

  it('drops the frozen thread of a session the fleet no longer publishes', () => {
    daemonStore.reset();
    const at = '2026-10-13T10:00:00.000Z';
    daemonStore.apply({ type: 'snapshot', sessions: [fakeSession('devbox:nova', { offline: true })] });
    daemonStore.apply({ type: 'session.thread', id: 'devbox:nova', items: [{ kind: 'prompt', id: 'p1', at, turn: 1, text: 'x' }] });
    daemonStore.apply({ type: 'snapshot', sessions: [] });   // the machine was removed from the list
    expect(daemonStore.getState().threads.size).toBe(0);
  });
  it('keeps the last 20 errors with their request, in order', () => {
    daemonStore.reset();
    for (let i = 1; i <= 25; i++) daemonStore.apply({ type: 'error', id: 'a', message: `e${i}`, ...(i % 2 ? { request: 'session.reply' } : {}) });
    const { errors, lastError } = daemonStore.getState();
    expect(errors.map(e => e.message)).toEqual(Array.from({ length: 20 }, (_, i) => `e${i + 6}`));
    expect(errors[0]).toEqual({ id: 'a', message: 'e6', seq: 6 });
    expect(lastError).toEqual({ id: 'a', message: 'e25', seq: 25, request: 'session.reply' });
  });
  it('keeps an error\'s code', () => {
    daemonStore.reset();
    daemonStore.apply({ type: 'error', id: 'a', message: 'denied, but the note could not be typed', request: 'session.decide', code: 'note_not_typed' });
    expect(daemonStore.getState().lastError).toEqual({ id: 'a', message: 'denied, but the note could not be typed', seq: 1, request: 'session.decide', code: 'note_not_typed' });
  });
});

describe('daemon token', () => {
  const T = 'a'.repeat(64), WRONG = 'b'.repeat(64);
  /** Replaces the plain mock with one that requires the token. */
  const authed = async (token = T, port?: number) => { await mock.close(); mock = await createMockDaemon({ token, port }); };
  const fixed = (r: TokenRead) => vi.fn(async () => r);

  it('without a source nothing changes: the socket is opened with the url alone', async () => {
    const args: unknown[][] = [];
    function Recording(...a: unknown[]) { args.push(a); return new (WebSocket as unknown as new (...x: unknown[]) => WebSocket)(...a); }
    const client = createDaemonClient({ url: mock.url, WebSocketImpl: Recording as never });
    client.connect();
    await vi.waitFor(() => expect(client.status()).toBe('open'));
    expect(args).toEqual([[mock.url]]);
    expect(mock.handshakes).toEqual([[]]);
    client.close();
  });

  it('presents the token as a subprotocol', async () => {
    await authed(); mock.sessions.set('a', fakeSession('a'));
    const client = createDaemonClient({ url: mock.url, token: createTokenSource(fixed({ kind: 'token', token: T })), WebSocketImpl: WebSocket as never });
    const detach = attachClient(client); client.connect();
    await vi.waitFor(() => expect(daemonStore.getState().sessions.map(s => s.id)).toEqual(['a']));
    expect(client.status()).toBe('open');
    expect(mock.handshakes).toEqual([[`ledge.${T}`]]);
    detach(); client.close();
  });

  it('stays unreachable and opens nothing while the token is absent', async () => {
    await authed();
    const source = createTokenSource(fixed({ kind: 'absent' }));
    const client = createDaemonClient({ url: mock.url, token: source, WebSocketImpl: WebSocket as never });
    client.connect(); await sleep(300);
    expect(client.status()).toBe('unreachable');
    expect(mock.handshakes).toHaveLength(0);
    expect(source.missing()).toBe(true);
    client.close();
  });

  it('an unavailable token is unreachable but not missing', async () => {
    await authed();
    const source = createTokenSource(fixed({ kind: 'unavailable' }));
    const client = createDaemonClient({ url: mock.url, token: source, WebSocketImpl: WebSocket as never });
    client.connect();
    await vi.waitFor(() => expect(client.status()).toBe('unreachable'));
    expect(mock.handshakes).toHaveLength(0);
    expect(source.missing()).toBe(false);
    client.close();
  });

  it('re-reads the token after a failed connection', async () => {
    await authed();
    let n = 0;
    const read = vi.fn(async (): Promise<TokenRead> => ({ kind: 'token', token: n++ === 0 ? WRONG : T }));
    const client = createDaemonClient({ url: mock.url, token: createTokenSource(read), WebSocketImpl: WebSocket as never, minBackoffMs: 50 });
    client.connect();
    await vi.waitFor(() => expect(client.status()).toBe('open'));
    expect(read.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(mock.handshakes[0]).toEqual([`ledge.${WRONG}`]);
    expect(mock.handshakes.at(-1)).toEqual([`ledge.${T}`]);
    client.close();
  });

  it('keeps the cached token after a connection that opened and then dropped', async () => {
    await authed();
    const read = vi.fn(async (): Promise<TokenRead> => ({ kind: 'token', token: T }));
    const client = createDaemonClient({ url: mock.url, token: createTokenSource(read), WebSocketImpl: WebSocket as never, minBackoffMs: 50 });
    client.connect();
    await vi.waitFor(() => expect(client.status()).toBe('open'));
    await mock.dropClients();
    await vi.waitFor(() => expect(mock.handshakes).toHaveLength(2));
    await vi.waitFor(() => expect(client.status()).toBe('open'));
    expect(read).toHaveBeenCalledTimes(1);
    client.close();
  });

  it('reconnects on its own to a daemon restarted with a fresh token', async () => {
    await authed();
    let current = T;
    const read = vi.fn(async (): Promise<TokenRead> => ({ kind: 'token', token: current }));
    const client = createDaemonClient({ url: mock.url, token: createTokenSource(read), WebSocketImpl: WebSocket as never, minBackoffMs: 50, maxBackoffMs: 100 });
    const statuses: string[] = []; client.onStatus(s => statuses.push(s));
    client.connect();
    await vi.waitFor(() => expect(client.status()).toBe('open'));
    const fresh = 'c'.repeat(64); current = fresh;
    await authed(fresh, mock.port);
    await vi.waitFor(() => expect(statuses.filter(s => s === 'open')).toHaveLength(2));
    expect(statuses).toEqual(['open', 'unreachable', 'open']);
    expect(read.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(mock.handshakes.at(-1)).toEqual([`ledge.${fresh}`]);
    client.close();
  });

  it('a close during the token read opens nothing', async () => {
    await authed();
    const read = vi.fn(() => new Promise<TokenRead>(r => setTimeout(() => r({ kind: 'token', token: T }), 100)));
    const client = createDaemonClient({ url: mock.url, token: createTokenSource(read), WebSocketImpl: WebSocket as never });
    client.connect(); client.close();
    const left = client.status();
    const statuses: string[] = []; client.onStatus(s => statuses.push(s));
    await sleep(200);
    expect(read).toHaveBeenCalledTimes(1);
    expect(mock.handshakes).toHaveLength(0);
    expect(client.status()).toBe(left);
    expect(statuses).toEqual([]);
  });

  it('a newer connect() supersedes a pending token read', async () => {
    await authed();
    const read = vi.fn(() => new Promise<TokenRead>(r => setTimeout(() => r({ kind: 'token', token: T }), 50)));
    const client = createDaemonClient({ url: mock.url, token: createTokenSource(read), WebSocketImpl: WebSocket as never });
    client.connect(); client.connect();
    await vi.waitFor(() => expect(client.status()).toBe('open'));
    await sleep(50);
    expect(mock.handshakes).toHaveLength(1);
    expect(mock.clientCount).toBe(1);
    client.close();
  });
});

describe('the mock daemon answers a refusal to its sender', () => {
  it('refuse(…, request) goes to the socket that sent that request, even when another one spoke since', async () => {
    const open = async () => { const ws = new WebSocket(mock.url); await new Promise(r => ws.once('open', r)); const got: Array<{ type: string; message?: string }> = []; ws.on('message', d => got.push(JSON.parse(String(d)))); return { ws, got }; };
    const a = await open(), b = await open();
    a.ws.send(JSON.stringify({ type: 'sessions.order', project: '', ids: [] }));
    await sleep(30);
    // A second client (another machine's, in the Desktop tests) speaks after it, then goes away.
    b.ws.send(JSON.stringify({ type: 'snapshot.request' }));
    await sleep(30);
    b.ws.close();
    mock.refuse('invalid message', undefined, 'sessions.order');
    await sleep(50);
    expect(a.got.filter(m => m.type === 'error' && m.message === 'invalid message')).toHaveLength(1);
    expect(b.got.filter(m => m.type === 'error' && m.message === 'invalid message')).toHaveLength(0);
    a.ws.close();
  });
});

describe('a thread followed all day stays at the daemon\'s cap (#126)', () => {
  it('keeps the newest 400 items as new ones arrive, and still updates one in place', () => {
    daemonStore.reset();
    daemonStore.apply({ type: 'snapshot', sessions: [fakeSession('a')] });
    const item = (n: number) => ({ kind: 'message' as const, id: `m${n}`, at: T0, turn: 1, text: `line ${n}` });
    daemonStore.apply({ type: 'session.thread', id: 'a', items: Array.from({ length: THREAD_MAX }, (_, n) => item(n)) });
    for (let n = THREAD_MAX; n < THREAD_MAX + 50; n++) daemonStore.apply({ type: 'session.thread.item', id: 'a', item: item(n) });
    const ids = daemonStore.getState().threads.get('a')!.map(i => i.id);
    expect(ids).toHaveLength(THREAD_MAX);
    expect(ids[0]).toBe('m50');
    expect(ids.at(-1)).toBe(`m${THREAD_MAX + 49}`);
    daemonStore.apply({ type: 'session.thread.item', id: 'a', item: { ...item(60), text: 'changed' } });
    const after = daemonStore.getState().threads.get('a')!;
    expect(after).toHaveLength(THREAD_MAX);
    expect(after[10]).toMatchObject({ id: 'm60', text: 'changed' });
  });
});

describe('the store keeps what a message does not touch (#126)', () => {
  const snap = () => daemonStore.apply({ type: 'snapshot', sessions: [fakeSession('a'), fakeSession('b', { startedAt: '2026-10-09T18:01:00.000Z' })] });

  it('a preview, a thread, its items and a browser leave the session lists alone', () => {
    snap();
    const before = daemonStore.getState();
    daemonStore.apply({ type: 'session.preview', id: 'a', lines: ['$ ls'] });
    daemonStore.apply({ type: 'session.thread', id: 'a', items: [] });
    daemonStore.apply({ type: 'session.thread.item', id: 'a', item: { kind: 'prompt', id: 'p1', at: T0, turn: 1, text: 'go' } as never });
    daemonStore.apply({ type: 'browser.live', id: 'a', state: 'live' } as never);
    const after = daemonStore.getState();
    expect(after).not.toBe(before);
    expect([after.sessions, after.archived, after.byId]).toEqual([before.sessions, before.archived, before.byId]);
    expect(after.sessions).toBe(before.sessions);
    expect(after.archived).toBe(before.archived);
    expect(after.byId).toBe(before.byId);
    expect(after.previews.get('a')).toEqual(['$ ls']);
    expect(after.threads.get('a')?.map(i => i.id)).toEqual(['p1']);
    expect(after.browsers.has('a')).toBe(true);
  });

  it('a session update leaves the previews and threads alone; a message the state does not hold keeps every part as it was', () => {
    snap();
    daemonStore.apply({ type: 'session.preview', id: 'a', lines: ['$ ls'] });
    const before = daemonStore.getState();
    daemonStore.apply({ type: 'session.updated', session: fakeSession('a', { state: 'idle' }) });
    const after = daemonStore.getState();
    expect(after.sessions).not.toBe(before.sessions);
    expect(after.byId.get('a')?.state).toBe('idle');
    expect([after.previews, after.threads, after.browsers]).toEqual([before.previews, before.threads, before.browsers]);
    expect(after.previews).toBe(before.previews);
    const told = vi.fn(); const off = daemonStore.subscribe(told);
    // A thread item for a thread not held: nothing at all.
    daemonStore.apply({ type: 'session.thread.item', id: 'b', item: { kind: 'prompt', id: 'p1', at: T0, turn: 1, text: 'go' } as never });
    expect(told).not.toHaveBeenCalled();
    expect(daemonStore.getState()).toBe(after);
    // Another message still tells the store's readers, as before #126 (the TUI renders on it), but each part keeps its
    // identity, so a selector (Desktop's shell, its session views) is not rendered again.
    daemonStore.apply({ type: 'machines', machines: [] } as never);
    off();
    expect(told).toHaveBeenCalledTimes(1);
    const later = daemonStore.getState();
    expect(later).not.toBe(after);
    expect(later.sessions).toBe(after.sessions);
    expect(later.previews).toBe(after.previews);
  });
});
