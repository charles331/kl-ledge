import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import type { ClientMessage, Projects, RepoInfo } from '@ledge/protocol';
import type { DaemonClient } from '@ledge/fleet';
import { boot, closeDaemons, openProjectEditor, PROJECTS, type MockDaemon } from './helpers';
import { LangProvider } from '../src/i18n/lang';
import { MESSAGES } from '../src/i18n/messages';
import { ProjectDialog } from '../src/projects/ProjectDialog';
import { ProjectSwatch } from '../src/projects/ProjectSwatch';
import { useProjectSave } from '../src/projects/useProjectSave';
/** The app's notice (the IDE has another status region, its editor's « … opened »). */
const notice = () => document.querySelector<HTMLElement>('.toast-region')!;

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  await closeDaemons();
  localStorage.clear();
});

type ProjectsSet = Extract<ClientMessage, { type: 'projects.set' }>;
const setsOf = (d: MockDaemon) => d.received.filter((m): m is ProjectsSet => m.type === 'projects.set');
const ctrlEnter = (user: UserEvent) => user.keyboard('{Control>}{Enter}{/Control}');
const named = (name: string) => Object.assign(new Error(name), { name });
const tick = () => new Promise(r => setTimeout(r, 50));

/** The app on the mock daemon, Local's home /home/me holding the Git repository paper (main) and the folder notes; then New project from Settings › Projects. */
async function openNew(opts: Parameters<typeof boot>[0] = {}) {
  const env = await boot(opts);
  env.d.options.home = '/home/me';
  env.d.folders.set('/home/me', { entries: ['paper', 'notes'], repos: [{ name: 'paper', branch: 'main' }] });
  await openProjectEditor(env.user);
  const dialog = within(screen.getByRole('dialog', { name: 'New project' }));
  return { ...env, dialog, name: dialog.getByRole('textbox', { name: 'Name' }) };
}

describe('the project editor: a new project from the sidebar', () => {
  it('« New folder » makes the folder on the machine, lists it ready to add, and the project takes it once added (#32)', async () => {
    const { d, user, dialog, name } = await openNew();
    const list = within(await dialog.findByRole('list', { name: 'Contents of /home/me on Local' }));
    await user.type(name, 'Atlas');
    await user.click(dialog.getByRole('button', { name: 'New folder' }));
    await user.type(dialog.getByRole('textbox', { name: 'Name of the new folder in /home/me on Local' }), 'atlas{Enter}');
    await waitFor(() => expect(list.getByRole('button', { name: 'Add atlas (Local)' })).toHaveFocus());
    expect(dialog.getByText('Repositories · 0')).toBeVisible();
    await user.keyboard('{Enter}');
    expect(dialog.getByRole('button', { name: 'Remove atlas (Local)' })).toBeVisible();
    expect(d.received.filter(m => m.type === 'folder.create')).toEqual([expect.objectContaining({ parent: '/home/me', name: 'atlas', requestId: expect.any(String) })]);
    await user.click(dialog.getByRole('button', { name: /^Create the project/ }));
    await waitFor(() => expect(setsOf(d)).toHaveLength(1));
    expect(setsOf(d)[0]!.projects.projects.at(-1)).toMatchObject({ name: 'Atlas', repos: [{ machine: 'local', path: '/home/me/atlas' }] });
  });

  it('« + »: the name has the focus and the folder browser is open; Ctrl ↵ without a name names the problem; Create sends the project and waits', async () => {
    const { d, user, dialog, name } = await openNew();
    expect(name).toHaveFocus();
    expect(name).toHaveAttribute('maxLength', '60');
    expect(name).toHaveAttribute('placeholder', 'E.g. Paper Rendering');
    expect(dialog.getByRole('textbox', { name: /^Description/ })).toHaveAttribute('maxLength', '120');
    const list = within(await dialog.findByRole('list', { name: 'Contents of /home/me on Local' }));
    expect(dialog.getByText('Repositories · 0')).toBeVisible();
    // The browser is open: no « No folder or repository yet », no « Add a folder or repository ».
    expect(document.querySelector('p.pe-empty')).toBeNull();
    expect(dialog.queryByRole('button', { name: 'Add a folder or repository' })).toBeNull();
    // The first colour no project uses (PROJECTS: blue, green, amber).
    expect(dialog.getAllByRole('radio').filter(r => r.getAttribute('name') === 'pe-color').map(r => r.getAttribute('aria-label')))
      .toEqual(['Blue', 'Green', 'Amber', 'Violet', 'Teal', 'Pink', 'Red', 'Slate']);
    expect(dialog.getByRole('radio', { name: 'Violet' })).toBeChecked();

    await ctrlEnter(user);
    expect(dialog.getByRole('alert')).toHaveTextContent('Give the project a name');
    expect(name).toHaveAttribute('aria-invalid', 'true');
    expect(document.querySelector('.pe .composer-missing')).toHaveTextContent('Give the project a name');
    await tick();
    expect(setsOf(d)).toEqual([]);

    d.holdProjects();
    await user.type(name, 'Paper Rendering');
    // Named, still no folder (issue #2): the footer now says what to do, until a folder is kept.
    expect(dialog.getByRole('alert')).toHaveTextContent('Add at least one folder to the project: without one, Ledge cannot file its sessions.');
    await user.click(list.getByRole('button', { name: 'Add paper (Local)' }));
    expect(dialog.queryByRole('alert')).toBeNull();
    const row = dialog.getByRole('button', { name: 'Remove paper (Local)' }).closest('li')!;
    expect(within(row).getByText('⎇ main')).toHaveAttribute('title', 'Default branch detected');
    expect(row.querySelector('code')).toHaveTextContent('/home/me/paper');
    expect(row.querySelector('.pe-machine')).toHaveTextContent('Local');
    expect(dialog.getByText('Repositories · 1')).toBeVisible();
    expect(document.querySelector('.pe .composer-preview')!.textContent).toBe('Paper Rendering1 repository on Local · the table appears with the first session');

    await user.click(dialog.getByRole('button', { name: /^Create the project/ }));
    expect(dialog.getByRole('button', { name: /^Saving…/ })).toBeVisible();
    await waitFor(() => expect(setsOf(d)).toHaveLength(1));
    const sent = setsOf(d)[0]!.projects;
    expect(sent.projects.slice(0, 3)).toEqual(PROJECTS.projects);
    expect(sent.projects[3]).toEqual({ id: 'paper-rendering', name: 'Paper Rendering', color: 'violet', description: '', repos: [{ machine: 'local', path: '/home/me/paper' }] });
    // One send at a time: a second Ctrl ↵ while saving sends nothing.
    await ctrlEnter(user);
    await tick();
    expect(setsOf(d)).toHaveLength(1);
    expect(screen.getByRole('dialog', { name: 'New project' })).toBeVisible();
  });

  it('the broadcast that holds it closes the editor and says so; the sidebar shows the project with its first session', async () => {
    const { side, user, dialog, name } = await openNew();
    await user.type(name, 'Paper Rendering');
    await user.click(await dialog.findByRole('button', { name: 'Add paper (Local)' }));
    await user.click(dialog.getByRole('button', { name: /^Create the project/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(notice()).toHaveTextContent('Project Paper Rendering created. It appears in the sidebar and the atelier with its first session.');
    // No session yet: the sidebar shows it with its first one.
    expect(side.queryByRole('button', { name: /^Paper Rendering/ })).toBeNull();
  });

  it('a daemon that never confirms: 8 s later the editor says so, and the values stay', async () => {
    const { d, side, dialog, name } = await openNew();
    fireEvent.change(name, { target: { value: 'Paper Rendering' } });
    fireEvent.click(await dialog.findByRole('button', { name: 'Add paper (Local)' }));
    d.holdProjects();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    fireEvent.click(dialog.getByRole('button', { name: /^Create the project/ }));
    expect(dialog.getByRole('button', { name: /^Saving…/ })).toBeVisible();
    act(() => { vi.advanceTimersByTime(7999); });
    expect(dialog.queryByRole('alert')).toBeNull();
    act(() => { vi.advanceTimersByTime(1); });
    const alert = dialog.getByRole('alert');
    expect(alert).toHaveTextContent('The daemon did not confirm the save.');
    expect(alert.tagName).toBe('P');
    expect(alert).toHaveClass('composer-missing');
    expect(name).toHaveValue('Paper Rendering');
    expect(dialog.getByRole('radio', { name: 'Violet' })).toBeChecked();
    expect(dialog.getByRole('button', { name: /^Create the project/ })).toBeVisible();
    vi.useRealTimers();
    await waitFor(() => expect(setsOf(d)).toHaveLength(1));
    expect(screen.getByRole('dialog', { name: 'New project' })).toBeVisible();
    expect(side.queryByRole('button', { name: /^Paper Rendering/ })).toBeNull();
  });

  it('a confirming broadcast that comes after the 8 s, the editor still open, closes it and says so', async () => {
    const { d, side, dialog, name } = await openNew();
    fireEvent.change(name, { target: { value: 'Paper Rendering' } });
    fireEvent.click(await dialog.findByRole('button', { name: 'Add paper (Local)' }));
    d.holdProjects();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    fireEvent.click(dialog.getByRole('button', { name: /^Create the project/ }));
    act(() => { vi.advanceTimersByTime(8000); });
    expect(dialog.getByRole('alert')).toHaveTextContent('The daemon did not confirm the save.');
    vi.useRealTimers();
    await waitFor(() => expect(setsOf(d)).toHaveLength(1));
    d.releaseProjects();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(notice()).toHaveTextContent('Project Paper Rendering created. It appears in the sidebar and the atelier with its first session.');
    // No session yet: the sidebar shows it with its first one.
    expect(side.queryByRole('button', { name: /^Paper Rendering/ })).toBeNull();
  });

  it('edited after the 8 s: the late confirmation keeps the editor open with the newer values, now on the project it created; Save sends them', async () => {
    const { d, side, dialog, name } = await openNew();
    fireEvent.change(name, { target: { value: 'Paper Rendering' } });
    fireEvent.click(await dialog.findByRole('button', { name: 'Add paper (Local)' }));
    d.holdProjects();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    fireEvent.click(dialog.getByRole('button', { name: /^Create the project/ }));
    act(() => { vi.advanceTimersByTime(8000); });
    expect(dialog.getByRole('alert')).toHaveTextContent('The daemon did not confirm the save.');
    vi.useRealTimers();
    fireEvent.change(dialog.getByRole('textbox', { name: /^Description/ }), { target: { value: 'Fonts and pages' } });
    await waitFor(() => expect(setsOf(d)).toHaveLength(1));
    d.releaseProjects();
    await waitFor(() => expect(dialog.getByRole('button', { name: /^Save/ })).toBeVisible());
    await tick();
    // Still open, the newer edit kept, the refusal gone, no problem (the project it created is its own): « Save » now.
    expect(screen.getByRole('dialog', { name: 'New project' })).toBeVisible();
    expect(dialog.getByRole('textbox', { name: /^Description/ })).toHaveValue('Fonts and pages');
    expect(dialog.queryByRole('alert')).toBeNull();
    expect(screen.queryByText(/Paper Rendering created/)).toBeNull();
    expect(dialog.queryByRole('button', { name: /^Create the project/ })).toBeNull();
    fireEvent.click(dialog.getByRole('button', { name: /^Save/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(setsOf(d)).toHaveLength(2);
    expect(setsOf(d)[1]!.projects.projects).toHaveLength(4);
    expect(setsOf(d)[1]!.projects.projects[3]).toEqual({ id: 'paper-rendering', name: 'Paper Rendering', color: 'violet', description: 'Fonts and pages', repos: [{ machine: 'local', path: '/home/me/paper' }] });
    expect(notice()).toHaveTextContent('Paper Rendering saved.');
  });

  it('a successful create never shows a problem, not even on the render of the broadcast that holds it (its own name and repository)', async () => {
    const { user, dialog, name } = await openNew();
    const alerts: string[] = [];
    const seen = new MutationObserver(records => {
      for (const r of records) for (const n of r.addedNodes) {
        if (!(n instanceof HTMLElement)) continue;
        for (const a of [n, ...n.querySelectorAll('*')]) if (a.getAttribute('role') === 'alert' || a.classList.contains('composer-missing') || a.classList.contains('set-error')) alerts.push(a.textContent ?? '');
      }
    });
    await user.type(name, 'Paper Rendering');
    await user.click(await dialog.findByRole('button', { name: 'Add paper (Local)' }));
    seen.observe(document.body, { childList: true, subtree: true });
    await user.click(dialog.getByRole('button', { name: /^Create the project/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    seen.disconnect();
    expect(alerts).toEqual([]);
  });

  it('the local daemon offline: the editor says nothing was saved; the fleet refused before sending', async () => {
    // Named and with a folder (issue #2) while the daemon answers, then it goes.
    const { d, user, client, dialog, name } = await openNew();
    const setProjects = vi.spyOn(client.fleet!, 'setProjects');
    await user.type(name, 'Paper Rendering');
    await user.click(await dialog.findByRole('button', { name: 'Add paper (Local)' }));
    await d.close();
    // The IDE has no machine list in its sidebar: the fleet says the local daemon is gone.
    await waitFor(() => expect(client.fleet!.machines().find(m => m.id === 'local')?.ready).toBe(false));
    await user.click(dialog.getByRole('button', { name: /^Create the project/ }));
    expect(dialog.getByRole('alert')).toHaveTextContent('The local daemon is offline: nothing was saved.');
    expect(dialog.getByRole('textbox', { name: 'Name' })).toHaveValue('Paper Rendering');
    // The closed mock records nothing: the proof is that the fleet threw DaemonOffline, which it does before any send.
    expect(setProjects).toHaveBeenCalledOnce();
    expect(setProjects.mock.results[0]).toMatchObject({ type: 'throw', value: expect.objectContaining({ name: 'DaemonOffline' }) });
  });
});

describe('the project editor: editing a project', () => {
  /** Ledge's repositories: its own folder (main by default), a plain folder, one gone, one on Dev SSH (offline). Docs has /w/docs (no Git).
   *  (The protocol refuses a repository in two projects, so a shared one never comes from the daemon: only a draft can hold one.) */
  const EDITED: Projects = {
    projects: [
      { id: 'ledge', name: 'Ledge', color: 'blue', description: 'Agents at work', repos: [{ machine: 'local', path: '/w/ledge' }, { machine: 'local', path: '/w/notes' }, { machine: 'local', path: '/w/gone' }, { machine: 'dev', path: '/srv/ledge' }] },
      { id: 'docs', name: 'Docs', color: 'amber', description: '', repos: [{ machine: 'local', path: '/w/docs' }] }
    ],
    rules: []
  };
  const INFOS = new Map<string, RepoInfo>([
    ['/w/notes', { path: '/w/notes', exists: true, branch: null }],
    ['/w/docs', { path: '/w/docs', exists: true, branch: null }],
    ['/w/gone', { path: '/w/gone', exists: false, branch: null }]
  ]);
  async function editLedge(projects: Projects = EDITED) {
    const env = await boot({ projects, repoInfo: INFOS });
    const sent = vi.spyOn(env.client, 'send');
    await env.user.click(screen.getByRole('button', { name: 'Actions of project Ledge' }));
    await env.user.click(screen.getByRole('menuitem', { name: 'Edit project' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Edit Ledge' }));
    return { ...env, dialog, sent };
  }
  const rowOf = (dialog: ReturnType<typeof within>, name: string, machine: string) => dialog.getByRole('button', { name: `Remove ${name} (${machine})` }).closest('li')!;

  it('« Edit project » from a table: its repositories with their branch, « not found », « offline »; a rename keeps the id', async () => {
    const { d, side, user, dialog, sent } = await editLedge();
    const name = dialog.getByRole('textbox', { name: 'Name' });
    expect(name).toHaveValue('Ledge');
    expect(name).toHaveFocus();
    expect(dialog.getByRole('textbox', { name: /^Description/ })).toHaveValue('Agents at work');
    expect(dialog.getByRole('radio', { name: 'Blue' })).toBeChecked();
    expect(dialog.getByText('Repositories · 4')).toBeVisible();
    // The browser stays closed for a project that has repositories.
    expect(dialog.queryByRole('radiogroup', { name: 'Machine to browse' })).toBeNull();
    expect(dialog.getByRole('button', { name: 'Add a folder or repository' })).toBeVisible();
    // The saved repositories' branches come from repos.inspect on their machine: the client asks Local only (Dev SSH is offline).
    expect(await within(rowOf(dialog, 'ledge', 'Local')).findByText('⎇ main')).toHaveAttribute('title', 'Default branch detected');
    expect(sent.mock.calls.map(c => c[0]).filter(m => m.type === 'repos.inspect')).toEqual([expect.objectContaining({ machineId: 'local', paths: ['/w/ledge', '/w/notes', '/w/gone'] })]);
    expect(within(rowOf(dialog, 'notes', 'Local')).getByText('no Git')).toBeVisible();
    expect(within(rowOf(dialog, 'gone', 'Local')).getByText('not found')).toHaveClass('pe-state', 'warn');
    const remote = rowOf(dialog, 'ledge', 'Dev SSH');
    // Card 7: a machine offline has no state; the note says so and that the folder is kept.
    expect(within(remote).getByText('Dev SSH disconnected · kept')).toBeVisible();
    expect(remote.querySelector('.machine-dot.off')).not.toBeNull();
    expect(remote).not.toHaveTextContent('⎇');
    expect(dialog.queryByText(/^Also in/)).toBeNull();
    expect(document.querySelector('.pe .composer-preview')!.textContent).toBe('Ledge4 repositories on Local, Dev SSH');
    // Mode edit: « Save », no « Create ».
    expect(dialog.queryByRole('button', { name: /^Create the project/ })).toBeNull();

    await user.clear(name);
    await user.type(name, 'Ledge Desktop');
    await user.click(dialog.getByRole('button', { name: /^Save/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(setsOf(d)).toHaveLength(1);
    expect(setsOf(d)[0]!.projects.projects[0]).toEqual({ ...EDITED.projects[0]!, name: 'Ledge Desktop' });
    expect(setsOf(d)[0]!.projects.projects[1]).toEqual(EDITED.projects[1]);
    expect(notice()).toHaveTextContent('Ledge Desktop saved.');
    expect(side.getByRole('button', { name: /^Ledge Desktop/ })).toBeVisible();
    expect(screen.getByRole('region', { name: 'Ledge Desktop table' })).toBeVisible();
  });

  it('« Remove » takes a repository out of the draft; saving sends the list without it', async () => {
    const { d, user, dialog } = await editLedge();
    await user.click(dialog.getByRole('button', { name: 'Remove gone (Local)' }));
    expect(dialog.getByText('Repositories · 3')).toBeVisible();
    await user.click(dialog.getByRole('button', { name: /^Save/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(setsOf(d)[0]!.projects.projects[0]!.repos).toEqual([{ machine: 'local', path: '/w/ledge' }, { machine: 'local', path: '/w/notes' }, { machine: 'dev', path: '/srv/ledge' }]);
  });

  it('#160: the folders grouped by repository; × on a found clone excludes it (struck, « Include again »); the switch hides found clones', async () => {
    const O = 'github.com/kl-ledge/ledge';
    const grouped: Projects = { ...EDITED, projects: [{ ...EDITED.projects[0]!, repos: [{ machine: 'local', path: '/w/ledge', origin: O }, { machine: 'dev', path: '/srv/ledge', origin: O, auto: true }, { machine: 'local', path: '/w/notes' }] }, EDITED.projects[1]!] };
    const { d, user, dialog } = await editLedge(grouped);
    expect(dialog.getByText('Repositories · 2')).toBeVisible();
    expect(dialog.getByText(O)).toBeVisible();
    expect(dialog.getByText('no Git origin')).toBeVisible();
    const sw = dialog.getByRole('switch', { name: 'Include the clones of these repositories on your other machines' });
    expect(sw).toBeChecked();
    // The × of a folder the user added removes it; of a found clone, excludes it.
    expect(dialog.getByRole('button', { name: 'Remove ledge (Local)' })).toHaveAttribute('title', 'Remove ledge (Local)');
    await user.click(dialog.getByRole('button', { name: 'Exclude from this project' }));
    const struck = dialog.getByText('/srv/ledge').closest('li')!;
    expect(struck).toHaveClass('excl');
    expect(within(struck).getByText('excluded')).toBeVisible();
    expect(dialog.getByText('Repositories · 2')).toBeVisible();
    await user.click(within(struck).getByRole('button', { name: 'Include again' }));
    expect(dialog.getByText('/srv/ledge').closest('li')).not.toHaveClass('excl');
    await user.click(dialog.getByRole('button', { name: 'Exclude from this project' }));
    // Off: the found clones and the exclusions are no longer listed, but they are kept.
    await user.click(sw);
    expect(sw).not.toBeChecked();
    expect(dialog.queryByText('/srv/ledge')).toBeNull();
    await user.click(dialog.getByRole('button', { name: /^Save/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(setsOf(d)[0]!.projects.projects[0]).toMatchObject({
      repos: [{ machine: 'local', path: '/w/ledge', origin: O }, { machine: 'local', path: '/w/notes' }],
      autoClones: false, excluded: [{ machine: 'dev', path: '/srv/ledge', origin: O }]
    });
  });

  it('#160: a clone Ledge finds while the window is open is kept when it saves', async () => {
    const O = 'github.com/kl-ledge/ledge';
    const ledge = { ...EDITED.projects[0]!, repos: [{ machine: 'local', path: '/w/ledge', origin: O }] };
    const { d, user, dialog } = await editLedge({ ...EDITED, projects: [ledge, EDITED.projects[1]!] });
    // The daemon records the VM's clone (projects.clones) while the window is open.
    d.projects({ ...EDITED, projects: [{ ...ledge, repos: [...ledge.repos, { machine: 'dev', path: '/srv/ledge', origin: O, auto: true }] }, EDITED.projects[1]!] });
    const name = dialog.getByRole('textbox', { name: 'Name' });
    await user.clear(name);
    await user.type(name, 'Ledge Desktop');
    await user.click(dialog.getByRole('button', { name: /^Save/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(setsOf(d).at(-1)!.projects.projects[0]).toMatchObject({
      name: 'Ledge Desktop', repos: [{ machine: 'local', path: '/w/ledge', origin: O }, { machine: 'dev', path: '/srv/ledge', origin: O, auto: true }]
    });
  });

  it('#160, card 4: the browser says « same repository as » for the project\'s origin, « other origin » for a fork; the added one joins its repository', async () => {
    const O = 'github.com/kl-ledge/ledge';
    const withOrigin: Projects = { ...EDITED, projects: [{ ...EDITED.projects[0]!, repos: [{ machine: 'dev', path: '/srv/ledge', origin: O }, { machine: 'local', path: '/w/ledge' }] }, EDITED.projects[1]!] };
    const { d, user, dialog } = await editLedge(withOrigin);
    d.options.home = '/home/me';
    d.folders.set('/home/me', {
      entries: ['ledge', 'ledge-fork', 'site', 'scratch'],
      repos: [{ name: 'ledge', branch: 'main', remote: O }, { name: 'ledge-fork', branch: 'main', remote: 'github.com/dev/ledge' }, { name: 'site', branch: 'main', remote: 'github.com/me/site' }]
    });
    await user.click(dialog.getByRole('button', { name: 'Add a folder or repository' }));
    const list = within(await dialog.findByRole('list', { name: 'Contents of /home/me on Local' }));
    const row = (name: string) => list.getByRole('button', { name: `Add ${name} (Local)` }).closest('li')!;
    expect(within(row('ledge')).getByText('same repository as Dev SSH')).toHaveClass('picker-origin', 'same');
    expect(row('ledge-fork').querySelector('.picker-origin.other')).toHaveTextContent('other origin · github.com/dev/ledge');
    expect(row('site').querySelector('.picker-origin')).toBeNull();
    expect(row('scratch').querySelector('.picker-origin')).toBeNull();
    await user.click(list.getByRole('button', { name: 'Add ledge (Local)' }));
    // The folder added carries its origin: it joins the repository of the Dev SSH clone (/w/ledge, without origin, stays alone).
    expect(dialog.getByText('Repositories · 2')).toBeVisible();
    expect(dialog.getByText('/home/me/ledge').closest('.pe-repo-group')).toHaveTextContent(O);
  });

  it('removing a repository moves the focus to the next row\'s « Remove », else the previous one\'s, else « Add a folder or repository »', async () => {
    const { user, dialog } = await editLedge();
    await user.click(dialog.getByRole('button', { name: 'Remove notes (Local)' }));
    expect(dialog.getByRole('button', { name: 'Remove gone (Local)' })).toHaveFocus();
    await user.click(dialog.getByRole('button', { name: 'Remove ledge (Dev SSH)' }));
    expect(dialog.getByRole('button', { name: 'Remove gone (Local)' })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(dialog.getByRole('button', { name: 'Remove ledge (Local)' })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(dialog.getByText('Repositories · 0')).toBeVisible();
    expect(dialog.getByRole('button', { name: 'Add a folder or repository' })).toHaveFocus();
  });

  it('a repository another project has: typed, it is refused; taken by it meanwhile, its row says so as an error, Save names the problem, nothing is sent, the values stay', async () => {
    const { d, user, dialog } = await editLedge();
    d.repoInfo.set('/w/extra', { path: '/w/extra', exists: true, branch: null });
    await user.click(dialog.getByRole('button', { name: 'Add a folder or repository' }));
    const typed = dialog.getByRole('textbox', { name: 'Path on Local' });
    // The browser knows /w/docs is Docs's: refused before it is checked.
    await user.type(typed, '/w/docs{Enter}');
    expect(dialog.getByRole('alert')).toHaveTextContent('Already in Docs');
    await user.clear(typed);
    await user.type(typed, '/w/extra{Enter}');
    const extra = (await dialog.findByRole('button', { name: 'Remove extra (Local)' })).closest('li')!;
    // Docs takes /w/extra too (elsewhere) while it is in the draft.
    const [ledge, docs] = EDITED.projects;
    d.projects({ ...EDITED, projects: [ledge!, { ...docs!, repos: [...docs!.repos, { machine: 'local', path: '/w/extra' }] }] });
    await waitFor(() => expect(within(extra).getByText('This folder is already in Docs')).toHaveClass('set-error'));
    expect(within(extra).getByText('no Git')).toBeVisible();
    expect(dialog.getByText('Repositories · 5')).toBeVisible();
    await user.click(dialog.getByRole('button', { name: /^Save/ }));
    const alert = dialog.getByRole('alert');
    expect(alert).toHaveTextContent('This folder is already in Docs');
    expect(alert).toHaveClass('composer-missing');
    expect(dialog.getByRole('button', { name: 'Remove extra (Local)' })).toBeVisible();
    await tick();
    expect(setsOf(d)).toEqual([]);
    // Removing it lifts the problem: Save goes through.
    await user.click(dialog.getByRole('button', { name: 'Remove extra (Local)' }));
    await user.click(dialog.getByRole('button', { name: /^Save/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(setsOf(d)).toHaveLength(1);
  });

  it('a new project from the browser: a folder Docs has is « Already in Docs »; one Docs takes once added shows the problem; Create sends nothing', async () => {
    const withDocs = (...paths: string[]): Projects => ({ ...PROJECTS, projects: PROJECTS.projects.map(p => (p.id === 'docs' ? { ...p, repos: paths.map(path => ({ machine: 'local', path })) } : p)) });
    const { d, user, dialog, name } = await openNew({ projects: withDocs('/home/me/paper') });
    await user.type(name, 'Paper Rendering');
    const owned = await dialog.findByRole('button', { name: 'paper is already in Docs' });
    expect(owned).toBeDisabled();
    expect(owned).toHaveTextContent('Already in Docs');
    await user.click(dialog.getByRole('button', { name: 'Add notes (Local)' }));
    d.projects(withDocs('/home/me/paper', '/home/me/notes'));
    await waitFor(() => expect(within(dialog.getByRole('button', { name: 'Remove notes (Local)' }).closest('li')!).getByText('This folder is already in Docs')).toHaveClass('set-error'));
    await user.click(dialog.getByRole('button', { name: /^Create the project/ }));
    expect(dialog.getByRole('alert')).toHaveTextContent('This folder is already in Docs');
    await tick();
    expect(setsOf(d)).toEqual([]);
  });

  it('a project deleted elsewhere meanwhile: « Save » says so, and nothing is sent', async () => {
    const { d, side, user, dialog } = await editLedge(PROJECTS);
    d.projects({ ...PROJECTS, projects: PROJECTS.projects.filter(p => p.id !== 'ledge') });
    await waitFor(() => expect(side.queryByRole('button', { name: /^Ledge/ })).toBeNull());
    expect(screen.getByRole('dialog', { name: 'Edit Ledge' })).toBeVisible();
    await user.click(dialog.getByRole('button', { name: /^Save/ }));
    expect(dialog.getByRole('alert')).toHaveTextContent('This project was deleted meanwhile');
    await tick();
    expect(setsOf(d)).toEqual([]);
    expect(screen.getByRole('dialog', { name: 'Edit Ledge' })).toBeVisible();
  });

  it('a name another project uses is refused before anything is sent', async () => {
    const { d, user, dialog } = await editLedge(PROJECTS);
    const name = dialog.getByRole('textbox', { name: 'Name' });
    await user.clear(name);
    await user.type(name, 'docs');
    await ctrlEnter(user);
    expect(dialog.getByRole('alert')).toHaveTextContent('This name is already used by another project');
    await tick();
    expect(setsOf(d)).toEqual([]);
  });
});

describe('the project editor: « Move to › New project… »', () => {
  it('the agent\'s folder and « Also file » are prefilled; once saved, the agent sits at the new table and the notice says so', async () => {
    const { d, user } = await boot();
    const zone = within(screen.getByRole('region', { name: 'No project' }));
    await user.click(zone.getByRole('button', { name: 'Move to…' }));
    await user.click(screen.getByRole('menuitem', { name: /New project…/ }));
    const dialog = within(screen.getByRole('dialog', { name: 'New project' }));
    const row = dialog.getByRole('button', { name: 'Remove tmp (Local)' }).closest('li')!;
    expect(row.querySelector('code')).toHaveTextContent('/tmp');
    expect(dialog.getByText('Repositories · 1')).toBeVisible();
    expect(dialog.queryByRole('radiogroup', { name: 'Machine to browse' })).toBeNull();
    expect(dialog.getByText('Also file')).toBeVisible();
    const kit = dialog.getByRole('checkbox', { name: 'Kit' });
    expect(kit).toBeChecked();
    expect(kit.closest('label')!.querySelector('[role=img]')).not.toBeNull();
    await user.type(dialog.getByRole('textbox', { name: 'Name' }), 'Scratch');
    await user.click(dialog.getByRole('button', { name: /^Create the project/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const sent = setsOf(d)[0]!.projects;
    expect(sent.projects.at(-1)).toEqual({ id: 'scratch', name: 'Scratch', color: 'violet', description: '', repos: [{ machine: 'local', path: '/tmp' }] });
    expect(sent.rules).toEqual([{ machine: 'local', path: '/tmp', project: 'scratch' }]);
    expect(notice()).toHaveTextContent('Project Scratch created. Kit joins its table.');
    expect(within(screen.getByRole('region', { name: 'Scratch table' })).getByRole('button', { name: /^Kit,/ })).toBeVisible();
  });

  it('an agent unchecked from « Also file » is not filed', async () => {
    const { d, user } = await boot();
    await user.click(within(screen.getByRole('region', { name: 'No project' })).getByRole('button', { name: 'Move to…' }));
    await user.click(screen.getByRole('menuitem', { name: /New project…/ }));
    const dialog = within(screen.getByRole('dialog', { name: 'New project' }));
    await user.click(dialog.getByRole('checkbox', { name: 'Kit' }));
    await user.type(dialog.getByRole('textbox', { name: 'Name' }), 'Scratch');
    await user.click(dialog.getByRole('button', { name: /^Create the project/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(setsOf(d)[0]!.projects.rules).toEqual([]);
  });
});

describe('ProjectSwatch', () => {
  it('a project\'s swatch has its colour; « No project » has the dashed one (filter-none)', async () => {
    render(<ProjectSwatch project={{ color: 'green' }} />);
    const swatch = document.querySelector('i.side-swatch') as HTMLElement;
    expect(swatch.style.background).toBe('rgb(16, 185, 129)');
    render(<ProjectSwatch project={null} />);
    expect(document.querySelector('i.filter-none')).not.toBeNull();
  });

  // The top bar's « No project » filter went with the old interface (lot 12b): the sidebar's swatch stays.
  it('in the app: the sidebar\'s project swatch', async () => {
    const { side } = await boot();
    const swatch = side.getByRole('button', { name: /^Ledge/ }).closest('[role="treeitem"]')!.querySelector('.side-swatch') as HTMLElement;
    expect(swatch.style.background).toBe('rgb(59, 130, 246)');
  });
});

describe('the project dialog', () => {
  it('an unknown project to edit closes the dialog at once', () => {
    const onClose = vi.fn();
    render(<LangProvider lang="en"><ProjectDialog edit="nope" projects={PROJECTS} sessions={[]} machines={[]} client={{} as DaemonClient} fleet={{ setProjects: vi.fn() }}
      projectIdOf={() => null} onClose={onClose} onSaved={vi.fn()} onDeleted={vi.fn()} /></LangProvider>);
    expect(onClose).toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('opened with addFolder on an existing project, the folder browser is open; without it, closed', async () => {
    const client = { send: vi.fn(), request: vi.fn(() => new Promise(() => {})), on: vi.fn(() => () => {}) } as unknown as DaemonClient;
    const dialog = (addFolder: boolean) => <LangProvider lang="en"><ProjectDialog edit="ledge" addFolder={addFolder} projects={PROJECTS} sessions={[]} machines={[]} client={client} fleet={{ setProjects: vi.fn() }}
      projectIdOf={() => null} onClose={vi.fn()} onSaved={vi.fn()} onDeleted={vi.fn()} /></LangProvider>;
    const { unmount } = render(dialog(true));
    const editor = within(screen.getByRole('dialog', { name: 'Edit Ledge' }));
    expect(await editor.findByRole('radiogroup', { name: 'Machine to browse' })).toBeInTheDocument();
    unmount();
    render(dialog(false));
    const plain = within(screen.getByRole('dialog', { name: 'Edit Ledge' }));
    await plain.findByRole('textbox', { name: /name/i });
    expect(plain.queryByRole('radiogroup', { name: 'Machine to browse' })).toBeNull();
  });
});

describe('the window of another machine\'s project (#160 follow-up, card 2)', () => {
  // The VM's Paper as the fleet gives it: its folder on `vm`, and a clone of it found on the VM by its origin.
  const VM: Projects = { projects: [{ id: 'paper', name: 'Paper', color: 'green', description: '', repos: [
    { machine: 'vm', path: '/home/c/paper', origin: 'github.com/c/paper' }, { machine: 'vm', path: '/home/c/paper-old', origin: 'github.com/c/paper', auto: true }
  ] }], rules: [] };
  const client = { send: vi.fn(), request: vi.fn(() => new Promise(() => {})), on: vi.fn(() => () => {}), onMessage: vi.fn(() => () => {}) } as unknown as DaemonClient;
  const machines = [{ id: 'vm', label: 'VM', status: 'connected', ready: true, recents: [], sessions: [], launcher: null }] as never;

  it('says where it lives, without « Ask Ledge », the #160 switch or the clones found by their origin; the browser is on the VM alone', async () => {
    const user = (await import('@testing-library/user-event')).default.setup();
    render(<LangProvider lang="en"><ProjectDialog edit="paper" projects={VM} sessions={[]} machines={machines} client={client} fleet={{ setProjects: vi.fn() }} livesOn="VM"
      projectIdOf={() => null} onClose={vi.fn()} onSaved={vi.fn()} onDeleted={vi.fn()} /></LangProvider>);
    const dialog = screen.getByRole('dialog', { name: /^Edit Paper/ });
    const editor = within(dialog);
    await editor.findByRole('textbox', { name: /name/i });
    expect(dialog.querySelector('.modal-title .st-mtag')).toHaveTextContent('VM');
    expect(editor.getByRole('note')).toHaveTextContent('This project lives in VM’s Ledge.Your changes are saved there; VM and this PC see the same project.');
    expect(editor.queryByRole('button', { name: 'Ask Ledge' })).toBeNull();
    expect(editor.queryByRole('switch')).toBeNull();
    expect(editor.queryByText('/home/c/paper-old')).toBeNull();
    expect(editor.getByText('/home/c/paper')).toBeInTheDocument();
    await user.click(editor.getByRole('button', { name: 'Add a folder or repository' }));
    const radios = within(await editor.findByRole('radiogroup', { name: 'Machine to browse' })).getAllByRole('radio');
    expect(radios).toHaveLength(1);
    expect(radios[0]).toHaveAccessibleName(/^VM/);
  });

  // #185 over SSH (docs/mockups/ledge-remote-projects-ssh-texts.md §2): a save that does not reach the VM says so, naming the
  // machine at fault, and the form does not look saved.
  async function edited(setProjects: () => void, extra: { livesOnOutdatedHere?: boolean; onMessage?: DaemonClient['onMessage'] } = {}) {
    render(<LangProvider lang="en"><ProjectDialog edit="paper" projects={VM} sessions={[]} machines={machines} client={client} fleet={{ setProjects }} livesOn="VM" {...extra}
      projectIdOf={() => null} onClose={vi.fn()} onSaved={vi.fn()} onDeleted={vi.fn()} /></LangProvider>);
    const dialog = within(screen.getByRole('dialog', { name: /^Edit Paper/ }));
    fireEvent.change(await dialog.findByRole('textbox', { name: /name/i }), { target: { value: 'Paper 2' } });
    return dialog;
  }

  it.each([
    ['DaemonOffline', false, 'VM is offline: nothing changed.'],
    ['DaemonOutdated', false, 'VM’s Ledge is too old for its projects: update it.'],
    ['DaemonOutdated', true, 'This PC’s Ledge is too old for VM’s projects: update it.']
  ])('a save refused at once (%s, this PC too old: %s) names the machine at fault', async (error, here, said) => {
    const onSaved = vi.fn();
    const dialog = await edited(() => { throw named(error); }, { livesOnOutdatedHere: here });
    fireEvent.click(dialog.getByRole('button', { name: /^Save/ }));
    expect(dialog.getByRole('alert')).toHaveTextContent(said);
    expect(dialog.getByRole('textbox', { name: /name/i })).toHaveValue('Paper 2');
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('a save the VM\'s daemon refuses, and one it never confirms: said, the values kept', async () => {
    let listener: ((m: { type: string; request?: string; code?: string }) => void) | null = null;
    const onMessage = ((fn: typeof listener) => { listener = fn; return () => { listener = null; }; }) as unknown as DaemonClient['onMessage'];
    const setProjects = vi.fn();
    const dialog = await edited(setProjects, { onMessage });
    fireEvent.click(dialog.getByRole('button', { name: /^Save/ }));
    expect(setProjects).toHaveBeenCalledTimes(1);
    act(() => { listener!({ type: 'error', request: 'projects.set', code: 'invalid' }); });
    expect(dialog.getByRole('alert')).toHaveTextContent('The daemon refused this project.');
    // Sent again, and lost on the way: 8 s later the editor says it was not confirmed.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    fireEvent.click(dialog.getByRole('button', { name: /^Save/ }));
    expect(setProjects).toHaveBeenCalledTimes(2);
    expect(dialog.queryByRole('alert')).toBeNull();
    act(() => { vi.advanceTimersByTime(8000); });
    expect(dialog.getByRole('alert')).toHaveTextContent('The daemon did not confirm the save.');
    expect(dialog.getByRole('textbox', { name: /name/i })).toHaveValue('Paper 2');
    vi.useRealTimers();
  });

  it('the VM away (sheet §3): the offline line, a save sends nothing and keeps it; back, the line goes and the save is sent', async () => {
    const setProjects = vi.fn();
    const dialogOf = (away: boolean) => <LangProvider lang="en"><ProjectDialog edit="paper" projects={VM} sessions={[]} machines={machines} client={client}
      fleet={{ setProjects }} livesOn="VM" livesOnOffline={away} projectIdOf={() => null} onClose={vi.fn()} onSaved={vi.fn()} onDeleted={vi.fn()} /></LangProvider>;
    const { rerender } = render(dialogOf(false));
    const dialog = within(screen.getByRole('dialog', { name: /^Edit Paper/ }));
    fireEvent.change(await dialog.findByRole('textbox', { name: /name/i }), { target: { value: 'Paper 2' } });
    rerender(dialogOf(true));
    expect(dialog.getByRole('alert')).toHaveTextContent('VM is offline: nothing changed.');
    fireEvent.click(dialog.getByRole('button', { name: /^Save/ }));
    expect(setProjects).not.toHaveBeenCalled();
    expect(dialog.getByRole('alert')).toHaveTextContent('VM is offline: nothing changed.');
    expect(dialog.getByRole('textbox', { name: /name/i })).toHaveValue('Paper 2');
    rerender(dialogOf(false));
    expect(dialog.queryByRole('alert')).toBeNull();
    fireEvent.click(dialog.getByRole('button', { name: /^Save/ }));
    expect(setProjects).toHaveBeenCalledTimes(1);
  });

  it('a save sent before the VM went away keeps its own outcome: « did not confirm » 8 s later, not the offline line', async () => {
    const setProjects = vi.fn();
    const dialogOf = (away: boolean) => <LangProvider lang="en"><ProjectDialog edit="paper" projects={VM} sessions={[]} machines={machines} client={client}
      fleet={{ setProjects }} livesOn="VM" livesOnOffline={away} projectIdOf={() => null} onClose={vi.fn()} onSaved={vi.fn()} onDeleted={vi.fn()} /></LangProvider>;
    const { rerender } = render(dialogOf(false));
    const dialog = within(screen.getByRole('dialog', { name: /^Edit Paper/ }));
    fireEvent.change(await dialog.findByRole('textbox', { name: /name/i }), { target: { value: 'Paper 2' } });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    fireEvent.click(dialog.getByRole('button', { name: /^Save/ }));
    rerender(dialogOf(true));
    expect(dialog.queryByRole('alert')).toBeNull();
    act(() => { vi.advanceTimersByTime(8000); });
    expect(dialog.getByRole('alert')).toHaveTextContent('The daemon did not confirm the save.');
    vi.useRealTimers();
  });

  it('two editors at once: a save built on an older set is built again on the newer one, the other edit kept; stale twice is refused', async () => {
    let listener: ((m: { type: string; request?: string; code?: string }) => void) | null = null;
    const onMessage = ((fn: typeof listener) => { listener = fn; return () => { listener = null; }; }) as unknown as DaemonClient['onMessage'];
    const setProjects = vi.fn();
    const onSaved = vi.fn();
    const dialogOf = (projects: Projects) => <LangProvider lang="en"><ProjectDialog edit="paper" projects={projects} sessions={[]} machines={machines} client={client}
      fleet={{ setProjects }} livesOn="VM" onMessage={onMessage} projectIdOf={() => null} onClose={vi.fn()} onSaved={onSaved} onDeleted={vi.fn()} /></LangProvider>;
    const { rerender } = render(dialogOf(VM));
    const dialog = within(screen.getByRole('dialog', { name: /^Edit Paper/ }));
    fireEvent.change(await dialog.findByRole('textbox', { name: /name/i }), { target: { value: 'Paper 2' } });
    fireEvent.click(dialog.getByRole('button', { name: /^Save/ }));
    expect(setProjects).toHaveBeenLastCalledWith(expect.anything(), { from: VM });
    // Meanwhile the VM took another editor's project: its newer set comes first, then the refusal of this one.
    const newer: Projects = { ...VM, projects: [...VM.projects, { id: 'notes', name: 'Notes', color: 'blue', description: '', repos: [{ machine: 'vm', path: '/home/c/notes' }] }] };
    rerender(dialogOf(newer));
    act(() => { listener!({ type: 'error', request: 'projects.set', code: 'stale' }); });
    expect(setProjects).toHaveBeenCalledTimes(2);
    const [again, opts] = setProjects.mock.calls[1]! as [Projects, { from: Projects }];
    expect(opts.from).toBe(newer);
    expect(again.projects.map(x => [x.id, x.name])).toEqual([['paper', 'Paper 2'], ['notes', 'Notes']]);
    expect(dialog.queryByRole('alert')).toBeNull();
    // The VM holds it: saved.
    rerender(dialogOf(again));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));

    // Stale once more after the rebuild: refused, no loop.
    setProjects.mockClear();
    const { rerender: rerender2 } = render(dialogOf(VM));
    const second = within(screen.getAllByRole('dialog', { name: /^Edit Paper/ }).at(-1)!);
    fireEvent.change(await second.findByRole('textbox', { name: /name/i }), { target: { value: 'Paper 3' } });
    fireEvent.click(second.getByRole('button', { name: /^Save/ }));
    rerender2(dialogOf(newer));
    act(() => { listener!({ type: 'error', request: 'projects.set', code: 'stale' }); });
    expect(setProjects).toHaveBeenCalledTimes(2);
    act(() => { listener!({ type: 'error', request: 'projects.set', code: 'stale' }); });
    expect(setProjects).toHaveBeenCalledTimes(2);
    expect(second.getByRole('alert')).toHaveTextContent('The daemon refused this project.');
  });
});

describe('the notice of a new project with its agents', () => {
  it('agrees with one agent or several (fr and en)', () => {
    expect(MESSAGES.fr.projects.createdWith('Scratch', ['Kit'])).toBe('Projet Scratch créé. Kit rejoint sa table.');
    expect(MESSAGES.fr.projects.createdWith('Scratch', ['Kit', 'Otto', 'Nova'])).toBe('Projet Scratch créé. Kit, Otto et Nova rejoignent sa table.');
    expect(MESSAGES.en.projects.createdWith('Scratch', ['Kit'])).toBe('Project Scratch created. Kit joins its table.');
    expect(MESSAGES.en.projects.createdWith('Scratch', ['Kit', 'Otto'])).toBe('Project Scratch created. Kit and Otto join its table.');
  });
});

describe('useProjectSave', () => {
  const state: Projects = { projects: [], rules: [] };
  const next: Projects = { projects: [{ id: 'a', name: 'A', color: 'blue', description: '', repos: [] }], rules: [] };
  const holds = (p: Projects) => p.projects.some(x => x.id === 'a');

  it('names each refusal; one send at a time; a broadcast after reset is ignored', () => {
    const fleet = { setProjects: vi.fn() };
    const onDone = vi.fn();
    const { result, rerender } = renderHook((p: Projects) => useProjectSave(fleet, p), { initialProps: state });
    for (const [error, reason] of [['DaemonOffline', 'offline'], ['DaemonOutdated', 'outdated'], ['ZodError', 'invalid']] as const) {
      fleet.setProjects.mockImplementationOnce(() => { throw named(error); });
      act(() => result.current.send(next, holds, onDone));
      expect(result.current.state).toEqual({ status: 'refused', reason });
    }
    fleet.setProjects.mockClear();
    act(() => result.current.send(next, holds, onDone));
    act(() => result.current.send(next, holds, onDone));
    expect(fleet.setProjects).toHaveBeenCalledOnce();
    expect(result.current.state).toEqual({ status: 'saving' });
    rerender({ ...state });                                   // a broadcast without it: still waiting
    expect(onDone).not.toHaveBeenCalled();
    act(() => result.current.reset());
    expect(result.current.state).toEqual({ status: 'idle' });
    rerender(next);
    expect(onDone).not.toHaveBeenCalled();
    act(() => result.current.send(next, holds, onDone));
    rerender({ ...next });
    expect(onDone).toHaveBeenCalledOnce();
    expect(result.current.state).toEqual({ status: 'idle' });
  });

  it('a state that already holds the change confirms at once (still sent)', () => {
    const fleet = { setProjects: vi.fn() };
    const onDone = vi.fn();
    const { result } = renderHook(() => useProjectSave(fleet, next));
    act(() => result.current.send(next, holds, onDone));
    expect(fleet.setProjects).toHaveBeenCalledOnce();
    expect(onDone).toHaveBeenCalledOnce();
    expect(result.current.state).toEqual({ status: 'idle' });
  });

  it('after the timeout it keeps listening: a late confirming broadcast still ends the save; a new send is allowed; reset stops it', () => {
    vi.useFakeTimers();
    const fleet = { setProjects: vi.fn() };
    const onDone = vi.fn();
    const { result, rerender } = renderHook((p: Projects) => useProjectSave(fleet, p), { initialProps: state });
    act(() => result.current.send(next, holds, onDone));
    act(() => { vi.advanceTimersByTime(8000); });
    expect(result.current.state).toEqual({ status: 'refused', reason: 'timeout' });
    rerender(next);
    expect(onDone).toHaveBeenCalledOnce();
    expect(result.current.state).toEqual({ status: 'idle' });
    // Timed out, then sent again: the retry is sent.
    rerender(state);
    act(() => result.current.send(next, holds, onDone));
    act(() => { vi.advanceTimersByTime(8000); });
    act(() => result.current.send(next, holds, onDone));
    expect(fleet.setProjects).toHaveBeenCalledTimes(3);
    act(() => { vi.advanceTimersByTime(8000); });
    act(() => result.current.reset());
    rerender({ ...next });
    expect(onDone).toHaveBeenCalledOnce();
  });

  it('a retry refused at once drops the timed out wait: its late broadcast no longer ends anything', () => {
    vi.useFakeTimers();
    const fleet = { setProjects: vi.fn() };
    const onDone = vi.fn();
    const { result, rerender } = renderHook((p: Projects) => useProjectSave(fleet, p), { initialProps: state });
    act(() => result.current.send(next, holds, onDone));
    act(() => { vi.advanceTimersByTime(8000); });
    fleet.setProjects.mockImplementationOnce(() => { throw named('DaemonOffline'); });
    act(() => result.current.send(next, holds, onDone));
    expect(result.current.state).toEqual({ status: 'refused', reason: 'offline' });
    rerender(next);
    expect(onDone).not.toHaveBeenCalled();
    expect(result.current.state).toEqual({ status: 'refused', reason: 'offline' });
  });

  it('confirming: true on the render of the broadcast that holds what was sent, before the wait ends', () => {
    const fleet = { setProjects: vi.fn() };
    const seen: boolean[] = [];
    const { result, rerender } = renderHook((p: Projects) => { const r = useProjectSave(fleet, p); seen.push(r.confirming); return r; }, { initialProps: state });
    act(() => result.current.send(next, holds, vi.fn()));
    expect(result.current.confirming).toBe(false);
    seen.length = 0;
    rerender(next);
    expect(seen[0]).toBe(true);
    expect(result.current.confirming).toBe(false);
  });

  it('unmounted while waiting: no timer outlives it', () => {
    vi.useFakeTimers();
    const { result, unmount } = renderHook(() => useProjectSave({ setProjects: vi.fn() }, state));
    act(() => result.current.send(next, holds, vi.fn()));
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});

// Issue #2 (docs/mockups/ledge-project-folders.html): a project has at least one folder, and where to add them shows.
describe('the project editor: folders required (issue #2)', () => {
  it('saving without a folder: blocked, the footer says what to do, the section turns red, the browser\'s first « Add » takes the focus', async () => {
    const { d, user, dialog, name } = await openNew();
    expect(dialog.getByText('Project folders')).toBeVisible();
    expect(dialog.getByText('required')).toBeVisible();
    expect(dialog.getByText('Repositories · 0')).toBeVisible();
    expect(dialog.getByText('No folder kept yet. Pick one below.')).toBeVisible();
    expect(document.querySelector('.pe .composer-preview small')).toHaveTextContent('no folder');
    await user.type(name, 'Paper');
    await ctrlEnter(user);
    expect(dialog.getByRole('alert')).toHaveTextContent('Add at least one folder to the project: without one, Ledge cannot file its sessions.');
    expect(document.querySelector('.pe-repos')).toHaveClass('err');
    expect(dialog.getByText('No folder kept. Add at least one below.')).toBeVisible();
    await waitFor(() => expect(dialog.getByRole('button', { name: 'Add paper (Local)' })).toHaveFocus());
    await tick();
    expect(setsOf(d)).toEqual([]);
    // Closed, the browser opens again on the next try.
    await user.click(dialog.getByRole('button', { name: 'Close the browser' }));
    expect(dialog.queryByRole('button', { name: 'Add paper (Local)' })).toBeNull();
    await waitFor(() => expect(dialog.getByRole('button', { name: 'Add a folder or repository' })).toHaveFocus());
    await ctrlEnter(user);
    await waitFor(() => expect(dialog.getByRole('button', { name: 'Add paper (Local)' })).toHaveFocus());
    await user.click(dialog.getByRole('button', { name: 'Add paper (Local)' }));
    expect(dialog.queryByRole('alert')).toBeNull();
    expect(document.querySelector('.pe-repos')).not.toHaveClass('err');
    expect(dialog.getByRole('button', { name: 'Remove paper (Local)' }).closest('li')).toHaveClass('fresh');
  });

  it('a project saved without a folder before the rule: the banner, and saving it is blocked until one is kept', async () => {
    const projects: Projects = { projects: [...PROJECTS.projects.slice(0, 2), { ...PROJECTS.projects[2]!, repos: [] }], rules: [] };
    const setProjects = vi.fn();
    const client = { send: vi.fn(), request: vi.fn(() => new Promise(() => {})), on: vi.fn(() => () => {}) } as unknown as DaemonClient;
    render(<LangProvider lang="en"><ProjectDialog edit="docs" projects={projects} sessions={[]} machines={[]} client={client} fleet={{ setProjects }}
      projectIdOf={() => null} onClose={vi.fn()} onSaved={vi.fn()} onDeleted={vi.fn()} /></LangProvider>);
    const dialog = within(screen.getByRole('dialog', { name: 'Edit Docs' }));
    expect(dialog.getByRole('status')).toHaveTextContent('This project has no folder.Add one to be able to save your changes. Deleting the project is still possible.');
    fireEvent.click(dialog.getByRole('button', { name: /^Save/ }));
    expect(dialog.getByRole('alert')).toHaveTextContent('Add at least one folder to the project');
    expect(setProjects).not.toHaveBeenCalled();
    // Deleting stays possible.
    expect(dialog.getByRole('button', { name: 'Delete the project' })).toBeEnabled();
  });

  it('the daemon\'s refusal of a project without a folder ends the save at once, with its sentence', async () => {
    const { d, user, dialog, name } = await openNew();
    await user.type(name, 'Paper');
    await user.click(await dialog.findByRole('button', { name: 'Add paper (Local)' }));
    d.holdProjects();
    await user.click(dialog.getByRole('button', { name: /^Create the project/ }));
    await waitFor(() => expect(setsOf(d)).toHaveLength(1));
    d.reply({ type: 'error', request: 'projects.set', code: 'last_folder', id: 'paper', message: 'last folder' } as never);
    await waitFor(() => expect(dialog.getByRole('alert')).toHaveTextContent('A project keeps at least one folder. Add another before removing this one, or delete the project.'));
    expect(dialog.getByRole('button', { name: /^Create the project/ })).toBeVisible();
  });
});
