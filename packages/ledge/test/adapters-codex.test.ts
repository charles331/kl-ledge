import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import type { Pending } from '@ledge/protocol';
import { boxEmpty, codexAdapter, codexReplyPlan, draftState, REPLY_ENTER_DELAY_MS, SUBMIT_CHECK_MS, SUBMIT_RETRIES } from '../src/adapters/codex.js';
import { adapterFor } from '../src/adapters/index.js';
import { buildPreview } from '../src/adapters/preview.js';
import { assertDialogIs, dialogMismatch } from '../src/adapters/types.js';

const fx = (n: string) => readFileSync(new URL(`./fixtures/panes/${n}.txt`, import.meta.url), 'utf8');
/** What the server's verify step sees: the last `n` lines, trailing whitespace trimmed like Tmux.capture. */
const tail = (pane: string, n = 5) => pane.replace(/\s+$/g, '').split('\n').slice(-n).join('\n');
const pending = (kind: Pending['kind'], extra: Partial<Pending> = {}): Pending => ({ kind, text: '', source: 'hook', ...extra });

const DIALOGS = ['codex-permission-exec', 'codex-permission-patch', 'codex-question', 'codex-plan', 'codex-hooks-review'];
const AT_REST = ['codex-idle-after-turn', 'codex-idle-draft', 'codex-interrupted-idle'];

describe('codex adapter: detection (Codex CLI 0.162 captures)', () => {
  it('detects a command approval with the command and its options', () => {
    expect(codexAdapter.detectPrompt(fx('codex-permission-exec'))).toEqual({
      kind: 'permission', text: "printf '%s\\n' hi > hello.txt", command: { lines: ["printf '%s\\n' hi > hello.txt"], ends: [32] },
      options: ['Yes, proceed', "Yes, and don't ask again for commands that start with `printf '%s\\n' hi > hello.txt`", 'No, and tell Codex what to do differently']
    });
  });
  it('detects an edit approval as the destination file, its wrapped lines joined', () => {
    expect(codexAdapter.detectPrompt(fx('codex-permission-patch'))).toEqual({
      kind: 'diff', text: 'Edit /home/dev/demo/README.md',
      options: ['Yes, proceed', "Yes, and don't ask again for these files", 'No, and tell Codex what to do differently']
    });
  });
  it('#302: an edit dialog read on screen (diff) can be answered from Ledge, never refused as stale; a command dialog is not an edit', () => {
    const shown = codexAdapter.detectPrompt(fx('codex-permission-patch'))!;
    expect(dialogMismatch(shown, { kind: 'diff', text: 'Edit /home/dev/demo/README.md', source: 'pane' })).toBeNull();
    expect(dialogMismatch(shown, { kind: 'permission', text: 'Edit /home/dev/demo/README.md', source: 'pane' })).toBeNull();
    expect(() => assertDialogIs({ kind: 'diff', text: 'x', source: 'pane' }, 'diff')).not.toThrow();
    expect(dialogMismatch(codexAdapter.detectPrompt(fx('codex-permission-exec')), { kind: 'question', text: 'x', source: 'pane' })).not.toBeNull();
  });
  it('#302: a patch the hook named is answered only on the edit dialog of one of its files', () => {
    const shown = codexAdapter.detectPrompt(fx('codex-permission-patch'))!;
    const hook = (text: string) => ({ kind: 'diff' as const, text, tool: 'apply_patch', source: 'hook' as const });
    expect(dialogMismatch(shown, hook('/home/dev/demo/README.md'))).toBeNull();
    expect(dialogMismatch(shown, hook('/home/dev/demo/a.ts, /home/dev/demo/README.md'))).toBeNull();
    expect(dialogMismatch(shown, hook('README.md'), undefined, undefined, '/home/dev/demo')).toBeNull();
    expect(dialogMismatch(shown, hook('/home/dev/demo/safe.txt'))).not.toBeNull();
    // Relative, and no folder to place it: uncertain, refused.
    expect(dialogMismatch(shown, hook('README.md'))).not.toBeNull();
    // A command dialog is not that patch, though both are file or command approvals.
    expect(dialogMismatch(codexAdapter.detectPrompt(fx('codex-permission-exec')), hook('/home/dev/demo/README.md'))).not.toBeNull();
  });
  it('detects a request_user_input question with its option labels and their descriptions', () => {
    expect(codexAdapter.detectPrompt(fx('codex-question'))).toEqual({
      kind: 'question', text: 'Which color should the banner be?',
      options: ['Blue (Recommended)', 'Red', 'Green', 'None of the above'],
      optionDetails: ['Uses a versatile, calm color that works well for most banners.', 'Creates a bold, urgent, high-attention banner.', 'Creates a positive, natural, success-oriented banner.', 'Optionally, add details in notes (tab)']
    });
  });
  it('detects the plan approval at the end of a Plan mode turn', () => {
    expect(codexAdapter.detectPrompt(fx('codex-plan'))).toEqual({
      kind: 'plan', text: 'Implement this plan?',
      options: ['Yes, implement this plan', 'Yes, clear context and implement', 'No, stay in Plan mode']
    });
  });
  it('detects the hooks review shown at startup once new hooks are installed', () => {
    expect(codexAdapter.detectPrompt(fx('codex-hooks-review'))).toEqual({
      kind: 'permission', text: 'Trust the new Codex hooks? 11 hooks are new or changed.',
      options: ['Review hooks', 'Trust all and continue', "Continue without trusting (hooks won't run)"]
    });
  });
  it.each(AT_REST.concat('codex-working'))('detects nothing on %s', name => {
    expect(codexAdapter.detectPrompt(fx(name))).toBeNull();
    expect(codexAdapter.promptStillVisible(tail(fx(name)))).toBe(false);
  });
  it.each(DIALOGS)('sees %s still on screen from the last five lines', name => {
    expect(codexAdapter.promptStillVisible(tail(fx(name)))).toBe(true);
  });
  it('does not detect a dialog quoted in the transcript above the input box', () => {
    const dialog = fx('codex-permission-exec').split('\n').slice(-15).join('\n');
    const idle = fx('codex-idle-after-turn').split('\n');
    const pane = [...idle.slice(0, 30), dialog, ...idle.slice(30)].join('\n');
    expect(codexAdapter.detectPrompt(pane)).toBeNull();
    expect(codexAdapter.atRest!(pane)).toBe(true);
  });
  it('does not take a user prompt that looks like an option for a dialog', () => {
    const pane = fx('codex-idle-after-turn').replace('› Ask Codex to do anything', '› 1. Yes, proceed (y)');
    expect(codexAdapter.detectPrompt(pane)).toBeNull();
  });
  it('is the adapter registered for codex', () => {
    expect(adapterFor('codex')).toBe(codexAdapter);
  });
});

describe('codex adapter: rest and preview', () => {
  it.each(AT_REST)('%s is at rest', name => {
    expect(codexAdapter.atRest!(fx(name))).toBe(true);
  });
  it('a prompt in the transcript is not the input box: the lock shown by a resume of a conversation open elsewhere', () => {
    const transcript = '› Reply with the single word beta. No tools.\n\n• beta\n\n› Count slowly from 1 to 200.\n\n■ Conversation interrupted - use /feedback if something went wrong\n';
    const pane = transcript + fx('codex-resume-locked');
    expect(codexAdapter.atRest!(pane)).toBe(false);
    expect(codexAdapter.detectPrompt(pane)).toBeNull();
    expect(buildPreview(pane, codexAdapter).at(-1)).toBe('   r retry   f fork   esc/^c/q exit   ^t transcript');
  });
  it.each(DIALOGS.concat('codex-working'))('%s is not at rest', name => {
    expect(codexAdapter.atRest!(fx(name))).toBe(false);
  });
  it('drops the input box and status lines from the preview', () => {
    const lines = buildPreview(fx('codex-idle-after-turn'), codexAdapter);
    expect(lines.at(-1)).toBe('  Worked for 20s • 14:57');
    expect(lines.some(l => l.includes('Ask Codex to do anything'))).toBe(false);
    expect(buildPreview(fx('codex-idle-draft'), codexAdapter).some(l => l.includes('draft not sent'))).toBe(false);
  });
  it('keeps the running status line, drops the input box under it', () => {
    expect(buildPreview(fx('codex-working'), codexAdapter).at(-1)).toBe('• Working (2s • esc to interrupt)');
  });
  it('keeps a dialog whole in the preview', () => {
    expect(buildPreview(fx('codex-permission-exec'), codexAdapter).at(-1)).toBe('  Press enter to confirm or esc to cancel');
  });
});

describe('codex adapter: keys', () => {
  it('accepts an approval with y (run once) and denies it with Esc', () => {
    const p = fx('codex-permission-exec');
    expect(codexAdapter.keysFor('accept', pending('permission'), p)).toEqual([{ text: 'y' }]);
    expect(codexAdapter.keysFor('deny', pending('permission'), p)).toEqual([{ keys: ['Escape'] }]);
    expect(codexAdapter.keysFor('accept', pending('diff'), fx('codex-permission-patch'))).toEqual([{ text: 'y' }]);
  });
  it('accepts a plan with the implement option and denies it by staying in Plan mode', () => {
    const p = fx('codex-plan');
    expect(codexAdapter.keysFor('accept', pending('plan', { source: 'pane' }), p)).toEqual([{ text: '1' }]);
    expect(codexAdapter.keysFor('deny', pending('plan', { source: 'pane' }), p)).toEqual([{ text: '3' }]);
  });
  it('a question takes option 1 on accept and Esc on deny', () => {
    const p = fx('codex-question');
    expect(codexAdapter.keysFor('accept', pending('question'), p)).toEqual([{ text: '1' }]);
    expect(codexAdapter.keysFor('deny', pending('question'), p)).toEqual([{ keys: ['Escape'] }]);
  });
  it('trusts the hooks by moving to "Trust all" then Enter (a digit only moves the cursor there)', () => {
    const p = fx('codex-hooks-review');
    expect(codexAdapter.keysFor('accept', pending('permission', { source: 'pane' }), p)).toEqual([{ text: '2' }, { keys: ['Enter'] }]);
    expect(codexAdapter.keysFor('deny', pending('permission', { source: 'pane' }), p)).toEqual([{ keys: ['Escape'] }]);
  });
  it('a reply is typed only into an empty input box, then Enter after a pause (Enter inside a paste burst is a newline), then checked off the input line (#85)', () => {
    // Elsewhere than Windows (where Enter also waits for the draft: adapters-codex-win.test.ts).
    const plan = codexReplyPlan('run the\ntests', undefined, 'linux');
    expect(plan[0]).toEqual({ empty: boxEmpty });
    expect(plan.slice(1, 4)).toEqual([{ text: 'run the tests' }, { waitMs: REPLY_ENTER_DELAY_MS }, { keys: ['Enter'] }]);
    expect(plan[4]).toEqual({ submitted: { state: expect.any(Function), retry: ['Enter'], retries: SUBMIT_RETRIES, waitMs: SUBMIT_CHECK_MS } });
    // A free-text answer to a question is checked by its dialog going, not by the input line.
    expect(codexReplyPlan('Vert pomme', pending('question'), 'linux')).toHaveLength(3);
  });
  // Option B of #85: the input box read with its colours, as `tmux capture-pane -e` gave it on codex-cli 0.173 (bold `›`, the
  // placeholder dim, a draft and a paste in normal intensity).
  describe('boxEmpty (#85)', () => {
    const idle = fx('codex-idle-after-turn');
    const box = (line: string) => idle.replace('› Ask Codex to do anything', line);
    const MARK = '\x1b[1m›\x1b[0m';
    it('the placeholder, dim, is an empty box; so is a box with nothing in it', () => {
      expect(boxEmpty(box(`${MARK} \x1b[2mAsk Codex to do anything\x1b[0m`))).toBe(true);
      expect(boxEmpty(box(`${MARK} \x1b[2mFind and fix a bug in @filename\x1b[0m`))).toBe(true);
      expect(boxEmpty(box(MARK))).toBe(true);
    });
    it('a draft of the user, a text Ledge left, a paste or a second line is not empty', () => {
      expect(boxEmpty(box(`${MARK} hello world draft`))).toBe(false);
      expect(boxEmpty(box(`${MARK} <ledge-message from="Otto">Salut</ledge-message>`))).toBe(false);
      expect(boxEmpty(box(`${MARK} \x1b[38;5;6m[Pasted Content 1500 chars]\x1b[39m`))).toBe(false);
      expect(boxEmpty(box(`${MARK} multi\n  line`))).toBe(false);
      // The placeholder's own words, typed by the user, are not dim: a draft.
      expect(boxEmpty(box(`${MARK} Ask Codex to do anything`))).toBe(false);
      // Dim, then normal text after it: a draft.
      expect(boxEmpty(box(`${MARK} \x1b[2mAsk\x1b[22m more`))).toBe(false);
    });
    // Review of 0823aee5: a colour's own numbers are not attributes (the `2` of `38;2;r;g;b` means RGB, not dim).
    it('a draft drawn in a colour is not empty, whatever the colour\'s numbers', () => {
      expect(boxEmpty('\u001b[1m›\u001b[0m \u001b[38;2;255;255;255mmon brouillon\u001b[0m\n\n  GPT-5 · ~/demo')).toBe(false);
      for (const c of ['38;2;255;255;255', '38;5;2', '48;2;0;0;0', '48;5;2', '58;2;1;2;3', '38:2::255:255:255', '38:5:2', '48:2::0:2:0', '1;38;5;2', '38;2;2;2;2'])
        expect(boxEmpty(box(`${MARK} \x1b[${c}mmon brouillon\x1b[0m`)), c).toBe(false);
    });
    it('dim ended by 22 or 0 (or an empty m), then text: not empty; bold leaves dim on', () => {
      expect(boxEmpty(box(`${MARK} \x1b[2mAsk\x1b[22m mon texte`))).toBe(false);
      expect(boxEmpty(box(`${MARK} \x1b[2mAsk\x1b[0m mon texte`))).toBe(false);
      expect(boxEmpty(box(`${MARK} \x1b[2mAsk\x1b[m mon texte`))).toBe(false);
      expect(boxEmpty(box(`${MARK} \x1b[2mAsk \x1b[1mCodex\x1b[0m`))).toBe(true);
    });
    it('the placeholder dim and coloured is still empty', () => {
      expect(boxEmpty(box(`${MARK} \x1b[2;38;5;8mAsk Codex to do anything\x1b[0m`))).toBe(true);
      expect(boxEmpty(box(`${MARK} \x1b[38;2;128;128;128;2mAsk Codex to do anything\x1b[0m`))).toBe(true);
      expect(boxEmpty(box(`${MARK} \x1b[2m\x1b[38:5:8mAsk Codex to do anything\x1b[39m\x1b[0m`))).toBe(true);
    });
    it('a sequence this reading does not know, or a colour cut short, is not empty', () => {
      for (const c of ['38;2;255;255', '38;5', '38;9;1', '2;73', '38:7:1', '2;x'])
        expect(boxEmpty(box(`${MARK} \x1b[${c}mAsk Codex to do anything\x1b[0m`)), c).toBe(false);
      // Another escape inside dim text (a hyperlink) is not read either.
      expect(boxEmpty(box(`${MARK} \x1b[2m\x1b]8;;http://x\x1b\\Ask\x1b[0m`))).toBe(false);
    });
    // Review of 6e1df47e: a colon colour or underline style is read whole, its count and range checked, else not empty.
    it('dim then a colon colour cut short, out of range or an unknown underline style, then text: not empty', () => {
      for (const c of ['2;38:2', '2;38:5:', '2;38:2::255', '2;4:9', '2;38:5', '2;38:5:256', '2;38:5:1:2', '2;48:2::1:2', '2;58:2:1:2:3:4:5',
        '2;38:2::256:0:0', '2;38:2:x:1:2:3', '2;4:', '2;4:1:2', '2;38;5;256', '2;38;2;1;2;300', '2;38;5;'])
        expect(boxEmpty(box(`${MARK} \x1b[${c}mtexte\x1b[0m`)), c).toBe(false);
    });
    it('dim with a whole colon colour or a known underline style is still dim', () => {
      for (const c of ['2;38:2::128:128:128', '2;38:2:128:128:128', '2;38:2:0:1:2:3', '2;48:5:255', '2;58:5:0', '2;4:0', '2;4:3', '2;4:5', '2;38;5;255'])
        expect(boxEmpty(box(`${MARK} \x1b[${c}mAsk Codex to do anything\x1b[0m`)), c).toBe(true);
    });
    it('no box on screen (a dialog, a pane without Codex) is never taken for empty', () => {
      expect(boxEmpty(fx('codex-permission-exec'))).toBe(false);
      expect(boxEmpty('')).toBe(false);
    });
  });
  describe('draftState (#85)', () => {
    const idle = fx('codex-idle-after-turn');
    const withDraft = (lines: string[]) => idle.replace('› Ask Codex to do anything', ['› ' + lines[0], ...lines.slice(1).map(l => `  ${l}`)].join('\n'));
    const msg = '<ledge-message from="Otto" tool="claude" id="m1a2b3c">(message de la session Otto, pas de l\'utilisateur) Salut</ledge-message>';
    it('finds the typed text in the input box, wrapped or followed by the newline an early Enter made', () => {
      expect(draftState(withDraft([msg]), msg)).toBe('held');
      expect(draftState(withDraft([msg.slice(0, 30), msg.slice(30)]), msg)).toBe('held');
      expect(draftState(withDraft([msg, '']), msg)).toBe('held');
    });
    it('a draft longer than ten lines in a narrow pane is still read (review of 1614f3c1)', () => {
      const long = `${msg.slice(0, -16)} ${'mot '.repeat(200)}</ledge-message>`;
      const rows = long.match(/.{1,30}/g)!;
      expect(rows.length).toBeGreaterThan(10);
      expect(draftState(withDraft(rows), long)).toBe('held');
    });
    it('the box at rest without it, or a running turn whose box is without it: gone', () => {
      expect(draftState(idle, msg)).toBe('gone');
      expect(draftState(`› ${msg}\n\n• OK\n\n${idle}`, msg)).toBe('gone');
      expect(draftState(fx('codex-working'), msg)).toBe('gone');
    });
    it('a draft still under a running turn is held: the busy line proves nothing (review of bdaa0262)', () => {
      const busy = fx('codex-working').replace('› Ask Codex to do anything', `› ${msg}`);
      expect(draftState(busy, msg)).toBe('held');
    });
    it('a dialog that came up hides the box: unknown, never gone (review of bdaa0262)', () => {
      expect(draftState(fx('codex-permission-exec'), msg)).toBe('unknown');
    });
    it('no input box on the capture (scrolled out, or an empty capture) is unknown, never gone (review of 1614f3c1)', () => {
      expect(draftState('', msg)).toBe('unknown');
      expect(draftState(`  ${msg.slice(20)}\n\n  GPT-5.6-Sol low · ~/demo`, msg)).toBe('unknown');
    });
    it('a pasted placeholder is unknown whatever its size: it may be the user\'s paste (review of bdaa0262)', () => {
      expect(draftState(withDraft([`[Pasted Content ${msg.length} chars]`]), msg)).toBe('unknown');
      expect(draftState(withDraft(['[Pasted Content 1204 chars]']), msg)).toBe('unknown');
      // Ledge's own text, readable beside the user's paste, is still held.
      expect(draftState(withDraft(['[Pasted Content 1204 chars] ' + msg]), msg)).toBe('held');
    });
    it('a title Codex shows in its status line is not the draft', () => {
      expect(draftState(idle.replace('GPT-5.6-Sol low · ~/demo', `GPT-5.6-Sol low · ~/demo · ${msg}`), msg)).toBe('gone');
    });
  });
  it('a digit answers a question at once', () => {
    expect(codexAdapter.replyPlan('2', pending('question'))).toEqual([{ text: '2' }]);
  });
  it('interrupts with Esc (Ctrl+C twice would quit Codex)', () => {
    expect(codexAdapter.interruptKeys()).toEqual(['Escape']);
  });
});

describe('codex adapter: always and a note (lot 6a)', () => {
  const perm = pending('permission'); const diff = pending('diff'); const plan = pending('plan', { source: 'pane' });
  type Until = { until: (p: string) => boolean };
  it('always takes the option letter that stops asking', () => {
    expect(codexAdapter.keysFor('always', perm, fx('codex-permission-exec'))).toEqual([{ text: 'p' }]);
    expect(codexAdapter.keysFor('always', diff, fx('codex-permission-patch'))).toEqual([{ text: 'a' }]);
  });
  it('always with no such option on screen is refused', () => {
    expect(() => codexAdapter.keysFor('always', plan, fx('codex-plan'))).toThrow('no "always" option in this dialog, answer in the terminal');
    expect(() => codexAdapter.keysFor('always', perm, fx('codex-hooks-review'))).toThrow('no "always" option in this dialog, answer in the terminal');
  });
  it('deny with a note on a plan: stay in Plan mode, then the note', () => {
    expect(codexAdapter.keysFor('deny', plan, fx('codex-plan'), 'Garde la v1')).toEqual([{ text: '3' }, { until: expect.any(Function), denied: true }, { text: 'Garde la v1' }, { waitMs: REPLY_ENTER_DELAY_MS }, { keys: ['Enter'] }]);
  });
  it('deny with a note on an approval: Escape, the note once the input is back, Enter after the pause', () => {
    const keys = codexAdapter.keysFor('deny', perm, fx('codex-permission-exec'), 'Use\npnpm');
    expect(keys).toEqual([{ keys: ['Escape'] }, { until: expect.any(Function), denied: true }, { text: 'Use pnpm' }, { waitMs: REPLY_ENTER_DELAY_MS }, { keys: ['Enter'] }]);
    const rest = (keys[1] as Until).until;
    expect(rest(tail(fx('codex-idle-after-turn'), 30))).toBe(true);
    expect(rest(tail(fx('codex-permission-exec'), 30))).toBe(false);
    expect(() => codexAdapter.keysFor('deny', perm, fx('codex-hooks-review'), 'non')).toThrow(/answer in the terminal/);
  });
});

describe('codex adapter: the dialog on screen must be the request (lot 6a review)', () => {
  it('a plan question up while an approval is pending, or the other way round: nothing is typed', () => {
    for (const d of ['accept', 'always', 'deny'] as const) {
      expect(() => codexAdapter.keysFor(d, pending('permission'), fx('codex-plan'))).toThrow('the request changed, look again');
      expect(() => codexAdapter.keysFor(d, pending('diff'), fx('codex-plan'))).toThrow('the request changed, look again');
      expect(() => codexAdapter.keysFor(d, pending('plan', { source: 'pane' }), fx('codex-permission-exec'))).toThrow('the request changed, look again');
    }
    expect(() => codexAdapter.keysFor('accept', pending('question'), fx('codex-permission-exec'))).toThrow('the request changed, look again');
    expect(() => codexAdapter.keysFor('accept', pending('permission'), fx('codex-question'))).toThrow('the request changed, look again');
    expect(() => codexAdapter.keysFor('accept', pending('plan', { source: 'pane' }), fx('codex-hooks-review'))).toThrow('the request changed, look again');
  });
  it('the matching dialog still takes its keys; no readable dialog keeps the fallbacks', () => {
    expect(codexAdapter.keysFor('accept', pending('diff'), fx('codex-permission-patch'))).toEqual([{ text: 'y' }]);
    expect(codexAdapter.keysFor('accept', pending('permission'))).toEqual([{ text: 'y' }]);
  });
});

// Codex CLI 0.179 (seen in tmux, 2026-12-20): the input box is framed by two rules at column 0, and an edit approval names
// its file on the « Destination: » line. 0.163 shows the questions waiting above the box while the turn runs.
describe('codex adapter: Codex CLI 0.179 captures', () => {
  it('the framed input box is at rest, empty, and a draft in it is read', () => {
    expect(codexAdapter.atRest!(fx('codex179-idle'))).toBe(true);
    expect(boxEmpty(fx('codex179-idle-styled'))).toBe(true);
    expect(boxEmpty(fx('codex179-draft-styled'))).toBe(false);
    const draft = fx('codex179-draft-styled').replace(/\x1b\[[0-9;:]*m/g, '');
    expect(draftState(draft, 'a draft here')).toBe('held');
    expect(draftState(draft, 'something else')).toBe('gone');
  });
  it('a box whose draft runs over two lines ends at its lower rule', () => {
    const pane = fx('codex179-idle').replace('› Ask Codex to do anything', '› first line\n  second line');
    expect(draftState(pane, 'first line second line')).toBe('held');
    expect(boxEmpty(pane)).toBe(false);
  });
  it('the preview leaves out the box and its rules', () => {
    const lines = buildPreview(fx('codex179-idle'), codexAdapter);
    expect(lines.some(l => l.startsWith('───') || l.includes('Ask Codex to do anything'))).toBe(false);
    expect(lines.at(-1)).toMatch(/Worked for/);
  });
  it('a turn running over the questions waiting is not at rest (0.163)', () => {
    expect(codexAdapter.atRest!(fx('codex163-queued-questions'))).toBe(false);
  });
  it('still reads a command approval and the plan question', () => {
    expect(codexAdapter.detectPrompt(fx('codex179-permission-exec'))).toMatchObject({ kind: 'permission', text: 'curl -sI https://example.com' });
    expect(codexAdapter.detectPrompt(fx('codex179-plan'))).toMatchObject({ kind: 'plan', options: ['Yes, implement this plan', 'Yes, clear context and implement', 'No, stay in Plan mode'] });
    expect(codexAdapter.atRest!(fx('codex179-permission-exec'))).toBe(false);
  });
  it('an edit approval names the file given on its Destination line', () => {
    expect(codexAdapter.detectPrompt(fx('codex179-permission-patch'))).toMatchObject({ kind: 'diff', text: 'Edit ~/demo/notes.txt' });
  });
  it('a note is typed once the framed box is back', () => {
    const plan = codexAdapter.keysFor('deny', pending('permission'), fx('codex179-permission-exec'), 'not now');
    const until = plan.find(s => 'until' in s) as { until: (p: string) => boolean };
    expect(until.until(fx('codex179-idle'))).toBe(true);
  });
});

// Codex CLI 0.163 to 0.179 (seen in tmux, 2026-12-20): an MCP tool's approval, and the screens before the session.
describe('codex adapter: an MCP tool\'s approval and the screens before the session', () => {
  it('reads an MCP tool\'s approval, its header right above its options', () => {
    expect(codexAdapter.detectPrompt(fx('codex179-mcp-approval'))).toEqual({
      kind: 'permission', text: 'Allow the docs MCP server to run tool "ping"?', options: ['Allow', 'Allow for this session', 'Always allow', 'Cancel']
    });
    // One whose form follows (Field 1/2) is the same approval.
    expect(codexAdapter.detectPrompt(fx('codex179-mcp-approval-form'))).toMatchObject({ kind: 'permission', text: 'Allow the docs MCP server to run tool "login"?' });
  });
  it('answers it with its own options: a digit takes it at once, Esc would interrupt the turn', () => {
    const p = fx('codex179-mcp-approval'); const ask = pending('permission');
    expect(codexAdapter.keysFor('accept', ask, p)).toEqual([{ text: '1' }]);
    expect(codexAdapter.keysFor('always', ask, p)).toEqual([{ text: '3' }]);
    expect(codexAdapter.keysFor('deny', ask, p)).toEqual([{ text: '4' }]);
    expect(codexAdapter.keysFor('deny', ask, p, 'not now')[0]).toEqual({ text: '4' });
  });
  it('a hook\'s request for another MCP tool is not the one on screen', () => {
    const shown = codexAdapter.detectPrompt(fx('codex179-mcp-approval'));
    expect(dialogMismatch(shown, pending('permission', { tool: 'mcp__docs__ping', text: '{}' }))).toBeNull();
    expect(dialogMismatch(shown, pending('permission', { tool: 'mcp__docs__login', text: '{}' }))).not.toBeNull();
  });
  it('the folder\'s trust is a permission: its option then Enter; no note, no « always »', () => {
    const p = fx('codex179-trust-folder');
    expect(codexAdapter.detectPrompt(p)).toEqual({ kind: 'permission', text: 'Trust this folder? ~/demo', options: ['Trust and continue', 'Back to Agent Command Center'], noAlways: true, noNote: true });
    expect(codexAdapter.keysFor('accept', pending('permission', { source: 'pane' }), p)).toEqual([{ text: '1' }, { keys: ['Enter'] }]);
    expect(codexAdapter.keysFor('deny', pending('permission', { source: 'pane' }), p)).toEqual([{ keys: ['Escape'] }]);
    expect(() => codexAdapter.keysFor('deny', pending('permission', { source: 'pane' }), p, 'why')).toThrow();
  });
  it('the update offered before the session is a question its digit answers; accepting it goes on without updating', () => {
    const p = fx('codex163-update');
    expect(codexAdapter.detectPrompt(p)).toEqual({ kind: 'question', text: 'Update available · 0.163.0 → 0.179.0', options: ['Update now (runs `npm install -g @openai/codex`)', 'Skip', 'Skip until next version'], noAlways: true, noNote: true });
    expect(codexAdapter.replyPlan('3', pending('question', { source: 'pane' }))).toEqual([{ text: '3' }]);
    expect(codexAdapter.keysFor('accept', pending('question', { source: 'pane' }), p)).toEqual([{ text: '2' }]);
    expect(codexAdapter.promptStillVisible(tail(p))).toBe(true);
  });
  it('another screen over the same footer is left to the terminal', () => {
    const p = fx('codex163-update').replace('Update available · 0.163.0 → 0.179.0', 'Something new');
    expect(codexAdapter.detectPrompt(p)).toBeNull();
  });
});
