import { describe, it, expect } from 'vitest';
import type { ThreadItem } from '@ledge/protocol';
import { fr } from '../src/tui/i18n/fr.js';
import { en } from '../src/tui/i18n/en.js';
import { glyphsFor } from '../src/tui/glyphs.js';
import { foldedLine, threadLines } from '../src/tui/model/thread.js';
import { lineCells } from '../src/tui/model/cells.js';
import { turns } from '@ledge/ui/thread/turns';

// docs/mockups/ledge-pasted-text.md §2 (`ledge tui`) and §4. Sample text invented.
const AT = '2026-12-18T09:56:00.000Z';
const text = (lines: { text: string }[][]) => lines.map(l => l.map(s => s.text).join(''));
const o = { t: fr, g: glyphsFor({}), now: Date.parse(AT), width: 80, diffs: false, unfolded: false };
const paste = (body: string) => `<pasted_content id="p1">\n${body}\n</pasted_content id="p1">`;
const prompt = (t: string, id = 'u1'): Extract<ThreadItem, { kind: 'prompt' }> => ({ kind: 'prompt', id, at: AT, turn: 1, text: t });
const local = (iso: string) => { const d = new Date(iso); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const LOG = 'error: relay build failed\n  at step 3 (build.mjs:12)\n# not a heading';

describe('a paste in a prompt, in ledge tui', () => {
  it('the typed words stay text; the paste runs along a coral rule under « collé · N lignes », its lines as they are', () => {
    const lines = threadLines([prompt(`Ce message sort au **build**, tu vois ?\n${paste(LOG)}\nJe n'ai rien touché.`)], o);
    expect(text(lines)).toEqual([
      `Vous  ${local(AT)}`,
      '  Ce message sort au build, tu vois ?',
      '  │ collé · 3 lignes',
      '  │ error: relay build failed',
      '  │   at step 3 (build.mjs:12)',
      '  │ # not a heading',
      '  Je n\'ai rien touché.'
    ]);
    // The rule has the colour of « Vous »; the raw tags never show.
    expect(lines[2]![0]!.color).toBe(lines[0]![0]!.color);
    expect(text(lines).join('\n')).not.toContain('pasted_content');
  });

  it('a prompt that is only a paste is only the block; one line says « 1 ligne »; a blank line keeps its rule', () => {
    expect(text(threadLines([prompt(paste('un\n\ndeux'))], o)).slice(1)).toEqual(['  │ collé · 3 lignes', '  │ un', '  │', '  │ deux']);
    expect(text(threadLines([prompt(paste('seul'))], o))[1]).toBe('  │ collé · 1 ligne');
  });

  it('a long line goes on under ↪, broken at a space, within the width', () => {
    const long = Array.from({ length: 30 }, (_, i) => `mot${i}`).join(' ');
    const lines = threadLines([prompt(paste(long))], o);
    const shown = text(lines).slice(2);
    expect(shown.length).toBeGreaterThan(1);
    expect(shown[0]!.startsWith('  │ mot0 ')).toBe(true);
    expect(shown.slice(1).every(l => l.startsWith('  │ ↪ '))).toBe(true);
    expect(lines.every(l => lineCells(l) <= 80)).toBe(true);
    expect(shown.map(l => l.replace(/^ {2}│ (↪ )?/, '')).join(' ')).toBe(long);
  });

  it('past 8 lines: the first 5, then « … N lignes de plus · espace déplier »; unfolded, all of them', () => {
    const body = Array.from({ length: 34 }, (_, i) => `ligne ${i + 1}`).join('\n');
    const folded = text(threadLines([prompt(paste(body))], o)).slice(1);
    expect(folded).toEqual(['  │ collé · 34 lignes', ...[1, 2, 3, 4, 5].map(i => `  │ ligne ${i}`), '  │ … 29 lignes de plus · espace déplier']);
    const open = text(threadLines([prompt(paste(body))], { ...o, unfolded: true })).slice(1);
    expect(open).toHaveLength(35);
    expect(open.at(-1)).toBe('  │ ligne 34');
    // 8 lines exactly stay whole.
    expect(text(threadLines([prompt(paste(body.split('\n').slice(0, 8).join('\n')))], o))).toHaveLength(10);
  });

  it('several pastes: a block each, each folded for its own', () => {
    const many = Array.from({ length: 10 }, (_, i) => `b${i}`).join('\n');
    const lines = text(threadLines([prompt(`Compare\n${paste('{ "a": 1 }')}\navec\n${paste(many)}`)], o)).slice(1);
    expect(lines).toEqual(['  Compare', '  │ collé · 1 ligne', '  │ { "a": 1 }', '  avec', '  │ collé · 10 lignes', ...[0, 1, 2, 3, 4].map(i => `  │ b${i}`), '  │ … 5 lignes de plus · espace déplier']);
  });

  it('a paste whose end never came says only « collé »', () => {
    expect(text(threadLines([prompt('Regarde\n<pasted_content id="p1">\nune\ndeux')], o)).slice(1)).toEqual(['  Regarde', '  │ collé', '  │ une', '  │ deux']);
  });

  it('in English: « pasted · N lines », « … N more lines · space unfolds »', () => {
    const body = Array.from({ length: 9 }, (_, i) => `l${i}`).join('\n');
    const lines = text(threadLines([prompt(paste(body))], { ...o, t: en }));
    expect(lines[1]).toBe('  │ pasted · 9 lines');
    expect(lines.at(-1)).toBe('  │ … 4 more lines · space unfolds');
  });

  it('a blank paste beside typed words goes; a prompt that is only one is the rule and « collé · vide » (§5 bis)', () => {
    for (const body of ['', '  \n\t']) {
      expect(text(threadLines([prompt(`avant\n${paste(body)}\naprès`)], o))).toEqual([`Vous  ${local(AT)}`, '  avant', '  après']);
      expect(text(threadLines([prompt(paste(body))], o))).toEqual([`Vous  ${local(AT)}`, '  │ collé · vide']);
    }
    expect(text(threadLines([prompt(paste(''))], { ...o, t: en }))[1]).toBe('  │ pasted · empty');
    expect(text([foldedLine(turns([prompt(paste(''))])[0]!, o)])[0]).toContain('[collé · vide]');
  });

  it('a paste cut before any line is « collé » alone, never « collé · vide » (review 001af7e2)', () => {
    const items = [prompt('<pasted_content id="p1">\n\n\n')];
    expect(text(threadLines(items, o)).slice(1)).toEqual(['  │ collé']);
    expect(text([foldedLine(turns(items)[0]!, o)])[0]).toContain('[collé]');
  });

  it('a prompt with no paste renders as before', () => {
    expect(text(threadLines([prompt('Corrige **le** test')], o))).toEqual([`Vous  ${local(AT)}`, '  Corrige le test']);
  });

  it('a folded exchange\'s line shows each paste as [collé · N lignes]', () => {
    const items: ThreadItem[] = [prompt(`Ce message sort au build, tu vois ?\n${paste(LOG)}\nJe n'ai rien touché`), { kind: 'reply', id: 'r1', at: AT, turn: 1, text: 'Il vient du relais.' }];
    const line = text([foldedLine(turns(items)[0]!, o)])[0]!;
    expect(line).toContain('Ce message sort au build, tu vois ? [collé · 3 lignes] Je n\'ai rien touché · 0 action · Il vient du relais.');
    expect(line).not.toContain('pasted_content');
    expect(text([foldedLine(turns([{ ...items[0]!, text: paste('x') } as ThreadItem])[0]!, { ...o, t: en })])[0]).toContain('[pasted · 1 line]');
  });
});
