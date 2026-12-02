import { describe, expect, it } from 'vitest';
import { fr } from '../src/i18n/fr';
import { en } from '../src/i18n/en';

/** Every string a message table can show: values, and what its functions return for dummy arguments. */
function allStrings(node: unknown, out: string[] = []): string[] {
  if (typeof node === 'string') out.push(node);
  else if (typeof node === 'function') {
    try { const r = (node as (...a: unknown[]) => unknown)('x', 1); if (typeof r === 'string') out.push(r); else if (r && typeof r === 'object') allStrings(r, out); } catch { /* not a text function */ }
  } else if (node && typeof node === 'object') for (const v of Object.values(node)) allStrings(v, out);
  return out;
}
const words = (lang: 'fr' | 'en') => allStrings(({ fr, en })[lang]).join('\n');

// Guillaume's choice of 2026-12-02: the window at the top of the screen is the island in every visible text, as on the site.
// « notch » / « cran » keeps only its other meaning, a mouse wheel's step (the terminal's scrolling setting).
describe('the island is called the island', () => {
  it('never says encoche or notch any more, except for a mouse wheel', () => {
    expect(words('fr')).not.toMatch(/encoche/i);
    expect(words('en').replace(/\b(lines?|one line (less|more)) per notch\b/gi, '')).not.toMatch(/\bnotch/i);
  });
  it('names the island in each language', () => {
    expect(words('fr')).toMatch(/\bîle\b|l’île/i);
    expect(words('en')).toMatch(/\bisland\b/i);
  });
});
