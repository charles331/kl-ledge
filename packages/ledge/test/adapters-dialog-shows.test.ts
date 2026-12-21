import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import type { Pending } from '@ledge/protocol';
import { claudeAdapter, claudeGutter } from '../src/adapters/claude.js';
import { codexAdapter } from '../src/adapters/codex.js';
import { cursorAdapter } from '../src/adapters/cursor.js';
import { STALE, UNCHECKED, dialogMismatch } from '../src/adapters/types.js';
import { claudeOpenCommand } from '../src/daemon/transcript.js';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const fx = (n: string) => readFileSync(new URL(`./fixtures/panes/${n}.txt`, import.meta.url), 'utf8');
const bash = (text: string, tool = 'Bash'): Pending => ({ kind: 'permission', text, tool, source: 'hook' });
/** A Claude Code « Bash command » dialog drawing `lines` between its dashed rules, on an 80-column pane. */
const claudeBash = (...lines: string[]) => claudeAdapter.detectPrompt([
  '─'.repeat(80), ' Bash command', '╌'.repeat(80), ...lines.map(l => ` ${l}`), '╌'.repeat(80),
  ' Do you want to proceed?', ' ❯ 1. Yes', '   2. No', '', ' Esc to cancel · Tab to amend'
].join('\n'));

describe('dialogMismatch: the dialog on screen is the request answered', () => {
  it('a shell command shown as such must be the one approved, whatever the harness and the wrapping', () => {
    const claude = claudeAdapter.detectPrompt(fx('claude2-permission-bash'));
    expect(dialogMismatch(claude, bash('mkdir zz-ledge-probe'), 80)).toBeNull();
    // The hook for the dialog on screen has not come: the daemon still holds the command the user saw.
    expect(dialogMismatch(claude, bash('pnpm test'), 80)).toBe(STALE);
    const codex = codexAdapter.detectPrompt(fx('codex-permission-exec'));
    expect(dialogMismatch(codex, bash("printf '%s\\n' hi > hello.txt"), 120)).toBeNull();
    expect(dialogMismatch(codex, bash('pnpm test', 'shell'), 120)).toBe(STALE);
    const wrapped = cursorAdapter.detectPrompt(fx('cursor-permission-wrapped'));
    const find = `find "/tmp/ledge-cursor-sub/proj" \\( -path '*/.git/objects' -o -path '*/.git/objects/*' \\) -prune -o -print 2>/dev/null | sort`;
    expect(dialogMismatch(wrapped, bash(find, 'Shell'), 120)).toBeNull();
    expect(dialogMismatch(wrapped, bash('find /tmp', 'Shell'), 120)).toBe(STALE);
    // Its first line ends far from the edge of a wider pane: the break is a newline, not the TUI's wrap.
    expect(dialogMismatch(wrapped, bash(find, 'Shell'), 200)).toBe(STALE);
  });
  it('every character of the command counts: spaces, and a newline where the line has room left', () => {
    // A newline ends the comment and runs the rm: not the command that keeps it in the comment.
    expect(dialogMismatch(claudeBash('echo ok #', 'rm -f /tmp/x'), bash('echo ok # rm -f /tmp/x'), 80)).toBe(STALE);
    expect(dialogMismatch(claudeBash('echo ok # rm -f /tmp/x'), bash('echo ok #\nrm -f /tmp/x'), 80)).toBe(STALE);
    expect(dialogMismatch(claudeBash('echo ok #', 'rm -f /tmp/x'), bash('echo ok #\nrm -f /tmp/x'), 80)).toBeNull();
    expect(dialogMismatch(claudeBash('cat > a.txt <<EOF', '', '  two', 'EOF'), bash('cat > a.txt <<EOF\n\n  two\nEOF'), 80)).toBeNull();
    expect(dialogMismatch(claudeBash('rm "cache file"'), bash('rm "cachefile"'), 80)).toBe(STALE);
    expect(dialogMismatch(claudeBash('rm "cachefile"'), bash('rm "cache file"'), 80)).toBe(STALE);
  });
  it('a line the TUI wrapped joins the next at a space, or mid-word only when it reaches the edge', () => {
    const long = `echo ${'a'.repeat(60)}`;
    // The next word does not fit on the line: the TUI wrapped it there, the space it took is the command's.
    expect(dialogMismatch(claudeBash(long, '/tmp/some-file'), bash(`${long} /tmp/some-file`), 80)).toBeNull();
    expect(dialogMismatch(claudeBash(long, '/tmp/some-file'), bash(`${long}/tmp/some-file`), 80)).toBe(STALE);
    // Or the command has a newline there, drawn the same: only another source than the screen can say it is this one.
    expect(dialogMismatch(claudeBash(long, '/tmp/some-file'), bash(`${long}\n/tmp/some-file`), 80)).toBe(STALE);
    expect(dialogMismatch(claudeBash(long, '/tmp/some-file'), bash(`${long}\n/tmp/some-file`), 80, undefined, undefined, () => false)).toBe(STALE);
    expect(dialogMismatch(claudeBash(long, '/tmp/some-file'), bash(`${long}\n/tmp/some-file`), 80, undefined, undefined, () => true)).toBeNull();
    // The same short word would have fitted: that break is the command's own newline.
    expect(dialogMismatch(claudeBash(long, 'file'), bash(`${long} file`), 80)).toBe(STALE);
    // A line cut at the edge may have lost a space or nothing.
    const full = `echo ${'b'.repeat(74)}`;
    expect(dialogMismatch(claudeBash(full, 'cd'), bash(`${full}cd`), 80)).toBeNull();
    expect(dialogMismatch(claudeBash(full, 'cd'), bash(`${full} cd`), 80)).toBeNull();
  });
  it('a request read from the pane, and a question, are compared with what the dialog says', () => {
    const cursor = cursorAdapter.detectPrompt(fx('cursor-permission'));
    expect(dialogMismatch(cursor, { kind: 'permission', text: 'echo ledge-perm-probe', source: 'pane' })).toBeNull();
    expect(dialogMismatch(cursor, { kind: 'permission', text: 'echo other', source: 'pane' })).toBe(STALE);
    const question = codexAdapter.detectPrompt(fx('codex-question'));
    expect(dialogMismatch(question, { kind: 'question', text: 'Which color should the banner be?', source: 'hook' })).toBeNull();
    expect(dialogMismatch(question, { kind: 'question', text: 'Which font should the banner use?', source: 'hook' })).toBe(STALE);
  });
  it('a plan or a file, whose text the dialog does not show, need only a dialog of their kind', () => {
    expect(dialogMismatch(claudeAdapter.detectPrompt(fx('claude2-plan')), { kind: 'plan', text: '# Plan', source: 'hook' })).toBeNull();
    expect(dialogMismatch(claudeAdapter.detectPrompt(fx('claude2-permission-write')), { kind: 'diff', text: '/w/a.txt', tool: 'Write', source: 'hook' })).toBeNull();
    expect(dialogMismatch(claudeAdapter.detectPrompt(fx('claude2-plan')), { kind: 'diff', text: '/w/a.txt', tool: 'Write', source: 'hook' })).toBe(STALE);
  });
  it('what cannot be read is not approved: no dialog read, a command not shown, cut, or wrapped on a pane of unknown width', () => {
    expect(dialogMismatch(null, bash('pnpm test'), 80)).toBe(UNCHECKED);
    expect(dialogMismatch(null, { kind: 'diff', text: '/w/a.txt', tool: 'Write', source: 'hook' })).toBe(UNCHECKED);
    const bare = 'x\n' + '─'.repeat(40) + '\n Bash command\n\n Do you want to proceed?\n ❯ 1. Yes\n   2. No\n\n Esc to cancel · Tab to amend';
    expect(dialogMismatch(claudeAdapter.detectPrompt(bare), bash('pnpm test'), 80)).toBe(UNCHECKED);
    expect(dialogMismatch(claudeBash('npm run build -- --wat…'), bash('npm run build -- --watch'), 80)).toBe(UNCHECKED);
    expect(dialogMismatch(claudeBash('echo ok #', 'rm -f /tmp/x'), bash('echo ok #\nrm -f /tmp/x'))).toBe(UNCHECKED);
    expect(dialogMismatch(claudeBash('mkdir zz-ledge-probe'), bash('mkdir zz-ledge-probe'))).toBeNull();
  });
});

describe('dialogMismatch: Claude Code 2.1.318 draws the command behind a `│ ` gutter (real captures)', () => {
  // The command of the capture Guillaume could not approve (« the request changed, look again »), its shape kept.
  const one = `D=/tmp; ls -la $D | head -3; echo ---; python3 -c "import json;print(json.dumps({\\"a\\":1},indent=1))" | head -150`;
  // A line the TUI wrapped (at 70 columns), then a newline of the command's own.
  const two = 'printf "%s\\n" "line one is quite a long piece of text to force wrapping at seventy columns"\necho second-line-after-newline; ls -la /tmp | head -2';
  const GUTTER = true; const NONE = false;
  it('on 2.1.318 the gutter is not the command: the command read is the one the hook sent, and it is approved', () => {
    const shown = claudeAdapter.detectPrompt(fx('claude2-318-permission-bash'));
    expect(shown?.command).toMatchObject({ lines: [`│ ${one}`], ungutter: { lines: [one] } });
    expect(dialogMismatch(shown, bash(one), 120, GUTTER)).toBeNull();
    const wrapped = claudeAdapter.detectPrompt(fx('claude2-318-permission-bash-wrapped'));
    expect(wrapped?.command?.ungutter?.lines).toEqual(['printf "%s\\n" "line one is quite a long piece of text to force', 'wrapping at seventy columns"', 'echo second-line-after-newline; ls -la /tmp | head -2']);
    expect(dialogMismatch(wrapped, bash(two), 70, GUTTER)).toBeNull();
  });
  it('the screen alone cannot tell a gutter from a command starting with `│`: no version, no key; an older one reads it whole', () => {
    // Review of 814c8d70: on an older Claude Code, `│ echo safe` is another command (`│` is a valid shell name).
    const shown = claudeBash('│ echo safe');
    expect(dialogMismatch(shown, bash('echo safe'), 80, NONE)).toBe(STALE);
    expect(dialogMismatch(shown, bash('echo safe'), 80)).toBe(UNCHECKED);
    expect(dialogMismatch(shown, bash('│ echo safe'), 80, NONE)).toBeNull();
    // On 2.1.318 that line is the gutter and `echo safe`; its `│ echo safe` would be drawn `│ │ echo safe`.
    expect(dialogMismatch(shown, bash('echo safe'), 80, GUTTER)).toBeNull();
    expect(dialogMismatch(shown, bash('│ echo safe'), 80, GUTTER)).toBe(STALE);
    expect(dialogMismatch(claudeBash('│ │ echo safe'), bash('│ echo safe'), 80, GUTTER)).toBeNull();
    // The real 2.1.318 capture, its version not known: not approved either.
    expect(dialogMismatch(claudeAdapter.detectPrompt(fx('claude2-318-permission-bash')), bash(one), 120)).toBe(UNCHECKED);
  });
  it('a command that only looks the same is still refused, a character, a space or a newline apart', () => {
    const shown = claudeAdapter.detectPrompt(fx('claude2-318-permission-bash'));
    expect(dialogMismatch(shown, bash(one.replace('"a\\":1', '"a\\":2')), 120, GUTTER)).toBe(STALE);
    expect(dialogMismatch(shown, bash(one.replace('head -150', 'head  -150')), 120, GUTTER)).toBe(STALE);
    expect(dialogMismatch(shown, bash(`│ ${one}`), 120, GUTTER)).toBe(STALE);
    const wrapped = claudeAdapter.detectPrompt(fx('claude2-318-permission-bash-wrapped'));
    // The command's own newline is not a space; the TUI's wrap is not a newline.
    expect(dialogMismatch(wrapped, bash(two.replace('\necho', ' echo')), 70, GUTTER)).toBe(STALE);
    // Where the next word did not fit, a newline looks the same as the wrap: the screen alone never takes it for one.
    expect(dialogMismatch(wrapped, bash(two.replace('force wrapping', 'force\nwrapping')), 70, GUTTER)).toBe(STALE);
    expect(dialogMismatch(wrapped, bash(two.replace('force wrapping', 'forcewrapping')), 70, GUTTER)).toBe(STALE);
    // On a wider pane that line had room left for the next word: there the break would be a newline.
    expect(dialogMismatch(wrapped, bash(two), 120, GUTTER)).toBe(STALE);
  });
  it('the same dialogs without the gutter (the format before 2.1.318) read the same command, whatever the version known', () => {
    const bare = (n: string) => fx(n).replace(/^(\s*)│ /gm, '$1  ');
    expect(bare('claude2-318-permission-bash-wrapped')).not.toContain('│');
    for (const gutter of [NONE, GUTTER, undefined]) {
      expect(dialogMismatch(claudeAdapter.detectPrompt(bare('claude2-318-permission-bash')), bash(one), 120, gutter)).toBeNull();
      const wrapped = claudeAdapter.detectPrompt(bare('claude2-318-permission-bash-wrapped'));
      expect(wrapped?.command).not.toHaveProperty('ungutter');
      expect(dialogMismatch(wrapped, bash(two), 70, gutter)).toBeNull();
      expect(dialogMismatch(wrapped, bash(two.replace('\necho', ' echo')), 70, gutter)).toBe(STALE);
    }
  });
  it('only a gutter on every line is one, taken off once; a line of the gutter alone is a blank line of the command', () => {
    expect(claudeBash('│ echo │ ok')?.command?.ungutter?.lines).toEqual(['echo │ ok']);
    expect(claudeBash('│ │ ok')?.command?.ungutter?.lines).toEqual(['│ ok']);
    expect(claudeBash('│ echo one', 'echo two')?.command).not.toHaveProperty('ungutter');
    expect(dialogMismatch(claudeBash('│ echo one', 'echo two'), bash('echo one\necho two'), 80, GUTTER)).toBe(STALE);
    expect(dialogMismatch(claudeBash('│ cat > a.txt <<EOF', '│', '│   two', '│ EOF'), bash('cat > a.txt <<EOF\n\n  two\nEOF'), 80, GUTTER)).toBeNull();
    expect(dialogMismatch(claudeBash('│ cat > a.txt <<EOF', '│', '│   two', '│ EOF'), bash('cat > a.txt <<EOF\n\n  two\nEOF'), 80, NONE)).toBe(STALE);
  });
  it('the version says whether a gutter is drawn: 2.1.318 on; none read, not known', () => {
    for (const v of ['2.1.318', '2.1.319', '2.2.0', '3.0.0', '2.1.318-beta']) expect(claudeGutter(v)).toBe(true);
    for (const v of ['2.1.317', '2.1.316', '2.0.999', '1.9.400']) expect(claudeGutter(v)).toBe(false);
    for (const v of [undefined, '', 'next', '2.1']) expect(claudeGutter(v)).toBeUndefined();
  });
});

describe('dialogMismatch: a multi-line command whose newline is followed by a word too long for the line (2.1.353)', () => {
  // The dialog Guillaume could not approve on 2026-12-21 (« the request changed, look again »), paths changed, same lengths.
  const cmd = [
    `D=~/.xpenrig/backups/openrig-before-0.8.1-20261221T0750.sqlite; python3 - "$D" <<'EOF'`,
    'import sqlite3, sys, os',
    `src=sqlite3.connect(os.path.expanduser('~/.xpenrig/openrig.sqlite')); dst=sqlite3.connect(sys.argv[1])`,
    'src.backup(dst); src.close()',
    `print('integrity', dst.execute('PRAGMA integrity_check').fetchone()[0])`,
    `print('tables', dst.execute("select count(*) from sqlite_master where type='table'").fetchone()[0])`,
    'dst.close()',
    'EOF',
    'ls -la $D'
  ].join('\n');
  /** Each command line as Claude Code 2.1.353 draws it on a `width`-column pane: behind ` │ `, wrapped at a space. */
  const drawn = (text: string, width: number) => text.split('\n').flatMap(line => {
    const room = width - 3, rows: string[] = [];
    let rest = line;
    while (rest.length > room) { const cut = rest.lastIndexOf(' ', room); const at = cut > 0 ? cut : room; rows.push(rest.slice(0, at)); rest = rest.slice(at).replace(/^ /, ''); }
    return [...rows, rest];
  });
  const dialog = (text: string, width: number) => claudeAdapter.detectPrompt([
    '─'.repeat(width), ' Bash command', ' Back up OpenRig SQLite database and verify the copy', '', '╌'.repeat(width),
    ...drawn(text, width).map(l => ` │ ${l}`), '╌'.repeat(width), '',
    " A ~ in a variable's value can't be checked before this command runs", '', ' Do you want to proceed?', ' ❯ 1. Yes',
    '   2. Yes, and switch to auto mode · auto mode handles these prompts for you', '   3. No', '',
    ' tab to amend · ctrl+x r to report unwanted prompt · esc to cancel'
  ].join('\n'));

  /** Claude Code's transcript with `calls` (Bash commands), the last one open (all of them with `parallel`). */
  const written = (parallel: boolean, calls: string[]) => {
    const path = join(mkdtempSync(join(tmpdir(), 'ledge-open-call-')), 't.jsonl');
    writeFileSync(path, calls.map((command, i) => [
      JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: `t${i}`, name: 'Bash', input: { command } }] } }),
      ...(!parallel && i < calls.length - 1 ? [JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: `t${i}` }] } })] : [])
    ].join('\n')).join('\n') + '\n');
    return path;
  };
  const transcript = (...calls: string[]) => written(false, calls);
  const parallel = (...calls: string[]) => written(true, calls);
  const sureOf = (path: string, asked: string) => () => claudeOpenCommand(path, 'Bash')?.trim() === asked.trim();

  it('is approved at every width, 120 and 80 among them, when Claude Code\'s open call is that command', () => {
    // At 120 the line ending `sys.argv[1])` leaves no room for `src.backup(dst);`; at 80, `import sqlite3, sys, os` none for the next.
    expect(drawn(cmd, 120)).toHaveLength(9);
    expect(drawn(cmd, 80).length).toBeGreaterThan(9);
    const open = transcript('ls', cmd);
    for (const width of [80, 100, 110, 120, 140, 160, 200]) expect(dialogMismatch(dialog(cmd, width), bash(cmd), width, true, undefined, sureOf(open, cmd)), `width ${width}`).toBeNull();
    // Without that word from the transcript, a break the screen draws like a wrap is not taken for a newline.
    for (const width of [80, 110, 120]) expect(dialogMismatch(dialog(cmd, width), bash(cmd), width, true), `width ${width}`).toBe(STALE);
  });

  it('a newer command on screen whose hook is late, the same but a space for that newline, is never answered (review 7758bccc)', () => {
    // The request held runs nothing (a syntax error); the one on screen runs `touch`. At 80 columns they draw the same two lines.
    const held = `true ${'a'.repeat(70)}\n&& touch /tmp/ledge-review-example`;
    const newer = held.replace('\n', ' ');
    const screen = dialog(newer, 80);
    expect(drawn(newer, 80)).toEqual(drawn(held, 80).flatMap(l => l.split('\n')));
    // Claude Code wrote the newer call before it asked: its open call is the one on screen, not the request held.
    expect(dialogMismatch(screen, bash(held), 80, true, undefined, sureOf(transcript(held, newer), held))).toBe(STALE);
    // Both open (parallel calls), in either order: the held one may not be the dialog's, refused (re-review e65ece05).
    expect(dialogMismatch(screen, bash(held), 80, true, undefined, sureOf(parallel(newer, held), held))).toBe(STALE);
    expect(dialogMismatch(screen, bash(held), 80, true, undefined, sureOf(parallel(held, newer), held))).toBe(STALE);
    // No transcript, or one that cannot be read: refused too.
    expect(dialogMismatch(screen, bash(held), 80, true, undefined, sureOf('/nonexistent/t.jsonl', held))).toBe(STALE);
    expect(dialogMismatch(screen, bash(held), 80, true)).toBe(STALE);
    // The held request is still the open call: then the screen is its dialog.
    expect(dialogMismatch(dialog(held, 80), bash(held), 80, true, undefined, sureOf(transcript(held), held))).toBeNull();
  });

  it('every character still counts: a word changed, a line joined to the next or a break added is another request', () => {
    for (const width of [80, 120]) {
      const shown = dialog(cmd, width);
      // Even with the transcript sure of the command asked, the screen must still draw it.
      const sure = () => true;
      expect(dialogMismatch(shown, bash(cmd.replace('src.backup(dst)', 'src.backup(dsx)')), width, true, undefined, sure)).toBe(STALE);
      expect(dialogMismatch(shown, bash(`${cmd}\nrm -rf $D`), width, true, undefined, sure)).toBe(STALE);
      expect(dialogMismatch(shown, bash(cmd.replace('\nimport sqlite3', ' import sqlite3')), width, true)).toBe(STALE);
      expect(dialogMismatch(shown, bash(cmd.replace('ls -la $D', 'ls -la\n$D')), width, true)).toBe(STALE);
      expect(dialogMismatch(shown, bash(`${cmd}\nrm -rf $D`), width, true)).toBe(STALE);
    }
  });
});
