import { existsSync } from 'node:fs';
import { open, readFile, readlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, isAbsolute, join } from 'node:path';
import type { InfraDaemon, InfraFinding, InfraSupervision, InfraTmux, OpenRigInfra, OpenRigState } from '@ledge/protocol';
import { inDaemonService } from '../update/guard.js';
import { findRig } from './openrig.js';
import type { RigHttp } from './openrigHuman.js';
import { cleanRigEnv, execFileRun, openrigDaemonPids, OPENRIG_PORT, OPENRIG_UNIT, type Exec } from './openrigService.js';
import { scrub, systemKind } from './report.js';

/**
 * « OpenRig › Infrastructure » (#164): what keeps OpenRig running on this machine, its health and its token usage. Nothing
 * OpenRig says is trusted: an answer that is not the expected shape is a part that could not be read, named in `failed`,
 * never an empty and healthy-looking one.
 */

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? v as Json : {});
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
const text = (v: unknown, max: number): string | null => (typeof v === 'string' && v !== '' ? v.slice(0, max) : null);

/** The bounds of the wire schema, which refuses the whole message past them. */
const FINDINGS_MAX = 50, SEATS_MAX = 5, SUMMARY_MAX = 500, NAME_MAX = 200;
const CACHE_MS = 10_000, EXEC_MS = 2_000;

type Kind = InfraSupervision['kind'];
/** The worst first: of several daemons, the first of these that one of them is. */
const KINDS: Kind[] = ['ledge', 'unknown', 'session', 'scope', 'unit'];

function kindOf(cgroup: string | null): Kind {
  if (cgroup === null || !cgroup.includes('/')) return 'unknown';
  if (inDaemonService(cgroup)) return 'ledge';
  const parts = cgroup.split('\n').flatMap(l => l.split('/'));
  if (parts.includes(OPENRIG_UNIT)) return 'unit';
  return parts.some(p => /^openrig-daemon-\d+\.scope$/.test(p)) ? 'scope' : 'session';
}

export function supervisionOf(cgroups: ReadonlyArray<{ pid: string; cgroup: string | null }>, unitInstalled: boolean): InfraSupervision {
  const found = cgroups.map(c => ({ pid: Number(c.pid), kind: kindOf(c.cgroup) })).sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind))[0];
  return found ? { kind: found.kind, unitInstalled, pid: found.pid } : { kind: 'none', unitInstalled };
}

/** A path tmux can take as its socket: absolute, no longer than a path may be, without a control character. */
const isSocket = (v: unknown): v is string => typeof v === 'string' && isAbsolute(v) && v.length <= 4096 && !/[\x00-\x1f\x7f]/.test(v);

const SEVERITIES = ['critical', 'warning', 'info'] as const;

/** A finding of `/api/health` and the seat or rig it is about. */
interface Finding { finding: InfraFinding; rigId: string | null; seatId: string | null }

/** Whether `/api/health` names a source it could not read: what it lists is then only a part. */
const isPartial = (raw: unknown): boolean => { const { coverage } = obj(raw); return Array.isArray(coverage) && coverage.some(c => obj(c).status === 'unavailable'); };

/** The findings of `/api/health` that still hold, the most pressing first; null when the list cannot be read whole. */
function findingsOf(raw: unknown): Finding[] | null {
  const { records } = obj(raw);
  if (!Array.isArray(records)) return null;
  const out: Finding[] = [];
  for (const record of records) {
    const r = obj(record), scope = obj(r.scope);
    const id = text(r.id, NAME_MAX), detector = text(r.detector, NAME_MAX), summary = text(r.summary, SUMMARY_MAX);
    if (!id || !detector || !summary) return null;
    if (r.status === 'cleared') continue;
    const severity = SEVERITIES.find(s => s === r.severity) ?? 'info';
    const status = r.status === 'active' ? 'active' : 'indeterminate';
    out.push({ finding: { id, detector, severity, status, summary }, rigId: text(scope.rigId, NAME_MAX), seatId: scope.type === 'seat' ? text(scope.seatId, NAME_MAX) : null });
  }
  // With a source unread, nothing found is not « nothing to report ».
  if (!out.length && isPartial(raw)) return null;
  const rank = ({ finding: f }: Finding) => (f.status === 'active' ? 0 : SEVERITIES.length) + SEVERITIES.indexOf(f.severity);
  return out.sort((a, b) => rank(a) - rank(b)).slice(0, FINDINGS_MAX);
}

/** The stuck rows OpenRig's sweep holds open, or null when no pass of it can say. */
function stuckOf(healthz: unknown): number | null {
  const sweep = obj(obj(healthz).stuckSweep);
  const open = num(sweep.findingsOpen);
  return typeof sweep.lastSweepAt === 'string' && sweep.lastOutcome !== 'failed' && open !== null && Number.isInteger(open) ? open : null;
}

/** `seats`: node id → session. A finding's `rig` is the one of its seat's session, else the rig's id. */
export function healthOf(raw: unknown, healthz: unknown, seats: ReadonlyMap<string, string>): OpenRigInfra['health'] | null {
  const found = findingsOf(raw);
  if (!found) return null;
  const findings = found.map(({ finding, rigId, seatId }) => {
    const seat = seatId ? seats.get(seatId) : undefined;
    const rig = seat?.includes('@') ? seat.slice(seat.lastIndexOf('@') + 1) : rigId;
    return { ...finding, ...(seat ? { seat } : {}), ...(rig ? { rig } : {}) };
  });
  return { findings, stuckOpen: stuckOf(healthz) };
}

/** The sessions of the seats that run, as `rig ps` said; none when it did not say. */
const runningSeats = (state: OpenRigState | undefined): Set<string> =>
  new Set(state?.rigs.flatMap(r => r.nodes.filter(n => !n.stopped && n.sessionStatus === 'running').map(n => n.session)));

/** `/api/telemetry/usage/top`, ranked again by tokens (OpenRig ranks by tokens per hour). Without a measure: the `running` seats
 *  (sessions) it does not rank. Its own `unknown` lists every seat it ever knew, stopped and removed ones too, and misses one that never
 *  sent a sample. With no running seat known the count is 0, which the card leaves unsaid. */
export function usageOf(raw: unknown, running: ReadonlySet<string>): OpenRigInfra['usage'] | null {
  const { windowHours, ranked, unknown } = obj(raw);
  const hours = num(windowHours);
  if (!hours || !Array.isArray(ranked) || !Array.isArray(unknown)) return null;
  const seats: { seat: string; tokens: number }[] = [], measured = new Set<string>();
  for (const entry of ranked) {
    const seat = text(obj(entry).seatSession, NAME_MAX), tokens = num(obj(entry).tokensDelta);
    if (!seat || tokens === null) return null;
    measured.add(seat);
    if (tokens > 0) seats.push({ seat, tokens });
  }
  return { hours, seats: seats.sort((a, b) => b.tokens - a.tokens).slice(0, SEATS_MAX), unknown: [...running].filter(session => !measured.has(session)).length };
}

const LOG_BYTES = 256 * 1024, LOG_LINES = 500;
/** `scrub`'s searches take a time that grows with the square of an unbroken run, and the daemon waits for them. */
const RUN_MAX = 500;

/** Colour and the charset reset that goes with it, also as JSON writes them: removed, so that a token they split is whole again. */
const COLOURS = /(?:\x1b\[|\x9b)[0-9;:]*m|\x1b\(B|\\u001b(?:\[[0-9;:]*m|\(B)/gi;
/** Every other escape sequence a terminal program writes (CSI; OSC, DCS and the other strings; the short ones; a lone ESC). */
const ESCAPES = /(?:\x1b\[|\x9b)[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b\n]*(?:\x07|\x1b\\)?|\x1b[P^_X][^\x1b\n]*(?:\x1b\\)?|\x1b[ -/]*[0-~]|\x1b/g;
const CONTROLS = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/g;
/** Where a credential follows a letter or a digit (a removed colour, a JSON `\n`): `scrub` only knows one that starts a word. */
const GLUED = /(?<=[A-Za-z0-9])(?=gh[pousr]_[A-Za-z0-9]{10}|github_pat_|gl(?:pat|dt|rt|ptt|cbt|soat|ft|imt|agent)-|bearer\s|basic\s|(?:(?:access_|private_)?token|password|secret)=)/gi;

/** The names a credential is given under, alone or at the end of a longer one. */
const NAMES = String.raw`(?:token|password|secret|api[-_]?key|private[-_]?key|credentials?|bearer|basic)`;
/** A name that announces a credential, with the punctuation that may follow it. */
const ANNOUNCING = String.raw`(?:${NAMES}|authorization|cookie)["'\\:=]{0,4}`;
const ANNOUNCES = new RegExp(`${ANNOUNCING}$`, 'i');
/** A `:` or `=` that stands apart from the name before it and the value after it. */
const APART = /^[:=]["'\\]*$/;
/** A line cut at its start loses its first two runs, which may be the end of a token or of what announced one, and any run so announced after them. */
const HEAD = new RegExp(String.raw`^\s*\S*(?:\s+[:=]["'\\]*(?=\s))?(?:\s+\S+)?(?:(?<=${ANNOUNCING}(?:\s+[:=]["'\\]*)?)\s+\S+)*`, 'i');

/** `token = value`: `redact` takes the sign for the value. A mark, which no line holds once cleaned, keeps the value's place until every
 *  other rule is done. */
const SPACED = /\b((?:bearer|token|basic)[ \t]+[:=][ \t]+)(?=\S)/gi;
/** The `key: value` forms `redact` does not know, as OpenRig prints a raw error: the key is a whole name that is or ends with one of these. */
const KEYED = /((?:token|password|secret|api[-_]?key)(?:\\?["'])?[ \t]*[:=][ \t]*)(?!\[redacted\])(?:(\\?")(?:[^"\n\\]|\\(?!"))*|(\\?')(?:[^'\n\\]|\\(?!'))*|[^\s"',;&}\]]+)/gi;
/** These carry several values: hidden to the end of the line. */
const HEADERS = /((?:cookie|authorization)(?:\\?["'])?[ \t]*[:=][ \t]*)[^\n]+/gi;
/** Keys known by their own start, wherever they are. */
const PREFIXED = /(?:orapp_|sk-ant-)[A-Za-z0-9_-]+/g;

/** The same forms with an escape inside another, and `name "value"`: without a sign the quoted text needs three characters (« Unexpected
 *  token '<' »). An earlier rule may have hidden the backslashes of the opening quote only. */
const keyed = (names: string): RegExp => new RegExp(String.raw`((?:${names})(?:\\{0,7}["'])?(?:[ \t]*[:=][ \t]*(?:\[redacted\](?=["'][^"'\s\\]{3}))?|[ \t]+(?:\[redacted\])?(?=\\{0,7}["'][^"'\s\\]{3})))(?!\[redacted\])(?:(\\{0,7}")(?:[^"\n\\]|\\(?!"))*|(\\{0,7}')(?:[^'\n\\]|\\(?!'))*|[^\s"',;&}\]]+)`, 'gi');
/** What is hidden besides, once the rules above are done: a wider name takes what follows it for its value, and that may be a name of
 *  theirs (`credentials: password: …`). For the same reason the widest names come last. */
const WIDER: ReadonlyArray<readonly [RegExp, string]> = [
  [/\x01(?!\[redacted\])(?:(\\{0,7}")(?:[^"\n\\]|\\(?!"))*|(\\{0,7}')(?:[^'\n\\]|\\(?!'))*|[^\s"',;&}\]]+)/g, '$1$2[redacted]'],
  [/\x01/g, ''],
  [/((?:cookie|authorization)(?:\\{0,7}["'])?[ \t]*[:=][ \t]*)[^\n]+/gi, '$1[redacted]'],
  [keyed('token|password|secret|api[-_]?key|private[-_]?key'), '$1$2$3[redacted]'],
  [keyed('credentials?'), '$1$2$3[redacted]'],
  [keyed('bearer|basic'), '$1$2$3[redacted]'],
  // A key in an address.
  [/([?&]key=)[^\s&"'#]+/gi, '$1[redacted]'],
  // Keys known by their own start; a plain `sk-` (« task-… ») only where a word starts, or before a long unbroken run.
  [/\x02/g, '[redacted]'],
  [/(?:sk-(?:proj|svcacct|admin)-|xox[abeprs]-)[\w-]+|npm_[A-Za-z0-9]{16,}|AKIA[0-9A-Z]{12,}|eyJ[\w-]{5,}\.[\w-]{5,}(?:\.[\w-]*)?|(?<=^|[^A-Za-z0-9]|\\[nrt])sk-[\w-]{12,}|sk-[A-Za-z0-9]{32,}/gm, '[redacted]']
];

const KEY_BEGIN = '-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----', KEY_END = '-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----';
/** The line a key ends on goes with it, up to another key: it may go on with a value begun before; and the next line when it announces it. */
const KEY_LAST = String.raw`${KEY_END}(?:(?!-----BEGIN )[^\n])*(?:(?<=(?:bearer|token|basic)[^\S\n]*)\n\s*(?:(?!-----BEGIN )[^\n])*)*`;
const KEY_BLOCK = new RegExp(String.raw`${KEY_BEGIN}[\s\S]*?(?:${KEY_LAST}|$)`, 'gi');
const KEY_TAIL = new RegExp(String.raw`^(?:(?!${KEY_BEGIN})[\s\S])*?${KEY_LAST}`, 'i');
/** Private keys whole, on their lines or escaped in one; one whose end is missing hides the rest, one whose start was cut what precedes
 *  its end. A mark keeps their place until every other rule is done (`[redacted]` would stop one before what follows), after the start,
 *  which ends the value a rule may be reading. */
const hideKeys = (text: string, cut: boolean): string =>
  (cut ? text.replace(KEY_TAIL, '-----BEGIN \x02') : text).replace(KEY_BLOCK, '-----BEGIN \x02');

/** Hides the runs too long for `scrub` to search in good time, with the rest of their line, which may go on with a value begun in them,
 *  and what the hidden part announced on the next line. */
function elide(text: string): string {
  let hiding = false, announced = false;
  return text.replace(/\n|\S+/g, run => {
    if (run === '\n') { hiding = false; return run; }
    hiding ||= announced || run.length > RUN_MAX;
    announced = hiding && (ANNOUNCES.test(run) || APART.test(run));
    return hiding ? '…' : run;
  }).replace(/…(?:[^\S\n]+…)+/g, '…');
}

/** The last `LOG_BYTES` of a text, never from inside a character. */
function tail(text: string): string {
  const buf = Buffer.from(text);
  if (buf.length <= LOG_BYTES) return text;
  let from = buf.length - LOG_BYTES;
  while ((buf[from]! & 0xc0) === 0x80) from++;
  return buf.toString('utf8', from);
}

/** The log's last lines as the owner may read them. Best effort: the lines are OpenRig's. */
function cleanLog(raw: string, cut: boolean, home: string): string {
  // What moves the cursor or rewrites a line separates words: dropped without a trace, it would join a token to the text before.
  const lines = hideKeys(raw.replace(COLOURS, '').replace(ESCAPES, ' ').replace(/\r\n?/g, '\n').replace(CONTROLS, ' ').replace(/\n$/, ''), cut).split('\n');
  // A first line cut at its start is dropped, unless it is the only one.
  if (cut && lines.length > 1) lines.shift();
  else if (cut) lines[0] = lines[0]!.replace(HEAD, '…');
  const scrubbed = scrub(elide(lines.slice(-LOG_LINES).join('\n')).replace(GLUED, ' ').replace(SPACED, '$1\x01'), home)
    .replace(PREFIXED, '[redacted]').replace(HEADERS, '$1[redacted]').replace(KEYED, '$1$2$3[redacted]');
  return tail(WIDER.reduce((text, [form, hidden]) => text.replace(form, hidden), scrubbed));
}

export interface InfraService {
  /**
   * Never rejects: a part that was asked for and could not be read is named in `failed` and left out. A part read only in
   * part is both there and in `failed` (`health`, when one of OpenRig's sources could not be read).
   */
  read(): Promise<OpenRigInfra>;
  /** What was read is no longer true (OpenRig was started, stopped or restarted): the next `read` is a new one, whatever was kept or is under way. */
  forget(): void;
  /** The end of the daemon's log; `missing` when there is none. Rejects when there is one that cannot be read. */
  log(): Promise<{ text: string } | { error: 'missing' }>;
}

export function createInfra(deps: {
  state(): Promise<OpenRigState>; http: RigHttp; env(): Promise<NodeJS.ProcessEnv>; openrigHome?: string; home?: string;
  /** The daemon's platform, for tests. */ platform?: NodeJS.Platform;
  now?: () => number; system?(): NonNullable<OpenRigInfra['system']>; daemonPids?(): Promise<string[]>; cgroup?(pid: string): Promise<string>; exe?(pid: string): Promise<string>; exec?: Exec; unitPath?: string;
}): InfraService {
  const now = deps.now ?? Date.now, system = deps.system ?? systemKind, exec = deps.exec ?? execFileRun, platform = deps.platform ?? process.platform;
  const home = deps.home ?? homedir();
  const openrigHome = deps.openrigHome ?? process.env.OPENRIG_HOME ?? join(home, '.openrig');
  const unitPath = deps.unitPath ?? join(home, '.config', 'systemd', 'user', OPENRIG_UNIT);
  const daemonPids = deps.daemonPids ?? (() => openrigDaemonPids());
  const cgroup = deps.cgroup ?? (pid => readFile(`/proc/${pid}/cgroup`, 'utf8'));
  const exe = deps.exe ?? (pid => readlink(`/proc/${pid}/exe`));
  const nodeVersions = new Map<string, string>();
  let last: { at: number; infra: OpenRigInfra } | undefined;
  let reading: Promise<OpenRigInfra> | undefined;
  /** Goes up at each `forget`: a reading begun before it is not kept. */
  let round = 0;

  const environment = async () => { const env = await deps.env(); return cleanRigEnv(env, findRig(env) ?? '/usr/bin'); };
  const get = (url: string) => deps.http('GET', url).catch(() => ({ status: 0, json: undefined }));

  /** The version of the Node that runs `pid`; only a program named `node` is run. */
  async function nodeVersion(pid: string): Promise<string | undefined> {
    const known = nodeVersions.get(pid);
    if (known) return known;
    try {
      const path = await exe(pid);
      if (basename(path) !== 'node') return undefined;
      const r = await exec(path, ['--version'], { env: await environment(), timeoutMs: EXEC_MS });
      const version = /^v\d+\.\d+\.\d+[\w.-]{0,40}$/.exec(r.stdout.trim())?.[0];
      if (r.code !== 0 || !version) return undefined;
      nodeVersions.set(pid, version);
      return version;
    } catch { return undefined; }
  }

  /** The socket OpenRig recorded for its seats, for when it does not answer; undefined when no record names one. */
  async function recordedSocket(): Promise<unknown> {
    try { return obj(JSON.parse(await readFile(join(openrigHome, 'tmux-server.json'), 'utf8'))).socketPath; } catch { return undefined; }
  }

  /** The seats' tmux server, at the `socket` OpenRig says, the one it recorded or the default one; null when tmux does not say. */
  async function tmuxOf(socket: unknown, degraded: boolean): Promise<InfraTmux | null> {
    const path = [socket, isSocket(socket) ? undefined : await recordedSocket()].find(isSocket);
    const at = path ? ['-S', path] : [];
    const r = await exec('tmux', [...at, 'list-sessions', '-F', '#{pid} #{session_name}'], { env: await environment(), timeoutMs: EXEC_MS });
    const state = degraded ? 'degraded' : 'ok';
    if (r.code !== 0) {
      const none = r.code !== null && /no server running on|error connecting to .*\((No such file or directory|Connection refused)\)/.test(r.stderr);
      return none ? { state, sessions: 0, inLedge: false } : null;
    }
    const lines = r.stdout.split('\n').filter(Boolean).map(l => /^(\d+) (.*)$/.exec(l));
    if (lines.some(l => !l)) return null;
    const pid = lines[0]?.[1];
    const inLedge = pid ? await cgroup(pid).then(c => (kindOf(c) === 'unknown' ? null : inDaemonService(c)), () => null) : null;
    return { state, sessions: lines.filter(l => l![2]!.includes('@')).length, inLedge };
  }

  /** Each seat's session in the rigs the findings name; a rig that does not answer leaves its findings without a seat. */
  async function seatsOf(base: string, findings: Finding[]): Promise<Map<string, string>> {
    // `.` and `..` would name another path of the API.
    const rigs = new Set(findings.flatMap(f => (f.seatId && f.rigId && !/^\.+$/.test(f.rigId) ? [f.rigId] : [])));
    const seats = new Map<string, string>();
    await Promise.all([...rigs].map(async rigId => {
      const r = await get(`${base}/api/rigs/${encodeURIComponent(rigId)}/nodes?model=false`);
      for (const node of r.status === 200 && Array.isArray(r.json) ? r.json : []) {
        const id = text(obj(node).nodeId, NAME_MAX), session = text(obj(node).canonicalSessionName, NAME_MAX);
        if (id && session) seats.set(id, session);
      }
    }));
    return seats;
  }

  async function readNow(): Promise<OpenRigInfra> {
    const failed: string[] = [];
    const infra: OpenRigInfra = { at: new Date(now()).toISOString(), system: system(), failed };
    // Native Windows has no OpenRig for Ledge (`findRig`), nor any of what is read below: every part is absent, so unknown, and none failed.
    if (platform === 'win32') return infra;
    const state = await deps.state().catch(() => undefined);
    let pids: string[] = [], scanned = false;
    try {
      pids = await daemonPids();
      scanned = true;
      const cgroups = await Promise.all(pids.map(async pid => ({ pid, cgroup: await cgroup(pid).catch(() => null) })));
      infra.supervision = supervisionOf(cgroups, existsSync(unitPath));
    } catch { failed.push('supervision'); }

    // `stale` is what `rig status` still says of a daemon started by hand after a crash: off only if none is found.
    const off = state !== undefined && (!state.installed || state.daemon.state === 'stopped' || (state.daemon.state === 'stale' && scanned && !pids.length));
    let healthz: unknown, socket: unknown, degraded = false;
    if (!off) {
      const base = `http://127.0.0.1:${state?.daemon.port ?? OPENRIG_PORT}`;
      const [alive, health, usage] = await Promise.all([
        get(`${base}/healthz`), get(`${base}/api/health?limit=200`), get(`${base}/api/telemetry/usage/top?window_hours=24`)
      ]);
      healthz = alive.json;
      const said = obj(healthz);
      const up: InfraDaemon['state'] | null = alive.status === 200 && said.status === 'ok' ? 'ready' : alive.status === 503 && said.status === 'starting' ? 'starting' : null;
      if (!up) failed.push('daemon');
      else {
        // healthz names its own pid, but only a process found to be OpenRig's daemon is looked into.
        const pid = [said.pid, state?.daemon.pid].flatMap(p => (typeof p === 'number' ? [String(p)] : [])).find(p => pids.includes(p)) ?? pids[0];
        const lagMs = num(obj(said.eventLoop).lagMeanMs);
        const node = pid ? await nodeVersion(pid) : undefined;
        infra.daemon = { state: up, ...(lagMs !== null ? { lagMs } : {}), ...(node ? { node } : {}) };
      }
      const terminals = obj(said.terminals);
      degraded = terminals.state === 'degraded';
      socket = obj(Array.isArray(terminals.servers) ? terminals.servers[0] : undefined).socket;
      // A daemon that is starting has no health or usage to give yet: absent, not failed.
      if (up !== 'starting') {
        const found = health.status === 200 ? findingsOf(health.json) : null;
        const read = found ? healthOf(health.json, healthz, await seatsOf(base, found)) : null;
        if (read) {
          const names = new Map(state?.rigs.map(r => [r.id, r.name]));
          infra.health = { ...read, findings: read.findings.map(f => (f.rig && names.has(f.rig) ? { ...f, rig: names.get(f.rig)! } : f)) };
        }
        if (!read || isPartial(health.json)) failed.push('health');
        const used = usage.status === 200 ? usageOf(usage.json, runningSeats(state)) : null;
        if (used) infra.usage = used;
        else failed.push('usage');
      }
    }

    const tmux = await tmuxOf(socket, degraded).catch(() => null);
    if (tmux) infra.tmux = tmux;
    else failed.push('tmux');
    return infra;
  }

  let logging: ReturnType<InfraService['log']> | undefined;

  /** Reads the file's end only, whatever its size. */
  async function readLog(): ReturnType<InfraService['log']> {
    let fh;
    try {
      fh = await open(join(openrigHome, 'daemon.log'), 'r');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { error: 'missing' };
      throw e;
    }
    try {
      const size = (await fh.stat()).size;
      const buf = Buffer.alloc(Math.min(size, LOG_BYTES));
      const { bytesRead } = await fh.read(buf, 0, buf.length, size - buf.length);
      const cut = size > buf.length;
      // The cut may fall inside a character: its last bytes are left out.
      let from = 0;
      while (cut && from < bytesRead && (buf[from]! & 0xc0) === 0x80) from++;
      return { text: cleanLog(buf.toString('utf8', from, bytesRead), cut, home) };
    } finally { await fh.close(); }
  }

  return {
    log: () => (logging ??= readLog().finally(() => { logging = undefined; })),
    read() {
      if (last && now() - last.at < CACHE_MS) return Promise.resolve(last.infra);
      if (reading) return reading;
      const mine = round;
      return reading = readNow()
        .then(infra => { if (mine === round) last = { at: now(), infra }; return infra; })
        .finally(() => { if (mine === round) reading = undefined; });
    },
    forget() { round++; last = reading = undefined; }
  };
}
