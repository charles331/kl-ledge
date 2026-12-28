import { describe, it, expect } from 'vitest';
import type { CardRow } from '../src/daemon/mockups.js';
import { CARD_REPORT_MAX, CARD_REPORTS_MAX, OpenRigBoardChangedSchema, parseBoardCards, ServerMessageSchema, type BoardDenied, type HumanAsk, type OpenRigState, type Session, type ThreadItem } from '@ledge/protocol';
import { CHAIN_MAX, createBoard, HANDOFF_MAX, deniedOf, DELIVERED_MS, EARLIER_MAX, restingWithWork, STALLED_MS, type BoardDeps } from '../src/daemon/openrigBoard.js';
import { createBoardWatch } from '../src/daemon/boardNotices.js';
import type { GateEnvelope } from '../src/daemon/openrigGate.js';
import { DETAIL_BYTES } from '../src/daemon/openrigTasks.js';
import { createRequests, missionLine } from '../src/daemon/openrigRequests.js';
import { CANCELED, LIFTED, REASSIGNED } from '../src/daemon/openrigWords.js';
import { BACK, COORD, fakeRig, LEAD, MAX, node, NOW, PERSON, QA, rig, row, RUNNING, step, t, type Row } from './openrig-fixtures.js';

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
  now?: () => number; seen?: (id: string) => string | undefined; fail?: (path: string) => boolean; asksFail?: boolean; background?: (seat: string) => boolean; denied?: (seat: string) => BoardDenied | undefined; archiveAfter?: number | (() => number); proofState?: BoardDeps['proofState']; mockups?: BoardDeps['mockups'] }) {
  const f = fakeRig({ rows: o.rows, steps: o.steps, fail: o.fail });
  const board = createBoard({
    state: async () => o.state ?? stateWith(), http: f.http, now: o.now ?? (() => NOW),
    asks: async () => { if (o.asksFail) throw new Error('down'); return o.asks ?? []; },
    journal: async () => o.journal ?? [], seen: o.seen ?? (() => undefined), ...(o.background ? { background: o.background } : {}), ...(o.proofState ? { proofState: o.proofState } : {}), ...(o.denied ? { denied: o.denied } : {}), ...(o.mockups ? { mockups: o.mockups } : {}),
    ...(o.archiveAfter ? { archiveAfter: typeof o.archiveAfter === 'function' ? o.archiveAfter : () => o.archiveAfter as number } : {})
  });
  return { ...f, board };
}
const card = (cards: unknown[], id: string) => parseBoardCards(cards).find(c => c.id === id);

describe('#162 board: constants', () => {
  it('as the brief fixes them', () => {
    expect(STALLED_MS).toBe(15 * 60_000);
    expect(DELIVERED_MS).toBe(24 * 3_600_000);
    expect(CHAIN_MAX).toBe(8);
    expect(HANDOFF_MAX).toBe(64);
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
  it('blocked on a row someone else made: a real wait, the card names it', async () => {
    const rows = [row('b1', PERSON, LEAD, 'blocked', '18:00', { blockedOn: 'q-x', tsUpdated: t('18:10') }), row('q-x', QA, BACK, 'pending', '18:05', { summary: 'PR 4, back' })];
    const r = await boardOf({ rows, steps: { b1: [step('pending', '18:00', PERSON, 'created'), step('blocked', '18:10', LEAD, 'Attend la PR 4')] } }).board.read();
    expect(card(r.cards, 'b1')).toMatchObject({ column: 'waiting', kind: 'blocked', since: t('18:10'), holder: { seat: LEAD }, waitsOn: { kind: 'row', qitemId: 'q-x', text: 'PR 4, back', holder: BACK, state: 'pending' } });
    // The row it waits on is review-qa's to the back, in no mission: a task « sans mission » of its own (#217).
    expect(card(r.cards, 'q-x')).toMatchObject({ loose: true });
    expect(card(r.cards, 'b1')!.loose).toBeUndefined();
  });

  it('blocked on a row: the card says who holds that row and its state, from the row, else from OpenRig\'s blocker, never guessed', async () => {
    const DESIGN = 'design-ux@ledge-dev';
    // Made by another seat than the card's holder: no delegation, a real wait.
    const blocked = (extra: Partial<Row> = {}) => row('b1', PERSON, LEAD, 'blocked', '18:00', { blockedOn: 'q-x', tsUpdated: t('18:10'), ...extra });
    const read = async (rows: Row[]) => card((await boardOf({ rows }).board.read()).cards, 'b1')!.waitsOn;
    expect(await read([blocked(), row('q-x', QA, DESIGN, 'in-progress', '18:05', { summary: 'Maquette', claimedAt: t('18:06') })]))
      .toEqual({ kind: 'row', text: 'Maquette', qitemId: 'q-x', holder: DESIGN, state: 'in-progress' });
    // The row is not read: OpenRig's word on it, when it names that row.
    const told = { waiting: { blocker: { ref: 'q-x', owner: DESIGN, state: 'in-progress' } } };
    expect(await read([blocked(told)])).toEqual({ kind: 'row', text: 'q-x', qitemId: 'q-x', holder: DESIGN, state: 'in-progress' });
    // Neither: no holder, no state.
    expect(await read([blocked()])).toEqual({ kind: 'row', text: 'q-x', qitemId: 'q-x' });
    expect(await read([blocked({ waiting: { blocker: { ref: 'q-other', owner: DESIGN, state: 'in-progress' } } })])).toEqual({ kind: 'row', text: 'q-x', qitemId: 'q-x' });
  });

  it('5B: blocked on another seat\'s row that moves: « En cours », held by that row\'s holder, saying that row; a task\'s place stays its own', async () => {
    const steps = { b1: [step('pending', '18:00', PERSON, 'created'), step('blocked', '18:10', LEAD, 'Attend la PR 4')] };
    const blocked = (extra: Partial<Row> = {}) => row('b1', PERSON, LEAD, 'blocked', '18:00', { blockedOn: 'q-x', tsUpdated: t('18:10'), ...extra });
    const moving = row('q-x', QA, BACK, 'in-progress', '18:05', { summary: 'PR 4, back', claimedAt: t('18:06') });
    const { board } = boardOf({ rows: [blocked(), moving], steps, state: stateWith({ [BACK]: 'running' }) });
    const r = await board.read();
    expect(card(r.cards, 'b1')).toMatchObject({ column: 'running', kind: 'working', since: t('18:10'), holder: { seat: BACK, activity: 'running' }, fact: 'PR 4, back',
      waitsOn: { kind: 'row', qitemId: 'q-x', holder: BACK, state: 'in-progress' } });
    // Known from OpenRig's word on it alone, the row unread: the same.
    const told = blocked({ waiting: { blocker: { ref: 'q-x', owner: BACK, state: 'in-progress' } } });
    expect(card((await boardOf({ rows: [told], steps }).board.read()).cards, 'b1')).toMatchObject({ column: 'running', kind: 'working', holder: { seat: BACK } });
    // Not moving, or held by nobody known: a wait still.
    for (const state of ['pending', 'blocked']) {
      const other = row('q-x', QA, BACK, state, '18:05', { summary: 'PR 4, back' });
      expect(card((await boardOf({ rows: [blocked(), other], steps }).board.read()).cards, 'b1')).toMatchObject({ column: 'waiting', kind: 'blocked', holder: { seat: LEAD } });
    }
    expect(card((await boardOf({ rows: [blocked()], steps }).board.read()).cards, 'b1')).toMatchObject({ column: 'waiting', kind: 'blocked' });
    // The card's own task says where its row is: blocked.
    const detail = await board.detail('b1');
    expect(detail.tasks?.find(x => x.id === 'b1')).toMatchObject({ state: 'waiting', kind: 'blocked' });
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

  it('a chain beyond HANDOFF_MAX or with an erased predecessor is shown partial', async () => {
    const long: Row[] = Array.from({ length: HANDOFF_MAX + 2 }, (_, i) => row(`l${i}`, i === 0 ? PERSON : LEAD, BACK, i === HANDOFF_MAX + 1 ? 'in-progress' : 'handed-off', '17:00',
      { ...(i ? { handedOffFrom: `l${i - 1}` } : {}), ...(i === HANDOFF_MAX + 1 ? { claimedAt: t('17:01') } : { handedOffTo: BACK }) }));
    const a = await boardOf({ rows: long, state: stateWith({ [BACK]: 'running' }) }).board.read();
    expect(parseBoardCards(a.cards).map(c => [c.id, c.kind, c.partial])).toEqual([['l2', 'working', true]]);
    expect(a.partial).toBe(true);
    const erased = [row('e2', LEAD, BACK, 'in-progress', '17:00', { handedOffFrom: 'gone', claimedAt: t('17:01') })];
    const b = await boardOf({ rows: erased, state: stateWith({ [BACK]: 'running' }) }).board.read();
    expect(parseBoardCards(b.cards).map(c => [c.id, c.partial])).toEqual([['e2', true]]);
  });
});

describe('#162 board: whose cards', () => {
  it('the chains the person, the coordinator or Max started; a seat\'s own work is « sans mission » (#217); a sweep, a row to a person or inside the kernel are not cards', async () => {
    const rows = [
      row('mine1', MAX, LEAD, 'in-progress', '18:00', { claimedAt: t('18:01') }),
      row('own', LEAD, BACK, 'in-progress', '18:00', { claimedAt: t('18:01') }),
      row('qitem-recovery-0a1b2c3d4e5f6a7b', LEAD, LEAD, 'pending', '18:00', { tags: ['stuck-sweep-finding'] }),
      row('toPerson', LEAD, PERSON, 'pending', '18:00', { humanIntent: 'decision' }),
      row('kern', MAX, 'advisor-agent@kernel', 'pending', '18:00')
    ];
    const r = await boardOf({ rows }).board.read();
    expect(parseBoardCards(r.cards).map(c => [c.id, c.loose])).toEqual([['mine1', undefined], ['own', true]]);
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

  it('missions come from mission:<id> tags, titled by their first request (#217)', async () => {
    const rows = [row('m1', PERSON, LEAD, 'in-progress', '19:00', { claimedAt: t('19:01'), tags: ['mission:site-v2', 'pr:12'] }), row('m2', PERSON, BACK, 'pending', '19:00')];
    const r = await boardOf({ rows }).board.read();
    expect(r.missions).toEqual([{ id: 'site-v2', title: 'titre m1' }]);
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
    // OpenRig is what does not answer: the machine is not said offline.
    // The time of the last full read stays, for « hors ligne · dernière lecture à … ».
    expect(await board.read()).toEqual({ openrig: 'unreachable', missions: [], cards: [], fullReadAt: new Date(NOW).toISOString() });
    expect(board.stalledNow().map(c => c.id)).toEqual(['s1']);
  });

  it('asks, the journal or a list that cannot be read: the board says partial', async () => {
    const rows = [row('x1', PERSON, BACK, 'pending', '19:00')];
    expect((await boardOf({ rows, asksFail: true }).board.read()).partial).toBe(true);
    const r = await boardOf({ rows, fail: p => p.includes('updatedSince') }).board.read();
    expect(r.partial).toBe(true);
    expect(card(r.cards, 'x1')).toBeDefined();
  });
  it('a read says when it was made, and when the last full one was: a partial or failed read keeps the full one\'s time', async () => {
    const rows = [row('x1', PERSON, BACK, 'pending', '19:00')];
    let at = Date.parse('2026-12-28T07:12:00.000Z'), partial = false, up = true;
    const { board } = boardOf({ rows, now: () => at, fail: p => !up || (partial && p.includes('updatedSince')) });
    const first = await board.read();
    expect(first).toMatchObject({ readAt: '2026-12-28T07:12:00.000Z', fullReadAt: '2026-12-28T07:12:00.000Z' });
    expect(first.partial).toBeUndefined();
    partial = true; at = Date.parse('2026-12-28T07:42:15.000Z');
    expect(await board.read()).toMatchObject({ partial: true, readAt: '2026-12-28T07:42:15.000Z', fullReadAt: '2026-12-28T07:12:00.000Z' });
    up = false; at += 15_000;
    const down = await board.read();
    expect(down.openrig).toBe('unreachable');
    expect(down.readAt).toBeUndefined();
    expect(down.fullReadAt).toBe('2026-12-28T07:12:00.000Z');
    up = true; partial = false; at += 15_000;
    expect(await board.read()).toMatchObject({ readAt: '2026-12-28T07:42:45.000Z', fullReadAt: '2026-12-28T07:42:45.000Z' });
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
    // First read: two lists, each chain's predecessor (older than a day), each card's last row's journal, those « sans mission » too.
    expect(first).toBe(2 + 100 + 200);
    await board.read();
    expect(calls.slice(first)).toHaveLength(2);
    expect(calls.slice(first).every(c => c.startsWith('/api/queue/list?'))).toBe(true);
  });
});

describe('#162 board: a card\'s detail', () => {
  it('a card\'s detail stops at its budget on a slow OpenRig and gives what it read, marked partial', async () => {
    // A mission of hundreds of rows, each read taking its time: read one after another, the detail took minutes and the panel waited on.
    const rows = Array.from({ length: 300 }, (_, i) => row(`m${i}`, LEAD, BACK, 'done', '10:00', { tags: ['mission:big'] }));
    const f = fakeRig({ rows });
    const slow: typeof f.http = async (m, url, body) => { await new Promise(r => setTimeout(r, 20)); return f.http(m, url, body); };
    const board = createBoard({ state: async () => stateWith(), http: slow, now: () => NOW, asks: async () => [], journal: async () => [], seen: () => undefined, detailBudgetMs: 300 });
    const started = Date.now();
    const d = await board.detail('mission:big');
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(d.error).toBe('partial');
    expect(d.history.length).toBeGreaterThan(0);
  });

  it('a card whose row OpenRig does not give back is unreachable, not « not found »', async () => {
    const { board } = boardOf({ rows: [row('r1', LEAD, BACK, 'in-progress', '10:00')], fail: path => path.startsWith('/api/queue/r1') });
    expect(await board.detail('r1')).toMatchObject({ id: 'r1', error: 'unreachable', history: [] });
  });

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
      { kind: 'pr', label: '12', ref: 'pr:12', state: 'unverified' },
      { kind: 'branch', label: 'fix/code-block', ref: 'branch:fix/code-block' },
      { kind: 'review', label: 'approved', ref: 'review:approved', state: 'passed' }
    ]);
    expect(d.history).toEqual([
      { at: t('17:00'), from: PERSON, to: COORD, state: 'handed-off', title: 'titre r1' },
      { at: t('17:05'), from: COORD, to: LEAD, state: 'blocked', title: 'titre r2' }
    ]);
  });

  it('an ask card\'s detail is its question; an unknown id says so', async () => {
    const { board } = boardOf({ rows: [row('lone', LEAD, PERSON, 'pending', '19:30', { humanIntent: 'decision' })], asks: [ask('lone')] });
    expect((await board.detail('lone')).thread).toEqual([{ at: t('19:30'), by: LEAD, text: 'Fusionner lone ?', kind: 'ask' }]);
    expect(await board.detail('nope')).toMatchObject({ id: 'nope', thread: [], proofs: [], history: [], error: 'not_found' });
  });
});

// The Missions board follows delegation: a seat that creates a row and blocks its own on it has handed its work on. One card per request,
// its column, kind and holder from the row that has the work (live shape of 2026-12-22: the person → coordinator → a lead → a deployer).
describe('board: a delegation followed through blockedOn', () => {
  const PLS = 'pilot-lead@story-development', OPS = 'ops-deployer@story-development', OTTO = 'otto@external';
  const withStory = (activity: Record<string, string> = {}): OpenRigState => {
    const s = stateWith(activity);
    const n = (id: string, seat: string) => node(id, seat, activity[seat] ? { activity: activity[seat] } : {});
    return { ...s, rigs: [...s.rigs, rig('story-development', [n('pilot.lead', PLS), n('ops.deployer', OPS)])] };
  };
  /** The person's request, the coordinator's row to the lead, the lead's row to the deployer: each blocked on the next. */
  const live = (end: Partial<Row> = {}): Row[] => [
    row('req', PERSON, COORD, 'blocked', '19:00', { blockedOn: 'lead', claimedAt: t('19:01'), summary: 'Déployer en PDV', tsUpdated: t('19:45') }),
    row('lead', COORD, PLS, 'blocked', '19:45', { blockedOn: 'ops', claimedAt: t('19:45'), tsUpdated: t('19:46') }),
    row('ops', PLS, OPS, 'in-progress', '19:46', { claimedAt: t('19:46'), tsUpdated: t('19:50'), ...end })
  ];

  it('one card for the request, held by the seat with the work; the rows it went through are no cards; gestures, cardOf and merged follow', async () => {
    const { board } = boardOf({ rows: live(), state: withStory({ [OPS]: 'running' }) });
    const r = await board.read();
    expect(parseBoardCards(r.cards).map(c => c.id)).toEqual(['req']);
    expect(card(r.cards, 'req')).toMatchObject({ column: 'running', kind: 'working', title: 'Déployer en PDV', holder: { seat: OPS, activity: 'running' } });
    expect(board.lastRow('req')).toBe('ops');
    expect(['req', 'lead', 'ops'].map(x => board.cardOf(x))).toEqual(['req', 'req', 'req']);
    expect(board.merged().get('req')).toEqual(['lead', 'ops']);
    // « Annuler » stops the whole request: its open rows, the request first.
    expect(board.openRows('req')).toEqual(['req', 'lead', 'ops']);
    // The coordinator no longer « handles » it: the deployer does.
    expect(r.coordinator?.handling).toBe(0);
  });

  it('the end waits on an external gate: « En attente », held by that seat, its wait named', async () => {
    const r = await boardOf({ rows: live({ state: 'blocked', blockedOn: 'external:pdv-plan-permission-approval' }), state: withStory() }).board.read();
    expect(parseBoardCards(r.cards)).toHaveLength(1);
    expect(card(r.cards, 'req')).toMatchObject({ column: 'waiting', kind: 'held', holder: { seat: OPS }, waitsOn: { kind: 'wake', text: 'pdv-plan-permission-approval' } });
  });

  it('the end waits on the person: « À toi », the question on the request\'s card', async () => {
    const rows = [...live({ state: 'blocked', blockedOn: 'ask1' }), row('ask1', OPS, PERSON, 'pending', '19:55', { humanIntent: 'decision' })];
    const r = await boardOf({ rows, asks: [ask('ask1', { from: { seat: OPS, rig: 'story-development', role: 'deployer' } })], state: withStory() }).board.read();
    expect(parseBoardCards(r.cards).map(c => c.id)).toEqual(['req']);
    expect(card(r.cards, 'req')).toMatchObject({ column: 'mine', kind: 'question', asks: ['ask1'], holder: { seat: OPS } });
  });

  it('the end idle with nothing moving for 15 min: « Lâchée » by the usual rule, on the request\'s card', async () => {
    const r = await boardOf({ rows: live(), state: withStory(), now: () => Date.parse(t('20:05')) }).board.read();
    expect(card(r.cards, 'req')).toMatchObject({ column: 'waiting', kind: 'stalled', holder: { seat: OPS }, stalledSince: t('19:50') });
  });

  it('the coordinator\'s own follow-up waiting on a row another gave: the follow-up is the card, held by the seat at work', async () => {
    const rows = [
      row('follow', COORD, COORD, 'blocked', '19:24', { blockedOn: 'otto', summary: 'Suivre la demande d\'Otto' }),
      row('otto', OTTO, LEAD, 'blocked', '19:22', { blockedOn: 'back', claimedAt: t('19:25'), tsUpdated: t('19:26') }),
      row('back', LEAD, BACK, 'in-progress', '19:26', { claimedAt: t('19:26') })
    ];
    const r = await boardOf({ rows, state: stateWith({ [BACK]: 'running' }) }).board.read();
    expect(parseBoardCards(r.cards).map(c => c.id)).toEqual(['follow']);
    expect(card(r.cards, 'follow')).toMatchObject({ column: 'running', kind: 'working', title: 'Suivre la demande d\'Otto', holder: { seat: BACK } });
  });

  it('the live board: five cards before, three now (the request, the follow-up, an unrelated piece of work)', async () => {
    const rows = [
      ...live(),
      row('follow', COORD, COORD, 'blocked', '19:24', { blockedOn: 'otto' }),
      row('otto', OTTO, LEAD, 'blocked', '19:22', { blockedOn: 'back', claimedAt: t('19:25') }),
      row('back', LEAD, BACK, 'in-progress', '19:26', { claimedAt: t('19:26') }),
      row('other', PERSON, QA, 'in-progress', '19:30', { claimedAt: t('19:30') })
    ];
    const r = await boardOf({ rows, state: withStory({ [OPS]: 'running', [BACK]: 'running', [QA]: 'running' }) }).board.read();
    expect(parseBoardCards(r.cards).map(c => c.id).sort()).toEqual(['follow', 'other', 'req']);
  });

  // review-qa's probe: three levels of givers' rows, in any order the queue lists them (OpenRig's own is newest first).
  it('nested delegations give one card whatever the order of the open rows', async () => {
    const nested = (): Row[] => [
      row('req', PERSON, COORD, 'blocked', '19:30', { blockedOn: 'f', claimedAt: t('19:31'), summary: 'Demande', tsUpdated: t('19:32') }),
      row('l', COORD, LEAD, 'in-progress', '19:05', { claimedAt: t('19:05'), tsUpdated: t('19:50') }),
      row('f', COORD, COORD, 'blocked', '19:00', { blockedOn: 'l', claimedAt: t('19:00'), summary: 'Suivi', tsUpdated: t('19:06') })
    ];
    const orders = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
    for (const o of orders) {
      const rows = o.map(i => nested()[i]!);
      const { board } = boardOf({ rows, state: stateWith({ [LEAD]: 'running' }) });
      const r = await board.read();
      expect(parseBoardCards(r.cards).map(c => c.id), o.join()).toEqual(['req']);
      expect(card(r.cards, 'req')).toMatchObject({ column: 'running', holder: { seat: LEAD } });
      expect(board.lastRow('req')).toBe('l');
      expect(board.openRows('req'), o.join()).toEqual(['req', 'f', 'l']);
    }
  });

  // The rows as OpenRig wrote them on 2026-12-22 (#221's two installers): the coordinator's row to the lead, the lead's row to the
  // back-end developer, that one's row to the front-end developer at work, and the back-end developer's own follow-up waiting on the
  // lead's row too. These lock what the board does with them; they do not reproduce the « En attente » the owner reported then, which
  // these rows do not give. The follow-up is a seat's own work in no mission: a card « sans mission » beside the chain's (#217).
  describe('the live chain of three delegations', () => {
    const FRONT = 'dev-front-2@ledge-dev';
    const top = () => row('a', COORD, LEAD, 'blocked', '20:42', { blockedOn: 'b', claimedAt: t('20:42'), summary: 'Deux installeurs', tsUpdated: t('20:43') });
    const follow = () => row('f', BACK, BACK, 'blocked', '20:31', { blockedOn: 'b', claimedAt: t('20:31'), summary: 'Suivi', tsUpdated: t('20:46') });
    const at = (hhmm: string) => () => Date.parse(t(hhmm));

    it('follows it to the end, in any order the queue lists the rows: « En cours », held by the seat at work', async () => {
      const rows = [
        top(),
        row('b', LEAD, BACK, 'blocked', '20:43', { blockedOn: 'c', claimedAt: t('20:43'), tsUpdated: t('20:56') }),
        row('c', BACK, FRONT, 'in-progress', '20:56', { claimedAt: t('20:56'), tsUpdated: t('20:57') }),
        follow()
      ];
      for (const o of [[0, 1, 2, 3], [3, 2, 1, 0], [1, 3, 0, 2], [2, 0, 3, 1]]) {
        const { board } = boardOf({ rows: o.map(i => rows[i]!), state: stateWith({ [FRONT]: 'running' }), now: at('21:04') });
        const r = await board.read();
        expect(parseBoardCards(r.cards).map(c => [c.id, c.loose ?? false]), o.join()).toEqual([['a', false], ['f', true]]);
        expect(card(r.cards, 'a'), o.join()).toMatchObject({ column: 'running', kind: 'working', holder: { seat: FRONT } });
        expect(board.lastRow('a')).toBe('c');
        expect(board.openRows('a')).toEqual(['a', 'b', 'c']);
      }
    });

    // OpenRig, when the row waited on is handed back to the waiting row's own holder, ends the wait: the waiting row goes back to
    // « pending » and keeps its claimedAt (queue-repository's auto-unpark). The work is that holder's again: « En cours », not « En attente ».
    it('the end handed back to the seat that waits on it: that seat\'s row resumes, « En cours » with it', async () => {
      const rows = [
        top(),
        row('b', LEAD, BACK, 'pending', '20:43', { claimedAt: t('20:43'), tsUpdated: t('21:05'), waiting: { lastMeaningfulChange: { at: t('21:05') } } }),
        row('c', BACK, FRONT, 'handed-off', '20:56', { claimedAt: t('20:56'), tsUpdated: t('21:05'), handedOffTo: BACK, closureReason: 'handed_off_to', closureTarget: BACK }),
        row('d', FRONT, BACK, 'pending', '21:05', { handedOffFrom: 'c', tsUpdated: t('21:05') }),
        follow()
      ];
      // The journal still names the row waited on, which is how the board knows it is this card's.
      const steps = { b: [step('blocked', '20:56', BACK, 'Confié au front', { closureTarget: 'c' }), step('pending', '21:05', 'queue@system', 'blocker resolved')] };
      for (const activity of ['running', 'idle']) {
        const { board } = boardOf({ rows, steps, state: stateWith({ [BACK]: activity }), now: at('21:06') });
        const r = await board.read();
        expect(parseBoardCards(r.cards).map(c => [c.id, c.loose ?? false]), activity).toEqual([['a', false], ['f', true]]);
        expect(card(r.cards, 'a'), activity).toMatchObject({ column: 'running', kind: 'working', holder: { seat: BACK } });
        expect(board.lastRow('a')).toBe('b');
      }
    });

    it('a loop of delegations inside the chain ends the read and the detail, the card on the last row before it closes', async () => {
      const rows = [
        top(),
        row('b', LEAD, BACK, 'blocked', '20:43', { blockedOn: 'c', claimedAt: t('20:43') }),
        row('c', BACK, FRONT, 'blocked', '20:56', { blockedOn: 'e', claimedAt: t('20:56') }),
        // The front-end developer's row back to the back-end developer, which waits on the row it came from.
        row('e', FRONT, BACK, 'blocked', '20:58', { blockedOn: 'c', claimedAt: t('20:58') })
      ];
      const { board } = boardOf({ rows, state: stateWith({ [BACK]: 'running' }), now: at('21:04') });
      const r = await board.read();
      expect(parseBoardCards(r.cards).map(c => c.id)).toEqual(['a']);
      expect(card(r.cards, 'a')).toMatchObject({ column: 'waiting', kind: 'blocked', holder: { seat: BACK }, waitsOn: { kind: 'row', qitemId: 'c' } });
      expect(board.lastRow('a')).toBe('e');
      expect(board.openRows('a')).toEqual(['a', 'b', 'c', 'e']);
      await expect(board.detail('a')).resolves.toBeTruthy();
    });

    // OpenRig closes the row waited on and releases the waiting row in one step: pending again, no blockedOn, claimedAt kept.
    it('the end done: the row that waited on it is its holder\'s work again, « En cours » with that seat', async () => {
      const rows = [
        top(),
        row('b', LEAD, BACK, 'pending', '20:43', { claimedAt: t('20:43'), tsUpdated: t('21:03'), waiting: { lastMeaningfulChange: { at: t('21:03') } } }),
        row('c', BACK, FRONT, 'done', '20:56', { claimedAt: t('20:56'), tsUpdated: t('21:03'), closureReason: 'no-follow-on' })
      ];
      const { board } = boardOf({ rows, state: stateWith({ [BACK]: 'idle' }), now: at('21:04') });
      const r = await board.read();
      expect(parseBoardCards(r.cards).map(c => c.id)).toEqual(['a']);
      expect(card(r.cards, 'a')).toMatchObject({ column: 'running', kind: 'working', holder: { seat: BACK } });
      expect(board.lastRow('a')).toBe('b');
    });
  });

  it('a wait on a row another seat made stays « Bloquée »; two rows waiting on each other both stay cards', async () => {
    const mutual = [row('x1', PERSON, LEAD, 'blocked', '19:00', { blockedOn: 'x2' }), row('x2', PERSON, BACK, 'blocked', '19:00', { blockedOn: 'x1' })];
    const r = await boardOf({ rows: mutual }).board.read();
    expect(parseBoardCards(r.cards).map(c => c.id).sort()).toEqual(['x1', 'x2']);
    expect(parseBoardCards(r.cards).every(c => c.kind === 'blocked')).toBe(true);
  });

  it('a delegation that ended is the card\'s: no « Livré » card of its own, its news counted on the request', async () => {
    const rows = [
      row('req', PERSON, COORD, 'in-progress', '19:00', { claimedAt: t('19:01'), tsUpdated: t('19:58') }),
      row('lead', COORD, LEAD, 'done', '19:45', { closureReason: 'no-follow-on', tsUpdated: t('19:57') })
    ];
    const steps = { req: [step('pending', '19:00', PERSON, 'created'), step('blocked', '19:45', COORD, 'Confié au lead', { closureTarget: 'lead' }), step('pending', '19:57', 'queue@system', 'blocker resolved')] };
    const { board } = boardOf({ rows, steps, state: stateWith({ [COORD]: 'running' }), journal: [env('d1', 'update', 'lead', { receivedAt: t('19:57') })] });
    const r = await board.read();
    expect(parseBoardCards(r.cards).map(c => c.id)).toEqual(['req']);
    expect(card(r.cards, 'req')).toMatchObject({ column: 'running', holder: { seat: COORD }, updates: 1 });
    expect(board.cardOf('lead')).toBe('req');
    // Once the request ends too, it is the one « Livré » card.
    const done = [{ ...rows[0]!, state: 'done', closureReason: 'no-follow-on', tsUpdated: t('19:59') }, rows[1]!];
    const after = await boardOf({ rows: done, steps }).board.read();
    expect(parseBoardCards(after.cards).map(c => [c.id, c.column])).toEqual([['req', 'delivered']]);
  });

  /** A closed mission whose delegation was handed on `n` times before it ended (design-ux ↔ review-qa rounds). */
  const handedOn = (n: number) => {
    const rows = [
      row('req', PERSON, COORD, 'done', '19:00', { tags: ['mission:M1'], closureReason: 'no-follow-on', tsUpdated: t('19:59') }),
      ...Array.from({ length: n + 1 }, (_, i) => row(`d${i}`, i ? LEAD : COORD, LEAD, i === n ? 'done' : 'handed-off', '19:45',
        { ...(i ? { handedOffFrom: `d${i - 1}` } : {}), ...(i < n ? { handedOffTo: LEAD } : { closureReason: 'no-follow-on' }), tsUpdated: t('19:57') }))
    ];
    const steps = { req: [step('pending', '19:00', PERSON, 'created'), step('blocked', '19:45', COORD, 'Confié au lead', { closureTarget: 'd0' }), step('pending', '19:57', 'queue@system', 'blocker resolved')] };
    return boardOf({ rows, steps }).board.read();
  };

  it('a closed mission whose delegation was handed on more than 8 times is « Livré », read whole', async () => {
    const r = await handedOn(12);
    expect(parseBoardCards(r.cards).map(c => [c.column, c.kind, c.partial])).toEqual([['delivered', 'delivered', undefined]]);
  });

  it('a delegation handed on beyond HANDOFF_MAX stays read in part: never « Livré »', async () => {
    const r = await handedOn(HANDOFF_MAX + 1);
    // The mission waits; the chain's tail, not traced back to it, is a card of its own, read in part too.
    expect(parseBoardCards(r.cards).map(c => [c.mission, c.column, c.kind, c.partial])).toEqual([['M1', 'waiting', 'blocked', true], [undefined, 'delivered', 'delivered', true]]);
  });

  // review-qa2 on 24f94aa4c: the ended delegations used to be looked for only while fewer than CHAIN_MAX * 2 rows were taken, so an open
  // delegation handed on 16 times hid an earlier one that ended: its row was a « Livré » card of its own, its news not on the request.
  it('a delegation that ended stays the card\'s beside an open delegation handed on 16 times', async () => {
    const n = 16;
    const rows = [
      row('req', PERSON, COORD, 'blocked', '19:00', { tags: ['mission:M1'], blockedOn: 'd0', claimedAt: t('19:01'), tsUpdated: t('19:45') }),
      row('e0', COORD, BACK, 'done', '19:10', { closureReason: 'no-follow-on', tsUpdated: t('19:40') }),
      ...Array.from({ length: n + 1 }, (_, i) => row(`d${i}`, i ? LEAD : COORD, LEAD, i === n ? 'in-progress' : 'handed-off', '19:45',
        { ...(i ? { handedOffFrom: `d${i - 1}` } : {}), ...(i < n ? { handedOffTo: LEAD } : { claimedAt: t('19:50') }), tsUpdated: t('19:50') }))
    ];
    const steps = { req: [step('pending', '19:00', PERSON, 'created'), step('blocked', '19:10', COORD, 'Confié au back', { closureTarget: 'e0' }),
      step('pending', '19:40', 'queue@system', 'blocker resolved'), step('blocked', '19:45', COORD, 'Confié au lead', { closureTarget: 'd0' })] };
    const { board } = boardOf({ rows, steps, state: stateWith({ [LEAD]: 'running' }), journal: [env('d1', 'update', 'e0', { receivedAt: t('19:40') })] });
    const r = await board.read();
    expect(parseBoardCards(r.cards).map(c => [c.id, c.mission, c.column, c.partial])).toEqual([['req', 'M1', 'running', undefined]]);
    expect(card(r.cards, 'req')).toMatchObject({ holder: { seat: LEAD }, updates: 1 });
    expect(board.cardOf('e0')).toBe('req');
  });

  it('the detail follows the work down: the delegated rows\' notes and steps are in the thread and the history', async () => {
    const steps = { ops: [step('in-progress', '19:48', OPS, 'Plan lancé')] };
    const d = await boardOf({ rows: live(), steps, state: withStory() }).board.detail('req');
    expect(d.history.map(h => h.to)).toEqual([COORD, PLS, OPS]);
    expect(d.thread.map(x => x.text)).toContain('Plan lancé');
  });
});

// Issue #1 on the board: a seat at its prompt with work in the background (the Rigs view's hollow blue dot) is working.
describe('board: a seat resting with work in the background', () => {
  it('is « En cours », not « Lâchée »; without it the same card is « Lâchée »', async () => {
    const rows = [row('w', PERSON, BACK, 'in-progress', '19:00', { claimedAt: t('19:00') })];
    const b = boardOf({ rows, background: s => s === BACK });
    const bg = await b.board.read();
    // No delegation: « Annuler » keeps to the card's own row (lastRow), as before.
    expect(b.board.openRows('w')).toEqual([]);
    expect(card(bg.cards, 'w')).toMatchObject({ column: 'running', kind: 'working', holder: { seat: BACK, activity: 'idle' } });
    const none = await boardOf({ rows, background: () => false }).board.read();
    expect(card(none.cards, 'w')).toMatchObject({ column: 'waiting', kind: 'stalled' });
  });

  it('its work in the background ended: « Lâchée » 15 min after it was last seen at work, not at once', async () => {
    let at = Date.parse(t('20:00')), busy = true;
    const { board } = boardOf({ rows: [row('w', PERSON, BACK, 'in-progress', '19:00', { claimedAt: t('19:00') })], now: () => at, background: () => busy });
    expect(card((await board.read()).cards, 'w')).toMatchObject({ kind: 'working' });
    busy = false; at += 14 * 60_000;
    expect(card((await board.read()).cards, 'w')).toMatchObject({ kind: 'working' });
    at += 60_000;
    expect(card((await board.read()).cards, 'w')).toMatchObject({ kind: 'stalled', stalledSince: t('20:00') });
  });
});

describe('restingWithWork: the seat\'s Ledge session at rest with work in the background', () => {
  const at = t('19:00');
  const sess = (extra: Partial<Session> = {}): Session => ({ id: 's1', name: 'back', tool: 'claude', cwd: '/w', project: 'w', title: 'back', tmuxSession: 'ledge-s1',
    state: 'idle', helpers: [], startedAt: at, lastActivityAt: at, source: 'launcher', rig: { seat: BACK, name: 'ledge-dev' }, ...extra });
  const cmd = { id: 'b1', label: 'pnpm test', since: at };
  it('at rest with a command or a subagent at work: yes; at work, ended, archived, another seat or nothing running: no', () => {
    expect(restingWithWork([sess({ background: [cmd] })], BACK)).toBe(true);
    expect(restingWithWork([sess({ helpers: [{ id: 'h', state: 'working' } as Session['helpers'][number]] })], BACK)).toBe(true);
    expect(restingWithWork([sess()], BACK)).toBe(false);
    expect(restingWithWork([sess({ background: [cmd], state: 'working' })], BACK)).toBe(false);
    expect(restingWithWork([sess({ background: [cmd], state: 'exited' })], BACK)).toBe(false);
    expect(restingWithWork([sess({ background: [cmd], archivedAt: at })], BACK)).toBe(false);
    expect(restingWithWork([sess({ background: [cmd] })], LEAD)).toBe(false);
  });
});

// The board's archive (docs/mockups/ledge-openrig-board-archive.md): « Livré » keeps a task for the machine's delay, the archive has
// the ones that ended before, newest first, by pages, as « Livré » shows them.
describe('board: the « Livré » delay and the archive', () => {
  const H = 3_600_000;
  const ago = (h: number) => new Date(NOW - h * H).toISOString();
  const done = (id: string, h: number, extra: Partial<Row> = {}): Row =>
    row(id, PERSON, BACK, 'done', '10:00', { closureReason: 'no-follow-on', tsCreated: ago(h + 1), tsUpdated: ago(h), summary: `Tâche ${id}`, ...extra });
  const rows = (): Row[] => [done('d1', 20), done('d2', 30), done('d3', 50, { tags: ['mission:site-v2'] }),
    row('x4', PERSON, QA, 'canceled', '10:00', { closureReason: 'canceled', resolution: 'Plus utile', tsCreated: ago(80), tsUpdated: ago(79) })];
  const livre = (cards: unknown[]) => parseBoardCards(cards).filter(c => c.column === 'delivered').map(c => c.id);

  it('« Livré » keeps what ended within the delay: 1 day by default, 12 h, 3 days', async () => {
    expect(livre((await boardOf({ rows: rows() }).board.read()).cards)).toEqual(['d1']);
    expect(livre((await boardOf({ rows: rows(), archiveAfter: 12 * H }).board.read()).cards)).toEqual([]);
    expect(livre((await boardOf({ rows: rows(), archiveAfter: 72 * H }).board.read()).cards)).toEqual(['d1', 'd2', 'd3']);
  });

  it('the archive: what ended before the delay, newest first, as « Livré » shows it; one list read, of ended rows only, and one per mission shown to name it', async () => {
    const { board, calls } = boardOf({ rows: rows() });
    const a = await board.archive();
    expect(a.cards.map(c => (c as { id: string }).id)).toEqual(['d2', 'd3', 'x4']);
    expect(a).toMatchObject({ total: 3, missions: [{ id: 'site-v2', title: 'Tâche d3' }] });
    expect(a.next).toBeUndefined();
    expect(parseBoardCards(a.cards)).toEqual([
      expect.objectContaining({ id: 'd2', column: 'delivered', kind: 'delivered', since: ago(30), title: 'Tâche d2', holder: { seat: BACK } }),
      expect.objectContaining({ id: 'd3', mission: 'site-v2' }),
      expect.objectContaining({ id: 'x4', kind: 'canceled', holder: { seat: QA }, waitsOn: { kind: 'row', qitemId: 'x4', text: 'Plus utile' } })
    ]);
    expect(calls.filter(c => c.startsWith('/api/queue/list?'))).toEqual(['/api/queue/list?state=done,canceled,denied&sort=updated&limit=1000', '/api/queue/list?tag=mission%3Asite-v2&limit=2000']);
    // A longer delay brings younger tasks back to « Livré »: out of the archive.
    expect((await boardOf({ rows: rows(), archiveAfter: 72 * H }).board.archive()).cards.map(c => (c as { id: string }).id)).toEqual(['x4']);
  });

  it('pages: `limit` at a time, `next` the cursor of the following page, none after the last', async () => {
    const many = Array.from({ length: 120 }, (_, i) => done(`o${String(i).padStart(3, '0')}`, 30 + i));
    const { board } = boardOf({ rows: many });
    const p1 = await board.archive();
    expect(p1.cards).toHaveLength(50);
    expect(p1.total).toBe(120);
    expect((p1.cards[0] as { id: string }).id).toBe('o000');
    const p2 = await board.archive({ before: p1.next });
    expect((p2.cards[0] as { id: string }).id).toBe('o050');
    const p3 = await board.archive({ before: p2.next, limit: 100 });
    expect(p3.cards.map(c => (c as { id: string }).id)).toEqual(many.slice(100).map(r => r.qitemId));
    expect(p3.next).toBeUndefined();
    // A cursor past the end, or not one: an empty last page, or the newest.
    expect((await board.archive({ before: `${ago(10_000)}|zz` })).cards).toEqual([]);
    expect((await board.archive({ before: 'nonsense' })).cards).toHaveLength(50);
  });

  it('one card per request there too: a delegation that ended is part of its request; a chain still on the board is not archived', async () => {
    const rws = [
      done('r9', 70, { sourceSession: PERSON, destinationSession: COORD }),
      done('l9', 72, { sourceSession: COORD, destinationSession: LEAD }),
      row('req', PERSON, COORD, 'in-progress', '19:00', { claimedAt: t('19:01') }),
      done('lead', 40, { sourceSession: COORD, destinationSession: LEAD })
    ];
    const steps = {
      r9: [step('blocked', '10:00', COORD, 'Confié au lead', { closureTarget: 'l9' })],
      req: [step('blocked', '19:05', COORD, 'Confié au lead', { closureTarget: 'lead' })]
    };
    const { board } = boardOf({ rows: rws, steps, state: stateWith({ [COORD]: 'running' }) });
    await board.read();
    expect((await board.archive()).cards.map(c => (c as { id: string }).id)).toEqual(['r9']);
  });

  it('says which card shows a row, on the board or on a page not read yet, and nothing of a row that no card shows', async () => {
    const many = Array.from({ length: 60 }, (_, i) => done(`o${String(i).padStart(3, '0')}`, 30 + i));
    const mission = [row('m-req', PERSON, COORD, 'handed-off', '10:00', { tags: ['mission:M1'], tsCreated: ago(203), tsUpdated: ago(202), handedOffTo: 'm-end' }), done('m-end', 200, { tags: ['mission:M1'], handedOffFrom: 'm-req' })];
    const open = [row('live', PERSON, LEAD, 'handed-off', '18:00', { handedOffTo: 'live-2' }), row('live-2', LEAD, BACK, 'in-progress', '18:10', { handedOffFrom: 'live', claimedAt: t('18:11') })];
    const { board } = boardOf({ rows: [...many, ...mission, ...open] });
    await board.read();
    const a = await board.archive({ showing: 'm-end' });
    expect(a.shows).toBe('m-req');
    expect(a.cards.map(c => (c as { id: string }).id)).not.toContain('m-req');
    expect((await board.archive({ showing: 'live-2' })).shows).toBe('live');
    expect(await board.archive({ showing: 'nowhere' })).not.toHaveProperty('shows');
  });

  it('a shorter delay: what just left « Livré » is in the archive at once, before the board is read again (review 2031e592)', async () => {
    let after = 72 * H;
    const { board } = boardOf({ rows: rows(), archiveAfter: () => after });
    expect(livre((await board.read()).cards)).toEqual(['d1', 'd2', 'd3']);
    after = 12 * H;
    const before = (await board.archive()).cards.map(c => (c as { id: string }).id);
    expect(before).toEqual(['d1', 'd2', 'd3', 'x4']);
    await board.read();
    expect((await board.archive()).cards.map(c => (c as { id: string }).id)).toEqual(before);
  });

  it('a request that ended lately keeps the older rows it delegated: in « Livré » with it, not archived alone', async () => {
    const rws = [
      done('r8', 5, { sourceSession: PERSON, destinationSession: COORD }),
      done('l8', 40, { sourceSession: COORD, destinationSession: LEAD })
    ];
    const steps = { r8: [step('blocked', '10:00', COORD, 'Confié au lead', { closureTarget: 'l8' })] };
    const { board } = boardOf({ rows: rws, steps, state: stateWith({ [COORD]: 'running' }) });
    expect((await board.archive()).cards).toEqual([]);
  });

  it('an archived card opens like a « Livré » one; OpenRig unreachable says so', async () => {
    const { board } = boardOf({ rows: rows() });
    expect(await board.detail('d3')).toMatchObject({ id: 'd3', history: [{ from: PERSON, to: BACK, state: 'done' }] });
    expect(await boardOf({ rows: rows(), fail: p => p.startsWith('/api/queue/list') }).board.archive()).toEqual({ cards: [], error: 'unreachable' });
    expect(await boardOf({ rows: [], state: { ...RUNNING, daemon: { state: 'stopped' } } as OpenRigState }).board.archive()).toEqual({ cards: [], error: 'stopped' });
  });
});

// #217: a request of the person is a mission, and a mission is one card, whatever the rows its teams make for it.
describe('#217 board: one card per mission', () => {
  const M1 = { tags: ['ledge-request', 'mission:M1'] };
  const busy = stateWith({ [LEAD]: 'running', [BACK]: 'running', [QA]: 'running' });
  /** #54's shape: the request handed on to the lead, a row created for it with the mission, a row created without. */
  const real = (back: Partial<Row> = {}, qa: Partial<Row> = {}): Row[] => [
    row('req', PERSON, MAX, 'handed-off', '17:00', { ...M1, summary: 'Corriger le tiroir', handedOffTo: LEAD, tsUpdated: t('17:05') }),
    row('lead', MAX, LEAD, 'in-progress', '17:05', { ...M1, handedOffFrom: 'req', claimedAt: t('17:06'), tsUpdated: t('17:06') }),
    row('back', LEAD, BACK, 'in-progress', '17:10', { tags: ['mission:M1'], claimedAt: t('17:11'), tsUpdated: t('17:11'), ...back }),
    row('qa', BACK, QA, 'in-progress', '17:20', { claimedAt: t('17:21'), tsUpdated: t('17:21'), ...qa })
  ];
  const ids = (cards: unknown[]) => parseBoardCards(cards).map(c => c.id).sort();
  const ended = { state: 'done', closureReason: 'no-follow-on' };

  it('the rows tagged with the request\'s mission are its card; a row created without a link or a tag is a card « sans mission »', async () => {
    const { board, calls } = boardOf({ rows: real(), state: busy });
    const r = await board.read();
    expect(ids(r.cards)).toEqual(['qa', 'req']);
    expect(card(r.cards, 'req')).toMatchObject({ title: 'Corriger le tiroir', mission: 'M1', lead: LEAD, row: 'back', column: 'running', holder: { seat: BACK } });
    expect(card(r.cards, 'req')!.loose).toBeUndefined();
    expect(card(r.cards, 'qa')).toMatchObject({ loose: true, row: 'qa', holder: { seat: QA } });
    expect(card(r.cards, 'qa')!.mission).toBeUndefined();
    expect(r.missions).toEqual([{ id: 'M1', title: 'Corriger le tiroir' }]);
    expect(board.lastRow('req')).toBe('back');
    expect(['req', 'lead', 'back', 'qa'].map(x => board.cardOf(x))).toEqual(['req', 'req', 'req', 'qa']);
    // The mission's rows are asked for once, to be sure no earlier request opened it; then two lists a read.
    const lists = () => calls.filter(c => c.startsWith('/api/queue/list?')).length;
    expect(lists()).toBe(3);
    await board.read();
    expect(lists()).toBe(5);
  });

  it('blocked on the row it created: that row is in the mission through the delegation, with no tag', async () => {
    const r = await boardOf({ rows: real({ state: 'blocked', blockedOn: 'qa' }), state: busy }).board.read();
    expect(ids(r.cards)).toEqual(['req']);
    expect(card(r.cards, 'req')).toMatchObject({ row: 'qa', holder: { seat: QA } });
  });

  it('a delegated row the team tagged with another mission stays in the request\'s', async () => {
    const rows = [row('req', PERSON, LEAD, 'blocked', '17:00', { ...M1, blockedOn: 'sub' }), row('sub', LEAD, BACK, 'in-progress', '17:05', { tags: ['mission:TEAM'], claimedAt: t('17:06') })];
    const { board } = boardOf({ rows, state: busy });
    const r = await board.read();
    expect(ids(r.cards)).toEqual(['req']);
    expect(r.missions.map(m => m.id)).toEqual(['M1']);
    expect(board.merged().get('req')).toEqual(expect.arrayContaining(['sub', 'mission:M1']));
    // Still so once the request ended before the task it waited on.
    const late = [{ ...rows[0]!, ...ended, blockedOn: null, tsUpdated: t('19:00') }, rows[1]!];
    const after = await boardOf({ rows: late, steps: { req: [step('blocked', '17:05', LEAD, 'Attend', { closureTarget: 'sub' })] }, state: busy }).board.read();
    expect(parseBoardCards(after.cards).map(c => [c.id, c.column, c.mission])).toEqual([['req', 'running', 'M1']]);
  });

  it('a seat\'s follow-up waiting on the request joins its mission, and never takes the request\'s card', async () => {
    const rows = [row('follow', LEAD, LEAD, 'blocked', '17:30', { blockedOn: 'req' }), row('req', PERSON, BACK, 'in-progress', '17:00', { ...M1, claimedAt: t('17:01') })];
    for (const from of [LEAD, COORD]) {
      const seat = rows.map(r => (r.qitemId === 'follow' ? { ...r, sourceSession: from, destinationSession: from } : r));
      const r = await boardOf({ rows: seat, state: busy }).board.read();
      expect(ids(r.cards), from).toEqual(['req']);
      expect(card(r.cards, 'req')).toMatchObject({ title: 'titre req', row: 'req' });
    }
  });

  it('a task without a mission waiting on work the coordinator gave keeps its own row: attaching it never tags the other\'s', async () => {
    const rows = [row('follow', LEAD, LEAD, 'blocked', '17:30', { blockedOn: 'given' }), row('given', COORD, BACK, 'in-progress', '17:00', { claimedAt: t('17:01') })];
    const { board } = boardOf({ rows, state: busy });
    const r = await board.read();
    expect(ids(r.cards)).toEqual(['follow', 'given']);
    expect(card(r.cards, 'follow')).toMatchObject({ loose: true, column: 'waiting', kind: 'blocked', row: 'follow', waitsOn: { qitemId: 'given' } });
    expect(card(r.cards, 'given')!.loose).toBeUndefined();
    expect(board.cardOf('given')).toBe('given');
  });

  it('an old mission with no request of the person: one card, titled by its id; delivered once all its rows ended', async () => {
    const a = row('a', LEAD, BACK, 'in-progress', '17:00', { tags: ['mission:site-v2'], claimedAt: t('17:01') });
    const b = row('b', LEAD, QA, 'done', '17:00', { tags: ['mission:site-v2'], closureReason: 'no-follow-on', tsUpdated: t('18:00') });
    const one = boardOf({ rows: [a, b], state: busy });
    const r = await one.board.read();
    expect(parseBoardCards(r.cards).map(c => [c.id, c.title, c.column, c.lead])).toEqual([['mission:site-v2', 'site-v2', 'running', undefined]]);
    expect([one.board.lastRow('mission:site-v2'), one.board.cardOf('b')]).toEqual(['a', 'mission:site-v2']);
    expect([one.board.missionOf('mission:site-v2'), one.board.missionOf('nope')]).toEqual(['site-v2', undefined]);
    const { board } = boardOf({ rows: [{ ...a, ...ended, tsUpdated: t('19:00') }, b] });
    const all = await board.read();
    expect(parseBoardCards(all.cards).map(c => [c.id, c.column, c.since])).toEqual([['mission:site-v2', 'delivered', t('19:00')]]);
    expect(all.missions).toEqual([]);
    // Its id is no row's: a note still has a row to go to.
    expect(board.lastRow('mission:site-v2')).toBe('a');
  });

  it('a task without a mission that ended leaves no card', async () => {
    const r = await boardOf({ rows: real({}, { ...ended, tsUpdated: t('19:00') }), state: busy }).board.read();
    expect(ids(r.cards)).toEqual(['req']);
  });

  it('OpenRig\'s own rows, and those between the operator\'s seats, are no one\'s task', async () => {
    const rows = [
      row('n1', 'daemon@openrig', BACK, 'pending', '18:00'),
      row('n2', 'openrig@system', LEAD, 'pending', '18:00', { tags: ['openrig-notice:guidance-changed'] }),
      row('n3', 'openrig@system', QA, 'pending', '18:00', { tags: ['roster-ready', 'rig:1'] }),
      row('n4', 'advisor-agent@kernel', COORD, 'pending', '18:00')
    ];
    const { board, calls } = boardOf({ rows });
    expect((await board.read()).cards).toEqual([]);
    expect(calls).toHaveLength(2);
  });

  it('a question tagged with the mission that blocks nothing is asked on the mission\'s card, the oldest question first', async () => {
    const q = (id: string, at: string) => row(id, BACK, PERSON, 'pending', at, { humanIntent: 'decision', tags: ['mission:M1'] });
    const rows = [...real({ state: 'blocked', blockedOn: 'k2' }, ended), q('k1', '18:30'), q('k2', '18:00'), q('k3', '18:10')];
    const asks = [ask('k1', { createdAt: t('18:30') }), ask('k2', { createdAt: t('18:00') }), ask('k3', { createdAt: t('18:10') })];
    const { board } = boardOf({ rows, asks, state: busy });
    const r = await board.read();
    expect(ids(r.cards)).toEqual(['req']);
    expect(card(r.cards, 'req')).toMatchObject({ column: 'mine', kind: 'question', since: t('18:00'), asks: ['k2', 'k3', 'k1'], waitsOn: { qitemId: 'k2' } });
    expect(board.cardOf('k1')).toBe('req');
  });

  it('a permission goes on the card of the row its seat is working on: the mission\'s', async () => {
    const perm = ask('p', { from: { seat: BACK, rig: 'ledge-dev', role: 'dev' }, questions: [{ id: 'permission', question: 'git push ?', options: [], answer: null }] });
    const r = await boardOf({ rows: [...real({}, ended), row('p', BACK, PERSON, 'pending', '19:20', { humanIntent: 'decision', tags: ['runner-permission'] })], asks: [perm], state: busy }).board.read();
    expect(parseBoardCards(r.cards).map(c => [c.id, c.column, c.kind, c.asks, c.row])).toEqual([['req', 'mine', 'permission', ['p'], 'back']]);
  });

  it('updates of every member count on the mission\'s card, minus what the person saw there', async () => {
    const journal = [env('a', 'update', 'req'), env('b', 'update', 'back'), env('c', 'update', 'back', { receivedAt: t('19:30') })];
    const read = async (seen?: string) => card((await boardOf({ rows: real(), journal, state: busy, seen: id => (id === 'req' ? seen : undefined) }).board.read()).cards, 'req')!.updates;
    expect(await read()).toBe(3);
    expect(await read(t('19:10'))).toBe(1);
  });

  describe('the request ended before the « Livré » delay', () => {
    const old = '2026-11-25T10:00:00.000Z';
    const rows = (): Row[] => [
      row('req', PERSON, LEAD, 'done', '09:00', { ...M1, closureReason: 'no-follow-on', summary: 'La demande', tsCreated: old, tsUpdated: old }),
      row('back', LEAD, BACK, 'in-progress', '17:10', { tags: ['mission:M1'], claimedAt: t('17:11') })
    ];
    const asked = (calls: string[]) => calls.filter(c => c.includes('tag=')).length;

    it('its open task keeps the card under the request\'s title and lead; the mission\'s rows are asked for once', async () => {
      const { board, calls } = boardOf({ rows: rows(), state: busy });
      for (let i = 0; i < 3; i++) {
        const r = await board.read();
        expect(card(r.cards, 'req')).toMatchObject({ title: 'La demande', lead: LEAD, column: 'running', row: 'back' });
        expect(r.missions).toEqual([{ id: 'M1', title: 'La demande' }]);
        expect(r.partial).toBeUndefined();
      }
      expect(calls.filter(c => c.includes('tag='))).toEqual(['/api/queue/list?tag=mission%3AM1&limit=2000']);
    });

    it('a mission with no request is asked for once too; a read that failed is tried again and says partial', async () => {
      const none = boardOf({ rows: [rows()[1]!], state: busy });
      await none.board.read(); await none.board.read();
      expect(asked(none.calls)).toBe(1);
      let down = true;
      const { board, calls } = boardOf({ rows: rows(), state: busy, fail: p => down && p.includes('tag=') });
      expect(await board.read()).toMatchObject({ partial: true, cards: [{ id: 'mission:M1' }] });
      down = false;
      expect((await board.read()).cards).toMatchObject([{ id: 'req' }]);
      expect(asked(calls)).toBe(2);
    });

    it('a later request still open does not name the card, even on a fresh board: the first one does', async () => {
      const both = () => [rows()[0]!, row('more', PERSON, COORD, 'in-progress', '18:00', { tags: ['mission:M1'], summary: 'Le complément', claimedAt: t('18:01') })];
      const { board, calls } = boardOf({ rows: both(), state: busy });
      for (let i = 0; i < 2; i++) {
        const r = await board.read();
        expect(parseBoardCards(r.cards).map(c => [c.id, c.title, c.lead, c.row])).toEqual([['req', 'La demande', LEAD, 'more']]);
      }
      expect(asked(calls)).toBe(1);
      // Not readable at first: named by the request it has, asked for again, then kept whatever fails later.
      let down = true;
      const late = boardOf({ rows: both(), state: busy, fail: p => down && p.includes('tag=') });
      expect(await late.board.read()).toMatchObject({ partial: true, cards: [{ id: 'more' }] });
      down = false;
      expect((await late.board.read()).cards).toMatchObject([{ id: 'req', title: 'La demande' }]);
      down = true;
      const kept = await late.board.read();
      expect(kept).toMatchObject({ cards: [{ id: 'req', title: 'La demande' }] });
      expect(kept.partial).toBeUndefined();
      expect(asked(late.calls)).toBe(2);
    });

    it('its last task ends: « Livré » under the request, and not in the archive; the archive leaves out a mission still open', async () => {
      const open = boardOf({ rows: rows(), state: busy });
      await open.board.read();
      expect(await open.board.archive()).toMatchObject({ cards: [], total: 0 });
      const over = boardOf({ rows: [rows()[0]!, { ...rows()[1]!, ...ended, tsUpdated: t('19:00') }] });
      expect(parseBoardCards((await over.board.read()).cards).map(c => [c.id, c.column, c.title])).toEqual([['req', 'delivered', 'La demande']]);
      expect((await over.board.archive()).cards).toEqual([]);
    });
  });

  it('the archive: a mission is one card, under its first request; one read in part is there too, marked, and in no column of the board', async () => {
    const at = (d: string) => `2026-11-${d}T10:00:00.000Z`;
    const rows = [
      row('req', PERSON, LEAD, 'done', '09:00', { ...M1, ...ended, summary: 'La demande', tsCreated: at('20'), tsUpdated: at('21') }),
      row('sub', LEAD, BACK, 'done', '09:00', { ...ended, tags: ['mission:M1'], tsCreated: at('20'), tsUpdated: at('22') }),
      row('loose', LEAD, QA, 'done', '09:00', { ...ended, tsCreated: at('20'), tsUpdated: at('22') }),
      row('cut', LEAD, BACK, 'canceled', '09:00', { closureReason: 'canceled', tags: ['mission:M2'], handedOffFrom: 'gone', tsCreated: at('20'), tsUpdated: at('19') }),
      // Closed for a reason « Livré » does not show: only the mission's rows tell it was the first request.
      row('first', PERSON, BACK, 'done', '09:00', { tags: ['mission:M3'], closureReason: 'superseded', summary: 'La première', tsCreated: at('10'), tsUpdated: at('11') }),
      row('second', PERSON, BACK, 'done', '09:00', { ...ended, tags: ['mission:M3'], tsCreated: at('12'), tsUpdated: at('13') })
    ];
    const { board, calls } = boardOf({ rows });
    expect((await board.read()).cards).toEqual([]);
    const a = await board.archive();
    expect(parseBoardCards(a.cards).map(c => [c.id, c.title, c.since, c.column, c.kind, c.partial])).toEqual([
      ['req', 'La demande', at('21'), 'delivered', 'delivered', undefined],
      ['mission:M2', 'M2', at('19'), 'delivered', 'canceled', true],
      ['first', 'La première', at('13'), 'delivered', 'delivered', undefined]
    ]);
    expect(a).toMatchObject({ total: 3, partial: true, missions: [{ id: 'M1', title: 'La demande' }, { id: 'M2', title: 'M2' }, { id: 'M3', title: 'La première' }] });
    // Each mission's rows are asked for once, for the pages shown only.
    await board.archive();
    expect(calls.filter(c => c.includes('tag='))).toHaveLength(3);
    const paged = boardOf({ rows });
    await paged.board.archive({ limit: 1 });
    expect(paged.calls.filter(c => c.includes('tag='))).toHaveLength(1);
  });

  it('the detail of a mission: notes, proofs and steps of all its rows, by its request\'s id or by `mission:<id>`', async () => {
    const steps = { lead: [step('in-progress', '17:07', LEAD, 'Je découpe')], back: [step('in-progress', '17:30', BACK, 'PR ouverte')], qa: [step('in-progress', '17:40', QA, 'Autre chose')] };
    const rows = [...real({ tags: ['mission:M1', 'pr:12'] }), row('k1', BACK, PERSON, 'pending', '18:30', { humanIntent: 'decision', tags: ['mission:M1'] })];
    const { board } = boardOf({ rows, steps, asks: [ask('k1')], state: busy });
    // With or without a read before: the detail asks OpenRig for the mission's rows.
    for (const read of [false, true]) {
      if (read) await board.read();
      const d = await board.detail('req');
      expect(d.error).toBeUndefined();
      expect(d.history.map(h => h.to)).toEqual([MAX, LEAD, BACK]);
      expect(d.thread.filter(x => x.kind === 'note').map(x => x.text)).toEqual(['Je découpe', 'PR ouverte']);
      expect(d.thread.filter(x => x.kind === 'ask').map(x => x.text)).toEqual(['Fusionner k1 ?']);
      expect(d.proofs).toEqual([{ kind: 'pr', label: '12', ref: 'pr:12', state: 'unverified' }]);
    }
    const old = boardOf({ rows: [row('a', LEAD, BACK, 'in-progress', '17:00', { tags: ['mission:old'] }), row('b', LEAD, QA, 'done', '17:10', { tags: ['mission:old'] })] });
    expect((await old.board.detail('mission:old')).history.map(h => h.to)).toEqual([BACK, QA]);
    // A panel still open on `mission:<id>` once the request was found, or on one of the mission's other rows.
    for (const id of ['mission:M1', 'back']) expect((await board.detail(id)).history.map(h => h.to).sort(), id).toEqual([BACK, LEAD, MAX].sort());
    expect(await old.board.detail('mission:nope')).toMatchObject({ error: 'not_found', history: [] });
  });
});

// #217, over days: rows leave the reads a day after they ended, and the mission must not change its story with them.
describe('#217 board: a mission over time', () => {
  const at = (day: number, hhmm: string) => `2026-11-${day}T${hhmm}:00.000Z`;
  const M1 = ['mission:M1'];
  const made = (id: string, from: string, to: string, state: string, created: string, updated: string, extra: Partial<Row> = {}): Row =>
    row(id, from, to, state, '00:00', { tsCreated: created, tsUpdated: updated, ...(state === 'done' ? { closureReason: 'no-follow-on' } : { claimedAt: created }), ...extra });
  const busy = stateWith({ [LEAD]: 'running', [BACK]: 'running', [QA]: 'running' });
  /** A board and its notices over a clock and rows the test moves. */
  const live = (rows: Row[], clock: string, steps: Record<string, unknown[]> = {}, o: { said?: string[]; fail?: (path: string) => boolean } = {}) => {
    let now = Date.parse(clock);
    const b = boardOf({ rows, steps, now: () => now, state: busy, fail: o.fail });
    let text: string | null = o.said ? JSON.stringify({ v: 1, stalled: {}, delivered: o.said }) : null;
    const watch = createBoardWatch({ load: async () => text, save: async x => { text = x; }, now: () => now });
    const read = async () => {
      const r = await b.board.read(), cards = parseBoardCards(r.cards);
      if (r.partial) return { cards, events: [], partial: true }; // as the server does: a partial read tells nothing
      return { cards, events: (await watch.read(cards, b.board.merged(), b.board.ended(), b.board.asked())).map(e => e.kind) };
    };
    const change = (id: string, patch: Partial<Row>) => { const i = rows.findIndex(r => r.qitemId === id); rows[i] = { ...rows[i]!, ...patch }; };
    const drop = (id: string) => { rows.splice(rows.findIndex(r => r.qitemId === id), 1); };
    return { ...b, read, change, drop, to: (c: string) => { now = Date.parse(c); } };
  };
  const seen = (cards: { id: string; column: string; kind: string; mission?: string }[]) => cards.map(c => [c.id, c.column, c.kind, c.mission]);

  it('work the person asked for through the coordinator or Max is told, with a mission\'s tag as without; the seats\' own is not', async () => {
    for (const [from, told] of [[COORD, true], [MAX, true], [LEAD, false]] as const) {
      const b = live([made('w', from, BACK, 'in-progress', at(27, '09:00'), at(27, '09:00'), { tags: M1 })], at(27, '09:01'));
      await b.read();
      b.change('w', { state: 'done', closureReason: 'no-follow-on', tsUpdated: at(27, '09:30') });
      b.to(at(27, '09:31'));
      const r = await b.read();
      expect(seen(r.cards), from).toEqual([['mission:M1', 'delivered', 'delivered', 'M1']]);
      expect(r.events, from).toEqual(told ? ['delivered'] : []);
      expect([...b.board.asked()], from).toEqual(told ? ['mission:M1'] : []);
      expect((await b.read()).events, from).toEqual([]);
    }
  });

  it('it stays told once the coordinator\'s own row left the reads, also for a daemon just started; an answer of the person asks for no work', async () => {
    const rows = (first: Row): Row[] => [first, made('w', LEAD, BACK, 'in-progress', at(26, '09:00'), at(28, '09:00'), { tags: M1 })];
    const given = made('g', COORD, LEAD, 'done', at(26, '08:00'), at(26, '10:00'), { tags: M1 });
    const answer = made('g', PERSON, LEAD, 'done', at(26, '08:00'), at(26, '10:00'), { tags: ['human-answer', ...M1] });
    for (const [first, events] of [[given, ['delivered']], [answer, []]] as const) {
      const b = live(rows(first), at(28, '09:01'));
      await b.read();
      b.change('w', { state: 'done', closureReason: 'no-follow-on', tsUpdated: at(28, '09:30') });
      b.to(at(28, '09:31'));
      expect((await b.read()).events).toEqual(events);
    }
  });

  it('an upgrade says nothing of a mission whose given work was told before, though only the seats\' part of it ended lately', async () => {
    const rows = [made('g', COORD, LEAD, 'done', at(26, '08:00'), at(26, '10:00'), { tags: M1 }), made('w', LEAD, BACK, 'done', at(26, '09:00'), at(28, '08:00'), { tags: M1 })];
    const b = live(rows, at(28, '09:00'), {}, { said: ['other'] });
    expect((await b.read()).events).toEqual([]);
    expect((await b.read()).events).toEqual([]);
  });

  it('a canceled request still decides the outcome once it left the read: no « Livré », no notice (I1)', async () => {
    const rows = () => [
      made('req', PERSON, LEAD, 'canceled', at(26, '08:00'), at(26, '09:00'), { tags: M1, closureReason: 'canceled', summary: 'La demande' }),
      made('sub', LEAD, BACK, 'done', at(26, '08:30'), at(26, '11:00'), { tags: M1 })
    ];
    const b = live(rows(), at(26, '12:00'));
    const first = await b.read();
    expect(first.cards).toMatchObject([{ id: 'req', kind: 'canceled', since: at(26, '09:00') }]);
    b.to(at(27, '10:00'));
    const next = await b.read();
    expect(next.cards).toEqual(first.cards);
    expect(next.events).toEqual([]);
    expect((await live(rows(), at(27, '10:00')).read()).cards).toEqual(first.cards);
    // Its rows are kept: the next read costs its two lists.
    const calls = b.calls.length;
    await b.read();
    expect(b.calls.slice(calls)).toHaveLength(2);
  });

  it('a request at work in the operator\'s rig is its mission\'s member: a finished task delivers nothing (I2)', async () => {
    const sub = made('sub', LEAD, BACK, 'in-progress', at(27, '18:00'), at(27, '18:00'), { tags: M1 });
    const shapes: Row[][] = [
      [made('req', PERSON, MAX, 'in-progress', at(27, '17:00'), at(27, '17:01'), { tags: M1 }), sub],
      [made('req', PERSON, COORD, 'handed-off', at(27, '17:00'), at(27, '17:01'), { tags: M1, handedOffTo: MAX }),
        made('next', COORD, MAX, 'in-progress', at(27, '17:01'), at(27, '17:02'), { tags: M1, handedOffFrom: 'req' }), sub]
    ];
    for (const rows of shapes) {
      const b = live(rows, at(27, '18:30'));
      await b.read();
      b.change('sub', { state: 'done', closureReason: 'no-follow-on', tsUpdated: at(27, '19:00') });
      b.to(at(27, '19:01'));
      const r = await b.read();
      expect(r.cards).toMatchObject([{ id: 'req', holder: { seat: MAX } }]);
      expect(r.cards[0]!.column).not.toBe('delivered');
      expect(r.events).not.toContain('delivered');
    }
  });

  it('any open row of the mission, hidden or not, keeps it out of « Livré » and of the archive; news not seen yet does not (I2)', async () => {
    const rows = (hidden: Row): Row[] => [
      made('req', PERSON, LEAD, 'done', at(24, '08:00'), at(24, '09:00'), { tags: M1 }), made('sub', LEAD, BACK, 'done', at(24, '08:30'), at(27, '11:00'), { tags: M1 }), hidden];
    const inside = made('in', MAX, 'advisor-agent@kernel', 'in-progress', at(27, '10:00'), at(27, '10:00'), { tags: M1 });
    const b = live(rows(inside), at(27, '12:00'));
    const r = await b.read();
    expect(r.cards.map(c => [c.id, c.column])).toEqual([['req', 'running']]);
    b.to(at(29, '12:00'));
    await b.read();
    expect(await b.board.archive()).toMatchObject({ cards: [], total: 0 });
    // A hidden row speaks only when no other is open.
    const both = await live([...rows(inside), made('more', LEAD, QA, 'pending', at(27, '09:00'), at(27, '09:00'), { tags: M1, claimedAt: null })], at(27, '12:00')).read();
    expect(both.cards).toMatchObject([{ id: 'req', kind: 'unclaimed', row: 'more' }]);
    const news = made('news', LEAD, PERSON, 'pending', at(27, '10:00'), at(27, '10:00'), { tags: M1, humanIntent: 'update' });
    expect((await live(rows(news), at(27, '12:00')).read()).cards.map(c => [c.id, c.column])).toEqual([['req', 'delivered']]);
  });

  it('a task the request had delegated stays in its mission while it is open, days after the request ended (I3)', async () => {
    const steps = { req: [step('blocked', '00:00', LEAD, 'Attend', { closureTarget: 'task', ts: at(26, '08:30') })] };
    for (const tags of [[], ['mission:TEAM']]) {
      const rows = (): Row[] => [
        made('req', PERSON, LEAD, 'done', at(26, '08:00'), at(26, '10:00'), { tags: M1, summary: 'La demande' }),
        made('task', LEAD, BACK, 'in-progress', at(26, '08:20'), at(26, '08:40'), { tags })
      ];
      const b = live(rows(), at(26, '12:00'), steps);
      const expected = [['req', 'running', 'working', 'M1']];
      expect(seen((await b.read()).cards)).toEqual(expected);
      b.to(at(27, '12:00'));
      const r = await b.read();
      expect(seen(r.cards)).toEqual(expected);
      expect(r.cards[0]).toMatchObject({ title: 'La demande', row: 'task' });
      expect((await b.board.archive()).cards).toEqual([]);
      const calls = b.calls.length;
      await b.read();
      expect(b.calls.slice(calls)).toHaveLength(2);
      b.change('task', { state: 'done', closureReason: 'no-follow-on', tsUpdated: at(27, '13:00') });
      b.to(at(27, '13:01'));
      expect(await b.read()).toMatchObject({ cards: [{ id: 'req', column: 'delivered', mission: 'M1' }], events: ['delivered'] });

      // An archive asked first never shows as over a request whose task goes on.
      expect((await live(rows(), at(27, '12:00'), steps).board.archive()).cards).toEqual([]);
    }
  });

  it('a daemon started after the request left the reads shows its untagged task « sans mission », and looks no further', async () => {
    const steps = { req: [step('blocked', '00:00', LEAD, 'Attend', { closureTarget: 'task', ts: at(26, '08:30') })] };
    const b = live([
      made('req', PERSON, LEAD, 'done', at(26, '08:00'), at(26, '10:00'), { tags: M1 }),
      made('task', LEAD, BACK, 'in-progress', at(26, '08:20'), at(26, '08:40'))
    ], at(27, '12:00'), steps);
    const r = await b.read();
    expect(r.cards).toMatchObject([{ id: 'task', loose: true, column: 'running' }]);
    expect(r.cards[0]!.mission).toBeUndefined();
    // The two lists and the task's own journal.
    expect(b.calls).toHaveLength(3);
  });

  it('a daemon started while the mission is still shown finds the open task its old request delegated at the first read: one « Livré », at the end (R1)', async () => {
    const steps = { req: [step('blocked', '00:00', LEAD, 'Attend', { closureTarget: 'task', ts: at(24, '08:30') })] };
    for (const tags of [[], ['mission:TEAM']]) {
      const b = live([
        made('req', PERSON, LEAD, 'done', at(24, '08:00'), at(24, '10:00'), { tags: M1, summary: 'La demande' }),
        // The team's own mission has an old request too: moving the task away must not show it as just delivered.
        made('team', PERSON, LEAD, 'done', at(23, '08:00'), at(23, '10:00'), { tags: ['mission:TEAM'] }),
        made('sub', LEAD, QA, 'done', at(24, '08:10'), at(27, '11:00'), { tags: M1 }),
        made('task', LEAD, BACK, 'in-progress', at(24, '08:20'), at(24, '08:40'), { tags })
      ], at(27, '12:00'), steps, { said: ['other'] });
      const first = await b.read();
      expect(first).toMatchObject({ cards: [{ id: 'req', column: 'running', mission: 'M1', row: 'task' }], events: [] });
      expect(first.cards).toHaveLength(1);
      expect(await b.read()).toEqual(first);
      b.change('task', { state: 'done', closureReason: 'no-follow-on', tsUpdated: at(27, '13:00') });
      b.to(at(27, '13:01'));
      expect(await b.read()).toMatchObject({ cards: [{ id: 'req', column: 'delivered' }], events: ['delivered'] });
      expect((await b.read()).events).toEqual([]);
    }
  });

  it('a seat\'s follow-up of mission A waiting on a task of mission B never takes it, during the wait or after (N1)', async () => {
    const steps = { fa: [step('blocked', '00:00', LEAD, 'Attend', { closureTarget: 'tb', ts: at(27, '09:00') })] };
    const rows = [
      made('a', PERSON, QA, 'in-progress', at(27, '08:00'), at(27, '08:00'), { tags: ['mission:A'] }),
      made('b', PERSON, LEAD, 'done', at(27, '08:00'), at(27, '08:40'), { tags: ['mission:B'] }),
      made('tb', LEAD, BACK, 'in-progress', at(27, '08:30'), at(27, '08:30'), { tags: ['mission:B'] }),
      made('fa', LEAD, LEAD, 'blocked', at(27, '08:50'), at(27, '09:00'), { tags: ['mission:A'], blockedOn: 'tb' })
    ];
    const b = live(rows, at(27, '09:10'), steps);
    const both = async (follow: string | undefined) => {
      const r = await b.read();
      expect(seen(r.cards).sort()).toEqual([['a', 'running', 'working', 'A'], ['b', 'running', 'working', 'B']]);
      expect(r.cards.find(c => c.id === 'b')).toMatchObject({ row: 'tb', holder: { seat: BACK } });
      expect([b.board.cardOf('tb'), b.board.cardOf('fa')]).toEqual(['b', follow]);
      expect(r.events).toEqual([]);
    };
    await both('a');
    b.change('fa', { state: 'done', closureReason: 'no-follow-on', blockedOn: null, tsUpdated: at(27, '10:00') });
    b.to(at(27, '10:01'));
    await both('a');
    // Days later too, once the follow-up and B's request left the reads.
    b.to(at(29, '10:00'));
    await both(undefined);
  });

  it('a task with no tag follows the mission that waited on it, until the person\'s request that delegated it is known (N1)', async () => {
    const rows = [
      made('fa', LEAD, LEAD, 'blocked', at(27, '08:50'), at(27, '09:00'), { tags: ['mission:A'], blockedOn: 'x' }),
      made('x', LEAD, BACK, 'in-progress', at(27, '08:55'), at(27, '08:55'))
    ];
    const b = live(rows, at(27, '09:10'));
    expect(seen((await b.read()).cards)).toEqual([['mission:A', 'running', 'working', 'A']]);
    b.change('fa', { state: 'done', closureReason: 'no-follow-on', blockedOn: null, tsUpdated: at(27, '09:20') });
    b.to(at(28, '12:00'));
    expect(seen((await b.read()).cards)).toEqual([['mission:A', 'running', 'working', 'A']]);
    rows.push(made('r', PERSON, LEAD, 'blocked', at(28, '12:00'), at(28, '12:01'), { tags: ['mission:R'], blockedOn: 'x' }));
    b.to(at(28, '12:02'));
    expect(seen((await b.read()).cards)).toEqual([['r', 'running', 'working', 'R']]);
  });

  it('the request\'s row cannot be read: the read is partial and tells nothing, then the next one is right; an erased row is no failure (N3)', async () => {
    const rows = (): Row[] => [
      made('req', PERSON, LEAD, 'canceled', at(26, '08:00'), at(26, '09:00'), { tags: M1, closureReason: 'canceled' }),
      made('sub', LEAD, BACK, 'done', at(26, '08:30'), at(26, '11:00'), { tags: M1 })
    ];
    let down = false;
    // Read a day before with the request still open, so the board knows it but not how it ended.
    const start = async () => {
      const b = live(rows(), at(26, '08:40'), {}, { fail: p => down && p === '/api/queue/req' });
      b.change('req', { state: 'in-progress', closureReason: null, tsUpdated: at(26, '08:35') });
      await b.read();
      b.change('req', rows()[0]!);
      b.to(at(27, '10:00'));
      return b;
    };
    const b = await start();
    down = true;
    const failed = await b.read();
    expect(failed).toMatchObject({ partial: true, events: [], cards: [{ id: 'req', column: 'waiting', partial: true }] });
    down = false;
    expect(await b.read()).toMatchObject({ cards: [{ id: 'req', kind: 'canceled', column: 'delivered' }], events: [] });

    const gone = await start();
    gone.drop('req');
    const r = await gone.read();
    expect(r.partial).toBeUndefined();
    expect(r.cards).toMatchObject([{ id: 'req', column: 'delivered' }]);
    const calls = gone.calls.length;
    await gone.read();
    expect(gone.calls.slice(calls)).toHaveLength(2);
  });

  it('at upgrade, a mission whose cards were told one by one is not told again, whatever joined it since (M1)', async () => {
    // Named by a first request that left the saved list long ago.
    const old = [made('r1', PERSON, LEAD, 'done', at(20, '08:00'), at(20, '09:00'), { tags: M1 }), made('r2', PERSON, LEAD, 'done', at(27, '08:00'), at(27, '09:00'), { tags: M1 })];
    expect(await live(old, at(27, '10:00'), {}, { said: ['r2'] }).read()).toMatchObject({ cards: [{ id: 'r1', column: 'delivered' }], events: [] });
    // Holding a seat's task that never had a card.
    const seat = [made('x', COORD, LEAD, 'done', at(27, '08:00'), at(27, '09:00'), { tags: M1 }), made('y', LEAD, BACK, 'done', at(27, '08:10'), at(27, '08:50'), { tags: M1 })];
    const asked = [made('x', PERSON, LEAD, 'done', at(27, '08:00'), at(27, '09:00'), { tags: M1 }), seat[1]!];
    expect((await live(asked, at(27, '10:00'), {}, { said: ['x'] }).read()).events).toEqual([]);
    expect((await live(asked, at(27, '10:00'), {}, { said: ['z'] }).read()).events).toEqual(['delivered']);
    // The coordinator's too: its card was told, or ended while nobody watched.
    expect((await live(seat, at(27, '10:00'), {}, { said: ['x'] }).read()).events).toEqual([]);
    expect((await live(seat, at(27, '10:00'), {}, { said: ['z'] }).read()).events).toEqual(['delivered']);
  });

  it('a mission only its team\'s tag makes tells nothing, « Livré » nor « Sans activité »; with a request of the person it does', async () => {
    const team = (): Row[] => [made('ended', LEAD, BACK, 'done', at(27, '08:00'), at(27, '09:00'), { tags: ['mission:T1'] }),
      made('quiet', LEAD, 'dev-front-2@ledge-dev', 'in-progress', at(27, '08:00'), at(27, '08:01'), { tags: ['mission:T2'] })];
    const alone = await live(team(), at(27, '10:00'), {}, { said: [] }).read();
    expect(alone.cards.map(c => [c.id, c.kind])).toEqual([['mission:T2', 'stalled'], ['mission:T1', 'delivered']]);
    expect(alone.events).toEqual([]);
    const requests = [made('r1', PERSON, LEAD, 'done', at(27, '07:00'), at(27, '07:30'), { tags: ['mission:T1'] }), made('r2', PERSON, LEAD, 'done', at(27, '07:00'), at(27, '07:30'), { tags: ['mission:T2'] })];
    expect((await live([...team(), ...requests], at(27, '10:00'), {}, { said: [] }).read()).events).toEqual(['stalled', 'delivered']);
  });

  it('an open row to the person the asks do not list: the mission waits on that row, named (N4)', async () => {
    const rows = [
      made('req', PERSON, LEAD, 'done', at(27, '08:00'), at(27, '09:00'), { tags: M1 }),
      made('q', LEAD, PERSON, 'pending', at(27, '08:30'), at(27, '08:30'), { tags: M1, claimedAt: null, summary: 'Relire la page' })
    ];
    const [c] = (await live(rows, at(27, '10:00')).read()).cards;
    expect(c).toMatchObject({ id: 'req', column: 'waiting', kind: 'blocked', row: 'q', waitsOn: { kind: 'row', text: 'Relire la page', qitemId: 'q' } });
    expect(c!.holder).toBeUndefined();
  });

  it('delivered, reopened by a complement, delivered again: each delivery is told once (I4)', async () => {
    const rows = [made('req', PERSON, LEAD, 'in-progress', at(27, '08:00'), at(27, '08:01'), { tags: M1 })];
    const b = live(rows, at(27, '08:02'));
    await b.read();
    b.change('req', { state: 'done', closureReason: 'no-follow-on', tsUpdated: at(27, '09:00') });
    b.to(at(27, '09:01'));
    expect((await b.read()).events).toEqual(['delivered']);
    rows.push(made('more', PERSON, LEAD, 'in-progress', at(27, '10:00'), at(27, '10:00'), { tags: M1 }));
    b.to(at(27, '10:01'));
    expect((await b.read()).events).toEqual([]);
    b.change('more', { state: 'done', closureReason: 'no-follow-on', tsUpdated: at(27, '11:00') });
    b.to(at(27, '11:01'));
    expect((await b.read()).events).toEqual(['delivered']);
    expect((await b.read()).events).toEqual([]);
  });

  it('an archive asked before the board was ever read leaves out a mission still open, and fills its page with the next (M2)', async () => {
    const rows = [
      made('req', PERSON, LEAD, 'done', at(20, '08:00'), at(21, '09:00'), { tags: M1 }), made('sub', LEAD, BACK, 'in-progress', at(20, '09:00'), at(27, '09:00'), { tags: M1 }),
      made('old', PERSON, LEAD, 'done', at(18, '08:00'), at(19, '09:00'), { tags: ['mission:M2'] })
    ];
    const { board } = live(rows, at(27, '12:00'));
    for (let i = 0; i < 2; i++) expect(await board.archive({ limit: 1 })).toMatchObject({ cards: [{ id: 'old' }], total: 1 });
  });
});

describe('#217 board: a mission made from a task', () => {
  const ONE = 'qitem-20261127170000-24ab613f277eee13', TWO = 'qitem-20261127171000-700da132fff1d32e';
  const tasks = (): Row[] => [
    row(ONE, LEAD, BACK, 'in-progress', '17:00', { summary: 'Mettre en œuvre l’export', claimedAt: t('17:01') }),
    row(TWO, LEAD, QA, 'in-progress', '17:10', { summary: 'Relire', claimedAt: t('17:11') })
  ];
  const MISSION = 'ledge-mettre-en-oeuvre-l-export-24ab613f';
  /** A day later than the delay: the row has left every read but the mission's own list. */
  const longDone = { state: 'done', closureReason: 'no-follow-on', tsUpdated: '2026-11-25T10:00:00.000Z' };
  const titled = async (board: ReturnType<typeof boardOf>['board']) => {
    const r = await board.read();
    return { cards: parseBoardCards(r.cards).map(c => [c.id, c.title]), missions: r.missions };
  };
  const named = { cards: [[`mission:${MISSION}`, 'Mettre en œuvre l’export']], missions: [{ id: MISSION, title: 'Mettre en œuvre l’export' }] };

  it('carries the task\'s title, also with a second task and after a restart once the first one is gone', async () => {
    const rows = tasks();
    const { board, http } = boardOf({ rows });
    const requests = createRequests({ state: async () => stateWith(), http, run: async () => ({ code: 0, stdout: '', stderr: '' }), lastRow: id => board.lastRow(id), missionOf: id => board.missionOf(id) });
    await board.read();
    expect(await requests.attach({ type: 'openrig.attach', requestId: 'a1', qitemId: ONE, mission: null })).toEqual({ ok: true, mission: MISSION });
    expect((await titled(board)).cards).toContainEqual([`mission:${MISSION}`, 'Mettre en œuvre l’export']);
    expect(await requests.attach({ type: 'openrig.attach', requestId: 'a2', qitemId: TWO, mission: MISSION })).toMatchObject({ ok: true });
    expect(await titled(board)).toEqual(named);
    Object.assign(rows[0]!, longDone);
    expect(await titled(board)).toEqual(named);
    expect(await titled(boardOf({ rows }).board)).toEqual(named);
    Object.assign(rows[1]!, longDone);
    const archive = await boardOf({ rows }).board.archive();
    expect(parseBoardCards(archive.cards).map(c => [c.id, c.title])).toEqual(named.cards);
    expect(archive.missions).toEqual(named.missions);
  });

  it('keeps the id of a team\'s own tag as its title', async () => {
    const rows = tasks().map(r => ({ ...r, tags: ['mission:site-v2'] }));
    expect((await titled(boardOf({ rows }).board)).cards).toEqual([['mission:site-v2', 'site-v2']]);
  });
});

/** The real board and the real requests wired as the daemon wires them; `posts` are the writes, which OpenRig never undoes. */
function wired(rows: Row[], lost?: { status: number; unsent?: boolean }, o: Partial<Parameters<typeof boardOf>[0]> = {}) {
  const { board, http } = boardOf({ rows, ...o });
  const posts: unknown[] = [], calls: string[][] = [];
  const requests = createRequests({
    state: async () => o.state ?? stateWith(), run: async args => { calls.push(args); return { code: 0, stdout: JSON.stringify({ qitemId: args[args.indexOf('--id') + 1], persisted: true }), stderr: '' }; },
    http: async (method, url, body) => {
      if (method !== 'POST') return http(method, url, body);
      posts.push(body);
      // A lost answer: OpenRig wrote the tag unless the request never left.
      if (lost && posts.length === 1) { if (!lost.unsent) await http(method, url, body); return { json: undefined, ...lost }; }
      return http(method, url, body);
    },
    refresh: () => board.read(), missed: () => board.missed(), ownRow: id => board.ownRow(id), lastRow: id => board.lastRow(id), cardOf: r => board.cardOf(r), missionOf: id => board.missionOf(id),
    missionOfRow: id => board.missionOfRow(id), teamOf: id => board.teamOf(id)
  });
  /** What `rig queue create` was given for an option, at its last run. */
  const given = (flag: string) => { const a = calls.at(-1) ?? []; return a.includes(flag) ? a[a.indexOf(flag) + 1] : undefined; };
  const attach = (qitemId: string, mission: string | null) => requests.attach({ type: 'openrig.attach', requestId: 'a', qitemId, mission });
  const cards = async () => parseBoardCards((await board.read()).cards);
  return { board, requests, posts, calls, given, attach, cards };
}

describe('#217 board: attaching the card\'s own task, once', () => {
  it('writes nothing when the task joined a mission after the front last saw the board', async () => {
    const rows = [
      row('req', PERSON, LEAD, 'in-progress', '17:00', { tags: ['mission:M1'], claimedAt: t('17:01') }),
      row('w1', LEAD, BACK, 'in-progress', '17:10', { claimedAt: t('17:11') })
    ];
    const w = wired(rows);
    expect((await w.cards()).find(c => c.id === 'w1')).toMatchObject({ loose: true });
    Object.assign(rows[0]!, { state: 'blocked', blockedOn: 'w1' });
    expect(await w.attach('w1', 'M2')).toEqual({ ok: false, error: 'already' });
    expect(w.posts).toEqual([]);
  });

  const delegating = (): Row[] => [
    row('p1', LEAD, BACK, 'blocked', '17:00', { blockedOn: 'd1', claimedAt: t('17:01') }),
    row('d1', BACK, QA, 'in-progress', '17:10', { claimedAt: t('17:11') })
  ];
  /** OpenRig's journal names the row a block waits on: the link a mission keeps once the wait is over. */
  const waited = (id: string, on: string) => ({ [id]: [step('blocked', '17:05', BACK, 'Attend', { closureTarget: on })] });
  it.each([[null, 'ledge-titre-p1-p1', 'titre p1'], ['M1', 'M1', 'M1']])('tags the card\'s own row, not the one it waits on (%s)', async (asked, mission, title) => {
    const rows = delegating();
    const w = wired(rows, undefined, { steps: waited('p1', 'd1') });
    await w.cards();
    expect(await w.attach('p1', asked)).toEqual({ ok: true, mission });
    expect([rows[0]!.tags, rows[1]!.tags]).toEqual([[`mission:${mission}`], undefined]);
    expect((await w.cards()).map(c => [c.id, c.title])).toEqual([[`mission:${mission}`, title]]);
    Object.assign(rows[1]!, { state: 'done', closureReason: 'no-follow-on', tsUpdated: t('19:00') });
    Object.assign(rows[0]!, { state: 'in-progress', blockedOn: undefined, tsUpdated: t('19:59') });
    const after = await w.cards();
    expect(after.map(c => [c.id, c.title])).toEqual([[`mission:${mission}`, title]]);
    expect(after[0]!.column).not.toBe('delivered');
  });

  it('keeps the question the card is blocked on', async () => {
    const rows = [row('p1', LEAD, BACK, 'blocked', '17:00', { blockedOn: 'q' }), row('q', BACK, PERSON, 'pending', '17:10', { humanIntent: 'decision' })];
    const { board, http } = boardOf({ rows, asks: [ask('q')], steps: waited('p1', 'q') });
    const requests = createRequests({ state: async () => stateWith(), run: async () => ({ code: 0, stdout: '', stderr: '' }), http,
      refresh: () => board.read(), ownRow: id => board.ownRow(id), cardOf: r => board.cardOf(r), missionOf: id => board.missionOf(id) });
    expect(await requests.attach({ type: 'openrig.attach', requestId: 'a', qitemId: 'p1', mission: 'M1' })).toEqual({ ok: true, mission: 'M1' });
    expect(parseBoardCards((await board.read()).cards).map(c => [c.id, c.column, c.asks])).toEqual([['mission:M1', 'mine', ['q']]]);
  });

  it.each([[null, 'ledge-titre-w1-w1'], ['M1', 'M1']])('says a lost answer is uncertain, and the retry is ok without writing again (%s)', async (asked, mission) => {
    const w = wired([row('w1', LEAD, BACK, 'in-progress', '17:00', { claimedAt: t('17:01') })], { status: 0 });
    expect(await w.attach('w1', asked)).toEqual({ ok: false, error: 'uncertain' });
    expect(await w.attach('w1', asked)).toEqual({ ok: true, mission });
    expect(w.posts).toHaveLength(1);
  });

  it('says unreachable when the write never left', async () => {
    const w = wired([row('w1', LEAD, BACK, 'in-progress', '17:00', { claimedAt: t('17:01') })], { status: 0, unsent: true });
    expect(await w.attach('w1', 'M1')).toEqual({ ok: false, error: 'unreachable' });
    expect(await w.attach('w1', 'M1')).toEqual({ ok: true, mission: 'M1' });
    expect(w.posts).toHaveLength(2);
  });
});

describe('#217 board: a request to a mission\'s team goes to whom its card names', () => {
  const M1 = ['mission:M1'], claimed = { claimedAt: t('17:30') };
  const ask = (w: ReturnType<typeof wired>, id = 'M1') => w.requests.request({ type: 'openrig.request', requestId: 'r', id: 'abcd1234', text: 'Ajoute les dates', target: { kind: 'mission', id }, urgency: 'routine', askBeforeTeam: false });
  const rows = (): Row[] => [
    row('req', PERSON, LEAD, 'in-progress', '17:00', { tags: M1, ...claimed }),
    row('qa', LEAD, QA, 'in-progress', '17:20', { tags: M1, ...claimed })
  ];
  const without = (seat: string) => { const st = stateWith({ [QA]: 'running' }); return { ...st, rigs: st.rigs.map(r => ({ ...r, nodes: r.nodes.map(n => (n.session === seat ? { ...n, stopped: true } : n)) })) }; };

  it('its lead, though a worker has the newest task; also when the board was not read yet', async () => {
    const w = wired(rows());
    expect(await ask(w)).toMatchObject({ ok: true });
    expect((await w.cards())[0]).toMatchObject({ id: 'req', lead: LEAD });
    expect([w.given('--destination'), w.given('--mission')]).toEqual([LEAD, 'M1']);
    await ask(w);
    expect(w.given('--destination')).toBe(LEAD);
  });

  it('the agent its card shows when the lead does not run, or when nobody is known to lead', async () => {
    const w = wired(rows(), undefined, { state: without(LEAD) });
    expect((await w.cards())[0]).toMatchObject({ lead: LEAD, holder: { seat: QA } });
    await ask(w);
    expect(w.given('--destination')).toBe(QA);
    const team = wired([row('part', LEAD, BACK, 'in-progress', '17:00', { tags: M1, ...claimed })]);
    await ask(team);
    expect(team.given('--destination')).toBe(BACK);
  });

  /** A request to Ledge, before and after the coordinator gave it, by handing it on or by waiting on a row it made. */
  const viaLedge = (given: 'no' | 'handoff' | 'wait', worker = true): Row[] => [
    row('req', PERSON, COORD, given === 'handoff' ? 'handed-off' : given === 'wait' ? 'blocked' : 'in-progress', '17:00', { tags: M1, ...claimed, ...(given === 'handoff' ? { handedOffTo: 'lead' } : given === 'wait' ? { blockedOn: 'lead' } : {}) }),
    ...(given === 'no' ? [] : [
      row('lead', COORD, LEAD, 'blocked', '17:05', { tags: M1, ...claimed, blockedOn: worker ? 'work' : 'external:CI', ...(given === 'handoff' ? { handedOffFrom: 'req' } : {}) }),
      ...(worker ? [row('work', LEAD, BACK, 'in-progress', '17:10', { tags: M1, ...claimed })] : [])
    ])
  ];
  it.each(['handoff', 'wait'] as const)('a request sent to Ledge: the lead the coordinator gave it to, never the coordinator (%s)', async given => {
    for (const worker of [true, false]) {
      const w = wired(viaLedge(given, worker));
      expect((await w.cards())[0]).toMatchObject({ id: 'req', lead: LEAD, holder: { seat: worker ? BACK : LEAD } });
      await ask(w);
      expect(w.given('--destination')).toBe(LEAD);
    }
  });
  it('a request sent to Ledge that nobody was given yet: the coordinator', async () => {
    const w = wired(viaLedge('no'));
    expect((await w.cards())[0]).toMatchObject({ id: 'req', lead: COORD });
    await ask(w);
    expect(w.given('--destination')).toBe(COORD);
  });
  it('a request sent to Ledge, its work given in rows that only have its tag: the agent that decides the card', async () => {
    const w = wired([...viaLedge('no'), row('work', COORD, BACK, 'in-progress', '17:40', { tags: M1, ...claimed })]);
    expect((await w.cards())[0]).toMatchObject({ id: 'req', lead: BACK });
    await ask(w);
    expect(w.given('--destination')).toBe(BACK);
  });
  it('the lead stays the same once the request ended and only a worker\'s task goes on, also for a daemon just started', async () => {
    const old = '2026-11-25T10:00:00.000Z', past = { tags: M1, tsCreated: old, tsUpdated: old };
    const w = wired([row('req', PERSON, COORD, 'handed-off', '09:00', { ...past, handedOffTo: 'lead' }), row('lead', COORD, LEAD, 'done', '09:10', { ...past, handedOffFrom: 'req', closureReason: 'no-follow-on' }), row('work', LEAD, BACK, 'in-progress', '17:10', { tags: M1, ...claimed })]);
    expect((await w.cards())[0]).toMatchObject({ id: 'req', lead: LEAD, holder: { seat: BACK } });
  });

  it('though the one open row is a handoff that lost its tag', async () => {
    const w = wired([
      row('req', PERSON, LEAD, 'handed-off', '17:00', { tags: M1, handedOffTo: 'next' }),
      row('next', LEAD, BACK, 'in-progress', '17:20', { handedOffFrom: 'req', ...claimed })
    ], undefined, { state: without(LEAD) });
    expect((await w.cards())[0]).toMatchObject({ id: 'req', holder: { seat: BACK } });
    expect(await ask(w)).toMatchObject({ ok: true });
    expect([w.given('--destination'), w.given('--mission')]).toEqual([BACK, 'M1']);
  });
});

describe('#217 board: relaunching a card after the daemon restarted', () => {
  const past = (id: string, from: string, to: string, extra: Record<string, unknown>): Row => ({ ...row(id, from, to, 'done', '10:00', { closureReason: 'no-follow-on', ...extra }), tsCreated: '2026-11-20T10:00:00.000Z', tsUpdated: '2026-11-20T12:00:00.000Z' });
  const relaunch = (w: ReturnType<typeof wired>, qitemId: string) => w.requests.note({ type: 'openrig.note', requestId: 'n', qitemId, mode: 'relaunch', text: 'Reprends' });

  it('an archived card keeps its mission, by its row\'s tag or by the row it was handed on from', async () => {
    const tags = ['mission:M1'];
    const w = wired([past('req', PERSON, LEAD, { tags }), past('first', PERSON, LEAD, { tags, state: 'handed-off', handedOffTo: 'next' }), past('next', LEAD, BACK, { handedOffFrom: 'first' }), past('alone', PERSON, LEAD, {})]);
    for (const id of ['req', 'next']) {
      expect(await relaunch(w, id)).toMatchObject({ ok: true });
      expect(w.given('--mission'), id).toBe('M1');
      expect(w.given('--body')).toContain(missionLine('M1'));
    }
    expect(await relaunch(w, 'alone')).toMatchObject({ ok: true });
    expect(w.given('--mission')).toBeUndefined();
  });

  it('nothing is created when the row that may name the mission cannot be read', async () => {
    const w = wired([past('first', PERSON, LEAD, { tags: ['mission:M1'], state: 'handed-off', handedOffTo: 'next' }), past('next', LEAD, BACK, { handedOffFrom: 'first' })], undefined, { fail: p => p === '/api/queue/first' });
    expect(await relaunch(w, 'next')).toEqual({ ok: false, error: 'unreachable' });
    expect(w.calls).toEqual([]);
  });
});

describe('#217 board: a row belongs to the open card that holds it', () => {
  /** `e`, from Max and done, had waited on `r1`; `r1`, a seat's own, was handed on to `w1`, still open. */
  const rows = (): Row[] => [
    row('e', MAX, LEAD, 'done', '17:00', { closureReason: 'no-follow-on', tsUpdated: t('19:00') }),
    row('r1', LEAD, BACK, 'handed-off', '17:10', { handedOffTo: 'w1' }),
    row('w1', BACK, QA, 'in-progress', '17:20', { handedOffFrom: 'r1', claimedAt: t('17:21') })
  ];
  const steps = { e: [step('blocked', '17:15', LEAD, 'Attend', { closureTarget: 'r1' })] };

  it('attaches the loose card an ended card still lists', async () => {
    const w = wired(rows(), undefined, { steps });
    expect((await w.cards()).map(c => [c.id, c.loose ?? false, c.column === 'delivered'])).toEqual(expect.arrayContaining([['r1', true, false], ['e', false, true]]));
    expect(await w.attach('r1', 'M1')).toEqual({ ok: true, mission: 'M1' });
  });

  it('takes a note and a gesture naming its row, while news stays counted as before', async () => {
    const w = wired(rows(), undefined, { steps });
    await w.cards();
    expect([w.board.cardOf('w1'), w.board.newsCardOf('w1')]).toEqual(['r1', 'e']);
    expect(await w.requests.note({ type: 'openrig.note', requestId: 'n', qitemId: 'r1', row: 'w1', mode: 'say_now', text: 'hé' })).toEqual({ ok: true, qitemId: 'w1' });
    expect(await w.requests.unblock({ type: 'openrig.unblock', requestId: 'u', qitemId: 'r1', row: 'w1', gesture: 'wake' })).toEqual({ ok: true });
  });

  it('is found by a gesture though the daemon has read no board yet; a row of another card is still refused', async () => {
    const wake = (w: ReturnType<typeof wired>, row: string) => w.requests.unblock({ type: 'openrig.unblock', requestId: 'u', qitemId: 'r1', row, gesture: 'wake' });
    const note = (w: ReturnType<typeof wired>, row: string) => w.requests.note({ type: 'openrig.note', requestId: 'n', qitemId: 'r1', row, mode: 'say_now', text: 'hé' });
    for (const act of [wake, note]) {
      expect(await act(wired(rows(), undefined, { steps }), 'w1')).toMatchObject({ ok: true });
      expect(await act(wired(rows(), undefined, { steps }), 'e')).toEqual({ ok: false, error: 'not_found' });
      // The board that would say it cannot be read.
      expect(await act(wired(rows(), undefined, { steps, fail: p => p.startsWith('/api/queue/list') }), 'w1')).toEqual({ ok: false, error: 'unreachable' });
    }
  });
});

describe('#217 board: only a queue read that failed refuses an attach', () => {
  it('refuses when a journal that may hold the task\'s mission cannot be read', async () => {
    const rows = [
      row('req', PERSON, LEAD, 'in-progress', '17:00', { tags: ['mission:M1'], claimedAt: t('17:01') }),
      row('w1', LEAD, BACK, 'in-progress', '17:10', { claimedAt: t('17:11') })
    ];
    const steps = { req: [step('blocked', '17:15', LEAD, 'Attend', { closureTarget: 'w1' })] };
    const w = wired(rows, undefined, { steps, fail: p => p === '/api/queue/req/transitions' });
    expect(await w.attach('w1', 'M2')).toEqual({ ok: false, error: 'unreachable' });
    expect(w.posts).toEqual([]);
  });

  const task = () => row('w1', LEAD, BACK, 'in-progress', '17:00', { claimedAt: t('17:01') });
  /** A chain longer than the board follows: handed on again and again, still open at its end. */
  const long = (): Row[] => Array.from({ length: HANDOFF_MAX + 2 }, (_, i) => row(`h${i}`, LEAD, BACK, i === HANDOFF_MAX + 1 ? 'in-progress' : 'handed-off', '16:00',
    { ...(i ? { handedOffFrom: `h${i - 1}` } : {}), ...(i <= HANDOFF_MAX ? { handedOffTo: `h${i + 1}` } : {}) }));

  it.each([
    ['a chain too long elsewhere', () => [task(), ...long()], {}],
    ['an erased row elsewhere', () => [task(), row('late', LEAD, BACK, 'in-progress', '17:00', { handedOffFrom: 'gone' })], {}],
    ['an erased row before its own', () => [{ ...task(), handedOffFrom: 'gone' }], {}],
    ['the asks not read', () => [task()], { asksFail: true }]
  ])('attaches on a board in part for %s', async (_, make, o) => {
    const w = wired(make(), undefined, o);
    expect(await w.board.read()).toMatchObject({ partial: true });
    expect(await w.attach('w1', 'M1')).toEqual({ ok: true, mission: 'M1' });
  });
});

describe('#217 board: a card\'s history says only what the queue recorded', () => {
  const M1 = ['mission:M1'];
  const FRONT = 'dev-front-2@ledge-dev', FALLBACK = 'system:queue-fallback';
  const moved = (at: string, from: string, to: string, reason: string = REASSIGNED) => step('pending', at, FALLBACK, `fallback-routed: ${from} → ${to} (${reason})`);
  /** Who OpenRig records for the person's gestures: the primary user, whom it does not name. */
  const TERMINAL = 'human@host';
  const req = () => row('req', PERSON, LEAD, 'in-progress', '17:00', { tags: M1, summary: 'Corriger le tiroir', claimedAt: t('17:01') });
  const dropAt = (hms: string) => ({ ...step('done', '17:00', TERMINAL, 'mission-control:drop (plus utile)'), ts: `2026-11-27T${hms}.000Z` });

  it('every row has its title, the first one of a mission included', async () => {
    const { board } = boardOf({ rows: [req(), row('back', LEAD, BACK, 'in-progress', '17:10', { tags: M1, claimedAt: t('17:11') })] });
    expect((await board.detail('req')).history).toEqual([
      { at: t('17:00'), from: PERSON, to: LEAD, state: 'in-progress', title: 'Corriger le tiroir' },
      { at: t('17:10'), from: LEAD, to: BACK, state: 'in-progress', title: 'titre back' }]);
    expect((await board.detail('mission:M1')).history[0]!.title).toBe('Corriger le tiroir');
  });

  it('a reroute: the first recipient and each move with its own time, from the journal; no raw line', async () => {
    const back = row('back', LEAD, QA, 'pending', '17:10', { tags: M1, tsUpdated: t('18:00'), chainOfRecord: [`fallback-from:${BACK}`, `fallback-from:${FRONT}`] });
    const steps = { back: [step('pending', '17:10', LEAD, 'created'), moved('17:30', BACK, FRONT), moved('18:00', FRONT, QA)] };
    const d = await boardOf({ rows: [req(), back], steps }).board.detail('req');
    expect(d.history[1]).toEqual({ at: t('17:10'), from: LEAD, to: QA, state: 'pending', title: 'titre back', first: BACK,
      moves: [{ at: t('17:30'), from: BACK, to: FRONT }, { at: t('18:00'), from: FRONT, to: QA }] });
    expect(d.thread.filter(e => e.kind === 'note')).toEqual([]);
    expect(() => ServerMessageSchema.parse({ type: 'openrig.cardDetail', requestId: 'r', ...d })).not.toThrow();
  });

  it('the first recipient is left out when the journal does not give it; the moves it has stay', async () => {
    const back = (chainOfRecord: string[] | null) => row('back', LEAD, QA, 'pending', '17:10', { tags: M1, chainOfRecord });
    const of = async (chain: string[] | null, steps: unknown[], fail?: (p: string) => boolean) => (await boardOf({ rows: [req(), back(chain)], steps: { back: steps }, ...(fail ? { fail } : {}) }).board.detail('req')).history[1]!;
    // Its first reroute left the journal.
    expect(await of([`fallback-from:${BACK}`, `fallback-from:${FRONT}`], [moved('18:00', FRONT, QA)])).toMatchObject({ moves: [{ at: t('18:00'), from: FRONT, to: QA }] });
    expect(await of([`fallback-from:${BACK}`, `fallback-from:${FRONT}`], [moved('18:00', FRONT, QA)])).not.toHaveProperty('first');
    // The journal cannot be read, and the row says it was rerouted.
    const unread = await of([`fallback-from:${BACK}`], [], p => p.endsWith('/back/transitions'));
    expect(unread.moves).toEqual([]);
    expect(unread).not.toHaveProperty('first');
    // A reroute of the row it was handed on from is not its own.
    expect(await of([`fallback-from:${BACK}`, 'qitem-20261222101500-0a1b2c3d4e5f6071'], [])).not.toHaveProperty('moves');
  });

  it('a reroute keeps the reason typed for it, never the text Ledge or OpenRig gives when there is none', async () => {
    const of = async (reason?: string) => (await boardOf({ rows: [req(), row('back', LEAD, QA, 'pending', '17:10', { tags: M1, chainOfRecord: [`fallback-from:${BACK}`] })], steps: { back: [moved('17:30', BACK, QA, reason)] } })
      .board.detail('req'));
    const move = { at: t('17:30'), from: BACK, to: QA };
    const d = await of('back est pris (deux\njours)');
    expect(d.history[1]!.moves).toEqual([{ ...move, reason: 'back est pris (deux\njours)' }]);
    expect(ServerMessageSchema.parse({ type: 'openrig.cardDetail', requestId: 'r', ...d })).toMatchObject({ history: [{}, { moves: [{ reason: 'back est pris (deux\njours)' }] }] });
    for (const own of [undefined, 'manual', 'explicit fallback while removing node dev.back', 'unaccepted wake escalation uses a local carrier; human dispatch still requires readiness']) {
      expect((await of(own)).history[1]!.moves, own).toEqual([move]);
    }
  });

  it.each([
    ['a wait lifted', 'in-progress', `Blocker external:la CI resolved: ${LIFTED} — elle est verte`, 'elle est verte'],
    ['a wait lifted with no reason', 'in-progress', `Blocker external:la CI resolved: ${LIFTED}`, null],
    ['a task canceled', 'done', 'mission-control:drop (plus utile)', 'plus utile'],
    ['a task canceled with no reason', 'done', `mission-control:drop (${CANCELED})`, null]
  ])('the person\'s gesture, %s: the reason typed is their note, no raw line', async (_what, state, note, text) => {
    const steps = { back: [step('pending', '17:10', LEAD, 'created'), step(state, '17:40', TERMINAL, note)] };
    const d = await boardOf({ rows: [req(), row('back', LEAD, BACK, state, '17:10', { tags: M1, ...(state === 'done' ? { closureReason: 'canceled' } : {}) })], steps }).board.detail('req');
    expect(d.thread.filter(e => e.kind === 'note')).toEqual(text === null ? [] : [{ at: t('17:40'), by: PERSON, text, kind: 'note' }]);
  });

  it('a request canceled whole says its reason once, though every row got it', async () => {
    const rows = [{ ...req(), state: 'done', closureReason: 'canceled' }, row('back', LEAD, BACK, 'done', '17:10', { tags: M1, closureReason: 'canceled' })];
    const d = await boardOf({ rows, steps: { req: [dropAt('17:40:03')], back: [dropAt('17:40:01')] } }).board.detail('req');
    expect(d.thread.filter(e => e.kind === 'note')).toEqual([{ at: '2026-11-27T17:40:01.000Z', by: PERSON, text: 'plus utile', kind: 'note' }]);
  });

  it('two tasks canceled apart with the same reason say it twice', async () => {
    const rows = [req(), ...['back', 'qa'].map(id => row(id, LEAD, BACK, 'done', '17:10', { tags: M1, closureReason: 'canceled' }))];
    const d = await boardOf({ rows, steps: { back: [dropAt('19:05:00')], qa: [dropAt('17:40:00')] } }).board.detail('req');
    expect(d.thread.filter(e => e.kind === 'note').map(e => e.at)).toEqual([t('17:40'), t('19:05')]);
  });

  it('the reason a parked row was canceled for is not an answer to what it asked', async () => {
    const asked = { ...req(), state: 'done', closureReason: 'canceled' };
    const steps = { req: [step('blocked', '17:20', LEAD, 'Quelle couleur ?', { closureTarget: PERSON }), dropAt('17:30:00')] };
    const d = await boardOf({ rows: [asked], steps }).board.detail('req');
    expect(d.request!.answers).toEqual([]);
    expect(d.thread.filter(e => e.by === PERSON).map(e => e.text)).toEqual(['plus utile']);
  });

  it('what is decided at the terminal on someone else\'s ask is neither the person\'s word nor their answer', async () => {
    const other = `; by someone at the terminal OpenRig can't name (${TERMINAL}), unattributed, on ana@external's ask`;
    const steps = { req: [step('blocked', '17:20', LEAD, 'Quelle couleur ?', { closureTarget: 'ana@external' }), step('in-progress', '17:30', TERMINAL, `Le bleu${other}`)] };
    const d = await boardOf({ rows: [req()], steps }).board.detail('req');
    expect(d.request!.answers).toEqual([]);
    expect(d.thread.find(e => e.text === 'Le bleu')).toMatchObject({ by: TERMINAL });
  });

  it('the line a reroute leaves in a row\'s outcome is not what the ended task says', async () => {
    const of = async (resolution: string) => (await boardOf({ rows: [req(), row('back', LEAD, QA, 'done', '17:10', { tags: M1, closureReason: 'no-follow-on', resolution, chainOfRecord: [`fallback-from:${BACK}`] })],
      steps: { back: [moved('17:30', BACK, QA, 'back est pris (deux\njours)'), step('in-progress', '17:40', QA, 'PR 12 ouverte')] } }).board.detail('req')).tasks!.find(x => x.id === 'back')!.text;
    const line = 'fallback: back est pris (deux\njours)';
    expect(await of(line)).toBe('PR 12 ouverte');
    expect(await of(`${line}\nAucun constat`)).toBe('Aucun constat');
    expect(await of(`Aucun constat\n${line}`)).toBe('Aucun constat');
    expect(await of('Le fallback: gardé')).toBe('Le fallback: gardé');
    // Only the reroutes of the journal leave such a line: someone's own words stay.
    expect(await of('fallback: on garde l’ancien port')).toBe('fallback: on garde l’ancien port');
  });

  it('a decision given to a row parked on the person is their answer in « Demande », though OpenRig names nobody', async () => {
    const unnamed = `; by someone at the terminal OpenRig can't name (${TERMINAL}), unattributed, on ${PERSON}'s ask`;
    const steps = { req: [step('blocked', '17:20', LEAD, 'Quelle couleur ?', { closureTarget: PERSON }), step('in-progress', '17:30', TERMINAL, `Le bleu${unnamed}`),
      step('blocked', '17:40', LEAD, 'Et le fond ?', { closureTarget: PERSON }), step('in-progress', '17:50', TERMINAL, `${LIFTED}${unnamed}`)] };
    expect((await boardOf({ rows: [req()], steps }).board.detail('req')).request!.answers).toEqual([{ at: t('17:30'), question: 'Quelle couleur ?', text: 'Le bleu' }]);
  });

  it('the queue\'s own lines are in neither the thread nor a task\'s last word', async () => {
    const id = 'qitem-20261222101500-0a1b2c3d4e5f6071';
    const steps = { back: [step('pending', '17:10', LEAD, `handoff from ${id}`), step('in-progress', '17:11', BACK, 'claimed'), step('in-progress', '17:20', BACK, 'PR 12 ouverte'), step('blocked', '17:30', BACK, 'parked on external:la CI'),
      step('blocked', '17:40', 'watchdog@system', 'park wake failed: watchdog 01KD3M5N7P9QRSTVWXYZ012345; delivery=failed; occurrence remains owed; retry at 2026-11-27T17:45:00.000Z'), step('in-progress', '17:50', LEAD, `auto-unparked: blocker ${id} reached terminal state 'done'`)] };
    const d = await boardOf({ rows: [req(), row('back', LEAD, BACK, 'in-progress', '17:10', { tags: M1, claimedAt: t('17:11') })], steps, state: stateWith({ [BACK]: 'running' }) }).board.detail('req');
    expect(d.thread.filter(e => e.kind === 'note').map(e => e.text)).toEqual(['PR 12 ouverte']);
    expect(d.tasks!.find(x => x.id === 'back')!.text).toBe('PR 12 ouverte');
  });

  it('a question on its own card keeps its row in the history, to the person', async () => {
    const lone = row('lone', LEAD, PERSON, 'pending', '19:30', { humanIntent: 'decision', summary: 'Choisir le nom' });
    const d = await boardOf({ rows: [lone], steps: { lone: [step('pending', '19:30', LEAD, 'created')] }, asks: [ask('lone')] }).board.detail('lone');
    expect(d.history).toEqual([{ at: t('19:30'), from: LEAD, to: PERSON, state: 'pending', title: 'Choisir le nom' }]);
    expect(d.thread).toEqual([{ at: t('19:30'), by: LEAD, text: 'Fusionner lone ?', kind: 'ask' }]);
  });

  it('news handed on to the person is what its seat said, not work given to them', async () => {
    const rows = [{ ...req(), state: 'handed-off', handedOffTo: PERSON }, row('news', LEAD, PERSON, 'pending', '18:00', { tags: M1, handedOffFrom: 'req', humanIntent: 'update', summary: 'Tiroir corrigé' })];
    const d = await boardOf({ rows }).board.detail('req');
    expect(d.history.map(h => h.to)).toEqual([LEAD]);
    expect(d.thread).toEqual([{ at: t('18:00'), by: LEAD, text: 'Tiroir corrigé', kind: 'note' }]);
  });

  it('a note added without a state change is read, though OpenRig does not move the row\'s update time', async () => {
    const steps: Record<string, unknown[]> = { req: [step('in-progress', '17:01', LEAD, 'claimed')] };
    const { board } = boardOf({ rows: [req()], steps });
    await board.read();
    expect((await board.detail('req')).thread).toEqual([]);
    steps.req = [...steps.req!, step('in-progress', '17:20', LEAD, 'Première moitié faite')];
    expect((await board.detail('req')).thread).toMatchObject([{ text: 'Première moitié faite' }]);
  });

  it('a journal that cannot be read again keeps the notes already known, and the answer says it is partial', async () => {
    let down = false;
    const steps = { req: [step('in-progress', '17:20', LEAD, 'Première moitié faite')] };
    const { board } = boardOf({ rows: [req()], steps, fail: p => down && p.endsWith('/req/transitions') });
    expect((await board.detail('req')).error).toBeUndefined();
    down = true;
    expect(await board.detail('req')).toMatchObject({ thread: [{ text: 'Première moitié faite' }], error: 'partial' });
  });
});

describe('#217 board: a card\'s stamp', () => {
  const M1 = ['mission:M1'];
  const two = (): Row[] => [
    row('req', PERSON, COORD, 'handed-off', '17:00', { tags: M1, handedOffTo: LEAD }),
    row('lead', COORD, LEAD, 'in-progress', '17:05', { tags: M1, handedOffFrom: 'req', claimedAt: t('17:06') }),
    row('back', LEAD, BACK, 'in-progress', '17:10', { tags: M1, claimedAt: t('17:11') })
  ];
  const busy = stateWith({ [LEAD]: 'running', [BACK]: 'running' });

  it('changes when a task other than the deciding one does, and only then, with no request of its own', async () => {
    const rows = two();
    const { board, calls } = boardOf({ rows, state: busy });
    const read = async () => card((await board.read()).cards, 'req')!;
    const first = await read();
    expect(first).toMatchObject({ row: 'back', stamp: expect.any(String) });
    const before = calls.length;
    expect((await read()).stamp).toBe(first.stamp);
    expect(calls.slice(before)).toHaveLength(2);
    // Reading the detail changes nothing.
    await board.detail('req');
    expect((await read()).stamp).toBe(first.stamp);
    const change = async (extra: Partial<Row>) => { const was = await read(); rows[1] = { ...rows[1]!, ...extra }; const now = await read(); expect(now.stamp).not.toBe(was.stamp); return { was, now }; };
    // A note alone moves only what the row's waiting view says.
    await change({ waiting: { lastMeaningfulChange: { id: 42, at: t('17:30') } } });
    await change({ destinationSession: QA });
    const { was, now } = await change({ state: 'done', closureReason: 'no-follow-on', tsUpdated: t('18:00') });
    // The rest of the card says nothing of it: without the stamp no board would be pushed.
    expect({ ...now, stamp: '' }).toEqual({ ...was, stamp: '' });
  });

  it('a seat at work or at rest does not change it', async () => {
    const of = async (activity: string) => card((await boardOf({ rows: two(), state: stateWith({ [LEAD]: activity, [BACK]: 'running' }), now: () => Date.parse(t('17:12')) }).board.read()).cards, 'req')!.stamp;
    expect(await of('running')).toBeTruthy();
    expect(await of('running')).toBe(await of('idle'));
  });
});

describe('#217 board: a mission\'s detail', () => {
  const M1 = ['mission:M1'];
  const busy = stateWith({ [LEAD]: 'running', [BACK]: 'running', [QA]: 'running' });
  const claimed = (hhmm: string) => ({ claimedAt: t(hhmm), tsUpdated: t(hhmm) });
  const REQ = { tags: ['ledge-request', ...M1], summary: 'Corriger le tiroir', body: `Corriger le tiroir\nIl se ferme seul.\n\n${missionLine('M1')}` };
  /** The request handed on to the lead, who gave two seats a part each; one part ended. */
  const mission = (): Row[] => [
    row('req', PERSON, COORD, 'handed-off', '17:00', { ...REQ, handedOffTo: LEAD, tsUpdated: t('17:05') }),
    row('lead', COORD, LEAD, 'in-progress', '17:05', { tags: M1, handedOffFrom: 'req', ...claimed('17:06') }),
    row('back', LEAD, BACK, 'in-progress', '17:10', { tags: M1, ...claimed('17:11') }),
    row('qa', LEAD, QA, 'done', '17:12', { tags: M1, closureReason: 'no-follow-on', resolution: 'Aucun constat', tsUpdated: t('18:00') })
  ];
  const tasksOf = async (rows: Row[], id = 'req', o: Partial<Parameters<typeof boardOf>[0]> = {}) => {
    const { board } = boardOf({ rows, state: busy, ...o });
    const fresh = await board.detail(id);
    await board.read();
    // The same answer on a daemon that never read the board.
    const read = await board.detail(id);
    expect(read.tasks).toEqual(fresh.tasks);
    return (read.tasks ?? []).map(x => [x.id, x.seat, x.state, x.kind]);
  };

  it('its tasks, newest first: a chain of handoffs is one, a delegated row its own; none for the request only handed on', async () => {
    const steps = { back: [step('pending', '17:10', LEAD, 'created'), step('in-progress', '17:11', BACK, 'claimed'), step('in-progress', '17:30', BACK, 'PR ouverte')] };
    const { board } = boardOf({ rows: mission(), steps, state: busy });
    const d = await board.detail('req');
    expect(d.tasks).toEqual([
      { id: 'qa', title: 'titre qa', seat: QA, state: 'done', kind: 'delivered', at: t('18:00'), text: 'Aucun constat' },
      { id: 'back', title: 'titre back', seat: BACK, state: 'running', kind: 'working', at: t('17:11'), text: 'PR ouverte' },
      { id: 'lead', title: 'titre lead', seat: LEAD, state: 'running', kind: 'working', at: t('17:06') }
    ]);
    expect(() => ServerMessageSchema.parse({ type: 'openrig.cardDetail', requestId: 'r', ...d })).not.toThrow();
  });

  it('a task\'s state is the board\'s: a question, a permission, a wait, no one, no activity, refused', async () => {
    const quiet = stateWith();
    const q = row('ask1', LEAD, PERSON, 'pending', '19:30', { humanIntent: 'decision' });
    const work = (extra: Partial<Row>) => [row('req', PERSON, COORD, 'handed-off', '17:00', { ...REQ, handedOffTo: LEAD }), row('lead', COORD, LEAD, 'in-progress', '17:05', { tags: M1, handedOffFrom: 'req', ...claimed('17:06'), ...extra }), q];
    const one = async (extra: Partial<Row>, asks: HumanAsk[] = []) => (await tasksOf(work(extra), 'req', { asks, state: quiet }))[0];
    expect(await one({ state: 'blocked', blockedOn: 'ask1' }, [ask('ask1')])).toEqual(['lead', LEAD, 'mine', 'question']);
    const perm = ask('ask1', { questions: [{ id: 'permission', question: 'git push ?', options: [], answer: null }] });
    expect(await one({}, [perm])).toEqual(['lead', LEAD, 'mine', 'permission']);
    expect(await one({ state: 'blocked', blockedOn: 'external:CI' })).toEqual(['lead', LEAD, 'waiting', 'held']);
    expect(await one({ state: 'pending', claimedAt: null })).toEqual(['lead', LEAD, 'waiting', 'unclaimed']);
    expect(await one({})).toEqual(['lead', LEAD, 'waiting', 'stalled']);
    expect(await one({ state: 'denied', closureReason: 'denied' })).toEqual(['lead', LEAD, 'canceled', 'denied']);
    expect(await one({ state: 'done', closureReason: 'canceled' })).toEqual(['lead', LEAD, 'canceled', 'canceled']);
  });

  it('the request\'s row is a task while a seat works on it, not while it waits on what it delegated', async () => {
    const req = (extra: Partial<Row>) => row('req', PERSON, LEAD, 'in-progress', '17:00', { ...REQ, ...claimed('17:01'), ...extra });
    const sub = row('sub', LEAD, BACK, 'in-progress', '17:10', claimed('17:11'));
    expect(await tasksOf([req({})])).toEqual([['req', LEAD, 'running', 'working']]);
    expect(await tasksOf([req({ state: 'blocked', blockedOn: 'sub' }), sub])).toEqual([['sub', BACK, 'running', 'working']]);
    expect(await tasksOf([req({ state: 'blocked', blockedOn: 'external:CI' })])).toEqual([['req', LEAD, 'waiting', 'held']]);
  });

  it('a request one seat did itself stays a task once it ended; not one that gave its work to others', async () => {
    const ended = (extra: Partial<Row> = {}) => row('req', PERSON, LEAD, 'done', '17:00', { ...REQ, closureReason: 'no-follow-on', resolution: 'Tiroir corrigé', tsUpdated: t('18:00'), ...extra });
    const sub = (extra: Partial<Row> = {}) => row('sub', LEAD, BACK, 'done', '17:10', { closureReason: 'no-follow-on', tsUpdated: t('17:50'), ...extra });
    const { board } = boardOf({ rows: [ended()], state: busy });
    expect((await board.detail('req')).tasks).toEqual([{ id: 'req', title: 'Corriger le tiroir', seat: LEAD, state: 'done', kind: 'delivered', at: t('18:00'), text: 'Tiroir corrigé' }]);
    expect(await tasksOf([ended({ closureReason: 'canceled' })])).toEqual([['req', LEAD, 'canceled', 'canceled']]);
    // It asked the person something meanwhile: still its own work.
    const asked = row('k', LEAD, PERSON, 'done', '17:20', { tags: M1, humanIntent: 'decision', closureReason: 'no-follow-on' });
    const waits = (id: string) => ({ steps: { req: [step('blocked', '17:20', LEAD, 'Attend', { closureTarget: id }), step('done', '18:00', LEAD, 'Fini')] } });
    expect(await tasksOf([ended(), asked], 'req', waits('k'))).toEqual([['req', LEAD, 'done', 'delivered']]);
    // It waited on what it delegated.
    expect(await tasksOf([ended(), sub()], 'req', waits('sub'))).toEqual([['sub', BACK, 'done', 'delivered']]);
    // It gave work out without waiting on it: nothing links the two, so both are listed.
    expect(await tasksOf([ended(), sub({ tags: M1 })])).toEqual([['req', LEAD, 'done', 'delivered'], ['sub', BACK, 'done', 'delivered']]);
    // Only handed on: the row that took it is the task.
    expect(await tasksOf([ended({ state: 'handed-off', handedOffTo: BACK, closureReason: 'handed_off_to' }), row('h', LEAD, BACK, 'done', '17:10', { tags: M1, handedOffFrom: 'req', closureReason: 'no-follow-on' })])).toEqual([['h', BACK, 'done', 'delivered']]);
  });

  it('a request its seat ended stays a task when that seat gives out later work', async () => {
    const rows = [row('req1', PERSON, LEAD, 'done', '17:00', { ...REQ, closureReason: 'no-follow-on', tsUpdated: t('17:30') }),
      row('req2', PERSON, LEAD, 'blocked', '18:00', { tags: M1, blockedOn: 'sub', claimedAt: t('18:01') }),
      row('sub', LEAD, BACK, 'in-progress', '18:10', { tags: M1, ...claimed('18:11') })];
    expect((await tasksOf(rows, 'req1')).map(x => [x[0], x[2]])).toEqual([['sub', 'running'], ['req1', 'done']]);
  });

  it('a request that waits, or waited, on a row its seat did not delegate is a task', async () => {
    const req1 = row('req1', PERSON, BACK, 'in-progress', '17:00', { ...REQ, ...claimed('17:01') });
    const open = row('req2', PERSON, QA, 'blocked', '17:10', { tags: M1, blockedOn: 'req1', claimedAt: t('17:11'), tsUpdated: t('17:20') });
    expect((await tasksOf([req1, open], 'req1')).map(x => [x[0], x[1], x[2], x[3]])).toEqual([['req2', QA, 'waiting', 'blocked'], ['req1', BACK, 'running', 'working']]);
    const w = row('w', LEAD, BACK, 'done', '17:05', { tags: M1, closureReason: 'no-follow-on', tsUpdated: t('17:40') });
    const ended = row('req2', PERSON, QA, 'done', '17:10', { ...REQ, closureReason: 'no-follow-on', tsUpdated: t('18:00') });
    const steps = { req2: [step('blocked', '17:20', QA, 'Attend', { closureTarget: 'w' }), step('done', '18:00', QA, 'Fini')] };
    expect((await tasksOf([w, ended], 'req2', { steps })).map(x => [x[0], x[2]])).toEqual([['req2', 'done'], ['w', 'done']]);
  });

  it('the same tasks whatever the order the queue lists them in', async () => {
    const rows = [row('req1', PERSON, LEAD, 'in-progress', '17:00', { ...REQ, ...claimed('17:01') }),
      row('req2', PERSON, QA, 'in-progress', '17:10', { tags: M1, ...claimed('17:11') }),
      // A seat's own follow-up that waits on the person's other request: the board never takes that request into it.
      row('s', BACK, BACK, 'blocked', '17:20', { tags: M1, blockedOn: 'req2', claimedAt: t('17:21') })];
    for (const order of [[0, 1, 2], [2, 1, 0], [2, 0, 1], [1, 2, 0]]) expect((await tasksOf(order.map(i => rows[i]!), 'req1')).map(x => [x[0], x[2]])).toEqual([['s', 'waiting'], ['req2', 'running'], ['req1', 'running']]);
  });

  it('a row handed on twice: both rows that took it are tasks', async () => {
    const rows = [row('req', PERSON, COORD, 'handed-off', '17:00', { ...REQ, handedOffTo: LEAD }),
      ...[['h1', LEAD, '17:05'], ['h2', BACK, '17:06']].map(([id, seat, at]) => row(id!, COORD, seat!, 'in-progress', at!, { tags: M1, handedOffFrom: 'req', ...claimed(at!) }))];
    expect((await tasksOf(rows)).map(x => x[0])).toEqual(['h2', 'h1']);
  });

  it('the latest 50 complements and answers', async () => {
    const at = (i: number) => new Date(Date.parse(t('17:10')) + i * 1000).toISOString();
    const rows = [...mission(), ...Array.from({ length: 60 }, (_, i) => row(`m${i}`, PERSON, COORD, 'pending', '17:10', { tags: M1, body: `Et ${i}`, tsCreated: at(i) })),
      ...Array.from({ length: 60 }, (_, i) => row(`k${i}`, BACK, PERSON, 'done', '17:10', { tags: M1, humanIntent: 'decision', closureReason: 'no-follow-on', tsUpdated: at(i), humanQuestions: [{ id: 'q', question: `Q${i}` }], humanAnswers: { q: { kind: 'typed-reply', text: `R${i}` } } }))];
    const { followups, answers, text } = (await boardOf({ rows, state: busy }).board.detail('req')).request!;
    expect([followups.length, followups[0]!.text, followups.at(-1)!.text, text.split('\n')[0]]).toEqual([50, 'Et 10', 'Et 59', 'Corriger le tiroir']);
    expect([answers.length, answers[0]!.text, answers.at(-1)!.text]).toEqual([50, 'R10', 'R59']);
  });

  it('questions, news, sweeps, OpenRig\'s rows, the person\'s answers and rows inside the operator\'s rigs are no tasks', async () => {
    const rows = [...mission(),
      row('news', LEAD, PERSON, 'pending', '18:01', { tags: M1, humanIntent: 'update' }),
      row('qitem-recovery-1', LEAD, BACK, 'pending', '18:02', { tags: M1 }),
      row('sys', 'daemon@openrig', BACK, 'pending', '18:03', { tags: M1 }),
      row('answer', PERSON, BACK, 'pending', '18:04', { tags: [...M1, 'human-answer'], replyTo: 'k1' }),
      row('inner', 'advisor-agent@kernel', MAX, 'in-progress', '18:05', { tags: M1, ...claimed('18:05') })];
    expect((await tasksOf(rows)).map(x => x[0])).toEqual(['qa', 'back', 'lead']);
  });

  it('a task without a mission is one loose task; another mission\'s task is never listed', async () => {
    const loose = [row('solo', LEAD, BACK, 'in-progress', '17:10', claimed('17:11'))];
    expect((await boardOf({ rows: loose, state: busy }).board.detail('solo')).tasks).toMatchObject([{ id: 'solo', loose: true }]);
    const rows = [...mission().map(r => (r.qitemId === 'back' ? { ...r, state: 'blocked', blockedOn: 'other' } : r)),
      row('other', BACK, QA, 'in-progress', '17:20', { tags: ['mission:M2'], ...claimed('17:21') })];
    expect((await tasksOf(rows)).map(x => x[0]).sort()).toEqual(['back', 'lead', 'qa']);
  });

  it('the request as the person wrote it, its complements, and their answers, open or closed', async () => {
    const closed = { state: 'done', closureReason: 'no-follow-on' };
    const rows = [...mission(),
      row('more', PERSON, COORD, 'pending', '18:10', { tags: M1, body: `Et le raccourci\nRésultat attendu : Échap ferme\n${missionLine('M1')}` }),
      // Closed questions have left the asks: only their rows hold the answers.
      row('k1', BACK, PERSON, 'done', '18:20', { ...closed, tags: M1, humanIntent: 'decision', tsUpdated: t('18:31'), humanQuestions: [{ id: 'q1', question: 'Fusionner ?', options: [{ id: 'yes', label: 'Oui' }] }, { id: 'q2', question: 'Quel nom ?' }],
        humanAnswers: { q1: 'yes', q2: { kind: 'typed-reply', text: 'tiroir' } } }),
      // A question with no choices: the words are in the row that carried them back.
      row('k2', BACK, PERSON, 'done', '18:40', { ...closed, tags: M1, humanIntent: 'decision', summary: 'Garder l\'animation ?', tsUpdated: t('18:45') }),
      row('r2', PERSON, BACK, 'done', '18:44', { ...closed, tags: [...M1, 'human-answer'], replyTo: 'k2', body: 'Non, retire-la.\n\n---\nIn reply to: k2\nAnswered by ledge@external in OpenRig.' }),
      // Not tagged: known by the wait of the task that asked, read in its journal.
      row('k3', BACK, PERSON, 'done', '18:50', { ...closed, humanIntent: 'decision', tsUpdated: t('18:55'), humanQuestions: [{ id: 'q1', question: 'Livrer ?', options: [{ id: 'no', label: 'Non' }] }], humanAnswers: { q1: 'no' } })];
    const steps = {
      k1: [step('pending', '18:30', PERSON, 'human-answer-recorded: {"questionId":"q1","optionId":"yes"}'), step('pending', '18:31', PERSON, 'human-answer-recorded: {"questionId":"q2","typed":true}')],
      back: [step('blocked', '18:50', BACK, 'Attend', { closureTarget: 'k3' }), step('pending', '18:55', PERSON, 'auto-unparked: blocker k3 reached terminal state \'done\'')]
    };
    const { board } = boardOf({ rows, steps, state: busy });
    for (const read of [false, true]) {
      if (read) await board.read();
      expect((await board.detail('req')).request).toEqual({
        at: t('17:00'), text: 'Corriger le tiroir\nIl se ferme seul.',
        followups: [{ at: t('18:10'), text: 'Et le raccourci\nRésultat attendu : Échap ferme' }],
        answers: [
          { at: t('18:30'), question: 'Fusionner ?', text: 'Oui' }, { at: t('18:31'), question: 'Quel nom ?', text: 'tiroir' },
          { at: t('18:44'), question: 'Garder l\'animation ?', text: 'Non, retire-la.' }, { at: t('18:55'), question: 'Livrer ?', text: 'Non' }
        ]
      });
    }
    // A mission the person made no request of has none.
    const team = [row('a', LEAD, BACK, 'in-progress', '17:00', { tags: ['mission:old'] })];
    expect((await boardOf({ rows: team }).board.detail('mission:old')).request).toBeUndefined();
  });

  it('everything together stays far under a frame: the newest first, the request and the tasks whole, and the answer says it is partial', async () => {
    const at = (i: number) => `2026-11-27T18:${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}.000Z`;
    const notes = (n: number) => ({ back: Array.from({ length: n }, (_, i) => ({ ...step('in-progress', '18:00', BACK, `${i} ${'é\n'.repeat(4000)}`), ts: at(i) })) });
    const more = Array.from({ length: 60 }, (_, i) => ({ ...row(`more${i}`, PERSON, BACK, 'done', '17:30', { tags: M1, body: 'x'.repeat(20_000), closureReason: 'no-follow-on' }), tsCreated: at(i * 10) }));
    const size = (d: unknown) => Buffer.byteLength(JSON.stringify(d));
    const d = await boardOf({ rows: [...mission(), ...more], steps: notes(600), state: busy }).board.detail('req');
    expect(size(d)).toBeGreaterThan(DETAIL_BYTES / 2);
    expect(size(d)).toBeLessThan(DETAIL_BYTES + 64 * 1024);
    expect(d.error).toBe('partial');
    expect(d.request!.text).toBe('Corriger le tiroir\nIl se ferme seul.');
    expect(d.tasks!.map(x => x.id)).toEqual(expect.arrayContaining(['back', 'lead', 'qa', 'more0', 'more59']));
    expect(d.history[0]).toMatchObject({ from: PERSON, title: 'Corriger le tiroir' });
    // No hole: what is kept is the latest of each list, in its order.
    const said = d.thread.filter(e => e.kind === 'note').map(e => e.at);
    expect(said).toEqual(Array.from({ length: said.length }, (_, i) => at(600 - said.length + i)));
    expect(d.request!.followups.map(f => f.at)).toEqual(more.map(r => r.tsCreated).slice(-d.request!.followups.length));
    // The same mission with less to say is given whole.
    const few = await boardOf({ rows: mission(), steps: notes(3), state: busy }).board.detail('req');
    expect(few.error).toBeUndefined();
    expect(few.thread.filter(e => e.kind === 'note')).toHaveLength(3);
  });

  it('a long text is cut to what the message takes', async () => {
    const rows = mission().map(r => (r.qitemId === 'req' ? { ...r, body: 'x'.repeat(20_000) } : r.qitemId === 'qa' ? { ...r, resolution: 'y'.repeat(900) } : r));
    const d = await boardOf({ rows, state: busy }).board.detail('req');
    expect(d.request!.text).toHaveLength(16_000);
    expect(d.tasks!.find(x => x.id === 'qa')!.text).toHaveLength(300);
  });

  it('a pull request\'s state is only what is known of it: opened never reads as merged, unknown is unverified', async () => {
    const rows = [row('a', PERSON, BACK, 'in-progress', '17:00', { tags: [...M1, 'pr:12', 'pr:13', 'pr:14:merged', 'ci:green', 'ci:red', 'ci:run-8', 'branch:fix/x'], evidenceRef: 'https://github.com/o/r/pull/15', summary: 'PR 12 mergée' })];
    const asked: string[][] = [];
    const known: Record<string, { id: string; state: 'open' | 'merged' }> = { 13: { id: 'github.com/o/r#13', state: 'open' }, 'https://github.com/o/r/pull/15': { id: 'github.com/o/r#15', state: 'merged' } };
    const d = await boardOf({ rows, proofState: (ref, seat) => { asked.push([ref, seat]); return known[ref]; } }).board.detail('a');
    expect(d.proofs.map(p => [p.kind, p.label, p.state])).toEqual([
      ['evidence', 'https://github.com/o/r/pull/15', 'merged'], ['pr', '12', 'unverified'], ['pr', '13', 'open'], ['pr', '14', 'merged'],
      ['ci', 'green', 'passed'], ['ci', 'red', 'failed'], ['ci', 'run-8', 'unverified'], ['branch', 'fix/x', undefined]
    ]);
    expect(asked).toContainEqual(['12', BACK]);
    expect((await boardOf({ rows }).board.detail('a')).proofs.find(p => p.label === '13')!.state).toBe('unverified');
  });

  it('ouvrir les maquettes: « ▣ n » counts the distinct mockup evidence of the card\'s rows; its panel lists them, each with its seat', async () => {
    const rows = [
      row('a', PERSON, BACK, 'in-progress', '17:00', { tags: M1, evidenceRef: 'docs/mockups/ledge-x.html' }),
      row('b', LEAD, QA, 'in-progress', '17:10', { tags: M1, evidenceRef: 'docs/mockups/ledge-x.html#s2' }),
      row('c', LEAD, QA, 'in-progress', '17:20', { tags: M1, evidenceRef: 'https://github.com/o/r/pull/15' }),
      row('d', LEAD, BACK, 'in-progress', '17:30', { tags: M1, evidenceRef: 'docs/mockups/autre.png' })
    ];
    const asked: CardRow[][] = [];
    const mockups: BoardDeps['mockups'] = async ev => { asked.push([...ev]); return [{ path: '/r/docs/mockups/ledge-x.html', name: 'ledge-x.html', kind: 'html', source: 'evidence', seat: BACK, ref: 'docs/mockups/ledge-x.html' }]; };
    const { board } = boardOf({ rows, mockups });
    const read = await board.read();
    expect(card(read.cards, 'a')?.mockups).toBe(2);
    const d = await board.detail('a');
    expect(d.mockups?.map(m => m.name)).toEqual(['ledge-x.html']);
    expect(asked[0]).toEqual(expect.arrayContaining([expect.objectContaining({ ref: 'docs/mockups/ledge-x.html', seat: BACK }), expect.objectContaining({ ref: 'docs/mockups/ledge-x.html#s2', seat: QA, by: LEAD }), expect.objectContaining({ ref: 'docs/mockups/autre.png', seat: BACK })]));
    // Without the mockups, a card says none.
    const plain = boardOf({ rows });
    expect(card((await plain.board.read()).cards, 'a')?.mockups).toBeUndefined();
    expect((await plain.board.detail('a')).mockups).toBeUndefined();
  });

  it('ouvrir les maquettes: a row of another mission that this work waits on gives none', async () => {
    const rows = [
      row('a', PERSON, BACK, 'blocked', '17:00', { tags: M1, blockedOn: 'x' }),
      row('x', QA, BACK, 'in-progress', '17:10', { tags: ['mission:autre'], body: 'docs/mockups/autre/m2.html' })
    ];
    const asked: CardRow[][] = [];
    await boardOf({ rows, mockups: async r => { asked.push([...r]); return []; } }).board.detail('a');
    expect(JSON.stringify(asked)).not.toContain('m2.html');
  });

  it('ouvrir les maquettes: a row without evidence gives its text, and a request to the person is its author\'s', async () => {
    const rows = [
      row('a', PERSON, BACK, 'in-progress', '17:00', { tags: M1 }),
      row('b', LEAD, PERSON, 'pending', '17:10', { tags: M1, summary: 'Valider la maquette', body: 'Voir docs/mockups/lot-6/' })
    ];
    rows.push(row('n', LEAD, PERSON, 'done', '17:20', { tags: M1, humanIntent: 'update', evidenceRef: '/m/mockups/index.html', summary: 'La voici' }));
    const asked: CardRow[][] = [];
    await boardOf({ rows, mockups: async r => { asked.push([...r]); return []; } }).board.detail('a');
    expect(asked[0]).toContainEqual({ seat: LEAD, by: LEAD, text: 'Valider la maquette\nVoir docs/mockups/lot-6/' });
    // News sent to the person, whose evidence no card listed.
    expect(asked[0]).toContainEqual({ seat: LEAD, by: LEAD, ref: '/m/mockups/index.html', text: 'La voici' });
  });

  it('a `pr:` tag of several lines names no request: it is left out, and the mission can still be read', async () => {
    const d = await boardOf({ rows: [row('a', PERSON, BACK, 'in-progress', '17:00', { tags: [...M1, 'pr:12\nsee', 'pr:13'] })] }).board.detail('a');
    expect(d.proofs.map(p => [p.kind, p.label])).toEqual([['pr', '13']]);
  });

  it('one number in two repositories is two proofs; without a repository, rows that disagree say nothing', async () => {
    const tagged = (back: string[], qa: string[]) => [row('a', PERSON, BACK, 'in-progress', '17:00', { tags: [...M1, ...back] }), row('b', LEAD, QA, 'in-progress', '17:10', { tags: [...M1, ...qa] })];
    const read = async (rows: Row[], proofState?: BoardDeps['proofState']) => (await boardOf({ rows, ...(proofState ? { proofState } : {}) }).board.detail('a')).proofs.map(p => [p.label, p.state]);
    const two: BoardDeps['proofState'] = (_, seat) => (seat === BACK ? { id: 'github.com/o/a#12', state: 'merged' } : { id: 'github.com/o/b#12', state: 'open' });
    expect(await read(tagged(['pr:12'], ['pr:12']), two)).toEqual([['o/a#12', 'merged'], ['o/b#12', 'open']]);
    // The repository is known, not the request: still not the other one.
    expect(await read(tagged(['pr:12'], ['pr:12']), (r, seat) => (seat === BACK ? two(r, seat) : { id: 'github.com/o/b#12' }))).toEqual([['o/a#12', 'merged'], ['o/b#12', 'unverified']]);
    expect(await read(tagged(['pr:12'], ['pr:12']), () => ({ id: 'github.com/o/a#12', state: 'open' }))).toEqual([['12', 'open']]);
    expect(await read(tagged(['pr:12:merged'], ['pr:12:open']))).toEqual([['12', 'unverified']]);
    expect(await read(tagged(['pr:12:merged'], ['pr:12:merged']))).toEqual([['12', 'merged']]);
  });

  it('a tag carried along a handoff names the request of the row it came from; one that was not carried does not', async () => {
    const known: BoardDeps['proofState'] = (_, seat) => (seat === BACK ? { id: 'github.com/o/a#12', state: 'merged' } : undefined);
    const read = async (mid: string[], from: string | null) => (await boardOf({ proofState: known, rows: [
      row('a', PERSON, BACK, 'handed-off', '17:00', { tags: [...M1, 'pr:12'], handedOffTo: QA }),
      row('b', BACK, QA, from ? 'handed-off' : 'done', '17:10', { tags: [...M1, ...mid], handedOffFrom: 'a', ...(from ? { handedOffTo: LEAD } : { closureReason: 'no-follow-on' }) }),
      row('c', QA, LEAD, 'in-progress', '17:20', { tags: [...M1, 'pr:12'], ...(from ? { handedOffFrom: from } : {}) })
    ] }).board.detail('a')).proofs.map(p => [p.label, p.state]);
    expect(await read(['pr:12'], 'b')).toEqual([['12', 'merged']]);
    expect(await read([], 'b')).toEqual([['o/a#12', 'merged'], ['12', 'unverified']]);
    expect(await read(['pr:12'], null)).toEqual([['o/a#12', 'merged'], ['12', 'unverified']]);
  });

  it('the person\'s answer to a team\'s question never names its mission', async () => {
    const rows = [row('a', LEAD, BACK, 'in-progress', '17:00', { tags: ['mission:site'], ...claimed('17:01') }),
      row('ans', PERSON, BACK, 'pending', '17:30', { tags: ['mission:site', 'human-answer'], summary: 'ledge@external answered: Fusionner ?' })];
    const r = await boardOf({ rows, state: busy }).board.read();
    expect(parseBoardCards(r.cards).map(c => [c.id, c.title, c.lead])).toEqual([['mission:site', 'site', undefined]]);
  });
});

describe('#217 board: the one fact of a card that runs or was delivered', () => {
  const M1 = ['mission:M1'], held = { claimedAt: t('19:01'), tsUpdated: t('19:30') }, running = stateWith({ [BACK]: 'running', [LEAD]: 'running', [QA]: 'running' });
  const req = row('req', PERSON, LEAD, 'in-progress', '19:00', { tags: ['ledge-request', ...M1], summary: 'Exporter', ...held, tsUpdated: t('19:02') });
  const part = (id: string, seat: string, extra: Record<string, unknown> = {}) => row(id, LEAD, seat, 'in-progress', '19:10', { tags: M1, ...held, ...extra });
  const factOf = async (o: Parameters<typeof boardOf>[0], id = 'req') => { const c = card((await boardOf({ state: running, ...o }).board.read()).cards, id)!; return [c.column, c.fact]; };

  it('the last note of the mission\'s work, on one line, whichever of its tasks it is on', async () => {
    const steps = { w: [step('in-progress', '19:11', BACK, 'claimed'), step('in-progress', '19:20', BACK, 'Bouton posé,\n\nreste le format')], v: [step('in-progress', '19:15', QA, 'Premier passage')] };
    expect(await factOf({ rows: [req, part('w', BACK), part('v', QA, { tsUpdated: t('19:40') })], steps })).toEqual(['running', 'Bouton posé, reste le format']);
  });
  it('else the deciding task\'s title when it is not the card\'s; else nothing', async () => {
    const steps = { w: [step('in-progress', '19:11', BACK, 'claimed'), step('in-progress', '19:12', LEAD, 'Pense aux dates')] };
    expect(await factOf({ rows: [req, part('w', BACK)], steps })).toEqual(['running', 'titre w']);
    expect(await factOf({ rows: [req] })).toEqual(['running', undefined]);
    expect(await factOf({ rows: [req, part('w', BACK, { summary: 'Exporter' })], steps })).toEqual(['running', undefined]);
  });
  it('a delivered card has its own, in « Livré » and in the archive; one that waits, refused or canceled has none', async () => {
    const ended = { state: 'done', closureReason: 'no-follow-on', tsUpdated: t('19:30') };
    const rows = [{ ...req, ...ended }], steps = { req: [step('done', '19:30', LEAD, 'PR #21 ouverte, CI verte')] };
    expect(await factOf({ rows, steps })).toEqual(['delivered', 'PR #21 ouverte, CI verte']);
    const old = await boardOf({ rows, steps, now: () => NOW + 3 * DELIVERED_MS }).board.archive();
    expect(card(old.cards, 'req')).toMatchObject({ column: 'delivered', fact: 'PR #21 ouverte, CI verte' });
    expect(await factOf({ rows: [{ ...req, ...ended, state: 'canceled', closureReason: 'canceled' }], steps })).toEqual(['delivered', undefined]);
    expect(await factOf({ rows: [{ ...req, state: 'pending', claimedAt: null }], steps })).toEqual(['waiting', undefined]);
  });
  it('a note that does not move its row\'s update time is still the fact at the next read', async () => {
    const steps: Record<string, unknown[]> = { req: [step('in-progress', '19:10', LEAD, 'Je lis')] };
    const rows = [{ ...req, waiting: { lastMeaningfulChange: { id: 1, at: t('19:10') } } }];
    const { board } = boardOf({ rows, steps, state: running });
    expect(card((await board.read()).cards, 'req')!.fact).toBe('Je lis');
    steps.req!.push(step('in-progress', '19:20', LEAD, 'J\'écris'));
    rows[0]!.waiting = { lastMeaningfulChange: { id: 2, at: t('19:20') } };
    expect(card((await board.read()).cards, 'req')!.fact).toBe('J\'écris');
  });
  it('a note is cut to a line of the message', async () => {
    expect((await factOf({ rows: [req], steps: { req: [step('in-progress', '19:10', LEAD, 'x'.repeat(900))] } }))[1]).toHaveLength(300);
  });
});

describe('#217 board: what the person settled outside the queue\'s own questions', () => {
  const M1 = ['mission:M1'], HOST = 'human@host', closed = { state: 'done', closureReason: 'no-follow-on' };
  const held = (hhmm: string, extra: Record<string, unknown> = {}) => ({ claimedAt: t(hhmm), tsUpdated: t(hhmm), ...extra });
  const bodyOf = (action: string, tool = 'Bash') => `${BACK} is waiting for a permission.\n\n- **Tool:** ${tool}\n- **The exact action:**\n\n\`\`\`\n${action}\n\`\`\`\n\nShown as Claude gave it.`;
  /** A harness's prompt sent to the person, as runner-permissions.js (0.8.1) writes it; it has no tag of any mission. */
  const perm = (id: string, created: string, ended: string, answer: unknown, extra: Record<string, unknown> = {}) => row(id, BACK, PERSON, 'done', created, {
    ...closed, humanIntent: 'decision', tsUpdated: t(ended), summary: `Permission: ${BACK} asks to Bash: git push`, body: bodyOf('git push origin main'),
    tags: ['runner-permission', 'permission-allow:allow', 'permission-allow-kind:allow_once', 'permission-reject:deny', 'permission-native-hook:claude'],
    humanQuestions: [{ id: 'permission', question: `Allow ${BACK} to Bash: git push?`, options: [{ id: 'allow', label: 'Allow' }, { id: 'deny', label: 'Deny' }] }],
    ...(answer === undefined ? {} : { humanAnswers: { permission: answer } }), ...extra });
  const click = (at: string, option: string, by = PERSON) => step('pending', at, by, `human-answer-recorded: {"questionId":"permission","optionId":"${option}"}`);
  const REQ = row('req', PERSON, LEAD, 'in-progress', '17:00', { tags: ['ledge-request', ...M1], summary: 'Exporter', body: 'Exporter', ...held('17:01') });
  const WORK = row('w', LEAD, BACK, 'in-progress', '17:10', { tags: M1, ...held('17:11') });
  const wSteps = [step('pending', '17:10', LEAD, 'created'), step('in-progress', '17:11', BACK, 'claimed')];
  const settled = async (rows: Row[], steps: Record<string, unknown[]>, id = 'req', o: Partial<Parameters<typeof boardOf>[0]> = {}) => {
    const { board } = boardOf({ rows, steps: { w: wSteps, ...steps }, ...o });
    const d = await board.detail(id);
    expect(() => ServerMessageSchema.parse({ type: 'openrig.cardDetail', requestId: 'r', ...d })).not.toThrow();
    return d;
  };
  const saidOf = (d: Awaited<ReturnType<typeof settled>>) => d.thread.filter(e => e.kind === 'answer');

  it.each([['allow', 'allowed', 'Allow', PERSON], ['deny', 'refused', 'Deny', PERSON], ['allow', 'allowed', 'Allow', HOST]] as const)(
    'a permission answered « %s » is %s, with its command and its moment', async (option, permission, text, by) => {
      const d = await settled([REQ, WORK, perm('p', '17:20', '17:22', option)], { p: [step('pending', '17:20', BACK, 'created'), click('17:21', option, by), step('done', '17:22', by, 'direct human reply received')] });
      const answer = { at: t('17:21'), text, permission, action: 'git push origin main' };
      expect(saidOf(d)).toEqual([{ ...answer, by: PERSON, kind: 'answer' }]);
      expect(d.request!.answers).toEqual([{ ...answer, question: `Allow ${BACK} to Bash: git push?` }]);
      expect(d.error).toBeUndefined();
    });

  it('one the person\'s click settled in part (a runner\'s, kept open) is theirs too, with what its agent described', async () => {
    const body = `${BACK}'s agent asks permission for one tool call.\n\n- **Tool call:** Read the logs (read), as the agent described it.`;
    const open = perm('p', '17:20', '17:21', 'ok1', { state: 'pending', closureReason: null, body, tags: ['runner-permission', 'permission-allow:ok1', 'permission-allow-kind:allow_once', 'permission-reject:no1'],
      humanQuestions: [{ id: 'permission', question: 'Allow?', options: [{ id: 'ok1', label: 'Go' }, { id: 'no1', label: 'Stop' }] }] });
    expect(saidOf(await settled([REQ, WORK, open], { p: [click('17:21', 'ok1')] }))).toMatchObject([{ permission: 'allowed', text: 'Go', action: 'Read the logs (read)' }]);
  });

  it('a tool that is no shell command is named before its action, and a long action is cut', async () => {
    const edit = perm('p', '17:20', '17:22', 'allow', { body: bodyOf('/w/a.ts', 'Edit') }), long = perm('p2', '17:30', '17:32', 'allow', { body: bodyOf('x'.repeat(900)) });
    const d = await settled([REQ, WORK, edit, long], { p: [click('17:21', 'allow')], p2: [click('17:31', 'allow')] });
    expect(saidOf(d).map(e => e.action)).toEqual(['Edit : /w/a.ts', `${'x'.repeat(299)}…`]);
  });

  it('one allowed for good, or answered in words, is an answer like another: never « once »', async () => {
    const always = perm('p', '17:20', '17:22', 'allow', { tags: ['runner-permission', 'permission-allow:allow', 'permission-allow-kind:allow_always'] });
    const words = perm('p2', '17:30', '17:32', { kind: 'typed-reply', text: 'Oui, mais sans --force' });
    const d = await settled([REQ, WORK, always, words], { p: [click('17:21', 'allow')], p2: [step('done', '17:32', PERSON, 'direct human reply received; placed under the first question')] });
    expect(saidOf(d)).toEqual([{ at: t('17:21'), by: PERSON, kind: 'answer', text: 'Allow', action: 'git push origin main' }, { at: t('17:32'), by: PERSON, kind: 'answer', text: 'Oui, mais sans --force', action: 'git push origin main' }]);
  });

  it.each([
    ['an agent that decided for them', 'allow', [step('done', '17:22', MAX, 'runner-permission-decided by operator: allow')]],
    ['another registered person', 'allow', [click('17:21', 'allow', 'guest@external'), step('done', '17:22', 'guest@external', 'reply from guest@external, a registered person, on the runner permission request asked of ledge@external')]],
    ['the terminal, which names nobody', undefined, [step('canceled', '17:22', 'daemon@system', 'runner-permission-withdrawn reason=answered_in_terminal')]],
    ['an unknown author, the journal unread', 'allow', null]
  ])('answered by %s: nothing is said to be the person\'s', async (_who, answer, steps) => {
    const d = await settled([REQ, WORK, perm('p', '17:20', '17:22', answer)], { p: steps ?? [] }, 'req', steps ? {} : { fail: path => path.includes('/p/transitions') });
    expect(saidOf(d)).toEqual([]);
    expect(d.request!.answers).toEqual([]);
    expect(d.error).toBe(steps ? undefined : 'partial');
  });

  it('the person\'s click stays theirs when an agent decided after it', async () => {
    const steps = [click('17:21', 'deny'), step('done', '17:25', MAX, 'runner-permission-decided by operator: allow')];
    expect(saidOf(await settled([REQ, WORK, perm('p', '17:20', '17:25', 'allow')], { p: steps }))).toMatchObject([{ at: t('17:21'), permission: 'refused', text: 'Deny' }]);
  });

  it('it is on the mission its seat was working on when it asked, never on another of its missions', async () => {
    const two = row('w2', LEAD, BACK, 'in-progress', '17:30', { tags: ['mission:M2'], ...held('17:31', { tsUpdated: t('18:00') }) });
    const rows = [REQ, { ...WORK, ...closed, tsUpdated: t('17:29') }, two, row('req2', PERSON, LEAD, 'in-progress', '17:02', { tags: ['ledge-request', 'mission:M2'], ...held('17:03') }),
      perm('p1', '17:20', '17:22', 'allow'), perm('p2', '17:40', '17:42', 'deny')];
    const steps = { w: [...wSteps, step('done', '17:29', BACK, 'fini')], w2: [step('pending', '17:30', LEAD, 'created'), step('in-progress', '17:31', BACK, 'claimed'), step('in-progress', '18:00', BACK, 'suite')],
      p1: [click('17:21', 'allow')], p2: [click('17:41', 'deny')] };
    expect(saidOf(await settled(rows, steps)).map(e => [e.at, e.permission])).toEqual([[t('17:21'), 'allowed']]);
    expect(saidOf(await settled(rows, steps, 'req2')).map(e => [e.at, e.permission])).toEqual([[t('17:41'), 'refused']]);
  });

  describe('a seat with a task in each of two missions: the ask is on the one the board shows it on', () => {
    const TAGGED = step('in-progress', '17:35', PERSON, 'tags added: ["pr:12"]'), NOTE = step('in-progress', '17:35', BACK, 'les tests passent');
    const BACK_ON_IT = [step('blocked', '17:33', BACK, 'parked on external:ci'), step('in-progress', '17:35', BACK, 'la CI est verte')];
    const ended = { ...closed, tsUpdated: t('18:00') }, END = step('done', '18:00', BACK, 'fini');
    /** What each mission's card says of a permission asked at 17:40, `w` (M1) taken at 17:11 and `w2` (M2) at 17:31. */
    const onEach = async (w: Record<string, unknown>, more: unknown[], two: Record<string, unknown> = {}) => {
      const rows = [REQ, { ...WORK, ...w }, row('w2', LEAD, BACK, 'in-progress', '17:30', { tags: ['mission:M2'], ...held('17:31'), ...two }),
        row('req2', PERSON, LEAD, 'in-progress', '17:02', { tags: ['ledge-request', 'mission:M2'], ...held('17:03') }), perm('p', '17:40', '17:42', 'allow')];
      const steps = { w: [...wSteps, ...more], w2: [step('pending', '17:30', LEAD, 'created'), step('in-progress', '17:31', BACK, 'claimed')], p: [click('17:41', 'allow')] };
      const [one, other] = [await settled(rows, steps), await settled(rows, steps, 'req2')];
      return { M1: saidOf(one).length, M2: saidOf(other).length, partial: one.error === 'partial' || other.error === 'partial' };
    };

    it.each([
      ['a note alone', {}, [NOTE]],
      ['a tag added', {}, [TAGGED]],
      ['a tag added, the task ended since', ended, [TAGGED, END]],
      ['a wake of the queue, the task ended since', ended, [step('in-progress', '17:35', 'wake-ladder@system', 'wake-ladder attempt 1/3 outcome=delivered'), END]],
      ['a task given back before the ask', { state: 'pending', claimedAt: null, tsUpdated: t('17:35') }, [step('pending', '17:35', BACK, 'unclaimed: plus tard')]]
    ])('%s does not put the ask on it', async (_what, w, more) => {
      expect(await onEach(w, more)).toEqual({ M1: 0, M2: 1, partial: false });
    });

    it.each([
      ['open still', { tsUpdated: t('17:35') }, BACK_ON_IT],
      ['ended since', ended, [...BACK_ON_IT, END]]
    ])('a change of state does (the task %s)', async (_what, w, more) => {
      expect(await onEach(w, more)).toEqual({ M1: 1, M2: 0, partial: false });
    });

    it('a note that may have come with an update is not guessed: nothing is claimed, and nothing is said to be unread', async () => {
      expect(await onEach(ended, [NOTE, END])).toEqual({ M1: 0, M2: 0, partial: false });
    });

    it('that note does not matter when both tasks are of the same mission', async () => {
      expect(await onEach(ended, [NOTE, END], { tags: M1 })).toMatchObject({ M1: 1, partial: false });
    });
  });

  it('a task moved to another seat since keeps what its first seat was allowed, and the new one\'s are its own', async () => {
    const FRONT2 = 'dev-front-2@ledge-dev';
    const moved = { ...WORK, destinationSession: FRONT2, chainOfRecord: [`fallback-from:${BACK}`], tsUpdated: t('17:30') };
    const steps = { w: [...wSteps, step('in-progress', '17:30', 'system:queue-fallback', `fallback-routed: ${BACK} → ${FRONT2} (manual)`)], p: [click('17:21', 'allow')], late: [click('17:41', 'allow')] };
    const d = await settled([REQ, moved, perm('p', '17:20', '17:22', 'allow'), perm('late', '17:40', '17:42', 'allow')], steps);
    expect(saidOf(d).map(e => e.at)).toEqual([t('17:21')]);
    // The same from the other side: the seat's own card never takes what was asked for a task it no longer has.
    const other = row('own', PERSON, BACK, 'in-progress', '17:05', held('17:06'));
    const own = [step('pending', '17:05', PERSON, 'created'), step('in-progress', '17:06', BACK, 'claimed')];
    expect(saidOf(await settled([REQ, moved, other, perm('p', '17:20', '17:22', 'allow')], { ...steps, own }, 'own'))).toEqual([]);
  });

  it('when the seat\'s other work cannot be read, nothing is claimed and the detail is partial', async () => {
    const rows = [REQ, WORK, perm('p', '17:20', '17:22', 'allow')], steps = { p: [click('17:21', 'allow')] };
    const d = await settled(rows, steps, 'req', { fail: path => path.includes('/list?updatedSince=') });
    expect(saidOf(d)).toEqual([]);
    expect(d.error).toBe('partial');
  });

  it('a question another person answered is not the person\'s answer', async () => {
    const q = row('k', BACK, PERSON, 'done', '17:20', { ...closed, tags: M1, humanIntent: 'decision', tsUpdated: t('17:22'), humanQuestions: [{ id: 'q1', question: 'Fusionner ?', options: [{ id: 'yes', label: 'Oui' }] }], humanAnswers: { q1: 'yes' } });
    const by = (who: string) => ({ k: [step('pending', '17:21', who, 'human-answer-recorded: {"questionId":"q1","optionId":"yes"}')] });
    expect((await settled([REQ, WORK, q], by('guest@external'))).request!.answers).toEqual([]);
    expect((await settled([REQ, WORK, q], by(HOST))).request!.answers).toEqual([{ at: t('17:21'), question: 'Fusionner ?', text: 'Oui' }]);
  });

  describe('attaching a task', () => {
    const tagged = (at: string, by: string, mission: string) => step('in-progress', at, by, `tags added: ["mission:${mission}"]`);
    const task = (id: string, mission: string, summary = 'Écrire l\'aide') => row(id, BACK, BACK, 'in-progress', '17:15', { summary, tags: [`mission:${mission}`], ...held('17:15') });

    it('to a mission: its title, when the person did it', async () => {
      const d = await settled([REQ, WORK, task('aide', 'M1')], { aide: [step('in-progress', '17:15', BACK, 'created'), tagged('17:40', PERSON, 'M1')] });
      expect(d.attached).toEqual([{ at: t('17:40'), title: 'Écrire l\'aide', as: 'existing' }]);
    });
    it('one handed on before it was attached has the title its card had', async () => {
      const first = row('aide', BACK, BACK, 'handed-off', '17:15', { summary: 'Écrire l\'aide', handedOffTo: QA, tsUpdated: t('17:20') });
      const d = await settled([REQ, WORK, first, { ...task('suite', 'M1', 'Relire l\'aide'), sourceSession: BACK, destinationSession: QA, handedOffFrom: 'aide' }], { suite: [tagged('17:40', PERSON, 'M1')] });
      expect(d.attached).toEqual([{ at: t('17:40'), title: 'Écrire l\'aide', as: 'existing' }]);
    });
    it('to a mission made from it', async () => {
      const id = 'qitem-20261127171500-abcdef0123', mission = 'ledge-ecrire-l-aide-abcdef01';
      const d = await settled([task(id, mission)], { [id]: [tagged('17:40', PERSON, mission)] }, `mission:${mission}`);
      expect(d.attached).toEqual([{ at: t('17:40'), title: 'Écrire l\'aide', as: 'new' }]);
    });
    it('nothing for a tag a seat added, one of another kind, or a row made with its tag', async () => {
      const d = await settled([REQ, WORK, task('aide', 'M1'), task('b', 'M1')], { aide: [tagged('17:40', LEAD, 'M1')], b: [step('in-progress', '17:41', PERSON, 'tags added: ["pr:12"]')] });
      expect(d.attached).toBeUndefined();
    });
  });
});

describe('#217 board: the result of a request, sent to the person', () => {
  const tags = ['mission:M1'];
  const req = (extra: Partial<Row> = {}) => row('req', PERSON, BACK, 'done', '17:00', { tags, closureReason: 'no-follow-on', tsUpdated: t('18:00'), ...extra });
  /** News to the person, as a seat writes it: a row of its own, with no `handedOffFrom`. */
  const news = (id: string, at: string, extra: Partial<Row> = {}) => row(id, BACK, PERSON, 'pending', at, { humanIntent: 'update', summary: `Résultat ${id}`, body: `# Résultat\n\nTexte ${id}`, ...extra });
  const detail = (rows: Row[], id = 'req', o: Partial<Parameters<typeof boardOf>[0]> = {}) => boardOf({ rows, ...o }).board.detail(id);

  it('news with the mission\'s tag, or that answers one of its rows, is a report, newest first, and one line of the thread each', async () => {
    const d = await detail([req(), row('sub', BACK, QA, 'done', '17:10', { tags, closureReason: 'no-follow-on' }),
      news('n1', '17:50', { tags, replyTo: 'req' }), news('n2', '18:10', { replyTo: 'sub', sourceSession: QA, state: 'done' }), news('n3', '17:40', { tags })]);
    // Never opened: all unseen.
    expect(d.reports).toEqual([
      { id: 'n2', at: t('18:10'), by: QA, title: 'Résultat n2', text: '# Résultat\n\nTexte n2', unseen: true },
      { id: 'n1', at: t('17:50'), by: BACK, title: 'Résultat n1', text: '# Résultat\n\nTexte n1', unseen: true },
      { id: 'n3', at: t('17:40'), by: BACK, title: 'Résultat n3', text: '# Résultat\n\nTexte n3', unseen: true }]);
    expect(d.thread.filter(e => e.text.startsWith('Résultat'))).toEqual([
      { at: t('17:40'), by: BACK, text: 'Résultat n3', kind: 'note' }, { at: t('17:50'), by: BACK, text: 'Résultat n1', kind: 'note' }, { at: t('18:10'), by: QA, text: 'Résultat n2', kind: 'note' }]);
    // The person was given no work.
    expect(d.history.map(h => h.to)).toEqual([BACK, QA]);
    expect(d.tasks?.map(x => x.id).sort()).toEqual(['req', 'sub']);
    expect(d.error).toBeUndefined();
  });

  it('a request with no mission has the news that answers it', async () => {
    const d = await detail([req({ tags: [] }), news('n1', '17:50', { replyTo: 'req' }), news('n2', '17:55')]);
    expect(d.reports?.map(r => r.id)).toEqual(['n1']);
    const on = await detail([req({ tags: [], state: 'handed-off', handedOffTo: PERSON, closureReason: 'handed_off_to' }), news('n1', '17:50', { handedOffFrom: 'req' })]);
    expect(on.reports?.map(r => r.id)).toEqual(['n1']);
  });

  it('news handed on by the seat is said once', async () => {
    const d = await detail([req({ state: 'handed-off', handedOffTo: PERSON, closureReason: 'handed_off_to' }), news('n1', '17:50', { tags, handedOffFrom: 'req', replyTo: 'req' })]);
    expect(d.reports?.map(r => r.id)).toEqual(['n1']);
    expect(d.thread.filter(e => e.text === 'Résultat n1')).toHaveLength(1);
    // Neither work given to the person, nor a question: Desktop would say « te demande » of a row of the history that is theirs.
    expect(d.history.map(h => h.to)).not.toContain(PERSON);
    expect(d.thread.filter(e => e.text === 'Résultat n1')[0]!.kind).toBe('note');
  });

  it('never an ask, another mission\'s news, another person\'s, the person\'s own, nor a notice of OpenRig', async () => {
    const d = await detail([req(), news('ask', '17:41', { tags, humanIntent: 'decision', replyTo: 'req' }), news('other', '17:42', { tags: ['mission:M2'], replyTo: 'req' }),
      news('otto', '17:43', { tags, destinationSession: 'otto@external' }), news('mine', '17:44', { tags, sourceSession: PERSON }),
      news('notice', '17:45', { replyTo: 'req', sourceSession: 'daemon@kernel' })]);
    expect(d.reports).toEqual([]);
    expect(d.thread.some(e => /other|otto|mine|notice/.test(e.text))).toBe(false);
  });

  it('a text too long is cut and said cut, as one that OpenRig gave without its body', async () => {
    const long = 'x'.repeat(CARD_REPORT_MAX + 5);
    const d = await detail([req(), news('n1', '17:50', { tags, body: long }), news('n2', '17:40', { tags, body: undefined, fieldsElided: ['body'] }), news('n3', '17:30', { tags, body: 'x'.repeat(CARD_REPORT_MAX) })]);
    expect(d.reports?.map(r => [r.id, r.text.length, r.cut])).toEqual([['n1', CARD_REPORT_MAX, true], ['n2', 'Résultat n2'.length, true], ['n3', CARD_REPORT_MAX, undefined]]);
    expect(ServerMessageSchema.safeParse({ type: 'openrig.cardDetail', requestId: 'r', ...d }).success).toBe(true);
  });

  it('the reports together stay far under a frame: the newest whole, then one cut between two characters, then titles alone', async () => {
    // Each character of these bodies takes more bytes on the wire than it counts in the string.
    for (const c of ['\u0001', '🙂', '"', 'é']) {
      const body = c.repeat(CARD_REPORT_MAX / c.length);
      const d = await detail([req(), ...Array.from({ length: CARD_REPORTS_MAX }, (_, i) => news(`n${i}`, `17:${59 - i}`, { tags, body }))]);
      const reports = d.reports!;
      expect(Buffer.byteLength(JSON.stringify(reports))).toBeLessThan(DETAIL_BYTES + 20_000);
      expect(DETAIL_BYTES * 4).toBeLessThan(4 * 1024 * 1024);
      expect(reports).toHaveLength(CARD_REPORTS_MAX);
      const whole = reports.findIndex(r => r.cut);
      expect(whole).toBeGreaterThan(0);
      expect(reports.slice(0, whole).every(r => r.text === body)).toBe(true);
      expect(reports.slice(whole).every(r => r.cut && r.text.length > 0)).toBe(true);
      expect(reports.some(r => /\p{Surrogate}/u.test(r.text))).toBe(false);
      expect(reports.at(-1)!.text).toBe(`Résultat n${CARD_REPORTS_MAX - 1}`);
    }
  });

  it('a text cut at its own limit is cut between two characters', async () => {
    const d = await detail([req(), news('n1', '17:50', { tags, body: `x${'🙂'.repeat(CARD_REPORT_MAX)}` })]);
    expect(d.reports![0]!.text).toHaveLength(CARD_REPORT_MAX - 1);
    expect(d.reports![0]!.text).not.toMatch(/\p{Surrogate}/u);
  });

  it('more reports than a detail carries: the newest, and the detail says that it is partial', async () => {
    const many = (n: number) => detail([req(), ...Array.from({ length: n }, (_, i) => news(`n${i}`, `17:${59 - i}`, { tags }))]);
    expect((await many(CARD_REPORTS_MAX)).error).toBeUndefined();
    const d = await many(CARD_REPORTS_MAX + 1);
    expect(d.reports).toHaveLength(CARD_REPORTS_MAX);
    expect(d).toMatchObject({ error: 'partial' });
  });

  it('a list of the person\'s news that is full may leave some out: the detail is partial', async () => {
    const others = (n: number) => Array.from({ length: n }, (_, i) => news(`o${i}`, '17:45', { tags: ['mission:M2'] }));
    expect((await detail([req(), ...others(1999)])).error).toBeUndefined();
    const d = await detail([req(), ...others(2000)]);
    expect(d).toMatchObject({ error: 'partial', reports: [] });
  });

  it('a list of the person\'s news that fails makes the detail partial, never « no report »', async () => {
    const d = await detail([req()], 'req', { fail: p => p.includes('destinationSession=') });
    expect(d).toMatchObject({ error: 'partial' });
    expect(d.reports).toBeUndefined();
  });

  it('the board counts the news on the mission\'s card, and its stamp moves so that the open panel reads again', async () => {
    const rows = [req(), row('sub', BACK, QA, 'in-progress', '17:10', { tags, claimedAt: t('17:11') })];
    const before = card((await boardOf({ rows }).board.read()).cards, 'req')!;
    const after = card((await boardOf({ rows: [...rows, news('n1', '19:50', { tags })], journal: [env('a', 'update', 'n1')] }).board.read()).cards, 'req')!;
    expect(after.updates).toBe(1);
    expect(after.stamp).not.toBe(before.stamp);
    // Tagged with another mission, it is that one's, whatever row it answers.
    const foreign = card((await boardOf({ rows: [...rows, news('n1', '19:50', { tags: ['mission:M2'], replyTo: 'req' })], journal: [env('a', 'update', 'n1')] }).board.read()).cards, 'req')!;
    expect(foreign.updates).toBe(0);
  });

  it('news OpenRig never posted (no envelope) counts by its own time, once; with an envelope it counts once, not twice', async () => {
    // A request with no mission, still at the coordinator; the news answers it by `replyTo` alone.
    const open = row('req', PERSON, COORD, 'in-progress', '17:00', { claimedAt: t('17:01') });
    const posted = news('n1', '19:50', { replyTo: 'req', deliveryOutcome: 'never-posted' });
    const updates = async (rows: Row[], journal: GateEnvelope[] = [], seen?: string) =>
      card((await boardOf({ rows, journal, seen: id => (id === 'req' ? seen : undefined) }).board.read()).cards, 'req')!.updates;
    expect(await updates([open, posted])).toBe(1);
    expect(await updates([open, posted], [], t('19:55'))).toBe(0);
    expect(await updates([open, posted], [], t('19:45'))).toBe(1);
    expect(await updates([open, posted], [env('a', 'update', 'n1')])).toBe(1);
    expect(await updates([open, posted], [env('a', 'update', undefined, { outcome: 'digest', items: [{ qitemId: 'n1', summary: '', replyRef: null }] })])).toBe(1);
  });
});

describe('#217 board: what the person sent', () => {
  const M1 = { tags: ['mission:M1'] };
  const perm = (id = 'p', from = BACK) => ask(id, { from: { seat: from, rig: 'ledge-dev', role: 'dev' }, createdAt: t('19:40'), questions: [{ id: 'permission', question: 'git push ?', options: [], answer: null }] });
  const at = (hhmm: string) => Date.parse(t(hhmm));
  /** A request handed to the lead, who gave the back a part; the back is stopped on a permission. The test moves all of it. */
  const live = () => {
    const w = { now: at('19:45'), activity: { [BACK]: 'needs_input' } as Record<string, string>, asks: [perm()], steps: {} as Record<string, unknown[]>,
      rows: [
        row('req', PERSON, COORD, 'handed-off', '17:00', { ...M1, handedOffTo: LEAD, summary: 'Demande' }),
        row('lead', COORD, LEAD, 'blocked', '17:05', { ...M1, handedOffFrom: 'req', blockedOn: 'external:CI', claimedAt: t('17:06') }),
        row('back', LEAD, BACK, 'in-progress', '19:30', { ...M1, claimedAt: t('19:31'), tsUpdated: t('19:31') })
      ] };
    const f = fakeRig({ rows: w.rows, steps: w.steps });
    const make = () => createBoard({ state: async () => stateWith(w.activity), http: f.http, now: () => w.now, asks: async () => w.asks, journal: async () => [], seen: () => undefined });
    const change = (id: string, patch: Partial<Row>, s?: unknown) => {
      const i = w.rows.findIndex(r => r.qitemId === id); w.rows[i] = { ...w.rows[i]!, ...patch };
      if (s) w.steps[id] = [...(w.steps[id] ?? []), s];
    };
    return { w, make, board: make(), change, to: (hhmm: string) => { w.now = at(hhmm); } };
  };
  const req = async (board: ReturnType<typeof createBoard>) => { const c = card((await board.read()).cards, 'req')!; return [c.column, c.kind, c.sent?.what, c.sent?.seat]; };
  /** The permission read, then answered at 19:46 with the seat not yet back at work. */
  const answered = async () => {
    const x = live();
    expect(await req(x.board)).toEqual(['mine', 'permission', undefined, undefined]);
    x.to('19:46'); x.board.sent('p', 'allowed'); x.w.asks = []; x.w.activity = { [BACK]: 'idle' };
    x.to('19:47');
    return x;
  };

  it('answered: the card waits on the seat, and so does its task; seen at work after it: « En cours »', async () => {
    const x = await answered();
    const c = card((await x.board.read()).cards, 'req')!;
    expect(c).toMatchObject({ column: 'waiting', sent: { at: t('19:46'), seat: BACK, what: 'allowed' }, holder: { seat: BACK }, row: 'back' });
    expect(c.kind).not.toBe('stalled');
    expect((await x.board.detail('req')).tasks!.find(k => k.id === 'back')).toMatchObject({ state: 'waiting', at: t('19:46') });
    x.to('19:48'); x.w.activity = { [BACK]: 'running' };
    expect(await req(x.board)).toEqual(['running', 'working', undefined, undefined]);
    // It is over for good: the seat resting again brings nothing back.
    x.to('19:49'); x.w.activity = { [BACK]: 'idle' };
    expect(await req(x.board)).toEqual(['running', 'working', undefined, undefined]);
    expect((await x.board.detail('req')).tasks!.find(k => k.id === 'back')).toMatchObject({ state: 'running' });
  });

  it('nothing for 15 min: « Sans activité »', async () => {
    const x = await answered();
    x.to('20:00');
    expect((await req(x.board))[2]).toBe('allowed');
    x.to('20:01');
    expect(await req(x.board)).toEqual(['waiting', 'stalled', undefined, undefined]);
  });

  it('another ask still open keeps the card « À toi »; once it is gone too, what was sent shows', async () => {
    const x = live(); x.w.asks = [perm(), ask('k', { createdAt: t('19:41') })];
    x.w.rows.push(row('k', LEAD, PERSON, 'pending', '19:41', { ...M1, humanIntent: 'decision' }));
    await x.board.read();
    x.to('19:46'); x.board.sent('p', 'refused'); x.w.asks = [x.w.asks[1]!]; x.w.activity = {}; x.to('19:47');
    expect(await req(x.board)).toEqual(['mine', 'question', undefined, undefined]);
    x.w.asks = []; x.w.rows.pop(); x.to('19:48');
    expect(await req(x.board)).toEqual(['waiting', 'blocked', 'refused', BACK]);
  });

  it('a parallel task at work does not hide it; the mission waits on the seat answered', async () => {
    const x = await answered();
    x.change('lead', { state: 'in-progress', blockedOn: null }); x.w.activity = { [LEAD]: 'running', [BACK]: 'idle' };
    expect(await req(x.board)).toEqual(['waiting', 'blocked', 'allowed', BACK]);
  });

  it('the queue\'s own change to the row is not the seat\'s; the seat\'s own is', async () => {
    const x = await answered();
    x.change('back', { state: 'pending', tsUpdated: t('19:46'), claimedAt: t('19:31') }, step('pending', '19:47', BACK, 'auto-unparked: blocker p reached terminal state \'done\''));
    x.change('back', { tsUpdated: t('19:47') });
    expect((await req(x.board))[2]).toBe('allowed');
    x.to('19:49');
    x.change('back', { state: 'in-progress', tsUpdated: t('19:48') }, step('in-progress', '19:48', BACK, 'claimed'));
    expect(await req(x.board)).toEqual(['running', 'working', undefined, undefined]);
  });

  it('a seat at work before and after the answer: over at the first state taken after it, not at the same one read again', async () => {
    const x = live(); let taken = '19:45';
    const board = createBoard({ state: async () => ({ ...stateWith({ [BACK]: 'running' }), at: t(taken) }), http: fakeRig({ rows: x.w.rows }).http, now: () => x.w.now, asks: async () => x.w.asks, journal: async () => [], seen: () => undefined });
    x.w.asks = [ask('k', { from: { seat: BACK, rig: 'ledge-dev', role: 'dev' } })];
    x.w.rows.push(row('k', BACK, PERSON, 'pending', '19:40', { ...M1, humanIntent: 'decision' }));
    await board.read();
    x.to('19:46'); board.sent('k', 'answered'); x.w.asks = []; x.w.rows.pop();
    for (const later of ['19:47', '19:48']) { x.to(later); expect(await req(board)).toEqual(['waiting', 'blocked', 'answered', BACK]); }
    // One taken at the very time of the answer does not say what came after it.
    taken = '19:46'; expect((await req(board))[2]).toBe('answered');
    taken = '19:49'; x.to('19:49');
    expect(await req(board)).toEqual(['running', 'working', undefined, undefined]);
  });

  it('an activity OpenRig was asked for before the answer is no sign of a resumption', async () => {
    const x = live();
    const board = createBoard({ state: async () => ({ ...stateWith(x.w.activity), at: t(x.w.now < at('19:50') ? '19:45' : '19:50') }), http: fakeRig({ rows: x.w.rows }).http, now: () => x.w.now, asks: async () => x.w.asks, journal: async () => [], seen: () => undefined });
    await board.read();
    x.to('19:46'); board.sent('p', 'allowed'); x.w.asks = []; x.w.activity = { [BACK]: 'running' }; x.to('19:47');
    expect((await req(board))[2]).toBe('allowed');
    x.to('19:50');
    expect(await req(board)).toEqual(['running', 'working', undefined, undefined]);
  });

  it('a decision taken in the seat\'s session goes to the card it works on; a daemon that read nothing yet finds it too', async () => {
    const x = live(); x.w.asks = []; x.w.activity = {};
    for (const board of [x.board, x.make()]) {
      if (board === x.board) await board.read();
      x.to('19:46'); board.sentTo(BACK, 'allowed'); x.to('19:47');
      expect(await req(board)).toEqual(['waiting', 'blocked', 'allowed', BACK]);
    }
    const fresh = x.make();
    x.w.rows.push(row('p', BACK, PERSON, 'done', '19:40', { humanIntent: 'decision', tags: ['runner-permission'], closureReason: 'no-follow-on', tsUpdated: t('19:46') }));
    x.to('19:46'); fresh.sent('p', 'refused'); x.to('19:47');
    expect((await req(fresh))[2]).toBe('refused');
    fresh.sentTo('nobody@nowhere', 'allowed');
    expect((await req(fresh))[2]).toBe('refused');
    // In memory only: another daemon knows nothing of it.
    expect((await req(x.make()))[2]).toBeUndefined();
  });

  it('a wake and a lifted wait name their row; the row given to another seat, or ended, ends it', async () => {
    const x = live(); x.w.asks = []; x.w.activity = {}; x.to('19:55');
    expect((await req(x.board)).slice(0, 2)).toEqual(['waiting', 'stalled']);
    x.board.sent('back', 'woken'); x.to('19:56');
    expect(await req(x.board)).toEqual(['waiting', 'blocked', 'woken', BACK]);
    x.board.sent('lead', 'lifted'); x.change('lead', { state: 'in-progress', blockedOn: null, tsUpdated: t('19:56') }); x.to('19:57');
    expect((await req(x.board)).slice(2)).toEqual(['lifted', LEAD]);
    x.change('lead', { destinationSession: QA }); x.w.activity = { [QA]: 'running' };
    expect((await req(x.board)).slice(2)).toEqual(['woken', BACK]);
    x.change('back', { state: 'done', closureReason: 'canceled', tsUpdated: t('19:57') });
    expect(await req(x.board)).toEqual(['running', 'working', undefined, undefined]);
  });

  it('a question another seat asked: the seat whose row waited on it is the one that must move again', async () => {
    const x = live(); x.w.activity = {};
    x.w.rows[1] = { ...x.w.rows[1]!, blockedOn: 'k' };
    x.w.rows.splice(2, 1, row('k', COORD, PERSON, 'pending', '19:40', { ...M1, humanIntent: 'decision' }));
    x.w.asks = [ask('k', { from: { seat: COORD, rig: 'ledge', role: 'coord' } })];
    const fresh = x.make();
    expect(await req(x.board)).toEqual(['mine', 'question', undefined, undefined]);
    x.to('19:46'); for (const b of [x.board, fresh]) b.sent('k', 'answered');
    x.w.asks = []; x.change('k', { state: 'done', closureReason: 'no-follow-on', tsUpdated: t('19:46') });
    x.change('lead', { state: 'in-progress', blockedOn: null, tsUpdated: t('19:46') }, step('blocked', '19:40', LEAD, 'Attend', { closureTarget: 'k' }));
    // The asker at work says nothing of the seat that waited.
    x.w.activity = { [COORD]: 'running', [LEAD]: 'idle' }; x.to('19:47');
    for (const b of [x.board, fresh]) expect(await req(b)).toEqual(['waiting', 'blocked', 'answered', LEAD]);
    x.w.activity = { [COORD]: 'idle', [LEAD]: 'running' }; x.to('19:48');
    for (const b of [x.board, fresh]) expect(await req(b)).toEqual(['running', 'working', undefined, undefined]);
  });

  it('a delivered card says nothing of it', async () => {
    const x = await answered();
    for (const id of ['back', 'lead']) x.change(id, { state: 'done', closureReason: 'no-follow-on', blockedOn: null, tsUpdated: t('19:47') });
    expect(await req(x.board)).toEqual(['delivered', 'delivered', undefined, undefined]);
  });
});

describe('#196: an auto-mode refusal the seat stopped on is an « Autorisation »', () => {
  const push = { tool: 'Bash', text: 'git push origin fix/x', reason: 'Pushing needs the owner\'s go', at: t('19:40') };
  const work = (extra: Record<string, unknown> = {}) => [row('p1', PERSON, BACK, 'in-progress', '19:00', { claimedAt: t('19:01'), tsUpdated: t('19:10'), ...extra })];
  const onBack = (d: BoardDenied) => (seat: string) => (seat === BACK ? d : undefined);

  it('a refusal not worked around: the card is in « À toi », readable by an older Desktop, the refusal whole', async () => {
    const r = await boardOf({ rows: work(), denied: onBack(push) }).board.read();
    expect(card(r.cards, 'p1')).toMatchObject({ column: 'mine', kind: 'permission', since: t('19:40'), asks: [], holder: { seat: BACK },
      waitsOn: { kind: 'question', text: 'Bash : git push origin fix/x', at: t('19:40') }, denied: push });
  });

  it('a refusal worked around (the row moved on after it) raises nothing', async () => {
    const moved = await boardOf({ rows: work({ tsUpdated: t('19:55') }), denied: onBack(push) }).board.read();
    expect(card(moved.cards, 'p1')).toMatchObject({ column: 'running', kind: 'working' });
    expect(card(moved.cards, 'p1')?.denied).toBeUndefined();
    const parked = await boardOf({ rows: work({ state: 'blocked', blockedOn: 'external:ci' }), denied: onBack(push) }).board.read();
    expect(card(parked.cards, 'p1')).toMatchObject({ column: 'waiting', kind: 'held' });
    expect(card(parked.cards, 'p1')?.denied).toBeUndefined();
  });

  it('the seat\'s own ask and a refusal on one row: the ask leads, the refusal stays for the drawer', async () => {
    const ask1 = ask('perm1', { from: { seat: BACK, rig: 'ledge-dev', role: 'dev' }, createdAt: t('19:42'), updatedAt: t('19:42'),
      questions: [{ id: 'permission', question: 'Puis-je pousser fix/x ?', options: [], answer: null }] });
    const rows = [...work(), row('perm1', BACK, PERSON, 'pending', '19:42', { humanIntent: 'decision', tags: ['runner-permission'] })];
    const r = await boardOf({ rows, asks: [ask1], denied: onBack(push) }).board.read();
    expect(card(r.cards, 'p1')).toMatchObject({ column: 'mine', kind: 'permission', asks: ['perm1'], since: t('19:42'),
      waitsOn: { kind: 'question', text: 'Puis-je pousser fix/x ?', qitemId: 'perm1' }, denied: push });
  });
});

describe('#196 in a mission (#217)', () => {
  const push = { tool: 'Bash', text: 'git push origin fix/x', at: t('19:40') };
  const tags = ['mission:M'];
  const rows = [row('m1', PERSON, BACK, 'in-progress', '19:00', { claimedAt: t('19:01'), tsUpdated: t('19:10'), tags }),
    row('m2', LEAD, QA, 'in-progress', '19:02', { claimedAt: t('19:03'), tsUpdated: t('19:11'), tags })];
  const denied = (seat: string) => (seat === BACK ? push : undefined);
  const qaAsk = (hhmm: string) => ask('q9', { from: { seat: QA, rig: 'ledge-dev', role: 'qa' }, createdAt: t(hhmm), updatedAt: t(hhmm) });
  const asking = (hhmm: string) => [...rows, row('q9', QA, PERSON, 'pending', hhmm, { humanIntent: 'decision', tags })];

  it('the mission carries the refusal and its seat; its task says so too', async () => {
    const { board } = boardOf({ rows, denied });
    expect(card((await board.read()).cards, 'm1')).toMatchObject({ column: 'mine', kind: 'permission', holder: { seat: BACK }, row: 'm1', denied: push });
    expect((await board.detail('m1')).tasks?.find(x => x.id === 'm1')).toMatchObject({ state: 'mine', kind: 'permission', text: 'Bash : git push origin fix/x' });
  });

  it('the oldest wait first: an older question speaks before the refusal, a later one after it', async () => {
    const before = card((await boardOf({ rows: asking('19:30'), asks: [qaAsk('19:30')], denied }).board.read()).cards, 'm1');
    expect(before).toMatchObject({ kind: 'question', holder: { seat: QA }, asks: ['q9'] });
    expect(before?.denied).toBeUndefined();
    const after = card((await boardOf({ rows: asking('19:45'), asks: [qaAsk('19:45')], denied }).board.read()).cards, 'm1');
    expect(after).toMatchObject({ kind: 'permission', holder: { seat: BACK }, asks: ['q9'], denied: push });
  });

  it('what the person sent the seat after the refusal: the mission waits for it, not for the person again', async () => {
    const { board } = boardOf({ rows, denied });
    await board.read();
    board.sent('m1', 'answered', Date.parse(t('19:50')));
    const c = card((await board.read()).cards, 'm1');
    expect(c).toMatchObject({ column: 'waiting', sent: { seat: BACK, what: 'answered' } });
    expect(c?.denied).toBeUndefined();
  });
});

describe('#196 deniedOf: the refusal a seat\'s last turn stopped on, from its Ledge session', () => {
  const at = t('19:00');
  const sess = (extra: Partial<Session> = {}): Session => ({ id: 's1', name: 'back', tool: 'claude', cwd: '/w', project: 'w', title: 'back', tmuxSession: 'ledge-s1',
    state: 'idle', helpers: [], startedAt: at, lastActivityAt: at, source: 'launcher', rig: { seat: BACK, name: 'ledge-dev' }, ...extra });
  const prompt = (turn: number, hhmm: string): ThreadItem => ({ kind: 'prompt', id: `prompt-${turn}`, at: t(hhmm), turn, text: 'go' });
  const tool = (id: string, hhmm: string, status: 'success' | 'failed' = 'success', extra: Partial<ThreadItem> = {}): ThreadItem =>
    ({ kind: 'tool', id, at: t(hhmm), turn: 1, tool: 'Bash', label: id, status, files: [], ...extra }) as ThreadItem;
  const refused = (id: string, hhmm: string, text: string, extra: Partial<ThreadItem> = {}): ThreadItem =>
    ({ kind: 'permission', id: `denied-${id}`, at: t(hhmm), turn: 1, tool: 'Bash', text, decision: 'deny', auto: true, reason: 'not allowed', ...extra }) as ThreadItem;
  const said = (hhmm: string): ThreadItem => ({ kind: 'message', id: `m-${hhmm}`, at: t(hhmm), turn: 1, text: 'Blocked: I need your go.' });
  const read = (items: ThreadItem[], s: Session = sess()) => deniedOf([s], () => items, BACK);

  it('the last refusal of the turn, the earlier ones of that turn oldest first; what the agent said after changes nothing', () => {
    const items = [prompt(0, '18:00'), refused('old', '18:10', 'rm -rf old'), prompt(1, '19:00'), tool('a', '19:01'), refused('a1', '19:02', 'rm -rf dist'),
      tool('b', '19:03'), tool('c', '19:04', 'failed'), refused('c', '19:04', 'git push origin fix/x'), said('19:05')];
    expect(read(items)).toEqual({ tool: 'Bash', text: 'git push origin fix/x', reason: 'not allowed', at: t('19:04'),
      earlier: [{ tool: 'Bash', text: 'rm -rf dist', reason: 'not allowed', at: t('19:02') }] });
  });

  it('nothing when the seat worked around it, started a new turn, is still working, or the refusal was a subagent\'s', () => {
    const base = [prompt(1, '19:00'), refused('a', '19:02', 'git push')];
    expect(read([...base, tool('b', '19:03')])).toBeUndefined();
    expect(read([...base, prompt(2, '19:10')])).toBeUndefined();
    expect(read(base, sess({ state: 'working' }))).toBeUndefined();
    expect(read([prompt(1, '19:00'), refused('h', '19:02', 'git push', { helperId: 'h1' })])).toBeUndefined();
    expect(read(base, sess({ archivedAt: at }))).toBeUndefined();
    expect(deniedOf([sess()], () => base, LEAD)).toBeUndefined();
  });

  it('keeps at most EARLIER_MAX earlier refusals, the newest', () => {
    const many = Array.from({ length: EARLIER_MAX + 3 }, (_, i) => refused(`r${i}`, '19:02', `cmd ${i}`));
    const d = read([prompt(1, '19:00'), ...many]);
    expect(d?.text).toBe(`cmd ${EARLIER_MAX + 2}`);
    expect(d?.earlier).toHaveLength(EARLIER_MAX);
    expect(d?.earlier?.[0]?.text).toBe('cmd 2');
  });
});

describe('Suivi des demandes 1A/2A: news on the card, read or not, and « Vu »', () => {
  const news = (id: string, at: string, extra: Partial<Row> = {}) => row(id, BACK, PERSON, 'pending', at, { humanIntent: 'update', summary: `Nouvelle ${id}`, body: `Texte ${id}`, replyTo: 'req', ...extra });
  const open = row('req', PERSON, COORD, 'in-progress', '17:00', { claimedAt: t('17:01') });

  it('the card names its latest news not seen since the card was opened, and none once all are seen', async () => {
    const rows = [open, news('n1', '19:40'), news('n2', '19:50')];
    const at = async (seen?: string) => card((await boardOf({ rows, seen: id => (id === 'req' ? seen : undefined) }).board.read()).cards, 'req')!;
    expect((await at()).news).toEqual({ id: 'n2', by: BACK, title: 'Nouvelle n2', at: t('19:50') });
    expect((await at(t('19:45'))).news?.id).toBe('n2');
    expect((await at(t('19:55'))).news).toBeUndefined();
  });

  it('the panel marks unseen the news since the opening before this one; « Vu » steps are grouped by gesture; newsOf lists the card\'s news', async () => {
    const seenNote = 'mission-control:approve (seen in Ledge)';
    const rows = [open, news('n1', '19:00', { state: 'done', closureReason: 'no-follow-on' }), news('n2', '19:01', { state: 'done' }), news('n3', '19:50'), row('x', BACK, PERSON, 'pending', '19:30', { humanIntent: 'update' })];
    const steps = {
      n1: [step('pending', '19:00', BACK, 'created'), step('done', '19:20', 'human@host', seenNote, { closureReason: 'no-follow-on' })],
      n2: [step('pending', '19:01', BACK, 'created'), step('done', '19:20', 'human@host', seenNote)]
    };
    const { board } = boardOf({ rows, steps });
    await board.read();
    const d = await board.detail('req', { seenBefore: t('19:10') });
    expect(d.reports?.map(r => [r.id, r.unseen ?? false])).toEqual([['n3', true], ['n2', false], ['n1', false]]);
    expect(d.seen).toEqual([{ at: t('19:20'), ids: ['n1', 'n2'] }]);
    expect([...board.newsOf('req')!].sort()).toEqual(['n1', 'n2', 'n3']);
    expect(board.newsOf('other')).toBeUndefined();
    // Never opened: every piece of news is unseen.
    expect((await board.detail('req', { seenBefore: null })).reports?.every(r => r.unseen)).toBe(true);
  });
});
