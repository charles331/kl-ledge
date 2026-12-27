import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { paths } from './paths.js';
import { log } from './log.js';
import { optionValue } from './term/windowSize.js';
import type { SpawnControl } from './mobile/terminal.js';
import { isPaneAddress, paneAddress, parsePaneAddress } from '@ledge/protocol';

/**
 * OpenRig's identity of the seat a shell belongs to. An agent is that seat only when launched from the seat's own shell
 * (OpenRig runs `ledge claude` there), never from the tmux server's global environment, frozen by whoever started it: a
 * seat's `ledge claude` started Ledge's server on 2026-11-05 and every agent launched from Ledge took itself for that seat.
 */
export const SEAT_VARS = ['OPENRIG_SESSION_NAME', 'OPENRIG_OCCUPANT_GENERATION', 'OPENRIG_ACTIVITY_HOOK_TOKEN', 'OPENRIG_SEAT_ENV_KEYS'] as const;

/** Where an agent runs in its tmux session: `#{pane_id}` and `#{window_id}`. */
export interface AgentPane { pane: string; window: string }

export interface Tmux {
  /** `unset`: variables the pane must not have, even from the tmux server's global environment (`-e` can only add). */
  newSession(opts: { name: string; cwd: string; env: Record<string, string>; unset?: readonly string[]; command: string[] }): Promise<void>;
  sendText(name: string, text: string): Promise<void>;
  sendKeys(name: string, keys: string[]): Promise<void>;
  /** Last `lines` lines, or null when the capture failed (distinct from an empty pane). */
  capture(name: string, lines: number): Promise<string | null>;
  /** The same lines with each cell's colours and attributes as SGR escapes (`capture-pane -e`), or null when that failed. */
  captureStyled?(name: string, lines: number): Promise<string | null>;
  /** The pane's width in columns, or null when tmux cannot tell. */
  width?(name: string): Promise<number | null>;
  /** The folder the pane's program runs in, or null when tmux cannot tell. */
  paneCwd?(name: string): Promise<string | null>;
  /** The pid of the program the pane runs, or null when tmux cannot tell. */
  panePid?(name: string): Promise<number | null>;
  hasSession(name: string): Promise<boolean>;
  /** `variable` in the environment the session's pane was started with (what its creation gave, minus what it unset): its
   *  value, null when the pane does not have it, undefined when that cannot be read (no such session, tmux failed, no /proc). */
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
  attachArgs(name: string, opts?: { readOnly?: boolean; /** Opens on this pane, made the active one. */ pane?: string }): string[];
  /** From now on this session is read and typed into in the pane its agent was started in (the oldest), not in the active one: the user
   *  may open others beside it. Asked for an agy, whose own signal comes from that pane. */
  followAgent?(name: string): void;
  /** The pane that agent runs in (the session is followed from then on), null when it is gone or tmux does not say. */
  agentPane?(name: string): Promise<AgentPane | null>;
  /** A control client on the session (`-C`) that only reads and never counts for the window's size: the phone's terminal. */
  controlArgs?(name: string): string[] | null;
  /** Runs a control client from `controlArgs` when it is not the `tmux` binary (the ConPTY panes on Windows, panes/). */
  spawnControl?: SpawnControl;
  /** The code the pane's program exited with, when the panes know it (ConPTY); undefined while it runs, or with tmux. */
  exitCode?(name: string): Promise<number | null | undefined>;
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

/** Names a POSIX shell can `export`: the loader sets no other (tmux's `-e` took any, but put the value on the command line). */
const SH_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
/** Read-only in bash, which may be /bin/sh: assigning one would end the loader before the agent starts. */
const SH_READONLY = new Set(['PPID', 'UID', 'EUID', 'SHELLOPTS', 'BASHOPTS', 'BASH_VERSINFO', 'BASH_ARGV0', 'GROUPS']);
const shQuote = (v: string) => `'${v.replaceAll("'", `'\\''`)}'`;

/** The shell lines that give a pane its environment: `unset` first, then every variable a shell can carry. */
export function envScript(env: Record<string, string>, unset: readonly string[] = []): string {
  const gone = unset.filter(v => SH_NAME.test(v) && !SH_READONLY.has(v));
  const lines = gone.length ? [`unset ${gone.join(' ')}`] : [];
  for (const [k, v] of Object.entries(env)) if (SH_NAME.test(k) && !SH_READONLY.has(k)) lines.push(`export ${k}=${shQuote(v)}`);
  return `${lines.join('\n')}\n`;
}

/**
 * Runs the pane's command with the environment kept in `$0`, a file only the user can read: the file is opened, deleted,
 * then read, so it is gone before the agent starts. Values never reach a command line: tmux's `-e KEY=VALUE` left them in
 * the argv of tmux and of the systemd scope that starts the server, where `ps` and `systemctl --user` show them to anyone.
 */
export const ENV_LOADER = 'exec 3<"$0" && rm -f -- "$0" && . /dev/fd/3 && exec 3<&- && exec "$@"';
export const envLoaderCommand = (file: string, command: string[]): string[] => ['/bin/sh', '-c', ENV_LOADER, file, ...command];

/** Where the environment files wait for their pane: the Ledge folder, closed to other users. */
export const envDir = () => join(paths().dir, 'env');
/** A file its pane never read (the session died before its command ran) is dropped after this long. */
const ENV_STALE_MS = 10 * 60_000;

/** Writes the pane's environment to a new file only the user can read, and returns its path. */
export async function writeEnvFile(env: Record<string, string>, unset: readonly string[] = [], now = Date.now()): Promise<string> {
  const dir = envDir();
  await mkdir(dir, { recursive: true, mode: 0o700 });
  for (const f of await readdir(dir).catch(() => [] as string[])) {
    const p = join(dir, f);
    const st = await stat(p).catch(() => null);
    if (st && now - st.mtimeMs > ENV_STALE_MS) await rm(p, { force: true }).catch(() => undefined);
  }
  const file = join(dir, `${now}-${randomBytes(6).toString('hex')}`);
  await writeFile(file, envScript(env, unset), { mode: 0o600, flag: 'wx' });
  return file;
}

/** `variable` in a process's starting environment (/proc/<pid>/environ): null when it has none, undefined when unreadable. */
export async function procEnv(pid: number, variable: string, read: (p: string) => Promise<Buffer> = p => readFile(p)): Promise<string | null | undefined> {
  let raw: Buffer;
  try { raw = await read(`/proc/${pid}/environ`); } catch { return undefined; }
  for (const entry of raw.toString('utf8').split('\0')) if (entry.startsWith(`${variable}=`)) return entry.slice(variable.length + 1);
  return null;
}

/** WSLg's X11 and Wayland sockets, there whenever WSL runs Windows' graphics (WSLg), and the folder WSLg mounts. */
export const WSLG_DIR = '/mnt/wslg';
export const WSLG_X11 = '/tmp/.X11-unix/X0';
export const WSLG_WAYLAND = '/mnt/wslg/runtime-dir/wayland-0';

/** The uid owning a path, or null when it does not exist. */
export function ownerOf(p: string): number | null {
  try { return statSync(p).uid; } catch { return null; }
}

/**
 * The display a pane lacks under WSLg: the daemon runs under systemd, which gives it no `DISPLAY` nor `WAYLAND_DISPLAY`,
 * so its agents could not reach the clipboard (`xclip`, `wl-paste`) and an image would not paste (#137). Wayland takes
 * the socket's full path, which leaves `XDG_RUNTIME_DIR` as systemd set it (`systemdAvailable` reads it). A value the pane
 * already has is kept. Only under WSLg, and only a socket owned by root or by this user (WSLg's are the user's): in a
 * shared `/tmp`, another user's socket would be a display that reads the clipboard and feeds what the agent pastes.
 */
export function wslgDisplayEnv(env: Record<string, string | undefined>, owner: (p: string) => number | null = ownerOf, uid: number = process.getuid?.() ?? -1): Record<string, string> {
  const out: Record<string, string> = {};
  if (owner(WSLG_DIR) === null) return out;
  const trusted = (p: string) => { const o = owner(p); return o !== null && (o === 0 || o === uid); };
  if (!env.DISPLAY && trusted(WSLG_X11)) out.DISPLAY = ':0';
  if (!env.WAYLAND_DISPLAY && trusted(WSLG_WAYLAND)) out.WAYLAND_DISPLAY = WSLG_WAYLAND;
  return out;
}

/** `socket` null: the user's default tmux server (OpenRig's seats run there), with its own configuration. */
export function realTmux(socket: string | null = 'ledge', opts: { scope?: () => Promise<boolean>; runFile?: typeof runFile; display?: (env: Record<string, string>) => Record<string, string> } = {}): Tmux {
  const scope = opts.scope ?? (async () => systemdAvailable());
  const exec = opts.runFile ?? runFile;
  const display = opts.display ?? (env => wslgDisplayEnv(env));
  const base = () => (socket === null ? [] : ['-L', socket, '-f', paths().tmuxConf]);
  const t = (args: string[], env?: NodeJS.ProcessEnv) => exec('tmux', [...base(), ...args], env);
  /** The sessions followed in their agent's pane, and that pane once found, with the session it was found in. */
  const followed = new Map<string, AgentPane & { session: string } | null>();
  /** The agent's pane as tmux has it now. The oldest one is the agent's only when the session is first seen: gone from that same session,
   *  it is `null` for good, never another pane, which is the user's. `undefined`: tmux did not say. */
  const locate = async (name: string): Promise<AgentPane | null | undefined> => {
    const r = await t(['list-panes', '-s', '-t', `=${name}`, '-F', '#{pane_id} #{window_id} #{session_id}:#{session_created}']);
    if (r.code !== 0) return undefined;
    const rows = r.stdout.split('\n').flatMap(l => { const m = /^(%\d+) (@\d+) (\S+)$/.exec(l.trim()); return m ? [{ pane: m[1]!, window: m[2]!, session: m[3]! }] : []; });
    if (!rows.length) return undefined;
    const known = followed.get(name);
    if (known && known.session === rows[0]!.session) {
      const row = rows.find(x => x.pane === known.pane);
      if (row) followed.set(name, row);
      return row ?? null;
    }
    // tmux numbers the panes in the order they are made.
    const first = rows.sort((x, y) => Number(x.pane.slice(1)) - Number(y.pane.slice(1)))[0]!;
    followed.set(name, first);
    return first;
  };
  /** Runs a command on the session's pane: the active one, or its agent's. tmux refuses a pane that is not in that session. A read is
   *  then done again in a session made anew; keys never are: they were meant for the agent before. */
  const onPane = async (name: string, args: (target: string) => string[], again = false) => {
    if (!followed.has(name)) return t(args(`=${name}:`));
    const known = followed.get(name) ?? await locate(name);
    if (!known) return { code: 1, stdout: '', stderr: `the agent's pane is not in ${name}` };
    const r = await t(args(`=${name}:.${known.pane}`));
    if (r.code === 0) return r;
    const now = await locate(name);
    return again && now && now.pane !== known.pane ? t(args(`=${name}:.${now.pane}`)) : r;
  };
  return {
    followAgent(name) { if (!followed.has(name)) followed.set(name, null); },
    async agentPane(name) { if (!followed.has(name)) followed.set(name, null); const p = await locate(name); return p ? { pane: p.pane, window: p.window } : null; },
    async newSession({ name, cwd, env, unset = [], command }) {
      if (followed.has(name)) followed.set(name, null);
      // tmux gives a detached session's pane the PATH of the client that created it, over `-e`: the client carries the pane's.
      // The client that starts the server gives it its global environment: never a seat's identity (SEAT_VARS).
      const clientEnv = Object.fromEntries(Object.entries({ ...process.env, ...(env.PATH !== undefined ? { PATH: env.PATH } : {}) })
        .filter(([k]) => !(SEAT_VARS as readonly string[]).includes(k)));
      const envFile = await writeEnvFile({ ...env, ...display(env) }, unset);
      const args = [...base(), 'new-session', '-d', '-s', name, '-c', cwd, '-x', '200', '-y', '50', '--', ...envLoaderCommand(envFile, command)];
      try {
        // Only the call that starts the server needs a scope: later sessions are created by that server.
        const serverUp = (await t(['list-sessions'])).code === 0;
        const scoped = !serverUp && await scope();
        const { file, args: argv } = newSessionCommand(args, scoped, `ledge-tmux-${Date.now()}`);
        let r = await exec(file, argv, clientEnv);
        // No scope is no reason to refuse an agent: start tmux plain (update/guard.ts then refuses updates for this server).
        if (r.code !== 0 && scoped) { log(`tmux: scoped start failed (${r.stderr.trim()}), starting unscoped`); r = await exec('tmux', args, clientEnv); }
        if (r.code !== 0) throw new Error(`tmux new-session failed: ${r.stderr.trim()}`);
      } catch (e) {
        await rm(envFile, { force: true }).catch(() => undefined);
        throw e;
      }
    },
    async sendText(name, text) {
      if (/[\r\n]/.test(text)) throw new Error('sendText: text must not contain newlines; flatten it first');
      // tmux treats an argv element ending in ';' as a command separator; '\;' sends a literal ';'.
      const arg = text.endsWith(';') ? `${text.slice(0, -1)}\\;` : text;
      const r = await onPane(name, at => ['send-keys', '-t', at, '-l', '--', arg]);
      if (r.code !== 0) throw new Error(`tmux send-keys failed: ${r.stderr.trim()}`);
    },
    async sendKeys(name, keys) {
      const r = await onPane(name, at => ['send-keys', '-t', at, ...keys]);
      if (r.code !== 0) throw new Error(`tmux send-keys failed: ${r.stderr.trim()}`);
    },
    async capture(name, lines) {
      // History included, then trimmed to exactly the last `lines` lines.
      const r = await onPane(name, at => ['capture-pane', '-p', '-J', '-t', at, '-S', String(-lines)], true);
      if (r.code !== 0) return null;
      return r.stdout.replace(/\s+$/g, '').split('\n').slice(-lines).join('\n');
    },
    async captureStyled(name, lines) {
      const r = await onPane(name, at => ['capture-pane', '-p', '-J', '-e', '-t', at, '-S', String(-lines)], true);
      if (r.code !== 0) return null;
      return r.stdout.replace(/\s+$/g, '').split('\n').slice(-lines).join('\n');
    },
    async width(name) {
      const r = await onPane(name, at => ['display-message', '-p', '-t', at, '#{pane_width}'], true);
      const n = Number(r.stdout.trim());
      return r.code === 0 && Number.isInteger(n) && n > 0 ? n : null;
    },
    async hasSession(name) {
      if ((await t(['has-session', '-t', `=${name}`])).code !== 0) return false;
      // The agent's pane gone, a pane the user opened keeps the tmux session, not the agent's.
      return !followed.has(name) || await locate(name) !== null;
    },
    async sessionEnv(name, variable) {
      // The pane's own process, not tmux's session environment: the environment reaches the pane by a file, not by `-e`.
      const r = await t(['display-message', '-p', '-t', `=${name}:`, '#{pane_pid}']);
      const pid = Number(r.stdout.trim());
      return r.code === 0 && Number.isInteger(pid) && pid > 1 ? procEnv(pid, variable) : undefined;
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
    attachArgs(name, opts) { return [...base(), 'attach-session', ...(opts?.readOnly ? ['-r'] : []), '-t', opts?.pane ? `=${name}:.${opts.pane}` : `=${name}`]; },
    controlArgs(name) { return [...base(), '-C', 'attach-session', '-t', `=${name}`, '-f', 'ignore-size,read-only']; }
  };
}

// A pane adopted where it runs is addressed as `%<n>:<socket path>` (@ledge/protocol, spec 2026-12-01 rattacher §4.2).
export { isPaneAddress, paneAddress, parsePaneAddress };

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
    async captureStyled(name, lines) {
      const r = await t(name, pane => ['capture-pane', '-p', '-J', '-e', '-t', pane, '-S', String(-lines)]);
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
    captureStyled: async (n, lines) => { const t = of(n); return t.captureStyled ? t.captureStyled(n, lines) : null; },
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
    controlArgs: n => of(n).controlArgs?.(n) ?? null,
    followAgent: n => of(n).followAgent?.(n),
    agentPane: async n => (await of(n).agentPane?.(n)) ?? null
  };
}
