import { describe, it, expect } from 'vitest';
import { adoptPlan, AgentWhereSchema, parseClientMessage, parseServerMessage, PhoneClientMessageSchema, PhoneServerMessageSchema, PhoneSessionSchema, SessionSchema, OperationReasonSchema, AdoptFailureSchema } from '../src/index.js';

const T0 = '2026-12-01T07:00:00.000Z';
const where = { pid: 12194, pidStart: 884213, tmux: { socket: '/tmp/tmux-1000/default', pane: '%12' } };
const session = {
  id: 'cd2d413f', name: 'Rex', tool: 'claude', cwd: '/w/review', project: 'review', title: 'untracked session', tmuxSession: null,
  state: 'idle', helpers: [], startedAt: T0, lastActivityAt: T0, source: 'hook_only'
} as const;

describe('« Rattacher à Ledge » protocol (spec 2026-12-01 rattacher)', () => {
  it('takes where an agent runs, and refuses what a hook could not have meant', () => {
    expect(AgentWhereSchema.parse(where)).toEqual(where);
    expect(AgentWhereSchema.parse({ pid: 1234, pidStart: 0 })).toEqual({ pid: 1234, pidStart: 0 });
    expect(() => AgentWhereSchema.parse({ ...where, tmux: { socket: 'tmp/sock', pane: '%1' } })).toThrow();
    expect(() => AgentWhereSchema.parse({ ...where, tmux: { socket: '/tmp/sock', pane: '12' } })).toThrow();
    expect(() => AgentWhereSchema.parse({ ...where, pid: -3 })).toThrow();
    expect(() => AgentWhereSchema.parse({ ...where, pid: 1.5 })).toThrow();
    expect(() => AgentWhereSchema.parse({ ...where, extra: 1 })).toThrow();
  });

  it('carries `where` on a hook, and still reads a hook from before it', () => {
    const ev = { type: 'session.event', id: 'cd2d413f', event: { name: 'Stop', at: T0, source: 'hook' }, agent: 'claude' };
    expect(parseClientMessage(ev)).toEqual(ev);
    expect(parseClientMessage({ ...ev, where })).toEqual({ ...ev, where });
  });

  it('asks, cancels and answers an adoption', () => {
    expect(parseClientMessage({ type: 'session.adopt', id: 'a' })).toEqual({ type: 'session.adopt', id: 'a' });
    expect(parseClientMessage({ type: 'session.adopt', id: 'a', cancel: true })).toEqual({ type: 'session.adopt', id: 'a', cancel: true });
    expect(() => parseClientMessage({ type: 'session.adopt', id: 'a', cancel: false })).toThrow();
    expect(parseServerMessage({ type: 'session.adopted', id: 'a', path: 'resume' })).toEqual({ type: 'session.adopted', id: 'a', path: 'resume' });
    expect(() => parseServerMessage({ type: 'session.adopted', id: 'a', path: 'restart' })).toThrow();
  });

  it('keeps an adoption under way on the session, and refuses a step it does not know', () => {
    const s = { ...session, where, adopting: { step: 'waiting', path: 'resume', since: T0 } };
    expect(SessionSchema.parse(s)).toMatchObject({ where, adopting: s.adopting });
    expect(() => SessionSchema.parse({ ...s, adopting: { ...s.adopting, step: 'pausing' } })).toThrow();
  });

  it('forecasts the path before the click', () => {
    expect(adoptPlan({ ...session, where })).toBe('pane');
    expect(adoptPlan({ ...session, where: { pid: 5, pidStart: 1 } })).toBe('resume');
    expect(adoptPlan(session)).toBe('not_located');
    // An ended session is resumed in Ledge, wherever it ran.
    expect(adoptPlan({ ...session, state: 'exited' })).toBe('resume');
    expect(adoptPlan({ ...session, source: 'launcher', where })).toBe('unsupported');
    expect(adoptPlan({ ...session, rig: { seat: 'dev-back@ledge-dev', name: 'ledge-dev' }, where })).toBe('unsupported');
    expect(adoptPlan({ ...session, tool: 'cursor', where })).toBe('unsupported');
    expect(adoptPlan({ ...session, tool: 'codex', where })).toBe('pane');
  });

  it('gives the phone the action, its step, its outcome and every failure as an operation reason', () => {
    const op = { type: 'session.adopt', op: '3f1c2b9e-6a1d-4f8e-9b3a-2c5d7e8f9a0b', id: 'cd2d413f' };
    expect(PhoneClientMessageSchema.parse(op)).toEqual(op);
    expect(PhoneServerMessageSchema.parse({ type: 'session.adopted', id: 'a', path: 'pane' })).toBeTruthy();
    expect(PhoneServerMessageSchema.parse({ type: 'session.adopt.failed', id: 'a', reason: 'stop_failed' })).toBeTruthy();
    for (const code of AdoptFailureSchema.options) expect(OperationReasonSchema.safeParse(code).success).toBe(true);
    const phone = PhoneSessionSchema.parse({ id: 'a', name: 'Rex', tool: 'claude', project: 'review', title: 't', state: 'idle', helpers: [], startedAt: T0, lastActivityAt: T0,
      unread: false, readOnly: true, adopt: 'resume', adopting: { step: 'stopping' } });
    expect(phone).toMatchObject({ adopt: 'resume', adopting: { step: 'stopping' } });
  });
});
