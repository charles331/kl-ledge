import { useRef, type JSX } from 'react';
import type { CardTask } from '@ledge/protocol';
import { useI18n } from '../../../i18n/lang';
import { useClock } from './Card';
import { actsOf, seatName } from './model';
import { TaskMenu, type TaskForms } from './TaskActs';

/** The groups of the list, in the order the person reads them. */
const GROUPS: ReadonlyArray<CardTask['state']> = ['mine', 'running', 'waiting', 'done', 'canceled'];

/** « En ce moment » (docs/mockups/ledge-missions-answer.html): the agents at work on the card and what each does; nothing when none is. */
export function Now({ tasks }: { tasks: readonly CardTask[] }): JSX.Element | null {
  const { t } = useI18n();
  const running = tasks.filter(x => x.state === 'running');
  if (running.length === 0) return null;
  return (
    <>
      <h4>{t.ide.openrigPage.missions.now}</h4>
      {running.map(x => (
        <div key={x.id} className="orb-doing"><i className="kc-act act-w" aria-hidden="true" /><div><b title={x.seat}>{seatName(x.seat)}</b><br />{x.title}</div></div>
      ))}
    </>
  );
}

/**
 * « Voir toutes les tâches (N) »: the card's tasks in place, grouped by state. A row opens on what it waits on or gave, and on its OpenRig
 * reference; a live one has its gestures there too (`forms`, absent when nothing can be done here). What is open is kept by the panel: a
 * task that changes group on a push stays open, with its form and the focus in it.
 */
export function Tasks({ tasks, all, onAll, opened, onToggle, live, forms, seats }: {
  tasks: readonly CardTask[]; /** The list is shown. */ all: boolean; onAll(): void; opened: ReadonlySet<string>; onToggle(id: string): void;
  /** The card still takes gestures. */ live: boolean; forms: TaskForms | undefined; seats: readonly string[];
}): JSX.Element | null {
  const { t } = useI18n();
  const m = t.ide.openrigPage.missions;
  const clock = useClock();
  const box = useRef<HTMLDivElement>(null);
  if (tasks.length === 0) return null;
  /** The control of a task that lost the focus when its row was drawn again in another group, else the row itself. */
  const refocus = (id: string, control: string | undefined) => {
    const row = [...box.current?.querySelectorAll<HTMLElement>('[data-task]') ?? []].find(e => e.dataset.task === id);
    ((control && row?.querySelector<HTMLElement>(`[data-f="${control}"]`)) || row?.querySelector<HTMLElement>('button'))?.focus();
  };
  return (
    <div ref={box} className="orb-tasks">
      <button type="button" className="orb-tasks-all" aria-expanded={all} onClick={onAll}>{all ? m.hideTasks : m.allTasks(tasks.length)}</button>
      {all && GROUPS.map(g => {
        const rows = tasks.filter(x => x.state === g);
        return rows.length > 0 && (
          <section key={g} aria-label={m.taskGroups[g]}>
            <h4>{m.taskGroups[g]}</h4>
            {rows.map(x => {
              const on = opened.has(x.id);
              // Its group says that it waits; its kind says why (« Bloquée », « Sans activité »).
              const acts = live ? actsOf(x) : [];
              const why = x.state === 'waiting' && x.kind ? m.kinds[x.kind] : null;
              return (
                <div key={x.id} className="orb-work" data-task={x.id}>
                  <button type="button" aria-expanded={on} onClick={() => onToggle(x.id)}>
                    <span>{x.title}<small title={x.seat}>{seatName(x.seat)}</small></span><time dateTime={x.at}>{clock(x.at)}</time>
                  </button>
                  {on && (
                    <div>
                      {(why || x.text) && <p>{[why, x.text].filter(Boolean).join(' · ')}</p>}
                      <p className="orb-ref">OpenRig · <code>{x.id}</code></p>
                      {/* A task that ended while the person typed a reason keeps it in view. */}
                      {forms && (acts.length > 0 || !!forms.of(x.id).reason.trim()) && <TaskMenu task={x} acts={acts} forms={forms} seats={seats} onGone={c => refocus(x.id, c)} />}
                    </div>
                  )}
                </div>
              );
            })}
          </section>
        );
      })}
    </div>
  );
}
