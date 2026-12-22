import { useSyncExternalStore } from 'react';
import type { Fleet, RemoteProjects } from '@ledge/fleet';
import { fleetProjectOf, isHiddenRemote, orderedProjects, remoteProjectKey, type Project, type Projects, type Session } from '@ledge/protocol';

/*
 * Projects of other machines (#160 follow-up, option A, docs/mockups/ledge-remote-projects.html): the tree shows this PC's projects
 * and those of each connected machine together. A project of another machine is named in Desktop by its key (`machine:id`,
 * remoteProjectKey), the key this PC's order (#16) also uses, so that the tree, its order and its menus take it as any project.
 */

const NONE: ReadonlyMap<string, RemoteProjects> = new Map();
const noSubscribe = () => () => {};

/** Each other machine's projects, as the fleet reads them (none without a fleet). */
export function useRemoteProjects(fleet: Pick<Fleet, 'subscribe' | 'remoteProjects'> | null | undefined): ReadonlyMap<string, RemoteProjects> {
  return useSyncExternalStore(fleet?.subscribe ?? noSubscribe, fleet ? fleet.remoteProjects : () => NONE, () => NONE);
}

/** A project of another machine as the tree shows it: its machine, its id there and the project as that machine holds it. */
export interface RemoteProjectRef { machine: string; id: string; project: Project }

/** What the tree is told under the projects: how many this PC hides, and each machine whose projects do not show. */
/** `local`: this PC's daemon is the one too old to carry that machine's projects over SSH (the fleet's `outdated: 'local'`). */
export interface RemoteNote { machine: string; kind: 'offline' | 'outdated'; local?: true }

export interface FleetProjects {
  /** This PC's projects with the other machines' shown ones, in the tree's order; theirs named by their key. Null while this PC's are not known. */
  view: Projects | null;
  /** A project of another machine, by its key. */
  remoteOf: ReadonlyMap<string, RemoteProjectRef>;
  /** Each machine's projects that file sessions (fleetProjectOf): those it sent, a disconnected machine's last ones included. */
  remotes: ReadonlyMap<string, Projects | null>;
  /** The projects of connected machines this PC hides (« Masquer sur ce PC », « Réunir », « Reprendre »). */
  hidden: number;
  notes: RemoteNote[];
}

/** The tree's projects, those of this PC (`pc`) and of the other machines (`remote`), as Desktop shows them. */
export function fleetProjects(pc: Projects | null, remote: ReadonlyMap<string, RemoteProjects>): FleetProjects {
  const remotes = new Map<string, Projects | null>([...remote].map(([machine, r]) => [machine, r.projects]));
  const online = new Map([...remote].filter(([, r]) => r.status === 'online' && r.projects).map(([machine, r]) => [machine, r.projects]));
  const remoteOf = new Map<string, RemoteProjectRef>();
  let hidden = 0;
  const projects: Project[] = [];
  for (const o of orderedProjects(pc, online)) {
    if (o.machine === 'local') { projects.push(o.project); continue; }
    if (isHiddenRemote(pc, o.machine, o.project.id)) { hidden += 1; continue; }
    remoteOf.set(o.key, { machine: o.machine, id: o.project.id, project: o.project });
    projects.push({ ...o.project, id: o.key });
  }
  // A disconnected machine is said only when it had projects to show: one that never sent any has nothing coming back.
  const notes = [...remote].flatMap(([machine, r]): RemoteNote[] => ((r.status === 'offline' && !!r.projects?.projects.length) || r.status === 'outdated' ? [{ machine, kind: r.status, ...(r.outdated === 'local' ? { local: true as const } : {}) }] : []));
  return { view: pc ? { ...pc, projects } : null, remoteOf, remotes, hidden, notes };
}

/** The tree's project of a session (of any machine): this PC's id, or another machine's key. */
export function fleetProjectIdOf(s: Session, pc: Projects | null, remotes: ReadonlyMap<string, Projects | null>): string | null {
  const filed = fleetProjectOf(s, pc, remotes);
  if (!filed) return null;
  return filed.machine === 'local' ? filed.project : remoteProjectKey(filed.machine, filed.project);
}

/** The tree's whole order once the shown projects are in `shown`'s order (#16): the hidden ones keep their places among them. */
export function orderAfterMove(pc: Projects | null, remotes: ReadonlyMap<string, Projects | null>, shown: readonly string[]): string[] {
  const all = orderedProjects(pc, remotes).map(o => o.key);
  const moved = new Set(shown);
  const next = shown[Symbol.iterator]();
  return all.map(k => (moved.has(k) ? next.next().value ?? k : k));
}
