// « Rattacher à Ledge » in the TUI (docs/mockups/ledge-rattacher.html s9, complement ledge-rattacher-complement.md §1, §9).
import { afterEach, describe, expect, it } from 'vitest';
import type { ClientMessage, Session } from '@ledge/protocol';
import { adoptLine, aKey, resetAdoptForTests } from '../src/tui/adopt.js';
import { MESSAGES } from '../src/tui/i18n/lang.js';
import { mockupSessions, startTui } from './tui-fixture.js';
import { until } from './helpers.js';

afterEach(() => resetAdoptForTests());

const sent = <T extends ClientMessage['type']>(received: ClientMessage[], type: T) => received.filter((m): m is Extract<ClientMessage, { type: T }> => m.type === type);
const PANE = { pid: 4242, pidStart: 77, tmux: { socket: '/tmp/tmux-1000/default', pane: '%12' } };
/** Otto started outside Ledge, at rest, as its hook left it. */
const otto = (o: Partial<Session> = {}): Session[] => mockupSessions().map(s => (s.id === 'otto' ? { ...s, source: 'hook_only' as const, tmuxSession: null, state: 'idle' as const, pending: undefined, ...o }
  // Nothing else waits, so Otto is the one selected at start.
  : s.pending ? { ...s, state: 'idle' as const, pending: undefined } : s));
const start = (sessions: Session[]) => startTui({ sessions, daemonExtras: { adopt: true } });

describe('Rattacher à Ledge in the TUI', () => {
  it('in a tmux pane: a brings it in at once, no confirmation; the end is a toast', async () => {
    const tui = await start(otto({ where: PANE }));
    try {
      await tui.press('\r');
      await until(() => tui.frame().includes('a · Rattacher à Ledge'));
      await tui.press('a');
      await until(() => sent(tui.daemon.received, 'session.adopt').length === 1);
      expect(sent(tui.daemon.received, 'session.adopt')).toEqual([{ type: 'session.adopt', id: 'otto' }]);
      // A snapshot published while the link holds (review-qa): the toast is still this TUI's.
      tui.daemon.push({ type: 'snapshot', sessions: otto({ where: PANE }), daemon: tui.daemon.extras.daemon! });
      await new Promise(r => setTimeout(r, 100));
      tui.daemon.push({ type: 'session.adopted', id: 'otto', path: 'pane' });
      await until(() => tui.frame().includes('Otto est rattachée à Ledge.'));
    } finally { await tui.cleanup(); }
  });

  it('in a plain terminal: a asks on the bottom bar, esc leaves it, ↵ sends; c withdraws the wait', async () => {
    const tui = await start(otto({ where: { pid: 4242, pidStart: 77 } }));
    try {
      await tui.press('\r');
      await until(() => tui.frame().includes('a · Rattacher à Ledge'));
      await tui.press('a');
      await until(() => tui.frame().includes('Rattacher Otto ? Reprise dans Ledge à sa prochaine pause ; son terminal revient au shell.'));
      await tui.press('\u001B');
      await until(() => !tui.frame().includes('Rattacher Otto ?'));
      expect(sent(tui.daemon.received, 'session.adopt')).toEqual([]);
      await tui.press('a'); await until(() => tui.frame().includes('Rattacher Otto ?'));
      await tui.press('\r');
      await until(() => sent(tui.daemon.received, 'session.adopt').length === 1);
      tui.daemon.upsert({ ...otto({ where: { pid: 4242, pidStart: 77 } })[0]!, adopting: { step: 'waiting', path: 'resume', since: new Date().toISOString() } });
      await until(() => tui.frame().includes('rattachement : attend une pause de Otto'));
      await tui.press('c');
      await until(() => sent(tui.daemon.received, 'session.adopt').length === 2);
      expect(sent(tui.daemon.received, 'session.adopt')[1]).toEqual({ type: 'session.adopt', id: 'otto', cancel: true });
      tui.daemon.upsert(otto({ where: { pid: 4242, pidStart: 77 } })[0]!);
      tui.daemon.push({ type: 'error', id: 'otto', request: 'session.adopt', code: 'cancelled', message: 'cancelled while waiting' });
      await until(() => tui.frame().includes('Rattachement de Otto annulé : rien n’a changé.'));
    } finally { await tui.cleanup(); }
  });

  it('a failure is a red line under the crumb; pane_not_found offers Réessayer', async () => {
    const tui = await start(otto({ where: PANE }));
    try {
      await tui.press('\r');
      await until(() => tui.frame().includes('a · Rattacher à Ledge'));
      await tui.press('a');
      await until(() => sent(tui.daemon.received, 'session.adopt').length === 1);
      tui.daemon.push({ type: 'error', id: 'otto', request: 'session.adopt', code: 'pane_not_found', message: 'gone' });
      await until(() => tui.frame().includes('rattachement échoué : volet tmux introuvable'));
      expect(tui.frame()).toContain('a Réessayer');
      // A reconnection whose sessions show it moved on forgets it too (review-qa).
      tui.daemon.push({ type: 'snapshot', sessions: otto({ where: PANE, state: 'working' }), daemon: tui.daemon.extras.daemon! });
      await until(() => !tui.frame().includes('volet tmux introuvable'));
      tui.daemon.push({ type: 'snapshot', sessions: otto({ where: PANE }), daemon: tui.daemon.extras.daemon! });
      await until(() => tui.frame().includes('a · Rattacher à Ledge'));
      expect(tui.frame()).not.toContain('volet tmux introuvable');
      await tui.press('a');
      await until(() => sent(tui.daemon.received, 'session.adopt').length === 2);
      tui.daemon.push({ type: 'error', id: 'otto', request: 'session.adopt', code: 'pane_not_found', message: 'gone' });
      await until(() => tui.frame().includes('volet tmux introuvable'));
      // Once the session moves on, the failure is gone for good, even back in the state it had.
      tui.daemon.upsert(otto({ where: PANE, state: 'working' })[0]!);
      await until(() => !tui.frame().includes('volet tmux introuvable'));
      tui.daemon.upsert(otto({ where: PANE })[0]!);
      await until(() => tui.frame().includes('a · Rattacher à Ledge'));
      expect(tui.frame()).not.toContain('volet tmux introuvable');
    } finally { await tui.cleanup(); }
  });
});

describe('the TUI adoption, its rules', () => {
  const t = MESSAGES.fr;
  const s = (o: Partial<Session>): Session => ({ ...otto()[0]!, ...o });
  it('what a does follows the plan: none without the daemon, a confirmation on the plain terminal and on an ended session', () => {
    expect(aKey(s({ where: PANE }), null)).toBeNull();
    expect(aKey(s({ where: PANE }), 'pane')).toEqual({ kind: 'adopt', confirm: null });
    expect(aKey(s({}), 'resume')).toEqual({ kind: 'adopt', confirm: 'running' });
    expect(aKey(s({ state: 'exited' }), 'resume')).toEqual({ kind: 'adopt', confirm: 'ended' });
    expect(aKey(s({}), 'not_located')).toBeNull();
    expect(aKey(s({ adopting: { step: 'stopping', path: 'resume', since: '' } }), 'resume')).toEqual({ kind: 'busy' });
  });
  it('the ↪ line: the step in yellow, an unknown place in red', () => {
    expect(adoptLine(s({ adopting: { step: 'resuming', path: 'resume', since: '' } }), 'resume', t)?.text).toBe('rattachement : reprise dans Ledge…');
    expect(adoptLine(s({}), 'not_located', t)?.text).toBe('rattachement impossible : Ledge ne sait pas où elle tourne');
    expect(adoptLine(s({ where: PANE }), 'pane', t)).toBeNull();
  });
});
