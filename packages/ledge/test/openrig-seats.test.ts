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

/** A machine whose seat runs; `rig` answers what the test says, by the command's first words, and each call is written down in order. */
function machine(over: { rig?: Record<string, Out | (() => Out)>; stop?: () => { status: number; json: unknown }; precondition?: { status: number; json: unknown }; busy?: boolean; origin?: string } = {}) {
  const calls: string[][] = [], posts: unknown[] = [], order: string[] = [], plans: Array<{ path: string; text: string }> = [], seat = { status: 'running' as string | null };
  let locked = false;
  const answers: Record<string, Out | (() => Out)> = {
    'seat move-work --dry-run': say(dryRun([member('q1', undefined, 'in-progress'), member('q2')])), 'seat move-work': say(moved(['q1', 'q2'])),
    'snapshot': { code: 0, stdout: 'Snapshot created: snap1\n', stderr: '' }, 'seat set-model': say({ ok: true, changed: true }),
    'launch': () => { seat.status = 'running'; return say({ ok: true, launched: [{ logicalId: 'dev.back', status: 'resumed' }] }); },
    'seat launch': say({ ok: true, recap: 'consumed' }), 'send': { code: 0, stdout: `Sent to ${SEAT}\n`, stderr: '' }, 'capture': say({ ok: true, sessionName: SEAT, content: 'a line\n$ ' }),
    ...over.rig
  };
  const state = { installed: true, daemon: { state: 'running', port: 7433 }, kernel: { state: 'ready' }, at: 'now', rigs: [
    { id: 'rig1', name: 'team', nodes: [node(SEAT), node(LEAD, 'codex', 'pilot.lead')] }, { id: 'rig2', name: 'other', nodes: [node('dev-back@other'), node('human@other', 'terminal', 'op.human')] }
  ] } as unknown as OpenRigState;
  const seats = createSeats({
    now: () => 1234, state: async () => state,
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
      if (path.startsWith('/api/seat/status/')) return { status: 200, json: { origin: over.origin ?? 'launched', session_status: seat.status } };
      if (path.startsWith('/api/seat/stop-precondition/')) { order.push('precondition'); return over.precondition ?? { status: 200, json: { contract: 'seat-stop.v1', expected: EXPECTED } }; }
      if (path.startsWith('/api/queue/list')) return { status: 200, json: [{ qitemId: 'q1', summary: 'Fix the login', body: 'secret body' }] };
      if (method === 'POST' && path === `/api/seat/stop/${encodeURIComponent(SEAT)}`) {
        order.push('stop'); posts.push(body);
        if (over.stop) return over.stop();
        seat.status = 'exited';
        return { status: 200, json: { ok: true } };
      }
      return { status: 404, json: undefined };
    }
  });
  return { seats, calls, posts, order, plans, seat, ask: (a: SeatAsk, name = SEAT) => seats.ask(name, a) };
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
    ['OpenRig refuses', { status: 409, json: { ok: false, code: 'typing_guard_enabled' } }, 'running', { ok: false, reason: 'failed', stopped: false }],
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
    expect(await m.ask({ kind: 'model', model: 'claude-opus-5-6', when: 'next' })).toEqual({ ok: true, stopped: false });
    expect(m.calls).toEqual([setModel(m.calls[0]!)]); expect(m.posts).toEqual([]);
  });

  it('now: a snapshot, the model, the stop, the launch of that agent in its own rig', async () => {
    const m = machine();
    expect(await m.ask({ kind: 'model', model: 'claude-opus-5-6', when: 'now' })).toEqual({ ok: true, stopped: false });
    expect(m.order).toEqual(['precondition', 'snapshot', 'seat set-model', 'stop', 'launch']);
    expect(m.calls).toEqual([['snapshot', 'rig1'], setModel(m.calls[1]!), ['launch', 'rig1', 'dev.back', '--json']]);
    expect(m.posts).toMatchObject([{ expected: EXPECTED }]);
  });

  it.each<[string, Record<string, Out>, object, string]>([
    ['the snapshot', { snapshot: err('Snapshot failed: disk') }, { reason: 'no_snapshot', stopped: false }, 'snapshot'],
    ['the model', { 'seat set-model': say({ ok: false, code: 'policy' }, 1) }, { reason: 'failed', stopped: false }, 'seat set-model'],
    ['the launch', { launch: say({ ok: false, code: 'attention_required' }, 1) }, { reason: 'failed', stopped: true }, 'launch'],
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
    expect(await m.ask({ kind: 'fresh', recap })).toEqual({ ok: true, stopped: false, ...(want ? { recap: want } : {}) });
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
    expect(await m.ask({ kind: 'launch' })).toEqual({ ok: true, stopped: false });
    expect(m.calls).toEqual([['launch', 'rig1', 'dev.back', '--json']]);
    const up = machine({ rig: { launch: say({ ok: true, code: 'already_running', launched: [], alreadyRunning: [{ logicalId: 'dev.back' }] }) } });
    expect(await up.ask({ kind: 'launch' })).toEqual({ ok: true, stopped: false });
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
    ['refused otherwise', err('Send failed (HTTP 500)', 2), 'failed']
  ])('a text %s is not said written', async (_what, out, reason) => {
    expect(await machine({ rig: { send: out } }).ask({ kind: 'write', text: 'x' })).toEqual({ ok: false, reason });
  });

  it('captures without resizing the terminal', async () => {
    const m = machine();
    expect(await m.ask({ kind: 'capture' })).toEqual({ ok: true, text: 'a line\n$ ', at: 1234 });
    expect(m.calls).toEqual([['capture', SEAT, '--lines', expect.stringMatching(/^\d+$/), '--json']]);
  });

  it('a stopped seat has no screen, and takes no text', async () => {
    const m = machine({ rig: { capture: say({ ok: false }, 1), send: err('no such session') } });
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
