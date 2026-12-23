import { createHash, createHmac } from 'node:crypto';
import { posix } from 'node:path';
import type { Tmux } from '../tmux.js';

/**
 * The pane host's protocol (`ledge panehost`, Windows): one JSON object per line over a local socket. A connection
 * starts with a handshake where each side proves it holds the daemon token without sending it: `hello` (the client's
 * nonce) is answered with the host's nonce and proof, then `auth` carries the client's proof. Every request carries an
 * `id` its response repeats. After an accepted `attach`
 * the connection carries `AttachFrame`s from the host and `{ input }` lines from the client, until `end`. After an
 * accepted `control` it carries raw bytes both ways: tmux control-mode commands in, its answers and notifications out
 * (`control.ts`), until either side closes.
 *
 * Protocol 2 (Ledge with the Windows panes on today's Tmux): `captureStyled`, `panePid`, `sessionEnv`, the window
 * options, `resizeWindow` and `control`. A host of another protocol refuses the connection at `hello`.
 *
 * Before raising it, read docs/adr/0007-pane-host-protocol-change.md: the old host keeps running with the user's agents
 * and its pipe name has no version, so a daemon of a new protocol could neither reach it nor start its own, and Ledge
 * would stay empty until the old agents end, or until logoff. The plan, built in the same pull request: from protocol 3 the pipe name carries the
 * version (`panehostPath`), the daemon keeps a protocol-2 client on the old name for the agents already there, and a
 * router sends each pane's operations to the host that has it, new panes to the new host. The test in
 * test/panes-protocol.test.ts fails until that is done.
 */
export const PANEHOST_PROTOCOL = 2;

export type NewSessionOpts = Parameters<Tmux['newSession']>[0];

export type PaneRequest = { id: number } & (
  | { op: 'hello'; protocol: number; nonce: string }
  | { op: 'auth'; proof: string }
  | { op: 'newSession'; opts: NewSessionOpts }
  | { op: 'sendText'; name: string; text: string }
  | { op: 'sendKeys'; name: string; keys: string[] }
  | { op: 'capture' | 'captureStyled'; name: string; lines: number }
  | { op: 'width' | 'hasSession' | 'killSession' | 'exitCode' | 'panePid'; name: string }
  | { op: 'sessionEnv'; name: string; variable: string }
  | { op: 'windowOption' | 'unsetWindowOption'; name: string; option: string }
  | { op: 'setWindowOption'; name: string; option: string; value: string }
  | { op: 'resizeWindow'; name: string; cols: number; rows: number }
  | { op: 'listSessions' }
  | { op: 'attach'; name: string; readOnly: boolean }
  | { op: 'control'; name: string }
);

export type PaneResponse = { id: number; ok: true; value?: unknown } | { id: number; ok: false; error: string };

export type AttachFrame = { attach: 'screen' | 'data'; data: string } | { attach: 'end'; code: number | null };

/** The longest line either side accepts: a capture of the whole scrollback fits well within it. */
const MAX_LINE = 4 * 1024 * 1024;

/** Splits a byte stream into lines, whatever the chunking (a UTF-8 character cut between chunks stays whole, as lines
 *  are cut on bytes). `rest()` hands over the bytes after the last line and stops: what follows a `control` answer is
 *  the control client's raw stream, not lines. */
export function frameLines(onLine: (line: string) => void): ((chunk: Buffer | string) => void) & { rest(): Buffer } {
  let buf: Buffer = Buffer.alloc(0), stopped = false;
  const feed = (chunk: Buffer | string) => {
    if (stopped) return;
    buf = buf.length ? Buffer.concat([buf, typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk]) : (typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk);
    let i: number;
    while (!stopped && (i = buf.indexOf(0x0a)) >= 0) { const line = buf.subarray(0, i).toString('utf8'); buf = buf.subarray(i + 1); onLine(line); }
    if (buf.length > MAX_LINE) throw new Error('pane host: line too long');
  };
  return Object.assign(feed, { rest: () => { stopped = true; const b = buf; buf = Buffer.alloc(0); return b; } });
}

/** Where the pane host of a Ledge folder listens. On Windows a named pipe named after the daemon token: a pipe name is
 *  open to every account, and one that could be guessed could be taken first by another; elsewhere a socket inside
 *  the (user-only) Ledge folder. */
export function panehostPath(platform: NodeJS.Platform, ledgeDir: string, token: string): string {
  if (platform === 'win32') return `\\\\.\\pipe\\ledge-panes-${createHash('sha256').update(`ledge-panes:${token}`).digest('hex').slice(0, 32)}`;
  return posix.join(ledgeDir, 'panes.sock');
}

/** What a side sends to prove it holds the token: an HMAC of both nonces, keyed by the token, never the token. */
export function proof(token: string, side: 'host' | 'client', clientNonce: string, hostNonce: string): string {
  return createHmac('sha256', token).update(`ledge-panes/${side}/${clientNonce}/${hostNonce}`).digest('hex');
}

/** The error a host that is closing (it left idle) answers a request with: the daemon's client starts a new host. Not a
 *  protocol change: an older client takes it as any failed request. */
export const CLOSING = 'pane host closing';
