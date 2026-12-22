import { describe, expect, it } from 'vitest';
import { BoardCardSchema, type BoardCard } from '@ledge/protocol';
import { groupByMission, type ChainCard } from '../src/daemon/openrigMissionCards.js';
import { COORD, LEAD, PERSON, t } from './openrig-fixtures.js';

/** One chain's card, as the board builds it; open unless it is in « Livré ». */
const chain = (id: string, over: Partial<BoardCard> = {}, extra: Partial<ChainCard> = {}): ChainCard => {
  const card: BoardCard = { id, column: 'running', kind: 'working', since: t('10:00'), title: `Titre ${id}`, asks: [], updates: 0, mission: 'M1', holder: { seat: `${id}@ledge-dev` }, ...over };
  return { card, ids: new Set([id]), row: `${id}-row`, open: card.column !== 'delivered', ...extra };
};
const done = (id: string, since: string, over: Partial<BoardCard> = {}, extra: Partial<ChainCard> = {}) => chain(id, { column: 'delivered', kind: 'delivered', since, ...over }, extra);
const request = (id: string, at: string, to = COORD): Pick<ChainCard, 'request'> => ({ request: { id, title: `Demande ${id}`, to, at } });
const none: ReadonlyMap<string, { id: string; title: string; to?: string }> = new Map();
const one = (members: ChainCard[], titles = none): BoardCard => {
  const groups = groupByMission(members, titles);
  expect(groups).toHaveLength(1);
  expect(groups[0]!.members).toEqual(members);
  expect(() => BoardCardSchema.parse(groups[0]!.card)).not.toThrow();
  return groups[0]!.card;
};

describe('#217 groupByMission: which card', () => {
  it('chains of one mission are one card, with every member\'s rows; another mission, or none, is another card', () => {
    const groups = groupByMission([chain('a', {}, { ids: new Set(['a', 'a2']) }), chain('x', { mission: 'M2' }), chain('b'), chain('alone', { mission: undefined })], none);
    expect(groups.map(g => [g.card.id, [...g.ids], g.members.map(m => m.card.id)])).toEqual([
      ['mission:M1', ['a', 'a2', 'b'], ['a', 'b']], ['mission:M2', ['x'], ['x']], ['alone', ['alone'], ['alone']]
    ]);
  });

  it('the first request gives the id, the title and the lead, a later one joins it', () => {
    const c = one([chain('sub'), chain('r2', {}, request('r2', t('11:00'), LEAD)), chain('r1', {}, request('r1', t('09:00')))]);
    expect(c).toMatchObject({ id: 'r1', title: 'Demande r1', lead: COORD, mission: 'M1' });
  });

  it('without a request: `mission:<id>`, titled by the mission\'s id, no lead', () => {
    const c = one([chain('sub')]);
    expect(c).toMatchObject({ id: 'mission:M1', title: 'M1' });
    expect(c.lead).toBeUndefined();
  });

  it('without a request, takes the title of the task it was made from; a request still wins', () => {
    const tasks = new Map([['M1', 'La tâche']]);
    expect(groupByMission([chain('sub')], none, tasks)[0]!.card).toMatchObject({ id: 'mission:M1', title: 'La tâche' });
    expect(groupByMission([chain('r1', {}, request('r1', t('09:00')))], none, tasks)[0]!.card).toMatchObject({ id: 'r1', title: 'Demande r1' });
  });

  it('a request known from an earlier read still names the mission, even next to a later one', () => {
    const titles = new Map([['M1', { id: 'r0', title: 'La demande', to: LEAD }]]);
    expect(one([chain('sub')], titles)).toMatchObject({ id: 'r0', title: 'La demande', lead: LEAD });
    expect(one([chain('r2', {}, request('r2', t('11:00')))], titles)).toMatchObject({ id: 'r0', title: 'La demande', lead: LEAD });
  });

  it('a chain with no mission keeps its card and gains its row, and its lead when the person started it', () => {
    const alone = chain('alone', { mission: undefined, partial: true, column: 'delivered', kind: 'delivered' }, request('alone', t('09:00'), LEAD));
    expect(one([alone])).toEqual({ ...alone.card, row: 'alone-row', lead: LEAD });
    expect(one([chain('l', { mission: undefined, loose: true })])).toMatchObject({ id: 'l', loose: true, row: 'l-row' });
  });
});

describe('#217 groupByMission: the column and the member that decides it', () => {
  it('one member waits on the person: « À toi », by the one waiting longest', () => {
    const q = (id: string, since: string) => chain(id, { column: 'mine', kind: 'question', since, asks: [`ask-${id}`], waitsOn: { kind: 'question', text: `? ${id}`, qitemId: `ask-${id}` } });
    const c = one([chain('run'), q('late', t('12:00')), q('early', t('11:00'))]);
    expect(c).toMatchObject({ column: 'mine', kind: 'question', since: t('11:00'), row: 'early-row', waitsOn: { text: '? early' }, holder: { seat: 'early@ledge-dev' }, asks: ['ask-early', 'ask-late'] });
  });

  it('one member at work and another blocked: « En cours », by the latest at work', () => {
    const c = one([chain('w1', { since: t('10:00') }), chain('b', { column: 'waiting', kind: 'blocked', since: t('12:00') }), chain('w2', { since: t('11:00') })]);
    expect(c).toMatchObject({ column: 'running', kind: 'working', since: t('11:00'), row: 'w2-row' });
    expect(c.waitsOn).toBeUndefined();
  });

  it('all waiting: the most pressing reason speaks (stalled, unclaimed, blocked, held), then the oldest', () => {
    const w = (id: string, kind: BoardCard['kind'], since: string) => chain(id, { column: 'waiting', kind, since, ...(kind === 'stalled' ? { stalledSince: since } : {}) });
    const held = w('h', 'held', t('01:00')), blocked = w('b', 'blocked', t('02:00')), unclaimed = w('u', 'unclaimed', t('03:00')), late = w('s2', 'stalled', t('05:00')), stalled = w('s1', 'stalled', t('04:00'));
    expect(one([held, blocked, unclaimed, late, stalled])).toMatchObject({ column: 'waiting', kind: 'stalled', row: 's1-row', stalledSince: t('04:00') });
    expect(one([held, blocked, unclaimed])).toMatchObject({ kind: 'unclaimed', row: 'u-row' });
    expect(one([held, blocked])).toMatchObject({ kind: 'blocked', row: 'b-row' });
    expect(one([held, blocked]).stalledSince).toBeUndefined();
  });

  it('the request done with a task still open is not delivered, and keeps the request\'s title', () => {
    const c = one([done('r1', t('11:00'), {}, request('r1', t('09:00'))), chain('sub', { column: 'waiting', kind: 'held' })]);
    expect(c).toMatchObject({ id: 'r1', title: 'Demande r1', column: 'waiting', kind: 'held', row: 'sub-row' });
  });

  it('every member ended: « Livré », by the request; without one, by the last to end', () => {
    const sub = done('sub', t('12:00'));
    expect(one([sub, done('r1', t('11:00'), { kind: 'canceled' }, request('r1', t('09:00')))])).toMatchObject({ id: 'r1', column: 'delivered', kind: 'canceled', since: t('11:00'), row: 'r1-row' });
    expect(one([sub, done('old', t('10:00'))])).toMatchObject({ column: 'delivered', since: t('12:00'), row: 'sub-row' });
  });

  it('a mission read in part is never delivered: it waits, « Bloquée »; an open one says partial and keeps its column', () => {
    expect(one([done('r1', t('11:00'), {}, request('r1', t('09:00'))), done('sub', t('12:00'), { partial: true })])).toMatchObject({ column: 'waiting', kind: 'blocked', partial: true });
    expect(one([chain('a', { partial: true }), done('b', t('12:00'))])).toMatchObject({ column: 'running', kind: 'working', partial: true });
  });

  it('an ask two members share is listed once', () => {
    const c = one([chain('a', { asks: ['k'], column: 'mine', kind: 'question' }), chain('b', { asks: ['k'], column: 'mine', kind: 'question' })]);
    expect(c).toMatchObject({ asks: ['k'] });
  });

  it('a hidden member still open keeps the mission open, and speaks only when no other does', () => {
    const inside = chain('in', { since: t('12:00') }, { hidden: true });
    expect(one([done('r1', t('11:00'), {}, request('r1', t('09:00'))), inside])).toMatchObject({ id: 'r1', column: 'running', row: 'in-row' });
    expect(one([inside, chain('w', { column: 'waiting', kind: 'held' })])).toMatchObject({ column: 'waiting', kind: 'held', row: 'w-row' });
  });
});
