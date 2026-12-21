import { describe, expect, it } from 'vitest';
import { fakeSession } from '@ledge/fleet/test/mockDaemon';
import type { OpenRigState, Rig, RigSeat } from '@ledge/protocol';
import { coordinationOf, kernelLeft, listedRigs, operatorOf, targetOf, workingSeats } from '../src/openrig/model';
import { rigsViewOf } from '../src/ide/rigs/model';
import { DAEMON_PREFS_DEFAULT, isAbout, needsConfirm, prefAction } from '../src/ide/openrig/prefs';

// #163: the coordinator `coord-agent@ledge` replaces the kernel's operator as the receiver of OpenRig's operator messages.

const seat = (logicalId: string, rig: string, o: Partial<RigSeat> = {}): RigSeat => ({ logicalId, session: `${logicalId.replace('.', '-')}@${rig}`, runtime: 'claude-code', model: null, sessionStatus: 'running', lifecycleState: 'running', activity: 'idle', stopped: false, work: 0, ...o });
const rig = (name: string, status: string, nodes: RigSeat[]): Rig => ({ id: name, name, status, lifecycleState: status, seats: nodes.length, running: status === 'running' ? nodes.length : 0, attention: 0, uptime: null, snapshot: null, nodes });
const state = (o: Partial<OpenRigState> = {}): OpenRigState => ({
  installed: true, version: '0.8.1', daemon: { state: 'running' }, kernel: { state: 'ready' }, at: '2026-12-21T10:00:00.000Z',
  rigs: [rig('kernel', 'running', [seat('operator.agent', 'kernel'), seat('advisor.lead', 'kernel', { work: 1 })]), rig('ledge', 'running', [seat('coord.agent', 'ledge')]), rig('ledge-dev', 'running', [])], ...o
});
const max = fakeSession('max', { name: 'Max', machineId: 'local', rig: { seat: 'operator-agent@kernel', name: 'kernel', role: 'operator.agent' } });
const ledge = fakeSession('coord', { name: 'Ledge', machineId: 'local', rig: { seat: 'coord-agent@ledge', name: 'ledge', role: 'coord.agent' } });

describe('operatorOf (Desktop)', () => {
  it('prefers the receiver', () => {
    expect(operatorOf(state({ receiver: 'coord-agent@ledge' }), [max, ledge], 'local')?.id).toBe('coord');
  });
  it('falls back to the kernel’s operator.agent without receiver', () => {
    expect(operatorOf(state(), [max, ledge], 'local')?.id).toBe('max');
    expect(operatorOf(null, [max], 'local')).toBeUndefined();
  });
});

describe('coordinationOf', () => {
  it('coordinator once its seat receives, kernel while the kernel exists, none otherwise', () => {
    expect(coordinationOf(state({ receiver: 'coord-agent@ledge' }))).toMatchObject({ mode: 'coordinator', rig: { name: 'ledge' } });
    expect(coordinationOf(state({ receiver: 'coord-agent@ledge', rigs: [] }))).toEqual({ mode: 'coordinator' });
    expect(coordinationOf(state())).toMatchObject({ mode: 'kernel', rig: { name: 'kernel' } });
    expect(coordinationOf(state({ rigs: [] }))).toEqual({ mode: 'none' });
  });
  it('a half switch (the coordinator receives, the kernel still runs) is read from the state: the kernel stays in view', () => {
    const half = state({ receiver: 'coord-agent@ledge' });
    expect(kernelLeft(half)?.name).toBe('kernel');
    expect(kernelLeft(state())).toBeUndefined();
    expect(kernelLeft(state({ receiver: 'coord-agent@ledge', rigs: [rig('kernel', 'stopped', []), rig('ledge', 'running', [])] }))).toBeUndefined();
    const v = rigsViewOf({ state: half, machine: 'local', sessions: [], asks: [] });
    expect(v.coordinator).toBe(true);
    expect(v.kernel?.name).toBe('ledge');
    expect(v.leftKernel).toMatchObject({ name: 'kernel', running: true });
    expect(rigsViewOf({ state: state({ receiver: 'coord-agent@ledge', rigs: [rig('kernel', 'stopped', [])] }), machine: 'local', sessions: [], asks: [] }).leftKernel).toBeUndefined();
  });
  it('the list leaves out the kernel, and the coordinator’s rig once it receives', () => {
    expect(listedRigs(state()).map(r => r.name)).toEqual(['ledge', 'ledge-dev']);
    expect(listedRigs(state({ receiver: 'coord-agent@ledge' })).map(r => r.name)).toEqual(['ledge-dev']);
  });
});

describe('coordinator actions', () => {
  it('a power button sends coordinator.*; they are about the coordinator only', () => {
    expect(prefAction({ kind: 'coordinator' }, 'stop', DAEMON_PREFS_DEFAULT)).toEqual({ kind: 'coordinator.stop' });
    expect(prefAction({ kind: 'coordinator' }, 'restart', DAEMON_PREFS_DEFAULT)).toEqual({ kind: 'coordinator.restart' });
    expect(isAbout({ kind: 'coordinator.disable' }, { kind: 'coordinator' })).toBe(true);
    expect(isAbout({ kind: 'coordinator.stop' }, { kind: 'kernel' })).toBe(false);
    expect(isAbout({ kind: 'rig.stop', rig: 'ledge' }, { kind: 'coordinator' })).toBe(false);
    expect(targetOf({ kind: 'coordinator.enable', runtime: 'claude-code' })).toBe('ledge');
  });
  it('the switch always asks, even with askAlways off; what it stops is the kernel’s working seats', () => {
    const loose = { ...DAEMON_PREFS_DEFAULT, askAlways: false };
    expect(needsConfirm({ kind: 'coordinator.enable', runtime: 'claude-code' }, state(), loose)).toBe(true);
    expect(needsConfirm({ kind: 'coordinator.disable' }, state(), loose)).toBe(true);
    expect(needsConfirm({ kind: 'coordinator.stop' }, state(), loose)).toBe(false);
    expect(workingSeats(state(), { kind: 'coordinator.enable', runtime: 'claude-code' }).map(w => w.seat.logicalId)).toEqual(['advisor.lead']);
  });
});
