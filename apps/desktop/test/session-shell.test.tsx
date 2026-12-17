import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { DaemonClient } from '@ledge/fleet';
import type { Session, ShellItem, ThreadItem } from '@ledge/protocol';
import { fakeSession, T0 } from '@ledge/fleet/test/mockDaemon';
import { LangProvider } from '../src/i18n/lang';
import { exchanges } from '../src/session/exchanges';
import { Thread } from '../src/session/Thread';

// The shell card (docs/mockups/ledge-shell-mode.html, note §2): a command the person ran with « ! », on their side, read as a terminal.

const at = (s: number) => new Date(Date.parse(T0) + s * 1000).toISOString();
const client = {
  send: () => {}, onMessage: () => () => {},
  fleet: { machines: () => [{ id: 'local', daemon: { version: '1', install: 'npm', systemd: true } }], subscribe: () => () => {}, contextNear: () => 0.8 }
} as unknown as DaemonClient;

const shell = (extra: Partial<ShellItem> = {}): ShellItem =>
  ({ kind: 'shell', id: 's1', at: at(0), turn: 2, command: 'git status --short', status: 'success', ...extra });

function shown(items: ThreadItem[], { lang = 'en', extra = {} }: { lang?: 'en' | 'fr'; extra?: Partial<Session> } = {}) {
  const session = fakeSession('rex', { name: 'Rex', cwd: '/w/ledge', state: 'idle', ...extra });
  render(
    <LangProvider lang={lang}>
      <Thread client={client} session={session} helper={null} items={items} xs={exchanges(items)} now={Date.parse(T0) + 60_000} unread={null} since=""
        dispatch={() => {}} flash={null} onChange={() => {}} onDocument={() => {}} planOpen={null} onPlan={() => {}} convOpen={null} onTerminal={() => {}} />
    </LangProvider>
  );
  return userEvent.setup();
}
const card = () => document.querySelector<HTMLElement>('.cw-shell-row')!;
const out = () => card().querySelector<HTMLElement>('.cw-shell-out')!;
const lines = (n: number, p = 'line') => Array.from({ length: n }, (_, i) => `${p} ${i + 1}`).join('\n');

afterEach(cleanup);

describe('the shell card', () => {
  it('on the person\'s side: the tag, « $ command », the output under a rule, then the time and the duration', () => {
    shown([shell({ exitCode: 0, durationMs: 40, output: ' M a.ts\n?? b.ts\n' })]);
    expect(card()).toHaveClass('cw-you');
    expect(card()).not.toHaveClass('failed');
    expect(card().querySelector('.cw-shell-cmd')).toHaveTextContent(/^shell\$ git status --short$/);
    expect(out().tagName).toBe('PRE');
    expect(out().textContent).toBe(' M a.ts\n?? b.ts\n');
    expect(out().querySelector('.err')).toBeNull();
    expect(card().querySelector('.cw-time')!.textContent).toMatch(/ · 0\.0 s$/);
    expect(card().querySelector('.cw-shell-code')).toBeNull();
  });

  it('a failure with its code: the code in red between the time and the duration, stderr in red after the output', () => {
    shown([shell({ status: 'failed', exitCode: 2, durationMs: 6900, output: '> tsc --noEmit', stderr: 'error TS2345\nELIFECYCLE' })]);
    expect(card()).toHaveClass('failed');
    expect([...out().children].map(s => [s.textContent, s.className])).toEqual([['> tsc --noEmit\n', ''], ['error TS2345\n', 'err'], ['ELIFECYCLE\n', 'err']]);
    expect(card().querySelector('.cw-time')!.textContent).toMatch(/ · exit 2 · 6\.9 s$/);
  });

  it('Claude gives no code: stderr alone in red, no code, no red border, no failure sign, even marked failed (« 1a »)', () => {
    for (const status of ['success', 'failed'] as const) {
      shown([shell({ command: 'ls /nope', status, durationMs: 40, stderr: 'ls: cannot access \'/nope\'' })]);
      expect(card(), status).not.toHaveClass('failed');
      expect(out().querySelector('.err')).toHaveTextContent('ls: cannot access');
      expect(card().querySelector('.cw-shell-code')).toBeNull();
      expect(card().querySelector('.cw-time')!.textContent).toMatch(/^\d\d:\d\d · 0\.0 s$/);
      cleanup();
    }
  });

  it('only the last 8 lines; « N lines above » unfolds the rest and « Fold » folds it back', async () => {
    const user = shown([shell({ output: lines(15) })]);
    expect(out().textContent!.trim().split('\n')).toEqual(lines(15).split('\n').slice(7));
    const more = screen.getByRole('button', { name: '7 lines above' });
    expect(more).toHaveAttribute('aria-expanded', 'false');
    await user.click(more);
    expect(out().textContent!.trim().split('\n')).toHaveLength(15);
    await user.click(screen.getByRole('button', { name: 'Fold' }));
    expect(out().textContent!.trim().split('\n')).toHaveLength(8);
    expect(screen.getByRole('button', { name: '7 lines above' })).toHaveAttribute('aria-expanded', 'false');
  });

  it('8 lines show whole, without « lines above »; the output\'s last newline is no line', () => {
    shown([shell({ output: `${lines(8)}\n` })]);
    expect(out().textContent!.trim().split('\n')).toHaveLength(8);
    expect(card().querySelector('.cw-shell-more')).toBeNull();
  });

  it('running: a spinner and « Running… » for its output, and the thread\'s foot does not say the agent thinks', () => {
    shown([shell({ status: 'running' })], { extra: { state: 'working' } });
    expect(out()).toHaveTextContent('Running…');
    expect(out().querySelector('.spin, [class*="spin"]')).not.toBeNull();
    expect(screen.queryByText(/Rex is thinking/)).toBeNull();
    expect(card().querySelector('.cw-time')!.textContent).not.toContain('·');
  });

  it('a command that printed nothing reads « No output »', () => {
    shown([shell({ exitCode: 0, durationMs: 20 })]);
    expect(out()).toHaveTextContent('No output');
  });

  it('in French', async () => {
    const user = shown([shell({ status: 'failed', exitCode: 2, durationMs: 6900, output: lines(10) })], { lang: 'fr' });
    expect(card().querySelector('.cw-time')!.textContent).toMatch(/ · code 2 · 6,9 s$/);
    await user.click(screen.getByRole('button', { name: '2 lignes au-dessus' }));
    expect(screen.getByRole('button', { name: 'Replier' })).toBeInTheDocument();
    cleanup();
    shown([shell({ status: 'running' })], { lang: 'fr', extra: { state: 'working' } });
    expect(out()).toHaveTextContent('En cours…');
    cleanup();
    shown([shell()], { lang: 'fr' });
    expect(out()).toHaveTextContent('Aucune sortie');
  });

  it('the reply it caused follows it in the same exchange', () => {
    shown([shell({ exitCode: 0, output: 'ok' }), { kind: 'reply', id: 'r2', at: at(4), turn: 2, text: 'The tree is clean.' }]);
    const turn = card().closest('ol, ul')!;
    expect(turn.textContent).toContain('The tree is clean.');
    const all = [...document.querySelectorAll<HTMLElement>('li')];
    expect(all.indexOf(card())).toBeLessThan(all.findIndex(li => li.textContent?.includes('The tree is clean.') && !li.contains(card())));
  });
});
