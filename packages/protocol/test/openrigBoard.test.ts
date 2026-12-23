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

  it('a mission card carries its lead and deciding row, a task without a mission says so; an older card has none of them (#217)', () => {
    const full = { ...card, id: 'mission:M1', mission: 'M1', lead: 'lead@rig', row: 'q-9' };
    expect(BoardCardSchema.parse(full)).toEqual(full);
    expect(BoardCardSchema.parse({ ...card, loose: true }).loose).toBe(true);
    expect(BoardCardSchema.safeParse({ ...card, loose: false }).success).toBe(false);
    expect(BoardCardSchema.parse(card)).toEqual(card);
  });

  it('a card says what was sent, a detail its tasks, request and deliverables; each is optional, and an unknown value drops only itself (#217)', () => {
    const sent = { at: '2026-12-21T10:05:00Z', seat: 'dev@rig', what: 'allowed' };
    expect(BoardCardSchema.parse({ ...card, sent }).sent).toEqual(sent);
    expect(parseBoardCards([{ ...card, sent: { ...sent, what: 'new' } }]).map(c => [c.id, c.sent])).toEqual([['q-1', undefined]]);
    const base = { type: 'openrig.cardDetail', requestId: 'r', id: 'q', thread: [], history: [] };
    const task = { id: 't', title: 'T', seat: 'dev@rig', state: 'running', kind: 'working', at: 'x', text: 'note' };
    const request = { at: 'x', text: 'Do it', followups: [{ at: 'y', text: 'And that' }], answers: [{ at: 'z', question: 'Merge?', text: 'Yes' }] };
    const whole = { ...base, proofs: [{ kind: 'pr', label: '12', ref: 'pr:12', state: 'merged' }], tasks: [task], request, reports: [{ id: 'n', at: 'x', by: 'dev@rig', title: 'Done', text: '# Done', cut: true }] };
    expect(ServerMessageSchema.parse(whole)).toEqual(whole);
    const newer = ServerMessageSchema.parse({ ...base, proofs: [{ kind: 'pr', label: '12', ref: 'pr:12', state: 'new' }], tasks: [{ ...task, state: 'new', kind: 'new' }] });
    if (newer.type !== 'openrig.cardDetail') throw new Error('type');
    expect([newer.proofs[0]?.state, newer.tasks?.[0]?.state, newer.tasks?.[0]?.kind]).toEqual([undefined, 'waiting', undefined]);
  });

  it('#196: carries an auto-mode refusal, and a reader that does not know it still reads the card', () => {
    const denied = { tool: 'Bash', text: 'git push origin fix/x', reason: 'Pushing needs the owner\'s go', at: '2026-12-22T17:00:00Z',
      earlier: [{ tool: 'Bash', text: 'rm -rf dist', at: '2026-12-22T16:59:00Z' }] };
    const raised = { ...card, kind: 'permission', waitsOn: { kind: 'question', text: 'Bash : git push origin fix/x' }, asks: [], denied };
    expect(BoardCardSchema.parse(raised).denied).toEqual(denied);
    const older = BoardCardSchema.omit({ denied: true });
    expect(older.safeParse(raised).success).toBe(true);
    expect(parseBoardCards([{ ...raised, denied: { tool: 'Bash' } }])).toEqual([]);
  });

  it('reads unknown values from a newer daemon without failing the message', () => {
    const board = ServerMessageSchema.parse({ type: 'openrig.boardChanged', openrig: 'new', gate: { ...gate, state: 'new' }, coordinator: { seat: 's@r', state: 'new', handling: 0 }, missions: [], cards: [] });
    if (board.type !== 'openrig.boardChanged') throw new Error('type');
    expect(board.openrig).toBe('unreachable');
    expect(board.gate.state).toBe('unreachable');
    expect(board.coordinator?.state).toBe('unknown');
    const detail = ServerMessageSchema.parse({ type: 'openrig.cardDetail', requestId: 'r', id: 'q', thread: [{ at: 'x', by: 'y', text: 't', kind: 'new' }], proofs: [{ kind: 'new', label: 'l', ref: 'r' }], history: [] });
    if (detail.type !== 'openrig.cardDetail') throw new Error('type');
    expect(detail.thread[0]?.kind).toBe('note');
    expect(detail.proofs[0]?.kind).toBe('evidence');
    const done = ServerMessageSchema.parse({ type: 'openrig.gate.setupDone', requestId: 'r', ok: false, failed: 'new' });
    if (done.type !== 'openrig.gate.setupDone') throw new Error('type');
    expect(done.failed).toBeUndefined();
  });
});
