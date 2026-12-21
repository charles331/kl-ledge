import { describe, it, expect } from 'vitest';
import { OpenRigBoardChangedSchema, parseBoardCards, type HumanAsk, type OpenRigState } from '@ledge/protocol';
import { CHAIN_MAX, createBoard, DELIVERED_MS, STALLED_MS } from '../src/daemon/openrigBoard.js';
import type { GateEnvelope } from '../src/daemon/openrigGate.js';
import { BACK, fakeRig, LEAD, MAX, node, NOW, QA, rig, row, RUNNING, step, t, type Row } from './openrig-fixtures.js';

const PERSON = 'ledge@external', COORD = 'coord-agent@ledge';
/** The coordinator is OpenRig's receiver; Max's kernel still runs. Each seat's activity can be set. */
const stateWith = (activity: Record<string, string> = {}, extra: Partial<OpenRigState> = {}): OpenRigState => {
  const n = (id: string, seat: string) => node(id, seat, activity[seat] ? { activity: activity[seat] } : {});
  return { ...RUNNING, receiver: COORD, coordinator: { state: 'ready' },
    rigs: [rig('kernel', [n('operator.agent', MAX)]), rig('ledge', [n('coord.agent', COORD)]),
      rig('ledge-dev', [n('pilot.lead', LEAD), n('dev.back', BACK), n('dev.front-2', 'dev-front-2@ledge-dev'), n('review.qa', QA)])], ...extra };
};
const ask = (id: string, extra: Partial<HumanAsk> = {}): HumanAsk => ({
  id, kind: 'decision', alert: false, priority: 'routine', from: { seat: LEAD, rig: 'ledge-dev', role: 'pilot' },
  summary: `Question ${id}`, body: '', bodyTruncated: false, detail: null, evidenceRef: null,
  questions: [{ id: 'q1', question: `Fusionner ${id} ?`, options: [{ id: 'yes', label: 'Oui', recommended: true }], answer: null }],
  createdAt: t('19:30'), updatedAt: t('19:30'), ...extra
});
const env = (deliveryId: string, intent: GateEnvelope['intent'], qitemId?: string, extra: Partial<GateEnvelope> = {}): GateEnvelope =>
  ({ deliveryId, intent, outcome: 'notify', summary: 's', body: 'b', replyRef: null, receivedAt: t('19:00'), ...(qitemId ? { qitemId } : {}), ...extra });

function boardOf(o: { rows: Row[]; steps?: Record<string, unknown[]>; asks?: HumanAsk[]; journal?: GateEnvelope[]; state?: OpenRigState;
  now?: () => number; seen?: (id: string) => string | undefined; fail?: (path: string) => boolean; asksFail?: boolean }) {
  const f = fakeRig({ rows: o.rows, steps: o.steps, fail: o.fail });
  const board = createBoard({
    state: async () => o.state ?? stateWith(), http: f.http, now: o.now ?? (() => NOW),
    asks: async () => { if (o.asksFail) throw new Error('down'); return o.asks ?? []; },
    journal: async () => o.journal ?? [], seen: o.seen ?? (() => undefined)
  });
  return { ...f, board };
}
const card = (cards: unknown[], id: string) => parseBoardCards(cards).find(c => c.id === id);

describe('#162 board: constants', () => {
  it('as the brief fixes them', () => {
    expect(STALLED_MS).toBe(15 * 60_000);
    expect(DELIVERED_MS).toBe(24 * 3_600_000);
    expect(CHAIN_MAX).toBe(8);
  });
});

describe('#162 board: nothing to read', () => {
  it('no OpenRig, OpenRig stopped or unreachable: no card, and why, with no call', async () => {
    for (const [st, openrig] of [[{ ...RUNNING, installed: false }, 'absent'], [{ ...RUNNING, daemon: { state: 'stopped' } }, 'stopped'], [{ ...RUNNING, daemon: { state: 'unknown' } }, 'unreachable']] as const) {
      const { board, calls } = boardOf({ rows: [], state: st as OpenRigState });
      expect(await board.read()).toEqual({ openrig, missions: [], cards: [] });
      expect(calls).toEqual([]);
    }
  });

  it('an empty queue: ok, no card, the coordinator handling nothing; the answer is a valid boardChanged', async () => {
    const r = await boardOf({ rows: [] }).board.read();
    expect(r).toMatchObject({ openrig: 'ok', missions: [], cards: [], coordinator: { seat: COORD, state: 'ready', activity: 'idle', handling: 0 } });
    expect(r.partial).toBeUndefined();
    const gate = { state: 'ready', isDefault: true, appAnswers: true };
    expect(() => OpenRigBoardChangedSchema.parse({ type: 'openrig.boardChanged', gate, ...r })).not.toThrow();
  });
});

describe('#162 board: À toi', () => {
  it('a question attaches to the card it blocks', async () => {
    const rows = [
      row('w1', PERSON, LEAD, 'blocked', '19:00', { blockedOn: 'ask1', summary: 'Corriger le bloc de code', tsUpdated: t('19:31') }),
      row('ask1', LEAD, PERSON, 'pending', '19:30', { humanIntent: 'decision' })
    ];
    const r = await boardOf({ rows, asks: [ask('ask1')] }).board.read();
    expect(parseBoardCards(r.cards)).toHaveLength(1);
    expect(card(r.cards, 'w1')).toMatchObject({ column: 'mine', kind: 'question', asks: ['ask1'], since: t('19:30'), title: 'Corriger le bloc de code',
      waitsOn: { kind: 'question', text: 'Fusionner ask1 ?', qitemId: 'ask1', at: t('19:30') }, holder: { seat: LEAD } });
  });

  it('a seat\'s own row parked on the person (the ask is the row): the question is on that card', async () => {
    const rows = [row('w2', PERSON, BACK, 'blocked', '19:00', { blockedOn: PERSON })];
    const r = await boardOf({ rows, asks: [ask('w2', { kind: 'parked' })] }).board.read();
    expect(parseBoardCards(r.cards).map(c => [c.id, c.column, c.kind, c.asks])).toEqual([['w2', 'mine', 'question', ['w2']]]);
  });

  it('an ask that blocks nothing known gets its own card; a piece of news is not a card', async () => {
    const r = await boardOf({ rows: [], asks: [ask('lone', { summary: 'Choisir le nom' }), ask('news', { kind: 'update' })] }).board.read();
    expect(parseBoardCards(r.cards).map(c => [c.id, c.column, c.kind, c.asks, c.title])).toEqual([['lone', 'mine', 'question', ['lone'], 'Choisir le nom']]);
  });

  it('an ask tagged ledge-goal: is a team choice', async () => {
    const r = await boardOf({ rows: [], asks: [ask('g1', { goalId: 'goal-7', from: { seat: MAX, rig: 'kernel', role: 'operator' } })] }).board.read();
    expect(card(r.cards, 'g1')).toMatchObject({ column: 'mine', kind: 'team_choice', asks: ['g1'] });
  });

  // OpenRig 0.8.1's escalation of a seat's permission prompt (daemon/dist/domain/runner-permissions.js): a decision row from the seat to
  // the person, tagged `runner-permission`, whose one question has the id `permission`.
  const permRow = (id: string, extra: Record<string, unknown> = {}) => row(id, BACK, PERSON, 'pending', '19:20', { humanIntent: 'decision',
    summary: `Permission: ${BACK} asks to git push (execute)`, tags: ['runner-permission', 'openrig-node:n1', 'openrig-turn:t1'], tsUpdated: t('19:20'), ...extra });
  const permAsk = (id: string, questionId = 'permission') => ask(id, { from: { seat: BACK, rig: 'ledge-dev', role: 'dev' }, summary: `Permission: ${BACK} asks to git push (execute)`,
    createdAt: t('19:20'), updatedAt: t('19:20'),
    questions: [{ id: questionId, question: `Allow ${BACK} to git push (execute)?`, options: [{ id: 'allow', label: 'Allow once', recommended: false }, { id: 'reject', label: 'Reject', recommended: false }], answer: null }] });

  it('OpenRig\'s permission escalation is an authorisation on the card its seat is working on, not a second card', async () => {
    const rows = [
      row('older', PERSON, BACK, 'in-progress', '17:00', { claimedAt: t('17:01'), tsUpdated: t('17:30') }),
      row('p1', PERSON, BACK, 'in-progress', '19:00', { claimedAt: t('19:01'), tsUpdated: t('19:10') }),
      permRow('perm1')
    ];
    const r = await boardOf({ rows, asks: [permAsk('perm1')], state: stateWith({ [BACK]: 'needs_input' }) }).board.read();
    expect(card(r.cards, 'p1')).toMatchObject({ column: 'mine', kind: 'permission', asks: ['perm1'], since: t('19:20'),
      waitsOn: { kind: 'question', text: `Allow ${BACK} to git push (execute)?`, qitemId: 'perm1' }, holder: { seat: BACK } });
    expect(card(r.cards, 'older')).toMatchObject({ kind: 'working', asks: [] });
    expect(card(r.cards, 'perm1')).toBeUndefined();
    // Known by its tag alone too.
    const byTag = await boardOf({ rows, asks: [permAsk('perm1', 'q1')] }).board.read();
    expect(card(byTag.cards, 'p1')).toMatchObject({ kind: 'permission', asks: ['perm1'] });
  });

  it('a permission escalation from a seat holding no card is its own authorisation card', async () => {
    const r = await boardOf({ rows: [permRow('perm2')], asks: [permAsk('perm2')] }).board.read();
    expect(parseBoardCards(r.cards).map(c => [c.id, c.column, c.kind, c.asks])).toEqual([['perm2', 'mine', 'permission', ['perm2']]]);
  });

  it('a seat waiting on input with no permission named is not an authorisation; the row\'s waiting view naming one is', async () => {
    const rows = [row('p1', PERSON, BACK, 'in-progress', '19:00', { claimedAt: t('19:01') })];
    const bySeat = await boardOf({ rows, state: stateWith({ [BACK]: 'needs_input' }) }).board.read();
    expect(card(bySeat.cards, 'p1')).toMatchObject({ column: 'running', kind: 'working', holder: { seat: BACK, activity: 'needs_input' } });
    const viewed = [{ ...rows[0]!, waiting: { liveness: { activity: 'idle', needsInput: { count: 1, reason: 'permission prompt' } } } }];
    const byRow = await boardOf({ rows: viewed }).board.read();
    expect(card(byRow.cards, 'p1')).toMatchObject({ column: 'mine', kind: 'permission', waitsOn: { kind: 'question', text: 'permission prompt' } });
  });
});

describe('#162 board: En attente', () => {
  it('blocked on a row: the card names it', async () => {
    const rows = [row('b1', PERSON, LEAD, 'blocked', '18:00', { blockedOn: 'q-x', tsUpdated: t('18:10') }), row('q-x', LEAD, BACK, 'in-progress', '18:05', { summary: 'PR 4, back' })];
    const r = await boardOf({ rows, steps: { b1: [step('pending', '18:00', PERSON, 'created'), step('blocked', '18:10', LEAD, 'Attend la PR 4')] } }).board.read();
    expect(card(r.cards, 'b1')).toMatchObject({ column: 'waiting', kind: 'blocked', since: t('18:10'), waitsOn: { kind: 'row', qitemId: 'q-x', text: 'PR 4, back' } });
    // The row it waits on is the lead's own work, given by no one the person knows: not a card.
    expect(card(r.cards, 'q-x')).toBeUndefined();
  });

  it('blocked on external:<x> with a wake: an expected wait, its wake said', async () => {
    const rows = [row('h1', PERSON, BACK, 'blocked', '18:00', { blockedOn: 'external:CI verte', waiting: { nextBackstop: { owner: BACK, mechanism: 'timer', dueAt: t('21:00') } } })];
    const r = await boardOf({ rows }).board.read();
    expect(card(r.cards, 'h1')).toMatchObject({ column: 'waiting', kind: 'held', waitsOn: { kind: 'wake', text: 'CI verte', at: t('21:00') } });
  });

  it('pending and claimed by no one: « personne n\'y travaille »', async () => {
    const r = await boardOf({ rows: [row('u1', PERSON, BACK, 'pending', '19:10')] }).board.read();
    expect(card(r.cards, 'u1')).toMatchObject({ column: 'waiting', kind: 'unclaimed', since: t('19:10'), waitsOn: { kind: 'nobody', text: 'personne n\'y travaille' } });
  });

  it('a holder idle 14 min is En cours, 15 min is Lâchée', async () => {
    const at = (min: number) => () => Date.parse(t('19:00')) + min * 60_000;
    const rows = [row('s1', PERSON, BACK, 'in-progress', '18:50', { claimedAt: t('18:51'), tsUpdated: t('19:00') })];
    const st = stateWith({ [BACK]: 'idle' });
    expect(card((await boardOf({ rows, state: st, now: at(14) }).board.read()).cards, 's1')).toMatchObject({ column: 'running', kind: 'working' });
    const { board } = boardOf({ rows, state: st, now: at(15) });
    const r = await board.read();
    expect(card(r.cards, 's1')).toMatchObject({ column: 'waiting', kind: 'stalled', stalledSince: t('19:00'), holder: { seat: BACK, activity: 'idle' } });
    expect(board.stalledNow().map(c => c.id)).toEqual(['s1']);
    // OpenRig's own last meaningful change counts as activity; a working seat is never « lâchée ».
    const moved = [{ ...rows[0]!, waiting: { lastMeaningfulChange: { id: 3, at: t('19:10') } } }];
    expect(card((await boardOf({ rows: moved, state: st, now: at(15) }).board.read()).cards, 's1')!.kind).toBe('working');
    expect(card((await boardOf({ rows, state: stateWith({ [BACK]: 'running' }), now: at(60) }).board.read()).cards, 's1')!.kind).toBe('working');
    // Unknown activity is never a verdict.
    expect(card((await boardOf({ rows, state: stateWith({ [BACK]: 'unknown' }), now: at(60) }).board.read()).cards, 's1')!.kind).toBe('working');
  });

  it('a seat seen working since the row last changed is not « lâchée » until 15 min after that', async () => {
    let now = Date.parse(t('19:20'));
    let st = stateWith({ [BACK]: 'running' });
    const f = fakeRig({ rows: [row('s2', PERSON, BACK, 'in-progress', '18:50', { claimedAt: t('18:51'), tsUpdated: t('19:00') })] });
    const board = createBoard({ state: async () => st, http: f.http, now: () => now, asks: async () => [], journal: async () => [], seen: () => undefined });
    await board.read();
    st = stateWith({ [BACK]: 'idle' }); now = Date.parse(t('19:30'));
    expect(card((await board.read()).cards, 's2')!.kind).toBe('working');
    now = Date.parse(t('19:35'));
    expect(card((await board.read()).cards, 's2')).toMatchObject({ kind: 'stalled', stalledSince: t('19:20') });
  });
});

describe('#162 board: En cours and Livré', () => {
  it('claimed or in progress: the holder, its live activity, its step from the seat\'s role', async () => {
    const rows = [row('c1', PERSON, 'dev-front-2@ledge-dev', 'in-progress', '19:00', { claimedAt: t('19:01'), tsUpdated: t('19:01') })];
    const r = await boardOf({ rows, state: stateWith({ 'dev-front-2@ledge-dev': 'running' }), steps: { c1: [step('pending', '19:00', PERSON, 'created'), step('in-progress', '19:01', 'dev-front-2@ledge-dev', 'claimed')] } }).board.read();
    expect(card(r.cards, 'c1')).toMatchObject({ column: 'running', kind: 'working', since: t('19:01'), holder: { seat: 'dev-front-2@ledge-dev', activity: 'running', step: 'dev.front' } });
    expect(card(r.cards, 'c1')!.waitsOn).toBeUndefined();
  });

  it('done with no-follow-on within a day: delivered; denied and canceled struck with their reason; older ones gone', async () => {
    const rows = [
      row('d1', PERSON, BACK, 'done', '10:00', { closureReason: 'no-follow-on', resolution: 'Corrigé', tsUpdated: t('19:00') }),
      row('d2', PERSON, BACK, 'denied', '10:00', { closureReason: 'denied', resolution: 'Hors périmètre', tsUpdated: t('18:00') }),
      row('d3', PERSON, BACK, 'done', '10:00', { closureReason: 'canceled', tsUpdated: t('17:00') }),
      row('d4', PERSON, BACK, 'done', '10:00', { closureReason: 'no-follow-on', tsUpdated: '2026-11-26T19:59:00.000Z' })
    ];
    const r = await boardOf({ rows }).board.read();
    expect(parseBoardCards(r.cards).map(c => [c.id, c.column, c.kind, c.since, c.waitsOn?.text])).toEqual([
      ['d1', 'delivered', 'delivered', t('19:00'), undefined],
      ['d2', 'delivered', 'denied', t('18:00'), 'Hors périmètre'],
      ['d3', 'delivered', 'canceled', t('17:00'), 'canceled']
    ]);
  });

  it('a chain handed off twice is one card whose column follows the last row', async () => {
    const r1 = row('r1', PERSON, COORD, 'handed-off', '17:00', { summary: 'Bloc de code qui dépasse à 1280 px', handedOffTo: LEAD, tsUpdated: t('17:05') });
    const r2 = row('r2', COORD, LEAD, 'handed-off', '17:05', { handedOffFrom: 'r1', handedOffTo: BACK, tsUpdated: t('17:10') });
    const open = row('r3', LEAD, BACK, 'in-progress', '17:10', { handedOffFrom: 'r2', claimedAt: t('17:11'), tsUpdated: t('17:11') });
    const a = await boardOf({ rows: [r1, r2, open], state: stateWith({ [BACK]: 'running' }) }).board.read();
    expect(parseBoardCards(a.cards).map(c => [c.id, c.column, c.kind, c.title, c.holder?.seat])).toEqual([['r1', 'running', 'working', 'Bloc de code qui dépasse à 1280 px', BACK]]);
    const ended = { ...open, state: 'done', closureReason: 'no-follow-on', tsUpdated: t('19:00') };
    const b = await boardOf({ rows: [r1, r2, ended] }).board.read();
    expect(parseBoardCards(b.cards).map(c => [c.id, c.column, c.kind])).toEqual([['r1', 'delivered', 'delivered']]);
  });

  it('a chain beyond CHAIN_MAX or with an erased predecessor is shown partial', async () => {
    const long: Row[] = Array.from({ length: CHAIN_MAX + 2 }, (_, i) => row(`l${i}`, i === 0 ? PERSON : LEAD, BACK, i === CHAIN_MAX + 1 ? 'in-progress' : 'handed-off', '17:00',
      { ...(i ? { handedOffFrom: `l${i - 1}` } : {}), ...(i === CHAIN_MAX + 1 ? { claimedAt: t('17:01') } : { handedOffTo: BACK }) }));
    const a = await boardOf({ rows: long, state: stateWith({ [BACK]: 'running' }) }).board.read();
    expect(parseBoardCards(a.cards).map(c => [c.id, c.kind, c.partial])).toEqual([['l2', 'working', true]]);
    expect(a.partial).toBe(true);
    const erased = [row('e2', LEAD, BACK, 'in-progress', '17:00', { handedOffFrom: 'gone', claimedAt: t('17:01') })];
    const b = await boardOf({ rows: erased, state: stateWith({ [BACK]: 'running' }) }).board.read();
    expect(parseBoardCards(b.cards).map(c => [c.id, c.partial])).toEqual([['e2', true]]);
  });
});

describe('#162 board: whose cards', () => {
  it('only chains the person, the coordinator or Max started: a seat\'s own work, a sweep, a row to a person or inside the kernel are not cards', async () => {
    const rows = [
      row('mine1', MAX, LEAD, 'in-progress', '18:00', { claimedAt: t('18:01') }),
      row('own', LEAD, BACK, 'in-progress', '18:00', { claimedAt: t('18:01') }),
      row('qitem-recovery-0a1b2c3d4e5f6a7b', LEAD, LEAD, 'pending', '18:00', { tags: ['stuck-sweep-finding'] }),
      row('toPerson', LEAD, PERSON, 'pending', '18:00', { humanIntent: 'decision' }),
      row('kern', MAX, 'advisor-agent@kernel', 'pending', '18:00')
    ];
    const r = await boardOf({ rows }).board.read();
    expect(parseBoardCards(r.cards).map(c => c.id)).toEqual(['mine1']);
  });

  it('the coordinator\'s own open rows are the « Coordinateur » cards, counted in handling; the person is never the coordinator', async () => {
    const rows = [
      row('k1', PERSON, COORD, 'in-progress', '19:00', { claimedAt: t('19:01') }),
      row('k2', PERSON, COORD, 'pending', '19:05'),
      row('k3', PERSON, LEAD, 'in-progress', '19:00', { claimedAt: t('19:01') })
    ];
    const r = await boardOf({ rows, state: stateWith({ [COORD]: 'running' }) }).board.read();
    expect(r.coordinator).toEqual({ seat: COORD, state: 'ready', activity: 'running', handling: 2 });
    expect(parseBoardCards(r.cards).filter(c => c.holder?.seat === COORD).map(c => [c.id, c.column, c.kind])).toEqual([['k2', 'waiting', 'unclaimed'], ['k1', 'running', 'working']]);
    expect(parseBoardCards(r.cards).some(c => c.holder?.seat === PERSON)).toBe(false);
  });

  it('missions come from mission:<id> tags', async () => {
    const rows = [row('m1', PERSON, LEAD, 'in-progress', '19:00', { claimedAt: t('19:01'), tags: ['mission:site-v2', 'pr:12'] }), row('m2', PERSON, BACK, 'pending', '19:00')];
    const r = await boardOf({ rows }).board.read();
    expect(r.missions).toEqual([{ id: 'site-v2', title: 'site-v2' }]);
    expect(card(r.cards, 'm1')!.mission).toBe('site-v2');
    expect(card(r.cards, 'm2')!.mission).toBeUndefined();
  });
});

describe('#162 board: updates', () => {
  it('update envelopes for the chain\'s rows, minus what the person saw; decisions and other chains do not count', async () => {
    const rows = [
      row('u1', PERSON, COORD, 'handed-off', '17:00', { handedOffTo: LEAD }),
      row('u2', COORD, LEAD, 'in-progress', '17:05', { handedOffFrom: 'u1', claimedAt: t('17:06') }),
      row('n1', LEAD, PERSON, 'done', '18:00', { humanIntent: 'update', replyTo: 'u2', tsUpdated: t('18:00') }),
      row('o1', PERSON, BACK, 'pending', '17:00')
    ];
    const journal = [env('a', 'update', 'u1'), env('b', 'update', 'n1'), env('c', 'decision', 'u2'), env('d', 'update', 'o1'),
      env('e', 'update', undefined, { outcome: 'digest', items: [{ qitemId: 'u2', summary: '', replyRef: null }, { qitemId: 'zz', summary: '', replyRef: null }] })];
    const r = await boardOf({ rows, journal, seen: id => (id === 'o1' ? t('19:30') : undefined) }).board.read();
    expect(card(r.cards, 'u1')!.updates).toBe(3);
    expect(card(r.cards, 'o1')!.updates).toBe(0);
    // Opened after every envelope: none left; an envelope received after the opening counts again.
    expect(card((await boardOf({ rows, journal, seen: () => t('19:30') }).board.read()).cards, 'u1')!.updates).toBe(0);
    const later = [...journal, env('f', 'update', 'u2', { receivedAt: t('19:45') })];
    expect(card((await boardOf({ rows, journal: later, seen: () => t('19:30') }).board.read()).cards, 'u1')!.updates).toBe(1);
  });

  it('lastRow names the chain\'s open row a gesture acts on, cardOf the card a row or a piece of news belongs to', async () => {
    const rows = [
      row('u1', PERSON, COORD, 'handed-off', '17:00', { handedOffTo: LEAD }),
      row('u2', COORD, LEAD, 'in-progress', '17:05', { handedOffFrom: 'u1', claimedAt: t('17:06') }),
      row('n1', LEAD, PERSON, 'done', '18:00', { humanIntent: 'update', replyTo: 'u2', tsUpdated: t('18:00') })
    ];
    const { board } = boardOf({ rows });
    await board.read();
    expect(board.lastRow('u1')).toBe('u2');
    expect(board.lastRow('nope')).toBeUndefined();
    expect([board.cardOf('u1'), board.cardOf('u2'), board.cardOf('n1'), board.cardOf('zz')]).toEqual(['u1', 'u1', 'u1', undefined]);
  });
});

describe('#162 board: reads that fail', () => {
  it('the open rows cannot be read: OpenRig unreachable, not an emptied board; the last « lâchée » cards are kept', async () => {
    let down = false;
    const f = fakeRig({ rows: [row('s1', PERSON, BACK, 'in-progress', '18:00', { claimedAt: t('18:01'), tsUpdated: t('18:00') })], fail: p => down && p.includes('state=') });
    const board = createBoard({ state: async () => stateWith(), http: f.http, now: () => NOW, asks: async () => [ask('lone')], journal: async () => [], seen: () => undefined });
    expect(board.stalledNow().map(c => c.id)).toEqual([]);
    await board.read();
    expect(board.stalledNow().map(c => c.id)).toEqual(['s1']);
    down = true;
    expect(await board.read()).toEqual({ openrig: 'unreachable', missions: [], cards: [], error: 'offline' });
    expect(board.stalledNow().map(c => c.id)).toEqual(['s1']);
  });

  it('asks, the journal or a list that cannot be read: the board says partial', async () => {
    const rows = [row('x1', PERSON, BACK, 'pending', '19:00')];
    expect((await boardOf({ rows, asksFail: true }).board.read()).partial).toBe(true);
    const r = await boardOf({ rows, fail: p => p.includes('updatedSince') }).board.read();
    expect(r.partial).toBe(true);
    expect(card(r.cards, 'x1')).toBeDefined();
  });
});

describe('#162 board: the cost of a read', () => {
  it('two list calls a read, rows already read kept, no journal read again while a row is unchanged, even with 200 open rows', async () => {
    const rows: Row[] = [];
    for (let i = 0; i < 100; i++) {
      rows.push(row(`a${i}`, PERSON, COORD, 'handed-off', '15:00', { handedOffTo: BACK, tsUpdated: '2026-11-25T10:00:00.000Z' }));
      rows.push(row(`b${i}`, COORD, BACK, 'in-progress', '15:00', { handedOffFrom: `a${i}`, claimedAt: t('15:01'), tsUpdated: t('15:01') }));
      rows.push(row(`c${i}`, LEAD, QA, 'pending', '15:00'));
    }
    const { board, calls } = boardOf({ rows, state: stateWith({ [BACK]: 'running' }) });
    await board.read();
    const first = calls.length;
    // First read: two lists, each chain's predecessor (older than a day), each card's last row's journal.
    expect(first).toBe(2 + 100 + 100);
    await board.read();
    expect(calls.slice(first)).toHaveLength(2);
    expect(calls.slice(first).every(c => c.startsWith('/api/queue/list?'))).toBe(true);
  });
});

describe('#162 board: a card\'s detail', () => {
  it('detail(id) returns thread (notes + asks + answers in time order), proofs, history (handoffs)', async () => {
    const r1 = row('r1', PERSON, COORD, 'handed-off', '17:00', { handedOffTo: LEAD, tsUpdated: t('17:05') });
    const r2 = row('r2', COORD, LEAD, 'blocked', '17:05', { handedOffFrom: 'r1', blockedOn: 'ask1', evidenceRef: 'https://ci.example/run/1', tags: ['pr:12', 'branch:fix/code-block', 'review:approved', 'mission:site-v2'], tsUpdated: t('17:40') });
    const rows = [r1, r2, row('ask1', LEAD, PERSON, 'pending', '17:30', { humanIntent: 'decision' })];
    const steps = {
      r1: [step('pending', '17:00', PERSON, 'created'), step('handed-off', '17:05', COORD, 'Confié à l\'équipe ledge-dev')],
      r2: [step('pending', '17:05', COORD, 'created'), step('in-progress', '17:06', LEAD, 'claimed'), step('in-progress', '17:20', LEAD, 'PR 12 ouverte'), step('blocked', '17:40', LEAD, 'Attend ta réponse')]
    };
    const answered = ask('ask1', { createdAt: t('17:30'), updatedAt: t('17:50'), questions: [{ id: 'q1', question: 'Fusionner ?', options: [{ id: 'yes', label: 'Oui', recommended: false }], answer: { kind: 'option', id: 'yes' } }] });
    const { board } = boardOf({ rows, steps, asks: [answered] });
    const d = await board.detail('r1');
    expect(d.id).toBe('r1');
    expect(d.thread).toEqual([
      { at: t('17:05'), by: COORD, text: 'Confié à l\'équipe ledge-dev', kind: 'note' },
      { at: t('17:05'), by: COORD, text: `titre r2`, kind: 'handoff' },
      { at: t('17:20'), by: LEAD, text: 'PR 12 ouverte', kind: 'note' },
      { at: t('17:30'), by: LEAD, text: 'Fusionner ?', kind: 'ask' },
      { at: t('17:40'), by: LEAD, text: 'Attend ta réponse', kind: 'note' },
      { at: t('17:50'), by: PERSON, text: 'Oui', kind: 'answer' }
    ]);
    expect(d.proofs).toEqual([
      { kind: 'evidence', label: 'https://ci.example/run/1', ref: 'https://ci.example/run/1' },
      { kind: 'pr', label: '12', ref: 'pr:12' },
      { kind: 'branch', label: 'fix/code-block', ref: 'branch:fix/code-block' },
      { kind: 'review', label: 'approved', ref: 'review:approved' }
    ]);
    expect(d.history).toEqual([
      { at: t('17:00'), from: PERSON, to: COORD, state: 'handed-off' },
      { at: t('17:05'), from: COORD, to: LEAD, state: 'blocked' }
    ]);
  });

  it('an ask card\'s detail is its question; an unknown id says so', async () => {
    const { board } = boardOf({ rows: [row('lone', LEAD, PERSON, 'pending', '19:30', { humanIntent: 'decision' })], asks: [ask('lone')] });
    expect((await board.detail('lone')).thread).toEqual([{ at: t('19:30'), by: LEAD, text: 'Fusionner lone ?', kind: 'ask' }]);
    expect(await board.detail('nope')).toMatchObject({ id: 'nope', thread: [], proofs: [], history: [], error: 'not_found' });
  });
});
