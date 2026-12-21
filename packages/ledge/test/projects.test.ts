import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DEFAULT_PROJECTS, type Projects } from '@ledge/protocol';
import { localOrigins, readProjects, withLocalOrigins, writeProjects } from '../src/daemon/projects.js';
import { paths } from '../src/paths.js';

const file = () => join(mkdtempSync(join(tmpdir(), 'ledge-projects-')), 'projects.json');
const state: Projects = {
  projects: [
    { id: 'ledge', name: 'Ledge', color: 'blue', description: 'Agents', repos: [{ machine: 'local', path: '/w/ledge' }] },
    { id: 'api', name: 'Payment Service', color: 'green', description: '', repos: [{ machine: 'devbox', path: '/srv/api' }] }
  ],
  rules: [{ machine: 'local', path: '/tmp/scratch', project: 'api' }]
};

describe('projects file', () => {
  it('lives in the ledge dir', () => { expect(paths().projects).toBe(join(paths().dir, 'projects.json')); });
  it('is empty when absent, truncated, invalid or naming a missing project, and a bad file is left alone', () => {
    const f = file();
    expect(readProjects(f)).toEqual(DEFAULT_PROJECTS);
    writeFileSync(f, '{"projects":['); expect(readProjects(f)).toEqual(DEFAULT_PROJECTS);
    writeFileSync(f, JSON.stringify({ projects: [{ id: 'a', name: 'A', color: 'orange', repos: [] }], rules: [] })); expect(readProjects(f)).toEqual(DEFAULT_PROJECTS);
    writeFileSync(f, JSON.stringify({ projects: [], rules: [{ machine: 'local', path: '/w', project: 'gone' }] })); expect(readProjects(f)).toEqual(DEFAULT_PROJECTS);
    expect(readFileSync(f, 'utf8')).toContain('gone');   // untouched for the user to look at
  });
  it('round-trips a valid set', () => {
    const f = file(); writeProjects(state, f);
    expect(readProjects(f)).toEqual(state);
  });
});

// Issue #160: the local project folders learn their Git origin, which files the sessions of their clones elsewhere.
describe('local origins (#160)', () => {
  const ORIGIN = 'github.com/kl-ledge/ledge';
  const state = {
    projects: [
      { id: 'ledge', name: 'Ledge', color: 'blue' as const, description: '', repos: [{ machine: 'local', path: '/w/ledge' }, { machine: 'vm', path: '/w/ledge' }, { machine: 'local', path: '/w/known', origin: 'github.com/x/known' }] },
      { id: 'notes', name: 'Notes', color: 'green' as const, description: '', repos: [{ machine: 'local', path: '/w/notes' }] }
    ],
    rules: []
  };
  it('reads every local folder once (a remote may have changed), and keeps those found', async () => {
    const asked: string[] = [];
    const origins = await localOrigins(state, async path => { asked.push(path); return path === '/w/ledge' ? ORIGIN : undefined; });
    expect(asked).toEqual(['/w/ledge', '/w/known', '/w/notes']);
    expect([...origins]).toEqual([['/w/ledge', ORIGIN]]);
  });
  it('sets them on the local folders only, and is the state itself when nothing is learned', () => {
    const next = withLocalOrigins(state, new Map([['/w/ledge', ORIGIN]]));
    expect(next.projects[0]!.repos).toEqual([{ machine: 'local', path: '/w/ledge', origin: ORIGIN }, { machine: 'vm', path: '/w/ledge' }, state.projects[0]!.repos[2]]);
    expect(next.projects[1]).toBe(state.projects[1]);
    expect(withLocalOrigins(state, new Map())).toBe(state);
    expect(withLocalOrigins(next, new Map([['/w/ledge', ORIGIN]]))).toBe(next);
  });
  it('follows a remote that changed, and keeps the origin of a folder that lost its remote', () => {
    const moved = withLocalOrigins(state, new Map([['/w/known', 'github.com/x/renamed']]));
    expect(moved.projects[0]!.repos[2]).toEqual({ machine: 'local', path: '/w/known', origin: 'github.com/x/renamed' });
    expect(withLocalOrigins(state, new Map())).toBe(state);
  });
  it('keeps the stored origin when a folder cannot be told (an error, out of reach), forgets it when the remote was removed', async () => {
    expect((await localOrigins(state, async () => { throw new Error('EACCES'); })).size).toBe(0);
    expect((await localOrigins(state, async () => undefined)).size).toBe(0);
    const origins = await localOrigins(state, async path => (path === '/w/known' ? null : undefined));
    expect([...origins]).toEqual([['/w/known', null]]);
    const next = withLocalOrigins(state, origins);
    expect(next.projects[0]!.repos[2]).toEqual({ machine: 'local', path: '/w/known' });
    expect(withLocalOrigins(next, origins)).toBe(next);
  });
});
