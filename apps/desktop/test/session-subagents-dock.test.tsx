import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import type { Helper, Session, ThreadItem } from '@ledge/protocol';
import { fakeSession } from '@ledge/fleet/test/mockDaemon';
import { boot, PROJECTS } from './helpers';

const ago = (s: number) => new Date(Date.now() - s * 1000).toISOString();

async function openWith(sessionPatch: Partial<Session>, items: ThreadItem[], lang: 'fr' | 'en' = 'fr') {
  if (lang === 'fr') localStorage.setItem('desktop.lang', 'fr');
  const session = fakeSession('ida', { name: 'Ida', cwd: '/w/ledge', state: 'working', ...sessionPatch });
  const env = await boot({ projects: PROJECTS, sessions: [session], list: true, ...(lang === 'fr' ? { lang: 'fr' } : {}) });
  env.d.thread('ida', items);
  await env.user.click(env.side.getByRole('button', { name: /^Ida/ }));
  await waitFor(() => expect(document.querySelector('.session-page')?.getAttribute('data-session')).toMatch(/ida/));
  return { ...env, session };
}

const dock = () => document.querySelector<HTMLElement>('.sa-dock');

afterEach(() => { cleanup(); localStorage.clear(); });

describe('SubagentsDock above the composer (docs/mockups/ledge-subagents-dock.html)', () => {
  it('D1/D2/D3: renders active subagents docked above the composer, urgent first, with live tool activity, and folds to one line', async () => {
    const helpers: Helper[] = [
      { id: 'h1', kind: 'Explore', task: 'Lire Reply.tsx', state: 'working' },
      { id: 'h2', kind: 'Finished', task: 'Déjà fini', state: 'exited', finishedAt: ago(10) },
      { id: 'h3', kind: 'deploy-check', task: 'Lancer Playwright', state: 'waiting_permission' }
    ];
    const items: ThreadItem[] = [
      { kind: 'prompt', id: 'p1', at: ago(60), turn: 1, text: 'Analyse et vérifie.' },
      { kind: 'helper', id: 'h1', at: ago(40), turn: 1, task: 'Lire Reply.tsx', agentType: 'Explore', state: 'working' },
      { kind: 'tool', id: 't1', at: ago(15), turn: 1, helperId: 'h1', tool: 'Read', label: '/w/ledge/apps/desktop/src/session/Reply.tsx', status: 'running', files: [] },
      { kind: 'helper', id: 'h2', at: ago(50), turn: 1, task: 'Déjà fini', agentType: 'Finished', state: 'exited' },
      { kind: 'helper', id: 'h3', at: ago(30), turn: 1, task: 'Lancer Playwright', agentType: 'deploy-check', state: 'working' }
    ];
    const { user } = await openWith({ helpers }, items);
    await waitFor(() => expect(dock()).not.toBeNull());
    // Active-only (D2): Finished is excluded; urgent-first (D3): deploy-check comes before Explore.
    expect([...dock()!.querySelectorAll('.sa-row-name')].map(el => el.textContent)).toEqual(['deploy-check', 'Explore']);
    expect(dock()!.querySelector('[data-dock-helper="h3"]')).toHaveClass('is-urgent');
    expect(dock()!.querySelector('[data-dock-helper="h1"] .sa-row-act')).toHaveTextContent('Lecture');
    expect(dock()!.querySelector('[data-dock-helper="h1"] .sa-row-act')).toHaveTextContent('Reply.tsx');
    // Docked directly onto the composer form (not detached).
    expect(dock()).not.toHaveClass('detached');
    expect(dock()!.closest('.session-reply')).not.toBeNull();

    // Header toggles fold/unfold (D1).
    const toggle = dock()!.querySelector<HTMLButtonElement>('.sa-head')!;
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(dock()!.querySelector('.sa-list')).toBeNull();
    expect(toggle).toHaveTextContent('deploy-check, Explore');
    await user.click(toggle);
    expect(dock()!.querySelector('.sa-list')).not.toBeNull();
  });

  it('D5: detaches and auto-folds to one line when PendingCard appears, and unfolds again when resolved', async () => {
    const helpers: Helper[] = [
      { id: 'h1', kind: 'Explore', task: 'Lire', state: 'working' },
      { id: 'h2', kind: 'deploy-check', task: 'Tester', state: 'working' }
    ];
    const { d, session, user } = await openWith({ helpers }, [{ kind: 'prompt', id: 'p1', at: ago(30), turn: 1, text: 'Go' }]);
    await waitFor(() => expect(dock()!.querySelector('.sa-list')).not.toBeNull());
    expect(dock()).not.toHaveClass('detached');

    // A permission request arrives: dock detaches above PendingCard and auto-folds to 1 line.
    act(() => d.upsert({
      ...session,
      state: 'waiting_permission',
      pending: { kind: 'permission', tool: 'Bash', text: 'pnpm test', source: 'hook', helperId: 'h2' },
      helpers: [helpers[0]!, { ...helpers[1]!, state: 'waiting_permission' }]
    }));
    await waitFor(() => expect(dock()).toHaveClass('detached'));
    expect(dock()!.querySelector('.sa-head')).toHaveAttribute('aria-expanded', 'false');
    expect(dock()!.querySelector('.sa-list')).toBeNull();
    expect(document.querySelector('.pending-card')).not.toBeNull();
    // Dock precedes PendingCard in DOM order.
    expect(dock()!.compareDocumentPosition(document.querySelector('.pending-card')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // User can still unfold manually while PendingCard is up.
    await user.click(dock()!.querySelector('.sa-head')!);
    expect(dock()!.querySelector('.sa-list')).not.toBeNull();
    // Re-fold, then clear pending: dock re-docks and restores open state.
    await user.click(dock()!.querySelector('.sa-head')!);
    act(() => d.upsert({ ...session, state: 'working', pending: undefined, helpers }));
    await waitFor(() => expect(dock()).not.toHaveClass('detached'));
    expect(dock()!.querySelector('.sa-head')).toHaveAttribute('aria-expanded', 'true');
    expect(dock()!.querySelector('.sa-list')).not.toBeNull();
  });

  it('D6: clicking a subagent row opens its live thread in SidePane beside the parent, toggles on second click, and stays readable once finished', async () => {
    const helpers: Helper[] = [{ id: 'h1', kind: 'Explore', task: 'Cartographier Reply.tsx', state: 'working' }];
    const items: ThreadItem[] = [
      { kind: 'prompt', id: 'p1', at: ago(60), turn: 1, text: 'Regarde.' },
      { kind: 'helper', id: 'h1', at: ago(40), turn: 1, task: 'Cartographier Reply.tsx', agentType: 'Explore', state: 'working' },
      { kind: 'message', id: 'hm1', at: ago(20), turn: 1, helperId: 'h1', text: 'J’ai trouvé le point d’ancrage dans Reply.tsx.' }
    ];
    const { d, session, user } = await openWith({ helpers }, items);
    await waitFor(() => expect(dock()).not.toBeNull());

    const row = () => dock()!.querySelector<HTMLButtonElement>('[data-dock-helper="h1"]')!;
    await user.click(row());
    const pane = await screen.findByRole('complementary', { name: 'Volet de lecture' });
    expect(within(pane).getByText('Explore')).toBeVisible();
    expect(within(pane).getByText(/point d’ancrage dans Reply\.tsx/)).toBeVisible();
    expect(row()).toHaveAttribute('aria-current', 'true');
    // Parent page is still active (not replaced).
    expect(document.querySelector('.session-page')).not.toHaveAttribute('data-helper');

    // Clicking the same row again toggles SidePane closed.
    await user.click(row());
    await waitFor(() => expect(screen.queryByRole('complementary', { name: 'Volet de lecture' })).toBeNull());

    // Open again, then finish the subagent: dock disappears, SidePane keeps the subagent readable as finished.
    await user.click(row());
    await screen.findByRole('complementary', { name: 'Volet de lecture' });
    act(() => d.upsert({ ...session, state: 'idle', helpers: [{ ...helpers[0]!, state: 'exited', finishedAt: ago(1) }] }));
    await waitFor(() => expect(dock()).toBeNull());
    const stillOpen = screen.getByRole('complementary', { name: 'Volet de lecture' });
    expect(within(stillOpen).getByText(/point d’ancrage dans Reply\.tsx/)).toBeVisible();
    expect(stillOpen.querySelector('[data-badge="done"]')).not.toBeNull();
  });

  it('D7 (#1): shows the dock with « en arrière-plan » while the parent session is idle and subagents keep working', async () => {
    const helpers: Helper[] = [{ id: 'b1', kind: 'bench-runner', task: 'Mesurer #126', state: 'working' }];
    await openWith({ state: 'idle', helpers }, [{ kind: 'prompt', id: 'p1', at: ago(60), turn: 1, text: 'Lance le bench.' }]);
    await waitFor(() => expect(dock()).not.toBeNull());
    expect(dock()!.querySelector('.sa-pill.bg')).toHaveTextContent('en arrière-plan');
    expect(dock()!.querySelector('.sa-row-name')).toHaveTextContent('bench-runner');
  });
});
