// « Rattacher à Ledge » on the phone (docs/mockups/ledge-rattacher.html s10, complement ledge-rattacher-complement.md).
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { PhoneServerMessage, PhoneSession } from '@ledge/protocol';
import { describe, expect, it, vi } from 'vitest';
import { AdoptFoot, AdoptToast, adoptShown } from '../../src/screens/SessionAdopt';
import { threadItems } from '../../src/model/thread';
import { currentFailure } from '../../src/model/adopt';
import { session } from '../model/fixtures';
import { snapshot } from '../state/helpers';
import { setup } from './setup';

const withAdopt = (s: PhoneSession[]): PhoneServerMessage => {
  const m = snapshot(s) as Extract<PhoneServerMessage, { type: 'snapshot' }>;
  return { ...m, daemon: { ...m.daemon!, adopt: true } };
};

function shown(extra: Partial<PhoneSession>) {
  const t = setup();
  const s = session('rex', { name: 'Rex', readOnly: true, ...extra });
  t.deliver(withAdopt([s]));
  const onResume = vi.fn();
  const view = render(<><AdoptFoot store={t.store} session={s} onResume={onResume} /><AdoptToast store={t.store} /></>);
  const again = (next: Partial<PhoneSession>) => {
    const n = { ...s, ...next };
    act(() => t.deliver({ type: 'session.updated', session: n } as PhoneServerMessage));
    view.rerender(<><AdoptFoot store={t.store} session={n} onResume={onResume} /><AdoptToast store={t.store} /></>);
  };
  return { t, s, view, again, onResume };
}

describe('Rattacher à Ledge, the card at the thread\'s foot', () => {
  it('a plain terminal: the card says it will be resumed on the PC, the button sends session.adopt', () => {
    const { t } = shown({ adopt: 'resume' });
    expect(screen.getByText('Session démarrée hors de Ledge')).toBeVisible();
    expect(screen.getByText('Rattache-la pour lui répondre d’ici. À sa prochaine pause, elle sera reprise dans Ledge, sur le PC.')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Rattacher à Ledge' }));
    expect(t.of('session.adopt')).toEqual([expect.objectContaining({ type: 'session.adopt', id: 'rex' })]);
  });

  it('a tmux pane, and an ended session, have their own sentence', () => {
    shown({ adopt: 'pane' });
    expect(screen.getByText('Rattache-la pour lui répondre d’ici : Ledge la prend en main sans l’arrêter.')).toBeVisible();
    shown({ adopt: 'resume', state: 'exited' });
    expect(screen.getByText('Elle est arrêtée : rattache-la pour la reprendre dans Ledge, sur la même conversation.')).toBeVisible();
  });

  it('waiting: the steps and Annuler, which withdraws it; stopping has no Annuler', () => {
    const { t, again } = shown({ adopt: 'resume', adopting: { step: 'waiting' } });
    expect(screen.getByText('En attente d’une pause de Rex.')).toBeVisible();
    expect(screen.getByText('Pause').closest('[aria-current]')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Annuler' }));
    expect(t.of('session.adopt')).toEqual([expect.objectContaining({ id: 'rex', cancel: true })]);
    again({ adopting: { step: 'stopping' } });
    expect(screen.getByText('Arrêt de Rex dans son terminal…')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Annuler' })).toBeNull();
  });

  it('done: a toast only on the phone that asked; the thread\'s line dates it', async () => {
    const { t } = shown({ adopt: 'pane' });
    fireEvent.click(screen.getByRole('button', { name: 'Rattacher à Ledge' }));
    const sent = t.of('session.adopt')[0] as { op: string };
    await act(async () => { t.deliver({ type: 'operation.result', op: sent.op, status: 'applied' }); });
    act(() => t.deliver({ type: 'session.adopted', id: 'rex', path: 'pane' }));
    expect(screen.getByText('Rex est rattachée à Ledge.')).toBeVisible();
    const items = threadItems([{ kind: 'notice', id: 'adopted-1', turn: 1, at: '2026-12-01T10:32:00.000Z', notice: 'other', adopted: 'resume', text: 'x' }], session('rex'), {});
    expect(items[0]).toMatchObject({ kind: 'event', label: expect.stringMatching(/^Rattachée à Ledge · même conversation · \d\d:\d\d$/) });
  });

  it('a failure stays on the card with its one action; a refusal at once is its note', async () => {
    const { t } = shown({ adopt: 'pane' });
    fireEvent.click(screen.getByRole('button', { name: 'Rattacher à Ledge' }));
    const sent = t.of('session.adopt')[0] as { op: string };
    await act(async () => { t.deliver({ type: 'operation.result', op: sent.op, status: 'applied' }); });
    act(() => t.deliver({ type: 'session.adopt.failed', id: 'rex', reason: 'pane_not_found' }));
    expect(screen.getByText('Le volet tmux de Rex est introuvable.')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }));
    const again = t.of('session.adopt')[1] as { op: string };
    await act(async () => { t.deliver({ type: 'operation.result', op: again.op, status: 'rejected', reason: 'no_conversation' }); });
    expect(screen.getByText('Ledge ne trouve pas la conversation de Rex.')).toBeVisible();
    // Once the session moves on, the failure is gone for good, even back in the state it had.
    act(() => t.deliver({ type: 'session.updated', session: session('rex', { name: 'Rex', readOnly: true, adopt: 'pane', state: 'working' }) } as PhoneServerMessage));
    act(() => t.deliver({ type: 'session.updated', session: session('rex', { name: 'Rex', readOnly: true, adopt: 'pane' }) } as PhoneServerMessage));
    expect(t.store.getState().adoptFailures.rex).toBeUndefined();
  });

  it('a failed resume with the PC\'s reason: « Reprendre dans Ledge » opens the resume; without it, the ended card stays', () => {
    const { t, onResume } = shown({ adopt: 'resume', readOnly: undefined, state: 'exited' });
    act(() => t.deliver({ type: 'session.adopt.failed', id: 'rex', reason: 'resume_failed', exitCode: 1 }));
    expect(screen.getByText('Rex est arrêtée, mais sa reprise dans Ledge a échoué : claude a quitté au démarrage (code 1).')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Reprendre dans Ledge' }));
    expect(onResume).toHaveBeenCalled();
    expect(adoptShown(true, session('rex', { state: 'exited' }), { reason: 'resume_failed', state: 'exited' })).toBe(false);
  });

  it('a click the PC never answered says so on the card, and claims no later toast (review-qa)', async () => {
    const { t } = shown({ adopt: 'pane' });
    fireEvent.click(screen.getByRole('button', { name: 'Rattacher à Ledge' }));
    const sent = t.of('session.adopt')[0] as { op: string };
    await act(async () => { t.deliver({ type: 'operation.result', op: sent.op, status: 'failed' }); });
    expect(screen.getByRole('alert')).toHaveTextContent('Pas envoyé : le PC ne répond pas.');
    expect(screen.getByRole('button', { name: 'Rattacher à Ledge' })).toBeEnabled();
    act(() => t.deliver({ type: 'session.adopted', id: 'rex', path: 'pane' }));
    expect(screen.queryByText('Rex est rattachée à Ledge.')).toBeNull();
  });

  it('a click, or a cancel, while the PC is already out of reach: nothing sent, « Pas envoyé » on the card (review-qa)', async () => {
    const { t, again } = shown({ adopt: 'pane' });
    act(() => t.set('pc_offline'));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Rattacher à Ledge' })); });
    expect(t.of('session.adopt')).toEqual([]);
    expect(screen.getByRole('alert')).toHaveTextContent('Pas envoyé : le PC ne répond pas.');
    expect(screen.getByRole('button', { name: 'Rattacher à Ledge' })).toBeEnabled();
    again({ adopt: 'resume', adopting: { step: 'waiting' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Annuler' })); });
    expect(t.of('session.adopt')).toEqual([]);
    expect(screen.getByRole('alert')).toHaveTextContent('Pas envoyé : le PC ne répond pas.');
  });

  it('a reconnection forgets a failure whose session moved on (review-qa)', async () => {
    const { t } = shown({ adopt: 'pane' });
    fireEvent.click(screen.getByRole('button', { name: 'Rattacher à Ledge' }));
    const sent = t.of('session.adopt')[0] as { op: string };
    await act(async () => { t.deliver({ type: 'operation.result', op: sent.op, status: 'applied' }); });
    act(() => t.deliver({ type: 'session.adopt.failed', id: 'rex', reason: 'pane_not_found' }));
    expect(t.store.getState().adoptFailures.rex).toBeDefined();
    act(() => t.deliver(withAdopt([session('rex', { name: 'Rex', readOnly: true, adopt: 'pane', state: 'working' })])));
    expect(t.store.getState().adoptFailures.rex).toBeUndefined();
  });

  it('nothing without the PC\'s adopt; a failure holds while the session keeps its state', () => {
    expect(adoptShown(false, session('rex', { readOnly: true, adopt: 'pane' }), undefined)).toBe(false);
    expect(adoptShown(true, session('rex', { readOnly: true }), undefined)).toBe(false);
    expect(currentFailure({ reason: 'stop_failed', state: 'idle' }, 'working')).toBeNull();
    expect(currentFailure({ reason: 'stop_failed', state: 'idle' }, 'idle')).not.toBeNull();
  });
});
