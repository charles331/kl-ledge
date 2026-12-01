// « Rattacher à Ledge » on Desktop (docs/mockups/ledge-rattacher.html, complement ledge-rattacher-complement.md).
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import type { DaemonInfo, Session } from '@ledge/protocol';
import { boot, closeDaemons, listSessions, type MockDaemon } from './helpers';
import { resetAdoptForTests, current } from '../src/session/adopt';
import { agentRoute, paneLabel } from '../src/term/stream';

afterEach(async () => { cleanup(); localStorage.clear(); resetAdoptForTests(); await closeDaemons(); });

const ADOPT: DaemonInfo = { version: '1', install: 'unknown', systemd: false, archive: true, adopt: true };
const PANE = { pid: 4242, pidStart: 77, tmux: { socket: '/tmp/tmux-1000/default', pane: '%12' } };
const PLAIN = { pid: 4242, pidStart: 77 };
const sent = (d: MockDaemon, type: string) => d.received.filter(m => m.type === type);
const said = () => screen.getAllByRole('status').map(x => x.textContent ?? '').join('\n');
/** Nova started outside Ledge, as the hook left it. */
const nova = (o: Partial<Session> = {}): Session[] => listSessions().map(s => (s.name === 'Nova' ? { ...s, source: 'hook_only' as const, tmuxSession: null, ...o } : s));
const novaNow = (d: MockDaemon, o: Partial<Session>) => d.push({ type: 'session.updated', session: nova(o).find(s => s.name === 'Nova')! });

async function open(sessions: Session[], daemon: DaemonInfo | null = ADOPT, before?: (d: MockDaemon) => void) {
  localStorage.removeItem('ledge.ide.workspace');
  const env = await boot({ sessions, list: true, ...(daemon ? { daemon } : {}) });
  before?.(env.d);
  await env.user.click(screen.getByRole('button', { name: /^Nova,/ }));
  await waitFor(() => expect(document.querySelector('.session-reply')).not.toBeNull());
  return env;
}

describe('Bring into Ledge, the read-only note', () => {
  it('in a tmux pane: the hint says it is taken over, one click, « Bringing into Ledge… », then the field and a toast', async () => {
    const { d, user } = await open(nova({ where: PANE }));
    expect(screen.getByText('Started outside Ledge, read only.')).toBeVisible();
    expect(screen.getByText('Bring it in to answer from here: Ledge takes it over in its tmux pane, without stopping it.')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Bring into Ledge' }));
    await waitFor(() => expect(sent(d, 'session.adopt')).toEqual([{ type: 'session.adopt', id: 'nova' }]));
    expect(screen.getByRole('button', { name: 'Bringing into Ledge…' })).toBeDisabled();
    novaNow(d, { source: 'launcher', tmuxSession: '%12:/tmp/tmux-1000/default', where: PANE });
    d.push({ type: 'session.adopted', id: 'nova', path: 'pane' });
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Reply to the agent' })).toBeVisible());
    await waitFor(() => expect(said()).toContain('Nova is in Ledge now.'));
  });

  it('in a plain terminal: waiting with its steps and Cancel; a cancel is a toast and the note comes back', async () => {
    const { d, user } = await open(nova({ where: { pid: 4242, pidStart: 77 } }));
    expect(screen.getByText(/at its next pause, Ledge stops it and resumes the same conversation in a new tab/)).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Bring into Ledge' }));
    novaNow(d, { where: { pid: 4242, pidStart: 77 }, adopting: { step: 'waiting', path: 'resume', since: new Date().toISOString() } });
    await waitFor(() => expect(screen.getByText('Waiting for Nova to pause.')).toBeVisible());
    expect(document.querySelector('.adopt-step.now')?.textContent).toBe('Pause');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(sent(d, 'session.adopt').at(-1)).toEqual({ type: 'session.adopt', id: 'nova', cancel: true }));
    novaNow(d, { where: { pid: 4242, pidStart: 77 } });
    d.push({ type: 'error', id: 'nova', request: 'session.adopt', code: 'cancelled', message: 'cancelled while waiting' });
    await waitFor(() => expect(said()).toContain('Bringing Nova into Ledge cancelled: nothing changed.'));
    expect(screen.getByRole('button', { name: 'Bring into Ledge' })).toBeEnabled();
  });

  it('stopping and resuming: no Cancel, the steps before are done', async () => {
    const { d } = await open(nova({ where: { pid: 4242, pidStart: 77 }, adopting: { step: 'stopping', path: 'resume', since: new Date().toISOString() } }));
    expect(screen.getByText('Stopping Nova in its terminal…')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
    novaNow(d, { where: { pid: 4242, pidStart: 77 }, adopting: { step: 'resuming', path: 'resume', since: new Date().toISOString() } });
    await waitFor(() => expect(screen.getByText('Resuming Nova in Ledge…')).toBeVisible());
    expect([...document.querySelectorAll('.adopt-step.done')].map(x => x.textContent)).toEqual(['Pause', 'Stop']);
  });

  it('an agent waiting for an answer: the note warns its request will be dropped', async () => {
    await open(nova({ where: { pid: 4242, pidStart: 77 }, pending: { kind: 'permission', text: 'npm test', tool: 'Bash', source: 'hook' } }));
    expect(screen.getByText(/The pending request will be dropped: tell it to carry on after the resume\./)).toBeVisible();
  });

  it('an ended session gets the button with its own sentence', async () => {
    const { d } = await open(nova({ where: { pid: 4242, pidStart: 77 } }));
    novaNow(d, { state: 'exited', where: { pid: 4242, pidStart: 77 } });
    await waitFor(() => expect(screen.getByText('It has stopped: bring it into Ledge to resume the same conversation in a new tab.')).toBeVisible());
    expect(screen.getByRole('button', { name: 'Bring into Ledge' })).toBeVisible();
  });

  it('without the daemon\'s adopt, the note is today\'s', async () => {
    await open(nova({ where: PANE }), null);
    expect(screen.getByText('Session started without Ledge: read only.')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Bring into Ledge' })).toBeNull();
  });

  it('not located: a note without a button; Cursor: no action at all', async () => {
    await open(nova());
    expect(screen.getByText('Ledge does not know where Nova runs.')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Bring into Ledge' })).toBeNull();
    cleanup(); await closeDaemons();
    await open(nova({ tool: 'cursor', where: PANE }));
    expect(screen.queryByRole('button', { name: 'Bring into Ledge' })).toBeNull();
  });

  it('the failures stay in the note with their one action', async () => {
    const { d, user } = await open(nova({ where: PANE }));
    await user.click(screen.getByRole('button', { name: 'Bring into Ledge' }));
    d.push({ type: 'error', id: 'nova', request: 'session.adopt', code: 'pane_not_found', message: 'the pane is gone' });
    await waitFor(() => expect(screen.getByText('Nova’s tmux pane cannot be found.')).toBeVisible());
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(sent(d, 'session.adopt')).toHaveLength(2));
    d.push({ type: 'error', id: 'nova', request: 'session.adopt', code: 'no_conversation', message: 'no conversation' });
    await waitFor(() => expect(screen.getByText('Ledge cannot find Nova’s conversation.')).toBeVisible());
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    // Once the session moves on, the failure is gone for good, even back in the state it had.
    const was = nova({ where: PANE }).find(s => s.name === 'Nova')!.state;
    novaNow(d, { where: PANE, state: was === 'idle' ? 'working' : 'idle' });
    novaNow(d, { where: PANE, state: was });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Bring into Ledge' })).toBeVisible());
    expect(screen.queryByText('Ledge cannot find Nova’s conversation.')).toBeNull();
  });

  it('a reconnection decides: a click left unanswered is not waited for, a failure whose session moved on is gone (review-qa)', async () => {
    const { d, user } = await open(nova({ where: PANE }));
    const snap = (o: Partial<Session>) => d.push({ type: 'snapshot', sessions: nova({ where: PANE, ...o }), daemon: ADOPT });
    await user.click(screen.getByRole('button', { name: 'Bring into Ledge' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Bringing into Ledge…' })).toBeDisabled());
    // A snapshot published while the link holds (another machine, a selection) settles nothing: the click is still waited for.
    snap({});
    await new Promise(r => setTimeout(r, 200));
    expect(screen.getByRole('button', { name: 'Bringing into Ledge…' })).toBeDisabled();
    // Its own machine drops and comes back with the session unchanged: the answer was lost, the button is back.
    await d.dropClients();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Bring into Ledge' })).toBeEnabled(), { timeout: 8000 });
    await user.click(screen.getByRole('button', { name: 'Bring into Ledge' }));
    d.push({ type: 'error', id: 'nova', request: 'session.adopt', code: 'pane_not_found', message: 'gone' });
    await waitFor(() => expect(screen.getByText('Nova’s tmux pane cannot be found.')).toBeVisible());
    const was = nova({ where: PANE }).find(s => s.name === 'Nova')!.state;
    snap({ state: was === 'idle' ? 'working' : 'idle' });
    snap({ state: was });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Bring into Ledge' })).toBeEnabled());
    expect(screen.queryByText('Nova’s tmux pane cannot be found.')).toBeNull();
  });

  it('a snapshot published while the link holds keeps the claim: the resume asked here still opens its terminal (review-qa)', async () => {
    const { d, user } = await open(nova({ where: PLAIN, state: 'idle' }));
    await user.click(screen.getByRole('button', { name: 'Bring into Ledge' }));
    await waitFor(() => expect(d.received.filter(m => m.type === 'session.adopt')).toHaveLength(1));
    d.push({ type: 'snapshot', sessions: nova({ where: PLAIN, state: 'idle' }), daemon: ADOPT });
    novaNow(d, { source: 'launcher', tmuxSession: 'ledge-nova', state: 'idle' });
    d.push({ type: 'session.adopted', id: 'nova', path: 'resume' });
    await waitFor(() => expect(said()).toContain('Nova is in Ledge now: its terminal opens in a new tab.'));
  });

  it('a failed resume: an ended Ledge session, « Resume in Ledge » and the command to copy', async () => {
    const { d, user } = await open(nova({ where: { pid: 4242, pidStart: 77 } }));
    novaNow(d, { source: 'launcher', state: 'exited', agentSessionId: '6f2c9a1e', where: undefined });
    d.push({ type: 'error', id: 'nova', request: 'session.adopt', code: 'resume_failed', message: 'claude exited on start (code 1)' });
    await waitFor(() => expect(screen.getByText(/^Nova is stopped, but resuming it in Ledge failed: (Local: )?claude exited on start \(code 1\)\.$/)).toBeVisible());
    expect(screen.getByText('claude --resume 6f2c9a1e')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Resume in Ledge' }));
    await waitFor(() => expect(sent(d, 'session.resume')).toEqual([{ type: 'session.resume', id: 'nova' }]));
  });

  it('the session menu offers it, and Stop says why it is greyed on a visible line', async () => {
    const { d, side } = await open(nova({ where: PANE }));
    fireEvent.contextMenu(side.getByRole('button', { name: /^Nova/ }));
    const item = await screen.findByRole('menuitem', { name: 'Bring into Ledge' });
    expect(screen.getByText('Launched outside Ledge: bring it into Ledge first.')).toBeVisible();
    fireEvent.click(item);
    await waitFor(() => expect(sent(d, 'session.adopt')).toEqual([{ type: 'session.adopt', id: 'nova' }]));
  });
  it('the thread dates the moment with its line', async () => {
    await open(nova({ source: 'launcher', tmuxSession: '%12:/tmp/tmux-1000/default', where: PANE }), ADOPT, d =>
      d.thread('nova', [{ kind: 'notice', id: 'adopted-1', turn: 1, at: new Date().toISOString(), notice: 'other', adopted: 'pane', text: 'Rattachée à Ledge · dans son volet tmux' }]));
    await waitFor(() => expect(screen.getByText('Brought into Ledge · in its tmux pane')).toBeVisible());
  });
});

describe('Bring into Ledge, the pieces', () => {
  it('a pane address: the pseudo-terminal, never the stream; its label names the server and the pane', () => {
    const machine = { ready: true, daemon: { terminalStream: true, terminalStreamSeats: true } };
    expect(agentRoute({ tmuxSession: '%12:/tmp/tmux-1000/default' }, machine)).toBe('pty');
    expect(agentRoute({ tmuxSession: 'ledge-nova' }, machine)).toBe('stream');
    expect(paneLabel('%12:/tmp/tmux-1000/default')).toBe('default · %12');
    expect(paneLabel('ledge-nova')).toBeNull();
  });

  it('a failure holds while the session keeps its state; a failed resume while it stays ended', () => {
    expect(current({ code: 'pane_not_found', message: '', state: 'idle' }, 'idle')).not.toBeNull();
    expect(current({ code: 'pane_not_found', message: '', state: 'idle' }, 'working')).toBeNull();
    expect(current({ code: 'resume_failed', message: '', state: 'idle' }, 'exited')).not.toBeNull();
    expect(current({ code: 'resume_failed', message: '', state: 'exited' }, 'idle')).toBeNull();
  });
});
