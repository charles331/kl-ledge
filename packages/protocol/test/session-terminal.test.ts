import { describe, expect, it } from 'vitest';
import { ClientMessageSchema, PendingSchema, PhoneClientMessageSchema, PhonePendingSchema, askedKind, cutParts, ledgeAnswers, pendingKey, type Pending } from '../src/index.js';

const none = { noAlways: true, noNote: true, source: 'pane' } as const;
const unreadPermission: Pending = { kind: 'question', text: 'Approve McpTool: search/get_capabilities', terminal: { why: 'unread', asks: 'permission', alert: 'a1' }, ...none };
const unreadQuestion: Pending = { kind: 'question', text: 'Tea or coffee?', terminal: { why: 'unread', asks: 'question', alert: 'a2' }, ...none };
const cut: Pending = { kind: 'permission', text: 'date +%Y\necho 1\n⋯ (26 lines hidden)', terminal: { why: 'cut', asks: 'permission', hidden: 26 }, ...none };

describe('a request only the terminal answers', () => {
  it('goes through whole, to the phone too', () => {
    for (const p of [unreadPermission, unreadQuestion, cut]) {
      expect(PendingSchema.parse(p)).toEqual(p);
      expect(PhonePendingSchema.parse({ ...p, key: pendingKey(p), risk: 'high', riskReason: 'unknown' }).terminal).toEqual(p.terminal);
    }
  });
  it('says what each front may answer, and what agy really asks', () => {
    expect([unreadPermission, unreadQuestion, cut].map(ledgeAnswers)).toEqual(['none', 'none', 'deny']);
    expect([unreadPermission, unreadQuestion, cut].map(askedKind)).toEqual(['permission', 'question', 'permission']);
  });
  it('changes nothing for a request without it (an older daemon)', () => {
    const { terminal: _t, ...read } = cut;
    expect(PendingSchema.parse(read)).toEqual(read);
    const today: Pending = { ...read, kind: 'diff' };
    expect(ledgeAnswers(today)).toBe('all');
    expect(askedKind(today)).toBe('diff');
  });
  it('is a question without choices to a front that does not know the field: nothing there approves it', () => {
    const { terminal: _t, ...seen } = unreadPermission;
    expect(seen.kind).toBe('question');
    expect(seen.options).toBeUndefined();
  });
  it('keeps the key an older front computes, so its refusal of a cut command is still taken', () => {
    const { terminal: _t, ...seen } = cut;
    expect(pendingKey(cut)).toBe(pendingKey(seen));
  });
  it('a reason or a sort this version does not know leaves nothing to answer, and the session readable', () => {
    const later = PendingSchema.parse({ ...cut, terminal: { why: 'later', asks: 'plan' } });
    expect(later.terminal).toEqual({ why: 'unread', asks: 'permission' });
    expect(ledgeAnswers(later)).toBe('none');
  });
});

describe('the lines agy hides', () => {
  it('splits a command where agy hides lines, wherever that is', () => {
    expect(cutParts(cut.text)).toEqual(['date +%Y\necho 1', { hidden: 26 }]);
    expect(cutParts('a\n  ⋯ (1 line hidden)\nb\n⋯ (3 lines hidden)\nc')).toEqual(['a', { hidden: 1 }, 'b', { hidden: 3 }, 'c']);
  });
  it('leaves a whole command as one part', () => {
    expect(cutParts('a\nb')).toEqual(['a\nb']);
    expect(cutParts('echo "⋯ (3 lines hidden)"')).toEqual(['echo "⋯ (3 lines hidden)"']);
  });
});

describe('session.alert.hide', () => {
  it('names the session and the alert it saw, from a PC front and from a phone', () => {
    const m = { type: 'session.alert.hide', id: 's1', alert: 'a1' };
    expect(ClientMessageSchema.parse(m)).toEqual(m);
    expect(ClientMessageSchema.safeParse({ type: 'session.alert.hide', id: 's1' }).success).toBe(false);
    const op = { ...m, op: '3f1c1c1e-7b0a-4b51-9b0e-0a9f4a1f0c11' };
    expect(PhoneClientMessageSchema.parse(op)).toEqual(op);
    expect(PhoneClientMessageSchema.safeParse(m).success).toBe(false);
  });
});
