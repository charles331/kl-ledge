import { randomBytes } from 'node:crypto';
import { chmod, mkdir, open as openFile, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { GateStatus, OpenRigAction, OpenRigState } from '@ledge/protocol';
import { log } from '../log.js';
import { failure, localRequest, type ActResult, type RigRun } from './openrig.js';

/**
 * Ledge as OpenRig's gateway for the person `ledge@external` (#162): Ledge's relay connector in pull mode. One-time setup
 * (a relay profile file, the person's binding to it, the default person, an app credential for answers), then the outbox:
 * each envelope is journaled durably before Ledge acknowledges custody of it, so a crash between the two re-lists it and the
 * journal tells it is not new. The relay's inbound token and the `orapp_…` token stay in their files under `dir` (0600, the
 * folder 0700): never in a `rig` argument, a URL, a log line, an error or a status. The binding names the file, not the token.
 */

/** The person's id, handle and the relay's connector reference: one name, three places. */
export const RELAY_HANDLE = 'ledge';
const PERSON = `${RELAY_HANDLE}@external`;
/** The first OpenRig with the relay pull outbox and Core's `/api/apps/v1`. */
export const GATE_MIN_VERSION = [0, 8, 1] as const;
const OUTBOX = '/api/gateway/relay/outbox';
const OUTBOX_LIMIT = 200;
const JOURNAL_KEPT = 500;
const RIG_MS = 15_000;
const HTTP_MS = 10_000;

/** One envelope the relay handed to Ledge. Internal: never sent as such to a front. */
export interface GateEnvelope {
  deliveryId: string; intent: 'decision' | 'update'; outcome: 'interrupt' | 'notify' | 'digest';
  summary: string; body: string; replyRef: string | null;
  /** The row a single-item envelope was composed from (OpenRig ≥ 0.8.1 sends it; older journal lines lack it). */ qitemId?: string;
  items?: { qitemId: string; summary: string; replyRef: string | null }[];
  receivedAt: string;
}

/** One HTTP call to this machine's OpenRig daemon, by path; `bearer` goes in the Authorization header only. `status` 0: no answer. */
export type GateHttp = (method: 'GET' | 'POST' | 'DELETE', path: string, opts?: { body?: unknown; bearer?: string }) => Promise<{ status: number; json: unknown }>;

/** The files the gate keeps. Every file it creates is 0600, made with exclusive create or appended to and synced. */
export interface GateFs {
  /** A file's text; null only when it does not exist. Any other error (EACCES, EIO, EMFILE…) rejects: a file that is there but
   *  cannot be read must never pass for absent, or setup would delete a live token and mint another. */
  read(path: string): Promise<string | null>;
  /** The folder, created 0700 (and set back to 0700 if it exists). */ ensureDir(dir: string): Promise<void>;
  /** Writes a new file 0600 and syncs it; false when it already exists (never overwritten). */ createExclusive(path: string, text: string): Promise<boolean>;
  /** Appends and syncs before resolving, so what follows can rely on it. A torn last line (a crash mid-write) is closed with a
   *  newline first, so the new record is never glued onto it. */ append(path: string, text: string): Promise<void>;
  /** Removes a file; nothing when it is not there. */ remove(path: string): Promise<void>;
}

export const realGateFs: GateFs = {
  read: p => readFile(p, 'utf8').catch((e: NodeJS.ErrnoException) => { if (e.code === 'ENOENT') return null; throw e; }),
  ensureDir: async dir => { await mkdir(dir, { recursive: true, mode: 0o700 }); await chmod(dir, 0o700); },
  createExclusive: async (p, text) => {
    const h = await openFile(p, 'wx', 0o600).catch((e: NodeJS.ErrnoException) => { if (e.code === 'EEXIST') return null; throw e; });
    if (!h) return false;
    try { await h.writeFile(text); await h.sync(); } finally { await h.close(); }
    return true;
  },
  append: async (p, text) => {
    const h = await openFile(p, 'a+', 0o600);
    try {
      const { size } = await h.stat();
      let torn = false;
      if (size > 0) { const last = Buffer.alloc(1); await h.read(last, 0, 1, size - 1); torn = last[0] !== 0x0a; }
      await h.appendFile(torn ? `\n${text}` : text); await h.sync();
    } finally { await h.close(); }
  },
  remove: p => rm(p, { force: true })
};

/** An app token as Core issues it; anything else in the file (empty after a failed write) is no token. */
const validAppToken = (text: string | null): string | null => { const t = text?.trim(); return t && /^orapp_\S+$/.test(t) ? t : null; };
/** The error code a failed read is named by in a setup result or a log line: never the path's content. */
const errCode = (e: unknown): string => (e as NodeJS.ErrnoException)?.code ?? 'read_failed';

export interface GateDeps {
  /** OpenRig's state on this machine (version, daemon, port). */ state: () => Promise<OpenRigState>;
  run: RigRun;
  /** `openrig.act`: the restart goes through it, with its busy guard and the coordinator's start. */ act: (a: OpenRigAction) => Promise<ActResult>;
  http?: GateHttp;
  /** `~/.ledge/openrig`. */ dir: string;
  now?: () => number;
  fs?: GateFs;
}

export type GateSetupFailure = 'env' | 'binding' | 'default' | 'credential' | 'restart';
export interface GateSetupResult { ok: boolean; failed?: GateSetupFailure; error?: string }
/** 8B. `error`: `invalid`, `not_default_person`, `not_installed`, `refused` (`message`: what `rig` said). */
export interface PersonClassResult { ok: boolean; error?: string; message?: string }
type DeliveryClass = 'A' | 'B' | 'C' | 'D';
const deliveryClass = (v: string | null): DeliveryClass | null => (v === 'A' || v === 'B' || v === 'C' || v === 'D' ? v : null);

export interface GateService {
  status(): Promise<GateStatus>;
  setup(step: 'connect' | 'restart'): Promise<GateSetupResult>;
  /** 8B: `rig gateway human set <person> delivery-class B`, for the gate's person only while it is OpenRig's default. */
  setPersonClass(person: string, target: string): Promise<PersonClassResult>;
  /** Reads the outbox, journals and acknowledges each envelope; answers the ones not journaled before. */ pull(): Promise<GateEnvelope[]>;
  /** The last envelopes received, oldest first. */ journal(): Promise<GateEnvelope[]>;
  /** The app credential's token, for Core's `/api/apps/v1`; null before setup. */ appToken(): Promise<string | null>;
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? v as Json : {});
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const parse = (text: string): unknown => { try { return JSON.parse(text); } catch { return undefined; } };

/** Whether `version` (`0.8.1`, `0.8.1-rc.2`) is older than the gate needs. Unknown: not called old. */
export function tooOld(version: string | undefined): boolean {
  const m = version ? /^v?(\d+)\.(\d+)\.(\d+)/.exec(version) : null;
  if (!m) return false;
  const v = [Number(m[1]), Number(m[2]), Number(m[3])];
  for (let i = 0; i < 3; i++) if (v[i] !== GATE_MIN_VERSION[i]) return v[i]! < GATE_MIN_VERSION[i]!;
  return false;
}

/** An outbox envelope as the gate keeps it; null when it lacks what the board needs (it is then left in OpenRig's outbox). */
export function readEnvelope(raw: unknown, receivedAt: string): GateEnvelope | null {
  const e = obj(raw);
  const deliveryId = str(e.deliveryId), summary = str(e.summary), body = str(e.body);
  if (!deliveryId || summary === null || body === null) return null;
  if (e.intent !== 'decision' && e.intent !== 'update') return null;
  if (e.outcome !== 'interrupt' && e.outcome !== 'notify' && e.outcome !== 'digest') return null;
  const env: GateEnvelope = { deliveryId, intent: e.intent, outcome: e.outcome, summary, body, replyRef: str(e.replyRef), receivedAt };
  const qitemId = str(e.qitemId);
  if (qitemId) env.qitemId = qitemId;
  if (Array.isArray(e.items)) {
    env.items = e.items.flatMap(i => {
      const it = obj(i), qitemId = str(it.qitemId);
      return qitemId ? [{ qitemId, summary: str(it.summary) ?? '', replyRef: str(it.replyRef) }] : [];
    });
  }
  return env;
}

export function createGate(deps: GateDeps): GateService {
  const fs = deps.fs ?? realGateFs;
  const now = deps.now ?? Date.now;
  const envPath = join(deps.dir, 'relay.env'), tokenPath = join(deps.dir, 'app-token'), journalPath = join(deps.dir, 'gate.jsonl');
  const binding = `relay:${RELAY_HANDLE}:file:${envPath}:primary:handle=${RELAY_HANDLE}`;
  const http: GateHttp = deps.http ?? (async (method, path, opts) => {
    const port = (await deps.state()).daemon.port;
    if (!port) return { status: 0, json: undefined };
    return localRequest(port, method, path, opts?.body, opts?.bearer ? { authorization: `Bearer ${opts.bearer}` } : {}, HTTP_MS);
  });
  /** The deliveries journaled, by id, and the journal itself, read once from disk. */
  let loaded: Promise<{ ids: Set<string>; entries: GateEnvelope[] }> | undefined;
  /** Core answered 404 on `/api/apps/v1/credentials`, for the OpenRig version then running. */
  let appsMissingFor: string | undefined | null = null;
  /** Pulls run one after another, so a delivery is returned as new once. `queued`: a run is waiting to start and will cover a new call. */
  let tail: Promise<unknown> = Promise.resolve(), queued = false;
  /** What the outbox loop already logged: it runs every few seconds, and the same refusal is written once. */
  const warned = new Set<string>();
  const warnOnce = (line: string) => { if (warned.has(line)) return; if (warned.size > 1000) warned.clear(); warned.add(line); log(line); };

  function journalState() {
    // A journal that cannot be read is not taken as empty (that would announce every delivery again): the read is retried next time.
    loaded ??= fs.read(journalPath).catch(e => { loaded = undefined; throw e; }).then(text => {
      const entries: GateEnvelope[] = [];
      for (const line of (text ?? '').split('\n')) {
        if (!line.trim()) continue;
        const raw = parse(line), e = readEnvelope(raw, str(obj(raw).receivedAt) ?? '');
        if (e) entries.push(e);
      }
      return { ids: new Set(entries.map(e => e.deliveryId)), entries };
    });
    return loaded;
  }

  async function inboundToken(): Promise<string | null> {
    const text = await fs.read(envPath);
    const m = text ? /^OPENRIG_RELAY_INBOUND_TOKEN=(.+)$/m.exec(text) : null;
    return m ? m[1]!.trim() || null : null;
  }

  /** The person `ledge` as `rig gateway human show` reads it: null when not registered, undefined when `rig` did not run. */
  async function person(): Promise<{ displayName: string; deliveryClass: string | null; away: boolean; bindings: Json[] } | null | undefined> {
    const r = await deps.run(['gateway', 'human', 'show', RELAY_HANDLE, '--json'], RIG_MS);
    if (r.code === null) return undefined;
    if (r.code !== 0) return null;
    const rec = obj(obj(parse(r.stdout)).record), prefs = obj(rec.prefs);
    return {
      displayName: str(rec.displayName) ?? 'Ledge',
      /** null: not readable, never guessed for a status. */ deliveryClass: str(obj(prefs.deliveryClass).value),
      away: obj(prefs.away).value === true,
      bindings: Array.isArray(rec.connectorBindings) ? rec.connectorBindings.map(obj) : []
    };
  }
  const ours = (b: Json) => b.kind === 'relay' && b.connectorRef === RELAY_HANDLE;

  async function bind(): Promise<string | null> {
    const p = await person();
    if (p === undefined) return 'not_installed';
    let args: string[];
    if (p && p.bindings.length > 0) {
      // Our slot if there is one; else the primary's, which the relay replaces (D7: no Slack for this person).
      const mine = p.bindings.findIndex(ours), slot = mine >= 0 ? mine : Math.max(0, p.bindings.findIndex(b => b.role === 'primary'));
      args = ['gateway', 'human', 'set', RELAY_HANDLE, `binding.${slot}`, binding];
    } else {
      // `human set binding.<n>` changes only a binding that exists: a person without one is added again, with what they had.
      args = ['gateway', 'human', 'add', RELAY_HANDLE, ...(p ? ['--replace'] : []), '--display-name', p?.displayName ?? 'Ledge',
        '--delivery-class', p?.deliveryClass ?? 'B', ...(p?.away ? ['--away'] : []), '--binding', binding];
    }
    const r = await deps.run(args, RIG_MS);
    return r.code === 0 ? null : r.code === null ? 'not_installed' : failure(r);
  }

  async function credential(): Promise<GateSetupResult> {
    let saved: string | null;
    try { saved = await fs.read(tokenPath); } catch (e) {
      // The file may hold a live token: nothing is removed and no credential is minted while it cannot be read.
      const error = errCode(e);
      log(`openrig gate: app token not readable: ${error}`);
      return { ok: false, failed: 'credential', error };
    }
    if (validAppToken(saved)) return { ok: true };
    // A file left empty by a failed write is no token: it is replaced, still with an exclusive create.
    await fs.remove(tokenPath);
    const res = await http('POST', '/api/apps/v1/credentials', { body: { appId: RELAY_HANDLE, actors: [PERSON], job: 'human-answer', attribution: 'app-attributed' } });
    if (res.status === 404) {
      appsMissingFor = (await deps.state()).version;
      log('openrig gate: /api/apps/v1 answered 404, OpenRig is older than 0.8.1');
      return { ok: false, failed: 'credential', error: 'openrig_too_old' };
    }
    const body = obj(res.json), token = str(body.token), id = str(body.credentialId);
    if (res.status !== 201 || !token) {
      const code = str(body.error) ?? `http_${res.status}`;
      log(`openrig gate: app credential not issued (${res.status} ${code})`);
      return { ok: false, failed: 'credential', error: code };
    }
    const written = await fs.createExclusive(tokenPath, token).catch(() => false);
    if (!written) {
      // Core keeps only a hash: a token not saved is lost, so its credential is revoked rather than left behind.
      if (id) await http('DELETE', `/api/apps/v1/credentials/${encodeURIComponent(id)}`);
      log('openrig gate: app token not saved, its credential revoked');
      return { ok: false, failed: 'credential', error: 'not_saved' };
    }
    log(`openrig gate: app credential ${id ?? ''} saved`);
    return { ok: true };
  }

  async function connect(): Promise<GateSetupResult> {
    try {
      await fs.ensureDir(deps.dir);
      // An existing profile keeps its token: OpenRig's running daemon already reads it.
      // A profile left without a token by a failed write is written again; one that cannot be read throws and stops here.
      if (!(await inboundToken())) await fs.remove(envPath);
      const token = randomBytes(32).toString('base64url');
      await fs.createExclusive(envPath, `OPENRIG_RELAY_MODE=pull\nOPENRIG_RELAY_INBOUND_TOKEN=${token}\n`);
    } catch (e) {
      log(`openrig gate: relay profile not written: ${(e as NodeJS.ErrnoException).code ?? 'error'}`);
      return { ok: false, failed: 'env', error: (e as NodeJS.ErrnoException).code ?? 'write_failed' };
    }
    const bound = await bind();
    if (bound) { log(`openrig gate: binding refused: ${bound}`); return { ok: false, failed: 'binding', error: bound }; }
    const d = await deps.run(['gateway', 'default', RELAY_HANDLE], RIG_MS);
    if (d.code !== 0) { const error = d.code === null ? 'not_installed' : failure(d); log(`openrig gate: default refused: ${error}`); return { ok: false, failed: 'default', error }; }
    const c = await credential();
    if (!c.ok) return c;
    log('openrig gate: connected');
    return { ok: true };
  }

  async function restart(): Promise<GateSetupResult> {
    const r = await deps.act({ kind: 'daemon.restart' });
    return r.ok ? { ok: true } : { ok: false, failed: 'restart', ...(r.error ? { error: r.error } : {}) };
  }

  async function isDefault(): Promise<boolean> {
    // `rig gateway default` prints JSON on its own: 0.8.1 has no `--json` option there and would refuse one.
    const r = await deps.run(['gateway', 'default'], RIG_MS);
    return r.code === 0 && obj(parse(r.stdout)).default === RELAY_HANDLE;
  }

  async function status(): Promise<GateStatus> {
    // Read-only: a file that cannot be read shows as no token here, and nothing is changed.
    const [st, appAnswers, last] = await Promise.all([deps.state(), fs.read(tokenPath).then(t => validAppToken(t) !== null, () => false), journalState().then(j => j.entries.at(-1)?.receivedAt, () => undefined)]);
    const base = { isDefault: false, appAnswers, ...(last ? { lastEventAt: last } : {}) };
    if (!st.installed) return { state: 'unreachable', ...base, message: 'OpenRig is not installed' };
    if (tooOld(st.version) || (appsMissingFor !== null && appsMissingFor === st.version && !appAnswers)) return { state: 'openrig_too_old', ...base };
    const [p, dflt] = await Promise.all([person(), isDefault()]);
    const cls = deliveryClass(p?.deliveryClass ?? null);
    const withDefault = { ...base, isDefault: dflt, ...(cls ? { person: { id: RELAY_HANDLE, deliveryClass: cls, default: dflt } } : {}) };
    const token = await inboundToken().catch(() => null);
    if (!token || !p || !p.bindings.some(b => ours(b) && b.secretsRef === `file:${envPath}`)) {
      return p === undefined ? { state: 'unreachable', ...withDefault } : { state: 'not_set_up', ...withDefault };
    }
    if (st.daemon.state !== 'running' || !st.daemon.port) return { state: 'unreachable', ...withDefault };
    const res = await http('GET', `${OUTBOX}?limit=1`, { bearer: token });
    if (res.status === 200) return { state: 'ready', ...withDefault };
    const code = str(obj(res.json).error);
    // The binding is written but the running daemon read its registry before it: it knows neither the profile nor the token yet.
    if (res.status === 401 || (res.status === 503 && (code === 'human_registry_unavailable' || code === 'relay_outbox_unavailable'))) return { state: 'needs_restart', ...withDefault };
    return { state: 'unreachable', ...withDefault, ...(res.status ? { message: `outbox ${res.status}${code ? ` ${code}` : ''}` } : {}) };
  }

  async function setPersonClass(who: string, target: string): Promise<PersonClassResult> {
    // B is the only class the person validated as a target (8B).
    if (target !== 'B') return { ok: false, error: 'invalid' };
    if (who !== RELAY_HANDLE) return { ok: false, error: 'not_default_person' };
    if (!(await isDefault())) return { ok: false, error: 'not_default_person' };
    const r = await deps.run(['gateway', 'human', 'set', RELAY_HANDLE, 'delivery-class', 'B'], RIG_MS);
    if (r.code === 0) { log('openrig gate: delivery class set to B'); return { ok: true }; }
    if (r.code === null) return { ok: false, error: 'not_installed' };
    const message = failure(r);
    log(`openrig gate: delivery class refused: ${message}`);
    return { ok: false, error: 'refused', message };
  }

  async function pullOnce(): Promise<GateEnvelope[]> {
    // Before setup there is no token, and nothing is asked of OpenRig at all.
    const token = await inboundToken();
    if (!token) return [];
    const st = await deps.state();
    if (st.daemon.state !== 'running' || !st.daemon.port) return [];
    const res = await http('GET', `${OUTBOX}?limit=${OUTBOX_LIMIT}`, { bearer: token });
    if (res.status !== 200) return [];
    const deliveries = obj(res.json).deliveries;
    if (!Array.isArray(deliveries)) return [];
    const j = await journalState();
    const fresh: GateEnvelope[] = [];
    for (const raw of deliveries) {
      const env = readEnvelope(raw, new Date(now()).toISOString());
      if (!env) { warnOnce(`openrig gate: delivery ${str(obj(raw).deliveryId) ?? '?'} not readable, left in the outbox`); continue; }
      if (!j.ids.has(env.deliveryId)) {
        // Custody: the envelope is on disk before OpenRig is told Ledge holds it.
        try { await fs.append(journalPath, `${JSON.stringify(env)}\n`); } catch (e) { log(`openrig gate: journal not written: ${(e as NodeJS.ErrnoException).code ?? 'error'}`); break; }
        j.ids.add(env.deliveryId); j.entries.push(env);
        if (j.entries.length > JOURNAL_KEPT) j.entries.splice(0, j.entries.length - JOURNAL_KEPT);
        fresh.push(env);
      }
      const ack = await http('POST', `${OUTBOX}/ack`, { body: { deliveryId: env.deliveryId }, bearer: token });
      const done = ack.status === 200 || (ack.status === 404 && str(obj(ack.json).error) === 'unknown_delivery');
      // Not acknowledged: OpenRig lists it again at the next pull, and the journal already says it is not new.
      if (!done) warnOnce(`openrig gate: delivery ${env.deliveryId} not acknowledged (${ack.status} ${str(obj(ack.json).error) ?? ''})`.trimEnd());
    }
    return fresh;
  }

  return {
    status,
    setup: step => (step === 'restart' ? restart() : connect()),
    setPersonClass,
    pull: () => {
      // A run not started yet will read the outbox after this call: it answers for both, and this call gets nothing twice.
      if (queued) return tail.then(() => []);
      queued = true;
      const run = tail.then(() => { queued = false; return pullOnce(); }).catch(e => { log(`openrig gate: pull failed: ${(e as Error).message}`); return [] as GateEnvelope[]; });
      tail = run;
      return run;
    },
    journal: async () => (await journalState()).entries.slice(-JOURNAL_KEPT),
    appToken: async () => validAppToken(await fs.read(tokenPath).catch(() => null))
  };
}
