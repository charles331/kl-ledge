import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import type { HarnessUsage, UsageStateMessage } from '@ledge/protocol';
import { LangProvider } from '../src/i18n/lang';
import { AccountsRead } from '../src/settings/General';
import type { SettingsContext } from '../src/settings/SettingsPage';
import { accountRows } from '../src/usage/accounts';

afterEach(() => cleanup());

/** « Comptes lus » (docs/mockups/ledge-usage-sign-in.html, #301; design-ux 09:43Z): the states, the order. */
const NOW = Date.now();
const ago = (m: number) => new Date(NOW - m * 60_000).toISOString();
const h = (harness: HarnessUsage['harness'], status: HarnessUsage['status'], readAt: string | null): HarnessUsage => ({ harness, account: null, status, readAt, windows: [] });
const msg = (harnesses: HarnessUsage[]): UsageStateMessage => ({ type: 'usage.state', harnesses, alerts: [], prefs: { alert: 0.8 } });

describe('accountRows', () => {
  it('refused → sign-in needed; ok → read; stale, unreachable or offline → last read, else unreachable; first read → never', () => {
    const states = new Map([
      ['local', msg([h('agy', 'expired', null), h('cursor', 'ok', ago(2)), h('claude', 'expired', null)])],
      ['ec2', msg([h('codex', 'stale', ago(12)), h('claude', 'loading', null), h('agy', 'ok', ago(3))])],
      ['pi', msg([h('claude', 'unreachable', null), h('cursor', 'ok', ago(3))])]
    ]);
    const rows = accountRows(states, ['local', 'ec2', 'pi'], id => id !== 'pi');
    expect(rows.map(r => `${r.harness}@${r.machine}:${r.state.kind}`)).toEqual([
      'claude@local:signIn', 'claude@ec2:never', 'claude@pi:unreachable',
      'codex@ec2:last',
      'cursor@local:read', 'cursor@pi:last',
      'agy@local:signIn', 'agy@ec2:read'
    ]);
  });
});

describe('AccountsRead', () => {
  const makeCtx = (states: ReadonlyMap<string, UsageStateMessage>, label: string): SettingsContext => ({
    client: { fleet: { subscribe: () => () => {}, usage: () => states } } as never,
    machines: [{ id: 'local', label, status: 'open' }] as never
  } as unknown as SettingsContext);

  it('renders signInAgainAgy and the Gemini logo when agy is expired (FR and EN)', () => {
    const states = new Map([['local', msg([h('claude', 'expired', null), h('agy', 'expired', null)])]]);

    const { rerender } = render(
      <LangProvider lang="fr">
        <AccountsRead ctx={makeCtx(states, 'Ce PC')} />
      </LangProvider>
    );
    const frList = screen.getByRole('list', { name: 'Comptes lus' });
    const frItems = within(frList).getAllByRole('listitem');
    expect(frItems).toHaveLength(2);
    expect(frItems[0]).toHaveTextContent('Reconnectez-vous dans Claude Code sur Ce PC.');
    expect(frItems[1]).toHaveTextContent('Antigravity CLI');
    expect(frItems[1]).toHaveTextContent('reconnexion nécessaire');
    expect(frItems[1]).toHaveTextContent('Lancez agy login sur Ce PC.');
    expect(frItems[1]!.querySelector('path[fill="#3186FF"]')).not.toBeNull();
    expect(frItems[1]!.querySelectorAll('linearGradient')).toHaveLength(3);

    rerender(
      <LangProvider lang="en">
        <AccountsRead ctx={makeCtx(states, 'This PC')} />
      </LangProvider>
    );
    const enList = screen.getByRole('list', { name: 'Accounts read' });
    const enItems = within(enList).getAllByRole('listitem');
    expect(enItems[0]).toHaveTextContent('Sign in again in Claude Code on This PC.');
    expect(enItems[1]).toHaveTextContent('Antigravity CLI');
    expect(enItems[1]).toHaveTextContent('sign-in needed');
    expect(enItems[1]).toHaveTextContent('Run agy login on This PC.');
  });
});
