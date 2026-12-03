import { describe, it, expect } from 'vitest';
import { PhoneClientMessageSchema, PointItemSchema, OperatorNoticeSchema, PushPayloadSchema, parseClientMessage, parseServerMessage } from '../src/index.js';

const AT = '2026-11-13T10:00:00.000Z';
const OP = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const item = { id: 'session.request:7f3a', event: 12, group: 'atoi', tone: 'perm', who: 'Otto', text: 'npm test', at: AT };
const point = { since: AT, lead: 'Deux choses pour toi.', leadBy: 'agent', items: [item] };

describe('operator protocol', () => {
  it('PointItem rejects more than 4 answers', () => {
    const answers = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `a${i}`, label: 'Ok', style: 'plain' }));
    expect(PointItemSchema.safeParse({ ...item, answers: answers(4) }).success).toBe(true);
    expect(PointItemSchema.safeParse({ ...item, answers: answers(5) }).success).toBe(false);
  });
  it('PointItem parses a real ChatAction suggestion and rejects an unknown settled.where', () => {
    const suggestion = { action: 'task.cancel', args: { task: 't1' }, summary: 'Annuler **t1**', risk: 'destructive' };
    expect(PointItemSchema.parse({ ...item, suggestion }).suggestion).toMatchObject({ action: 'task.cancel' });
    expect(PointItemSchema.safeParse({ ...item, suggestion: { action: '' } }).success).toBe(false);
    expect(PointItemSchema.safeParse({ ...item, settled: { at: AT, where: 'phone' } }).success).toBe(true);
    expect(PointItemSchema.safeParse({ ...item, settled: { at: AT, where: 'nowhere' } }).success).toBe(false);
  });
  it('OperatorNotice requires a priority', () => {
    const notice = { id: 'n1', kind: 'point', text: 'Un point', at: AT };
    expect(OperatorNoticeSchema.safeParse(notice).success).toBe(false);
    expect(OperatorNoticeSchema.safeParse({ ...notice, priority: 'routine' }).success).toBe(true);
    expect(parseServerMessage({ type: 'operator.state', notices: [{ ...notice, priority: 'urgent' }] }).type).toBe('operator.state');
  });
  it('PushPayload accepts kind point', () => {
    const ok = { v: 1, kind: 'point', title: 'Ledge', body: 'Un point', url: '/#/chat', badge: 1, tag: 'point_1' };
    expect(PushPayloadSchema.safeParse(ok).success).toBe(true);
  });
});
