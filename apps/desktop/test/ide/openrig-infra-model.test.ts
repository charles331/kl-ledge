import { describe, expect, it } from 'vitest';
import type { BoardView } from '@ledge/fleet/openrigBoard';
import { COORDINATOR_SEAT, type BoardCard, type InfraFinding, type OpenRigInfra, type OpenRigState, type Rig } from '@ledge/protocol';
import { cardsOf, dotOf, healthCounts, isStopped, orderOf, pointsOf, tonesOf, type InfraInput, type Tone } from '../../src/ide/openrig/infra/model';

const rig = (name: string, status = 'running'): Rig => ({ id: name, name, status, lifecycleState: status, seats: 1, running: status === 'running' ? 1 : 0, attention: 0, uptime: null, snapshot: null, nodes: [] });
const state = (o: Partial<OpenRigState> = {}): OpenRigState => ({
  installed: true, version: '0.8.3', daemon: { state: 'running', port: 7433, pid: 42 }, kernel: { state: 'stopped' }, at: '2026-12-22T10:00:00.000Z',
  receiver: COORDINATOR_SEAT, coordinator: { state: 'ready' }, rigs: [rig('ledge'), rig('ledge-dev')], ...o
});
const finding = (o: Partial<InfraFinding> = {}): InfraFinding => ({ id: 'f', detector: 'context.pressure', severity: 'warning', status: 'active', summary: 's', ...o });
const infra = (o: Partial<OpenRigInfra> = {}): OpenRigInfra => ({
  at: '2026-12-22T10:00:00.000Z', supervision: { kind: 'unit', unitInstalled: true, pid: 42 }, daemon: { state: 'ready', lagMs: 4, node: 'v24.15.0' },
  tmux: { state: 'ok', sessions: 9, inLedge: false }, health: { findings: [], stuckOpen: 0 }, usage: { hours: 24, seats: [{ seat: 'a@b', tokens: 10 }], unknown: 0 }, failed: [], ...o
});
const card = (o: Partial<BoardCard> = {}): BoardCard => ({ id: 'q', column: 'running', kind: 'working', since: '2026-12-22T09:00:00.000Z', title: 't', asks: [], updates: 0, ...o });
const board = (o: Partial<BoardView> = {}): BoardView => ({ openrig: 'ok', gate: { state: 'ready', isDefault: true, appAnswers: true }, missions: [], cards: [], ...o });
const input = (o: Partial<InfraInput> = {}): InfraInput => ({ state: state(), infra: infra(), board: board(), ...o });
const STOPPED = state({ daemon: { state: 'stopped' }, rigs: [] });
const tone = (o: Partial<InfraInput>) => tonesOf(input(o));
const noOk = (o: Partial<InfraInput>) => expect(Object.values(tone(o))).not.toContain('ok');
const CALM = ['supervision', 'daemon', 'coordinator', 'gateway', 'tmux', 'machines', 'health', 'usage'];

describe('tonesOf', () => {
  it('nothing read is never ok', () => noOk({ state: null, infra: null, board: null }));
  it('all well: every card is ok but the machines, which Ledge does not judge', () => {
    const { machines, ...rest } = tone({});
    expect(machines).toBe('quiet');
    expect(new Set(Object.values(rest))).toEqual(new Set(['ok']));
  });
  it.each<[OpenRigInfra['supervision'] | undefined, OpenRigInfra['tmux'] | undefined, Tone]>([
    [{ kind: 'ledge', unitInstalled: true }, { state: 'ok', sessions: 1, inLedge: false }, 'bad'],
    [{ kind: 'unit', unitInstalled: true }, { state: 'ok', sessions: 1, inLedge: true }, 'bad'],
    [undefined, { state: 'ok', sessions: 1, inLedge: true }, 'bad'],
    [{ kind: 'unit', unitInstalled: true }, { state: 'ok', sessions: 1, inLedge: null }, 'quiet'],
    [{ kind: 'unit', unitInstalled: true }, undefined, 'quiet'],
    [{ kind: 'unknown', unitInstalled: true }, { state: 'ok', sessions: 1, inLedge: false }, 'quiet'],
    [{ kind: 'none', unitInstalled: true }, { state: 'ok', sessions: 1, inLedge: false }, 'quiet'],
    [{ kind: 'session', unitInstalled: true }, { state: 'ok', sessions: 1, inLedge: false }, 'ok'],
    [{ kind: 'scope', unitInstalled: false }, { state: 'ok', sessions: 1, inLedge: false }, 'ok']
  ])('supervision %j with tmux %j is %s', (supervision, tmux, expected) => {
    const { supervision: _s, tmux: _t, ...rest } = infra();
    expect(tone({ infra: { ...rest, ...(supervision ? { supervision } : {}), ...(tmux ? { tmux } : {}) } }).supervision).toBe(expected);
  });
  it.each<[OpenRigInfra['tmux'], Tone]>([
    [{ state: 'ok', sessions: 9, inLedge: false }, 'ok'], [{ state: 'ok', sessions: 0, inLedge: false }, 'quiet'], [{ state: 'ok', inLedge: false }, 'quiet'],
    [{ state: 'unknown', sessions: 9, inLedge: false }, 'quiet'], [{ state: 'degraded', sessions: 9, inLedge: false }, 'warn'], [{ state: 'degraded', sessions: 0, inLedge: false }, 'warn']
  ])('tmux %j is %s', (tmux, expected) => expect(tone({ infra: infra({ tmux }) }).tmux).toBe(expected));
  it('the daemon is ok only when it answers: starting, or silent to the read, is quiet', () => {
    expect(tone({ infra: infra({ daemon: { state: 'starting' } }) }).daemon).toBe('quiet');
    expect(tone({ infra: infra({ daemon: { state: 'unknown' } }) }).daemon).toBe('quiet');
    const { daemon: _d, ...silent } = infra({ failed: ['daemon'] });
    expect(tone({ infra: silent }).daemon).toBe('quiet');
    expect(tone({ state: state({ daemon: { state: 'unknown' } }) }).daemon).toBe('quiet');
  });
  it('the gateway is amber when there is something to press, never ok when it is not known', () => {
    const gate = (s: BoardView['gate']['state']) => tone({ board: board({ gate: { state: s, isDefault: false, appAnswers: false } }) }).gateway;
    expect([gate('not_set_up'), gate('needs_restart'), gate('openrig_too_old'), gate('unreachable')]).toEqual(['warn', 'warn', 'quiet', 'quiet']);
    expect(tone({ board: null }).gateway).toBe('quiet');
    expect(tone({ board: board({ openrig: 'unreachable' }) }).gateway).toBe('quiet');
  });
  it('health is amber with an active finding, a dropped task or a stuck seat', () => {
    expect(tone({ infra: infra({ health: { findings: [finding()], stuckOpen: 0 } }) }).health).toBe('warn');
    expect(tone({ infra: infra({ health: { findings: [], stuckOpen: 1 } }) }).health).toBe('warn');
    expect(tone({ board: board({ cards: [card({ kind: 'stalled' })] }) }).health).toBe('warn');
  });
  it('health is quiet when it is not read whole: failed, absent, in part, with a finding to check or a count not known', () => {
    const { health: _h, ...none } = infra();
    expect(tone({ infra: none }).health).toBe('quiet');
    expect(tone({ infra: { ...none, failed: ['health'] } }).health).toBe('quiet');
    expect(tone({ infra: infra({ failed: ['health'] }) }).health).toBe('quiet');
    expect(tone({ infra: infra({ health: { findings: [finding({ status: 'indeterminate' })], stuckOpen: 0 } }) }).health).toBe('quiet');
    expect(tone({ infra: infra({ health: { findings: [], stuckOpen: null } }) }).health).toBe('quiet');
    expect(tone({ board: null }).health).toBe('quiet');
    // In part, but what was read already asks for attention.
    expect(tone({ infra: infra({ failed: ['health'], health: { findings: [finding()], stuckOpen: 0 } }) }).health).toBe('warn');
  });
  it('a part named in `failed` is never ok, though it is there', () => {
    const t = tone({ infra: infra({ failed: ['supervision', 'daemon', 'tmux', 'health', 'usage'] }) });
    expect([t.supervision, t.daemon, t.tmux, t.health, t.usage]).toEqual(['quiet', 'quiet', 'quiet', 'quiet', 'quiet']);
  });
  it('the coordinator is ok when it is ready, amber while the kernel still runs beside it', () => {
    expect(tone({ state: state({ coordinator: { state: 'stopped' } }) }).coordinator).toBe('quiet');
    expect(tone({ state: state({ coordinator: { state: 'starting' } }) }).coordinator).toBe('quiet');
    expect(tone({ state: state({ rigs: [rig('ledge'), rig('kernel')] }) }).coordinator).toBe('warn');
    const { receiver: _r, ...kernel } = state({ kernel: { state: 'ready' }, rigs: [rig('kernel')] });
    expect(tone({ state: kernel }).coordinator).toBe('ok');
    expect(tone({ state: { ...kernel, rigs: [] } }).coordinator).toBe('quiet');
  });
  it('stopped: what infra said of the daemon, its health and its usage is ignored, whatever its age', () => {
    const t = tone({ state: STOPPED, infra: infra({ health: { findings: [finding()], stuckOpen: 3 }, supervision: { kind: 'ledge', unitInstalled: true } }), board: board({ cards: [card({ kind: 'stalled' })] }) });
    expect(t).toMatchObject({ daemon: 'warn', supervision: 'quiet', coordinator: 'quiet', gateway: 'quiet', health: 'quiet', usage: 'quiet' });
    // The seats' server can outlive OpenRig: what depends on Ledge there still does.
    expect(tone({ state: STOPPED, infra: infra({ tmux: { state: 'ok', sessions: 9, inLedge: true } }) }).supervision).toBe('bad');
  });
  it('offline, nothing is judged; a failed read keeps its warnings but nothing is ok from it', () => {
    expect(new Set(Object.values(tone({ error: 'offline', infra: infra({ supervision: { kind: 'ledge', unitInstalled: true } }) })))).toEqual(new Set(['quiet']));
    const t = tone({ error: 'failed', infra: infra({ health: { findings: [finding()], stuckOpen: 0 } }) });
    expect(t).toMatchObject({ supervision: 'quiet', daemon: 'quiet', tmux: 'quiet', usage: 'quiet', health: 'warn' });
  });
  it('a reading kept from an earlier visit keeps its warnings but nothing is ok from it', () => {
    const t = tone({ old: true, infra: infra({ health: { findings: [finding()], stuckOpen: 0 } }) });
    expect(t).toMatchObject({ supervision: 'quiet', daemon: 'quiet', tmux: 'quiet', usage: 'quiet', health: 'warn', coordinator: 'ok', gateway: 'ok' });
  });
  it('outdated: a reading kept from before says nothing', () => {
    expect(tone({ error: 'outdated' })).toMatchObject({ daemon: 'ok', coordinator: 'ok', supervision: 'quiet', tmux: 'quiet', health: 'quiet', usage: 'quiet' });
  });
});

describe('orderOf, cardsOf, pointsOf', () => {
  const t = (o: Partial<Record<string, Tone>> = {}) => ({ ...tone({}), ...o }) as ReturnType<typeof tonesOf>;
  it('keeps the list when nothing is wrong; the red ones then the amber ones come first', () => {
    expect(orderOf(t(), false)).toEqual(CALM);
    expect(orderOf(t({ health: 'warn', gateway: 'warn', tmux: 'bad' }), false)).toEqual(['tmux', 'gateway', 'health', 'supervision', 'daemon', 'coordinator', 'machines', 'usage']);
  });
  it('stopped puts the daemon first, before a red card', () => {
    expect(orderOf(t({ supervision: 'bad' }), true).slice(0, 2)).toEqual(['daemon', 'supervision']);
  });
  it('an offline or older machine shows only what is known of it', () => {
    expect(cardsOf(input({ error: 'offline' }))).toEqual(['daemon', 'supervision', 'coordinator', 'machines']);
    expect(cardsOf(input({ error: 'outdated' }))).toEqual(['daemon', 'coordinator', 'machines']);
    expect(cardsOf(input({ error: 'failed' }))).toEqual(CALM);
  });
  it('counts what there is to settle, without the health remarks or a stopped OpenRig', () => {
    expect(pointsOf(input())).toBe(0);
    expect(pointsOf(input({ infra: infra({ supervision: { kind: 'ledge', unitInstalled: true }, health: { findings: [finding()], stuckOpen: 0 } }) }))).toBe(1);
    expect(pointsOf(input({ state: STOPPED }))).toBe(0);
  });
  it('neither counts nor dots a card an older Ledge does not draw', () => {
    const i = input({ error: 'outdated', board: board({ gate: { state: 'not_set_up', isDefault: false, appAnswers: false } }) });
    expect(pointsOf(i)).toBe(0);
    expect(dotOf(i)).toBeNull();
  });
});

describe('dotOf', () => {
  it('hollow when stopped, red when OpenRig depends on Ledge, amber for the gateway or the health, else none', () => {
    expect(dotOf(input())).toBeNull();
    expect(dotOf(input({ state: STOPPED }))).toBe('off');
    expect(dotOf(input({ infra: infra({ supervision: { kind: 'ledge', unitInstalled: true } }) }))).toBe('bad');
    expect(dotOf(input({ state: STOPPED, infra: infra({ tmux: { state: 'ok', sessions: 2, inLedge: true } }) }))).toBe('bad');
    expect(dotOf(input({ board: board({ gate: { state: 'not_set_up', isDefault: false, appAnswers: false } }) }))).toBe('warn');
    expect(dotOf(input({ infra: infra({ health: { findings: [finding()], stuckOpen: 0 } }) }))).toBe('warn');
  });
  it('nothing to say of a machine without OpenRig, offline or not read', () => {
    expect(dotOf(input({ state: state({ installed: false, daemon: { state: 'stopped' } }), infra: null, board: null }))).toBeNull();
    expect(dotOf(input({ error: 'offline' }))).toBeNull();
    expect(dotOf({ state: null, infra: null, board: null })).toBeNull();
  });
});

describe('healthCounts', () => {
  const wake = (at?: string) => card({ kind: 'held', waitsOn: { kind: 'wake', text: '', ...(at ? { at } : {}) } });
  it('counts the dropped tasks, the waits with a due time and the stuck seats', () => {
    const cards = [wake('2026-12-22T15:00:00.000Z'), wake(), card({ kind: 'stalled' }), card({ kind: 'stalled' }), card({ kind: 'blocked', waitsOn: { kind: 'row', text: '', at: '2026-12-22T15:00:00.000Z' } })];
    expect(healthCounts(input({ board: board({ cards }), infra: infra({ health: { findings: [], stuckOpen: 3 } }) }))).toEqual({ stuck: 3, wakes: 1, stalled: 2 });
  });
  it('not known: no board, no health, a zero of a board read in part, or OpenRig stopped', () => {
    const { health: _h, ...none } = infra();
    expect(healthCounts(input({ board: null, infra: none }))).toEqual({ stuck: null, wakes: null, stalled: null });
    expect(healthCounts(input({ board: board({ partial: true, cards: [card({ kind: 'stalled' })] }) }))).toEqual({ stuck: 0, wakes: null, stalled: 1 });
    expect(healthCounts(input({ state: STOPPED }))).toEqual({ stuck: null, wakes: null, stalled: null });
  });
});

describe('isStopped', () => {
  it('a daemon that died without a clean stop is stopped too; not knowing is not', () => {
    expect(isStopped(STOPPED)).toBe(true);
    expect(isStopped(state({ daemon: { state: 'stale' } }))).toBe(true);
    expect(isStopped(state({ daemon: { state: 'unknown' } }))).toBe(false);
    expect(isStopped(null)).toBe(false);
  });
});
