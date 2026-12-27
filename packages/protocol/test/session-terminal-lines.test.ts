import { describe, expect, it } from 'vitest';
import { hiddenLines, readAtLast, type Pending } from '../src/index.js';

const unread: Pending = { kind: 'question', text: 'Approve X', source: 'pane', terminal: { why: 'unread', asks: 'permission', alert: 'a1' } };
const cut: Pending = { kind: 'permission', text: 'date\n⋯ (2 lines hidden)\necho end', source: 'pane', terminal: { why: 'cut', asks: 'permission', hidden: 2 } };
const read: Pending = { kind: 'permission', text: 'date\necho a\necho b\necho end', tool: 'Bash', source: 'hook' };
const ofA1 = <P extends Pending>(p: P): P => ({ ...p, announced: 'a1' });

describe('a request the terminal answers', () => {
  it('counts the hidden lines: the agent’s own count, else its marks, else none', () => {
    expect(hiddenLines(cut)).toBe(2);
    expect(hiddenLines({ text: 'a\n⋯ (1 line hidden)\nb\n⋯ (3 lines hidden)', terminal: { why: 'cut', asks: 'permission' } })).toBe(4);
    expect(hiddenLines({ text: 'a', terminal: { why: 'cut', asks: 'permission' } })).toBe(0);
  });
  it('is the same wait once Ledge reads it, whole or cut, and once a cut command is whole', () => {
    expect(readAtLast(unread, ofA1(read))).toBe(true);
    expect(readAtLast(unread, ofA1(cut))).toBe(true);
    expect(readAtLast(cut, read)).toBe(true);
  });
  it('is another wait for a new alert, another command, another helper, or a read request that gives way', () => {
    expect(readAtLast(unread, { ...unread, terminal: { ...unread.terminal!, alert: 'a2' } })).toBe(false);
    expect(readAtLast(cut, { ...read, text: 'rm -r build' })).toBe(false);
    expect(readAtLast(unread, { ...ofA1(read), helperId: 'h1' })).toBe(false);
    expect(readAtLast(read, unread)).toBe(false);
    expect(readAtLast(unread, undefined)).toBe(false);
  });
  it('is another wait when nothing says it is the same: one never announced, one of another alert, another kind of request', () => {
    const question: Pending = { ...unread, terminal: { why: 'unread', asks: 'question', alert: 'a1' } };
    expect(readAtLast(question, read)).toBe(false);
    expect(readAtLast(unread, read)).toBe(false);
    expect(readAtLast(unread, { ...read, announced: 'a2' })).toBe(false);
    expect(readAtLast({ ...unread, terminal: { why: 'unread', asks: 'permission' } }, read)).toBe(false);
  });
  it('a cut command is the same one only when every line shown is at its place and the hidden ones are all there', () => {
    const only: Pending = { ...cut, text: '⋯ (2 lines hidden)' };
    expect(readAtLast(only, read)).toBe(false);
    expect(readAtLast(cut, { ...read, text: 'date\necho a\necho end' })).toBe(false);
    expect(readAtLast(cut, { ...read, text: 'echo end\necho a\necho b\ndate' })).toBe(false);
    expect(readAtLast(cut, { ...read, kind: 'question' })).toBe(false);
  });
});
