import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { DEFAULT_PROJECTS, ProjectsSchema, type Projects } from '@ledge/protocol';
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

/** Issue #160: the origins of this machine's project folders that have none yet, read with `originOf`; by path, only those found. */
export async function localOrigins(state: Projects, originOf: (path: string) => Promise<string | undefined>): Promise<Map<string, string>> {
  const paths = [...new Set(state.projects.flatMap(p => p.repos.filter(r => r.machine === 'local' && !r.origin).map(r => r.path)))];
  const found = await Promise.all(paths.map(async path => [path, await originOf(path).catch(() => undefined)] as const));
  return new Map(found.flatMap(([path, origin]) => (origin ? [[path, origin] as [string, string]] : [])));
}

/** The projects with the `origins` learned for their local folders still without one; the state itself when nothing changes. */
export function withLocalOrigins(state: Projects, origins: ReadonlyMap<string, string>): Projects {
  let changed = false;
  const projects = state.projects.map(p => {
    if (!p.repos.some(r => r.machine === 'local' && !r.origin && origins.has(r.path))) return p;
    changed = true;
    return { ...p, repos: p.repos.map(r => (r.machine === 'local' && !r.origin && origins.has(r.path) ? { ...r, origin: origins.get(r.path)! } : r)) };
  });
  return changed ? { ...state, projects } : state;
}
