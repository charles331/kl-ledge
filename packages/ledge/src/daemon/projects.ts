import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { DEFAULT_PROJECTS, ProjectsSchema, type Projects, type Repo } from '@ledge/protocol';
import { paths } from '../paths.js';
import { log } from '../log.js';

/** The projects and folder rules the local fronts share; anything unreadable or invalid means none and is left untouched (build spec §5). */
export function readProjects(file = paths().projects): Projects {
  let raw: string;
  try { raw = readFileSync(file, 'utf8'); } catch { return DEFAULT_PROJECTS; } // absent: no project yet, nothing to say
  try { return ProjectsSchema.parse(JSON.parse(raw)); }
  catch (e) { log(`projects.json is invalid, using no projects: ${(e as Error).message.split('\n')[0]}`); return DEFAULT_PROJECTS; }
}

/** Written whole on each accepted `projects.set`; rename keeps a crash from leaving a half file. */
export function writeProjects(state: Projects, file = paths().projects): void {
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n');
  renameSync(tmp, file);
}

/** Issue #160: the origins of this machine's project folders, read with `originOf` (a remote may have changed or gone since it
 *  was stored): by path, the origin, or `null` for a repository read without one. A folder that could not be told (undefined, an
 *  error) is left out, so its stored origin stays. */
export async function localOrigins(state: Projects, originOf: (path: string) => Promise<string | null | undefined>): Promise<Map<string, string | null>> {
  const paths = [...new Set(state.projects.flatMap(p => p.repos.filter(r => r.machine === 'local').map(r => r.path)))];
  const found = await Promise.all(paths.map(async path => [path, await originOf(path).catch(() => undefined)] as const));
  return new Map(found.flatMap(([path, origin]) => (origin !== undefined ? [[path, origin] as [string, string | null]] : [])));
}

/** The projects with the `origins` read for their local folders where they differ from the stored one: a new origin, or none
 *  (`null`: its remote was removed, so it no longer files clones). The state itself when none differs. */
export function withLocalOrigins(state: Projects, origins: ReadonlyMap<string, string | null>): Projects {
  const learns = (r: Repo) => r.machine === 'local' && origins.has(r.path) && (origins.get(r.path) ?? undefined) !== r.origin;
  const apply = (r: Repo): Repo => {
    const origin = origins.get(r.path);
    if (origin) return { ...r, origin };
    const { origin: _gone, ...rest } = r;
    return rest;
  };
  let changed = false;
  const projects = state.projects.map(p => {
    if (!p.repos.some(learns)) return p;
    changed = true;
    return { ...p, repos: p.repos.map(r => (learns(r) ? apply(r) : r)) };
  });
  return changed ? { ...state, projects } : state;
}
