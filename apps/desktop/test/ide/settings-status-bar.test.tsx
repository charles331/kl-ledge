import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { DaemonClient } from '@ledge/fleet';
import { LangProvider } from '../../src/i18n/lang';
import { WorkspaceSection } from '../../src/settings/WorkspaceSection';
import type { SettingsContext } from '../../src/settings/SettingsPage';
import { loadShowUsage, loadTabColour, saveShowUsage, saveTabColour, useShowUsage, useTabColour } from '../../src/workspace/prefs';

// Settings › Workspace › Status bar (docs/ide-workspace/ide-workspace.md « Réglages », mockup settingsPage() l. 1056): the usage limits shown or
// not at the status bar's right, and the alert threshold the daemons keep (the same one General sets).
beforeEach(() => { localStorage.clear(); });
afterEach(() => { cleanup(); saveShowUsage(true); saveTabColour(true); localStorage.clear(); });

const usageAt = (alert: number) => new Map([['local', { type: 'usage.state', harnesses: [], alerts: [], prefs: { alert } }]]);
function view(usage: ReadonlyMap<string, unknown>, setUsageAlert = vi.fn()) {
  const saved = vi.fn(); const notify = vi.fn();
  const client = { fleet: { subscribe: () => () => {}, usage: () => usage } } as unknown as DaemonClient;
  const ctx = { saved, notify, client, fleet: { setUsageAlert } } as unknown as SettingsContext;
  render(<LangProvider lang="fr"><WorkspaceSection ctx={ctx} /></LangProvider>);
  return { saved, notify, setUsageAlert, user: userEvent.setup() };
}

describe('the showUsage preference', () => {
  it('is on unless a stored false', () => {
    expect(loadShowUsage()).toBe(true);
    for (const raw of ['"no"', '0', 'null', 'not json']) { localStorage.setItem('ledge.ide.showUsage', raw); expect(loadShowUsage()).toBe(true); }
    saveShowUsage(false);
    expect(loadShowUsage()).toBe(false);
  });

  it('useShowUsage: setting it in one consumer re-renders the others', () => {
    const a = renderHook(() => useShowUsage());
    const b = renderHook(() => useShowUsage());
    act(() => a.result.current[1](false));
    expect(a.result.current[0]).toBe(false);
    expect(b.result.current[0]).toBe(false);
  });
});

describe('Settings › Workspace › Status bar', () => {
  it('comes between « Ouvrir une session » and « Terminaux »', () => {
    view(usageAt(0.8));
    const heads = screen.getAllByRole('heading').map(h => h.textContent);
    expect(heads).toEqual(['Barre d’état', 'Onglets', 'Terminaux']);
  });

  it('the usage limits box: checked by default, unchecking it hides them and says so', async () => {
    const { saved, user } = view(usageAt(0.8));
    const box = screen.getByRole('checkbox', { name: 'Limites d’usage des comptes' });
    expect(box).toBeChecked();
    await user.click(box);
    expect(box).not.toBeChecked();
    expect(loadShowUsage()).toBe(false);
    expect(saved).toHaveBeenLastCalledWith('Limites d’usage masquées de la barre d’état');
    await user.click(box);
    expect(saved).toHaveBeenLastCalledWith('Limites d’usage affichées dans la barre d’état');
  });

  it('the alert steps by 5 % on the daemons’ threshold, and says it saved as General does', async () => {
    const { saved, setUsageAlert, user } = view(usageAt(0.8));
    expect(screen.getByRole('group', { name: 'Alerte à' })).toHaveTextContent('80');
    await user.click(screen.getByRole('button', { name: 'Monter le seuil d’alerte de 5 %' }));
    expect(setUsageAlert).toHaveBeenCalledWith(0.85);
    expect(saved).toHaveBeenLastCalledWith('Alerte de limite d’usage : 85 %');
  });

  it('never steps past the bounds', async () => {
    const { setUsageAlert, user } = view(usageAt(0.95));
    const more = screen.getByRole('button', { name: 'Monter le seuil d’alerte de 5 %' });
    expect(more).toHaveAttribute('aria-disabled', 'true');
    await user.click(more);
    expect(setUsageAlert).not.toHaveBeenCalled();
    cleanup();
    const low = view(usageAt(0.5));
    await low.user.click(screen.getByRole('button', { name: 'Baisser le seuil d’alerte de 5 %' }));
    expect(low.setUsageAlert).not.toHaveBeenCalled();
  });

  it('no machine gives its limits yet: the steps are off and the row says why', async () => {
    const { setUsageAlert, user } = view(new Map());
    const less = screen.getByRole('button', { name: 'Baisser le seuil d’alerte de 5 %' });
    expect(less).toHaveAttribute('aria-disabled', 'true');
    await user.click(less);
    expect(setUsageAlert).not.toHaveBeenCalled();
    expect(screen.getByText(/Aucune machine ne donne encore les limites de ses harnais/)).toBeInTheDocument();
  });

  it('a refused threshold is said in the toast', async () => {
    const { notify, user } = view(usageAt(0.8), vi.fn(() => { throw new Error('Le daemon local est hors ligne.'); }));
    await user.click(screen.getByRole('button', { name: 'Monter le seuil d’alerte de 5 %' }));
    expect(notify).toHaveBeenCalledWith('Le daemon local est hors ligne.');
  });
});

// Issue #124 (docs/mockups/ledge-ide-tab-project-colour.html): Settings › Workspace › Tabs, right after the status bar.
describe('the tabColour preference', () => {
  it('is on unless a stored false', () => {
    expect(loadTabColour()).toBe(true);
    for (const raw of ['"no"', '0', 'null', 'not json']) { localStorage.setItem('ledge.ide.tabColour', raw); expect(loadTabColour()).toBe(true); }
    saveTabColour(false);
    expect(loadTabColour()).toBe(false);
  });

  it('useTabColour: setting it in one consumer re-renders the others (the tabs follow at once)', () => {
    const a = renderHook(() => useTabColour());
    const b = renderHook(() => useTabColour());
    act(() => a.result.current[1](false));
    expect(b.result.current[0]).toBe(false);
  });
});

describe('Settings › Workspace › Tabs', () => {
  it('a titled card « Onglets » right after « Barre d’état », with the switch and its hint', () => {
    view(usageAt(0.8));
    const card = screen.getByRole('region', { name: 'Onglets' });
    const sw = screen.getByRole('switch', { name: 'Couleur du projet sur les onglets' });
    expect(card).toContainElement(sw);
    expect(sw).toHaveAccessibleDescription('Une ligne à la couleur du projet en haut de l’onglet d’une session. Un onglet sans projet n’en a pas.');
    expect(screen.getByRole('region', { name: 'Barre d’état' }).nextElementSibling).toBe(card);
  });

  it('on by default; turning it off stores false and says so, on again too', async () => {
    const { saved, user } = view(usageAt(0.8));
    const sw = screen.getByRole('switch', { name: 'Couleur du projet sur les onglets' });
    expect(sw).toHaveAttribute('aria-checked', 'true');
    await user.click(sw);
    expect(sw).toHaveAttribute('aria-checked', 'false');
    expect(loadTabColour()).toBe(false);
    expect(saved).toHaveBeenLastCalledWith('Couleur du projet retirée des onglets');
    await user.click(sw);
    expect(loadTabColour()).toBe(true);
    expect(saved).toHaveBeenLastCalledWith('Couleur du projet affichée sur les onglets');
  });

  it('a stored false shows it off', () => {
    saveTabColour(false);
    view(usageAt(0.8));
    expect(screen.getByRole('switch', { name: 'Couleur du projet sur les onglets' })).toHaveAttribute('aria-checked', 'false');
  });

  it('in English: « Tabs », « Project colour on tabs »', () => {
    const usage = usageAt(0.8);
    const client = { fleet: { subscribe: () => () => {}, usage: () => usage } } as unknown as DaemonClient;
    const ctx = { saved: vi.fn(), notify: vi.fn(), client, fleet: { setUsageAlert: vi.fn() } } as unknown as SettingsContext;
    render(<LangProvider lang="en"><WorkspaceSection ctx={ctx} /></LangProvider>);
    expect(screen.getByRole('region', { name: 'Tabs' })).toContainElement(screen.getByRole('switch', { name: 'Project colour on tabs' }));
    expect(screen.getByText('A line in the project’s colour on top of a session’s tab. A tab without a project has none.')).toBeInTheDocument();
  });
});
