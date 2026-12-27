import { describe, it, expect, beforeEach } from 'vitest';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HELPER_STALE_MS, type Session } from '@ledge/protocol';
import { Store } from '../src/daemon/store.js';
import { PREVIEW_LINES, startPoller } from '../src/daemon/poller.js';
import type { Tmux } from '../src/tmux.js';

const T0 = Date.parse('2026-10-09T18:00:00.000Z');
let clock = T0; const now = () => new Date(clock).toISOString();
const mk = (id: string, extra: Partial<Session> = {}): Session => ({
  id, name: 'Otto', tool: 'claude', cwd: '/w', project: 'w', title: 'Otto · w', tmuxSession: `ledge-${id}`,
  state: 'working', helpers: [], startedAt: now(), lastActivityAt: now(), source: 'launcher', ...extra
});
const PROMPT = '─'.repeat(40) + '\n Bash command\n\n Do you want to proceed?\n ❯ 1. Yes\n   2. No\n\n Esc to cancel · Tab to amend';
const failing: Record<string, true> = {}; const throwing: Record<string, true> = {};
function fakeTmux(panes: Record<string, string>): Tmux {
  return {
    async newSession() {}, async sendText() {}, async sendKeys() {},
    async capture(n, lines) { if (n in failing) return null; if (n in throwing) throw new Error('boom'); return (panes[n] ?? '').split('\n').slice(-lines).join('\n'); }, async hasSession(n) { return n in panes; },
    async listSessions() { return Object.keys(panes); }, async setOption() {}, async killSession(n) { delete panes[n]; }, attachArgs: () => []
  };
}
let store: Store; let panes: Record<string, string>; let previews: string[][];
beforeEach(() => { process.env.LEDGE_HOME = mkdtempSync(join(tmpdir(), 'ledge-')); store = new Store(); panes = {}; previews = []; clock = T0; for (const k of Object.keys(failing)) delete failing[k]; for (const k of Object.keys(throwing)) delete throwing[k]; });

describe('poller', () => {
  it.each(['resume', 'permission', 'delete'] as const)('keeps a concurrent helper %s while an earlier session is polled', async action => {
    store.upsert(mk('first', { tmuxSession: null }));
    store.upsert(mk('later', { tmuxSession: null, helpers: [{ id: 'h', kind: 'Explore', task: '', state: 'exited' }] }));
    let unblock!: () => void;
    const gate = new Promise<void>(resolve => { unblock = resolve; });
    const p = startPoller({ store, tmux: fakeTmux(panes), intervalMs: 1_000_000, now,
      gitInfo: async () => { await gate; return null; } });
    try {
      clock += 300000;
      const tick = p.tick();
      if (action === 'delete') store.remove('later');
      else store.apply('later', { name: action === 'resume' ? 'SubagentStart' : 'PermissionRequest', helperId: 'h', at: now(), source: 'hook' });
      const latest = store.get('later');
      unblock(); await tick;
      expect(store.get('later')).toBe(latest);
    } finally { unblock(); p.stop(); }
  });
  it('retries the resume labels on every tick', async () => {
    let n = 0;
    const p = startPoller({ store, tmux: fakeTmux(panes), intervalMs: 1_000_000, now, labelExited: () => { n++; } });
    try { await p.tick(); await p.tick(); expect(n).toBe(2); } finally { p.stop(); }
  });
  it('removes finished helpers after five minutes, retaining active helpers and the parent', async () => {
    store.upsert(mk('a', { tmuxSession: null }));
    store.apply('a', { name: 'SubagentStart', helperId: 'done', at: now(), source: 'hook' });
    store.apply('a', { name: 'SubagentStart', helperId: 'busy', at: now(), source: 'hook' });
    store.apply('a', { name: 'SubagentStop', helperId: 'done', at: now(), source: 'hook' });
    const p = startPoller({ store, tmux: fakeTmux(panes), intervalMs: 1_000_000, now });
    try {
      clock += 299999; await p.tick();
      expect(store.get('a')!.helpers.map(h => h.id)).toEqual(['done', 'busy']);
      clock++; await p.tick();
      expect(store.get('a')!.helpers.map(h => h.id)).toEqual(['busy']);
      expect(store.get('a')!.state).toBe('working');
    } finally { p.stop(); }
  });
  it('keeps the helper expiry across a journal reload, including archived parents', async () => {
    store.upsert(mk('a', { state: 'exited', exitedAt: now(), archivedAt: now(), tmuxSession: null }));
    // A journal written before helper finish dates existed.
    store.upsert({ ...store.get('a')!, helpers: [{ id: 'done', kind: 'Explore', task: 'Review', state: 'exited' }] });
    const p = startPoller({ store, tmux: fakeTmux(panes), intervalMs: 1_000_000, now });
    try { clock += 120000; await p.tick(); } finally { p.stop(); }
    await store.save();
    const restored = new Store(); await restored.load();
    const q = startPoller({ store: restored, tmux: fakeTmux(panes), intervalMs: 1_000_000, now });
    try {
      clock = T0 + 299999; await q.tick(); expect(restored.get('a')!.helpers).toHaveLength(1);
      clock++; await q.tick(); expect(restored.get('a')!.helpers).toEqual([]);
      expect(restored.get('a')!.archivedAt).toBe(new Date(T0).toISOString());
    } finally { q.stop(); }
  });
  it('never removes a helper whose request still needs an answer', async () => {
    store.upsert(mk('a', { tmuxSession: null, helpers: [{ id: 'h', kind: 'Explore', task: '', state: 'exited' }],
      pending: { helperId: 'h', kind: 'permission', text: 'Allow?', source: 'hook' } }));
    const p = startPoller({ store, tmux: fakeTmux(panes), intervalMs: 1_000_000, now });
    try { clock += 300000; await p.tick(); expect(store.get('a')!.helpers).toHaveLength(1); }
    finally { p.stop(); }
  });
  it('seeds the hash on first sighting, then bumps lastActivityAt only on change and broadcasts the preview', async () => {
    panes['ledge-a'] = 'line one'; store.upsert(mk('a'));
    const p = startPoller({ store, tmux: fakeTmux(panes), intervalMs: 100000, now, broadcastPreview: (id, lines) => previews.push(lines) });
    clock += 1000; await p.tick();
    expect(store.get('a')!.lastActivityAt).toBe(new Date(T0).toISOString());
    // The first sighting sends the preview too: a client has one before the agent writes again.
    expect(previews).toEqual([['line one']]);
    clock += 1000; await p.tick();
    expect(store.get('a')!.lastActivityAt).toBe(new Date(T0).toISOString());
    expect(previews).toEqual([['line one']]);
    panes['ledge-a'] = 'line one\nline two'; clock += 1000; await p.tick();
    expect(store.get('a')!.lastActivityAt).toBe(now());
    expect(previews.at(-1)).toEqual(['line one', 'line two']);
    p.stop();
  });
  it('emits PaneTitle once per title', async () => {
    const titled = (t: string) => `● Done.\n\n${'─'.repeat(28)} ${t} ─\n❯ \n${'─'.repeat(40)}\n  ⏸ manual mode on`;
    panes['ledge-a'] = titled('first'); store.upsert(mk('a'));
    const p = startPoller({ store, tmux: fakeTmux(panes), intervalMs: 100000, now });
    clock += 1000; await p.tick(); expect(store.get('a')?.topic).toBe('first');
    const after = store.get('a');
    clock += 1000; await p.tick(); expect(store.get('a')).toBe(after); // same title, same pane: nothing emitted
    panes['ledge-a'] = titled('second'); clock += 1000; await p.tick(); expect(store.get('a')?.topic).toBe('second');
    p.stop();
  });
  it('a fullscreen Claude Code pane previews the conversation, not the input box', async () => {
    panes['ledge-a'] = readFileSync(new URL('./fixtures/panes/claude2-fullscreen-idle.txt', import.meta.url), 'utf8'); store.upsert(mk('a'));
    const p = startPoller({ store, tmux: fakeTmux(panes), intervalMs: 100000, now, broadcastPreview: (id, l) => previews.push(l) });
    clock += 1000; await p.tick();
    expect(previews).toHaveLength(1);
    expect(previews[0]!.at(-1)).toBe('✻ Brewed for 3s · done 1:12 PM');
    expect(previews[0]).toContain('  1. tmux is a terminal multiplexer that runs several shell sessions inside one terminal window.');
    expect(previews[0]!.some(l => l.includes('auto mode on'))).toBe(false);
    p.stop();
  });
  it('a pane change that leaves the preview as it was (status line only) is not sent again', async () => {
    const box = (status: string) => ['● hello', '─'.repeat(40), '❯ ', '─'.repeat(40), status].join('\n');
    panes['ledge-a'] = box('  ⏵⏵ auto mode on'); store.upsert(mk('a'));
    const p = startPoller({ store, tmux: fakeTmux(panes), intervalMs: 100000, now, broadcastPreview: (id, l) => previews.push(l) });
    clock += 1000; await p.tick();
    panes['ledge-a'] = box('  ⏵⏵ manual mode on'); clock += 1000; await p.tick();
    expect(store.get('a')!.lastActivityAt).toBe(now());
    expect(previews).toEqual([['● hello']]);
    p.stop();
  });
  it('a tool without an adapter still gets the generic preview', async () => {
    panes['ledge-a'] = 'cursor says hi\n\n\n\n> '; store.upsert(mk('a', { tool: 'cursor' }));
    const p = startPoller({ store, tmux: fakeTmux(panes), intervalMs: 100000, now, broadcastPreview: (id, l) => previews.push(l) });
    clock += 1000; await p.tick();
    expect(previews).toEqual([['cursor says hi', '', '>']]);
    p.stop();
  });
  it('detects a prompt from the pane when no hook spoke recently', async () => {
    panes['ledge-a'] = PROMPT; store.upsert(mk('a'));
    const p = startPoller({ store, tmux: fakeTmux(panes), intervalMs: 100000, now });
    clock += 5000; await p.tick();
    expect(store.get('a')!.state).toBe('waiting_permission');
    expect(store.get('a')!.pending?.source).toBe('pane');
    p.stop();
  });
  it('detects a dialog taller than 30 lines, and the preview stays the last PREVIEW_LINES', async () => {
    const body = Array.from({ length: 30 }, (_, i) => `  ${i + 1} line ${i + 1}`).join('\n');
    panes['ledge-a'] = 'seed'; store.upsert(mk('a'));
    const p = startPoller({ store, tmux: fakeTmux(panes), intervalMs: 100000, now, broadcastPreview: (id, l) => previews.push(l) });
    clock += 1000; await p.tick();
    panes['ledge-a'] = Array.from({ length: 120 }, (_, i) => `scroll ${i}`).join('\n') + '\n' + '─'.repeat(40) + '\n Create file\n a.txt\n' + '╌'.repeat(40) + '\n' + body + '\n' + '╌'.repeat(40) +
      '\n Do you want to create a.txt?\n ❯ 1. Yes\n   2. No\n\n Esc to cancel · Tab to amend';
    clock += 5000; await p.tick();
    expect(store.get('a')!.state).toBe('waiting_permission');
    expect(store.get('a')!.pending?.text).toBe('Create file a.txt');
    expect(previews.at(-1)!.length).toBe(PREVIEW_LINES);
    expect(previews.at(-1)!.at(-1)).toBe(' Esc to cancel · Tab to amend');
    p.stop();
  });
  it('marks a dead pane as exited on the dead check and archives it after retireMs', async () => {
    panes['ledge-a'] = 'x'; store.upsert(mk('a'));
    const p = startPoller({ store, tmux: fakeTmux(panes), intervalMs: 100000, deadCheckMs: 0, retireMs: 600000, now });
    delete panes['ledge-a']; clock += 1000; await p.tick();
    expect(store.get('a')!.state).toBe('exited');
    expect(store.get('a')!.exitCode).toBeNull();
    clock += 600001; await p.tick();
    expect(store.get('a')!.archivedAt).toBeDefined();
    p.stop();
  });
  it('an OMP seat of OpenRig: its screen is never read nor sent, its pane gone is its stop', async () => {
    const seat = 'dev-agent@dev-omp';
    panes[seat] = 'you ▸ go\n  ⚙ bash …'; store.upsert(mk('s', { tool: 'omp', source: 'rig', tmuxSession: seat, rig: { seat, name: 'dev-omp' } }));
    const captured: string[] = []; const tmux = fakeTmux(panes); const capture = tmux.capture.bind(tmux);
    tmux.capture = async (n, l) => { captured.push(n); return capture(n, l); };
    const p = startPoller({ store, tmux, intervalMs: 100000, deadCheckMs: 0, now, broadcastPreview: (_id, lines) => { previews.push(lines); } });
    clock += 1000; await p.tick(); clock += 1000; await p.tick();
    expect(captured).toEqual([]); expect(previews).toEqual([]);
    expect(store.get('s')!.state).toBe('working');
    delete panes[seat]; clock += 1000; await p.tick();
    expect(store.get('s')!.state).toBe('exited');
    // Stopped, it stays under its rig: OpenRig's listing decides when it goes, not the retirement clock.
    clock += 24 * 3600_000; await p.tick();
    expect(store.get('s')!.archivedAt).toBeUndefined();
    p.stop();
  });
  it('a pane gone ends its session with the code its agent exited with, when the panes know it (ConPTY on Windows)', async () => {
    store.upsert(mk('a')); store.upsert(mk('b'));
    const tmux: Tmux = { ...fakeTmux(panes), exitCode: async n => n === 'ledge-a' ? 5 : undefined };
    const p = startPoller({ store, tmux, intervalMs: 100000, deadCheckMs: 0, now });
    try {
      clock += 1000; await p.tick();
      expect(store.get('a')).toMatchObject({ state: 'exited', exitCode: 5 });
      // Unknown (tmux has no exitCode at all): gone, as before.
      expect(store.get('b')).toMatchObject({ state: 'exited', exitCode: null });
    } finally { p.stop(); }
  });
  it('archives an exited session after retireMs instead of removing it', async () => {
    const changes: string[] = [];
    store.upsert(mk('a', { state: 'exited', exitCode: 0, exitedAt: now() }));
    store.onChange(c => changes.push(c.type));
    const p = startPoller({ store, tmux: fakeTmux(panes), intervalMs: 100000, deadCheckMs: 0, retireMs: 600000, now });
    clock += 600001; await p.tick();
    expect(store.get('a')!.archivedAt).toBe(now());
    expect(changes).not.toContain('removed');
    p.stop();
  });
  it('a restored old exited session stays at the table, and is archived again only retireMs after the restore', async () => {
    const at = new Date(T0).toISOString();
    store.upsert(mk('a', { state: 'exited', exitCode: 0, exitedAt: at, archivedAt: at }));
    const p = startPoller({ store, tmux: fakeTmux(panes), intervalMs: 100000, deadCheckMs: 0, retireMs: 600000, now });
    clock += 3_600_000; store.unarchive('a', now());
    clock += 1000; await p.tick();
    clock += 1000; await p.tick();
    expect(store.get('a')!.archivedAt).toBeUndefined();
    clock += 597_000; await p.tick(); // 599 s after the restore
    expect(store.get('a')!.archivedAt).toBeUndefined();
    clock += 2000; await p.tick(); // 601 s after the restore
    expect(store.get('a')!.archivedAt).toBe(now());
    p.stop();
  });
  it('leaves an archived session alone', async () => {
    const at = new Date(T0).toISOString();
    store.upsert(mk('a', { state: 'exited', exitCode: 0, exitedAt: at, archivedAt: at }));
    const changes: string[] = [];
    store.onChange(c => changes.push(c.type));
    const p = startPoller({ store, tmux: fakeTmux(panes), intervalMs: 100000, deadCheckMs: 0, retireMs: 600000, now });
    clock += 3_600_000; await p.tick();
    expect(store.get('a')!.archivedAt).toBe(at);
    expect(changes).toEqual([]);
    p.stop();
  });
  it('ignores sessions without a terminal', async () => {
    store.upsert(mk('h', { tmuxSession: null, source: 'hook_only' }));
    const p = startPoller({ store, tmux: fakeTmux(panes), intervalMs: 100000, deadCheckMs: 0, now });
    clock += 1000; await p.tick();
    expect(store.get('h')!.state).toBe('working');
    p.stop();
  });
});

describe('poller prompt handling', () => {
  it('does not re-apply a prompt while the pane is unchanged', async () => {
    panes['ledge-a'] = PROMPT; store.upsert(mk('a'));
    const p = startPoller({ store, tmux: fakeTmux(panes), intervalMs: 100000, now });
    let updates = 0;
    clock += 1000; await p.tick();
    store.onChange(() => updates++);
    clock += 1000; await p.tick(); clock += 1000; await p.tick();
    expect(updates).toBe(0);
    p.stop();
  });
});

describe('poller robustness', () => {
  it('re-applies a prompt shadowed by a recent hook once the guard window passes, on an unchanged pane', async () => {
    panes['ledge-a'] = 'idle'; store.upsert(mk('a'));
    const p = startPoller({ store, tmux: fakeTmux(panes), intervalMs: 100000, now });
    clock += 1000; await p.tick(); // seed
    store.apply('a', { name: 'PreToolUse', at: now(), source: 'hook', tool: 'Bash' } as never);
    clock += 1000; panes['ledge-a'] = PROMPT; await p.tick();
    expect(store.get('a')!.state).toBe('working');
    clock += 2000; await p.tick();
    expect(store.get('a')!.state).toBe('waiting_permission');
    expect(store.get('a')!.pending?.source).toBe('pane');
    p.stop();
  });
  it('skips a session whose capture failed: no activity bump, no preview', async () => {
    panes['ledge-a'] = 'x'; store.upsert(mk('a'));
    const p = startPoller({ store, tmux: fakeTmux(panes), intervalMs: 100000, now, broadcastPreview: (id, l) => previews.push(l) });
    clock += 1000; await p.tick();
    expect(previews).toEqual([['x']]);
    failing['ledge-a'] = true; clock += 1000; await p.tick();
    expect(store.get('a')!.lastActivityAt).toBe(new Date(T0).toISOString());
    expect(previews).toEqual([['x']]);
    p.stop();
  });
  it('#302 a Codex terminal that cannot be captured: its held request waits from the hook until a capture works again', async () => {
    panes['ledge-a'] = 'x'; store.upsert(mk('a', { tool: 'codex', state: 'working' }));
    const p = startPoller({ store, tmux: fakeTmux(panes), intervalMs: 100000, now });
    clock += 1000; await p.tick();
    store.apply('a', { name: 'PermissionRequest', at: now(), source: 'hook', tool: 'Bash', text: 'touch /x' });
    expect(store.get('a')!.state).toBe('working'); // held: the dialog would prove it
    failing['ledge-a'] = true; clock += 1000; await p.tick();
    expect(store.get('a')).toMatchObject({ state: 'waiting_permission', paneUnreadable: true, pending: { source: 'hook', tool: 'Bash', text: 'touch /x' } });
    clock += 1000; await p.tick(); // once, not every tick
    delete failing['ledge-a']; panes['ledge-a'] = 'y'; clock += 1000; await p.tick();
    expect(store.get('a')!.paneUnreadable).toBeUndefined();
    expect(store.get('a')!.pending).toMatchObject({ source: 'hook', text: 'touch /x' }); // the shown request stays
    p.stop();
  });
  it('one throwing session does not abort the tick for later sessions', async () => {
    panes['ledge-a'] = 'x'; panes['ledge-b'] = PROMPT;
    store.upsert(mk('a')); store.upsert(mk('b'));
    throwing['ledge-a'] = true;
    const p = startPoller({ store, tmux: fakeTmux(panes), intervalMs: 100000, now });
    clock += 5000; await p.tick();
    expect(store.get('b')!.state).toBe('waiting_permission');
    p.stop();
  });
});

const fx = (n: string) => readFileSync(new URL(`./fixtures/panes/${n}.txt`, import.meta.url), 'utf8');

describe('poller rest detection', () => {
  it('turns a working session idle once the pane has rested for a while, never on the first sighting', async () => {
    panes['ledge-a'] = fx('claude2-rest-after-deny'); store.upsert(mk('a'));
    const p = startPoller({ store, tmux: fakeTmux(panes), intervalMs: 100000, now });
    clock += 1000; await p.tick();
    expect(store.get('a')!.state).toBe('working');
    clock += 1000; await p.tick();
    expect(store.get('a')!.state).toBe('working');
    clock += 1000; await p.tick();
    expect(store.get('a')!.state).toBe('idle');
    p.stop();
  });
  it('keeps a session working while its status line says a turn runs', async () => {
    panes['ledge-a'] = fx('claude2-working-status'); store.upsert(mk('a'));
    const p = startPoller({ store, tmux: fakeTmux(panes), intervalMs: 100000, now });
    for (let i = 0; i < 5; i++) { clock += 1000; await p.tick(); }
    expect(store.get('a')!.state).toBe('working');
    p.stop();
  });
  it('a plan found in the pane reaches the session with its body', async () => {
    panes['ledge-a'] = fx('cursor-plan'); store.upsert(mk('a', { tool: 'cursor', state: 'working' }));
    const p = startPoller({ store, tmux: fakeTmux(panes), intervalMs: 100000, now });
    for (let i = 0; i < 4; i++) { clock += 1000; await p.tick(); }
    expect(store.get('a')!.pending).toMatchObject({ kind: 'plan', text: 'Add line d to notes.txt', source: 'pane' });
    expect(store.get('a')!.pending?.body).toContain('No other files need to change.');
    p.stop();
  });
  it('Claude without hooks: a plan found in the pane reads its text from the session transcript', async () => {
    const transcriptPath = join(process.env.LEDGE_HOME!, 'claude.jsonl');
    writeFileSync(transcriptPath, JSON.stringify({ type: 'assistant', uuid: 'u1', timestamp: now(), message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_1', name: 'ExitPlanMode', input: { plan: '# Add README\n\n1. Write it' } }] } }) + '\n');
    panes['ledge-a'] = fx('claude2-plan'); store.upsert(mk('a', { transcriptPath }));
    const p = startPoller({ store, tmux: fakeTmux(panes), intervalMs: 100000, now });
    for (let i = 0; i < 4; i++) { clock += 1000; await p.tick(); }
    expect(store.get('a')!.pending).toMatchObject({ kind: 'plan', body: '# Add README\n\n1. Write it', source: 'pane' });
    p.stop();
  });
  it('clears a plan dismissed in the terminal once the input box is back', async () => {
    const pending = { kind: 'plan' as const, text: '# Plan', source: 'hook' as const };
    panes['ledge-a'] = fx('claude2-plan'); store.upsert(mk('a', { state: 'waiting_permission', pending, lastHookAt: now() }));
    const p = startPoller({ store, tmux: fakeTmux(panes), intervalMs: 100000, now });
    for (let i = 0; i < 4; i++) { clock += 1000; await p.tick(); }
    expect(store.get('a')!.pending?.kind).toBe('plan');
    panes['ledge-a'] = fx('claude2-rest-after-deny');
    for (let i = 0; i < 4; i++) { clock += 1000; await p.tick(); }
    expect(store.get('a')!.state).toBe('idle');
    expect(store.get('a')!.pending).toBeUndefined();
    p.stop();
  });
  it('surfaces the workspace trust dialog of a starting session', async () => {
    panes['ledge-a'] = fx('claude2-trust'); store.upsert(mk('a', { state: 'starting' }));
    const p = startPoller({ store, tmux: fakeTmux(panes), intervalMs: 100000, now });
    clock += 1000; await p.tick();
    expect(store.get('a')!.state).toBe('waiting_permission');
    expect(store.get('a')!.pending?.text).toBe('Trust this folder? /home/dev/demo');
    p.stop();
  });
  it('refreshes repository fields on first sight and on the dead check, hook-only sessions included', async () => {
    store.upsert(mk('a')); store.upsert(mk('h', { tmuxSession: null, source: 'hook_only', cwd: '/h' }));
    const calls: string[] = [];
    const p = startPoller({ store, tmux: fakeTmux({ 'ledge-a': 'x' }), intervalMs: 1_000_000, deadCheckMs: 1_000_000, now, gitInfo: async cwd => { calls.push(cwd); return { repo: 'r', repoPath: cwd, branch: 'main', worktree: false }; } });
    await p.tick();
    expect(calls.sort()).toEqual(['/h', mk('a').cwd].sort()); expect(store.get('h')?.branch).toBe('main');
    await p.tick(); expect(calls).toHaveLength(2); // no dead check yet: no refresh
    p.stop();
  });
  it('reads the branch in the folder the agent works in now (workdir), and again as soon as it changes (R10)', async () => {
    store.upsert(mk('a', { tmuxSession: null, cwd: '/w', workdir: '/w-worktrees/feat-x' }));
    const calls: string[] = [];
    const p = startPoller({ store, tmux: fakeTmux({}), intervalMs: 1_000_000, deadCheckMs: 1_000_000, now,
      gitInfo: async cwd => { calls.push(cwd); return { repo: 'w', repoPath: '/w', branch: cwd === '/w' ? 'main' : cwd.split('/').pop()!, worktree: cwd !== '/w' }; } });
    try {
      await p.tick();
      expect(calls).toEqual(['/w-worktrees/feat-x']);
      expect(store.get('a')?.branch).toBe('feat-x');
      store.patch('a', { workdir: '/w-worktrees/feat-y' });
      await p.tick();
      expect(calls).toEqual(['/w-worktrees/feat-x', '/w-worktrees/feat-y']);
      expect(store.get('a')?.branch).toBe('feat-y');
      await p.tick(); expect(calls).toHaveLength(2);
    } finally { p.stop(); }
  });
});

describe('a helper that stays silent (issue #1)', () => {
  it('is taken as finished after HELPER_STALE_MS without an event, then leaves as a finished one does', async () => {
    store.upsert(mk('a', { tmuxSession: null, state: 'idle', helpers: [
      { id: 'quiet', kind: 'Explore', task: '', state: 'working', lastAt: now() },
      { id: 'busy', kind: 'Explore', task: '', state: 'working', lastAt: new Date(T0 + HELPER_STALE_MS - 1000).toISOString() },
      { id: 'asks', kind: 'Explore', task: '', state: 'waiting_permission', lastAt: now() }] }));
    const p = startPoller({ store, tmux: fakeTmux(panes), intervalMs: 1_000_000, now });
    try {
      clock += HELPER_STALE_MS;
      await p.tick();
      expect(store.get('a')!.helpers.map(h => [h.id, h.state, h.finishedAt ?? null])).toEqual([
        ['quiet', 'exited', new Date(clock).toISOString()], ['busy', 'working', null], ['asks', 'waiting_permission', null]]);
      clock += 5 * 60 * 1000;
      await p.tick();
      expect(store.get('a')!.helpers.map(h => h.id)).toEqual(['busy', 'asks']);
    } finally { p.stop(); }
  });
  it('one from an older daemon (no lastAt) is dated by its parent\'s last hook; one whose request waits never goes stale', async () => {
    store.upsert(mk('a', { tmuxSession: null, lastHookAt: now(), helpers: [{ id: 'old', kind: 'Explore', task: '', state: 'working' }] }));
    store.upsert(mk('b', { tmuxSession: null, helpers: [{ id: 'h', kind: 'Explore', task: '', state: 'working', lastAt: now() }],
      pending: { helperId: 'h', kind: 'permission', text: 'Allow?', source: 'hook' } }));
    const p = startPoller({ store, tmux: fakeTmux(panes), intervalMs: 1_000_000, now });
    try {
      clock += HELPER_STALE_MS - 1;
      await p.tick();
      expect(store.get('a')!.helpers[0]!.state).toBe('working');
      clock += 1;
      await p.tick();
      expect(store.get('a')!.helpers[0]!.state).toBe('exited');
      expect(store.get('b')!.helpers[0]!.state).toBe('working');
    } finally { p.stop(); }
  });
});

describe('agy truncated edit dialog', () => {
  const fullTallBody = [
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
    '-     extraRemoved1();',
    '-     extraRemoved2();',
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
    '+     this.map.set(key, e);',
    ...Array.from({ length: 26 }, (_, i) => `+     restLine(${i});`)
  ].join('\n');

  it('drops truncated edits without a matching PreToolUse diff (even on the same path) and picks up late or parallel hooks', async () => {
    const tall = fx('agy-permission-edit-tall');
    const headless = tall.split('\n').filter((_, i) => i !== 2).join('\n');
    panes['ledge-a'] = tall;
    store.upsert(mk('a', { tool: 'agy' }));
    let edits: Array<{ path: string; body: string; tool: string }> = [];
    const p = startPoller({ store, tmux: fakeTmux(panes), intervalMs: 1_000_000, now, hookEdits: () => edits });
    try {
      // No PreToolUse yet: dropped.
      clock += 1000; await p.tick();
      expect(store.get('a')!.pending).toBeUndefined();
      // Stale PreToolUse for the SAME file with a different diff: still rejected (never show edit A for edit B).
      edits = [{ path: '/home/dev/demo/src/cache.js', body: '- old\n+ new', tool: 'edit_file' }];
      clock += 1000; await p.tick();
      expect(store.get('a')!.pending).toBeUndefined();
      // Late PreToolUse arrives while the pane is unchanged (alongside a parallel edit on another file): resolved on next tick.
      edits = [
        { path: '/home/dev/demo/src/other.js', body: '- foo\n+ bar', tool: 'edit_file' },
        { path: '/home/dev/demo/src/cache.js', body: fullTallBody, tool: 'edit_file' }
      ];
      clock += 1000; await p.tick();
      expect(store.get('a')!.pending).toMatchObject({ kind: 'diff', text: 'Edit /home/dev/demo/src/cache.js', body: fullTallBody });
      expect(store.get('a')!.pending!.tool).toBeUndefined();
      // Even when the path scrolled off the top, visible diff lines tie the headless dialog to its full diff.
      store.apply('a', { name: 'Decided', at: now(), source: 'daemon', decision: 'accept' });
      panes['ledge-a'] = headless;
      clock += 1000; await p.tick();
      expect(store.get('a')!.pending).toMatchObject({ kind: 'diff', text: 'Edit /home/dev/demo/src/cache.js', body: fullTallBody });
      expect(store.get('a')!.pending!.tool).toBeUndefined();
      // The pane stays the same while a second edit with the same lines is held for another file: the dialog could be
      // either now, so it is no longer offered once answered or withdrawn.
      store.apply('a', { name: 'Decided', at: now(), source: 'daemon', decision: 'accept' });
      edits = [...edits, { path: '/home/dev/demo/src/copy.js', body: fullTallBody, tool: 'edit_file' }];
      clock += 1000; await p.tick();
      expect(store.get('a')!.pending).toBeUndefined();
      // Once that other edit is done, the same unchanged pane is offered again.
      edits = edits.filter(e => e.path !== '/home/dev/demo/src/copy.js');
      clock += 1000; await p.tick();
      expect(store.get('a')!.pending).toMatchObject({ kind: 'diff', text: 'Edit /home/dev/demo/src/cache.js', body: fullTallBody });
    } finally { p.stop(); }
  });
});

describe('agy command with hidden lines', () => {
  const shown = 'date +%Y\necho ligne 1\necho ligne 2\necho ligne 3\n⋯ (26 lines hidden)';
  const full = ['date +%Y', ...Array.from({ length: 29 }, (_, i) => `echo ligne ${i + 1}`)].join('\n');
  it('stays a request as drawn, becomes the hook\'s whole command when one fits, and goes back when several could', async () => {
    panes['ledge-a'] = fx('agy-164-command-hidden-lines');
    store.upsert(mk('a', { tool: 'agy' }));
    let held: Array<{ text: string; whole: boolean }> = [];
    const p = startPoller({ store, tmux: fakeTmux(panes), intervalMs: 1_000_000, now, hookCommands: () => held });
    const text = async () => { clock += 1000; await p.tick(); return store.get('a')!.pending?.text; };
    try {
      expect(await text()).toBe(shown);
      expect(store.get('a')!.state).toBe('waiting_permission');
      expect(store.get('a')!.pending).toMatchObject({ kind: 'permission', noAlways: true, noNote: true, terminal: { why: 'cut', asks: 'permission', hidden: 26 } });
      held = [{ text: full, whole: true }];
      expect(await text()).toBe(full);
      expect(store.get('a')!.pending).toEqual({ kind: 'permission', text: full, options: undefined, source: 'pane' });
      held = [...held, { text: full.replace('ligne 29', 'autre'), whole: true }];
      expect(await text()).toBe(shown);
      expect(store.get('a')!.pending?.terminal?.why).toBe('cut');
    } finally { p.stop(); }
  });
});

describe('what the poller tells of an agy', () => {
  it('says what each look read: a request, a window it does not read, half a request, the prompt at rest', async () => {
    const seen: unknown[] = []; const waits = { step: (_: string, v: unknown) => { seen.push(v); }, forget: () => { seen.push('forgotten'); }, announced: async () => undefined };
    const twoHeads = fx('agy-164-subagent').replace(' ┃ date +%Y', ' ┃ echo\n ┃ self: Other needs approval for Bash\n ┃ date +%Y');
    store.upsert(mk('a', { tool: 'agy' })); store.upsert(mk('c'));
    panes['ledge-c'] = PROMPT;
    const p = startPoller({ store, tmux: fakeTmux(panes), intervalMs: 1_000_000, now, waits });
    const look = async (pane: string) => { panes['ledge-a'] = pane; clock += 1000; await p.tick(); return seen.at(-1); };
    try {
      expect(await look(fx('agy-164-mcp'))).toEqual({ read: true, rest: false });
      expect(await look(fx('agy-164-mcp').replace(/^MCP$/m, 'Plan approval'))).toEqual({ read: false, rest: false, window: 'maybe' });
      expect(await look(twoHeads)).toEqual({ read: false, rest: false, window: 'sure' });
      expect(await look(twoHeads)).toEqual({ read: false, rest: false, window: 'sure' });
      await look(fx('agy-rest-ask')); await look(fx('agy-rest-ask'));
      expect(await look(fx('agy-rest-ask'))).toEqual({ read: false, rest: true });
      expect(seen).toHaveLength(7);
      store.apply('a', { name: 'SessionEnd', at: now(), source: 'hook' }); await p.tick();
      expect(seen.at(-1)).toBe('forgotten');
    } finally { p.stop(); }
  });
});

describe('agy window Ledge does not read', () => {
  const traces = () => { try { return readFileSync(join(process.env.LEDGE_HOME!, 'daemon.log'), 'utf8').split('\n').filter(l => l.includes('agy window not read')); } catch { return []; } };
  it('is logged once per window, with agy\'s version when seen, never its content', async () => {
    const unknown = fx('agy-164-mcp').replace(/^MCP$/m, 'Plan approval').replace('google-search-console/get_capabilities\n', 'curl -H token=s3cret dev@example.com\n');
    store.upsert(mk('a', { tool: 'agy' }));
    panes['ledge-a'] = fx('agy-rest-banner');
    const p = startPoller({ store, tmux: fakeTmux(panes), intervalMs: 1_000_000, now });
    const tick = async () => { clock += 1000; await p.tick(); };
    try {
      await tick();
      panes['ledge-a'] = unknown;
      await tick(); expect(traces()).toEqual([]); // a frame being drawn is not a window yet
      await tick(); await tick();
      panes['ledge-a'] = `${unknown}\n`; // drawn again
      await tick(); await tick();
      expect(traces()).toHaveLength(1);
      expect(traces()[0]).toContain('agy window not read in session a: agy 1.5.17, title "Plan approval", last line "↑/↓ Navigate · tab Amend | esc to cancel"');
      expect(readFileSync(join(process.env.LEDGE_HOME!, 'daemon.log'), 'utf8')).not.toMatch(/s3cret|example\.com/);
      panes['ledge-a'] = fx('agy-rest-ask'); await tick();
      panes['ledge-a'] = unknown; await tick(); await tick();
      expect(traces()).toHaveLength(2);
    } finally { p.stop(); }
  });
  it('says the version is unknown when it was never on screen', async () => {
    store.upsert(mk('a', { tool: 'agy' }));
    panes['ledge-a'] = fx('agy-164-mcp').replace(/^MCP$/m, 'Plan approval');
    const p = startPoller({ store, tmux: fakeTmux(panes), intervalMs: 1_000_000, now });
    try { await p.tick(); await p.tick(); expect(traces()[0]).toContain('agy version unknown, title'); } finally { p.stop(); }
  });
});
