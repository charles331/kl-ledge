import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { WebSocket } from 'ws';
import { isBrowserMessage, isPackMessage, parseClientMessage, parseServerMessage, SshAliasSchema, withoutBrowserLive, withoutPacks, type ClientMessage, type ServerMessage } from '@ledge/protocol';
import { log as daemonLog } from '../log.js';
import { MAX_FRAME, notAFrame, preamble, readFrames } from './frames.js';
import { dropLogger, frameType, unknownRequest } from './unparsed.js';

/** Only the Ledge application command is exposed. OpenSSH resolves identities and ProxyCommand from user config. */
export function sshArgs(alias: string): string[] {
  SshAliasSchema.parse(alias);
  return ['-T', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes', '-o', 'ConnectTimeout=15', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=3', '--', alias, "bash -lc 'exec ledge bridge'"];
}

/** A frame this laptop cannot read is dropped and the link stays up (a front's answered with an `error`), with three exceptions that
 *  still stop it: before the remote's first `snapshot`, a frame other than it, or more shell output than a login shell prints (the
 *  remote command is not Ledge; a profile's lines within `preamble`'s bounds are passed over); a malformed `snapshot`; and the
 *  frame-size and overload limits. */
/** How many front frames wait for the remote's snapshot before the link gives up on it. */
const EARLY_FRAMES = 32;

export function serveSsh(ws: WebSocket, alias: string, opts: { spawn?: (args: string[]) => ChildProcessWithoutNullStreams; readyMs?: number; env?: NodeJS.ProcessEnv; log?: (line: string) => void } = {}): void {
  const dropped = dropLogger(opts.log ?? daemonLog, `ssh ${alias}`);
  const child = (opts.spawn ?? (args => spawn('ssh', args, { stdio: 'pipe', env: opts.env })))(sshArgs(alias));
  let stopped = false, ready = false, stderr = '';
  const timer = setTimeout(() => stop('SSH: no Ledge snapshot received. Check the alias and install a compatible Ledge on the server.'), opts.readyMs ?? 60_000);
  let off = () => {};
  // What the remote's login shell printed before `ledge bridge` started (fish: « Now using Node v24.20.0 »), passed over.
  const greeting = preamble();
  const NOT_LEDGE = 'Remote command did not start the Ledge protocol';
  function stop(error?: string) {
    if (stopped) return; stopped = true; clearTimeout(timer); off();
    child.stdin.end(); child.kill('SIGTERM');
    if (child.exitCode === null) { const kill = setTimeout(() => child.kill('SIGKILL'), 2000); kill.unref(); child.once('close', () => clearTimeout(kill)); }
    if (error && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'error', message: error }));
    if (ws.readyState === WebSocket.OPEN) ws.close(error ? 1011 : 1000);
  }
  child.stderr.setEncoding('utf8'); child.stderr.on('data', (chunk: string) => { stderr = (stderr + chunk).slice(-2000); });
  child.on('error', e => stop(`SSH: ${e.message}`));
  child.on('close', code => stop(`SSH connection closed (${code ?? 'signal'}). ${stderr.trim() || 'Check the alias and remote Ledge installation.'}`));
  child.stdin.on('error', e => stop(`SSH: ${e.message}`));
  // The front's frames before the remote's snapshot: kept, a few, for when it is ready. A front speaks as soon as its socket opens
  // (`client.hello`), and the remote may take seconds to answer through ssh.
  const early: (string | Buffer)[] = [];
  let earlyBytes = 0;
  off = readFrames(child.stdout, raw => {
    if (!ready && notAFrame(raw)) { if (!greeting(JSON.stringify(raw))) throw new Error(NOT_LEDGE); return; }
    let msg: ServerMessage;
    try { msg = parseServerMessage(raw); }
    catch (e) {
      // A snapshot the front cannot read leaves it no state; before the snapshot, any other unreadable frame means the remote command is not Ledge.
      if (frameType(raw) === 'snapshot') throw e;
      if (!ready) throw new Error(NOT_LEDGE);
      return dropped(frameType(raw), e);
    }
    // The remote daemon's machine list and island settings are meaningless to the front (spec §5.2). Its projects reach the front
    // (#185), which shows them as that machine's: a front that knows projects takes only its local daemon's as its own.
    if (msg.type === 'machines' || msg.type === 'island') return;
    // The peer's browsers are not watched from here (lot 1): an older bridge may still send them.
    if (isBrowserMessage(msg.type) || isPackMessage(msg.type)) return;
    if (!ready && msg.type !== 'snapshot') throw new Error(NOT_LEDGE);
    if (msg.type === 'snapshot') { ready = true; clearTimeout(timer); }
    if (ws.bufferedAmount > MAX_FRAME) throw new Error('Ledge connection is overloaded');
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg.type === 'snapshot' ? { ...withoutPacks(withoutBrowserLive(msg)), sshAlias: alias } : msg));
    // What the front sent before the remote was ready (its `client.hello` at open) goes now, in order, after the snapshot.
    if (msg.type === 'snapshot') for (const data of early.splice(0)) forward(data);
  }, e => stop(`Remote Ledge: ${e.message}`), { onBadLine: (line, e) => { if (!ready) { if (!greeting(line)) throw new Error(NOT_LEDGE); return; } dropped('?', e); } });
  function forward(data: unknown) {
    if (stopped) return;
    try {
      if (!ready) {
        const frame = data as string | Buffer;
        earlyBytes += Buffer.byteLength(frame);
        if (early.length >= EARLY_FRAMES || earlyBytes > MAX_FRAME) throw new Error('Remote Ledge is not ready');
        early.push(frame); return;
      }
      if (child.stdin.writableLength > MAX_FRAME) throw new Error('SSH connection is overloaded');
      let raw: unknown, msg: ClientMessage;
      try { raw = JSON.parse(String(data)); msg = parseClientMessage(raw); }
      catch (e) {
        // A newer front's message: told at once, by name, and never written to the remote.
        dropped(frameType(raw), e);
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(unknownRequest(raw)));
        return;
      }
      // The machines list and the island settings are private to their host (spec §5.2): never written to the remote daemon; the link
      // stays up. Its projects are edited from here (#185): `projects.set` goes, and the remote daemon checks it as any front's.
      if (msg.type === 'machines.set' || msg.type === 'island.set' || msg.type === 'daemon.stop') return;
      // Nor is the peer's browser watched, or its Playwright config changed, from here.
      if (isBrowserMessage(msg.type) || isPackMessage(msg.type)) return;
      child.stdin.write(`${JSON.stringify(msg)}\n`);
    } catch (e) { stop((e as Error).message); }
  }
  ws.on('message', data => forward(data));
  ws.on('close', () => stop()); ws.on('error', () => stop());
}
