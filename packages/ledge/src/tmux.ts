import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { paths } from './paths.js';
import { log } from './log.js';
import { optionValue } from './term/windowSize.js';

/**
 * OpenRig's identity of the seat a shell belongs to. An agent is that seat only when launched from the seat's own shell
 * (OpenRig runs `ledge claude` there), never from the tmux server's global environment, frozen by whoever started it: a
 * seat's `ledge claude` started Ledge's server on 2026-11-05 and every agent launched from Ledge took itself for that seat.
 */
export const SEAT_VARS = ['OPENRIG_SESSION_NAME', 'OPENRIG_OCCUPANT_GENERATION', 'OPENRIG_ACTIVITY_HOOK_TOKEN', 'OPENRIG_SEAT_ENV_KEYS'] as const;

export interface Tmux {
  /** `unset`: variables the pane must not have, even from the tmux server's global environment (`-e` can only add). */
  newSession(opts: { name: string; cwd: string; env: Record<string, string>; unset?: readonly string[]; command: string[] }): Promise<void>;
  sendText(name: string, text: string): Promise<void>;
  sendKeys(name: string, keys: string[]): Promise<void>;
  /** Last `lines` lines, or null when the capture failed (distinct from an empty pane). */
  capture(name: string, lines: number): Promise<string | null>;
  /** The pane's width in columns, or null when tmux cannot tell. */
  width?(name: string): Promise<number | null>;
  /** The folder the pane's program runs in, or null when tmux cannot tell. */
  paneCwd?(name: string): Promise<string | null>;
  /** The pid of the program the pane runs, or null when tmux cannot tell. */
  panePid?(name: string): Promise<number | null>;
  hasSession(name: string): Promise<boolean>;
  /** `variable` in the session's own environment (what its creation gave, not the server's global one): its value, null
   *  when the session does not set it, undefined when that cannot be read (no such session, tmux failed). */
  sessionEnv?(name: string, variable: string): Promise<string | null | undefined>;
  /** Empty when no tmux server runs; throws on any other failure. */
  listSessions(): Promise<string[]>;
  killSession(name: string): Promise<void>;
  /** Sets a user option (`@name`) on the session; the tmux conf shows `@ledge_title` as the terminal tab's title. */
  setOption(name: string, option: string, value: string): Promise<void>;
  /** Unsets a window option of the session's window, so the global value applies again. */
  unsetWindowOption?(name: string, option: string): Promise<void>;
  /** A window option set on the window itself, null when it has none (`show-options -wq`). */
  windowOption?(name: string, option: string): Promise<string | null>;
  setWindowOption?(name: string, option: string, value: string): Promise<void>;
  /** `resize-window`: the window takes these dimensions (and `window-size manual`, as tmux does). */
  resizeWindow?(name: string, cols: number, rows: number): Promise<void>;
  /** `readOnly` watches the pane without sending it keys (`attach-session -r`). */
  attachArgs(name: string, opts?: { readOnly?: boolean }): string[];
  /** A control client on the session (`-C`) that only reads and never counts for the window's size: the phone's terminal. */
  controlArgs?(name: string): string[] | null;
}

export function runFile(file: string, args: string[], env?: NodeJS.ProcessEnv, opts?: { timeoutMs?: number }): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise(resolve => {
    execFile(file, args, { maxBuffer: 4 * 1024 * 1024, env, ...(opts?.timeoutMs ? { timeout: opts.timeoutMs, killSignal: 'SIGTERM' as const } : {}) }, (err, stdout, stderr) => {
      // A killed-on-timeout child reports 124, as timeout(1) does.
      const code = err && opts?.timeoutMs && (err as { killed?: boolean }).killed ? 124 : err && typeof (err as NodeJS.ErrnoException & { code?: number }).code === 'number' ? (err as unknown as { code: number }).code : err ? 1 : 0;
      resolve({ code, stdout: String(stdout), stderr: String(stderr) });
    });
  });
}

export const run = (args: string[], env?: NodeJS.ProcessEnv) => runFile('tmux', args, env);

/** The user manager answers on this socket: present when WSL runs systemd (`systemd=true`). */
export function systemdAvailable(env: NodeJS.ProcessEnv = process.env, exists: (p: string) => boolean = existsSync): boolean {
  return !!env.XDG_RUNTIME_DIR && exists(join(env.XDG_RUNTIME_DIR, 'systemd', 'private'));
}

/**
 * The tmux server forks from the client that starts it and stays in that client's cgroup. Started from the daemon, it
 * would sit in ledge-daemon.service and die with every restart, taking every agent with it (spec 2026-10-12 auto-update §3).
 * Scoped, the first `new-session` runs under its own transient scope, so the server outlives the daemon.
 */
export function newSessionCommand(tmuxArgs: string[], scoped: boolean, unit: string): { file: string; args: string[] } {
  if (!scoped) return { file: 'tmux', args: tmuxArgs };
  return { file: 'systemd-run', args: ['--user', '--scope', '--quiet', '--collect', `--unit=${unit}`, '--', 'tmux', ...tmuxArgs] };
}

/** `socket` null: the user's default tmux server (OpenRig's seats run there), with its own configuration. */
export function realTmux(socket: string | null = 'ledge', opts: { scope?: () => Promise<boolean> } = {}): Tmux {
  const scope = opts.scope ?? (async () => systemdAvailable());
  const base = () => (socket === null ? [] : ['-L', socket, '-f', paths().tmuxConf]);
  const t = (args: string[], env?: NodeJS.ProcessEnv) => run([...base(), ...args], env);
  return {
    async newSession({ name, cwd, env, unset = [], command }) {
      const envArgs = Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]);
      if (unset.length) command = ['env', ...unset.flatMap(v => ['-u', v]), ...command];
      // tmux gives a detached session's pane the PATH of the client that created it, over `-e`: the client carries the pane's.
      // The client that starts the server gives it its global environment: never a seat's identity (SEAT_VARS).
      const clientEnv = Object.fromEntries(Object.entries({ ...process.env, ...(env.PATH !== undefined ? { PATH: env.PATH } : {}) })
        .filter(([k]) => !(SEAT_VARS as readonly string[]).includes(k)));
      const args = [...base(), 'new-session', '-d', '-s', name, '-c', cwd, '-x', '200', '-y', '50', ...envArgs, '--', ...command];
      // Only the call that starts the server needs a scope: later sessions are created by that server.
      const serverUp = (await t(['list-sessions'])).code === 0;
      const scoped = !serverUp && await scope();
      const { file, args: argv } = newSessionCommand(args, scoped, `ledge-tmux-${Date.now()}`);
      let r = await runFile(file, argv, clientEnv);
      // No scope is no reason to refuse an agent: start tmux plain (update/guard.ts then refuses updates for this server).
      if (r.code !== 0 && scoped) { log(`tmux: scoped start failed (${r.stderr.trim()}), starting unscoped`); r = await runFile('tmux', args, clientEnv); }
      if (r.code !== 0) throw new Error(`tmux new-session failed: ${r.stderr.trim()}`);
    },
    async sendText(name, text) {
      if (/[\r\n]/.test(text)) throw new Error('sendText: text must not contain newlines; flatten it first');
      // tmux treats an argv element ending in ';' as a command separator; '\;' sends a literal ';'.
      const arg = text.endsWith(';') ? `${text.slice(0, -1)}\\;` : text;
      const r = await t(['send-keys', '-t', `=${name}:`, '-l', '--', arg]);
      if (r.code !== 0) throw new Error(`tmux send-keys failed: ${r.stderr.trim()}`);
    },
    async sendKeys(name, keys) {
      const r = await t(['send-keys', '-t', `=${name}:`, ...keys]);
      if (r.code !== 0) throw new Error(`tmux send-keys failed: ${r.stderr.trim()}`);
    },
    async capture(name, lines) {
      // History included, then trimmed to exactly the last `lines` lines.
      const r = await t(['capture-pane', '-p', '-J', '-t', `=${name}:`, '-S', String(-lines)]);
      if (r.code !== 0) return null;
      return r.stdout.replace(/\s+$/g, '').split('\n').slice(-lines).join('\n');
    },
    async width(name) {
      const r = await t(['display-message', '-p', '-t', `=${name}:`, '#{pane_width}']);
      const n = Number(r.stdout.trim());
      return r.code === 0 && Number.isInteger(n) && n > 0 ? n : null;
    },
    async hasSession(name) {
      return (await t(['has-session', '-t', `=${name}`])).code === 0;
    },
    async sessionEnv(name, variable) {
      const r = await t(['show-environment', '-t', `=${name}`, variable]);
      if (r.code === 0) {
        const line = r.stdout.trim();
        // `-NAME`: the session removes it (from the global environment) for its panes.
        return line.startsWith(`${variable}=`) ? line.slice(variable.length + 1) : null;
      }
      return /unknown variable/i.test(r.stderr) ? null : undefined;
    },
    async paneCwd(name) {
      const r = await t(['display-message', '-p', '-t', `=${name}:`, '#{pane_current_path}']);
      const p = r.stdout.trim();
      return r.code === 0 && p.startsWith('/') ? p : null;
    },
    async panePid(name) {
      const r = await t(['display-message', '-p', '-t', `=${name}:`, '#{pane_pid}']);
      const n = Number(r.stdout.trim());
      return r.code === 0 && Number.isInteger(n) && n > 1 ? n : null;
    },
    async listSessions() {
      const r = await t(['list-sessions', '-F', '#{session_name}']);
      if (r.code === 0) return r.stdout.split('\n').map(s => s.trim()).filter(Boolean);
      // No server is the only failure that legitimately means "no sessions".
      if (/no server running|error connecting to/i.test(r.stderr)) return [];
      throw new Error(`tmux list-sessions failed: ${r.stderr.trim()}`);
    },
    async setOption(name, option, value) {
      const r = await t(['set-option', '-t', `=${name}:`, option, value]);
      if (r.code !== 0) throw new Error(`tmux set-option failed: ${r.stderr.trim()}`);
    },
    async unsetWindowOption(name, option) { await t(['set-option', '-wu', '-t', `=${name}:`, option]); },
    async windowOption(name, option) {
      const r = await t(['show-options', '-wq', '-t', `=${name}:`, option]);
      return r.code === 0 ? optionValue(r.stdout.split('\n'), option) : null;
    },
    async resizeWindow(name, cols, rows) {
      const r = await t(['resize-window', '-x', String(cols), '-y', String(rows), '-t', `=${name}:`]);
      if (r.code !== 0) throw new Error(`tmux resize-window failed: ${r.stderr.trim()}`);
    },
    async setWindowOption(name, option, value) {
      const r = await t(['set-option', '-w', '-t', `=${name}:`, option, value]);
      if (r.code !== 0) throw new Error(`tmux set-option failed: ${r.stderr.trim()}`);
    },
    async killSession(name) { await t(['kill-session', '-t', `=${name}`]); },
    attachArgs(name, opts) { return [...base(), 'attach-session', ...(opts?.readOnly ? ['-r'] : []), '-t', `=${name}`]; },
    controlArgs(name) { return [...base(), '-C', 'attach-session', '-t', `=${name}`, '-f', 'ignore-size,read-only']; }
  };
}

/**
 * A pane Ledge adopted where it runs, on any tmux server (spec 2026-12-01 rattacher §4.2): `%<n>:<socket path>`, kept in
 * `Session.tmuxSession` so every tmux call reaches it. Ledge's own sessions are `ledge-<id>` and OpenRig's seats
 * `pod-member@rig`: neither starts with `%`.
 */
export const paneAddress = (socket: string, pane: string): string => `${pane}:${socket}`;
export function parsePaneAddress(name: string): { socket: string; pane: string } | null {
  const m = /^(%\d+):(\/.*)$/.exec(name);
  return m ? { pane: m[1]!, socket: m[2]! } : null;
}
export const isPaneAddress = (name: string): boolean => parsePaneAddress(name) !== null;

/** An OpenRig seat's tmux session: `pod-member@rig`. Ledge names its own `ledge-<id>`, never with an `@`; an adopted pane's address may hold one in its socket path. */
export const isSeatSession = (name: string): boolean => name.includes('@') && !isPaneAddress(name);

/** `tmux attach` on an adopted pane: a second client on its session, on its own server, its own configuration untouched. */
export function paneAttachArgs(address: string, opts?: { readOnly?: boolean }): string[] {
  const p = parsePaneAddress(address);
  if (!p) throw new Error(`not a pane address: ${address}`);
  return ['-S', p.socket, 'attach-session', ...(opts?.readOnly ? ['-r'] : []), '-t', p.pane];
}

/**
 * The panes Ledge adopted on tmux servers it did not start (spec 2026-12-01 rattacher §4.2): their keys and screen only.
 * Nothing on such a server is changed (options, size), no session is created there, and no pane is ever killed: the agent
 * is stopped by its process (daemon/processes.ts). `holds(address)`: whether the pane still runs the agent recorded for it,
 * which is what `hasSession` means here, so the poller's PaneGone follows the agent and not the shell it leaves.
 */
export function paneTmux(holds: (address: string, panePid: number) => boolean | Promise<boolean>): Tmux {
  const at = (name: string) => { const p = parsePaneAddress(name); if (!p) throw new Error(`not a pane address: ${name}`); return p; };
  const t = (name: string, args: (pane: string) => string[]) => { const p = at(name); return run(['-S', p.socket, ...args(p.pane)]); };
  const display = async (name: string, format: string) => {
    const r = await t(name, pane => ['display-message', '-p', '-t', pane, format]);
    return r.code === 0 ? r.stdout.trim() : null;
  };
  return {
    async newSession() { throw new Error('Ledge starts no session on a tmux server it did not start'); },
    async sendText(name, text) {
      if (/[\r\n]/.test(text)) throw new Error('sendText: text must not contain newlines; flatten it first');
      const arg = text.endsWith(';') ? `${text.slice(0, -1)}\\;` : text;
      const r = await t(name, pane => ['send-keys', '-t', pane, '-l', '--', arg]);
      if (r.code !== 0) throw new Error(`tmux send-keys failed: ${r.stderr.trim()}`);
    },
    async sendKeys(name, keys) {
      const r = await t(name, pane => ['send-keys', '-t', pane, ...keys]);
      if (r.code !== 0) throw new Error(`tmux send-keys failed: ${r.stderr.trim()}`);
    },
    async capture(name, lines) {
      const r = await t(name, pane => ['capture-pane', '-p', '-J', '-t', pane, '-S', String(-lines)]);
      if (r.code !== 0) return null;
      return r.stdout.replace(/\s+$/g, '').split('\n').slice(-lines).join('\n');
    },
    async width(name) { const n = Number(await display(name, '#{pane_width}')); return Number.isInteger(n) && n > 0 ? n : null; },
    async paneCwd(name) { const p = await display(name, '#{pane_current_path}'); return p?.startsWith('/') ? p : null; },
    async panePid(name) { const n = Number(await display(name, '#{pane_pid}')); return Number.isInteger(n) && n > 1 ? n : null; },
    async hasSession(name) {
      const n = Number(await display(name, '#{pane_pid}'));
      return Number.isInteger(n) && n > 1 && await holds(name, n);
    },
    async sessionEnv() { return null; },
    // Adopted panes are not listed: their life is read one by one (hasSession).
    async listSessions() { return []; },
    async killSession(name) { throw new Error(`Ledge never kills a pane it did not start (${name}): it stops the agent's process`); },
    async setOption() { /* never on a server Ledge did not start */ },
    async unsetWindowOption() { /* idem */ },
    async windowOption() { return null; },
    async setWindowOption() { /* idem */ },
    async resizeWindow() { /* idem */ },
    attachArgs: (name, opts) => paneAttachArgs(name, opts),
    // No control client in this lot (spec §7): the pane may share its session with others, which `-C attach-session` follows whole.
    controlArgs: () => null
  };
}

/**
 * Ledge's own tmux server for its sessions, the user's default server for OpenRig's seats (docs/mockups/ledge-openrig.html,
 * view 3): each call goes to the server of the session it names. The list is both, so a seat is never taken for gone;
 * a default server that cannot be read leaves only Ledge's sessions, as before.
 */
export function routedTmux(own: Tmux, seats: Tmux, panes?: Tmux): Tmux {
  const of = (name: string) => (panes && isPaneAddress(name) ? panes : isSeatSession(name) ? seats : own);
  return {
    newSession: o => own.newSession(o),
    sendText: (n, text) => of(n).sendText(n, text),
    sendKeys: (n, keys) => of(n).sendKeys(n, keys),
    capture: (n, lines) => of(n).capture(n, lines),
    width: async n => { const t = of(n); return t.width ? t.width(n) : null; },
    paneCwd: async n => { const t = of(n); return t.paneCwd ? t.paneCwd(n) : null; },
    panePid: async n => { const t = of(n); return t.panePid ? t.panePid(n) : null; },
    hasSession: n => of(n).hasSession(n),
    sessionEnv: async (n, variable) => { const t = of(n); return t.sessionEnv ? t.sessionEnv(n, variable) : undefined; },
    async listSessions() {
      const mine = await own.listSessions();
      const theirs = await seats.listSessions().catch(() => [] as string[]);
      return [...mine, ...theirs.filter(isSeatSession)];
    },
    killSession: n => of(n).killSession(n),
    setOption: (n, option, value) => of(n).setOption(n, option, value),
    unsetWindowOption: async (n, option) => { const t = of(n); await t.unsetWindowOption?.(n, option); },
    windowOption: async (n, option) => { const t = of(n); return t.windowOption ? t.windowOption(n, option) : null; },
    setWindowOption: async (n, option, value) => { const t = of(n); await t.setWindowOption?.(n, option, value); },
    resizeWindow: async (n, cols, rows) => { const t = of(n); await t.resizeWindow?.(n, cols, rows); },
    attachArgs: (n, opts) => of(n).attachArgs(n, opts),
    // A control client on the session's own server: a seat's is OpenRig's, so its stream, keys and size go there. The phone
    // still refuses a seat before asking for one (a `rig` session is read-only there).
    controlArgs: n => of(n).controlArgs?.(n) ?? null
  };
}
