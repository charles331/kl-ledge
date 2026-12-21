import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { fakeSession } from '@ledge/fleet/test/mockDaemon';
import { boot, closeDaemons, PROJECTS } from './helpers';
import { ModeChip, modeOf } from '../src/session/ModeChip';

beforeEach(() => localStorage.clear());
afterEach(async () => { cleanup(); await closeDaemons(); });

describe('the agent mode in the reply field footer (issue #64 lot 2)', () => {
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
    const { container } = render(<ModeChip session={{ tool: 'claude', permissionMode: 'someday' }} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('the footer shows the mode after the gauge, with where it is changed on hover, and follows a change from the terminal', async () => {
    const otto = (permissionMode: string) => fakeSession('otto', { name: 'Otto', cwd: '/w/ledge', state: 'idle', permissionMode, context: { used: 60_000, window: 200_000, at: '2026-12-21T08:00:00.000Z' } });
    const { d, user } = await boot({ projects: PROJECTS, sessions: [otto('acceptEdits')] });
    await user.click(await screen.findByRole('button', { name: /^Otto,/ }));
    await waitFor(() => expect(document.querySelector('.ide-bar .ide-bar-mode')).not.toBeNull());
    const bar = document.querySelector('.ide-bar')!;
    const chip = bar.querySelector('.ide-bar-mode')!;
    expect(chip).toHaveTextContent('Auto edits');
    expect(chip).toHaveAttribute('title', 'Claude Code’s mode is changed in its terminal.');
    // After the gauge, before the separator.
    const kids = [...bar.children];
    expect(kids.indexOf(bar.querySelector('.ide-bar-ctx')!)).toBeLessThan(kids.indexOf(chip));
    expect(kids.indexOf(chip)).toBeLessThan(kids.indexOf(bar.querySelector('.ide-bar-sep')!));
    // Shift+Tab in the terminal: the daemon's next session says plan.
    d.push({ type: 'session.updated', session: otto('plan') });
    await waitFor(() => expect(document.querySelector('.ide-bar .ide-bar-mode')).toHaveTextContent('Plan'));
    d.push({ type: 'session.updated', session: otto('bypassPermissions') });
    await waitFor(() => expect(document.querySelector('.ide-bar .ide-bar-mode')).toHaveTextContent('No checks'));
    expect(document.querySelector('.ide-bar .ide-bar-mode')).toHaveAttribute('title', 'Runs everything without asking: nothing is checked. Claude Code’s mode is changed in its terminal.');
    d.push({ type: 'session.updated', session: otto('dontAsk') });
    await waitFor(() => expect(document.querySelector('.ide-bar .ide-bar-mode')).toHaveTextContent('Don’t ask'));
    expect(document.querySelector('.ide-bar .ide-bar-mode')).toHaveAttribute('title', 'Denies anything not already allowed, without asking. Claude Code’s mode is changed in its terminal.');
    d.push({ type: 'session.updated', session: otto('someday') });
    await waitFor(() => expect(document.querySelector('.ide-bar .ide-bar-mode')).toBeNull());
  });
});
