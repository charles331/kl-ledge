import { useEffect, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { fakeSession } from '@ledge/fleet/test/mockDaemon';
import type { HumanAnswer, HumanAsk, OpenRigAnswered, Session } from '@ledge/protocol';
import { LangProvider } from '../src/i18n/lang';
import { AskCard, AskDone } from '../src/asks/AskCard';
import { DONE_MS, endOf, sessionOfAsk, whoOf } from '../src/asks/model';

afterEach(() => { cleanup(); vi.useRealTimers(); });

/** docs/mockups/ledge-human-operator-ab-lot1.html: what OpenRig's rigs ask the person, answered on its card (asks/AskCard.tsx).
 *  Since #194 the cards live in the Missions board's drawer (ide/openrig/missions/Drawer.tsx); these tests render one card at a
 *  time, as the former « Demandes » block did: its session through sessionOfAsk, its machine's label, its end (AskDone) for 1.5 s. */
const NOW = new Date().toISOString();
const ask = (o: Partial<HumanAsk> = {}): HumanAsk => ({
  id: 'qitem-1', kind: 'decision', alert: false, priority: 'routine',
  from: { seat: 'pilot-lead@ledge-dev', rig: 'ledge-dev', role: 'pilot.lead' },
  summary: 'Écran de réglage : un modèle pour tout ?', body: 'Lu prépare Réglages › Ledge.', bodyTruncated: false, detail: null, evidenceRef: null,
  questions: [{ id: 'q1', question: 'Un modèle ?', options: [{ id: 'one', label: 'Un seul modèle', recommended: true }, { id: 'two', label: 'Un plus fort', recommended: false }], answer: null }],
  createdAt: NOW, updatedAt: NOW, ...o
});
const BIX: Session = fakeSession('bix', { name: 'Bix', cwd: '/w/ledge', state: 'idle', rig: { seat: 'pilot-lead@ledge-dev', name: 'ledge-dev', role: 'pilot.lead' } });
const answered = (o: Partial<OpenRigAnswered> = {}): OpenRigAnswered => ({ type: 'openrig.answered', requestId: 'r', qitemId: 'qitem-1', ok: true, outcome: 'answered', ...o });

type Answer = (qitemId: string, a: HumanAnswer) => Promise<OpenRigAnswered>;

/** One card as its host renders it: the card, then its one-line end for DONE_MS, then nothing. */
function Card({ ask, sessions, machine = 'local', label, answer, onSource }: {
  ask: HumanAsk; sessions: readonly Session[]; machine?: string; label?: string; answer: Answer; onSource?: (path: string) => void;
}) {
  const [end, setEnd] = useState<'sent' | 'already' | null>(null);
  const [gone, setGone] = useState(false);
  useEffect(() => {
    if (!end) return;
    const t = setTimeout(() => setGone(true), DONE_MS);
    return () => clearTimeout(t);
  }, [end]);
  const session = sessionOfAsk(ask, sessions, machine);
  if (gone) return null;
  const who = whoOf(ask, session);
  return (
    <div className="ask-col">
      {end ? <AskDone end={end} name={who.name} role={who.role} />
        : <AskCard ask={ask} session={session} answer={answer} onDone={setEnd} {...(label ? { machine: label } : {})} {...(onSource ? { onSource } : {})} />}
    </div>
  );
}

function mount(asks: HumanAsk[], o: { answer?: Answer; sessions?: Session[]; lang?: 'fr' | 'en'; machine?: string; label?: string; onSource?: (a: HumanAsk, p: string) => void } = {}) {
  const answer = o.answer ?? vi.fn(async () => answered());
  const tree = (list: HumanAsk[]) => (
    <LangProvider lang={o.lang ?? 'fr'}>
      {list.map(a => <Card key={a.id} ask={a} sessions={o.sessions ?? [BIX]} answer={answer}
        {...(o.machine ? { machine: o.machine } : {})} {...(o.label ? { label: o.label } : {})} {...(o.onSource ? { onSource: (p: string) => o.onSource!(a, p) } : {})} />)}
    </LangProvider>
  );
  const r = render(tree(asks));
  const rerender = (next: HumanAsk[]) => r.rerender(tree(next));
  return { answer, rerender };
}

describe('the answers', () => {
  it('an answer’s end: closed or vanished is settled elsewhere, not an error', () => {
    expect(endOf(answered({ ok: false, error: 'closed' }))).toEqual({ kind: 'already' });
    expect(endOf(answered({ ok: false, error: 'not_found' }))).toEqual({ kind: 'already' });
    expect(endOf(answered({ outcome: 'already' }))).toEqual({ kind: 'already' });
    expect(endOf(answered({ outcome: 'recorded', remaining: ['q2'] }))).toEqual({ kind: 'recorded', remaining: ['q2'] });
    expect(endOf(answered({ ok: false, error: 'unreachable', message: 'connection refused' }))).toEqual({ kind: 'failed', error: 'unreachable', message: 'connection refused' });
  });
});

describe('a decision card', () => {
  it('who, the pill, the summary, the body; the seat’s recommended option first, said so; a click sends the choice, then « Envoyé à Bix · pilot » for 1.5 s', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let resolve!: (a: OpenRigAnswered) => void;
    const answer = vi.fn(() => new Promise<OpenRigAnswered>(r => { resolve = r; }));
    mount([ask()], { answer });
    const card = screen.getByRole('article', { name: 'Écran de réglage : un modèle pour tout ?' });
    expect(card).toHaveTextContent('ledge-dev· Bixpilotdécision');
    expect(card).toHaveTextContent('Lu prépare Réglages › Ledge.');
    const rec = within(card).getByRole('button', { name: 'Un seul modèle · recommandé' });
    expect(rec).toHaveAttribute('title', 'Recommandé par Bix');
    expect(rec).toHaveClass('pri');
    await userEvent.click(rec);
    expect(answer).toHaveBeenCalledWith('qitem-1', { kind: 'choice', questionId: 'q1', optionId: 'one' });
    // While it goes: every control off, the wheel in the clicked one.
    for (const b of within(card).getAllByRole('button')) expect(b).toBeDisabled();
    expect(rec.querySelector('.ask-spin')).not.toBeNull();
    await act(async () => resolve(answered()));
    expect(screen.getByRole('status')).toHaveTextContent('Envoyé à Bix · pilot');
    expect(screen.queryByRole('article')).toBeNull();
    act(() => { vi.advanceTimersByTime(1_500); });
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('not sent: « Pas envoyée : OpenRig est arrêté », and Réessayer sends the same answer again', async () => {
    const answer = vi.fn(async () => answered({ ok: false, error: 'openrig_stopped' }));
    mount([ask()], { answer });
    await userEvent.click(screen.getByRole('button', { name: 'Un plus fort' }));
    const err = screen.getByRole('alert');
    expect(err).toHaveTextContent('Pas envoyée : OpenRig est arrêté');
    await userEvent.click(within(err).getByRole('button', { name: 'Réessayer' }));
    expect(answer).toHaveBeenCalledTimes(2);
    expect(answer.mock.calls[1]).toEqual(['qitem-1', { kind: 'choice', questionId: 'q1', optionId: 'two' }]);
  });

  it('unreachable says OpenRig’s message; settled elsewhere is no error but « Déjà réglée ailleurs »', async () => {
    mount([ask()], { answer: vi.fn(async () => answered({ ok: false, error: 'unreachable', message: 'connection refused' })) });
    await userEvent.click(screen.getByRole('button', { name: 'Un plus fort' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Pas envoyée : connection refused');
    cleanup();
    mount([ask()], { answer: vi.fn(async () => answered({ ok: false, error: 'closed' })) });
    await userEvent.click(screen.getByRole('button', { name: 'Un plus fort' }));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('Déjà réglée ailleurs');
  });

  it('« Répondre autrement… » puts a field in place of the buttons: Ctrl Enter sends the words, Échap gives the buttons back', async () => {
    const { answer } = mount([ask()]);
    await userEvent.click(screen.getByRole('button', { name: 'Répondre autrement…' }));
    const field = screen.getByRole('textbox', { name: 'Votre réponse, en quelques mots…' });
    expect(field).toHaveFocus();
    expect(screen.queryByRole('button', { name: /Un seul modèle/ })).toBeNull();
    expect(screen.getByText('Ctrl Entrée · Échap')).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    expect(screen.getByRole('button', { name: /Un seul modèle/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Répondre autrement…' }));
    await userEvent.type(screen.getByRole('textbox'), 'Plutôt deux, mais plus tard');
    await userEvent.keyboard('{Control>}{Enter}{/Control}');
    expect(answer).toHaveBeenCalledWith('qitem-1', { kind: 'words', text: 'Plutôt deux, mais plus tard' });
  });

  it('several questions, one under the other: a recorded one shows « ✓ label » for good; the foot counts them', async () => {
    const two = ask({ summary: 'Deux choix', questions: [
      { id: 'q1', question: 'Un modèle ?', options: [{ id: 'one', label: 'Un seul modèle', recommended: false }, { id: 'two', label: 'Deux', recommended: false }], answer: null },
      { id: 'q2', question: 'Délai ?', options: [{ id: '3', label: '3 s', recommended: false }, { id: '5', label: '5 s', recommended: true }], answer: null }
    ] });
    const answer = vi.fn(async () => answered({ outcome: 'recorded', remaining: ['q2'] }));
    mount([two], { answer });
    expect(screen.getByText('0/2 répondues · la réponse part à la dernière')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Un seul modèle' }));
    expect(screen.queryByRole('button', { name: 'Un seul modèle' })).toBeNull();
    expect(screen.getByText('Un seul modèle').closest('.ask-chosen')).not.toBeNull();
    expect(screen.getByText('1/2 répondues · la réponse part à la dernière')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '5 s · recommandé' })).toBeEnabled();
  });

  it('a long body: three lines, « Tout lire »; « Détails » folds the detail; the source opens its file', async () => {
    const onSource = vi.fn();
    mount([ask({ body: 'a\nb\nc\nd\ne', detail: 'Le détail.', evidenceRef: 'docs/mockups/x.md' })], { onSource });
    await userEvent.click(screen.getByRole('button', { name: 'Tout lire' }));
    expect(screen.queryByRole('button', { name: 'Tout lire' })).toBeNull();
    expect(screen.queryByText('Le détail.')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Détails' }));
    expect(screen.getByText('Le détail.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'docs/mockups/x.md' }));
    expect(onSource).toHaveBeenCalledWith(expect.objectContaining({ id: 'qitem-1' }), 'docs/mockups/x.md');
  });

  it('an ask never read whole (its body is its summary) shows no body', () => {
    mount([ask({ body: 'Écran de réglage : un modèle pour tout ?', bodyTruncated: true })]);
    expect(document.querySelector('.ask-body')).toBeNull();
  });

  it('priority: « urgent », « critique », nothing for routine', () => {
    mount([ask({ id: 'a', priority: 'critical' }), ask({ id: 'b', priority: 'urgent' }), ask({ id: 'c' })]);
    const pills = [...document.querySelectorAll('.ask-col')].map(c => c.querySelector('.ask-pill-urgent')?.textContent ?? null);
    expect(pills).toEqual(['critique', 'urgent', null]);
  });
});

describe('questions and news', () => {
  it('a row parked on the person: « en attente de vous » (#40: « vous » on Desktop), « Répondre… » asks what the seat should do, and sends resolve', async () => {
    const { answer } = mount([ask({ kind: 'parked', questions: [] })]);
    const card = screen.getByRole('article');
    expect(card).toHaveTextContent('en attente de vous');
    await userEvent.click(within(card).getByRole('button', { name: 'Répondre…' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Ce que Bix doit faire…' }), 'Garde la carte');
    await userEvent.click(screen.getByRole('button', { name: 'Envoyer' }));
    expect(answer).toHaveBeenCalledWith('qitem-1', { kind: 'resolve', text: 'Garde la carte' });
  });

  it('a decision without buttons: « question », « Écrire la réponse… » sends words', async () => {
    const { answer } = mount([ask({ questions: [] })]);
    expect(screen.getByRole('article')).toHaveTextContent('question');
    await userEvent.click(screen.getByRole('button', { name: 'Écrire la réponse…' }));
    await userEvent.type(screen.getByRole('textbox'), 'Oui');
    await userEvent.click(screen.getByRole('button', { name: 'Envoyer' }));
    expect(answer).toHaveBeenCalledWith('qitem-1', { kind: 'words', text: 'Oui' });
  });

  it('a piece of news: Nouvelles, compact, « Vu » sends seen', async () => {
    const { answer } = mount([ask({ kind: 'update', questions: [], summary: 'Maquette rendue' })]);
    const card = screen.getByRole('article', { name: 'Maquette rendue' });
    expect(card).toHaveTextContent('nouvelle');
    await userEvent.click(within(card).getByRole('button', { name: 'Vu' }));
    expect(answer).toHaveBeenCalledWith('qitem-1', { kind: 'seen' });
  });

  it('English', () => {
    mount([ask({ kind: 'update', questions: [] }), ask({ id: 'b' })], { lang: 'en' });
    expect(screen.getAllByRole('article')[0]).toHaveTextContent('update');
    expect(screen.getByRole('button', { name: 'Un seul modèle · recommended' })).toHaveAttribute('title', 'Recommended by Bix');
    expect(screen.getByRole('button', { name: 'Answer another way…' })).toBeInTheDocument();
  });
});

describe('Markdown bodies (the lead: folded = words without syntax, unfolded = rendered)', () => {
  it('plainOf drops the syntax and keeps the words and lines', async () => {
    const { plainOf } = await import('../src/asks/plain');
    expect(plainOf('## Contexte\n\n- **un** point\n- `code` et [lien](http://x)\n\n> cité\n\n```ts\nconst a = 1;\n```\n---\n| a | b |\n|---|---|\n| 1 | 2 |'))
      .toBe('Contexte\n\nun point\ncode et lien\n\ncité\n\nconst a = 1;\na · b\n1 · 2');
    expect(plainOf('1. _premier_ ~~non~~\n2) [x] fait')).toBe('premier non\nfait');
    expect(plainOf('a snake_case_name and 2*3*4')).toBe('a snake_case_name and 2*3*4');
  });

  it('a long body folded shows no raw « ## » or « - »; « Tout lire » renders the Markdown', async () => {
    mount([ask({ body: '## Contexte\n- un\n- deux\n- trois\n- quatre' })]);
    const folded = document.querySelector('.ask-body.clamp3')!;
    expect(folded.textContent).toBe('Contexte\nun\ndeux\ntrois\nquatre');
    await userEvent.click(screen.getByRole('button', { name: 'Tout lire' }));
    const md = document.querySelector('.ask-md [data-markdown]')!;
    expect(md.querySelector('h2')).toHaveTextContent('Contexte');
    expect(md.querySelectorAll('li')).toHaveLength(4);
  });

  it('a short body that fits is rendered whole; « Détails » renders its Markdown', async () => {
    mount([ask({ body: 'Voir **ceci**.', detail: '- un\n- deux' })]);
    expect(document.querySelector('.ask-md strong')).toHaveTextContent('ceci');
    expect(screen.queryByRole('button', { name: 'Tout lire' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Détails' }));
    expect(document.querySelectorAll('.ask-detail li')).toHaveLength(2);
  });

  it('#71: a code block of the body and of « Détails » carries the thread’s copy button, in the same corner', async () => {
    mount([ask({ body: 'Pour le déplacer :\n\n```sh\nLEDGE_RELAY_PORT=8790 ledge relay start\n```', detail: '```\nledge relay status\n```' })]);
    expect(document.querySelectorAll('.ask-md .md-code > pre')).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Détails' }));
    expect(document.querySelectorAll('.ask-detail .md-code > pre')).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'Copier le code' })).toHaveLength(2);
  });
});

describe('contract e9e276cd: typed answers, uncertain, words settle all', () => {
  const two = (answer: HumanAsk['questions'][number]['answer'] = null) => ask({ summary: 'Deux choix', questions: [
    { id: 'q1', question: 'Un modèle ?', options: [{ id: 'one', label: 'Un seul modèle', recommended: false }, { id: 'two', label: 'Deux', recommended: false }], answer },
    { id: 'q2', question: 'Délai ?', options: [{ id: '3', label: '3 s', recommended: false }, { id: '5', label: '5 s', recommended: true }], answer: null }
  ] });

  it('an answer already given shows its option’s label, or the person’s words', () => {
    mount([two({ kind: 'option', id: 'two' })]);
    expect(document.querySelector('.ask-chosen')).toHaveTextContent('Deux');
    cleanup();
    mount([two({ kind: 'words', text: 'Plutôt un seul' })]);
    expect(document.querySelector('.ask-chosen')).toHaveTextContent('Plutôt un seul');
  });

  it('uncertain: amber « Envoi incertain… », Réessayer; a retry that finds it already answered says « Envoyé à »', async () => {
    const answer = vi.fn()
      .mockResolvedValueOnce(answered({ ok: false, error: 'uncertain' }))
      .mockResolvedValueOnce(answered({ outcome: 'already' }));
    mount([ask()], { answer });
    await userEvent.click(screen.getByRole('button', { name: 'Un plus fort' }));
    const line = screen.getByRole('alert');
    expect(line).toHaveClass('ask-uncertain');
    expect(line).toHaveTextContent('Envoi incertain : la réponse est peut-être partie. Réessayer ne l’enverra pas deux fois.');
    await userEvent.click(within(line).getByRole('button', { name: 'Réessayer' }));
    expect(answer.mock.calls[1]).toEqual(answer.mock.calls[0]);
    expect(screen.getByRole('status')).toHaveTextContent('Envoyé à Bix · pilot');
  });

  it('words on several questions: the field takes the foot, the questions stay with their buttons greyed, a warning while one waits', async () => {
    const { answer } = mount([two({ kind: 'option', id: 'one' })]);
    await userEvent.click(screen.getByRole('button', { name: 'Répondre autrement…' }));
    expect(screen.getByText('2. Délai ?')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '5 s · recommandé' })).toBeDisabled();
    expect(screen.getByText('Cette réponse règle toute la demande, y compris les questions sans réponse.')).toBeInTheDocument();
    expect(screen.queryByText(/répondues · la réponse part/)).toBeNull();
    await userEvent.type(screen.getByRole('textbox'), 'Un seul, 5 s');
    await userEvent.click(screen.getByRole('button', { name: 'Envoyer' }));
    expect(answer).toHaveBeenCalledWith('qitem-1', { kind: 'words', text: 'Un seul, 5 s' });
    cleanup();
    // Every question answered: no warning.
    const all = two({ kind: 'option', id: 'one' });
    all.questions[1] = { ...all.questions[1]!, answer: { kind: 'option', id: '5' } };
    mount([all]);
    await userEvent.click(screen.getByRole('button', { name: 'Répondre autrement…' }));
    expect(screen.queryByText(/règle toute la demande/)).toBeNull();
  });
});

describe('review of 2f4cacdb (qitem-20261102211602-6b4204ae)', () => {
  it('P3: what the daemon says wins over this card’s own choice, a change made elsewhere included', async () => {
    const two = (answer: HumanAsk['questions'][number]['answer']) => ask({ summary: 'Deux choix', questions: [
      { id: 'q1', question: 'Un modèle ?', options: [{ id: 'a', label: 'Choix A', recommended: false }, { id: 'b', label: 'Choix B', recommended: false }], answer },
      { id: 'q2', question: 'Délai ?', options: [{ id: '3', label: '3 s', recommended: false }], answer: null }
    ] });
    const { rerender } = mount([two(null)], { answer: vi.fn(async () => answered({ outcome: 'recorded', remaining: ['q2'] })) });
    await userEvent.click(screen.getByRole('button', { name: 'Choix A' }));
    expect(document.querySelector('.ask-chosen')).toHaveTextContent('Choix A');
    // Another window, or the TUI, changes it to B: the push says so.
    rerender([two({ kind: 'option', id: 'b' })]);
    expect(document.querySelector('.ask-chosen')).toHaveTextContent('Choix B');
  });

  it('P2: an HTML source, or one no session can open, is shown inert with its path as tooltip; a Markdown anchor opens the file', async () => {
    const opened = vi.fn();
    const card = (a: HumanAsk, sessions: Session[], onSource?: (p: string) => void) =>
      render(<LangProvider lang="fr"><Card ask={a} sessions={sessions} answer={vi.fn()} {...(onSource ? { onSource } : {})} /></LangProvider>);
    const r1 = card(ask({ evidenceRef: 'docs/mockups/x.html' }), [BIX], opened);
    expect(screen.queryByRole('button', { name: 'docs/mockups/x.html' })).toBeNull();
    expect(screen.getByText('docs/mockups/x.html').closest('.ask-src-inert')).toHaveAttribute('title', 'docs/mockups/x.html');
    r1.unmount();
    const r2 = card(ask({ evidenceRef: 'docs/vision/note.md#regles' }), [BIX], opened);
    await userEvent.click(screen.getByRole('button', { name: 'docs/vision/note.md#regles' }));
    expect(opened).toHaveBeenCalledWith('docs/vision/note.md');
    r2.unmount();
    // No session follows the seat: its host gives no opener, nothing can open it.
    card(ask({ evidenceRef: 'docs/vision/note.md' }), []);
    expect(screen.queryByRole('button', { name: 'docs/vision/note.md' })).toBeNull();
  });

  it('P2: a Markdown link to a file in the body opens like the source', async () => {
    const opened = vi.fn();
    mount([ask({ body: 'Voir [la note](docs/vision/note.md).' })], { onSource: (_a, p) => opened(p) });
    await userEvent.click(screen.getByText('la note'));
    expect(opened).toHaveBeenCalledWith('docs/vision/note.md');
  });

  it('P1: a long piece of news can be read whole, its details too, before « Vu »', async () => {
    const { answer } = mount([ask({ kind: 'update', questions: [], summary: 'Rendu', body: '## Fait\n- a\n- b\n- c', detail: 'Le **détail**.' })]);
    const card = screen.getByRole('article', { name: 'Rendu' });
    expect(card.querySelector('.ask-body.clamp2')?.textContent).toBe('Fait\na\nb\nc');
    await userEvent.click(within(card).getByRole('button', { name: 'Tout lire' }));
    expect(card.querySelectorAll('.ask-md li')).toHaveLength(3);
    await userEvent.click(within(card).getByRole('button', { name: 'Détails' }));
    expect(card.querySelector('.ask-detail strong')).toHaveTextContent('détail');
    expect(answer).not.toHaveBeenCalled();
    await userEvent.click(within(card).getByRole('button', { name: 'Vu' }));
    expect(answer).toHaveBeenCalledWith('qitem-1', { kind: 'seen' });
  });
});

describe('fix/openrig-answer-uncertain 047ed514', () => {
  it('the machine drops after the answer went: the fleet says uncertain with its message; the card says « Envoi incertain », not the message', async () => {
    mount([ask()], { answer: vi.fn(async () => answered({ ok: false, error: 'uncertain', message: 'the machine dropped before the answer came back' })) });
    await userEvent.click(screen.getByRole('button', { name: 'Un plus fort' }));
    const line = screen.getByRole('alert');
    expect(line).toHaveClass('ask-uncertain');
    expect(line).toHaveTextContent('Envoi incertain : la réponse est peut-être partie. Réessayer ne l’enverra pas deux fois.');
    expect(line).not.toHaveTextContent('dropped');
    expect(within(line).getByRole('button', { name: 'Réessayer' })).toBeEnabled();
  });
});

describe('review of f382bce6: the asks are this computer’s, never a namesake seat on another machine', () => {
  const remote = { ...BIX, id: 'remote:bix', name: 'Bix distant', machineId: 'ec2' };
  it('sessionOfAsk takes the local seat even when a remote namesake comes first; none when only the remote one exists', async () => {
    const { sessionOfAsk } = await import('../src/asks/model');
    expect(sessionOfAsk(ask(), [remote, BIX])?.id).toBe(BIX.id);
    expect(sessionOfAsk(ask(), [remote])).toBeUndefined();
  });
  it('the card: with only a remote namesake, the rig’s hexagon and the seat’s role as name, not the remote session', () => {
    // (Its source: LedgeHome opens it through sessionOfAsk, undefined here, so it shows inert; see the « no session » test above.)
    mount([ask()], { sessions: [remote] });
    const card = screen.getByRole('article');
    expect(card).not.toHaveTextContent('Bix distant');
    expect(card.querySelector('.ask-hex')).not.toBeNull();
    expect(card).toHaveTextContent('ledge-dev· pilotdécision');
  });
});

describe('the machine of a card (docs/mockups/ledge-requests-all-machines.html)', () => {
  it('each card carries its machine’s label', () => {
    mount([ask()], { machine: 'legion', label: 'Legion', sessions: [] });
    expect(screen.getByRole('article').querySelector('.ask-mach')).toHaveTextContent('Legion');
  });

  it('a seat is matched on its own machine: a legion ask never takes a local namesake session', () => {
    mount([ask()], { machine: 'legion', label: 'Legion', sessions: [{ ...BIX, machineId: 'local' }] });
    expect(screen.getByRole('article')).not.toHaveTextContent('Bix');
  });
});
