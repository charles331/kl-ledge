import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { Project, Session } from '@ledge/protocol';
import { fakeSession } from '@ledge/fleet/test/mockDaemon';
import { LangProvider } from '../src/i18n/lang';
import { SessionMenu } from '../src/manage/SessionMenu';
import { canFile, canFileWithFolder, type Filing, type RemoteFiling } from '../src/atelier/filing';
import type { SessionActions } from '../src/manage/useSessionActions';

// « Move to… » with projects of other machines (#160 follow-up, design-ux qitem-20261221194014-14b481d46949ee69): a VM
// project takes only the VM's sessions, carries the VM mark, and has no « …with its folder » line.
const PROJECTS: Project[] = [
  { id: 'ledge', name: 'ledge', color: 'blue', description: '', repos: [] },
  { id: 'vm:paper', name: 'Paper', color: 'green', description: '', repos: [] }
];
const remote: RemoteFiling = { remotes: new Map([['vm', { projects: [{ ...PROJECTS[1]!, id: 'paper' }], rules: [] }]]), setRemote: vi.fn() };
const actions = { allowed: () => true, request: vi.fn(), resume: vi.fn() } as unknown as SessionActions;

function open(s: Session) {
  const file = vi.fn();
  const filing = { canFile: (x: Session, id: string) => canFile(x, id, remote), canFileWithFolder: (x: Session, id: string) => canFileWithFolder(x, id, remote), file } as unknown as Filing;
  render(<LangProvider lang="en"><SessionMenu session={s} at={{ x: 0, y: 0 }} actions={actions} filing={filing} projects={PROJECTS} current={null}
    projectMachine={id => (id.startsWith('vm:') ? 'VM' : null)} onOpen={vi.fn()} onTerminal={vi.fn()} onRename={vi.fn()} onClose={vi.fn()} /></LangProvider>);
  fireEvent.click(screen.getByRole('menuitem', { name: 'Move to…' }));
  return { group: within(screen.getByRole('group')), file };
}

describe('« Move to… » with another machine\'s projects', () => {
  it('a VM session: the VM project with its mark, alone, filed by a placement', () => {
    const { group, file } = open({ ...fakeSession('vm:otto', { name: 'Otto' }), machineId: 'vm' });
    const paper = group.getByRole('menuitem', { name: /^Paper/ });
    expect(paper.querySelector('.st-mtag')).toHaveTextContent('VM');
    expect(group.queryByRole('menuitem', { name: /Paper.*folder/i })).toBeNull();
    fireEvent.click(paper);
    expect(file).toHaveBeenCalledWith(expect.objectContaining({ id: 'vm:otto' }), 'vm:paper');
  });

  it('a VM session that sent its projects: no « …with its folder » under this PC\'s projects either (review P3)', () => {
    const { group } = open({ ...fakeSession('vm:otto', { name: 'Otto' }), machineId: 'vm' });
    expect(group.getByRole('menuitem', { name: 'ledge' })).toBeInTheDocument();
    expect(group.queryByRole('menuitem', { name: /with its folder/i })).toBeNull();
  });

  it('a PC session: no VM project offered; « …with its folder » under this PC\'s', () => {
    const { group } = open(fakeSession('kit', { name: 'Kit' }));
    expect(group.getByRole('menuitem', { name: 'ledge' })).toBeInTheDocument();
    expect(group.getByRole('menuitem', { name: /ledge.*with its folder/i })).toBeInTheDocument();
    expect(group.queryByRole('menuitem', { name: /^Paper/ })).toBeNull();
  });
});
