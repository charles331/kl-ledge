// #217 and #164: Topologie and Missions read one queue; a task must be in the same state on both.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseBoardCards, type BoardDenied, type HumanAsk, type OpenRigState } from '@ledge/protocol';
import { createBoard, type BoardService } from '../src/daemon/openrigBoard.js';
import { createMap, type MapService } from '../src/daemon/openrigMap.js';
import { BACK, COORD, fakeRig, LEAD, node, PERSON, QA, rig, row, RUNNING, t, type Row } from './openrig-fixtures.js';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

const M1 = { tags: ['mission:M1'] };
const at = (hhmm: string) => Date.parse(t(hhmm));
/** The person's request, delegated by the lead to the back: the request's own row waits, the back's has the work. */
const delegated = (): Row[] => [
  row('req', PERSON, COORD, 'handed-off', '17:00', { ...M1, handedOffTo: 'lead' }),
  row('lead', COORD, LEAD, 'blocked', '17:05', { ...M1, handedOffFrom: 'req', blockedOn: 'back', claimedAt: t('17:06') }),
  row('back', LEAD, BACK, 'in-progress', '19:30', { ...M1, claimedAt: t('19:31'), tsUpdated: t('19:31') })
];
const question = (id: string, from: string, o: { permission?: true } = {}): { ask: HumanAsk; row: Row } => {
  const questions = [{ id: o.permission ? 'permission' : 'q1', question: 'On y va ?', options: [], answer: null }];
  return {
    ask: { id, kind: 'decision', alert: false, priority: 'routine', from: { seat: from, rig: 'ledge-dev', role: 'dev' }, summary: 'On y va ?', body: '', bodyTruncated: false, detail: null, evidenceRef: null, questions, createdAt: t('19:40'), updatedAt: t('19:40') },
    row: row(id, from, PERSON, 'pending', '19:40', { ...M1, humanIntent: 'decision', humanQuestions: questions })
  };
};

/** Both readers over one world, wired as the daemon wires them. */
function world(rows: Row[], asks: HumanAsk[] = []) {
  const dir = mkdtempSync(join(tmpdir(), 'ledge-both-')); dirs.push(dir);
  const w = { rows, asks, now: at('19:42'), activity: {} as Record<string, string>, denied: {} as Record<string, BoardDenied>, stopped: false };
  const n = (id: string, seat: string) => node(id, seat, w.activity[seat] ? { activity: w.activity[seat] } : {});
  const state = async (): Promise<OpenRigState> => ({ ...RUNNING, ...(w.stopped ? { daemon: { state: 'stopped' as const } } : {}), receiver: COORD, coordinator: { state: 'ready' }, rigs: [rig('ledge', [n('coord.agent', COORD)]), rig('ledge-dev', [n('pilot.lead', LEAD), n('dev.back', BACK), n('review.qa', QA)])] });
  const f = fakeRig({ rows: w.rows }), denied = (seat: string) => w.denied[seat];
  const map: MapService = createMap({ state, http: async (m, url, body) => (url.endsWith('/graph') ? { status: 200, json: { nodes: [], edges: [] } } : f.http(m, url, body)), path: join(dir, 'last-map.json'), now: () => w.now,
    cardOf: id => board.cardShowing(id), missionOf: id => { const on = board.cardShowing(id); return on === undefined ? undefined : board.missionOf(on); }, denied, acts: () => board.standing() });
  const board: BoardService = createBoard({ state: async () => map.saw(await state()), http: f.http, now: () => w.now, asks: async () => w.asks, journal: async () => [], seen: () => undefined, denied, workedAt: seat => map.workedAt(seat) });
  const taskOnMap = async (id: string) => { const r = await map.read(); if (!('map' in r)) throw new Error(r.error); return r.map.tasks.find(x => x.id === id)!; };
  return {
    w, board, map, taskOnMap, to: (hhmm: string) => { w.now = at(hhmm); },
    /** The mission's card, and one of its tasks as the map gives it. */
    async both(id = 'back') {
      const c = parseBoardCards((await board.read()).cards).find(x => x.id === 'req')!, k = await taskOnMap(id);
      expect(k.sent).toEqual(c.sent);
      return { board: c.kind, sent: c.sent?.what, map: k.kind, card: k.card };
    }
  };
}

describe('#217 #164 a task is in the same state on the map and on the board', () => {
  it('delegated: the row that has the work speaks; the request that waits on it is held by nothing of its own', async () => {
    const x = world(delegated());
    expect(await x.both()).toEqual({ board: 'working', sent: undefined, map: undefined, card: 'req' });
    expect(await x.taskOnMap('lead')).toMatchObject({ state: 'blocked', card: 'req' });
    expect((await x.taskOnMap('lead')).kind).toBeUndefined();
  });

  it('without activity, then woken: not let go on one while the other says the wake was sent; let go again after 15 min', async () => {
    const x = world(delegated()); x.to('19:50');
    expect(await x.both()).toEqual({ board: 'stalled', sent: undefined, map: 'stalled', card: 'req' });
    x.board.sent('back', 'woken'); x.to('19:51');
    expect(await x.both()).toEqual({ board: 'blocked', sent: 'woken', map: undefined, card: 'req' });
    x.to('20:05');
    expect(await x.both()).toEqual({ board: 'stalled', sent: undefined, map: 'stalled', card: 'req' });
  });

  it('the last map of a stopped OpenRig no longer says what was sent: nothing would ever end it', async () => {
    const x = world(delegated()); x.to('19:50');
    await x.board.read(); x.board.sent('back', 'woken');
    expect((await x.taskOnMap('back')).sent).toMatchObject({ what: 'woken' });
    x.w.stopped = true;
    const r = await x.map.read();
    if (!('map' in r)) throw new Error(r.error);
    expect(r.map).toMatchObject({ stale: true, tasks: [{ id: 'lead' }, { id: 'back' }] });
    expect(r.map.tasks.filter(k => k.sent)).toEqual([]);
  });

  it.each<[string, { permission?: true }]>([['a question', {}], ['a permission', { permission: true }]])('%s to the person, then answered and not resumed', async (_n, o) => {
    const q = question('ask', BACK, o), rows = delegated();
    if (!o.permission) rows[2] = { ...rows[2]!, state: 'blocked', blockedOn: 'ask' };
    const x = world([...rows, q.row], [q.ask]), kind = o.permission ? 'permission' : 'question';
    expect(await x.both()).toMatchObject({ board: kind, map: kind });
    expect((await x.taskOnMap('back')).since).toBe(at('19:40'));
    x.to('19:47'); x.board.sent('ask', 'answered');
    x.w.asks = []; x.w.rows.pop(); x.w.rows[2] = { ...x.w.rows[2]!, state: 'in-progress', blockedOn: null };
    x.to('19:50');
    expect(await x.both()).toMatchObject({ board: 'blocked', sent: 'answered', map: undefined });
  });

  it('a question that blocks no row, answered while its agent sits idle: the act is on the row it works on, everywhere', async () => {
    // The agent has another task in another mission: the answer is not for that one.
    const other = row('other', LEAD, BACK, 'in-progress', '18:00', { tags: ['mission:M2'], claimedAt: t('18:01'), tsUpdated: t('18:01') });
    const q = question('ask', BACK), x = world([...delegated(), other, q.row], [q.ask]);
    await x.board.read(); x.to('19:47'); x.board.sent('ask', 'answered'); x.w.asks = []; x.w.rows.pop(); x.to('19:50');
    expect(await x.both()).toEqual({ board: 'blocked', sent: 'answered', map: undefined, card: 'req' });
    expect(await x.taskOnMap('other')).toMatchObject({ kind: 'stalled' });
    expect((await x.board.detail('req')).tasks?.find(k => k.id === 'back')).toMatchObject({ state: 'waiting', kind: 'blocked', at: t('19:47') });
    x.to('20:03');
    expect(await x.both()).toMatchObject({ board: 'stalled', map: 'stalled' });
  });

  it('of two tasks let go, the one that was woken says it, the other does not; once its agent went back to work nothing does', async () => {
    const x = world([...delegated(), row('alone', LEAD, BACK, 'in-progress', '19:00', { claimedAt: t('19:01'), tsUpdated: t('19:01') })]); x.to('19:50');
    await x.board.read(); x.board.sent('back', 'woken'); x.to('19:51');
    expect((await x.taskOnMap('back')).sent).toEqual({ at: t('19:50'), seat: BACK, what: 'woken' });
    expect(await x.taskOnMap('alone')).toMatchObject({ kind: 'stalled' }); expect((await x.taskOnMap('alone')).sent).toBeUndefined();
    x.w.activity = { [BACK]: 'running' }; x.to('19:52'); await x.board.read();
    x.w.activity = {}; x.to('19:54'); await x.board.read();
    expect((await x.taskOnMap('back')).sent).toBeUndefined();
  });

  it('a permission known by its question alone, without the tag', async () => {
    const q = question('ask', BACK, { permission: true });
    expect(await world([...delegated(), q.row], [q.ask]).taskOnMap('ask')).toMatchObject({ kind: 'permission' });
  });

  it('a refusal of the auto mode, until the person sent the seat something', async () => {
    const x = world(delegated()); x.w.denied = { [BACK]: { tool: 'Bash', text: 'git push', at: t('19:41') } };
    expect(await x.both()).toMatchObject({ board: 'permission', map: 'permission' });
    x.to('19:43'); x.board.sentTo(BACK, 'allowed'); x.to('19:44');
    expect(await x.both()).toMatchObject({ board: 'blocked', sent: 'allowed', map: undefined });
  });

  it('an agent seen at work by either of the two reads is let go on neither', async () => {
    const x = world(delegated());
    x.w.activity = { [BACK]: 'running' }; await x.taskOnMap('back');
    x.w.activity = {}; x.to('19:50');
    expect(await x.both()).toMatchObject({ board: 'working', map: undefined });
    x.to('19:57');
    expect(await x.both()).toMatchObject({ board: 'stalled', map: 'stalled' });
    x.w.activity = { [BACK]: 'running' }; await x.board.read();
    x.w.activity = {}; x.to('20:10');
    expect(await x.both()).toMatchObject({ board: 'working', map: undefined });
  });
});

describe('#217 #164 the card the map names for a task', () => {
  const cardsOn = async (x: ReturnType<typeof world>) => { await x.board.read(); const r = await x.map.read(); return 'map' in r ? Object.fromEntries(r.map.tasks.map(k => [k.id, k.card])) : r; };

  it('is its mission\'s, whichever of its rows it is: not only the first nor the one that decides', async () => {
    const rows = [...delegated().map(r => (r.qitemId === 'back' ? { ...r, state: 'blocked', blockedOn: 'part' } : r)),
      row('part', BACK, QA, 'in-progress', '19:35', { ...M1, claimedAt: t('19:36') }), row('aside', LEAD, QA, 'pending', '19:20', M1)];
    const x = world(rows);
    expect(parseBoardCards((await x.board.read()).cards).map(c => [c.id, c.row])).toEqual([['req', 'part']]);
    expect(await cardsOn(x)).toEqual({ lead: 'req', back: 'req', part: 'req', aside: 'req' });
  });

  it('for a question or a permission to the person, the card that asks it; a gesture still cannot name it as a task', async () => {
    const q = question('ask', BACK, { permission: true });
    const x = world([...delegated(), { ...q.row, tags: ['runner-permission'] }], [q.ask]);
    expect((await cardsOn(x)) as object).toMatchObject({ back: 'req', ask: 'req' });
    expect(x.board.cardOf('ask')).toBeUndefined();
  });

  it('a task without a mission has a card of its own; the queue\'s own rows have none', async () => {
    const x = world([row('apart', LEAD, BACK, 'pending', '19:20'), row('qitem-recovery-1', LEAD, BACK, 'in-progress', '19:00')]);
    expect(await cardsOn(x)).toEqual({ apart: 'apart', 'qitem-recovery-1': undefined });
  });
});
