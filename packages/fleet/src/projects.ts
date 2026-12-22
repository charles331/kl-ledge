import { normalizePath, samePath, ownSessionId, REMOTE_PROJECTS_MAX, type FiledProject, remoteProjectKey, takenOverName, SESSION_PLACES_MAX, seenClones, withFoundClones as foundClones, type Project, type Projects, type Repo, type Rule, type Session, type SessionPlace } from '@ledge/protocol';

const sameFolder = (a: { machine: string; path: string }, b: { machine: string; path: string }) => a.machine === b.machine && samePath(a.path, b.path);

export { projectOf } from '@ledge/protocol';


/** Adds a project, or replaces the one with its id where it stands. */
export function withProject(state: Projects, project: Project): Projects {
  const i = state.projects.findIndex(p => p.id === project.id);
  return { ...state, projects: i < 0 ? [...state.projects, project] : state.projects.map((p, j) => (j === i ? project : p)) };
}

/** Removes a project. With `moveTo`, its rules and the sessions placed there on their own (#127) point there and its repos join
 *  that project; with `null` they go too. */
export function withoutProject(state: Projects, id: string, moveTo: string | null): Projects {
  const gone = state.projects.find(p => p.id === id);
  const target = moveTo !== null && moveTo !== id && state.projects.some(p => p.id === moveTo) ? moveTo : null;
  const projects = state.projects.filter(p => p.id !== id).map(p => {
    if (p.id !== target || !gone) return p;
    const repos: Repo[] = [...p.repos];
    for (const r of gone.repos) if (!repos.some(x => sameFolder(x, r))) repos.push(r);
    return { ...p, repos };
  });
  const rules = state.rules.flatMap(r => (r.project !== id ? [r] : target ? [{ ...r, project: target }] : []));
  // What else the projects hold (the order, other machines' projects hidden or placed) stays.
  const { sessions: placed, ...rest } = state;
  if (!placed) return { ...rest, projects, rules };
  const sessions = placed.flatMap(x => (x.project !== id ? [x] : target ? [{ ...x, project: target }] : []));
  return { ...rest, projects, rules, sessions };
}

/** Remembers « this folder → this project »: replaces the rule for the same folder on the same machine, else adds it. */
export function withRule(state: Projects, rule: Rule): Projects {
  const next = { ...rule, path: normalizePath(rule.path) };
  return { ...state, rules: [...state.rules.filter(r => !sameFolder(r, next)), next] };
}

const samePlace = (x: SessionPlace, machine: string, session: string) => x.machine === machine && x.session === session;

/** Issue #127: puts one session in a project on its own, its folder, the rules and the projects' folders left as they are.
 *  Replaces that session's place, else adds it; past SESSION_PLACES_MAX the oldest are forgotten. */
export function withSessionPlace(state: Projects, place: SessionPlace): Projects {
  const sessions = [...(state.sessions ?? []).filter(x => !samePlace(x, place.machine, place.session)), place];
  return { ...state, sessions: sessions.slice(-SESSION_PLACES_MAX) };
}

/** Forgets the place a session was given on its own: its folder decides again. The state itself when it had none. */
export function withoutSessionPlace(state: Projects, machine: string, session: string): Projects {
  if (!state.sessions?.some(x => samePlace(x, machine, session))) return state;
  return { ...state, sessions: state.sessions.filter(x => !samePlace(x, machine, session)) };
}

/** A readable id from the name (« Payment Service » → `payment-service`), suffixed `-2`, `-3`… when taken. */
export function newProjectId(name: string, taken: readonly string[]): string {
  const slug = name.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '') || 'project';
  const used = new Set(taken);
  if (!used.has(slug)) return slug;
  for (let n = 2; ; n++) if (!used.has(`${slug}-${n}`)) return `${slug}-${n}`;
}

type Seen = Pick<Session, 'machineId' | 'cwd' | 'repoId' | 'repoPath'>;

/** Issue #160: the protocol's withFoundClones on what the sessions show (seenClones); the local daemon applies the same merge
 *  to `projects.clones`, so a front never sends it a whole set. */
export function withFoundClones(state: Projects, sessions: readonly Seen[]): Projects {
  return foundClones(state, seenClones(sessions));
}

/*
 * Projects of other machines (#160 follow-up, option A, docs/mockups/ledge-remote-projects.html): what this PC holds about them,
 * in its own projects, nothing sent to those machines. `remote` is a project as the fleet gives it (remoteProjects: qualified, its
 * folders on `machine`). Each returns the new state for setProjects; « Annuler » sends the state from before.
 */
const sameRef = (x: { machine: string; id: string }, machine: string, id: string) => x.machine === machine && x.id === id;
const keep = <T>(list: readonly T[]) => list.slice(-REMOTE_PROJECTS_MAX);

/** « Masquer sur ce PC »: that project of `machine` leaves this PC's tree; its place in the order stays. */
export function withRemoteHidden(state: Projects, machine: string, id: string): Projects {
  if (state.hiddenRemote?.some(x => sameRef(x, machine, id))) return state;
  return { ...state, hiddenRemote: keep([...(state.hiddenRemote ?? []), { machine, id }]) };
}

/** « Afficher »: shows again that project of `machine`, or, without `id`, every project hidden (on `machine` only when given).
 *  None left is an empty list, not none: the daemon keeps the list a front leaves out (one that does not know it). */
export function withRemoteShown(state: Projects, machine?: string, id?: string): Projects {
  if (!state.hiddenRemote) return state;
  const hidden = state.hiddenRemote.filter(x => (machine !== undefined && x.machine !== machine) || (id !== undefined && x.id !== id));
  return hidden.length === state.hiddenRemote.length ? state : { ...state, hiddenRemote: hidden };
}

/** « Garder les deux »: « Réunir » is no longer offered for that project of `machine` and this PC's `project`. */
export function withKeptApart(state: Projects, machine: string, id: string, project: string): Projects {
  if (state.keptApart?.some(x => sameRef(x, machine, id) && x.project === project)) return state;
  return { ...state, keptApart: keep([...(state.keptApart ?? []), { machine, id, project }]) };
}

/** The folders of `remote` on its machine, as this PC's project takes them: added by the user (not `auto`), origin kept. */
const foldersOf = (machine: string, remote: Project): Repo[] =>
  remote.repos.filter(r => r.machine === machine && !r.auto).map(r => ({ machine, path: r.path, ...(r.origin ? { origin: r.origin } : {}) }));

/** « Réunir dans {p} »: the folders of `remote` (a project of `machine`) join this PC's `target`, as a #160 addition, then
 *  `remote` is hidden here; it stays as it is on `machine`. Null when `target` is gone or would pass its 50 folders. */
export function withRemoteBroughtIn(state: Projects, machine: string, remote: Project, target: string): Projects | null {
  const into = state.projects.find(p => p.id === target);
  if (!into) return null;
  const repos = [...into.repos];
  for (const r of foldersOf(machine, remote)) if (!repos.some(x => sameFolder(x, r))) repos.push(r);
  if (repos.length > 50) return null;
  return withRemoteHidden(withProject(state, { ...into, repos }), machine, remote.id);
}

/** « Reprendre sur ce PC »: a project of this PC from `remote` (a project of `machine`, `label` its name): its name (`name
 *  (label)` when this PC has it), color, description and folders on `machine`; the original is hidden here and the new one takes
 *  its place in the order. Null when this PC has its 100 projects. */
export function withRemoteTakenOver(state: Projects, machine: string, label: string, remote: Project): { next: Projects; id: string } | null {
  if (state.projects.length >= 100) return null;
  const name = takenOverName(state, remote.name, label);
  const id = newProjectId(name, state.projects.map(p => p.id));
  const project: Project = {
    id, name, color: remote.color, description: remote.description, repos: foldersOf(machine, remote),
    ...(remote.autoClones === false ? { autoClones: false } : {}),
    ...(remote.excluded?.length ? { excluded: remote.excluded } : {})
  };
  let next = withRemoteHidden({ ...state, projects: [...state.projects, project] }, machine, remote.id);
  const key = remoteProjectKey(machine, remote.id);
  if (next.projectOrder?.includes(key)) next = { ...next, projectOrder: next.projectOrder.map(k => (k === key ? id : k)) };
  return { next, id };
}

/** Issue #16 with other machines: the tree's projects in this order (keys, as orderedProjects gives them). This PC's own list
 *  follows the same order, so that a front that does not know `projectOrder` shows it too. */
export function withProjectOrder(state: Projects, keys: readonly string[]): Projects {
  const order = [...new Set(keys)].slice(0, REMOTE_PROJECTS_MAX);
  const rank = new Map(order.map((k, i) => [k, i]));
  const at = (p: Project) => rank.get(p.id) ?? Number.MAX_SAFE_INTEGER;
  const projects = state.projects.map((p, i) => ({ p, i })).sort((a, b) => at(a.p) - at(b.p) || a.i - b.i).map(x => x.p);
  return { ...state, projects, projectOrder: order };
}

/**
 * « Ranger dans… » or a drop for a session of another machine (design-ux, qitem-20261221194014-14b481d46949ee69): always a
 * placement (#127), never a folder rule. Into one of this PC's projects: placed on this PC, which comes before that machine's
 * projects (fleetProjectOf). Into a project of the session's own machine: placed there (`theirs`, its projects qualified, to send
 * with setRemoteProjects), and this PC's placement goes. What changes, each to send; null when it cannot be (a project of
 * another machine, or of a machine that sent no projects).
 */
export function remoteSessionPlaced(session: Pick<Session, 'id' | 'machineId'>, to: FiledProject, pc: Projects, theirs: Projects | null): { pc?: Projects; theirs?: Projects } | null {
  const machine = session.machineId ?? 'local';
  const own = ownSessionId(session);
  if (to.machine === 'local') return pc.projects.some(p => p.id === to.project) ? { pc: withSessionPlace(pc, { machine, session: own, project: to.project }) } : null;
  if (to.machine !== machine || !theirs?.projects.some(p => p.id === to.project)) return null;
  const mine = withoutSessionPlace(pc, machine, own);
  return { theirs: withSessionPlace(theirs, { machine, session: own, project: to.project }), ...(mine !== pc ? { pc: mine } : {}) };
}
