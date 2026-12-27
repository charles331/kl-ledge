import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session, SessionEvent } from '@ledge/protocol';
import { Store } from '../src/daemon/store.js';
import { createAgentWaits, UNREAD_MS, type PaneView } from '../src/daemon/agentWaits.js';
import type { ControlProcess } from '../src/mobile/terminal.js';

const T0 = Date.parse('2026-12-27T10:00:00.000Z');
let clock = T0; const now = () => new Date(clock).toISOString();
const mk = (extra: Partial<Session> = {}): Session => ({ id: 'a', name: 'Nova', tool: 'agy', cwd: '/w', project: 'w', title: 't', tmuxSession: 'ledge-a', state: 'working', helpers: [], startedAt: now(), lastActivityAt: now(), source: 'launcher', ...extra });
const BUSY: PaneView = { read: false, rest: false }, REST: PaneView = { read: false, rest: true }, READ: PaneView = { read: true, rest: false }, WINDOW: PaneView = { read: false, rest: false, window: 'maybe' };
const MCP = { state: 'blocked', kind: 'permission', msg: 'Approve McpTool: search/get' };
const WORKING = { state: 'working', msg: '' };
const readCard = { kind: 'permission', text: 'date', source: 'pane' } as const;
let store: Store;
beforeEach(() => { clock = T0; store = new Store(); store.upsert(mk()); });
const pending = () => store.get('a')?.pending;
const ev = (name: SessionEvent['name'], more: Partial<SessionEvent> = {}) => store.apply('a', { name, at: now(), source: 'hook', ...more } as SessionEvent);
const make = (more = {}) => createAgentWaits({ store, now, ...more });

describe('agy waits on a window Ledge does not read', () => {
  it('is shown after 2 s, once, and leaves when agy goes on', () => {
    const w = make(), seen: unknown[] = [];
    store.onApply((b, a) => { if (!b?.pending && a.pending) seen.push(a.pending); });
    w.step('a', BUSY); w.signal('a', MCP); w.step('a', BUSY);
    clock += UNREAD_MS - 1; w.step('a', BUSY); expect(pending()).toBeUndefined();
    clock += 1; w.step('a', BUSY);
    expect(store.get('a')?.state).toBe('waiting_permission');
    expect(pending()).toMatchObject({ kind: 'question', text: MCP.msg, terminal: { why: 'unread', asks: 'permission', alert: expect.any(String) } });
    expect(pending()?.options).toBeUndefined();
    for (let i = 0; i < 5; i++) { clock += 1000; w.step('a', BUSY); w.signal('a', MCP); }
    expect(seen).toHaveLength(1);
    w.signal('a', WORKING);
    expect(pending()).toBeUndefined(); expect(store.get('a')?.state).toBe('working');
  });
  it('a question waits as one', () => {
    const w = make(); w.step('a', BUSY); w.signal('a', { state: 'blocked', kind: 'question', msg: 'Tea or coffee?' });
    clock += UNREAD_MS; w.step('a', BUSY);
    expect(store.get('a')?.state).toBe('waiting_input'); expect(pending()?.terminal?.asks).toBe('question');
  });
  it('a passing `blocked` at the start shows nothing (antigravity-cli#2227)', () => {
    const w = make(); w.step('a', BUSY); w.signal('a', { state: 'blocked', kind: 'auth', msg: '' });
    clock += 1500; w.step('a', BUSY); w.signal('a', { state: 'idle', msg: '' });
    clock += 5000; w.step('a', REST); expect(pending()).toBeUndefined();
  });
  it('« Approve plan » with the prompt back shows nothing (antigravity-cli#1765); elsewhere it does', () => {
    const w = make(), plan = { state: 'blocked', kind: 'permission', msg: 'Approve plan' };
    w.step('a', REST); w.signal('a', plan); clock += UNREAD_MS; w.step('a', REST); expect(pending()).toBeUndefined();
    w.step('a', WINDOW); expect(pending()?.text).toBe('Approve plan');
    w.step('a', REST); expect(pending()).toBeUndefined();
  });
  it('a `working` that stays neither shows nor keeps anything (antigravity-cli#1915, #2593)', () => {
    const w = make(); w.step('a', BUSY); w.signal('a', WORKING);
    clock += 60_000; w.step('a', REST); ev('PaneIdle', { source: 'pane' });
    expect(store.get('a')).toMatchObject({ state: 'idle' }); expect(pending()).toBeUndefined();
    ev('PanePrompt', { source: 'pane', kind: 'permission', text: 'date' }); w.step('a', READ);
    expect(pending()?.text).toBe('date');
  });
  it('another tool\'s hook or a prompt under the window does not end it', () => {
    const w = make(); w.step('a', BUSY); w.signal('a', MCP); clock += UNREAD_MS; w.step('a', BUSY);
    const alert = pending()?.terminal?.alert;
    for (const n of ['PreToolUse', 'PostToolUse', 'Stop'] as const) ev(n, { tool: 'run_command' });
    ev('PaneIdle', { source: 'pane' });
    expect(pending()?.terminal?.alert).toBe(alert); expect(store.get('a')?.state).toBe('waiting_permission');
    ev('SessionEnd', { exitCode: 0 }); expect(store.get('a')?.state).toBe('exited'); expect(pending()).toBeUndefined();
  });
});

describe('the screen first', () => {
  it('a request read in time never shows as unread, nor again as one when the screen blinks', () => {
    const w = make(); w.step('a', BUSY); w.signal('a', MCP);
    ev('PanePrompt', { source: 'pane', kind: 'permission', text: 'date' }); w.step('a', READ);
    clock += 10_000; w.step('a', BUSY); expect(pending()).toEqual(expect.objectContaining(readCard));
  });
  it('one read later takes the place of the alert, with nothing left of it', () => {
    const w = make(); w.step('a', BUSY); w.signal('a', MCP); clock += UNREAD_MS; w.step('a', BUSY);
    ev('PanePrompt', { source: 'pane', kind: 'permission', text: 'date' }); w.step('a', READ);
    expect(pending()).toMatchObject(readCard); expect(pending()).not.toHaveProperty('terminal'); expect(pending()).not.toHaveProperty('noNote');
  });
  it('its card closes when agy goes on, once the screen moved on, and not under an answer from Ledge', () => {
    let busy = true; const w = make({ busy: () => busy });
    w.step('a', BUSY); w.signal('a', MCP); ev('PanePrompt', { source: 'pane', kind: 'permission', text: 'date' }); w.step('a', READ);
    w.signal('a', WORKING); clock += 1000;
    w.step('a', READ); expect(pending()).toBeDefined();
    w.step('a', BUSY); expect(pending()).toBeDefined();
    busy = false; w.step('a', BUSY); expect(pending()).toBeUndefined();
  });
  it('a card left from the request before gives way to a new one that is not read', () => {
    const w = make(); store.upsert(mk({ state: 'waiting_permission', pending: { ...readCard } }));
    w.step('a', BUSY); w.signal('a', MCP); clock += UNREAD_MS; w.step('a', BUSY);
    expect(pending()?.text).toBe(MCP.msg);
  });
  it('without a signal, an unknown window is not taken for a request; half of one is', () => {
    const w = make(); w.step('a', BUSY);
    for (let i = 0; i < 5; i++) { clock += 1000; w.step('a', WINDOW); }
    expect(pending()).toBeUndefined();
    const half: PaneView = { ...WINDOW, window: 'sure' };
    w.step('a', half); clock += UNREAD_MS; w.step('a', half);
    expect(pending()).toMatchObject({ text: '', terminal: { why: 'unread', asks: 'permission' } });
    w.step('a', BUSY); expect(pending()).toBeUndefined();
  });
});

describe('« Masquer cette alerte »', () => {
  it('hides the alert shown, not the next one', () => {
    const w = make(); w.step('a', REST); w.signal('a', MCP); clock += UNREAD_MS; w.step('a', REST);
    const alert = pending()!.terminal!.alert!;
    expect(w.hide('a', 'other')).toBe(false); expect(pending()).toBeDefined();
    expect(w.hide('a', alert)).toBe(true);
    expect(pending()).toBeUndefined(); expect(store.get('a')?.state).toBe('idle');
    clock += 60_000; w.step('a', REST); w.signal('a', MCP); w.step('a', REST); expect(pending()).toBeUndefined();
    expect(w.hide('a', alert)).toBe(false);
    w.signal('a', WORKING); w.signal('a', MCP); clock += UNREAD_MS; w.step('a', BUSY);
    expect(pending()?.terminal?.alert).toBeDefined(); expect(pending()?.terminal?.alert).not.toBe(alert);
  });
});

describe('a daemon that starts again', () => {
  const left = { kind: 'question', text: MCP.msg, source: 'pane', noAlways: true, noNote: true, terminal: { why: 'unread', asks: 'permission', alert: 'old' } } as const;
  const restart = (extra: Partial<Session>) => { store = new Store(); store.upsert(mk(extra)); clock += 5000; return make(); };
  it('keeps the alert the last one showed, and its id when agy says it again', () => {
    const w = restart({ state: 'waiting_permission', pending: { ...left } });
    for (let i = 0; i < 5; i++) { clock += 1000; w.step('a', BUSY); }
    expect(pending()).toEqual(left);
    w.signal('a', MCP); w.step('a', BUSY); expect(pending()?.terminal?.alert).toBe('old');
    w.signal('a', WORKING); expect(pending()).toBeUndefined();
  });
  it.each([['its prompt', () => {}, REST], ['a hook', () => ev('PostToolUse', { tool: 'x' }), BUSY]] as const)('drops one answered meanwhile on %s', (_n, act, view) => {
    const w = restart({ state: 'waiting_permission', pending: { ...left } });
    w.step('a', BUSY); clock += 1000; act(); w.step('a', view); expect(pending()).toBeUndefined();
  });
  it('closes a card read before it, once agy goes on and the screen too', () => {
    const w = restart({ state: 'waiting_input', pending: { ...readCard } });
    w.step('a', READ); w.signal('a', WORKING); clock += 1000; w.step('a', READ); expect(pending()).toBeDefined();
    w.step('a', BUSY); expect(pending()).toBeUndefined();
  });
  it('shows a window that opened while no daemon listened, until it closes', () => {
    const w = restart({}); w.step('a', WINDOW); clock += UNREAD_MS; w.step('a', WINDOW);
    expect(pending()?.terminal?.why).toBe('unread');
    w.step('a', BUSY); expect(pending()).toBeUndefined();
    clock += 5000; w.step('a', WINDOW); clock += 5000; w.step('a', WINDOW); expect(pending()).toBeUndefined();
  });
});

describe('the control client', () => {
  const fake = () => {
    const procs: { data: (s: string) => void; exit: () => void; killed: boolean }[] = [];
    const spawn = vi.fn((): ControlProcess => {
      const p = { data: (_: string) => {}, exit: () => {}, killed: false };
      procs.push(p);
      return { write() {}, kill() { p.killed = true; }, onData: fn => { p.data = s => fn(Buffer.from(s, 'latin1')); }, onExit: fn => { p.exit = fn; } };
    });
    return { procs, spawn };
  };
  it('is one per agy, opened again after a loss, and gone with the session', () => {
    const { procs, spawn } = fake();
    store.upsert(mk({ id: 'c', tool: 'claude' }));
    const w = make({ controlArgs: (n: string) => ['-C', n], spawn });
    for (let i = 0; i < 3; i++) { w.step('a', BUSY); w.step('c', BUSY); }
    expect(spawn).toHaveBeenCalledTimes(1);
    procs[0]!.data('%output %1 \\033]7501;state=blocked:kind=permission:app=anti\n%output %2 other\n%output %1 gravity:msg=QXBwcm92ZSBzdWJhZ2VudCBhY3Rpb24=\\007\n');
    clock += UNREAD_MS; w.step('a', BUSY); expect(pending()?.text).toBe('Approve subagent action');
    procs[0]!.exit(); w.step('a', BUSY); clock += 6000; w.step('a', BUSY); w.step('a', BUSY);
    expect(spawn).toHaveBeenCalledTimes(2);
    store.remove('a'); expect(procs[1]!.killed).toBe(true);
    w.stop();
  });
  it('does without one where tmux gives none (a pane of the user\'s own server)', () => {
    const { spawn } = fake(); const w = make({ controlArgs: () => null, spawn });
    w.step('a', BUSY); expect(spawn).not.toHaveBeenCalled();
  });
});
