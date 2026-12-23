import { readFile, writeFile, mkdir, realpath, rm, stat, lstat, readlink } from 'node:fs/promises';
import { renameRetry } from '../fs-retry.js';
import { execFile } from 'node:child_process';
import { homedir, userInfo } from 'node:os';
import { join, dirname } from 'node:path';
import { ensureLedgeDir, paths } from '../paths.js';
import { restartAtRisk } from '../update/guard.js';
import { parse as parseToml } from 'smol-toml';

export const CLAUDE_EVENTS = ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PermissionRequest', 'Notification', 'Stop', 'SessionEnd',
  'PostToolUse', 'PostToolUseFailure', 'StopFailure', 'SubagentStart', 'SubagentStop', 'Elicitation', 'ElicitationResult', 'PermissionDenied'] as const;

/** Codex CLI 0.162 hook events (~/.codex/hooks.json takes Claude Code's format), `Interrupt` being Codex's own. */
export const CODEX_EVENTS = ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PermissionRequest', 'PostToolUse', 'Stop',
  'SubagentStart', 'SubagentStop', 'Interrupt', 'SessionEnd'] as const;

type HookEntry = { matcher?: string; hooks: Array<{ type: string; command: string; timeout?: number }> };

/**
 * The command an agent runs for `ledge hook … <event>`, guarded: while npm reinstalls Ledge, `ledge` itself can be
 * missing (exit 127) or fail to load, and the agent would show a hook error on every tool call. stderr is dropped and
 * the shell answers `fallback` instead: `true` (nothing, exit 0), or Cursor's `{}`. An agent that runs the command
 * without a shell passes the extra words to `ledge hook` as arguments, which it ignores.
 */
export const guardedHook = (bare: string, fallback: string): string => `${bare} 2>/dev/null || ${fallback}`;
const GO_ON = 'true';
/** Cursor Agent reads a JSON answer on stdout; `{}` lets the agent go on. */
const CURSOR_GO_ON = "echo '{}'";

/**
 * Where Ledge's command stands in an event's list: the guarded form is kept; the bare form an earlier `ledge setup`
 * wrote is replaced where it is (Codex trusts a hook by its place in the file), or dropped when the guarded one is
 * already there; otherwise the guarded command is appended after any existing entry.
 */
interface HookShape<E> {
  /** The commands an entry holds. */
  commands(e: E): string[];
  /** The entry without the bare command; null when nothing would be left of it. */
  drop(e: E): E | null;
  /** The entry with the bare command turned into the guarded one. */
  upgrade(e: E): E;
  /** A new entry running the guarded command. */
  make(): E;
}

function placeHook<E>(list: E[], bare: string, guarded: string, shape: HookShape<E>): { list: E[]; changed: boolean } {
  const holds = (e: E, c: string) => shape.commands(e).includes(c);
  // Unguarded (Windows): the command is kept where it is, or appended.
  if (bare === guarded) return list.some(e => holds(e, bare)) ? { list, changed: false } : { list: [...list, shape.make()], changed: true };
  const hasBare = list.some(e => holds(e, bare));
  if (list.some(e => holds(e, guarded))) {
    if (!hasBare) return { list, changed: false };
    return { list: list.map(e => (holds(e, bare) ? shape.drop(e) : e)).filter((e): e is E => e !== null), changed: true };
  }
  if (!hasBare) return { list: [...list, shape.make()], changed: true };
  // The first bare entry becomes the guarded one where it stands; any other is dropped.
  let upgraded = false;
  const out = list.map(e => {
    if (!holds(e, bare)) return e;
    if (upgraded) return shape.drop(e);
    upgraded = true;
    return shape.upgrade(e);
  }).filter((e): e is E => e !== null);
  return { list: out, changed: true };
}

/**
 * Wires `<command> <Event>`, guarded, in each event; other tools' hooks are kept where they are. `file` names the
 * file in errors.
 */
function mergeHooks(settings: unknown, events: readonly string[], command: string, file: string, guard = true): { settings: object; changed: boolean } {
  if (settings === undefined) settings = {};
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) throw new Error(`${file} root is not an object, not modified`);
  const base = settings as Record<string, unknown>;
  if (base.hooks !== undefined && (!base.hooks || typeof base.hooks !== 'object' || Array.isArray(base.hooks))) throw new Error(`${file} "hooks" is not an object, not modified`);
  const hooks = { ...((base.hooks as Record<string, HookEntry[]> | undefined) ?? {}) };
  let changed = false;
  for (const ev of events) {
    if (hooks[ev] !== undefined && !Array.isArray(hooks[ev])) throw new Error(`${file} hooks.${ev} is not an array, not modified`);
    const bare = `${command} ${ev}`;
    const guarded = guard ? guardedHook(bare, GO_ON) : bare;
    // Inside a group: the group's other commands, its matcher and the timeout stay; a group left empty is dropped.
    const r = placeHook<HookEntry>(hooks[ev] ?? [], bare, guarded, {
      commands: e => (e.hooks ?? []).map(h => h.command),
      drop: e => { const rest = (e.hooks ?? []).filter(h => h.command !== bare); return rest.length ? { ...e, hooks: rest } : null; },
      upgrade: e => ({ ...e, hooks: e.hooks.map(h => (h.command === bare ? { ...h, command: guarded } : h)) }),
      make: () => ({ hooks: [{ type: 'command', command: guarded, timeout: 5 }] })
    });
    changed ||= r.changed;
    hooks[ev] = r.list;
  }
  return { settings: { ...base, hooks }, changed };
}

/** `guard: false` writes the bare command (native Windows, where the guard's shell syntax is not the hook's shell). */
export function mergeClaudeHooks(settings: unknown, command = 'ledge hook', opts: { guard?: boolean } = {}): { settings: object; changed: boolean } {
  return mergeHooks(settings, CLAUDE_EVENTS, command, 'settings.json', opts.guard ?? true);
}

export function mergeCodexHooks(hooks: unknown, command = 'ledge hook codex', opts: { guard?: boolean } = {}): { settings: object; changed: boolean } {
  return mergeHooks(hooks, CODEX_EVENTS, command, 'hooks.json', opts.guard ?? true);
}

/** Cursor Agent 2026.10 hooks Ledge listens to. subagentStart/subagentStop never fire there; approvals come from the pane. */
export const CURSOR_EVENTS = ['sessionStart', 'beforeSubmitPrompt', 'preToolUse', 'postToolUse', 'postToolUseFailure', 'stop',
  'afterAgentResponse', 'sessionEnd'] as const;

type CursorHookEntry = { command: string; timeout?: number };

/** Wires `ledge hook cursor <event>`, guarded so that Cursor gets `{}` even when `ledge` cannot run, in `~/.cursor/hooks.json`
 *  (`{ version: 1, hooks: { event: [{ command }] } }`), keeping the rest; the bare form an earlier setup wrote is replaced. */
export function mergeCursorHooks(config: unknown, command = 'ledge hook cursor'): { settings: object; changed: boolean } {
  if (config === undefined) config = {};
  if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error('hooks.json root is not an object, not modified');
  const base = config as Record<string, unknown>;
  if (base.hooks !== undefined && (!base.hooks || typeof base.hooks !== 'object' || Array.isArray(base.hooks))) throw new Error('hooks.json "hooks" is not an object, not modified');
  const hooks = { ...((base.hooks as Record<string, CursorHookEntry[]> | undefined) ?? {}) };
  let changed = base.version === undefined;
  for (const ev of CURSOR_EVENTS) {
    if (hooks[ev] !== undefined && !Array.isArray(hooks[ev])) throw new Error(`hooks.json hooks.${ev} is not an array, not modified`);
    const bare = `${command} ${ev}`;
    const guarded = guardedHook(bare, CURSOR_GO_ON);
    const r = placeHook<CursorHookEntry>(hooks[ev] ?? [], bare, guarded, {
      commands: e => (typeof e?.command === 'string' ? [e.command] : []),
      drop: () => null,
      upgrade: e => ({ ...e, command: guarded }),
      make: () => ({ command: guarded, timeout: 5 })
    });
    changed ||= r.changed;
    hooks[ev] = r.list;
  }
  return { settings: { version: 1, ...base, hooks }, changed };
}

/** Antigravity CLI 1.5.17 hook events Ledge listens to (`/hooks` lists these six). PostInvocation brings nothing Ledge uses. */
export const AGY_EVENTS = ['SessionStart', 'PreInvocation', 'PreToolUse', 'PostToolUse', 'Stop'] as const;
/** agy's tool events take matchers; the others a plain list of commands. */
const AGY_TOOL_EVENTS: ReadonlySet<string> = new Set(['PreToolUse', 'PostToolUse']);
/** The named group Ledge owns in agy's hooks file: setup and uninstall touch nothing else. */
export const AGY_GROUP = 'ledge';

type AgyCommand = { type: 'command'; command: string; timeout?: number };

/**
 * Wires `ledge hook agy <Event>` in Antigravity CLI's global hooks file (`~/.gemini/config/hooks.json`:
 * `{ <group>: { <Event>: [...] } }`), as Ledge's own `ledge` group; the user's groups are kept as they are. The
 * fallback prints nothing: agy reads `{}` from a PreToolUse hook as a refusal of the tool. The file is shared with
 * Antigravity's app and IDE, whose hooks run without `LEDGE_SESSION`: `ledge hook agy` ignores them.
 */
export function mergeAgyHooks(config: unknown, command = 'ledge hook agy'): { settings: object; changed: boolean } {
  if (config === undefined) config = {};
  if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error('hooks.json root is not an object, not modified');
  const base = config as Record<string, unknown>;
  const cmd = (ev: string): AgyCommand => ({ type: 'command', command: guardedHook(`${command} ${ev}`, GO_ON), timeout: 5 });
  const group = Object.fromEntries(AGY_EVENTS.map(ev => [ev, AGY_TOOL_EVENTS.has(ev) ? [{ matcher: '', hooks: [cmd(ev)] }] : [cmd(ev)]]));
  const changed = JSON.stringify(base[AGY_GROUP]) !== JSON.stringify(group);
  return { settings: { ...base, [AGY_GROUP]: group }, changed };
}

/** Reads a JSON file (undefined when missing), merges, writes it back atomically if anything changed. */
async function mergeJsonFile(path: string, merge: (current: unknown) => { settings: object; changed: boolean }, name: string): Promise<boolean> {
  let raw: string | null = null;
  try { raw = await readFile(path, 'utf8'); }
  catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; /* new file */ }
  let current: unknown;
  if (raw !== null) {
    try { current = JSON.parse(raw); }
    catch { throw new Error(`${name} is not valid JSON, not modified`); }
  }
  const { settings, changed } = merge(current);
  if (!changed) return false;
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.ledge-${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(settings, null, 2) + '\n');
  await renameRetry(tmp, path);
  return true;
}

export const SERVICE = 'ledge-daemon.service';

export type Runner = (cmd: string, args: string[]) => Promise<{ code: number; stdout: string; stderr: string }>;

export const execRunner: Runner = (cmd, args) => new Promise(resolve => {
  execFile(cmd, args, (err, stdout, stderr) => {
    const code = err && typeof (err as NodeJS.ErrnoException & { code?: unknown }).code === 'number' ? (err as unknown as { code: number }).code : err ? 1 : 0;
    resolve({ code, stdout: String(stdout), stderr: String(stderr) });
  });
});

/**
 * The network variables the daemon needs and systemd does not give it. WSL's `autoProxy` sets the proxy only in the
 * processes `wsl.exe` starts, and a proxy exported past `.bashrc`'s interactive guard is missing from the login shell the
 * daemon reads: in both cases only the terminal that runs `ledge setup` has it.
 */
export const NETWORK_VARS = ['http_proxy', 'https_proxy', 'all_proxy', 'no_proxy', 'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY', 'NODE_EXTRA_CA_CERTS'] as const;

/** The network variables set in `env`, in `NETWORK_VARS` order; a value on several lines cannot go in a unit and is left out. */
export function networkEnv(env: NodeJS.ProcessEnv): Array<[string, string]> {
  return NETWORK_VARS.flatMap(k => { const v = env[k]?.trim(); return v && !/[\r\n]/.test(v) ? [[k, v] as [string, string]] : []; });
}

/** One `Environment=` line, quoted for systemd: `%` is a specifier, `\` and `"` are escaped inside the quotes. */
const environmentLine = ([k, v]: [string, string]) => `Environment="${k}=${v.replace(/[\\"]/g, c => `\\${c}`).replace(/%/g, '%%')}"`;

/**
 * The network variables a unit written by `systemdUnit` passes to the daemon, read back from its `Environment=` lines in
 * their order. A setup run by the daemon's own update has the daemon's environment, not the terminal's: it keeps these.
 */
export function unitNetworkEnv(unit: string): Array<[string, string]> {
  const names = new Set<string>(NETWORK_VARS);
  return unit.split('\n').flatMap(line => {
    const m = /^Environment="([A-Za-z_]+)=(.*)"$/.exec(line.trimEnd());
    if (!m || !names.has(m[1]!)) return [];
    return [[m[1]!, m[2]!.replace(/%%/g, '%').replace(/\\(["\\])/g, '$1')] as [string, string]];
  });
}

/** The systemd user unit: a stable node path (fnm shells expose a temporary one) running the built CLI, with the network variables of the shell that ran setup. */
export function systemdUnit(opts: { node: string; script: string; env?: Array<[string, string]> }): string {
  const env = (opts.env ?? []).map(environmentLine).map(l => `${l}\n`).join('');
  return `[Unit]
Description=Ledge daemon (agent sessions for the Windows overlay)

[Service]
ExecStart=${opts.node} ${opts.script} daemon
${env}Restart=on-failure
RestartSec=2

[Install]
WantedBy=default.target
`;
}

async function writeIfChanged(path: string, content: string, mode?: number): Promise<boolean> {
  let current: string | null = null;
  try { current = await readFile(path, 'utf8'); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
  if (current === content) return false;
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.ledge-${process.pid}.tmp`;
  await writeFile(tmp, content, mode === undefined ? {} : { mode });
  await renameRetry(tmp, path);
  return true;
}

/** A daemon spawned detached by `ledge claude` holds the port: stop it so the service can take over. Returns its pid, or null. */
export async function stopDetachedDaemon(pidFile: string): Promise<number | null> {
  let pid: number;
  try { pid = Number((await readFile(pidFile, 'utf8')).trim()); } catch { return null; }
  if (!Number.isInteger(pid) || pid <= 0) return null;
  try { process.kill(pid, 0); } catch { await rm(pidFile, { force: true }); return null; }
  try { process.kill(pid, 'SIGTERM'); } catch { return null; }
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline) {
    await new Promise(r => setTimeout(r, 50));
    try { process.kill(pid, 0); } catch { return pid; }
  }
  return pid;
}

/**
 * Installs and starts the systemd user service so the daemon runs from WSL boot (linger) and
 * is restarted when it crashes. Idempotent: a changed unit restarts the service, an unchanged
 * one is left alone. A restart that would kill the tmux server (hence every agent) is not done: the unit waits for it.
 */
export async function installService(opts: { unitDir?: string; node?: string; script?: string; run?: Runner; atRisk?: () => Promise<boolean>; env?: NodeJS.ProcessEnv; fromUpdate?: boolean } = {}): Promise<string[]> {
  const out: string[] = [];
  const run = opts.run ?? execRunner;
  const unitDir = opts.unitDir ?? join(homedir(), '.config', 'systemd', 'user');
  const unitPath = join(unitDir, SERVICE);
  const node = opts.node ?? await realpath(process.execPath);
  const script = opts.script ?? await realpath(process.argv[1]!);
  // Run by the daemon's update, this process has the daemon's environment: the unit's own lines are kept as the terminal's setup wrote them.
  const current = opts.fromUpdate ? await readFile(unitPath, 'utf8').catch(() => null) : null;
  const env = current !== null ? unitNetworkEnv(current) : networkEnv(opts.env ?? process.env);
  // Only the names are printed: a proxy URL can carry a password, which is also why the unit is readable by its owner only.
  if (env.length) out.push(current !== null
    ? `network settings kept from the unit: ${env.map(([k]) => k).join(', ')} (run ledge setup in a terminal if they change)`
    : `network settings passed to the daemon from this shell: ${env.map(([k]) => k).join(', ')} (run ledge setup again if they change)`);
  const changed = await writeIfChanged(unitPath, systemdUnit({ node, script, env }), 0o600);
  const reload = await run('systemctl', ['--user', 'daemon-reload']);
  if (reload.code !== 0) throw new Error(`systemd user session unavailable (systemctl --user daemon-reload failed: ${reload.stderr.trim() || reload.code}); the daemon will still be started on demand by ledge claude`);
  const active = (await run('systemctl', ['--user', 'is-active', SERVICE])).code === 0;
  // The update runs inside the service and owns its restart, with its own guards: setup neither restarts nor starts it.
  if (opts.fromUpdate) {
    out.push(changed ? `${SERVICE} unit updated and reloaded; the update restarts the daemon` : `${SERVICE} unit unchanged`);
  } else if (active && changed && await (opts.atRisk ?? restartAtRisk)()) {
    out.push(`${SERVICE} unit updated but not restarted: the tmux server of your agents or OpenRig's daemon runs inside the service and would stop with it; close the sessions, then run ledge setup again (or systemctl --user restart ${SERVICE})`);
  } else if (active && changed) {
    const r = await run('systemctl', ['--user', 'restart', SERVICE]);
    if (r.code !== 0) throw new Error(`systemctl --user restart ${SERVICE} failed: ${r.stderr.trim()}`);
    out.push(`${SERVICE} updated and restarted`);
  } else if (active) {
    out.push(`${SERVICE} already running`);
  } else {
    const pid = await stopDetachedDaemon(paths().pid);
    if (pid !== null) out.push(`detached daemon (pid ${pid}) stopped, the service takes over`);
    const r = await run('systemctl', ['--user', 'enable', '--now', SERVICE]);
    if (r.code !== 0) throw new Error(`systemctl --user enable --now ${SERVICE} failed: ${r.stderr.trim()}`);
    out.push(`${SERVICE} installed and started (journalctl --user -u ${SERVICE} for its output)`);
  }
  const user = process.env.USER ?? userInfo().username;
  const linger = await run('loginctl', ['show-user', user, '-p', 'Linger']);
  if (linger.code === 0 && /^Linger=yes/m.test(linger.stdout)) return out;
  const enable = await run('loginctl', ['enable-linger']);
  if (enable.code === 0) out.push('linger enabled: the daemon starts with WSL, before any shell is open');
  else out.push(`linger not enabled (${enable.stderr.trim() || `exit ${enable.code}`}): the daemon starts with your first WSL shell; run \`sudo loginctl enable-linger ${user}\` to start it at WSL boot`);
  return out;
}

/**
 * #161: writes `openrig-daemon.service` (`openrigUnit`) and enables it, so OpenRig's daemon starts at WSL boot outside
 * Ledge's unit. Never starts, stops or restarts it: a daemon running now (in a scope of its own) keeps its teams, and the
 * unit takes over at its next stop/start from Ledge or at the next boot. Nothing when `rig` is not installed.
 */
export async function installOpenrigService(opts: { unitDir?: string; node: string; script: string; run?: Runner; env?: NodeJS.ProcessEnv; home?: string }): Promise<string[]> {
  const run = opts.run ?? execRunner;
  const env = opts.env ?? process.env;
  const { findRig } = await import('../daemon/openrig.js');
  const { OPENRIG_UNIT, openrigUnit, openrigFiles } = await import('../daemon/openrigService.js');
  const rigDir = findRig(env);
  if (!rigDir) return [`OpenRig not found (no rig command), ${OPENRIG_UNIT} not installed`];
  const unitPath = join(opts.unitDir ?? join(homedir(), '.config', 'systemd', 'user'), OPENRIG_UNIT);
  const files = openrigFiles();
  // The network settings of Ledge's own unit (kept from a terminal's setup across updates), else of this environment.
  const ledgeUnit = await readFile(join(dirname(unitPath), SERVICE), 'utf8').catch(() => null);
  const network = ledgeUnit !== null ? unitNetworkEnv(ledgeUnit) : networkEnv(env);
  const changed = await writeIfChanged(unitPath, openrigUnit({ rigDir, node: opts.node, script: opts.script, home: opts.home ?? env.HOME ?? homedir(), path: env.PATH, flagsFile: files.flags, restoredFile: files.restored, updatingFile: files.updating, network }), 0o600);
  const reload = await run('systemctl', ['--user', 'daemon-reload']);
  if (reload.code !== 0) return [`${OPENRIG_UNIT} written but systemd did not reload it (${reload.stderr.trim() || `exit ${reload.code}`})`];
  const enable = await run('systemctl', ['--user', 'enable', OPENRIG_UNIT]);
  if (enable.code !== 0) return [`${OPENRIG_UNIT} written but not enabled (${enable.stderr.trim() || `exit ${enable.code}`})`];
  return [`${OPENRIG_UNIT} ${changed ? 'installed' : 'unchanged'} and enabled: OpenRig starts with WSL, outside Ledge (a running daemon is left as it is)`];
}

/**
 * What Ledge Desktop's own token read prints about itself, run through `wsl.exe` with no distro and no user exactly as
 * the app does (`crates/ledge-native/src/daemon_token.rs`): the user, the distro and the Ledge folder it lands in.
 */
export const DESKTOP_VIEW_ARGS = ['--exec', 'sh', '-c', 'id -un; printf "%s\\n" "$WSL_DISTRO_NAME" "${LEDGE_HOME:-$HOME/.ledge}"'] as const;

/** Runs `wsl.exe` from inside WSL (Windows interop); null when it cannot run, fails or hangs. */
export type WslRunner = (args: readonly string[]) => Promise<string | null>;

const WSL_EXE = ['wsl.exe', '/mnt/c/Windows/System32/wsl.exe'];

export const execWsl: WslRunner = async args => {
  for (const bin of WSL_EXE) {
    const out = await new Promise<string | null>(resolve => {
      execFile(bin, [...args], { timeout: 15_000 }, (err, stdout) => resolve(err ? null : String(stdout)));
    });
    if (out !== null) return out;
  }
  return null;
};

/**
 * Whether Ledge Desktop will find this daemon: it reads the token from WSL's default distro, as that distro's default user.
 * A distro made with `wsl --import` opens as root, and the app then looks in /root/.ledge while the daemon is someone
 * else's: it shows the local daemon offline with nothing in the daemon's log. Says which of the three differs and how to fix it.
 */
export async function checkDesktopView(opts: { wsl?: WslRunner; distro: string; user: string; dir: string }): Promise<string[]> {
  const out = await (opts.wsl ?? execWsl)(DESKTOP_VIEW_ARGS);
  const [user, distro, dir] = (out ?? '').split('\n').map(l => l.trim());
  if (!user || !distro || !dir) return ['could not check what Ledge Desktop sees (wsl.exe did not answer from WSL): if it shows the local daemon offline, see « When Ledge Desktop cannot reach a running daemon » in the README'];
  if (distro !== opts.distro) {
    return [`Ledge Desktop will not find this daemon: it reads WSL's default distro, ${distro}, and Ledge runs in ${opts.distro}. In PowerShell: wsl --set-default ${opts.distro}, then restart Ledge Desktop`];
  }
  if (user !== opts.user) {
    return [`Ledge Desktop will not find this daemon: wsl.exe opens ${distro} as ${user}, and the daemon runs as ${opts.user}. Add "[user]" then "default=${opts.user}" to /etc/wsl.conf, then in PowerShell: wsl --terminate ${distro} (it stops everything running in ${distro}, agent sessions included) and restart Ledge Desktop`];
  }
  if (dir !== opts.dir) {
    return [`Ledge Desktop will not find this daemon: it reads the token from ${dir}, and the daemon keeps it in ${opts.dir} (LEDGE_HOME). Set LEDGE_HOME where wsl.exe sees it, or leave it unset`];
  }
  return [`Ledge Desktop will find this daemon (WSL default distro ${distro}, user ${user})`];
}

export async function isDir(path: string): Promise<boolean> {
  try { return (await stat(path)).isDirectory(); } catch { return false; }
}

/** The first lines of the script `writeBin` writes: the one file it may rewrite. */
export const BIN_MARK = '#!/bin/sh\n# Written by `ledge setup`';
const shQuote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/**
 * `~/.local/bin/ledge` as a script that runs the CLI with an absolute node: the hooks call `ledge` with the agent's PATH,
 * and a session the daemon launched gets a non-interactive login shell's, where nvm (nvm.fish, or nvm.sh past
 * .bashrc's interactive guard) has put neither node nor npm's `ledge`. Written where nothing is (an npm install) or in
 * place of a link to a Ledge CLI (the README's clone install) or of this script; anything else is left alone.
 */
export async function writeBin(opts: { link: string; node: string; target: string }): Promise<string | null> {
  const st = await lstat(opts.link).catch(() => null);
  const was = st?.isSymbolicLink() ? await readlink(opts.link) : null;
  if (was !== null && !was.endsWith('/dist/cli/index.js')) return null;
  const current = st && was === null && st.isFile() ? await readFile(opts.link, 'utf8').catch(() => '') : '';
  if (st && was === null && !current.startsWith(BIN_MARK)) return null;
  const script = `${BIN_MARK}: the hooks run \`ledge\` wherever node is not on the PATH.\nexec ${shQuote(opts.node)} ${shQuote(opts.target)} "$@"\n`;
  if (current === script) return null;
  await mkdir(dirname(opts.link), { recursive: true });
  const tmp = `${opts.link}.tmp`;
  await writeFile(tmp, script, { mode: 0o755 });
  await renameRetry(tmp, opts.link);
  return `${opts.link} runs ${opts.target} with ${opts.node}${was !== null ? ` (was a link to ${was})` : ''}`;
}

/**
 * The hook commands on Windows, by absolute paths (no `ledge` on the PATH there). Claude Code runs a hook as written;
 * Codex runs it through `powershell.exe -NoProfile -Command`, where a quoted path alone is a string: the call operator
 * runs it (spike, measured). Forward slashes work in both.
 */
export function windowsHookCommands(node: string, cli: string): { claude: string; codex: string } {
  const [n, c] = [node, cli].map(p => p.replace(/\\/g, '/'));
  if (n!.includes('"') || c!.includes('"')) throw new Error('a path with a double quote cannot be quoted in a hook command');
  const ps = (p: string) => `'${p.replace(/'/g, "''")}'`;
  return { claude: `"${n}" "${c}" hook`, codex: `& ${ps(n!)} ${ps(c!)} hook codex` };
}

/** Codex on Windows asks how to sandbox itself at its first start; its default sandbox needs admin rights the PC may
 *  not give. Ledge sets the non-admin one (`[windows] sandbox = "unelevated"`, as Codex 0.166 writes it), unless a
 *  sandbox was already chosen, in whatever TOML form. A file it cannot parse, or whose `windows` it cannot extend
 *  into valid TOML, is left as it is: `note` says what to do by hand. */
export function ensureCodexWindowsSandbox(toml: string): { toml: string; changed: boolean; note?: string } {
  const byHand = { toml, changed: false, note: 'Codex sandbox not set: set it by hand ([windows] sandbox = "unelevated" in Codex\'s config.toml)' };
  let doc: Record<string, unknown>;
  try { doc = parseToml(toml); } catch { return { toml, changed: false, note: 'Codex config.toml is not valid TOML: its Windows sandbox was not set' }; }
  const windows = doc.windows;
  if (windows !== undefined && (typeof windows !== 'object' || windows === null || Array.isArray(windows))) return byHand;
  if (windows && 'sandbox' in windows) return { toml, changed: false };
  const lines = toml.split('\n');
  const header = lines.findIndex(l => /^\s*\[\s*windows\s*\]\s*(#.*)?\r?$/.test(l));
  let next: string;
  if (header >= 0) { lines.splice(header + 1, 0, 'sandbox = "unelevated"'); next = lines.join('\n'); }
  else { const base = toml && !toml.endsWith('\n') ? `${toml}\n` : toml; next = `${base}${base.trim() ? '\n' : ''}[windows]\nsandbox = "unelevated"\n`; }
  // Written only when Codex will read it as meant.
  try { if ((parseToml(next).windows as Record<string, unknown> | undefined)?.sandbox !== 'unelevated') return byHand; } catch { return byHand; }
  return { toml: next, changed: true };
}

/** Sets Codex's Windows sandbox in `<codexDir>/config.toml`; the line `ledge setup` prints. */
async function setCodexSandbox(codexDir: string): Promise<string> {
  const path = join(codexDir, 'config.toml');
  let current = '';
  try { current = await readFile(path, 'utf8'); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
  const { toml, changed, note } = ensureCodexWindowsSandbox(current);
  if (note) return note;
  if (!changed) return 'Codex sandbox already chosen, kept';
  const tmp = `${path}.ledge-${process.pid}.tmp`;
  await writeFile(tmp, toml);
  await renameRetry(tmp, path);
  return 'Codex set to its non-admin Windows sandbox';
}

/** `ledge setup` on Windows: the agents' hooks by absolute commands and Codex's sandbox. No script, no service: Ledge
 *  Desktop starts the daemon there. The hooks are not guarded: the guard is POSIX shell (`2>/dev/null || true`), and the
 *  spike measured the bare forms only, in Claude's and Codex's Windows shells. */
async function runSetupWindows(opts: { settingsPath?: string; codexDir?: string; cli?: string }): Promise<string[]> {
  const out: string[] = [];
  await ensureLedgeDir();
  out.push('~/.ledge ready');
  const cliPath = opts.cli ?? process.argv[1] ?? '';
  if (cliPath.endsWith('.ts')) return [...out, 'hooks skipped: run setup from the built CLI (pnpm --filter @paradow/ledge build, then node dist/cli/index.js setup)'];
  const cmds = windowsHookCommands(process.execPath, await realpath(cliPath));
  // The commands name node and the CLI by path: when either moved (an update, another node), Ledge's old hooks go and
  // the new ones take their place, rather than a second set beside dead ones.
  const { removeClaudeHooks } = await import('./uninstall.js');
  const replacing = (merge: (s: unknown, command: string) => { settings: object; changed: boolean }, command: string, file: string) => (current: unknown) => {
    const merged = merge(current, command);
    return merged.changed ? { settings: merge(removeClaudeHooks(current ?? {}, file).settings, command).settings, changed: true } : merged;
  };
  const settingsPath = opts.settingsPath ?? join(homedir(), '.claude', 'settings.json');
  out.push(await mergeJsonFile(settingsPath, replacing((s, c) => mergeClaudeHooks(s, c, { guard: false }), cmds.claude, 'settings.json'), 'settings.json') ? `Claude Code hooks set in ${settingsPath}` : 'Claude Code hooks already present');
  const codexDir = opts.codexDir ?? process.env.CODEX_HOME ?? join(homedir(), '.codex');
  if (!(await isDir(codexDir))) out.push(`Codex not found (${codexDir} missing), Codex hooks skipped`);
  else {
    out.push(await mergeJsonFile(join(codexDir, 'hooks.json'), replacing((s, c) => mergeCodexHooks(s, c, { guard: false }), cmds.codex, 'hooks.json'), 'hooks.json')
      ? `Codex hooks set in ${join(codexDir, 'hooks.json')}; Codex asks to review them on its next start: trust them there or from Ledge`
      : 'Codex hooks already present');
    out.push(await setCodexSandbox(codexDir));
  }
  out.push('Cursor Agent hooks skipped: Cursor Agent is not on Windows in Ledge');
  out.push('On Windows, Ledge Desktop starts the daemon: no script, no service');
  return out;
}


/**
 * `codexDir` and `cursorDir` are the agents' config folders: their hooks are wired only where the folder exists. For
 * tests: `cli` is the CLI as it was run (argv[1]), `link` the `ledge` script's place, `unitDir` and `run` the service's.
 */
export async function runSetup(opts: { settingsPath?: string; codexDir?: string; cursorDir?: string; agyDir?: string; service?: boolean; cli?: string; link?: string; unitDir?: string; run?: Runner; wsl?: WslRunner; fromUpdate?: boolean; platform?: NodeJS.Platform } = {}): Promise<string[]> {
  if ((opts.platform ?? process.platform) === 'win32') return runSetupWindows(opts);
  const out: string[] = [];
  await ensureLedgeDir();
  out.push('~/.ledge ready (tmux.conf written if missing)');
  const settingsPath = opts.settingsPath ?? join(homedir(), '.claude', 'settings.json');
  if (await mergeJsonFile(settingsPath, mergeClaudeHooks, 'settings.json')) out.push(`Claude Code hooks added in ${settingsPath}`);
  else out.push('Claude Code hooks already present');
  const codexDir = opts.codexDir ?? process.env.CODEX_HOME ?? join(homedir(), '.codex');
  if (!(await isDir(codexDir))) out.push(`Codex not found (${codexDir} missing), Codex hooks skipped`);
  else if (await mergeJsonFile(join(codexDir, 'hooks.json'), mergeCodexHooks, 'hooks.json')) {
    out.push(`Codex hooks added in ${join(codexDir, 'hooks.json')}; Codex asks to review them on its next start: trust them there or from Ledge`);
  } else out.push('Codex hooks already present');
  const cursorDir = opts.cursorDir ?? join(homedir(), '.cursor');
  if (!(await isDir(cursorDir))) out.push(`Cursor Agent not found (${cursorDir} missing), Cursor Agent hooks skipped`);
  else if (await mergeJsonFile(join(cursorDir, 'hooks.json'), mergeCursorHooks, 'hooks.json')) out.push(`Cursor Agent hooks added in ${join(cursorDir, 'hooks.json')}`);
  else out.push('Cursor Agent hooks already present');
  // Antigravity CLI keeps its settings in ~/.gemini/antigravity-cli and its hooks beside, in ~/.gemini/config.
  const agyDir = opts.agyDir ?? join(homedir(), '.gemini');
  if (!(await isDir(join(agyDir, 'antigravity-cli')))) out.push(`Antigravity CLI not found (${join(agyDir, 'antigravity-cli')} missing), Antigravity CLI hooks skipped`);
  else if (await mergeJsonFile(join(agyDir, 'config', 'hooks.json'), mergeAgyHooks, 'hooks.json')) out.push(`Antigravity CLI hooks added in ${join(agyDir, 'config', 'hooks.json')} (they apply to agy sessions started after this)`);
  else out.push('Antigravity CLI hooks already present');
  // The script and the service edit the machine outside the agents' config: tests that pass `service: false` skip them.
  if (opts.service ?? true) {
    const cli = opts.cli ?? process.argv[1] ?? '';
    if (cli.endsWith('.ts')) out.push('systemd service skipped: run setup from the built CLI (pnpm --filter @paradow/ledge build, then ledge setup)');
    else {
      // Resolved once, before writeBin: run as `~/.local/bin/ledge`, `cli` is the link that writeBin turns into a script.
      const script = await realpath(cli);
      const line = await writeBin({ link: opts.link ?? join(homedir(), '.local', 'bin', 'ledge'), node: process.execPath, target: script });
      if (line) out.push(line);
      out.push(...await installService({ script, unitDir: opts.unitDir, run: opts.run, fromUpdate: opts.fromUpdate }));
      out.push(...await installOpenrigService({ node: await realpath(process.execPath), script, unitDir: opts.unitDir, run: opts.run }));
    }
    // Only in WSL: on a server reached over SSH, Ledge Desktop does not read the token through wsl.exe. Not from an update:
    // Desktop or the phone asked for it, so it already reaches this daemon, and interop may be missing or slow in the service.
    const distro = process.env.WSL_DISTRO_NAME;
    if (distro && !opts.fromUpdate) out.push(...await checkDesktopView({ wsl: opts.wsl, distro, user: userInfo().username, dir: paths().dir }));
  }
  return out;
}
