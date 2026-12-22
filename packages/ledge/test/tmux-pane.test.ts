import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isPaneAddress, isSeatSession, paneAddress, paneAttachArgs, paneTmux, parsePaneAddress, routedTmux, run, type Tmux } from '../src/tmux.js';
import { isWindows, linuxOnlySuite } from './platform.js';

// A tmux server of the user's own, on a private socket, started without Ledge's configuration (spec 2026-12-01 rattacher §4.2).
const dir = mkdtempSync(join(tmpdir(), 'ledge-pane-'));
const socket = join(dir, 'user sock@x');
const t = (args: string[]) => run(['-S', socket, '-f', '/dev/null', ...args]);
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
let agentPane = '', otherPane = '';
let held = true;
const panes = paneTmux(() => held);

beforeAll(async () => {
  if (isWindows) return;
  expect((await t(['new-session', '-d', '-s', 'work', '-x', '120', '-y', '30', 'cat'])).code).toBe(0);
  agentPane = (await t(['display-message', '-p', '-t', 'work', '#{pane_id}'])).stdout.trim();
  // A second pane, made the active one: what Ledge types must still reach the agent's pane.
  otherPane = (await t(['split-window', '-P', '-F', '#{pane_id}', '-t', 'work', 'cat'])).stdout.trim();
  await t(['select-pane', '-t', otherPane]);
});
afterAll(async () => { if (!isWindows) await t(['kill-server']); });

describe('pane addresses', () => {
  it('round-trip, a socket path with @ and : included, never taken for a seat', () => {
    const a = paneAddress('/tmp/a:b@c/default', '%12');
    expect(a).toBe('%12:/tmp/a:b@c/default');
    expect(parsePaneAddress(a)).toEqual({ pane: '%12', socket: '/tmp/a:b@c/default' });
    expect(isPaneAddress(a)).toBe(true);
    expect(isSeatSession(a)).toBe(false);
    expect(isSeatSession('dev-back@ledge-dev')).toBe(true);
    expect(isPaneAddress('ledge-7f3a')).toBe(false);
    expect(isPaneAddress('%12:relative')).toBe(false);
    expect(paneAttachArgs(a, { readOnly: true })).toEqual(['-S', '/tmp/a:b@c/default', 'attach-session', '-r', '-t', '%12']);
  });

  it('are routed to the panes backend, the others where they were', async () => {
    const calls: string[] = [];
    const fake = (tag: string) => ({ hasSession: async (n: string) => { calls.push(`${tag}:${n}`); return true; } }) as unknown as Tmux;
    const r = routedTmux(fake('own'), fake('seats'), fake('panes'));
    await r.hasSession('ledge-1'); await r.hasSession('dev@rig'); await r.hasSession('%3:/tmp/s@x');
    expect(calls).toEqual(['own:ledge-1', 'seats:dev@rig', 'panes:%3:/tmp/s@x']);
  });
});

linuxOnlySuite('tmux')('a pane on a tmux server Ledge did not start', () => {
  it('keys and screen reach that pane, not the window\'s active one', async () => {
    const a = paneAddress(socket, agentPane);
    await panes.sendText(a, 'hello-agent;');
    await panes.sendKeys(a, ['Enter']);
    await sleep(200);
    expect(await panes.capture(a, 5)).toContain('hello-agent;');
    expect((await t(['capture-pane', '-p', '-t', otherPane])).stdout).not.toContain('hello-agent');
    expect(await panes.panePid!(a)).toBeGreaterThan(1);
    expect(await panes.width!(a)).toBeGreaterThan(0);
  });

  it('is there while it holds the agent, gone otherwise or once the pane is', async () => {
    const a = paneAddress(socket, agentPane);
    held = true; expect(await panes.hasSession(a)).toBe(true);
    held = false; expect(await panes.hasSession(a)).toBe(false);
    held = true; expect(await panes.hasSession(paneAddress(socket, '%999'))).toBe(false);
    expect(await panes.listSessions()).toEqual([]);
  });

  it('changes nothing on that server and never kills there', async () => {
    const a = paneAddress(socket, agentPane);
    const before = (await t(['show-options', '-g'])).stdout + (await t(['show-options', '-w', '-t', agentPane])).stdout;
    await panes.setOption(a, '@ledge_title', 'x');
    await panes.setWindowOption?.(a, 'window-size', 'manual');
    await panes.resizeWindow?.(a, 40, 10);
    const after = (await t(['show-options', '-g'])).stdout + (await t(['show-options', '-w', '-t', agentPane])).stdout;
    expect(after).toBe(before);
    await expect(panes.killSession(a)).rejects.toThrow(/never kills/);
    await expect(panes.newSession({ name: 'x', cwd: '/', env: {}, command: ['true'] })).rejects.toThrow();
    expect((await t(['has-session', '-t', 'work'])).code).toBe(0);
    expect(panes.controlArgs?.(a)).toBeNull();
  });
});
