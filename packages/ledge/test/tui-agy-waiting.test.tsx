import { describe, expect, it } from 'vitest';
import { fakeSession } from '@ledge/fleet/test/mockDaemon';
import type { Pending, Session } from '@ledge/protocol';
import { fr } from '../src/tui/i18n/fr.js';
import { answerFor } from '../src/tui/model/pending.js';
import { asked } from '../src/tui/notify.js';
import { until } from './helpers.js';
import { mockupSessions, startTui } from './tui-fixture.js';

const unread = (text: string, asks: 'permission' | 'question' = 'permission'): Pending => ({ kind: 'question', text, source: 'pane', noAlways: true, noNote: true, terminal: { why: 'unread', asks, alert: 'a1' } });
const cut: Pending = { kind: 'permission', text: 'date +%Y\necho 1\n⋯ (26 lines hidden)', tool: 'Bash', source: 'pane', terminal: { why: 'cut', asks: 'permission', hidden: 26 } };
const agy = (pending: Pending): Session => fakeSession('nova', { name: 'Nova', tool: 'agy', cwd: '/w/ledge', repo: 'ledge', repoPath: '/w/ledge', project: 'ledge', state: pending.terminal!.asks === 'question' ? 'waiting_input' : 'waiting_permission', pending, startedAt: '2026-10-09T15:00:00.000Z' });
const open = async (pending: Pending) => {
  const tui = await startTui({ sessions: [agy(pending), ...mockupSessions().filter(s => s.id !== 'nova')] });
  await tui.resize(140, 40);
  for (let i = 0; i < 6 && !/NOVA · /.test(tui.frame()); i++) await tui.press('\t');
  return tui;
};

/** docs/mockups/ledge-agy-waiting.html, « ledge tui ». */
describe('tui: a request of agy’s that Ledge did not read whole', () => {
  it('no key allows it: n refuses a cut command only, x hides an unread alert only', () => {
    for (const k of ['y', 'A', 'M', '1', 'n']) expect(answerFor(agy(unread('Approve X')), k)).toEqual({ kind: 'refused', why: 'inTerminal' });
    expect(answerFor(agy(unread('Approve X')), 'x')).toEqual({ kind: 'hide' });
    expect(answerFor(agy(cut), 'n')).toEqual({ kind: 'decide', decision: 'deny' });
    expect(answerFor(agy(cut), 'y')).toEqual({ kind: 'refused', why: 'inTerminal' });
    expect(answerFor(agy(cut), 'x')).toBeNull();
    expect(answerFor({ ...agy(unread('X')), offline: true }, 'x')).toEqual({ kind: 'refused', why: 'offline' });
  });

  it('a notification ends before its colon when agy announced nothing', () => {
    const was = new Map([['nova', { ...agy(unread('')), state: 'working' as const, pending: undefined }]]);
    expect(asked(was, [agy(unread(''))], fr.notify)).toEqual(['Nova attend ton accord']);
  });

  it('the overview and the session say what was read and why; y sends nothing and says so, x hides', async () => {
    const tui = await open(unread('Approve McpTool: search'));
    try {
      await until(() => tui.frame().includes('Nova attend votre accord'));
      expect(tui.frame()).toContain('Ledge n’a pas pu lire toute la demande. Répondez dans le terminal.');
      await tui.press('\r');
      await until(() => tui.frame().includes('VOTRE ACCORD · DEPUIS'));
      const f = tui.frame();
      expect(f).toContain('agy annonce : Approve McpTool: search');
      expect(f).toMatch(/Ouvrir le terminal +a/);
      expect(f).toMatch(/Masquer +x/);
      expect(f).not.toMatch(/Autoriser|Refuser/);
      // The owner kept these seven (2026-12-27): the terminal first, then what helps to understand the request; the help ends every bar.
      expect(f.split('\n').at(-1)!.replace(/ +/g, ' ').trim()).toBe('esc retour t terminal a attacher (tmux) j k défiler espace déplier d diffs i interrompre ? aide');
      for (const k of ['y', '1', 'n']) await tui.press(k);
      await tui.press('r');
      await until(() => tui.frame().includes('Répondez à Nova dans son terminal : a pour l’ouvrir.'));
      await tui.press('x');
      await until(() => tui.daemon.received.some(m => m.type === 'session.alert.hide'));
      expect(tui.daemon.received.filter(m => m.type === 'session.alert.hide')).toEqual([{ type: 'session.alert.hide', id: 'nova', alert: 'a1' }]);
      expect(tui.daemon.received.filter(m => m.type === 'session.decide' || m.type === 'session.reply')).toEqual([]);
    } finally { await tui.cleanup(); }
  });

  it('a cut command keeps its lines and the gap, and n refuses it', async () => {
    const tui = await open(cut);
    try {
      await tui.press('\r');
      await until(() => tui.frame().includes('⋯ 26 lignes cachées'));
      const f = tui.frame();
      expect(f).toContain('  date +%Y');
      expect(f).toContain('agy cache 26 lignes de cette commande.');
      expect(f).toMatch(/Refuser +n/);
      expect(f).not.toMatch(/Masquer|Autoriser/);
      await tui.press('n');
      await until(() => tui.daemon.received.some(m => m.type === 'session.decide'));
      expect(tui.daemon.received.find(m => m.type === 'session.decide')).toMatchObject({ decision: 'deny' });
    } finally { await tui.cleanup(); }
  });

  it('the overview keeps the whole reason and the gap of a command cut as agy cuts it: four lines, then the mark', async () => {
    const tui = await open({ ...cut, text: 'date +%Y\necho 1\necho 2\necho 3\n⋯ (26 lines hidden)' });
    try {
      await until(() => tui.frame().includes('agy cache 26 lignes'));
      const said = () => tui.frame().split('\n').map(l => l.split('│').at(-2)?.trim() ?? '').join(' ');
      expect(said()).toContain('Lisez-la en entier dans le terminal avant de l’autoriser.');
      expect(said()).toContain('echo 3 ⋯ 26 lignes cachées');
      expect(said()).not.toContain('… +');
    } finally { await tui.cleanup(); }
  });

  it('a longer cut command drops lines, never the gap', async () => {
    const tui = await open({ ...cut, text: `${Array.from({ length: 40 }, (_, i) => `echo ${i}`).join('\n')}\n⋯ (26 lines hidden)` });
    try {
      await until(() => tui.frame().includes('⋯ 26 lignes cachées'));
      expect(tui.frame()).toContain('… +37');
    } finally { await tui.cleanup(); }
  });

  it('a long cut command on a small terminal keeps the reason and the keys on screen', async () => {
    const tui = await open({ ...cut, text: `${Array.from({ length: 40 }, (_, i) => `echo ${i}`).join('\n')}\n⋯ (26 lines hidden)` });
    try {
      await tui.resize(100, 24);
      await tui.press('\r');
      await until(() => tui.frame().includes('agy cache 26 lignes'));
      expect(tui.frame()).toMatch(/… \+\d+/);
      expect(tui.frame()).toMatch(/Ouvrir le terminal +a/);
      expect(tui.frame().split('\n').length).toBeLessThanOrEqual(24);
    } finally { await tui.cleanup(); }
  });
});
