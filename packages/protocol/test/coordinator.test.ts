import { expect, test } from 'vitest';
import { COORDINATOR_ID, COORDINATOR_RIG, COORDINATOR_SEAT, OpenRigActionSchema, OpenRigDoneSchema, OpenRigStateSchema, RECEIVER_KEY, coordinatorSwitchCommands, rigCommands } from '../src/openrig.js';
import { rigActNeedsCheck } from '../src/phoneRigs.js';
import { RIG_CHAT_KINDS } from '../src/actions.js';

const show = (c: string[][]) => c.map(x => ['rig', ...x.filter(a => a !== '--json')].join(' '));

test('the constants name the coordinator', () => {
  expect([COORDINATOR_RIG, COORDINATOR_SEAT, COORDINATOR_ID, RECEIVER_KEY]).toEqual(['ledge', 'coord-agent@ledge', 'coord.agent', 'agents.operator_session']);
});
test("enable: up the spec, declare the receiver, hand Max's rows over, then stop the kernel", () => {
  expect(show(coordinatorSwitchCommands({ kind: 'coordinator.enable' }, { specPath: '/h/.ledge/rigs/ledge/rig.yaml', rows: ['q1'] }))).toEqual([
    'rig up /h/.ledge/rigs/ledge/rig.yaml --yes',
    'rig config set agents.operator_session coord-agent@ledge',
    'rig queue fallback q1 --destination coord-agent@ledge --reason coordinator replaces the kernel',
    'rig down kernel --snapshot'
  ]);
});
test('disable: kernel first, then give the receiver back, then stop the coordinator', () => {
  expect(show(coordinatorSwitchCommands({ kind: 'coordinator.disable' }, { specPath: '', rows: [] }))).toEqual([
    'rig up kernel --existing --yes', 'rig config reset agents.operator_session', 'rig down ledge --snapshot']);
});
test("disable hands the coordinator's open rows back to Max once the kernel is up and the receiver reset", () => {
  expect(show(coordinatorSwitchCommands({ kind: 'coordinator.disable' }, { specPath: '', rows: ['q1', 'q2'] }))).toEqual([
    'rig up kernel --existing --yes', 'rig config reset agents.operator_session',
    'rig queue fallback q1 --destination operator-agent@kernel --reason back to the kernel',
    'rig queue fallback q2 --destination operator-agent@kernel --reason back to the kernel',
    'rig down ledge --snapshot']);
  expect(show(coordinatorSwitchCommands({ kind: 'coordinator.disable' }, { specPath: '', rows: ['q1'], operator: 'operator-agent@k2' }))[2])
    .toBe('rig queue fallback q1 --destination operator-agent@k2 --reason back to the kernel');
});
test('start/stop/restart mirror the kernel on the ledge rig', () => {
  expect(show(rigCommands({ kind: 'coordinator.start' }))).toEqual(['rig up ledge --existing --yes']);
  expect(show(rigCommands({ kind: 'coordinator.stop' }))).toEqual(['rig down ledge']);
  expect(show(rigCommands({ kind: 'coordinator.restart' }))).toEqual(['rig down ledge --snapshot', 'rig up ledge --existing --yes']);
});
test('enable and disable are planned by the daemon, not by rigCommands', () => {
  expect(rigCommands({ kind: 'coordinator.enable', runtime: 'codex' })).toEqual([]);
  expect(rigCommands({ kind: 'coordinator.disable' })).toEqual([]);
});
test('a state without receiver or coordinator still parses (older daemon)', () => {
  const s = OpenRigStateSchema.parse({ installed: true, daemon: { state: 'running' }, kernel: { state: 'ready' }, rigs: [], at: '' });
  expect(s.receiver).toBeUndefined();
  expect(s.coordinator).toBeUndefined();
  expect(OpenRigStateSchema.parse({ installed: true, daemon: { state: 'running' }, kernel: { state: 'ready' }, rigs: [], at: '',
    receiver: 'coord-agent@ledge', coordinator: { state: 'ready', runtime: 'codex', model: null } }).coordinator?.runtime).toBe('codex');
});
test('enable takes a runtime; disable takes nothing', () => {
  expect(OpenRigActionSchema.safeParse({ kind: 'coordinator.enable' }).success).toBe(false);
  expect(OpenRigActionSchema.safeParse({ kind: 'coordinator.enable', runtime: 'codex' }).success).toBe(true);
  expect(OpenRigActionSchema.safeParse({ kind: 'coordinator.enable', runtime: 'claude-code', cwd: '/h/p' }).success).toBe(true);
  expect(OpenRigActionSchema.safeParse({ kind: 'coordinator.disable' }).success).toBe(true);
  expect(OpenRigActionSchema.safeParse({ kind: 'coordinator.restart' }).success).toBe(true);
});
test('a done may carry the check that followed', () => {
  const base = { type: 'openrig.done', requestId: 'r', ok: false, commands: [] };
  expect(OpenRigDoneSchema.parse(base).check).toBeUndefined();
  expect(OpenRigDoneSchema.parse({ ...base, check: { ok: false, failed: 'round_trip', step: 2 } }).check?.failed).toBe('round_trip');
});
test('what stops the coordinator or the kernel needs the passkey on the phone; a start does not', () => {
  expect(['coordinator.stop', 'coordinator.restart', 'coordinator.disable'].map(kind => rigActNeedsCheck({ kind } as never))).toEqual([true, true, true]);
  expect(rigActNeedsCheck({ kind: 'coordinator.start' })).toBe(false);
  // The switch ends with `rig down kernel`: it stops Max, as `kernel.stop` does.
  expect(rigActNeedsCheck({ kind: 'coordinator.enable', runtime: 'codex' })).toBe(true);
});
test('the chat may start, stop and restart the coordinator', () => {
  expect(RIG_CHAT_KINDS).toEqual(expect.arrayContaining(['coordinator.start', 'coordinator.stop', 'coordinator.restart']));
});
