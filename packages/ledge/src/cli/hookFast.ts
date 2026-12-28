import WebSocket from 'ws';
import { readDaemonToken } from '../auth.js';
import { log } from '../log.js';
import { isRigSeat, mappedOf, mayHoldImages, str, toolCallEvent, type Payload } from './hookTool.js';

/**
 * The short path of `ledge hook` for Claude Code's most frequent events: a tool call that asks nothing (PreToolUse) and its end
 * (PostToolUse). Every session runs them for every tool call, and loading `@ledge/protocol` (its zod schemas) cost about two thirds
 * of each hook's CPU. This module loads neither: it maps the event with the full hook's own mapper (hookTool.ts) and sends the same
 * `session.event`. Anything else (a question, a SendMessage, an image to store, a session Ledge must locate) goes the full way.
 */

/** The protocol's port (PROTOCOL_PORT), here without loading the protocol; a test keeps them equal. */
export const FAST_PORT = 47831;
/** The full hook's wait for the daemon (hook.ts): 100 ms, then one more try on a connect timeout (HOOK_RETRY_MS). */
const WAIT_MS = 100;
const RETRY_MS = 900;

/** The daemon's port: `LEDGE_PORT` when it is a valid port, as port.ts reads it. */
function portOf(env: NodeJS.ProcessEnv): number {
  const raw = env.LEDGE_PORT;
  const n = raw && /^\d+$/.test(raw) ? Number(raw) : NaN;
  return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : FAST_PORT;
}

/** The message the full hook would send for this call, or `full` when the full hook must handle it. */
export function fastMessage(eventName: string, stdin: string, env: NodeJS.ProcessEnv, at: string): Record<string, unknown> | 'full' {
  let payload: unknown;
  try { payload = JSON.parse(stdin || '{}'); } catch { return 'full'; }
  if (!payload || typeof payload !== 'object') return 'full';
  const p = payload as Payload;
  const tool = str(p.tool_name);
  // A SendMessage may be relayed by Ledge, an image is stored first: both need the full hook.
  if (eventName === 'PreToolUse' && tool === 'SendMessage') return 'full';
  if (eventName === 'PostToolUse' && mayHoldImages(p.tool_response)) return 'full';
  const launchedId = env.LEDGE_SESSION || undefined;
  const seat = isRigSeat(env.OPENRIG_SESSION_NAME) ? env.OPENRIG_SESSION_NAME : undefined;
  // A session Ledge neither launched nor knows as a seat is located by the full hook (where.ts).
  if (!launchedId && !seat) return 'full';
  const id = launchedId || str(p.session_id);
  if (!id) return 'full';
  const event = toolCallEvent(eventName, p, at);
  if (!event) return 'full';
  const mapped = mappedOf('claude', id, p, event);
  return { type: 'session.event', id: mapped.id, event: mapped.event, agent: mapped.agent, ...(mapped.cwd ? { cwd: mapped.cwd } : {}), ...(seat ? { rigSeat: seat } : {}) };
}

function open(port: number, token: string | undefined, timeoutMs: number): Promise<WebSocket> {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, token ? { headers: { authorization: `Bearer ${token}` } } : {});
  // Nothing the daemon says is read here: its messages are dropped, never parsed.
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => { ws.terminate(); reject(new Error('connect timeout')); }, timeoutMs);
    ws.once('open', () => { clearTimeout(t); resolve(ws); });
    ws.once('error', e => { clearTimeout(t); reject(e); });
  });
}

/**
 * Sends the call's event as the full hook would, within its wait; `full` when the full hook must run instead. Never throws: a
 * daemon down or slow drops the event, as the full hook does.
 */
export async function runFastHook(eventName: string, stdin: string, opts: { env?: NodeJS.ProcessEnv; port?: number } = {}): Promise<'full' | 'sent' | 'dropped'> {
  const env = opts.env ?? process.env;
  const msg = fastMessage(eventName, stdin, env, new Date().toISOString());
  if (msg === 'full') return 'full';
  try {
    let token: string | undefined;
    try { token = readDaemonToken(); } catch { token = undefined; }
    const port = opts.port ?? portOf(env);
    let ws: WebSocket;
    try { ws = await open(port, token, WAIT_MS); }
    catch (e) {
      if ((e as Error).message !== 'connect timeout') throw e;
      ws = await open(port, token, RETRY_MS);
    }
    ws.send(JSON.stringify(msg));
    // Closing flushes the send; the full hook waits for it at most its own wait again.
    await Promise.race([
      new Promise<void>(res => { ws.once('close', () => res()); ws.close(); }),
      new Promise(r => setTimeout(r, WAIT_MS))
    ]);
    return 'sent';
  } catch (e) {
    log(`hook ${eventName} dropped: ${(e as Error).message}`);
    return 'dropped';
  }
}
