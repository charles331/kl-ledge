import { describe, expect, it } from 'vitest';
import { hiddenLines, readAtLast, type Pending } from '../src/index.js';

const unread: Pending = { kind: 'question', text: 'Approve X', source: 'pane', terminal: { why: 'unread', asks: 'permission', alert: 'a1' } };
const cut: Pending = { kind: 'permission', text: 'date\n⋯ (2 lines hidden)\necho end', source: 'pane', terminal: { why: 'cut', asks: 'permission', hidden: 2 } };
const read: Pending = { kind: 'permission', text: 'date\necho a\necho b\necho end', tool: 'Bash', source: 'hook' };

describe('a request the terminal answers', () => {
  it('counts the hidden lines: the agent’s own count, else its marks, else none', () => {
    expect(hiddenLines(cut)).toBe(2);
    expect(hiddenLines({ text: 'a\n⋯ (1 line hidden)\nb\n⋯ (3 lines hidden)', terminal: { why: 'cut', asks: 'permission' } })).toBe(4);
    expect(hiddenLines({ text: 'a', terminal: { why: 'cut', asks: 'permission' } })).toBe(0);
  });
  it('is the same wait once Ledge reads it, whole or cut, and once a cut command is whole', () => {
    expect(readAtLast(unread, read)).toBe(true);
    expect(readAtLast(unread, cut)).toBe(true);
    expect(readAtLast(cut, read)).toBe(true);
  });
  it('is another wait for a new alert, another command, another helper, or a read request that gives way', () => {
    expect(readAtLast(unread, { ...unread, terminal: { ...unread.terminal!, alert: 'a2' } })).toBe(false);
    expect(readAtLast(cut, { ...read, text: 'rm -r build' })).toBe(false);
    expect(readAtLast(unread, { ...read, helperId: 'h1' })).toBe(false);
    expect(readAtLast(read, unread)).toBe(false);
    expect(readAtLast(unread, undefined)).toBe(false);
  });
});
