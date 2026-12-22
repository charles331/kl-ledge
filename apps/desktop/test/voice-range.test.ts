import { describe, expect, it } from 'vitest';
import { cancelRange, fill, openRange, rebase } from '../src/voice/range';

describe('dictation range', () => {
  it('fill adds a space after a word', () => {
    expect(fill(openRange('Bonjour', 7, 7), 'relance').value).toBe('Bonjour relance');
  });

  it('adds no space at the start or after whitespace', () => {
    expect(fill(openRange('', 0, 0), 'relance').value).toBe('relance');
    expect(fill(openRange('Bonjour ', 8, 8), 'relance').value).toBe('Bonjour relance');
    expect(fill(openRange('a\n', 2, 2), ' relance ')).toEqual({ value: 'a\nrelance', caret: 9 });
  });

  it('selected text is replaced', () => {
    const r = openRange('Relance le build stp', 8, 16);
    expect(fill(r, 'les tests')).toEqual({ value: 'Relance les tests stp', caret: 17 });
    expect(cancelRange(r)).toBe('Relance le build stp');
  });

  it('the caret follows the text, with what came after kept', () => {
    expect(fill(openRange('ab cd', 2, 2), 'x')).toEqual({ value: 'ab x cd', caret: 4 });
  });

  it('keeps an edit made before or after the range', () => {
    const r = openRange('Bonjour', 7, 7);
    const written = fill(r, 'rel').value;
    const typedBefore = rebase(r, written, `Oh ${written}`);
    expect(fill(typedBefore, 'relance').value).toBe('Oh Bonjour relance');
    expect(cancelRange(typedBefore)).toBe('Oh Bonjour');
    const typedAfter = rebase(r, written, `${written}!`);
    expect(fill(typedAfter, 'relance').value).toBe('Bonjour relance!');
  });

  it('text typed inside the range is the dictation’s', () => {
    const r = openRange('A  B', 2, 2);
    const written = fill(r, 'xy').value;
    expect(written).toBe('A xy B');
    const back = rebase(r, written, 'A xqy B');
    expect(fill(back, 'xyz').value).toBe('A xyz B');
  });
});
