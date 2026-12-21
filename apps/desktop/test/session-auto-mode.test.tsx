import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import type { Session, ThreadItem } from '@ledge/protocol';
import { boot, closeDaemons, listSessions, ottoThread, type MockDaemon } from './helpers';

// « Autoriser et passer en mode auto » on the request card (docs/mockups/ledge-claude-auto-mode.md §2.1, approved 1a 2a 3a):
// only where Claude's dialog offers it (`pending.autoMode`), after « Toujours… », with its line under the buttons.

afterEach(async () => { cleanup(); localStorage.clear(); await closeDaemons(); });

const card = () => within(screen.getByRole('region', { name: 'Approval requested' }));
const sent = (d: MockDaemon) => d.received.filter(m => m.type === 'session.decide');
const NOTE = 'Auto mode: Claude Code will decide Otto’s next requests on its own, commands included. Ledge will no longer show them to you.';

async function open(pending: Session['pending'], thread?: ThreadItem[]) {
  localStorage.removeItem('ledge.ide.workspace');
  const otto = { ...listSessions()[0]!, tool: 'claude' as const, pending };
  const env = await boot({ sessions: [otto, ...listSessions().slice(1)] });
  if (thread) env.d.thread('otto', thread);
  await env.user.click(screen.getByRole('button', { name: /^Otto,/ }));
  await waitFor(() => expect(document.querySelector('.session-reply')).not.toBeNull());
  return env;
}

describe('allow and switch to auto mode', () => {
  it('offered by the dialog: the button after « Always… », its line always shown; it sends accept with toAuto', async () => {
    const { d, user } = await open({ kind: 'permission', text: 'npm test', tool: 'Bash', source: 'pane', autoMode: true });
    const names = card().getAllByRole('button').map(b => b.textContent);
    expect(names.slice(-2)).toEqual(['Always allow in this project', 'Allow and switch to auto mode']);
    const button = card().getByRole('button', { name: 'Allow and switch to auto mode' });
    expect(button).toHaveAttribute('title', 'Allows this request and switches Otto’s whole session to auto mode: Claude Code will decide the next requests on its own, commands included. Ledge will no longer show them to you.');
    expect(card().getByText(NOTE)).toBeVisible();
    await user.click(button);
    await waitFor(() => expect(sent(d)).toEqual([{ type: 'session.decide', id: 'otto', decision: 'accept', toAuto: true, expect: { kind: 'permission', text: 'npm test', key: expect.any(String) } }]));
    expect(button).toBeDisabled();
  });

  it('Y still allows this request only', async () => {
    const { d, user } = await open({ kind: 'permission', text: 'npm test', tool: 'Bash', source: 'pane', autoMode: true });
    await user.keyboard('y');
    await waitFor(() => expect(sent(d)).toHaveLength(1));
    expect(sent(d)[0]).not.toHaveProperty('toAuto');
  });

  it('a dialog without the row (a file, an older Claude, a hook-only request): neither the button nor its line', async () => {
    await open({ kind: 'diff', text: 'src/a.ts', tool: 'Write', source: 'pane' });
    expect(card().getByRole('button', { name: /^Always allow/ })).toBeVisible();
    expect(card().queryByRole('button', { name: 'Allow and switch to auto mode' })).toBeNull();
    expect(screen.queryByText(NOTE)).toBeNull();
    cleanup(); await closeDaemons();
    await open({ kind: 'permission', text: 'npm test', tool: 'Bash', source: 'hook' });
    expect(card().queryByRole('button', { name: 'Allow and switch to auto mode' })).toBeNull();
  });

  it('in the thread, the decision reads « Allowed · auto mode »; a plain one still reads « Allowed »', async () => {
    const now = Date.now();
    const thread: ThreadItem[] = [...ottoThread(),
      { kind: 'permission', id: 'perm-auto', at: new Date(now - 2000).toISOString(), turn: 2, tool: 'Bash', text: 'npm run lint', decision: 'accept', toAuto: true },
      { kind: 'permission', id: 'perm-plain', at: new Date(now - 1000).toISOString(), turn: 2, tool: 'Bash', text: 'ls', decision: 'accept' }];
    await open(undefined, thread);
    await waitFor(() => expect(screen.getByText('Allowed · auto mode')).toBeVisible());
    const auto = screen.getByText('Allowed · auto mode').closest('.dc-card')!;
    expect(auto).toHaveTextContent('npm run lint');
    expect(auto.querySelector('.dc-scope')).toHaveTextContent('Otto’s whole session switched to auto mode');
    expect(screen.getByText('ls').closest('.dc-card')).toHaveTextContent(/^Allowed/);
  });
});
