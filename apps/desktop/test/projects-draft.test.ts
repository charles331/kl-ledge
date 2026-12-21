import { describe, expect, it } from 'vitest';
import type { Project, ProjectColor, Projects, Repo, Session } from '@ledge/protocol';
import { projectOf, withProject, withoutProject } from '@ledge/fleet';
import { afterSave, alsoIn, COLOR_ORDER, deletion, draftOf, draftProblem, excludeClone, listedRepos, newDraft, reincludeClone, removed, removeFolder, repoGroups, saved, sameDraft, type ProjectDraft } from '../src/projects/draft';
import { fakeSession } from '@ledge/fleet/test/mockDaemon';

const r = (machine: string, path: string): Repo => ({ machine, path });
const p = (id: string, color: ProjectColor, name = id, repos: Repo[] = []): Project => ({ id, name, color, description: '', repos });
const session = (extra: Partial<Session>): Session => fakeSession('x', { machineId: 'local', cwd: '/w/ledge', ...extra });

const ledge = p('ledge', 'blue', 'Ledge', [r('local', '/w/ledge')]);
const other = p('other', 'green', 'Other', [r('local', '/w/shared')]);
const state: Projects = { projects: [ledge, other], rules: [{ machine: 'local', path: '/w/ledge/docs', project: 'ledge' }] };
const ottoAtLedge = session({ id: 'local:otto', name: 'Otto', cwd: '/w/ledge/app' });
const milo = session({ id: 'local:milo', name: 'Milo', cwd: '/w/ledge/docs' });
const stray = session({ id: 'local:stray', name: 'Stray', cwd: '/w/elsewhere' });
const sessions = [ottoAtLedge, milo, stray];
const otto = session({ id: 'local:otto', machineId: 'local', cwd: '/w/scratch/notes' });
const sent: Project = { ...ledge, name: 'Ledge Desktop', description: 'd' };

describe('project draft', () => {
  it('colour order is the mockup order', () => {
    expect(COLOR_ORDER).toEqual(['blue', 'green', 'amber', 'violet', 'teal', 'pink', 'red', 'slate']);
  });
  it('a new project takes the first unused colour; from a session, its folder and the session itself', () => {
    expect(newDraft({ projects: [p('a', 'blue'), p('b', 'green')], rules: [] }).color).toBe('amber');
    expect(newDraft({ projects: COLOR_ORDER.map(c => p(c, c)), rules: [] }).color).toBe('blue');
    expect(newDraft(state, otto)).toMatchObject({ repos: [{ machine: 'local', path: '/w/scratch/notes' }], file: ['local:otto'], name: '' });
    expect(newDraft(state)).toMatchObject({ repos: [], file: [] });
  });
  it('draftOf copies the project without sharing its repos', () => {
    const d = draftOf(ledge);
    expect(d).toEqual({ id: 'ledge', name: 'Ledge', color: 'blue', description: '', repos: [r('local', '/w/ledge')], file: [] });
    expect(d.repos).not.toBe(ledge.repos);
  });
  it('the first problem: gone, empty name, taken name (case and accents), duplicate repo', () => {
    expect(draftProblem({ ...draftOf(ledge), id: 'deleted' }, state)).toEqual({ code: 'gone' });
    expect(draftProblem({ ...newDraft(state), name: '  ' }, state)).toEqual({ code: 'name_empty' });
    expect(draftProblem({ ...newDraft(state), name: 'LÉDGE' }, state)).toEqual({ code: 'name_taken' });
    expect(draftProblem({ ...draftOf(ledge), name: 'Ledge' }, state)).toBeNull();
    expect(draftProblem({ ...draftOf(ledge), name: 'other' }, state)).toEqual({ code: 'name_taken' });
    expect(draftProblem({ ...newDraft(state), name: 'X', repos: [r('local', '/a'), r('local', '/a')] }, state)).toEqual({ code: 'repo_duplicate', index: 1 });
    expect(draftProblem({ ...newDraft(state), name: 'X', repos: [r('local', '/a'), r('lab', '/a')] }, state)).toBeNull();
  });
  it('a repo another project owns is taken (paths normalized, per machine), after a duplicate; the draft\'s own repos are not', () => {
    expect(draftProblem({ ...newDraft(state), name: 'X', repos: [r('local', '/a'), r('local', '/w/shared/')] }, state)).toEqual({ code: 'repo_taken', index: 1, project: 'other' });
    expect(draftProblem({ ...draftOf(ledge), repos: [r('local', '/w/ledge'), r('local', '/w/shared')] }, state)).toEqual({ code: 'repo_taken', index: 1, project: 'other' });
    expect(draftProblem({ ...newDraft(state), name: 'X', repos: [r('lab', '/w/shared')] }, state)).toBeNull();
    expect(draftProblem({ ...draftOf(ledge), repos: [r('local', '/w/ledge')] }, state)).toBeNull();
    expect(draftProblem({ ...newDraft(state), name: 'X', repos: [r('local', '/w/shared'), r('local', '/a'), r('local', '/a')] }, state)).toEqual({ code: 'repo_duplicate', index: 2 });
  });
  it('alsoIn names another project owning the repo, never the draft’s own', () => {
    expect(alsoIn(r('local', '/w/shared'), draftOf(ledge), state)).toBe(other);
    expect(alsoIn(r('local', '/w/ledge'), draftOf(ledge), state)).toBeUndefined();
    expect(alsoIn(r('local', '/w/ledge'), newDraft(state), state)).toBe(ledge);
  });
  it('repo paths are compared and sent normalized', () => {
    expect(draftProblem({ ...newDraft(state), name: 'X', repos: [r('local', '/a/'), r('local', '/a')] }, state)).toEqual({ code: 'repo_duplicate', index: 1 });
    expect(alsoIn(r('local', '/w/shared/'), draftOf(ledge), state)).toBe(other);
    const x = p('x', 'teal', 'X', [r('local', '/w/x')]);
    expect(alsoIn(r('local', '/w/x/'), newDraft(state), { projects: [x], rules: [] })).toBe(x);
    const { next } = afterSave(state, { ...newDraft(state), name: 'Y', repos: [r('local', ' /w/x// ')] }, []);
    expect(next.projects.find(q => q.id === 'y')!.repos).toEqual([r('local', '/w/x')]);
  });
  it('saving keeps the id on rename, slugs a new one, and files the checked sessions', () => {
    expect(afterSave(state, { ...draftOf(ledge), name: 'Ledge Desktop' }, []).id).toBe('ledge');
    const { next, id } = afterSave(state, { ...newDraft(state, otto), name: 'Notes' }, [otto]);
    expect(id).toBe('notes');
    expect(next.projects.find(x => x.id === 'notes')).toMatchObject({ name: 'Notes', repos: [r('local', '/w/scratch/notes')] });
    expect(next.rules).toContainEqual({ machine: 'local', path: '/w/scratch/notes', project: 'notes' });
    expect(afterSave(state, { ...draftOf(ledge), name: 'Ledge Desktop' }, [otto]).next.rules).toEqual(state.rules);
  });
  it('deletion counts the agents at the table and the rules; confirmation reads the broadcast', () => {
    expect(deletion(state, 'ledge', sessions, s => projectOf(s, state))).toEqual({ agents: [ottoAtLedge, milo], rules: 1 });
    expect(saved(withProject(state, sent), sent)).toBe(true);
    expect(saved(state, sent)).toBe(false);
    expect(saved(withProject(state, { ...sent, repos: [] }), sent)).toBe(false);
    expect(removed(withoutProject(state, 'ledge', null), 'ledge')).toBe(true);
    expect(removed(state, 'ledge')).toBe(false);
  });

  describe('clones of other machines (#160, option B)', () => {
    const O = 'github.com/kl-ledge/ledge';
    const pc: Repo = { machine: 'local', path: '/w/ledge', origin: O };
    const vm: Repo = { machine: 'vm', path: '/home/dev/src/ledge', origin: O, auto: true };
    const old: Repo = { machine: 'vm', path: '/home/dev/src/ledge-old', origin: 'GitHub.com/kl-ledge/ledge', auto: true };
    const notes: Repo = { machine: 'local', path: '/w/docs-notes' };
    const draft = (extra: Partial<ProjectDraft> = {}): ProjectDraft => ({ id: 'ledge', name: 'Ledge', color: 'blue', description: '', repos: [pc, notes, vm, old], file: [], ...extra });

    it('groups the folders by origin (case aside), the excluded clones after, a folder without origin in its own block at the end', () => {
      const d = draft({ excluded: [{ machine: 'vm', path: '/srv/ledge', origin: O }] });
      const g = repoGroups(d);
      expect(g.map(x => [x.origin, x.name])).toEqual([[O, 'ledge'], [null, 'docs-notes']]);
      expect(g[0]!.clones.map(l => [l.machine, l.path, l.index])).toEqual([
        ['local', '/w/ledge', 0], ['vm', '/home/dev/src/ledge', 2], ['vm', '/home/dev/src/ledge-old', 3], ['vm', '/srv/ledge', null]
      ]);
    });
    it('switched off, the found clones and the exclusions are not listed but stay in the draft', () => {
      const d = draft({ autoClones: false, excluded: [{ machine: 'vm', path: '/srv/ledge', origin: O }] });
      expect(repoGroups(d)[0]!.clones.map(l => l.path)).toEqual(['/w/ledge']);
      expect(listedRepos(d)).toEqual([pc, notes]);
      expect(d.repos).toHaveLength(4);
      expect(listedRepos(draft())).toHaveLength(4);
    });
    it('« Exclude » moves a found clone to the exclusions with its origin; « Include again » brings it back as found', () => {
      const out = excludeClone(draft(), 2);
      expect(out.repos).toEqual([pc, notes, old]);
      expect(out.excluded).toEqual([{ machine: 'vm', path: '/home/dev/src/ledge', origin: O }]);
      const back = reincludeClone(out, 'vm', '/home/dev/src/ledge');
      expect(back.excluded).toEqual([]);
      expect(back.repos.at(-1)).toEqual(vm);
    });
    it('the × of a folder the user added removes it; the last one of a repository takes its found clones and exclusions too', () => {
      const two = draft({ repos: [pc, { machine: 'local', path: '/w/ledge-wt', origin: O }, vm], excluded: [{ machine: 'vm', path: '/srv/ledge', origin: O }] });
      const one = removeFolder(two, 1);
      expect(one.repos).toEqual([pc, vm]);
      expect(one.excluded).toHaveLength(1);
      const none = removeFolder(one, 0);
      expect(none.repos).toEqual([]);
      expect(none.excluded).toEqual([]);
      expect(removeFolder(draft(), 1).repos).toEqual([pc, vm, old]);
    });
    it('saving keeps a clone Ledge found while the draft was open, not one the draft excluded, removed or no longer has the origin of', () => {
      const late: Repo = { machine: 'vm', path: '/srv/ledge', origin: O, auto: true };
      const opened = [pc, notes, vm];
      const d = draft({ repos: [pc, notes, vm], name: 'Renamed' });
      const now: Projects = { ...state, projects: state.projects.map(x => (x.id === 'ledge' ? { ...x, repos: [pc, notes, vm, late] } : x)) };
      expect(afterSave(now, d, [], opened).next.projects.find(x => x.id === 'ledge')).toMatchObject({ name: 'Renamed', repos: [pc, notes, vm, late] });
      // Excluded in the draft meanwhile: it stays out.
      expect(afterSave(now, { ...d, excluded: [{ machine: 'vm', path: '/srv/ledge', origin: O }] }, [], opened).next.projects.find(x => x.id === 'ledge')!.repos).toEqual([pc, notes, vm]);
      // The repository removed from the draft (its last folder added by the user): its new clone does not come back.
      expect(afterSave(now, removeFolder(d, 0), [], opened).next.projects.find(x => x.id === 'ledge')!.repos).toEqual([notes]);
      // A clone the draft had when it opened and dropped is not taken back.
      const dropped = { ...now, projects: now.projects.map(x => (x.id === 'ledge' ? { ...x, repos: [pc, notes, vm] } : x)) };
      expect(afterSave(dropped, { ...d, repos: [pc, notes] }, [], opened).next.projects.find(x => x.id === 'ledge')!.repos).toEqual([pc, notes]);
    });
    it('saving keeps the origin and the « found » mark, the switch when off and the exclusions; the draft reads them back', () => {
      const d = draft({ autoClones: false, excluded: [{ machine: 'vm', path: '/srv/ledge', origin: O }] });
      const { next } = afterSave(state, d, []);
      const saved1 = next.projects.find(x => x.id === 'ledge')!;
      expect(saved1).toMatchObject({ repos: [pc, notes, vm, old], autoClones: false, excluded: [{ machine: 'vm', path: '/srv/ledge', origin: O }] });
      expect(afterSave(state, draft(), []).next.projects.find(x => x.id === 'ledge')).not.toHaveProperty('autoClones');
      expect(draftOf(saved1)).toMatchObject({ autoClones: false, excluded: saved1.excluded });
      expect(saved(next, saved1)).toBe(true);
      expect(sameDraft(d, draft())).toBe(false);
      expect(sameDraft(d, { ...d })).toBe(true);
    });
  });
});
