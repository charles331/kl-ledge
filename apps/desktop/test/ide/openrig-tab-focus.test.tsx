import { afterEach, beforeEach, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import WebSocket from 'ws';
import { createMockDaemon, fakeSession } from '@ledge/fleet/test/mockDaemon';
import { App } from '../../src/App';
import { createDesktopFleet } from '../../src/fleet/useFleet';
import { loadIde } from '../../src/ide/lazy';
import { loadWorkspace } from '../../src/session/lazy';
import { loadSettings } from '../../src/settings/lazy';
import { empty, open, serialize } from '../../src/workspace/model';
import { openrigTab, WORKSPACE_KEY } from '../../src/workspace/store';
import { PROJECTS } from '../helpers';

/** An OpenRig tab beside a session (#164, mockup `topo-etroit`): it stays where it was when the session has the focus. */
let daemon: Awaited<ReturnType<typeof createMockDaemon>>;
beforeEach(() => { localStorage.clear(); localStorage.setItem('desktop.lang', 'fr'); });
afterEach(async () => { cleanup(); await daemon.close(); localStorage.clear(); });

const heading = () => document.querySelector('.ide-orp h3')?.textContent;
const menu = () => within(screen.getByRole('navigation', { name: 'Sections d’OpenRig' }));
/** Ctrl + a number puts the focus in that group. */
const focusGroup = (n: number) => fireEvent.keyDown(document.body, { key: String(n), code: `Digit${n}`, ctrlKey: true });

it('an OpenRig tab keeps its section while the session beside it has the focus, and when it is in front again', async () => {
  localStorage.setItem(WORKSPACE_KEY, JSON.stringify(serialize(open(open(empty(), { kind: 'session', ref: 'local:otto' }), openrigTab('local'), 'right'))));
  await Promise.all([loadWorkspace(), loadSettings(), loadIde()]);
  daemon = await createMockDaemon();
  daemon.machines([{ id: 'local', label: 'Local' }]); daemon.projects(PROJECTS);
  daemon.upsert(fakeSession('otto', { name: 'Otto', cwd: '/w/ledge', state: 'working' })); daemon.thread('otto', []);
  render(<App client={createDesktopFleet({ url: daemon.url, WebSocketImpl: WebSocket })} />);
  await waitFor(() => expect(heading()).toBe('Missions'));
  fireEvent.click(await screen.findByRole('button', { name: 'Rigs OpenRig' }));
  fireEvent.click(await waitFor(() => menu().getByRole('button', { name: 'Topologie' })));
  await waitFor(() => expect(heading()).toBe('Topologie'));
  const page = document.querySelector('.ide-orp h3');

  focusGroup(1);
  // The menu rings a section only while an OpenRig tab is in front: the focus has moved.
  await waitFor(() => expect(menu().queryByRole('button', { current: 'page' })).toBeNull());
  expect(heading()).toBe('Topologie');
  // The very same page: what was open on it stays open.
  expect(document.querySelector('.ide-orp h3')).toBe(page);

  focusGroup(2);
  await waitFor(() => expect(menu().getByRole('button', { current: 'page' })).toHaveTextContent('Topologie'));
  expect(heading()).toBe('Topologie');
});
