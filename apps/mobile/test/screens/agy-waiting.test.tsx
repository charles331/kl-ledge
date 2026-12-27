import { act, fireEvent, render, screen } from '@testing-library/react';
import type { PhonePending, PhoneServerMessage, PhoneSession } from '@ledge/protocol';
import { describe, expect, it } from 'vitest';
import { attentionOf } from '../../src/model/rigs';
import { dotOf, rowLine } from '../../src/model/sessions';
import { RequestDetail } from '../../src/screens/RequestDetail';
import { Thread } from '../../src/screens/Thread';
import { pending, session } from '../model/fixtures';
import { snapshot } from '../state/helpers';
import { setup } from './setup';

const unread = (text: string, asks: 'permission' | 'question' = 'permission', extra: Partial<PhonePending> = {}) =>
  pending({ kind: 'question', text, source: 'pane', risk: 'high', riskReason: 'unknown', noAlways: true, noNote: true, terminal: { why: 'unread', asks, alert: 'a1' }, ...extra });
const cut = pending({ text: 'date\n⋯ (26 lines hidden)\necho end', source: 'pane', risk: 'high', riskReason: 'unknown', terminal: { why: 'cut', asks: 'permission', hidden: 26 } });
const nova = (p: PhonePending, extra: Partial<PhoneSession> = {}) =>
  session('a', { name: 'Nova', tool: 'agy', topic: 'Audit', repo: 'boutique', state: p.terminal?.asks === 'question' ? 'waiting_input' : 'waiting_permission', pending: p, ...extra });
const withPc = (s: PhoneSession, daemon: object): PhoneServerMessage => {
  const m = snapshot([s]) as Extract<PhoneServerMessage, { type: 'snapshot' }>;
  return { ...m, daemon: { ...m.daemon, ...daemon } };
};
const request = (p: PhonePending, daemon: object = { terminal: true, terminalInput: true }) => {
  const t = setup();
  t.deliver(withPc(nova(p), daemon));
  render(<RequestDetail store={t.store} sessionId="a" requestKey={p.key} />);
  return t;
};
const answers = (t: ReturnType<typeof setup>) => t.sent.filter(m => m.type === 'session.decide' || m.type === 'session.reply' || m.type === 'session.answer');

/** docs/mockups/ledge-agy-waiting.html, the phone. */
describe('a request of agy’s the PC did not read whole', () => {
  it('its card at the thread’s foot: who waits, what agy announced, why, and one way: the terminal', () => {
    const t = setup();
    t.deliver(withPc(nova(unread('Approve McpTool')), { terminal: true }));
    render(<Thread store={t.store} sessionId="a" storage={t.storage} />);
    act(() => t.deliver({ type: 'session.thread', id: 'a', items: [], cut: [], more: false }));
    const card = screen.getByRole('article', { name: 'Autorisation de Nova, boutique' });
    expect(card).toHaveTextContent('Nova attend ton accord');
    expect(card).toHaveTextContent('Approve McpTool');
    expect(card).toHaveTextContent('Ledge n’a pas pu lire toute la demande. Réponds dans le terminal.');
    expect(screen.getByRole('link', { name: 'Ouvrir le terminal' })).toHaveAttribute('href', '#/terminal/a');
    expect(card.querySelectorAll('button')).toHaveLength(0);
  });

  it('a cut command\'s card: the lines read in their blocks, the gap between them, no answer', () => {
    const t = setup();
    t.deliver(withPc(nova(cut), { terminal: true }));
    render(<Thread store={t.store} sessionId="a" storage={t.storage} />);
    act(() => t.deliver({ type: 'session.thread', id: 'a', items: [], cut: [], more: false }));
    const card = screen.getByRole('article', { name: 'Autorisation de Nova, boutique' });
    expect([...card.querySelectorAll('code')].map(x => x.textContent)).toEqual(['date', 'echo end']);
    expect(card).toHaveTextContent('date⋯ 26 lignes cachéesecho end');
    expect(card.querySelectorAll('button')).toHaveLength(0);
  });

  it('the list says it as any approval or question', () => {
    expect([dotOf(nova(unread('X'))), dotOf(nova(unread('X', 'question')))]).toEqual(['perm', 'ask']);
    expect(rowLine(nova(unread('X')), 'all')).toBe('autorisation demandée');
    expect(attentionOf('r', [nova(unread('X'), { rig: { name: 'r' } })], null)).toEqual({ perm: 1, ask: 0 });
  });

  it('opened: the announced text, no answer; the alert is hidden with its id', () => {
    const t = request(unread('Approve McpTool'));
    expect(screen.getByRole('heading', { name: 'Nova attend ton accord' })).toBeInTheDocument();
    expect(screen.getByText('agy annonce')).toBeInTheDocument();
    expect(screen.getByText('Dans le terminal, touche « Prendre la main » pour répondre d’ici.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Autoriser|Refuser|Envoyer/ })).toBeNull();
    expect(screen.queryByText('Impact élevé')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Masquer cette alerte' }));
    expect(t.of('session.alert.hide')).toEqual([{ type: 'session.alert.hide', op: expect.any(String), id: 'a', alert: 'a1' }]);
    expect(answers(t)).toEqual([]);
  });

  it('a question without a text says it could not be read, and what this PC lets the phone do', () => {
    request(unread('', 'question', { terminal: { why: 'unread', asks: 'question' } }), { terminal: true });
    expect(screen.getByRole('heading', { name: 'Nova te pose une question' })).toBeInTheDocument();
    expect(screen.getByText('Ledge n’a pas pu lire la question. Réponds dans le terminal.')).toBeInTheDocument();
    expect(screen.getByText(/D’ici, le terminal est en lecture seule/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Masquer cette alerte' })).toBeNull();
  });

  it('a PC that shows no terminal: no way there, said', () => {
    request(unread('X'), {});
    expect(screen.queryByRole('link', { name: 'Ouvrir le terminal' })).toBeNull();
    expect(screen.getByText('Ce PC ne montre pas ses terminaux ici. Réponds sur le PC.')).toBeInTheDocument();
  });

  it('a cut command shows its gap where the lines are missing, and may be refused, never allowed', () => {
    const t = request(cut);
    expect(document.querySelector('main pre')?.textContent).toBe('date⋯ 26 lignes cachéesecho end');
    expect(screen.getByText(/^agy cache 26 lignes de cette commande\./)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Autoriser|Masquer/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Refuser' }));
    expect(answers(t)).toMatchObject([{ type: 'session.decide', decision: 'deny', expect: { key: 'p1', kind: 'permission', text: cut.text } }]);
  });

  it('read at last by the PC, the usual request takes its place on the open screen; ended, it is not kept', () => {
    const t = request(unread('Approve X'));
    act(() => t.deliver({ type: 'session.updated', session: nova(pending({ key: 'p2', text: 'npx x', announced: 'a1' })) }));
    expect(screen.getByRole('button', { name: 'Autoriser' })).toBeEnabled();
    expect(screen.getByText('npx x', { selector: 'pre' })).toBeInTheDocument();
    act(() => t.deliver({ type: 'session.updated', session: session('a', { name: 'Nova', tool: 'agy', state: 'working' }) }));
    expect(screen.queryByRole('button', { name: 'Autoriser' })).toBeNull();
  });

  it('another request in the place of an unread one is not taken for it: the open one no longer waits', () => {
    const t = request(unread('Which one?', 'question'));
    act(() => t.deliver({ type: 'session.updated', session: nova(pending({ key: 'p2', text: 'npx y' })) }));
    expect(screen.getByRole('heading', { name: 'Cette demande n’attend plus.' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Autoriser' })).toBeNull();
  });

  const foot = (p: PhonePending) => {
    const t = setup();
    t.deliver(withPc(nova(p), { terminal: true }));
    render(<Thread store={t.store} sessionId="a" storage={t.storage} />);
    act(() => t.deliver({ type: 'session.thread', id: 'a', items: [], cut: [], more: false }));
    expect(screen.getByRole('article', { name: 'Autorisation de Nova, boutique' })).toBeInTheDocument();
    return t;
  };
  it('an unread request that ends leaves the thread without a word', () => {
    const t = foot(unread('Approve X'));
    act(() => t.deliver({ type: 'session.updated', session: session('a', { name: 'Nova', tool: 'agy', repo: 'boutique', state: 'working' }) }));
    expect(screen.queryByText('Approve X')).toBeNull();
    expect(screen.queryByText('Déjà traitée ailleurs')).toBeNull();
    expect(screen.queryByText('Cette demande n’attend plus.')).toBeNull();
  });

  const over = (p: PhonePending) => {
    const t = request(p);
    act(() => t.deliver({ type: 'session.updated', session: session('a', { name: 'Nova', tool: 'agy', topic: 'Audit', repo: 'boutique', state: 'working' }) }));
  };
  it('an unread request open when it ends: it no longer waits, nothing says it was handled', () => {
    over(unread('Approve X'));
    expect(screen.getByRole('heading', { name: 'Cette demande n’attend plus.' })).toBeInTheDocument();
    expect(screen.getByText('Aucune nouvelle décision n’a été envoyée.')).toBeInTheDocument();
    expect(screen.getByText('Approve X', { selector: 'strong' })).toBeInTheDocument();
    // Neither the head nor a check mark says it was handled.
    expect(screen.getByText('Demande')).toBeInTheDocument();
    expect(screen.queryByText('Demande traitée')).toBeNull();
    expect(document.querySelector('main .text-ok')).toBeNull();
    expect(screen.queryByText('Déjà traitée ailleurs')).toBeNull();
  });
  it('one the agent announced without a word: the box has no title, only where', () => {
    over(unread('', 'question'));
    expect(document.querySelector('main strong')).toBeNull();
    expect(screen.getByText('boutique')).toBeInTheDocument();
  });
  it('a cut command keeps « Déjà traitée ailleurs »', () => {
    over(cut);
    expect(screen.getByRole('heading', { name: 'Déjà traitée ailleurs' })).toBeInTheDocument();
    expect(screen.getByText('Demande traitée')).toBeInTheDocument();
    expect(document.querySelector('main .text-ok')).not.toBeNull();
  });
});
