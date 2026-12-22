// #40 PR 2a (docs/mockups/ledge-remove-chat-d1-d3-d6.html and ledge-remove-chat-p2.html): what the chat and « À toi » did, in its new
// place on Desktop. D1 the requests' badge and the island's targets (#194 moved the « Demandes » block's cards into the Missions
// board's drawer: test/asks.test.tsx), D3 the Tasks view, D5 a report in it, D7 the badges, D10 a failed handover.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { fakeSession } from '@ledge/fleet/test/mockDaemon';
import type { HumanAsk, Task } from '@ledge/protocol';
import { LangProvider } from '../src/i18n/lang';
import { openRequests } from '../src/asks/model';
import { TasksPane, tasksBadge } from '../src/tasks/TasksView';
import type { TasksApi } from '../src/tasks/useTasksApi';
import { parseTarget } from '../src/open/target';
import { reliefFailedShown } from '../src/session/relief';
import { layoutReducer, loadLayout } from '../src/workspace/layout';
import { boot, closeDaemons, PROJECTS } from './helpers';

afterEach(async () => { vi.useRealTimers(); cleanup(); localStorage.clear(); await closeDaemons(); });

const T = (min: number) => new Date(Date.UTC(2026, 10, 27, 16, min)).toISOString();
const ask = (id: string, o: Partial<HumanAsk> = {}): HumanAsk => ({
  id, kind: 'decision', alert: false, priority: 'routine', from: { seat: 'pilot-lead@ledge-dev', rig: 'ledge-dev', role: 'pilot.lead' },
  summary: `Ask ${id}`, body: 'The body.', bodyTruncated: false, detail: null, evidenceRef: null,
  questions: [{ id: 'q1', question: `Question ${id}?`, options: [{ id: 'a', label: 'Merge', recommended: true }, { id: 'b', label: 'Wait', recommended: false }], answer: null }],
  createdAt: T(0), updatedAt: T(0), ...o
} as HumanAsk);
describe('D1 the requests\' badge and the island\'s targets', () => {
  it('the badge leaves the updates out', () => {
    const list = [ask('old', { createdAt: T(1) }), ask('new', { createdAt: T(9) }), ask('urgent', { priority: 'urgent', createdAt: T(2) }), ask('crit', { priority: 'critical', createdAt: T(0) }), ask('news', { kind: 'update', createdAt: T(5) })];
    expect(openRequests({ asks: list })).toBe(4);
    expect(openRequests(undefined)).toBe(0);
  });

  it('the island\'s targets: a request, the requests, a task', () => {
    expect(parseTarget(JSON.stringify({ kind: 'ask', id: 'q1' }))).toEqual({ kind: 'ask', id: 'q1' });
    expect(parseTarget(JSON.stringify({ kind: 'requests' }))).toEqual({ kind: 'requests' });
    expect(parseTarget(JSON.stringify({ kind: 'task', id: 't7' }))).toEqual({ kind: 'task', id: 't7' });
    expect(parseTarget(JSON.stringify({ kind: 'task' }))).toBeNull();
  });
});

describe('D3 and D5: the Tasks view', () => {
  const T0 = T(0);
  const task = (id: string, extra: Partial<Task> = {}): Task => ({ id, title: `Task ${id}`, giver: 'otto', giverName: 'Otto', owner: 'ledge', ownerName: 'Ledge', state: 'open', at: T0, updatedAt: T0, log: [], ...extra });
  const report = task('r-4', { title: 'The island test fails under load', report: { kind: 'bug', title: 'The island test fails under load', detail: 'island.spec: the release comes after Esc.' } } as Partial<Task>);
  const api = (tasks: Task[]): TasksApi => ({ tasks, seen: vi.fn(), handover: vi.fn(), later: new Map(), near: 0.8, putLater: vi.fn(), answer: vi.fn(() => Promise.resolve(undefined)), answerNote: vi.fn() });

  it('the badge counts the decisions waiting, a report among them; not a routine\'s request, not a closed one', () => {
    const tasks = [task('t-13'), report, task('t-14', { owner: 'pim', ownerName: 'Pim' }), task('t-15', { state: 'done' }), task('r-1', { routine: { kind: 'approve', id: 'r000001', name: 'x' } } as Partial<Task>)];
    expect(tasksBadge(tasks)).toBe(2);
  });

  it('a report is a « ? » row with the « signalement » pill; its detail is the report card', () => {
    const onShow = vi.fn();
    const { rerender } = render(<LangProvider lang="fr"><TasksPane api={api([task('t-13'), report])} task={null} seen={0} state="ready" onShow={onShow} /></LangProvider>);
    const row = document.querySelector<HTMLElement>('[data-task="r-4"]')!;
    expect(row.querySelector('.mk')).toHaveTextContent('?');
    expect(row).toHaveTextContent('r-4 · Otto · signalement');
    fireEvent.click(row);
    expect(onShow).toHaveBeenCalledWith('r-4');
    const handlers = { client: { send: vi.fn(), onMessage: vi.fn(() => () => {}) } as never, desktop: '0.68.0', onEdit: vi.fn(), onCreated: vi.fn(), onOpenUrl: vi.fn() };
    rerender(<LangProvider lang="fr"><TasksPane api={api([task('t-13'), report])} task="r-4" seen={0} state="ready" onShow={onShow} report={handlers} /></LangProvider>);
    const detail = screen.getByRole('region', { name: 'The island test fails under load' });
    expect(within(detail).getByRole('button', { name: 'Créer l’issue' })).toBeVisible();
    expect(within(detail).getByRole('button', { name: 'Modifier avant' })).toBeVisible();
    expect(within(detail).getByRole('button', { name: 'Ignorer' })).toBeVisible();
    expect(within(detail).queryByRole('button', { name: 'Répondre' })).toBeNull();
  });

  it('a « Voir dans Tâches » shows the view and never folds it; the layout keeps « tasks » across a reload', () => {
    const l = { ...loadLayout(), sideOpen: true, sideView: 'tasks' as const };
    expect(layoutReducer(l, { type: 'showView', view: 'tasks' })).toBe(l);
    expect(layoutReducer({ ...l, sideOpen: false }, { type: 'showView', view: 'tasks' })).toMatchObject({ sideOpen: true, sideView: 'tasks' });
    localStorage.setItem('ledge.ide.layout', JSON.stringify({ ...l }));
    expect(loadLayout().sideView).toBe('tasks');
  });
});

describe('D7 and D10 in the app', () => {
  const ctx = (used: number) => ({ used, window: 200_000, at: T(0) });

  it('Projects carries the sessions\' badge (red for an approval, else amber); Tasks its decisions', async () => {
    const { d } = await boot({ projects: PROJECTS, sessions: [
      fakeSession('otto', { name: 'Otto', cwd: '/w/ledge', state: 'waiting_permission', pending: { kind: 'permission', text: 'rm -rf build', source: 'hook' } as never }),
      fakeSession('nova', { name: 'Nova', cwd: '/w/ledge', state: 'waiting_input', pending: { kind: 'question', text: 'Which?', source: 'hook' } as never })
    ] });
    const bar = within(screen.getByRole('navigation', { name: 'Activity bar' }));
    await waitFor(() => expect(bar.getByRole('button', { name: 'Projects' }).querySelector('.ide-badge')).toHaveTextContent('1'));
    expect(bar.getByRole('button', { name: 'Projects' }).querySelector('.ide-badge')).not.toHaveClass('amber');
    expect(bar.queryByRole('button', { name: 'For you' })).toBeNull();   // « À toi » is gone (#40 PR 3)
    d.push({ type: 'task.updated', task: { id: 't-13', title: 'Pick the folder', giver: 'nova', giverName: 'Nova', owner: 'ledge', ownerName: 'Ledge', state: 'open', at: T(0), updatedAt: T(0), log: [] } });
    await waitFor(() => expect(bar.getByRole('button', { name: 'Tasks (Ctrl+/)' }).querySelector('.ide-badge.amber')).toHaveTextContent('1'));
  });

  it('Ctrl+/ after a « Voir dans Tâches »: back to the view shown before (review-qa2)', async () => {
    const { d, user } = await boot({ projects: PROJECTS, sessions: [fakeSession('otto', { name: 'Otto', cwd: '/w/ledge', state: 'working' })] });
    // A task Otto holds: pinned on its page, with « See in Tasks ».
    d.push({ type: 'task.updated', task: { id: 't-14', title: 'Review PR #36', giver: 'ledge', giverName: 'Ledge', owner: 'otto', ownerName: 'Otto', state: 'taken', at: T(0), updatedAt: T(0), log: [] } });
    await user.click((await screen.findAllByRole('button', { name: /^Otto/ })).find(b => b.closest('.st-row'))!);
    const see = await screen.findByRole('button', { name: 'See the tasks' });
    const bar = within(screen.getByRole('navigation', { name: 'Activity bar' }));
    await user.click(bar.getByRole('button', { name: 'OpenRig rigs' }));
    await waitFor(() => expect(bar.getByRole('button', { name: 'OpenRig rigs' })).toHaveClass('on'));
    await user.click(see);
    await waitFor(() => expect(bar.getByRole('button', { name: 'Tasks (Ctrl+/)' })).toHaveClass('on'));
    act(() => { (document.activeElement as HTMLElement | null)?.blur(); });
    await user.keyboard('{Control>}/{/Control}');
    await waitFor(() => expect(bar.getByRole('button', { name: 'OpenRig rigs' })).toHaveClass('on'));
  });

  it('a failed handover: the tree row says it in red, the session page has its strip with « Retry », which hands over again', async () => {
    const handover = { state: 'failed' as const, at: T(0), reason: 'Codex offline' };
    expect(reliefFailedShown({ handover, context: ctx(180_000) }, 0.8)).toBe(true);
    expect(reliefFailedShown({ handover, context: ctx(20_000) }, 0.8)).toBe(false);
    expect(reliefFailedShown({ handover: { ...handover, state: 'launching' }, context: ctx(180_000) }, 0.8)).toBe(false);
    const { d, user } = await boot({ projects: PROJECTS, sessions: [fakeSession('nova', { name: 'Nova', cwd: '/w/ledge', state: 'idle', context: ctx(182_000), handover })] });
    const treeNova = async () => (await screen.findAllByRole('button', { name: /^Nova/ })).find(b => b.closest('.st-row'))!;
    const row = (await treeNova()).closest('.st-row') as HTMLElement;
    // design-ux (track a): the ◔ in red, no label: the name stays whole.
    expect(row.querySelector('.st-ctx.failed')).toHaveTextContent('');
    expect(row.querySelector('.st-ctx.failed')).toHaveAttribute('aria-label', 'relief failed');
    expect(row.querySelector('.st-ctx.failed')).toHaveAttribute('title', 'Codex offline');
    await user.click(await treeNova());
    await waitFor(() => expect(document.querySelectorAll('.relief-failed')).toHaveLength(1));
    const strip = document.querySelector<HTMLElement>('.relief-failed')!;
    expect(strip).toHaveAttribute('role', 'alert');
    expect(strip).toHaveTextContent('Handover of Nova failed: Codex offline');
    await user.click(within(strip).getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(d.received.some(m => m.type === 'session.handover' && m.id === 'nova')).toBe(true));
  });
});
