import { memo, useEffect, useRef, useState, type JSX, type MouseEvent } from 'react';
import type { Project, Session } from '@ledge/protocol';
import { botState } from '@ledge/ui/bots/poseFor';
import { Icon, ICONS } from '@ledge/ui/ui/icons';
import { useI18n } from '../i18n/lang';
import { openClick, type NavAction } from '../nav/state';
import { SHELL_ICONS } from '../shell/icons';
import { SessionBot, StateBadge } from '../shell/SessionBot';
import type { Filing } from './filing';
import { MoveTo } from './MoveTo';
import { machineOf, taskOf } from '../nav/agents';
import { SessionName } from '@ledge/ui/ui/SessionName';

/** What a card does; see Unassigned's `api`. */
interface CardApi {
  open(e: MouseEvent<HTMLElement>, id: string): void;
  menu(s: Session, e: MouseEvent<HTMLElement>): void;
  drag(s: Session): ReturnType<Filing['dragProps']>;
  assign(id: string | null): void;
  dispatch(a: NavAction): void;
  filing: Filing;
}

/** One agent's card in « Sans projet ». Memo: a daemon push redraws only the cards whose session or state changed (#126). */
const Card = memo(function Card({ s, n, dragged, focused, open, paused, projects, api }: {
  s: Session; n: number; dragged: boolean; focused: boolean; open: boolean; paused: boolean; projects: readonly Project[]; api: CardApi;
}): JSX.Element {
  const { t } = useI18n();
  const task = taskOf(s);
  const drag = api.drag(s);
  return (
    <div {...drag} onDragStart={e => { api.assign(null); drag.onDragStart(e); }} title={t.filing.grip} onContextMenu={e => api.menu(s, e)}
      className={`unassigned-card ${dragged ? 'is-dragged' : ''} ${focused ? 'keyboard-selected' : ''}`}>
      <span className="drag-grip" aria-hidden="true"><i /><i /><i /><i /><i /><i /></span>
      <button className="unassigned-open" data-agent={s.id} aria-label={`${s.name}, ${task}`} onClick={e => api.open(e, s.id)}>
        <SessionBot session={s} size={56} paused={paused} />
        <span className="unassigned-copy">
          <strong><SessionName session={s} />{n >= 1 && n <= 9 && <span className="seat-shortcut">Alt {n}</span>}</strong>
          <span title={task}>{task}</span>
          <code>{machineOf(s)} · {s.cwd}</code>
        </span>
      </button>
      <div className="unassigned-actions">
        <StateBadge state={botState(s)} offline={!!s.offline} />
        <span className="spacer" />
        <MoveTo session={s} projects={projects} filing={api.filing} dispatch={api.dispatch} open={open} onOpenChange={o => api.assign(o ? s.id : null)} className="assign-wrap" />
      </div>
    </div>
  );
});

/** « Sans projet » (observatory.tsx, `unassigned-zone` in atelier mode): the agents Ledge ties to no project wait in a
 *  taped-off area, one card each. A card drags onto a table or a sidebar project, or « Ranger dans… » files it (filing). */
export function Unassigned({ sessions, order, focusedId, paused, dispatch, filing, projects, onMenu }: { sessions: readonly Session[]; order: readonly Session[]; focusedId: string | null; paused: boolean; dispatch: (a: NavAction) => void; filing: Filing; projects: readonly Project[]; onMenu(s: Session, e: MouseEvent<HTMLElement>): void }): JSX.Element | null {
  const { t } = useI18n();
  // The card whose « Ranger dans… » menu is open.
  const [assigning, setAssigning] = useState<string | null>(null);
  // The menu's session left the zone (filed, gone): the menu goes with it.
  useEffect(() => { if (assigning !== null && !sessions.some(s => s.id === assigning)) setAssigning(null); }, [sessions, assigning]);
  const live = useRef({ dispatch, filing, onMenu });
  live.current = { dispatch, filing, onMenu };
  // One object for the zone's whole life, reading its latest props when called: it never makes a card draw again. MoveTo reads
  // `filing` only when a project is chosen, so it gets a stand-in that hands the call to the current one.
  const api = useRef<CardApi>({
    open: (e, id) => live.current.dispatch(openClick(id, e)),
    menu: (s, e) => live.current.onMenu(s, e),
    drag: s => live.current.filing.dragProps(s),
    assign: id => setAssigning(id),
    dispatch: a => live.current.dispatch(a),
    filing: {
      get dragging() { return live.current.filing.dragging; },
      get over() { return live.current.filing.over; },
      get seated() { return live.current.filing.seated; },
      dragProps: s => live.current.filing.dragProps(s),
      dropProps: id => live.current.filing.dropProps(id),
      canFile: (s, id) => live.current.filing.canFile(s, id),
      canFileWithFolder: (s, id) => live.current.filing.canFileWithFolder(s, id),
      file: (s, id, o) => live.current.filing.file(s, id, o),
      markSeated: id => live.current.filing.markSeated(id)
    }
  }).current;
  if (sessions.length === 0) return null;
  return (
    <section className="unassigned-zone atelier" aria-labelledby="unassigned-title">
      <div className="unassigned-heading">
        <Icon d={SHELL_ICONS.unassigned} size={15} />
        <h2 id="unassigned-title">{t.side.unassigned}</h2>
        <span className="muted">{t.atelier.unassignedHint}</span>
      </div>
      <div className="unassigned-list">
        {sessions.map(s => (
          <Card key={s.id} s={s} n={order.findIndex(o => o.id === s.id) + 1} dragged={filing.dragging?.id === s.id} focused={focusedId === s.id}
            open={assigning === s.id} paused={paused} projects={projects} api={api} />
        ))}
      </div>
    </section>
  );
}
