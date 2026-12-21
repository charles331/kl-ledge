import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react';
import { remoteSessionPlaced, withoutSessionPlace, withRule, withSessionPlace, type Fleet } from '@ledge/fleet';
import { isRemoteProjectKey, normalizePath, ownSessionId, type Projects, type Rule, type Session, type SessionPlace } from '@ledge/protocol';
import { useI18n } from '../i18n/lang';
import { useMotionPreferences } from '../motionPreferences';

/** Putting an agent away (spec § 2.3, § 3): written to the local daemon, which applies it on its `projects` broadcast. Nothing
 *  moves before that broadcast. Issue #127: by default that session alone goes (`placeFor`), its folder and the project's left as
 *  they are; « …avec son dossier » writes the « dossier → projet » rule instead (`ruleFor`). */
export type FileResult = 'sent' | 'offline' | 'outdated' | 'invalid';

/** A folder's own name: the last segment of its path. */
export const folderOf = (path: string): string => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

/** The rule that ties this session's folder, on its machine, to the project. */
export function ruleFor(s: Session, project: string): Rule {
  return { machine: s.machineId ?? 'local', path: normalizePath(s.cwd), project };
}

/** The place that puts this session alone, on its machine, in the project (#127). */
export function placeFor(s: Session, project: string): SessionPlace {
  return { machine: s.machineId ?? 'local', session: ownSessionId(s), project };
}

/** Projects of other machines (#160 follow-up, option A): their projects (qualified, by machine) and how to write one back. */
export interface RemoteFiling { remotes: ReadonlyMap<string, Projects | null>; setRemote(machine: string, next: Projects): void }

/** A project of the tree as « Ranger dans… » names it: this PC's id, or another machine's key (`machine:id`). */
const targetOf = (project: string): { machine: string; project: string } => {
  if (!isRemoteProjectKey(project)) return { machine: 'local', project };
  const at = project.indexOf(':');
  return { machine: project.slice(0, at), project: project.slice(at + 1) };
};

/** Whether `s` may go to `project`: another machine's project takes only that machine's sessions, while it sent its projects
 *  (design-ux, qitem-20261221194014-14b481d46949ee69). */
export function canFile(s: Pick<Session, 'machineId'>, project: string, remote?: RemoteFiling): boolean {
  const to = targetOf(project);
  return to.machine === 'local' || (to.machine === (s.machineId ?? 'local') && !!remote?.remotes.get(to.machine)?.projects.some(p => p.id === to.project));
}

/** Whether « …avec son dossier » is offered: a rule of this PC's, into one of this PC's projects, for a session whose machine
 *  sent no projects. A machine's own projects come before this PC's rules (fleetProjectOf), so such a rule on its folder would
 *  not move the session and would fight that machine's projects (design-ux, qitem-20261221194014, point 3; review P3). */
export function canFileWithFolder(s: Pick<Session, 'machineId'>, project: string, remote?: RemoteFiling): boolean {
  if (isRemoteProjectKey(project)) return false;
  const machine = s.machineId ?? 'local';
  return machine === 'local' || !remote?.remotes.get(machine);
}

/** Écrit la place de la session (ou, `folder`, la règle de son dossier) au daemon ; ne lève jamais. `projects` null : 'outdated' sans appel. Erreurs par `name` : DaemonOffline → 'offline',
 *  DaemonOutdated → 'outdated', toute autre (zod : chemin non absolu…) → 'invalid'. */
export function fileSession(fleet: Pick<Fleet, 'setProjects'>, projects: Projects | null, s: Session, project: string, o: { folder?: boolean; remote?: RemoteFiling } = {}): FileResult {
  if (projects === null) return 'outdated';
  try {
    // A session of another machine, or a project of another machine: always a placement (remoteSessionPlaced), this PC's
    // before that machine's projects; its folder's rule stays this PC's own (« …avec son dossier », into this PC's projects).
    const machine = s.machineId ?? 'local';
    if (o.remote && (isRemoteProjectKey(project) || (machine !== 'local' && (!o.folder || !canFileWithFolder(s, project, o.remote))))) {
      const placed = remoteSessionPlaced(s, targetOf(project), projects, machine === 'local' ? null : o.remote.remotes.get(machine) ?? null);
      if (!placed) return 'invalid';
      if (placed.theirs) o.remote.setRemote(machine, placed.theirs);
      if (placed.pc) fleet.setProjects(placed.pc);
      return 'sent';
    }
    // With its folder, a place the session was given on its own goes: it would keep the session where it was.
    const place = placeFor(s, project);
    fleet.setProjects(o.folder ? withoutSessionPlace(withRule(projects, ruleFor(s, project)), place.machine, place.session) : withSessionPlace(projects, place));
    return 'sent';
  } catch (e) {
    const name = e instanceof Error ? e.name : '';
    return name === 'DaemonOffline' ? 'offline' : name === 'DaemonOutdated' ? 'outdated' : 'invalid';
  }
}

export interface DropTarget { onDragOver(e: DragEvent): void; onDragLeave(e: DragEvent): void; onDrop(e: DragEvent): void }
export interface Filing {
  dragging: Session | null;
  /** The id of the project under the pointer. */
  over: string | null;
  /** The session that just reached its table (1.6 s). */
  seated: string | null;
  dragProps(s: Session): { draggable: true; onDragStart(e: DragEvent): void; onDragEnd(): void };
  dropProps(projectId: string): DropTarget;
  /** Whether that session may go to that project (another machine's takes only its own sessions). */
  canFile(s: Session, projectId: string): boolean;
  /** Whether « …avec son dossier » is offered for that session and project (canFileWithFolder). */
  canFileWithFolder(s: Session, projectId: string): boolean;
  /** That session alone goes to the project; `folder`, its folder too (a rule: the sessions that work there follow). */
  file(s: Session, projectId: string, o?: { folder?: boolean }): void;
  /** A launched agent: its seat lights (just-seated) once the session is listed, and it is brought into view. */
  markSeated(id: string): void;
}

const SEATED_MS = 1600;
/** How long a launched agent's seat waits for its session to be listed. */
const LISTED_MS = 8000;
/** The mockup's `startAgent`: the seat is brought into view once it is drawn. */
const SCROLL_DELAY_MS = 80;
/** How long a sent rule waits for the broadcast that applies it. */
const UNCONFIRMED_MS = 8000;

/** The drag and drop of observatory.tsx (`dragProps`, `dropProps`, `assign`), on the real fleet: a drop or « Ranger dans… »
 *  writes the session's place (or its folder's rule); once a broadcast places the session in that project, the toast says so and the agent pops into its seat.
 *  A refusal (daemon down or outdated, a folder Ledge cannot remember) is said in plain words and nothing moves. */
export function useFiling(o: { fleet: Pick<Fleet, 'setProjects'>; projects: Projects | null; sessions: readonly Session[]; projectIdOf: (s: Session) => string | null; notify: (text: string) => void;
  /** Projects of other machines (#160 follow-up): theirs, and the tree's projects that name them (`view`). */
  remote?: RemoteFiling; view?: Projects | null }): Filing {
  const { fleet, projects, sessions, projectIdOf, notify, remote } = o;
  const view = o.view ?? projects;
  const { t } = useI18n();
  const [dragging, setDragging] = useState<Session | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [seated, setSeated] = useState<string | null>(null);
  // A launched agent whose session is not listed yet, and the seat to bring into view once lit.
  const [listed, setListed] = useState<string | null>(null);
  const shown = useRef<string | null>(null);
  // Read when the scroll starts: a preference changing in between does not cancel it.
  const reduced = useRef(false);
  reduced.current = useMotionPreferences().reduced;
  const current = useRef(sessions);
  current.current = sessions;
  // The drag being carried, read by the targets' handlers whatever render they come from.
  const carried = useRef<Session | null>(null);
  // Sent places and rules waiting for their broadcast: session id → the project, whether its folder went too, and the clock
  // that gives up on it.
  const waiting = useRef(new Map<string, { projectId: string; folder: boolean; timer: ReturnType<typeof setTimeout> }>());
  useEffect(() => () => { for (const { timer } of waiting.current.values()) clearTimeout(timer); waiting.current.clear(); }, []);

  const file = useCallback((s: Session, projectId: string, o: { folder?: boolean } = {}) => {
    const result = fileSession(fleet, projects, s, projectId, { ...o, ...(remote ? { remote } : {}) });
    if (result !== 'sent') { notify(t.filing[result](s.name)); return; }
    const before = waiting.current.get(s.id);
    if (before) clearTimeout(before.timer);
    // A rule the daemon took but never applied (a write that failed, a socket dropped after the send): say so, forget it.
    const timer = setTimeout(() => {
      if (waiting.current.get(s.id)?.timer !== timer) return;
      waiting.current.delete(s.id);
      notify(t.filing.unconfirmed(s.name));
    }, UNCONFIRMED_MS);
    waiting.current.set(s.id, { projectId, folder: o.folder === true, timer });
  }, [fleet, projects, notify, t, remote]);

  // A broadcast placed a waiting session in its project: say so, seat it, forget it.
  useEffect(() => {
    for (const [id, { projectId, folder, timer }] of waiting.current) {
      const s = sessions.find(x => x.id === id);
      if (!s || projectIdOf(s) !== projectId) continue;
      clearTimeout(timer);
      waiting.current.delete(id);
      const table = view?.projects.find(p => p.id === projectId)?.name ?? projectId;
      notify(folder ? t.filing.joined(s.name, table) : t.filing.joinedAlone(s.name, table));
      setSeated(id);
    }
  }, [sessions, projectIdOf, view, notify, t]);
  useEffect(() => {
    if (seated === null) return;
    const timer = setTimeout(() => setSeated(null), SEATED_MS);
    return () => clearTimeout(timer);
  }, [seated]);

  const markSeated = useCallback((id: string) => {
    shown.current = id;
    if (current.current.some(s => s.id === id)) { setListed(null); setSeated(id); } else setListed(id);
  }, []);
  // The launched session reached the snapshot: its seat lights. It never does within LISTED_MS: nothing to light.
  useEffect(() => {
    if (listed !== null && sessions.some(s => s.id === listed)) { setListed(null); setSeated(listed); }
  }, [listed, sessions]);
  useEffect(() => {
    if (listed === null) return;
    const timer = setTimeout(() => setListed(l => (l === listed ? null : l)), LISTED_MS);
    return () => clearTimeout(timer);
  }, [listed]);
  // A launched agent's seat (or its row in the List) is brought to the centre once drawn.
  useEffect(() => {
    if (seated === null || shown.current !== seated) return;
    shown.current = null;
    const timer = setTimeout(() => {
      const el = [...document.querySelectorAll<HTMLElement>('[data-agent]')].find(x => x.dataset.agent === seated);
      el?.scrollIntoView?.({ block: 'center', behavior: reduced.current ? 'auto' : 'smooth' });
    }, SCROLL_DELAY_MS);
    return () => clearTimeout(timer);
  }, [seated]);

  const stop = useCallback(() => { carried.current = null; setDragging(null); setOver(null); }, []);
  // The dragged card unmounted mid-drag (its agent filed elsewhere, gone, now covered by a repo): its dragend fires on a
  // detached node React never hears, so the drag stops here, and nothing is left carried for a later drop.
  useEffect(() => {
    if (dragging !== null && !sessions.some(s => s.id === dragging.id && projectIdOf(s) === null)) stop();
  }, [dragging, sessions, projectIdOf, stop]);
  // The safety net: any drag that ends, or drops, stops ours. The drop waits a turn so the target under it files first.
  useEffect(() => {
    if (dragging === null) return;
    let later: ReturnType<typeof setTimeout> | undefined;
    const end = () => stop();
    const drop = () => { clearTimeout(later); later = setTimeout(stop, 0); };
    window.addEventListener('dragend', end, true);
    window.addEventListener('drop', drop, true);
    return () => { window.removeEventListener('dragend', end, true); window.removeEventListener('drop', drop, true); clearTimeout(later); };
  }, [dragging, stop]);
  const dragProps = (s: Session) => ({
    draggable: true as const,
    onDragStart(e: DragEvent) {
      e.dataTransfer.setData('text/plain', s.id);
      e.dataTransfer.effectAllowed = 'move';
      carried.current = s;
      setDragging(s);
    },
    onDragEnd: stop
  });
  // A target only takes a drag that started in the app.
  const dropProps = (projectId: string): DropTarget => ({
    onDragOver(e) {
      if (!carried.current || !canFile(carried.current, projectId, remote)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      setOver(projectId);
    },
    onDragLeave(e) {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(o => (o === projectId ? null : o));
    },
    onDrop(e) {
      const s = carried.current;
      if (!s || !canFile(s, projectId, remote)) return;
      e.preventDefault();
      stop();
      file(s, projectId);
    }
  });

  return { dragging, over, seated, dragProps, dropProps, canFile: (s, projectId) => canFile(s, projectId, remote),
    canFileWithFolder: (s, projectId) => canFileWithFolder(s, projectId, remote), file, markSeated };
}
