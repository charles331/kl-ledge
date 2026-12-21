import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { NoticeItem, Session } from '@ledge/protocol';
import { Store } from '../src/daemon/store.js';
import { startServer } from '../src/daemon/server.js';
import { History } from '../src/daemon/history.js';
import { cycleTo, ModeOrigins, DECISION_MODE_MS } from '../src/daemon/mode.js';
import { connect } from '../src/client.js';
import type { Tmux } from '../src/tmux.js';
import { until } from './helpers.js';

/** Issue #64 lot 3: a Claude Code session's mode switched from Ledge, by Shift+Tab, and its line in the thread. */
const fx = (name: string) => readFileSync(new URL(`./fixtures/panes/${name}.txt`, import.meta.url), 'utf8');
const SCREEN: Record<string, string> = {
  default: fx('claude2-353-mode-manual'), acceptEdits: fx('claude2-353-mode-accept-edits'), plan: fx('claude2-353-mode-plan'), auto: fx('claude2-353-mode-auto')
};
const DIALOG = fx('claude2-353-permission-bash');
const T0 = '2026-12-21T19:00:00.000Z';

/** A Claude Code pane whose Shift+Tab moves along `cycle`; `frozen`, it ignores it; `dialog`, a dialog covers its input box. */
function claudePane(cycle: string[], start: string) {
  const term = { cycle, at: cycle.indexOf(start), frozen: false, dialog: false, presses: 0, keys: [] as string[], onPress: undefined as (() => void) | undefined };
  const tmux: Tmux = {
    async newSession() {}, async sendText(_n, t) { term.keys.push(`text:${t}`); term.dialog = false; },
    async sendKeys(_n, keys) {
      for (const k of keys) {
        term.keys.push(k);
        if (k === 'BTab') { term.presses++; if (!term.frozen) term.at = (term.at + 1) % term.cycle.length; term.onPress?.(); }
        else term.dialog = false; // a dialog's answer closes it
      }
    },
    async capture() { return term.dialog ? DIALOG : SCREEN[term.cycle[term.at]!]!; },
    async hasSession(n) { return n === 'ledge-a'; }, async listSessions() { return ['ledge-a']; },
    async setOption() {}, async killSession() {}, attachArgs: () => []
  };
  return { term, tmux };
}
const mk = (extra: Partial<Session> = {}): Session => ({
  id: 'a', name: 'Rex', tool: 'claude', cwd: '/w', project: 'w', title: 'Rex · w', tmuxSession: 'ledge-a',
  state: 'idle', helpers: [], startedAt: T0, lastActivityAt: T0, source: 'launcher', permissionMode: 'default', ...extra
});

let store: Store; let history: History; let srv: Awaited<ReturnType<typeof startServer>>; let pane: ReturnType<typeof claudePane>;
async function serve(cycle: string[], start: string, s: Partial<Session> = {}) {
  pane = claudePane(cycle, start);
  store.upsert(mk(s));
  srv = await startServer({ store, tmux: pane.tmux, port: 0, history, modeTiming: { stepMs: 2, waitMs: 60 } });
}
const modeLines = () => history.items('a').filter((i): i is NoticeItem => i.kind === 'notice' && !!i.mode);

beforeEach(() => {
  process.env.LEDGE_HOME = mkdtempSync(join(tmpdir(), 'ledge-mode-switch-'));
  store = new Store(); history = new History({ dir: join(process.env.LEDGE_HOME, 'history') });
});
afterEach(async () => { await srv?.close(); });

const CYCLE = ['default', 'acceptEdits', 'plan', 'auto'];

describe('session.mode (issue #64 lot 3)', () => {
  it('presses Shift+Tab until the mode line shows the mode asked; one line in the thread, from this PC, none for the modes passed', async () => {
    await serve(CYCLE, 'default');
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.mode', id: 'a', mode: 'plan' });
    expect(await c.next('session.mode.changed')).toMatchObject({ id: 'a', mode: 'plan' });
    expect(pane.term.presses).toBe(2);
    expect(store.get('a')?.permissionMode).toBe('plan');
    expect(modeLines().map(i => [i.mode, i.text])).toEqual([[{ to: 'plan', by: { kind: 'pc' } }, 'Mode passé à Plan']]);
    c.close();
  });

  it('the mode it already shows: no key, no line', async () => {
    await serve(CYCLE, 'acceptEdits', { permissionMode: 'acceptEdits' });
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.mode', id: 'a', mode: 'acceptEdits' });
    expect(await c.next('session.mode.changed')).toMatchObject({ mode: 'acceptEdits' });
    expect(pane.term.presses).toBe(0);
    expect(modeLines()).toEqual([]);
    c.close();
  });

  it('a mode not in the cycle (auto mode not enabled): refused once the cycle comes back, the mode unchanged and no line', async () => {
    await serve(['default', 'acceptEdits', 'plan'], 'default');
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.mode', id: 'a', mode: 'auto' });
    expect(await c.next('error')).toMatchObject({ id: 'a', request: 'session.mode', code: 'not_changed' });
    expect(pane.term.presses).toBe(3);
    expect(store.get('a')?.permissionMode).toBe('default');
    expect(modeLines()).toEqual([]);
    c.close();
  });

  it('a terminal that does not follow: refused after one press, the mode it shows kept', async () => {
    await serve(CYCLE, 'default'); pane.term.frozen = true;
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.mode', id: 'a', mode: 'plan' });
    expect(await c.next('error')).toMatchObject({ request: 'session.mode', code: 'not_changed' });
    expect(pane.term.presses).toBe(1);
    expect(store.get('a')?.permissionMode).toBe('default');
    c.close();
  });

  it('stopped on the way: the mode the terminal shows is the session\'s, with its line, and the refusal says it', async () => {
    await serve(CYCLE, 'default');
    // The terminal takes the first press, then stops following.
    const send = pane.tmux.sendKeys.bind(pane.tmux);
    pane.tmux.sendKeys = async (n, k) => { await send(n, k); pane.term.frozen = true; };
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    c.send({ type: 'session.mode', id: 'a', mode: 'plan' });
    expect(await c.next('error')).toMatchObject({ code: 'not_changed', message: 'the terminal still shows acceptEdits' });
    expect(store.get('a')?.permissionMode).toBe('acceptEdits');
    expect(modeLines().map(i => i.mode)).toEqual([{ to: 'acceptEdits', by: { kind: 'pc' } }]);
    c.close();
  });

  it('refused before any key: a dialog open, another agent, a mode Ledge does not switch, a session started without Ledge, an ended one', async () => {
    const cases: Array<[Partial<Session>, string, string, boolean?]> = [
      [{}, 'plan', 'busy', true],
      [{ tool: 'codex' }, 'plan', 'not_changeable'],
      [{}, 'bypassPermissions', 'not_changeable'],
      [{ source: 'hook_only' }, 'plan', 'not_launched'],
      [{ state: 'exited' }, 'plan', 'ended']
    ];
    for (const [s, mode, code, dialog] of cases) {
      await serve(CYCLE, 'default', s); pane.term.dialog = !!dialog;
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      c.send({ type: 'session.mode', id: 'a', mode });
      expect(await c.next('error'), code).toMatchObject({ request: 'session.mode', code });
      expect(pane.term.presses).toBe(0);
      c.close(); await srv.close(); store = new Store();
    }
  });

  it('a request waiting for an answer (its hook came, its dialog not drawn yet): refused before any key, a helper\'s too', async () => {
    const asks: Array<Partial<Session>> = [
      { state: 'working', pending: { kind: 'permission', text: 'Write notes.txt', tool: 'Write', source: 'hook' } },
      { state: 'working', helpers: [{ id: 'h1', kind: 'Explore', task: 'look', state: 'waiting_permission' }] }
    ];
    for (const s of asks) {
      await serve(CYCLE, 'default', s);
      const c = await connect({ port: srv.port }); await c.next('snapshot');
      c.send({ type: 'session.mode', id: 'a', mode: 'plan' });
      expect(await c.next('error')).toMatchObject({ request: 'session.mode', code: 'busy' });
      expect(pane.term.presses).toBe(0);
      c.close(); await srv.close(); store = new Store();
    }
  });

  it('a request that comes up during a switch stops it before the next press, and a decision on it waits for the switch to stop', async () => {
    await serve(CYCLE, 'default', { state: 'working' });
    const c = await connect({ port: srv.port }); await c.next('snapshot');
    pane.term.onPress = () => {
      pane.term.onPress = undefined;
      // Its hook, then its dialog over the input box, and the person's answer from Ledge right away.
      store.apply('a', { name: 'PermissionRequest', at: T0, source: 'hook', tool: 'Bash', text: 'touch zz-probe && ls' });
      pane.term.dialog = true;
      c.send({ type: 'session.decide', id: 'a', decision: 'accept' });
    };
    c.send({ type: 'session.mode', id: 'a', mode: 'plan' });
    expect(await c.next('error')).toMatchObject({ request: 'session.mode', code: 'busy' });
    await until(() => pane.term.keys.some(k => k !== 'BTab'));
    // One Shift+Tab, then only the decision's keys: none of the switch's after the request came.
    expect(pane.term.presses).toBe(1);
    expect(pane.term.keys.slice(pane.term.keys.indexOf('BTab') + 1).every(k => k !== 'BTab')).toBe(true);
    // The press's effect could not be read under the dialog: the next reading is the switch's, from this PC.
    expect(store.get('a')?.permissionMode).toBe('default');
    store.apply('a', { name: 'PaneMode', at: T0, source: 'pane', permissionMode: 'acceptEdits' });
    expect(modeLines().map(i => i.mode)).toEqual([{ to: 'acceptEdits', by: { kind: 'pc' } }]);
    c.close();
  });

  it('a change made in the terminal leaves its line, « in the terminal »; a first reading leaves none', async () => {
    await serve(CYCLE, 'default', { permissionMode: undefined });
    store.apply('a', { name: 'PaneMode', at: T0, source: 'pane', permissionMode: 'default' });
    expect(modeLines()).toEqual([]);
    store.apply('a', { name: 'PaneMode', at: T0, source: 'pane', permissionMode: 'acceptEdits' });
    store.apply('a', { name: 'UserPromptSubmit', at: T0, source: 'hook', text: 'go', permissionMode: 'acceptEdits' });
    expect(modeLines().map(i => i.mode)).toEqual([{ to: 'acceptEdits' }]);
  });

  it('after « Allow and switch to auto mode » from Ledge, the switch to auto is that decision\'s (sheet §4)', async () => {
    await serve(CYCLE, 'default', { state: 'waiting_permission', pending: { kind: 'permission', text: 'rm x', tool: 'Bash', source: 'hook' } });
    store.apply('a', { name: 'Decided', at: T0, source: 'daemon', decision: 'accept', toAuto: true, by: { kind: 'device', id: 'd1', name: 'iPhone de Sam' } });
    store.apply('a', { name: 'PaneMode', at: T0, source: 'pane', permissionMode: 'auto' });
    expect(modeLines().map(i => i.mode)).toEqual([{ to: 'auto', by: { kind: 'device', id: 'd1', name: 'iPhone de Sam' } }]);
  });
});

describe('the Shift+Tab loop and who changed a mode', () => {
  it('cycleTo: no mode line is busy, without a key', async () => {
    let presses = 0;
    const r = await cycleTo({ capture: async () => DIALOG, shiftTab: async () => { presses++; }, read: () => null, sleep: async () => {}, safe: () => true }, 'plan');
    expect(r).toEqual({ ok: false, refused: 'busy' });
    expect(presses).toBe(0);
  });

  it('a plan allowed from Ledge owns the change out of plan mode; a later or another change is the terminal\'s', () => {
    const o = new ModeOrigins();
    o.decided('a', { plan: true }, T0);
    expect(o.originOf('a', 'acceptEdits', 'plan', T0)).toBeUndefined();
    expect(o.originOf('a', 'plan', 'acceptEdits', T0)).toEqual({ kind: 'pc' });
    expect(o.originOf('a', 'plan', 'default', T0)).toBeUndefined(); // taken once
    o.decided('a', { toAuto: true }, T0);
    const late = new Date(Date.parse(T0) + DECISION_MODE_MS + 1).toISOString();
    expect(o.originOf('a', 'default', 'auto', late)).toBeUndefined();
    o.decided('a', { toAuto: false, plan: false }, T0);
    expect(o.originOf('a', 'default', 'auto', T0)).toBeUndefined();
  });
});
