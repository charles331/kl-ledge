import { describe, expect, it } from 'vitest';
import type { BoardCard } from '@ledge/protocol';
import { ARCHIVE_DELAYS, boardColumns, delayOf, gesturesOf, lanesOf, lanesShown, replyModes, shownColumns } from '../../src/ide/openrig/missions/model';

const card = (id: string, o: Partial<BoardCard> = {}): BoardCard => ({ id, column: 'running', kind: 'working', since: '2026-12-21T10:00:00.000Z', title: id, asks: [], updates: 0, ...o });

describe('boardColumns', () => {
  it('puts each card in its column, À toi by urgency then the oldest first, the others by age', () => {
    const cards = [
      card('q-new', { column: 'mine', kind: 'question', since: '2026-12-21T10:05:00.000Z' }),
      card('q-old', { column: 'mine', kind: 'question', since: '2026-12-21T09:00:00.000Z' }),
      card('perm', { column: 'mine', kind: 'permission', since: '2026-12-21T10:10:00.000Z' }),
      card('run-new', { since: '2026-12-21T10:30:00.000Z' }),
      card('run-old', { since: '2026-12-21T08:00:00.000Z' }),
      card('held', { column: 'waiting', kind: 'held' }),
      card('done-old', { column: 'delivered', kind: 'delivered', since: '2026-12-20T10:00:00.000Z' }),
      card('done-new', { column: 'delivered', kind: 'delivered', since: '2026-12-21T10:00:00.000Z' })
    ];
    const cols = boardColumns(cards, false);
    expect(cols.mine.map(c => c.id)).toEqual(['perm', 'q-old', 'q-new']);
    expect(cols.waiting.map(c => c.id)).toEqual(['held']);
    expect(cols.running.map(c => c.id)).toEqual(['run-old', 'run-new']);
    // Delivered: the latest first.
    expect(cols.delivered.map(c => c.id)).toEqual(['done-new', 'done-old']);
  });
  it('an urgency given by the asks comes before the kind', () => {
    const cards = [card('a', { column: 'mine', kind: 'permission' }), card('b', { column: 'mine', kind: 'question' })];
    expect(boardColumns(cards, false, c => (c.id === 'b' ? 0 : 2)).mine.map(c => c.id)).toEqual(['b', 'a']);
  });
  it('« Masquer les livrées » empties the delivered column only', () => {
    const cols = boardColumns([card('d', { column: 'delivered', kind: 'delivered' }), card('r')], true);
    expect(cols.delivered).toEqual([]);
    expect(cols.running.map(c => c.id)).toEqual(['r']);
  });
  it('« Masquer les livrées » takes the « Livré » column away; off, the four are back', () => {
    expect(shownColumns(true)).toEqual(['mine', 'waiting', 'running']);
    expect(shownColumns(false)).toEqual(['mine', 'waiting', 'running', 'delivered']);
  });
});

describe('lanesOf', () => {
  it('the « Coordinateur » lane first (cards with no mission), then each mission, an unknown mission by its id', () => {
    const lanes = lanesOf([card('a'), card('b', { mission: 'm1' }), card('c', { mission: 'm9' })], [{ id: 'm1', title: 'Hold · lot 1' }]);
    expect(lanes.map(l => [l.id, l.title, l.cards.map(c => c.id)])).toEqual([[null, null, ['a']], ['m1', 'Hold · lot 1', ['b']], ['m9', 'm9', ['c']]]);
  });
  it('the « Coordinateur » lane is always there, empty or not', () => {
    expect(lanesOf([], []).map(l => l.id)).toEqual([null]);
  });
});

describe('replyModes', () => {
  it('« Répondre » only with an open ask; « Dire maintenant » only with a running holder', () => {
    expect(replyModes(card('q', { column: 'mine', kind: 'question', asks: ['ask-1'], holder: { seat: 'review@hold-dev' } }))).toEqual(['answer', 'comment', 'say_now', 'relaunch']);
    expect(replyModes(card('w', { holder: { seat: 'dev@x' } }))).toEqual(['comment', 'say_now', 'relaunch']);
    expect(replyModes(card('n', { column: 'waiting', kind: 'unclaimed' }))).toEqual(['comment']);
    expect(replyModes(card('d', { column: 'delivered', kind: 'delivered', holder: { seat: 'dev@x' } }))).toEqual(['comment', 'relaunch']);
  });
});

describe('gesturesOf', () => {
  it('each kind gets only the gestures OpenRig takes there; « Lever l\'attente » only on a held card', () => {
    const blocking = card('q', { column: 'mine', kind: 'question' });
    const of = (o: Partial<BoardCard>) => gesturesOf(card('x', { holder: { seat: 'dev@x' }, ...o }), [blocking]);
    expect(of({ column: 'mine', kind: 'question' })).toEqual([]);
    expect(of({ column: 'mine', kind: 'permission' })).toEqual([]);
    expect(of({ column: 'mine', kind: 'team_choice' })).toEqual([]);
    expect(of({ column: 'waiting', kind: 'blocked', waitsOn: { kind: 'row', text: 'q', qitemId: 'q' } })).toEqual(['goto', 'reassign', 'cancel']);
    expect(of({ column: 'waiting', kind: 'blocked', waitsOn: { kind: 'row', text: 'elsewhere', qitemId: 'nowhere' } })).toEqual(['reassign', 'cancel']);
    expect(of({ column: 'waiting', kind: 'held' })).toEqual(['resume']);
    expect(of({ column: 'waiting', kind: 'stalled' })).toEqual(['wake', 'reassign']);
    expect(of({ column: 'waiting', kind: 'unclaimed' })).toEqual(['wake', 'reassign']);
    expect(of({ kind: 'working' })).toEqual([]);
    expect(of({ column: 'delivered', kind: 'delivered' })).toEqual([]);
  });
  it('« Aller à ce qui bloque » finds a card through its asks too', () => {
    const holderOfAsk = card('chain', { column: 'mine', kind: 'question', asks: ['ask-7'] });
    expect(gesturesOf(card('x', { column: 'waiting', kind: 'blocked', waitsOn: { kind: 'row', text: '', qitemId: 'ask-7' } }), [holderOfAsk])[0]).toBe('goto');
  });
});

describe('the archive and the lanes (docs/mockups/ledge-openrig-board-archive.md)', () => {
  const missions = [{ id: 'm1', title: 'One' }, { id: 'm2', title: 'Two' }, { id: 'm3', title: 'Three' }];
  it('a mission with no card to show loses its band; « Coordinateur » always stays', () => {
    const cards = [card('a', { mission: 'm1' }), card('d', { mission: 'm2', column: 'delivered', kind: 'delivered' })];
    // m3 has no card at all; m2 only a delivered one.
    expect(lanesShown(lanesOf(cards, missions), false).map(l => l.id)).toEqual([null, 'm1', 'm2']);
    expect(lanesShown(lanesOf(cards, missions), true).map(l => l.id)).toEqual([null, 'm1']);
    expect(lanesShown(lanesOf([], missions), true).map(l => l.id)).toEqual([null]);
  });
  it('the delays: 12 h, 1 day, 3 days, 1 week; 1 day by default; an unknown value reads as the nearest', () => {
    expect(ARCHIVE_DELAYS.map(d => d.id)).toEqual(['12h', '1d', '3d', '7d']);
    expect(delayOf(undefined).id).toBe('1d');
    expect(delayOf(72 * 3_600_000).id).toBe('3d');
    expect(delayOf(2 * 3_600_000).id).toBe('12h');
    expect(delayOf(30 * 24 * 3_600_000).id).toBe('7d');
  });
});
