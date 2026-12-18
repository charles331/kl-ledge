import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ThreadItem } from '@ledge/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { copyFor } from '../../src/copy';
import { Thread } from '../../src/screens/Thread';
import { session } from '../model/fixtures';
import { snapshot } from '../state/helpers';
import { setup } from './setup';

// Text pasted in the person's prompt (docs/mockups/ledge-pasted-text.md §2): the typed words stay plain text, each paste is a
// block « Collé · N lignes », folded to its first 5 lines past 8 lines or 800 characters; a paste the PC cut says « Collé ».

const AT = '2026-10-14T10:00:00.000Z';
const prompt = (text: string): ThreadItem => ({ kind: 'prompt', id: 'p1', at: AT, turn: 1, text });
const paste = (body: string) => `<pasted_content id="p1">\n${body}\n</pasted_content id="p1">`;
const lines = (n: number) => Array.from({ length: n }, (_, i) => `ligne ${i + 1}`).join('\n');

function opened(text: string, cut: string[] = []) {
  const t = setup();
  t.deliver(snapshot([session('a', { name: 'Kai', topic: 'Inbox mobile' })]));
  render(<Thread store={t.store} sessionId="a" storage={t.storage} />);
  act(() => t.deliver({ type: 'session.thread', id: 'a', items: [prompt(text)], cut, more: false }));
}
afterEach(cleanup);

describe('pasted text in the person bubble', () => {
  it('a prompt with no paste stays the plain bubble', () => {
    opened('Corrige le lien');
    expect(screen.getByText('Corrige le lien')).toHaveClass('whitespace-pre-wrap');
    expect(document.querySelector('.pa-block')).toBeNull();
  });

  it('typed words stay text and each paste is a labelled mono block, in its place, without its tags', () => {
    opened(`Voici l'erreur :\n${paste('TypeError: x is undefined\n  at push (relay.ts:12)\n  at main')}\nPourquoi ?`);
    const bubble = document.querySelector('.pa-me')!;
    expect([...bubble.children].map(c => c.className)).toEqual(['pa-typed', 'pa-block', 'pa-typed']);
    expect(bubble.textContent).not.toContain('pasted_content');
    const block = screen.getByRole('region', { name: 'Texte collé, 3 lignes' });
    expect(within(block).getByText('Collé · 3 lignes')).toBeInTheDocument();
    expect(block.querySelector('pre')).toHaveTextContent('TypeError: x is undefined');
    expect(screen.queryByRole('button', { name: 'Tout afficher' })).toBeNull();
  });

  it('past 8 lines a paste is folded with « Tout afficher », which unfolds it and becomes « Replier »', () => {
    opened(paste(lines(9)));
    const pre = document.querySelector('.pa-text')!;
    expect(pre).toHaveClass('folded');
    fireEvent.click(screen.getByRole('button', { name: 'Tout afficher' }));
    expect(pre).not.toHaveClass('folded');
    expect(screen.getByRole('button', { name: 'Replier' })).toHaveAttribute('aria-expanded', 'true');
  });

  it('8 lines stay open; 800 characters on one line fold', () => {
    opened(paste(lines(8)));
    expect(document.querySelector('.pa-text')).not.toHaveClass('folded');
    cleanup();
    opened(paste('x'.repeat(801)));
    expect(document.querySelector('.pa-text')).toHaveClass('folded');
  });

  it('a paste the PC cut is « Collé » with no count, folded, and « Message raccourci » follows the bubble', () => {
    opened(`Regarde :\n<pasted_content id="p1">\n${lines(30)}`, ['p1']);
    const block = document.querySelector('.pa-block')!;
    expect(block.querySelector('.pa-label')).toHaveTextContent(/^Collé$/);
    // Its screen-reader name tells no count either: the PC kept only part of it (review b2efaa09).
    expect(block).toBe(screen.getByRole('region', { name: 'Texte collé' }));
    expect(block.querySelector('.pa-text')).toHaveClass('folded');
    expect(screen.getByText('Message raccourci')).toBeInTheDocument();
  });

  it('a blank or empty paste beside typed words shows neither a block nor its tags (review b2efaa09)', () => {
    for (const body of ['', '  \n\t']) {
      opened(`avant\n${paste(body)}\naprès`);
      const bubble = document.querySelector('.pa-me')!;
      expect([...bubble.children].map(c => c.textContent)).toEqual(['avant', 'après']);
      expect(document.body.textContent).not.toContain('pasted_content');
      cleanup();
      opened(paste(body));
      expect(document.body.textContent).not.toContain('pasted_content');
      // Only a blank paste: the block with its label alone, « Collé · vide », no text and no button (sheet §5 bis).
      const block = screen.getByRole('region', { name: 'Texte collé, vide' });
      expect(block).toHaveTextContent(/^Collé · vide$/);
      expect(block.querySelector('pre')).toBeNull();
      expect(screen.queryByRole('button', { name: 'Tout afficher' })).toBeNull();
      expect(document.querySelector('.pa-me')).not.toHaveClass('w-[94%]');
      cleanup();
    }
    const w = copyFor('en').thread.pasted;
    expect([w.empty, w.ariaEmpty]).toEqual(['Pasted · empty', 'Pasted text, empty']);
  });

  it('a paste the PC cut before any line is « Collé » alone, not « Collé · vide » (review 001af7e2)', () => {
    opened(`<pasted_content id="p1">\n${'\n'.repeat(40)}`, ['p1']);
    const block = screen.getByRole('region', { name: 'Texte collé' });
    expect(block.querySelector('.pa-label')).toHaveTextContent(/^Collé$/);
    expect(block.querySelector('pre')).toBeNull();
    expect(document.body.textContent).not.toContain('vide');
    expect(screen.getByText('Message raccourci')).toBeInTheDocument();
  });

  it('has its English words', () => {
    const w = copyFor('en').thread.pasted;
    expect([w.label(1), w.label(12), w.labelCut, w.aria(3), w.ariaCut, w.showAll, w.fold]).toEqual(['Pasted · 1 line', 'Pasted · 12 lines', 'Pasted', 'Pasted text, 3 lines', 'Pasted text', 'Show all', 'Fold']);
    expect(copyFor('fr').thread.pasted.ariaCut).toBe('Texte collé');
    expect(copyFor('fr').thread.pasted.label(1)).toBe('Collé · 1 ligne');
  });
});
