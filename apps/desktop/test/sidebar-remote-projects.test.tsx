// The menu of another machine's project in the tree (#160 follow-up, option A, docs/mockups/ledge-remote-projects.html, card 2).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Projects } from '@ledge/protocol';
import { LangProvider } from '../src/i18n/lang';
import type { ContextMenuState } from '../src/manage/useContextMenu';
import type { SessionActions } from '../src/manage/useSessionActions';
import type { RemoteProjectActions } from '../src/fleet/useRemoteProjectActions';
import { SidebarMenuHost } from '../src/shell/sidebar/SidebarMenus';
import { ProjectMachineTag } from '../src/shell/sidebar/Tree';

afterEach(cleanup);

const VIEW: Projects = {
  projects: [
    { id: 'ledge', name: 'ledge', color: 'blue', description: '', repos: [{ machine: 'local', path: '/w/ledge' }] },
    { id: 'vm:paper', name: 'Paper', color: 'green', description: '', repos: [{ machine: 'vm', path: '/home/c/paper' }] }
  ],
  rules: []
};
const remote = (): RemoteProjectActions => ({
  of: key => (key === 'vm:paper' ? { machine: 'vm', id: 'paper', project: { ...VIEW.projects[1]!, id: 'paper' }, label: 'VM' } : null),
  sameAs: () => null, hide: vi.fn(), showAll: vi.fn(), takeOver: vi.fn(), bringIn: vi.fn(), keepBoth: vi.fn()
});
const menuOn = (id: string, r: RemoteProjectActions, lang: 'en' | 'fr' = 'en', ready = true) => {
  const dispatch = vi.fn();
  const state = { menu: { target: { kind: 'project', id }, at: { x: 0, y: 0 }, opener: null }, session: null, renaming: null, renameOutdated: null, open: vi.fn(), openOn: vi.fn(), close: vi.fn(), terminal: vi.fn(), rename: vi.fn(), closeRename: vi.fn(() => false), sendRename: vi.fn(() => false) } as ContextMenuState;
  render(<LangProvider lang={lang}><SidebarMenuHost state={state} projects={VIEW} remote={r} remoteReady={ready} groups={[]} archived={[]} actions={{} as SessionActions} dispatch={dispatch} broadcast={false}
    closed={new Set()} onClosed={vi.fn()} archivesOpen={false} onArchivesOpen={vi.fn()} notify={vi.fn()} /></LangProvider>);
  return dispatch;
};
const labels = () => within(screen.getByRole('menu')).getAllByRole('menuitem').map(i => i.getAttribute('aria-label'));

describe('the menu of another machine\'s project', () => {
  it('offers what a PC project offers, « Edit (on VM) », then « Take over on this PC » and « Hide on this PC »', () => {
    menuOn('vm:paper', remote());
    expect(labels()).toEqual(['New session here', 'Add a folder…', 'Edit (on VM)', 'Take over on this PC', 'Hide on this PC', 'Delete project…']);
  });

  it('in French, word for word from the mockup', () => {
    menuOn('vm:paper', remote(), 'fr');
    expect(labels()).toEqual(['Nouvelle session ici', 'Ajouter un dossier…', 'Modifier (sur VM)', 'Reprendre sur ce PC', 'Masquer sur ce PC', 'Supprimer le projet…']);
  });

  it('a PC project keeps its own menu', () => {
    menuOn('ledge', remote());
    expect(labels()).toEqual(['New session here', 'Add a folder…', 'Edit project…', 'Delete project…']);
  });

  it('« Edit (on VM) » and « Delete » open the project by its key; « Take over » and « Hide » are this PC\'s', async () => {
    const r = remote();
    const dispatch = menuOn('vm:paper', r);
    const user = userEvent.setup();
    await user.click(screen.getByRole('menuitem', { name: 'Edit (on VM)' }));
    expect(dispatch).toHaveBeenCalledWith({ type: 'modal', modal: { kind: 'project', edit: 'vm:paper' } });
    cleanup();
    const again = menuOn('vm:paper', r);
    await user.click(screen.getByRole('menuitem', { name: 'Delete project…' }));
    expect(again).toHaveBeenCalledWith({ type: 'modal', modal: { kind: 'project', edit: 'vm:paper', delete: true } });
    cleanup();
    menuOn('vm:paper', r);
    await user.click(screen.getByRole('menuitem', { name: 'Hide on this PC' }));
    expect(r.hide).toHaveBeenCalledWith('vm:paper');
    cleanup();
    menuOn('vm:paper', r);
    await user.click(screen.getByRole('menuitem', { name: 'Take over on this PC' }));
    expect(r.takeOver).toHaveBeenCalledWith('vm:paper');
  });
});

describe('without the local daemon', () => {
  it('« Take over on this PC » and « Hide on this PC » are off (design-ux, qitem-20261221185830)', () => {
    menuOn('vm:paper', remote(), 'en', false);
    expect(screen.getByRole('menuitem', { name: 'Take over on this PC' })).toBeDisabled();
    expect(screen.getByRole('menuitem', { name: 'Hide on this PC' })).toBeDisabled();
    expect(screen.getByRole('menuitem', { name: 'Edit (on VM)' })).not.toBeDisabled();
  });
});

describe('the machine mark of a project', () => {
  it('names the machine, its tooltip the project\'s Ledge', () => {
    const el = render(<LangProvider lang="fr"><ProjectMachineTag label="VM" /></LangProvider>).container.querySelector('.st-mtag');
    expect(el).toHaveTextContent(/^VM$/);
    expect(el).toHaveAttribute('title', 'Projet du Ledge de VM');
  });
});
