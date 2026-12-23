import { connect, type Socket } from 'node:net';
import { spawn as nodeSpawn } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { Tmux } from '../tmux.js';
import type { ControlProcess } from '../mobile/terminal.js';
import { CLOSING, frameLines, PANEHOST_PROTOCOL, proof, type AttachFrame, type PaneRequest, type PaneResponse } from './protocol.js';

type Op = PaneRequest extends infer R ? R extends { op: infer O } ? O : never : never;
/** The fields of the request `op` names (a member may stand for several ops: `width`, `hasSession`…). */
type Body<O extends Op> = PaneRequest extends infer R ? R extends { op: infer P } ? O extends P ? Omit<R, 'id' | 'op'> : never : never : never;

export type PaneHostClient = Tmux & {
  exitCode(name: string): Promise<number | null | undefined>;
  spawnControl: NonNullable<Tmux['spawnControl']>;
  /** Streams the pane to `output` (its screen first) and `input` to the pane unless read-only; resolves with the
   *  agent's exit code once the pane ends, or null when the host goes away first. */
  attach(name: string, io: { input: NodeJS.ReadableStream; output: NodeJS.WritableStream; readOnly?: boolean }): Promise<number | null>;
  close(): void;
};

/** Starts `ledge panehost` on its own: detached, so it outlives the daemon that started it, and in the Ledge folder,
 *  not the daemon's working folder (an update may replace the install it runs from). */
export function startDetachedHost(ledgeDir: string, spawn: typeof nodeSpawn = nodeSpawn): void {
  spawn(process.execPath, [process.argv[1]!, 'panehost'], { cwd: ledgeDir, detached: true, stdio: 'ignore', windowsHide: true }).unref();
}

const sameHex = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };

const unreachable = (e: NodeJS.ErrnoException) => e.code === 'ENOENT' || e.code === 'ECONNREFUSED';

/** One authenticated connection to the host: requests by id, an attach stream, or (after `control`) raw bytes. */
interface Conn {
  sock: Socket;
  request<O extends Op>(op: O, body: Body<O>): Promise<unknown>;
  onFrame(f: (frame: Record<string, unknown>) => void): void;
  /** Sends `control`; from its answer on, every byte the host sends goes to `onRaw` (those in the answer's chunk too). */
  control(name: string, onRaw: (b: Buffer) => void): Promise<void>;
}

/** No pane host answers, and the call was not one that starts it. */
class NoHost extends Error { constructor() { super('no pane host'); } }

/**
 * The daemon's `Tmux` on Windows: the pane host's ops over its socket. A call that makes a pane (`newSession`) or opens
 * one (`attach`, a control client) starts a host when none answers (`start`) and tries again for `connectMs`; any other
 * call with no host answers as a host with no pane would, since the host exits when it has none (host.ts): the daemon's
 * polling never brings it back. A dropped connection fails what was in flight; the next call connects again.
 */
export function paneHostClient(opts: { path: () => string; token: () => string | undefined; start: () => void; connectMs?: number }): PaneHostClient {
  const connectMs = opts.connectMs ?? 5000;
  let conn: Promise<Conn> | null = null;
  const socks = new Set<Socket>();

  const once = () => new Promise<Socket>((res, rej) => { const s = connect(opts.path()); s.once('connect', () => res(s)); s.once('error', rej); });

  async function open(start = true): Promise<Conn> {
    let sock: Socket | undefined, started = false;
    const end = Date.now() + connectMs;
    for (;;) {
      try { sock = await once(); break; }
      catch (e) {
        if (!unreachable(e as NodeJS.ErrnoException)) throw e;
        if (!start) throw new NoHost();
        if (!started) { started = true; opts.start(); }
        if (Date.now() >= end) throw new Error('pane host not reachable');
        await new Promise(r => setTimeout(r, 100));
      }
    }
    socks.add(sock);
    const pending = new Map<number, { res(v: unknown): void; rej(e: Error): void; raw?: (b: Buffer) => void }>();
    let frameSink: ((f: Record<string, unknown>) => void) | null = null;
    let raw: ((b: Buffer) => void) | null = null;
    let nextId = 0;
    const s = sock;
    const feed = frameLines(line => {
      let msg: Record<string, unknown>;
      // A line that is not ours ends the connection: what was in flight fails, the daemon goes on.
      try { msg = JSON.parse(line) as Record<string, unknown>; if (!msg || typeof msg !== 'object') throw new Error('not an object'); }
      catch { s.destroy(); return; }
      if (typeof msg.id === 'number' && pending.has(msg.id)) {
        const p = pending.get(msg.id)!; pending.delete(msg.id);
        const r = msg as unknown as PaneResponse;
        // A `control` taken: the lines stop here, the rest of this chunk and all that follows is the client's stream.
        if (r.ok && p.raw) { raw = p.raw; const left = feed.rest(); p.res(r.value); if (left.length) raw(left); return; }
        if (r.ok) p.res(r.value); else p.rej(new Error(r.error));
      } else frameSink?.(msg);
    });
    s.on('data', chunk => { if (raw) { raw(chunk); return; } try { feed(chunk); } catch { s.destroy(); } });
    s.on('error', () => {});
    s.on('close', () => { socks.delete(s); for (const p of pending.values()) p.rej(new Error('pane host connection closed')); pending.clear(); frameSink?.({ closed: true }); });
    const c: Conn = {
      sock: s,
      request: (op, body) => new Promise((res, rej) => {
        // The host ended the connection (it is closing): this request is never sent, so another host may run it.
        if (s.readableEnded && !s.destroyed) { rej(new Error(CLOSING)); return; }
        if (s.destroyed) { rej(new Error('pane host connection closed')); return; }
        const id = ++nextId; pending.set(id, { res, rej });
        s.write(JSON.stringify({ id, op, ...body }) + '\n');
      }),
      onFrame: f => { frameSink = f; },
      control: (name, onRaw) => new Promise<void>((res, rej) => {
        if (s.destroyed) { rej(new Error('pane host connection closed')); return; }
        const id = ++nextId; pending.set(id, { res: () => res(), rej, raw: onRaw });
        s.write(JSON.stringify({ id, op: 'control', name }) + '\n');
      }),
    };
    const token = opts.token();
    if (!token) { s.destroy(); throw new Error('pane host: no daemon token'); }
    // The host proves it holds the token before this side proves anything: a socket squatting the name learns nothing.
    const clientNonce = randomBytes(16).toString('hex');
    const h = await c.request('hello', { protocol: PANEHOST_PROTOCOL, nonce: clientNonce }) as { nonce?: unknown; proof?: unknown } | undefined;
    if (typeof h?.nonce !== 'string' || typeof h.proof !== 'string' || !sameHex(h.proof, proof(token, 'host', clientNonce, h.nonce))) {
      s.destroy(); throw new Error('pane host could not prove the token');
    }
    await c.request('auth', { proof: proof(token, 'client', clientNonce, h.nonce) });
    return c;
  }

  /** Whether the connection being opened may start a host: a read's never does. */
  let connStarts = false;
  function track(p: Promise<Conn>, starts: boolean): Promise<Conn> {
    conn = p; connStarts = starts;
    p.then(c => c.sock.once('close', () => { if (conn === p) conn = null; }), () => { if (conn === p) conn = null; });
    return p;
  }
  function ensure(start: boolean): Promise<Conn> {
    if (!conn) return track(open(start), start);
    // A pane asked for while a read is still looking for a host: if that read finds none, this one starts it.
    if (start && !connStarts) return track(conn.catch(e => { if (e instanceof NoHost) return open(true); throw e; }), true);
    return conn;
  }
  /** A call that starts a host if none answers. One that reached a host as it closed goes once more, to a new host. */
  const call = async <O extends Op>(op: O, body: Body<O>) => {
    const c = await ensure(true);
    try { return await c.request(op, body); }
    catch (e) {
      if ((e as Error).message !== CLOSING) throw e;
      await new Promise<void>(r => { if (c.sock.destroyed) r(); else c.sock.once('close', () => r()); });
      if (conn && (await conn.catch(() => null))?.sock === c.sock) conn = null;
      return (await ensure(true)).request(op, body);
    }
  };
  /** A call that never starts a host: with none, or one closing, `none` is the answer of a host with no pane. */
  const ask = async <O extends Op>(op: O, body: Body<O>, none: unknown) => {
    try { return await (await ensure(false)).request(op, body); }
    catch (e) { if (e instanceof NoHost || (e as Error).message === CLOSING) return none; throw e; }
  };
  /** An op on pane `name` that changes it: with no host there is no such pane, as the host would say. */
  const onPane = async <O extends Op>(op: O, body: Body<O> & { name: string }, missing: 'throw' | 'ignore') => {
    try { await (await ensure(false)).request(op, body); }
    catch (e) {
      if (!(e instanceof NoHost) && (e as Error).message !== CLOSING) throw e;
      if (missing === 'throw') throw new Error(`no pane ${body.name}`);
    }
  };

  /** A control client on pane `name`, as `tmux -C attach` is: what it is written before the host took it waits, a
   *  connection that fails or closes is its exit. */
  function controlOverHost(name: string): ControlProcess {
    const datas: Array<(b: Buffer) => void> = [], exits: Array<() => void> = [];
    let sock: Socket | null = null, waiting: string[] | null = [], exited = false;
    const exit = () => { if (exited) return; exited = true; waiting = null; sock?.destroy(); for (const f of exits) f(); };
    void open(true).then(async c => {
      sock = c.sock;
      if (exited) { c.sock.destroy(); return; }
      c.sock.once('close', exit);
      await c.control(name, b => { for (const f of datas) f(b); });
      for (const w of waiting ?? []) c.sock.write(w);
      waiting = null;
    }).catch(exit);
    return {
      write(text) { if (exited) return; if (waiting) waiting.push(text); else sock?.write(text); },
      kill: exit,
      onData(fn) { datas.push(fn); },
      onExit(fn) { if (exited) fn(); else exits.push(fn); }
    };
  }

  return {
    async newSession(o) { await call('newSession', { opts: o }); },
    async sendText(name, text) { await onPane('sendText', { name, text }, 'throw'); },
    async sendKeys(name, keys) { await onPane('sendKeys', { name, keys }, 'throw'); },
    async capture(name, lines) { return (await ask('capture', { name, lines }, null)) as string | null; },
    async captureStyled(name, lines) { return (await ask('captureStyled', { name, lines }, null)) as string | null; },
    async width(name) { return (await ask('width', { name }, null)) as number | null; },
    async paneCwd() { return null; },
    async panePid(name) { return (await ask('panePid', { name }, null)) as number | null; },
    async hasSession(name) { return (await ask('hasSession', { name }, false)) as boolean; },
    async sessionEnv(name, variable) {
      const r = (await ask('sessionEnv', { name, variable }, { known: false })) as { known: boolean; value?: string | null };
      return r.known ? r.value ?? null : undefined;
    },
    async listSessions() { return (await ask('listSessions', {}, [])) as string[]; },
    async killSession(name) { await onPane('killSession', { name }, 'ignore'); },
    async setOption() {},
    async windowOption(name, option) { return (await ask('windowOption', { name, option }, null)) as string | null; },
    async setWindowOption(name, option, value) { await onPane('setWindowOption', { name, option, value }, 'ignore'); },
    async unsetWindowOption(name, option) { await onPane('unsetWindowOption', { name, option }, 'ignore'); },
    async resizeWindow(name, cols, rows) { await onPane('resizeWindow', { name, cols, rows }, 'ignore'); },
    attachArgs() { throw new Error('a ConPTY pane is attached through the pane host (paneHostClient.attach)'); },
    // The argv names the pane; `spawnControl` runs it, over a connection of its own to the host.
    controlArgs(name) { return ['attach', name]; },
    spawnControl: argv => controlOverHost(argv[1] ?? ''),
    async exitCode(name) { const v = await ask('exitCode', { name }, null); return v === null ? undefined : (v as number); },
    async attach(name, io) {
      // An attach takes a connection of its own: its stream would mix with the daemon's requests.
      const c = await open(true);
      return new Promise<number | null>((resolve, reject) => {
        let done = false;
        const finish = (code: number | null) => { if (done) return; done = true; io.input.off('data', onInput); c.sock.destroy(); resolve(code); };
        const onInput = (d: Buffer | string) => { if (!io.readOnly) c.sock.write(JSON.stringify({ input: String(d) }) + '\n'); };
        c.onFrame(f => {
          if (f.closed) return finish(null);
          const frame = f as unknown as AttachFrame;
          if (frame.attach === 'screen' || frame.attach === 'data') io.output.write(frame.data);
          else if (frame.attach === 'end') finish(frame.code);
        });
        c.request('attach', { name, readOnly: !!io.readOnly }).then(() => { io.input.on('data', onInput); }, e => { done = true; c.sock.destroy(); reject(e); });
      });
    },
    close() { for (const s of socks) s.destroy(); conn = null; },
  };
}
