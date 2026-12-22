import { describe, expect, it } from 'vitest';
import { fakeSession } from '@ledge/fleet/test/mockDaemon';
import type { OpenRigAnswered } from '@ledge/protocol';
import { endOf, isAskSeat } from '../src/asks/model';

const answered = (o: Partial<OpenRigAnswered>): OpenRigAnswered => ({ type: 'openrig.answered', requestId: 'r', ok: true, ...o }) as OpenRigAnswered;

it('an answer’s end: closed or vanished is settled elsewhere, not an error', () => {
  expect(endOf(answered({ ok: false, error: 'closed' }))).toEqual({ kind: 'already' });
  expect(endOf(answered({ ok: false, error: 'not_found' }))).toEqual({ kind: 'already' });
  expect(endOf(answered({ outcome: 'already' }))).toEqual({ kind: 'already' });
  expect(endOf(answered({ outcome: 'recorded', remaining: ['q2'] }))).toEqual({ kind: 'recorded', remaining: ['q2'] });
  expect(endOf(answered({ ok: false, error: 'unreachable', message: 'connection refused' }))).toEqual({ kind: 'failed', error: 'unreachable', message: 'connection refused' });
});

describe('the seat that asks', () => {
  const at = (o: Partial<ReturnType<typeof fakeSession>>) => ({ ...fakeSession('bix'), rig: { name: 'ledge-dev', seat: 'pilot@ledge-dev' }, ...o }) as ReturnType<typeof fakeSession>;
  it('is a session of the asks’ own machine, never a namesake seat elsewhere, nor one that ended', () => {
    expect(isAskSeat(at({}), 'pilot@ledge-dev')).toBe(true);
    expect(isAskSeat(at({ machineId: 'ec2' }), 'pilot@ledge-dev')).toBe(false);
    expect(isAskSeat(at({ machineId: 'ec2' }), 'pilot@ledge-dev', 'ec2')).toBe(true);
    expect(isAskSeat(at({}), 'pilot@ledge-dev', 'ec2')).toBe(false);
    expect(isAskSeat(at({ state: 'exited' }), 'pilot@ledge-dev')).toBe(false);
  });
});
