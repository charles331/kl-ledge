import { describe, expect, it } from 'vitest';
import { OpenRigActionSchema, RigSchema, OpenRigReseatedSchema, OpenRigSeatsSchema, PhoneClientMessageSchema, RigLaunchSchema, rigCommands } from '../src/index.js';

describe('launching and aligning a team with its own spec (#164)', () => {
  it('a launch may name a spec, a change of seats may name who takes the tasks; both optional', () => {
    const l = { spec: 'team', name: 'team', cwd: '/w' }, s = { type: 'openrig.seats', requestId: 'r', rig: 'team', seats: { 'dev.build': 1 } };
    expect(RigLaunchSchema.parse({ ...l, specId: '0123456789abcdef' }).specId).toBe('0123456789abcdef');
    expect(RigLaunchSchema.parse({ ...l, mtime: 12.5 }).mtime).toBe(12.5);
    expect(RigLaunchSchema.parse(l)).toEqual(l);
    const done = { type: 'openrig.reseated', requestId: 'r', ok: true, commands: [], added: [], removed: ['dev.qa'] }, rerouted = [{ to: 'dev-build@team', qitems: ['q-1'] }];
    expect(OpenRigReseatedSchema.parse({ ...done, rerouted }).rerouted).toEqual(rerouted);
    expect(OpenRigReseatedSchema.parse(done)).toEqual(done);
    expect(OpenRigSeatsSchema.parse({ ...s, fallback: 'coordinator@ledge' }).fallback).toBe('coordinator@ledge');
    expect(OpenRigSeatsSchema.parse(s)).toEqual(s);
    expect(OpenRigSeatsSchema.safeParse({ ...s, fallback: '--json@x' }).success).toBe(false);
  });
  it('rig.resumeTeam is the desktop\'s only: a phone can neither send it nor have it checked', () => {
    const action = { kind: 'rig.resumeTeam', rig: 'team' } as const, op = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
    expect(OpenRigActionSchema.parse(action)).toEqual(action);
    expect(rigCommands(action)).toEqual([['up', 'team', '--existing', '--yes', '--json']]);
    const sent = (a: object) => PhoneClientMessageSchema.safeParse({ type: 'rigs.act', op, action: a }).success;
    const checked = (a: object) => PhoneClientMessageSchema.safeParse({ type: 'confirm.prepare', purpose: 'rigs', rigAct: a }).success;
    const start = { kind: 'rig.start', rig: 'team' };
    expect([sent(start), checked(start)]).toEqual([true, true]);
    expect([sent(action), checked(action)]).toEqual([false, false]);
  });
});

it('a kind of choice this reader does not know is left out, and never costs it the rig', () => {
  const rig = { id: 'r', name: 'team', status: 'running', lifecycleState: 'running', seats: 1, running: 1, attention: 0, uptime: null, snapshot: null, nodes: [] };
  expect(RigSchema.parse({ ...rig, chosen: ['model', 'folder', 'seats'] }).chosen).toEqual(['model', 'seats']);
  expect(RigSchema.parse(rig)).toEqual(rig);
});
