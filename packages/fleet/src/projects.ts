import { normalizePath, projectByOrigin, projectOf, SESSION_PLACES_MAX, type Project, type Projects, type Repo, type Rule, type Session, type SessionPlace } from '@ledge/protocol';

const sameFolder = (a: { machine: string; path: string }, b: { machine: string; path: string }) => a.machine === b.machine && a.path === b.path;

export { projectOf } from '@ledge/protocol';

const REPOS_MAX = 50;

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
  if (!state.sessions) return { projects, rules };
  const sessions = state.sessions.flatMap(x => (x.project !== id ? [x] : target ? [{ ...x, project: target }] : []));
  return { projects, rules, sessions };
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

/**
 * Issue #160 (option B): what the sessions of every machine teach the projects, kept by the local daemon so that a clone stays
 * listed while its machine is away. A repository without an origin takes the one of a session whose repository is that folder;
 * then the repository of a session a project takes by its origin (projectByOrigin), and no folder of any project holds, joins that
 * project as a found clone (`auto`), with its origin. Nothing is ever removed. The state itself when nothing is new, so a caller
 * sends `projects.set` only on a change.
 */
export function withFoundClones(state: Projects, sessions: readonly Seen[]): Projects {
  const repoOf = (s: Seen) => (s.repoId && s.repoPath?.startsWith('/') ? { machine: s.machineId ?? 'local', path: normalizePath(s.repoPath), origin: s.repoId } : null);
  const clones = sessions.flatMap(s => { const c = repoOf(s); return c ? [c] : []; });
  let changed = false;
  let projects = state.projects.map(p => {
    let touched = false;
    const repos = p.repos.map(r => {
      if (r.origin) return r;
      const c = clones.find(x => sameFolder(x, r));
      if (!c) return r;
      touched = true;
      return { ...r, origin: c.origin };
    });
    if (!touched) return p;
    changed = true;
    return { ...p, repos };
  });
  let next: Projects = changed ? { ...state, projects } : state;
  for (const c of clones) {
    // Filed by its folder, a rule or a placement first: only a clone the origin alone files is found.
    const folder = { machineId: c.machine, cwd: c.path, repoId: c.origin, repoPath: c.path };
    const target = projectByOrigin(folder, next);
    if (target === null || projectOf({ machineId: c.machine, cwd: c.path }, next) !== null) continue;
    if (next.projects.some(p => p.repos.some(r => sameFolder(r, c)))) continue;
    if ((next.projects.find(p => p.id === target)?.repos.length ?? REPOS_MAX) >= REPOS_MAX) continue;
    projects = next.projects.map(p => (p.id === target ? { ...p, repos: [...p.repos, { ...c, auto: true }] } : p));
    next = { ...next, projects };
  }
  return next;
}
