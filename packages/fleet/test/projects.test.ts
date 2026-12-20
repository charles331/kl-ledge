import { describe, it, expect } from 'vitest';
import { ProjectsSchema, SESSION_PLACES_MAX, projectOf as protocolProjectOf, type Project, type Projects } from '@ledge/protocol';
import { newProjectId, projectOf, withoutProject, withoutSessionPlace, withProject, withRule, withSessionPlace } from '../src/projects';

const A: Project = { id: 'a', name: 'A', color: 'blue', description: '', repos: [{ machine: 'local', path: '/w/ledge' }] };
const B: Project = { id: 'b', name: 'B', color: 'green', description: '', repos: [{ machine: 'local', path: '/w/ledge/docs' }, { machine: 'devbox', path: '/w/api' }] };
const state: Projects = { projects: [A, B], rules: [{ machine: 'local', path: '/tmp/scratch', project: 'b' }] };
const at = (cwd: string, machineId?: string) => ({ cwd, machineId });

describe('projectOf', () => {
  it('is the protocol function, re-exported', () => { expect(projectOf).toBe(protocolProjectOf); });
});

describe('edits', () => {
  it('withProject replaces in place or appends', () => {
    expect(withProject(state, { ...A, name: 'A2' }).projects.map(p => p.name)).toEqual(['A2', 'B']);
    expect(withProject(state, { ...A, id: 'c', name: 'C', repos: [] }).projects.map(p => p.id)).toEqual(['a', 'b', 'c']);
  });
  it('withoutProject moves rules and repos, or drops them', () => {
    const moved = withoutProject(state, 'b', 'a');
    expect(moved.projects.map(p => p.id)).toEqual(['a']);
    expect(moved.projects[0]!.repos).toEqual([...A.repos, ...B.repos]);
    expect(moved.rules).toEqual([{ machine: 'local', path: '/tmp/scratch', project: 'a' }]);
    expect(withoutProject(state, 'b', null)).toEqual({ projects: [A], rules: [] });
  });
  it('withRule replaces the rule for the same folder and normalizes it', () => {
    expect(withRule(state, { machine: 'local', path: '/tmp/scratch/', project: 'a' }).rules).toEqual([{ machine: 'local', path: '/tmp/scratch', project: 'a' }]);
  });
  // Issue #127: a session moved on its own.
  it('withSessionPlace puts one session in a project, leaving the folders and rules as they are', () => {
    const once = withSessionPlace(state, { machine: 'local', session: 's1', project: 'a' });
    expect(once.sessions).toEqual([{ machine: 'local', session: 's1', project: 'a' }]);
    expect(once.projects).toBe(state.projects);
    expect(once.rules).toBe(state.rules);
    const again = withSessionPlace(withSessionPlace(once, { machine: 'devbox', session: 's1', project: 'b' }), { machine: 'local', session: 's1', project: 'b' });
    expect(again.sessions).toEqual([{ machine: 'devbox', session: 's1', project: 'b' }, { machine: 'local', session: 's1', project: 'b' }]);
  });
  it('withSessionPlace keeps the newest SESSION_PLACES_MAX', () => {
    let s: Projects = { ...state, sessions: Array.from({ length: SESSION_PLACES_MAX }, (_, i) => ({ machine: 'local', session: `s${i}`, project: 'a' })) };
    s = withSessionPlace(s, { machine: 'local', session: 'new', project: 'b' });
    expect(s.sessions).toHaveLength(SESSION_PLACES_MAX);
    expect(s.sessions![0]!.session).toBe('s1');
    expect(s.sessions!.at(-1)!.session).toBe('new');
  });
  it('withoutSessionPlace forgets the session, its folder deciding again', () => {
    const s = withSessionPlace(state, { machine: 'local', session: 's1', project: 'a' });
    expect(withoutSessionPlace(s, 'local', 's1').sessions).toEqual([]);
    expect(withoutSessionPlace(state, 'local', 's1')).toBe(state);
  });
  it('withoutProject moves the sessions placed there, or forgets them', () => {
    const s: Projects = { ...state, sessions: [{ machine: 'local', session: 's1', project: 'b' }, { machine: 'local', session: 's2', project: 'a' }] };
    expect(withoutProject(s, 'b', 'a').sessions).toEqual([{ machine: 'local', session: 's1', project: 'a' }, { machine: 'local', session: 's2', project: 'a' }]);
    expect(withoutProject(s, 'b', null).sessions).toEqual([{ machine: 'local', session: 's2', project: 'a' }]);
    expect(withoutProject(state, 'b', null)).not.toHaveProperty('sessions');
  });
  it('every edit result passes the schema', () => {
    for (const s of [withoutProject(state, 'b', 'a'), withRule(state, { machine: 'devbox', path: '/srv', project: 'a' }), withSessionPlace(state, { machine: 'local', session: 's1', project: 'b' })]) expect(ProjectsSchema.safeParse(s).success).toBe(true);
  });
});

describe('newProjectId', () => {
  it('slugs the name and avoids taken ids', () => {
    expect(newProjectId('Payment Service', [])).toBe('payment-service');
    expect(newProjectId('Payment Service', ['payment-service', 'payment-service-2'])).toBe('payment-service-3');
    expect(newProjectId('Entrepôt données', [])).toBe('entrepot-donnees');
    expect(newProjectId('!!!', [])).toBe('project');
  });
});
