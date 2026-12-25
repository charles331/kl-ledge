import { useEffect, useMemo, useRef, useState, type DragEvent, type JSX, type MouseEvent, type ReactNode } from 'react';
import type { Project, Projects, Session, Task } from '@ledge/protocol';
import { Button } from '@ledge/ui/ui/Button';
import { Icon, ICONS } from '@ledge/ui/ui/icons';
import { useI18n } from '../i18n/lang';
import { useMotionPreferences } from '../motionPreferences';
import { activeCount } from '../nav/agents';
import type { ContextMenuState } from '../manage/useContextMenu';
import type { SessionActions } from '../manage/useSessionActions';
import { useScreenKeys } from '../nav/screenKeys';
import { asPreview } from '../workspace/intent';
import { useTabPlace } from '../workspace/tabPlace';
import type { NavAction, NavState } from '../nav/state';
import { roomTileWidth, sceneOf, walkOrder, type AtelierTable } from './layout';
import { useGrouping } from '../openrig/grouping';
import { ProjectRoom } from './ProjectRoom';
import { LedgeDesk } from './LedgeDesk';
import { MessageLayer, useMessageClock } from './MessageLayer';
import { ProjectTable } from './ProjectTable';
import { useSeats } from './seats';
import { Unassigned } from './Unassigned';
import { useAtelierView } from './useAtelierView';
import { folderOf, type Filing } from './filing';
import { ZONE_TILE } from './zoom';
import { ProjectMark } from '../fleet/ProjectMark';
import { ProjectSwatch } from '../projects/ProjectSwatch';

export interface AtelierProps {
  nav: NavState; dispatch: (a: NavAction) => void;
  sessions: readonly Session[]; projects: Projects | null; order: readonly Session[];
  projectIdOf: (s: Session) => string | null;
  /** Putting the agents of « Sans projet » away: the tables are targets, the cards drag, « Ranger dans… » files. */
  filing: Filing;
  /** The session menu and its keys (E, Suppr, F2, T): end, archive, resume and delete with their confirmation. */
  actions: SessionActions;
  /** The session menu's state, shared with the session page's header (the shell renders the menu): the seats open it, the keys use its terminal and rename. */
  menu: ContextMenuState;
  /** More buttons at the end of the zoom bar (the detached Atelier's way out of full screen). */
  tools?: ReactNode;
  /** The tasks the daemon knows: the messages layer draws each recent hand-over. */
  tasks?: readonly Task[];
  /** The local daemon takes a broadcast: each room's menu offers to write to its project. */
  broadcast?: boolean;
  /** OpenRig's open requests (#40 D1): Ledge's desk gives their number, a click opens the Rigs view on them. */
  requests?: number; onRequests?(): void;
}

/** The filtered project has no agent yet: say where its table will appear, and offer to start a session there. */
function EmptyProject({ project, dispatch }: { project: Project; dispatch: (a: NavAction) => void }): JSX.Element {
  const { t } = useI18n();
  const where = project.repos.map(r => folderOf(r.path)).join(' · ') || t.atelier.empty.noRepo;
  return (
    <div className="empty-project">
      <ProjectSwatch project={project} />
      <h2>{t.atelier.empty.title(project.name)}<ProjectMark id={project.id} /></h2>
      <p>{t.atelier.empty.body(where)}</p>
      <Button variant="primary" onClick={() => dispatch({ type: 'modal', modal: { kind: 'launch', project: project.id } })}>
        <Icon d={ICONS.plus.d} size={14} />{t.atelier.newSession}
      </Button>
    </div>
  );
}

/** The atelier (observatory.tsx, atelier mode): Ledge's desk, a table per project with agents, the filtered project's
 *  empty state, « Sans projet », then the legend; the zoom bar beside it. The mosaic is fitted to the space, zoomed and panned
 *  (useAtelierView). J / K (or ↓ / ↑) walk the agents shown, Entrée opens the chosen one; + / − / 0 zoom, Space pans. */
export function Atelier({ nav, dispatch, sessions, projects, order, projectIdOf, filing, actions, menu, tools, tasks, broadcast, requests = 0, onRequests }: AtelierProps): JSX.Element {
  const { t } = useI18n();
  const { reduced } = useMotionPreferences();
  const { place } = nav;
  const filter = place.kind === 'settings' ? place.back.project : place.project;
  const grouping = useGrouping();
  const scene = useMemo(() => sceneOf(order, projects, projectIdOf, filter, grouping === 'rigs'), [order, projects, projectIdOf, filter, grouping]);
  // A seat carried to another room's table is filed in that project (the folder rule).
  const carried = useRef<Session | null>(null);
  const [overTable, setOverTable] = useState<string | null>(null);
  const seatDrag = (s: Session) => (s.offline || s.source !== 'launcher' ? undefined : {
    draggable: true as const,
    onDragStart(e: DragEvent) { e.dataTransfer.setData('text/plain', s.id); e.dataTransfer.effectAllowed = 'move'; carried.current = s; },
    onDragEnd() { carried.current = null; setOverTable(null); }
  });
  const tableDrop = (table: AtelierTable, projectId: string) => ({
    over: overTable === table.key,
    onDragOver(e: DragEvent) { if (!carried.current) return; e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setOverTable(table.key); },
    onDragLeave(e: DragEvent) { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOverTable(o => (o === table.key ? null : o)); },
    onDrop(e: DragEvent) {
      const s = carried.current; carried.current = null; setOverTable(null);
      if (!s) return;
      e.preventDefault(); e.stopPropagation();
      if (projectIdOf(s) !== projectId) filing.file(s, projectId);
    }
  });
  const [seats] = useSeats();
  const walk = useMemo(() => walkOrder(scene, seats), [scene, seats]);
  const clock = useMessageClock(sessions);

  const [focusedId, setFocusedId] = useState<string | null>(null);
  // The chosen agent left the walk (gone, filed elsewhere, filtered out): nothing stays chosen.
  useEffect(() => { if (focusedId !== null && !walk.some(s => s.id === focusedId)) setFocusedId(null); }, [walk, focusedId]);

  const menuAt = (s: Session, e: MouseEvent<HTMLElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const el = e.currentTarget;
    const r = el.getBoundingClientRect();
    // A right click opens at the pointer (the keyboard's menu key reports none: under the seat); the « … » opens under itself.
    const pointer = e.type === 'contextmenu' && (e.clientX !== 0 || e.clientY !== 0);
    menu.open(s.id, pointer ? { x: e.clientX, y: e.clientY } : { x: r.left, y: r.bottom + 4 }, el.matches('button') ? el : el.querySelector<HTMLElement>('button[data-agent]'));
  };

  // The mosaic's tiles, in render order: the tables, then the empty project or « Sans projet » (Ledge sits in the corner, outside it).
  const tiles = useMemo(() => [
    ...scene.rooms.map(r => roomTileWidth(r.tables, seats)), ...(scene.empty || scene.unassigned.length > 0 ? [ZONE_TILE] : [])
  ], [scene, seats]);
  const view = useAtelierView(tiles, [nav.helpers, filter, sessions.length]);
  const tabPlace = useTabPlace();
  useScreenKeys(e => {
    if (view.keys(e)) return true;
    const target = e.target instanceof Element ? e.target : null;
    if (target?.closest('[role=tablist],[role=menu]')) return false;
    const key = e.key.toLowerCase();
    const step = key === 'j' || key === 'arrowdown' ? 1 : key === 'k' || key === 'arrowup' ? -1 : 0;
    if (step !== 0) {
      if (walk.length === 0) return false;
      const i = walk.findIndex(s => s.id === focusedId);
      const next = walk[i < 0 ? (step > 0 ? 0 : walk.length - 1) : (i + step + walk.length) % walk.length]!;
      setFocusedId(next.id);
      // Compare ids as data, never build a selector from one.
      [...(view.scrollRef.current?.querySelectorAll<HTMLElement>('[data-agent]') ?? [])].find(el => el.dataset.agent === next.id)?.focus();
      return true;
    }
    // The chosen agent: E archives, Suppr deletes (each asks when it must), F2 renames, T opens its terminal.
    const chosen = focusedId === null ? undefined : sessions.find(s => s.id === focusedId);
    if (chosen) {
      if (key === 'e') { actions.request('archive', [chosen.id]); return true; }
      if (key === 'delete') { actions.request('delete', [chosen.id]); return true; }
      if (key === 'f2' && !chosen.offline) { menu.rename(chosen); return true; }
      if (key === 't') { menu.terminal(chosen); return true; }
    }
    // A focused button or link keeps its own Entrée.
    if (e.key === 'Enter' && focusedId !== null && !target?.closest('button,a')) {
      // As a click on the agent: a preview, the Atelier's tab kept (spec 2026-11-26-preview-tabs §5.2, §5.4).
      asPreview(() => dispatch({ type: 'open', id: focusedId }), tabPlace?.key);
      return true;
    }
    return false;
  });

  return (<>
    <div className="zoom-controls" role="toolbar" aria-label={t.zoom.bar}>
      <Button variant="ghost" size="icon" aria-label={t.zoom.out} title={t.zoom.outTitle} onClick={() => view.step(-1)}>−</Button>
      <button type="button" className="zoom-level" aria-label={t.zoom.reset} title={t.zoom.reset} onClick={() => view.zoomTo(1)}>{Math.round(view.zoom * 100)} %</button>
      <Button variant="ghost" size="icon" aria-label={t.zoom.in} title={t.zoom.inTitle} onClick={() => view.step(1)}>+</Button>
      <span className="zoom-sep" />
      <Button variant={view.fitted ? 'secondary' : 'ghost'} size="sm" aria-pressed={view.fitted} title={t.zoom.fitTitle} onClick={view.fit}>
        <Icon d={ICONS.expand.d} size={13} />{t.zoom.fit}
      </Button>
      <span className="zoom-hint">{t.zoom.hint}</span>
      {tools}
    </div>
    <div className="overview-scroll atelier" id="view-panel-atelier" role="region" aria-label={t.side.atelier} ref={view.scrollRef}>
      <div ref={view.floorRef} className="atelier-floor">
        {/* A pack's clouds: shown by pack.css when it brings some, still when the Atelier is paused or motion is reduced. */}
        <div className={`pack-sky${nav.paused || reduced ? ' still' : ''}`} aria-hidden="true"><i /></div>
        <div ref={view.shellRef} className={`office-shell ${nav.paused ? 'office-paused' : ''} ${reduced ? 'office-reduced' : ''}`}>
          <MessageLayer sessions={sessions} clock={clock} paused={nav.paused} reduced={reduced} dispatch={dispatch} tasks={tasks} />
          <LedgeDesk count={activeCount(sessions)} requests={requests} paused={nav.paused} onRequests={() => onRequests?.()} />
          {/* Ledge's corner is a row of its own above the mosaic (atelier-corner.css): the tiles start under it at any width. */}
          <div className="atelier-tiles">
            <div className={`project-grid ${scene.rooms.length === 1 ? 'focused' : ''}`}>
              {scene.rooms.map(({ project, tables, rig }) => (
                <ProjectRoom key={project.id} project={project} tables={tables} rig={rig} sessions={sessions} width={roomTileWidth(tables, seats)} dispatch={dispatch} broadcast={broadcast}>
                  {tables.map(table => (
                    <ProjectTable key={table.key} table={table} project={project} mains={table.mains} order={order} helpers={nav.helpers} seats={seats} paused={nav.paused}
                      isolated={filter === project.id} focusedId={focusedId} seated={filing.seated} dispatch={dispatch} filing={filing}
                      actions={actions} menuId={menu.menu?.target.kind === 'session' ? menu.menu.target.id : null} onMenu={menuAt}
                      seatDrag={seatDrag} tableDrop={rig ? undefined : tableDrop(table, project.id)} />
                  ))}
                </ProjectRoom>
              ))}
            </div>
            {scene.empty && <EmptyProject project={scene.empty} dispatch={dispatch} />}
            <Unassigned sessions={scene.unassigned} order={order} focusedId={focusedId} paused={nav.paused} dispatch={dispatch}
              filing={filing} projects={projects?.projects ?? []} onMenu={menuAt} />
          </div>
        </div>
      </div>
      <div className="workspace-legend">
        <span><i className="live-dot" />{t.atelier.legend.working}</span>
        <span><i className="approval-dot" />{t.atelier.legend.approval}</span>
        <span><i className="question-dot" />{t.atelier.legend.question}</span>
        <span><i className="done-dot" />{t.atelier.legend.done}</span>
        <span className="spacer" />
        <span>{t.atelier.legend.helper}</span>
      </div>
    </div>
  </>);
}
