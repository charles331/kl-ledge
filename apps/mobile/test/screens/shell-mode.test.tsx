import { act, fireEvent, render, screen } from '@testing-library/react';
import type { PhoneSession, ThreadItem } from '@ledge/protocol';
import { describe, expect, it } from 'vitest';
import { copyFor } from '../../src/copy';
import { Thread } from '../../src/screens/Thread';
import { session } from '../model/fixtures';
import { snapshot } from '../state/helpers';
import { setup } from './setup';

// The shell mode « ! » on the phone (docs/mockups/ledge-shell-mode-phone-tui.md §1, approved by the owner on 2026-12-17).

const T = (s: number) => new Date(Date.now() - 600_000 + s * 1000).toISOString();
type Shell = Extract<ThreadItem, { kind: 'shell' }>;
const shell = (id: string, extra: Partial<Shell> = {}): Shell => ({ kind: 'shell', id, at: T(10), turn: 2, command: 'git status --short', status: 'success', ...extra });

function opened(items: ThreadItem[] = [], extra: Partial<PhoneSession> = {}, cut: string[] = []) {
  const t = setup();
  t.deliver(snapshot([session('a', { name: 'Rex', ...extra })]));
  render(<Thread store={t.store} sessionId="a" storage={t.storage} />);
  act(() => t.deliver({ type: 'session.thread', id: 'a', items, cut, more: false }));
  return t;
}
const field = () => screen.getByLabelText('Message pour Rex');
const card = () => document.querySelector<HTMLElement>('.sh-row')!;
const out = () => card().querySelector<HTMLElement>('.sh-out')!;
const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}`).join('\n');

describe('the field in shell mode', () => {
  it('from a leading « ! » on a free Claude Code: blue frame, the note, « Lancer la commande », no quick instructions, no image', () => {
    opened();
    expect(screen.getByRole('group', { name: 'Consignes rapides' })).toBeInTheDocument();
    fireEvent.change(field(), { target: { value: '!git log -5' } });
    expect(field().closest('.sh-field')).not.toBeNull();
    expect(document.querySelector('.sh-note')).toHaveTextContent('shellCommande shell : Rex la lance telle quelle, sans le modèle ; le résultat rejoint son contexte');
    expect(screen.getByRole('button', { name: 'Lancer la commande' })).toBeEnabled();
    expect(screen.queryByRole('group', { name: 'Consignes rapides' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Joindre une image' })).toBeDisabled();
    fireEvent.change(field(), { target: { value: 'git log -5' } });
    expect(field().closest('.sh-field')).toBeNull();
    expect(document.querySelector('.sh-note')).toBeNull();
    expect(screen.getByRole('button', { name: 'Envoyer à Rex' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Joindre une image' })).toBeEnabled();
  });

  it('on Codex too; on Cursor, OMP or agy a « ! » stays an ordinary instruction', () => {
    opened([], { tool: 'codex' });
    fireEvent.change(field(), { target: { value: '!ls' } });
    expect(screen.getByRole('button', { name: 'Lancer la commande' })).toBeInTheDocument();
    for (const tool of ['cursor', 'omp', 'agy'] as const) {
      document.body.innerHTML = '';
      opened([], { tool });
      fireEvent.change(field(), { target: { value: '!ls' } });
      expect(field().closest('.sh-field'), tool).toBeNull();
      expect(screen.getByRole('button', { name: 'Envoyer à Rex' })).toBeEnabled();
    }
  });

  it('a « ! » sent goes as typed; its card says « Envoi au PC… », then « Pris par le terminal », then the PC\'s card stands for it, running then ended', () => {
    const t = opened();
    fireEvent.change(field(), { target: { value: '!git log -5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lancer la commande' }));
    expect(t.of('session.reply')).toMatchObject([{ id: 'a', text: '!git log -5' }]);
    expect(card().querySelector('.sh-cmd')).toHaveTextContent(/^shell\$ git log -5$/);
    expect(card().querySelector('.sh-out, .sh-wait')).toBeNull();
    expect(card()).toHaveTextContent('Envoi au PC…');
    expect(screen.queryByText('!git log -5', { selector: 'div' })).toBeNull();
    const [sent] = t.of('session.reply') as Array<{ op: string }>;
    act(() => t.deliver({ type: 'operation.result', op: sent!.op, status: 'applied' }));
    expect(card()).toHaveTextContent('Pris par le terminal · à l’instant');
    expect(screen.getByText('Consigne reçue · l’agent reprend')).toBeInTheDocument();
    act(() => t.deliver({ type: 'session.thread.item', id: 'a', item: shell('s1', { command: 'git log -5', status: 'running', at: new Date().toISOString() }) }));
    const cards = () => document.querySelectorAll('.sh-row');
    expect(cards()).toHaveLength(1);
    expect(card()).toHaveTextContent('En cours…');
    expect(card()).not.toHaveTextContent('Pris par le terminal');
    act(() => t.deliver({ type: 'session.thread.item', id: 'a', item: shell('s1', { command: 'git log -5', status: 'success', durationMs: 1300, output: 'abc123 fix', at: new Date().toISOString() }) }));
    expect(cards()).toHaveLength(1);
    expect(out().textContent).toBe('abc123 fix\n');
    expect(card().querySelector('.sh-meta')).toHaveTextContent(/^1,3 s$/);
  });
});

describe('the shell card', () => {
  it('on the person\'s side: the tag, « $ command », the output under a rule, the duration alone under it', () => {
    opened([shell('s1', { durationMs: 40, output: ' M a.ts\n?? b.ts\n' })]);
    expect(card().querySelector('.sh-cmd')).toHaveTextContent(/^shell\$ git status --short$/);
    expect(out().textContent).toBe(' M a.ts\n?? b.ts\n');
    expect(card().querySelector('.sh-meta')).toHaveTextContent(/^0,0 s$/);
    expect(card()).not.toHaveClass('failed');
  });

  it('Claude gives no code: no code, no red border, even marked failed (« 1a »)', () => {
    opened([shell('s1', { status: 'failed', durationMs: 6900, output: 'error TS2345' })]);
    expect(card()).not.toHaveClass('failed');
    expect(card().querySelector('.sh-code')).toBeNull();
    expect(card().querySelector('.sh-meta')).toHaveTextContent(/^6,9 s$/);
  });

  it('a Codex failure: « code N » in red before the duration, the red border; stderr in red after the output', () => {
    opened([shell('s1', { status: 'failed', exitCode: 1, durationMs: 2400, output: 'FAIL notify', stderr: 'exit 1' })], { tool: 'codex' });
    expect(card()).toHaveClass('failed');
    expect(card().querySelector('.sh-meta')).toHaveTextContent(/^code 1 · 2,4 s$/);
    expect([...out().children].map(s => [s.textContent, s.className])).toEqual([['FAIL notify\n', ''], ['exit 1\n', 'err']]);
  });

  it('only the last 8 lines; « N lignes au-dessus » unfolds the rest and « Replier » folds it back', () => {
    opened([shell('s1', { output: lines(18), durationMs: 14_200 })]);
    expect(out().textContent!.trim().split('\n')).toEqual(lines(18).split('\n').slice(10));
    fireEvent.click(screen.getByRole('button', { name: '10 lignes au-dessus' }));
    expect(out().textContent!.trim().split('\n')).toHaveLength(18);
    fireEvent.click(screen.getByRole('button', { name: 'Replier' }));
    expect(out().textContent!.trim().split('\n')).toHaveLength(8);
    expect(card().querySelector('.sh-meta')).toHaveTextContent(/^14 s$/);
  });

  it('running: a spinner and « En cours… »; nothing printed: « Aucune sortie »; shortened by the PC: « Message raccourci »', () => {
    opened([shell('s1', { status: 'running' })]);
    expect(card().querySelector('.sh-wait')).toHaveTextContent('En cours…');
    expect(card().querySelector('.sh-spin')).not.toBeNull();
    expect(card().querySelector('.sh-meta')).toBeNull();
    document.body.innerHTML = '';
    opened([shell('s1', { durationMs: 20 }), shell('s2', { output: 'end', durationMs: 20 })], {}, ['s2']);
    const [a, b] = document.querySelectorAll('.sh-row');
    expect(a).toHaveTextContent('Aucune sortie');
    expect(a).not.toHaveTextContent('Message raccourci');
    expect(b).toHaveTextContent('Message raccourci');
  });
});

describe('its words in English', () => {
  it('as Desktop says them', () => {
    const S = copyFor('en').thread.shell;
    expect([S.tag, S.running, S.none, S.fold, S.above(1), S.above(10), S.code(1), S.run, S.dur(2400), S.dur(14_200)])
      .toEqual(['shell', 'Running…', 'No output', 'Fold', '1 line above', '10 lines above', 'exit 1', 'Run the command', '2.4 s', '14 s']);
    expect(S.note('Rex')).toBe('Shell command: Rex runs it as typed, without the model; the output joins its context');
    expect(copyFor('fr').thread.shell.above(1)).toBe('1 ligne au-dessus');
  });
});
