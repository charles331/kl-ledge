import { z } from 'zod';
import { MachineIdSchema } from './machines.js';
import type { Session } from './session.js';

/** The eight project colours of the mockup, stored by key so a front may restyle them. */
export const PROJECT_COLORS = { blue: '#3b82f6', green: '#10b981', amber: '#f59e0b', violet: '#8b5cf6', teal: '#14b8a6', pink: '#ec4899', red: '#ef4444', slate: '#64748b' } as const;
export const ProjectColorSchema = z.enum(['blue', 'green', 'amber', 'violet', 'teal', 'pink', 'red', 'slate']);
export type ProjectColor = z.infer<typeof ProjectColorSchema>;

export const ProjectIdSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);

/** An absolute POSIX path as the projects store it: trimmed, no repeated slash, no trailing slash but for `/`. */
export function normalizePath(raw: string): string {
  const p = raw.trim().replace(/\/+/g, '/');
  return p.length > 1 && p.endsWith('/') ? p.slice(0, -1) : p;
}
const PathSchema = z.string().max(4096).refine(p => p.startsWith('/') && p === normalizePath(p), 'an absolute, normalized path');
/** A folder as a project holds it: absolute, normalized (`normalizePath`), at most 4096 characters. */
export const FolderPathSchema = PathSchema;

/**
 * Issue #160: a Git remote as Ledge compares repositories across machines, host and path without credentials, port, query or
 * `.git`: `git@github.com:kl-ledge/ledge.git` and `https://github.com/kl-ledge/ledge` are both `github.com/kl-ledge/ledge`.
 * Undefined for what is no remote (a local path, a `file:` URL). The case is kept for display; `sameOrigin` ignores it.
 */
export function normalizeOrigin(remote: string): string | undefined {
  const value = remote.trim();
  try {
    const url = new URL(value);
    if (!['https:', 'http:', 'ssh:', 'git:'].includes(url.protocol)) return undefined;
    return `${url.hostname.toLowerCase()}${url.pathname.replace(/\.git\/?$/, '').replace(/\/$/, '')}`;
  } catch {
    const scp = value.match(/^(?:[^@\s]+@)?([a-zA-Z0-9.-]+):([^\s]+)$/);
    return scp ? `${scp[1]!.toLowerCase()}/${scp[2]!.replace(/\.git$/, '').replace(/\/$/, '')}` : undefined;
  }
}
/** Whether two normalized origins (`normalizeOrigin`, a session's `repoId`) name the same repository: case aside. */
export const sameOrigin = (a: string | undefined, b: string | undefined): boolean => !!a && !!b && a.toLowerCase() === b.toLowerCase();
/** A normalized origin as a project keeps it: `host/path`, at most 500 characters. */
export const RepoOriginSchema = z.string().min(3).max(500);

/**
 * A folder on one machine: a Git repository or a plain folder (the branch is detected when shown, never stored).
 * Issue #160: `origin`, the folder's normalized Git origin when known (absent: no remote, or not read yet), which a session of
 * another clone of the same repository is filed by; `auto`, a clone Ledge found by its origin (« trouvé par son origine »), not
 * one the user added. Both optional: a daemon or a front from before #160 neither sends nor needs them.
 */
export const RepoSchema = z.object({ machine: MachineIdSchema, path: PathSchema, origin: RepoOriginSchema.optional(), auto: z.boolean().optional() });
export type Repo = z.infer<typeof RepoSchema>;
/** A clone left out of a project (« Exclure de ce projet », #160): its machine and folder. Ledge files nothing under it by origin
 *  and never finds it again; « Réinclure » removes it from the list. `origin`: the clone's origin when it was excluded, so the
 *  project still shows it under its repository once it has left `repos`; absent when unknown. */
export const ExcludedCloneSchema = z.object({ machine: MachineIdSchema, path: PathSchema, origin: RepoOriginSchema.optional() });
export type ExcludedClone = z.infer<typeof ExcludedCloneSchema>;
/** The most clones a project keeps excluded. */
export const EXCLUDED_CLONES_MAX = 50;

/** A project's name: trimmed, 1 to 80 characters. */
export const ProjectNameSchema = z.string().trim().min(1).max(80);
/** A project name as two names are compared for « already taken » (the editor's and the phone's): case and accents aside.
 *  projectsProblems ignores case only. */
export const projectNameKey = (name: string): string => name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLocaleLowerCase();

export const ProjectSchema = z.object({
  id: ProjectIdSchema,
  name: ProjectNameSchema,
  color: ProjectColorSchema,
  description: z.string().max(500).default(''),
  repos: z.array(RepoSchema).max(50),
  /** Issue #160, option B: the project takes, on every machine, the sessions of the clones of its repositories (same origin).
   *  Absent or true: on; false: off for this project, only its folders count. */
  autoClones: z.boolean().optional(),
  /** Issue #160: the clones left out by the user; absent: none. */
  excluded: z.array(ExcludedCloneSchema).max(EXCLUDED_CLONES_MAX).optional()
});
export type Project = z.infer<typeof ProjectSchema>;

/** « Dossier → projet », remembered when an agent is put away: that folder and what is under it, on that machine. */
export const RuleSchema = z.object({ machine: MachineIdSchema, path: PathSchema, project: ProjectIdSchema });
export type Rule = z.infer<typeof RuleSchema>;

/**
 * Issue #127: one session put in a project on its own (« Ranger dans… »), its folder left where it was: neither a rule nor the
 * project's folders change. `session` is its id as its own daemon gives it (kept across a resume), on `machine`.
 */
export const SessionPlaceSchema = z.object({ machine: MachineIdSchema, session: z.string().min(1).max(300), project: ProjectIdSchema });
export type SessionPlace = z.infer<typeof SessionPlaceSchema>;
/** The most sessions placed on their own that the projects keep; the oldest go first (`withSessionPlace`). */
export const SESSION_PLACES_MAX = 1000;

export type ProjectsProblemCode = 'duplicate_id' | 'duplicate_name' | 'duplicate_repo' | 'duplicate_rule' | 'duplicate_session' | 'unknown_project';
export interface ProjectsProblem { code: ProjectsProblemCode; path: (string | number)[] }

/** What makes a set of projects inconsistent as a whole; the editor shows them, the daemon refuses on them. */
export function projectsProblems(p: { projects: readonly Project[]; rules: readonly Rule[]; sessions?: readonly SessionPlace[] | undefined }): ProjectsProblem[] {
  const out: ProjectsProblem[] = [];
  const ids = new Set<string>(), names = new Set<string>(), repos = new Set<string>(), rules = new Set<string>();
  p.projects.forEach((project, i) => {
    if (ids.has(project.id)) out.push({ code: 'duplicate_id', path: ['projects', i, 'id'] });
    ids.add(project.id);
    const name = project.name.trim().toLocaleLowerCase();
    if (names.has(name)) out.push({ code: 'duplicate_name', path: ['projects', i, 'name'] });
    names.add(name);
    project.repos.forEach((repo, j) => {
      const key = `${repo.machine}\n${repo.path}`;
      if (repos.has(key)) out.push({ code: 'duplicate_repo', path: ['projects', i, 'repos', j] });
      repos.add(key);
    });
  });
  p.rules.forEach((rule, i) => {
    const key = `${rule.machine}\n${rule.path}`;
    if (rules.has(key)) out.push({ code: 'duplicate_rule', path: ['rules', i] });
    rules.add(key);
    if (!ids.has(rule.project)) out.push({ code: 'unknown_project', path: ['rules', i, 'project'] });
  });
  const placed = new Set<string>();
  p.sessions?.forEach((place, i) => {
    const key = `${place.machine}\n${place.session}`;
    if (placed.has(key)) out.push({ code: 'duplicate_session', path: ['sessions', i] });
    placed.add(key);
    if (!ids.has(place.project)) out.push({ code: 'unknown_project', path: ['sessions', i, 'project'] });
  });
  return out;
}

/**
 * Issue #2: a project has at least one folder, wherever the change comes from (Desktop, phone, CLI). Between the projects as they
 * are (`before`) and as a change would leave them (`after`): a project with no folder is refused when it is new or changed
 * (`folder_required`), or when the change removed its last folder (`last_folder`). One that already had none and is left as it was
 * passes: existing projects without a folder stay, and can still be deleted.
 */
export type FolderProblem = { code: 'folder_required' | 'last_folder'; project: string };
export function folderProblems(before: { projects: readonly Project[] }, after: { projects: readonly Project[] }): FolderProblem[] {
  const was = new Map(before.projects.map(p => [p.id, p] as const));
  const out: FolderProblem[] = [];
  for (const p of after.projects) {
    if (p.repos.length) continue;
    const old = was.get(p.id);
    if (old?.repos.length) out.push({ code: 'last_folder', project: p.id });
    else if (!old || old.name !== p.name || old.color !== p.color || old.description !== p.description) out.push({ code: 'folder_required', project: p.id });
  }
  return out;
}

/**
 * Issue #16 (docs/mockups/ledge-reorder.html): the sessions' order the user chose, per project (its id; `NO_PROJECT` for « Sans
 * projet »), as a list of session keys (sessionOrderKey). A session not listed comes after those listed, oldest first: a new one
 * arrives at the bottom of its project. Kept by the local daemon, the same on every front; written by `sessions.order` only.
 */
export const NO_PROJECT = '';
export const SESSION_ORDER_MAX = 500;
export const SessionOrderSchema = z.record(z.string().max(64), z.array(z.string().min(1).max(300)).max(SESSION_ORDER_MAX));
export type SessionOrder = z.infer<typeof SessionOrderSchema>;

/** Another machine's project, as this PC names it (#160 follow-up, option A): its machine and its id there. */
export const RemoteProjectRefSchema = z.object({ machine: MachineIdSchema, id: ProjectIdSchema });
export type RemoteProjectRef = z.infer<typeof RemoteProjectRefSchema>;
/** « Garder les deux »: that project of another machine and this PC's `project`, on the same repository, are not offered to be
 *  brought together again. */
export const KeptApartSchema = RemoteProjectRefSchema.extend({ project: ProjectIdSchema });
export type KeptApart = z.infer<typeof KeptApartSchema>;
/** The most projects of other machines this PC hides, keeps apart or places. */
export const REMOTE_PROJECTS_MAX = 300;
/** A project's key in `projectOrder`: its id for this PC's, `machine:id` for another machine's (remoteProjectKey). */
export const ProjectKeySchema = z.string().min(1).max(200);

export const ProjectsSchema = z.object({
  projects: z.array(ProjectSchema).max(100), rules: z.array(RuleSchema).max(1000), order: SessionOrderSchema.optional(),
  // Optional: a daemon or a front from before #127 neither sends nor needs it.
  sessions: z.array(SessionPlaceSchema).max(SESSION_PLACES_MAX).optional(),
  /** Projects of other machines (#160 follow-up, option A), held by this PC only, nothing sent to those machines: the order of
   *  the tree, this PC's projects and theirs together (keys; absent: this PC's in their order, then each machine's in its own);
   *  those hidden on this PC (« Masquer », « Réunir », « Reprendre »); the pairs kept apart (« Garder les deux »). */
  projectOrder: z.array(ProjectKeySchema).max(REMOTE_PROJECTS_MAX).optional(),
  hiddenRemote: z.array(RemoteProjectRefSchema).max(REMOTE_PROJECTS_MAX).optional(),
  keptApart: z.array(KeptApartSchema).max(REMOTE_PROJECTS_MAX).optional()
}).superRefine((p, ctx) => {
  for (const problem of projectsProblems(p)) ctx.addIssue({ code: 'custom', message: problem.code, path: problem.path });
});
export type Projects = z.infer<typeof ProjectsSchema>;

export const DEFAULT_PROJECTS: Projects = { projects: [], rules: [] };

/** The order kept once the projects change (#16): the lists of the projects still there, of other machines' projects and of « Sans
 *  projet »; undefined when none is left. */
export function sessionOrderFor(next: Pick<Projects, 'projects'>, order: SessionOrder | undefined): SessionOrder | undefined {
  if (!order) return undefined;
  const ids = new Set([NO_PROJECT, ...next.projects.map(p => p.id)]);
  // Another machine's project (`machine:id`, held by this PC under its key) is not among them: its list stays.
  const kept = Object.fromEntries(Object.entries(order).filter(([k, v]) => (ids.has(k) || k.includes(':')) && v.length > 0));
  return Object.keys(kept).length ? kept : undefined;
}

/** A session's key in the order (#16): its machine and id as the fleet qualifies them (`local:abc`); a session as its own daemon
 *  gives it (no machineId) is the local machine's. */
export const sessionOrderKey = (s: Pick<Session, 'id' | 'machineId'>): string => (s.machineId ? s.id : `local:${encodeURIComponent(s.id)}`);

/**
 * The one order of the sessions (#16), for Desktop, the phone and the TUI: by project in the projects' order, « Sans projet »
 * last; within a project, the order kept for it, then the sessions it does not list, oldest first, then by id. `projectOf`: the
 * session's project id or null; `keyOf`: its key in the order (sessionOrderKey by default).
 */
export function sortSessions<T extends Pick<Session, 'id' | 'startedAt'>>(sessions: readonly T[], o: {
  projectIds: readonly string[]; order?: SessionOrder; projectOf: (s: T) => string | null; keyOf?: (s: T) => string;
}): T[] {
  const keyOf = o.keyOf ?? ((s: T) => sessionOrderKey(s as unknown as Pick<Session, 'id' | 'machineId'>));
  const rank = new Map(o.projectIds.map((id, i) => [id, i]));
  const places = new Map<string, Map<string, number>>();
  const placeIn = (p: string): Map<string, number> => {
    let m = places.get(p);
    if (!m) { m = new Map((o.order?.[p] ?? []).map((k, i) => [k, i])); places.set(p, m); }
    return m;
  };
  const groupOf = (s: T): string => { const p = o.projectOf(s); return p !== null && rank.has(p) ? p : NO_PROJECT; };
  const rankOf = (g: string): number => (g === NO_PROJECT ? o.projectIds.length : rank.get(g)!);
  const at = (s: T): number => Date.parse(s.startedAt) || 0;
  const items = sessions.map(s => { const g = groupOf(s); return { s, g, place: placeIn(g).get(keyOf(s)) ?? Infinity }; });
  items.sort((x, y) => rankOf(x.g) - rankOf(y.g) || (x.place === y.place ? 0 : x.place < y.place ? -1 : 1) || at(x.s) - at(y.s) || (x.s.id < y.s.id ? -1 : x.s.id > y.s.id ? 1 : 0));
  return items.map(i => i.s);
}

/** sortSessions with the local daemon's projects: each session's project as projectOf places it. */
export const orderedSessions = <T extends Pick<Session, 'id' | 'startedAt' | 'machineId' | 'cwd'>>(sessions: readonly T[], projects: Projects | null): T[] =>
  projects ? sortSessions(sessions, { projectIds: projects.projects.map(p => p.id), order: projects.order, projectOf: s => projectOf(s, projects) }) : [...sessions];

/**
 * A project's order once some of its sessions are put in a new order (#16): `current`, the keys of all its sessions in their
 * shown order; `wanted`, some of them in the new order (one branch's sessions, 2A, or the phone's own). The others keep their
 * places, and those moved fill the places theirs had. A wanted key not in `current` is dropped. What `sessions.order` sends.
 */
export function placeSessions(current: readonly string[], wanted: readonly string[]): string[] {
  const inCurrent = new Set(current);
  const moved = [...new Set(wanted)].filter(k => inCurrent.has(k));
  const set = new Set(moved);
  let i = 0;
  return current.map(k => (set.has(k) ? moved[i++]! : k));
}

const under = (cwd: string, path: string) => path === '/' || cwd === path || cwd.startsWith(`${path}/`);

/** Whether a project takes the clones of its repositories by their origin (#160): on unless switched off. */
export const takesClones = (p: Pick<Project, 'autoClones'>): boolean => p.autoClones !== false;

/** Whether a project's repository files sessions by its folder: one the user added always; a clone Ledge found (`auto`, #160)
 *  only while the project takes clones and one of the user's repositories still has its origin (switched off: back to option A;
 *  a remote changed: the clone of the old repository no longer counts). */
export function repoCounts(p: Pick<Project, 'autoClones' | 'repos'>, r: Repo): boolean {
  return !r.auto || (takesClones(p) && p.repos.some(x => !x.auto && sameOrigin(x.origin, r.origin)));
}

/** Whether a folder on a machine (a session's `cwd`, or its repository's main worktree `repoPath`) lies in a clone the project
 *  excluded (#160). */
export function isExcluded(p: Pick<Project, 'excluded'>, machine: string, ...paths: (string | undefined)[]): boolean {
  return !!p.excluded?.some(x => x.machine === machine && paths.some(path => path !== undefined && under(normalizePath(path), x.path)));
}

/**
 * The project that takes a session by its origin (#160, option B): the first, in the projects' order, that has a repository with
 * the session's origin (`repoId`), takes clones (`takesClones`) and did not exclude the session's folder or repository. `null`
 * without an origin (no remote, or a daemon from before the field): a fork, whose origin differs, is never taken.
 */
export function projectByOrigin(session: Pick<Session, 'machineId' | 'cwd' | 'repoId' | 'repoPath'>, state: Pick<Projects, 'projects'>): string | null {
  if (!session.repoId) return null;
  const machine = session.machineId ?? 'local';
  const found = state.projects.find(p => takesClones(p) && p.repos.some(r => !r.auto && sameOrigin(r.origin, session.repoId)) && !isExcluded(p, machine, session.cwd, session.repoPath));
  return found?.id ?? null;
}

/** A session's id as its own daemon gives it: the fleet qualifies it (`<machine>:<encoded id>`) when it sets `machineId`. */
export function ownSessionId(s: Pick<Session, 'id' | 'machineId'>): string {
  const prefix = `${s.machineId}:`;
  if (s.machineId === undefined || !s.id.startsWith(prefix)) return s.id;
  try { return decodeURIComponent(s.id.slice(prefix.length)); } catch { return s.id; }
}

/**
 * The project a session belongs to (build spec §5): the one it was put in on its own (#127), if still there; otherwise, among
 * the repos and rules of the session's machine whose folder holds its `cwd`, the deepest wins; on the same folder a rule (the
 * user put the agent away) wins over a repo; otherwise (#160) the project that takes it by its origin (`projectByOrigin`).
 * `null`: no project. Without `id` (a folder, not a session) the placements of single sessions do not count.
 */
export function projectOf(session: Pick<Session, 'machineId' | 'cwd'> & Partial<Pick<Session, 'repoId' | 'repoPath'>> & { id?: string }, state: Projects): string | null {
  const machine = session.machineId ?? 'local';
  const cwd = normalizePath(session.cwd);
  const known = new Set(state.projects.map(p => p.id));
  if (session.id !== undefined && state.sessions?.length) {
    const own = ownSessionId({ id: session.id, machineId: session.machineId });
    const placed = state.sessions.find(x => x.machine === machine && x.session === own && known.has(x.project));
    if (placed) return placed.project;
  }
  const candidates = [
    ...state.projects.flatMap(p => p.repos.filter(r => r.machine === machine && repoCounts(p, r)).map(r => ({ project: p.id, path: r.path, rule: false }))),
    ...state.rules.filter(r => r.machine === machine && known.has(r.project)).map(r => ({ project: r.project, path: r.path, rule: true }))
  ].filter(c => under(cwd, c.path));
  candidates.sort((x, y) => y.path.length - x.path.length || Number(y.rule) - Number(x.rule));
  return candidates[0]?.project ?? projectByOrigin(session, state);
}

/** A repository a session shows on a machine (#160): its main worktree's folder and its normalized origin. `origin` stays
 *  optional on the wire, but one without it teaches nothing: a session's daemon cannot tell a removed remote from a git that
 *  failed, so a stored origin is never forgotten from a session (the local daemon forgets its own, read by git: readOrigin). */
export const SeenCloneSchema = z.object({ machine: MachineIdSchema, path: PathSchema, origin: RepoOriginSchema.optional() });
export type SeenClone = z.infer<typeof SeenCloneSchema>;
/** The most clones one `projects.clones` carries. */
export const SEEN_CLONES_MAX = 500;
const REPOS_MAX = 50;
const sameFolder = (a: { machine: string; path: string }, b: { machine: string; path: string }) => a.machine === b.machine && a.path === b.path;

/**
 * Issue #160 (option B): what the repositories the sessions of every machine show teach the projects, applied by the local
 * daemon to its projects as they are (`projects.clones`), so that it never undoes an edit on its way. A repository whose folder
 * a session shows takes that origin, the one it had or a new one after its remote changed (never none: see SeenCloneSchema);
 * then the folder of a clone a project
 * takes by its origin (projectByOrigin), and no folder of any project holds, joins that project as a found clone (`auto`).
 * Nothing is ever removed. The state itself when nothing is new.
 */
export function withFoundClones(state: Projects, clones: readonly SeenClone[]): Projects {
  let changed = false;
  let projects = state.projects.map(p => {
    let touched = false;
    const repos = p.repos.map((r): Repo => {
      const c = clones.find(x => x.origin && sameFolder(x, r));
      if (!c?.origin || r.origin === c.origin) return r;
      touched = true;
      return { ...r, origin: c.origin };
    });
    if (!touched) return p;
    changed = true;
    return { ...p, repos };
  });
  let next: Projects = changed ? { ...state, projects } : state;
  for (const c of clones) {
    if (!c.origin) continue;
    // Filed by its folder, a rule or a placement first: only a clone the origin alone files is found.
    const target = projectByOrigin({ machineId: c.machine, cwd: c.path, repoId: c.origin, repoPath: c.path }, next);
    if (target === null || projectOf({ machineId: c.machine, cwd: c.path }, next) !== null) continue;
    if (next.projects.some(p => p.repos.some(r => sameFolder(r, c)))) continue;
    if ((next.projects.find(p => p.id === target)?.repos.length ?? REPOS_MAX) >= REPOS_MAX) continue;
    projects = next.projects.map(p => (p.id === target ? { ...p, repos: [...p.repos, { ...c, auto: true }] } : p));
    next = { ...next, projects };
  }
  return next;
}

/** The repositories sessions show (#160), once each, for `projects.clones`: each absolute repository folder with the origin a
 *  session gives it; a session without one is left out (see SeenCloneSchema). */
export function seenClones(sessions: readonly Pick<Session, 'machineId' | 'repoId' | 'repoPath'>[]): SeenClone[] {
  const out: SeenClone[] = [];
  for (const s of sessions) {
    if (!s.repoId || !s.repoPath?.startsWith('/')) continue;
    const c = { machine: s.machineId ?? 'local', path: normalizePath(s.repoPath), origin: s.repoId };
    if (SeenCloneSchema.safeParse(c).success && !out.some(x => sameFolder(x, c))) out.push(c);
  }
  return out.slice(0, SEEN_CLONES_MAX);
}
