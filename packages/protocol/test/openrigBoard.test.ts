import { describe, expect, it } from 'vitest';
import { ClientMessageSchema, ServerMessageSchema } from '../src/messages.js';
import { BoardCardSchema, parseBoardCards } from '../src/openrig.js';

const card = { id: 'q-1', column: 'mine', kind: 'question', since: '2026-12-21T10:00:00Z', title: 'Which branch?', asks: ['a1'], updates: 0 };
const gate = { state: 'ready', isDefault: true, appAnswers: true };

describe('OpenRig board messages', () => {
  it('round-trips the client requests', () => {
    const msgs = [
      { type: 'openrig.board', requestId: 'r1' },
      { type: 'openrig.card', requestId: 'r1', id: 'q-1' },
      { type: 'openrig.request', requestId: 'r1', id: 'abcd1234', text: 'Do it', urgency: 'routine', askBeforeTeam: false, target: { kind: 'coordinator' } },
      { type: 'openrig.request', requestId: 'r1', id: 'abcd1234', text: 'Do it', mission: null, urgency: 'urgent', askBeforeTeam: true, target: { kind: 'mission', id: 'm1' } },
      { type: 'openrig.request', requestId: 'r1', id: 'abcd1234', text: 'Do it', urgency: 'routine', askBeforeTeam: false, target: { kind: 'seat', seat: 'dev@rig' } },
      { type: 'openrig.unblock', requestId: 'r1', qitemId: 'q1', gesture: 'reassign', to: 'dev@rig' },
      { type: 'openrig.note', requestId: 'r1', qitemId: 'q1', mode: 'say_now', text: 'hi' },
      { type: 'openrig.gate.setup', requestId: 'r1', step: 'restart' }
    ];
    for (const m of msgs) expect(ClientMessageSchema.safeParse(m).success, JSON.stringify(m)).toBe(true);
  });

  it('round-trips the server answers', () => {
    const msgs = [
      { type: 'openrig.boardChanged', openrig: 'ok', gate, coordinator: { seat: 'coord-agent@ledge', state: 'ready', handling: 2 }, missions: [{ id: 'm', title: 'T' }], cards: [card] },
      { type: 'openrig.cardDetail', requestId: 'r', id: 'q-1', thread: [{ at: 'x', by: 'y', text: 't', kind: 'note' }], proofs: [{ kind: 'pr', label: 'PR', ref: '#1' }], history: [{ at: 'x', from: 'a', to: 'b', state: 's' }] },
      { type: 'openrig.requested', requestId: 'r', ok: true, qitemId: 'q', wake: 'woken' },
      { type: 'openrig.unblocked', requestId: 'r', ok: false, error: 'no' },
      { type: 'openrig.noted', requestId: 'r', ok: true, qitemId: 'q' },
      { type: 'openrig.gate.setupDone', requestId: 'r', ok: false, failed: 'binding' }
    ];
    for (const m of msgs) expect(ServerMessageSchema.safeParse(m).success, JSON.stringify(m)).toBe(true);
  });

  it('rejects a short request id and a seat without @', () => {
    const base = { type: 'openrig.request', requestId: 'r1', id: 'abcd1234', text: 'x', urgency: 'routine', askBeforeTeam: false, target: { kind: 'coordinator' } };
    expect(ClientMessageSchema.safeParse({ ...base, id: 'abcdefg' }).success).toBe(false);
    expect(ClientMessageSchema.safeParse({ ...base, target: { kind: 'seat', seat: 'dev' } }).success).toBe(false);
  });

  it('parseBoardCards drops only the invalid card', () => {
    const out = parseBoardCards([card, { ...card, id: 'q-2', kind: 'from_the_future' }, 'junk', { ...card, id: 'q-3' }]);
    expect(out.map((c) => c.id)).toEqual(['q-1', 'q-3']);
    expect(parseBoardCards(undefined)).toEqual([]);
    expect(BoardCardSchema.safeParse(card).success).toBe(true);
  });
});
