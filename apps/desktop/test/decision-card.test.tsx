import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import type { ThreadItem } from '@ledge/protocol';
import { fr } from '../src/i18n/fr';
import { boot, closeDaemons, listSessions, ottoThread } from './helpers';

// Issue #64, lot 1: the decision card in the thread (docs/mockups/ledge-decision-mode.md §1).
afterEach(async () => { cleanup(); localStorage.clear(); await closeDaemons(); });

type Permission = Extract<ThreadItem, { kind: 'permission' }>;
const at = (s: number) => new Date(Date.now() - 30_000 + s * 1000).toISOString();
const ask = (id: string, s: number, extra: Partial<Permission>): ThreadItem =>
  ({ kind: 'permission', id, at: at(s), turn: 2, tool: 'Bash', text: 'npm test', ...extra }) as ThreadItem;
const card = (id: string) => document.querySelector<HTMLElement>(`.decision-row[data-permission="${id}"] .dc-card`)!;

async function open(items: ThreadItem[]) {
  const { d, user } = await boot({ sessions: listSessions(), list: true });
  d.thread('otto', [...ottoThread(), ...items]);
  await user.click(screen.getByRole('button', { name: /^Otto,/ }));
  await screen.findByText('Corrige-les');
  return { d, user };
}

describe('the decision card', () => {
  it('says what was decided, on what and from where; an older decision names no origin', async () => {
    await open([
      ask('a', 1, { decision: 'always', by: { kind: 'device', id: 'dev-1', name: 'iPhone de Sam' } }),
      ask('b', 2, { decision: 'always', tool: 'Edit', text: 'src/App.tsx', by: { kind: 'pc' } }),
      ask('c', 3, { decision: 'accept' })
    ]);
    expect(card('a').querySelector('.dc-head')).toHaveTextContent('Always allowed· a command· from iPhone de Sam');
    expect(card('a').querySelector('.dc-scope')).toHaveTextContent('In this project: for its next sessions too');
    expect(card('a')).toHaveAttribute('data-tone', 'ok');
    expect(card('b').querySelector('.dc-head')).toHaveTextContent('Always allowed· an edit· from this PC');
    expect(card('b').querySelector('.dc-scope')).toHaveTextContent('For this session: Otto will not ask again for edits');
    expect(card('c').querySelector('.dc-head')).toHaveTextContent(/^Allowed· a command$/);
  });

  it('a refusal shows the note the agent read, and the prompt that carried it draws no bubble', async () => {
    await open([
      ask('n', 1, { decision: 'deny', note: 'Pas sur main', by: { kind: 'pc' } }),
      { kind: 'prompt', id: 'prompt-note', at: at(2), turn: 3, text: 'Pas sur main', noteOf: 'n' },
      { kind: 'reply', id: 'reply-note', at: at(3), turn: 3, text: 'Je crée une branche.' }
    ]);
    expect(card('n')).toHaveAttribute('data-tone', 'bad');
    expect(card('n').querySelector('.dc-note')).toHaveTextContent('Your note, read by OttoPas sur main');
    expect(card('n').querySelector('.dc-foot')).toBeNull();
    expect(await screen.findByText('Je crée une branche.')).toBeVisible();
    // The note is on the card only: no bubble repeats it, and the reply joins the refusal's exchange.
    expect(screen.getAllByText('Pas sur main')).toHaveLength(1);
    expect(screen.getByText('Je crée une branche.').closest('.cw-turn')).toBe(card('n').closest('.cw-turn'));
  });

  it('a request answered in the terminal is a grey card with no origin and no scope', async () => {
    await open([ask('t', 1, { terminal: true })]);
    expect(card('t').querySelector('.dc-head')).toHaveTextContent(/^Answered in the terminal· a command$/);
    expect(card('t')).toHaveAttribute('data-tone', 'none');
    expect(card('t').querySelector('.dc-foot')).toBeNull();
  });

  it('a long request folds to two lines behind « Show all »', async () => {
    const { user } = await open([ask('l', 1, { decision: 'accept', text: `npm run build && ${'x'.repeat(120)}` })]);
    const text = card('l').querySelector('.dc-text')!;
    expect(text).toHaveClass('folded');
    await user.click(screen.getByRole('button', { name: 'Show all' }));
    expect(text).not.toHaveClass('folded');
    await user.click(screen.getByRole('button', { name: 'Fold' }));
    expect(text).toHaveClass('folded');
  });

  it('« See the result → » brings the action that ran into view and lights it; none on a refusal or an unknown action', async () => {
    const { user } = await open([
      ask('r', 1, { decision: 'accept', toolId: 't4' }),
      ask('x', 2, { decision: 'accept', toolId: 'not-in-thread' }),
      ask('d', 3, { decision: 'deny', toolId: 't4' })
    ]);
    expect(card('x').querySelector('.dc-link')).toBeNull();
    expect(card('d').querySelector('.dc-link')).toBeNull();
    await user.click(card('r').querySelector<HTMLElement>('.dc-link')!);
    await waitFor(() => expect(document.querySelector('[data-tool="t4"]')).toHaveClass('flash'));
  });

  it('the French texts are the sheet\'s', () => {
    const c = fr.session.thread.card;
    expect([c.fromDevice('iPhone de Sam'), c.scope.session('Nova'), c.scope.auto('Ivo'), c.note('Rex'), c.result]).toEqual([
      'depuis iPhone de Sam', 'Pour cette session : Nova ne redemandera pas', 'Toute la session de Ivo est passée en mode auto',
      'Votre note, lue par Rex', 'Voir le résultat →'
    ]);
  });
});
