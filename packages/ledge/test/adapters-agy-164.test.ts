import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { agyAdapter } from '../src/adapters/agy.js';
import { dialogMismatch, hiddenCommandMatches, heldCommand, STALE } from '../src/adapters/types.js';

// Panes captured from Antigravity CLI 1.6.4 in tmux, the account and home folder replaced. Each one was a request Ledge
// did not show, or answered without having read it whole.
const fx = (n: string) => readFileSync(new URL(`./fixtures/panes/agy-164-${n}.txt`, import.meta.url), 'utf8');
const old = (n: string) => readFileSync(new URL(`./fixtures/panes/agy-${n}.txt`, import.meta.url), 'utf8');
const pane = (text: string, kind: 'permission' | 'diff' = 'permission') => ({ kind, text, source: 'pane' as const });
const PATH_COMMAND = 'PATH=/home/dev/.nvm/versions/node/v22.19.0/bin:/usr/local/bin:/usr/bin:/bin git status --short';
const TOOL = 'google-search-console/get_capabilities';

describe('agy 1.6.4: requests Ledge did not see', () => {
  it('an MCP tool: the tool it asks to call, without a note', () => {
    expect(agyAdapter.detectPrompt(fx('mcp'))).toEqual({ kind: 'permission', text: TOOL, noNote: true });
    expect(agyAdapter.atRest!(fx('mcp'))).toBe(false);
  });
  it('an MCP tool: refused with « No, deny tool call », always for this conversation only', () => {
    expect(agyAdapter.keysFor('accept', pane(TOOL), fx('mcp'))).toEqual([{ text: '1' }]);
    expect(agyAdapter.keysFor('deny', pane(TOOL), fx('mcp'))).toEqual([{ text: '4' }]);
    expect(agyAdapter.keysFor('always', pane(TOOL), fx('mcp'))).toEqual([{ text: '2' }]);
    expect(() => agyAdapter.keysFor('deny', pane(TOOL), fx('mcp'), 'no')).toThrow(/note/);
  });
  it('an MCP tool whose only lasting options write the settings, or only refusal is lasting: neither is picked', () => {
    const persists = fx('mcp').replace(/ in this conversation$/gm, ' (Persist to settings.json)');
    expect(() => agyAdapter.keysFor('always', pane(TOOL), persists)).toThrow(/always/);
    const lasting = fx('mcp').replace('No, deny tool call', "No, and always deny tool 'x' everywhere");
    expect(() => agyAdapter.keysFor('deny', pane(TOOL), lasting)).toThrow(/no refusal/);
  });
  it.each(['create-file', 'create-file-60col'])('a file to create (%s) is a diff: the file and its lines', n => {
    expect(agyAdapter.detectPrompt(fx(n))).toEqual({ kind: 'diff', text: 'Edit /tmp/demo/hello3.txt', body: '  1  +  hi' });
    expect(agyAdapter.keysFor('accept', pane('Edit /tmp/demo/hello3.txt', 'diff'), fx(n))).toEqual([{ text: '1' }]);
    expect(agyAdapter.keysFor('deny', pane('Edit /tmp/demo/hello3.txt', 'diff'), fx(n))).toEqual([{ text: '2' }]);
  });
  it('a file to create outside the workspace has a lasting « Yes » as option 2: never picked, and « No » is the third', () => {
    const asked = pane('Edit /tmp/agylot1-essai.txt', 'diff');
    expect(agyAdapter.detectPrompt(fx('create-file-outside'))).toEqual({ kind: 'diff', text: asked.text, body: '  1  +  hi\nReason: outside workspace' });
    expect(agyAdapter.keysFor('accept', asked, fx('create-file-outside'))).toEqual([{ text: '1' }]);
    expect(agyAdapter.keysFor('deny', asked, fx('create-file-outside'))).toEqual([{ text: '3' }]);
    expect(() => agyAdapter.keysFor('always', asked, fx('create-file-outside'))).toThrow(/always/);
  });
  it.each(['   5  +', '1005  +'])('an empty added line at the top of a diff whose header is gone (« %s ») is not the header', line => {
    const headless = fx('create-file').replace('/tmp/demo/hello3.txt  +1', line);
    expect(agyAdapter.detectPrompt(headless)).toMatchObject({ text: 'Edit', truncated: true });
  });
  it.each([['command-path-wrapped-160col', PATH_COMMAND], ['command-path-180col', PATH_COMMAND], ['command-wrapped-60col', 'date +%Y']])('a long option that goes on at the left edge (%s)', (n, text) => {
    expect(agyAdapter.detectPrompt(fx(n))).toEqual({ kind: 'permission', text });
    expect(agyAdapter.keysFor('always', pane(text), fx(n))).toEqual([{ text: '2' }]);
    expect(agyAdapter.keysFor('deny', pane(text), fx(n))).toEqual([{ text: '4' }]);
  });
  it('a line at the left edge is an option\'s end only between the dialog\'s question and its hint', () => {
    // Without the question right above option 1, what precedes it cannot be told from a command.
    const between = fx('command-wrapped-60col').replace('Run this command?\n', 'Run this command?\nrm -rf /srv/data\n');
    expect(agyAdapter.detectPrompt(between)).toBeNull();
    // A wrapped option that reads as an option breaks the numbering.
    const fake = fx('command-wrapped-60col').replace("that start with 'date'", '  3. No, cancel');
    expect(agyAdapter.detectPrompt(fake)).toBeNull();
  });
  it('a subagent whose box names no tool call: a permission, never rest', () => {
    expect(agyAdapter.detectPrompt(fx('subagent'))).toEqual({ kind: 'permission', text: 'self: Command Runner: Bash(date +%Y)', noAlways: true, noNote: true });
    expect(agyAdapter.atRest!(fx('subagent'))).toBe(false);
    expect(agyAdapter.keysFor('accept', pane('self: Command Runner: Bash(date +%Y)'), fx('subagent'))).toEqual([{ keys: ['C-k'] }]);
  });
  it('a subagent\'s command of several lines shows all of them, in both drawings', () => {
    const now = fx('subagent').replace(' ┃ date +%Y', ' ┃ date +%Y\n ┃ rm -rf build');
    expect(agyAdapter.detectPrompt(now)?.text).toBe('self: Command Runner: Bash(date +%Y\nrm -rf build)');
    const before = old('subagent-approval').replace(' ┃ ● Bash(date +%m)', ' ┃ ● Bash(date +%m\n ┃ rm -rf build)');
    expect(agyAdapter.detectPrompt(before)?.text).toBe('research: Bash(date +%m\nrm -rf build)');
  });
  it('a subagent\'s box that cannot be read whole is flagged, or at least never rest', () => {
    expect(agyAdapter.detectPrompt(fx('subagent').replace(' ┃ date +%Y', ' ┃ date +%Y\n ┃ ⋯ (4 lines hidden)'))?.truncated).toBe(true);
    expect(agyAdapter.detectPrompt(fx('subagent').replace(' ┃ date +%Y', ' ┃ rm -rf build\n ┃ x needs approval for Bash\n ┃ date'))?.truncated).toBe(true);
    const unknown = fx('subagent').replace('needs approval for Bash', 'would like Bash');
    expect(agyAdapter.detectPrompt(unknown)).toBeNull();
    expect(agyAdapter.atRest!(unknown)).toBe(false);
  });
});

describe('agy: a subagent is refused only on the « 2. No, deny » its panel shows', () => {
  type Step = { until?: (p: string) => boolean; whole?: true; text?: string };
  // Each panel with the request it opens on: the 1.6.4 pair is one real request, the 1.5.17 captures are of two (made one).
  const pairs = [
    { ask: 'research: Bash(date +%m)', box: old('subagent-approval'), panel: old('subagent-panel').replace('      date +%Y', '      date +%m') },
    { ask: 'self: File Writer: Create(Write: /tmp/agylot1-essai.txt)', box: fx('subagent-create'), panel: fx('subagent-panel') }
  ];
  const reads = (p: typeof pairs[number]) => { const plan = agyAdapter.keysFor('deny', pane(p.ask), p.box) as Step[]; return plan[plan.findIndex(s => s.text === '2') - 1]!; };
  it('reads the whole panel right before the key', () => {
    for (const p of pairs) { expect(agyAdapter.detectPrompt(p.box)?.text).toBe(p.ask); expect(reads(p).whole).toBe(true); expect(reads(p).until!(p.panel)).toBe(true); }
  });
  it('types nothing on the panel of another request', () => {
    expect(reads(pairs[0]!).until!(pairs[1]!.panel)).toBe(false);
    expect(reads(pairs[1]!).until!(pairs[0]!.panel)).toBe(false);
    for (const p of pairs) for (const change of [
      (t: string) => t.replace(/^( {2}main › ).*$/m, '$1someone else'),
      (t: string) => t.replace(/^( {4}> )\w+$/m, '$1Fetch'),
      (t: string) => t.replace(/^( {6}(?:date|Write).*)$/m, '$1x'),
      (t: string) => t.replace(/^( {6}(?:date|Write).*)$/m, '$1\n      rm -rf build'),
      (t: string) => t.replace(/^( {6}(?:date|Write).*)$/m, '$1\n    > Bash\n      ls'),
      (t: string) => t.replace(/^ {2}main › .*\n/m, '')
    ]) { expect(change(p.panel)).not.toBe(p.panel); expect(reads(p).until!(change(p.panel))).toBe(false); }
  });
  // A command of the 1.6.4 subagent as its box draws it, and the panel drawing `lines` for the same subagent and tool.
  const same = (command: string, lines: string) => {
    const box = fx('subagent').replace(' ┃ date +%Y', command.split('\n').map(l => ` ┃ ${l}`).join('\n'));
    const panel = fx('subagent-panel').replace('self: File Writer', 'self: Command Runner').replace('> Create', '> Bash').replace('      Write: /tmp/agylot1-essai.txt', lines.split('\n').map(l => `      ${l}`).join('\n'));
    return reads({ ask: agyAdapter.detectPrompt(box)!.text, box, panel }).until!(panel);
  };
  it('a command drawn the same on both, over several lines too, is the same request', () => {
    expect(same('echo a b', 'echo a b')).toBe(true);
    expect(same('echo one two\nthree', 'echo one two\nthree')).toBe(true);
  });
  it.each([
    ['a space less', 'echo a b', 'echo ab'], ['a space more', 'echo "a b"', 'echo "a  b"'],
    ['a line break for a space, which the terminal\'s wrap cannot be told from', 'echo one two three', 'echo one two\nthree'],
    ['an indentation the box does not keep', 'if x:\n  run()', 'if x:\n  run()']
  ])('types nothing when the panel differs by %s', (_n, command, lines) => { expect(same(command, lines)).toBe(false); });
  it.each([
    ['another option 2', (p: string) => p.replace('2. No, deny', '2. Yes, and always allow non-workspace access\n        3. No, deny')],
    ['a lasting refusal', (p: string) => p.replace('2. No, deny', '2. No, deny and never ask again')],
    ['no options', (p: string) => p.replace(/^.*(1\. Yes, approve|2\. No, deny)\n/gm, '')],
    ['numbers that do not start at 1', (p: string) => p.replace('1. Yes, approve', '3. Yes, approve')],
    ['the choice only inside the command', (p: string) => p.replace('2. No, deny', '2. Yes, always').replace(/^(      )(date|Write).*$/m, '$1echo\n      1. Yes, approve\n      2. No, deny')],
    ['a prompt that draws the same section', (p: string) => p.replace('  Tools\n', '  ⚠ Approval Required\n      > 1. Yes, approve\n        2. No, deny\n  Tools\n')],
    ['its section off the screen', (p: string) => p.slice(p.indexOf('1. Yes, approve'))]
  ])('types nothing on a panel with %s', (_n, change) => {
    for (const p of pairs) { expect(change(p.panel)).not.toBe(p.panel); expect(reads(p).until!(change(p.panel))).toBe(false); }
  });
});

describe('agy 1.6.4: a command agy hides lines of', () => {
  const full = ['date +%Y', ...Array.from({ length: 29 }, (_, i) => `echo ligne ${i + 1}`)].join('\n');
  const shown = agyAdapter.detectPrompt(fx('command-hidden-lines'))!;
  it('is flagged as cut', () => {
    expect(shown).toEqual({ kind: 'permission', text: 'date +%Y\necho ligne 1\necho ligne 2\necho ligne 3\n⋯ (26 lines hidden)', truncated: true });
  });
  it('is the hook\'s command only when every visible line and the count of hidden ones agree', () => {
    expect(hiddenCommandMatches(shown.text, full)).toBe(true);
    expect(hiddenCommandMatches(shown.text, `${full}\nrm -rf ~`)).toBe(false);
    expect(hiddenCommandMatches(shown.text, full.replace('ligne 2', 'ligne two'))).toBe(false);
    expect(hiddenCommandMatches(`${shown.text}\nlast`, full)).toBe(false);
    expect(hiddenCommandMatches('date +%Y', 'date +%Y')).toBe(false); // nothing hidden: nothing to look up
  });
  it('is found among the calls held only when one command fits', () => {
    const other = full.replace('ligne 29', 'ligne vingt-neuf');
    expect(heldCommand(shown.text, [{ text: 'date', whole: true }, { text: full, whole: true }])).toBe(full);
    expect(heldCommand(shown.text, [{ text: full, whole: true }, { text: full, whole: true }])).toBe(full);
    expect(heldCommand(shown.text, [{ text: full, whole: true }, { text: other, whole: true }])).toBeUndefined();
    // One the hook cut could be the one on screen: its start fits.
    expect(heldCommand(shown.text, [{ text: full, whole: true }, { text: full.slice(0, 80), whole: false }])).toBeUndefined();
    expect(heldCommand(shown.text, [])).toBeUndefined();
  });
  it('the whole command answered is still the one on screen; another one is not', () => {
    expect(dialogMismatch(shown, pane(full))).toBeNull();
    expect(dialogMismatch(shown, pane(shown.text))).toBeNull();
    expect(dialogMismatch(shown, pane(`${full}\nls`))).toBe(STALE);
    expect(agyAdapter.promptGone!(fx('command-hidden-lines'), pane(full))).toBe(false);
    expect(agyAdapter.promptGone!(fx('command-hidden-lines'), pane('ls'))).toBe(true);
  });
});

describe('agy: no key for a choice that was not read', () => {
  const command = pane('date +%Y');
  it.each(['No, cancel', "Yes, and always allow for commands that start with 'date' (Persist to settings.json)"])('« accept » types nothing when option 1 is « %s »', first => {
    const swapped = old('permission-command').replace('1. Yes, run command', `1. ${first}`);
    expect(() => agyAdapter.keysFor('accept', command, swapped)).toThrow(/cannot be checked/);
  });
  it.each(['Yes, permanently allow this tool', 'Yes, always allow', 'Yes, allow all tool calls', 'Yes'])('« accept » types nothing for a « Yes » it does not know: « %s »', first => {
    expect(() => agyAdapter.keysFor('accept', pane(TOOL), fx('mcp').replace('Yes, allow tool call', first))).toThrow(/cannot be checked/);
  });
  it.each(['No, permanently deny this tool', 'No, never allow', 'No'])('« deny » types nothing for a « No » it does not know: « %s »', no => {
    expect(() => agyAdapter.keysFor('deny', pane(TOOL), fx('mcp').replace('No, deny tool call', no))).toThrow(/no refusal/);
    expect(() => agyAdapter.keysFor('deny', command, old('permission-command').replace('No, cancel', no), 'why')).toThrow(/note/);
  });
  it('« always » types nothing for a conversation option that says more than the known one', () => {
    const more = old('permission-command').replace("in this conversation for commands that start with 'date'", "in this conversation for commands that start with 'date' and in every project");
    expect(() => agyAdapter.keysFor('always', command, more)).toThrow(/always/);
  });
  it('a request with a label it does not know stays visible', () => {
    expect(agyAdapter.detectPrompt(fx('mcp').replace('Yes, allow tool call', 'Yes, always allow'))?.text).toBe(TOOL);
  });
  it('a label of one dialog is not another\'s', () => {
    expect(() => agyAdapter.keysFor('accept', pane(TOOL), fx('mcp').replace('Yes, allow tool call', 'Yes, run command'))).toThrow(/cannot be checked/);
  });
  it('types no number while a note field is open: it would go into the note', () => {
    for (const n of ['permission-note-field', 'permission-yes-note-field']) for (const d of ['accept', 'always', 'deny'] as const) {
      expect(() => agyAdapter.keysFor(d, command, old(n)), `${n} ${d}`).toThrow(/cannot be checked/);
    }
  });
  it('an option number is typed only into a question', () => {
    expect(() => agyAdapter.replyPlan('2', { kind: 'question', text: 'Which?', source: 'pane' }, fx('mcp'))).toThrow(/cannot be checked/);
  });
  it('text goes only to the input box: shown at rest, at work and under a subagent\'s box, not under a dialog', () => {
    for (const p of [old('rest-ask'), old('rest-auto'), old('rest-draft'), old('working'), fx('subagent')]) expect(agyAdapter.inputShown!(p)).toBe(true);
    for (const p of [fx('mcp'), fx('mcp').replace(/^MCP$/m, 'Something new'), fx('create-file'), old('question'), old('trust')]) expect(agyAdapter.inputShown!(p)).toBe(false);
  });
});

describe('agy: the trace of a window Ledge does not read', () => {
  const unknown = fx('mcp').replace(/^MCP$/m, 'Plan approval');
  it('names its title and last lines, never its body', () => {
    expect(agyAdapter.unreadWindow!(unknown)).toBe('title "Plan approval", last line "↑/↓ Navigate · tab Amend | esc to cancel"');
  });
  it('copies neither a title nor a last line that could be content', () => {
    const keys = '↑/↓ Navigate · tab Amend';
    const title = (t: string) => agyAdapter.unreadWindow!(unknown.replace(/^Plan approval$/m, t));
    for (const t of ['curl -H token=SECRET', 'token=SECRET', 'Correct horse battery staple', '  Plan approval']) expect(title(t)).toBe(`title unknown, last line "${keys} | esc to cancel"`);
    const foot = (l: string) => agyAdapter.unreadWindow!(unknown.replace(/^esc to cancel.*$/m, l));
    for (const l of ['esc to cancel token=SECRET', 'esc to leave dev@example.com', 'export TOKEN=SECRET']) expect(foot(l)).toBe(`title unknown, last line "${keys} | other text"`);
    // What stands at the footer's right (the model, or anything else) is never copied.
    expect(foot('esc to cancel          token=SECRET')).toBe(`title "Plan approval", last line "${keys} | esc to cancel"`);
    const hint = (l: string) => agyAdapter.unreadWindow!(unknown.replace('tab Amend', l));
    expect(hint('x SECRET')).toBe('title "Plan approval", last line "↑/↓ Navigate · other text | esc to cancel"');
    expect(hint('tab Amend token=SECRET')).toBe('title "Plan approval", last line "↑/↓ Navigate · other text | esc to cancel"');
    // A window with keys of its own keeps its title: that is what tells which one to learn.
    expect(agyAdapter.unreadWindow!(unknown.replace('↑/↓ Navigate · tab Amend', 'y SECRET'))).toBe('title "Plan approval", last line "esc to cancel"');
  });
  it('says nothing of a request it reads, of rest, of work, or of a pane that shows no window', () => {
    for (const p of [fx('mcp'), fx('create-file'), fx('command-hidden-lines'), fx('subagent'), old('rest-ask'), old('rest-banner'), old('working'), old('trust'), '', 'dev@host:~$ ']) expect(agyAdapter.unreadWindow!(p)).toBeNull();
  });
  it('a subagent\'s box it cannot read counts as one', () => {
    expect(agyAdapter.unreadWindow!(fx('subagent').replace('needs approval for Bash', 'would like Bash'))).toBe('title "subagent", last line "other text"');
  });
});
