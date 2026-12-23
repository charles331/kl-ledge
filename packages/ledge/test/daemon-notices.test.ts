// The island's notices and the urgent asks' push, the daemon's own (#40, D11): pure, operator or not.
import { describe, it, expect } from 'vitest';
import { OperatorNoticeSchema, PushPayloadSchema, ServerMessageSchema, type BoardCard, type HumanAsk, type Task } from '@ledge/protocol';
import { createAskWatch, createNoticeFeed, noticesOf } from '../src/daemon/notices.js';
import { boardPushPayload, createBoardWatch, EVENING_HOUR, told } from '../src/daemon/boardNotices.js';
import type { GateEnvelope } from '../src/daemon/openrigGate.js';
import { createResultWatch, seeNews } from '../src/daemon/boardResults.js';
import { readSeen } from '../src/daemon/boardSeen.js';
import { until } from './helpers.js';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const T = (m: number): string => new Date(Date.UTC(2026, 10, 13, 10, m)).toISOString();
const ask = (id: string, over: Partial<HumanAsk> = {}): HumanAsk => ({
  id, kind: 'decision', alert: false, priority: 'routine', from: { seat: 'max', rig: 'kernel', role: null }, summary: 'Which team?', body: '', bodyTruncated: false, detail: null,
  evidenceRef: null, createdAt: T(0), updatedAt: T(0),
  questions: [{ id: 'k', question: 'Which?', options: ['a', 'b', 'c', 'd'].map(o => ({ id: o, label: o.toUpperCase(), recommended: false })), answer: null }], ...over
});
const task = (id: string, over: Partial<Task> = {}): Task => ({ id, title: 'Fusionner #309 ?', giver: 's1', giverName: 'Nova', owner: 'ledge', ownerName: 'Ledge', state: 'given', at: T(4), updatedAt: T(4), log: [], ...over } as Task);

describe('noticesOf', () => {
  it('an open decision put to Ledge is a notice at once, a proposal or a closed one is not', () => {
    const n = noticesOf([], [task('t1'), task('t2', { state: 'done' }), task('t3', { brain: { note: 'n' } } as Partial<Task>), task('t4', { owner: 'other' })]);
    expect(n).toEqual([{ id: 'decision:t1', kind: 'decision', text: 'Fusionner #309 ?', who: 'Nova', priority: 'routine', at: T(4) }]);
  });

  it('#162: every rig question not settled, routine too (« tout de suite »), but not an update; with its qitem and the first open question\'s three options', () => {
    const n = noticesOf([ask('r1'), ask('r2', { priority: 'urgent' }), ask('r3', { priority: 'critical', from: { seat: 'max', rig: null, role: null } }), ask('r7', { kind: 'update' })]);
    expect(n.map(x => x.id)).toEqual(['rig.ask:r1', 'rig.ask:r2', 'rig.ask:r3']);
    expect(n[0]).toMatchObject({ priority: 'routine', qitem: 'r1' });
    n.shift();
    expect(noticesOf([])).toEqual([]);
    expect(n[0]).toEqual({ id: 'rig.ask:r2', kind: 'rig.ask', text: 'Which team?', who: 'max', rig: 'kernel', qitem: 'r2', priority: 'urgent', at: T(0),
      options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }, { id: 'c', label: 'C' }], questionId: 'k' });
    expect(n[1]).not.toHaveProperty('rig');
    const answered = ask('r4', { priority: 'urgent', questions: [{ id: 'k', question: '?', options: [], answer: { kind: 'option', id: 'a' } }] });
    expect(noticesOf([answered])).toEqual([]);
  });

  it('the options are the first open question\'s, named by its questionId; an ask without options has neither', () => {
    const two = ask('r5', { priority: 'urgent', questions: [
      { id: 'k1', question: '?', options: [{ id: 'x', label: 'X', recommended: false }], answer: { kind: 'option', id: 'x' } },
      { id: 'k2', question: '?', options: [{ id: 'y', label: 'Y', recommended: true }], answer: null }
    ] });
    expect(noticesOf([two])[0]).toMatchObject({ options: [{ id: 'y', label: 'Y' }], questionId: 'k2' });
    const bare = noticesOf([ask('r6', { priority: 'urgent', questions: [] })])[0]!;
    expect(bare).not.toHaveProperty('options');
    expect(bare).not.toHaveProperty('questionId');
  });

  it('without the operator an ask carries no qid; with it, the qid of the point holding it', () => {
    const asks = [ask('r1', { priority: 'urgent' }), ask('r2', { priority: 'urgent' })];
    expect(noticesOf(asks).every(n => !('qid' in n))).toBe(true);
    const n = noticesOf(asks, [], id => (id === 'r1' ? 'q2' : undefined));
    expect(n.find(x => x.id === 'rig.ask:r1')).toMatchObject({ qid: 'q2', qitem: 'r1' });
    expect(n.find(x => x.id === 'rig.ask:r2')).not.toHaveProperty('qid');
  });

  it('an ask with an unreadable createdAt takes its updatedAt, else a fixed time, so two calls agree', () => {
    const a = ask('r1', { priority: 'urgent', createdAt: 'x', updatedAt: T(4) });
    expect(noticesOf([a])[0]!.at).toBe(T(4));
    const b = ask('r2', { priority: 'urgent', createdAt: 'x', updatedAt: 'y' });
    expect(noticesOf([b])).toEqual(noticesOf([b]));
  });
});

describe('createNoticeFeed', () => {
  const n = { id: 'decision:t1', kind: 'decision' as const, text: 't', priority: 'routine' as const, at: T(1) };
  it('sends a change once, not an unchanged list, and replays the last to a later client', () => {
    const sent: unknown[] = [];
    const feed = createNoticeFeed(x => sent.push(x));
    expect(feed.current()).toBeUndefined();
    feed.tell([]); feed.tell([]);
    expect(sent).toHaveLength(1);
    feed.tell([n]); feed.tell([{ ...n }]);
    expect(sent).toHaveLength(2);
    expect(feed.current()).toEqual({ notices: [n] });
    feed.tell([]);
    expect(sent).toHaveLength(3);
  });

  it('3A: the results go beside the notices, absent when none; a change of results alone is told', () => {
    const sent: unknown[] = [];
    const feed = createNoticeFeed(x => sent.push(x));
    const r = { id: 'result:req', card: 'req', title: 'Aide', at: T(1) };
    feed.tell([n]); feed.tell([n], [r]); feed.tell([n], [r]);
    expect(sent).toEqual([{ notices: [n] }, { notices: [n], results: [r] }]);
    expect(ServerMessageSchema.safeParse({ type: 'operator.state', ...feed.current() }).success).toBe(true);
    // An older island's schema (no `results`) still reads the message: zod drops the unknown key.
    expect(OperatorNoticeSchema.array().safeParse((feed.current() as { notices: unknown }).notices).success).toBe(true);
  });
});

describe('createAskWatch', () => {
  const ready = { state: 'ready' };
  it('the first list is the baseline; then a new question, routine or not, is fresh once (#162: « tout de suite »); an update never', () => {
    const w = createAskWatch();
    expect(w.read({ channel: ready, asks: [ask('q0', { priority: 'urgent' })] })).toEqual([]);
    const fresh = w.read({ channel: ready, asks: [ask('q0', { priority: 'urgent' }), ask('q1', { priority: 'critical' }), ask('q2'), ask('q3', { kind: 'update' })] });
    expect(fresh.map(a => a.id)).toEqual(['q1', 'q2']);
    expect(w.read({ channel: ready, asks: [ask('q0', { priority: 'urgent' }), ask('q1', { priority: 'critical' }), ask('q2')] })).toEqual([]);
    expect(w.asks().map(a => a.id)).toEqual(['q0', 'q1', 'q2']);
  });

  it('a channel not ready changes nothing: the asks stay, and none comes back as new', () => {
    const w = createAskWatch();
    w.read({ channel: ready, asks: [ask('q1', { priority: 'urgent' })] });
    expect(w.read({ channel: { state: 'openrig_stopped' }, asks: [] })).toEqual([]);
    expect(w.asks().map(a => a.id)).toEqual(['q1']);
    expect(w.read({ channel: ready, asks: [ask('q1', { priority: 'urgent' })] })).toEqual([]);
  });

  it('a partial list keeps the rows it misses, so a row read again is not new twice; a whole list drops them', () => {
    const w = createAskWatch();
    w.read({ asks: [] });
    expect(w.read({ asks: [ask('q1', { priority: 'urgent' })] }).map(a => a.id)).toEqual(['q1']);
    expect(w.read({ asks: [ask('q2', { priority: 'urgent' })], partial: true }).map(a => a.id)).toEqual(['q2']);
    expect(w.asks().map(a => a.id)).toEqual(['q2', 'q1']);
    expect(w.read({ asks: [ask('q1', { priority: 'urgent' }), ask('q2', { priority: 'urgent' })] })).toEqual([]);
    w.read({ asks: [ask('q2', { priority: 'urgent' })] });
    expect(w.asks().map(a => a.id)).toEqual(['q2']);
  });
});

// #162: what the Missions board says beyond its columns (« La suivre », D5, D6).
describe('createBoardWatch', () => {
  const card = (id: string, over: Partial<BoardCard> = {}): BoardCard =>
    ({ id, column: 'running', kind: 'working', since: T(0), title: `Carte ${id}`, asks: [], updates: 0, holder: { seat: 'dev@r' }, ...over });
  const stalled = (id: string, since: string) => card(id, { column: 'waiting', kind: 'stalled', since, stalledSince: since });
  const delivered = (id: string) => card(id, { column: 'delivered', kind: 'delivered' });
  /** A watch over a file kept in memory, as a restarted daemon finds it on disk. */
  const disk = () => { const f = { text: null as string | null }; return { f, deps: { load: async () => f.text, save: async (x: string) => { f.text = x; } } }; };

  it('the first read ever is the baseline: what was there before Ledge watched is not said', async () => {
    const { f, deps } = disk();
    const w = createBoardWatch(deps);
    expect(await w.read([stalled('a', T(1)), delivered('b')])).toEqual([]);
    expect(f.text).not.toBeNull();
  });

  it('a task without a mission is never said, « lâchée » or « livré »; once in a mission, the mission\'s card is (#217)', async () => {
    const w = createBoardWatch(disk().deps);
    await w.read([card('a')]);
    expect(await w.read([{ ...stalled('a', T(1)), loose: true }, { ...delivered('b'), loose: true }])).toEqual([]);
    expect((await w.read([stalled('req', T(1))], new Map([['req', ['a']]]))).map(x => [x.kind, x.kind === 'stalled' && x.card.id])).toEqual([['stalled', 'req']]);
  });

  it('nor is a mission that only seats work on; one the person asked for is, whatever its card\'s id (#217)', async () => {
    const w = createBoardWatch(disk().deps), own = { mission: 'M' }, asked = new Set(['mission:G', 'mission:H']);
    await w.read([card('a')]);
    expect(await w.read([{ ...stalled('mission:M', T(1)), ...own }, { ...delivered('mission:N'), mission: 'N' }], undefined, undefined, asked)).toEqual([]);
    expect((await w.read([{ ...stalled('mission:G', T(1)), mission: 'G' }, { ...delivered('mission:H'), mission: 'H' }], undefined, undefined, asked)).map(x => x.kind)).toEqual(['stalled', 'delivered']);
    // The person then asks for something in it: from there on it is theirs.
    expect((await w.read([{ ...delivered('req'), ...own }], new Map([['req', ['mission:M']]]))).map(x => x.kind)).toEqual(['delivered']);
    expect([card('a'), { ...card('b'), loose: true as const }, { ...card('mission:M'), ...own }, { ...card('mission:G'), mission: 'G' }].map(c => told(c, asked))).toEqual([true, false, false, true]);
  });

  it('the first read after a daemon without mission cards tells no old stall of a mission; a later one is told (#217)', async () => {
    const asked = new Set(['mission:G']), g = (since: string) => ({ ...stalled('mission:G', since), mission: 'G' });
    const w = createBoardWatch({ load: async () => '{"v":1,"stalled":{},"delivered":[]}', save: async () => {} });
    expect(await w.read([g(T(1))], undefined, undefined, asked)).toEqual([]);
    expect(await w.read([g(T(1))], undefined, undefined, asked)).toEqual([]);
    expect(await w.read([g(T(30))], undefined, undefined, asked)).toHaveLength(1);
  });

  it('a delivered card back at work is forgotten, so its next delivery is told (#217)', async () => {
    const w = createBoardWatch(disk().deps);
    await w.read([card('a')]);
    expect(await w.read([delivered('a')])).toHaveLength(1);
    expect(await w.read([card('a')])).toEqual([]);
    expect(await w.read([delivered('a')])).toHaveLength(1);
  });

  it('chains told one by one, then shown as one mission: not told again; one of them new, the mission is told (#217)', async () => {
    const before = () => createBoardWatch({ load: async () => '{"v":1,"stalled":{},"delivered":["x","z"]}', save: async () => {} });
    const w = before();
    expect(await w.read([delivered('req')], undefined, new Map([['req', ['x', 'z']]]))).toEqual([]);
    expect(await w.read([delivered('req')], undefined, new Map([['req', ['x', 'z']]]))).toEqual([]);
    expect(await before().read([delivered('req')], undefined, new Map([['req', ['x', 'w']]]))).toHaveLength(1);
  });

  it('a card turning « lâchée » is said once for its stalledSince, again only for a new one', async () => {
    const w = createBoardWatch(disk().deps);
    await w.read([card('a')]);
    const e = await w.read([stalled('a', T(1))]);
    expect(e).toEqual([{ kind: 'stalled', card: stalled('a', T(1)) }]);
    expect(await w.read([stalled('a', T(1))])).toEqual([]);
    // Back to work, then stalled again at the same moment (nothing moved): not said again.
    expect(await w.read([card('a')])).toEqual([]);
    expect(await w.read([stalled('a', T(1))])).toEqual([]);
    expect((await w.read([stalled('a', T(30))])).map(x => x.kind)).toEqual(['stalled']);
  });

  it('cards merging (a delegation followed): a stall said under the card taken in is not said again under the card that took it', async () => {
    const w = createBoardWatch(disk().deps);
    await w.read([card('req'), card('ops')]);
    expect(await w.read([card('req'), stalled('ops', T(1))])).toHaveLength(1);
    // Next read the board follows req down to ops: one card, the same episode.
    expect(await w.read([stalled('req', T(1))], new Map([['req', ['ops']]]))).toEqual([]);
    expect(await w.read([stalled('req', T(1))], new Map([['req', ['ops']]]))).toEqual([]);
    // A later episode is said.
    expect((await w.read([stalled('req', T(30))], new Map([['req', ['ops']]]))).map(x => x.kind)).toEqual(['stalled']);
  });

  it('a delivered card is said once; a refused or canceled one, an update or a handoff are not said', async () => {
    const w = createBoardWatch(disk().deps);
    await w.read([card('a'), card('b'), card('c')]);
    const e = await w.read([delivered('a'), card('b', { kind: 'denied', column: 'delivered' }), card('c', { updates: 3, holder: { seat: 'other@r' } })]);
    expect(e).toEqual([{ kind: 'delivered', card: delivered('a') }]);
    expect(await w.read([delivered('a')])).toEqual([]);
  });

  it('what was said is kept before it is said: a daemon restarted on the same file says nothing twice', async () => {
    const { deps } = disk();
    await createBoardWatch(deps).read([card('a')]);
    expect(await createBoardWatch(deps).read([stalled('a', T(1)), delivered('b')])).toHaveLength(2);
    expect(await createBoardWatch(deps).read([stalled('a', T(1)), delivered('b')])).toEqual([]);
  });

  it('after a restart the board finds the same episode with an earlier start (its holder\'s working time was in memory): not said again', async () => {
    const { f, deps } = disk();
    await createBoardWatch(deps).read([card('a')]);
    expect(await createBoardWatch(deps).read([stalled('a', T(20))])).toHaveLength(1);
    // The restarted daemon no longer knows the holder worked until T(20): the card says since T(5).
    const restarted = createBoardWatch(deps);
    expect(await restarted.read([stalled('a', T(5))])).toEqual([]);
    expect(JSON.parse(f.text!).stalled.a).toBe(T(20));
    // A later episode is said.
    expect(await restarted.read([stalled('a', T(40))])).toHaveLength(1);
  });

  it('an unreadable file is a baseline, not an empty record (nothing said at once for every card)', async () => {
    const w = createBoardWatch({ load: async () => '{not json', save: async () => {} });
    expect(await w.read([stalled('a', T(1)), delivered('b')])).toEqual([]);
  });

  it('a stored stalled time that is not a date counts as none: the card is said, not silenced for good', async () => {
    let text = '{"v":1,"stalled":{"a":"not-a-date"},"delivered":[]}';
    const w = createBoardWatch({ load: async () => text, save: async t => { text = t; } });
    expect((await w.read([stalled('a', T(1))])).map(x => x.kind)).toEqual(['stalled']);
    expect(JSON.parse(text).stalled.a).toBe(T(1));
    expect(await w.read([stalled('a', T(1))])).toEqual([]);
  });

  it('a save that fails says nothing (better a notice lost than said twice)', async () => {
    const w = createBoardWatch({ load: async () => '{"v":1,"stalled":{},"delivered":[]}', save: async () => { throw new Error('disk full'); } });
    await expect(w.read([stalled('a', T(1))])).rejects.toThrow('disk full');
  });

  describe('the evening summary', () => {
    const at = (h: number, m = 0) => new Date(2026, 10, 13, h, m).getTime();
    const env = (id: string, qitemId: string, hour: number, extra: Partial<GateEnvelope> = {}): GateEnvelope =>
      ({ deliveryId: id, intent: 'update', outcome: 'digest', summary: `s-${id}`, body: '', replyRef: null, qitemId, receivedAt: new Date(at(hour)).toISOString(), ...extra });
    const cardOf = (q: string) => ({ r1: 'A', r2: 'A', r3: 'B' } as Record<string, string>)[q];
    const titles = new Map([['A', 'Export CSV'], ['B', 'Doc']]);

    it('at 18:00 local, once a day, the day\'s updates by card; none before the hour', async () => {
      let now = at(17, 59);
      const { deps } = disk();
      const w = createBoardWatch({ ...deps, now: () => now });
      const journal = [env('d1', 'r1', 9), env('d2', 'r2', 11), env('d3', 'r3', 12), env('d0', 'r1', -1 + 8, { receivedAt: new Date(at(8) - 24 * 3_600_000).toISOString() }),
        env('dd', 'r3', 13, { intent: 'decision' })];
      expect(await w.evening(journal, cardOf, titles)).toBeNull();
      now = at(EVENING_HOUR);
      expect(await w.evening(journal, cardOf, titles)).toEqual({ kind: 'evening', day: '2026-11-13', cards: [{ id: 'A', title: 'Export CSV', updates: 2 }, { id: 'B', title: 'Doc', updates: 1 }] });
      now = at(21);
      expect(await w.evening(journal, cardOf, titles)).toBeNull();
      // Restarted the same evening: already said.
      expect(await createBoardWatch({ ...deps, now: () => now }).evening(journal, cardOf, titles)).toBeNull();
    });

    it('no update that day: no summary (and the day is done)', async () => {
      const w = createBoardWatch({ ...disk().deps, now: () => at(18, 5) });
      expect(await w.evening([env('x', 'zz', 9)], cardOf, titles)).toBeNull();
      expect(await w.evening([env('d1', 'r1', 9)], cardOf, titles)).toBeNull();
    });

    it('the same news handed over again under another delivery id (after a crash) counts once', async () => {
      const w = createBoardWatch({ ...disk().deps, now: () => at(18) });
      const e = await w.evening([env('d1', 'r1', 9), env('d1-again', 'r1', 10, { summary: 's-d1' })], cardOf, titles);
      expect(e).toMatchObject({ cards: [{ id: 'A', updates: 1 }] });
    });
  });

  it('the push: « lâchée » rings with its seat, a delivery and the evening are quiet; all open the Rigs tab', () => {
    const s = boardPushPayload({ kind: 'stalled', card: stalled('a', T(1)) }, 2);
    expect(s).toMatchObject({ kind: 'request', title: 'Ledge', name: 'dev@r', body: 'dev@r · Sans activité : Carte a', url: '/#/rigs', badge: 2 });
    expect(() => PushPayloadSchema.parse(s)).not.toThrow();
    const d = boardPushPayload({ kind: 'delivered', card: delivered('b') }, 0);
    expect(d).toMatchObject({ kind: 'point', body: 'Livré : Carte b' });
    const ev = boardPushPayload({ kind: 'evening', day: 'd', cards: [{ id: 'A', title: 'Export CSV', updates: 2 }, { id: 'B', title: 'Doc', updates: 1 }] }, 0);
    expect(ev).toMatchObject({ kind: 'point', body: 'Points d\'étape du jour : Export CSV (2) · Doc' });
    for (const p of [d, ev]) expect(() => PushPayloadSchema.parse(p)).not.toThrow();
  });
});

describe('3A: createResultWatch, a delivered request said once', () => {
  const dir = () => mkdtempSync(join(tmpdir(), 'ledge-results-'));
  const delivered = (id: string, extra: Partial<BoardCard> = {}): BoardCard =>
    ({ id, column: 'delivered', kind: 'delivered', since: T(5), title: `Demande ${id}`, asks: [], updates: 0, fact: 'Page à jour.', lead: 'pilot-lead@ledge-dev', ...extra });
  const mine = () => true;

  it('the first read where nothing was kept is the baseline; a request delivered after is said, with its fact and its lead', () => {
    const path = join(dir(), 'results-seen.json');
    const w = createResultWatch({ path, seen: () => undefined });
    expect(w.read([delivered('old')], mine)).toBe(false);
    expect(w.read([delivered('old'), delivered('req')], mine)).toBe(true);
    expect(w.results()).toEqual([{ id: 'result:req', card: 'req', title: 'Demande req', text: 'Page à jour.', by: 'pilot-lead@ledge-dev', at: T(5) }]);
    // Not the person's request, not « Livré », or ended otherwise: never said.
    expect(w.read([delivered('req'), delivered('seat', {}), delivered('c', { kind: 'canceled' }), delivered('r', { column: 'running', kind: 'working' })], c => c.id !== 'seat')).toBe(false);
    expect(w.results().map(r => r.card)).toEqual(['req']);
  });

  it('« Plus tard » or « Voir le résultat » dismisses it for good, across a restart; opening the card after it was delivered too', async () => {
    const path = join(dir(), 'results-seen.json');
    writeFileSync(path, '{}');
    let seen: string | undefined;
    const w = createResultWatch({ path, seen: id => (id === 'b' ? seen : undefined) });
    w.read([delivered('a'), delivered('b')], mine);
    expect(w.results().map(r => r.card)).toEqual(['a', 'b']);
    expect(w.dismiss('a')).toBe(true);
    expect(w.dismiss('a')).toBe(false);
    seen = T(4);
    w.read([delivered('a'), delivered('b')], mine);
    expect(w.results().map(r => r.card)).toEqual(['b']);
    seen = T(6);
    w.read([delivered('a'), delivered('b')], mine);
    expect(w.results()).toEqual([]);
    // The file is written in the background: a loaded CI machine took longer than a fixed wait.
    await until(() => readSeen(path).has('a'));
    const again = createResultWatch({ path, seen: () => undefined });
    again.read([delivered('a')], mine);
    expect(again.results()).toEqual([]);
  });

  it('a partial read neither sets the baseline nor drops a result it may have missed', () => {
    const path = join(dir(), 'results-seen.json');
    writeFileSync(path, '{}');
    const w = createResultWatch({ path, seen: () => undefined });
    w.read([delivered('a')], mine);
    w.read([], mine, true);
    expect(w.results().map(r => r.card)).toEqual(['a']);
    w.read([], mine);
    expect(w.results()).toEqual([]);
    const fresh = createResultWatch({ path: join(dir(), 'x.json'), seen: () => undefined });
    fresh.read([delivered('a')], mine, true);
    fresh.read([delivered('a'), delivered('b')], mine);
    expect(fresh.results()).toEqual([]);
  });
});

describe('2A: seeNews, « Vu » on a card\'s news only', () => {
  it('answers « Vu » on the card\'s news through the given answer, refuses any other id unsent, and sorts the outcomes', async () => {
    const sent: string[] = [];
    const answer = async (id: string, a: { kind: string }) => {
      sent.push(`${id}:${a.kind}`);
      return id === 'n2' ? { qitemId: id, ok: false, error: 'closed' as const } : id === 'n3' ? { qitemId: id, ok: false, error: 'uncertain' as const } : { qitemId: id, ok: true, outcome: 'answered' as const };
    };
    const r = await seeNews(['n1', 'n2', 'n3', 'other', 'n1'], new Set(['n1', 'n2', 'n3']), answer);
    expect(sent).toEqual(['n1:seen', 'n2:seen', 'n3:seen']);
    expect(r).toEqual({ ok: false, seen: ['n1'], already: ['n2'], refused: ['other'], failed: ['n3'] });
    expect(await seeNews(['n1'], new Set(['n1']), answer)).toEqual({ ok: true, seen: ['n1'], already: [], refused: [], failed: [] });
    // A card whose news could not be read: nothing is sent.
    sent.length = 0;
    expect(await seeNews(['n1'], undefined, answer)).toMatchObject({ ok: false, refused: ['n1'], error: 'not_read' });
    expect(sent).toEqual([]);
  });
});
