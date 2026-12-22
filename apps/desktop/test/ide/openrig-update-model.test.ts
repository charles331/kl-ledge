import { describe, expect, it } from 'vitest';
import type { OpenRigState, OpenRigUpdateRun, OpenRigUpdateView } from '@ledge/protocol';
import { cardsOf, dotOf, pointsOf, tonesOf, type InfraInput } from '../../src/ide/openrig/infra/model';
import { holdsOpenRig, mayAsk, npmEntry, updateCardOf } from '../../src/ide/openrig/infra/updateModel';

const AT = '2026-12-22T10:00:00.000Z', T = Date.parse(AT);
const state = (o: Partial<OpenRigState> = {}): OpenRigState => ({ installed: true, version: '0.8.1', daemon: { state: 'running', port: 7433, pid: 42 }, kernel: { state: 'stopped' }, at: AT, rigs: [], ...o });
const STOPPED = state({ daemon: { state: 'stopped' } });
const view = (o: Partial<OpenRigUpdateView> = {}): OpenRigUpdateView => ({ installed: '0.8.3', running: '0.8.3', latest: '0.8.3', checkedAt: T - 3_600_000, available: false, notify: true, backups: [], bytes: 0, ...o });
const NEW = view({ installed: '0.8.1', running: '0.8.1', available: true });
const run = (o: Partial<OpenRigUpdateRun> = {}): OpenRigUpdateRun => ({ from: '0.8.1', to: '0.8.3', startedAt: T, phase: 'running', steps: [], ...o });
const input = (update: OpenRigUpdateView | null | undefined, o: Partial<InfraInput> = {}): InfraInput => ({ state: state(), infra: null, board: null, update, ...o });
const FAILED = view({ installed: '0.8.3', running: undefined, run: run({ phase: 'start_failed', reason: 'no_answer', backupId: 'b' }) });

describe('updateCardOf', () => {
  it('first when a version is available, a run goes on or a start failed; last otherwise', () => {
    expect(updateCardOf(view(), state())).toEqual({ place: 'last', kind: 'calm', pill: 'current' });
    expect(updateCardOf(NEW, state())).toEqual({ place: 'first', kind: 'available', pill: 'available' });
    for (const phase of ['running', 'returning', 'unknown'] as const) expect(updateCardOf({ ...NEW, run: run({ phase }) }, state())).toMatchObject({ place: 'first', kind: 'running' });
    for (const phase of ['start_failed', 'stuck'] as const) expect(updateCardOf({ ...NEW, run: run({ phase }) }, state())).toMatchObject({ place: 'first', kind: 'attention' });
    for (const phase of ['done', 'failed', 'returned'] as const) expect(updateCardOf({ ...NEW, run: run({ phase }) }, state()).kind).toBe('available');
  });
  it('« à jour » only with the registry’s version installed and its last answer in; otherwise « non vérifié »', () => {
    for (const v of [null, view({ checkFailed: true }), view({ latest: undefined }), view({ latest: '0.8.2' }), view({ installed: undefined, latest: undefined })]) expect(updateCardOf(v, state()).pill).toBe('unchecked');
  });
  it('the daemon’s word decides what is offered, not a comparison made here', () => {
    expect(updateCardOf({ ...NEW, available: undefined }, state())).toMatchObject({ kind: 'calm', pill: 'unchecked' });
  });
  it('a check from before the stop reads « non vérifié » while OpenRig is stopped, one made since does not', () => {
    expect(updateCardOf(view(), STOPPED, AT).pill).toBe('unchecked');
    expect(updateCardOf(view({ checkedAt: T + 1 }), STOPPED, AT).pill).toBe('current');
  });
  it('without « Me signaler une nouvelle version » the card stays last, but a run and a failed start are still first', () => {
    expect(updateCardOf({ ...NEW, notify: false }, state())).toEqual({ place: 'last', kind: 'available', pill: 'available' });
    expect(updateCardOf({ ...FAILED, notify: false }, state()).place).toBe('first');
  });
});

describe('its place among the cards, the points and the menu’s dot', () => {
  const at = (i: InfraInput) => cardsOf(i).indexOf('updates');
  it('is not drawn without the capability, offline or with an older Ledge', () => {
    for (const i of [input(undefined), input(NEW, { error: 'offline' }), input(NEW, { error: 'outdated' })]) expect(at(i)).toBe(-1);
    expect(at(input(null))).toBe(8);
  });
  it('last when calm; after Machines when OpenRig is stopped; first when available, but after a stopped daemon', () => {
    expect(at(input(view()))).toBe(8);
    const off = cardsOf(input(view(), { state: STOPPED }));
    expect(off[off.indexOf('updates') - 1]).toBe('machines');
    expect(at(input(NEW))).toBe(0);
    expect(cardsOf(input(NEW, { state: STOPPED })).slice(0, 2)).toEqual(['daemon', 'updates']);
  });
  it('a run in progress and a failed start come before the daemon they stopped', () => {
    expect(at(input({ ...NEW, run: run() }, { state: STOPPED }))).toBe(0);
    expect(at(input(FAILED, { state: STOPPED }))).toBe(0);
  });
  it('amber for a version, red for a failed start or a stuck run, none with the setting off', () => {
    expect(dotOf(input(NEW))).toBe('warn');
    expect(dotOf(input(FAILED, { state: STOPPED }))).toBe('bad');
    expect(dotOf(input(view({ run: run({ phase: 'stuck' }) }), { state: STOPPED }))).toBe('bad');
    expect(dotOf(input({ ...NEW, notify: false }))).toBeNull();
    expect(dotOf(input(NEW, { error: 'offline' }))).toBeNull();
    expect(pointsOf(input(NEW))).toBe(1);
    expect(pointsOf(input({ ...NEW, notify: false }))).toBe(0);
    expect(tonesOf(input(view())).updates).toBe('ok');
    expect(tonesOf(input(view({ checkFailed: true }))).updates).toBe('quiet');
  });
});

describe('what may be asked', () => {
  it('follows `allowed` when it is there', () => {
    expect(mayAsk({ ...FAILED, run: { ...FAILED.run!, allowed: ['comeBack'] } })).toEqual({ retryStart: false, comeBack: true });
    expect(mayAsk({ ...FAILED, run: { ...FAILED.run!, allowed: [] } })).toEqual({ retryStart: false, comeBack: false });
  });
  it('without it: both after a failed start, no return once the new version answers or without a backup, only the return once half made', () => {
    expect(mayAsk(FAILED)).toEqual({ retryStart: true, comeBack: true });
    expect(mayAsk({ ...FAILED, running: '0.8.3' })).toEqual({ retryStart: false, comeBack: false });
    expect(mayAsk({ ...FAILED, run: { ...FAILED.run!, backupId: undefined } })).toEqual({ retryStart: true, comeBack: false });
    expect(mayAsk({ ...FAILED, run: { ...FAILED.run!, halfReturned: true } })).toEqual({ retryStart: false, comeBack: true });
    for (const phase of ['running', 'unknown', 'done', 'failed', 'stuck', 'returned'] as const) expect(mayAsk({ ...FAILED, run: run({ phase, backupId: 'b' }) })).toEqual({ retryStart: false, comeBack: false });
  });
  it('OpenRig is not started nor stopped by hand while the update holds it', () => {
    for (const r of [run(), run({ phase: 'unknown' }), run({ phase: 'start_failed', halfReturned: true }), run({ phase: 'stuck', reason: 'npm_running' }), run({ phase: 'stuck', reason: 'journal_unreadable', detail: 'no_package' })]) expect(holdsOpenRig(view({ run: r }))).toBe(true);
    for (const r of [undefined, run({ phase: 'done' }), run({ phase: 'start_failed' }), run({ phase: 'stuck', reason: 'no_answer' }), run({ phase: 'stuck', reason: 'journal_unreadable' })]) expect(holdsOpenRig(view({ run: r }))).toBe(false);
  });
});

it('what npm printed is one of « Commandes de Ledge »; nothing when it printed nothing', () => {
  expect(npmEntry('local', null)).toBeNull();
  expect(npmEntry('local', view({ run: run() }))).toBeNull();
  expect(npmEntry('local', view({ run: run({ phase: 'failed', reason: 'install_failed', output: 'npm error' }) }))).toMatchObject({ machine: 'local', at: T, ok: false, result: 'npm error', commands: ['npm install @openrig/cli@0.8.3'] });
  expect(npmEntry('local', view({ run: run({ phase: 'done', output: 'added 1', steps: [{ id: 'install', state: 'done' }] }) }))).toMatchObject({ ok: true });
});

describe('how npm’s own command ended, from its steps', () => {
  type S = OpenRigUpdateRun['steps'][number]['state'];
  const ok = (prepare: S, install: S, o: Partial<OpenRigUpdateRun> = {}) =>
    npmEntry('local', view({ run: run({ phase: 'failed', output: 'x', steps: [{ id: 'prepare', state: prepare }, { id: 'install', state: install }], ...o }) }))!.ok;
  it('failed, though the run’s reason is another one or is gone', () => {
    expect(ok('failed', 'waiting', { reason: 'prepare_failed' })).toBe(false);
    expect(ok('done', 'failed', { phase: 'start_failed', reason: 'return_failed' })).toBe(false);
    expect(ok('done', 'failed', { phase: 'returned' })).toBe(false);
    expect(ok('done', 'done', { phase: 'stuck', reason: 'put_back_failed' })).toBe(false);
  });
  it('neither one nor the other while it runs, or when it was cut', () => {
    expect(ok('running', 'waiting', { phase: 'running' })).toBeNull();
    expect(ok('done', 'running', { phase: 'running' })).toBeNull();
    expect(ok('done', 'failed', { phase: 'stuck', reason: 'npm_running' })).toBeNull();
    expect(ok('done', 'failed', { reason: 'interrupted' })).toBeNull();
    expect(npmEntry('local', view({ run: run({ phase: 'unknown', output: 'x' }) }))!.ok).toBeNull();
  });
  it('done: the trial alone, or the install', () => {
    expect(ok('done', 'waiting', { reason: 'backup_failed' })).toBe(true);
    expect(ok('done', 'done', { phase: 'start_failed', reason: 'no_answer' })).toBe(true);
  });
});
