import { StringDecoder } from 'node:string_decoder';
import { createServer, connect, type Server, type Socket } from 'node:net';
import { existsSync, unlinkSync } from 'node:fs';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { log as daemonLog } from '../log.js';
import { conptyPanes, type PaneAttachment, type PanesTmux } from './conpty.js';
import type { ControlProcess } from '../mobile/terminal.js';
import { CLOSING, frameLines, PANEHOST_PROTOCOL, proof, type AttachFrame, type PaneRequest, type PaneResponse } from './protocol.js';

export interface PaneHost { path: string; close(): Promise<void>; isClosed(): boolean; closed: Promise<void> }

const sameToken = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };

/** A Unix socket left by a host that died is removed; one that answers belongs to a live host. */
async function clearStaleSocket(path: string): Promise<void> {
  if (process.platform === 'win32' || !existsSync(path)) return;
  const live = await new Promise<boolean>(r => { const s = connect(path); s.once('connect', () => { s.destroy(); r(true); }); s.once('error', () => r(false)); });
  if (live) throw Object.assign(new Error(`pane host already listening on ${path}`), { code: 'EADDRINUSE' });
  unlinkSync(path);
}

/** How long a closing host still answers `CLOSING` before it ends its connections. */
const CLOSING_GRACE_MS = 200;

/** Whether a host answers on `path` within `ms`. On Windows a pipe whose instances are all taken makes a connect wait (up
 *  to 30 s in libuv), but a live host always has a free one, so a slow answer is no host. */
const answers = (path: string, ms: number) => new Promise<boolean>(r => {
  const s = connect(path);
  const done = (v: boolean) => { clearTimeout(t); s.destroy(); r(v); };
  const t = setTimeout(() => done(false), ms);
  s.once('connect', () => done(true)); s.once('error', () => done(false));
});

/**
 * Listens on `path`. On Windows the pipe's name stays taken while a host that is leaving still has a connection open
 * (its last ones end within a second, host.close): with no host answering there, it tries again for a few seconds, so
 * the host the daemon starts right after another left does not fail. A host that answers keeps the name.
 */
async function listenOn(server: Server, path: string, waitMs = 3000): Promise<void> {
  const end = Date.now() + waitMs;
  for (;;) {
    try { await new Promise<void>((res, rej) => { server.once('error', rej); server.listen(path, () => { server.off('error', rej); res(); }); }); return; }
    catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EADDRINUSE' || process.platform !== 'win32' || Date.now() >= end || await answers(path, 300)) throw e;
      await new Promise(r => setTimeout(r, 100));
    }
  }
}

/**
 * `ledge panehost`: keeps the agents' ConPTY panes in a process of their own, so they outlive the daemon, and serves
 * them over a local socket (protocol.ts). Every connection proves it holds the daemon token first (handshake, the token
 * never sent), within `helloMs` or it is closed. With no pane and no request in hand for `idleExitMs` it closes, the
 * daemon connected or not: nothing is left to keep alive, and the build that started it (an older one, after a Desktop
 * update) is let go. A request that comes while it closes is refused (`CLOSING`); the daemon's client starts a new host.
 */
export async function startPaneHost(opts: { path: string; token: string; panes?: PanesTmux; idleExitMs?: number; helloMs?: number; log?: (line: string) => void }): Promise<PaneHost> {
  const panes = opts.panes ?? conptyPanes();
  const log = opts.log ?? daemonLog;
  const idleExitMs = opts.idleExitMs ?? 10 * 60_000;
  const helloMs = opts.helloMs ?? 2000;
  const sockets = new Set<Socket>();
  /** The connections that passed the handshake: only they keep the host up. */
  const authed = new Set<Socket>();
  let closed = false, busyAt = Date.now(), inHand = 0;
  let resolveClosed!: () => void;
  const closedP = new Promise<void>(r => { resolveClosed = r; });

  async function handle(sock: Socket, req: PaneRequest, attach: (a: PaneAttachment, readOnly: boolean) => void, control: (c: ControlProcess) => void): Promise<unknown> {
    switch (req.op) {
      case 'newSession': return panes.newSession(req.opts);
      case 'sendText': return panes.sendText(req.name, req.text);
      case 'sendKeys': return panes.sendKeys(req.name, req.keys);
      case 'capture': return panes.capture(req.name, req.lines);
      case 'captureStyled': return panes.captureStyled!(req.name, req.lines);
      case 'width': return panes.width!(req.name);
      case 'panePid': return panes.panePid!(req.name);
      case 'hasSession': return panes.hasSession(req.name);
      // `undefined` does not cross JSON: « cannot be read » is said as a false `known`.
      case 'sessionEnv': { const v = await panes.sessionEnv!(req.name, req.variable); return v === undefined ? { known: false } : { known: true, value: v }; }
      case 'killSession': return panes.killSession(req.name);
      case 'exitCode': return (await panes.exitCode(req.name)) ?? null;
      case 'windowOption': return panes.windowOption!(req.name, req.option);
      case 'setWindowOption': return panes.setWindowOption!(req.name, req.option, req.value);
      case 'unsetWindowOption': return panes.unsetWindowOption!(req.name, req.option);
      case 'resizeWindow': return panes.resizeWindow!(req.name, req.cols, req.rows);
      case 'listSessions': return panes.listSessions();
      case 'attach': {
        const frame = (f: AttachFrame) => { if (!sock.destroyed) sock.write(JSON.stringify(f) + '\n'); };
        const a = await panes.attachTo(req.name, { data: data => frame({ attach: 'data', data }), end: code => { frame({ attach: 'end', code }); sock.end(); } });
        if (!a) throw new Error(`no pane ${req.name}`);
        attach(a, req.readOnly);
        // The screen goes right after the answer: the client knows the attach was taken before it paints.
        setImmediate(() => frame({ attach: 'screen', data: a.screen }));
        return undefined;
      }
      case 'control': {
        // From the answer on, this connection is the control client's: raw bytes both ways.
        const c = panes.control(req.name);
        control(c);
        return undefined;
      }
      default: throw new Error(`unknown op ${(req as { op: string }).op}`);
    }
  }

  const server = createServer(sock => {
    sockets.add(sock);
    // Who has not proved the token in time is let go: a stray or hostile connection holds nothing open.
    const helloTimer = setTimeout(() => { if (!authed.has(sock)) sock.destroy(); }, helloMs);
    let hostNonce: string | null = null, clientNonce = '';
    let attached: { a: PaneAttachment; readOnly: boolean } | null = null;
    /** Once `control` is answered: what comes in is the control client's input, not JSON. */
    let controlled: ControlProcess | null = null;
    /** From a `control` request's line on, the bytes are the control client's, kept here until its answer is sent. */
    let taken: Buffer[] | null = null;
    const decoder = new StringDecoder('utf8');
    const reply = (r: PaneResponse) => { if (!sock.destroyed) sock.write(JSON.stringify(r) + '\n'); };
    const refuse = (id: unknown, error: string) => { reply({ id: typeof id === 'number' ? id : 0, ok: false, error }); sock.end(); };
    const feed = frameLines(line => {
      let msg: unknown;
      try { msg = JSON.parse(line); } catch { sock.destroy(); return; }
      // Only plain objects with a numeric id (or an attach's input) are frames; anything else ends this connection.
      if (!msg || typeof msg !== 'object' || Array.isArray(msg)) { sock.destroy(); return; }
      const m = msg as Record<string, unknown>;
      if (attached) { if (typeof m.input === 'string' && !attached.readOnly) attached.a.write(m.input); return; }
      if (typeof m.id !== 'number' || typeof m.op !== 'string') { sock.destroy(); return; }
      const req = m as unknown as PaneRequest;
      if (!authed.has(sock)) {
        if (req.op === 'hello' && hostNonce === null) {
          if (req.protocol !== PANEHOST_PROTOCOL) return refuse(req.id, `protocol ${PANEHOST_PROTOCOL}`);
          if (typeof req.nonce !== 'string' || req.nonce.length < 16 || req.nonce.length > 128) return refuse(req.id, 'unauthorized');
          clientNonce = req.nonce; hostNonce = randomBytes(16).toString('hex');
          reply({ id: req.id, ok: true, value: { protocol: PANEHOST_PROTOCOL, nonce: hostNonce, proof: proof(opts.token, 'host', clientNonce, hostNonce) } });
          return;
        }
        if (req.op === 'auth' && hostNonce !== null && typeof req.proof === 'string' && sameToken(req.proof, proof(opts.token, 'client', clientNonce, hostNonce))) {
          authed.add(sock); clearTimeout(helloTimer); busyAt = Date.now();
          reply({ id: req.id, ok: true, value: { pid: process.pid } });
          return;
        }
        return refuse(req.id, 'unauthorized');
      }
      // The lines stop at a `control` request, at once: what follows it in this chunk and the next ones is raw.
      if (req.op === 'control') taken = [feed.rest()];
      let control: ControlProcess | null = null;
      if (closed) { reply({ id: req.id, ok: false, error: CLOSING }); if (taken) sock.end(); return; }
      inHand++; busyAt = Date.now();
      handle(sock, req, (a, readOnly) => { if (sock.destroyed) a.detach(); else attached = { a, readOnly }; }, c => { control = c; })
        .finally(() => { inHand--; busyAt = Date.now(); })
        .then(value => {
          reply({ id: req.id, ok: true, ...(value === undefined ? {} : { value }) });
          const c = control as ControlProcess | null;
          if (!c) return;
          // The answer went as a line; everything after it is the control client's stream.
          if (sock.destroyed) { c.kill(); return; }
          controlled = c;
          // Commands sent after the request, before this answer, are the client's first ones.
          const left = decoder.write(Buffer.concat(taken ?? []));
          taken = null;
          if (left) c.write(left);
          c.onData(b => { if (!sock.destroyed) sock.write(b); });
          c.onExit(() => sock.end());
        }, (e: Error) => {
          reply({ id: req.id, ok: false, error: e?.message ?? String(e) });
          // A refused `control` leaves raw bytes behind it, no more requests: the connection ends.
          if (taken) sock.end();
        });
    });
    sock.on('data', chunk => {
      if (controlled) { const t = decoder.write(chunk); if (t) controlled.write(t); return; }
      if (taken) { taken.push(chunk); return; }
      try { feed(chunk); } catch { sock.destroy(); }
    });
    sock.on('error', () => {});
    sock.on('close', () => { clearTimeout(helloTimer); sockets.delete(sock); authed.delete(sock); attached?.a.detach(); controlled?.kill(); busyAt = Date.now(); });
  });

  await clearStaleSocket(opts.path);
  await listenOn(server, opts.path);
  log(`pane host listening on ${opts.path} (pid ${process.pid})`);

  let closing: Promise<void> | null = null;
  /** Ends the host; a second call waits for the same end (the name is free once it resolves). */
  function close(): Promise<void> { return closing ??= shut(); }
  async function shut(): Promise<void> {
    closed = true;
    clearInterval(idle);
    // No new connection from here: one would reach a host on its way out instead of starting the next.
    const stopped = new Promise<void>(r => server.close(() => r()));
    for (const name of await panes.listSessions()) await panes.killSession(name).catch(() => {});
    // A request already on its way gets its refusal before the connection ends: the client then knows the host never ran it,
    // and gives it to the next host. One written after the client saw the end is never sent (client.ts).
    if (sockets.size) await new Promise(r => setTimeout(r, CLOSING_GRACE_MS));
    // Ended, not destroyed: a refusal written just before still reaches its client.
    for (const s of sockets) s.end();
    const slow = setTimeout(() => { for (const s of sockets) s.destroy(); }, 1000);
    slow.unref?.();
    await stopped;
    clearTimeout(slow);
    resolveClosed();
  }
  const idle = setInterval(() => {
    void panes.listSessions().then(names => {
      if (names.length || inHand) { busyAt = Date.now(); return; }
      if (Date.now() - busyAt >= idleExitMs) { log(`pane host idle for ${idleExitMs} ms: closing`); void close(); }
    });
  }, Math.max(50, Math.min(idleExitMs / 3, 30_000)));

  return { path: opts.path, close, isClosed: () => closed, closed: closedP };
}
