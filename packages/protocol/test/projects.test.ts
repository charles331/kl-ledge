import { describe, it, expect } from 'vitest';
import { folderProblems, PROJECT_COLORS, ProjectsSchema, normalizePath, parseClientMessage, projectOf, parseServerMessage, projectsProblems, type ProjectColor, type Projects, type Repo } from '../src/index.js';

const p = (id: string, name: string, repos: Repo[] = [], color: ProjectColor = 'blue') => ({ id, name, color, description: '', repos });
const r = (machine: string, path: string): Repo => ({ machine, path });

describe('projects schema', () => {
  it('has the eight mockup colours in order', () => {
    expect(Object.entries(PROJECT_COLORS)).toEqual([['blue', '#3b82f6'], ['green', '#10b981'], ['amber', '#f59e0b'], ['violet', '#8b5cf6'], ['teal', '#14b8a6'], ['pink', '#ec4899'], ['red', '#ef4444'], ['slate', '#64748b']]);
  });
  it('normalizes paths', () => {
    expect(normalizePath('/w/ledge/')).toBe('/w/ledge');
    expect(normalizePath('/w//ledge///app')).toBe('/w/ledge/app');
    expect(normalizePath('  /w/ledge  ')).toBe('/w/ledge');
    expect(normalizePath('/')).toBe('/');
  });
  it('accepts a valid set and trims names, defaults the description', () => {
    const out = ProjectsSchema.parse({ projects: [{ id: 'ledge', name: '  Ledge ', color: 'blue', repos: [r('local', '/w/ledge')] }], rules: [{ machine: 'devbox', path: '/srv/x', project: 'ledge' }] });
    expect(out.projects[0]).toEqual({ id: 'ledge', name: 'Ledge', color: 'blue', description: '', repos: [r('local', '/w/ledge')] });
  });
  it('refuses an empty name, an unknown colour, a relative or non-normalized path, a bad id', () => {
    for (const bad of [p('a', '   '), { ...p('a', 'A'), color: 'orange' }, p('a', 'A', [r('local', 'w/x')]), p('a', 'A', [r('local', '/w/x/')]), p('A B', 'A')])
      expect(ProjectsSchema.safeParse({ projects: [bad], rules: [] }).success).toBe(false);
  });
  it('names every cross-project problem', () => {
    const state = { projects: [p('a', 'Ledge', [r('local', '/w/x')]), p('a', 'ledge ', [r('local', '/w/x')])], rules: [{ machine: 'local', path: '/w/y', project: 'zz' }, { machine: 'local', path: '/w/y', project: 'a' }] };
    expect(projectsProblems(state as Projects).map(x => x.code).sort()).toEqual(['duplicate_id', 'duplicate_name', 'duplicate_repo', 'duplicate_rule', 'unknown_project']);
    expect(ProjectsSchema.safeParse(state).success).toBe(false);
  });
  it('lets the same path live on two machines', () => {
    expect(projectsProblems({ projects: [p('a', 'A', [r('local', '/w/x')]), p('b', 'B', [r('devbox', '/w/x')])], rules: [] })).toEqual([]);
  });
  it('carries projects both ways', () => {
    const projects = { projects: [p('a', 'A')], rules: [] };
    expect(parseServerMessage({ type: 'projects', projects })).toEqual({ type: 'projects', projects });
    expect(parseClientMessage({ type: 'projects.set', projects })).toEqual({ type: 'projects.set', projects });
    expect(() => parseClientMessage({ type: 'projects.set', projects: { projects: [p('a', ''), p('a', 'B')], rules: [] } })).toThrow();
  });
});

describe('projectOf', () => {
  const A = { id: 'a', name: 'A', color: 'blue' as const, description: '', repos: [{ machine: 'local', path: '/w/ledge' }] };
  const B = { id: 'b', name: 'B', color: 'green' as const, description: '', repos: [{ machine: 'local', path: '/w/ledge/docs' }, { machine: 'devbox', path: '/w/api' }] };
  const state: Projects = { projects: [A, B], rules: [{ machine: 'local', path: '/tmp/scratch', project: 'b' }] };
  const at = (cwd: string, machineId?: string) => ({ cwd, machineId });
  it('matches a repo folder and what is under it, never a sibling sharing the prefix', () => {
    expect(projectOf(at('/w/ledge'), state)).toBe('a');
    expect(projectOf(at('/w/ledge/app/src'), state)).toBe('a');
    expect(projectOf(at('/w/ledge-docs'), state)).toBeNull();
  });
  it('picks the deepest path, and a rule over a repo on the same path', () => {
    expect(projectOf(at('/w/ledge/docs/x'), state)).toBe('b');
    expect(projectOf(at('/w/ledge'), { ...state, rules: [{ machine: 'local', path: '/w/ledge', project: 'b' }] })).toBe('b');
  });
  it('only looks at the session machine; no machine means local', () => {
    expect(projectOf(at('/w/api', 'devbox'), state)).toBe('b');
    expect(projectOf(at('/w/api', 'local'), state)).toBeNull();
    expect(projectOf(at('/w/ledge/x', 'devbox'), state)).toBeNull();
    expect(projectOf(at('/tmp/scratch/a'), state)).toBe('b');
  });
  it('tolerates a trailing slash in the session cwd', () => { expect(projectOf(at('/w/ledge/'), state)).toBe('a'); });
  it('ignores a rule naming a project that is gone', () => {
    expect(projectOf(at('/tmp/scratch'), { projects: [A], rules: [{ machine: 'local', path: '/tmp/scratch', project: 'zz' }] })).toBeNull();
  });
  // Issue #127: a session moved on its own, its folder left where it was.
  describe('a session moved on its own (#127)', () => {
    const moved: Projects = { ...state, sessions: [{ machine: 'local', session: 's1', project: 'b' }, { machine: 'devbox', session: 's2', project: 'a' }] };
    it('wins over its folder, for that session only', () => {
      expect(projectOf({ id: 's1', cwd: '/w/ledge' }, moved)).toBe('b');
      expect(projectOf({ id: 'other', cwd: '/w/ledge' }, moved)).toBe('a');
      expect(projectOf({ id: 's1', cwd: '/nowhere' }, moved)).toBe('b');
    });
    it('reads the id as its own daemon gives it or as the fleet qualifies it', () => {
      expect(projectOf({ id: 's1', machineId: 'local', cwd: '/w/ledge' }, moved)).toBe('b');
      expect(projectOf({ id: 'local:s1', machineId: 'local', cwd: '/w/ledge' }, moved)).toBe('b');
      expect(projectOf({ id: 'devbox:s2', machineId: 'devbox', cwd: '/w/api' }, moved)).toBe('a');
    });
    it('only on its machine', () => {
      expect(projectOf({ id: 's1', machineId: 'devbox', cwd: '/w/ledge/x' }, moved)).toBeNull();
      expect(projectOf({ id: 'devbox:s1', machineId: 'devbox', cwd: '/w/ledge/x' }, moved)).toBeNull();
    });
    it('ignores a session placed in a project that is gone', () => {
      expect(projectOf({ id: 's1', cwd: '/w/ledge' }, { ...moved, sessions: [{ machine: 'local', session: 's1', project: 'zz' }] })).toBe('a');
    });
    it('is checked by the schema: a known project, once per session', () => {
      expect(ProjectsSchema.safeParse(moved).success).toBe(true);
      const bad = { ...state, sessions: [{ machine: 'local', session: 's1', project: 'zz' }, { machine: 'local', session: 's1', project: 'a' }] };
      expect(projectsProblems(bad).map(x => x.code).sort()).toEqual(['duplicate_session', 'unknown_project']);
      expect(projectsProblems(bad).map(x => x.path)).toContainEqual(['sessions', 1]);
      expect(ProjectsSchema.safeParse({ ...state, sessions: [{ machine: 'local', session: '', project: 'a' }] }).success).toBe(false);
    });
  });
});

describe('a project keeps at least one folder (issue #2)', () => {
  const p = (id: string, repos: number, extra: object = {}) => ({ id, name: id.toUpperCase(), color: 'blue' as const, description: '', repos: Array.from({ length: repos }, (_, i) => ({ machine: 'local', path: `/w/${id}${i}` })), ...extra });
  const before = { projects: [p('a', 2), p('b', 1), p('old', 0)] };
  it('a new project without a folder, a changed one without, and the last folder removed are refused', () => {
    expect(folderProblems(before, { projects: [...before.projects, p('new', 0)] })).toEqual([{ code: 'folder_required', project: 'new' }]);
    expect(folderProblems(before, { projects: [p('a', 2), p('b', 0), p('old', 0)] })).toEqual([{ code: 'last_folder', project: 'b' }]);
    for (const change of [{ name: 'Older' }, { color: 'red' }, { description: 'x' }]) {
      expect(folderProblems(before, { projects: [p('a', 2), p('b', 1), p('old', 0, change)] })).toEqual([{ code: 'folder_required', project: 'old' }]);
    }
  });
  it('one left as it was, a folder removed but not the last, a folder added, a deletion, a new order: all pass', () => {
    expect(folderProblems(before, { projects: [p('old', 0), p('b', 1), p('a', 1)] })).toEqual([]);
    expect(folderProblems(before, { projects: [p('a', 2), p('b', 1), p('old', 1)] })).toEqual([]);
    expect(folderProblems(before, { projects: [p('a', 2)] })).toEqual([]);
  });
});

describe('Windows folders (native Windows, spec 2026-11-03 §1)', () => {
  it('a project takes a Windows folder and holds its sessions, any spelling', () => {
    const state = ProjectsSchema.parse({ projects: [p('w', 'W', [r('local', 'C:\\Users\\po\\work')])], rules: [] });
    expect(projectOf({ machineId: 'local', cwd: 'c:\\users\\po\\work\\api' }, state)).toBe('w');
    expect(projectOf({ machineId: 'local', cwd: 'C:/Users/po/work' }, state)).toBe('w');
    expect(projectOf({ machineId: 'local', cwd: 'C:\\Users\\po\\workshop' }, state)).toBeNull();
  });
  it('a Windows path must be stored normalized; duplicates are found across spellings', () => {
    expect(ProjectsSchema.safeParse({ projects: [p('w', 'W', [r('local', 'C:/Users/po/work/')])], rules: [] }).success).toBe(false);
    expect(ProjectsSchema.safeParse({ projects: [p('w', 'W', [r('local', 'C:\\Users\\po\\work')])], rules: [] }).success).toBe(true);
    expect(projectsProblems({ projects: [p('w', 'W', [r('local', 'C:\\Users\\po\\work'), r('local', 'C:\\USERS\\po\\work')])], rules: [] }).map(x => x.code)).toEqual(['duplicate_repo']);
  });
});
