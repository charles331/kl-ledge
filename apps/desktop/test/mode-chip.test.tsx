import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import type { ThreadItem } from '@ledge/protocol';
import { fakeSession } from '@ledge/fleet/test/mockDaemon';
import { boot, closeDaemons, listSessions, ottoThread, PROJECTS } from './helpers';
import { changeable, modeOf } from '../src/session/ModeChip';
import { modeSwitchOf, MODE_SWITCH_WAIT_MS, resetModeSwitches, setModeSwitch } from '../src/session/modeSwitch';

beforeEach(() => localStorage.clear());
afterEach(async () => { cleanup(); resetModeSwitches(); await closeDaemons(); });

const AT = '2026-12-21T08:00:00.000Z';
const ctx = { used: 60_000, window: 200_000, at: AT };
const otto = (permissionMode: string, extra: Parameters<typeof fakeSession>[1] = {}) =>
  fakeSession('otto', { name: 'Otto', cwd: '/w/ledge', state: 'idle', permissionMode, context: ctx, ...extra });
const chip = () => document.querySelector<HTMLElement>('.ide-bar .ide-bar-mode');

async function open(permissionMode: string, extra: Parameters<typeof fakeSession>[1] = {}) {
  const { d, user } = await boot({ projects: PROJECTS, sessions: [otto(permissionMode, extra)] });
  await user.click(await screen.findByRole('button', { name: /^Otto,/ }));
  await waitFor(() => expect(chip()).not.toBeNull());
  return { d, user };
}

describe('the agent mode in the reply field footer (issue #64 lots 2 and 3)', () => {
  it('names Claude Code\'s four modes and Codex\'s default; anything else, or a harness that gives none, shows nothing', () => {
    expect(modeOf({ tool: 'claude', permissionMode: 'default' })).toBe('manual');
    expect(modeOf({ tool: 'claude', permissionMode: 'acceptEdits' })).toBe('edits');
    expect(modeOf({ tool: 'claude', permissionMode: 'plan' })).toBe('plan');
    expect(modeOf({ tool: 'claude', permissionMode: 'auto' })).toBe('auto');
    expect(modeOf({ tool: 'codex', permissionMode: 'default' })).toBe('manual');
    // The two modes Ledge never offers (§2 bis, approved 2026-12-21).
    expect(modeOf({ tool: 'claude', permissionMode: 'bypassPermissions' })).toBe('bypass');
    expect(modeOf({ tool: 'claude', permissionMode: 'dontAsk' })).toBe('dontAsk');
    expect(modeOf({ tool: 'codex', permissionMode: 'bypassPermissions' })).toBe('bypass');
    expect(modeOf({ tool: 'codex', permissionMode: 'dontAsk' })).toBeUndefined();
    expect(modeOf({ tool: 'cursor', permissionMode: 'default' })).toBeUndefined();
    expect(modeOf({ tool: 'claude' })).toBeUndefined();
  });

  it('Ledge switches a Claude Code session it launched and that still runs; nothing else', () => {
    const s = { tool: 'claude' as const, source: 'launcher' as const, state: 'idle' as const, tmuxSession: 'ledge-otto' };
    expect(changeable(s)).toBe(true);
    expect(changeable({ ...s, source: 'rig' })).toBe(true);
    expect(changeable({ ...s, tool: 'codex' })).toBe(false);
    expect(changeable({ ...s, source: 'hook_only' })).toBe(false);
    expect(changeable({ ...s, state: 'exited' })).toBe(false);
    expect(changeable({ ...s, tmuxSession: null })).toBe(false);
  });

  it('a read-only agent: its mode after the gauge, where it is changed on hover, following the terminal', async () => {
    const { d } = await open('default', { tool: 'codex' });
    const bar = document.querySelector('.ide-bar')!;
    expect(chip()!.tagName).toBe('SPAN');
    expect(chip()).toHaveTextContent('Manual');
    expect(chip()).toHaveAttribute('title', 'Codex’s mode is changed in its terminal.');
    const kids = [...bar.children];
    expect(kids.indexOf(bar.querySelector('.ide-bar-ctx')!)).toBeLessThan(kids.indexOf(chip()!));
    expect(kids.indexOf(chip()!)).toBeLessThan(kids.indexOf(bar.querySelector('.ide-bar-sep')!));
    d.push({ type: 'session.updated', session: otto('someday', { tool: 'codex' }) });
    await waitFor(() => expect(chip()).toBeNull());
  });

  it('« Sans contrôle » and « Sans demande » stay read-only on a session Ledge switches, their hover saying what they do', async () => {
    const { d } = await open('bypassPermissions');
    expect(chip()!.tagName).toBe('SPAN');
    expect(chip()).toHaveTextContent('No checks');
    expect(chip()).toHaveAttribute('title', 'Runs everything without asking: nothing is checked. Claude Code’s mode is changed in its terminal.');
    d.push({ type: 'session.updated', session: otto('dontAsk') });
    await waitFor(() => expect(chip()).toHaveTextContent('Don’t ask'));
    expect(chip()!.tagName).toBe('SPAN');
    expect(chip()).toHaveAttribute('title', 'Denies anything not already allowed, without asking. Claude Code’s mode is changed in its terminal.');
    // Back to a mode Ledge offers: the button again.
    d.push({ type: 'session.updated', session: otto('plan') });
    await waitFor(() => expect(chip()!.tagName).toBe('BUTTON'));
  });

  it('the list: the four modes with their lines and ✓ on the current one; a pick is sent, the chip waits dimmed, then shows it', async () => {
    const { d, user } = await open('default');
    expect(chip()).toHaveAttribute('title', 'Otto’s mode: click to change it');
    await user.click(chip()!);
    const list = screen.getByRole('listbox', { name: 'Agent mode' });
    const options = within(list).getAllByRole('option');
    expect(options.map(o => o.querySelector('b')!.textContent)).toEqual(['Manual', 'Auto edits', 'Plan', 'Auto']);
    expect(options[2]).toHaveTextContent('Reads and proposes a plan. Writes nothing before your go.');
    expect(options[0]).toHaveAttribute('aria-selected', 'true');
    expect(options[0]).toHaveTextContent('✓');
    await user.click(options[2]!);
    expect(screen.queryByRole('listbox')).toBeNull();
    await waitFor(() => expect(d.received).toContainEqual({ type: 'session.mode', id: 'otto', mode: 'plan' }));
    expect(chip()).toHaveAttribute('aria-busy', 'true');
    expect(chip()).toBeDisabled();
    expect(chip()).toHaveTextContent('Manual');
    d.push({ type: 'session.updated', session: otto('plan') });
    d.push({ type: 'session.mode.changed', id: 'otto', mode: 'plan' });
    await waitFor(() => expect(chip()).not.toHaveAttribute('aria-busy'));
    expect(chip()).toHaveTextContent('Plan');
    expect(chip()).toBeEnabled();
    // The current mode picked again asks nothing.
    await user.click(chip()!);
    await user.click(within(screen.getByRole('listbox')).getAllByRole('option')[2]!);
    expect(d.received.filter(m => m.type === 'session.mode')).toHaveLength(1);
  });

  it('Auto asks first: Cancel sends nothing, the confirmation sends it', async () => {
    const { d, user } = await open('acceptEdits');
    await user.click(chip()!);
    await user.click(within(screen.getByRole('listbox')).getAllByRole('option')[3]!);
    const dialog = screen.getByRole('alertdialog', { name: 'Switch Otto to auto mode?' });
    expect(dialog).toHaveTextContent('Claude Code will decide Otto’s next requests on its own, commands included. Ledge will no longer show them to you.');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(d.received.some(m => m.type === 'session.mode')).toBe(false);
    await user.click(chip()!);
    await user.click(within(screen.getByRole('listbox')).getAllByRole('option')[3]!);
    await user.click(screen.getByRole('button', { name: 'Switch to auto mode' }));
    await waitFor(() => expect(d.received).toContainEqual({ type: 'session.mode', id: 'otto', mode: 'auto' }));
  });

  it('the terminal did not follow: the sentence under the field names the mode it still shows, until the next switch', async () => {
    const { d, user } = await open('default');
    await user.click(chip()!);
    await user.click(within(screen.getByRole('listbox')).getAllByRole('option')[2]!);
    d.push({ type: 'error', id: 'otto', request: 'session.mode', code: 'not_changed', message: 'mode line still shows default' });
    const alert = await screen.findByText('Otto’s mode did not change: its terminal still shows Manual.');
    expect(alert).toHaveAttribute('role', 'alert');
    // The daemon's English message is for logs only.
    expect(screen.queryByText(/mode line still shows/)).toBeNull();
    expect(chip()).toHaveTextContent('Manual');
    expect(chip()).toBeEnabled();
    await user.click(chip()!);
    await user.click(within(screen.getByRole('listbox')).getAllByRole('option')[1]!);
    await waitFor(() => expect(screen.queryByText(/did not change/)).toBeNull());
  });

  it('a switch that stopped: the sentence tells « stopped on » from « did not change », and whether the agent asks', async () => {
    const { d, user } = await open('default');
    const stop = async (code: string, now: string) => {
      await user.click(chip()!);
      await user.click(within(screen.getByRole('listbox')).getAllByRole('option')[3]!);
      await user.click(screen.getByRole('button', { name: 'Switch to auto mode' }));
      d.push({ type: 'session.updated', session: otto(now) });
      d.push({ type: 'error', id: 'otto', request: 'session.mode', code, message: 'x' });
      await waitFor(() => expect(document.querySelector('.mode-failed[role=alert]')).not.toBeNull());
      return document.querySelector('.mode-failed')!.textContent;
    };
    // From Manual, stopped on Auto edits while the agent asks.
    expect(await stop('busy', 'acceptEdits')).toBe('Otto’s mode stopped on Auto edits: Otto is asking you something.');
    // From Auto edits, stopped on Plan: the terminal no longer follows.
    expect(await stop('not_changed', 'plan')).toBe('Otto’s mode stopped on Plan.');
    // From Plan, nothing moved: a question was already open.
    expect(await stop('busy', 'plan')).toBe('Otto’s mode did not change: Otto is asking you something.');
    expect(await stop('not_changed', 'plan')).toBe('Otto’s mode did not change: its terminal still shows Plan.');
  });

  it('a switch never answered (the machine dropped) does not keep the chip closed for good', () => {
    vi.useFakeTimers();
    try {
      setModeSwitch('local:otto', { pending: true, failed: null });
      vi.advanceTimersByTime(MODE_SWITCH_WAIT_MS - 1);
      expect(modeSwitchOf('local:otto').pending).toBe(true);
      vi.advanceTimersByTime(1);
      expect(modeSwitchOf('local:otto').pending).toBe(false);
    } finally { vi.useRealTimers(); }
  });

  it('each change leaves a dated line in the thread: from this PC, from a device, in the terminal; an unknown mode none', async () => {
    const { d, user } = await boot({ sessions: listSessions(), list: true });
    const mode = (id: string, s: number, to: string, by?: { kind: 'pc' } | { kind: 'device'; id: string; name: string }): ThreadItem =>
      ({ kind: 'notice', id, at: new Date(Date.now() - 30_000 + s * 1000).toISOString(), turn: 2, notice: 'other', text: `Mode switched to ${to}`, mode: { to, ...(by ? { by } : {}) } }) as ThreadItem;
    d.thread('otto', [...ottoThread(), mode('m1', 1, 'plan', { kind: 'pc' }), mode('m2', 2, 'acceptEdits', { kind: 'device', id: 'dev-1', name: 'Sam’s iPhone' }), mode('m3', 3, 'auto'), mode('m4', 4, 'someday')]);
    await user.click(screen.getByRole('button', { name: /^Otto,/ }));
    await waitFor(() => expect(document.querySelectorAll('.mode-line')).toHaveLength(3));
    const lines = [...document.querySelectorAll('.mode-line')].map(l => l.textContent);
    expect(lines[0]).toMatch(/^Mode switched to Plan · from this PC · \d/);
    expect(lines[1]).toMatch(/^Mode switched to Auto edits · from Sam’s iPhone · \d/);
    expect(lines[2]).toMatch(/^Mode switched to Auto · in the terminal · \d/);
    expect(screen.queryByText(/someday/)).toBeNull();
  });
});
