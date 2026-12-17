import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { itemsFor, type ServerMessage, type Session, type ShellItem, type ThreadItem } from '@ledge/protocol';
import { claudeShellRuns, codexShellRuns, shellRuns, startShellWatch, type ShellRun } from '../src/daemon/shell.js';
import { History } from '../src/daemon/history.js';
import { forFront, KNOWS_NONE, startServer } from '../src/daemon/server.js';
import { Store } from '../src/daemon/store.js';
import type { Tmux } from '../src/tmux.js';
import { authHeaders, until } from './helpers.js';

// Real lines of Claude Code 2.1.351 and Codex 0.178.0 (trials of 2026-12-17), their commands and outputs replaced.
const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8').split('\n').filter(l => l.trim());
const CLAUDE = fixture('claude-shell-mode.jsonl');
const CODEX = fixture('codex-shell-mode.jsonl');

const T0 = '2026-12-17T10:00:00.000Z';
const at = (s: number) => new Date(Date.parse(T0) + s * 1000).toISOString();
const session = (id: string, over: Partial<Session> = {}): Session => ({ id, name: 'Rex', tool: 'claude', cwd: '/w', project: 'w', title: 't', tmuxSession: `ledge-${id}`, state: 'idle', helpers: [], startedAt: T0, lastActivityAt: T0, source: 'launcher', transcriptPath: '/t.jsonl', ...over });
const shells = (h: History, id: string) => h.items(id).filter((i): i is ShellItem => i.kind === 'shell');

beforeEach(() => { process.env.LEDGE_HOME = mkdtempSync(join(tmpdir(), 'ledge-shell-')); });

describe('reading the `!` commands from the transcripts', () => {
  it('Claude Code: each <bash-input> with the output whose parent it is, its duration from the two times; a helper\'s run is not the person\'s', () => {
    expect(claudeShellRuns(CLAUDE)).toEqual([
      { key: '00000000-0000-4000-8000-000000000001', at: '2026-12-17T10:59:49.276Z', command: 'echo first; echo oops >&2', output: 'first\noops', durationMs: 70 },
      { key: '00000000-0000-4000-8000-000000000013', at: '2026-12-17T11:00:38.377Z', command: 'git status --short', output: ' M src/a.ts\n?? notes.md', durationMs: 20 },
      { key: '00000000-0000-4000-8000-000000000017', at: '2026-12-17T11:02:21.303Z', command: 'sleep 8; echo late', output: 'late', durationMs: 8072 },
      { key: '00000000-0000-4000-8000-000000000900', at: '2026-12-17T11:05:00.000Z', command: 'ls /nope', stderr: "ls: cannot access '/nope': No such file or directory", durationMs: 40 }
    ]);
  });

  it('Claude Code: an input whose output line is not written yet waits for the next read', () => {
    const input = CLAUDE.find(l => l.includes('<bash-input>git status'))!;
    expect(claudeShellRuns([input])).toEqual([expect.objectContaining({ command: 'git status --short' })]);
    expect(shellRuns('claude', [input])).toEqual([]);
  });

  it('Codex: the user_shell item, its script out of `bash -lc`, its exit code and duration; the agent\'s own commands are not read', () => {
    expect(codexShellRuns(CODEX)).toEqual([{ key: 'a60ecf71-a17e-4e81-ae2e-57335d9c94b6', at: expect.stringMatching(/^2026-12-17T11:01:29\./), command: 'npm test', output: '1 failing', exitCode: 1, durationMs: 26 }]);
    expect(shellRuns('cursor', CODEX)).toEqual([]);
  });
});

describe('the shell card in the thread', () => {
  const run = (over: Partial<ShellRun> = {}): ShellRun => ({ key: 'k1', at: at(10), command: 'ls /nope', stderr: 'no such file', durationMs: 40, ...over });

  it('a run at rest opens an exchange of its own, and Claude\'s reply on it (Stop, no prompt) belongs to it', () => {
    const h = new History();
    h.record('a', { name: 'UserPromptSubmit', at: at(1), source: 'hook', text: 'Bonjour' });
    h.record('a', { name: 'Stop', at: at(2), source: 'hook', text: 'Salut' });
    h.recordShell('a', run(), { since: T0, midTurn: false });
    h.record('a', { name: 'Stop', at: at(12), source: 'hook', text: 'Le dossier /nope n\'existe pas.' });
    expect(h.items('a').map(i => [i.kind, i.turn])).toEqual([['prompt', 1], ['reply', 1], ['shell', 2], ['reply', 2]]);
    expect(shells(h, 'a')[0]).toEqual({ kind: 'shell', id: 'shell-k1', at: at(10), turn: 2, command: 'ls /nope', stderr: 'no such file', durationMs: 40, status: 'success' });
  });

  it('Codex mid-turn: the card goes in the running exchange, the turn goes on; a failed exit code fails the card', () => {
    const h = new History();
    h.record('a', { name: 'UserPromptSubmit', at: at(1), source: 'hook', text: 'Lance les tests' });
    h.recordShell('a', run({ exitCode: 1, stderr: undefined, output: '1 failing' }), { since: T0, midTurn: true });
    h.record('a', { name: 'Stop', at: at(20), source: 'hook', text: 'done' });
    expect(h.items('a').map(i => [i.kind, i.turn])).toEqual([['prompt', 1], ['shell', 1], ['reply', 1]]);
    expect(shells(h, 'a')[0]).toMatchObject({ status: 'failed', exitCode: 1, output: '1 failing' });
  });

  it('read again, a run changes nothing; a run older than the watch is not added, but still updates its card', () => {
    const h = new History(); const got: ThreadItem[] = []; h.onItem((_, i) => got.push(i));
    h.recordShell('a', run(), { since: T0, midTurn: false });
    h.recordShell('a', run(), { since: T0, midTurn: false });
    expect(got).toHaveLength(1);
    expect(h.recordShell('a', run({ key: 'old', at: at(-5) }), { since: T0, midTurn: false })).toBeUndefined();
    h.recordShell('a', run({ stderr: 'changed' }), { since: at(60), midTurn: false });
    expect(shells(h, 'a').map(s => [s.id, s.stderr])).toEqual([['shell-k1', 'changed']]);
  });

  it('a command Ledge typed is « running » at once, and the transcript\'s run completes that very card', () => {
    const h = new History();
    h.recordShellTyped('a', 'npm test', at(5), { midTurn: false });
    expect(shells(h, 'a')).toEqual([{ kind: 'shell', id: `shell-ledge-${at(5)}`, at: at(5), turn: 1, command: 'npm test', status: 'running' }]);
    h.recordShell('a', run({ command: 'npm test', at: at(6), stderr: undefined, output: 'ok' }), { since: at(100), midTurn: false });
    h.recordShell('a', run({ command: 'npm test', at: at(6), stderr: undefined, output: 'ok', durationMs: 41 }), { since: at(100), midTurn: false });
    expect(shells(h, 'a')).toEqual([{ kind: 'shell', id: `shell-ledge-${at(5)}`, at: at(5), turn: 1, command: 'npm test', output: 'ok', durationMs: 41, status: 'success' }]);
  });

  it('an older run of the same command, from before the watch or before Ledge typed it, never completes the new card (review c11cbefc)', () => {
    const h = new History();
    // `git status` ran before the watch first saw the session: not a card. Ledge then types `!git status`.
    expect(h.recordShell('a', run({ key: 'old', command: 'git status', at: at(-5), stderr: undefined, output: 'OLD' }), { since: T0, midTurn: false })).toBeUndefined();
    h.recordShellTyped('a', 'git status', at(5), { midTurn: false });
    // The transcript grows (a prompt, anything) and is read again from its tail: the old run comes first.
    expect(h.recordShell('a', run({ key: 'old', command: 'git status', at: at(-5), stderr: undefined, output: 'OLD' }), { since: T0, midTurn: false })).toBeUndefined();
    // Another run of it that started before Ledge typed (a `!` from the terminal) is a card of its own.
    h.recordShell('a', run({ key: 'term', command: 'git status', at: at(3), stderr: undefined, output: 'TERM' }), { since: T0, midTurn: false });
    expect(shells(h, 'a').find(s => s.id === `shell-ledge-${at(5)}`)).toMatchObject({ status: 'running' });
    expect(shells(h, 'a').find(s => s.id === `shell-ledge-${at(5)}`)!.output).toBeUndefined();
    // Its own run, started after Ledge typed, completes it; no second card.
    h.recordShell('a', run({ key: 'new', command: 'git status', at: at(6), stderr: undefined, output: 'NEW' }), { since: T0, midTurn: false });
    expect(shells(h, 'a').map(s => [s.id, s.output, s.status])).toEqual([[`shell-ledge-${at(5)}`, 'NEW', 'success'], ['shell-term', 'TERM', 'success']]);
  });

  it('the command is matched as typed: spaces inside quotes count', () => {
    const h = new History();
    h.recordShellTyped('a', 'echo "a  b"', at(5), { midTurn: false });
    h.recordShell('a', run({ key: 'other', command: 'echo "a b"', at: at(6), stderr: undefined, output: 'a b' }), { since: T0, midTurn: false });
    expect(shells(h, 'a').map(s => [s.command, s.status])).toEqual([['echo "a  b"', 'running'], ['echo "a b"', 'success']]);
    h.recordShell('a', run({ key: 'mine', command: 'echo "a  b"', at: at(6), stderr: undefined, output: 'a  b' }), { since: T0, midTurn: false });
    expect(shells(h, 'a').map(s => [s.command, s.output])).toEqual([['echo "a  b"', 'a  b'], ['echo "a b"', 'a b']]);
  });

  it('a quick command read from the transcript before Ledge noted its typing keeps its one card', () => {
    const h = new History();
    h.recordShell('a', run({ key: 'fast', command: 'pwd', at: at(6), stderr: undefined, output: '/w' }), { since: T0, midTurn: false });
    expect(h.recordShellTyped('a', 'pwd', at(5), { midTurn: false })).toMatchObject({ id: 'shell-fast', status: 'success' });
    expect(shells(h, 'a')).toHaveLength(1);
  });

  it('the agent\'s messages read after a shell card are anchored on it, not on the prompt before', () => {
    const h = new History();
    h.record('a', { name: 'UserPromptSubmit', at: '2026-12-17T10:00:00.000Z', source: 'hook', text: 'Avant' });
    h.recordShell('a', claudeShellRuns(CLAUDE)[1]!, { since: T0, midTurn: false });
    const path = join(process.env.LEDGE_HOME!, 't.jsonl');
    writeFileSync(path, CLAUDE.join('\n') + '\n');
    const added = h.sync('a', path, { force: true });
    expect(added.every(i => i.at >= '2026-12-17T11:00:38.377Z')).toBe(true);
    expect(added.length).toBeGreaterThan(0);
  });
});

describe('the transcript watch', () => {
  it('reads a live Claude or Codex session when its transcript grew, says mid-turn for a working Codex, and forgets the others', () => {
    const sessions = new Map<string, Session>([['c', session('c')], ['x', session('x', { tool: 'codex', state: 'working' })], ['u', session('u', { tool: 'cursor' })], ['e', session('e', { state: 'exited' })]]);
    let size = 10; const reads: string[] = []; const got: Array<[string, string, { since: string; midTurn: boolean }]> = [];
    const w = startShellWatch({ sessions: () => [...sessions.values()], get: id => sessions.get(id), now: () => at(0), intervalMs: 60_000,
      size: () => size, lines: () => { reads.push('read'); return [...CLAUDE, ...CODEX]; }, sink: (id, r, how) => got.push([id, r.command, how]) });
    try {
      w.read('c'); w.read('x'); w.read('u'); w.read('e');
      expect(got.filter(g => g[0] === 'c').map(g => g[1])).toEqual(['echo first; echo oops >&2', 'git status --short', 'sleep 8; echo late', 'ls /nope']);
      expect(got.filter(g => g[0] === 'x')).toEqual([['x', 'npm test', { since: at(0), midTurn: true }]]);
      expect(got.some(g => g[0] === 'u' || g[0] === 'e')).toBe(false);
      expect(got.find(g => g[0] === 'c')![2]).toEqual({ since: at(0), midTurn: false });
      const n = reads.length; w.read('c');
      expect(reads.length).toBe(n); // the same size: not read again
      size = 20; w.read('c');
      expect(reads.length).toBe(n + 1);
    } finally { w.stop(); }
  });
});

describe('an older front never gets a late thread item kind', () => {
  const shell: ShellItem = { kind: 'shell', id: 's', at: T0, turn: 2, command: 'ls', status: 'success' };
  const prompt: ThreadItem = { kind: 'prompt', id: 'p', at: T0, turn: 1, text: 'hi' };

  it('a thread loses the items of the kinds the front did not name, a single such item is not sent', () => {
    expect(itemsFor([prompt, shell], new Set())).toEqual([prompt]);
    expect(forFront({ type: 'session.thread', id: 'a', items: [prompt, shell] }, KNOWS_NONE)).toEqual({ type: 'session.thread', id: 'a', items: [prompt] });
    expect(forFront({ type: 'session.thread.item', id: 'a', item: shell }, KNOWS_NONE)).toBeNull();
    const all = { type: 'session.thread' as const, id: 'a', items: [prompt, shell] };
    expect(forFront(all, new Set(['shell']))).toBe(all);
  });

  it('on the daemon: the front that said client.hello gets the shell card, the one that said nothing gets the rest of its thread', async () => {
    const sent: string[][] = [];
    const tmux: Tmux = { async newSession() {}, async sendText(n, t) { sent.push(['text', n, t]); }, async sendKeys(n, k) { sent.push(['keys', n, ...k]); }, async capture() { return ''; },
      async hasSession() { return true; }, async listSessions() { return []; }, async setOption() {}, async killSession() {}, attachArgs: n => ['attach', n] };
    const store = new Store(); store.upsert(session('a', { transcriptPath: undefined }));
    const history = new History({ dir: mkdtempSync(join(tmpdir(), 'ledge-shell-h-')) });
    const srv = await startServer({ store, tmux, port: 0, history });
    const open = () => new Promise<{ ws: WebSocket; got: ServerMessage[] }>((res, rej) => {
      const ws = new WebSocket(`ws://127.0.0.1:${srv.port}`, { headers: authHeaders() }); const got: ServerMessage[] = [];
      ws.on('message', d => got.push(JSON.parse(String(d)) as ServerMessage)); ws.once('open', () => res({ ws, got })); ws.once('error', rej);
    });
    const knows = await open(), older = await open();
    try {
      knows.ws.send(JSON.stringify({ type: 'client.hello', thread: ['shell'] }));
      store.apply('a', { name: 'UserPromptSubmit', at: at(1), source: 'hook', text: 'Bonjour' });
      // Claude Code queues a `!` typed mid-turn and runs it after the turn: no card « running » for it.
      knows.ws.send(JSON.stringify({ type: 'session.reply', id: 'a', text: '!echo queued' }));
      await until(() => sent.length === 2);
      await new Promise(r => setTimeout(r, 200));
      expect(history.items('a').some(i => i.kind === 'shell')).toBe(false);
      sent.length = 0;
      store.apply('a', { name: 'Stop', at: at(2), source: 'hook' });
      await until(() => store.get('a')?.state === 'idle');
      // Ledge types a `!` command: its card at once, « running ».
      knows.ws.send(JSON.stringify({ type: 'session.reply', id: 'a', text: '!ls /nope' }));
      await until(() => knows.got.some(m => m.type === 'session.thread.item' && m.item.kind === 'shell'));
      expect(sent[0]).toEqual(['text', 'ledge-a', '!ls /nope']);
      expect(knows.got.find(m => m.type === 'session.thread.item' && m.item.kind === 'shell')).toMatchObject({ item: { command: 'ls /nope', status: 'running', turn: 2 } });
      for (const c of [knows, older]) c.ws.send(JSON.stringify({ type: 'session.thread', id: 'a' }));
      await until(() => knows.got.some(m => m.type === 'session.thread') && older.got.some(m => m.type === 'session.thread'));
      const thread = (c: { got: ServerMessage[] }) => (c.got.find(m => m.type === 'session.thread') as Extract<ServerMessage, { type: 'session.thread' }>).items.map(i => i.kind);
      expect(thread(knows)).toEqual(['prompt', 'shell']);
      expect(thread(older)).toEqual(['prompt']);
      expect(older.got.some(m => m.type === 'session.thread.item' && m.item.kind === 'shell')).toBe(false);
      expect(older.got.some(m => m.type === 'session.thread.item' && m.item.kind === 'prompt')).toBe(true);
    } finally { knows.ws.close(); older.ws.close(); await srv.close(); }
  });
});

afterEach(() => { delete process.env.LEDGE_HOME; });
