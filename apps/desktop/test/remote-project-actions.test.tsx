// What this PC does with another machine's project (#160 follow-up, option A, docs/mockups/ledge-remote-projects.html, cards 2 and 3).
import { describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { RemoteProjects } from '@ledge/fleet';
import type { Project, Projects } from '@ledge/protocol';
import { LangProvider } from '../src/i18n/lang';
import { fleetProjects } from '../src/fleet/remoteProjects';
import { useRemoteProjectActions } from '../src/fleet/useRemoteProjectActions';

const O = 'github.com/kl-ledge/ledge';
const ledge: Project = { id: 'ledge', name: 'ledge', color: 'blue', description: '', repos: [{ machine: 'local', path: '/w/ledge', origin: O }] };
const vmLedge: Project = { id: 'ledge', name: 'ledge', color: 'pink', description: '', repos: [{ machine: 'vm', path: '/home/dev/ledge', origin: O }] };
const pc: Projects = { projects: [ledge], rules: [] };
const remote = new Map<string, RemoteProjects>([['vm', { status: 'online', projects: { projects: [vmLedge], rules: [] } }]]);

function setup(state: Projects = pc) {
  let held = state;
  const fleet = { projects: () => held, setProjects: vi.fn((next: Projects) => { held = next; }) };
  const notify = vi.fn();
  const onTakenOver = vi.fn();
  const wrapper = ({ children }: { children: ReactNode }) => <LangProvider lang="fr">{children}</LangProvider>;
  const { result } = renderHook(() => useRemoteProjectActions({ fleet, projects: fleetProjects(state, remote), machines: [{ id: 'vm', label: 'VM' } as never], notify, onTakenOver }), { wrapper });
  return { actions: result.current, fleet, notify, onTakenOver, held: () => held };
}

describe('another machine\'s project, from this PC', () => {
  it('offers « Réunir » with this PC\'s project on the same repository, and not once kept apart', () => {
    expect(setup().actions.sameAs('vm:ledge')).toBe('ledge');
    expect(setup({ ...pc, keptApart: [{ machine: 'vm', id: 'ledge', project: 'ledge' }] }).actions.sameAs('vm:ledge')).toBeNull();
  });

  it('« Réunir »: the VM folders join ledge, the VM project is hidden here, and the toast\'s « Annuler » sends the state from before', () => {
    const { actions, fleet, notify, held } = setup();
    actions.bringIn('vm:ledge', 'ledge');
    expect(held().projects[0]!.repos).toEqual([{ machine: 'local', path: '/w/ledge', origin: O }, { machine: 'vm', path: '/home/dev/ledge', origin: O }]);
    expect(held().hiddenRemote).toEqual([{ machine: 'vm', id: 'ledge' }]);
    const [text, action] = notify.mock.calls[0]!;
    expect(text).toBe('ledge (VM) est réuni dans ledge. Le projet reste sur VM, masqué ici.');
    expect(action.label).toBe('Annuler');
    action.run();
    expect(fleet.setProjects).toHaveBeenLastCalledWith(pc);
  });

  it('« Garder les deux », « Masquer », « Afficher » and « Reprendre » change this PC\'s projects only', () => {
    const a = setup();
    a.actions.keepBoth('vm:ledge', 'ledge');
    expect(a.held().keptApart).toEqual([{ machine: 'vm', id: 'ledge', project: 'ledge' }]);
    const b = setup();
    b.actions.hide('vm:ledge');
    expect(b.held().hiddenRemote).toEqual([{ machine: 'vm', id: 'ledge' }]);
    b.actions.showAll();
    expect(b.held().hiddenRemote).toEqual([]);
    const c = setup();
    c.actions.takeOver('vm:ledge');
    expect(c.held().projects.map(p => p.name)).toEqual(['ledge', 'ledge (VM)']);
    expect(c.held().hiddenRemote).toEqual([{ machine: 'vm', id: 'ledge' }]);
    // Its row is ringed a moment (design-ux, qitem-20261221185830): the new id goes up.
    expect(c.onTakenOver).toHaveBeenCalledWith(c.held().projects[1]!.id);
  });

  it('a local daemon that refuses leaves the tree as it was, and says nothing was brought in', () => {
    const { actions, fleet, notify } = setup();
    fleet.setProjects.mockImplementation(() => { throw Object.assign(new Error('down'), { name: 'DaemonOffline' }); });
    actions.bringIn('vm:ledge', 'ledge');
    expect(notify).not.toHaveBeenCalled();
  });
});
