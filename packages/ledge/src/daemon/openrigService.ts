import { execFile, spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { mkdir, readFile, readlink, realpath, rename, writeFile } from 'node:fs/promises';
import { connect } from 'node:net';
import { homedir } from 'node:os';
import { delimiter, dirname, join, sep } from 'node:path';
import { log } from '../log.js';
import { paths } from '../paths.js';

/**
 * Ledge's files for OpenRig's unit: its flags (`OPENRIG_DAEMON_FLAGS`), the last boot whose rigs were restored, and the empty
 * file that is there while an update (#164) has OpenRig stopped, with its package or its data not to be used.
 */
export const openrigFiles = () => ({ flags: join(paths().dir, 'openrig', 'daemon.env'), restored: join(paths().dir, 'openrig', 'restored-boot'), updating: join(paths().dir, 'openrig', 'updating') });

/**
 * #161: OpenRig's daemon is never a child of Ledge's. Ledge's unit has `KillMode=control-group`: anything it starts dies
 * with it on an update or a restart, and inherits its `TMUX` (OpenRig would drive Ledge's tmux). The daemon runs in its
 * own user unit, `openrig-daemon.service`, which `ledge setup` writes and enables; without it, in a scope of its own
 * (`systemd-run --user --scope`), else in a session of its own (`setsid`), always without `TMUX`. The proxy is kept (the
 * daemon and `rig` may reach out, behind a corporate proxy too), with the loopback addresses in `no_proxy`, so that
 * OpenRig's own API on 127.0.0.1 never goes through it.
 */

export const OPENRIG_UNIT = 'openrig-daemon.service';
/** The variables `rig` and OpenRig's daemon never get: the daemon hands its environment to its tmux server and every seat. */
export const OPENRIG_UNSET = ['TMUX', 'TMUX_PANE'] as const;
/** The proxy variables: when one is set, the loopback addresses go into `no_proxy` and `NO_PROXY` (`withLoopbackNoProxy`). */
const PROXY_VARS = ['http_proxy', 'https_proxy', 'all_proxy', 'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY'];
/** What never goes through a proxy: OpenRig's API and Ledge's both listen there. */
export const LOOPBACK_NO_PROXY = ['127.0.0.1', 'localhost', '::1'] as const;
/** The variable of the unit's environment file that carries `rig daemon start`'s flags (`--no-kernel`). */
export const FLAGS_VAR = 'OPENRIG_DAEMON_FLAGS';
/** OpenRig's default port, when its `daemon.json` names none. */
export const OPENRIG_PORT = 7433;
/** The script OpenRig's daemon runs (`node …/@openrig/cli/daemon/dist/index.js`), as the end of its `argv[1]`. */
const DAEMON_SCRIPT = '/@openrig/cli/daemon/dist/index.js';

/**
 * Whether a process's arguments are OpenRig's daemon: its script is `argv[1]`. Only there: a Claude seat's command line
 * names that path too (in its `--settings` permissions), and must not count as a daemon.
 */
export const isOpenrigDaemon = (argv: readonly string[]): boolean => (argv[1] ?? '').endsWith(DAEMON_SCRIPT);

/** `no_proxy` with the loopback addresses added, keeping what it held (`,`-separated, compared case-insensitively). */
export function mergeNoProxy(value: string | undefined): string {
  const items = (value ?? '').split(',').map(s => s.trim()).filter(Boolean);
  const have = new Set(items.map(s => s.toLowerCase()));
  return [...items, ...LOOPBACK_NO_PROXY.filter(a => !have.has(a))].join(',');
}

/** `env` with the loopback addresses merged into `no_proxy` and `NO_PROXY` when a proxy is set; untouched otherwise. */
export function withLoopbackNoProxy(env: Readonly<Record<string, string | undefined>>): Record<string, string | undefined> {
  if (!PROXY_VARS.some(k => env[k]?.trim())) return { ...env };
  return { ...env, no_proxy: mergeNoProxy(env.no_proxy ?? env.NO_PROXY), NO_PROXY: mergeNoProxy(env.NO_PROXY ?? env.no_proxy) };
}

/** `base` without `OPENRIG_UNSET`, the loopback kept off any proxy, `dir` (rig's folder: `rig` is `#!/usr/bin/env node`) first on the PATH. */
export function cleanRigEnv(base: NodeJS.ProcessEnv, dir: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = withLoopbackNoProxy({ ...base, PATH: [dir, ...(base.PATH ?? '').split(delimiter).filter(p => p && p !== dir)].join(delimiter) });
  for (const k of OPENRIG_UNSET) delete env[k];
  return env;
}

/** A unit argument: `%` doubled (a specifier), quoted when it holds a space. */
const unitArg = (s: string): string => { const v = s.replace(/%/g, '%%'); return /[\s"\\]/.test(v) ? `"${v.replace(/[\\"]/g, c => `\\${c}`)}"` : v; };
const environmentLine = (k: string, v: string) => `Environment="${k}=${v.replace(/[\\"]/g, c => `\\${c}`).replace(/%/g, '%%')}"`;

/** The unit's line that keeps systemd from starting OpenRig while `updatingFile` is there (a path here is taken as it is: only `%` is special). */
export const updatingCondition = (updatingFile: string): string => `ConditionPathExists=!${updatingFile.replace(/%/g, '%%')}`;

/**
 * The user unit that runs OpenRig's daemon. `rig daemon start` spawns the daemon, waits until it listens, then exits:
 * `Type=forking`, so the unit is active while the daemon lives and inactive once it is gone (a `start` then starts it
 * again; `oneshot` + `RemainAfterExit` would stay « active » over a dead daemon and turn every `start` into nothing).
 * `KillMode=process`: a stop ends the daemon only (after `rig daemon stop`'s own drain), nothing it may have left in the
 * unit. Before the start, Ledge archives a `daemon.json` proven stale (a WSL reboot leaves one: rig then refuses to start);
 * after it, the first start of a boot brings back the rigs that were running (`rig start --last`). Both are `-`: a Ledge
 * gone or failing never keeps OpenRig from starting. `flagsFile` holds `OPENRIG_DAEMON_FLAGS`, written by Ledge before each
 * start (`--no-kernel` when the coordinator receives); the boot start uses the last one written. `network` holds the network
 * variables of Ledge's own unit, the loopback merged into `no_proxy`: OpenRig reaches out the way Ledge does. `updatingFile`: while
 * it is there the unit does not start, at boot either (`systemctl start` then exits 0 without starting anything).
 */
export function openrigUnit(o: { rigDir: string; node: string; script: string; home: string; path?: string; flagsFile: string; restoredFile: string; updatingFile: string; network?: Array<[string, string]> }): string {
  const rig = join(o.rigDir, 'rig');
  const net = withLoopbackNoProxy(Object.fromEntries(o.network ?? []));
  const network = Object.entries(net).flatMap(([k, v]) => (v !== undefined && /^[A-Za-z_]+$/.test(k) && !/[\r\n]/.test(v) ? [`${environmentLine(k, v)}\n`] : [])).join('');
  const path = [o.rigDir, ...(o.path ?? '/usr/local/bin:/usr/bin:/bin').split(delimiter).filter(p => p && p !== o.rigDir)].join(delimiter);
  const ledge = `${unitArg(o.node)} ${unitArg(o.script)} openrig-service`;
  return `[Unit]
Description=OpenRig daemon (installed by ledge setup)
${updatingCondition(o.updatingFile)}

[Service]
Type=forking
WorkingDirectory=${unitArg(o.home)}
${environmentLine('PATH', path)}
${network}EnvironmentFile=-${unitArg(o.flagsFile)}
UnsetEnvironment=${OPENRIG_UNSET.join(' ')}
ExecStartPre=-${ledge} pre
ExecStart=${unitArg(rig)} daemon start $${FLAGS_VAR}
ExecStartPost=-${ledge} post ${unitArg(o.restoredFile)}
ExecStop=-${unitArg(rig)} daemon stop
KillMode=process
TimeoutStartSec=150
TimeoutStopSec=30

[Install]
WantedBy=default.target
`;
}

/** The environment file's text for `rig daemon start`'s flags (only flags Ledge's plans give: no quoting needed). */
export const flagsFileText = (flags: string[]): string => `${FLAGS_VAR}=${flags.filter(f => /^--[a-z-]+$/.test(f)).join(' ')}\n`;

// ---- Stale daemon.json ----------------------------------------------------------------------------------------------

/** What is known of a `daemon.json` and of the machine when deciding whether it is stale. */
export interface RecordFacts {
  /** The parsed `daemon.json`; undefined when there is none. */
  record: unknown;
  /** When this machine booted (ms since the epoch). */
  bootTimeMs?: number;
  /** This process's pid namespace (`readlink /proc/self/ns/pid`, `pid:[4026532443]`). */
  pidNamespace?: string;
  /** Whether the record's pid is a live process in this namespace. */
  pidAlive: boolean;
  /** Whether something answers on the record's port (an unknown answer counts as in use). */
  portInUse: boolean;
  /** Whether an OpenRig daemon process runs on this machine. */
  daemonRunning: boolean;
}
export type StaleVerdict = { stale: true; reason: 'boot' | 'namespace' } | { stale: false; reason: 'none' | 'unreadable' | 'live' | 'unproven' };

/**
 * Whether a `daemon.json` is proven stale, so that it may be archived: nothing listens on its port, no OpenRig daemon runs,
 * and either the machine booted after its `startedAt`, or its pid is gone from its namespace while that namespace is ours.
 * Anything short of that proof leaves it alone: archiving the record of a live daemon would orphan it.
 */
export function staleVerdict(f: RecordFacts): StaleVerdict {
  if (f.record === undefined) return { stale: false, reason: 'none' };
  const r = f.record && typeof f.record === 'object' && !Array.isArray(f.record) ? f.record as Record<string, unknown> : null;
  if (!r || typeof r.pid !== 'number') return { stale: false, reason: 'unreadable' };
  if (f.portInUse || f.daemonRunning) return { stale: false, reason: 'live' };
  const started = typeof r.startedAt === 'string' ? Date.parse(r.startedAt) : NaN;
  if (f.bootTimeMs !== undefined && Number.isFinite(started) && f.bootTimeMs > started) return { stale: true, reason: 'boot' };
  if (typeof r.pidNamespace === 'string' && f.pidNamespace !== undefined && r.pidNamespace === f.pidNamespace && !f.pidAlive) return { stale: true, reason: 'namespace' };
  return { stale: false, reason: 'unproven' };
}

/** The archive's name: `daemon.json.stale-before-boot-<yyyymmdd>`, then `-<hhmmss>`, then a counter, never an existing one. */
export function archiveName(at: Date, exists: (name: string) => boolean): string {
  const p = (n: number) => String(n).padStart(2, '0');
  const day = `daemon.json.stale-before-boot-${at.getFullYear()}${p(at.getMonth() + 1)}${p(at.getDate())}`;
  const time = `${day}-${p(at.getHours())}${p(at.getMinutes())}${p(at.getSeconds())}`;
  for (const name of [day, time]) if (!exists(name)) return name;
  for (let i = 2; ; i++) if (!exists(`${time}-${i}`)) return `${time}-${i}`;
}

/** The machine's boot time from `/proc/stat`'s `btime` (seconds), in ms. */
export const bootTimeOf = (procStat: string): number | undefined => { const m = /^btime\s+(\d+)/m.exec(procStat); return m ? Number(m[1]) * 1000 : undefined; };

/** Whether something accepts a connection on 127.0.0.1:`port`; anything but a refusal counts as in use. */
export function portInUse(port: number, timeoutMs = 1_000): Promise<boolean> {
  return new Promise(resolve => {
    const s = connect({ host: '127.0.0.1', port });
    const done = (v: boolean) => { s.destroy(); resolve(v); };
    s.setTimeout(timeoutMs, () => done(true));
    s.once('connect', () => done(true));
    s.once('error', e => done((e as NodeJS.ErrnoException).code !== 'ECONNREFUSED'));
  });
}

/** The pids of `/proc` (this namespace), this process left out. */
const procPids = (): string[] => { try { return readdirSync('/proc').filter(d => /^\d+$/.test(d) && d !== String(process.pid)); } catch { return []; } };
const argvOf = (pid: string): Promise<string[]> => readFile(`/proc/${pid}/cmdline`, 'utf8').then(s => s.split('\0').filter(Boolean)).catch(() => []);

/** An OpenRig daemon process: its script, which tells its package, the OpenRig home it uses (absent when it cannot be read), and when it started (`startOf`). */
export interface OpenRigProcess { pid: string; script: string; home?: string; started?: string }
interface ProcReads { argv?: (pid: string) => Promise<string[]>; environ?: (pid: string) => Promise<Record<string, string>>; started?: (pid: string) => Promise<string | undefined> }
/** When a process started, in the kernel's ticks since boot: with its pid, it names one process. The name before it may hold anything, `)` included. */
const startOf = (pid: string): Promise<string | undefined> => readFile(`/proc/${pid}/stat`, 'utf8').then(s => s.slice(s.lastIndexOf(')') + 2).split(' ')[19], () => undefined);
const environOf = (pid: string): Promise<Record<string, string>> => readFile(`/proc/${pid}/environ`, 'utf8').then(s => Object.fromEntries(s.split('\0').map(l => [l.slice(0, Math.max(0, l.indexOf('='))), l.slice(l.indexOf('=') + 1)])));

/** OpenRig's daemon processes, each with its package and home: a machine may run several (another home, another install). */
export async function openrigDaemons(io: ProcReads & { pids?: () => string[] } = {}): Promise<OpenRigProcess[]> {
  const pids = (io.pids ?? procPids)(), argv = io.argv ?? argvOf, environ = io.environ ?? environOf;
  const found: OpenRigProcess[] = [];
  for (const pid of pids) {
    const args = await argv(pid);
    if (!isOpenrigDaemon(args)) continue;
    const env = await environ(pid).catch(() => ({} as Record<string, string>));
    const home = env.OPENRIG_HOME || (env.HOME ? join(env.HOME, '.openrig') : undefined);
    const started = await (io.started ?? startOf)(pid);
    found.push({ pid, script: args[1]!, ...(home ? { home } : {}), ...(started ? { started } : {}) });
  }
  return found;
}

/**
 * Sends `signal` to the daemon `p`, once its pid is read again to be the same process (its start, its script, its home): between
 * a scan and a signal, a pid can become a seat's. False when it is not, or cannot be told, or is gone.
 */
export async function signalDaemon(p: OpenRigProcess, signal: 'SIGTERM' | 'SIGKILL', io: ProcReads & { kill?: (pid: number, signal: 'SIGTERM' | 'SIGKILL') => void } = {}): Promise<boolean> {
  const [now] = await openrigDaemons({ ...io, pids: () => [p.pid] });
  if (!now?.started || now.started !== p.started || now.script !== p.script || !now.home || now.home !== p.home) return false;
  try { (io.kill ?? process.kill)(Number(p.pid), signal); } catch { return false; }
  log(`openrig: ${signal} sent to pid ${p.pid} (${p.script})`);
  return true;
}

/** How long a daemon has to end after each signal; it gives its own clean stop 10 s. */
export const END_SIGNALS = [['SIGTERM', 15_000], ['SIGKILL', 5_000]] as const;
/** Whether the process runs from the package at `packageDir`. */
export const runsFrom = (p: OpenRigProcess, packageDir: string): boolean => p.script.startsWith(packageDir + sep);
export const pidsOf = (left: OpenRigProcess[]): string => `pid ${left.map(p => p.pid).join(', ')}`;

/** The pids of OpenRig's daemon processes (`isOpenrigDaemon`). */
export async function openrigDaemonPids(io: { pids?: () => string[]; argv?: (pid: string) => Promise<string[]> } = {}): Promise<string[]> {
  const pids = (io.pids ?? procPids)(), argv = io.argv ?? argvOf;
  const found: string[] = [];
  for (const pid of pids) if (isOpenrigDaemon(await argv(pid))) found.push(pid);
  return found;
}

/** Real facts about `<openrigHome>/daemon.json`; `undefined` record when there is none. */
export async function recordFacts(openrigHome: string): Promise<RecordFacts> {
  const raw = await readFile(join(openrigHome, 'daemon.json'), 'utf8').catch(() => null);
  let record: unknown;
  if (raw !== null) { try { record = JSON.parse(raw); } catch { record = null; } }
  const r = record && typeof record === 'object' ? record as Record<string, unknown> : {};
  const port = typeof r.port === 'number' ? r.port : OPENRIG_PORT;
  const [stat, ns, inUse, daemons] = await Promise.all([
    readFile('/proc/stat', 'utf8').catch(() => ''), readlink('/proc/self/ns/pid').catch(() => undefined),
    record === undefined ? Promise.resolve(false) : portInUse(port), record === undefined ? Promise.resolve([]) : openrigDaemonPids()
  ]);
  return { record, bootTimeMs: bootTimeOf(stat), pidNamespace: ns, pidAlive: typeof r.pid === 'number' && existsSync(`/proc/${r.pid}`), portInUse: inUse, daemonRunning: daemons.length > 0 };
}

/**
 * Archives `<openrigHome>/daemon.json` when it is proven stale (`staleVerdict`); touches nothing otherwise. Returns the
 * archive's path, or null. Never throws.
 */
export async function archiveStaleRecord(openrigHome: string, deps: { facts?: (home: string) => Promise<RecordFacts>; now?: () => Date } = {}): Promise<string | null> {
  try {
    const verdict = staleVerdict(await (deps.facts ?? recordFacts)(openrigHome));
    if (!verdict.stale) return null;
    const to = join(openrigHome, archiveName((deps.now ?? (() => new Date()))(), n => existsSync(join(openrigHome, n))));
    await rename(join(openrigHome, 'daemon.json'), to);
    log(`openrig: daemon.json stale (${verdict.reason === 'boot' ? 'written before this boot' : 'its pid is gone'}), archived as ${to}`);
    return to;
  } catch (e) {
    log(`openrig: stale daemon.json not checked: ${(e as Error).message}`);
    return null;
  }
}

// ---- Starting and stopping -------------------------------------------------------------------------------------------

export type ExecResult = { code: number | null; stdout: string; stderr: string };
/** Runs `file args` without a shell; `code` null when it could not start. Never throws. */
export type Exec = (file: string, args: string[], opts: { env: NodeJS.ProcessEnv; cwd?: string; timeoutMs: number }) => Promise<ExecResult>;

export const execFileRun: Exec = (file, args, opts) => new Promise(res => {
  execFile(file, args, { env: opts.env, cwd: opts.cwd, timeout: opts.timeoutMs, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
    const code = !err ? 0 : (err as NodeJS.ErrnoException).code === 'ENOENT' ? null : typeof err.code === 'number' ? err.code : 1;
    res({ code, stdout: String(stdout), stderr: String(stderr) || (err && code !== 0 ? err.message : '') });
  });
});

/** How OpenRig's daemon is started here: its unit, a scope of its own, or a session of its own. */
export type Supervisor = 'unit' | 'scope' | 'setsid';

/** The supervisor: the unit when it is installed and the user's systemd answers, a scope when only systemd does, else setsid. */
export function supervisorOf(o: { unitInstalled: boolean; userSystemd: boolean }): Supervisor {
  return o.userSystemd ? (o.unitInstalled ? 'unit' : 'scope') : 'setsid';
}

/** One command of a start or a stop. */
export interface Step { file: string; args: string[] }

/** The command that starts the daemon with `flags`, under `sup`. `rig` is `<rigDir>/rig`; `stamp` names the scope. */
export function startStep(sup: Supervisor, rigDir: string, flags: string[], stamp: number): Step {
  const rig = join(rigDir, 'rig');
  if (sup === 'unit') return { file: 'systemctl', args: ['--user', 'start', OPENRIG_UNIT] };
  if (sup === 'scope') return { file: 'systemd-run', args: ['--user', '--scope', '--quiet', '--collect', `--unit=openrig-daemon-${stamp}`, '--', rig, 'daemon', 'start', ...flags] };
  return { file: 'setsid', args: ['-w', rig, 'daemon', 'start', ...flags] };
}

/** The command that stops the daemon under `sup`; `rig daemon stop` itself otherwise (a client: it starts nothing). */
export function stopStep(sup: Supervisor, rigDir: string): Step {
  return sup === 'unit' ? { file: 'systemctl', args: ['--user', 'stop', OPENRIG_UNIT] } : { file: join(rigDir, 'rig'), args: ['daemon', 'stop'] };
}

/**
 * The daemon's start and stop as Ledge runs them. `start(flags)` leaves a daemon that already runs as it is (one started
 * before the unit, in a scope or by hand: the unit's own start would fail on it), else archives a stale `daemon.json`, then
 * starts the daemon outside Ledge (`startStep`). Through the unit, it first marks this boot as restored: the unit's
 * post-start restore is for a start at boot, and Ledge's own plan says whether to restore (`rig start --last`) or not.
 * `stop()` stops it (`stopStep`), then ends what the unit left (a daemon started before it, in a scope; one whose start hung,
 * which it forgot at its time limit). One that `daemon.json` names: `rig daemon stop`. One it does not name is a start that never
 * ended: signals only. `rig daemon stop` would mark its reservation (`daemon-start.lock`) as kept, and lift that only after a clean
 * shutdown, which a hung one does not make: no start would be allowed until the PC restarts. Left unmarked, the next start clears
 * it by itself. The answer is whether a daemon of this home still lives, not the commands' exit codes.
 */
export interface DaemonControl {
  start(flags: string[]): Promise<ExecResult>;
  stop(): Promise<ExecResult>;
}

export interface DaemonControlDeps {
  env: () => Promise<NodeJS.ProcessEnv>;
  findRig: (env: NodeJS.ProcessEnv) => string | null;
  /** Whether OpenRig's daemon runs (`rig status --json` read by Ledge). */
  running: () => Promise<boolean>;
  /** The machine's OpenRig daemons, for tests: a start that hangs has a process, and is not `running`. */ daemons?: () => Promise<OpenRigProcess[]>;
  signal?: typeof signalDaemon;
  /** The package `rig` of this folder runs from, for tests. */ packageOf?: (rigDir: string) => Promise<string | null>;
  /** The pid `daemon.json` names, for tests. */ recordedPid?: () => Promise<number | undefined>;
  sleep?: (ms: number) => Promise<void>;
  exec?: Exec;
  exists?: (p: string) => boolean;
  writeFile?: (p: string, text: string) => Promise<void>;
  archive?: (openrigHome: string) => Promise<string | null>;
  home?: string;
  openrigHome?: string;
  unitPath?: string;
  /** The unit's environment file (`OPENRIG_DAEMON_FLAGS`). */
  flagsFile: string;
  /** The file of the last boot whose rigs were restored (`openrigFiles().restored`), read by the unit's `post`. */
  restoredFile?: string;
  /** The file that is there while an update has OpenRig stopped (`openrigFiles().updating`): no start then, by the unit or otherwise. */
  updatingFile?: string;
  /** This boot's id (`/proc/sys/kernel/random/boot_id`); empty when unknown. */
  bootId?: () => Promise<string>;
  now?: () => number;
}

const START_MS = 150_000, STOP_MS = 60_000, POLL_MS = 200;
const packageOfRig = (rigDir: string): Promise<string | null> => realpath(join(rigDir, 'rig')).then(rig => dirname(dirname(rig)), () => null);
async function pidInRecord(openrigHome: string): Promise<number | undefined> {
  try { const pid = (JSON.parse(await readFile(join(openrigHome, 'daemon.json'), 'utf8')) as { pid?: unknown } | null)?.pid; return typeof pid === 'number' ? pid : undefined; } catch { return undefined; }
}
const readBootId = (): Promise<string> => readFile('/proc/sys/kernel/random/boot_id', 'utf8');

export function createDaemonControl(d: DaemonControlDeps): DaemonControl {
  const exec = d.exec ?? execFileRun, exists = d.exists ?? existsSync, now = d.now ?? Date.now;
  const home = d.home ?? homedir();
  const openrigHome = d.openrigHome ?? process.env.OPENRIG_HOME ?? join(home, '.openrig');
  const unitPath = d.unitPath ?? join(home, '.config', 'systemd', 'user', OPENRIG_UNIT);
  const write = d.writeFile ?? (async (p: string, text: string) => { await mkdir(dirname(p), { recursive: true }); await writeFile(p, text); });
  const supervisor = (env: NodeJS.ProcessEnv): Supervisor => {
    const runtime = env.XDG_RUNTIME_DIR ?? (typeof process.getuid === 'function' ? `/run/user/${process.getuid()}` : '');
    return supervisorOf({ unitInstalled: exists(unitPath), userSystemd: !!runtime && exists(join(runtime, 'systemd', 'private')) });
  };
  const notInstalled: ExecResult = { code: null, stdout: '', stderr: 'rig: command not found' };
  const runStep = (s: Step, env: NodeJS.ProcessEnv, dir: string, timeoutMs: number) => exec(s.file, s.args, { env: cleanRigEnv(env, dir), cwd: home, timeoutMs });

  const daemons = d.daemons ?? openrigDaemons, signal = d.signal ?? signalDaemon, sleep = d.sleep ?? ((ms: number) => new Promise<void>(r => setTimeout(r, ms)));
  /** This home's daemons. */
  const ours = async (): Promise<OpenRigProcess[]> => (await daemons()).filter(p => p.home === openrigHome);
  /** Ends the daemons of this home and of `rig`'s package that `daemon.json` does not name. */
  async function endUnrecorded(rigDir: string): Promise<void> {
    const packageDir = await (d.packageOf ?? packageOfRig)(rigDir);
    if (!packageDir) return;
    const recorded = String(await (d.recordedPid ?? (() => pidInRecord(openrigHome)))());
    const left = async () => (await ours()).filter(p => p.pid !== recorded && runsFrom(p, packageDir));
    for (const [name, ms] of END_SIGNALS) {
      const found = await left();
      if (!found.length) return;
      for (const p of found) await signal(p, name);
      for (const until = now() + ms; now() < until && (await left()).length;) await sleep(POLL_MS);
    }
  }

  return {
    async start(flags) {
      const base = await d.env(), dir = d.findRig(base);
      if (!dir) return notInstalled;
      if (d.updatingFile && exists(d.updatingFile)) return { code: 1, stdout: '', stderr: 'OpenRig is being updated: not started' };
      if (await d.running()) {
        log('openrig: daemon start skipped, it already runs');
        return { code: 0, stdout: "OpenRig's daemon is already running", stderr: '' };
      }
      await (d.archive ?? archiveStaleRecord)(openrigHome);
      let sup = supervisor(base);
      if (sup === 'unit') {
        await write(d.flagsFile, flagsFileText(flags));
        const boot = (await (d.bootId ?? readBootId)().catch(() => '')).trim();
        if (boot && d.restoredFile) await write(d.restoredFile, `${boot}\n`);
      }
      let r = await runStep(startStep(sup, dir, flags, now()), base, dir, START_MS);
      // No systemd-run (or no setsid): the next way, never a child of Ledge's process group.
      if (r.code === null && sup === 'scope') { sup = 'setsid'; r = await runStep(startStep(sup, dir, flags, now()), base, dir, START_MS); }
      if (r.code === null && sup === 'setsid') return { code: 1, stdout: '', stderr: 'setsid not found: OpenRig not started (it would stop with Ledge)' };
      log(`openrig: daemon start via ${sup}${flags.length ? ` (${flags.join(' ')})` : ''}: ${r.code === 0 ? 'ok' : `exit ${r.code}`}`);
      return r;
    },
    async stop() {
      const base = await d.env(), dir = d.findRig(base);
      if (!dir) return notInstalled;
      const sup = supervisor(base);
      const ok: ExecResult = { code: 0, stdout: '', stderr: '' };
      const byUnit = sup === 'unit' ? await runStep(stopStep(sup, dir), base, dir, STOP_MS) : null;
      const met = (await ours()).length > 0;
      if (met) await endUnrecorded(dir);
      const left = await ours();
      if (met && !left.length) return ok;
      if (byUnit && !left.length && (byUnit.code !== 0 || !(await d.running()))) return byUnit;
      if (byUnit) log('openrig: the daemon runs outside its unit');
      const still = (l: OpenRigProcess[]): ExecResult => ({ code: 1, stdout: '', stderr: `OpenRig's daemon still runs (${pidsOf(l)})` });
      const packageDir = await (d.packageOf ?? packageOfRig)(dir), recorded = await (d.recordedPid ?? (() => pidInRecord(openrigHome)))();
      // What outlived the signals must not have its reservation marked either.
      if (packageDir && left.some(p => Number(p.pid) !== recorded && runsFrom(p, packageDir))) return still(left);
      const r = await runStep({ file: join(dir, 'rig'), args: ['daemon', 'stop'] }, base, dir, STOP_MS);
      if (r.code === null) return r;
      const all = await daemons(), after = all.filter(p => p.home === openrigHome);
      if (after.length) return r.code !== 0 && r.stderr ? { ...r, stderr: `${still(after).stderr}: ${r.stderr}` } : still(after);
      if (r.code === 0 || all.some(p => p.home === undefined)) return r;
      log(`openrig: the daemon is gone, though rig daemon stop said: ${r.stderr || r.stdout}`);
      return ok;
    }
  };
}

// ---- The unit's ExecStartPre / ExecStartPost (`ledge openrig-service pre|post`) ----------------------------------------

/** Whether the boot `bootId` already had its restore, by the file that keeps the last boot restored. */
export const restoreDue = (bootId: string, restored: string | null): boolean => bootId.trim() !== '' && (restored ?? '').trim() !== bootId.trim();

/**
 * `ledge openrig-service pre`: archives a stale `daemon.json`. `post <file>`: on the first start of a boot (the boot id
 * differs from `file`'s), writes the boot id there and starts `rig start --last --json` detached, its output to the unit's
 * journal: the rigs that were running come back, as Ledge's start button does. Detached because a restore can take minutes
 * and a start that times out would stop the daemon. Always exits 0: the unit's start never depends on Ledge.
 */
export async function runOpenrigService(args: string[], deps: { findRig: (env: NodeJS.ProcessEnv) => string | null }): Promise<number> {
  const home = process.env.HOME ?? homedir();
  const openrigHome = process.env.OPENRIG_HOME ?? join(home, '.openrig');
  try {
    if (args[0] === 'pre') {
      const to = await archiveStaleRecord(openrigHome);
      if (to) console.log(`daemon.json was stale, archived as ${to}`);
      return 0;
    }
    if (args[0] === 'post' && args[1]) {
      const bootId = await readFile('/proc/sys/kernel/random/boot_id', 'utf8').catch(() => '');
      if (!restoreDue(bootId, await readFile(args[1], 'utf8').catch(() => null))) return 0;
      await mkdir(dirname(args[1]), { recursive: true });
      await writeFile(args[1], bootId.trim() + '\n');
      const dir = deps.findRig(process.env);
      if (!dir) { console.log('rig not found: rigs not restored'); return 0; }
      const child = spawn(join(dir, 'rig'), ['start', '--last', '--json'], { env: cleanRigEnv(process.env, dir), cwd: home, detached: true, stdio: ['ignore', 'inherit', 'inherit'] });
      child.on('error', e => console.log(`rig start --last did not start: ${e.message}`));
      child.unref();
      console.log('first start of this boot: rig start --last');
      return 0;
    }
  } catch (e) { console.log(`openrig-service ${args[0] ?? ''}: ${(e as Error).message}`); }
  return 0;
}

// ---- Guard before Ledge restarts itself -----------------------------------------------------------------------------

/**
 * The pids of OpenRig daemons living in Ledge's own unit (`inService` on their `/proc/<pid>/cgroup`): restarting Ledge
 * would kill them, and every team would lose its daemon. An unreadable cgroup counts as in it.
 */
export async function openrigInService(inService: (cgroup: string) => boolean, io: { pids?: () => string[]; argv?: (pid: string) => Promise<string[]>; cgroup?: (pid: string) => Promise<string> } = {}): Promise<string[]> {
  const cgroup = io.cgroup ?? (pid => readFile(`/proc/${pid}/cgroup`, 'utf8'));
  const out: string[] = [];
  for (const pid of await openrigDaemonPids(io)) {
    const at = await cgroup(pid).catch(() => null);
    if (at === null || inService(at)) out.push(pid);
  }
  return out;
}
