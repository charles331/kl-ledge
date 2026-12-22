import { afterEach, describe, expect, it } from 'vitest';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { once } from 'node:events';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket, WebSocketServer } from 'ws';
import type { PeerFrame } from '@ledge/protocol';
import { BACKOFF_MAX_MS, BACKOFF_MIN_MS, acceptInbound, attemptOutbound, attemptWithEnv, peerSshArgs, superviseOutbound, type AttemptHandlers, type Classified, type Hello, type PeerChannel, type Welcome } from '../src/daemon/remote/link.js';
import { until } from './helpers.js';
import { linuxOnly } from './platform.js';

const A = 'a'.repeat(32), B = 'b'.repeat(32);
const hello: Hello = { type: 'peer.hello', daemonId: A, name: 'PC', version: '0.73.0', caps: ['peer-1'] };
const welcome: Welcome = { type: 'peer.welcome', daemonId: B, name: 'VM', version: '0.73.0', caps: ['peer-1'] };
const cleanup: (() => void | Promise<void>)[] = [];
afterEach(async () => { for (const fn of cleanup.splice(0).reverse()) await fn(); });

/** A fake `ssh … ledge bridge --peer`: a node child running `script`; `out(frame)` writes one frame, `lines(fn)` reads them. */
function remote(script: string): (args: string[]) => ChildProcessWithoutNullStreams {
  return () => {
    const child = spawn(process.execPath, ['--input-type=module', '-e',
      `const out=m=>console.log(JSON.stringify(m)); const keep=()=>setInterval(()=>{},1000); let buf=''; const lines=fn=>process.stdin.on('data',b=>{buf+=b;let i;while((i=buf.indexOf('\\n'))>=0){const l=buf.slice(0,i);buf=buf.slice(i+1);fn(JSON.parse(l));}}); ${script}`]);
    cleanup.push(() => { child.kill('SIGKILL'); });
    return child;
  };
}
function handlers() {
  const got: { linked?: Welcome; channel?: PeerChannel; failed?: Classified; frames: PeerFrame[]; closed?: string } = { frames: [] };
  const h: AttemptHandlers = { linked: (w, c) => { got.linked = w; got.channel = c; }, failed: c => { got.failed = c; }, frame: f => { got.frames.push(f); }, closed: d => { got.closed = d; } };
  return { got, h };
}

describe('outbound link (ssh … ledge bridge --peer)', () => {
  it('runs only the peer bridge through an SSH alias', () => {
    expect(peerSshArgs('vm').slice(-3)).toEqual(['--', 'vm', "bash -lc 'exec ledge bridge --peer'"]);
    expect(() => peerSshArgs('-oProxyCommand=x')).toThrow();
  });

  it('is linked on a welcome, then carries frames both ways', async () => {
    const { got, h } = handlers();
    const link = attemptOutbound('vm', hello, h, { spawn: remote(`lines(f => { if (f.type === 'peer.hello') out(${JSON.stringify(welcome)}); else out({ type: 'peer.ack', rid: f.item.rid, outcome: 'accepted' }); }); keep();`) });
    cleanup.push(() => link.stop());
    await until(() => !!got.linked);
    expect(got.linked).toEqual(welcome);
    got.channel!.send({ type: 'peer.item', item: { kind: 'message', rid: 'r1', from: { id: 's1', name: 'Nova' }, to: 'Otto', text: 'x', at: '2026-12-02T20:00:00.000Z' } });
    await until(() => got.frames.length === 1);
    expect(got.frames[0]).toEqual({ type: 'peer.ack', rid: 'r1', outcome: 'accepted' });
    link.stop();
    expect(got.closed).toBe('stopped');
  });

  it('tells an older Ledge by its snapshot, passing over the error its bridge gives the hello', async () => {
    const { got, h } = handlers();
    attemptOutbound('vm', hello, h, { spawn: remote(`out({ type: 'error', message: 'unknown request peer.hello' }); out({ type: 'snapshot', sessions: [], daemon: { version: '0.72.0' } }); keep();`) });
    await until(() => !!got.failed);
    expect(got.failed).toEqual({ state: 'old', version: '0.72.0' });
  });

  it('tells a daemon too old for /peer, or not running, from the bridge\'s refusal', async () => {
    for (const reason of ['daemon-old', 'daemon-down'] as const) {
      const { got, h } = handlers();
      attemptOutbound('vm', hello, h, { spawn: remote(`out({ type: 'peer.refused', reason: '${reason}' }); keep();`) });
      await until(() => !!got.failed);
      expect(got.failed?.state).toBe(reason);
    }
  });

  it('passes over what the login shell prints before the answer (fish: « Now using Node … »), then is linked', async () => {
    const { got, h } = handlers();
    const link = attemptOutbound('vm', hello, h, { spawn: remote(`console.log('Now using Node v24.20.0'); console.log('2026'); lines(f => { if (f.type === 'peer.hello') out(${JSON.stringify(welcome)}); }); keep();`) });
    cleanup.push(() => link.stop());
    await until(() => !!got.linked || !!got.failed);
    expect(got.failed).toBeUndefined(); expect(got.linked).toEqual(welcome);
  });

  it('is unreachable when ssh itself fails (exit 255), broken on anything else', async () => {
    const cases: Array<[string, Classified['state']]> = [
      ['process.stderr.write("ssh: connect to host vm port 22: Connection refused\\n"); process.exit(255);', 'unreachable'],
      ['process.stderr.write("bash: ledge: command not found\\n"); process.exit(127);', 'broken'],
      // More than a login shell prints before the command: not Ledge, at once (a few lines are passed over, below).
      ['for (let i = 0; i < 60; i++) console.log("Welcome to Ubuntu"); keep();', 'broken'],
      ['out({ type: "peer.ack", rid: "x", outcome: "accepted" }); keep();', 'broken']
    ];
    for (const [script, state] of cases) {
      const { got, h } = handlers();
      attemptOutbound('vm', hello, h, { spawn: remote(script) });
      await until(() => !!got.failed);
      expect(got.failed?.state).toBe(state);
    }
    const { got, h } = handlers();
    attemptOutbound('vm', hello, h, { spawn: remote('keep();'), readyMs: 100 });
    await until(() => !!got.failed);
    expect(got.failed).toEqual({ state: 'broken', detail: 'no answer from Ledge' });
  });

  linuxOnly('linux-flow')('starts ssh in the login shell\'s environment, as the fronts\' links (§5.1)', async () => {
    const bin = mkdtempSync(join(tmpdir(), 'peer-ssh-'));
    writeFileSync(join(bin, 'ssh'), `#!/bin/sh\nprintf '%s' "$SSH_AUTH_SOCK" > "${bin}/seen"\nexit 255\n`); chmodSync(join(bin, 'ssh'), 0o755);
    const { got, h } = handlers();
    attemptWithEnv(async () => ({ PATH: `${bin}:/usr/bin:/bin`, SSH_AUTH_SOCK: '/run/agent.sock' }))('vm', hello, h);
    await until(() => !!got.failed);
    expect(got.failed).toEqual({ state: 'unreachable', detail: 'exit 255' });
    expect(readFileSync(join(bin, 'seen'), 'utf8')).toBe('/run/agent.sock');
  });
});

describe('outbound supervision (D6: the link kept while the machine is enabled)', () => {
  it('tries again with a doubling wait up to 5 minutes, back to 2 s once a link held', () => {
    const waits: number[] = []; let pending: (() => void) | undefined; let script: Array<'fail' | 'link'> = ['fail', 'fail', 'fail', 'link'];
    let linkedHandlers: AttemptHandlers | undefined;
    const sup = superviseOutbound({
      attempt: h => { const next = script.shift() ?? 'fail'; if (next === 'fail') queueMicrotask(() => h.failed({ state: 'unreachable' })); else { linkedHandlers = h; h.linked(welcome, { send() {}, close() {} }); } return { stop() {} }; },
      linked: () => true, failed() {}, frame() {}, closed() {}, connecting() {},
      setTimer: (fn, ms) => { waits.push(ms); pending = fn; return 1; }, clearTimer() {}
    });
    return (async () => {
      for (let i = 0; i < 3; i++) { await Promise.resolve(); pending!(); }
      expect(waits).toEqual([BACKOFF_MIN_MS, BACKOFF_MIN_MS * 2, BACKOFF_MIN_MS * 4]);
      linkedHandlers!.closed('gone');
      expect(waits.at(-1)).toBe(BACKOFF_MIN_MS);
      script = Array(20).fill('fail');
      for (let i = 0; i < 12; i++) { pending!(); await Promise.resolve(); }
      expect(Math.max(...waits)).toBe(BACKOFF_MAX_MS);
      sup.stop();
    })();
  });

  it('closes a link its owner refuses (an identity change)', () => {
    let closed = false;
    const sup = superviseOutbound({
      attempt: h => { h.linked(welcome, { send() {}, close() { closed = true; } }); return { stop() {} }; },
      linked: () => false, failed() {}, frame() {}, closed() {}, connecting() {}, setTimer: () => 1, clearTimer() {}
    });
    expect(closed).toBe(true);
    sup.stop();
  });
});

describe('inbound link (/peer)', () => {
  async function server(o: Partial<Parameters<typeof acceptInbound>[1]> = {}) {
    const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 }); await once(wss, 'listening');
    cleanup.push(() => new Promise<void>(r => { for (const ws of wss.clients) ws.terminate(); wss.close(() => r()); }));
    const got: { hello?: Hello; frames: PeerFrame[]; closed: boolean } = { frames: [], closed: false };
    wss.on('connection', ws => acceptInbound(ws, { hello: h => { got.hello = h; return welcome; }, frame: f => { got.frames.push(f); }, closed: () => { got.closed = true; }, ...o }));
    const client = new WebSocket(`ws://127.0.0.1:${(wss.address() as { port: number }).port}`);
    const replies: unknown[] = []; client.on('message', d => replies.push(JSON.parse(String(d))));
    await once(client, 'open');
    cleanup.push(() => { client.terminate(); });
    return { got, client, replies };
  }

  it('welcomes a hello, then takes frames until it closes', async () => {
    const { got, client, replies } = await server();
    client.send(JSON.stringify(hello));
    await until(() => replies.length === 1);
    expect(replies[0]).toEqual(welcome);
    expect(got.hello).toEqual(hello);
    client.send(JSON.stringify({ type: 'peer.ack', rid: 'r1', outcome: 'accepted' }));
    client.send(JSON.stringify({ type: 'snapshot' }));
    await until(() => got.frames.length === 1);
    client.close();
    await until(() => got.closed);
  });

  it('refuses a first frame that is not a hello, and closes a link that says nothing', async () => {
    const bad = await server();
    bad.client.send(JSON.stringify({ type: 'peer.ack', rid: 'r1', outcome: 'accepted' }));
    await until(() => bad.replies.length === 1);
    expect(bad.replies[0]).toEqual({ type: 'peer.refused', reason: 'bad-hello' });
    const quiet = await server({ helloMs: 50 });
    await once(quiet.client, 'close');
    expect(quiet.got.closed).toBe(false);
  });
});
