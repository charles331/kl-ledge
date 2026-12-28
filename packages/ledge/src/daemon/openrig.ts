import { execFile } from 'node:child_process';
import { get as httpGet, request as httpRequest } from 'node:http';
import { existsSync, readdirSync } from 'node:fs';
import { cp, copyFile, lstat, mkdir, mkdtemp, open as openFile, readdir, readFile, rm, stat as statFile, writeFile } from 'node:fs/promises';
import { parse as parseYaml } from 'yaml';
import { composeSpec, fragmentOf, linksFor, memberOf, readSpec, specSeats } from './rigSpec.js';
import { homedir, tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { basename, delimiter, dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { RigChoiceSchema, type RigChoice, COORDINATOR_ID, COORDINATOR_RIG, COORDINATOR_SEAT, coordinatorSwitchCommands, KERNEL_OPERATOR, KERNEL_RIG, QitemIdSchema, RECEIVER_KEY, isReservedRig, RigNameSchema, RIG_ROW_REFRESH_MS, ROLE_FILE_MAX, type RigRow, type RoleDetail, type RoleSummary, rigCommands as planAction, showRigCommand as showCommand, type OpenRigAction, type OpenRigState, type Rig, type RigGraph, type RigGraphSeat, type RigSnapshot, type RigSeatPermission, RIG_SNAPSHOTS_MAX, type RigLink, type RigLaunch, type RigSeat, type RigSpec, type SpecEntry, operatorOf, roleOf, seatPlan, seatsByRole, composes, launchCommands, RIG_CLOSED_STATES, RIG_QUEUE_CLOSED_MAX, RIG_ROUTING_MAX, type RigRoutingEntry, showRigCommandWithoutPaths } from '@ledge/protocol';
import { log } from '../log.js';
import { cleanRigEnv, createDaemonControl, openrigFiles, type DaemonControl } from './openrigService.js';
import { installCoordinator, ROLE_PATH } from './openrigCoordinator.js';
import { buildDetail, declaredPlugins, parseSpec, readLibrary, readPlugin, resolveImports, rigMembers, seatCounts, summarize, writeCoordinatorRole, writtenMember, type KnownSeat, type LibraryEntry, type PluginInfo, type RoleIo } from './openrigRoles.js';

/**
 * OpenRig on this machine (docs/mockups/ledge-openrig.html): its state read from `rig status --json` and `rig ps --json`,
 * and the `rig` commands an action runs. Every command is `rig` with an argument list, never a shell; a rig's name was
 * checked by the protocol (no leading `-`). One action at a time: a second one is refused `busy`.
 */

/** Runs `rig args` without a shell; `code` null when `rig` could not start (not installed); `timedOut` when Ledge stopped waiting for it.
 *  Never throws. */
export type RigRun = (args: string[], timeoutMs: number) => Promise<{ code: number | null; stdout: string; stderr: string; timedOut?: true }>;

const STATUS_MS = 15_000;
/** How long one command of an action may take: starting a rig waits for its agents. */
const ACTION_MS: Record<string, number> = { start: 120_000, up: 300_000, restore: 300_000, snapshot: 120_000, down: 120_000, stop: 60_000, seat: 240_000 };
/** How long a check (`rig up --plan`) may take, and how much sooner than Ledge the CLI gives up, so that its own words are heard. */
const PLAN_MS = 60_000;
const CLI_MARGIN_MS = { launch: 10_000, plan: 5_000 };
/** How long a name whose launch ended in `launch_slow` is held: OpenRig may still be bringing its team up, which reads as stopped until a seat runs. */
export const SLOW_LAUNCH_MS = 10 * 60_000;
/** How long before the end of that hold Ledge looks for the team itself. */
const SLOW_LOOK_MS = STATUS_MS * 2;
/** How long the word to the seat that received a removed seat's tasks may take. */
const TELL_MS = 30_000;
/** A state read this recently is answered again, so several fronts polling do not each run `rig`. */
export const STATE_TTL_MS = 2_000;
/** How long the `rig --version` read stands before it is asked again. */
export const VERSION_TTL_MS = 5 * 60_000;

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? v as Json : {});
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const int = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);
const parse = (text: string): unknown => { try { return JSON.parse(text); } catch { return undefined; } };

/** Where a spec of `rig specs ls` comes from, as the fronts read it: `builtin` shipped with OpenRig (`builtin`, `builtin_*`), every
 *  other kind the person's own (`user`; OpenRig 0.7.7 says `user_file`). The fronts know these two only, and a new kind is more
 *  likely the person's file than a shipped spec. */
export function specSource(raw: unknown): 'user' | 'builtin' {
  const s = str(raw);
  return s === 'builtin' || s?.startsWith('builtin_') ? 'builtin' : 'user';
}

/** Whether a seat's saved model and the one its agent was seen on are surely two, by OpenRig's own comparison: Claude's `[1m]` is a context
 *  window, its date a snapshot, `anthropic.` a provider's prefix. What an alias (`opus`) stands for is Claude Code's to say: not told apart. */
function otherModel(runtime: string, saved: string, seen: string): boolean {
  if (runtime !== 'claude-code') return saved.trim().toLowerCase() !== seen.trim().toLowerCase();
  const bare = (m: string) => m.trim().toLowerCase().replace(/\[1m\]$/, '').replace(/^(?:(?:global|us|eu|apac|jp|au|us-gov)\.)?anthropic\./, '');
  const a = bare(saved), b = bare(seen), day = /-\d{8}$/;
  if (!a.startsWith('claude-') || a === b) return false;
  return day.test(a) === day.test(b) || a.replace(day, '') !== b.replace(day, '');
}

/** One seat of `rig ps --nodes --json`. */
export function toSeat(raw: unknown): RigSeat | null {
  const n = obj(raw);
  const logicalId = str(n.logicalId), session = str(n.canonicalSessionName);
  if (!logicalId || !session) return null;
  // `[model, source, time]` of the agent's last answer since it started; anything else says that it is not known.
  const runtime = str(n.runtime) ?? 'unknown', model = str(n.model), seen = Array.isArray(n.modelObservation) ? str(n.modelObservation[0]) : null;
  return {
    logicalId, session, runtime, model, ...(model && seen && otherModel(runtime, model, seen) ? { runningModel: seen } : {}),
    sessionStatus: str(n.sessionStatus) ?? 'unknown', lifecycleState: str(n.lifecycleState) ?? 'unknown',
    activity: str(obj(n.agentActivity).state) ?? 'unknown', stopped: n.intentionallyStopped === true,
    work: int(n.assignedWorkCount), ...(typeof n.needsAttention === 'boolean' ? { attention: n.needsAttention } : {})
  };
}

/**
 * The machine's OpenRig from what `rig` printed: `status` (`rig status --json`), `rigs` (`rig ps --json`, a bare array)
 * and `nodes` (`rig ps --nodes -A --json`), the last two only while the daemon runs. Unknown fields are ignored, missing
 * ones read as nothing: OpenRig's JSON grows between versions.
 */
export function readState(input: { status: unknown; rigs?: unknown; nodes?: unknown; version?: string; startedAt?: string; receiver?: string; at: string }): OpenRigState {
  const status = obj(input.status), daemon = obj(status.daemon);
  const raw = str(daemon.state);
  const state = raw === 'running' || raw === 'stopped' || raw === 'stale' ? raw : 'unknown';
  const running = state === 'running' && daemon.reachable !== false;
  const seats = new Map<string, RigSeat[]>();
  for (const n of Array.isArray(input.nodes) ? input.nodes : []) {
    const seat = toSeat(n), rigId = str(obj(n).rigId);
    if (seat && rigId) seats.set(rigId, [...(seats.get(rigId) ?? []), seat]);
  }
  const rigs: Rig[] = [];
  for (const r of running && Array.isArray(input.rigs) ? input.rigs : []) {
    const o = obj(r), id = str(o.rigId), name = str(o.name) ?? str(o.rigName);
    if (!id || !name || o.isArchived === true) continue;
    rigs.push({
      id, name, status: str(o.status) ?? 'unknown', lifecycleState: str(o.lifecycleState) ?? 'unknown',
      seats: int(o.nodeCount), running: int(o.runningCount), attention: int(o.attentionCount),
      uptime: str(o.uptime), snapshot: str(o.latestSnapshot), nodes: seats.get(id) ?? []
    });
  }
  const kernelRig = rigs.find(r => r.name === KERNEL_RIG);
  const told = str(obj(status.kernel).state);
  const kernel: OpenRigState['kernel']['state'] = !running ? 'stopped'
    : kernelRig?.status === 'running' ? 'ready'
    : told === 'skipped' ? 'skipped'
    : kernelRig && kernelRig.running > 0 ? 'starting'
    : kernelRig ? 'stopped' : 'absent';
  // The coordinator: `ready` while its rig runs its seat, `stopped` while the rig is there but down, `absent` with no such rig.
  const coordRig = rigs.find(r => r.name === COORDINATOR_RIG), coordSeat = coordRig?.nodes.find(n => n.logicalId === COORDINATOR_ID);
  const coordinator: NonNullable<OpenRigState['coordinator']> = !coordRig ? { state: 'absent' }
    : { state: coordRig.status === 'running' && coordSeat ? 'ready' : coordRig.running > 0 ? 'starting' : 'stopped',
      ...(coordSeat && (coordSeat.runtime === 'claude-code' || coordSeat.runtime === 'codex') ? { runtime: coordSeat.runtime } : {}),
      ...(coordSeat ? { model: coordSeat.model } : {}) };
  const pid = typeof daemon.pid === 'number' ? daemon.pid : undefined, port = typeof daemon.port === 'number' ? daemon.port : undefined;
  const message = str(daemon.message);
  return {
    installed: true, ...(input.version ? { version: input.version } : {}),
    daemon: { state, ...(running && pid !== undefined ? { pid } : {}), ...(running && port !== undefined ? { port } : {}), ...(running && input.startedAt ? { startedAt: input.startedAt } : {}), ...(!running && message ? { message } : {}) },
    kernel: { state: kernel }, ...(input.receiver ? { receiver: input.receiver } : {}), ...(running ? { coordinator } : {}), rigs: rigs.sort((a, b) => (a.name === KERNEL_RIG ? 1 : b.name === KERNEL_RIG ? -1 : a.name.localeCompare(b.name))), at: input.at
  };
}

export { planAction, showCommand };

/** The line that says why a command failed: what its JSON gives as error, the last line it printed, or its exit code. */
export function failure(r: { code: number | null; stdout: string; stderr: string }): string {
  const json = obj(parse(r.stdout.trim()));
  // `rig add` tells why a seat did not start on the seat itself.
  const said = str(json.error) ?? str(obj(json.error).message) ?? str(json.message) ?? str(obj(obj(json.result).node).error);
  if (said) return said.slice(0, 300);
  // `rig up` tells its reasons in a list, beside its stages.
  const errors = (Array.isArray(json.errors) ? json.errors : []).map(e => str(e) ?? str(obj(e).message)).filter((e): e is string => !!e);
  if (errors.length) return errors.join(' · ').slice(0, 300);
  const lines = `${r.stderr}\n${r.stdout}`.split('\n').map(l => l.trim()).filter(Boolean);
  return (lines.at(-1) ?? `exit ${r.code}`).slice(0, 300);
}

/** What a launch changes from its spec, by comparing with it: a form may name a value the spec already gives. */
function choicesOf(l: RigLaunch, spec: RigSpec): RigChoice[] {
  const members = spec.pods.flatMap(p => p.members.map(m => ({ ...m, role: `${p.id}.${m.id}` })));
  const model = members.some(m => (l.runtimes?.[m.role] ?? m.runtime) !== m.runtime || (l.models?.[m.role] ?? m.model) !== m.model);
  // A member's own policy wins over the rig's, in the spec as in the composed file.
  const access = members.some(m => {
    const own = l.policies?.[m.role], rig = l.policy ? `builtin:${l.policy}` : spec.policy;
    return (own ? `builtin:${own}` : m.policy ?? rig) !== (m.policy ?? spec.policy);
  });
  const seats = members.some(m => (l.seats?.[m.role] ?? 1) !== 1);
  return [...(model ? ['model' as const] : []), ...(access ? ['access' as const] : []), ...(seats ? ['seats' as const] : [])];
}

/** The rig a `rig up --json` made, from what it printed: also when it only half succeeded, where its import stage names it. */
function rigMade(stdout: string): string | undefined {
  const j = obj(parse(stdout)), stage = (Array.isArray(j.stages) ? j.stages : []).map(obj).find(x => x.stage === 'import_rig');
  return str(j.rigId) ?? str(obj(stage?.detail).rigId) ?? undefined;
}

/** Whether a `rig up` that did not end well may still be going on: Ledge stopped waiting, or the CLI did and says the daemon may go on. */
const stillGoing = (r: { stdout: string; stderr: string; timedOut?: true }): boolean => r.timedOut === true || /may still be in progress/i.test(`${r.stderr}\n${r.stdout}`);

/** `args` of a `rig up … --json` told how long to wait (120 s otherwise, less than a team may take to start). */
const waiting = (args: string[], ms: number): string[] => [...args.slice(0, -1), '--timeout', String(Math.floor(ms / 1000)), args.at(-1)!];

/** `v26.7.0` before `v22.1.0`: the newest Node first. */
const byVersionDesc = (a: string, b: string): number => {
  const v = (s: string) => (s.match(/\d+/g) ?? []).map(Number);
  const x = v(a), y = v(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (y[i] ?? 0) - (x[i] ?? 0);
  return 0;
};

/**
 * Where `rig` is: on the PATH, else where a Node version manager put it. npm installs OpenRig with the Node that runs it,
 * and nvm (bash or fish) puts that Node on the PATH of interactive shells only: neither the daemon nor a login shell has it.
 * `rig` starts with `#!/usr/bin/env node`, so it runs with its folder first on the PATH, which holds the right Node.
 * None on native Windows: Ledge drives OpenRig through tmux, systemd and /proc, so OpenRig reads as not installed there, even beside
 * the `rig` script npm would leave on the PATH, which Windows cannot start.
 */
export function findRig(env: NodeJS.ProcessEnv, exists: (p: string) => boolean = existsSync, list: (dir: string) => string[] = dir => { try { return readdirSync(dir); } catch { return []; } }, platform: NodeJS.Platform = process.platform): string | null {
  if (platform === 'win32') return null;
  for (const dir of (env.PATH ?? '').split(delimiter)) if (dir && exists(join(dir, 'rig'))) return dir;
  const home = env.HOME ?? homedir();
  const managed = (root: string, sub: string) => list(root).filter(v => /^v?\d/.test(v)).sort(byVersionDesc).map(v => join(root, v, sub));
  const candidates = [
    ...managed(join(home, '.local', 'share', 'nvm'), 'bin'), ...managed(join(env.NVM_DIR ?? join(home, '.nvm'), 'versions', 'node'), 'bin'),
    join(home, '.volta', 'bin'), join(home, '.npm-global', 'bin'), join(home, '.local', 'share', 'pnpm')
  ];
  return candidates.find(dir => exists(join(dir, 'rig'))) ?? null;
}

/**
 * The environment `rig` runs with: the base one, its folder first on the PATH. No NO_COLOR / CLICOLOR / FORCE_COLOR:
 * `rig daemon start`, `rig up`, `rig start`… can start OpenRig's daemon, which hands its environment to its tmux server
 * and to every seat, and the seats' agents would then draw without colour. Its output is uncoloured by `stripAnsi`.
 */
export function rigEnv(base: NodeJS.ProcessEnv, dir: string): NodeJS.ProcessEnv {
  // Neither TMUX (OpenRig would drive Ledge's tmux server) nor a proxy (its API on 127.0.0.1 answers 503 through it): #161.
  return cleanRigEnv(base, dir);
}

/** Text without its terminal escape sequences (colours, styles, OSC titles and links). */
// eslint-disable-next-line no-control-regex
export const stripAnsi = (s: string): string => s.replace(/\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b\[[0-?]*[ -/]*[@-~]|\u001b[@-Z\\-_]/g, '');

export const execRun = (env: () => Promise<NodeJS.ProcessEnv>, platform?: NodeJS.Platform): RigRun => async (args, timeoutMs) => {
  const notFound = { code: null, stdout: '', stderr: 'rig: command not found' };
  // No `rig` on native Windows (findRig): said before the environment is read, since reading it there runs reg.exe, which an
  // antivirus may block and report at each of the daemon's polls (Kaspersky, 2026-12-24).
  if ((platform ?? process.platform) === 'win32') return notFound;
  const base = await env(), dir = findRig(base, undefined, undefined, platform);
  if (!dir) return notFound;
  return new Promise(res => {
    execFile(join(dir, 'rig'), args, { env: rigEnv(base, dir), timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      const code = !err ? 0 : (err as NodeJS.ErrnoException).code === 'ENOENT' ? null : typeof err.code === 'number' ? err.code : 1;
      // Killed at its limit: an output too big kills it too, with a code of its own.
      const timedOut = err?.killed === true && typeof err.code !== 'string';
      res({ code, stdout: stripAnsi(String(stdout)), stderr: stripAnsi(String(stderr)) || (err && code !== 0 ? err.message : ''), ...(timedOut ? { timedOut } : {}) });
    });
  });
};

export interface OpenRigDeps {
  run?: RigRun; env?: () => Promise<NodeJS.ProcessEnv>; now?: () => number;
  /** The daemon's platform, for tests: no `rig` on `win32` (`findRig`). */ platform?: NodeJS.Platform;
  /** Where Ledge writes the specs it composes (`~/.ledge/rigs`), one folder per rig. */ rigsDir?: string;
  /** The person's home, for a `~` in a launch's folder. */ home?: string;
  /** Files, for tests. */ fs?: { read(p: string): Promise<string>; exists(p: string): boolean; copyDir(from: string, to: string): Promise<void>; write(p: string, text: string): Promise<void>; /** A file or a folder with all it holds; one that is not there is fine. */ remove?(p: string): Promise<void> };
  /** Files the roles are read from, for tests. */ roleIo?: RoleIo & { head(p: string, max: number): Promise<string | null> };
  /** A GET on the OpenRig daemon's HTTP API (its node detail has no CLI); undefined when it does not answer. */ http?: (path: string) => Promise<unknown>;
  /** OpenRig's home (`$OPENRIG_HOME`, `~/.openrig`). */ openrigHome?: string;
  /** The parsed `daemon.json` of OpenRig's home (`{ pid, port, host, db, startedAt }`, not contractual), for tests; may throw or give anything. */ daemonRecord?: () => Promise<unknown>;
  /** Where a role duplicate and the spec of a check are built (the system's temp folder), for tests. */ tmpDir?: string;
  /** Waits between two reads of the coordinator's check row, for tests. */ sleep?: (ms: number) => Promise<void>;
  /** How OpenRig's daemon is started and stopped, outside Ledge's unit (#161). Default: its systemd unit, a scope or setsid;
   *  with an injected `run` and no `daemon`, `rig daemon start|stop` through `run` (tests never start a real supervisor). */
  daemon?: DaemonControl;
  /** The spec of an id of the current list, for a launch by id (`OpenRigSpecs.resolve`); without it no id is known. */
  resolveSpec?: (id: string) => Promise<SpecEntry | null>;
  /** The unit's environment file (`OPENRIG_DAEMON_FLAGS`): `~/.ledge/openrig/daemon.env`. */ flagsFile?: string;
}
export interface LaunchResult { ok: boolean; plan: boolean; commands: string[]; yaml?: string; seats?: number; output?: string; error?: string; check?: { status: string; errors: string[]; warnings: string[] } }

/** What `rig up --plan --json` concluded, from its JSON: status, errors, warnings (each as text, 30 at most). */
export function readCheck(output: string): { status: string; errors: string[]; warnings: string[] } | undefined {
  const j = obj(parse(output));
  const status = str(j.status);
  if (!status) return undefined;
  const texts = (v: unknown) => (Array.isArray(v) ? v : []).map(x => (typeof x === 'string' ? x : str(obj(x).message) ?? JSON.stringify(x))).slice(0, 30);
  return { status, errors: texts(j.errors), warnings: texts(j.warnings) };
}
/** The JSON of `rig up --plan` as the fronts can read it whole: what `readCheck` takes is left out of one too long to pass on, its steps
 *  keep their name and their end. Undefined when it is no plan. */
function shortPlan(stdout: string): string | undefined {
  const j = obj(parse(stdout.trim())), status = str(j.status);
  if (!status) return undefined;
  const stages = (Array.isArray(j.stages) ? j.stages : []).map(obj).map(s => ({ stage: str(s.stage) ?? '', status: str(s.status) ?? '' }));
  return JSON.stringify({ status, stages });
}
/** What is passed on of a command's output, at most: its end says how it ended. */
const OUTPUT_MAX = 4000;
export interface ActResult { ok: boolean; commands: string[]; output?: string; error?: string; completed?: number;
  /** On a coordinator switch: the check that followed it (`OpenRigDone.check`). */ check?: { ok: boolean; failed?: CheckStep; step?: number } }
type CheckStep = 'coordinator' | 'receiver' | 'kernel' | 'round_trip';

/** How long the coordinator has to take the switch's test row, and how often the row is read meanwhile. */
export const COORDINATOR_CHECK_MS = 60_000;
const COORDINATOR_POLL_MS = 2_000;
/** The check row's body: OpenRig's `queue create` refuses a row without one. */
const CHECK_BODY = 'Ledge vérifie que le coordinateur reçoit les demandes. Réponds en passant cette ligne à done.';
/** How long a read of OpenRig's config (the receiver) is reused. */
export const CONFIG_TTL_MS = 30_000;
/** A model id as it may go into the coordinator's YAML. */
const MODEL_RE = /^[A-Za-z0-9._:\/-]+$/;
/** A queue row id as it may go into argv: never a flag, never a space. */
/** The queue states a row is still open in: those a switch hands over. */
const OPEN_ROW_STATES = ['pending', 'in-progress', 'blocked'];
const safeRowId = (id: string): boolean => id.length > 0 && !id.startsWith('-') && !/\s/.test(id);
/** Starts or stops OpenRig's daemon as `act` does, for who holds the lock (`OpenRig.exclusive`). */
export type HeldAct = (action: Extract<OpenRigAction, { kind: 'daemon.start' | 'daemon.stop' }>) => Promise<ActResult>;
export interface OpenRig {
  /** This machine's OpenRig, read again unless a read is under `STATE_TTL_MS` old (`fresh` forces it). */
  state(fresh?: boolean): Promise<OpenRigState>;
  /** The state last read, without reading: what the chat's rows are checked against. Optional only for older tests' doubles. */
  peek?(): OpenRigState | undefined;
  /** `noPaths`: the result's `commands` without the PC's paths (`showRigCommandWithoutPaths`), for a phone. */
  act(action: OpenRigAction, opts?: { noPaths?: boolean }): Promise<ActResult>;
  /** #164: runs `work` under the lock every action takes: they answer `busy` meanwhile. Null, and nothing run, when one is under way.
   *  Optional only for older tests' doubles. */
  exclusive?<T>(work: (act: HeldAct) => Promise<T>): Promise<T | null>;
  /** The machine's rig specs (the kernel's left out). */
  specs(): Promise<{ specs: RigSpec[]; error?: string }>;
  /** Checks (`plan`) or launches a rig from a spec, composed when the counts, harnesses or models change. With `specId`, from that very file.
   *  A check writes nothing in Ledge's own folder; a launch is refused while a team has its name, running or stopped. */
  launch(l: RigLaunch): Promise<LaunchResult>;
  /** Brings a running rig's roles to `seats` (role -> count): copies of each role's first seat added, the last copies removed,
   *  the spec's links ensured where this OpenRig can, then a snapshot so a restart keeps the new size. `noRemove`: refused
   *  (`remove_unconfirmed`) before anything runs when the plan removes a seat; `remove`, `add`: refused (`changed`) likewise when it does not remove or add exactly those; `noPaths`: `commands` without the PC's paths.
   *  The open tasks of a removed seat go to `fallback`, else to a live seat (`fallbackOf`); with none, refused (`no_fallback`) before anything runs, as by an
   *  OpenRig that cannot move them (`openrig_too_old`). `rerouted`: the tasks that moved, each receiving seat being told once. */
  reseat(rig: string, seats: Record<string, number>, delegation?: 'pairs' | 'all', opts?: ReseatOptions): Promise<ReseatResult>;
  /** The machine's roles (agent specs), read-only. */
  roles(): Promise<RolesResult>;
  /** One role by library id: from its spec and from each seat that runs it. */
  role(id: string): Promise<RoleResult>;
  /** Copies a role into the person's own library under `name` (never writes a builtin): the folder is built in a temp dir, `name:` renamed, relative
   *  `local:` imports made absolute `path:` ones, then `rig specs add`. Takes the lock of `act` (`busy`). `error`: `unknown_role`, `source_missing`, `exists`, `too_large`, `invalid_name`, `busy`, `not_installed`, `daemon_stopped`, or what `rig` said. */
  duplicateRole(roleId: string, name: string): Promise<DuplicateResult>;
  /** A file of a role: only a path its detail lists (`not_allowed` otherwise), `ROLE_FILE_MAX` bytes at most. */
  roleFile(id: string, path: string): Promise<RoleFileResult>;
  /** #163: replaces the coordinator's role (`<rigsDir>/ledge/agents/coordinator/guidance/role.md`, no other path), atomically.
   *  `error`: `no_coordinator`, `too_large`, `failed`. Optional only for older tests' doubles. */
  writeRole?(text: string): Promise<{ ok: boolean; error?: string }>;
  /** A queue row's state (`rig queue show <id> --json`), for the OpenRig task cards of a thread: reused under `ROW_TTL_MS`,
   *  one read at a time per row. `error`: `not_found`, `not_installed`, `daemon_stopped`, or what `rig` said. */
  row(qitem: string): Promise<{ row?: RigRow; error?: string }>;
  /** A rig's topology (pods, seats, links), running or stopped, by rig name: from the daemon's `/graph`, else from `rig spec show`
   *  (no state, no context). Reused under `SEATS_TTL_MS`. `error`: `unknown_rig`, `not_installed`, `daemon_stopped`, or what `rig` said. */
  graph(rig: string): Promise<{ graph?: RigGraph; error?: string }>;
  /** A rig's snapshots by rig name, newest first, `RIG_SNAPSHOTS_MAX` at most, never their `data`: from the daemon's `/snapshots`, else
   *  from the text of `rig snapshot list`. Read at each ask (no cache: a snapshot just taken shows). Same `error`s as `graph`. */
  snapshots(rig: string): Promise<{ snapshots?: RigSnapshot[]; error?: string }>;
  /** A rig's permissions by rig name: its spec's `policy` when Ledge knows the spec file, and each seat's effective mode (one `rig seat status`
   *  per seat, two at a time; a seat that fails is told with its `error`). Reused 30 s, forgotten after any action. Same `error`s as `graph`. */
  permissions(rig: string): Promise<{ policy?: string; seats?: RigSeatPermission[]; error?: string }>;
  /** A rig's open requests (`pending`, `in-progress`, `blocked`) naming one of its seats as destination or source, from the daemon's
   *  `/api/queue/list` (no CLI fallback: the route is contractual), read at each ask. `truncated`: the list was full. Same `error`s as `graph`, plus `failed`. */
  queue(rig: string): Promise<{ rows: RigRow[]; truncated: boolean; error?: string }>;
  /** A rig's lately closed requests (`done`, `handed-off`, `canceled`, `failed`, `denied`) naming one of its seats, newest first,
   *  `RIG_QUEUE_CLOSED_MAX` at most, from `/api/queue/list`. Same `error`s as `queue`. Optional only for the doubles of older tests:
   *  without it (or `routing`) the phone gets no `daemon.rigs`. */
  closed?(rig: string): Promise<{ rows: RigRow[]; error?: string }>;
  /** The queue's latest routing steps on the machine, every rig (`/api/queue/recent-transitions?scope=instance`), oldest first,
   *  `RIG_ROUTING_MAX` at most. `error`: `not_installed`, `daemon_stopped`, `failed`. */
  routing?(): Promise<{ entries: RigRoutingEntry[]; error?: string }>;
}
export interface RolesResult { roles: RoleSummary[]; openrigVersion?: string; error?: string }
export interface RoleResult { role?: RoleDetail; error?: string }
export interface DuplicateResult { ok: boolean; roleId?: string; path?: string; error?: string }
export interface RoleFileResult { content?: string; size?: number; truncated?: boolean; error?: string }
/** What may go with a change of seats (`OpenRigSeatsSchema`). */
export interface ReseatOptions { noRemove?: boolean; remove?: string[]; add?: string[]; noPaths?: boolean; fallback?: string }
export interface ReseatResult { ok: boolean; commands: string[]; added: string[]; removed: string[]; rerouted?: { to: string; qitems: string[] }[]; output?: string; error?: string; links?: number; linksUnsupported?: boolean }

const realRoleIo = {
  read: (p: string) => readFile(p, 'utf8').catch(() => null),
  stat: (p: string) => statFile(p).then(st => ({ size: st.size, mtimeMs: st.mtimeMs, file: st.isFile() })).catch(() => null),
  head: async (p: string, max: number): Promise<string | null> => {
    const h = await openFile(p, 'r').catch(() => null);
    if (!h) return null;
    try { const buf = Buffer.alloc(max); const { bytesRead } = await h.read(buf, 0, max, 0); return buf.subarray(0, bytesRead).toString('utf8'); } finally { await h.close(); }
  }
};

/** A JSON GET on this machine's OpenRig daemon, through node:http: never through an `http_proxy` (Node's fetch takes one
 *  with `NODE_USE_ENV_PROXY`, and a corporate proxy cannot reach 127.0.0.1). Undefined when it does not answer JSON. */
export function localGet(port: number, path: string, timeoutMs: number): Promise<unknown> {
  return new Promise(resolve => {
    const req = httpGet({ host: '127.0.0.1', port, path, timeout: timeoutMs, agent: false }, res => {
      if (res.statusCode !== 200) { res.resume(); resolve(undefined); return; }
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => resolve(parse(Buffer.concat(chunks).toString('utf8'))));
      res.on('error', () => resolve(undefined));
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(undefined));
  });
}

/** One JSON call on this machine's OpenRig daemon through node:http, as `localGet`, with the answer's status: 0 when none came.
 *  `headers` may carry a bearer: it goes in the request only, never in a URL or a log. */
export function localRequest(port: number, method: 'GET' | 'POST' | 'DELETE', path: string, body: unknown, headers: Record<string, string>, timeoutMs: number): Promise<{ status: number; json: unknown }> {
  return new Promise(resolve => {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const req = httpRequest({
      host: '127.0.0.1', port, path, method, timeout: timeoutMs, agent: false,
      headers: { ...headers, ...(payload === undefined ? {} : { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(payload)) }) }
    }, res => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, json: parse(Buffer.concat(chunks).toString('utf8')) }));
      res.on('error', () => resolve({ status: 0, json: undefined }));
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve({ status: 0, json: undefined }));
    req.end(payload);
  });
}

/** A JSON POST on this machine's OpenRig daemon (`localRequest`). */
export function localPost(port: number, path: string, body: unknown, headers: Record<string, string> = {}, timeoutMs = 10_000): Promise<{ status: number; json: unknown }> {
  return localRequest(port, 'POST', path, body, headers, timeoutMs);
}

/** How long a read of the rigs' members, and the files a role detail listed, are reused. */
const SEATS_TTL_MS = 5_000;
const FILES_TTL_MS = 5 * 60_000;
const HTTP_MS = 3_000;
/** How long a rig's permissions are reused, and how many `rig seat status` run at once. */
const PERMISSIONS_TTL_MS = 30_000;
const PERMISSIONS_PARALLEL = 2;

const realFs = {
  read: (p: string) => readFile(p, 'utf8'),
  exists: (p: string) => existsSync(p),
  copyDir: (from: string, to: string) => cp(from, to, { recursive: true, force: true, filter: src => basename(src) !== 'rig.yaml' }),
  write: async (p: string, text: string) => { await mkdir(dirname(p), { recursive: true }); await writeFile(p, text); },
  remove: (p: string) => rm(p, { recursive: true, force: true })
};

/** A role folder bigger than this is not duplicated (a role is a few markdown files and a YAML). */
export const DUPLICATE_MAX_BYTES = 5 * 1024 * 1024;
export const DUPLICATE_MAX_FILES = 500;
class TooLarge extends Error {}

/** Copies a folder without following symlinks (they are skipped: `rig specs add` refuses a tree that has one), counting its files and bytes. */
async function copyTree(from: string, to: string, seen = { files: 0, bytes: 0 }): Promise<void> {
  await mkdir(to, { recursive: true });
  for (const e of await readdir(from, { withFileTypes: true })) {
    const src = join(from, e.name), dst = join(to, e.name);
    const st = await lstat(src);
    if (st.isSymbolicLink()) continue;
    if (st.isDirectory()) { await copyTree(src, dst, seen); continue; }
    if (!st.isFile()) continue;
    seen.files++; seen.bytes += st.size;
    if (seen.files > DUPLICATE_MAX_FILES || seen.bytes > DUPLICATE_MAX_BYTES) throw new TooLarge();
    await copyFile(src, dst);
  }
}

/** The copy's `agent.yaml`, edited line by line (comments and layout kept): the top-level `name:` is `name`, and each relative `local:` ref
 *  (OpenRig takes `local:` relative only, and the copy lives elsewhere) becomes a `path:` one, absolute from the ORIGINAL folder. */
export function rewriteDuplicate(yaml: string, name: string, originalDir: string): string {
  let renamed = false;
  return yaml.split('\n').map(line => {
    if (!renamed && /^name:/.test(line)) { renamed = true; return line.replace(/^name:\s*("[^"]*"|'[^']*'|[^\s#]*)/, `name: ${JSON.stringify(name)}`); }
    return line.replace(/(?<=^|[\s"'\[,])local:([^\s"'#,\]]+)/g, (_m, rel: string) => `path:${resolve(originalDir, rel)}`);
  }).join('\n');
}

type ConfigValue = { value?: string; unknown?: boolean };

export function createOpenRig(deps: OpenRigDeps = {}): OpenRig {
  const run = deps.run ?? execRun(deps.env ?? (async () => process.env), deps.platform);
  /** `rig` for a message to a seat: a Ledge started by hand in a seat must not speak in that seat's name. */
  const speak: RigRun = deps.run ?? execRun(async () => {
    const env = { ...(await (deps.env ?? (async () => process.env))()) };
    for (const k of Object.keys(env)) if (k.startsWith('OPENRIG_SESSION')) delete env[k];
    return env;
  }, deps.platform);
  const files: NonNullable<OpenRigDeps['fs']> = deps.fs ?? realFs;
  const home = deps.home ?? homedir();
  const rigsDir = deps.rigsDir ?? join(home, '.ledge', 'rigs');
  const now = deps.now ?? Date.now;
  const roleIo = deps.roleIo ?? realRoleIo;
  const openrigHome = deps.openrigHome ?? process.env.OPENRIG_HOME ?? join(home, '.openrig');
  const http = deps.http ?? (async (path: string) => {
    const port = (await state()).daemon.port;
    if (!port) return undefined;
    return localGet(port, path, HTTP_MS);
  });
  const daemonRecord = deps.daemonRecord ?? (async () => parse(await readFile(join(openrigHome, 'daemon.json'), 'utf8')));
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>(r => setTimeout(r, ms)));
  const daemon: DaemonControl = deps.daemon ?? (deps.run
    ? { start: flags => run(['daemon', 'start', ...flags], ACTION_MS.start!), stop: () => run(['daemon', 'stop'], ACTION_MS.stop!) }
    : createDaemonControl({
      env: deps.env ?? (async () => process.env), findRig: env => findRig(env, undefined, undefined, deps.platform), home, openrigHome, flagsFile: deps.flagsFile ?? openrigFiles().flags, restoredFile: openrigFiles().restored, updatingFile: openrigFiles().updating,
      running: async () => { const r = await run(['status', '--json'], STATUS_MS); return obj(obj(parse(r.stdout)).daemon).state === 'running'; }
    }));
  let version: string | undefined, versionAt = 0, last: { at: number; state: OpenRigState } | undefined;
  let reading: Promise<OpenRigState> | undefined, next: Promise<OpenRigState> | undefined, acting = false;
  /** OpenRig may be replaced by another version meanwhile (`exclusive`): the version is then asked at every read. */
  let held = false;
  /** Counts what makes the reads begun before it stale (`forget`). */
  let changes = 0, readingAt = 0;
  /** The state last read, kept when an action makes `last` stale (the next read replaces it). */
  let seen: OpenRigState | undefined;
  /** The process and port of the last read that found OpenRig running: what a read OpenRig was too slow to confirm still goes by. */
  let lastRunning: { pid: number; port: number } | undefined;
  /** A rig's permissions already read: any action may change them, so each one forgets all. */
  const perms = new Map<string, { at: number; read: Promise<{ policy?: string; seats?: RigSeatPermission[]; error?: string }> }>();
  /** OpenRig config values already read (`rig config get`): an action may change them, so each one forgets all. */
  const config = new Map<string, { at: number; read: Promise<ConfigValue> }>();
  /** The last value each config key was read with: a transient failure keeps it rather than flipping every front back to the kernel. */
  const known = new Map<string, ConfigValue>();
  const absent = (): OpenRigState => ({ installed: false, daemon: { state: 'unknown' }, kernel: { state: 'unknown' }, rigs: [], at: new Date(now()).toISOString() });

  /** A config value of OpenRig, reused `CONFIG_TTL_MS`. `unknown`: this OpenRig has no such key (older than the coordinator); `value`
   *  undefined: the key is unset. A read that fails otherwise (timeout, transient error) keeps the last value read. */
  function readConfig(key: string): Promise<ConfigValue> {
    const cached = config.get(key);
    if (cached && now() - cached.at < CONFIG_TTL_MS) return cached.read;
    const read = run(['config', 'get', key], STATUS_MS).then((r): ConfigValue => {
      const keep = (v: ConfigValue): ConfigValue => { known.set(key, v); return v; };
      if (r.code === 0) { const value = r.stdout.split('\n').map(l => l.trim()).find(Boolean); return keep(value ? { value } : {}); }
      if (/unknown config key/i.test(`${r.stdout}\n${r.stderr}`)) return keep({ unknown: true });
      log(`openrig: rig config get ${key} failed: ${failure(r)}`);
      return known.get(key) ?? {};
    });
    config.set(key, { at: now(), read });
    return read;
  }

  async function read(): Promise<OpenRigState> {
    const at = new Date(now()).toISOString();
    const status = await run(['status', '--json'], STATUS_MS);
    if (status.code === null) { version = undefined; return absent(); }
    // Read again now and then: an OpenRig upgraded under a running Ledge shows its new version and features.
    if (held || !version || now() - versionAt > VERSION_TTL_MS) { const v = await run(['--version'], STATUS_MS); version = v.code === 0 ? v.stdout.trim().split(/\s+/)[0] || undefined : undefined; versionAt = now(); }
    let parsed = parse(status.stdout);
    if (parsed === undefined) log(`openrig: rig status printed no JSON (${failure(status)})`);
    let daemon = obj(obj(parsed).daemon);
    // `rig status` gives its own health check 5 s: a loaded OpenRig that answers in 7 s is `unverified`, without its port, and every
    // reader would refuse it before trying. The same process as the last running read keeps that read's port; Ledge's own calls, with
    // their own limits, then say whether it answers.
    const kept = lastRunning;
    if (daemon.state === 'unverified' && kept && typeof daemon.pid === 'number' && daemon.pid === kept.pid) {
      daemon = { ...daemon, state: 'running', reachable: null, port: kept.port };
      parsed = { ...obj(parsed), daemon };
    }
    if (daemon.state !== 'running' || daemon.reachable === false) { lastRunning = undefined; return readState({ status: parsed, version, at }); }
    if (typeof daemon.pid === 'number' && typeof daemon.port === 'number') lastRunning = { pid: daemon.pid, port: daemon.port };
    const [rigs, nodes, startedAt, receiver] = await Promise.all([run(['ps', '--json'], STATUS_MS), run(['ps', '--nodes', '-A', '--json'], STATUS_MS), startedAtOf(daemon.pid), readConfig(RECEIVER_KEY)]);
    const st = readState({ status: parsed, rigs: parse(rigs.stdout), nodes: parse(nodes.stdout), version, ...(startedAt ? { startedAt } : {}), ...(receiver.value ? { receiver: receiver.value } : {}), at });
    await settle(st.rigs);
    for (const r of st.rigs) { if (r.running > 0) slow.delete(r.name); const specPath = await specPathOf(r.name, r.id); if (specPath) r.specPath = specPath; Object.assign(r, await originOf(r.name, r.id)); }
    return st;
  }

  /** When the running daemon started: its `daemon.json`'s `startedAt`, only when that record is the daemon `rig status` reports (same pid). */
  async function startedAtOf(pid: unknown): Promise<string | undefined> {
    if (typeof pid !== 'number') return undefined;
    try { const rec = obj(await daemonRecord()); return rec.pid === pid ? str(rec.startedAt) || undefined : undefined; } catch { return undefined; }
  }

  /** The names whose launch ended in `launch_slow`, until when: a team that starts reads as stopped, and must be neither resumed nor launched over. */
  const slow = new Map<string, number>();
  /** What a slow launch wrote as its team's origin, still without the team's id: bound to the team when it first shows, put back as before when it
   *  did not in time. Apart from `slow`, which a stop ends sooner. */
  const unbound = new Map<string, { until: number; bind(rigId: string): Promise<void>; putBack(): Promise<void> }>();
  /** Told of every list of teams read, before anything asks where one of them comes from. */
  async function settle(rigs: readonly { name: string; id: string }[]): Promise<void> {
    for (const [name, u] of [...unbound]) {
      const id = rigs.find(r => r.name === name)?.id, late = now() > u.until;
      if (!id && !late) continue;
      unbound.delete(name);
      await (id && !late ? u.bind(id) : u.putBack()).catch(e => log(`openrig: the origin of ${name} could not be settled: ${(e as Error).message}`));
    }
  }
  const starting = (rig: string): boolean => (slow.get(rig) ?? 0) > now();
  /** Why a team cannot be launched or resumed now, when it can be told before looking at it: an OpenRig too busy with that very launch to list its
   *  teams is no other failure. */
  const heldBack = (rig: string, error: string | undefined): string | undefined =>
    starting(rig) && error !== 'daemon_stopped' && error !== 'not_installed' ? 'launch_slow' : error;

  /** The spec file a rig Ledge launched came from, whether it is still there or not: the one its marker names, or the spec Ledge composed
   *  for it. Lookups in Ledge's own folder only, no `rig` command. A marker without `launched` is an older Ledge's, which wrote none for a
   *  composed launch: the composed spec then wins. `id`: the live rig's; what Ledge launched as another rig of that name is not this one's. */
  async function launchedFrom(rig: string, id?: string): Promise<string | undefined> {
    if (rig === KERNEL_RIG) return undefined;
    const composed = join(rigsDir, rig, 'rig.yaml'), marker = join(rigsDir, rig, 'source.json');
    const said = files.exists(marker) ? obj(parse(await files.read(marker).catch(() => 'null'))) : {}, path = str(said.path) ?? undefined, was = str(said.rigId);
    if (id && was && was !== id) return undefined;
    return path && said.launched === true ? path : files.exists(composed) ? composed : path;
  }

  /** `launchedFrom`, when the file is there. */
  async function specPathOf(rig: string, id?: string): Promise<string | undefined> {
    const path = await launchedFrom(rig, id);
    return path && files.exists(path) ? path : undefined;
  }

  /** The spec a live rig's own was composed from, when it is still there, and what the person changed from it. Only from a marker that names this very rig: without an id,
   *  nothing says the marker is not an earlier team's. */
  async function originOf(rig: string, id: string): Promise<Pick<Rig, 'origin' | 'chosen'>> {
    const marker = join(rigsDir, rig, 'source.json');
    const said = files.exists(marker) ? obj(parse(await files.read(marker).catch(() => 'null'))) : {}, origin = str(said.origin);
    if (!origin || said.launched !== true || said.rigId !== id || !files.exists(origin)) return {};
    const chosen = RigChoiceSchema.options.filter(c => Array.isArray(said.chosen) && said.chosen.includes(c));
    return { origin, ...(chosen.length ? { chosen } : {}) };
  }

  /** A rig's spec file: the one it was launched from, else the library spec of its name. Undefined when several bear that name, and never
   *  a namesake of a launched file that is gone: another file's models and access must not be taken for this rig's. */
  async function specFileOf(rig: string, id?: string): Promise<string | undefined> {
    const own = await launchedFrom(rig, id);
    if (own || rig === KERNEL_RIG) return own;
    const named = (await specs()).specs.filter(s => s.name === rig);
    return named.length === 1 ? named[0]!.path : undefined;
  }

  /** `fresh`: from a read begun after this call. The one under way may have asked before what the caller knows happened. */
  function state(fresh = false): Promise<OpenRigState> {
    if (!fresh && last && now() - last.at < STATE_TTL_MS) return Promise.resolve(last.state);
    if (!reading) return beginRead();
    if (!fresh && readingAt === changes) return reading;
    return next ??= reading.then(() => undefined, () => undefined).then(() => { next = undefined; return reading ?? beginRead(); });
  }
  function beginRead(): Promise<OpenRigState> {
    const at = readingAt = changes;
    // What changed during a read makes it old at once: its state is given to who asked, not kept.
    return reading = read().then(s => { if (at === changes) last = { at: now(), state: s }; else version = undefined; seen = s; return s; }).finally(() => { reading = undefined; });
  }

  async function exclusive<T>(work: (act: HeldAct) => Promise<T>): Promise<T | null> {
    if (acting) return null;
    acting = held = true;
    try { return await work(action => act(action, {}, true)); } finally {
      acting = held = false;
      version = undefined;
      forget();
    }
  }

  /** `inside`: called from `exclusive`, whose lock it neither takes nor frees. */
  async function act(action: OpenRigAction, opts: { noPaths?: boolean } = {}, inside = false): Promise<ActResult> {
    if (action.kind === 'coordinator.enable' || action.kind === 'coordinator.disable') return switchCoordinator(action, opts);
    let specPolicies: Record<string, string> | undefined;
    if (action.kind === 'rig.policy' && action.policy === 'spec') {
      // OpenRig cannot clear a seat's stored policy: `spec` records, per seat, what the rig's spec gives it (its member's policy, else the rig's).
      // `rigCommands` is pure, so the daemon reads the spec. Refused before anything runs; never `none`, which would be an explicit floor.
      const refuse = (error: string) => ({ ok: false, commands: [], error, completed: 0 });
      const live = (await state()).rigs.find(r => r.name === action.rig), nodes = live?.nodes ?? [];
      const spec = await specOf(action.rig, live?.id);
      if (!spec) return refuse('spec_unknown');
      specPolicies = {};
      for (const seat of action.seats) {
        const logical = nodes.find(n => n.session === seat)?.logicalId;
        const [pod, member] = logical ? logical.split('.') : [];
        const mine = spec.pods.find(p => p.id === pod)?.members.find(m => m.id === member || m.id === member?.replace(/-\d+$/, ''))?.policy;
        const policy = mine ?? spec.policy;
        if (!policy) return refuse('spec_no_policy');
        if (!/^(builtin:(auto|standard|open|yolo|locked)|none)$/.test(policy)) return refuse('spec_policy_unsupported');
        specPolicies[seat] = policy;
      }
    }
    let plan = planAction(action, specPolicies);
    // With the coordinator as receiver, a fresh daemon start must not bring the kernel back: the coordinator's rig comes up instead.
    // `start --last` brings back what was running, which already is the coordinator and not the kernel.
    if ((action.kind === 'daemon.start' || action.kind === 'daemon.restart') && action.restore !== 'last' && (await readConfig(RECEIVER_KEY)).value === COORDINATOR_SEAT) {
      plan = [...plan.map(a => (a[0] === 'daemon' && a[1] === 'start' && !a.includes('--no-kernel') ? [...a, '--no-kernel'] : a)), ['up', COORDINATOR_RIG, '--existing', '--yes', '--json']];
    }
    let refused: string | undefined;
    if (action.kind === 'rig.resumeTeam' && !acting) {
      // Asked first: `rig up` would start a stopped daemon itself, as Ledge's child (#161), and a team still starting reads as stopped.
      refused = heldBack(action.rig, (await teams()).error);
      if (!refused && (await features()).timeout) plan = plan.map(a => waiting(a, ACTION_MS.up! - CLI_MARGIN_MS.launch));
    }
    const commands = plan.map(opts.noPaths ? showRigCommandWithoutPaths : showCommand);
    if (acting && !inside) return { ok: false, commands, error: 'busy' };
    if (refused) return { ok: false, commands, error: refused };
    acting = true;
    try {
      let output = '';
      let completed = 0;
      for (const args of plan) {
        const verb = args[0] === 'daemon' ? args[1]! : args[0]!;
        const r = await step(args, ACTION_MS[verb] ?? 120_000);
        if (r.code === null) return { ok: false, commands, error: 'not_installed' };
        output = `${r.stdout}${r.stderr}`.trim().slice(-2000);
        if (r.code !== 0) {
          const late = action.kind === 'rig.resumeTeam' && stillGoing(r), error = late ? 'launch_slow' : failure(r);
          if (late) slow.set(action.rig, now() + SLOW_LAUNCH_MS);
          log(`openrig: ${showCommand(args)} failed: ${error}`);
          // `rig.policy` runs two commands per seat: a seat counts once both went through.
          return { ok: false, commands, output, error, ...(action.kind === 'rig.permissions' ? { completed } : action.kind === 'rig.policy' ? { completed: Math.floor(completed / 2) } : {}) };
        }
        completed++;
      }
      // Stopped by hand, or with the daemon that was bringing it up: it no longer starts.
      if (action.kind === 'rig.stop') slow.delete(action.rig);
      else if (action.kind === 'daemon.stop' || action.kind === 'daemon.restart') slow.clear();
      log(`openrig: ${plan.map(showCommand).join(' && ')}`);
      return { ok: true, commands, ...(output ? { output } : {}) };
    } finally {
      if (!inside) acting = false;
      forget();
    }
  }

  /**
   * One command of a plan. OpenRig's daemon is never Ledge's child (#161): `rig daemon start|stop` go through `daemon`, and
   * `rig start --last` (which would start the daemon itself) runs once `daemon` has started it, as a mere client.
   */
  async function step(args: string[], timeoutMs: number): Promise<{ code: number | null; stdout: string; stderr: string }> {
    if (args[0] === 'daemon' && args[1] === 'start') return daemon.start(args.slice(2));
    if (args[0] === 'daemon' && args[1] === 'stop') return daemon.stop();
    if (args[0] === 'start' && !deps.daemon && deps.run) return run(args, timeoutMs);
    if (args[0] === 'start') {
      const up = await daemon.start([]);
      // `rig daemon start` exits 1 when only Studio is late: the rigs come back all the same if OpenRig runs.
      if (up.code !== 0) {
        const there = obj(obj(parse((await run(['status', '--json'], STATUS_MS)).stdout)).daemon);
        if (there.state !== 'running' || there.reachable === false) return up;
      }
    }
    return run(args, timeoutMs);
  }

  /** What an action may have changed is read again. */
  function forget(): void { changes++; last = undefined; perms.clear(); graphs.clear(); config.clear(); }

  /**
   * The switch to the coordinator (`enable`) or back to the kernel (`disable`), then, for `enable`, a round trip: a test row sent to the
   * coordinator must leave `pending` within `COORDINATOR_CHECK_MS`. A failed step stops the switch where it is (nothing is undone: « Revenir
   * au kernel » works from any partial state) and is named in `check.failed`.
   */
  async function switchCoordinator(action: Extract<OpenRigAction, { kind: 'coordinator.enable' | 'coordinator.disable' }>, opts: { noPaths?: boolean }): Promise<ActResult> {
    const show = opts.noPaths ? showRigCommandWithoutPaths : showCommand;
    if (action.kind === 'coordinator.enable' && action.model !== undefined && !MODEL_RE.test(action.model)) return { ok: false, commands: [], error: 'bad_model' };
    // Any client may send a cwd: the spec's seat starts there, so a relative one or `~` would start it somewhere unintended.
    if (action.kind === 'coordinator.enable' && action.cwd !== undefined && !isAbsolute(action.cwd)) return { ok: false, commands: [], error: 'bad_cwd' };
    if (acting) return { ok: false, commands: [], error: 'busy' };
    acting = true;
    try {
      if ((await readConfig(RECEIVER_KEY)).unknown) return { ok: false, commands: [], error: 'openrig_too_old' };
      let specPath = join(rigsDir, COORDINATOR_RIG, 'rig.yaml'), rows: string[] = [];
      const operator = (seen ?? last?.state)?.rigs.find(r => r.name === KERNEL_RIG)?.nodes.find(n => n.logicalId === 'operator.agent')?.session ?? KERNEL_OPERATOR;
      /** The open rows addressed to a seat. OpenRig may ignore the filters (as `rig=` once did): only open rows addressed to it count. */
      const openRows = async (seat: string): Promise<string[] | undefined> => {
        const listed = await http(`/api/queue/list?state=${OPEN_ROW_STATES.join(',')}&destinationSession=${encodeURIComponent(seat).replace(/%40/g, '@')}`).catch(() => undefined);
        if (!Array.isArray(listed)) return undefined;
        return listed.map(obj).filter(j => str(j.destinationSession) === seat && OPEN_ROW_STATES.includes(str(j.state) ?? '')).map(j => str(j.qitemId)).filter((id): id is string => id !== null);
      };
      if (action.kind === 'coordinator.disable') {
        const listed = await openRows(COORDINATOR_SEAT);
        if (!listed) return { ok: false, commands: [], error: 'queue_unreadable' };
        rows = listed;
      }
      if (action.kind === 'coordinator.enable') {
        const cwd = action.cwd ?? home;
        try { specPath = await installCoordinator({ rigsDir, runtime: action.runtime, ...(action.model ? { model: action.model } : {}), cwd }); } catch (e) {
          log(`openrig: the coordinator's spec could not be installed: ${(e as Error).message}`);
          return { ok: false, commands: [], error: 'install_failed', check: { ok: false, failed: 'coordinator', step: 0 } };
        }
        const listed = await openRows(operator);
        if (!listed) return { ok: false, commands: [], error: 'queue_unreadable' };
        rows = listed;
      }
      const plan = coordinatorSwitchCommands(action, { specPath, rows, operator }), commands = plan.map(show);
      const stepOf = (args: string[]): CheckStep => (args[0] === 'config' || args[0] === 'queue' ? 'receiver' : args[1] === KERNEL_RIG ? 'kernel' : 'coordinator');
      let output = '';
      for (const [step, args] of plan.entries()) {
        const failed = (error: string): ActResult => ({ ok: false, commands, ...(output ? { output } : {}), error, check: { ok: false, failed: stepOf(args), step } });
        if (args[0] === 'queue' && !safeRowId(args[2] ?? '')) { log(`openrig: coordinator switch refused a queue row id`); return failed('bad_row_id'); }
        const verb = args[0] === 'daemon' ? args[1]! : args[0]!;
        const r = await run(args, ACTION_MS[verb] ?? 120_000);
        if (r.code === null) return { ok: false, commands, error: 'not_installed' };
        output = `${r.stdout}${r.stderr}`.trim().slice(-2000);
        // Going back to the kernel, a `ledge` rig that is not there (an enable that failed before it came up, a rig removed by hand) is already down.
        if (r.code !== 0 && action.kind === 'coordinator.disable' && args[0] === 'down' && args[1] === COORDINATOR_RIG && /no rig found matching/i.test(output)) continue;
        if (r.code !== 0) { const error = failure(r); log(`openrig: ${showCommand(args)} failed: ${error}`); return failed(error); }
      }
      log(`openrig: ${plan.map(showCommand).join(' && ')}`);
      if (action.kind === 'coordinator.disable') return { ok: true, commands, ...(output ? { output } : {}), check: { ok: true } };
      const answered = await roundTrip();
      return answered ? { ok: true, commands, check: { ok: true } } : { ok: false, commands, error: 'round_trip', check: { ok: false, failed: 'round_trip', step: plan.length } };
    } finally {
      acting = false;
      forget();
    }
  }

  /** Sends the coordinator a test row and waits for it to leave `pending`; false when it was not created or did not move in time. */
  async function roundTrip(): Promise<boolean> {
    const r = await run(['queue', 'create', '--source', 'ledge@external', '--destination', COORDINATOR_SEAT, '--summary', 'Ledge : essai du coordinateur', '--body', CHECK_BODY, '--tags', 'ledge-check', '--json'], 30_000);
    const i = r.stdout.indexOf('{');
    const id = r.code === 0 && i >= 0 ? str(obj(parse(r.stdout.slice(i))).qitemId) : null;
    if (!id || !QitemIdSchema.safeParse(id).success) { log(`openrig: the coordinator's check row was not created: ${failure(r)}`); return false; }
    const deadline = now() + COORDINATOR_CHECK_MS;
    for (;;) {
      const state = str(obj(await http(`/api/queue/${encodeURIComponent(id)}`).catch(() => undefined)).state);
      if (state && state !== 'pending') return true;
      if (now() >= deadline) { log(`openrig: the coordinator did not take ${id} within ${COORDINATOR_CHECK_MS / 1000} s`); return false; }
      await sleep(COORDINATOR_POLL_MS);
    }
  }

  /** What this `rig` can do, read once from its help: `rig up --name` and `rig edge` came with 0.7, `rig up --timeout` and `rig remove --fallback` later. */
  interface Features { name: boolean; edge: boolean; timeout: boolean; fallback: boolean }
  let can: (Features & { for: string }) | undefined;
  async function features(): Promise<Features> {
    if (can && can.for === (version ?? '')) return can;
    if (!version) { const v = await run(['--version'], STATUS_MS); version = v.code === 0 ? v.stdout.trim().split(/\s+/)[0] || undefined : undefined; }
    const [up, all, remove] = await Promise.all([run(['up', '--help'], STATUS_MS), run(['help'], STATUS_MS), run(['remove', '--help'], STATUS_MS)]);
    can = { for: version ?? '', name: /--name\b/.test(up.stdout), timeout: /--timeout\b/.test(up.stdout), fallback: /--fallback\b/.test(remove.stdout), edge: /^\s+edge\b/m.test(`${all.stdout}${all.stderr}`) };
    return can;
  }

  async function specs(): Promise<{ specs: RigSpec[]; error?: string }> {
    const r = await run(['specs', 'ls', '--json'], STATUS_MS);
    if (r.code === null) return { specs: [], error: 'not_installed' };
    if (r.code !== 0) return { specs: [], error: /daemon not running/i.test(`${r.stdout}${r.stderr}`) ? 'daemon_stopped' : failure(r) };
    const listed = parse(r.stdout);
    const out: RigSpec[] = [];
    for (const raw of Array.isArray(listed) ? listed : []) {
      const e = obj(raw), name = str(e.name), path = str(e.resolvedSourcePath) ?? str(e.sourcePath);
      if (e.kind !== 'rig' || !name || !path || name === KERNEL_RIG || name === COORDINATOR_RIG) continue;
      const text = await files.read(path).catch(() => null);
      const spec = text === null ? null : readSpec(text, { name, source: specSource(e.sourceType), path, ...(str(e.summary) ? { summary: str(e.summary)!.trim() } : {}) });
      if (spec) out.push(spec);
    }
    return { specs: out.sort((a, b) => (a.source === b.source ? a.name.localeCompare(b.name) : a.source === 'user' ? -1 : 1)) };
  }

  /** The teams OpenRig has, archived ones left out, for a launch that must not take a name in use: an answer that cannot be read is an error,
   *  never « none ». */
  async function teams(): Promise<{ rigs: Json[]; error?: string }> {
    const r = await run(['ps', '--json'], STATUS_MS), listed = r.code === 0 ? parse(r.stdout) : undefined;
    if (r.code === null) return { rigs: [], error: 'not_installed' };
    if (r.code !== 0) return { rigs: [], error: /daemon[ _]not[ _]running/i.test(`${r.stdout}${r.stderr}`) ? 'daemon_stopped' : failure(r) };
    if (!Array.isArray(listed)) return { rigs: [], error: 'failed' };
    const rigs = listed.map(obj).filter(x => x.isArchived !== true);
    // A team one seat of which ran is no longer starting, whatever happens to it next.
    for (const x of rigs) if (int(x.runningCount) > 0) slow.delete(str(x.name) ?? str(x.rigName) ?? '');
    await settle(rigs.map(x => ({ name: str(x.name) ?? str(x.rigName) ?? '', id: str(x.rigId) ?? '' })));
    return { rigs };
  }

  /** The text of each spec last checked by its id, as a digest: a launch of another text than the one checked is refused. */
  const checked = new Map<string, string>();

  /** The spec a launch names and its text, read now: by its id when it has one, else the library's first of that name. */
  async function specFor(l: RigLaunch): Promise<{ spec: RigSpec; text: string } | { error: string }> {
    if (l.specId === undefined) {
      const listed = await specs();
      if (listed.error) return { error: listed.error };
      const spec = listed.specs.find(s => s.name === l.spec);
      return spec ? { spec, text: await files.read(spec.path) } : { error: 'spec_not_found' };
    }
    // It rejects when a folder was not read in time: the spec is not known to be gone.
    const entry = await deps.resolveSpec?.(l.specId).catch((e: unknown) => { log(`openrig: the spec ${l.specId} could not be looked up: ${(e as Error).message}`); return 'unread' as const; });
    if (entry === 'unread') return { error: 'failed' };
    // The coordinator's own spec can be checked; it is brought up by its switch only.
    if (!entry || entry.group === 'agent' || (entry.group === 'ledge' && !l.plan)) return { error: 'spec_not_found' };
    // The date the front showed the file with: this holds after a restart too, when nothing was checked in this daemon's life.
    if (l.mtime !== undefined && entry.mtime !== undefined && l.mtime !== entry.mtime) return { error: 'spec_changed' };
    const text = entry.unreadable || entry.name !== l.spec ? null : await files.read(entry.path).catch(() => null);
    const spec = text === null ? null : readSpec(text, { name: entry.name, source: entry.group === 'builtin' ? 'builtin' : 'user', path: entry.path });
    if (text === null || !spec) return { error: 'spec_changed' };
    const roles = new Set(spec.pods.flatMap(p => p.members.map(m => `${p.id}.${m.id}`)));
    if ([l.seats, l.runtimes, l.models, l.policies].some(by => Object.keys(by ?? {}).some(role => !roles.has(role)))) return { error: 'spec_changed' };
    const digest = createHash('sha256').update(text).digest('hex');
    if (l.plan) checked.set(l.specId, digest);
    else if ((checked.get(l.specId) ?? digest) !== digest) return { error: 'spec_changed' };
    return { spec, text };
  }

  async function launch(l: RigLaunch): Promise<LaunchResult> {
    const plan = l.plan === true;
    const refuse = (error: string): LaunchResult => ({ ok: false, plan, commands: [], error });
    if (!plan && isReservedRig(l.name)) return refuse('reserved_name');
    if (acting) return refuse('busy');
    acting = true;
    let scratch: string | undefined, undo: (() => Promise<void>) | undefined, putBack: (() => Promise<void>) | undefined;
    try {
      const cwd = l.cwd === '~' ? home : l.cwd.startsWith('~/') ? join(home, l.cwd.slice(2)) : l.cwd;
      if (!isAbsolute(cwd) || !files.exists(cwd)) return refuse('cwd_missing');
      const found = await specFor(l);
      if ('error' in found) return refuse(found.error);
      const { spec, text } = found;
      // A spec found by its id did not ask OpenRig anything yet, and `rig up` would start a stopped daemon itself, as Ledge's child (#161).
      if (!plan || l.specId !== undefined) {
        const has = await teams();
        const held = plan ? has.error : heldBack(l.name, has.error);
        if (held) return refuse(held);
        // OpenRig archives a stopped team to launch another under its name: its conversations would leave the screen.
        const there = plan ? undefined : has.rigs.find(r => (str(r.name) ?? str(r.rigName)) === l.name);
        if (there) return refuse(int(there.runningCount) > 0 || there.status === 'running' || there.status === 'partial' ? 'rig_exists_running' : 'rig_exists_stopped');
      }
      const can = await features();
      const composed = composes(l, spec, can) ? composeSpec(parseYaml(text), dirname(spec.path), l) : undefined;
      // A check composes aside: Ledge's own folder holds the spec of the team that runs under this name.
      if (composed && plan) scratch = await mkdtemp(join(deps.tmpDir ?? tmpdir(), 'ledge-check-'));
      const base = scratch ?? rigsDir, dir = join(base, l.name), marker = join(dir, 'source.json');
      if (!plan) {
        // Written before the launch, for a team that comes up while Ledge restarts; put back as they were when no team was made.
        const earlier = unbound.get(l.name);
        if (earlier) { unbound.delete(l.name); await earlier.putBack(); }
        const fresh = !files.exists(dir), before: [string, string | null][] = [];
        for (const p of [join(dir, 'rig.yaml'), marker]) before.push([p, files.exists(p) ? await files.read(p) : null]);
        putBack = async () => { for (const [p, old] of before) await (old === null ? files.remove?.(p) : files.write(p, old)); };
        undo = fresh ? async () => files.remove?.(dir) : putBack;
      }
      if (composed) {
        await files.copyDir(dirname(spec.path), dir);
        await files.write(join(dir, 'rig.yaml'), composed.yaml);
      }
      const yaml = composed?.yaml ?? text, seats = composed?.seats ?? specSeats(spec);
      // Which file the team comes from, when its name does not say it: chosen by its id, renamed, or launched another way before.
      const other = l.specId !== undefined || l.name !== spec.name || files.exists(join(dir, 'rig.yaml')) || files.exists(marker);
      const mark = async (rigId?: string) => {
        if (!plan && (composed || other)) await files.write(marker, JSON.stringify({ spec: spec.name, path: composed ? join(dir, 'rig.yaml') : spec.path, ...(composed ? { origin: spec.path, chosen: choicesOf(l, spec) } : {}), launched: true, ...(rigId ? { rigId } : {}) }));
      };
      await mark();
      const limit = plan ? PLAN_MS : ACTION_MS.up!, wait = limit - (plan ? CLI_MARGIN_MS.plan : CLI_MARGIN_MS.launch);
      const commands = launchCommands({ ...l, cwd }, spec, { rigsDir: base, name: can.name }).map(a => {
        if (a[0] !== 'up') return a;
        const up = l.specId !== undefined && !composed ? ['up', spec.path, ...a.slice(2)] : a;
        return can.timeout ? waiting(up, wait) : up;
      });
      const shown = commands.map(showCommand);
      // The file as it is when `rig` is about to read it: what was prepared above took a few `rig` commands.
      if (await files.read(spec.path).catch(() => null) !== text) return refuse('spec_changed');
      let output = '', check: LaunchResult['check'];
      for (const args of commands) {
        const r = await run(args, limit);
        if (!plan && args[0] === 'up' && r.code !== null) {
          const late = r.code !== 0 && stillGoing(r);
          if (late) {
            const until = now() + SLOW_LAUNCH_MS;
            slow.set(l.name, until);
            // Only the two files: the team may still come up, and runs from the role files of that folder.
            unbound.set(l.name, { until, bind: mark, putBack: putBack! });
            // One look before the time is up, for a team no front looked at meanwhile.
            setTimeout(() => { if (unbound.get(l.name)?.until === until) void teams(); }, SLOW_LAUNCH_MS - SLOW_LOOK_MS).unref();
          }
          let made = rigMade(r.stdout), none = false;
          if (r.code !== 0 && !late && !made) {
            // OpenRig's own JSON names the rig it made, or made none: a namesake there now was started by someone else.
            if (Object.keys(obj(parse(r.stdout))).length > 0) none = true;
            else {
              const has = await teams(), it = has.rigs.find(x => (str(x.name) ?? str(x.rigName)) === l.name);
              // Teams that could not be read do not say that none was made.
              made = str(it?.rigId) ?? undefined; none = !has.error && !it;
            }
          }
          if (!none) { undo = undefined; if (made) await mark(made); }
        }
        if (r.code === null) return { ok: false, plan, commands: shown, yaml, seats, error: 'not_installed' };
        const whole = `${r.stdout}${r.stderr}`.trim(), up = plan && args[0] === 'up';
        // Read before the cut: a plan gives its status first, and lists each seat's warnings twice after it.
        if (up) check = readCheck(r.stdout.trim());
        output = (up && whole.length > OUTPUT_MAX ? shortPlan(r.stdout) : undefined) ?? whole.slice(-OUTPUT_MAX);
        if (r.code !== 0) {
          const error = !plan && args[0] === 'up' && stillGoing(r) ? 'launch_slow' : failure(r);
          log(`openrig: ${showCommand(args)} failed: ${error}`);
          return { ok: false, plan, commands: shown, yaml, seats, output, error, ...(check ? { check } : {}) };
        }
      }
      log(`openrig: ${shown.join(' && ')}`);
      return { ok: true, plan, commands: shown, yaml, seats, ...(output ? { output } : {}), ...(check ? { check } : {}) };
    } finally {
      await undo?.().catch(e => log(`openrig: the files of ${l.name} could not be put back: ${(e as Error).message}`));
      acting = false;
      if (scratch) await rm(scratch, { recursive: true, force: true }).catch(() => undefined);
      if (!plan) forget();
    }
  }

  /** The folder a rig's `local:` agents are relative to: its spec file's; null when none is known. */
  async function rootOf(rig: Rig): Promise<string | null> {
    const file = await specFileOf(rig.name, rig.id);
    return file ? dirname(file) : null;
  }

  /** The seat that takes the open tasks of `one` of the seats `leaving` a rig: the one asked for, else the coordinator, the seat that receives
   *  the requests, then one of its role, pod and team. Only a live seat that stays; null when there is none. */
  function fallbackOf(st: OpenRigState, rig: Rig, one: string, leaving: readonly string[], asked?: string): string | null {
    const gone = new Set(rig.nodes.filter(n => leaving.includes(n.logicalId)).map(n => n.session));
    const live = new Set(st.rigs.flatMap(r => r.nodes).filter(n => n.sessionStatus === 'running' && !n.stopped && !gone.has(n.session)).map(n => n.session));
    if (asked !== undefined) return live.has(asked) ? asked : null;
    const near = (is: (id: string) => boolean) => rig.nodes.filter(n => is(n.logicalId)).map(n => n.session);
    const order = [COORDINATOR_SEAT, operatorOf(st), ...near(id => roleOf(id) === roleOf(one)), ...near(id => id.split('.')[0] === one.split('.')[0]), ...near(() => true)];
    return order.find((s): s is string => s !== null && live.has(s)) ?? null;
  }

  /** Tells a seat that it received the open tasks of seats that left: OpenRig moves them without waking it. Not waited for, and its failure is only logged. */
  function tellMoved(rig: string, to: string, count: number): void {
    log(`openrig: ${count} open task(s) of ${rig} moved to ${to}`);
    const text = `Ledge: ${count} open task${count === 1 ? '' : 's'} of seats removed from the team ${rig} moved to you. List them with: rig queue list --owned`;
    void speak(['send', '--', to, text], TELL_MS).then(r => { if (r.code !== 0) log(`openrig: ${to} could not be told: ${failure(r)}`); }, () => undefined);
  }

  async function reseat(rigName: string, seats: Record<string, number>, delegation: 'pairs' | 'all' = 'pairs', opts: ReseatOptions = {}): Promise<ReseatResult> {
    const none = { added: [] as string[], removed: [] as string[] };
    // Not read while another change runs: the plan would be made on a team that is no longer so when its turn comes.
    if (acting) return { ok: false, commands: [], ...none, error: 'busy' };
    const st = await state(true);
    const rig = st.rigs.find(r => r.name === rigName);
    if (!rig || (rig.status !== 'running' && rig.status !== 'partial' && rig.running === 0)) return { ok: false, commands: [], ...none, error: 'rig_not_running' };
    const plan = seatPlan(rig.nodes, seats);
    const other = (shown: string[] | undefined, planned: string[]) => shown !== undefined && [...new Set(shown)].sort().join(' ') !== [...planned].sort().join(' ');
    // Before « nothing to do »: another window may have done it, and the caller did not see that.
    if (!(opts.noRemove && plan.remove.length > 0) && (other(opts.remove, plan.remove) || other(opts.add, plan.add.map(a => `${a.pod}.${a.id}`)))) return { ok: false, commands: [], ...none, error: 'changed' };
    if (plan.add.length === 0 && plan.remove.length === 0) return { ok: true, commands: [], ...none };
    // Checked on this plan, the one that runs: a seat added meanwhile is not removed without the caller's confirmation.
    if (opts.noRemove && plan.remove.length > 0) return { ok: false, commands: [], ...none, error: 'remove_unconfirmed' };
    const takers = plan.remove.map(id => ({ id, to: fallbackOf(st, rig, id, plan.remove, opts.fallback) }));
    if (takers.some(t => t.to === null)) return { ok: false, commands: [], ...none, error: 'no_fallback' };
    if (acting) return { ok: false, commands: [], ...none, error: 'busy' };
    acting = true;
    let tell: (() => void) | undefined;
    try {
      const can = await features();
      if (plan.remove.length && !can.fallback) return { ok: false, commands: [], ...none, error: 'openrig_too_old' };
      const commands: string[][] = [];
      let show: unknown;
      if (plan.add.length) {
        const r = await run(['spec', 'show', rig.id, '--json'], STATUS_MS);
        if (r.code === null) return { ok: false, commands: [], ...none, error: 'not_installed' };
        if (r.code !== 0) return { ok: false, commands: [], ...none, error: failure(r) };
        show = parse(r.stdout);
        const root = await rootOf(rig);
        for (const a of plan.add) {
          const member = memberOf(show, a.pod, a.from.slice(a.pod.length + 1));
          const fragment = member ? fragmentOf(member, a.id, root) : null;
          if (!fragment) return { ok: false, commands: [], ...none, error: 'rig_root_unknown' };
          const path = join(rigsDir, rigName, 'seats', `${a.pod}.${a.id}.json`);
          await files.write(path, JSON.stringify(fragment, null, 2));
          commands.push(['add', rig.id, a.pod, path, ...(root ? ['--rig-root', root] : []), '--json']);
        }
      }
      for (const { id, to } of takers) commands.push(['remove', rig.id, id, '--fallback', to!, '--json']);
      // The links of the roles that grew, between the seats they will have: `rig edge add` leaves one already there unchanged.
      let links = 0;
      if (plan.add.length && can.edge) {
        const after = seatsByRole([...rig.nodes.filter(n => !plan.remove.includes(n.logicalId)).map(n => ({ logicalId: n.logicalId })), ...plan.add.map(a => ({ logicalId: `${a.pod}.${a.id}` }))]);
        for (const l of linksFor(show, after, new Set(plan.add.map(a => a.role)), delegation)) { commands.push(['edge', 'add', rig.id, l.from, l.to, '--kind', l.kind, '--json']); links++; }
      }
      commands.push(['snapshot', rig.id]);
      const shown = commands.map(opts.noPaths ? showRigCommandWithoutPaths : showCommand);
      // What was done, not what was planned: a change may stop halfway.
      const added: string[] = [], removed: string[] = [], wanted = plan.add.map(a => `${a.pod}.${a.id}`);
      const moved = new Map<string, Set<string>>();
      const rerouted = () => (moved.size ? { rerouted: [...moved].map(([to, ids]) => ({ to, qitems: [...ids] })) } : {});
      tell = () => { for (const [to, ids] of moved) tellMoved(rigName, to, ids.size); };
      let output = '', error: string | undefined;
      links = 0;
      for (const args of commands) {
        // Once an add or a remove failed, no other is tried; the seats already there still get their links, and a snapshot that holds what changed.
        if (error !== undefined && (args[0] === 'add' || args[0] === 'remove' || (args[0] === 'edge' && [args[3]!, args[4]!].some(id => wanted.includes(id) && !added.includes(id))))) continue;
        const r = await run(args, args[0] === 'add' ? ACTION_MS.up! : ACTION_MS.down!);
        if (r.code === null) return { ok: false, commands: shown, added, removed, ...rerouted(), error: 'not_installed' };
        const j = obj(parse(r.stdout)), ok = r.code === 0;
        if (args[0] === 'add') {
          // A seat that did not start is in the team all the same, with its session.
          const id = wanted[commands.indexOf(args)]!;
          if (ok || str(obj(obj(j.result).node).logicalId) === id) added.push(id);
        } else if (args[0] === 'remove') {
          if (ok) removed.push(args[2]!);
          // Also when it failed: the tasks move before the seat's session is stopped.
          const to = str(j.fallbackDestination) ?? args[4]!, ids = (Array.isArray(j.reroutedQitemIds) ? j.reroutedQitemIds : []).filter((x): x is string => typeof x === 'string');
          if (ids.length) moved.set(to, new Set([...(moved.get(to) ?? []), ...ids]));
        } else if (args[0] === 'edge' && ok) links++;
        if (error === undefined) output = `${r.stdout}${r.stderr}`.trim().slice(-2000);
        if (!ok) { const why = failure(r); log(`openrig: ${showCommand(args)} failed: ${why}`); error ??= why; if (!added.length && !removed.length) break; }
      }
      log(`openrig: ${rigName} reseated (+${added.length} -${removed.length}, ${links} links)${error === undefined ? '' : ', then stopped'}`);
      return { ok: error === undefined, commands: shown, added, removed, ...rerouted(), ...(output ? { output } : {}), ...(error === undefined ? {} : { error }), ...(added.length ? (can.edge ? { links } : { linksUnsupported: true }) : {}) };
    } finally {
      acting = false;
      forget();
      tell?.();
    }
  }

  // ── Roles (docs/superpowers/specs/2026-11-02-openrig-roles-data.md) ──

  async function library(): Promise<{ entries: LibraryEntry[]; error?: string }> {
    const r = await run(['specs', 'ls', '--kind', 'agent', '--json'], STATUS_MS);
    if (r.code === null) return { entries: [], error: 'not_installed' };
    if (r.code !== 0) return { entries: [], error: /daemon not running/i.test(`${r.stdout}${r.stderr}`) ? 'daemon_stopped' : failure(r) };
    return { entries: readLibrary(parse(r.stdout)) };
  }

  /** The members of the rigs known to the daemon, each with the agent folder it runs. */
  let seatsRead: { at: number; seats: KnownSeat[] } | undefined;
  async function knownSeats(): Promise<KnownSeat[]> {
    if (seatsRead && now() - seatsRead.at < SEATS_TTL_MS) return seatsRead.seats;
    const st = await state();
    const out: KnownSeat[] = [];
    for (const rig of st.rigs) {
      const r = await run(['spec', 'show', rig.id, '--json'], STATUS_MS);
      if (r.code !== 0) continue;
      const specFile = await specFileOf(rig.name, rig.id).catch(() => undefined) ?? null;
      const root = specFile ? dirname(specFile) : null;
      const text = specFile ? await roleIo.read(specFile) : null;
      const written = parseSpec(text);
      const shown = obj(parse(r.stdout));
      const rigDoc = written.ok ? written.doc : shown;
      for (const m of rigMembers(shown, root)) {
        const n = rig.nodes.find(x => x.logicalId === m.logicalId);
        out.push({ rig: rig.name, rigId: rig.id, rigRoot: root ? resolve(root) : null, ...(written.ok && specFile ? { rigSpecPath: specFile } : {}),
          composed: !!root && (resolve(root) + sep).startsWith(resolve(rigsDir) + sep),
          rigDoc, pod: m.pod, member: m.member, written: written.ok ? writtenMember(written.doc, m.logicalId) : null,
          logicalId: m.logicalId, agentDir: m.agentDir, ...(n ? { session: n.session } : {}),
          running: !!n && !n.stopped && n.sessionStatus === 'running', activity: n?.activity ?? 'unknown', node: undefined, loadout: undefined });
      }
    }
    seatsRead = { at: now(), seats: out };
    return out;
  }
  const seatsOf = (entry: LibraryEntry, seats: KnownSeat[]) => seatsFor(dirname(resolve(entry.path)), seats);
  const seatsFor = (dir: string, seats: KnownSeat[]) => seats.filter(s => s.agentDir === dir);

  async function roles(): Promise<RolesResult> {
    const lib = await library();
    if (lib.error) return { roles: [], error: lib.error };
    const seats = await knownSeats();
    const out: RoleSummary[] = [];
    for (const e of lib.entries) {
      const mine = seatsOf(e, seats);
      out.push(summarize(e, parseSpec(await roleIo.read(e.path)), seatCounts(mine)));
    }
    return { roles: out, ...(version ? { openrigVersion: version } : {}) };
  }


  async function duplicateRole(roleId: string, name: string): Promise<DuplicateResult> {
    if (!RigNameSchema.safeParse(name).success) return { ok: false, error: 'invalid_name' };
    if (acting) return { ok: false, error: 'busy' };
    acting = true;
    let work: string | undefined;
    try {
      const lib = await library();
      if (lib.error) return { ok: false, error: lib.error };
      const entry = lib.entries.find(e => e.id === roleId);
      if (!entry) return { ok: false, error: 'unknown_role' };
      if (lib.entries.some(e => e.source === 'user' && e.name === name)) return { ok: false, error: 'exists' };
      const from = dirname(resolve(entry.path));
      if (!(await statFile(entry.path).then(st => st.isFile()).catch(() => false))) return { ok: false, error: 'source_missing' };
      work = await mkdtemp(join(deps.tmpDir ?? tmpdir(), 'ledge-role-'));
      const target = join(work, name);
      if (!(resolve(target) + sep).startsWith(resolve(work) + sep)) return { ok: false, error: 'invalid_name' };
      try { await copyTree(from, target); } catch (e) { if (e instanceof TooLarge) return { ok: false, error: 'too_large' }; throw e; }
      const yamlFile = join(target, basename(entry.path));
      await writeFile(yamlFile, rewriteDuplicate(await readFile(yamlFile, 'utf8'), name, from));
      const r = await run(['specs', 'add', target, '--json'], STATUS_MS);
      if (r.code === null) return { ok: false, error: 'not_installed' };
      const said = `${r.stdout}${r.stderr}`;
      if (r.code !== 0) {
        log(`openrig: specs add ${name} failed: ${failure(r)}`);
        return { ok: false, error: /already exists/i.test(said) ? 'exists' : /daemon not running/i.test(said) ? 'daemon_stopped' : failure(r) };
      }
      const added = obj(parse(r.stdout.trim().split('\n').filter(Boolean).at(-1) ?? ''));
      const id = str(added.id), path = str(added.path);
      log(`openrig: role ${entry.name} duplicated as ${name}`);
      return { ok: true, ...(id ? { roleId: id } : {}), ...(path ? { path } : {}) };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : 'failed' };
    } finally {
      if (work) await rm(work, { recursive: true, force: true }).catch(() => {});
      acting = false;
    }
  }

  const pluginCache = new Map<string, PluginInfo | null>();
  async function plugin(id: string): Promise<PluginInfo | null> {
    if (pluginCache.has(id)) return pluginCache.get(id)!;
    const r = await run(['plugin', 'show', id, '--json'], STATUS_MS);
    const info = r.code === 0 ? readPlugin(parse(r.stdout)) : null;
    pluginCache.set(id, info);
    return info;
  }

  const allowed = new Map<string, { at: number; files: Set<string> }>();
  async function role(id: string): Promise<RoleResult> {
    const lib = await library();
    if (lib.error) return { error: lib.error };
    const entry = lib.entries.find(e => e.id === id);
    if (!entry) return { error: 'role_not_found' };
    const text = await roleIo.read(entry.path);
    const parsed = parseSpec(text);
    const plugins = new Map<string, PluginInfo>();
    if (parsed.ok) {
      const imports = await resolveImports({ path: entry.path, dir: dirname(entry.path), doc: parsed.doc }, roleIo);
      for (const p of declaredPlugins(parsed.doc, entry.path, imports, home, openrigHome)) { const info = await plugin(p); if (info) plugins.set(p, info); }
    }
    const seats = await Promise.all(seatsOf(entry, await knownSeats()).map(async s => ({
      ...s,
      node: await http(`/api/rigs/${encodeURIComponent(s.rigId)}/nodes/${encodeURIComponent(s.logicalId)}`),
      loadout: s.session ? await run(['skill', 'loadout', '--seat', s.session, '--json'], STATUS_MS).then(r => (r.code === 0 ? parse(r.stdout) : undefined)) : undefined
    })));
    const others = await Promise.all(lib.entries.filter(e => e.id !== id).map(async e => ({ entry: e, parsed: parseSpec(await roleIo.read(e.path)) })));
    const { detail, files } = await buildDetail({ entry, text, seats, library: others, plugins, home, openrigHome, ...(version ? { openrigVersion: version } : {}), io: roleIo });
    allowed.set(id, { at: now(), files });
    return { role: detail };
  }

  async function roleFile(id: string, path: string): Promise<RoleFileResult> {
    if (!isAbsolute(path)) return { error: 'not_allowed' };
    let known = allowed.get(id);
    // A path the last detail did not list is checked again against a fresh one (a seat started, a copy appeared) once it is a few seconds old.
    if (!known || now() - known.at > FILES_TTL_MS || (!known.files.has(resolve(path)) && now() - known.at > SEATS_TTL_MS)) {
      const r = await role(id);
      if (r.error) return { error: r.error };
      known = allowed.get(id);
    }
    if (!known?.files.has(resolve(path))) return { error: 'not_allowed' };
    const st = await roleIo.stat(path);
    if (!st) return { error: 'missing' };
    if (!st.file) return { error: 'not_a_file' };
    const content = await roleIo.head(path, ROLE_FILE_MAX);
    if (content === null) return { error: 'missing' };
    return { content, size: st.size, ...(st.size > ROLE_FILE_MAX ? { truncated: true } : {}) };
  }

  const rows = new Map<string, { at: number; read: Promise<{ row?: RigRow; error?: string }> }>();
  async function row(qitem: string): Promise<{ row?: RigRow; error?: string }> {
    const hit = rows.get(qitem);
    if (hit && now() - hit.at < ROW_TTL_MS) return hit.read;
    const read = (async () => {
      const r = await run(['queue', 'show', qitem, '--json'], STATUS_MS);
      if (r.code === null) return { error: 'not_installed' };
      const said = `${r.stdout}${r.stderr}`;
      if (r.code !== 0) return { error: /qitem_not_found/.test(said) ? 'not_found' : /daemon not running/i.test(said) ? 'daemon_stopped' : failure(r) };
      const out = readRow(r.stdout, new Date(now()).toISOString());
      return out ? { row: out } : { error: 'failed' };
    })();
    rows.delete(qitem); rows.set(qitem, { at: now(), read });
    while (rows.size > ROWS_MAX) rows.delete(rows.keys().next().value!);
    return read;
  }

  const graphs = new Map<string, { at: number; read: Promise<{ graph?: RigGraph; error?: string }> }>();
  async function graph(name: string): Promise<{ graph?: RigGraph; error?: string }> {
    const st = await state();
    if (!st.installed) return { error: 'not_installed' };
    const known = st.rigs.find(r => r.name === name);
    if (!known) return { error: st.daemon.state === 'running' ? 'unknown_rig' : 'daemon_stopped' };
    const hit = graphs.get(known.id);
    if (hit && now() - hit.at < SEATS_TTL_MS) return hit.read;
    const read = (async () => {
      const live = await http(`/api/rigs/${encodeURIComponent(known.id)}/graph`).then(readGraph, () => undefined);
      if (live) return { graph: live };
      const r = await run(['spec', 'show', known.id, '--json'], STATUS_MS);
      if (r.code === null) return { error: 'not_installed' };
      const spec = r.code === 0 ? graphFromSpec(parse(r.stdout)) : undefined;
      return spec ? { graph: spec } : { error: r.code === 0 ? 'failed' : failure(r) };
    })();
    graphs.delete(known.id); graphs.set(known.id, { at: now(), read });
    // A failure is not kept: the next ask reads again.
    void read.then(x => { if (!x.graph && graphs.get(known.id)?.read === read) graphs.delete(known.id); });
    while (graphs.size > ROWS_MAX) graphs.delete(graphs.keys().next().value!);
    return read;
  }

  async function snapshots(name: string): Promise<{ snapshots?: RigSnapshot[]; error?: string }> {
    const st = await state();
    if (!st.installed) return { error: 'not_installed' };
    const known = st.rigs.find(r => r.name === name);
    if (!known) return { error: st.daemon.state === 'running' ? 'unknown_rig' : 'daemon_stopped' };
    const live = await http(`/api/rigs/${encodeURIComponent(known.id)}/snapshots`).then(readSnapshots, () => undefined);
    if (live) return { snapshots: live };
    const r = await run(['snapshot', 'list', known.name], STATUS_MS);
    if (r.code === null) return { error: 'not_installed' };
    return r.code === 0 ? { snapshots: readSnapshotTable(r.stdout).slice(0, RIG_SNAPSHOTS_MAX) } : { error: failure(r) };
  }

  /** A rig's spec when Ledge knows the spec file. */
  async function specOf(name: string, id?: string): Promise<RigSpec | null> {
    const file = await specFileOf(name, id).catch(() => undefined);
    const text = file ? await roleIo.read(file).catch(() => null) : null;
    return text ? readSpec(text, { name, source: 'user', path: file! }) : null;
  }

  async function permissions(name: string): Promise<{ policy?: string; seats?: RigSeatPermission[]; error?: string }> {
    const st = await state();
    if (!st.installed) return { error: 'not_installed' };
    const known = st.rigs.find(r => r.name === name);
    if (!known) return { error: st.daemon.state === 'running' ? 'unknown_rig' : 'daemon_stopped' };
    const hit = perms.get(known.id);
    if (hit && now() - hit.at < PERMISSIONS_TTL_MS) return hit.read;
    const read = (async () => {
      const policy = (await specOf(known.name, known.id))?.policy;
      const seats: RigSeatPermission[] = new Array(known.nodes.length);
      let next = 0;
      const worker = async () => {
        for (let i = next++; i < known.nodes.length; i = next++) {
          const n = known.nodes[i]!, base = { logicalId: n.logicalId, session: n.session };
          const r = await run(['seat', 'status', n.session, '--json'], STATUS_MS);
          const one = r.code === 0 ? readSeatPermission(parse(r.stdout)) : undefined;
          seats[i] = one ? { ...base, ...one } : { ...base, error: r.code === null ? 'not_installed' : r.code === 0 ? 'failed' : failure(r) };
        }
      };
      await Promise.all(Array.from({ length: Math.min(PERMISSIONS_PARALLEL, known.nodes.length) }, worker));
      return { ...(policy ? { policy } : {}), seats };
    })();
    perms.set(known.id, { at: now(), read });
    return read;
  }

  async function queue(name: string): Promise<{ rows: RigRow[]; truncated: boolean; error?: string }> {
    const none = (error: string) => ({ rows: [], truncated: false, error });
    const st = await state();
    if (!st.installed) return none('not_installed');
    if (!st.rigs.some(r => r.name === name)) return none(st.daemon.state === 'running' ? 'unknown_rig' : 'daemon_stopped');
    const live = await http(QUEUE_PATH).then(raw => readQueue(raw, name, new Date(now()).toISOString()), () => undefined);
    return live ?? none('failed');
  }

  async function closed(name: string): Promise<{ rows: RigRow[]; error?: string }> {
    const none = (error: string) => ({ rows: [], error });
    const st = await state();
    if (!st.installed) return none('not_installed');
    if (!st.rigs.some(r => r.name === name)) return none(st.daemon.state === 'running' ? 'unknown_rig' : 'daemon_stopped');
    const live = await http(closedPath(name)).then(raw => readQueue(raw, name, new Date(now()).toISOString()), () => undefined);
    return live ? { rows: live.rows.slice(0, RIG_QUEUE_CLOSED_MAX) } : none('failed');
  }

  async function routing(): Promise<{ entries: RigRoutingEntry[]; error?: string }> {
    const st = await state();
    if (!st.installed) return { entries: [], error: 'not_installed' };
    if (st.daemon.state !== 'running') return { entries: [], error: 'daemon_stopped' };
    const live = await http(ROUTING_PATH).then(readRouting, () => undefined);
    return live ? { entries: live } : { entries: [], error: 'failed' };
  }

  const peek = (): OpenRigState | undefined => seen;

  const writeRole = async (text: string) => {
    const r = await writeCoordinatorRole({ rigsDir, rolePath: ROLE_PATH, text });
    if (!r.ok) log(`openrig: coordinator role not written (${r.error})`);
    return r;
  };
  return { state, peek, act: (action, opts) => act(action, opts), exclusive, specs, launch, reseat, roles, role, roleFile, duplicateRole, writeRole, row, graph, snapshots, permissions, queue, closed, routing };
}

/** A seat's permissions from `rig seat status <session> --json` (`permissions.effective.{effectiveMode, source, launchPosture}`,
 *  `permissions.selectionState`, `permissions.account.summary`; not a contract): what is there as text, the rest left out.
 *  Undefined when there is no `permissions` object. */
export function readSeatPermission(raw: unknown): Pick<RigSeatPermission, 'mode' | 'source' | 'posture' | 'selection' | 'summary' | 'policy' | 'policySource'> | undefined {
  const p = obj(obj(raw).permissions);
  if (Object.keys(p).length === 0) return undefined;
  const eff = obj(p.effective), mode = str(eff.effectiveMode), source = str(eff.source), posture = str(eff.launchPosture), selection = str(p.selectionState), summary = str(obj(p.account).summary);
  // No structured field: OpenRig's `account.source` says whose policy applies, and its summary sentence « …, from the member's policy builtin:standard… » names it.
  const policySource = str(obj(p.account).source);
  const policy = policySource === 'member_policy' ? /from the member's policy (builtin:[a-z]+|none)\b/.exec(summary ?? '')?.[1] : undefined;
  return { ...(mode ? { mode } : {}), ...(source ? { source } : {}), ...(posture ? { posture } : {}), ...(selection ? { selection } : {}), ...(summary ? { summary } : {}), ...(policy ? { policy } : {}), ...(policySource ? { policySource } : {}) };
}

/** The snapshots of `GET /api/rigs/<id>/snapshots` (`[{ id, rigId, kind, status, createdAt, data }]`, not a contract): only
 *  `id`, `kind`, `status` and `createdAt` are kept (`data` is heavy), the newest first, `RIG_SNAPSHOTS_MAX` of them.
 *  Undefined when it is not an array. */
export function readSnapshots(raw: unknown): RigSnapshot[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: RigSnapshot[] = [];
  for (const s of raw.map(obj)) {
    const id = str(s.id), kind = str(s.kind), status = str(s.status), createdAt = str(s.createdAt);
    if (id && kind && status && createdAt) out.push({ id, kind, status, createdAt });
  }
  return newestFirst(out);
}

/** The text of `rig snapshot list <rig>` (`ID  Kind  Status  Created`, a row per snapshot, `Created` as `2026-11-08 14:54:01`):
 *  rows that do not have that shape (the header, a « no snapshots » line) are skipped. */
export function readSnapshotTable(text: string): RigSnapshot[] {
  const out: RigSnapshot[] = [];
  for (const line of text.split('\n')) {
    const m = /^\s*([0-9A-Z]{26})\s+(\S+)\s+(\S+)\s+(\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d\S*)\s*$/.exec(line);
    if (m) out.push({ id: m[1]!, kind: m[2]!, status: m[3]!, createdAt: m[4]! });
  }
  return newestFirst(out);
}

/** Newest first (`createdAt` reads in time order as text), the most recent `RIG_SNAPSHOTS_MAX`; ties keep OpenRig's order. */
const newestFirst = (all: RigSnapshot[]): RigSnapshot[] =>
  all.map((s, i) => ({ s, i })).sort((a, b) => (a.s.createdAt < b.s.createdAt ? 1 : a.s.createdAt > b.s.createdAt ? -1 : a.i - b.i)).map(x => x.s).slice(0, RIG_SNAPSHOTS_MAX);

/** A rig's topology from the daemon's `GET /api/rigs/<id>/graph` (`{ nodes, edges }`, not a contract): the `podGroup` nodes are the
 *  pods, the `rigNode` ones the seats (`data.logicalId`), and an edge's `source` / `target` are node ids, told back as `logicalId`.
 *  Undefined when it is not that shape. */
export function readGraph(raw: unknown): RigGraph | undefined {
  const j = obj(raw);
  if (!Array.isArray(j.nodes) || !Array.isArray(j.edges)) return undefined;
  const pods: RigGraph['pods'] = [], seats: RigGraphSeat[] = [], logical = new Map<string, string>();
  for (const n of j.nodes.map(obj)) {
    const d = obj(n.data), id = str(n.id), lid = str(d.logicalId);
    if (n.type === 'podGroup') { const ns = str(d.podNamespace) ?? lid; if (ns) pods.push({ id: ns, label: str(d.podLabel) ?? ns }); continue; }
    if (n.type !== 'rigNode' || !id || !lid) continue;
    logical.set(id, lid);
    const pod = str(d.podNamespace) ?? lid.split('.')[0]!, role = str(d.resolvedSpecName), model = str(d.model), session = str(d.canonicalSessionName);
    seats.push({ logicalId: lid, pod, ...(role ? { role } : {}), runtime: str(d.runtime) ?? 'unknown', ...(model ? { model } : {}), status: str(d.status) ?? 'unknown',
      ...(session ? { session } : {}), attention: d.needsAttention === true, ...(typeof d.contextUsedPercentage === 'number' ? { context: d.contextUsedPercentage } : {}) });
  }
  const links: RigLink[] = [];
  for (const e of j.edges.map(obj)) {
    const from = logical.get(str(e.source) ?? ''), to = logical.get(str(e.target) ?? ''), kind = str(e.label);
    if (from && to && kind) links.push({ from, to, kind });
  }
  return { pods, seats, links };
}

/** The same from `rig spec show <id> --json` (the fallback, where nothing is said of state or context): `pods[].members[]` as
 *  `pod.member`, `pods[].edges[]` told with their pod's prefix, and the top-level `edges[]` (already `pod.member`). */
export function graphFromSpec(raw: unknown): RigGraph | undefined {
  const j = obj(raw);
  if (!Array.isArray(j.pods)) return undefined;
  const pods: RigGraph['pods'] = [], seats: RigGraphSeat[] = [], links: RigLink[] = [];
  const link = (e: unknown, prefix: string) => { const x = obj(e), from = str(x.from), to = str(x.to), kind = str(x.kind); if (from && to && kind) links.push({ from: prefix + from, to: prefix + to, kind }); };
  for (const p of j.pods.map(obj)) {
    const id = str(p.id);
    if (!id) continue;
    pods.push({ id, label: str(p.label) ?? id });
    for (const m of (Array.isArray(p.members) ? p.members : []).map(obj)) {
      const mid = str(m.id), model = str(m.model);
      if (mid) seats.push({ logicalId: `${id}.${mid}`, pod: id, runtime: str(m.runtime) ?? 'unknown', ...(model ? { model } : {}), status: 'unknown', attention: false });
    }
    for (const e of Array.isArray(p.edges) ? p.edges : []) link(e, `${id}.`);
  }
  for (const e of Array.isArray(j.edges) ? j.edges : []) link(e, '');
  return { pods, seats, links };
}

/** How long a row's read is reused: under the fronts' 30 s cadence, so a card is never more than one cadence late. */
export const ROW_TTL_MS = RIG_ROW_REFRESH_MS / 2;
const ROWS_MAX = 500;

/** A row from `rig queue show <id> --json`; undefined when it is not one. */
export function readRow(output: string, at: string): RigRow | undefined {
  return rowFrom(parse(output), at);
}

/** A row from one queue record (`rig queue show --json`, or an item of `GET /api/queue/list`: same fields); undefined when it is not one.
 *  `needsInput` (`waiting.liveness.needsInput`) only when a prompt waits. */
export function rowFrom(record: unknown, at: string): RigRow | undefined {
  const j = obj(record);
  const id = str(j.qitemId), state = str(j.state), from = str(j.sourceSession), to = str(j.destinationSession), createdAt = str(j.tsCreated);
  if (!id || !state || from === null || to === null || !createdAt || !QitemIdSchema.safeParse(id).success) return undefined;
  const summary = str(j.summary), handedOffTo = str(j.handedOffTo), blockedOn = str(j.blockedOn), claimedAt = str(j.claimedAt);
  const input = obj(obj(obj(j.waiting).liveness).needsInput), count = typeof input.count === 'number' && Number.isInteger(input.count) ? input.count : 0;
  return { id, state, from, to, createdAt, updatedAt: str(j.tsUpdated) ?? createdAt, at,
    ...(summary ? { summary } : {}), ...(handedOffTo ? { handedOffTo } : {}), ...(blockedOn ? { blockedOn } : {}), ...(claimedAt ? { claimedAt } : {}),
    ...(count > 0 ? { needsInput: { count, reason: str(input.reason) } } : {}) };
}

/** How many open rows Ledge asks OpenRig for; a list that long may have older rows left out. */
const QUEUE_LIMIT = 100;
const QUEUE_PATH = `/api/queue/list?state=pending,in-progress,blocked&limit=${QUEUE_LIMIT}`;

/** A rig's rows out of `GET /api/queue/list` (a JSON array in an order OpenRig does not specify; `rig=` does not filter there, so Ledge does):
 *  those whose destination or source session ends with `@<rig>`, newest `updatedAt` first (ties keep OpenRig's order). `truncated`: the raw list had `QUEUE_LIMIT` items. Undefined when it is not a list. */
export function readQueue(raw: unknown, rig: string, at: string): { rows: RigRow[]; truncated: boolean } | undefined {
  if (!Array.isArray(raw)) return undefined;
  const suffix = `@${rig}`, rows: RigRow[] = [];
  for (const item of raw) {
    const row = rowFrom(item, at);
    if (row && (row.to.endsWith(suffix) || row.from.endsWith(suffix))) rows.push(row);
  }
  const time = (r: RigRow) => { const t = Date.parse(r.updatedAt); return Number.isNaN(t) ? -Infinity : t; };
  rows.sort((a, b) => time(b) - time(a)); // stable: ties keep OpenRig's order
  return { rows, truncated: raw.length >= QUEUE_LIMIT };
}

/** A rig's closed rows, newest first: `rig=` keeps the rows naming it on OpenRig 0.7.10; `readQueue` filters again for an older one that ignores it. */
const closedPath = (rig: string): string =>
  `/api/queue/list?state=${RIG_CLOSED_STATES.join(',')}&rig=${encodeURIComponent(rig)}&sort=updated&compact=1&limit=${RIG_QUEUE_CLOSED_MAX}`;
const ROUTING_PATH = `/api/queue/recent-transitions?scope=instance&limit=${RIG_ROUTING_MAX}`;

/** The routing steps out of `GET /api/queue/recent-transitions` (an array, oldest first); an item without its row, time, actor or change is
 *  left out. Undefined when it is not a list. */
export function readRouting(raw: unknown): RigRoutingEntry[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: RigRoutingEntry[] = [];
  for (const item of raw) {
    const j = obj(item);
    const qitem = str(j.qitemId), at = str(j.ts), seat = str(j.actorSession), change = str(j.change), summary = str(j.summary);
    if (!qitem || !at || !seat || !change) continue;
    out.push({ qitem, at, seat, change, rig: str(j.rig) ?? '', ...(summary ? { summary } : {}) });
  }
  return out.slice(-RIG_ROUTING_MAX);
}
