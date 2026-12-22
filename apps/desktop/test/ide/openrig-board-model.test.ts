import { describe, expect, it } from 'vitest';
import type { BoardCard } from '@ledge/protocol';
import { ARCHIVE_DELAYS, boardColumns, cardMoved, delayOf, eventsOf, gesturesOf, keepAttaching, replyModes, shownColumns } from '../../src/ide/openrig/missions/model';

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

describe('keepAttaching (#217)', () => {
  const missions = [{ id: 'm1', title: 'Export CSV' }];
  const form = { machine: 'local', id: 't1', choice: 'm1', busy: false, error: null };
  it('a board read keeps the form and its choice, wherever the card went', () => {
    expect(keepAttaching(form, [card('t1', { loose: true, column: 'waiting', kind: 'stalled' })], missions)).toBe(form);
    const fresh = { ...form, choice: '+' };
    expect(keepAttaching(fresh, [card('t1', { loose: true })], [])).toBe(fresh);
  });
  it('a card gone, or no longer without a mission, closes it', () => {
    expect(keepAttaching(form, [], missions)).toBeNull();
    expect(keepAttaching(form, [card('t1', { mission: 'm1' })], missions)).toBeNull();
    expect(keepAttaching(null, [card('t1', { loose: true })], missions)).toBeNull();
  });
  it('a chosen mission that left the list is chosen no more', () => {
    expect(keepAttaching(form, [card('t1', { loose: true })], [{ id: 'm2' }])).toEqual({ ...form, choice: '' });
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

describe('the archive (docs/mockups/ledge-openrig-board-archive.md)', () => {
  it('the delays: 12 h, 1 day, 3 days, 1 week; 1 day by default; an unknown value reads as the nearest', () => {
    expect(ARCHIVE_DELAYS.map(d => d.id)).toEqual(['12h', '1d', '3d', '7d']);
    expect(delayOf(undefined).id).toBe('1d');
    expect(delayOf(72 * 3_600_000).id).toBe('3d');
    expect(delayOf(2 * 3_600_000).id).toBe('12h');
    expect(delayOf(30 * 24 * 3_600_000).id).toBe('7d');
  });
});

describe('the history of a card (#217)', () => {
  const at = (min: number) => `2026-12-22T10:${String(min).padStart(2, '0')}:00.000Z`;
  it('newest first; two rows given in the same instant keep their own title, a row before what is said on it', () => {
    const got = eventsOf({
      thread: [{ at: at(1), by: 'lead@x', text: 'Un', kind: 'handoff' }, { at: at(1), by: 'lead@x', text: 'Deux', kind: 'handoff' }, { at: at(1), by: 'a@x', text: 'Pris', kind: 'note' }],
      history: [{ at: at(0), from: 'ledge@external', to: 'lead@x', state: 'done' }, { at: at(1), from: 'lead@x', to: 'a@x', state: 'done' }, { at: at(1), from: 'lead@x', to: 'b@x', state: 'pending' }]
    }, 'Racine');
    expect(got.map(e => (e.kind === 'handoff' ? `${e.title} → ${e.to}` : 'text' in e ? e.text : ''))).toEqual(['Pris', 'Deux → b@x', 'Un → a@x', 'Racine → lead@x']);
  });
  it('a title no row takes is still shown, a row no title names has none', () => {
    const got = eventsOf({ thread: [{ at: at(3), by: 'lead@x', text: 'Seul', kind: 'handoff' }], history: [{ at: at(0), from: 'a@x', to: 'b@x', state: 'done' }, { at: at(1), from: 'b@x', to: 'c@x', state: 'done' }] });
    expect(got).toEqual([{ at: at(3), by: 'lead@x', kind: 'handoff', title: 'Seul' }, expect.objectContaining({ to: 'c@x', title: undefined }), expect.objectContaining({ to: 'b@x', title: undefined })]);
  });
  it('a card moved when anything but its seen updates changed', () => {
    const c = { id: 'a', column: 'running', kind: 'working', since: at(0), title: 'A', asks: [], updates: 2 } as BoardCard;
    expect(cardMoved(c, { ...c, updates: 0 })).toBe(false);
    expect(cardMoved(c, { ...c, updates: 3 })).toBe(true);
    expect(cardMoved(c, { ...c, updates: 0, kind: 'stalled' })).toBe(true);
    expect(cardMoved(c, { ...c, stamp: 's1' })).toBe(true);
    // What the seat is doing right now is not in the detail; who holds the card is.
    const held = { ...c, holder: { seat: 'a@x', activity: 'running', step: 'dev' } };
    expect(cardMoved(held, { ...held, holder: { seat: 'a@x', activity: 'idle' } })).toBe(false);
    expect(cardMoved(held, { ...held, holder: { seat: 'b@x', activity: 'running', step: 'dev' } })).toBe(true);
  });
});
