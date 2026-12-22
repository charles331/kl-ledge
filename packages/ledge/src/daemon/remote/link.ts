import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import type { WebSocket } from 'ws';
import { PeerFrameSchema, SshAliasSchema, type PeerFrame, type PeerState } from '@ledge/protocol';
import { MAX_FRAME, notAFrame, preamble, readFrames } from '../../transport/frames.js';
import { log as daemonLog } from '../../log.js';

/** One end of a link, whichever way it was opened: frames out, and closing it. */
export interface PeerChannel { send(frame: PeerFrame): void; close(): void }
export type Hello = Extract<PeerFrame, { type: 'peer.hello' }>;
export type Welcome = Extract<PeerFrame, { type: 'peer.welcome' }>;
/** How a link attempt ended before it carried anything: the state `who` shows, the remote's version when it told it. */
export interface Classified { state: Exclude<PeerState, 'linked' | 'connecting' | 'identity' | 'disabled'>; version?: string; detail?: string }

/** The declaring side's command: only Ledge's peer bridge, through the user's SSH config, as the fronts' link (transport/ssh.ts). */
export function peerSshArgs(alias: string): string[] {
  SshAliasSchema.parse(alias);
  return ['-T', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes', '-o', 'ConnectTimeout=15', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=3', '--', alias, "bash -lc 'exec ledge bridge --peer'"];
}

export interface AttemptHandlers {
  /** The remote daemon answered: the link carries frames from now on, until `onClose`. */
  linked(welcome: Welcome, channel: PeerChannel): void;
  /** It did not: why, once; no `onClose` follows. */
  failed(c: Classified): void;
  frame(f: PeerFrame): void;
  closed(detail: string): void;
}

/**
 * `attemptOutbound` with ssh started in `env()`: under systemd the daemon has the bare system environment, so its links
 * get the login shell's (SSH_AUTH_SOCK, the PATH of a ProxyCommand), as the fronts' links do (spec §5.1). A failure to read
 * it is a failed try, retried as any other.
 */
export function attemptWithEnv(env: () => Promise<NodeJS.ProcessEnv>): (alias: string, hello: Hello, h: AttemptHandlers) => { stop(): void } {
  return (alias, hello, h) => {
    let stopped = false; let inner: { stop(): void } | undefined;
    env().then(e => { if (!stopped) inner = attemptOutbound(alias, hello, h, { spawn: args => spawn('ssh', args, { stdio: 'pipe', env: e }) }); },
      (err: unknown) => { if (!stopped) h.failed({ state: 'unreachable', detail: (err as Error).message }); });
    return { stop() { stopped = true; inner?.stop(); } };
  };
}

/**
 * One try at a declared machine: `ssh <alias> ledge bridge --peer`, `peer.hello` first. The first answer says what is
 * there: `peer.welcome` a daemon that takes links; `peer.refused` a bridge whose daemon cannot (too old, or not running);
 * a `snapshot` an older Ledge whose bridge ignores `--peer` (its `error` about the hello is passed over); ssh's own exit
 * 255 an unreachable machine; anything else, or nothing within `readyMs`, a broken link. What the login shell prints first (a
 * profile's line) is passed over within `preamble`'s bounds; more than that is not Ledge.
 */
export function attemptOutbound(alias: string, hello: Hello, h: AttemptHandlers, o: { spawn?: (args: string[]) => ChildProcessWithoutNullStreams; readyMs?: number; log?: (line: string) => void } = {}): { stop(): void } {
  const log = o.log ?? daemonLog;
  const child = (o.spawn ?? (args => spawn('ssh', args, { stdio: 'pipe' })))(peerSshArgs(alias));
  let phase: 'waiting' | 'linked' | 'done' = 'waiting'; let stderr = '';
  const timer = setTimeout(() => fail({ state: 'broken', detail: 'no answer from Ledge' }), o.readyMs ?? 60_000);
  const end = () => {
    clearTimeout(timer); off();
    child.stdin.end(); child.kill('SIGTERM');
    if (child.exitCode === null) { const kill = setTimeout(() => child.kill('SIGKILL'), 2000); kill.unref(); child.once('close', () => clearTimeout(kill)); }
  };
  const fail = (c: Classified) => { if (phase !== 'waiting') return; phase = 'done'; end(); h.failed(c); };
  const close = (detail: string) => {
    if (phase === 'waiting') return fail({ state: 'broken', detail });
    if (phase !== 'linked') return;
    phase = 'done'; end(); h.closed(detail);
  };
  const channel: PeerChannel = {
    send(f) {
      if (phase !== 'linked') return;
      if (child.stdin.writableLength > MAX_FRAME) return close('the link is overloaded');
      child.stdin.write(`${JSON.stringify(f)}\n`);
    },
    close: () => close('closed here')
  };
  child.stderr.setEncoding('utf8'); child.stderr.on('data', (c: string) => { stderr = (stderr + c).slice(-2000); });
  child.on('error', e => fail({ state: 'unreachable', detail: e.message }));
  // Before an answer, ssh's exit says what happened: a machine it cannot reach exits 255 before reading the hello, and the
  // hello's write then fails (EPIPE) ahead of that exit; the error must not classify it as a broken link.
  child.stdin.on('error', e => { if (phase !== 'waiting') close(e.message); });
  child.on('close', code => {
    const why = stderr.trim().split('\n').pop() || `exit ${code ?? 'signal'}`;
    if (phase === 'waiting') fail({ state: code === 255 ? 'unreachable' : 'broken', detail: why });
    else close(why);
  });
  const greeting = preamble();
  const off = readFrames(child.stdout, raw => {
    const type = (raw as { type?: unknown } | null)?.type;
    if (phase === 'waiting' && notAFrame(raw)) { if (!greeting(JSON.stringify(raw))) fail({ state: 'broken', detail: 'not Ledge' }); return; }
    if (phase === 'waiting') {
      if (type === 'snapshot') { const v = (raw as { daemon?: { version?: unknown } }).daemon?.version; return fail({ state: 'old', ...(typeof v === 'string' ? { version: v.slice(0, 40) } : {}) }); }
      // An older bridge answers the hello it cannot read with an `error`, before or after its snapshot.
      if (type === 'error') return;
      const f = PeerFrameSchema.safeParse(raw);
      if (!f.success) return fail({ state: 'broken', detail: `unexpected ${typeof type === 'string' ? type : 'frame'}` });
      if (f.data.type === 'peer.refused') return fail(f.data.reason === 'bad-hello' ? { state: 'broken', detail: 'hello refused' } : { state: f.data.reason, ...(f.data.version ? { version: f.data.version } : {}) });
      if (f.data.type !== 'peer.welcome') return fail({ state: 'broken', detail: `unexpected ${f.data.type}` });
      phase = 'linked'; clearTimeout(timer);
      return h.linked(f.data, channel);
    }
    if (phase !== 'linked') return;
    const f = PeerFrameSchema.safeParse(raw);
    if (!f.success) { log(`peer ${alias}: frame dropped (${typeof type === 'string' ? type : '?'})`); return; }
    h.frame(f.data);
  }, e => close(e.message), { onBadLine: line => { if (phase === 'waiting' && !greeting(line)) fail({ state: 'broken', detail: 'not Ledge' }); } });
  child.stdin.write(`${JSON.stringify(hello)}\n`);
  return { stop: () => { if (phase === 'waiting') { phase = 'done'; end(); } else close('stopped'); } };
}

/** The wait before the next try: 2 s, doubling up to 5 minutes; back to 2 s once a link held. */
export const BACKOFF_MIN_MS = 2000;
export const BACKOFF_MAX_MS = 5 * 60_000;

export interface Supervisor { stop(): void; retryNow(): void }
/**
 * Keeps a declared machine's link up while its entry is enabled (D6): a new try after each failure or close, with backoff.
 * `linked` returning false (an identity change) closes the link at once; it is tried again later like a failure.
 */
export function superviseOutbound(o: {
  attempt: (h: AttemptHandlers) => { stop(): void };
  linked(welcome: Welcome, channel: PeerChannel): boolean;
  failed(c: Classified): void;
  frame(f: PeerFrame): void;
  closed(detail: string): void;
  connecting(): void;
  setTimer?: (fn: () => void, ms: number) => unknown; clearTimer?: (t: unknown) => void;
}): Supervisor {
  const setTimer = o.setTimer ?? ((fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return t; });
  const clearTimer = o.clearTimer ?? (t => clearTimeout(t as NodeJS.Timeout));
  let wait = BACKOFF_MIN_MS; let timer: unknown; let current: { stop(): void } | undefined; let stopped = false;
  const later = () => { if (stopped) return; timer = setTimer(start, wait); wait = Math.min(wait * 2, BACKOFF_MAX_MS); };
  function start() {
    timer = undefined;
    if (stopped) return;
    o.connecting();
    // A link its owner refused is closed here: that close is not news to the owner.
    let refused = false;
    current = o.attempt({
      linked(welcome, channel) {
        if (!o.linked(welcome, channel)) { refused = true; current = undefined; channel.close(); later(); return; }
        wait = BACKOFF_MIN_MS;
      },
      failed(c) { current = undefined; o.failed(c); later(); },
      frame: f => { if (!refused) o.frame(f); },
      closed(detail) { if (refused) return; current = undefined; o.closed(detail); later(); }
    });
  }
  start();
  return {
    stop() { stopped = true; if (timer !== undefined) clearTimer(timer); current?.stop(); current = undefined; },
    retryNow() { if (stopped || current) return; if (timer !== undefined) clearTimer(timer); wait = BACKOFF_MIN_MS; start(); }
  };
}

/** The declared side: a `/peer` WebSocket from `ledge bridge --peer`, whose first frame must be `peer.hello` within `helloMs`;
 *  `hello` answers it (`peer.welcome`, or `peer.refused` and the link closes). */
export function acceptInbound(ws: WebSocket, o: {
  hello(h: Hello, channel: PeerChannel): PeerFrame;
  frame(f: PeerFrame): void;
  closed(): void;
  helloMs?: number; log?: (line: string) => void;
}): void {
  const log = o.log ?? daemonLog;
  let welcomed = false; let done = false;
  const channel: PeerChannel = {
    send(f) { if (!done && ws.readyState === ws.OPEN) ws.send(JSON.stringify(f)); },
    close() { if (!done) ws.close(1000); }
  };
  const timer = setTimeout(() => { log('peer: no hello, link closed'); ws.close(1008); }, o.helloMs ?? 10_000);
  ws.on('message', data => {
    let raw: unknown;
    try { raw = JSON.parse(String(data)); } catch { if (!welcomed) ws.close(1008); return; }
    const f = PeerFrameSchema.safeParse(raw);
    if (!welcomed) {
      clearTimeout(timer);
      if (!f.success || f.data.type !== 'peer.hello') { channel.send({ type: 'peer.refused', reason: 'bad-hello' }); ws.close(1008); return; }
      const answer = o.hello(f.data, channel);
      // Welcomed before the answer goes: the other side may write at once.
      welcomed = answer.type === 'peer.welcome';
      channel.send(answer);
      if (!welcomed) ws.close(1008);
      return;
    }
    if (!f.success) { log(`peer: frame dropped (${String((raw as { type?: unknown } | null)?.type ?? '?')})`); return; }
    o.frame(f.data);
  });
  ws.on('close', () => { clearTimeout(timer); const was = welcomed && !done; done = true; if (was) o.closed(); });
  ws.on('error', () => ws.terminate());
}
