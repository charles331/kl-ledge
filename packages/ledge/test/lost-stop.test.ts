import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import type { Session, SessionEvent, ThreadItem } from '@ledge/protocol';
import { runHook } from '../src/cli/hook.js';
import { History } from '../src/daemon/history.js';
import { startServer } from '../src/daemon/server.js';
import { Store } from '../src/daemon/store.js';
import type { Tmux } from '../src/tmux.js';

// A turn's final reply lost when its Stop hook could not reach a loaded daemon (Otto's turn 689, 2026-12-17).
const TRANSCRIPT = fileURLToPath(new URL('./fixtures/claude-lost-stop.jsonl', import.meta.url));
const ev = (name: SessionEvent['name'], at: string, extra: Partial<SessionEvent> = {}): SessionEvent => ({ name, at, source: 'hook', transcriptPath: TRANSCRIPT, ...extra });
const PROMPT = ev('UserPromptSubmit', '2026-12-17T13:10:00.000Z', { text: 'Vérifie les tests du module notify' });
const PRE = ev('PreToolUse', '2026-12-17T13:10:02.600Z', { tool: 'Bash', toolUseId: 'toolu_1', toolInput: { command: 'pnpm test notify' } });
const STOP = ev('Stop', '2026-12-17T13:10:25.100Z', { text: 'Les 12 tests de notify passent.' });
const shape = (items: ThreadItem[]) => items.map(i => [i.kind, i.id, i.turn, 'text' in i ? i.text : 'status' in i ? i.status : ''].join(' '));

let home: string | undefined;
beforeEach(() => { home = process.env.LEDGE_HOME; process.env.LEDGE_HOME = mkdtempSync(join(tmpdir(), 'ledge-lost-stop-')); });
afterEach(() => { if (home === undefined) delete process.env.LEDGE_HOME; else process.env.LEDGE_HOME = home; });

describe('a turn whose Stop never reached the daemon', () => {
  /** What the daemon does on a hook: the transcript read before an action or the end, then the event recorded. */
  const hook = (h: History, e: SessionEvent) => {
    if (e.name === 'PreToolUse' || e.name === 'Stop') h.sync('a', TRANSCRIPT, { force: e.name === 'Stop' });
    h.record('a', e);
  };

  it('row 4: gets its reply from the transcript once the turn is over, the same thread a delivered Stop gives', () => {
    const delivered = new History();
    for (const e of [PROMPT, PRE, STOP]) hook(delivered, e);
    const lost = new History();
    for (const e of [PROMPT, PRE]) hook(lost, e);
    expect(lost.items('a').some(i => i.kind === 'reply')).toBe(false);
    lost.reconcile('a', TRANSCRIPT);
    expect(shape(lost.items('a'))).toEqual(shape(delivered.items('a')));
    // The reply is the agent's last own message (not a helper's), at its time; the action still running is settled.
    expect(lost.items('a').find(i => i.kind === 'reply')).toMatchObject({ id: 'reply-1', at: '2026-12-17T13:10:25.000Z', text: 'Les 12 tests de notify passent.' });
    expect(lost.items('a').find(i => i.id === 'toolu_1')).toMatchObject({ status: 'unknown' });
  });

  it('row 7: a Stop that comes after all (the hook retried) replaces it: no second reply', () => {
    const h = new History();
    for (const e of [PROMPT, PRE]) hook(h, e);
    h.reconcile('a', TRANSCRIPT);
    hook(h, STOP);
    h.reconcile('a', TRANSCRIPT, { final: true });
    expect(h.items('a').filter(i => i.kind === 'reply').map(i => i.id)).toEqual(['reply-1']);
  });

  it('row 3: a turn whose Stop came is left alone, even one that ended without text', () => {
    const h = new History();
    for (const e of [PROMPT, PRE, { ...STOP, text: undefined }]) hook(h, e);
    const before = shape(h.items('a'));
    expect(h.reconcile('a', TRANSCRIPT, { final: true })).toBeUndefined();
    expect(shape(h.items('a'))).toEqual(before);
  });

  it('rows 4-6: the pane at rest reported before the transcript has the last words: read again once it grew (review a69505fd)', () => {
    const path = join(process.env.LEDGE_HOME!, 'live.jsonl');
    const lines = readFileSync(TRANSCRIPT, 'utf8').trim().split('\n');
    const h = new History();
    for (const e of [PROMPT, { ...PRE, transcriptPath: path }]) h.record('a', e);
    // Not written yet at the first report, then only up to the action, then whole.
    expect(h.reconcile('a', path)).toBeUndefined();
    writeFileSync(path, lines.slice(0, 4).join('\n') + '\n');
    h.reconcile('a', path);
    expect(h.items('a').find(i => i.kind === 'reply')).toMatchObject({ text: 'Je lance la suite de notify.' });
    // The same size again: not read again (the pane at rest is reported on every poll).
    expect(h.reconcile('a', path)).toBeUndefined();
    writeFileSync(path, lines.join('\n') + '\n');
    h.reconcile('a', path);
    expect(h.items('a').filter(i => i.kind === 'reply')).toMatchObject([{ id: 'reply-1', text: 'Les 12 tests de notify passent.' }]);
    // `final` reads whatever the size, and changes nothing more here.
    expect(h.reconcile('a', path, { final: true })).toMatchObject({ id: 'reply-1', text: 'Les 12 tests de notify passent.' });
    expect(h.items('a').filter(i => i.kind === 'reply')).toHaveLength(1);
  });

  it('row 2: a turn after a stopped one is reconciled; the stopped one keeps its reply', () => {
    const h = new History();
    for (const e of [PROMPT, PRE, STOP]) hook(h, e);
    // The transcript goes on with turn 2's answer.
    const path = join(process.env.LEDGE_HOME!, 'two.jsonl');
    const turn2 = { parentUuid: 'a-3', isSidechain: false, type: 'assistant', message: { id: 'msg_3', role: 'assistant', content: [{ type: 'text', text: 'Tour deux fini.' }] }, uuid: 'a-4', timestamp: '2026-12-17T13:10:40.000Z' };
    writeFileSync(path, readFileSync(TRANSCRIPT, 'utf8') + JSON.stringify(turn2) + '\n');
    hook(h, ev('UserPromptSubmit', '2026-12-17T13:10:30.000Z', { text: 'Et maintenant ?' }));
    h.reconcile('a', path, { final: true });
    expect(h.items('a').filter(i => i.kind === 'reply').map(i => [i.id, i.text])).toEqual([['reply-1', 'Les 12 tests de notify passent.'], ['reply-2', 'Tour deux fini.']]);
  });

  it('row 13: turn 0 has nothing to reconcile; a reply that is not reconcile\'s (Codex streams its own) is kept', () => {
    const h = new History();
    expect(h.reconcile('a', TRANSCRIPT, { final: true })).toBeUndefined();
    expect(h.items('a')).toEqual([]);
    h.record('a', PROMPT);
    h.record('a', { name: 'AgentMessage', at: '2026-12-17T13:10:03.000Z', source: 'hook', messageId: 'm1', text: 'Réponse diffusée.' });
    expect(h.reconcile('a', TRANSCRIPT, { final: true })).toBeUndefined();
    expect(h.items('a').filter(i => i.kind === 'reply').map(i => i.text)).toEqual(['Réponse diffusée.']);
  });

  describe('across a daemon restart (review 33ad71d4)', () => {
    const restart = async (h: History, dir: string) => { await h.flush(); const next = new History({ dir }); await next.load(); return next; };

    it('row 9 (with row 3): a turn whose Stop came without text stays untouched', async () => {
      const dir = mkdtempSync(join(tmpdir(), 'ledge-lost-stop-r-'));
      const h = new History({ dir });
      for (const e of [PROMPT, PRE, { ...STOP, text: undefined }]) hook(h, e);
      const after = await restart(h, dir);
      const before = shape(after.items('a'));
      expect(after.reconcile('a', TRANSCRIPT)).toBeUndefined();
      expect(after.reconcile('a', TRANSCRIPT, { final: true })).toBeUndefined();
      expect(shape(after.items('a'))).toEqual(before);
    });

    it('row 9 (with row 6): a partial reply reconciled before it is still brought up to the last words after it', async () => {
      const dir = mkdtempSync(join(tmpdir(), 'ledge-lost-stop-r-'));
      const path = join(dir, 'live.jsonl');
      const lines = readFileSync(TRANSCRIPT, 'utf8').trim().split('\n');
      writeFileSync(path, lines.slice(0, 4).join('\n') + '\n');
      const h = new History({ dir });
      for (const e of [PROMPT, { ...PRE, transcriptPath: path }]) h.record('a', e);
      h.reconcile('a', path);
      expect(h.items('a').find(i => i.kind === 'reply')).toMatchObject({ text: 'Je lance la suite de notify.' });
      const after = await restart(h, dir);
      writeFileSync(path, lines.join('\n') + '\n');
      after.reconcile('a', path);
      expect(after.items('a').filter(i => i.kind === 'reply')).toMatchObject([{ id: 'reply-1', text: 'Les 12 tests de notify passent.' }]);
    });

    it('row 10: a journal written before the markers existed: its last turn is taken as ended, never given a made-up reply', async () => {
      const dir = mkdtempSync(join(tmpdir(), 'ledge-lost-stop-r-'));
      // Its journal alone, as an older daemon wrote it: no markers file beside it.
      writeFileSync(join(dir, 'a.jsonl'), [
        { kind: 'prompt', id: 'prompt-1', at: PROMPT.at, turn: 1, text: PROMPT.text },
        { kind: 'tool', id: 'toolu_1', at: PRE.at, turn: 1, tool: 'Bash', label: 'pnpm test notify', status: 'success', files: [] }
      ].map(i => JSON.stringify(i) + '\n').join(''));
      const after = new History({ dir }); await after.load();
      expect(after.reconcile('a', TRANSCRIPT, { final: true })).toBeUndefined();
      expect(after.items('a').some(i => i.kind === 'reply')).toBe(false);
      // Its next turn is this version's: the markers file is written, and a lost Stop there is reconciled.
      after.record('a', ev('UserPromptSubmit', '2026-12-17T13:10:24.000Z', { text: 'Et maintenant ?' }));
      await after.flush();
      expect(JSON.parse(readFileSync(join(dir, 'a.turn.json'), 'utf8'))).toEqual({ stopped: 1, reconciled: null });
      // Turn 1 was never synced here: the transcript's words after turn 2's prompt are turn 2's.
      expect(after.reconcile('a', TRANSCRIPT, { final: true })).toMatchObject({ id: 'reply-2', text: 'Les 12 tests de notify passent.' });
    });

    it('row 11: a markers file that cannot be read counts as none (row 10)', async () => {
      const dir = mkdtempSync(join(tmpdir(), 'ledge-lost-stop-r-'));
      const h = new History({ dir });
      for (const e of [PROMPT, PRE]) hook(h, e);
      await h.flush();
      writeFileSync(join(dir, 'a.turn.json'), '{ not json');
      const after = new History({ dir }); await after.load();
      expect(after.reconcile('a', TRANSCRIPT, { final: true })).toBeUndefined();
    });

    it('rows 1 and 9: a session this version started, restarted during its first turn, still gets its lost Stop reconciled (review e925294f)', async () => {
      const dir = mkdtempSync(join(tmpdir(), 'ledge-lost-stop-r-'));
      const h = new History({ dir });
      for (const e of [PROMPT, PRE]) hook(h, e);
      const after = await restart(h, dir);
      expect(after.reconcile('a', TRANSCRIPT)).toMatchObject({ id: 'reply-1', text: 'Les 12 tests de notify passent.' });
    });

    it('row 12: forget() takes the markers away with the journal', async () => {
      const dir = mkdtempSync(join(tmpdir(), 'ledge-lost-stop-r-'));
      const h = new History({ dir });
      for (const e of [PROMPT, PRE, STOP]) hook(h, e);
      h.forget('a');
      await h.flush();
      expect(readdirSync(dir)).toEqual([]);
    });
  });

  it('row 12: a session forgotten then found again under the same id (an OpenRig seat) starts clean: its new turn 1 is reconciled', () => {
    const h = new History();
    for (const e of [PROMPT, PRE, STOP]) hook(h, e);
    h.forget('a');
    for (const e of [PROMPT, PRE]) hook(h, e);
    expect(h.items('a').some(i => i.kind === 'reply')).toBe(false);
    h.reconcile('a', TRANSCRIPT);
    expect(h.items('a').find(i => i.kind === 'reply')).toMatchObject({ id: 'reply-1', text: 'Les 12 tests de notify passent.' });
  });

  it('row 8, on the daemon: a helper\'s report handed back mid-turn (<agent-message>) does not end the turn (review faefb053)', async () => {
    const tmux = { async hasSession() { return true; }, async listSessions() { return []; }, async capture() { return ''; }, async setOption() {}, attachArgs: (n: string) => ['attach', n] } as unknown as Tmux;
    const store = new Store();
    const at0 = '2026-12-17T13:09:00.000Z';
    store.upsert({ id: 'a', name: 'Otto', tool: 'claude', cwd: '/work/demo', project: 'demo', title: 't', tmuxSession: 'ledge-a', state: 'idle', helpers: [], startedAt: at0, lastActivityAt: at0, source: 'launcher', transcriptPath: TRANSCRIPT });
    const history = new History({ dir: mkdtempSync(join(tmpdir(), 'ledge-lost-stop-h-')) });
    const srv = await startServer({ store, tmux, port: 0, history });
    try {
      store.apply('a', PROMPT);
      store.apply('a', { name: 'SubagentStart', at: '2026-12-17T13:10:01.000Z', source: 'hook', helperId: 'h1', tool: 'general-purpose' });
      store.apply('a', PRE);
      const frame = '[Subagent hand-back] The text below is the final report of a subagent. The report follows:';
      store.apply('a', ev('UserPromptSubmit', '2026-12-17T13:10:10.000Z', { text: `<agent-message from="h1">\n${frame}\n  Rapport du helper.\n</agent-message>` }));
      expect(history.items('a').find(i => i.id === 'toolu_1')).toMatchObject({ status: 'running' });
      expect(history.items('a').filter(i => i.kind === 'reply' && !i.helperId)).toEqual([]);
    } finally { await srv.close(); }
  });

  it('on the daemon: the pane at rest after a lost Stop restores the reply; a new prompt opens the next turn after it', async () => {
    const tmux = { async hasSession() { return true; }, async listSessions() { return []; }, async capture() { return ''; }, async setOption() {}, attachArgs: (n: string) => ['attach', n] } as unknown as Tmux;
    const store = new Store();
    const at0 = '2026-12-17T13:09:00.000Z';
    const s: Session = { id: 'a', name: 'Otto', tool: 'claude', cwd: '/work/demo', project: 'demo', title: 't', tmuxSession: 'ledge-a', state: 'idle', helpers: [], startedAt: at0, lastActivityAt: at0, source: 'launcher', transcriptPath: TRANSCRIPT };
    store.upsert(s);
    const history = new History({ dir: mkdtempSync(join(tmpdir(), 'ledge-lost-stop-h-')) });
    const srv = await startServer({ store, tmux, port: 0, history });
    try {
      store.apply('a', PROMPT); store.apply('a', PRE);
      store.apply('a', { name: 'PaneIdle', at: '2026-12-17T13:10:30.000Z', source: 'pane' });
      expect(history.items('a').find(i => i.kind === 'reply')).toMatchObject({ id: 'reply-1', turn: 1, text: 'Les 12 tests de notify passent.' });
      store.apply('a', ev('UserPromptSubmit', '2026-12-17T13:11:00.000Z', { text: 'Merci' }));
      expect(history.items('a').filter(i => i.kind === 'reply' || i.kind === 'prompt').map(i => `${i.kind}-${i.turn}`)).toEqual(['prompt-1', 'reply-1', 'prompt-2']);
    } finally { await srv.close(); }
  });
});

describe('Claude Code\'s own background model calls are no helpers', () => {
  it('a SubagentStop with no start and no agent type (its prompt suggestion) leaves no helper row nor « report »', () => {
    const h = new History();
    h.record('a', PROMPT);
    h.record('a', { name: 'SubagentStop', at: '2026-12-17T13:05:31.193Z', source: 'hook', helperId: 'ae93e26d', transcriptPath: '/nowhere/agent-ae93e26d.jsonl', text: 'ok préviens-moi quand les branches sont prêtes' });
    expect(h.items('a').map(i => i.kind)).toEqual(['prompt']);
    // A real helper whose start was lost (a daemon restart) still gets its row: it names its agent type.
    h.record('a', { name: 'SubagentStop', at: '2026-12-17T13:06:00.000Z', source: 'hook', helperId: 'b1', tool: 'general-purpose', transcriptPath: '/h/agent-b1.jsonl', text: 'Rapport' });
    expect(h.items('a').map(i => `${i.kind} ${i.id}`)).toEqual(['prompt prompt-1', 'helper b1', 'reply report-b1']);
  });
});

describe('the hook client on a loaded machine', () => {
  /** A daemon whose first handshake is never answered (too busy), the next ones are. */
  const slowFirst = async () => {
    const got: Array<Record<string, unknown>> = [];
    const wss = new WebSocketServer({ noServer: true });
    wss.on('connection', ws => ws.on('message', d => got.push(JSON.parse(String(d)) as Record<string, unknown>)));
    let upgrades = 0;
    const http: Server = createServer();
    http.on('upgrade', (req, socket, head) => { if (++upgrades === 1) return; wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req)); });
    await new Promise<void>(r => http.listen(0, '127.0.0.1', r));
    return { got, port: (http.address() as { port: number }).port, upgrades: () => upgrades, close: () => { wss.close(); http.closeAllConnections(); http.close(); } };
  };

  it('a Stop whose first connection timed out is delivered by its retry', async () => {
    const d = await slowFirst();
    try {
      await runHook('Stop', JSON.stringify({ session_id: 's', last_assistant_message: 'Fini.' }), { port: d.port, timeoutMs: 100 });
      expect(d.upgrades()).toBe(2);
      expect(d.got).toMatchObject([{ type: 'session.event', id: 's', event: { name: 'Stop', text: 'Fini.' } }]);
    } finally { d.close(); }
  });

  it('a daemon that is not running is not waited for', async () => {
    const t0 = Date.now();
    await runHook('Stop', JSON.stringify({ session_id: 's' }), { port: 1, timeoutMs: 100 });
    expect(Date.now() - t0).toBeLessThan(100);
  });
});
