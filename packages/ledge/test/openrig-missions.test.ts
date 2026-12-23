import { describe, it, expect } from 'vitest';
import { OpenRigMissionsChangedSchema, parseClientMessage, type OpenRigState } from '@ledge/protocol';
import { byHand, createMissions, holderNotes, isSystemNote, saidIn } from '../src/daemon/openrigMissions.js';
import { CANCELED, LIFTED, SEEN } from '../src/daemon/openrigWords.js';
import { BACK, fakeRig, FRONT, LEAD, MAX, node, NOW, QA, rig, row, RUNNING, step, t, type Row } from './openrig-fixtures.js';

const missionsOf = (rigOpts: Parameters<typeof fakeRig>[0], state: OpenRigState = RUNNING) => {
  const f = fakeRig(rigOpts);
  return { ...f, m: createMissions({ state: async () => state, http: f.http, now: () => NOW }) };
};

/** What OpenRig adds when the primary user settles a row that asked a person: it does not name who acted. */
const UNNAMED = '; by someone at the terminal OpenRig can\'t name (human@host), unattributed, on ledge@external\'s ask';

describe('#54: a holder\'s notes', () => {
  // The forms OpenRig 0.8.1 writes (daemon/dist/domain/queue-repository.js, park-wake-text.js, policies/parked-owner-consumer.js; the
  // `parked on` default is dist/commands/queue.js).
  const Q1 = 'qitem-20261222101500-0a1b2c3d4e5f6071', Q2 = 'qitem-20261222103000-1b2c3d4e5f607182', JOB = '01KD3M5N7P9QRSTVWXYZ012345';
  it.each([
    'created', 'created blocked', 'claimed', 'unclaimed: manual', `auto-unparked: blocker ${Q1} reached terminal state 'done'`,
    `blocker ${Q1} wake attempted; delivery=delivered`, `blocker custody moved from ${Q1} to ${Q2}`,
    `handoff from ${Q1}`, `handoff-and-complete from ${Q1}`, `handed off to ${QA}`, `handoff-and-complete to ${QA}`, `cross-host handoff to ${QA}@laptop`,
    `parked on ${Q1}`, `parked on ${BACK}`, 'parked on ledge@external', 'parked on external:la CI', 'parked on auth:push',
    `park wake failed: watchdog ${JOB}; delivery=failed; occurrence remains owed; retry at 2026-12-22T10:20:00.000Z`, `park wake fired: watchdog ${JOB}; delivery=delivered`,
    `parked-owner wake reserved: ${BACK}|3f2a; rows=1`, `parked-owner wake delivery refused: ${BACK}|3f2a; Refused`, `parked-owner episode closed: ${BACK}|3f2a`,
    `fallback-routed: ${BACK} → ${FRONT} (manual)`, 'tags added: ["mission:M1"]', 'summary updated', 'human-answer-recorded: {"questionId":"q1","optionId":"yes"}',
    // mission control's (daemon/dist/domain/mission-control/mission-control-write-contract.js), a gate settled and a verb with or without its reason.
    'Blocker external:la CI resolved: elle est verte', `Blocker external:la CI resolved: ${LIFTED}`, 'Blocker auth:push resolved: oui', 'Blocker fold:lot-2 resolved: fini',
    'mission-control:drop (plus utile)', `mission-control:drop (${CANCELED})`, `mission-control:approve (${SEEN})`, 'mission-control:approve', 'mission-control:hold (deux\nlignes)',
    `mission-control:drop (plus utile)${UNNAMED}`, `mission-control:approve${UNNAMED}`
  ])('« %s » is the queue\'s own', n => { expect(isSystemNote(n)).toBe(true); });
  it.each([
    '2a acceptée, attend la 2b', 'handoff from the reviewer is clear, I start', 'handed off to QA once the tests pass', `handed off to ${QA} for the last review`, 'parked on the reviewer\'s answer',
    'parked-owner reminders are fixed', 'blocker found in the parser', 'Blocker found: the parser', 'Blocker CI resolved: on continue', 'mission-control:drop est lent', 'mission-control: relire le contrat', 'released v0.5', 'wake me when the CI is green', 'queue is empty', 'fallback-routed the old links', 'created the migration', 'claimed by mistake, sorry', 'reclaimed 2 GB'
  ])('« %s » is an agent\'s own sentence', n => { expect(isSystemNote(n, BACK)).toBe(false); });
  it.each(['watchdog@system', 'queue@system', 'system:queue-fallback', 'daemon@kernel', 'system'])('whatever %s writes is the queue\'s own', by => {
    expect(isSystemNote('n\'importe quoi', by)).toBe(true);
    expect(isSystemNote('n\'importe quoi', MAX)).toBe(false);
  });
  it('a seat that takes, parks or hands on its row did it itself; a wait the queue lifted in its name, not', () => {
    for (const n of ['claimed', `parked on ${Q1}`, `handed off to ${QA}`, 'Je reprends']) expect(byHand(step('blocked', '16:00', BACK, n), BACK), n).toBe(true);
    for (const n of ['created', `auto-unparked: blocker ${Q1} reached terminal state 'done'`]) expect(byHand(step('pending', '16:00', BACK, n), BACK), n).toBe(false);
    expect(byHand(step('blocked', '16:00', LEAD, 'claimed'), BACK)).toBe(false);
  });
  it.each([
    [`Blocker external:la CI resolved: ${LIFTED} — elle est verte`, 'elle est verte'], [`Blocker external:la CI resolved: ${LIFTED}`, null], ['Blocker auth:push resolved: oui', 'oui'],
    ['mission-control:drop (plus utile (vraiment))', 'plus utile (vraiment)'], [`mission-control:drop (${CANCELED})`, null], ['mission-control:hold (deux\nlignes)', 'deux\nlignes'],
    [`mission-control:approve (${SEEN})`, null], ['mission-control:approve', null], [`mission-control:approve${UNNAMED}`, null],
    // A row parked on the person: their decision with no form around it, then whose ask it settled.
    [`${LIFTED} — vas-y${UNNAMED}`, 'vas-y'], [`${LIFTED}${UNNAMED}`, null], [`Prends le bleu${UNNAMED}`, 'Prends le bleu']
  ])('the person\'s gesture « %s » says %j', (note, text) => {
    expect(saidIn(step('done', '16:00', 'human@host', note))).toEqual(text === null ? null : { by: 'ledge@external', text });
  });
  it('words given at the terminal on someone else\'s ask are not the person\'s', () => {
    for (const by of ['someone at the terminal OpenRig can\'t name (human@host), unattributed', 'ledge@external, the primary user at the terminal']) {
      expect(saidIn(step('done', '16:00', 'human@host', `Prends le bleu; by ${by}, on ana@external's ask`)), by).toEqual({ by: 'human@host', text: 'Prends le bleu' });
    }
  });
  it('a seat keeps its own name, and its sentence as it wrote it', () => {
    expect(saidIn(step('done', '16:00', BACK, 'mission-control:drop (doublon)'))).toEqual({ by: BACK, text: 'doublon' });
    expect(saidIn(step('done', '16:00', BACK, 'PR 12 ouverte'))).toEqual({ by: BACK, text: 'PR 12 ouverte' });
    for (const n of ['claimed', 'created']) expect(saidIn(step('done', '16:00', BACK, n)), n).toBeNull();
    expect(saidIn(step('done', '16:00', 'queue@system', 'blocker resolved'))).toBeNull();
    expect(saidIn(step('done', '16:00', 'daemon@kernel', 'mission-control:drop (ménage)'))).toBeNull();
  });
  it('the holder\'s notes leave the queue\'s out', () => {
    const r = row('q', MAX, LEAD, 'blocked', '16:00');
    expect(holderNotes(r, [step('pending', '16:00', MAX, 'created'), step('blocked', '16:05', LEAD, 'Attend la PR 1'), step('pending', '16:10', BACK, `auto-unparked: blocker ${Q1} reached terminal state 'done'`), step('blocked', '16:11', MAX, 'note de Max'), step('blocked', '16:12', LEAD, `parked on ${Q1}`)]))
      .toEqual([{ at: t('16:05'), by: LEAD, text: 'Attend la PR 1' }]);
  });
});

describe('#54: what OpenRig says when there is nothing to read', () => {
  it('no OpenRig, OpenRig stopped or unreachable: nothing, and why', async () => {
    const f = fakeRig({ rows: [] });
    for (const [state, openrig] of [[{ ...RUNNING, installed: false }, 'absent'], [{ ...RUNNING, daemon: { state: 'stopped' } }, 'stopped'], [{ ...RUNNING, daemon: { state: 'stale' } }, 'stopped'], [{ ...RUNNING, daemon: { state: 'unknown' } }, 'unreachable']] as const) {
      expect(await createMissions({ state: async () => state as OpenRigState, http: f.http }).list())
        .toEqual({ openrig, operator: null, missions: [], exchanges: [], exchangesMore: false });
    }
    expect(f.calls).toEqual([]);
  });

  it('OpenRig with nothing in it: empty, whole', async () => {
    const r = await missionsOf({ rows: [] }).m.list();
    expect(r).toMatchObject({ openrig: 'ok', operator: MAX, missions: [], exchanges: [], exchangesMore: false });
    expect(r.partial).toBeUndefined();
    expect(() => OpenRigMissionsChangedSchema.parse({ type: 'openrig.missionsChanged', ...r })).not.toThrow();
  });

  it('no operator seat: no missions', async () => {
    const r = await missionsOf({ rows: [row('q1', LEAD, BACK, 'pending', '19:00')], steps: { q1: [step('pending', '19:00', LEAD, 'created')] } },
      { ...RUNNING, rigs: RUNNING.rigs.filter(x => x.name !== 'kernel') }).m.list();
    expect(r.operator).toBeNull();
    expect(r.missions).toEqual([]);
  });
});

describe('#54: missions', () => {
  // Max gives #40 to the lead at 16:00 (blocked on q-2b), #44 at 18:00. Only explicit links attach a row (the lead's decision):
  // q-a names m40 in its body, q-wait waits on q-a, q-2b is what m40 waits on (now at QA), the cited row is in a note of the lead's on m40,
  // q-done names m40 and ended. q-b was made by the lead during #40 with no link: not shown. A sweep row naming m40 is never a row of it.
  const m40 = row('m40', MAX, LEAD, 'blocked', '16:00', { blockedOn: 'q-2b', summary: 'Commencer #40', tsUpdated: t('19:00') });
  const m44 = row('m44', MAX, LEAD, 'in-progress', '18:00', { summary: '#44', tsUpdated: t('18:01') });
  const rows: Row[] = [
    m40, m44,
    row('q-a', LEAD, BACK, 'in-progress', '16:30', { summary: 'PR 4, back', body: 'Pour m40 : la partie back.', tsUpdated: t('16:31') }),
    row('q-wait', BACK, QA, 'blocked', '16:40', { summary: 'Revue PR 4', blockedOn: 'q-a', tsUpdated: t('16:41') }),
    row('q-b', LEAD, FRONT, 'pending', '17:30'),
    row('q-2b', LEAD, FRONT, 'handed-off', '18:40', { summary: 'PR 2b, téléphone', handedOffTo: QA, tsUpdated: t('18:45') }),
    row('q-2b-qa', FRONT, QA, 'in-progress', '18:45', { handedOffFrom: 'q-2b', summary: 'Revue 2b', tsUpdated: t('18:46') }),
    row('q-old', LEAD, BACK, 'done', '15:00', { tsUpdated: t('16:20') }),
    row('q-done', LEAD, QA, 'done', '16:40', { summary: 'Inventaire', body: 'Inventaire pour m40.', tsUpdated: t('17:00') }),
    row('q-ask', LEAD, 'ledge@external', 'pending', '16:50', { humanIntent: 'ask', body: 'm40' }),
    row('qitem-recovery-0a1b2c3d4e5f6a7b', LEAD, LEAD, 'pending', '17:10', { summary: 'Custody not checked: no successor of m40', body: 'm40', tags: ['stuck-sweep-finding', 'recovery-for:m40'], tsUpdated: t('17:10') })
  ];
  const steps = {
    m40: [step('pending', '16:00', MAX, 'created'), step('in-progress', '16:01', LEAD, 'claimed'), step('blocked', '16:35', LEAD, 'PR 4 chez dev-back.'),
      step('pending', '17:00', QA, 'auto-unparked: blocker q-done reached terminal state \'done\''), step('blocked', '19:00', LEAD, 'Attend la 2b ; la TUI est qitem-20261127185000-0000c0de.')],
    m44: [step('pending', '18:00', MAX, 'created'), step('in-progress', '18:01', LEAD, 'claimed')],
    'q-2b-qa': [step('pending', '18:45', FRONT, 'created'), step('in-progress', '18:46', QA, 'claimed')]
  };
  // The cited id, as OpenRig writes ids.
  const cited = row('qitem-20261127185000-0000c0de', LEAD, BACK, 'pending', '18:50', { summary: 'PR 3, TUI' });

  it('each open mission: state and since, title, who to whom, what it waits on, the holder\'s last note, the rows attached only when sure', async () => {
    const { m } = missionsOf({ rows: [...rows, cited], steps });
    const r = await m.list();
    expect(r.partial).toBeUndefined();
    expect(r.missions.map(x => x.qitemId)).toEqual(['m40', 'm44']);
    const x = r.missions[0]!;
    expect(x).toMatchObject({
      // Blocked on its holder's own row, still worked on at QA: waiting (#66), since the block.
      qitemId: 'm40', rootQitemId: 'm40', rig: 'ledge-dev', state: 'pending', since: t('19:00'), title: 'Commencer #40', from: MAX, to: LEAD,
      waitsOn: { kind: 'row', qitemId: 'q-2b', title: 'PR 2b, téléphone', holder: FRONT, state: 'handed-off' },
      lastNote: { at: t('19:00'), by: LEAD, text: 'Attend la 2b ; la TUI est qitem-20261127185000-0000c0de.' }
    });
    expect(x.children.map(c => [c.qitemId, c.holder, c.by, c.title])).toEqual([
      ['q-a', BACK, 'cites_mission', 'PR 4, back'],
      ['q-wait', QA, 'blocked_on', 'Revue PR 4'],
      ['q-2b-qa', QA, 'blocked_on', 'PR 2b, téléphone'],
      ['qitem-20261127185000-0000c0de', BACK, 'cited', 'PR 3, TUI']
    ]);
    expect(x.closed).toEqual({ count: 1, titles: ['Inventaire'] });
    // #44: no note, no link, nothing waited on.
    expect(r.missions[1]).toMatchObject({ qitemId: 'm44', state: 'in-progress', since: t('18:01'), waitsOn: null, lastNote: null, children: [], closed: { count: 0, titles: [] } });
  });

  it('a mission handed on: the open row at the end, its root the operator\'s row; a block outside OpenRig says what it waits on', async () => {
    const root = row('r1', MAX, LEAD, 'handed-off', '17:00', { handedOffTo: BACK, tsUpdated: t('17:10') });
    const now = row('r2', LEAD, BACK, 'blocked', '17:10', { handedOffFrom: 'r1', blockedOn: 'external:réponse de l\'utilisateur', tsUpdated: t('17:20') });
    const r = await missionsOf({ rows: [root, now], steps: { r2: [step('pending', '17:10', LEAD, 'created'), step('blocked', '17:20', BACK, 'claimed')] } }).m.list();
    expect(r.missions).toHaveLength(1);
    expect(r.missions[0]).toMatchObject({ qitemId: 'r2', rootQitemId: 'r1', from: LEAD, to: BACK, state: 'blocked', since: t('17:20'),
      waitsOn: { kind: 'external', text: 'réponse de l\'utilisateur' }, lastNote: null });
  });

  it('an id names a mission whole, never as the start of a longer id', async () => {
    const m = row('qitem-20261127192400-12c04d22', MAX, LEAD, 'in-progress', '19:00');
    const r = await missionsOf({ rows: [m,
      row('q-long', LEAD, BACK, 'pending', '19:10', { body: 'Voir qitem-20261127192400-12c04d22ab, une autre ligne.' }),
      row('q-whole', LEAD, BACK, 'pending', '19:11', { body: 'Pour qitem-20261127192400-12c04d22.' })] }).m.list();
    expect(r.missions[0]!.children.map(c => c.qitemId)).toEqual(['q-whole']);
  });

  it('neither a row to a person, nor one inside the kernel, nor a seat\'s own row is a mission', async () => {
    const r = await missionsOf({ rows: [
      row('p', MAX, 'ledge@external', 'pending', '17:00'), row('k', MAX, 'advisor-agent@kernel', 'pending', '17:00'), row('s', LEAD, BACK, 'pending', '17:00')
    ] }).m.list();
    expect(r.missions).toEqual([]);
  });

  it('#163: missions start from the receiver\'s rows, and Max\'s stay missions after the switch', async () => {
    const COORD = 'coord-agent@ledge';
    const state: OpenRigState = { ...RUNNING, receiver: COORD, rigs: [...RUNNING.rigs, rig('ledge', [node('coord.agent', COORD)])] };
    const rows = [row('c44', COORD, LEAD, 'in-progress', '18:00', { tsUpdated: t('18:01') }), row('k44', MAX, LEAD, 'in-progress', '17:00'), row('s', LEAD, BACK, 'pending', '17:30')];
    const r = await missionsOf({ rows }, state).m.list();
    expect(r.operator).toBe(COORD);
    expect(r.missions.map(x => [x.qitemId, x.from, x.to]).sort()).toEqual([['c44', COORD, LEAD], ['k44', MAX, LEAD]]);
    // The kernel stopped by the switch: Max is known by his usual session name.
    const down = await missionsOf({ rows }, { ...state, kernel: { state: 'stopped' }, rigs: state.rigs.filter(x => x.name !== 'kernel') }).m.list();
    expect(down.operator).toBe(COORD);
    expect(down.missions.map(x => x.qitemId).sort()).toEqual(['c44', 'k44']);
  });

  it('#163: rows to the ledge rig (the coordinator\'s own) are not missions', async () => {
    const COORD = 'coord-agent@ledge';
    const state: OpenRigState = { ...RUNNING, receiver: COORD };
    const r = await missionsOf({ rows: [row('l', COORD, 'helper-agent@ledge', 'pending', '17:00'), row('c', COORD, LEAD, 'pending', '17:00')] }, state).m.list();
    expect(r.missions.map(x => x.qitemId)).toEqual(['c']);
  });

  it('a read that fails is said: a journal, a row waited on', async () => {
    // m40 waits on a row OpenRig does not give back, and its journal does not read.
    const gone = rows.map(r => (r.qitemId === 'm40' ? { ...r, blockedOn: 'q-gone' } : r));
    const r = await missionsOf({ rows: gone, steps, fail: p => p === '/api/queue/m40/transitions' }).m.list();
    expect(r.partial).toBe(true);
    const x = r.missions.find(m => m.qitemId === 'm40')!;
    expect(x.partial).toBe(true);
    expect(x.waitsOn).toEqual({ kind: 'row', qitemId: 'q-gone', title: null, holder: null, state: null });
    expect(x.lastNote).toBeNull();
  });
});

describe('#66: a mission blocked on one of its own live rows is « en attente »', () => {
  // The issue's example: mission #40 (qitem-20261127163313-68876c780e412540) is `blocked` on the row its holder gave dev-back
  // (qitem-20261128125506-687a78046a7a2822, the site's media), which dev-back has `in-progress`. The owner chose « en attente »
  // (docs/mockups/ledge-missions-blocked-child.html, 1B), since the block, still saying what it waits on.
  const mission = row('m40', MAX, LEAD, 'blocked', '16:00', { blockedOn: 'q-media', summary: 'Commencer #40', tsUpdated: t('19:00') });
  const steps = { m40: [step('pending', '16:00', MAX, 'created'), step('in-progress', '16:01', LEAD, 'claimed'), step('blocked', '19:00', LEAD, 'Attend les médias.')] };
  const child = (state: string, extra: Record<string, unknown> = {}) => row('q-media', LEAD, BACK, state, '18:55', { summary: 'Médias du site', tsUpdated: t('18:56'), ...extra });

  it('blocked on a daughter row in progress or pending: « en attente » since the block, what it waits on, the daughter below', async () => {
    for (const state of ['in-progress', 'pending']) {
      const r = await missionsOf({ rows: [mission, child(state)], steps }).m.list();
      const x = r.missions[0]!;
      expect(x.children.map(c => [c.qitemId, c.holder, c.state])).toEqual([['q-media', BACK, state]]);
      expect(x).toMatchObject({ state: 'pending', since: t('19:00'), waitsOn: { kind: 'row', qitemId: 'q-media', title: 'Médias du site', holder: BACK } });
    }
  });

  it('a daughter handed on is followed to its open end', async () => {
    const rows = [mission, child('handed-off', { handedOffTo: QA }), row('q-media-qa', BACK, QA, 'in-progress', '18:58', { handedOffFrom: 'q-media', tsUpdated: t('18:59') })];
    expect((await missionsOf({ rows, steps }).m.list()).missions[0]!.state).toBe('pending');
    const ended = [mission, child('handed-off', { handedOffTo: QA }), row('q-media-qa', BACK, QA, 'failed', '18:58', { handedOffFrom: 'q-media', tsUpdated: t('18:59') })];
    expect((await missionsOf({ rows: ended, steps }).m.list()).missions[0]!.state).toBe('blocked');
  });

  it('a daughter handed on to a person, or as a request to one, at the end of its chain: the mission waits on a person, « bloquée » (review)', async () => {
    const toPerson = [mission, child('handed-off', { handedOffTo: 'ledge@external' }),
      row('q-media-ask', BACK, 'ledge@external', 'pending', '18:58', { handedOffFrom: 'q-media', tsUpdated: t('18:59') })];
    expect((await missionsOf({ rows: toPerson, steps }).m.list()).missions[0]!.state).toBe('blocked');
    const asked = [mission, child('handed-off', { handedOffTo: QA }),
      row('q-media-ask', BACK, QA, 'pending', '18:58', { handedOffFrom: 'q-media', humanIntent: 'ask', tsUpdated: t('18:59') })];
    expect((await missionsOf({ rows: asked, steps }).m.list()).missions[0]!.state).toBe('blocked');
  });

  it('a real wait stays « bloquée »: a daughter blocked or failed, a row that is not its daughter, outside OpenRig, auth:, a person', async () => {
    const cases: Row[][] = [
      [mission, child('blocked', { blockedOn: 'external:accès au CDN' })],
      [mission, child('failed')],
      [mission, row('q-media', FRONT, BACK, 'in-progress', '18:55', { tsUpdated: t('18:56') })],
      [{ ...mission, blockedOn: 'external:réponse du client' }],
      [{ ...mission, blockedOn: 'auth:npm' }],
      [{ ...mission, blockedOn: 'q-ask' }, row('q-ask', LEAD, 'ledge@external', 'pending', '18:55', { humanIntent: 'ask' })]
    ];
    for (const rows of cases) expect((await missionsOf({ rows, steps }).m.list()).missions[0]!.state).toBe('blocked');
  });

  // The daughter gave its own work on (it waits on a row its holder made): the mission follows it down, as the Missions board does.
  describe('a daughter that delegated in turn', () => {
    const blockedChild = (on: string) => child('blocked', { blockedOn: on, claimedAt: t('18:56') });
    const front = (state: string, extra: Record<string, unknown> = {}) =>
      row('q-front', BACK, FRONT, state, '18:57', { summary: 'Écran des médias', claimedAt: t('18:57'), tsUpdated: t('18:58'), ...extra });

    it('« en attente » while the row at the end is worked on, the « attend » line naming that row and its holder', async () => {
      for (const state of ['in-progress', 'pending']) {
        const r = await missionsOf({ rows: [mission, blockedChild('q-front'), front(state)], steps }).m.list();
        expect(r.missions[0], state).toMatchObject({ state: 'pending', since: t('19:00'), waitsOn: { kind: 'row', qitemId: 'q-front', title: 'Écran des médias', holder: FRONT, state } });
      }
    });

    it('down several levels, through a handoff on the way', async () => {
      const rows = [mission, blockedChild('q-front'), front('blocked', { blockedOn: 'q-front-qa' }),
        row('q-front-qa', FRONT, QA, 'handed-off', '18:59', { handedOffTo: LEAD }),
        row('q-front-lead', QA, LEAD, 'in-progress', '19:01', { handedOffFrom: 'q-front-qa', summary: 'Relire', tsUpdated: t('19:02') })];
      const x = (await missionsOf({ rows, steps }).m.list()).missions[0]!;
      expect(x).toMatchObject({ state: 'pending', waitsOn: { qitemId: 'q-front-lead', holder: LEAD } });
    });

    it('a loop of delegations ends the read: still « bloquée », waiting on its daughter', async () => {
      const r = await missionsOf({ rows: [mission, blockedChild('q-front'), front('blocked', { blockedOn: 'q-media' })], steps }).m.list();
      expect(r.missions[0]).toMatchObject({ state: 'blocked', waitsOn: { kind: 'row', qitemId: 'q-media', holder: BACK } });
    });

    it('the end done, the daughter released by OpenRig (pending, its claim kept): « en attente » on the daughter', async () => {
      const r = await missionsOf({ rows: [mission, child('pending', { claimedAt: t('18:56') }), front('done')], steps }).m.list();
      expect(r.missions[0]).toMatchObject({ state: 'pending', waitsOn: { kind: 'row', qitemId: 'q-media', holder: BACK } });
    });

    it('a wait that is no delegation, or an end to a person, stays « bloquée »', async () => {
      const cases: Row[][] = [
        // The daughter waits on a row someone else made.
        [mission, blockedChild('q-other'), row('q-other', QA, FRONT, 'in-progress', '18:57')],
        // The row at the end asks the person.
        [mission, blockedChild('q-ask'), row('q-ask', BACK, 'ledge@external', 'pending', '18:57', { humanIntent: 'ask' })],
        // The end waits on something outside OpenRig.
        [mission, blockedChild('q-front'), front('blocked', { blockedOn: 'external:accès au CDN' })]
      ];
      for (const rows of cases) expect((await missionsOf({ rows, steps }).m.list()).missions[0]!.state).toBe('blocked');
    });
  });

  it('a block on auth: says what it waits on, the word kept, never as a row it could not read', async () => {
    const { m, calls } = missionsOf({ rows: [{ ...mission, blockedOn: 'auth:npm' }], steps });
    const r = await m.list();
    expect(r.partial).toBeUndefined();
    expect(r.missions[0]).toMatchObject({ state: 'blocked', since: t('19:00'), waitsOn: { kind: 'external', text: 'auth:npm' } });
    expect(r.missions[0]!.partial).toBeUndefined();
    expect(calls.some(c => c.startsWith('/api/queue/auth'))).toBe(false);
  });
});

describe('#65: « Échanges » removed', () => {
  // A mission of the lead's; dev-back gives review-qa a row that names it, three hours ago: not the holder's row, not in the outbox.
  const m = row('qitem-20261127100000-00000a65', MAX, LEAD, 'in-progress', '10:00', { tsUpdated: t('10:01') });
  const other = row('q-other', BACK, QA, 'pending', '17:00', { summary: 'Revue', body: 'Pour qitem-20261127100000-00000a65.' });

  it('a row of another seat that names the mission stays attached, with no outbox read; the exchanges are sent empty', async () => {
    const { m: missions, calls } = missionsOf({ rows: [m, other] });
    const r = await missions.list();
    expect(r.missions[0]!.children.map(c => [c.qitemId, c.holder, c.by])).toEqual([['q-other', QA, 'cites_mission']]);
    expect(r).toMatchObject({ exchanges: [], exchangesMore: false });
    expect(r.partial).toBeUndefined();
    expect(calls.some(c => c.startsWith('/api/queue/outbox'))).toBe(false);
  });

  it('rows changed by others are read over the last day', async () => {
    const { m: missions, calls } = missionsOf({ rows: [m, other] });
    await missions.list();
    expect(calls).toContain(`/api/queue/list?updatedSince=${encodeURIComponent('2026-11-26T20:00:00.000Z')}&limit=2000`);
  });

  it('a row\'s journal is read again only when the row changed', async () => {
    const q1 = row('q1', LEAD, BACK, 'pending', '19:00');
    const { m: missions, calls } = missionsOf({ rows: [m, q1], steps: { q1: [step('pending', '19:00', LEAD, 'created')] } });
    await missions.list(); await missions.list();
    expect(calls.filter(c => c.startsWith('/api/queue/q1/transitions'))).toHaveLength(1);
    q1.tsUpdated = t('19:05');
    await missions.list();
    expect(calls.filter(c => c.startsWith('/api/queue/q1/transitions'))).toHaveLength(2);
  });
});

describe('#54: the protocol', () => {
  it('openrig.missions: an older Desktop\'s count of exchanges is taken and dropped', () => {
    expect(parseClientMessage({ type: 'openrig.missions', requestId: 'r1' })).toMatchObject({ type: 'openrig.missions' });
    expect(parseClientMessage({ type: 'openrig.missions', requestId: 'r1', exchanges: 100 })).not.toHaveProperty('exchanges');
  });

  it('openrig.missionsChanged: with or without exchanges, an older daemon\'s full ones too', () => {
    const read = { type: 'openrig.missionsChanged', openrig: 'ok', operator: MAX, missions: [] };
    expect(() => OpenRigMissionsChangedSchema.parse(read)).not.toThrow();
    expect(() => OpenRigMissionsChangedSchema.parse({ ...read, exchanges: [], exchangesMore: false })).not.toThrow();
    expect(() => OpenRigMissionsChangedSchema.parse({ ...read, exchangesMore: true,
      exchanges: [{ id: 'm:o1', at: t('19:00'), kind: 'message', from: LEAD, to: [BACK], rigs: ['ledge-dev'], text: 'ok', delivery: 'delivered' }] })).not.toThrow();
  });
});
