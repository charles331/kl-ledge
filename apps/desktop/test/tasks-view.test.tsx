// « Tâches » (lot 12, docs/mockups/ledge-ide-tasks-history.html, cards 2 to 9), a view of the activity bar since #40 D3.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { Task } from '@ledge/protocol';
import type { PeerView } from '@ledge/fleet';
import { LangProvider } from '../src/i18n/lang';
import { TasksPane, type ListState } from '../src/tasks/TasksView';
import type { TasksApi } from '../src/tasks/useTasksApi';

const T0 = '2026-11-09T09:12:00.000Z';
const task = (id: string, extra: Partial<Task> = {}): Task => ({ id, title: `Task ${id}`, giver: 'ledge', giverName: 'Ledge', owner: 'otto', ownerName: 'Otto', state: 'open', at: T0, updatedAt: T0, log: [{ at: T0, by: 'Ledge', what: 'given to Otto' }], ...extra });
// Oldest first, as the fleet keeps them: the list shows the latest first.
const TASKS = [
  task('t-9', { state: 'refused', owner: 'lu', ownerName: 'Lu', result: 'Not mine.' }),
  task('t-12', { state: 'done', owner: 'pim', ownerName: 'Pim', text: 'Fail first.', result: 'Test added.' }),
  task('t-13', { giver: 'nova', giverName: 'Nova', owner: 'ledge', ownerName: 'Ledge', title: 'Pick the folder' }),
  task('t-14', { state: 'taken' })
];
const api = (tasks: Task[] = TASKS): TasksApi => ({ tasks, seen: vi.fn(), handover: vi.fn(), later: new Map(), near: 0.8, putLater: vi.fn(), answer: vi.fn(() => Promise.resolve(undefined)), answerNote: vi.fn() });

function Tasks({ tasks = TASKS, state = 'ready' as ListState, seen = 0, onShow = vi.fn() as (id: string | null) => void, task: shown = null as string | null }) {
  return <LangProvider lang="en"><TasksPane api={api(tasks)} task={shown} seen={seen} state={state} onShow={onShow} /></LangProvider>;
}
const rows = () => screen.queryAllByRole('button').filter(b => b.classList.contains('rt-trow'));

describe('« Tâches »', () => {
  it('the latest first, a mark each (? a decision awaited, ✓ done, ! refused, ○ open), then « id · from X to Y · state »', () => {
    render(<Tasks />);
    expect(rows().map(r => r.dataset.task)).toEqual(['t-14', 't-13', 't-12', 't-9']);
    expect(rows().map(r => r.querySelector('.mk')!.textContent)).toEqual(['○', '?', '✓', '!']);
    expect(rows()[1]).toHaveTextContent('t-13 · from Nova to Ledge · decision');
    expect(rows()[2]).toHaveTextContent('t-12 · from Ledge to Pim · done');
  });

  it('a click asks for the detail; the detail replaces the list: text, result, its history, « ‹ Tasks » back', () => {
    const onShow = vi.fn();
    const { rerender } = render(<Tasks onShow={onShow} />);
    fireEvent.click(rows()[2]!);
    expect(onShow).toHaveBeenCalledWith('t-12');
    rerender(<Tasks onShow={onShow} task="t-12" />);
    expect(rows()).toHaveLength(0);
    const detail = screen.getByRole('region', { name: 'Task t-12' });
    expect(within(detail).getByRole('heading', { level: 3 })).toHaveTextContent('t-12 · Task t-12');
    expect(detail).toHaveTextContent('from Ledge to Pim · done');
    expect(detail).toHaveTextContent('Fail first.');
    expect(detail).toHaveTextContent('Result : Test added.');
    expect(within(detail).getByRole('listitem')).toHaveTextContent('Ledge : given to Otto');
    fireEvent.click(screen.getByRole('button', { name: '‹ Tasks' }));
    expect(onShow).toHaveBeenLastCalledWith(null);
  });

  it('the filters are kept across a detail, and go back to All / Anyone with a « See » from elsewhere', () => {
    const { rerender } = render(<Tasks />);
    fireEvent.change(screen.getByRole('combobox', { name: 'Filters' }), { target: { value: 'closed' } });
    expect(rows().map(r => r.dataset.task)).toEqual(['t-12', 't-9']);
    rerender(<Tasks task="t-12" />);
    rerender(<Tasks />);
    expect(screen.getByRole('combobox', { name: 'Filters' })).toHaveValue('closed');
    rerender(<Tasks seen={1} />);
    expect(screen.getByRole('combobox', { name: 'Filters' })).toHaveValue('all');
    expect(rows()).toHaveLength(4);
  });

  it('empty: « No task. »; filters leaving nothing: said, with « Clear filters »', () => {
    const { unmount } = render(<Tasks tasks={[]} />);
    expect(screen.getByText('No task.')).toBeInTheDocument();
    unmount();
    render(<Tasks tasks={[task('t-1')]} />);
    fireEvent.change(screen.getByRole('combobox', { name: 'Giver' }), { target: { value: 'decisions' } });
    expect(screen.getByText('No task matches these filters.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(rows()).toHaveLength(1);
  });

  it('before the local daemon\'s first state: « Connecting… » in place of the list; offline: the last list dimmed under a banner, rows still open, Answer off', () => {
    const onShow = vi.fn();
    const { rerender } = render(<Tasks state="connecting" />);
    expect(screen.getByRole('status')).toHaveTextContent('Connecting to the local daemon…');
    expect(rows()).toHaveLength(0);
    rerender(<Tasks state="offline" onShow={onShow} />);
    expect(screen.getByRole('status')).toHaveTextContent('Local daemon offline: this is the last list received.');
    expect(document.querySelector('.rt-list')).toHaveClass('dim');
    fireEvent.click(rows()[0]!);
    expect(onShow).toHaveBeenCalledWith('t-14');
    rerender(<Tasks state="offline" task="t-13" />);
    expect(screen.getByRole('button', { name: 'Answer' })).toBeDisabled();
  });

  it('a decision awaited: its detail says who asks, « Answer » opens the answer form', () => {
    render(<Tasks task="t-13" />);
    expect(screen.getByRole('region', { name: 'Pick the folder' })).toHaveTextContent('Nova');
    fireEvent.click(screen.getByRole('button', { name: 'Answer' }));
    expect(screen.queryByRole('textbox')).toBeInTheDocument();
  });
});


describe('« Tâches »: a task given to another machine (#81, mockup ledge-cross-machine, scenarios 5-9)', () => {
  // 18:40 local time today; 19:30 now; the lost one last seen on Sept 1.
  const now = new Date(2026, 11, 2, 19, 30);
  const seen = new Date(2026, 11, 2, 18, 40).toISOString();
  const old = new Date(2026, 8, 1, 9, 12).toISOString();
  const copy = (id: string, machine: string, extra: Partial<Task> = {}): Task =>
    task(id, { giver: 'nova', giverName: 'Nova', owner: `${machine}:vm`, ownerName: `${machine}:VM-test`, state: 'taken', ownerMachine: { link: `out:${machine.toLowerCase()}`, name: machine }, seenAt: seen, ...extra });
  const COPIES = [
    copy('t-38', 'VM', { state: 'dropped', log: [{ at: T0, by: 'Nova', what: 'donnée' }, { at: T0, by: 'Ledge', what: 'expirée sur VM avant que son résultat te parvienne', op: 'drop' }] }),
    copy('t-41', 'VM', { state: 'done' }),
    copy('t-43', 'NAS', { ownerName: 'NAS:Rex', seenAt: old }),
    copy('t-44', 'VM')
  ];
  const status = (address: string, state: 'linked' | 'unreachable') => ({ address, label: address, direction: 'out' as const, state, rows: [] });
  const down: PeerView = { name: 'PC', machines: [status('VM', 'unreachable'), status('NAS', 'unreachable')] };
  const up: PeerView = { name: 'PC', machines: [status('VM', 'linked'), status('NAS', 'linked')] };
  const show = (lang: 'fr' | 'en', peer: PeerView | null, shown: string | null = null) =>
    render(<LangProvider lang={lang}><TasksPane api={api(COPIES)} task={shown} seen={0} state="ready" onShow={vi.fn()} peer={peer} /></LangProvider>);
  const row = (id: string) => rows().find(r => r.dataset.task === id)!;

  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(now); });
  afterEach(() => { vi.useRealTimers(); cleanup(); });

  it('the owner carries its machine; while its link is down, an open copy says since when, in orange, then « probably lost » in red', () => {
    show('fr', down);
    expect(row('t-44')).toHaveTextContent('t-44 · de Nova à VM-test (VM) · prise');
    expect(within(row('t-44')).getByTitle('Adresse : VM:VM-test')).toBeInTheDocument();
    expect(row('t-44').querySelector('.rt-news')).toHaveTextContent(/^sans nouvelles de VM depuis 18:40$/);
    expect(row('t-44').querySelector('.rt-news')).not.toHaveClass('lost');
    expect(row('t-43').querySelector('.rt-news')).toHaveTextContent(/^résultat probablement perdu · sans nouvelles de NAS depuis le 1er sept\.$/);
    expect(row('t-43').querySelector('.rt-news')).toHaveClass('lost');
    // The state stands apart from the names: on a narrow pane the line wraps, and neither is cut.
    expect(row('t-38').querySelector('.rt-tstate')).toHaveTextContent(/^· abandonnée$/);
    expect(row('t-38').querySelector('.rt-twho')).toHaveTextContent(/^t-38 · de Nova à VM-test \(VM\)$/);
    // Closed: no news line.
    expect(row('t-41').querySelector('.rt-news')).toBeNull();
    expect(row('t-38').querySelector('.rt-news')).toBeNull();
  });

  it('while the link is up, the row shows only its state; a daemon that says nothing of its links adds nothing', () => {
    show('fr', up);
    expect(document.querySelectorAll('.rt-news')).toHaveLength(0);
    cleanup();
    show('fr', null);
    expect(document.querySelectorAll('.rt-news')).toHaveLength(0);
  });

  it('the detail: « état vu à » in its meta, and a well that explains, orange then red', () => {
    show('fr', down, 't-44');
    const detail = screen.getByRole('region', { name: 'Task t-44' });
    expect(detail.querySelector('.rt-meta')).toHaveTextContent(/^de Nova à VM-test \(VM\) · prise · état vu à 18:40$/);
    expect(detail.querySelector('.rt-news')).toHaveClass('warn');
    expect(detail.querySelector('.rt-news')).toHaveTextContent('Sans nouvelles de VM depuis 18:40. La tâche avance peut-être là-bas : son état se met à jour quand VM répond.');
    cleanup();
    show('en', down, 't-43');
    const lost = screen.getByRole('region', { name: 'Task t-43' });
    expect(lost.querySelector('.rt-meta')).toHaveTextContent(/state seen at Sept 1, 09:12$/);
    expect(lost.querySelector('.rt-news')).toHaveClass('bad');
    expect(lost.querySelector('.rt-news')).toHaveTextContent('No news from NAS since Sept 1. NAS keeps a closed task for 90 days only: its result is probably lost. The next link will tell.');
    // In French the month's abbreviation ends the sentence: one full stop, not two.
    cleanup();
    show('fr', down, 't-43');
    expect(screen.getByRole('region', { name: 'Task t-43' }).querySelector('.rt-news')).toHaveTextContent(/^Sans nouvelles de NAS depuis le 1er sept\. NAS ne garde une tâche close que 90 jours/);
  });

  it('an expired copy: « abandonnée », and Ledge\'s log line in orange, in the user\'s language', () => {
    show('en', down, 't-38');
    const detail = screen.getByRole('region', { name: 'Task t-38' });
    expect(detail.querySelector('.rt-meta')).toHaveTextContent(/^from Nova to VM-test \(VM\) · dropped$/);
    const line = within(detail).getAllByRole('listitem')[1]!;
    expect(line).toHaveTextContent('Ledge : expired on VM before its result reached you');
    expect(line).toHaveClass('warn');
    expect(within(detail).getAllByRole('listitem')[0]).not.toHaveClass('warn');
  });

  it('on the owner\'s machine, the task comes « de Nova (PC) »', () => {
    render(<LangProvider lang="fr"><TasksPane api={api([task('t-45', { giver: 'PC:nova', giverName: 'PC:Nova', owner: 'vm', ownerName: 'VM-test', state: 'taken', giverMachine: { daemonId: 'a'.repeat(32), name: 'PC', task: 't-45' } })])}
      task={null} seen={0} state="ready" onShow={vi.fn()} /></LangProvider>);
    expect(rows()[0]).toHaveTextContent('t-45 · de Nova (PC) à VM-test · prise');
  });
});
