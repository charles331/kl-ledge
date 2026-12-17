import { describe, it, expect } from 'vitest';
import type { ClientMessage, ShellItem, ThreadItem } from '@ledge/protocol';
import { fr } from '../src/tui/i18n/fr.js';
import { en } from '../src/tui/i18n/en.js';
import { glyphsFor } from '../src/tui/glyphs.js';
import { SHELL_TAIL, shellDraft, threadLines } from '../src/tui/model/thread.js';
import { cells } from '../src/tui/model/cells.js';
import { until } from './helpers.js';
import { mockupSessions, startTui } from './tui-fixture.js';

// docs/mockups/ledge-shell-mode-phone-tui.md §2: the `!` command in ledge tui.
const at = (s: number) => new Date(Date.parse('2026-12-17T10:56:00.000Z') + s * 1000).toISOString();
const text = (lines: { text: string }[][]) => lines.map(l => l.map(s => s.text).join(''));
const o = { t: fr, g: glyphsFor({}), now: Date.parse(at(10)), width: 80, diffs: false, unfolded: false };
const shell = (over: Partial<ShellItem> = {}): ShellItem => ({ kind: 'shell', id: 's1', at: at(0), turn: 1, command: 'git status --short', status: 'success', output: ' M apps/desktop/src/session/Reply.tsx\n?? notes.md', durationMs: 40, ...over });
const local = (iso: string) => { const d = new Date(iso); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

describe('a shell card in the thread', () => {
  it('Claude Code, done: « Vous hh:mm shell », `$ command` with its time on the right, the output under a rule; no code', () => {
    const lines = text(threadLines([shell()], o));
    expect(lines).toEqual([
      `Vous  ${local(at(0))}  shell`,
      expect.stringMatching(/^ {2}\$ git status --short +0,0 s$/),
      '  │  M apps/desktop/src/session/Reply.tsx',
      '  │ ?? notes.md'
    ]);
    expect(cells(lines[1]!)).toBe(80);
  });

  it('Codex, failed: « code 1 » before the time, stderr apart in red; a card without output says so', () => {
    const lines = threadLines([shell({ command: 'pnpm test notify', status: 'failed', exitCode: 1, output: 'FAIL test/notify.test.ts', stderr: 'AssertionError: expected 410 to be 404', durationMs: 2400 })], o);
    expect(text(lines)[1]).toMatch(/^ {2}\$ pnpm test notify +code 1 {2}2,4 s$/);
    expect(lines[1]!.find(x => x.text === 'code 1')!.color).toBe(lines[3]!.at(-1)!.color);
    expect(text(lines).slice(2)).toEqual(['  │ FAIL test/notify.test.ts', '  │ AssertionError: expected 410 to be 404']);
    expect(text(threadLines([shell({ output: undefined })], o)).at(-1)).toBe('  │ Aucune sortie');
    // Claude Code tells no exit code: a card without one never says « code ».
    expect(text(threadLines([shell({ status: 'failed', output: 'x' })], o)).join('\n')).not.toMatch(/code/);
  });

  it('running: the spinner and the time tick on the right, « En cours… » on the output row', () => {
    const lines = threadLines([shell({ status: 'running', output: undefined, durationMs: undefined, at: at(9) })], o);
    expect(text(lines)[1]).toMatch(/^ {2}\$ git status --short +⠋ +1,0 s$/);
    expect(lines[1]!.filter(x => x.live).map(x => x.live)).toEqual([{ spin: true }, { since: Date.parse(at(9)), pad: 9 }]);
    expect(text(lines)[2]).toBe('  │ ⠋ En cours…');
  });

  it('a long output shows its last lines under « … N lignes au-dessus », all of them unfolded; a long line goes on under ↪', () => {
    const output = Array.from({ length: 12 }, (_, i) => `line ${i + 1}`).join('\n');
    const folded = text(threadLines([shell({ output })], o));
    expect(folded.slice(2)).toEqual(['  │ … 4 lignes au-dessus · espace déplier', ...Array.from({ length: SHELL_TAIL }, (_, i) => `  │ line ${i + 5}`)]);
    expect(text(threadLines([shell({ output })], { ...o, t: en })).at(2)).toBe('  │ … 4 lines above · space unfolds');
    const open = text(threadLines([shell({ output })], { ...o, unfolded: true }));
    expect(open.slice(2)).toEqual(Array.from({ length: 12 }, (_, i) => `  │ line ${i + 1}`));
    const long = text(threadLines([shell({ output: `${'x'.repeat(70)} ${'y'.repeat(20)}` })], o));
    expect(long.slice(2)).toEqual([`  │ ${'x'.repeat(70)}`, `  │ ↪ ${'y'.repeat(20)}`]);
  });

  it('a Codex command run mid-turn sits at its time among the agent\'s actions', () => {
    const items: ThreadItem[] = [
      { kind: 'prompt', id: 'p1', at: at(0), turn: 1, text: 'Corrige le test' },
      { kind: 'tool', id: 't1', at: at(1), turn: 1, tool: 'shell', label: 'rg expired', status: 'success', durationMs: 300, files: [] },
      shell({ id: 's2', at: at(2), command: 'git diff --stat', output: '1 file changed' }),
      { kind: 'tool', id: 't2', at: at(3), turn: 1, tool: 'shell', label: 'pnpm test notify', status: 'running', files: [] }
    ];
    const lines = text(threadLines(items, o));
    const i = (s: string) => lines.findIndex(l => l.includes(s));
    expect(i('rg expired')).toBeLessThan(i('git diff --stat'));
    expect(i('git diff --stat')).toBeLessThan(i('pnpm test notify'));
    expect(lines[i('git diff --stat') - 1]).toMatch(/^Vous {2}\d\d:\d\d {2}shell$/);
  });
});

describe('the field in shell mode', () => {
  it('only a draft starting with « ! », to Claude Code or Codex, with no request open', () => {
    expect(shellDraft({ tool: 'claude' }, '!ls')).toBe(true);
    expect(shellDraft({ tool: 'codex' }, '!ls')).toBe(true);
    expect(shellDraft({ tool: 'cursor' }, '!ls')).toBe(false);
    expect(shellDraft({ tool: 'claude', pending: { kind: 'permission' } }, '!ls')).toBe(false);
    expect(shellDraft({ tool: 'claude' }, ' !ls')).toBe(false);
  });

  it('r then « ! »: a blue box titled shell, its note at the foot, ↵ runs the command, sent as typed', async () => {
    const sessions = mockupSessions().map(s => (s.id === 'bix' ? { ...s, tool: 'claude' as const } : s));
    const tui = await startTui({ sessions });
    tui.daemon.thread('bix', [{ kind: 'prompt', id: 'p1', at: at(0), turn: 1, text: 'Documente le protocole' }, shell({ id: 's1', at: at(1), turn: 2 })]);
    try {
      await tui.press('j'); await tui.press('j');
      await until(() => tui.frame().includes('BIX · DOCUMENTER'));
      await tui.press('\r');
      await until(() => tui.frame().includes('$ git status --short'));
      expect(tui.frame()).toMatch(/Vous {2}\d\d:\d\d {2}shell/);
      expect(tui.frame()).toContain('│ ?? notes.md');
      await tui.press('r');
      await until(() => tui.frame().includes('RÉPONDRE À BIX'));
      expect(tui.frame()).not.toContain('lancer la commande');
      await tui.press('!git log -5');
      await until(() => tui.frame().includes('SHELL'));
      expect(tui.frame()).toContain('Bix la lance telle quelle, sans le modèle');
      expect(tui.frame()).toContain('lancer la commande');
      expect(tui.frame()).not.toContain('RÉPONDRE À BIX');
      await tui.press('\r');
      const replies = () => tui.daemon.received.filter((m): m is Extract<ClientMessage, { type: 'session.reply' }> => m.type === 'session.reply');
      await until(() => replies().length === 1);
      expect(replies()[0]).toEqual({ type: 'session.reply', id: 'bix', text: '!git log -5' });
    } finally { await tui.cleanup(); }
  });

  it('images in the field stay there for the next ordinary instruction: a « ! » command goes alone (review c11cbefc)', async () => {
    const sessions = mockupSessions().map(s => (s.id === 'bix' ? { ...s, tool: 'claude' as const } : s));
    const tui = await startTui({ sessions, readImage: async () => ({ image: { mime: 'image/jpeg', data: 'cGl4ZWxz' }, width: 1440, height: 900, bytes: 6 }) });
    tui.daemon.thread('bix', []);
    const replies = () => tui.daemon.received.filter((m): m is Extract<ClientMessage, { type: 'session.reply' }> => m.type === 'session.reply');
    try {
      await tui.press('j'); await tui.press('j');
      await until(() => tui.frame().includes('BIX · DOCUMENTER'));
      await tui.press('\r');
      await tui.press('r');
      await tui.press('\u001bv');
      await until(() => tui.frame().includes('▣ capture 1440×900 ✕'));
      await tui.press('!ls');
      await until(() => tui.frame().includes('SHELL'));
      await tui.press('\r');
      await until(() => replies().length === 1);
      expect(replies()[0]).toEqual({ type: 'session.reply', id: 'bix', text: '!ls' });
      // The command lands: the session moves, as the daemon tells it.
      const bix = sessions.find(x => x.id === 'bix')!;
      tui.daemon.upsert({ ...bix, lastActivityAt: new Date().toISOString() });
      await new Promise(r => setTimeout(r, 100));
      await tui.press('r');
      await until(() => tui.frame().includes('RÉPONDRE À BIX'));
      expect(tui.frame()).toContain('▣ capture 1440×900 ✕');
      await tui.press('Regarde');
      await tui.press('\r');
      await until(() => replies().length === 2);
      expect(replies()[1]).toEqual({ type: 'session.reply', id: 'bix', text: 'Regarde', attachments: [...tui.attachments.keys()] });
    } finally { await tui.cleanup(); }
  });
});
