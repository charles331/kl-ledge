// #164 lot 3: the gestures on one agent's seat, against a fake `rig` and a fake OpenRig API. Tasks move before an agent stops, and
// nothing stops when a task did not move.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { OpenRigState, SeatAsk } from '@ledge/protocol';
import { createOpenRig } from '../src/daemon/openrig.js';
import { createSeats } from '../src/daemon/openrigSeats.js';

const SEAT = 'dev-back@team', LEAD = 'pilot-lead@team', EXPECTED = { nodeId: 'n1', sessionId: 's1' };
type Out = { code: number | null; stdout: string; stderr: string };
const say = (json: unknown, code = 0): Out => ({ code, stdout: JSON.stringify(json, null, 2), stderr: '' });
const err = (stderr: string, code = 1): Out => ({ code, stdout: '', stderr });
const node = (session: string, runtime = 'claude-code', logicalId = 'dev.back') => ({ logicalId, session, runtime, model: null, sessionStatus: 'running', lifecycleState: 'running', activity: 'idle', stopped: false, work: 0 });

const member = (qitemId: string, action: unknown = { kind: 'move', wake: 'none' }, state = 'pending') => ({ qitemId, state, claimedAt: state === 'in-progress' ? 'then' : null, action, check: `c-${qitemId}` });
const dryRun = (members: unknown[], more: object = {}) => ({ ok: true, dryRun: true, source: { nodeId: 'n1' }, destination: { nodeId: 'n2' }, members, jobs: [], omitted: [], ...more });
const moved = (ids: string[], more: object = {}) => ({ ok: true, dryRun: false, outcomes: ids.map(qitemId => ({ qitemId, outcome: 'moved' })), jobOutcomes: [], drift: [], notIncluded: [], omitted: [], ...more });

/** What OpenRig's seat status says beside the session: the words of OpenRig 0.8.1. */
interface Status { startup: string | null; lifecycle: string; liveness: object; guard: object; queue: unknown[] }
const OFF = { nodeId: 'n1', desired: false, effective: false, pending: false, desiredMode: 'off', effectiveMode: 'off', heldCount: 0 };
/** Claude's resume prompt, a harness that did not start, a pane whose agent is gone: the session still reads `running`. */
const PROMPT = { startup: 'attention_required', lifecycle: 'attention_required' };

/** A machine whose seat runs; `rig` answers what the test says, by the command's first words, and each call is written down in order. */
function machine(over: { rig?: Record<string, Out | (() => Out)>; stop?: () => { status: number; json: unknown }; precondition?: { status: number; json: unknown }; busy?: boolean; origin?: string; twin?: string } & Partial<Status> = {}) {
  const calls: string[][] = [], posts: unknown[] = [], order: string[] = [], plans: Array<{ path: string; text: string }> = [], seat: Partial<Status> & { status: string | null } = { status: 'running', startup: over.startup, lifecycle: over.lifecycle, liveness: over.liveness, guard: over.guard, queue: over.queue };
  let locked = false;
  /** The clock moves only when the service waits; `onWait` is what OpenRig does meanwhile. */
  const clock = { at: 1234, onWait: () => {} };
  const answers: Record<string, Out | (() => Out)> = {
    'seat move-work --dry-run': say(dryRun([member('q1', undefined, 'in-progress'), member('q2')])), 'seat move-work': say(moved(['q1', 'q2'])),
    'snapshot': { code: 0, stdout: 'Snapshot created: snap1\n', stderr: '' }, 'seat set-model': say({ ok: true, changed: true }),
    'launch': () => { seat.status = 'running'; return say({ ok: true, launched: [{ logicalId: 'dev.back', status: 'resumed' }] }); },
    'seat launch': say({ ok: true, recap: 'consumed' }), 'send': { code: 0, stdout: `Sent to ${SEAT}\n`, stderr: '' }, 'capture': say({ ok: true, sessionName: SEAT, content: 'a line\n$ ' }),
    ...over.rig
  };
  const state = { installed: true, daemon: { state: 'running', port: 7433 }, kernel: { state: 'ready' }, at: 'now', rigs: [
    { id: 'rig1', name: 'team', nodes: [node(SEAT), node(LEAD, 'codex', 'pilot.lead')] }, { id: 'rig2', name: 'other', nodes: [node('dev-back@other'), node('human@other', 'terminal', 'op.human')] },
    ...(over.twin ? [{ id: 'rig3', name: 'team', nodes: [node(over.twin)] }] : [])
  ] } as unknown as OpenRigState;
  const seats = createSeats({
    now: () => clock.at, sleep: async ms => { clock.at += ms; clock.onWait(); }, state: async () => state,
    exclusive: async work => { if (over.busy || locked) return null; locked = true; try { return await work(); } finally { locked = false; } },
    run: async args => {
      calls.push(args);
      const verb = args[0] === 'seat' ? `seat ${args[1]}${args.includes('--dry-run') ? ' --dry-run' : ''}` : args[0]!;
      order.push(verb);
      const plan = args.indexOf('--plan');
      if (plan >= 0) plans.push({ path: args[plan + 1]!, text: readFileSync(args[plan + 1]!, 'utf8') });
      const a = answers[verb]!;
      return typeof a === 'function' ? a() : a;
    },
    http: async (method, url, body) => {
      const path = url.replace('http://127.0.0.1:7433', '');
      if (path.startsWith('/api/seat/status/')) return { status: 200, json: {
        origin: over.origin ?? 'launched', session_status: seat.status, startup_status: seat.startup ?? 'ready', lifecycle_state: seat.lifecycle ?? (seat.status === 'running' ? 'running' : 'recoverable'),
        ...(seat.liveness ? { agent_liveness: seat.liveness } : {}), typingGuard: seat.guard ?? OFF } };
      if (path.startsWith('/api/seat/stop-precondition/')) { order.push('precondition'); return over.precondition ?? { status: 200, json: { contract: 'seat-stop.v1', expected: EXPECTED } }; }
      if (path.startsWith('/api/queue/list')) return { status: 200, json: seat.queue ?? [{ qitemId: 'q1', state: 'in-progress', summary: 'Fix the login', body: 'secret body' }] };
      if (method === 'POST' && path === `/api/seat/stop/${encodeURIComponent(SEAT)}`) {
        order.push('stop'); posts.push(body);
        if (over.stop) return over.stop();
        seat.status = 'exited';
        return { status: 200, json: { ok: true } };
      }
      return { status: 404, json: undefined };
    }
  });
  return { seats, calls, posts, order, plans, seat, clock, ask: (a: SeatAsk, name = SEAT) => seats.ask(name, a) };
}
const PERSON = ['--operator', 'ledge@external', '--json'];
const reasonOf = (args: string[]) => args[args.indexOf('--reason') + 1]!;
async function planned(m: ReturnType<typeof machine>) { return { to: LEAD, plan: (await m.ask({ kind: 'plan', to: LEAD })).plan! }; }

describe('#164 stopping a seat', () => {
  it('lists the tasks, their title and never their text', async () => {
    const m = machine();
    const got = await m.ask({ kind: 'plan', to: LEAD });
    expect(got).toEqual({ ok: true, plan: expect.any(String), tasks: [{ id: 'q1', title: 'Fix the login', claimed: true }, { id: 'q2', title: 'q2', claimed: false }] });
    expect(m.calls).toEqual([['seat', 'move-work', SEAT, '--to', LEAD, '--dry-run', '--reason', reasonOf(m.calls[0]!), ...PERSON]]);
    expect(JSON.stringify(got)).not.toContain('secret');
  });

  it('moves the tasks with that exact plan and --strict, then stops the seat it read, and keeps no file', async () => {
    const m = machine();
    const tasks = await planned(m);
    m.order.length = 0;
    expect(await m.ask({ kind: 'stop', tasks })).toEqual({ ok: true, stopped: true, tasks: [{ id: 'q1', title: 'Fix the login', claimed: true }, { id: 'q2', title: 'q2', claimed: false }] });
    expect(m.order).toEqual(['precondition', 'seat move-work', 'stop']);
    const move = m.calls[1]!;
    expect(move).toEqual(['seat', 'move-work', SEAT, '--to', LEAD, '--plan', m.plans[0]!.path, '--strict', '--reason', reasonOf(move), ...PERSON]);
    expect(JSON.parse(m.plans[0]!.text)).toEqual(dryRun([member('q1', undefined, 'in-progress'), member('q2')]));
    expect(existsSync(m.plans[0]!.path)).toBe(false);
    expect(m.posts).toEqual([{ reason: expect.any(String), operator: 'ledge@external', expected: EXPECTED }]);
  });

  it('checks an empty list too: a task may have come since', async () => {
    const m = machine({ rig: { 'seat move-work --dry-run': say(dryRun([])), 'seat move-work': say({ ok: false, code: 'plan_changed', drift: [{ qitemId: 'q9', change: 'arrived since the preview' }] }, 1) } });
    expect(await m.ask({ kind: 'stop', tasks: await planned(m) })).toEqual({ ok: false, reason: 'changed', stopped: false, tasks: [{ id: 'q9', title: 'q9', claimed: false, skipped: 'arrived since the preview' }] });
    expect(m.posts).toEqual([]);
  });

  it.each<[string, Out, string]>([
    ['the plan changed', say({ ok: false, code: 'plan_changed', drift: [] }, 1), 'changed'],
    ['a task was skipped', say(moved(['q1'], { outcomes: [{ qitemId: 'q1', outcome: 'moved' }, { qitemId: 'q2', outcome: 'skipped', reason: 'held' }] })), 'skipped'],
    ['a task has no outcome', say(moved(['q1'])), 'skipped'],
    ['a task was left out', say(moved(['q1', 'q2'], { omitted: [{ qitemId: 'q3', state: 'pending', reason: 'transfer_fenced' }] })), 'skipped'],
    ['the move is refused', say({ ok: false, code: 'seat_address_conflict' }, 1), 'failed'],
    ['its answer is lost', err('The move\'s answer was lost'), 'unconfirmed'],
    ['`rig` is gone', { code: null, stdout: '', stderr: '' }, 'failed'],
    ['it answers something else', say({ ok: true }), 'failed']
  ])('stops nothing when %s', async (_what, out, reason) => {
    const m = machine({ rig: { 'seat move-work': out } });
    expect(await m.ask({ kind: 'stop', tasks: await planned(m) })).toMatchObject({ ok: false, reason, stopped: false });
    expect(m.posts).toEqual([]);
  });

  it('moves nothing when the list already says a task cannot move, and says which', async () => {
    const m = machine({ rig: { 'seat move-work --dry-run': say(dryRun([member('q1'), member('q2', { kind: 'skip', reason: 'timer held' })], { omitted: [
      { qitemId: 'q3', state: 'pending', reason: 'transfer_fenced' }, { qitemId: 'q4', state: 'pending', reason: 'roster_ready_notice' }, { qitemId: 'q5', state: 'pending', reason: 'own_prompt_escalation' }] })) } });
    const got = await m.ask({ kind: 'stop', tasks: await planned(m) });
    // OpenRig's own notices about the seat are no work: they do not hold the stop back.
    expect(got).toMatchObject({ ok: false, reason: 'skipped', stopped: false, tasks: [{ id: 'q1' }, { id: 'q2', skipped: 'timer held' }, { id: 'q3', skipped: 'transfer_fenced' }] });
    expect(got.tasks).toHaveLength(3);
    expect(m.order.filter(o => o === 'seat move-work' || o === 'stop')).toEqual([]);
  });

  it('a plan it does not hold, or made for another seat or destination, is a changed one', async () => {
    const m = machine();
    const { plan } = await planned(m);
    m.calls.length = 0;
    for (const [name, tasks] of [[SEAT, { to: LEAD, plan: 'nope' }], [SEAT, { to: 'dev-back@other', plan }], ['dev-back@other', { to: LEAD, plan }]] as const)
      expect(await m.ask({ kind: 'stop', tasks }, name)).toMatchObject({ ok: false, reason: 'changed', stopped: false });
    expect(m.calls).toEqual([]); expect(m.posts).toEqual([]);
  });

  it('never moves tasks to the seat itself, to an unknown one or to a stopped one', async () => {
    const m = machine();
    expect(await m.ask({ kind: 'plan', to: SEAT })).toMatchObject({ ok: false, reason: 'failed' });
    expect(await m.ask({ kind: 'plan', to: 'nobody@team' })).toMatchObject({ ok: false, reason: 'unknown_seat' });
    const tasks = await planned(m);
    m.calls.length = 0; m.seat.status = 'exited';
    expect(await m.ask({ kind: 'plan', to: LEAD })).toMatchObject({ ok: false, reason: 'not_live' });
    expect(tasks.plan).toBeTruthy(); expect(m.calls).toEqual([]);
  });

  it('`leave` stops without a move', async () => {
    const m = machine();
    expect(await m.ask({ kind: 'stop', tasks: 'leave' })).toEqual({ ok: true, stopped: true });
    expect(m.calls).toEqual([]); expect(m.order).toEqual(['precondition', 'stop']);
  });

  it('a seat that stopped by itself is said so, before and after the move', async () => {
    const before = machine();
    const tasks = await planned(before);
    before.seat.status = 'exited'; before.calls.length = 0;
    expect(await before.ask({ kind: 'stop', tasks })).toEqual({ ok: false, reason: 'not_live', stopped: true });
    expect(before.calls).toEqual([]);
    const after = machine({ stop: () => ({ status: 409, json: { ok: false, code: 'session_not_live' } }) });
    expect(await after.ask({ kind: 'stop', tasks: await planned(after) })).toMatchObject({ ok: false, reason: 'not_live', stopped: true, tasks: [{ id: 'q1' }, { id: 'q2' }] });
  });

  it.each<[string, { status: number; json: unknown }, string | null, object]>([
    ['the seat changed', { status: 409, json: { ok: false, code: 'selection_changed' } }, 'running', { ok: false, reason: 'changed', stopped: false }],
    ['OpenRig refuses', { status: 409, json: { ok: false, code: 'typing_guard_enabled' } }, 'running', { ok: false, reason: 'protected', stopped: false }],
    ['no answer came, and it is down', { status: 0, json: undefined }, 'exited', { ok: true, stopped: true }],
    ['no answer came, and it still runs', { status: 0, json: undefined }, 'running', { ok: false, reason: 'unconfirmed' }],
    ['it stopped only in part', { status: 409, json: { ok: false, code: 'stop_uncertain', partialEffect: true } }, 'running', { ok: false, reason: 'unconfirmed' }]
  ])('when %s, the answer says what is known of the seat', async (_what, answer, status, want) => {
    const m = machine({ stop: () => { m.seat.status = status; return answer; } });
    expect(await m.ask({ kind: 'stop', tasks: 'leave' })).toEqual(want);
  });

  it('an OpenRig without the checked stop is too old, and nothing moved', async () => {
    const m = machine({ precondition: { status: 404, json: undefined } });
    const tasks = await planned(m);
    m.calls.length = 0;
    expect(await m.ask({ kind: 'stop', tasks })).toEqual({ ok: false, reason: 'too_old', stopped: false });
    expect(m.calls).toEqual([]);
  });
});

describe('#164 another model, a fresh start, a launch', () => {
  const setModel = (args: string[]) => ['seat', 'set-model', SEAT, '--model', 'claude-opus-5-6', '--reason', reasonOf(args), ...PERSON];
  it('at the next launch: only saved', async () => {
    const m = machine();
    expect(await m.ask({ kind: 'model', model: 'claude-opus-5-6', when: 'next' })).toEqual({ ok: true });
    expect(m.calls).toEqual([setModel(m.calls[0]!)]); expect(m.posts).toEqual([]);
  });

  it('now: a snapshot, the model, the stop, the launch of that agent in its own rig', async () => {
    const m = machine();
    expect(await m.ask({ kind: 'model', model: 'claude-opus-5-6', when: 'now' })).toEqual({ ok: true, stopped: false, conversation: 'same' });
    expect(m.order).toEqual(['precondition', 'snapshot', 'seat set-model', 'stop', 'launch']);
    expect(m.calls).toEqual([['snapshot', 'rig1'], setModel(m.calls[1]!), ['launch', 'rig1', 'dev.back', '--json']]);
    expect(m.posts).toMatchObject([{ expected: EXPECTED }]);
  });

  it.each<[string, Record<string, Out>, object, string]>([
    ['the snapshot', { snapshot: err('Snapshot failed: disk') }, { reason: 'no_snapshot', stopped: false }, 'snapshot'],
    ['the model', { 'seat set-model': say({ ok: false, code: 'policy' }, 1) }, { reason: 'failed', stopped: false }, 'seat set-model'],
    ['the launch, rolled back', { launch: say({ ok: false, code: 'attention_required', status: 'attention_required' }, 1) }, { reason: 'failed', stopped: true }, 'launch'],
    ['the launch', { launch: say({ ok: false, code: 'awaiting-decision', status: 'awaiting-decision' }, 1) }, { reason: 'failed', stopped: true }, 'launch'],
    ['the launch, for want of a snapshot', { launch: say({ ok: false, code: 'no_usable_snapshot' }, 1) }, { reason: 'no_snapshot', stopped: true }, 'launch'],
    ['the launch, which starts nothing', { launch: say({ ok: true, launched: [], held: [] }) }, { reason: 'failed', stopped: true }, 'launch'],
    ['the launch\'s answer', { launch: err('timed out') }, { reason: 'unconfirmed', stopped: true }, 'launch']
  ])('now, when %s fails: said with where the seat stands, and nothing after it', async (_what, rig, want, last) => {
    const m = machine({ rig });
    expect(await m.ask({ kind: 'model', model: 'claude-opus-5-6', when: 'now' })).toEqual({ ok: false, ...want });
    expect(m.order.at(-1)).toBe(last);
  });

  it('now, when the stop is refused: no launch', async () => {
    const m = machine({ stop: () => ({ status: 409, json: { ok: false, code: 'selection_changed' } }) });
    expect(await m.ask({ kind: 'model', model: 'claude-opus-5-6', when: 'now' })).toEqual({ ok: false, reason: 'changed', stopped: false });
    expect(m.order.at(-1)).toBe('stop');
  });

  it.each([[true, 'consumed', 'given'], [true, 'accepted', 'given'], [true, 'unconfirmed', 'unconfirmed'], [true, undefined, 'none'], [false, undefined, undefined]])('fresh, exchanges asked for %s and OpenRig saying %s: %s', async (recap, said, want) => {
    const m = machine({ rig: { 'seat launch': say({ ok: true, ...(said ? { recap: said } : {}) }) } });
    expect(await m.ask({ kind: 'fresh', recap })).toEqual({ ok: true, stopped: false, conversation: 'new', ...(want ? { recap: want } : {}) });
    expect(m.calls).toEqual([['seat', 'launch', SEAT, '--fresh', '--stop', ...(recap ? ['--recap'] : []), '--reason', reasonOf(m.calls[0]!), ...PERSON]]);
  });

  it('fresh, failed after the stop: said stopped; an outcome OpenRig does not know: unconfirmed', async () => {
    const m = machine({ rig: { 'seat launch': () => { m.seat.status = 'exited'; return say({ ok: false, code: 'launch_failed' }, 2); } } });
    expect(await m.ask({ kind: 'fresh', recap: false })).toEqual({ ok: false, reason: 'failed', stopped: true });
    const lost = machine({ rig: { 'seat launch': say({ ok: false, code: 'launch_outcome_unknown', status: 'unknown' }, 1) } });
    expect(await lost.ask({ kind: 'fresh', recap: false })).toEqual({ ok: false, reason: 'unconfirmed', stopped: false });
  });

  it('launch brings the seat back, and a seat already running is left as it is', async () => {
    const m = machine();
    m.seat.status = 'exited';
    expect(await m.ask({ kind: 'launch' })).toEqual({ ok: true, stopped: false, conversation: 'same' });
    expect(m.calls).toEqual([['launch', 'rig1', 'dev.back', '--json']]);
    const up = machine({ rig: { launch: say({ ok: true, code: 'already_running', launched: [], alreadyRunning: [{ logicalId: 'dev.back' }] }) } });
    expect(await up.ask({ kind: 'launch' })).toEqual({ ok: true, stopped: false });
  });
});

describe('#164 a launch in a team OpenRig has no snapshot of yet', () => {
  /** OpenRig takes its own snapshots only some minutes after a team starts; it launches a stopped seat from one, even taken after the stop. */
  const young = (snapshot: Out) => {
    let shot = false;
    const m = machine({ rig: {
      'snapshot': () => { shot = snapshot.code === 0; return snapshot; },
      'launch': () => { if (!shot) return say({ ok: false, code: 'no_usable_snapshot' }, 1); m.seat.status = 'running'; return say({ ok: true, launched: [{ logicalId: 'dev.back', status: 'resumed' }] }); }
    } });
    m.seat.status = 'exited';
    return m;
  };

  it('takes the snapshot, then launches', async () => {
    const m = young({ code: 0, stdout: 'Snapshot created: snap1\n', stderr: '' }), launch = ['launch', 'rig1', 'dev.back', '--json'];
    expect(await m.ask({ kind: 'launch' })).toEqual({ ok: true, stopped: false, conversation: 'same' });
    expect(m.calls).toEqual([launch, ['snapshot', 'rig1'], launch]);
  });

  it('says that there is none when it cannot be taken, and tries no further', async () => {
    const m = young(err('Snapshot failed: disk'));
    expect(await m.ask({ kind: 'launch' })).toEqual({ ok: false, reason: 'no_snapshot', stopped: true });
    expect(m.order).toEqual(['launch', 'snapshot']);
  });
});

describe('#164 a conversation that no longer exists', () => {
  /** OpenRig 0.8.1's answer when the agent itself reports that it has no such conversation: it took the launch back. */
  const gone = (why: string, code = 'awaiting-decision') => say({ ok: false, code, status: code, error: `Original session unresumable: Harness launch failed: ${why}. The blank session was rolled back; no session is running.` }, 1);
  const CLAUDE = 'Claude resume failed: no conversation found for the requested session', CODEX = 'Codex resume failed: no saved session found for the requested session';

  it.each([CLAUDE, CODEX])('is a reason of its own: %s', async why => {
    const m = machine({ rig: { launch: gone(why) } });
    m.seat.status = 'superseded';
    expect(await m.ask({ kind: 'launch' })).toEqual({ ok: false, reason: 'no_conversation', stopped: true });
    const now = machine({ rig: { launch: gone(why) } });
    expect(await now.ask({ kind: 'model', model: 'm', when: 'now' })).toEqual({ ok: false, reason: 'no_conversation', stopped: true });
  });

  it.each([
    ['one that may be an earlier launch\'s', gone('Claude resume could not be verified; launch retained: the "No conversation found" on screen may be from an earlier launch')],
    ['a resume that failed for another reason', gone('resume attempted but the runtime reported fresh continuity')], ['another code', gone(CLAUDE, 'failed')]
  ])('is not said of %s', async (_n, launch) => {
    const m = machine({ rig: { launch } });
    m.seat.status = 'superseded';
    expect(await m.ask({ kind: 'launch' })).toEqual({ ok: false, reason: 'failed', stopped: true });
  });
});

describe('#164 an agent that does not work is never said to run', () => {
  const refused = (error: string, stage?: string) => say({ ok: false, code: 'attention_required', status: 'attention_required', error, launched: [{ logicalId: 'dev.back', status: 'attention_required', error, ...(stage ? { stage } : {}) }], held: [] }, 1);
  it.each<[string, Out]>([
    ['Claude\'s resume prompt', refused('Claude is waiting at its resume selection prompt.')],
    ['a harness that did not start', refused('Harness not started: no usable persisted launch recipe for dev.back.', 'harness_not_started')]
  ])('%s, after « now » and a launch: `attention`, without `stopped`', async (_what, out) => {
    for (const a of [{ kind: 'model', model: 'm', when: 'now' }, { kind: 'launch' }] as SeatAsk[]) {
      const m = machine({ rig: { launch: () => { Object.assign(m.seat, { status: 'running', ...PROMPT }); return out; } } });
      expect(await m.ask(a)).toEqual({ ok: false, reason: 'attention' });
    }
  });
  it('said by the launch, before the seat\'s status shows it: still not said to run', async () => {
    const m = machine({ rig: { launch: refused('Claude is waiting at its resume selection prompt.') } });
    expect(await m.ask({ kind: 'launch' })).toEqual({ ok: false, reason: 'attention' });
  });

  it.each<[string, Partial<Status>, object]>([
    ['its startup waits', PROMPT, { ok: false, reason: 'attention', conversation: 'same' }],
    ['its startup failed', { startup: 'failed' }, { ok: false, reason: 'attention', conversation: 'same' }],
    ['only a shell is there', { liveness: { state: 'not_verified', reason: 'shell_foreground', command: 'bash', observedAt: 'now' } }, { ok: false, reason: 'attention', conversation: 'same' }],
    ['its startup is not over', { startup: 'pending' }, { ok: true, conversation: 'same' }]
  ])('a launch OpenRig calls done is read again: %s', async (_what, status, want) => {
    const m = machine({ rig: { launch: () => { Object.assign(m.seat, { status: 'running', ...status }); return say({ ok: true, launched: [{ logicalId: 'dev.back', status: 'resumed' }] }); } } });
    m.seat.status = 'exited';
    expect(await m.ask({ kind: 'launch' })).toEqual(want);
  });
  it('a launch OpenRig calls done, whose agent is already gone', async () => {
    const m = machine({ rig: { launch: say({ ok: true, launched: [{ logicalId: 'dev.back', status: 'resumed' }] }) } });
    m.seat.status = 'exited';
    expect(await m.ask({ kind: 'launch' })).toEqual({ ok: false, reason: 'failed', stopped: true });
  });

  it('fresh: OpenRig\'s word, and the seat read again after a success', async () => {
    const said = machine({ rig: { 'seat launch': () => { Object.assign(said.seat, PROMPT); return say({ ok: false, code: 'attention_required', status: 'attention_required', message: 'Fresh startup failed and the new process could not be confirmed stopped' }, 1); } } });
    expect(await said.ask({ kind: 'fresh', recap: false })).toEqual({ ok: false, reason: 'attention' });
    const read = machine({ rig: { 'seat launch': () => { Object.assign(read.seat, PROMPT); return say({ ok: true, recap: 'none' }); } } });
    expect(await read.ask({ kind: 'fresh', recap: true })).toEqual({ ok: false, reason: 'attention', conversation: 'new', recap: 'none' });
  });
  it('a stop refused to an agent that waits at a prompt does not say it runs', async () => {
    const m = machine({ ...PROMPT, stop: () => ({ status: 409, json: { ok: false, code: 'selection_changed' } }) });
    expect(await m.ask({ kind: 'stop', tasks: 'leave' })).toEqual({ ok: false, reason: 'changed' });
  });

  // OpenRig checks what runs in a terminal every 5 s: right after a launch, its last check may be of before it.
  const STALE = { ...PROMPT, liveness: { state: 'not_verified', reason: 'shell_foreground', command: 'bash', observedAt: 'before' } }, FINE = { startup: 'ready', lifecycle: 'running', liveness: undefined };
  const done: Array<[SeatAsk, string, Out, object]> = [
    [{ kind: 'launch' }, 'launch', say({ ok: true, launched: [{ logicalId: 'dev.back', status: 'resumed' }] }), { conversation: 'same' }],
    [{ kind: 'model', model: 'm', when: 'now' }, 'launch', say({ ok: true, launched: [{ logicalId: 'dev.back', status: 'resumed' }] }), { conversation: 'same' }],
    [{ kind: 'fresh', recap: true }, 'seat launch', say({ ok: true, recap: 'consumed' }), { conversation: 'new', recap: 'given' }]
  ];
  it.each(done)('a good launch is not judged on a check of before it: $kind', async (a, verb, out, more) => {
    const m = machine({ rig: { [verb]: () => { Object.assign(m.seat, { status: 'running', ...STALE }); return out; } } });
    m.clock.onWait = () => { if (m.clock.at - 1234 >= 6000) Object.assign(m.seat, FINE); };
    expect(await m.ask(a)).toEqual({ ok: true, stopped: false, ...more });
    expect(m.clock.at - 1234).toBeLessThan(8000); // it stops at the first good read
  });
  it.each(done)('and one that still waits after 10 s does wait: $kind', async (a, verb, out, more) => {
    const m = machine({ rig: { [verb]: () => { Object.assign(m.seat, { status: 'running', ...STALE }); return out; } } });
    expect(await m.ask(a)).toEqual({ ok: false, reason: 'attention', ...more });
    expect(m.clock.at - 1234).toBeGreaterThanOrEqual(10_000); expect(m.clock.at - 1234).toBeLessThan(13_000);
  });
  it('a seat that reads well, or a launch OpenRig itself says waits, is not waited for', async () => {
    const well = machine();
    await well.ask({ kind: 'launch' });
    expect(well.clock.at).toBe(1234);
    const waits = machine({ ...PROMPT, rig: { launch: refused('Claude is waiting at its resume selection prompt.') } });
    expect(await waits.ask({ kind: 'launch' })).toEqual({ ok: false, reason: 'attention' });
    expect(waits.clock.at).toBe(1234);
  });
  it('a seat that stops while it is read again is said stopped', async () => {
    const m = machine({ ...PROMPT, rig: { launch: done[0]![2] } });
    m.clock.onWait = () => { m.seat.status = 'exited'; };
    expect(await m.ask({ kind: 'launch' })).toEqual({ ok: false, reason: 'failed', stopped: true });
  });

  it.each([['resumed', 'same'], ['fresh', 'new'], ['fresh-primed', 'new'], ['rebuilt', 'new'], ['operator_recovered', undefined]])('a launch that ends `%s`: conversation %s', async (status, conversation) => {
    const m = machine({ rig: { launch: () => { m.seat.status = 'running'; return say({ ok: true, launched: [{ logicalId: 'pilot.lead', status: 'resumed' }, { logicalId: 'dev.back', status }] }); } } });
    expect(await m.ask({ kind: 'launch' })).toEqual({ ok: true, stopped: false, ...(conversation ? { conversation } : {}) });
  });
});

describe('#164 a seat with typing protection', () => {
  const guard = (desiredMode: string, effectiveMode = desiredMode, level?: string) => ({ ...OFF, desired: desiredMode === 'hold', effective: effectiveMode === 'hold', desiredMode, effectiveMode, ...(level ? { desiredLevel: level, effectiveLevel: level } : {}) });
  const GESTURES: SeatAsk[] = [{ kind: 'stop', tasks: 'leave' }, { kind: 'fresh', recap: false }, { kind: 'model', model: 'm', when: 'now' }];
  it.each<[string, object]>([['hold', guard('hold')], ['hold, not in effect yet', guard('hold', 'off')], ['hold, being lifted', guard('off', 'hold')], ['draft-aware', guard('draft-aware')], ['urgent-only', guard('hold', 'hold', 'urgent-only')]])('%s: refused before anything runs', async (_what, g) => {
    for (const a of GESTURES) {
      const m = machine({ guard: g });
      expect(await m.ask(a)).toEqual({ ok: false, reason: 'protected', stopped: false });
      expect(m.calls).toEqual([]); expect(m.posts).toEqual([]);
    }
    const m = machine({ guard: g }), tasks = await planned(m);
    m.calls.length = 0;
    expect(await m.ask({ kind: 'stop', tasks })).toEqual({ ok: false, reason: 'protected', stopped: false });
    expect(m.calls).toEqual([]);
  });
  it.each<[string, object]>([['off', guard('off')], ['queue-only', guard('hold', 'hold', 'queue-only')], ['sends-only', guard('off', 'off', 'sends-only')]])('%s holds no stop back', async (_what, g) => {
    expect(await machine({ guard: g }).ask({ kind: 'stop', tasks: 'leave' })).toEqual({ ok: true, stopped: true });
  });
  it('draft-aware holds a fresh start back only while the agent runs', async () => {
    const m = machine({ guard: guard('draft-aware'), rig: { 'seat launch': () => { m.seat.status = 'running'; return say({ ok: true }); } } });
    m.seat.status = 'exited';
    expect(await m.ask({ kind: 'fresh', recap: false })).toMatchObject({ ok: true });
  });
});

describe('#164 what a stop leaves behind', () => {
  const job = (jobId: string, reason?: string) => ({ jobId, policy: 'periodic-reminder', targetSession: SEAT, recipientSession: SEAT, attachments: [], action: reason ? { kind: 'skip', reason } : { kind: 'move' } });
  it('an outside reminder is told, and holds nothing back', async () => {
    const m = machine({ rig: { 'seat move-work --dry-run': say(dryRun([member('q1')], { jobs: [job('j1', 'external job'), job('j2', 'rig-derived job'), job('j3')] })), 'seat move-work': say(moved(['q1'])) } });
    const reminders = [{ id: 'j1', policy: 'periodic-reminder' }], got = await m.ask({ kind: 'plan', to: LEAD });
    expect(got).toMatchObject({ ok: true, reminders });
    expect(await m.ask({ kind: 'stop', tasks: { to: LEAD, plan: got.plan! } })).toMatchObject({ ok: true, stopped: true, reminders });
  });
  it('a task that came between the move and the stop is named', async () => {
    const notice = { qitemId: 'n1', state: 'pending', summary: 'Roster ready' };
    const m = machine({ queue: [{ qitemId: 'q1', state: 'in-progress', summary: 'Fix the login' }, notice], stop: () => { Object.assign(m.seat, { status: 'exited', queue: [notice, { qitemId: 'q7', state: 'pending', summary: 'One more' }] }); return { status: 200, json: { ok: true } }; } });
    expect(await m.ask({ kind: 'stop', tasks: await planned(m) })).toMatchObject({ ok: true, stopped: true, late: [{ id: 'q7', title: 'One more', claimed: false }] });
  });
  it('and named too when the agent ended by itself before the stop', async () => {
    const m = machine({ stop: () => { Object.assign(m.seat, { status: 'exited', queue: [{ qitemId: 'q7', state: 'pending', summary: 'One more' }] }); return { status: 409, json: { ok: false, code: 'session_not_live' } }; } });
    expect(await m.ask({ kind: 'stop', tasks: await planned(m) })).toMatchObject({ ok: false, reason: 'not_live', stopped: true, late: [{ id: 'q7' }] });
  });
});

describe('#164 writing to a seat and reading its screen', () => {
  it('writes after `--`, so that no text is an option', async () => {
    const m = machine();
    expect(await m.ask({ kind: 'write', text: '--urgent please' })).toEqual({ ok: true });
    expect(m.calls).toEqual([['send', '--', SEAT, '--urgent please']]);
  });

  it.each<[string, Out, string]>([
    ['at a prompt', err(`Refused: '${SEAT}' is at an interactive prompt (permission_prompt). No text was sent.`), 'prompt_open'],
    ['typed, unconfirmed', { code: 0, stdout: `Typed into ${SEAT}, unconfirmed: OpenRig couldn't confirm the agent took it.\n`, stderr: '' }, 'unconfirmed'],
    ['held for later', { code: 0, stdout: `Retained, not delivered to ${SEAT}. \n`, stderr: '' }, 'unconfirmed'],
    ['killed on the way', err(`Command failed: rig send -- ${SEAT} x\nRefused: 'x' is at an interactive prompt`), 'unconfirmed'],
    ['behind an earlier message', err(`OpenRig couldn't submit its earlier message in '${SEAT}'; it was still in the input box when OpenRig last read it. This new message was not typed. Inspect the earlier message before retrying.`), 'prompt_open'],
    // Typed, or perhaps typed: never said not to be.
    ['typed, its Enter failed', err(`Text is in '${SEAT}', but the Enter reported a failure, so the submission outcome is unconfirmed. The agent may need manual attention.`, 2), 'unconfirmed'],
    ['pasted, not submitted', err(`Text was pasted into '${SEAT}', but Enter was not sent: The input no longer contains only this delivery's staged text. Enter was not sent. Inspect the current input before submitting it.`), 'unconfirmed'],
    ['written, then refused with words that say nothing was', err(`Text was written to '${SEAT}' but Enter was not sent: Input target changed while waiting; no input written.`, 2), 'unconfirmed'],
    ['whose write lost its result', err(`A text write to '${SEAT}' was issued, but its result was lost: tmux timed out`, 2), 'unconfirmed'],
    ['pasted before the seat changed', err('Recipient binding changed after paste; Enter was not sent.'), 'unconfirmed'],
    ['with no word on it', err('Send failed (HTTP 500)', 2), 'unconfirmed'],
    ['whose connection was cut', err('Request to http://127.0.0.1:7433 timed out\n  Delivery UNCONFIRMED — the daemon may have received and delivered the message.\n  Reconcile by EFFECT before any resend'), 'unconfirmed'],
    // Known not to be typed.
    ['no terminal takes', err(`Refused: '${SEAT}' reports bash as the foreground command, but OpenRig could not verify its expected claude-code agent in the bound pane. No text was sent. Delivery depends on verifying the bound pane.`), 'failed'],
    ['OpenRig could not be given', err('connect ECONNREFUSED 127.0.0.1:7433\n  The message was not sent.\n  Inspect the configured target with \'rig status\''), 'failed'],
    ['to a seat it does not find', err(`Session '${SEAT}' not found. Check session names with: rig ps --nodes`), 'failed']
  ])('a text %s is not said written', async (_what, out, reason) => {
    expect(await machine({ rig: { send: out } }).ask({ kind: 'write', text: 'x' })).toEqual({ ok: false, reason });
  });

  it('captures without resizing the terminal', async () => {
    const m = machine();
    expect(await m.ask({ kind: 'capture' })).toEqual({ ok: true, text: 'a line\n$ ', at: 1234 });
    expect(m.calls).toEqual([['capture', SEAT, '--lines', expect.stringMatching(/^\d+$/), '--json']]);
  });

  it('a stopped seat has no screen, and takes no text', async () => {
    const m = machine({ rig: { capture: say({ ok: false }, 1), send: err(`Session '${SEAT}' not found: tmux reports no session with this name. No text was sent. Check available sessions with: rig ps --nodes`) } });
    m.seat.status = 'exited';
    expect(await m.ask({ kind: 'capture' })).toEqual({ ok: false, reason: 'not_live' });
    expect(await m.ask({ kind: 'write', text: 'x' })).toEqual({ ok: false, reason: 'not_live' });
  });

  it('neither a screen nor a text goes to the log, even when the command fails with it', async () => {
    const m = machine({ rig: { capture: { code: 1, stdout: '{"content": SCREEN-SECRET', stderr: 'SCREEN-SECRET' }, send: err('Command failed: rig send -- x TEXT-SECRET') } });
    await m.ask({ kind: 'capture' }); await m.ask({ kind: 'write', text: 'TEXT-SECRET' });
    await machine({ rig: { capture: say({ content: 'SCREEN-SECRET' }) } }).ask({ kind: 'capture' });
    const file = join(process.env.LEDGE_HOME!, 'daemon.log');
    const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
    expect(text).toContain('openrig seat capture'); // the failure is logged, by its reason
    expect(text).not.toContain('SECRET');
  });
});

const MUTATING: SeatAsk[] = [{ kind: 'stop', tasks: 'leave' }, { kind: 'fresh', recap: false }, { kind: 'model', model: 'm', when: 'now' }];
describe('#164 what is refused before anything runs', () => {
  it.each(MUTATING)('an adopted agent: $kind', async a => {
    const m = machine({ origin: 'claimed' });
    expect(await m.ask(a)).toEqual({ ok: false, reason: 'adopted', stopped: false });
    expect(m.calls).toEqual([]); expect(m.posts).toEqual([]);
  });
  it('an adopted agent still takes a model for its next launch', async () => {
    expect(await machine({ origin: 'claimed' }).ask({ kind: 'model', model: 'm', when: 'next' })).toMatchObject({ ok: true });
  });

  it.each<SeatAsk>([...MUTATING, { kind: 'launch' }, { kind: 'plan', to: LEAD }, { kind: 'model', model: 'm', when: 'next' }])('an action under way: $kind', async a => {
    const m = machine({ busy: true });
    expect(await m.ask(a)).toEqual({ ok: false, reason: 'busy' });
    expect(m.calls).toEqual([]);
  });
  it('an action under way holds back neither the screen nor a text', async () => {
    const m = machine({ busy: true });
    expect(await m.ask({ kind: 'capture' })).toMatchObject({ ok: true });
    expect(await m.ask({ kind: 'write', text: 'x' })).toEqual({ ok: true });
  });

  it.each<SeatAsk>([...MUTATING, { kind: 'launch' }, { kind: 'plan', to: LEAD }, { kind: 'write', text: 'x' }])('a plain terminal: $kind', async a => {
    const m = machine();
    expect(await m.ask(a, 'human@other')).toMatchObject({ ok: false, reason: 'failed' });
    expect(m.calls).toEqual([]);
  });
  it('a plain terminal still shows its screen', async () => { expect(await machine().ask({ kind: 'capture' }, 'human@other')).toMatchObject({ ok: true }); });

  it('a seat OpenRig does not have, a short name included', async () => {
    const m = machine();
    for (const name of ['nobody@team', 'dev-back', '--help']) expect(await m.ask({ kind: 'capture' }, name)).toEqual({ ok: false, reason: 'unknown_seat' });
    expect(m.calls).toEqual([]);
  });

  it.each<[SeatAsk, string, string]>([
    [{ kind: 'plan', to: LEAD }, 'seat move-work --dry-run', 'command'], [{ kind: 'fresh', recap: true }, 'seat launch', 'option'], [{ kind: 'model', model: 'm', when: 'next' }, 'seat set-model', 'command'], [{ kind: 'capture' }, 'capture', 'command']
  ])('an OpenRig that lacks what $kind needs is too old', async (a, verb, what) => {
    expect(await machine({ rig: { [verb]: err(`error: unknown ${what} '--x'`) } }).ask(a)).toMatchObject({ ok: false, reason: 'too_old' });
  });
});

describe('#164 OpenRig\'s lock, lent to a seat\'s gesture', () => {
  it('one at a time with the actions, and given back even after a throw', async () => {
    const rig = createOpenRig({ run: async () => ({ code: 0, stdout: '{}', stderr: '' }) });
    let end = () => {};
    const first = rig.exclusive!(() => new Promise<string>(r => { end = () => r('done'); }));
    expect(await rig.exclusive!(async () => 'second')).toBeNull();
    expect(await rig.act({ kind: 'daemon.stop' })).toMatchObject({ ok: false, error: 'busy' });
    end();
    expect(await first).toBe('done');
    await expect(rig.exclusive!(async () => { throw new Error('x'); })).rejects.toThrow('x');
    expect(await rig.exclusive!(async () => 'after')).toBe('after');
  });
});

describe('#164 what a seat is, for its panel', () => {
  it('says whether OpenRig started the agent and whether it is stopped, with one read and no command', async () => {
    const m = machine();
    expect(await m.ask({ kind: 'read' })).toEqual({ ok: true, adopted: false, stopped: false });
    m.seat.status = 'exited';
    expect(await m.ask({ kind: 'read' })).toEqual({ ok: true, adopted: false, stopped: true });
    expect(await machine({ origin: 'claimed' }).ask({ kind: 'read' })).toEqual({ ok: true, adopted: true, stopped: false });
    expect(m.calls).toEqual([]); expect(m.posts).toEqual([]);
  });

  it('does not wait for an action that runs, and says neither « stopped » nor « works » of a seat at a prompt', async () => {
    expect(await machine({ busy: true, ...PROMPT }).ask({ kind: 'read' })).toEqual({ ok: true, adopted: false });
  });

  it('an unknown seat has no answer to give', async () => {
    expect(await machine().ask({ kind: 'read' }, 'nobody@team')).toEqual({ ok: false, reason: 'unknown_seat' });
  });
});

describe('#164 after its last review', () => {
  it('two rigs of one name: no gesture is tried, and the reason is its own', async () => {
    const m = machine({ twin: SEAT });
    for (const a of [{ kind: 'read' }, { kind: 'write', text: 'x' }, ...MUTATING] as SeatAsk[]) expect(await m.ask(a)).toEqual({ ok: false, reason: 'ambiguous' });
    expect(m.calls).toEqual([]);
    expect(await machine({ twin: LEAD }).ask({ kind: 'plan', to: LEAD })).toEqual({ ok: false, reason: 'ambiguous' });
  });
  it('a model changed now takes one snapshot, whatever the launch says of it', async () => {
    const m = machine({ rig: { launch: say({ ok: false, code: 'no_usable_snapshot' }, 1) } });
    expect(await m.ask({ kind: 'model', model: 'm', when: 'now' })).toEqual({ ok: false, reason: 'no_snapshot', stopped: true });
    expect(m.order.filter(x => x === 'snapshot' || x === 'launch')).toEqual(['snapshot', 'launch']);
  });
});
