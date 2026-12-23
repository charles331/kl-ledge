import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import WebSocket from 'ws';
import { createMockDaemon } from '@ledge/fleet/test/mockDaemon';
import { App } from '../../src/App';
import { createDesktopFleet } from '../../src/fleet/useFleet';
import { loadIde } from '../../src/ide/lazy';
import type { NavAction } from '../../src/nav/state';
import { loadWorkspace } from '../../src/session/lazy';
import { loadSettings } from '../../src/settings/lazy';
import { empty, open, serialize } from '../../src/workspace/model';
import { openrigTab, WORKSPACE_KEY } from '../../src/workspace/store';
import { PROJECTS } from '../helpers';

/** What App gives each OpenRig tab: the page itself is only its place, with two ways to move on it. */
vi.mock('../../src/ide/openrig/OpenRigView', () => ({
  OpenRigView: ({ machine, section, role, seat, dispatch }: { machine: string; section: string; role?: string; seat?: string; dispatch(a: NavAction): void }) => (
    <div>
      <output data-testid={machine}>{[section, role, seat].filter(Boolean).join(' ')}</output>
      <button type="button" onClick={() => dispatch({ type: 'openrig', machine, section: 'specs', role: 'reviewer', seat: 'team/dev.review' })}>{`role on ${machine}`}</button>
      <button type="button" onClick={() => dispatch({ type: 'openrig', machine, section: 'topology' })}>{`map on ${machine}`}</button>
    </div>
  )
}));

let daemon: Awaited<ReturnType<typeof createMockDaemon>>;
beforeEach(() => localStorage.clear());
afterEach(async () => { cleanup(); await daemon.close(); localStorage.clear(); });

it('two machines side by side: each OpenRig tab keeps its own section while the other has the focus', async () => {
  localStorage.setItem(WORKSPACE_KEY, JSON.stringify(serialize(open(open(empty(), openrigTab('local')), openrigTab('dev'), 'right'))));
  await Promise.all([loadWorkspace(), loadSettings(), loadIde()]);
  daemon = await createMockDaemon();
  daemon.machines([{ id: 'local', label: 'Local' }, { id: 'dev', label: 'Dev SSH', ssh: 'dev' }]); daemon.projects(PROJECTS);
  render(<App client={createDesktopFleet({ url: daemon.url, WebSocketImpl: WebSocket })} />);
  const at = (machine: string) => screen.getByTestId(machine).textContent;
  const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
  await screen.findByTestId('local'); await screen.findByTestId('dev');

  press('role on local');
  await waitFor(() => expect(at('local')).toBe('specs reviewer team/dev.review'));
  press('map on dev');
  await waitFor(() => expect(at('dev')).toBe('topology'));
  // A link to a role is the front tab's: followed behind, it would take the focus.
  expect(at('local')).toBe('specs');
  press('map on local');
  await waitFor(() => expect(at('local')).toBe('topology'));
  press('role on dev');
  await waitFor(() => expect(at('dev')).toBe('specs reviewer team/dev.review'));
  expect(at('local')).toBe('topology');
});
