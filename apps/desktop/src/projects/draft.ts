import { normalizePath, sameOrigin, type ExcludedClone, type Project, type ProjectColor, type Projects, type Repo, type Session } from '@ledge/protocol';
import { newProjectId, withProject, withRule, type Proposal, type Why } from '@ledge/fleet';
import { ruleFor } from '../atelier/filing';

/** The mockup's colour order (the keys of PROJECT_COLORS). */
export const COLOR_ORDER: readonly ProjectColor[] = ['blue', 'green', 'amber', 'violet', 'teal', 'pink', 'red', 'slate'];

/** `file`: the ids of the sessions to put away in the project too (checked). `proposed`: the repositories Ledge proposed (by
 *  `repoKey`), with their reason and their box; an unchecked one stays listed but counts nowhere (problems, save, count). */
/** Issue #160 (option B): `autoClones`, the project's switch (absent: on); `excluded`, the clones the user left out (absent: none). */
export interface ProjectDraft {
  id?: string; name: string; color: ProjectColor; description: string; repos: Repo[]; file: string[]; proposed?: Record<string, { why: Why; checked: boolean }>;
  autoClones?: boolean; excluded?: ExcludedClone[];
}

/** A repository's key: machine and normalised path. */
export const repoKey = (machine: string, path: string): string => `${machine}\n${normalizePath(path)}`;

const counts = (d: ProjectDraft, r: Repo) => d.proposed?.[repoKey(r.machine, r.path)]?.checked !== false;
/** The repositories that count: all of them but the proposed ones unchecked. */
export function keptRepos(d: ProjectDraft): Repo[] {
  return d.repos.filter(r => counts(d, r));
}

export function draftOf(p: Project): ProjectDraft {
  return {
    id: p.id, name: p.name, color: p.color, description: p.description, repos: p.repos.map(r => ({ ...r })), file: [],
    ...(p.autoClones !== undefined ? { autoClones: p.autoClones } : {}), ...(p.excluded ? { excluded: p.excluded.map(x => ({ ...x })) } : {})
  };
}

/** A new project: the first unused colour (else `blue`); from « Ranger dans… › Nouveau projet… », the session's folder as a repo and the session checked. */
export function newDraft(state: Projects, from?: Session): ProjectDraft {
  const used = new Set(state.projects.map(p => p.color));
  return {
    name: '',
    color: COLOR_ORDER.find(c => !used.has(c)) ?? 'blue',
    description: '',
    repos: from ? [{ machine: from.machineId ?? 'local', path: normalizePath(from.cwd) }] : [],
    file: from ? [from.id] : []
  };
}

/** A proposal laid on the draft (« Laisser Ledge faire », or one opened by the navigation): with a target that still exists, the
 *  draft becomes that project (the draft itself when it already is, its edits kept; else the target's repositories, then the
 *  draft's own, a seeded folder included), else the proposal's name, colour and description (the description typed kept).
 *  The proposed repositories follow, checked, with their reason (one already listed is not added again); the proposal's sessions
 *  join the draft's ones to file, checked. A listed repository another project has stays `repo_taken` (draftProblem). */
export function applyProposal(d: ProjectDraft, p: Proposal, state: Projects): ProjectDraft {
  const target = p.targetId === undefined ? undefined : state.projects.find(x => x.id === p.targetId);
  const { id: _own, ...fresh } = d;
  const base: ProjectDraft = target ? (d.id === target.id ? d : onto(draftOf(target), d))
    : { ...fresh, name: p.name, color: p.color, description: d.description || p.description };
  const listed = new Set(base.repos.map(r => repoKey(r.machine, r.path)));
  const repos = [...base.repos];
  const proposed = { ...base.proposed };
  for (const r of p.repos) {
    const k = repoKey(r.machine, r.path);
    if (listed.has(k)) continue;
    listed.add(k);
    repos.push({ machine: r.machine, path: normalizePath(r.path) });
    proposed[k] = { why: r.why, checked: true };
  }
  return { ...base, repos, file: [...new Set([...base.file, ...p.file])], proposed };
}

/** The target's draft with `d`'s own repositories after (those it does not have already), its sessions to file and its boxes. */
function onto(target: ProjectDraft, d: ProjectDraft): ProjectDraft {
  const has = new Set(target.repos.map(r => repoKey(r.machine, r.path)));
  return { ...target, repos: [...target.repos, ...d.repos.filter(r => !has.has(repoKey(r.machine, r.path)))], file: [...d.file], ...(d.proposed ? { proposed: d.proposed } : {}) };
}

/** The draft of a proposal opened by the navigation: a new project, or its target's draft with the proposed repositories after. */
export function draftFromProposal(p: Proposal, state: Projects): ProjectDraft {
  return applyProposal(newDraft(state), p, state);
}

/** `repo_taken`: a repository that another project (`project`, its id) already has: a repository belongs to one project only
 *  (`projectOf` needs a single answer, and the daemon refuses `duplicate_repo` across projects). */
/** `no_folder` (issue #2): no folder kept (a proposed one unchecked does not count): a project has at least one. */
export type DraftProblem = { code: 'name_empty' } | { code: 'name_taken' } | { code: 'no_folder' } | { code: 'repo_duplicate'; index: number } | { code: 'repo_taken'; index: number; project: string } | { code: 'gone' };

/** A project name as the editor compares them (name_taken, the chat's `addTo`): projectsProblems ignores case only; the editor
 *  ignores accents too. */
export const nameKey = (name: string): string => name.normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLocaleLowerCase();

/** The first problem that prevents saving: gone, name_empty, name_taken, no_folder, repo_duplicate, repo_taken. */
export function draftProblem(d: ProjectDraft, state: Projects): DraftProblem | null {
  if (d.id !== undefined && !state.projects.some(p => p.id === d.id)) return { code: 'gone' };
  const name = nameKey(d.name);
  if (name === '') return { code: 'name_empty' };
  if (state.projects.some(p => p.id !== d.id && nameKey(p.name) === name)) return { code: 'name_taken' };
  if (keptRepos(d).length === 0) return { code: 'no_folder' };
  // Indexes in `d.repos`; an unchecked proposed repository is skipped.
  const seen = new Set<string>();
  for (const [index, r] of d.repos.entries()) {
    if (!counts(d, r)) continue;
    const k = repoKey(r.machine, r.path);
    if (seen.has(k)) return { code: 'repo_duplicate', index };
    seen.add(k);
  }
  for (const [index, r] of d.repos.entries()) {
    if (!counts(d, r)) continue;
    const owner = alsoIn(r, d, state);
    if (owner) return { code: 'repo_taken', index, project: owner.id };
  }
  return null;
}

/** Another project (not the draft's own) that also owns this repo. */
export function alsoIn(repo: Repo, d: ProjectDraft, state: Projects): Project | undefined {
  return state.projects.find(p => p.id !== d.id && p.repos.some(r => r.machine === repo.machine && normalizePath(r.path) === normalizePath(repo.path)));
}

/** The state to send: the project (id kept, or `newProjectId` for a new one) with the repositories that count, then a rule for each
 *  checked session. `opened`: the repositories the draft started from; a clone Ledge found since (#160) is kept (see `foundSince`). */
export function afterSave(state: Projects, d: ProjectDraft, sessions: readonly Session[], opened: readonly Repo[] = []): { next: Projects; id: string } {
  const name = d.name.trim();
  const id = d.id ?? newProjectId(name, state.projects.map(p => p.id));
  // A repository keeps its origin and its « found » mark (#160); the switch and the exclusions go only when they say something.
  const repos = [...keptRepos(d), ...foundSince(state, d, opened)].map(r => ({ ...r, path: normalizePath(r.path) }));
  let next = withProject(state, {
    id, name, color: d.color, description: d.description, repos,
    ...(d.autoClones === false ? { autoClones: false } : {}), ...(d.excluded?.length ? { excluded: d.excluded } : {})
  });
  for (const s of sessions) if (d.file.includes(s.id)) next = withRule(next, ruleFor(s, id));
  return { next, id };
}

/** What deleting will do: the agents at the table (by `projectIdOf`) and the project's rules. */
/** The clones Ledge found for the draft's project while it was being edited (#160, review of abe40d0f): in the project now, not in
 *  the draft when it opened, not in it or excluded from it since, and of an origin one of its folders added by the user still has.
 *  Saving the draft without them would drop them, and the fleet would not send them again while the sessions stay the same. */
export function foundSince(state: Projects, d: ProjectDraft, opened: readonly Repo[]): Repo[] {
  const now = d.id === undefined ? undefined : state.projects.find(p => p.id === d.id);
  if (!now) return [];
  const known = new Set([...opened, ...d.repos, ...(d.excluded ?? [])].map(r => repoKey(r.machine, r.path)));
  const origins = d.repos.filter(r => !r.auto && r.origin).map(r => r.origin!);
  return now.repos.filter(r => r.auto && !known.has(repoKey(r.machine, r.path)) && origins.some(o => sameOrigin(o, r.origin)));
}

export function deletion(state: Projects, id: string, sessions: readonly Session[], projectIdOf: (s: Session) => string | null): { agents: Session[]; rules: number } {
  return { agents: sessions.filter(s => projectIdOf(s) === id), rules: state.rules.filter(r => r.project === id).length };
}

const sameExcluded = (a: readonly ExcludedClone[] = [], b: readonly ExcludedClone[] = []) =>
  a.length === b.length && a.every((x, i) => x.machine === b[i]!.machine && x.path === b[i]!.path);
const takes = (x: { autoClones?: boolean }) => x.autoClones !== false;

/** The same values to save (the id aside): name, colour, description, repositories that count in order, agents to file, the
 *  clones switch and the exclusions (#160). */
export function sameDraft(a: ProjectDraft, b: ProjectDraft): boolean {
  const ra = keptRepos(a), rb = keptRepos(b);
  return a.name === b.name && a.color === b.color && a.description === b.description
    && ra.length === rb.length && ra.every((r, i) => r.machine === rb[i]!.machine && normalizePath(r.path) === normalizePath(rb[i]!.path))
    && a.file.length === b.file.length && a.file.every((x, i) => x === b.file[i])
    && takes(a) === takes(b) && sameExcluded(a.excluded, b.excluded);
}

/** Confirmed when the broadcast holds the project as sent: id, name, colour, description, repos in order, switch and exclusions. */
export function saved(state: Projects, sent: Project): boolean {
  const p = state.projects.find(x => x.id === sent.id);
  return !!p && p.name === sent.name && p.color === sent.color && p.description === sent.description
    && p.repos.length === sent.repos.length && p.repos.every((r, i) => r.machine === sent.repos[i]!.machine && r.path === sent.repos[i]!.path)
    && takes(p) === takes(sent) && sameExcluded(p.excluded, sent.excluded);
}

export function removed(state: Projects, id: string): boolean {
  return !state.projects.some(p => p.id === id);
}

/** The clone line of a repository (#160, option B): the folder, its index in `d.repos` (null: excluded, struck through). */
export interface CloneLine { machine: string; path: string; origin?: string; auto?: boolean; index: number | null }
/** A repository of the draft: its origin (null: a folder without one, alone in its block), its name and its clones. */
export interface RepoGroup { origin: string | null; name: string; clones: CloneLine[] }

const lastSegment = (s: string) => s.slice(s.lastIndexOf('/') + 1) || s;
/** A repository's name from its origin: the last segment, without `.git`, case aside (#160, card 4). */
export const repoName = (origin: string): string => lastSegment(origin.replace(/\.git$/i, '').replace(/\/+$/, '')).toLowerCase();
/** Whether the draft takes the clones of its repositories by their origin (#160): on unless switched off. */
export const takesDraftClones = (d: Pick<ProjectDraft, 'autoClones'>): boolean => d.autoClones !== false;

/** The draft's folders grouped by repository (docs/mockups/ledge-same-repo-machines.html, cards 3 and 7): the clones that share
 *  an origin (case aside) together, in the order of their first folder, the excluded clones of that origin after them; then each
 *  folder without an origin in a block of its own. A repository is named by its origin's last segment, a folder by its own name.
 *  Switched off, the found clones and the exclusions are not listed (they stay in the data, and come back when it is on again). */
export function repoGroups(d: ProjectDraft): RepoGroup[] {
  const on = takesDraftClones(d);
  const withOrigin: RepoGroup[] = [];
  const without: RepoGroup[] = [];
  const byOrigin = new Map<string, RepoGroup>();
  const groupOf = (origin: string) => {
    const k = origin.toLowerCase();
    let g = byOrigin.get(k);
    if (!g) { g = { origin, name: lastSegment(origin), clones: [] }; byOrigin.set(k, g); withOrigin.push(g); }
    return g;
  };
  d.repos.forEach((r, index) => {
    if (r.auto && !on) return;
    const line: CloneLine = { machine: r.machine, path: r.path, index, ...(r.origin ? { origin: r.origin } : {}), ...(r.auto ? { auto: true } : {}) };
    if (r.origin) groupOf(r.origin).clones.push(line);
    else without.push({ origin: null, name: lastSegment(r.path), clones: [line] });
  });
  if (on) for (const x of d.excluded ?? []) if (x.origin) groupOf(x.origin).clones.push({ machine: x.machine, path: x.path, origin: x.origin, index: null });
  return [...withOrigin, ...without];
}

/** The folders listed (`repoGroups`): those that count, less the found clones of a draft switched off. */
export function listedRepos(d: ProjectDraft): Repo[] {
  return keptRepos(d).filter(r => !r.auto || takesDraftClones(d));
}

/** « Exclure de ce projet » (#160): a found clone leaves the folders and joins the exclusions, with its origin, so Ledge does not
 *  take it back; a proposed box goes with it. */
export function excludeClone(d: ProjectDraft, index: number): ProjectDraft {
  const r = d.repos[index];
  if (!r) return d;
  const k = repoKey(r.machine, r.path);
  const { [k]: _dropped, ...proposed } = d.proposed ?? {};
  const kept = (d.excluded ?? []).filter(x => repoKey(x.machine, x.path) !== k);
  const excluded: ExcludedClone[] = [...kept, { machine: r.machine, path: normalizePath(r.path), ...(r.origin ? { origin: r.origin } : {}) }];
  return { ...d, repos: d.repos.filter((_, j) => j !== index), excluded, ...(d.proposed ? { proposed } : {}) };
}

/** « Réinclure » (#160): the clone leaves the exclusions and is listed again as a clone found by its origin. */
export function reincludeClone(d: ProjectDraft, machine: string, path: string): ProjectDraft {
  const k = repoKey(machine, path);
  const x = (d.excluded ?? []).find(e => repoKey(e.machine, e.path) === k);
  if (!x) return d;
  const back: Repo = { machine: x.machine, path: x.path, ...(x.origin ? { origin: x.origin, auto: true } : {}) };
  return { ...d, repos: [...d.repos, back], excluded: (d.excluded ?? []).filter(e => e !== x) };
}

/** The × of a folder the user added (card 7): it is removed; the last one the user added of a repository takes the whole repository
 *  with it, its found clones and its exclusions. Its proposed boxes go too. */
export function removeFolder(d: ProjectDraft, index: number): ProjectDraft {
  const r = d.repos[index];
  if (!r) return d;
  const origin = r.origin?.toLowerCase();
  const same = (x: { origin?: string }) => origin !== undefined && x.origin?.toLowerCase() === origin;
  const last = origin !== undefined && !d.repos.some((x, j) => j !== index && !x.auto && same(x));
  const gone = (x: Repo, j: number) => j === index || (last && same(x));
  const left = d.repos.filter((x, j) => !gone(x, j));
  const goneKeys = new Set(d.repos.filter(gone).map(x => repoKey(x.machine, x.path)));
  const proposed = d.proposed ? Object.fromEntries(Object.entries(d.proposed).filter(([k]) => !goneKeys.has(k))) : undefined;
  return {
    ...d, repos: left, ...(proposed ? { proposed } : {}),
    ...(last && d.excluded ? { excluded: d.excluded.filter(x => !same(x)) } : {})
  };
}
