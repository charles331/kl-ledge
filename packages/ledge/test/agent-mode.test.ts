import { describe, it, expect, beforeEach } from 'vitest';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SessionSchema, type Session } from '@ledge/protocol';
import { claudeAdapter } from '../src/adapters/claude.js';
import { mapHook } from '../src/cli/hook.js';
import { Store } from '../src/daemon/store.js';
import { startPoller } from '../src/daemon/poller.js';
import type { Tmux } from '../src/tmux.js';

/** Issue #64 lot 2: the agent's permission mode on the session, from its hooks and (Claude Code) its pane's mode line. */
const fx = (name: string) => readFileSync(new URL(`./fixtures/panes/${name}.txt`, import.meta.url), 'utf8');
const at = '2026-12-21T18:00:00.000Z';
let clock = Date.parse(at); const now = () => new Date(clock).toISOString();
const mk = (id: string, extra: Partial<Session> = {}): Session => ({
  id, name: 'Otto', tool: 'claude', cwd: '/w', project: 'w', title: 'Otto · w', tmuxSession: `ledge-${id}`,
  state: 'working', helpers: [], startedAt: now(), lastActivityAt: now(), source: 'launcher', ...extra
});
function fakeTmux(panes: Record<string, string>): Tmux {
  return {
    async newSession() {}, async sendText() {}, async sendKeys() {},
    async capture(n, lines) { return (panes[n] ?? '').split('\n').slice(-lines).join('\n'); }, async hasSession(n) { return n in panes; },
    async listSessions() { return Object.keys(panes); }, async setOption() {}, async killSession(n) { delete panes[n]; }, attachArgs: () => []
  };
}

beforeEach(() => {
  process.env.LEDGE_HOME = mkdtempSync(join(tmpdir(), 'ledge-mode-'));
  delete process.env.LEDGE_SESSION; delete process.env.LEDGE_CODEX_SESSION; delete process.env.LEDGE_CODEX_HOOK_SESSION;
  clock = Date.parse(at);
});

describe('the agent\'s mode (issue #64 lot 2)', () => {
  it('Claude Code 2.1.353: the mode line under the input box, in its hooks\' words, for each mode Shift+Tab cycles', () => {
    expect(claudeAdapter.paneMode!(fx('claude2-353-mode-manual'))).toBe('default');
    expect(claudeAdapter.paneMode!(fx('claude2-353-mode-accept-edits'))).toBe('acceptEdits');
    expect(claudeAdapter.paneMode!(fx('claude2-353-mode-plan'))).toBe('plan');
    expect(claudeAdapter.paneMode!(fx('claude2-353-mode-auto'))).toBe('auto');
    // Earlier versions draw the same lines, with more after them (« esc to interrupt », « ← 2 agents »).
    expect(claudeAdapter.paneMode!(fx('claude2-working-status'))).toBe('plan');
    expect(claudeAdapter.paneMode!(fx('claude2-rest-after-deny'))).toBe('default');
  });

  it('no mode read where none shows: a dialog over the input box, no input box, the words elsewhere on screen', () => {
    expect(claudeAdapter.paneMode!(fx('claude2-353-permission-bash'))).toBeNull();
    expect(claudeAdapter.paneMode!('just text')).toBeNull();
    // The same words in the conversation, above the input box, are not its mode line.
    const quoted = fx('claude2-353-mode-manual').replace('❯ ', '  ⏵⏵ auto mode on (shift+tab to cycle)\n❯ ');
    expect(claudeAdapter.paneMode!(quoted)).toBe('default');
  });

  it('a hook carries the session\'s permission_mode; a subagent\'s hook carries none', () => {
    expect(mapHook('claude', 'UserPromptSubmit', { session_id: 's', prompt: 'hi', permission_mode: 'plan' }, at)?.event).toMatchObject({ permissionMode: 'plan' });
    expect(mapHook('claude', 'Stop', { session_id: 's' }, at)?.event).not.toHaveProperty('permissionMode');
    expect(mapHook('codex', 'SessionStart', { session_id: 'c', source: 'startup', permission_mode: 'default' }, at)?.event).toMatchObject({ permissionMode: 'default' });
    const helper = mapHook('claude', 'PreToolUse', { session_id: 's', agent_id: 'a1', agent_type: 'Explore', tool_name: 'Read', tool_input: { file_path: '/x' }, permission_mode: 'acceptEdits' }, at)?.event;
    expect(helper?.helperId).toBeDefined();
    expect(helper).not.toHaveProperty('permissionMode');
  });

  it('the session keeps the newest mode, from a hook or the pane; a helper\'s event or an exited session changes nothing', () => {
    const store = new Store(); store.upsert(mk('a'));
    store.apply('a', { name: 'UserPromptSubmit', at, source: 'hook', text: 'go', permissionMode: 'default' });
    expect(store.get('a')?.permissionMode).toBe('default');
    store.apply('a', { name: 'PaneMode', at, source: 'pane', permissionMode: 'plan' });
    expect(store.get('a')).toMatchObject({ permissionMode: 'plan', state: 'working' });
    store.apply('a', { name: 'PreToolUse', at, source: 'hook', tool: 'Read', helperId: 'h1', permissionMode: 'auto' });
    expect(store.get('a')?.permissionMode).toBe('plan');
    store.apply('a', { name: 'SessionEnd', at, source: 'hook', exitCode: 0 });
    store.apply('a', { name: 'PaneMode', at, source: 'pane', permissionMode: 'auto' });
    expect(store.get('a')?.permissionMode).toBe('plan');
  });

  it('the poller says a Shift+Tab made in the terminal at once, and only when the mode changed', async () => {
    const store = new Store(); const panes: Record<string, string> = { 'ledge-a': fx('claude2-353-mode-manual') };
    store.upsert(mk('a', { state: 'idle' }));
    const modes: string[] = [];
    store.onEvent((_id, ev) => { if (ev.name === 'PaneMode') modes.push(ev.permissionMode!); });
    const p = startPoller({ store, tmux: fakeTmux(panes), intervalMs: 100000, now });
    clock += 1000; await p.tick();
    panes['ledge-a'] = fx('claude2-353-mode-accept-edits'); clock += 1000; await p.tick();
    clock += 1000; await p.tick(); // the same pane: nothing new
    panes['ledge-a'] = fx('claude2-353-mode-plan'); clock += 1000; await p.tick();
    expect(modes).toEqual(['default', 'acceptEdits', 'plan']);
    expect(store.get('a')?.permissionMode).toBe('plan');
    p.stop();
  });

  it('the field is optional both ways: an older daemon\'s session parses without it, an older reader drops it', () => {
    const s = mk('a');
    expect(SessionSchema.parse(s)).not.toHaveProperty('permissionMode');
    expect(SessionSchema.parse({ ...s, permissionMode: 'someNewMode' })).toMatchObject({ permissionMode: 'someNewMode' });
    expect(SessionSchema.omit({ permissionMode: true }).parse({ ...s, permissionMode: 'plan' })).not.toHaveProperty('permissionMode');
  });
});
