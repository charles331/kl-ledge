import { AGY_SIGNAL_ENV } from './daemon/agySignal.js';
import { rmSync } from 'node:fs';
import { basename, join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import type { Session, Tool } from '@ledge/protocol';
import { pickName } from '@ledge/protocol';
import { paths } from './paths.js';
import { sessionKey, sessionKeyFile, writeSessionKeyFile, SESSION_KEY_FILE_VAR, SESSION_KEY_VAR } from './auth.js';
import { SEAT_VARS, type Tmux } from './tmux.js';
import { claudeTranscriptPath } from './daemon/transcript.js';

/** The harnesses Ledge drives through a tmux pane: OMP is driven over its own protocol (daemon/omp), never typed into. */
export type TmuxTool = Exclude<Tool, 'omp'>;
export const AGENT_BIN: Record<Tool, string> = { claude: 'claude', codex: 'codex', cursor: 'cursor-agent', omp: 'omp', agy: 'agy' };

/**
 * Removes the private settings file Ledge 0.73 and before wrote for an agy session (a copy of a user's `--settings`
 * file with `agentMode` added), once that session is gone. Ledge now passes agy's arguments untouched and writes none.
 */
export function dropAgySettings(session: string): void {
  if (!/^[\w-]+$/.test(session)) return;
  try { rmSync(join(paths().dir, 'agy-settings', `${session}.json`), { force: true }); } catch { /* already gone */ }
}

/**
 * Marks the agy a session's pane runs, set on its own command (`env`), not in the tmux session's environment as
 * `LEDGE_SESSION` is: an agy started in another window of that tmux session (`tmux new-window`, prefix-c) inherits
 * `LEDGE_SESSION` but never this, so its hooks are not the session's (checked live on agy 1.5.20).
 */
export const AGY_PANE_VAR = 'LEDGE_AGY_PANE';

/**
 * The arguments that set an agy session's mode (`--mode`, `--settings`, either `--flag value` or `--flag=value`), kept on
 * the session so a resume starts it in that mode again: agy's `--conversation` does not restore it.
 */
export function agyModeArgs(args: readonly string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if ((a === '--mode' || a === '--settings') && i + 1 < args.length) out.push(a, args[++i]!);
    else if (a.startsWith('--mode=') || a.startsWith('--settings=')) out.push(a);
  }
  return out;
}
/**
 * The mode arguments an agy session resumes with: the ones it was launched with (an explicit plan or accept-edits stays),
 * else none, agy's own default (Auto). A session launched before Ledge kept them, or not by Ledge, resumes in Auto too:
 * the owner wants an agy session never put back in the asking mode, which asked for nearly every action.
 */
export function agyResumeModeArgs(s: Pick<Session, 'agyModeArgs'>): string[] {
  return [...(s.agyModeArgs ?? [])];
}

/**
 * How a Codex hook learns its Ledge session. Codex runs hooks either inside the `codex` process (they get its
 * environment: `LEDGE_CODEX_SESSION`) or in a shared app-server daemon, which keeps the environment of whichever `codex`
 * started it and so names the wrong session; there a per-thread config override sets `LEDGE_CODEX_HOOK_SESSION` for
 * this session's hooks only. The hook trusts the environment variable only outside the daemon (see `codexLedgeId`).
 */
export const CODEX_ENV_VAR = 'LEDGE_CODEX_SESSION';
export const CODEX_HOOK_VAR = 'LEDGE_CODEX_HOOK_SESSION';

/** Extra agent arguments naming the session for its hooks (see `CODEX_HOOK_VAR`), and where its key is: a shared Codex daemon's
 *  environment holds another session's. The file's path, never the key: Codex's command line is open to `ps`. */
export function agentIdArgs(tool: Tool, id: string): string[] {
  if (tool !== 'codex') return [];
  return ['-c', `shell_environment_policy.set.${CODEX_HOOK_VAR}="${id}"`, ...(sessionKey(id) ? ['-c', `shell_environment_policy.set.${SESSION_KEY_FILE_VAR}=${JSON.stringify(sessionKeyFile(id))}`] : [])];
}

/** Claude Code arguments that pick the conversation themselves: Ledge then names none. */
const CLAUDE_OWN_SESSION = /^(--resume|-r|--continue|-c|--session-id|--fork-session)(=|$)/;
/** Claude Code started fresh gets its session id from Ledge, so its transcript is known even without hooks. */
export function claudeSessionId(tool: Tool, args: string[]): string | undefined {
  return tool === 'claude' && !args.some(a => CLAUDE_OWN_SESSION.test(a)) ? randomUUID() : undefined;
}

/** Where the wrapped agent leaves its exit code (see `spawnSession`'s `recordExit`). */
export function exitFile(id: string): string { return join(paths().dir, `exit-${id}`); }

/**
 * What a running Claude Code session leaves in the environment of the commands it runs. An agent launched from one
 * (`ledge claude` typed by an agent, or a daemon or tmux server started from one) would take itself for that session's
 * child: CLAUDE_CODE_CHILD_SESSION turns its transcript off, and Ledge reads the transcript. The user's own settings
 * (CLAUDE_CONFIG_DIR, CLAUDE_CODE_ENABLE_TELEMETRY...) are not in this list and pass.
 */
export const PARENT_AGENT_VARS = [
  'CLAUDECODE', 'CLAUDE_CODE_CHILD_SESSION', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_CODE_SESSION_ATTENDED', 'CLAUDE_CODE_ENTRYPOINT',
  'CLAUDE_CODE_EXECPATH', 'CLAUDE_CODE_MESSAGING_SOCKET', 'CLAUDE_CODE_MESSAGING_TOKEN', 'CLAUDE_PID', 'CLAUDE_EFFORT'
] as const;
const PARENT_AGENT = new Set<string>(PARENT_AGENT_VARS);

/**
 * The agent's environment: the launching shell's (AWS_PROFILE, venv, ANTHROPIC_*, CLAUDE_CONFIG_DIR...)
 * so `ledge claude` behaves like plain `claude`, minus the launcher's own tmux variables and a launching agent's
 * (`PARENT_AGENT_VARS`), plus `extra`. Without this the pane only gets the tmux server's global environment, frozen when it started.
 */
export function agentEnv(base: NodeJS.ProcessEnv, extra: Record<string, string>): Record<string, string> {
  const env: Record<string, string> = {};
  // Launched from inside a Ledge session (an agent's own command): the agent is not the seat that session may be.
  const fromSession = base.LEDGE_SESSION !== undefined;
  for (const [k, v] of Object.entries(base)) {
    if (v !== undefined && k !== 'TMUX' && !k.startsWith('TMUX_') && !CODEX_THREAD.has(k) && !PARENT_AGENT.has(k) && !(fromSession && SEAT.has(k))) env[k] = v;
  }
  return { ...env, ...extra };
}

const SEAT = new Set<string>(SEAT_VARS);
export { SEAT_VARS };
/**
 * What a Codex thread's override gives the commands it runs (agentIdArgs): that session's id and key file. In another
 * agent's environment (launched from a Codex shell, or from a tmux server such a shell started) they would make it
 * present itself as the Codex session, whose key file `presentedKey` prefers to its own key.
 */
export const CODEX_THREAD_VARS = [CODEX_HOOK_VAR, SESSION_KEY_FILE_VAR] as const;
const CODEX_THREAD = new Set<string>(CODEX_THREAD_VARS);
/** What the pane must not have from the server's global environment: a launching agent's variables, a Codex thread's
 *  identity, and a seat's identity the launch does not give. */
export const unsetFor = (env: Record<string, string>): string[] => [...PARENT_AGENT_VARS, ...CODEX_THREAD_VARS.filter(v => env[v] === undefined), ...SEAT_VARS.filter(v => env[v] === undefined)];

export interface SpawnOptions {
  tool: TmuxTool;
  /** The agent's own arguments. */
  args: string[];
  /** Replaces the agent binary entirely (tests run a fake agent); `args` are always agent args. */
  command?: string[];
  /** Wrap the agent so its exit code lands in `exitFile(id)` (the launcher reads it after `tmux attach` returns). */
  recordExit?: boolean;
  name?: string; cwd: string; tmux: Tmux;
  /** Reuses this Ledge id (a resumed session keeps its own) instead of drawing a free one. */
  id?: string;
  /** Names and ids already in use, so the new session gets free ones. */
  taken: { names: Iterable<string>; ids: Iterable<string> };
  now?: () => string; env?: NodeJS.ProcessEnv;
}

/**
 * Creates the tmux session that runs the agent (with `LEDGE_SESSION`, `LEDGE_NAME` in its environment) and returns
 * the session record in state `starting`. Shared by the terminal launcher (`ledge claude`) and the daemon's
 * `session.launch`; neither registration nor attachment happens here.
 */
export async function spawnSession(opts: SpawnOptions): Promise<Session> {
  const now = opts.now ?? (() => new Date().toISOString());
  const takenIds = new Set(opts.taken.ids);
  let id = opts.id; if (id === undefined) do id = randomBytes(2).toString('hex'); while (takenIds.has(id));
  const name = pickName(opts.taken.names, opts.name);
  const project = basename(opts.cwd) || opts.cwd;
  const tmuxSession = `ledge-${id}`;
  const agentSessionId = opts.command ? undefined : claudeSessionId(opts.tool, opts.args);
  const marker = opts.tool === 'agy' ? ['env', `${AGY_PANE_VAR}=${id}`, AGY_SIGNAL_ENV] : [];
  const agent = opts.command ?? [...marker, AGENT_BIN[opts.tool], ...agentIdArgs(opts.tool, id), ...(agentSessionId ? ['--session-id', agentSessionId] : []), ...opts.args];
  const env = opts.env ?? process.env;
  const transcriptPath = agentSessionId ? claudeTranscriptPath(opts.cwd, agentSessionId, env) : undefined;
  // With recordExit, sh runs the agent with its argv untouched ("$@") and writes its exit code to
  // the file passed as $0, so the session can die naturally and the code is still readable.
  // ConPTY panes report the exit code themselves, and Windows has no sh: the wrapper is for tmux only.
  const command = opts.recordExit && process.platform !== 'win32' ? ['sh', '-c', '"$@"; echo $? > "$0"', exitFile(id), ...agent] : agent;
  const key = sessionKey(id);
  if (key && opts.tool === 'codex' && !opts.command) await writeSessionKeyFile(id, key);
  const paneEnv = agentEnv(env, { LEDGE_SESSION: id, LEDGE_TOOL: opts.tool, ...(key ? { [SESSION_KEY_VAR]: key } : {}), LEDGE_NAME: name, ...(opts.tool === 'codex' ? { [CODEX_ENV_VAR]: id } : {}) });
  await opts.tmux.newSession({ name: tmuxSession, cwd: opts.cwd, env: paneEnv, unset: unsetFor(paneEnv), command });
  const at = now();
  return { id, name, tool: opts.tool, cwd: opts.cwd, project, title: `${name} · ${project}`, tmuxSession, state: 'starting', helpers: [], startedAt: at, lastActivityAt: at, source: 'launcher', ...(agentSessionId ? { agentSessionId } : {}), ...(transcriptPath ? { transcriptPath } : {}), ...(opts.tool === 'agy' && !opts.command ? { agyModeArgs: agyModeArgs(opts.args) } : {}) };
}
