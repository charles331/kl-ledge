import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { DaemonClient } from '@ledge/fleet';
import type { ThreadItem } from '@ledge/protocol';
import { fakeSession, T0 } from '@ledge/fleet/test/mockDaemon';
import { LangProvider } from '../src/i18n/lang';
import { exchanges } from '../src/session/exchanges';
import { Thread } from '../src/session/Thread';

// Text pasted in the person's prompt (docs/mockups/ledge-pasted-text.md §1): the typed words stay plain text, each paste is a
// block « Collé · N lignes », folded to its first 5 lines past 8 lines or 800 characters.

const at = (s: number) => new Date(Date.parse(T0) + s * 1000).toISOString();
const client = {
  send: () => {}, onMessage: () => () => {},
  fleet: { machines: () => [{ id: 'local', daemon: { version: '1', install: 'npm', systemd: true } }], subscribe: () => () => {}, contextNear: () => 0.8 }
} as unknown as DaemonClient;
const paste = (body: string) => `<pasted_content id="p1">\n${body}\n</pasted_content id="p1">`;
const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}`).join('\n');

function shown(text: string, lang: 'en' | 'fr' = 'en') {
  const items: ThreadItem[] = [{ kind: 'prompt', id: 'p', at: at(0), turn: 1, text }, { kind: 'reply', id: 't', at: at(5), turn: 1, text: 'Done.' }];
  const session = fakeSession('rex', { name: 'Rex', cwd: '/w/ledge', state: 'idle' });
  render(
    <LangProvider lang={lang}>
      <Thread client={client} session={session} helper={null} items={items} xs={exchanges(items)} now={Date.parse(T0) + 60_000} unread={null} since=""
        dispatch={() => {}} flash={null} onChange={() => {}} onDocument={() => {}} planOpen={null} onPlan={() => {}} convOpen={null} onTerminal={() => {}} />
    </LangProvider>
  );
  return userEvent.setup();
}
afterEach(cleanup);

describe('pasted text in the person bubble', () => {
  it('a prompt with no paste stays one plain paragraph', () => {
    shown('Look at the push service');
    const bubble = document.querySelector('.cw-bubble')!;
    expect(bubble.tagName).toBe('P');
    expect(bubble).toHaveTextContent('Look at the push service');
    expect(document.querySelector('.pa-block')).toBeNull();
  });

  it('typed words stay text and each paste is a labelled mono block, in its place, without its tags', () => {
    shown(`Here is the error:\n${paste('TypeError: x is undefined\n  at push (relay.ts:12)\n  at main')}\nWhy?\n${paste('{"ok":false}')}`);
    const bubble = document.querySelector('.cw-bubble.pa-bubble')!;
    expect([...bubble.children].map(c => c.className)).toEqual(['pa-typed', 'pa-block', 'pa-typed', 'pa-block']);
    expect(bubble.textContent).not.toContain('pasted_content');
    const [first, second] = screen.getAllByRole('region');
    expect(first).toHaveAccessibleName('Pasted text, 3 lines');
    expect(within(first!).getByText('Pasted · 3 lines')).toBeInTheDocument();
    expect(first!.querySelector('pre')).toHaveTextContent('TypeError: x is undefined');
    expect(second).toHaveAccessibleName('Pasted text, 1 line');
    expect(screen.queryByRole('button', { name: 'Show all' })).toBeNull();
  });

  it('past 8 lines a paste is folded with « Show all », which unfolds it and becomes « Fold »', async () => {
    const user = shown(paste(lines(9)));
    const pre = document.querySelector('.pa-text')!;
    expect(pre).toHaveClass('folded');
    await user.click(screen.getByRole('button', { name: 'Show all' }));
    expect(pre).not.toHaveClass('folded');
    expect(screen.getByRole('button', { name: 'Fold' })).toHaveAttribute('aria-expanded', 'true');
  });

  it('8 lines stay open; 800 characters on few lines fold', () => {
    shown(paste(lines(8)));
    expect(document.querySelector('.pa-text')).not.toHaveClass('folded');
    cleanup();
    shown(paste('x'.repeat(801)));
    expect(document.querySelector('.pa-text')).toHaveClass('folded');
  });

  it('a blank or empty paste beside typed words shows neither a block nor its tags (review b2efaa09)', () => {
    for (const body of ['', '  \n\t']) {
      shown(`before\n${paste(body)}\nafter`);
      const bubble = document.querySelector('.cw-bubble')!;
      expect([...bubble.children].map(c => c.textContent)).toEqual(['before', 'after']);
      expect(bubble.textContent).not.toContain('pasted_content');
      expect(document.querySelector('.pa-block')).toBeNull();
      cleanup();
      shown(paste(body));
      // Only a blank paste: the block with its label alone, « Pasted · empty », no text and no button (sheet §5 bis).
      const block = screen.getByRole('region', { name: 'Pasted text, empty' });
      expect(block).toHaveTextContent(/^Pasted · empty$/);
      expect(block.querySelector('pre')).toBeNull();
      expect(screen.queryByRole('button', { name: 'Show all' })).toBeNull();
      expect(document.querySelector('.cw-bubble')!.textContent).not.toContain('pasted_content');
      cleanup();
    }
    shown(paste(''), 'fr');
    expect(screen.getByRole('region', { name: 'Texte collé, vide' })).toHaveTextContent(/^Collé · vide$/);
  });

  it('a paste whose end never came, before any line, is « Pasted » alone, never empty (review 001af7e2)', () => {
    shown('<pasted_content id="p1">\n\n\n');
    const block = screen.getByRole('region', { name: 'Pasted text' });
    expect(block).toHaveTextContent(/^Pasted$/);
    expect(block.querySelector('pre')).toBeNull();
  });

  it('says it in French', () => {
    shown(paste(lines(12)), 'fr');
    expect(screen.getByText('Collé · 12 lignes')).toBeInTheDocument();
    expect(screen.getByRole('region')).toHaveAccessibleName('Texte collé, 12 lignes');
    expect(screen.getByRole('button', { name: 'Tout afficher' })).toBeInTheDocument();
  });
});
