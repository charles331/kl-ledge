import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { OpenRigState, SeatAnswer, SeatAsk, SeatReason, SeatTask } from '@ledge/protocol';
import { log } from '../log.js';
import type { RigRun } from './openrig.js';
import { PERSON } from './openrigGoals.js';
import type { RigHttp } from './openrigHuman.js';

/**
 * « OpenRig › Topologie » (#164, lot 3): what the person does to one agent's seat, through `rig` and OpenRig's API. A seat's tasks move
 * before it is stopped, with the exact list the person saw, and nothing stops when one of them did not move. Each step is checked where it
 * runs: OpenRig refuses a list that changed (`--strict`) and a seat that is no longer the one read (`expected`).
 * A terminal's screen and the text written to it are never logged nor kept, nor is what `rig` printed, which may quote them.
 */

/** How much of the end of a terminal is shown. */
const CAPTURE_LINES = 60;
const CAPTURE_MAX = 64 * 1024;
const READ_MS = 30_000, SET_MS = 30_000;
/** Longer than `rig`'s own wait for these (60 s and 120 s), so that it is the one to say what is not known. */
const SEND_MS = 75_000, MOVE_MS = 90_000, SNAPSHOT_MS = 120_000, LAUNCH_MS = 150_000;
/** How long, and how often, a seat just launched that seems to wait for someone is read again: OpenRig checks its terminals every 5 s. */
const SETTLE_MS = 10_000, SETTLE_EVERY_MS = 1000;
/** The lists of tasks kept for the stop that may follow; an older one is asked for again. */
const PLANS_MAX = 20;
/** Rows of a seat that are no work: OpenRig's notice that its team is up, and its alert about the seat's own prompt. Their stay holds nothing back. */
const NO_WORK = new Set(['roster_ready_notice', 'own_prompt_escalation']);
/** Recorded by OpenRig beside each change. */
const WHY = 'Ledge : demandé par la personne depuis Topologie';

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? v as Json : {});
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const list = (v: unknown): Json[] => (Array.isArray(v) ? v.map(obj) : []);
type Out = Awaited<ReturnType<RigRun>>;
/** The JSON object a command printed; undefined when it printed none. */
function printed(r: Out): Json | undefined {
  try { return obj(JSON.parse(r.stdout.slice(Math.max(0, r.stdout.indexOf('{'))))); } catch { return undefined; }
}

/** OpenRig's refusal codes, as the person is told them; every other one is `failed`. */
const REASONS: Record<string, SeatReason> = {
  claimed_session: 'adopted', session_not_live: 'not_live', no_session: 'not_live', seat_not_found: 'unknown_seat',
  selection_changed: 'changed', plan_changed: 'changed', plan_seats_mismatch: 'changed', invalid_plan: 'changed',
  typing_guard_enabled: 'protected', draft_aware_lifecycle: 'protected', attention_required: 'attention', no_usable_snapshot: 'no_snapshot', snapshot_unusable: 'no_snapshot'
};
const reasonOf = (code: string | null): SeatReason => (code !== null && Object.hasOwn(REASONS, code) ? REASONS[code]! : 'failed');
/** The agent's own report that the conversation to resume does not exist, as OpenRig writes it. Another failed resume, or a report that may
 *  be an earlier launch's, has other words: it is `failed`. */
const NO_CONVERSATION = /^Original session unresumable: .*(?:Claude resume failed: no conversation|Codex resume failed: no saved session) found for the requested session/;
/** Why a command that did not succeed did not: `unconfirmed` when it ended without OpenRig's answer, so may have been carried out. */
function whyNot(r: Out, j: Json | undefined): SeatReason {
  if (r.code === null) return 'failed';
  if (/^error: unknown (command|option)/m.test(r.stderr)) return 'too_old';
  if (!j || j.status === 'unknown') return 'unconfirmed';
  if (j.code === 'awaiting-decision' && NO_CONVERSATION.test(str(j.error) ?? '')) return 'no_conversation';
  return reasonOf(str(j.code));
}

/** `rig send`'s refusals that say the text is in the terminal, or may be. Read first: they quote the error behind them, which may say nothing was typed. */
const TYPED = /^(?:Text (?:is|was) |A text write to |The paste outcome )/m;
/** Its refusals that say nothing was typed, in OpenRig's own words. Anything else may have been. */
const NOT_TYPED = /no text was sent|was not typed|nothing was typed|no input (?:was )?written|^\s*The message was not sent\.|^Session '.*' not found\./im;
/** The conversation a launch ends on, by the state OpenRig gives the seat; one it recovered otherwise says nothing of it. */
const CONVERSATION: Record<string, SeatAnswer['conversation']> = { resumed: 'same', fresh: 'new', 'fresh-primed': 'new', rebuilt: 'new' };

/** A seat as OpenRig has it. */
interface Look {
  /** Its session runs, whatever its agent does. */ live: boolean; adopted: boolean;
  /** Its session runs and its agent does not work: a prompt, a start that failed, a shell alone. */ attention: boolean;
  /** Typing protection: OpenRig refuses to stop it or to start it afresh. */ held: boolean;
  /** For an answer: absent when neither « stopped » nor « works » is known. */ stopped: { stopped?: boolean };
}
function lookOf(j: Json): Look {
  const status = str(j.session_status), startup = str(j.startup_status), life = str(j.lifecycle_state), g = obj(j.typingGuard);
  const live = status === 'running' || status === 'attached';
  // The session reads `running` as soon as its terminal exists: three other fields say whether an agent works in it.
  const attention = live && (startup === 'attention_required' || startup === 'failed' || life === 'attention_required' || Object.keys(obj(j.agent_liveness)).length > 0);
  const works = live && !attention && (startup === null || startup === 'ready') && (life === 'running' || (status === 'attached' && life === 'unknown'));
  const down = status === null || status === 'exited' || status === 'superseded' || status === 'detached';
  // OpenRig's own rule (seat-delivery-guard.js): a hold, wanted or in effect, except at the queue-only level; draft-aware while the seat runs.
  const hold = (g.desired === true && g.desiredLevel !== 'queue-only') || (g.effective === true && g.effectiveLevel !== 'queue-only');
  const draft = g.desiredMode === 'draft-aware' || g.effectiveMode === 'draft-aware';
  return { live, adopted: j.origin === 'claimed', attention, held: hold || (live && draft), stopped: works ? { stopped: false } : down ? { stopped: true } : {} };
}

export interface SeatsService { /** Never rejects. */ ask(seat: string, a: SeatAsk): Promise<SeatAnswer> }
/** `seen`: every row the seat had then, so that a later one is told apart. */
interface Plan { seat: string; to: string; text: string; tasks: SeatTask[]; reminders: NonNullable<SeatAnswer['reminders']>; seen: Set<string> }
interface Seat { rigId: string; logicalId: string; session: string; runtime: string; url: string }

export function createSeats(deps: {
  /** `rig` as the person: no seat in its environment. */ run: RigRun; http: RigHttp; state(): Promise<OpenRigState>;
  /** Under the lock of OpenRig's actions; null when one runs. */ exclusive<T>(work: () => Promise<T>): Promise<T | null>; now?: () => number;
  /** Waits between two reads of a seat just launched, for tests. */ sleep?: (ms: number) => Promise<void>;
}): SeatsService {
  const now = deps.now ?? Date.now, sleep = deps.sleep ?? ((ms: number) => new Promise<void>(res => { setTimeout(res, ms); }));
  const plans = new Map<string, Plan>();

  const no = (reason: SeatReason, more: Partial<SeatAnswer> = {}): SeatAnswer => ({ ok: false, reason, ...more });
  const audited = ['--reason', WHY, '--operator', PERSON, '--json'];

  /** A seat by its full session name, in the only rig that has it. */
  async function find(session: string): Promise<Seat | { reason: SeatReason }> {
    const st = await deps.state();
    if (!st.installed || st.daemon.state !== 'running' || !st.daemon.port) return { reason: 'failed' };
    const found = st.rigs.flatMap(r => r.nodes.filter(n => n.session === session).map(n => ({ rigId: r.id, logicalId: n.logicalId, session, runtime: n.runtime })));
    if (found.length !== 1 || /^-|\s/.test(session)) return { reason: found.length > 1 ? 'ambiguous' : 'unknown_seat' };
    return { ...found[0]!, url: `http://127.0.0.1:${st.daemon.port}` };
  }

  /** The seat as OpenRig has it this instant: the state above may have been read before a step that changed it. */
  async function look(s: Seat): Promise<Look | { reason: SeatReason }> {
    const r = await deps.http('GET', `${s.url}/api/seat/status/${encodeURIComponent(s.session)}`);
    const j = obj(r.json);
    if (r.status !== 200) return { reason: r.status === 404 && !str(j.code) ? 'too_old' : reasonOf(str(j.code)) };
    return lookOf(j);
  }

  /** What OpenRig refuses to stop or start afresh, known before anything runs. */
  const kept = (l: Look): SeatAnswer | null => (l.adopted ? no('adopted', l.stopped) : l.held ? no('protected', l.stopped) : null);

  /** What makes a stop impossible, before anything runs; else the seat's identity, which the stop must still find. */
  async function beforeStop(s: Seat): Promise<{ expected: Json; stopped: Look['stopped'] } | SeatAnswer> {
    const l = await look(s);
    if ('reason' in l) return no(l.reason);
    if (!l.live && !l.adopted) return no('not_live', l.stopped);
    const refusal = kept(l);
    if (refusal) return refusal;
    const r = await deps.http('GET', `${s.url}/api/seat/stop-precondition/${encodeURIComponent(s.session)}`);
    const j = obj(r.json), expected = obj(j.expected);
    if (r.status === 200 && str(expected.nodeId)) return { expected, stopped: l.stopped };
    return no(r.status === 404 && !str(j.code) ? 'too_old' : reasonOf(str(j.code)), l.stopped);
  }

  async function stop(s: Seat, { expected, stopped }: { expected: Json; stopped: Look['stopped'] }): Promise<SeatAnswer> {
    const r = await deps.http('POST', `${s.url}/api/seat/stop/${encodeURIComponent(s.session)}`, { reason: WHY, operator: PERSON, expected });
    const j = obj(r.json), code = str(j.code);
    if (r.status === 200 && j.ok === true) return { ok: true, stopped: true };
    log(`openrig seat stop: ${s.session}: HTTP ${r.status} ${code ?? ''}`);
    const reason = reasonOf(code);
    if (reason === 'not_live') return no(reason, { stopped: true });
    // No answer, or a stop that went part of the way: the seat itself says whether it is stopped.
    if ((r.status === 0 && !r.unsent) || j.partialEffect === true || code === 'stop_uncertain') {
      const l = await look(s);
      return 'live' in l && l.stopped.stopped ? { ok: true, stopped: true } : no('unconfirmed');
    }
    return no(reason, stopped);
  }

  /** The rows a seat has now; null when they could not be read. */
  async function rows(s: Seat): Promise<SeatTask[] | null> {
    const r = await deps.http('GET', `${s.url}/api/queue/list?state=pending,in-progress,blocked&destinationSession=${encodeURIComponent(s.session)}&compact=1&limit=2000`);
    if (r.status !== 200 || !Array.isArray(r.json)) return null;
    return list(r.json).flatMap(q => { const id = str(q.qitemId); return id ? [{ id, title: str(q.summary) || id, claimed: q.state === 'in-progress' }] : []; });
  }

  /** The seat the tasks go to: another one, running, or they would only wait elsewhere. */
  async function receiver(s: Seat, to: string): Promise<SeatReason | null> {
    const d = await find(to);
    if ('reason' in d) return d.reason;
    if (d.session === s.session || d.runtime === 'terminal') return 'failed';
    const l = await look(d);
    return 'reason' in l ? l.reason : l.live ? null : 'not_live';
  }

  async function plan(s: Seat, to: string): Promise<SeatAnswer> {
    const bad = await receiver(s, to);
    if (bad) return no(bad);
    const r = await deps.run(['seat', 'move-work', s.session, '--to', to, '--dry-run', ...audited], MOVE_MS);
    const j = printed(r);
    if (r.code !== 0 || j?.ok !== true) { const why = whyNot(r, j); return no(why === 'unconfirmed' ? 'failed' : why); }
    if (j.dryRun !== true || !Array.isArray(j.members) || j.nothingToMove) return no('failed');
    const there = await rows(s) ?? [], named = new Map(there.map(t => [t.id, t.title]));
    const task = (m: Json, skipped: string | null): SeatTask[] => {
      const id = str(m.qitemId);
      return id ? [{ id, title: named.get(id) ?? id, claimed: m.state === 'in-progress' || str(m.claimedAt) !== null, ...(skipped !== null ? { skipped } : {}) }] : [];
    };
    const tasks = [
      ...list(j.members).flatMap(m => { const a = obj(m.action); return task(m, a.kind === 'move' ? null : str(a.reason) ?? ''); }),
      ...list(j.omitted).filter(m => !NO_WORK.has(str(m.reason) ?? '')).flatMap(m => task(m, str(m.reason) ?? ''))
    ];
    // A reminder an outside tool set stays on the seat: said, and no reason to keep the agent up.
    const reminders = list(j.jobs).flatMap(x => { const job = str(x.jobId), a = obj(x.action); return job && a.kind === 'skip' && /^external\b/.test(str(a.reason) ?? '') ? [{ id: job, policy: str(x.policy) ?? '' }] : []; });
    const id = randomUUID();
    plans.set(id, { seat: s.session, to, text: JSON.stringify(j), tasks, reminders, seen: new Set([...there, ...tasks].map(t => t.id)) });
    for (const old of plans.keys()) { if (plans.size <= PLANS_MAX) break; plans.delete(old); }
    return { ok: true, plan: id, tasks, ...(reminders.length ? { reminders } : {}) };
  }

  /** Moves the tasks of a plan, all of them or `ok` false. */
  async function move(s: Seat, to: string, held: { text: string; tasks: SeatTask[] }): Promise<SeatAnswer> {
    const dir = await mkdtemp(join(tmpdir(), 'ledge-seat-'));
    let r: Out;
    try {
      const file = join(dir, 'plan.json');
      await writeFile(file, held.text, { mode: 0o600 });
      r = await deps.run(['seat', 'move-work', s.session, '--to', to, '--plan', file, '--strict', ...audited], MOVE_MS);
    } finally { await rm(dir, { recursive: true, force: true }); }
    const j = printed(r), known = (id: string): SeatTask => held.tasks.find(t => t.id === id) ?? { id, title: id, claimed: false };
    if (r.code !== 0 || j?.ok !== true) {
      const drift = list(j?.drift).flatMap(d => { const id = str(d.qitemId); return id ? [{ ...known(id), skipped: str(d.change) ?? '' }] : []; });
      return no(whyNot(r, j), drift.length ? { tasks: drift } : {});
    }
    if (!Array.isArray(j.outcomes)) return no('failed');
    const outcomes = new Map(list(j.outcomes).map(o => [str(o.qitemId), o]));
    const tasks: SeatTask[] = held.tasks.map(t => {
      const o = outcomes.get(t.id);
      return o?.outcome === 'moved' ? t : { ...t, skipped: str(o?.reason) ?? '' };
    });
    for (const m of [...list(j.omitted).filter(m => !NO_WORK.has(str(m.reason) ?? '')), ...list(j.drift)]) {
      const id = str(m.qitemId);
      if (id && !tasks.some(t => t.id === id && t.skipped !== undefined)) tasks.push({ ...known(id), skipped: str(m.reason) ?? str(m.change) ?? '' });
    }
    return tasks.some(t => t.skipped !== undefined) ? no('skipped', { tasks }) : { ok: true, tasks };
  }

  async function stopSeat(s: Seat, tasks: Extract<SeatAsk, { kind: 'stop' }>['tasks']): Promise<SeatAnswer> {
    const ready = await beforeStop(s);
    if (!('expected' in ready)) return ready;
    if (tasks === 'leave') return stop(s, ready);
    const held = plans.get(tasks.plan);
    if (!held || held.seat !== s.session || held.to !== tasks.to) return no('changed', ready.stopped);
    // A task that cannot move is known before any other has: none is moved for a stop that will not come.
    if (held.tasks.some(t => t.skipped !== undefined)) return no('skipped', { ...ready.stopped, tasks: held.tasks });
    const bad = await receiver(s, tasks.to);
    if (bad) return no(bad, ready.stopped);
    const went = await move(s, tasks.to, held);
    if (!went.ok) return { ...went, ...ready.stopped };
    const got = await stop(s, ready);
    // OpenRig has no single command for both: a task that came in between waits on a seat that is now stopped.
    const late = got.stopped ? (await rows(s) ?? []).filter(t => !held.seen.has(t.id)) : [];
    return { ...got, tasks: went.tasks, ...(held.reminders.length ? { reminders: held.reminders } : {}), ...(late.length ? { late } : {}) };
  }

  /** A launch OpenRig calls done: true only once the seat, read again, does not say otherwise. */
  async function landed(s: Seat, more: Partial<SeatAnswer>): Promise<SeatAnswer> {
    let l = await look(s);
    // What runs in a terminal is checked by OpenRig every few seconds: its last check may be of before the launch, and an agent wrongly said
    // to wait could be started afresh for nothing. So the seat is read again, past the next check.
    for (const until = now() + SETTLE_MS; 'attention' in l && l.attention && now() < until;) {
      await sleep(SETTLE_EVERY_MS);
      const again = await look(s);
      if ('live' in again) l = again;
    }
    if ('reason' in l) return { ok: true, ...more };
    if (l.attention) return no('attention', more);
    return l.stopped.stopped ? no('failed', l.stopped) : { ok: true, ...l.stopped, ...more };
  }
  /** A launch that did not go through, with where the seat stands. `wasStopped`: it was, before a launch that OpenRig refused. */
  async function fell(s: Seat, reason: SeatReason, wasStopped = false): Promise<SeatAnswer> {
    const l = await look(s);
    if ('reason' in l) return no(reason, wasStopped && reason !== 'attention' && reason !== 'unconfirmed' ? { stopped: true } : {});
    if (l.attention && (reason === 'failed' || reason === 'unconfirmed')) return no('attention');
    // OpenRig says « attention » too of a launch it took back: nothing waits in a terminal then.
    if (reason === 'attention') return l.stopped.stopped ? no('failed', l.stopped) : no('attention');
    return no(reason, l.stopped);
  }

  /** `rig launch` of one seat: its current conversation, its saved model. */
  async function launch(s: Seat, wasStopped?: boolean): Promise<SeatAnswer> {
    const start = () => deps.run(['launch', s.rigId, s.logicalId, '--json'], LAUNCH_MS);
    let r = await start(), j = printed(r);
    // OpenRig launches from a snapshot of the team, and takes its own only some minutes after the team started. One taken now, the seat
    // already stopped, brings back the same conversation. « Tout de suite » has just taken one: a second would only outlast the wait for the answer.
    if (!wasStopped && r.code !== 0 && whyNot(r, j) === 'no_snapshot' && (await deps.run(['snapshot', s.rigId], SNAPSHOT_MS)).code === 0) { r = await start(); j = printed(r); }
    // It exits 0 and says `ok` too when it only held the seat, launching nothing.
    const nothing = Array.isArray(j?.launched) && !j.launched.length && !list(j.alreadyRunning).length;
    if (r.code === 0 && j?.ok === true && !nothing) {
      const conversation = CONVERSATION[str(list(j.launched).find(n => n.logicalId === s.logicalId)?.status) ?? ''];
      return landed(s, conversation ? { conversation } : {});
    }
    log(`openrig seat launch: ${s.session}: exit ${r.code} ${str(j?.code) ?? ''}`);
    return fell(s, nothing ? 'failed' : whyNot(r, j), wasStopped);
  }

  /** Says nothing of the agent, which it does not touch. */
  async function setModel(s: Seat, model: string): Promise<SeatAnswer> {
    const r = await deps.run(['seat', 'set-model', s.session, '--model', model, ...audited], SET_MS);
    const j = printed(r);
    return r.code === 0 && j?.ok === true ? { ok: true } : no(whyNot(r, j));
  }

  async function modelNow(s: Seat, model: string): Promise<SeatAnswer> {
    const ready = await beforeStop(s);
    if (!('expected' in ready)) return ready;
    // The launch reads the conversation from a snapshot: without one, a stopped seat could not come back.
    const shot = await deps.run(['snapshot', s.rigId], SNAPSHOT_MS);
    if (shot.code !== 0) return no(shot.code === null ? 'failed' : 'no_snapshot', ready.stopped);
    const saved = await setModel(s, model);
    if (!saved.ok) return { ...saved, ...ready.stopped };
    const stopped = await stop(s, ready);
    return stopped.ok ? launch(s, true) : stopped;
  }

  async function fresh(s: Seat, recap: boolean): Promise<SeatAnswer> {
    const l = await look(s);
    if ('reason' in l) return no(l.reason);
    const refusal = kept(l);
    if (refusal) return refusal;
    const r = await deps.run(['seat', 'launch', s.session, '--fresh', '--stop', ...(recap ? ['--recap'] : []), ...audited], LAUNCH_MS);
    const j = printed(r);
    if (r.code !== 0 || j?.ok !== true) {
      log(`openrig seat fresh: ${s.session}: exit ${r.code} ${str(j?.code) ?? ''}`);
      return fell(s, whyNot(r, j));
    }
    const given = j.recap === 'consumed' || j.recap === 'accepted' ? 'given' : j.recap === 'unconfirmed' ? 'unconfirmed' : 'none';
    return landed(s, { conversation: 'new', ...(recap ? { recap: given } : {}) });
  }

  /** A read or a send that failed: because the seat does not run, when OpenRig says so. */
  const unlessDown = async (s: Seat, reason: SeatReason): Promise<SeatAnswer> => {
    const l = reason === 'failed' ? await look(s) : null;
    return no(l && 'live' in l && !l.live ? 'not_live' : reason);
  };

  async function write(s: Seat, text: string): Promise<SeatAnswer> {
    // `--` ends the options: what follows is the seat and the text, whatever they start with.
    const r = await deps.run(['send', '--', s.session, text], SEND_MS);
    // It also exits 0 for a text typed and not confirmed, or kept for later.
    if (r.code === 0) return /^Sent to /m.test(r.stdout) ? { ok: true } : no('unconfirmed');
    if (r.code === null) return no('failed');
    // `rig` was cut short: the message, Node's own, quotes the command, so the text too, and proves nothing.
    if (r.stderr.startsWith('Command failed:') || TYPED.test(r.stderr) || !NOT_TYPED.test(r.stderr)) return no('unconfirmed');
    if (/^Refused: .* is at an interactive prompt|^OpenRig couldn't submit its earlier message/m.test(r.stderr)) return no('prompt_open');
    return unlessDown(s, 'failed');
  }

  async function capture(s: Seat): Promise<SeatAnswer> {
    // Never `--readable`: it resizes the terminal, which its agent and whoever watches it would see.
    const r = await deps.run(['capture', s.session, '--lines', String(CAPTURE_LINES), '--json'], READ_MS);
    const text = str(printed(r)?.content);
    if (r.code === 0 && text !== null) return { ok: true, text: text.slice(-CAPTURE_MAX), at: now() };
    return unlessDown(s, /^error: unknown (command|option)/m.test(r.stderr) ? 'too_old' : 'failed');
  }

  async function run(session: string, a: SeatAsk): Promise<SeatAnswer> {
    const s = await find(session);
    if ('reason' in s) return no(s.reason);
    if (a.kind === 'capture') return capture(s);
    if (a.kind === 'read') { const l = await look(s); return 'reason' in l ? no(l.reason) : { ok: true, adopted: l.adopted, ...l.stopped }; }
    // A plain terminal has no agent, no conversation and no model.
    if (s.runtime === 'terminal') return no('failed');
    switch (a.kind) {
      case 'write': return write(s, a.text);
      case 'plan': return plan(s, a.to);
      case 'stop': return stopSeat(s, a.tasks);
      case 'fresh': return fresh(s, a.recap);
      case 'model': return a.when === 'next' ? setModel(s, a.model) : modelNow(s, a.model);
      case 'launch': return launch(s);
    }
  }

  return {
    async ask(session, a) {
      let got: SeatAnswer;
      try {
        // Reading a seat or its screen and typing a text change nothing an action does: they wait for none.
        got = a.kind === 'read' || a.kind === 'capture' || a.kind === 'write' ? await run(session, a) : await deps.exclusive(() => run(session, a)) ?? no('busy');
      } catch { got = no('failed'); }
      // By its reason alone: an error's own words may quote the text.
      if (!got.ok) log(`openrig seat ${a.kind}: ${JSON.stringify(session)}: ${got.reason}`);
      return got;
    }
  };
}
