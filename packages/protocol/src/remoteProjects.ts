import { ownSessionId, projectNameKey, projectOf, sameOrigin, type Project, type Projects, type RemoteProjectRef } from './projects.js';
import type { Session } from './session.js';

/**
 * Projects of other machines (#160 follow-up, option A, docs/mockups/ledge-remote-projects.html): each daemon keeps its own
 * projects; this PC's fleet reads those of every connected machine and shows them with its own, marked with their machine. Here
 * a machine's projects are « qualified »: what that daemon calls `local` is named by its machine id, as its sessions are, so that
 * projectOf files them unchanged. Hiding, keeping apart and the order of the tree are this PC's (ProjectsSchema).
 */

/** A project of `machine` in this PC's `projectOrder` and session order (#16): `machine:id`. A project id has no `:`. */
export const remoteProjectKey = (machine: string, id: string): string => `${machine}:${id}`;
/** True for a key remoteProjectKey makes. */
export const isRemoteProjectKey = (key: string): boolean => key.includes(':');

const swap = <T extends { machine: string }>(list: readonly T[], from: string, to: string): T[] => list.map(x => (x.machine === from ? { ...x, machine: to } : x));
function rename(state: Projects, from: string, to: string): Projects {
  return {
    ...state,
    projects: state.projects.map(p => ({ ...p, repos: swap(p.repos, from, to), ...(p.excluded ? { excluded: swap(p.excluded, from, to) } : {}) })),
    rules: swap(state.rules, from, to),
    ...(state.sessions ? { sessions: swap(state.sessions, from, to) } : {})
  };
}
/** `machine`'s projects as its daemon sends them, with its own folders (`local`) named `machine`. Folders it holds on its own
 *  other machines keep their id there, which means nothing on this PC: they file none of this PC's sessions. */
export const qualifyRemote = (machine: string, state: Projects): Projects => rename(state, 'local', machine);
/** The other way, to send back to `machine`'s daemon: its folders `local` again. */
export const unqualifyRemote = (machine: string, state: Projects): Projects => rename(state, machine, 'local');

const sameRef = (x: RemoteProjectRef, machine: string, id: string) => x.machine === machine && x.id === id;
/** True when this PC hides that project of `machine` (« Masquer sur ce PC », « Réunir », « Reprendre »). */
export const isHiddenRemote = (pc: Pick<Projects, 'hiddenRemote'> | null, machine: string, id: string): boolean => !!pc?.hiddenRemote?.some(x => sameRef(x, machine, id));

/** Where a session is filed: a project of this PC (`machine: 'local'`) or of another machine. */
export interface FiledProject { machine: string; project: string }

/**
 * The project of a session of any machine: first one of this PC's it was put in on this PC (#127); then a project of its own
 * machine that this PC does not hide, as that machine files
 * it (its folders, rules, placements, and #160 by origin there); else one of this PC's (projectOf: its folders on that machine,
 * then #160 by origin). Never two. A machine that sent no projects (outdated, or not yet) leaves only this PC's.
 */
export function fleetProjectOf(
  session: Pick<Session, 'machineId' | 'cwd'> & Partial<Pick<Session, 'repoId' | 'repoPath'>> & { id?: string },
  pc: Projects | null,
  remotes: ReadonlyMap<string, Projects | null>
): FiledProject | null {
  const machine = session.machineId;
  const theirs = machine && machine !== 'local' ? remotes.get(machine) : null;
  // Put in one of this PC's projects on this PC (« Ranger dans… », #127): an explicit gesture here comes first (design-ux,
  // qitem-20261221194014-14b481d46949ee69).
  if (theirs && pc && session.id !== undefined) {
    const own = ownSessionId({ id: session.id, machineId: machine });
    const placed = pc.sessions?.find(x => x.machine === machine && x.session === own && pc.projects.some(p => p.id === x.project));
    if (placed) return { machine: 'local', project: placed.project };
  }
  if (theirs) {
    const shown = { ...theirs, projects: theirs.projects.filter(p => !isHiddenRemote(pc, machine!, p.id)) };
    const id = projectOf(session, shown);
    if (id !== null) return { machine: machine!, project: id };
  }
  const id = pc ? projectOf(session, pc) : null;
  return id === null ? null : { machine: 'local', project: id };
}

/** This PC's project on the same repository as `remote` (a project of `machine`, qualified), to offer « Réunir »: one of its own
 *  folders has the origin of one of `remote`'s, and the pair was not kept apart. Null when none. */
export function sameRepository(pc: Projects | null, machine: string, remote: Project): string | null {
  if (!pc) return null;
  const origins = remote.repos.filter(r => !r.auto && r.origin).map(r => r.origin!);
  if (!origins.length) return null;
  const apart = (project: string) => !!pc.keptApart?.some(x => sameRef(x, machine, remote.id) && x.project === project);
  return pc.projects.find(p => !apart(p.id) && p.repos.some(r => !r.auto && origins.some(o => sameOrigin(r.origin, o))))?.id ?? null;
}

/** One project of the tree, of this PC (`machine: 'local'`) or of another machine, with its key in `projectOrder`. */
export interface OrderedProject { machine: string; key: string; project: Project }

/**
 * The projects of the tree in this PC's order (#16 with other machines): the keys `projectOrder` lists, those still there; then
 * this PC's projects it does not list, in their order; then each other machine's it does not list, in that machine's order. Hidden
 * ones and those of a disconnected machine are included: the front leaves them out, and they keep their place.
 */
export function orderedProjects(pc: Projects | null, remotes: ReadonlyMap<string, Projects | null>): OrderedProject[] {
  const all: OrderedProject[] = [
    ...(pc?.projects ?? []).map(project => ({ machine: 'local', key: project.id, project })),
    ...[...remotes].flatMap(([machine, s]) => (s?.projects ?? []).map(project => ({ machine, key: remoteProjectKey(machine, project.id), project })))
  ];
  const byKey = new Map(all.map(x => [x.key, x]));
  const placed = [...new Set(pc?.projectOrder ?? [])].flatMap(k => (byKey.has(k) ? [byKey.get(k)!] : []));
  const seen = new Set(placed.map(x => x.key));
  return [...placed, ...all.filter(x => !seen.has(x.key))];
}

/** The name a project of another machine takes on this PC (« Reprendre »): its own, or `name (label)` when this PC has it. */
export function takenOverName(pc: Pick<Projects, 'projects'>, name: string, label: string): string {
  const taken = (n: string) => pc.projects.some(p => projectNameKey(p.name) === projectNameKey(n));
  return taken(name) ? `${name} (${label})`.slice(0, 80) : name;
}
