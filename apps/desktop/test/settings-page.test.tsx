import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { boot, closeDaemons, TWO_PROJECTS } from './helpers';
import { DEFAULT_ISLAND_PREFS } from '@ledge/protocol';
import { SHORTCUTS_STATUS_KEY } from '@ledge/ui/globalShortcuts';
import { desktopKeyRows, takenByLedge } from '../src/settings/globalShortcuts';
import { fr } from '../src/i18n/fr';
import { en } from '../src/i18n/en';

beforeEach(() => localStorage.clear());
afterEach(async () => { cleanup(); await closeDaemons(); });

const nav = () => within(screen.getByRole('navigation', { name: 'Settings sections' }));
const tab = (name: string) => nav().getByRole('button', { name: new RegExp(`^${name}`) });
const title = () => screen.getByRole('heading', { level: 1 });

describe('the Settings page', () => {
  it('Ctrl , opens General: its title, its hint, its tab marked as the current page', async () => {
    const { user } = await boot({ projects: TWO_PROJECTS });
    await user.keyboard('{Control>},{/Control}');
    expect(await screen.findByRole('heading', { level: 1, name: 'General' })).toBeVisible();
    expect(screen.getByRole('region', { name: 'General' })).toHaveTextContent('Language, start-up, default agent, max context and updates.');
    expect(tab('General')).toHaveAttribute('aria-current', 'page');
    expect(nav().getAllByRole('button', { current: 'page' })).toHaveLength(1);
    expect(nav().getAllByRole('button').map(b => b.textContent)).toEqual([
      'General', 'Workspace', 'Appearance', 'Island', 'Notifications', 'Sounds', 'Dictationnew', 'Machines', 'OpenRig', 'Mobile access', 'Projects', 'Notes', 'Keyboard shortcuts', 'About'
    ]);
  });

  it('a tab changes the section: its title, aria-current, and the scroll back at the top', async () => {
    const { user } = await boot({ projects: TWO_PROJECTS });
    await user.keyboard('{Control>},{/Control}');
    await screen.findByRole('heading', { level: 1, name: 'General' });
    const scroller = document.querySelector('.settings-scroll')!;
    scroller.scrollTop = 240;
    await user.click(tab('Machines'));
    expect(title()).toHaveTextContent('Machines');
    expect(tab('Machines')).toHaveAttribute('aria-current', 'page');
    expect(tab('General')).not.toHaveAttribute('aria-current');
    expect(document.querySelector('.settings-scroll')!.scrollTop).toBe(0);
  });

  it('OpenRig draws its preferences under its title, with no hint sentence', async () => {
    const { user } = await boot({ projects: TWO_PROJECTS });
    await user.keyboard('{Control>},{/Control}');
    await screen.findByRole('heading', { level: 1, name: 'General' });
    await user.click(tab('OpenRig'));
    expect(title()).toHaveTextContent('OpenRig');
    const page = screen.getByRole('region', { name: 'OpenRig' });
    expect(within(page).getByRole('checkbox', { name: 'Ask for confirmation even if no seat is working' })).toBeChecked();
    expect(page.querySelector('.settings-head p')).toBeNull();
    expect(page.querySelector('.settings-head')).toContainElement(within(page).getByRole('combobox', { name: 'Machine' }));
    expect(within(page).getAllByRole('combobox', { name: 'Machine' })).toHaveLength(1);
  });

  it('no OpenRig entry when every machine is native Windows; an open OpenRig page then shows General', async () => {
    const { d, user } = await boot({ projects: TWO_PROJECTS, machines: [{ id: 'local', label: 'Local' }] });
    await user.keyboard('{Control>},{/Control}');
    await screen.findByRole('heading', { level: 1, name: 'General' });
    await user.click(tab('OpenRig'));
    expect(title()).toHaveTextContent('OpenRig');
    d.extras.daemon = { version: '0.82.0', install: 'unknown', systemd: false, platform: 'win32' };
    await d.dropClients();   // the daemon restarts: the client reconnects to a snapshot that says win32
    await waitFor(() => expect(title()).toHaveTextContent('General'), { timeout: 10_000 });
    expect(nav().queryByRole('button', { name: /^OpenRig/ })).toBeNull();
    expect(tab('General')).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('region', { name: 'General' })).toHaveTextContent('Language, start-up, default agent');
    expect(screen.queryByRole('combobox', { name: 'Machine' })).toBeNull();
  });

  it('Ctrl , in Settings keeps the current section', async () => {
    const { user } = await boot({ projects: TWO_PROJECTS });
    await user.keyboard('{Control>},{/Control}');
    await screen.findByRole('heading', { level: 1, name: 'General' });
    await user.click(tab('Machines'));
    expect(title()).toHaveTextContent('Machines');
    await user.keyboard('{Control>},{/Control}');
    expect(title()).toHaveTextContent('Machines');
    expect(tab('Machines')).toHaveAttribute('aria-current', 'page');
  });

  it('a dot on Machines while a machine is offline, none while every machine is online', async () => {
    const { d, user } = await boot({ projects: TWO_PROJECTS, machines: [{ id: 'local', label: 'Local' }] });
    await user.keyboard('{Control>},{/Control}');
    await screen.findByRole('heading', { level: 1, name: 'General' });
    expect(tab('Machines').querySelector('.side-alert')).toBeNull();
    expect(nav().queryByRole('img', { name: 'A machine is offline' })).toBeNull();
    d.machines([{ id: 'local', label: 'Local' }, { id: 'nas', label: 'NAS', ssh: 'nas' }]);   // NAS never connects on the mock
    await waitFor(() => expect(within(tab('Machines')).getByRole('img', { name: 'A machine is offline' })).toHaveClass('side-alert'));
    expect(tab('About').querySelector('.side-alert')).toBeNull();
  });

  it('the Machines dot follows the page: none for a machine « Connecting… », one for an offline one', async () => {
    const { d, user } = await boot({ projects: TWO_PROJECTS, machines: [{ id: 'local', label: 'Local' }] });
    await user.keyboard('{Control>},{/Control}');
    await user.click(tab('Machines'));
    d.machines([{ id: 'local', label: 'Local' }, { id: 'nas', label: 'NAS', ssh: 'nas' }]);
    const nas = () => within(screen.getByRole('article', { name: 'NAS' }));
    await waitFor(() => expect(nas().getByText('Offline')).toBeVisible());
    expect(within(tab('Machines')).getByRole('img', { name: 'A machine is offline' })).toBeVisible();
    fireEvent.click(nas().getByRole('button', { name: 'Reconnect' }));
    expect(nas().getByText('Connecting…')).toBeVisible();
    expect(tab('Machines').querySelector('.side-alert')).toBeNull();
    await waitFor(() => expect(nas().getByText('Offline')).toBeVisible());
    expect(within(tab('Machines')).getByRole('img', { name: 'A machine is offline' })).toBeVisible();
  });

  it('Keyboard shortcuts: « Anywhere in Windows » first, the island’s own as the daemon holds it with « Edit » to Settings › Island, then the app’s table under « In Ledge Desktop », Ctrl , first', async () => {
    const { d, user } = await boot({ projects: TWO_PROJECTS });
    d.push({ type: 'island', prefs: { ...DEFAULT_ISLAND_PREFS, shortcut: 'Ctrl Shift K' } });
    await user.keyboard('{Control>},{/Control}');
    await user.click(tab('Keyboard shortcuts'));
    expect(screen.getAllByRole('heading', { level: 2 }).map(h => h.textContent)).toEqual(['Anywhere in Windows', 'In the island', 'In Ledge Desktop', 'Tabs and groups']);
    const rowsOf = (name: string) => [...screen.getByRole('region', { name }).querySelectorAll('.set-row')].map(r => [r.querySelector('.set-label')!.textContent, r.querySelector('kbd')!.textContent]);
    await waitFor(() => expect(rowsOf('Anywhere in Windows')[0]).toEqual(['Reopen the oldest request', 'Ctrl Shift K']));
    expect(rowsOf('Anywhere in Windows').slice(1)).toEqual([['New session', 'Ctrl Alt N'], ['Theme, light or dark', 'Ctrl Alt T']]);
    expect(screen.getByRole('region', { name: 'Anywhere in Windows' })).toHaveTextContent('Ledge reserves these combinations across Windows, even when Ledge Desktop is closed to the notification area: other apps no longer receive them.');
    // The island's own keys, on an open card; its note names the reopen shortcut as it is set.
    expect(rowsOf('In the island')).toEqual([
      ['Allow / deny the request, when quick answers are on', 'Y / N'], ['Pick a suggested answer', '1…9'], ['Open in Ledge Desktop', 'O'],
      ['Turn on Do not disturb', 'D'], ['Fold the island; the request keeps waiting', 'Esc']
    ]);
    expect(screen.getByRole('region', { name: 'In the island' })).toHaveTextContent('When an island card is open and has the focus: after Ctrl Shift K, or a click on the island.');
    expect(screen.getByRole('region', { name: 'In the island' })).toHaveTextContent('The island folds. Turn it off from the title bar’s bell or the notification area icon.');
    expect(screen.queryByRole('img', { name: 'A shortcut is not active' })).toBeNull();
    const rows = rowsOf('In Ledge Desktop');
    expect(rows[0]).toEqual(['Open the settings', 'Ctrl ,']);
    expect(rows[1]).toEqual(['Search and open a session', 'Ctrl / ⌘ K']);
    expect(rows).toHaveLength(25);   // « O » left with the old session panel (design-ux, 2026-11-10); #16 added Alt ↑ / ↓ and Alt Home; #40 took « / » away
    expect(rows).not.toContainEqual(['Focus Ask Ledge', '/']);
    expect(rows).toContainEqual(['Copy from a terminal', 'Shift + drag, then Ctrl C']);
    expect(within(screen.getByRole('region', { name: 'In Ledge Desktop' })).getByText('Show these shortcuts')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Edit the island’s shortcut' }));
    expect(title()).toHaveTextContent('Island');
    expect(tab('Island')).toHaveAttribute('aria-current', 'page');
  });

  it('a shortcut Windows did not give the island at startup: « Not active » and its sentence on its row, a dot on the tab, no toast (state 2)', async () => {
    localStorage.setItem(SHORTCUTS_STATUS_KEY, JSON.stringify({ reopen: { keys: 'Ctrl Alt L', active: false }, newSession: { keys: 'Ctrl Alt N', active: true }, theme: { keys: 'Ctrl Alt T', active: false } }));
    const { user } = await boot({ projects: TWO_PROJECTS });
    await user.keyboard('{Control>},{/Control}');
    await user.click(tab('Keyboard shortcuts'));
    const row = (label: string) => [...screen.getByRole('region', { name: 'Anywhere in Windows' }).querySelectorAll('.set-row')].find(r => r.querySelector('.set-label')!.textContent === label)!;
    for (const label of ['Reopen the oldest request', 'Theme, light or dark']) {
      expect(row(label)).toHaveTextContent('Not active');
      expect(row(label)).toHaveTextContent('Windows or another app already uses these keys.');
    }
    expect(row('New session')).not.toHaveTextContent('Not active');
    expect(within(tab('Keyboard shortcuts')).getByRole('img', { name: 'A shortcut is not active' })).toBeInTheDocument();
    expect(within(tab('Island')).getByRole('img', { name: 'A shortcut is not active' })).toBeInTheDocument();
  });

  it('the island publishing a shortcut not active reaches the open page at once', async () => {
    const { user } = await boot({ projects: TWO_PROJECTS });
    await user.keyboard('{Control>},{/Control}');
    await user.click(tab('Keyboard shortcuts'));
    expect(screen.queryByText('Not active')).toBeNull();
    const value = JSON.stringify({ reopen: { keys: 'Ctrl Alt L', active: true }, newSession: { keys: 'Ctrl Alt N', active: false }, theme: { keys: 'Ctrl Alt T', active: true } });
    act(() => { localStorage.setItem(SHORTCUTS_STATUS_KEY, value); window.dispatchEvent(new StorageEvent('storage', { key: SHORTCUTS_STATUS_KEY, newValue: value })); });
    expect(await screen.findByText('Not active')).toBeVisible();
    expect(within(tab('Island')).queryByRole('img', { name: 'A shortcut is not active' })).toBeNull();
  });

  it('every combination Ledge Desktop uses, which the reopen shortcut may not take, points at the catalogue row that shows it', () => {
    for (const lang of [fr, en]) {
      const shown = desktopKeyRows(lang).map(r => r.shown);
      expect(shown.every(Boolean)).toBe(true);
      expect(takenByLedge('Ctrl Alt N', lang)).toBe(lang.settings.shortcuts.globalRows.newSession);
      expect(takenByLedge('Ctrl Alt J', lang)).toBeNull();
    }
    expect(desktopKeyRows(fr).map(r => r.shown)).toEqual([
      'Ctrl / ⌘ K', 'Ctrl ,', 'Alt 1…9', 'Alt ← / →', 'Alt ↑ / ↓', 'Alt Début', 'Ctrl ⇧ E',
      'Ctrl W', 'Ctrl ⇧ T', 'Ctrl Tab / Ctrl ⇧ Tab', 'Ctrl Pg↓ / Pg↑', 'Ctrl 1…9', 'Ctrl ⇧ `', 'Ctrl Alt ← / →', 'Ctrl Alt ↑ / ↓', 'Ctrl \\', 'Ctrl B', 'Ctrl J', 'Ctrl /'
    ]);
    expect(takenByLedge('Ctrl Alt ArrowLeft', en)).toBe('Move the tab to the group on the left / right');
  });

  it('a radio row answers the pointer: its circle takes the ring colour, its text the foreground', () => {
    const css = readFileSync(resolve(__dirname, '../src/styles/settings.css'), 'utf8');
    expect(css).toContain('.set-radios label:hover{color:var(--foreground)}');
    expect(css).toContain('.set-radios label:hover input{border-color:var(--ring)}');
  });

});
