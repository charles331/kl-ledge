import { describe, expect, it, vi } from 'vitest';
import type { Projects, Session } from '@ledge/protocol';
import { canFile, canFileWithFolder, fileSession, type RemoteFiling } from '../src/atelier/filing';

// « Ranger dans… » and a drop with projects of other machines (#160 follow-up, design-ux qitem-20261221194014-14b481d46949ee69).
const PC: Projects = { projects: [{ id: 'ledge', name: 'ledge', color: 'blue', description: '', repos: [] }], rules: [] };
const VM: Projects = { projects: [{ id: 'paper', name: 'Paper', color: 'green', description: '', repos: [] }], rules: [] };
const otto = { id: 'vm:otto', machineId: 'vm', cwd: '/home/c/x', name: 'Otto' } as unknown as Session;
const kit = { id: 'kit', cwd: '/home/g/y', name: 'Kit' } as unknown as Session;
const remote = (vm: Projects | null = VM) => ({ remotes: new Map([['vm', vm]]), setRemote: vi.fn<RemoteFiling['setRemote']>() });

describe('filing with projects of other machines', () => {
  it('another machine\'s project takes only its own sessions, while it sent its projects', () => {
    expect(canFile(otto, 'vm:paper', remote())).toBe(true);
    expect(canFile(kit, 'vm:paper', remote())).toBe(false);
    expect(canFile(otto, 'vm:gone', remote())).toBe(false);
    expect(canFile(otto, 'vm:paper', remote(null))).toBe(false);
    expect(canFile(otto, 'vm:paper')).toBe(false);
    expect(canFile(otto, 'ledge', remote())).toBe(true);
    expect(canFile(kit, 'ledge')).toBe(true);
  });

  it('a VM session into a VM project is a placement written on the VM', () => {
    const fleet = { setProjects: vi.fn() };
    const r = remote();
    expect(fileSession(fleet, PC, otto, 'vm:paper', { remote: r })).toBe('sent');
    expect(r.setRemote).toHaveBeenCalledWith('vm', expect.objectContaining({ sessions: [{ machine: 'vm', session: 'otto', project: 'paper' }] }));
    expect(fleet.setProjects).not.toHaveBeenCalled();
  });

  it('a VM session into a PC project is a placement on this PC, never a folder rule', () => {
    const fleet = { setProjects: vi.fn() };
    const r = remote();
    expect(fileSession(fleet, PC, otto, 'ledge', { remote: r })).toBe('sent');
    expect(fleet.setProjects).toHaveBeenCalledWith(expect.objectContaining({ rules: [], sessions: [{ machine: 'vm', session: 'otto', project: 'ledge' }] }));
    expect(r.setRemote).not.toHaveBeenCalled();
  });

  it('« …with its folder » for a VM session that sent its projects: offered nowhere, and a placement if asked anyway (review P3)', () => {
    expect(canFileWithFolder(otto, 'ledge', remote())).toBe(false);
    expect(canFileWithFolder(otto, 'vm:paper', remote())).toBe(false);
    expect(canFileWithFolder(otto, 'ledge', remote(null))).toBe(true);
    expect(canFileWithFolder(kit, 'ledge', remote())).toBe(true);
    const fleet = { setProjects: vi.fn() };
    expect(fileSession(fleet, PC, otto, 'ledge', { folder: true, remote: remote() })).toBe('sent');
    expect(fleet.setProjects).toHaveBeenCalledWith(expect.objectContaining({ rules: [], sessions: [{ machine: 'vm', session: 'otto', project: 'ledge' }] }));
  });

  it('a PC session cannot go to a VM project; with its folder into a PC project, it stays this PC\'s rule', () => {
    const fleet = { setProjects: vi.fn() };
    expect(fileSession(fleet, PC, kit, 'vm:paper', { remote: remote() })).toBe('invalid');
    expect(fleet.setProjects).not.toHaveBeenCalled();
    expect(fileSession(fleet, PC, kit, 'ledge', { folder: true, remote: remote() })).toBe('sent');
    expect(fleet.setProjects).toHaveBeenCalledWith(expect.objectContaining({ rules: [{ machine: 'local', path: '/home/g/y', project: 'ledge' }] }));
  });
});
