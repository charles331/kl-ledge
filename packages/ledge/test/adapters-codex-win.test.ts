import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import type { Pending } from '@ledge/protocol';
import { codexAdapter, codexReplyPlan, draftShown, REPLY_ENTER_DELAY_MS } from '../src/adapters/codex.js';

// Codex 0.166 on Windows, behind ConPTY (spike, 2026-11): its sandbox setup before anything else, and a long typed text
// it takes in for seconds, so that an Enter sent too soon is a newline in the paste.
const fx = (n: string) => readFileSync(new URL(`./fixtures/panes/${n}.txt`, import.meta.url), 'utf8');
const pending = (kind: Pending['kind']): Pending => ({ kind, text: '', source: 'pane' });
const box = (draft: string) => `• done\n\n› ${draft}\n\n  gpt-5 high · 100% context left`;

describe('codex adapter: the Windows sandbox setup', () => {
  const pane = fx('win-codex-sandbox');
  it('is a question with its three options, no « always » and no note', () => {
    expect(codexAdapter.detectPrompt(pane)).toEqual({
      kind: 'question', text: 'Set up the Codex agent sandbox (Windows)', noAlways: true, noNote: true,
      options: ['Set up default sandbox (requires Administrator permissions)', 'Use non-admin sandbox (higher risk if prompt injected)', 'Quit']
    });
  });
  it('a digit moves to the option, Enter takes it (the setup is a select list, a digit alone does nothing more)', () => {
    expect(codexReplyPlan('2', pending('question'), 'win32', pane)).toEqual([{ text: '2' }, { waitMs: REPLY_ENTER_DELAY_MS }, { keys: ['Enter'] }]);
    // Any other question keeps its digit alone.
    expect(codexReplyPlan('2', pending('question'), 'win32', box(''))).toEqual([{ text: '2' }]);
  });
});

describe('codex adapter: Enter waits for the draft on Windows', () => {
  it('a step waits up to its own time for the text in the input line, before the pause and Enter', () => {
    const plan = codexReplyPlan('run the\ntests', undefined, 'win32');
    expect(plan.slice(1, 5)).toEqual([{ text: 'run the tests' }, { until: expect.any(Function), ms: 10_000 }, { waitMs: REPLY_ENTER_DELAY_MS }, { keys: ['Enter'] }]);
    expect(codexReplyPlan('Vert pomme', pending('question'), 'win32')).toEqual([{ text: 'Vert pomme' }, { until: expect.any(Function), ms: 10_000 }, { waitMs: REPLY_ENTER_DELAY_MS }, { keys: ['Enter'] }]);
    // Elsewhere, no such step.
    expect(codexReplyPlan('run the tests', undefined, 'linux').some(s => 'until' in s)).toBe(false);
  });
  it('the draft is shown once the input line starts with it, letters and digits compared (Codex drops · → ✓ there)', () => {
    const shown = draftShown('run the tests · then → ✓ commit');
    expect(shown(box(''))).toBe(false);
    expect(shown(box('run the'))).toBe(false);
    expect(shown(box('run the tests  then   commit'))).toBe(true);
    // A long text Codex folded into a paste.
    expect(shown(box('[Pasted Content 2304 chars]'))).toBe(true);
    // No input line (a dialog, a turn): not shown.
    expect(shown('Working (3s • esc to interrupt)')).toBe(false);
    // Nothing to look for: the step passes at once.
    expect(draftShown('→ ✓')(box(''))).toBe(true);
  });
});
