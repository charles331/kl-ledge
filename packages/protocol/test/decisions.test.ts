import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import { alwaysScope, decisionScope, offers } from '../src/decisions.js';
import { ThreadItemSchema } from '../src/thread.js';
import { SessionEventSchema } from '../src/messages.js';

describe('alwaysScope: what an offered « always » grants', () => {
  it('Claude Code: a command goes to the project, a file change or a file tool to the session\'s edits, a plan to auto mode', () => {
    expect(alwaysScope('claude', { kind: 'permission', tool: 'Bash' })).toBe('project');
    expect(alwaysScope('claude', { kind: 'permission', tool: 'WebFetch' })).toBe('project');
    expect(alwaysScope('claude', { kind: 'diff', tool: 'Edit' })).toBe('edits');
    for (const tool of ['Write', 'Edit', 'MultiEdit', 'NotebookEdit']) expect(alwaysScope('claude', { kind: 'permission', tool })).toBe('edits');
    expect(alwaysScope('claude', { kind: 'plan' })).toBe('plan');
  });

  it('Codex: until the session ends, whatever is asked', () => {
    expect(alwaysScope('codex', { kind: 'permission', tool: 'shell' })).toBe('session');
    expect(alwaysScope('codex', { kind: 'diff', tool: 'apply_patch' })).toBe('session');
  });

  it('is only asked where « always » is offered: not for Cursor, OMP, or a Codex plan', () => {
    expect(offers('cursor', 'permission', 'always')).toBe(false);
    expect(offers('omp', 'permission', 'always')).toBe(false);
    expect(offers('codex', 'plan', 'always')).toBe(false);
    expect(offers('claude', 'question', 'always')).toBe(false);
  });

  it('honours per-request noAlways and noNote overrides (e.g. agy trust, file-access and subagent dialogs)', () => {
    expect(offers('agy', 'permission', 'always')).toBe(true);
    expect(offers('agy', 'permission', 'note')).toBe(true);
    expect(offers('agy', 'permission', 'always', { noAlways: true, noNote: true })).toBe(false);
    expect(offers('agy', 'permission', 'note', { noAlways: true, noNote: true })).toBe(false);
    expect(offers('agy', 'permission', 'always', { noNote: true })).toBe(true);
    expect(offers('agy', 'permission', 'note', { noAlways: true })).toBe(true);
  });
});

describe('the decision card (issue #64)', () => {
  it('decisionScope: once, auto, or what « always » granted; nothing for a refusal or no decision', () => {
    expect(decisionScope('claude', { tool: 'Bash', decision: 'accept' })).toBe('once');
    expect(decisionScope('claude', { tool: 'Bash', decision: 'accept', toAuto: true })).toBe('auto');
    expect(decisionScope('claude', { tool: 'Bash', decision: 'always' })).toBe('project');
    expect(decisionScope('claude', { tool: 'Edit', decision: 'always' })).toBe('edits');
    expect(decisionScope('claude', { tool: 'ExitPlanMode', decision: 'always' })).toBe('plan');
    expect(decisionScope('codex', { tool: 'shell', decision: 'always' })).toBe('session');
    for (const decision of ['deny', 'unknown', undefined]) expect(decisionScope('claude', { tool: 'Bash', decision })).toBeUndefined();
    expect(decisionScope('claude', { tool: 'Bash', decision: 'deny', auto: true })).toBeUndefined();
  });

  it('the new fields are optional both ways: an older daemon\'s items parse, an older reader drops them and reads the decision', () => {
    const at = '2026-12-21T10:00:00.000Z';
    // An older daemon: no note, no terminal, no toolId, no noteOf.
    expect(ThreadItemSchema.parse({ kind: 'permission', id: 'p', at, turn: 1, tool: 'Bash', text: 'ls', decision: 'deny' })).not.toHaveProperty('note');
    expect(ThreadItemSchema.parse({ kind: 'prompt', id: 'q', at, turn: 2, text: 'hi' })).not.toHaveProperty('noteOf');
    // This daemon's item, read by a reader that does not know the fields (zod objects strip what they do not declare).
    const item = { kind: 'permission', id: 'p', at, turn: 1, tool: 'Bash', text: 'rm -rf dist', decision: 'deny', by: { kind: 'pc' }, note: 'Keep dist', toolId: 'toolu_1' };
    const older = z.object({ kind: z.literal('permission'), id: z.string(), at: z.string(), turn: z.number(), tool: z.string(), text: z.string(), decision: z.enum(['accept', 'deny', 'always', 'unknown']).optional() });
    expect(older.parse(item)).toEqual({ kind: 'permission', id: 'p', at, turn: 1, tool: 'Bash', text: 'rm -rf dist', decision: 'deny' });
    expect(ThreadItemSchema.parse(item)).toMatchObject({ note: 'Keep dist', toolId: 'toolu_1' });
    // Answered in the terminal: no decision, so an older reader shows nothing it did not before.
    const terminal = ThreadItemSchema.parse({ kind: 'permission', id: 'p', at, turn: 1, tool: 'Bash', text: 'ls', terminal: true });
    expect(terminal).toMatchObject({ terminal: true }); expect(terminal).not.toHaveProperty('decision');
    expect(SessionEventSchema.parse({ name: 'Decided', at, source: 'daemon', decision: 'deny', note: 'Keep dist' })).toMatchObject({ note: 'Keep dist' });
    expect(() => ThreadItemSchema.parse({ ...item, note: 'x'.repeat(4001) })).toThrow();
  });
});
