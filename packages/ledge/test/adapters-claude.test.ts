import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { claudeAdapter, REPLY_ENTER_DELAY_MS } from '../src/adapters/claude.js';
import { adapterFor } from '../src/adapters/index.js';
import { bottomLines, dialogMismatch } from '../src/adapters/types.js';

const fx = (n: string) => readFileSync(new URL(`./fixtures/panes/${n}.txt`, import.meta.url), 'utf8');
/** The last `n` lines, trailing whitespace trimmed like Tmux.capture (the server reads its non-blank ones: bottomLines). */
const tail = (pane: string, n = 5) => pane.replace(/\s+$/g, '').split('\n').slice(-n).join('\n');

describe('claude adapter: detection (Claude Code 2.x captures)', () => {
  it('detects a Bash permission with the command between the dashed rules', () => {
    expect(claudeAdapter.detectPrompt(fx('claude2-permission-bash'))).toEqual({
      kind: 'permission', text: 'mkdir zz-ledge-probe', command: { lines: ['mkdir zz-ledge-probe'], ends: [21] },
      options: ['Yes', 'Yes, and always allow access to', 'Yes, and switch to auto mode · auto mode handles these prompts for you', 'No'], autoMode: true
    });
  });
  it('detects a file-creation permission as title + file name', () => {
    expect(claudeAdapter.detectPrompt(fx('claude2-permission-write'))).toEqual({
      kind: 'permission', text: 'Create file a.txt',
      options: ['Yes', 'Yes, and switch to accept edits (auto-approve file edits and common file', 'No']
    });
  });
  it('detects a question with its options, the lines under each as its description', () => {
    expect(claudeAdapter.detectPrompt(fx('claude2-question'))).toEqual({
      kind: 'question', text: 'Which color do you prefer?',
      options: ['Red', 'Blue', 'Type something.', 'Chat about this'],
      optionDetails: ['Choose red as your preferred color.', 'Choose blue as your preferred color.', '', '']
    });
  });
  it('reads only the last dialog when an older one is still in scrollback', () => {
    const pane = fx('claude2-question') + '\n● You chose Blue.\n\n' + fx('claude2-permission-write');
    expect(claudeAdapter.detectPrompt(pane)?.text).toBe('Create file a.txt');
  });
  it('does not detect the idle input box (empty ❯ line between rules)', () => {
    expect(claudeAdapter.detectPrompt(fx('claude2-idle'))).toBeNull();
    expect(claudeAdapter.promptStillVisible(fx('claude2-idle'))).toBe(false);
    expect(claudeAdapter.promptStillVisible(tail(fx('claude2-idle')))).toBe(false);
  });
  it('does not detect a user prompt that looks like an option', () => {
    const pane = fx('claude2-idle').replace('❯ \n', '❯ 1. Yes\n');
    expect(claudeAdapter.detectPrompt(pane)).toBeNull();
    expect(claudeAdapter.promptStillVisible(tail(pane))).toBe(false);
  });
  it('is not fooled by chat output quoting a dialog without its footer', () => {
    expect(claudeAdapter.detectPrompt(fx('claude2-trap-chat'))).toBeNull();
    expect(claudeAdapter.promptStillVisible(fx('claude2-trap-chat'))).toBe(false);
  });
  it('is not fooled by a quoted dialog with its footer when the idle box is below it', () => {
    const pane = fx('claude2-permission-bash') + '\n' + fx('claude2-idle');
    expect(claudeAdapter.detectPrompt(pane)).toBeNull();
    expect(claudeAdapter.promptStillVisible(tail(pane))).toBe(false);
  });
  it('detects a dialog taller than the 30-line preview (top rule 40+ lines up)', () => {
    const body = Array.from({ length: 30 }, (_, i) => `  ${i + 1} line ${i + 1}`).join('\n');
    const pane = fx('claude2-permission-write').replace('  1 hi', body);
    const lines = pane.replace(/\s+$/, '').split('\n');
    expect(lines.length - lines.findIndex(l => l.startsWith('────'))).toBeGreaterThan(30);
    expect(claudeAdapter.detectPrompt(lines.slice(-60).join('\n'))?.text).toBe('Create file a.txt');
  });
  it('returns null while working', () => {
    expect(claudeAdapter.detectPrompt(fx('claude-working'))).toBeNull();
  });
  it('a footer without numbered options is not a dialog', () => {
    expect(claudeAdapter.detectPrompt('────\n Something\n\n Esc to cancel · Tab to amend')).toBeNull();
    expect(claudeAdapter.promptStillVisible('Something\n\n Esc to cancel · Tab to amend')).toBe(false);
  });
});

describe('claude adapter: promptStillVisible on the 5-line verify capture', () => {
  it.each(['claude2-permission-bash', 'claude2-permission-write', 'claude2-question'])('is true on the bottom of %s', name => {
    expect(claudeAdapter.promptStillVisible(tail(fx(name)))).toBe(true);
  });
  it('is false once the dialog is replaced by the idle screen', () => {
    expect(claudeAdapter.promptStillVisible(tail(fx('claude2-idle')))).toBe(false);
  });
});

describe('claude adapter: keys', () => {
  const perm = { kind: 'permission' as const, text: 'npm test', source: 'hook' as const };
  const q = { kind: 'question' as const, text: 'Which?', options: ['A', 'B'], source: 'pane' as const };
  it('accept presses 1 alone (a digit selects immediately in 2.x)', () => {
    expect(claudeAdapter.keysFor('accept', perm)).toEqual([{ text: '1' }]);
    expect(claudeAdapter.keysFor('accept', q)).toEqual([{ text: '1' }]);
  });
  it('deny presses Escape', () => {
    expect(claudeAdapter.keysFor('deny', perm)).toEqual([{ keys: ['Escape'] }]);
  });
  it('a question answered by a valid option number sends that digit alone', () => {
    expect(claudeAdapter.replyPlan('2', q)).toEqual([{ text: '2' }]);
    expect(claudeAdapter.replyPlan(' 1 ', q)).toEqual([{ text: '1' }]);
  });
  it('any digit 1-9 is a selection, even past the known options (hooks omit "Type something." / "Chat about this")', () => {
    expect(claudeAdapter.replyPlan('3', q)).toEqual([{ text: '3' }]);
    expect(claudeAdapter.replyPlan('9', q)).toEqual([{ text: '9' }]);
    expect(claudeAdapter.replyPlan('4', { kind: 'question', text: 'Which?', source: 'hook' })).toEqual([{ text: '4' }]);
    expect(claudeAdapter.replyPlan('0', { kind: 'question', text: 'Which?', source: 'hook' }, fx('claude2-question'))[0]).toEqual({ text: '3' });
  });
  it('with nothing pending a number is ordinary input: typed then Enter', () => {
    expect(claudeAdapter.replyPlan('2')).toEqual([{ text: '2' }, { waitMs: REPLY_ENTER_DELAY_MS }, { keys: ['Enter'] }, { until: expect.any(Function) }]);
  });
  it('answers a question in free text through its "Type something." row: its digit, then the text once it has the cursor, then Enter', () => {
    const plan = claudeAdapter.replyPlan('fix all three\nthen run tests', q, fx('claude2-question'));
    // Ctrl+U first: whatever the row held (a draft typed in the terminal) gives way to the text.
    expect(plan).toEqual([{ text: '3' }, { until: expect.any(Function) }, { keys: ['C-u'] }, { text: 'fix all three then run tests' }, { waitMs: REPLY_ENTER_DELAY_MS }, { keys: ['Enter'] }]);
    const wait = plan[1] as { until: (p: string) => boolean };
    expect(wait.until(tail(fx('claude2-question-other-focused'), 30))).toBe(true);
    expect(wait.until(tail(fx('claude2-question'), 30))).toBe(false);
  });
  it('finds the "Type something." row on screen when the hook options leave it out', () => {
    const hook = { kind: 'question' as const, text: 'Which color do you prefer?', options: ['Red', 'Blue'], source: 'hook' as const };
    expect(claudeAdapter.replyPlan('Green', hook, fx('claude2-question'))[0]).toEqual({ text: '3' });
  });
  it('refuses free text when the dialog on screen has no "Type something." row', () => {
    expect(() => claudeAdapter.replyPlan('Green', q, fx('claude2-question-multi-review'))).toThrow(/answer in the terminal/);
    expect(() => claudeAdapter.replyPlan('Green', q)).toThrow(/answer in the terminal/);
  });
  it('a reply with nothing pending is typed literally then Enter, multi-line joined by spaces', () => {
    expect(claudeAdapter.replyPlan('fix all three\nthen run tests')).toEqual([{ text: 'fix all three then run tests' }, { waitMs: REPLY_ENTER_DELAY_MS }, { keys: ['Enter'] }, { until: expect.any(Function) }]);
  });
  it('a slash command alone is typed with a space after it, which closes the command menu; with arguments, as is', () => {
    expect(claudeAdapter.replyPlan('/context')[0]).toEqual({ text: '/context ' });
    expect(claudeAdapter.replyPlan('/compact keep the plan')[0]).toEqual({ text: '/compact keep the plan' });
    expect(claudeAdapter.replyPlan('/tmp is full')[0]).toEqual({ text: '/tmp is full' });
  });
  it('a reply is sent only once the input box no longer holds it: typed raw, or pasted (#76)', () => {
    // Claude Code 2.1.306 in tmux: text and Enter in one burst read as a paste, the Enter a newline in the draft.
    const msg = '<ledge-message from="Nova" tool="claude">(reply with ledge send Nova) the build is green</ledge-message>';
    const plan = claudeAdapter.replyPlan(msg);
    const sent = (plan[3] as { until: (p: string) => boolean }).until;
    const draft = (d: string) => tail(fx('claude2-idle').replace(/^❯ $/m, `❯ ${d}`), 30);
    expect(sent(tail(fx('claude2-idle'), 30))).toBe(true);
    expect(sent(draft('<ledge-message from="Nova" tool="claude">(reply with ledge send Nova) the\n  build is green</ledge-message>'))).toBe(false);
    expect(sent(draft('[Pasted text #2 +1 lines]'))).toBe(false);
    expect(sent(tail(fx('claude2-idle').replace(/^❯ $/m, '❯ Try "fix lint errors"'), 30))).toBe(true);
    expect((claudeAdapter.replyPlan('fix')[3] as { until: (p: string) => boolean }).until(draft('Try "fix lint errors"'))).toBe(true);
    // The message in the conversation above the box is the sent one, not a draft.
    expect(sent(tail(fx('claude2-idle').replace('● Created a.txt', `❯ ${msg}\n\n● Created a.txt`), 30))).toBe(true);
  });
  it('never emits a text step containing a newline or carriage return', () => {
    for (const input of ['a\nb', 'a\r\nb', 'a\rb', '\n\na\n\n\nb\n', '\n2\n']) {
      const texts = claudeAdapter.replyPlan(input, q, fx('claude2-question')).filter((s): s is { text: string } => 'text' in s);
      for (const s of texts) expect(s.text).not.toMatch(/[\r\n]/);
    }
    expect(claudeAdapter.replyPlan('a\nb')).toEqual([{ text: 'a b' }, { waitMs: REPLY_ENTER_DELAY_MS }, { keys: ['Enter'] }, { until: expect.any(Function) }]);
  });
  it('interrupt is Escape', () => {
    expect(claudeAdapter.interruptKeys()).toEqual(['Escape']);
  });
  it('adapterFor returns the claude adapter', () => {
    expect(adapterFor('claude')).toBe(claudeAdapter);
  });
});

describe('claude adapter: start-up and plan dialogs (Claude Code 2.1 captures)', () => {
  it('detects the workspace trust dialog, whose options are not numbered', () => {
    expect(claudeAdapter.detectPrompt(fx('claude2-trust'))).toEqual({
      kind: 'permission', text: 'Trust this folder? /home/dev/demo', options: ['No, exit', 'Yes, I trust this folder']
    });
    expect(claudeAdapter.promptStillVisible(tail(fx('claude2-trust')))).toBe(true);
  });
  it('accepts the trust dialog by moving to the trust option, denies it with Esc', () => {
    const p = { kind: 'permission' as const, text: 'Trust this folder? /home/dev/demo', source: 'pane' as const };
    expect(claudeAdapter.keysFor('accept', p, fx('claude2-trust'))).toEqual([{ keys: ['Down', 'Enter'] }]);
    expect(claudeAdapter.keysFor('deny', p, fx('claude2-trust'))).toEqual([{ keys: ['Escape'] }]);
  });
  it('detects the plan approval dialog as a plan, footer included', () => {
    expect(claudeAdapter.detectPrompt(fx('claude2-plan'))).toEqual({
      kind: 'plan', text: 'Claude has written up a plan and is ready to execute. Would you like to proceed?',
      options: ['Yes, and use auto mode', 'Yes, manually approve edits', 'Tell Claude what to change']
    });
    expect(claudeAdapter.promptStillVisible(tail(fx('claude2-plan')))).toBe(true);
  });
  it('accepts a plan without changing the permission mode: the "manually approve" option', () => {
    const p = { kind: 'plan' as const, text: '# Plan', source: 'hook' as const };
    expect(claudeAdapter.keysFor('accept', p, fx('claude2-plan'))).toEqual([{ text: '2' }]);
    expect(claudeAdapter.keysFor('deny', p, fx('claude2-plan'))).toEqual([{ keys: ['Escape'] }]);
  });
});

describe('claude adapter: several questions in one AskUserQuestion (Claude Code 2.1.296 captures)', () => {
  const color = { kind: 'question' as const, text: 'Color?', options: ['Red', 'Blue'], source: 'hook' as const };
  const size = { kind: 'question' as const, text: 'Size?', source: 'pane' as const };
  it('detects each tab as a question, the answered mark dropped from the option', () => {
    expect(claudeAdapter.detectPrompt(fx('claude2-question-multi-first'))).toEqual({
      kind: 'question', text: 'Color?', options: ['Red', 'Blue', 'Type something.', 'Chat about this']
    });
    expect(claudeAdapter.detectPrompt(fx('claude2-question-multi-second'))?.text).toBe('Size?');
  });
  it('detects the review screen, which has no footer, as a question', () => {
    expect(claudeAdapter.detectPrompt(fx('claude2-question-multi-review'))).toEqual({
      kind: 'question', text: 'Ready to submit your answers?', options: ['Submit answers', 'Cancel']
    });
    expect(claudeAdapter.promptStillVisible(tail(fx('claude2-question-multi-review')))).toBe(true);
    expect(claudeAdapter.atRest!(fx('claude2-question-multi-review'))).toBe(false);
  });
  it('does not take chat quoting the review screen for one', () => {
    const pane = fx('claude2-question-multi-review') + '\n' + fx('claude2-idle');
    expect(claudeAdapter.detectPrompt(pane)).toBeNull();
    expect(claudeAdapter.promptStillVisible(tail(pane))).toBe(false);
  });
  it('a question is answered once the next tab or the review replaces it', () => {
    expect(claudeAdapter.promptGone!(fx('claude2-question-multi-first'), color)).toBe(false);
    expect(claudeAdapter.promptGone!(fx('claude2-question-multi-second'), color)).toBe(true);
    expect(claudeAdapter.promptGone!(fx('claude2-question-multi-review'), size)).toBe(true);
    expect(claudeAdapter.promptGone!(fx('claude2-idle'), color)).toBe(true);
  });
  it('a hook question whose text the pane wraps or cuts is still the same question', () => {
    const long = { ...color, text: 'Color?\nPick the one you like best for the background.' };
    expect(claudeAdapter.promptGone!(fx('claude2-question-multi-first'), long)).toBe(false);
  });
  it('an approval is gone only when no dialog is left, whatever the hook named it', () => {
    const perm = { kind: 'permission' as const, text: 'Bash: mkdir zz-ledge-probe (create the folder)', source: 'hook' as const };
    expect(claudeAdapter.promptGone!(fx('claude2-permission-bash'), perm)).toBe(false);
    expect(claudeAdapter.promptGone!(fx('claude2-idle'), perm)).toBe(true);
  });
});

describe('claude adapter: fullscreen, a dialog over a short conversation (Claude Code 2.1.303 capture, #31)', () => {
  // The input box's titled top rule stays at the bottom of the pane, blank rows between it and the dialog.
  const gap = fx('claude2-question-fullscreen-gap');
  const perm = { kind: 'permission' as const, text: 'mkdir zz-ledge-probe', source: 'hook' as const };
  const permGap = `${fx('claude2-permission-bash').replace(/\s+$/, '')}${'\n'.repeat(16)}${'─'.repeat(40)} Otto ─`;
  it('the dialog is at the bottom of the pane for the server\'s check', () => {
    expect(tail(gap).trim()).toMatch(/^─+ Otto ─$/);
    expect(claudeAdapter.promptStillVisible(bottomLines(gap))).toBe(true);
    expect(claudeAdapter.promptStillVisible(bottomLines(permGap))).toBe(true);
  });
  it('detects the question on screen', () => {
    expect(claudeAdapter.detectPrompt(gap)).toMatchObject({ kind: 'question', text: 'Quel est l objectif ?' });
  });
  it('an approval still on screen is not gone', () => {
    expect(claudeAdapter.promptGone!(permGap, perm)).toBe(false);
  });
  it('chat quoting a dialog above the idle input box is still no dialog', () => {
    expect(claudeAdapter.promptStillVisible(bottomLines(`${gap}\n${fx('claude2-fullscreen-idle')}`))).toBe(false);
  });
});

describe('claude adapter: fullscreen, two questions in one AskUserQuestion (Claude Code 2.1.304 captures)', () => {
  const story = { kind: 'question' as const, text: "Quelle est la clé de la story Jira (ex. ST7-162), ou s'agit-il d'un travail hors story ?", options: ['Hors story', 'Préciser la story'], source: 'hook' as const };
  it('reads a question drawn behind a gutter as its own text', () => {
    expect(claudeAdapter.detectPrompt(fx('claude2-question-gutter'))).toMatchObject({ kind: 'question', text: story.text });
    expect(dialogMismatch(claudeAdapter.detectPrompt(fx('claude2-question-gutter')), story, 113)).toBeNull();
    expect(claudeAdapter.promptGone!(fx('claude2-question-gutter'), story)).toBe(false);
    expect(claudeAdapter.promptGone!(fx('claude2-question-fullscreen-second'), story)).toBe(true);
  });
  it('detects the review screen over the titled input rule', () => {
    const review = fx('claude2-question-multi-review-fullscreen');
    expect(claudeAdapter.detectPrompt(review)).toEqual({ kind: 'question', text: 'Ready to submit your answers?', options: ['Submit answers', 'Cancel'] });
    expect(claudeAdapter.promptStillVisible(bottomLines(review))).toBe(true);
    expect(claudeAdapter.atRest!(review)).toBe(false);
    expect(claudeAdapter.replyPlan('1', { kind: 'question', text: 'Ready to submit your answers?', source: 'pane' }, review)).toEqual([{ text: '1' }]);
  });
  it('still takes no chat quoting the review screen above the idle input box for one', () => {
    const pane = `${fx('claude2-question-multi-review-fullscreen')}\n${fx('claude2-fullscreen-idle')}`;
    expect(claudeAdapter.detectPrompt(pane)).toBeNull();
  });
});

describe('claude adapter: at rest', () => {
  it('is at rest on the input box with no turn running', () => {
    expect(claudeAdapter.atRest!(fx('claude2-idle'))).toBe(true);
    expect(claudeAdapter.atRest!(fx('claude2-fullscreen-idle'))).toBe(true);
    expect(claudeAdapter.atRest!(fx('claude2-rest-after-deny'))).toBe(true);
  });
  it('is not at rest while a turn runs or a dialog replaces the input box', () => {
    expect(claudeAdapter.atRest!(fx('claude2-working-status'))).toBe(false);
    expect(claudeAdapter.atRest!(fx('claude-working'))).toBe(false);
    for (const f of ['claude2-plan', 'claude2-trust', 'claude2-permission-bash', 'claude2-question']) expect(claudeAdapter.atRest!(fx(f)), f).toBe(false);
  });
  // Claude Code 2.1.316 dropped "esc to interrupt" from the footer: the spinner above the input box is the only sign.
  it('is not at rest while 2.1.316 shows its spinner above the input box', () => {
    expect(claudeAdapter.atRest!(fx('claude2-316-working'))).toBe(false);
  });
  it('is not at rest on the spinner of a turn just started, before its counter and under a tip', () => {
    const pane = fx('claude2-316-working').replace(/^✶ Newspapering… \(.*\)$/m, '✽ Waddling…\n  ⎿  Tip: You can control how big a workflow is\n     just by prompting.');
    expect(pane).toContain('✽ Waddling…\n');
    expect(claudeAdapter.atRest!(pane)).toBe(false);
  });
  it('is at rest under the 2.1.316 line that ends a turn', () => {
    expect(claudeAdapter.atRest!(fx('claude2-316-idle'))).toBe(true);
  });
  it('is at rest when the reply above the end-of-turn line quotes a spinner', () => {
    const pane = fx('claude2-316-idle').replace('  Tu valides', '✶ Newspapering… (20s · ↓ 1.2k tokens)\n  « ✽ Waddling… (7s) »\n  Tu valides');
    expect(pane).toContain('✶ Newspapering… (20s');
    expect(claudeAdapter.atRest!(pane)).toBe(true);
  });
});

describe('claude adapter: titled input box', () => {
  it('drops the input box from the preview when its top rule carries the conversation title', () => {
    const lines = claudeAdapter.previewLines!(fx('claude2-rest-after-deny'));
    expect(lines.some(l => l.includes('add-readme-file') || l.trim() === '❯')).toBe(false);
    expect(lines.some(l => l.includes('Cooked for 7s'))).toBe(true);
  });
});

describe('claude adapter: pane title', () => {
  const box = (top: string) => `● Done.\n\n${top}\n❯ \n${'─'.repeat(40)}\n  ⏸ manual mode on · ? for shortcuts`;
  it('reads the conversation title from the input box top rule', () => {
    expect(claudeAdapter.paneTitle!(box(`${'─'.repeat(28)} add-readme-file ─`))).toBe('add-readme-file');
    expect(claudeAdapter.paneTitle!(box(`${'─'.repeat(20)} Fix the flaky test ────`))).toBe('Fix the flaky test');
  });
  it('is null on an untitled box, a dialog or plain output', () => {
    expect(claudeAdapter.paneTitle!(box('─'.repeat(40)))).toBeNull();
    expect(claudeAdapter.paneTitle!(fx('claude2-permission-bash'))).toBeNull();
    expect(claudeAdapter.paneTitle!('just text\nmore text')).toBeNull();
  });
});

describe('claude adapter: always and a note (lot 6a)', () => {
  const perm = { kind: 'permission' as const, text: 'mkdir zz-ledge-probe', tool: 'Bash', source: 'hook' as const };
  const diff = { kind: 'diff' as const, text: 'Write a.txt', tool: 'Write', source: 'hook' as const };
  const plan = { kind: 'plan' as const, text: '# Plan', source: 'hook' as const };
  type Until = { until: (p: string) => boolean };
  it('always picks the option that stops asking, never auto mode, read from the dialog', () => {
    expect(claudeAdapter.keysFor('always', perm, fx('claude2-permission-bash'))).toEqual([{ text: '2' }]);   // Yes, and always allow access to
    expect(claudeAdapter.keysFor('always', diff, fx('claude2-permission-write'))).toEqual([{ text: '2' }]);  // accept edits … for this session
    expect(claudeAdapter.keysFor('always', plan, fx('claude2-plan'))).toEqual([{ text: '1' }]);             // Yes, and use auto mode
    expect(() => claudeAdapter.keysFor('always', perm, fx('claude2-question'))).toThrow('the request changed, look again'); // a question dialog is not the permission
  });
  it('always on a permission whose only lasting option is auto mode is refused, not auto mode', () => {
    const pane = fx('claude2-permission-bash').replace('2. Yes, and always allow access to', '2. Yes, once more');
    expect(() => claudeAdapter.keysFor('always', perm, pane)).toThrow('no "always" option in this dialog, answer in the terminal');
    expect(() => claudeAdapter.keysFor('always', perm)).toThrow('no "always" option in this dialog, answer in the terminal');
  });
  it('Claude Code 2.1.318: always is its project option when it has one, never auto mode; the three answers otherwise (real captures)', () => {
    const read = { ...perm, text: 'printf …' };
    // 2. Yes, allow reading from /tmp from this project · 3. Yes, and switch to auto mode
    expect(claudeAdapter.keysFor('always', read, fx('claude2-318-permission-bash-wrapped'))).toEqual([{ text: '2' }]);
    // Yes · Yes, and switch to auto mode · No: nothing that stops asking but auto mode.
    expect(() => claudeAdapter.keysFor('always', read, fx('claude2-318-permission-bash'))).toThrow('no "always" option in this dialog, answer in the terminal');
    for (const pane of [fx('claude2-318-permission-bash'), fx('claude2-318-permission-bash-wrapped')]) {
      expect(claudeAdapter.keysFor('accept', read, pane)).toEqual([{ text: '1' }]);
      expect(claudeAdapter.keysFor('deny', read, pane)).toEqual([{ keys: ['Escape'] }]);
    }
  });
  it('always on a plan never clears the context (Claude Code 2.0.x lists that variant first; edited capture)', () => {
    const v20 = fx('claude2-plan')
      .replace('❯ 1. Yes, and use auto mode', '❯ 1. Yes, clear context and auto-accept edits (shift+tab)')
      .replace('  2. Yes, manually approve edits', '  2. Yes, auto-accept edits')
      .replace('  3. Tell Claude what to change', '  3. Yes, manually approve edits\n     4. Tell Claude what to change');
    expect(claudeAdapter.keysFor('always', plan, v20)).toEqual([{ text: '2' }]);
    const onlyClear = fx('claude2-plan').replace('❯ 1. Yes, and use auto mode', '❯ 1. Yes, clear context and auto-accept edits (shift+tab)');
    expect(() => claudeAdapter.keysFor('always', plan, onlyClear)).toThrow('no "always" option in this dialog, answer in the terminal');
  });
  it('deny with a note: Escape, then the note once the input is back; a plan takes it in its own row; Ctrl+U clears either first', () => {
    // After Esc the refusal is done: a wait that fails there says so (`denied`); the plan's row only selects, nothing refused yet.
    // Ctrl+U (a key, not text) empties the input's draft or the row's text so the note is all that is sent (Claude Code 2.1.302:
    // Ctrl+Y pastes a cleared draft back).
    expect(claudeAdapter.keysFor('deny', perm, fx('claude2-permission-bash'), 'Use\npnpm')).toEqual([{ keys: ['Escape'] }, { until: expect.any(Function), denied: true }, { keys: ['C-u'] }, { text: 'Use pnpm' }, { waitMs: REPLY_ENTER_DELAY_MS }, { keys: ['Enter'] }, { until: expect.any(Function), denied: true }]);
    expect(claudeAdapter.keysFor('deny', plan, fx('claude2-plan'), 'Garde la v1')).toEqual([{ text: '3' }, { until: expect.any(Function) }, { keys: ['C-u'] }, { text: 'Garde la v1' }, { waitMs: REPLY_ENTER_DELAY_MS }, { keys: ['Enter'] }]);
  });
  it('the note waits for the screen it is meant for: the input at rest, or the plan row selected', () => {
    const rest = (claudeAdapter.keysFor('deny', perm, fx('claude2-permission-bash'), 'Use pnpm')[1] as Until).until;
    expect(rest(tail(fx('claude2-rest-after-deny'), 30))).toBe(true);
    expect(rest(tail(fx('claude2-permission-bash'), 30))).toBe(false);
    const row = (claudeAdapter.keysFor('deny', plan, fx('claude2-plan'), 'Garde la v1')[1] as Until).until;
    const focused = fx('claude2-plan').replace('❯ 1. Yes, and use auto mode', '  1. Yes, and use auto mode').replace('  3. Tell Claude what to change', '❯ 3. Tell Claude what to change');
    expect(row(tail(focused, 30))).toBe(true);
    expect(row(tail(fx('claude2-plan'), 30))).toBe(false);
  });
  it('a plan dialog without its own row takes the note like a permission; the trust dialog takes none', () => {
    const noRow = fx('claude2-plan').replace('3. Tell Claude what to change', '3. Keep planning');
    expect(claudeAdapter.keysFor('deny', plan, noRow, 'Garde la v1')).toEqual([{ keys: ['Escape'] }, { until: expect.any(Function), denied: true }, { keys: ['C-u'] }, { text: 'Garde la v1' }, { waitMs: REPLY_ENTER_DELAY_MS }, { keys: ['Enter'] }, { until: expect.any(Function), denied: true }]);
    expect(() => claudeAdapter.keysFor('deny', perm, fx('claude2-trust'), 'non')).toThrow(/answer in the terminal/);
  });
});

describe('claude adapter: the dialog on screen must be the request (lot 6a review)', () => {
  const perm = { kind: 'permission' as const, text: 'npm test', tool: 'Bash', source: 'hook' as const };
  const diff = { kind: 'diff' as const, text: 'Write a.txt', tool: 'Write', source: 'hook' as const };
  const plan = { kind: 'plan' as const, text: '# Plan', source: 'hook' as const };
  const q = { kind: 'question' as const, text: 'Which?', source: 'hook' as const };
  it('a plan dialog up while a permission is pending: nothing is typed (« always » would be « use auto mode »)', () => {
    for (const d of ['accept', 'always', 'deny'] as const) {
      expect(() => claudeAdapter.keysFor(d, perm, fx('claude2-plan'))).toThrow('the request changed, look again');
      expect(() => claudeAdapter.keysFor(d, diff, fx('claude2-plan'))).toThrow('the request changed, look again');
    }
    expect(() => claudeAdapter.keysFor('deny', perm, fx('claude2-plan'), 'Use pnpm')).toThrow('the request changed, look again');
  });
  it('a permission, a question or the trust dialog up while a plan is pending, and the other way round: nothing is typed', () => {
    expect(() => claudeAdapter.keysFor('accept', plan, fx('claude2-permission-bash'))).toThrow('the request changed, look again');
    expect(() => claudeAdapter.keysFor('accept', plan, fx('claude2-trust'))).toThrow('the request changed, look again');
    expect(() => claudeAdapter.keysFor('accept', plan, fx('claude2-question'))).toThrow('the request changed, look again');
    expect(() => claudeAdapter.keysFor('accept', perm, fx('claude2-question'))).toThrow('the request changed, look again');
    expect(() => claudeAdapter.keysFor('accept', q, fx('claude2-permission-bash'))).toThrow('the request changed, look again');
  });
  it('the matching dialog still takes its keys; a diff is a permission dialog; no readable dialog keeps the fallbacks', () => {
    expect(claudeAdapter.keysFor('accept', diff, fx('claude2-permission-write'))).toEqual([{ text: '1' }]);
    expect(claudeAdapter.keysFor('accept', perm, fx('claude2-trust'))).toEqual([{ keys: ['Down', 'Enter'] }]);
    expect(claudeAdapter.keysFor('accept', q, fx('claude2-question'))).toEqual([{ text: '1' }]);
    expect(claudeAdapter.keysFor('accept', perm)).toEqual([{ text: '1' }]);
  });
});

describe('claude adapter: a question with a preview (Claude Code 2.1.310 captures)', () => {
  const preview = fx('claude2-question-preview');
  const verrou = { kind: 'question' as const, text: 'Quel verrou utiliser ?', options: ['Mutex', 'RWLock', 'Aucun'], source: 'hook' as const };
  type Until = { until: (p: string) => boolean };
  it('reads the options left of the preview box, « Chat about this » and the notes left out', () => {
    expect(claudeAdapter.detectPrompt(preview)).toEqual({ kind: 'question', text: 'Quel verrou utiliser ?', options: ['Mutex', 'RWLock', 'Aucun'] });
    expect(claudeAdapter.detectPrompt(fx('claude2-question-preview-notes'))).toEqual({ kind: 'question', text: 'Quel verrou utiliser ?', options: ['Mutex', 'RWLock', 'Aucun'] });
    expect(claudeAdapter.promptStillVisible(tail(preview))).toBe(true);
    expect(claudeAdapter.atRest!(preview)).toBe(false);
    expect(claudeAdapter.promptGone!(preview, verrou)).toBe(false);
    expect(claudeAdapter.promptGone!(fx('claude2-question-preview-chat-left'), verrou)).toBe(true);
  });
  it('a digit only moves the cursor: Enter once the cursor is on that option', () => {
    const plan = claudeAdapter.replyPlan('2', verrou, preview);
    expect(plan).toEqual([{ text: '2' }, { until: expect.any(Function) }, { keys: ['Enter'] }]);
    expect((plan[1] as Until).until(tail(fx('claude2-question-preview-second'), 30))).toBe(true);
    expect((plan[1] as Until).until(tail(preview, 30))).toBe(false);
    expect(claudeAdapter.keysFor('accept', verrou, preview)).toEqual([{ text: '1' }, { until: expect.any(Function) }, { keys: ['Enter'] }]);
    expect((claudeAdapter.keysFor('accept', verrou, preview)[1] as Until).until(tail(preview, 30))).toBe(true);
  });
  it('a digit past its options is refused, nothing typed', () => {
    expect(() => claudeAdapter.replyPlan('4', verrou, preview)).toThrow(/no option 4 in this dialog, answer in the terminal/);
  });
  it('free text goes through « Chat about this »: the question declined, the text queued as the next prompt', () => {
    const plan = claudeAdapter.replyPlan('avec timeout\nsi possible', verrou, preview);
    expect(plan).toEqual([
      { text: '3' }, { until: expect.any(Function) }, { keys: ['Down'] }, { until: expect.any(Function) }, { keys: ['Enter'] },
      { until: expect.any(Function) }, { keys: ['C-u'] }, { text: 'avec timeout si possible' }, { waitMs: REPLY_ENTER_DELAY_MS }, { keys: ['Enter'] },
      { until: expect.any(Function) }
    ]);
    const [, onLast, , onChat, , back] = plan as Until[];
    expect(onLast!.until(tail(preview, 30))).toBe(false);
    // On « Chat about this » the last option keeps its ❯: only the row itself tells the cursor is there.
    expect(onChat!.until(tail(fx('claude2-question-preview-chat-focused'), 30))).toBe(true);
    expect(onChat!.until(tail(preview, 30))).toBe(false);
    expect(back!.until(tail(fx('claude2-question-preview-chat-left'), 30))).toBe(true);
    expect(back!.until(tail(fx('claude2-question-preview-chat-focused'), 30))).toBe(false);
  });
  it('without a preview (same version) the digit still selects at once and free text takes the « Type something. » row', () => {
    const plain = fx('claude2-question-310');
    expect(claudeAdapter.detectPrompt(plain)).toMatchObject({ kind: 'question', options: ['Mutex', 'RWLock', 'Aucun', 'Type something.', 'Chat about this'] });
    expect(claudeAdapter.replyPlan('2', verrou, plain)).toEqual([{ text: '2' }]);
    expect(claudeAdapter.keysFor('accept', verrou, plain)).toEqual([{ text: '1' }]);
    expect(claudeAdapter.replyPlan('Vert', verrou, plain)[0]).toEqual({ text: '4' });
  });
});

describe('claude adapter: lowercase footers and checkbox questions (Claude Code 2.1.353 captures)', () => {
  it('an MCP server\'s form, its link and its wait for the page are no dialog of the pane\'s: the Elicitation hook tells them', () => {
    for (const n of ['mcp-form', 'mcp-url', 'mcp-url-wait']) {
      const pane = readFileSync(new URL(`./fixtures/panes/claude2-353-${n}.txt`, import.meta.url), 'utf8');
      expect(claudeAdapter.detectPrompt(pane), n).toBeNull();
    }
  });
  const v = (n: string) => fx(`claude2-353-${n}`);
  const visible = (pane: string) => claudeAdapter.promptStillVisible(bottomLines(pane));
  it('detects a Bash permission whose footer starts with « tab to amend » and ends with « esc to cancel »', () => {
    expect(claudeAdapter.detectPrompt(v('permission-bash'))).toMatchObject({
      kind: 'permission', text: 'touch zz-probe && ls', command: { lines: ['touch zz-probe && ls'] },
      options: ['Yes', 'Yes, and always allow access to /home/dev/probe from this project', 'Yes, and switch to auto mode · auto mode handles these prompts for you', 'No']
    });
    expect(visible(v('permission-bash'))).toBe(true);
    const perm = { kind: 'permission' as const, text: 'touch zz-probe && ls', source: 'hook' as const };
    expect(claudeAdapter.keysFor('accept', perm, v('permission-bash'))).toEqual([{ text: '1' }]);
    expect(claudeAdapter.keysFor('always', perm, v('permission-bash'))).toEqual([{ text: '2' }]);
  });
  it('detects a file-creation permission', () => {
    expect(claudeAdapter.detectPrompt(v('permission-write'))).toEqual({
      kind: 'permission', text: 'Create file notes.txt',
      options: ['Yes', 'Yes, and switch to accept edits (auto-approve file edits and common file commands) for this session (shift+tab)', 'No']
    });
    expect(visible(v('permission-write'))).toBe(true);
  });
  it('detects a question under its « Ask · header » title, the free-text row now « Type something else »', () => {
    expect(claudeAdapter.detectPrompt(v('question'))).toEqual({
      kind: 'question', text: 'Quelle couleur ?', options: ['Rouge', 'Vert', 'Bleu', 'Type something else'],
      optionDetails: ["Couleur chaude, associée à l'énergie et à l'urgence.", 'Couleur associée à la nature et à la validation.', 'Couleur froide, associée au calme et à la confiance.', '']
    });
    expect(visible(v('question'))).toBe(true);
    expect(claudeAdapter.atRest!(v('question'))).toBe(false);
  });
  it('a digit answers the question; free text goes through « Type something else »', () => {
    const q = { kind: 'question' as const, text: 'Quelle couleur ?', options: ['Rouge', 'Vert', 'Bleu'], source: 'hook' as const };
    expect(claudeAdapter.replyPlan('2', q, v('question'))).toEqual([{ text: '2' }]);
    const plan = claudeAdapter.replyPlan('Vert pomme', q, v('question'));
    expect(plan[0]).toEqual({ text: '4' });
    const wait = plan[1] as { until: (p: string) => boolean };
    expect(wait.until(tail(v('question-other-focused'), 30))).toBe(true);
    expect(wait.until(tail(v('question'), 30))).toBe(false);
    expect(visible(v('question-other-focused'))).toBe(true);
  });
  it('reads a multiple-choice question: the checkboxes left out of the labels, the unnumbered « Submit » row no description', () => {
    const shown = { kind: 'question', text: 'Quelles langues ?', options: ['Français', 'Anglais', 'Néerlandais', 'Type something else'],
      optionDetails: ['Langue française.', 'Langue anglaise.', 'Langue néerlandaise.', ''] };
    expect(claudeAdapter.detectPrompt(v('multiselect'))).toEqual(shown);
    expect(claudeAdapter.detectPrompt(v('multiselect-toggled'))).toEqual(shown);
    for (const n of ['multiselect', 'multiselect-toggled', 'multiselect-submit-focused']) expect(visible(v(n))).toBe(true);
    // With the cursor on « Submit » the footer says « enter to confirm »: the « Ask » title still makes it a question.
    expect(claudeAdapter.detectPrompt(v('multiselect-submit-focused'))).toMatchObject({ kind: 'question', text: 'Quelles langues ?' });
  });
  it('several questions: each tab is a question, the review its own, and one is answered once the next replaces it', () => {
    expect(claudeAdapter.detectPrompt(v('questions-first'))).toMatchObject({ kind: 'question', text: 'Quelle taille ?', options: ['S', 'M', 'L', 'Type something else'] });
    expect(claudeAdapter.detectPrompt(v('questions-second'))).toMatchObject({ kind: 'question', text: 'Quels extras ?', options: ['Sucre', 'Lait', 'Type something else'] });
    expect(claudeAdapter.detectPrompt(v('questions-review'))).toEqual({ kind: 'question', text: 'Ready to submit your answers?', options: ['Submit answers', 'Cancel'] });
    for (const n of ['questions-first', 'questions-second', 'questions-review']) expect(visible(v(n))).toBe(true);
    const size = { kind: 'question' as const, text: 'Quelle taille ?', options: ['S', 'M', 'L'], source: 'hook' as const };
    expect(claudeAdapter.promptGone!(v('questions-first'), size)).toBe(false);
    expect(claudeAdapter.promptGone!(v('questions-second'), size)).toBe(true);
  });
  it('detects the plan dialog and accepts it without auto mode', () => {
    expect(claudeAdapter.detectPrompt(v('plan'))).toEqual({
      kind: 'plan', text: 'Would you like to proceed?', options: ['Yes, and use auto mode', 'Yes, manually approve edits', 'Tell Claude what to change']
    });
    expect(claudeAdapter.keysFor('accept', { kind: 'plan', text: '# Plan', source: 'hook' }, v('plan'))).toEqual([{ text: '2' }]);
  });
  it('detects the trust dialog titled « Trust this folder? » with its lowercase footer', () => {
    expect(claudeAdapter.detectPrompt(v('trust'))).toEqual({
      kind: 'permission', text: 'Trust this folder? /home/dev/probe', options: ['No, exit', 'Yes, I trust this folder']
    });
    expect(visible(v('trust'))).toBe(true);
    const p = { kind: 'permission' as const, text: 'Trust this folder? /home/dev/probe', source: 'pane' as const };
    expect(claudeAdapter.keysFor('accept', p, v('trust'))).toEqual([{ keys: ['Down', 'Enter'] }]);
  });
  it('still takes chat quoting a 2.1.353 dialog above the idle input box for none', () => {
    const pane = `${v('question')}\n${fx('claude2-idle')}`;
    expect(claudeAdapter.detectPrompt(pane)).toBeNull();
    expect(visible(pane)).toBe(false);
  });
});

describe('claude adapter: a form of questions answered from Ledge (Claude Code 2.1.353 captures)', () => {
  const v = (n: string) => fx(`claude2-353-${n}`);
  const until = (step: unknown) => (step as { until: (p: string) => boolean }).until;
  const langues = { id: '1', question: 'Quelles langues ?', multi: true, options: [{ label: 'Français' }, { label: 'Anglais' }, { label: 'Néerlandais' }] };
  const lone = { kind: 'question' as const, text: 'Quelles langues ?', source: 'hook' as const, requestId: 'toolu_1', questions: [langues] };
  const taille = { id: '1', question: 'Quelle taille ?', options: [{ label: 'S' }, { label: 'M' }, { label: 'L' }] };
  const extras = { id: '2', question: 'Quels extras ?', multi: true, options: [{ label: 'Sucre' }, { label: 'Lait' }] };
  const two = { kind: 'question' as const, text: 'Quelle taille ?', source: 'hook' as const, requestId: 'toolu_2', questions: [taille, extras] };
  const plan = (p: typeof lone | typeof two, answers: Array<{ id: string; selected: string[]; text?: string }>, pane: string) => claudeAdapter.answerPlan!(p, answers, false, pane);

  it('ticks each chosen option, then goes down to « Submit » and sends it', () => {
    const keys = plan(lone, [{ id: '1', selected: ['Français', 'Néerlandais'] }], v('multiselect'));
    expect(keys).toEqual([{ text: '1' }, { text: '3' }, { keys: ['Down', 'Down', 'Down', 'Down'] }, { until: expect.any(Function) }, { keys: ['Enter'] }]);
    expect(until(keys[3])(v('multiselect-submit-focused'))).toBe(true);
    expect(until(keys[3])(v('multiselect-toggled'))).toBe(false);
  });
  it('ticks or unticks only what differs from the boxes already ticked in the terminal', () => {
    expect(plan(lone, [{ id: '1', selected: ['Français', 'Anglais'] }], v('multiselect-toggled')).slice(0, 2)).toEqual([{ text: '2' }, { text: '3' }]);
  });
  it('a free answer to a question taking several: its row ticked, the cursor down to it, the text, then « Submit »', () => {
    const keys = plan(lone, [{ id: '1', selected: ['Anglais'], text: 'Allemand\nsurtout' }], v('multiselect'));
    expect(keys).toEqual([{ text: '2' }, { text: '4' }, { keys: ['Down', 'Down', 'Down'] }, { until: expect.any(Function) }, { keys: ['C-u'] }, { text: 'Allemand surtout' },
      { waitMs: REPLY_ENTER_DELAY_MS }, { keys: ['Down'] }, { until: expect.any(Function) }, { keys: ['Enter'] }]);
  });
  it('several questions: each in turn once the dialog shows it, then the review is sent', () => {
    const keys = plan(two, [{ id: '1', selected: ['M'] }, { id: '2', selected: ['Sucre'] }], v('questions-first'));
    expect(keys).toEqual([{ text: '2' }, { until: expect.any(Function) }, { text: '1' }, { keys: ['Down', 'Down', 'Down'] }, { until: expect.any(Function) },
      { keys: ['Enter'] }, { until: expect.any(Function) }, { text: '1' }]);
    expect(until(keys[1])(v('questions-second'))).toBe(true);
    expect(until(keys[1])(v('questions-first'))).toBe(false);
    expect(until(keys[6])(v('questions-review'))).toBe(true);
    expect(until(keys[6])(v('questions-second'))).toBe(false);
  });
  it('a free answer to a question taking one: its row, the text, Enter', () => {
    const keys = plan(two, [{ id: '1', selected: [], text: 'XL' }, { id: '2', selected: ['Lait'] }], v('questions-first'));
    expect(keys.slice(0, 6)).toEqual([{ text: '4' }, { until: expect.any(Function) }, { keys: ['C-u'] }, { text: 'XL' }, { waitMs: REPLY_ENTER_DELAY_MS }, { keys: ['Enter'] }]);
    expect(until(keys[1])(v('question-other-focused').replace('Quelle couleur ?', 'Quelle taille ?'))).toBe(true);
  });
  it('types nothing when the dialog is not the form\'s first question, an answer is missing or not offered; cancel is Escape', () => {
    expect(() => plan(two, [{ id: '1', selected: ['M'] }, { id: '2', selected: ['Sucre'] }], v('questions-second'))).toThrow(/answer in the terminal/);
    expect(() => plan(two, [{ id: '1', selected: ['M'] }], v('questions-first'))).toThrow(/every question/);
    expect(() => plan(two, [{ id: '1', selected: ['XXL'] }, { id: '2', selected: ['Sucre'] }], v('questions-first'))).toThrow(/not offered/);
    expect(claudeAdapter.answerPlan!(two, [], true, v('questions-first'))).toEqual([{ keys: ['Escape'] }]);
  });
});

describe('claude adapter: a long question drawn whole behind its gutter (Claude Code 2.1.353 captures)', () => {
  const long = "Avant de continuer la migration du module de facturation vers le nouveau schéma, faut-il conserver les anciennes colonnes de compatibilité pendant une version de transition, ou les supprimer immédiatement pour simplifier le code et les requêtes de reporting qui en dépendent encore ?";
  const options = [{ label: 'Garder une version' }, { label: 'Supprimer maintenant' }, { label: 'Vue de compat' }, { label: "Demander à l'équipe data" }];

  it('reads every line of the question, not its last three, so the request it answers is the one on screen', () => {
    const pane = fx('claude2-353-question-long');
    expect(claudeAdapter.detectPrompt(pane)?.text).toBe(long);
    expect(dialogMismatch(claudeAdapter.detectPrompt(pane), { kind: 'question', text: long, source: 'hook' }, 100)).toBeNull();
    expect(claudeAdapter.replyPlan('3', { kind: 'question', text: long, source: 'hook' }, pane)).toEqual([{ text: '3' }]);
  });
  it('a form whose first question is long takes its keys', () => {
    const pane = fx('claude2-353-questions-long-first');
    const form = { kind: 'question' as const, text: long, source: 'hook' as const, requestId: 'toolu_3',
      questions: [{ id: '1', question: long, options }, { id: '2', question: 'Quelle taille ?', options: [{ label: 'S' }, { label: 'M' }] }] };
    expect(dialogMismatch(claudeAdapter.detectPrompt(pane), form, 80)).toBeNull();
    expect(claudeAdapter.answerPlan!(form, [{ id: '1', selected: ['Vue de compat'] }, { id: '2', selected: ['S'] }], false, pane)[0]).toEqual({ text: '3' });
  });
});

describe('claude adapter: options scrolled in a short pane (Claude Code 2.1.353 captures)', () => {
  // A pane too short for every option shows a window of them: « ↓ 3. » / « ↑ 2. » mark the edges, « +2 more options » the rest.
  const four = ['Garder une version', 'Supprimer maintenant', 'Vue de compat', "Demander à l'équipe data"];
  const asked = { kind: 'question' as const, text: 'Quelle option ?', source: 'hook' as const, options: four };

  it('still sees the question, whichever window of its options is shown', () => {
    for (const n of ['top', 'middle', 'free']) {
      const pane = fx(`claude2-353-question-scrolled-${n}`);
      expect(claudeAdapter.promptStillVisible(bottomLines(pane)), n).toBe(true);
      expect(claudeAdapter.detectPrompt(pane), n).toMatchObject({ kind: 'question', text: 'Quelle option ?' });
      expect(dialogMismatch(claudeAdapter.detectPrompt(pane), asked, 100), n).toBeNull();
    }
  });
  it('a digit answers a hidden option as a shown one', () => {
    expect(claudeAdapter.replyPlan('4', asked, fx('claude2-353-question-scrolled-top'))).toEqual([{ text: '4' }]);
  });
  it('a free answer goes to the free-text row, hidden below the window or shown', () => {
    expect(claudeAdapter.replyPlan('Autre chose', asked, fx('claude2-353-question-scrolled-top'))[0]).toEqual({ text: '5' });
    expect(claudeAdapter.replyPlan('Autre chose', asked, fx('claude2-353-question-scrolled-free'))[0]).toEqual({ text: '5' });
  });
  it('inline, the window also counts the lines scrolled off: « ↑ 1 more line · +2 more options »', () => {
    const pane = fx('claude2-353-multiselect-scrolled-inline');
    const lone = { kind: 'question' as const, text: 'Quelles options ?', source: 'hook' as const, requestId: 'toolu_5', questions: [{ id: '1', question: 'Quelles options ?', multi: true, options: four.map(label => ({ label })) }] };
    expect(claudeAdapter.detectPrompt(pane)?.optionDetails?.[2]).toBe('Une vue SQL reprend les anciens noms.');
    expect(claudeAdapter.answerPlan!(lone, [{ id: '1', selected: ['Vue de compat'] }], false, pane)[0]).toEqual({ text: '3' });
  });
  it('a form whose first question is scrolled takes its keys', () => {
    const form = { ...asked, requestId: 'toolu_4', questions: [{ id: '1', question: 'Quelle option ?', options: four.map(label => ({ label })) }, { id: '2', question: 'Quelle taille ?', options: [{ label: 'S' }, { label: 'M' }] }] };
    expect(claudeAdapter.answerPlan!(form, [{ id: '1', selected: ["Demander à l'équipe data"] }, { id: '2', selected: ['S'] }], false, fx('claude2-353-question-scrolled-top'))[0]).toEqual({ text: '4' });
  });
});
