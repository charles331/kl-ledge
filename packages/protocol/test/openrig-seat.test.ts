import { describe, expect, it } from 'vitest';
import { ClientMessageSchema, DaemonInfoSchema, ServerMessageSchema } from '../src/messages.js';
import { PhoneClientMessageSchema } from '../src/index.js';
import { SEAT_TEXT_MAX } from '../src/openrigSeat.js';

const ask = (a: unknown) => ({ type: 'openrig.seatAsk', requestId: 'r1', machineId: 'server', seat: 'dev-back@team', ask: a });

describe('#164 the messages of a seat', () => {
  it('round-trips each gesture and keeps the capability', () => {
    for (const a of [
      { kind: 'read' }, { kind: 'capture' }, { kind: 'write', text: 'hello' }, { kind: 'plan', to: 'lead@team' }, { kind: 'stop', tasks: { to: 'lead@team', plan: 'p1' } },
      { kind: 'stop', tasks: 'leave' }, { kind: 'fresh', recap: true }, { kind: 'model', model: 'claude-opus-5-6[1m]', when: 'now' }, { kind: 'launch' }
    ]) expect(ClientMessageSchema.parse(ask(a))).toEqual(ask(a));
    expect(DaemonInfoSchema.parse({ version: '1', install: 'npm', systemd: true, openrigSeats: true }).openrigSeats).toBe(true);
  });

  it('refuses a stop that does not say what becomes of the tasks, an empty or huge text, and a model that reads as an option', () => {
    for (const a of [{ kind: 'stop' }, { kind: 'stop', tasks: { to: 'lead@team' } }, { kind: 'write', text: ' \n' }, { kind: 'write', text: 'x'.repeat(SEAT_TEXT_MAX + 1) },
      { kind: 'model', model: '--help', when: 'now' }, { kind: 'model', model: 'a b', when: 'now' }, { kind: 'later' }]) expect(ClientMessageSchema.safeParse(ask(a)).success, JSON.stringify(a)).toBe(false);
  });

  it('reads a reason it does not know as failed, never refusing the answer', () => {
    const got = ServerMessageSchema.parse({ type: 'openrig.seatAnswer', requestId: 'r', answer: { ok: false, reason: 'from-the-future', stopped: true, recap: 'later' } });
    expect(got).toEqual({ type: 'openrig.seatAnswer', requestId: 'r', answer: { ok: false, reason: 'failed', stopped: true } });
    const ok = { type: 'openrig.seatAnswer', requestId: 'r', answer: { ok: true } };
    expect(ServerMessageSchema.parse(ok)).toEqual(ok);
  });

  it('keeps what a stop leaves behind and the conversation a launch gives, and drops one it does not know', () => {
    const answer = { ok: true, stopped: true, reminders: [{ id: 'j1', policy: 'periodic-reminder' }], late: [{ id: 'q7', title: 'One more', claimed: false }], conversation: 'new' };
    const read = (a: object) => ServerMessageSchema.parse({ type: 'openrig.seatAnswer', requestId: 'r', answer: a });
    expect(read(answer)).toMatchObject({ answer });
    expect(read({ ok: true, conversation: 'later' })).toEqual({ type: 'openrig.seatAnswer', requestId: 'r', answer: { ok: true } });
    for (const reason of ['attention', 'protected']) expect(read({ ok: false, reason })).toMatchObject({ answer: { reason } });
  });

  it('says whether a seat is adopted, and keeps « not said » apart from « no »', () => {
    const read = (a: object) => ServerMessageSchema.parse({ type: 'openrig.seatAnswer', requestId: 'r', answer: a });
    expect(read({ ok: true, adopted: true, stopped: false })).toMatchObject({ answer: { adopted: true, stopped: false } });
    expect(read({ ok: true })).toEqual({ type: 'openrig.seatAnswer', requestId: 'r', answer: { ok: true } });
  });

  it('is no message of the phone', () => { expect(PhoneClientMessageSchema.safeParse(ask({ kind: 'capture' })).success).toBe(false); });
});
