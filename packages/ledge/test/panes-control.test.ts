import { describe, expect, it } from 'vitest';
import type { IPty, spawn as PtySpawn } from 'node-pty';
import { conptyPanes } from '../src/panes/conpty.js';
import { controlClient, escapeOutput, words } from '../src/panes/control.js';
import { ControlParser, openControl, unescapeOutput, type ControlEvent } from '../src/mobile/terminal.js';
import { createPaneHost } from '../src/term/pane.js';
import { until } from './helpers.js';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startPaneHost } from '../src/panes/host.js';
import { paneHostClient } from '../src/panes/client.js';
import { frameLines, panehostPath, PANEHOST_PROTOCOL, proof } from '../src/panes/protocol.js';
import { connect } from 'node:net';
import { randomBytes } from 'node:crypto';

// The ConPTY panes (Windows) speak tmux's control mode to Desktop's terminals, the phone's and the asides (panes/control.ts).
// node-pty has no Linux prebuild, so these run the panes on a fake pseudo-terminal and the real @xterm/headless: what the
// agent writes is played into it, what the panes type is recorded. The Windows CI job runs the real ConPTY ones.

interface FakePty { pty: IPty; out(data: string): void; exit(code: number): void; written: string[]; sizes: Array<[number, number]> }
function fakeSpawn(): { spawn: typeof PtySpawn; ptys: FakePty[] } {
  const ptys: FakePty[] = [];
  const spawn = ((_file: string, _args: string[] | string, o: { cols?: number; rows?: number }) => {
    const datas: Array<(d: string) => void> = [], exits: Array<(e: { exitCode: number }) => void> = [];
    const f: FakePty = {
      written: [], sizes: [[o.cols ?? 0, o.rows ?? 0]],
      out: d => { for (const fn of datas) fn(d); },
      exit: code => { for (const fn of exits) fn({ exitCode: code }); },
      pty: {
        pid: 4242 + ptys.length, cols: o.cols ?? 80, rows: o.rows ?? 24, process: 'agent', handleFlowControl: false,
        onData: (fn: (d: string) => void) => { datas.push(fn); return { dispose() {} }; },
        onExit: (fn: (e: { exitCode: number }) => void) => { exits.push(fn); return { dispose() {} }; },
        write: (d: string | Buffer) => { f.written.push(String(d)); },
        resize: (c: number, r: number) => { f.sizes.push([c, r]); },
        kill: () => { f.exit(1); }, pause() {}, resume() {}, clear() {}
      } as unknown as IPty
    };
    ptys.push(f);
    return f.pty;
  }) as unknown as typeof PtySpawn;
  return { spawn, ptys };
}
async function pane(name = 'ledge-a', opts: { cols?: number; rows?: number } = {}) {
  const { spawn, ptys } = fakeSpawn();
  const panes = conptyPanes({ spawn, cols: opts.cols ?? 40, rows: opts.rows ?? 6, log: () => {} });
  await panes.newSession({ name, cwd: '.', env: { PATH: '', OPENRIG_SESSION_NAME: 'x', KEEP: 'yes' }, unset: ['OPENRIG_SESSION_NAME'], command: [process.execPath] }); // absolute: Windows looks a bare name up on the PATH
  return { panes, p: ptys[0]! };
}
/** A control client's whole conversation: each command's reply lines, and its notifications. */
function talk(proc: ReturnType<typeof controlClient>) {
  const parser = new ControlParser();
  const events: ControlEvent[] = [];
  proc.onData(b => events.push(...parser.push(b)));
  return { events, replies: () => events.filter((e): e is Extract<ControlEvent, { kind: 'reply' }> => e.kind === 'reply') };
}

describe('the control mode of a ConPTY pane', () => {
  it('escapes output as tmux does, and splits commands as its parser does', () => {
    const raw = 'a\x1b[1mb\\c\r\n€';
    expect(unescapeOutput(Buffer.from(escapeOutput(raw), 'latin1')).toString('utf8')).toBe(raw);
    expect(words(`display-message -p -t '=ledge-a:' '#{pane_id} #{pane_width}'`)).toEqual(['display-message', '-p', '-t', '=ledge-a:', '#{pane_id} #{pane_width}']);
    expect(words(`send-keys -t %0 -H 61 1b`)).toEqual(['send-keys', '-t', '%0', '-H', '61', '1b']);
  });

  it('answers the attach first, then each command from one settled screen; refuses what it does not speak', async () => {
    const { panes, p } = await pane();
    p.out('hello\r\n\x1b[2mfaint\x1b[0m');
    const c = talk(panes.control('ledge-a'));
    await until(() => c.replies().length === 1);
    expect(c.replies()[0]).toEqual({ kind: 'reply', ok: true, lines: [] });
    const proc = panes.control('ledge-a');
    const d = talk(proc);
    proc.write(`capture-pane -p -e -S -100 -t '=ledge-a:'\ndisplay-message -p -t '=ledge-a:' '#{pane_id} #{pane_width} #{pane_height} #{cursor_x} #{cursor_y} #{alternate_on}#{cursor_flag}'\nbogus-command\n`);
    await until(() => d.replies().length === 4);
    const [, cap, info, bogus] = d.replies();
    // Every row of the screen, blank ones included; the faint word with its SGR 2, as `capture-pane -e`.
    expect(cap!.lines).toEqual(['hello', '\x1b[2mfaint\x1b[0m', '', '', '', '']);
    expect(info!.lines).toEqual(['%0 40 6 5 1 01']);
    expect(bogus!.ok).toBe(false);
  });

  it('output after a reply was not on the screen that reply captured; keys go to the pane; a resize is a layout change', async () => {
    const { panes, p } = await pane();
    const proc = panes.control('ledge-a');
    const c = talk(proc);
    proc.write(`capture-pane -p -t '=ledge-a:'\n`);
    await until(() => c.replies().length === 2);
    p.out('later');
    await until(() => c.events.some(e => e.kind === 'output'));
    const out = c.events.find((e): e is Extract<ControlEvent, { kind: 'output' }> => e.kind === 'output')!;
    expect(out).toMatchObject({ pane: '%0' });
    expect(out.data.toString()).toBe('later');
    proc.write('send-keys -t %0 -H 68 69 0d\n');
    await until(() => p.written.join('') === 'hi\r');
    proc.write(`resize-window -x 30 -y 4 -t '=ledge-a:'\n`);
    await until(() => c.events.some(e => e.kind === 'layout'));
    expect(c.events.find(e => e.kind === 'layout')).toEqual({ kind: 'layout', cols: 30, rows: 4 });
    expect(p.sizes.at(-1)).toEqual([30, 4]);
    expect(await panes.width!('ledge-a')).toBe(30);
  });

  it('window options are kept with the pane, as tmux keeps them on a window', async () => {
    const { panes } = await pane();
    const proc = panes.control('ledge-a');
    const c = talk(proc);
    proc.write(`show-options -wq -t '=ledge-a:' @ledge_window_size\nset-option -w -t '=ledge-a:' @ledge_window_size -:40x6\nshow-options -wq -t '=ledge-a:' @ledge_window_size\nset-option -wu -t '=ledge-a:' @ledge_window_size\nshow-options -wq -t '=ledge-a:' @ledge_window_size\n`);
    await until(() => c.replies().length === 6);
    expect(c.replies().slice(1).map(r => r.lines)).toEqual([[], [], ['@ledge_window_size -:40x6'], [], []]);
    await panes.setWindowOption!('ledge-a', 'window-size', 'manual');
    expect(await panes.windowOption!('ledge-a', 'window-size')).toBe('manual');
    await panes.unsetWindowOption!('ledge-a', 'window-size');
    expect(await panes.windowOption!('ledge-a', 'window-size')).toBeNull();
  });

  it('the pane ending is the client\'s %exit; a gone pane refuses the attach', async () => {
    const { panes, p } = await pane();
    const proc = panes.control('ledge-a');
    const c = talk(proc);
    let exited = false; proc.onExit(() => { exited = true; });
    await until(() => c.replies().length === 1);
    p.exit(0);
    await until(() => exited);
    expect(c.events.at(-1)).toEqual({ kind: 'exit' });
    expect(await panes.exitCode('ledge-a')).toBe(0);
    const gone = talk(panes.control('ledge-a'));
    await until(() => gone.events.length >= 2);
    expect(gone.events[0]).toMatchObject({ kind: 'reply', ok: false });
    expect(gone.events[1]).toEqual({ kind: 'exit' });
  });
});

describe('today\'s Tmux members on a ConPTY pane', () => {
  it('captureStyled keeps the faint placeholder (the reply\'s empty-box check, #85); sessionEnv is what the pane got; panePid', async () => {
    const { panes, p } = await pane();
    p.out('\x1b[1m›\x1b[0m \x1b[2mAsk Codex to do anything\x1b[0m');
    expect(await panes.captureStyled!('ledge-a', 10)).toBe('\x1b[1m›\x1b[0m \x1b[2mAsk Codex to do anything\x1b[0m');
    expect(await panes.capture('ledge-a', 10)).toBe('› Ask Codex to do anything');
    expect(await panes.sessionEnv!('ledge-a', 'KEEP')).toBe('yes');
    expect(await panes.sessionEnv!('ledge-a', 'OPENRIG_SESSION_NAME')).toBeNull();
    expect(await panes.sessionEnv!('ledge-gone', 'KEEP')).toBeUndefined();
    expect(await panes.panePid!('ledge-a')).toBe(4242);
    expect(await panes.paneCwd!('ledge-a')).toBeNull();
  });
});

describe('Desktop\'s terminal stream (term/pane.ts) on a ConPTY pane', () => {
  it('opens with the screen, streams what follows, types the keys, follows a resize, and ends with the pane', async () => {
    const { panes, p } = await pane('ledge-s1', { cols: 40, rows: 6 });
    p.out('$ ready');
    const host = createPaneHost({ controlArgs: n => panes.controlArgs!(n), spawn: argv => panes.control(argv[1]!), log: () => {} });
    const got: Array<Record<string, unknown>> = [];
    const reply = (m: Record<string, unknown>) => { got.push(m); };
    host.watch(reply, { id: 's1', tmuxName: 'ledge-s1' }, { cols: 30, rows: 5 });
    await until(() => got.some(m => m.type === 'term.opened'));
    const opened = got.find(m => m.type === 'term.opened')!;
    expect(opened).toMatchObject({ id: 's1', cols: 30, rows: 5, cursor: { x: 7, y: 0 } });
    expect(String(opened.screen)).toContain('$ ready');
    // The pane was held at the watcher's size, and is given back its own when the watch ends.
    expect(p.sizes.at(-1)).toEqual([30, 5]);
    p.out(' and more');
    await until(() => got.some(m => m.type === 'term.output'));
    expect(Buffer.from(String(got.find(m => m.type === 'term.output')!.data), 'base64').toString()).toBe(' and more');
    host.input(reply, 's1', 'ls\r');
    await until(() => p.written.join('').includes('ls\r'));
    host.resize(reply, 's1', 50, 8);
    await until(() => got.some(m => m.type === 'term.size'));
    expect(got.find(m => m.type === 'term.size')).toMatchObject({ cols: 50, rows: 8 });
    host.unwatch(reply, 's1');
    await until(() => p.sizes.at(-1)![0] === 40);
    expect(p.sizes.at(-1)).toEqual([40, 6]);
    host.watch(reply, { id: 's1', tmuxName: 'ledge-s1' }, null);
    await until(() => got.filter(m => m.type === 'term.opened').length === 2);
    p.exit(0);
    await until(() => got.some(m => m.type === 'term.exit'));
    expect(got.find(m => m.type === 'term.exit')).toMatchObject({ id: 's1', why: 'gone' });
    host.stop();
  });

  it('openControl on a ConPTY pane: the same commands and answers as tmux -C', async () => {
    const { panes } = await pane();
    const client = openControl(['attach', 'ledge-a'], argv => panes.control(argv[1]!), () => {});
    expect(await client.command(`display-message -p -t '=ledge-a:' '#{pane_id}'`)).toMatchObject({ ok: true, lines: ['%0'] });
    expect((await client.command('list-buffers -F \'#{buffer_name}\'')).lines).toEqual([]);
    client.kill();
  });
});

describe('through the pane host (the daemon\'s side on Windows)', () => {
  it('a control client over its own connection, commands sent before the host took it included; today\'s members answer', async () => {
    const { panes, p } = await pane();
    // Random: on Windows the pipe is named after the token alone, and other test files run hosts at the same time.
    const TOKEN = randomBytes(32).toString('hex');
    const path = panehostPath(process.platform, mkdtempSync(join(tmpdir(), 'ledge-host-')), TOKEN);
    const host = await startPaneHost({ path, token: TOKEN, panes, log: () => {} });
    const client = paneHostClient({ path: () => path, token: () => TOKEN, start: () => {} });
    try {
      p.out('\x1b[2mfaint\x1b[0m');
      // Written at once, before the connection exists: they wait, then reach the pane in order.
      const events: ControlEvent[] = [];
      const control = openControl(client.controlArgs!('ledge-a')!, client.spawnControl, e => events.push(e));
      const [id, width] = await Promise.all([
        control.command(`display-message -p -t '=ledge-a:' '#{pane_id}'`),
        control.command(`display-message -p -t '=ledge-a:' '#{pane_width}'`)
      ]);
      expect(id).toMatchObject({ ok: true, lines: ['%0'] });
      expect(width).toMatchObject({ ok: true, lines: ['40'] });
      expect(await client.captureStyled!('ledge-a', 10)).toBe('\x1b[2mfaint\x1b[0m');
      expect(await client.sessionEnv!('ledge-a', 'KEEP')).toBe('yes');
      expect(await client.sessionEnv!('ledge-a', 'OPENRIG_SESSION_NAME')).toBeNull();
      expect(await client.sessionEnv!('ledge-gone', 'KEEP')).toBeUndefined();
      await client.setWindowOption!('ledge-a', '@x', 'y');
      expect(await client.windowOption!('ledge-a', '@x')).toBe('y');
      await client.resizeWindow!('ledge-a', 33, 5);
      expect(p.sizes.at(-1)).toEqual([33, 5]);
      expect(await client.panePid!('ledge-a')).toBe(4242);
      p.out('next');
      await until(() => events.some(e => e.kind === 'output' && e.data.toString() === 'next'));
      // The pane ending ends the control client too.
      p.exit(3);
      await until(() => events.some(e => e.kind === 'exit'));
      expect(await client.exitCode('ledge-a')).toBe(3);
      control.kill();
    } finally { client.close(); await host.close(); }
  });
});

describe('the pane host\'s control connection, raw', () => {
  it('commands written with the request, and before its answer, all reach the pane in order (none read as a request line)', async () => {
    const { panes, p } = await pane();
    // Random: on Windows the pipe is named after the token alone, and other test files run hosts at the same time.
    const TOKEN = randomBytes(32).toString('hex');
    const path = panehostPath(process.platform, mkdtempSync(join(tmpdir(), 'ledge-host-')), TOKEN);
    const host = await startPaneHost({ path, token: TOKEN, panes, log: () => {} });
    const sock = connect(path);
    try {
      const frames: Array<Record<string, unknown>> = [];
      const parser = new ControlParser();
      const events: ControlEvent[] = [];
      let raw = false, stage = 'hello';
      const seen: string[] = [];
      // Where it stopped, and what came: a hang says which step, not only that the test ran out of time.
      const step = async (name: string, pred: () => boolean) => {
        stage = name;
        try { await until(pred, 6000); }
        catch { throw new Error(`stalled at ${stage}: frames ${JSON.stringify(frames)} events ${JSON.stringify(events.map(e => e.kind === 'reply' ? e : e.kind))} bytes ${JSON.stringify(seen.join('').slice(-400))} destroyed ${sock.destroyed}`); }
      };
      const feed = frameLines(l => {
        frames.push(JSON.parse(l) as Record<string, unknown>);
        if (frames.at(-1)!.id === 3) { raw = true; const rest = feed.rest(); if (rest.length) events.push(...parser.push(rest)); }
      });
      sock.on('data', b => { seen.push(b.toString('latin1')); if (raw) events.push(...parser.push(b)); else feed(b); });
      const nonce = 'n'.repeat(32);
      sock.write(JSON.stringify({ id: 1, op: 'hello', protocol: PANEHOST_PROTOCOL, nonce }) + '\n');
      await step('hello', () => frames.length === 1);
      const hostNonce = (frames[0]!.value as { nonce: string }).nonce;
      sock.write(JSON.stringify({ id: 2, op: 'auth', proof: proof(TOKEN, 'client', nonce, hostNonce) }) + '\n');
      await step('auth', () => frames.length === 2);
      // The request and a first command in one write, a second command right after, before any answer.
      sock.write(JSON.stringify({ id: 3, op: 'control', name: 'ledge-a' }) + `\ndisplay-message -p -t '=ledge-a:' '#{pane_id}'\n`);
      sock.write(`display-message -p -t '=ledge-a:' '#{pane_width}'\n`);
      await step('replies', () => events.filter(e => e.kind === 'reply').length === 3);
      expect(frames[2]).toMatchObject({ id: 3, ok: true });
      expect(events.filter(e => e.kind === 'reply').map(e => (e as { lines: string[] }).lines)).toEqual([[], ['%0'], ['40']]);
      expect(sock.destroyed).toBe(false);
    } finally {
      // The fake pane ends first: a host closing kills its live panes, and on Windows that is `taskkill` on a pid that
      // does not exist, given up on after seconds.
      p.exit(0);
      sock.destroy(); await host.close();
    }
  }, 25_000);
});
