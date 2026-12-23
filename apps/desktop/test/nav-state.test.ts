// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import type { Projects, Session } from '@ledge/protocol';
import { fakeSession } from '@ledge/fleet/test/mockDaemon';
import { OPENRIG_SECTIONS, initialNav, navReducer, reconcile, SECTIONS, type NavState, type OpenRigSection } from '../src/nav/state';
import { loadOverview, saveOverview, type Overview } from '../src/nav/overview';

const o: Overview = { view: 'atelier', helpers: true, paused: false };
const s0 = initialNav(o);
const sess = (id: string, extra: Partial<Session> = {}) => fakeSession(id, { machineId: 'local', ...extra });

describe('nav state', () => {
  beforeEach(() => localStorage.clear());

  it('dictation sits between sounds and machines', () => {
    const i = SECTIONS.indexOf('dictation');
    expect(SECTIONS.slice(i - 1, i + 2)).toEqual(['sounds', 'dictation', 'machines']);
  });

  it('starts on the atelier (lot 12c: no home view), even when a list view was stored', () => {
    expect(s0).toEqual({ place: { kind: 'overview', view: 'atelier', project: 'all' }, modal: null, helpers: true, paused: false });
    expect(initialNav({ ...o, view: 'list' as 'atelier' }).place).toEqual({ kind: 'overview', view: 'atelier', project: 'all' });
  });
  it('« tasks » is the Tasks view\'s (workspace/route.ts): the reducer leaves the state as it is', () => {
    const inSession = navReducer(s0, { type: 'open', id: 'local:otto' });
    expect(navReducer(inSession, { type: 'tasks', task: 't-1' })).toBe(inSession);
  });

  it('opens a session from a filtered overview and comes back to it', () => {
    let s = navReducer(s0, { type: 'home', project: 'ledge' });
    s = navReducer(s, { type: 'open', id: 'local:otto' });
    expect(s.place).toEqual({ kind: 'session', id: 'local:otto', view: 'atelier', project: 'ledge' });
    expect(navReducer(s, { type: 'escape' }).place).toEqual({ kind: 'overview', view: 'atelier', project: 'ledge' });
  });
  it('open with an item keeps it on the place; the next open forgets it', () => {
    const r = navReducer(s0, { type: 'open', id: 'local:nova', item: 'recv-1-0' });
    expect(r.place).toEqual({ kind: 'session', id: 'local:nova', item: 'recv-1-0', view: 'atelier', project: 'all' });
    expect(navReducer(r, { type: 'open', id: 'local:nova' }).place).toEqual({ kind: 'session', id: 'local:nova', view: 'atelier', project: 'all' });
  });
  it('open may name a subagent and ask for the reply; the next open forgets both', () => {
    const base = s0;
    const s = navReducer(base, { type: 'open', id: 'local:otto', helper: 'h1' });
    expect(s.place).toEqual({ kind: 'session', id: 'local:otto', helper: 'h1', view: 'atelier', project: 'all' });
    const r = navReducer(s, { type: 'open', id: 'local:kit', focus: 'reply' });
    expect(r.place).toEqual({ kind: 'session', id: 'local:kit', focus: 'reply', view: 'atelier', project: 'all' });
    expect(navReducer(r, { type: 'open', id: 'local:kit' }).place).toEqual({ kind: 'session', id: 'local:kit', view: 'atelier', project: 'all' });
    expect(navReducer(s, { type: 'escape' }).place).toEqual({ kind: 'overview', view: 'atelier', project: 'all' });
  });
  it('a subagent page stays while its parent exists', () => {
    const s = navReducer(s0, { type: 'open', id: 'local:otto', helper: 'gone' });
    expect(reconcile(s, [fakeSession('local:otto')], null)).toBe(s);
    expect(reconcile(s, [], null).place).toEqual({ kind: 'overview', view: 'atelier', project: 'all' });
  });
  it('the OpenRig menu has four sections; Settings has « OpenRig » after « Machines »', () => {
    expect(OPENRIG_SECTIONS).toEqual(['missions', 'topology', 'specs', 'infrastructure']);
    expect(SECTIONS[SECTIONS.indexOf('machines') + 1]).toBe('openrig');
  });
  it('a section the page does not have (an older id) falls back to Missions', () => {
    const t0 = navReducer(initialNav(o), { type: 'openrig', section: 'infrastructure' });
    for (const old of ['overview', 'daemon', 'machines', 'output']) {
      expect(navReducer(t0, { type: 'openrig', section: old as 'missions' }).place).toMatchObject({ section: 'missions' });
    }
  });
  it('« Rigs » is « Topologie » now: an older link or a saved position lands on it, whatever was shown before', () => {
    const old = 'rigs' as unknown as OpenRigSection;
    for (const before of [initialNav(o), navReducer(initialNav(o), { type: 'openrig', machine: 'srv', section: 'specs', role: 'r1' })]) {
      const s = navReducer(before, { type: 'openrig', machine: 'srv', section: old });
      expect(s.place).toMatchObject({ kind: 'openrig', machine: 'srv', section: 'topology' });
      // It stays there for the navigations that name no section.
      expect(navReducer(s, { type: 'openrig', machine: 'local' }).place).toMatchObject({ machine: 'local', section: 'topology' });
    }
  });
  it('settings remember where they were opened from; a section change keeps it', () => {
    const inSession = navReducer(s0, { type: 'open', id: 'local:otto' });
    let s = navReducer(inSession, { type: 'settings' });
    expect(s.place).toEqual({ kind: 'settings', section: 'general', back: inSession.place });
    s = navReducer(s, { type: 'settings', section: 'machines' });
    expect(s.place).toMatchObject({ section: 'machines', back: inSession.place });
    expect(navReducer(s, { type: 'escape' }).place).toEqual(inSession.place);
  });
  it('escape closes one layer at a time: modal, settings, session, filter', () => {
    let s = navReducer(s0, { type: 'home', project: 'ledge' });
    s = navReducer(s, { type: 'open', id: 'local:otto' });
    s = navReducer(navReducer(s, { type: 'settings' }), { type: 'modal', modal: { kind: 'search' } });
    const steps: NavState[] = [];
    for (let i = 0; i < 5; i++) { s = navReducer(s, { type: 'escape' }); steps.push(s); }
    expect(steps.map(x => [x.modal, x.place.kind, x.place.kind !== 'settings' ? x.place.project : '-'])).toEqual([
      [null, 'settings', '-'],
      [null, 'session', 'ledge'],
      [null, 'overview', 'ledge'],
      [null, 'overview', 'all'],
      [null, 'overview', 'all']
    ]);
  });
  it('home returns to the atelier, on every project or on one', () => {
    const inSession = navReducer(s0, { type: 'open', id: 'local:otto' });
    expect(navReducer(inSession, { type: 'home' }).place).toEqual({ kind: 'overview', view: 'atelier', project: 'all' });
    expect(navReducer(s0, { type: 'home', project: 'ledge' }).place).toEqual({ kind: 'overview', view: 'atelier', project: 'ledge' });
  });
  it('reconcile drops a gone session and a gone project filter, keeps an offline session, returns the same object when nothing changes', () => {
    const projects: Projects = { projects: [{ id: 'ledge', name: 'Ledge', color: 'blue', description: '', repos: [] }], rules: [] };
    const s = navReducer(navReducer(s0, { type: 'home', project: 'ledge' }), { type: 'open', id: 'local:otto' });
    expect(reconcile(s, [sess('otto', { id: 'local:otto', offline: true })], projects)).toBe(s);
    expect(reconcile(s, [], projects).place).toEqual({ kind: 'overview', view: 'atelier', project: 'ledge' });
    expect(reconcile(s, [], { projects: [], rules: [] }).place).toEqual({ kind: 'overview', view: 'atelier', project: 'all' });
    expect(reconcile(navReducer(s0, { type: 'home', project: 'ledge' }), [], null).place).toMatchObject({ project: 'all' });
    expect(reconcile(navReducer(s0, { type: 'home', project: 'none' }), [], null).place).toMatchObject({ project: 'none' });
  });
  it('overview storage survives garbage and reads a stored list as the atelier', () => {
    localStorage.setItem('desktop.overview', JSON.stringify({ view: 'room', helpers: 'yes', paused: true }));
    expect(loadOverview()).toEqual({ view: 'atelier', helpers: true, paused: true });
    localStorage.setItem('desktop.overview', JSON.stringify({ view: 'list', helpers: false, paused: false }));
    expect(loadOverview()).toEqual({ view: 'atelier', helpers: false, paused: false });
    saveOverview({ view: 'atelier', helpers: false, paused: true });
    expect(loadOverview()).toEqual({ view: 'atelier', helpers: false, paused: true });
  });

  it('reconcile repairs the back of a settings place whose session is gone', () => {
    const inSession = navReducer(s0, { type: 'open', id: 'local:otto' });
    const st = navReducer(inSession, { type: 'settings' });
    const r = reconcile(st, [], null);
    expect(r.place).toEqual({ kind: 'settings', section: 'general', back: { kind: 'overview', view: 'atelier', project: 'all' } });
  });
  it('home on a project stays on the atelier', () => {
    const listed = initialNav({ ...o, view: 'list' as 'atelier' });
    expect(navReducer(listed, { type: 'home', project: 'ledge' }).place).toEqual({ kind: 'overview', view: 'atelier', project: 'ledge' });
  });
});

describe('the OpenRig page sections travel in the navigation', () => {
  it('keeps every section, and the one shown before', () => {
    const t0 = navReducer(s0, { type: 'openrig', machine: 'local', section: 'infrastructure' });
    expect(t0.place).toMatchObject({ kind: 'openrig', machine: 'local', section: 'infrastructure' });
    expect(navReducer(t0, { type: 'openrig' }).place).toMatchObject({ section: 'infrastructure' });
    expect(navReducer(t0, { type: 'openrig', section: 'missions' }).place).toMatchObject({ section: 'missions' });
    expect(navReducer(t0, { type: 'openrig', section: 'specs' }).place).toMatchObject({ section: 'specs' });
  });
  it('a link or a saved position on the former « Rôles » lands on « Spécifications », with its role and its seat', () => {
    expect(navReducer(s0, { type: 'openrig', machine: 'srv', section: 'roles' as never, role: 'u1', seat: 'r/dev.front' }).place).toMatchObject({ machine: 'srv', section: 'specs', role: 'u1', seat: 'r/dev.front' });
    expect(navReducer(s0, { type: 'openrig', role: 'u1' }).place).toMatchObject({ section: 'specs', role: 'u1' });
  });
  it('a role once opened is forgotten with its seat, so that the same link opens it again', () => {
    const at = navReducer(s0, { type: 'openrig', machine: 'srv', role: 'u1', seat: 'r/dev.front' });
    const { place } = navReducer(at, { type: 'openrig', machine: 'srv', section: 'specs', role: null });
    expect(place).toMatchObject({ machine: 'srv', section: 'specs' });
    expect(place).not.toHaveProperty('role');
    expect(place).not.toHaveProperty('seat');
  });

  it('opens Spécifications on a team’s spec once, and no role left from before with it', () => {
    const role = navReducer(s0, { type: 'openrig', machine: 'local', role: 'u1' });
    const at = navReducer(role, { type: 'openrig', machine: 'local', section: 'specs', team: { rig: 'ledge-dev', id: 'r1' } });
    expect(at.place).toMatchObject({ section: 'specs', team: { rig: 'ledge-dev', id: 'r1' } });
    expect(at.place).not.toHaveProperty('role');
    expect(navReducer(at, { type: 'openrig', section: 'specs' }).place).not.toHaveProperty('team');
    expect(navReducer(role, { type: 'openrig', section: 'topology', team: { rig: 'ledge-dev' } }).place).not.toHaveProperty('team');
  });
  it('opens Missions on a card once: the next navigation does not name it again', () => {
    const t0 = navReducer(s0, { type: 'openrig', machine: 'local', section: 'missions', card: 'q1' });
    expect(t0.place).toMatchObject({ section: 'missions', card: 'q1' });
    expect(navReducer(t0, { type: 'openrig', section: 'missions', card: 'q1', row: 'r2' }).place).toMatchObject({ card: 'q1', row: 'r2' });
    expect(navReducer(t0, { type: 'openrig', section: 'missions', row: 'r2' }).place).not.toHaveProperty('row');
    expect(navReducer(t0, { type: 'openrig', section: 'missions' }).place).not.toHaveProperty('card');
    expect(navReducer(t0, { type: 'openrig', section: 'specs', card: 'q1' }).place).not.toHaveProperty('card');
  });
});
