import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { MachineState } from '@ledge/fleet';
import { LangProvider } from '../src/i18n/lang';
import { loadDaemonPrefs, saveDaemonPrefs } from '../src/ide/openrig/prefs';
import { OpenRigMachine, OpenRigSettings } from '../src/settings/OpenRig';
import { loadRigsMachine, saveRigsMachine } from '../src/workspace/prefs';

beforeEach(() => localStorage.clear());
afterEach(() => cleanup());

const machine = (id: string, label: string) => ({ id, label, ready: true, status: 'open' }) as unknown as MachineState;
const MACHINES = [machine('local', 'Laptop'), machine('srv', 'legion')];
// The Settings page draws the chooser in its header, apart from the cards.
const mount = () => render(<LangProvider lang="fr"><OpenRigMachine machines={MACHINES} /><OpenRigSettings machines={MACHINES} /></LangProvider>);
const box = (name: string) => screen.getByRole('checkbox', { name });
const perms = () => within(screen.getByRole('radiogroup', { name: 'Permissions au lancement' }));
const RELAUNCH = 'Relancer les rigs qui tournaient', NO_KERNEL = 'Démarrer sans le kernel', SNAPSHOT = 'Prendre un snapshot du rig', ASK = 'Demander confirmation même si aucun siège ne travaille';

describe('Settings › OpenRig', () => {
  it('shows the five preferences with the mockup’s words, at their defaults', () => {
    mount();
    expect(screen.getByRole('group', { name: 'Au démarrage' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Avant un arrêt' })).toBeInTheDocument();
    expect(screen.getAllByRole('checkbox')).toHaveLength(4);
    expect(box(RELAUNCH)).toBeChecked();
    expect(box(NO_KERNEL)).not.toBeChecked();
    expect(box(SNAPSHOT)).toBeChecked();
    expect(box(ASK)).toBeChecked();
    expect(perms().getByRole('radio', { name: 'Spec' })).toHaveAttribute('aria-checked', 'true');
    const hint = screen.getByText('Valeur proposée quand tu lances un rig. Chaque rig garde la sienne.');
    const group = screen.getByRole('radiogroup', { name: 'Permissions au lancement' });
    expect(group).toHaveAccessibleDescription(hint.textContent!);
    expect(group.compareDocumentPosition(hint) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
  it('a value saved before is shown, from the same storage key', () => {
    localStorage.setItem('ledge.ide.daemonPrefs', JSON.stringify({ local: { relaunch: false, noKernel: true, perm: 'yolo', snapshotBeforeStop: false, askAlways: false } }));
    mount();
    expect(box(RELAUNCH)).not.toBeChecked();
    expect(box(NO_KERNEL)).toBeChecked();
    expect(box(SNAPSHOT)).not.toBeChecked();
    expect(box(ASK)).not.toBeChecked();
    expect(perms().getByRole('radio', { name: 'YOLO' })).toHaveAttribute('aria-checked', 'true');
  });
  it('each control writes its preference, for the shown machine only', async () => {
    mount();
    await userEvent.click(box(SNAPSHOT));
    await userEvent.click(box(ASK));
    await userEvent.click(box(RELAUNCH));
    await userEvent.click(box(NO_KERNEL));
    await userEvent.click(perms().getByRole('radio', { name: 'YOLO' }));
    expect(loadDaemonPrefs('local')).toMatchObject({ relaunch: false, noKernel: true, perm: 'yolo', snapshotBeforeStop: false, askAlways: false });
    expect(loadDaemonPrefs('srv')).toMatchObject({ relaunch: true, noKernel: false, perm: 'spec', snapshotBeforeStop: true, askAlways: true });
  });
  it('« Démarrer sans le kernel » is off while « Relancer » is ticked', async () => {
    mount();
    expect(box(NO_KERNEL)).toBeDisabled();
    await userEvent.click(box(RELAUNCH));
    expect(box(NO_KERNEL)).toBeEnabled();
  });
  it('the machine is the sidebar’s: the chooser changes it and shows its preferences', async () => {
    saveDaemonPrefs('srv', { snapshotBeforeStop: false });
    saveRigsMachine('local');
    mount();
    expect(box(SNAPSHOT)).toBeChecked();
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Machine' }), 'srv');
    expect(loadRigsMachine()).toBe('srv');
    expect(box(SNAPSHOT)).not.toBeChecked();
  });
});
