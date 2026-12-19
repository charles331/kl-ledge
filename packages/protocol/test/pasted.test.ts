import { describe, expect, it } from 'vitest';
import { cleanTopic, hasPaste, parseRigPrompt, pastedParts, pasteFolds, promptOneLine, topicSource } from '../src/index.js';

// docs/mockups/ledge-pasted-text.md §7. Sample text invented.
const ID = 'a1b2c3';
const paste = (body: string, id = ID) => `<pasted_content id="${id}">\n${body}\n</pasted_content id="${id}">`;
const tag = (n: number) => `collé · ${n} lignes`;

describe('pastedParts: a prompt split into what was typed and what was pasted', () => {
  it('a prompt with no paste is one typed part, as it was', () => {
    expect(pastedParts('Corrige le test\n\nmerci')).toEqual([{ kind: 'typed', text: 'Corrige le test\n\nmerci' }]);
    expect(pastedParts('  \n')).toEqual([]);
  });

  it('typed words before and after a paste stay typed, at their place; blank lines at each part\'s ends go', () => {
    const prompt = `Ce message sort au build du relais :\n\n${paste('\nError: relay build failed\n  at step 3\n\n')}\n\nTu vois d'où il vient ?`;
    expect(pastedParts(prompt)).toEqual([
      { kind: 'typed', text: 'Ce message sort au build du relais :' },
      { kind: 'pasted', text: 'Error: relay build failed\n  at step 3', lines: 2 },
      { kind: 'typed', text: 'Tu vois d\'où il vient ?' }
    ]);
  });

  it('several pastes with the same id (Claude Code repeats it in a session) are a part each', () => {
    const prompt = `Compare\n${paste('{ "a": 1 }')}\navec\n${paste('{ "a": 2 }\n{ "b": 3 }')}`;
    expect(pastedParts(prompt).map(p => [p.kind, p.kind === 'pasted' ? p.lines : p.text])).toEqual([
      ['typed', 'Compare'], ['pasted', 1], ['typed', 'avec'], ['pasted', 2]
    ]);
  });

  it('a prompt that is only a paste is that paste; its lines keep their indentation, a # or * stays a character', () => {
    expect(pastedParts(paste('# Titre\n  * point\n\tfin'))).toEqual([{ kind: 'pasted', text: '# Titre\n  * point\n\tfin', lines: 3 }]);
  });

  it('a paste whose closing line never came runs to the end and is cut; a lone closing line is dropped', () => {
    expect(pastedParts(`Regarde\n<pasted_content id="${ID}">\nligne 1\nligne 2`)).toEqual([
      { kind: 'typed', text: 'Regarde' }, { kind: 'pasted', text: 'ligne 1\nligne 2', lines: 2, cut: true }
    ]);
    expect(pastedParts(`avant\n</pasted_content id="${ID}">\naprès`)).toEqual([{ kind: 'typed', text: 'avant\naprès' }]);
  });

  it('a tag inside a line is text; a tag alone on its line with spaces around, or with CRLF, is a tag', () => {
    expect(pastedParts('écris <pasted_content id="x"> dans la doc')).toEqual([{ kind: 'typed', text: 'écris <pasted_content id="x"> dans la doc' }]);
    expect(pastedParts(`  <pasted_content id="x">  \r\nun\r\n</pasted_content id="x">\r\n`)).toEqual([{ kind: 'pasted', text: 'un', lines: 1 }]);
  });

  it('a blank or empty paste beside typed words leaves no part; a prompt that is only one is one empty paste (§5 bis)', () => {
    for (const body of ['', '\n  \n\t']) {
      const p = `<pasted_content id="${ID}">\n${body}\n</pasted_content id="${ID}">`;
      expect(hasPaste(`avant\n${p}\naprès`)).toBe(true);
      expect(pastedParts(`avant\n${p}\naprès`)).toEqual([{ kind: 'typed', text: 'avant' }, { kind: 'typed', text: 'après' }]);
      expect(hasPaste(p)).toBe(true);
      expect(pastedParts(p)).toEqual([{ kind: 'pasted', text: '', lines: 0 }]);
      expect(pastedParts(`${p}\n${p}`)).toEqual([{ kind: 'pasted', text: '', lines: 0 }]);
      expect(cleanTopic(`${p}\nCorrige ça`)).toBe('Corrige ça');
      expect(cleanTopic(p)).toBe('');
    }
    expect(hasPaste('Corrige le test')).toBe(false);
    expect(hasPaste('écris <pasted_content id="x"> dans la doc')).toBe(false);
  });

  it('a paste cut before any non-blank line is kept, cut and lineless: never said empty (review 001af7e2)', () => {
    const open = `<pasted_content id="${ID}">\n`;
    expect(pastedParts(`${open}${'\n'.repeat(50)}`)).toEqual([{ kind: 'pasted', text: '', lines: 0, cut: true }]);
    expect(pastedParts(`Regarde\n${open}  \n`)).toEqual([{ kind: 'typed', text: 'Regarde' }, { kind: 'pasted', text: '', lines: 0, cut: true }]);
    expect(promptOneLine(`${open}\n`, (n, cut) => (cut ? 'collé' : tag(n)))).toBe('[collé]');
  });

  it('an OpenRig envelope prompt is still read by parseRigPrompt first, as today', () => {
    const rig = `<pasted_content id="${ID}">\nFrom: pilot-lead@ledge-dev\nTo: dev-back@ledge-dev\nSent: 12-18 10:04Z\n---\nBonjour\n---\n</pasted_content id="${ID}">`;
    expect(parseRigPrompt(rig, '2026-12-18T10:04:00.000Z')).not.toBeNull();
  });
});

describe('folding, one line and the topic', () => {
  it('a paste folds past 8 lines or 800 characters', () => {
    expect(pasteFolds({ text: 'x', lines: 8 })).toBe(false);
    expect(pasteFolds({ text: 'x', lines: 9 })).toBe(true);
    expect(pasteFolds({ text: 'x'.repeat(801), lines: 1 })).toBe(true);
  });

  it('a folded exchange\'s line shows each paste as [collé · N lignes]', () => {
    expect(promptOneLine(`Ce message sort au build ?\n${paste('a\nb\nc')}\nJe n'ai rien  touché`, tag)).toBe('Ce message sort au build ? [collé · 3 lignes] Je n\'ai rien touché');
  });

  it('the topic comes from the typed words, else from the paste\'s first line; never from a tag', () => {
    expect(topicSource(`${paste('log')}\nPourquoi ça casse ?`)).toBe('Pourquoi ça casse ?');
    expect(cleanTopic(paste('\nRésumé de la réunion produit : priorités de janvier\n- point 1'))).toBe('Résumé de la réunion produit : priorités de janvier');
    expect(cleanTopic(`${paste('x')}\n  Corrige   le build`)).toBe('Corrige le build');
    expect(cleanTopic('Sans collage\nsuite')).toBe('Sans collage');
  });
});
