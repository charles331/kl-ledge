// A row's fold chevron survives the tree's renders: one defined inside the tree was remounted on every render, which kept its
// turn from animating (#96, Biome's noNestedComponentDefinitions). A click still leaves the focus out of the row, as the remount
// did, so that the row's actions and grip (shown on `:focus-within`) do not stay once the pointer leaves.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, waitFor, within } from '@testing-library/react';
import { fakeSession } from '@ledge/fleet/test/mockDaemon';
import { boot, closeDaemons, PROJECTS } from './helpers';

beforeEach(() => localStorage.clear());
afterEach(async () => { cleanup(); localStorage.clear(); vi.restoreAllMocks(); await closeDaemons(); });

describe('the tree’s fold chevron', () => {
  const OPS = fakeSession('ops', { name: 'Ops', cwd: '/w/ledge', state: 'idle', topic: 'Opérateur', helpers: [{ id: 'live', kind: 'Planner', task: 'Tâche live', state: 'working' }] });

  it('keeps the same button when it unfolds and folds the row, and leaves no focus in the row', async () => {
    const { side } = await boot({ projects: PROJECTS, sessions: [OPS] });
    const box = within(side.getByRole('region', { name: 'Projects' }));
    const row = () => box.getByRole('button', { name: /^Ops/ }).closest('.st-row') as HTMLElement;
    await waitFor(() => expect(row().querySelector('.st-chev')).not.toBeNull());
    const chevron = row().querySelector<HTMLButtonElement>('.st-chev')!;
    chevron.focus();
    fireEvent.click(chevron);
    await waitFor(() => expect(box.getByRole('button', { name: /^Planner/ })).toBeTruthy());
    expect(row().querySelector('.st-chev')).toBe(chevron);
    expect(chevron.querySelector('span')).toHaveClass('open');
    expect(row().contains(document.activeElement)).toBe(false);
    fireEvent.click(chevron);
    await waitFor(() => expect(box.queryByRole('button', { name: /^Planner/ })).toBeNull());
    expect(row().querySelector('.st-chev')).toBe(chevron);
    expect(chevron.querySelector('span')).not.toHaveClass('open');
  });
});
