// #162: the Missions board in the daemon — the person's requests, unblock gestures and notes as `rig` runs them (always as the person
// `ledge@external`), the board pushed to the fronts that asked, the gate's setup, and the board's notices on the phone.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createECDH, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { DEFAULT_DEVICE_PREFS, parseServerMessage, type BoardCard, type ForgeStateMessage, type GateStatus, type MobileState, type OpenRigRequest, type OpenRigState, type PushSend, type ServerMessage, type Session } from '@ledge/protocol';
import { knownRequest } from '../src/daemon/openrigProofs.js';
import { createRequests, missionLine, requestBody } from '../src/daemon/openrigRequests.js';
import { startServer } from '../src/daemon/server.js';
import { Store } from '../src/daemon/store.js';
import type { BoardWatch } from '../src/daemon/boardNotices.js';
import type { BoardRead, BoardService } from '../src/daemon/openrigBoard.js';
import type { GateService } from '../src/daemon/openrigGate.js';
import type { HumanChannelService } from '../src/daemon/openrigHuman.js';
import type { MobileService } from '../src/mobile/service.js';
import type { Tmux } from '../src/tmux.js';
import { BASE, fakeRig, node, rig, row, RUNNING, LEAD, BACK, type Row } from './openrig-fixtures.js';
import { authHeaders, until } from './helpers.js';
import { paths } from '../src/paths.js';

const PERSON = 'ledge@external', COORD = 'coord-agent@ledge';
const T0 = '2026-11-13T10:00:00.000Z';
const WITH_COORD: OpenRigState = { ...RUNNING, receiver: COORD, rigs: [...RUNNING.rigs, rig('ledge', [node('coord.agent', COORD)])] };

/** `rig` as a recorder: each argv, and what it answers (a created row echoes its `--id`, with a delivery for `--verify`). */
function fakeRun(answer?: (args: string[]) => { code: number | null; stdout: string; stderr: string } | undefined) {
  const calls: string[][] = [];
  const run = async (args: string[]) => {
    calls.push(args);
    const a = answer?.(args);
    if (a) return a;
    if (args[0] === 'queue' && args[1] === 'create') {
      const id = args[args.indexOf('--id') + 1];
      return { code: 0, stdout: JSON.stringify({ qitemId: id, persisted: true, ...(args.includes('--verify') ? { delivery: { outcome: 'verified', wakeResult: 'verified' } } : {}) }), stderr: '' };
    }
    return { code: 0, stdout: '{}', stderr: '' };
  };
  return { run, calls };
}
const req = (over: Partial<OpenRigRequest> = {}): OpenRigRequest => ({
  type: 'openrig.request', requestId: 'r1', id: 'abcd1234', text: 'Ajouter l\'export CSV\nAvec le filtre de dates.', target: { kind: 'coordinator' },
  urgency: 'routine', askBeforeTeam: true, ...over
});

describe('#162 requests: the argv each one runs, always as the person', () => {
  const rows: Row[] = [
    row('m-old', LEAD, BACK, 'in-progress', '10:00', { tags: ['mission:site'] }),
    row('m-new', LEAD, 'dev-front@ledge-dev', 'pending', '11:00', { tags: ['mission:site', 'pr:3'] }),
    row('m-ask', LEAD, PERSON, 'pending', '12:00', { tags: ['mission:site'], humanIntent: 'decision' }),
    row('w1', COORD, BACK, 'in-progress', '10:00')
  ];
  const setup = (st: OpenRigState = WITH_COORD, answer?: Parameters<typeof fakeRun>[0]) => {
    const r = fakeRun(answer), f = fakeRig({ rows });
    const posts: unknown[] = [];
    const http: typeof f.http = async (m, url, body) => { if (m === 'POST') { posts.push({ url, body }); return { status: 200, json: { ok: true } }; } return f.http(m, url, body); };
    return { ...r, posts, svc: createRequests({ state: async () => st, run: r.run, http, lastRow: id => (id === 'root-1' ? 'w1' : undefined) }) };
  };

  it('to the coordinator (the default): queue create with the id, summary, body lines, tags, priority and --verify; the wake comes back', async () => {
    const { svc, calls } = setup();
    const out = await svc.request(req({ project: 'kl-ledge/hold', branch: 'main', doneWhen: 'les tests passent' }));
    expect(out).toEqual({ ok: true, qitemId: 'qitem-ledge-req-abcd1234', wake: 'verified' });
    const mission = 'ledge-ajouter-l-export-csv-abcd1234';
    expect(calls).toEqual([['queue', 'create', '--source', PERSON, '--destination', COORD, '--id', 'qitem-ledge-req-abcd1234', '--summary', 'Ajouter l\'export CSV',
      '--body', 'Ajouter l\'export CSV\nAvec le filtre de dates.\n\nProjet : kl-ledge/hold\nBranche : main\nRésultat attendu : les tests passent\n' + missionLine(mission),
      '--tags', 'ledge-request,project:kl-ledge/hold,ask-before-team', '--mission', mission, '--priority', 'routine', '--verify', '--json']]);
  });

  it('a long first line is cut to 120; no project, no « ask before »: only the ledge-request tag; urgent', async () => {
    const { svc, calls } = setup();
    await svc.request(req({ text: 'x'.repeat(200), askBeforeTeam: false, urgency: 'urgent' }));
    const a = calls[0]!;
    expect(a[a.indexOf('--summary') + 1]).toHaveLength(120);
    expect(a[a.indexOf('--tags') + 1]).toBe('ledge-request');
    expect(a[a.indexOf('--priority') + 1]).toBe('urgent');
    expect(requestBody({ text: ' hi ' }, 'm')).toBe(`hi\n\n${missionLine('m')}`);
  });

  it('to a mission the board has no card of: the seat holding its newest open row (never a person), with --mission', async () => {
    const { svc, calls } = setup();
    expect(await svc.request(req({ target: { kind: 'mission', id: 'site' } }))).toMatchObject({ ok: true });
    const a = calls[0]!;
    expect(a[a.indexOf('--destination') + 1]).toBe('dev-front@ledge-dev');
    expect(a.slice(a.indexOf('--mission'), a.indexOf('--mission') + 2)).toEqual(['--mission', 'site']);
    expect(await svc.request(req({ target: { kind: 'mission', id: 'none' } }))).toEqual({ ok: false, error: 'no_lead' });
  });

  it('to a seat: refused with seat_stopped when it is not running, nothing run', async () => {
    const stopped: OpenRigState = { ...WITH_COORD, rigs: [rig('ledge-dev', [node('dev.back', BACK, { stopped: true }), node('pilot.lead', LEAD)])] };
    const { svc, calls } = setup(stopped);
    expect(await svc.request(req({ target: { kind: 'seat', seat: BACK } }))).toEqual({ ok: false, error: 'seat_stopped' });
    expect(await svc.request(req({ target: { kind: 'seat', seat: 'ghost@nowhere' } }))).toEqual({ ok: false, error: 'seat_stopped' });
    expect(calls).toEqual([]);
    expect(await svc.request(req({ target: { kind: 'seat', seat: LEAD } }))).toMatchObject({ ok: true });
    expect(calls[0]![calls[0]!.indexOf('--destination') + 1]).toBe(LEAD);
  });

  it('OpenRig stopped or no coordinator: said, nothing run; a refused create is refused', async () => {
    expect(await setup({ ...WITH_COORD, daemon: { state: 'stopped' } }).svc.request(req())).toEqual({ ok: false, error: 'openrig_stopped' });
    expect(await setup({ ...RUNNING, rigs: [] }).svc.request(req())).toEqual({ ok: false, error: 'no_coordinator' });
    const refused = setup(WITH_COORD, () => ({ code: 1, stdout: '', stderr: 'error: qitem_id_reuse' }));
    expect(await refused.svc.request(req())).toEqual({ ok: false, error: 'refused' });
  });

  it('unblock: wake sends to the holder of the card\'s open row, reassign is `queue fallback`; resume and cancel are the person\'s mission-control acts (no seat needed)', async () => {
    const { svc, calls, posts } = setup();
    expect(await svc.unblock({ type: 'openrig.unblock', requestId: 'u', qitemId: 'root-1', gesture: 'wake' })).toEqual({ ok: true });
    expect(await svc.unblock({ type: 'openrig.unblock', requestId: 'u', qitemId: 'w1', gesture: 'reassign', to: LEAD, reason: 'Back est parti' })).toEqual({ ok: true });
    expect(await svc.unblock({ type: 'openrig.unblock', requestId: 'u', qitemId: 'w1', gesture: 'resume', reason: 'la CI est verte' })).toEqual({ ok: true });
    expect(await svc.unblock({ type: 'openrig.unblock', requestId: 'u', qitemId: 'w1', gesture: 'resume' })).toEqual({ ok: true });
    expect(await svc.unblock({ type: 'openrig.unblock', requestId: 'u', qitemId: 'w1', gesture: 'cancel', reason: 'plus utile' })).toEqual({ ok: true });
    expect(calls).toEqual([
      ['send', '--', BACK, 'Ledge : la ligne w1 attend ton travail.'],
      ['queue', 'fallback', '--destination', LEAD, '--reason', 'Back est parti', '--json', '--', 'w1']
    ]);
    const as = { actorSession: PERSON, authority: 'primary-user', auditNotes: { client: 'ledge' } };
    expect(posts).toEqual([
      { url: `${BASE}/api/mission-control/action`, body: { verb: 'resolve', qitemId: 'w1', decision: 'Ledge : attente levée — la CI est verte', ...as } },
      { url: `${BASE}/api/mission-control/action`, body: { verb: 'resolve', qitemId: 'w1', decision: 'Ledge : attente levée', ...as } },
      { url: `${BASE}/api/mission-control/action`, body: { verb: 'drop', qitemId: 'w1', reason: 'plus utile', ...as } }
    ]);
  });

  it('cancel on a card that follows a delegation drops every open row, the request first; a refusal is said once every row was tried', async () => {
    const f = fakeRig({ rows });
    const posts: { qitemId: string; reason: string }[] = [];
    let refuse = '';
    const http: typeof f.http = async (m, url, body) => {
      if (m !== 'POST') return f.http(m, url, body);
      const b = body as { qitemId: string; reason: string };
      posts.push({ qitemId: b.qitemId, reason: b.reason });
      return b.qitemId === refuse ? { status: 409, json: { error: 'refused' } } : { status: 200, json: { ok: true } };
    };
    const svc = createRequests({ state: async () => WITH_COORD, run: fakeRun().run, http, lastRow: () => 'ops', openRows: id => (id === 'req' ? ['req', 'lead', 'ops'] : []) });
    expect(await svc.unblock({ type: 'openrig.unblock', requestId: 'u', qitemId: 'req', gesture: 'cancel', reason: 'plus utile' })).toEqual({ ok: true });
    // The request first: when a row below closes, nothing is still blocked on it for OpenRig to release and wake.
    expect(posts).toEqual(['req', 'lead', 'ops'].map(qitemId => ({ qitemId, reason: 'plus utile' })));
    posts.length = 0; refuse = 'lead';
    expect(await svc.unblock({ type: 'openrig.unblock', requestId: 'u', qitemId: 'req', gesture: 'cancel' })).toEqual({ ok: false, error: 'refused' });
    // A refusal in the middle does not leave the work running: the row below is still dropped.
    expect(posts.map(p => p.qitemId)).toEqual(['req', 'lead', 'ops']);
    // The other gestures still act on the row with the work only.
    posts.length = 0; refuse = '';
    expect(await svc.unblock({ type: 'openrig.unblock', requestId: 'u', qitemId: 'req', gesture: 'resume' })).toEqual({ ok: true });
    expect(posts.map(p => p.qitemId)).toEqual(['ops']);
  });

  it('a refusal of mission control (a row not parked, say) is refused; OpenRig gone is unreachable', async () => {
    const r = fakeRun(), f = fakeRig({ rows });
    const http: typeof f.http = async (m, url, body) => (m === 'POST' ? { status: 409, json: { error: 'qitem_not_leg1_parked' } } : f.http(m, url, body));
    const svc = createRequests({ state: async () => WITH_COORD, run: r.run, http });
    expect(await svc.unblock({ type: 'openrig.unblock', requestId: 'u', qitemId: 'w1', gesture: 'resume' })).toEqual({ ok: false, error: 'refused' });
    const gone = createRequests({ state: async () => WITH_COORD, run: r.run, http: async () => ({ status: 0, json: undefined }) });
    expect(await gone.unblock({ type: 'openrig.unblock', requestId: 'u', qitemId: 'w1', gesture: 'cancel' })).toEqual({ ok: false, error: 'unreachable' });
  });

  it('unblock with the seat the person saw: that very row, even when its id is also a card\'s, and only while it is that seat\'s and open', async () => {
    const r = fakeRun(), f = fakeRig({ rows: [row('card-1', COORD, BACK, 'in-progress', '10:00'), row('last-1', BACK, LEAD, 'in-progress', '11:00'), row('over-1', COORD, BACK, 'done', '09:00')] });
    const posts: { body: { qitemId?: string } }[] = [];
    const http: typeof f.http = async (m, url, body) => { if (m === 'POST') { posts.push({ body: body as { qitemId?: string } }); return { status: 200, json: { ok: true } }; } return f.http(m, url, body); };
    const svc = createRequests({ state: async () => WITH_COORD, run: r.run, http, lastRow: id => (id === 'card-1' ? 'last-1' : undefined), openRows: id => (id === 'card-1' ? ['card-1', 'last-1'] : []) });
    const ask = (qitemId: string, over: object = {}) => svc.unblock({ type: 'openrig.unblock', requestId: 'u', qitemId, gesture: 'wake', seat: BACK, ...over });
    expect(await ask('card-1')).toEqual({ ok: true });
    expect(r.calls).toEqual([['send', '--', BACK, 'Ledge : la ligne card-1 attend ton travail.']]);
    expect(await ask('last-1')).toEqual({ ok: false, error: 'row_moved' });
    expect(await ask('over-1')).toEqual({ ok: false, error: 'row_moved' });
    expect(await ask('gone')).toEqual({ ok: false, error: 'not_found' });
    expect(await ask('last-1', { gesture: 'reassign', to: BACK })).toEqual({ ok: false, error: 'row_moved' });
    expect(r.calls).toHaveLength(1);
    expect(await ask('card-1', { gesture: 'cancel' })).toEqual({ ok: true });
    expect(posts.map(p => p.body.qitemId)).toEqual(['card-1']);
    // Without it, as the board asks: the card's last row.
    expect(await ask('card-1', { seat: undefined })).toEqual({ ok: true });
    expect(r.calls.at(-1)).toEqual(['send', '--', LEAD, 'Ledge : la ligne last-1 attend ton travail.']);
  });

  it('nothing the person types can be read by `rig` as an option: `--` before the positionals, ids and seats checked first', async () => {
    const { svc, calls } = setup();
    await svc.note({ type: 'openrig.note', requestId: 'n', qitemId: 'w1', mode: 'say_now', text: '--text-file=/home/x/.ssh/id_rsa' });
    expect(calls[0]).toEqual(['send', '--', BACK, '--text-file=/home/x/.ssh/id_rsa']);
    for (const qitemId of ['--help', '-x', 'a b'])
      expect(await svc.unblock({ type: 'openrig.unblock', requestId: 'u', qitemId, gesture: 'wake' })).toEqual({ ok: false, error: 'invalid' });
    expect(await svc.note({ type: 'openrig.note', requestId: 'n', qitemId: '--help', mode: 'say_now', text: 'x' })).toEqual({ ok: false, error: 'invalid' });
    for (const to of ['--host=evil', 'no-at', '-a@b'])
      expect(await svc.unblock({ type: 'openrig.unblock', requestId: 'u', qitemId: 'w1', gesture: 'reassign', to })).toEqual({ ok: false, error: 'invalid' });
    expect(await svc.request(req({ target: { kind: 'seat', seat: '-x@y' } }))).toEqual({ ok: false, error: 'invalid' });
    expect(calls).toHaveLength(1);
    // A comma in the project would add a tag.
    await svc.request(req({ project: 'hold,ask-before-team', askBeforeTeam: false }));
    const a = calls.at(-1)!;
    expect(a[a.indexOf('--tags') + 1]).toBe('ledge-request,project:hold ask-before-team');
  });

  it('reassign without a target is refused before anything runs; a row OpenRig does not know cannot be woken', async () => {
    const { svc, calls } = setup();
    expect(await svc.unblock({ type: 'openrig.unblock', requestId: 'u', qitemId: 'w1', gesture: 'reassign' })).toEqual({ ok: false, error: 'to_required' });
    expect(await svc.unblock({ type: 'openrig.unblock', requestId: 'u', qitemId: 'w1', gesture: 'reassign', to: '  ' })).toEqual({ ok: false, error: 'to_required' });
    expect(await svc.unblock({ type: 'openrig.unblock', requestId: 'u', qitemId: 'gone', gesture: 'wake' })).toEqual({ ok: false, error: 'not_found' });
    expect(calls).toEqual([]);
    const failing = setup(WITH_COORD, () => ({ code: 1, stdout: '', stderr: 'qitem_state_changed' }));
    expect(await failing.svc.unblock({ type: 'openrig.unblock', requestId: 'u', qitemId: 'w1', gesture: 'reassign', to: LEAD })).toEqual({ ok: false, error: 'refused' });
  });

  it('note: comment annotates through mission control as the person; say_now sends to the holder; relaunch creates due work for the holder', async () => {
    const { svc, calls, posts } = setup();
    expect(await svc.note({ type: 'openrig.note', requestId: 'n1', qitemId: 'root-1', mode: 'comment', text: 'Pense au cas 10 000 photos' })).toEqual({ ok: true, qitemId: 'w1' });
    expect(posts).toEqual([{ url: `${BASE}/api/mission-control/action`, body: { verb: 'annotate', qitemId: 'w1', annotation: 'Pense au cas 10 000 photos', actorSession: PERSON, authority: 'primary-user', auditNotes: { client: 'ledge' } } }]);
    expect(await svc.note({ type: 'openrig.note', requestId: 'n2', qitemId: 'w1', mode: 'say_now', text: 'Arrête, c\'est la mauvaise branche' })).toEqual({ ok: true, qitemId: 'w1' });
    const relaunched = await svc.note({ type: 'openrig.note', requestId: 'n3', qitemId: 'w1', mode: 'relaunch', text: 'Reprends le correctif', relaunchId: 'relaunch-3' });
    expect(relaunched).toEqual({ ok: true, qitemId: 'qitem-ledge-req-relaunch-relaunch-3' });
    expect(calls).toEqual([
      ['send', '--', BACK, 'Arrête, c\'est la mauvaise branche'],
      ['queue', 'create', '--source', PERSON, '--destination', BACK, '--id', 'qitem-ledge-req-relaunch-relaunch-3', '--summary', 'Relance : Reprends le correctif',
        '--body', 'Reprends le correctif\n\nRelance de w1, par la personne via Ledge.', '--tags', 'ledge-request,relaunch-of:w1', '--json']
    ]);
    expect(calls.flat()).not.toContain(COORD);
  });
});

// ── the server ──

function fakeTmux(): Tmux {
  return {
    async newSession() {}, async sendText() {}, async sendKeys() {}, async capture() { return ''; }, async hasSession() { return false; }, async listSessions() { return []; },
    async setOption() {}, async killSession() {}, attachArgs: n => ['attach', n]
  };
}
function fakeMobile(o: { push?: boolean } = {}) {
  const ecdh = createECDH('prime256v1'); ecdh.generateKeys();
  const sub = { endpoint: 'https://push.test/x', p256dh: ecdh.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url'), key: 'K1' };
  const pushes: PushSend[] = [];
  const state = { enabled: true, relayUrl: 'https://relay.test', account: null, signin: null, signinError: null, link: { state: 'online' }, devices: [{ id: 'dev1', label: 'Pixel', approvedAt: T0, online: false }], pairings: [] } as unknown as MobileState;
  const mobile = {
    state: () => state, onChange: () => () => {}, onMessage: () => () => {}, onRecovery: () => () => {}, handle: async () => {}, send: async () => true,
    revoke: async () => {}, rename() {}, deviceInfo: () => ({ label: 'Pixel', kind: 'phone' }), credential: () => null, setCredential() {},
    pushOf: (id: string) => (id === 'dev1' && o.push !== false ? sub : null), setPush() {}, prefsOf: () => DEFAULT_DEVICE_PREFS, setPrefs() {},
    relayPushKey: () => 'K1', sendPush: async (m: PushSend) => { pushes.push(m); return { result: 'sent' as const }; }, pcKey: () => 'pc', stop: async () => {}
  } as unknown as MobileService;
  return { mobile, pushes };
}
const card = (id: string, over: Partial<BoardCard> = {}): BoardCard =>
  ({ id, column: 'running', kind: 'working', since: T0, title: `Carte ${id}`, asks: [], updates: 0, holder: { seat: BACK }, ...over });
const READY: GateStatus = { state: 'ready', isDefault: true, appAnswers: true };

/** A board the test moves by hand; `seen` is what the server tells it. */
function fakeBoard() {
  let cards: BoardCard[] = [];
  const reads: number[] = [];
  let seenFn: ((id: string) => string | undefined) | undefined;
  const archives: unknown[] = [], sent: unknown[] = [];
  const board: BoardService = {
    sent: (row, what) => { sent.push([row, what]); }, sentTo: (seat, what) => { sent.push([seat, what]); }, standing: () => [],
    async read(): Promise<BoardRead> { reads.push(1); return { openrig: 'ok', missions: [], cards: cards.map(c => ({ ...c, ...(seenFn?.(c.id) ? { updates: 0 } : {}) })) }; },
    newsOf: id => (id === 'req' ? new Set(['n1']) : undefined),
    async detail(id) { if (id === 'boom') throw new Error('OpenRig went away'); return { id, thread: [], proofs: [], history: [] }; },
    stalledNow: () => cards.filter(c => c.kind === 'stalled'),
    lastRow: () => undefined, cardOf: () => undefined, cardShowing: () => undefined, newsCardOf: () => undefined, missed: () => false, openRows: () => [], missionOf: () => undefined, missionOfRow: async () => null, teamOf: () => undefined, ownRow: () => undefined, merged: () => new Map(), ended: () => new Map(), asked: () => new Set(),
    async archive(o) { if (o?.before === 'boom') throw new Error('OpenRig went away'); archives.push(o); return { cards: [card('old', { column: 'delivered', kind: 'delivered' })], missions: [], total: 51, next: `${T0}|old` }; }
  };
  return { board, archives, sent, set: (c: BoardCard[]) => { cards = c; }, reads, bindSeen: (f: (id: string) => string | undefined) => { seenFn = f; } };
}
function fakeGate(initial: GateStatus = READY) {
  const calls: string[] = [];
  let status = initial;
  const gate: GateService = {
    async status() { calls.push('status'); return status; }, async setup(step) { calls.push(`setup:${step}`); return { ok: true }; },
    async setPersonClass(person, target) { calls.push(`class:${person}:${target}`); if (target !== 'B') return { ok: false, error: 'invalid' };
      if (status.person) status = { ...status, person: { ...status.person, deliveryClass: 'B' } };
      return { ok: true }; },
    async pull() { return []; }, async journal() { return []; }, async appToken() { return null; }
  };
  return { gate, calls, setStatus: (s: GateStatus) => { status = s; } };
}
const human = { async list() { return { channel: { state: 'ready' }, asks: [] }; }, async answer(q: string) { return { qitemId: q, ok: true }; }, start() {}, stop() {} } as unknown as HumanChannelService;
const openrigFake = { async state() { return WITH_COORD; }, peek: () => undefined, async act() { return { ok: true, commands: [] }; } } as never;

function open(port: number): Promise<{ ws: WebSocket; got: ServerMessage[]; send: (m: unknown) => void }> {
  return new Promise((res, rej) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`, { headers: authHeaders() });
    const got: ServerMessage[] = [];
    ws.on('message', d => got.push(parseServerMessage(JSON.parse(String(d)))));
    ws.once('open', () => res({ ws, got, send: m => ws.send(JSON.stringify(m)) })); ws.once('error', rej);
  });
}

let close: Array<() => Promise<void>> = [];
beforeEach(() => { process.env.LEDGE_HOME = mkdtempSync(join(tmpdir(), 'ledge-board-')); });
afterEach(async () => { for (const c of close.splice(0).reverse()) await c(); });

async function serve(o: { pollMs?: number; gateSettleMs?: number; mobile?: MobileService; requests?: ReturnType<typeof createRequests>; status?: GateStatus; boardWatch?: BoardWatch; store?: Store; tmux?: Tmux; human?: HumanChannelService; untilMs?: number } = {}) {
  const b = fakeBoard(), g = fakeGate(o.status);
  const srv = await startServer({ store: o.store ?? new Store(), tmux: o.tmux ?? fakeTmux(), port: 0, human: o.human ?? human, openrig: openrigFake, goals: { async list() { return { goals: [] }; } } as never,
    board: b.board, gate: g.gate, boardPollMs: o.pollMs ?? 60_000, ...(o.untilMs ? { untilMs: o.untilMs } : {}), ...(o.gateSettleMs ? { gateSettleMs: o.gateSettleMs } : {}), daemon: { version: '0.0.0', install: 'npm', systemd: false } as never,
    ...(o.requests ? { requests: o.requests } : {}), ...(o.mobile ? { mobile: o.mobile } : {}), ...(o.boardWatch ? { boardWatch: o.boardWatch } : {}) });
  close.push(() => srv.close());
  const c = await open(srv.port); close.push(async () => { c.ws.close(); });
  await until(() => c.got.some(m => m.type === 'snapshot'));
  return { srv, c, ...b, gate: g };
}
const of = <T extends ServerMessage['type']>(got: ServerMessage[], type: T) => got.filter((m): m is Extract<ServerMessage, { type: T }> => m.type === type);

describe('#194 a request without project or branch reaches the right seat, in each « Confier à »', () => {
  const rows: Row[] = [row('m-new', LEAD, 'dev-front@ledge-dev', 'pending', '11:00', { tags: ['mission:site'] })];
  const setup = () => {
    const r = fakeRun(), f = fakeRig({ rows });
    return { ...r, svc: createRequests({ state: async () => WITH_COORD, run: r.run, http: f.http }) };
  };
  const arg = (a: string[], flag: string) => (a.includes(flag) ? a[a.indexOf(flag) + 1] : undefined);
  const text = 'Dans kl-ledge/hold, ajouter l\'export CSV';

  it('to Ledge with no mission: the coordinator, the words, « Résultat attendu », a mission of its own; no project tag', async () => {
    const { svc, calls } = setup();
    expect(await svc.request(req({ text, doneWhen: 'le bouton exporte un CSV', mission: null }))).toMatchObject({ ok: true });
    const a = calls[0]!;
    expect(arg(a, '--destination')).toBe(COORD);
    const mission = 'ledge-dans-kl-ledge-hold-ajouter-l-export-csv-abcd1234';
    expect(arg(a, '--body')).toBe(`${text}\n\nRésultat attendu : le bouton exporte un CSV\n${missionLine(mission)}`);
    expect(arg(a, '--tags')).toBe('ledge-request,ask-before-team');
    expect(arg(a, '--mission')).toBe(mission);
  });

  it('to Ledge with a chosen mission: filed under it, with its line', async () => {
    const { svc, calls } = setup();
    await svc.request(req({ text, mission: 'site' }));
    expect(arg(calls[0]!, '--mission')).toBe('site');
    expect(arg(calls[0]!, '--body')).toBe(`${text}\n\n${missionLine('site')}`);
  });

  it('to a mission\'s team the board has no card of: the seat with its open row, filed under the mission, with its line', async () => {
    const { svc, calls } = setup();
    expect(await svc.request(req({ text, target: { kind: 'mission', id: 'site' }, mission: null, askBeforeTeam: false }))).toMatchObject({ ok: true });
    const a = calls[0]!;
    expect(arg(a, '--destination')).toBe('dev-front@ledge-dev');
    expect(arg(a, '--mission')).toBe('site');
    expect(arg(a, '--body')).toBe(`${text}\n\n${missionLine('site')}`);
    expect(arg(a, '--tags')).toBe('ledge-request');
  });

  it('to a seat with no mission: that seat, and a mission of its own too (#217)', async () => {
    const { svc, calls } = setup();
    expect(await svc.request(req({ text, target: { kind: 'seat', seat: LEAD }, mission: null, askBeforeTeam: false, doneWhen: '  ' }))).toMatchObject({ ok: true });
    const a = calls[0]!;
    expect(arg(a, '--destination')).toBe(LEAD);
    const mission = 'ledge-dans-kl-ledge-hold-ajouter-l-export-csv-abcd1234';
    expect(arg(a, '--body')).toBe(`${text}\n\n${missionLine(mission)}`);
    expect(arg(a, '--tags')).toBe('ledge-request');
    expect(arg(a, '--mission')).toBe(mission);
  });

  it('an older client still sending project and branch: both lines and the project tag, as before', async () => {
    const { svc, calls } = setup();
    await svc.request(req({ text, project: 'kl-ledge/hold', branch: 'main', target: { kind: 'mission', id: 'site' } }));
    const a = calls[0]!;
    expect(arg(a, '--body')).toBe(`${text}\n\nProjet : kl-ledge/hold\nBranche : main\n${missionLine('site')}`);
    expect(arg(a, '--tags')).toBe('ledge-request,project:kl-ledge/hold,ask-before-team');
    expect(requestBody({ text: 'x', project: ' ', branch: '' }, 'm')).toBe(`x\n\n${missionLine('m')}`);
  });
});

describe('#162 the server', () => {
  it('says daemon.openrigBoard; openrig.board answers the board with the gate, then pushes it when it changes, only to who asked', async () => {
    const { c, set, gate, srv } = await serve();
    const snap = of(c.got, 'snapshot')[0]!;
    expect(snap.daemon?.openrigBoard).toBe(true);
    const other = await open(srv.port); close.push(async () => { other.ws.close(); });
    set([card('a')]);
    c.send({ type: 'openrig.board', requestId: 'b1' });
    await until(() => of(c.got, 'openrig.boardChanged').length > 0);
    expect(of(c.got, 'openrig.boardChanged')[0]).toMatchObject({ requestId: 'b1', openrig: 'ok', gate: READY, cards: [{ id: 'a' }] });
    // A gesture moves the board: pushed whole (no requestId), once.
    set([card('a', { kind: 'stalled', column: 'waiting', stalledSince: T0 })]);
    c.send({ type: 'openrig.unblock', requestId: 'u1', qitemId: 'a', gesture: 'reassign' });
    await until(() => of(c.got, 'openrig.unblocked').length > 0);
    expect(of(c.got, 'openrig.unblocked')[0]).toMatchObject({ requestId: 'u1', ok: false, error: 'to_required' });
    await until(() => of(c.got, 'openrig.boardChanged').length > 1);
    expect(of(c.got, 'openrig.boardChanged')[1]).not.toHaveProperty('requestId');
    expect(of(other.got, 'openrig.boardChanged')).toEqual([]);
    // The gate's status is read once, not on each push (it runs two `rig` commands).
    expect(gate.calls.filter(x => x === 'status')).toHaveLength(1);
  });

  it('says daemon.openrigTasks; openrig.attach tags the row, answers the asker and pushes the board (#217)', async () => {
    const f = fakeRig({ rows: [row('w1', LEAD, BACK, 'in-progress', '10:00')] });
    const requests = createRequests({ state: async () => WITH_COORD, run: fakeRun().run, http: f.http });
    const { c, set } = await serve({ requests });
    expect(of(c.got, 'snapshot')[0]!.daemon?.openrigTasks).toBe(true);
    set([card('w1', { loose: true })]);
    c.send({ type: 'openrig.board', requestId: 'b1' });
    await until(() => of(c.got, 'openrig.boardChanged').length > 0);
    set([card('w1', { mission: 'M1' })]);
    c.send({ type: 'openrig.attach', requestId: 't1', qitemId: 'w1', mission: 'M1' });
    await until(() => of(c.got, 'openrig.attached').length > 0);
    expect(of(c.got, 'openrig.attached')[0]).toEqual({ type: 'openrig.attached', requestId: 't1', ok: true, mission: 'M1' });
    await until(() => of(c.got, 'openrig.boardChanged').length > 1);
    expect(of(c.got, 'openrig.boardChanged')[1]).toMatchObject({ cards: [{ id: 'w1', mission: 'M1' }] });
  });

  it('openrig.gate.setup runs the step, answers, and reads the gate again', async () => {
    const { c, gate } = await serve({ status: { state: 'not_set_up', isDefault: false, appAnswers: false } });
    c.send({ type: 'openrig.board', requestId: 'b1' });
    await until(() => of(c.got, 'openrig.boardChanged').length > 0);
    c.send({ type: 'openrig.gate.setup', requestId: 'g1', step: 'connect' });
    await until(() => of(c.got, 'openrig.gate.setupDone').length > 0);
    expect(of(c.got, 'openrig.gate.setupDone')[0]).toMatchObject({ requestId: 'g1', ok: true });
    expect(gate.calls).toEqual(['status', 'setup:connect', 'status']);
  });

  it('openrig.personClass (8B) answers, then pushes the board with the person in class B', async () => {
    const { c, gate } = await serve({ status: { ...READY, person: { id: 'ledge', deliveryClass: 'D', default: true } } });
    c.send({ type: 'openrig.board', requestId: 'b1' });
    await until(() => of(c.got, 'openrig.boardChanged').length > 0);
    expect(of(c.got, 'openrig.boardChanged')[0]!.gate.person).toEqual({ id: 'ledge', deliveryClass: 'D', default: true });
    c.send({ type: 'openrig.personClass', requestId: 'p1', person: 'ledge', deliveryClass: 'B' });
    await until(() => of(c.got, 'openrig.personClassSet').length > 0);
    expect(of(c.got, 'openrig.personClassSet')[0]).toMatchObject({ requestId: 'p1', ok: true });
    await until(() => of(c.got, 'openrig.boardChanged').some(m => m.gate.person?.deliveryClass === 'B'));
    expect(gate.calls).toContain('class:ledge:B');
    c.send({ type: 'openrig.personClass', requestId: 'p2', person: 'ledge', deliveryClass: 'C' });
    await until(() => of(c.got, 'openrig.personClassSet').length > 1);
    expect(of(c.got, 'openrig.personClassSet')[1]).toMatchObject({ requestId: 'p2', ok: false, error: 'invalid' });
  });

  it('after « Redémarrer », the gate is read again on the next board reads until it is ready, not cached 30 s as unreachable (M5)', async () => {
    const { c, gate } = await serve({ pollMs: 30, gateSettleMs: 20, status: { state: 'needs_restart', isDefault: true, appAnswers: true } });
    c.send({ type: 'openrig.board', requestId: 'b1' });
    await until(() => of(c.got, 'openrig.boardChanged').length > 0);
    // OpenRig is still starting when the step answers: the status read then says unreachable.
    gate.setStatus({ state: 'unreachable', isDefault: true, appAnswers: true });
    c.send({ type: 'openrig.gate.setup', requestId: 'g1', step: 'restart' });
    await until(() => of(c.got, 'openrig.gate.setupDone').length > 0);
    gate.setStatus(READY);
    await until(() => of(c.got, 'openrig.boardChanged').some(m => m.gate.state === 'ready'));
    // Once ready, the usual 30 s cache is back: no read on every tick.
    const reads = gate.calls.filter(x => x === 'status').length;
    await new Promise(r => setTimeout(r, 200));
    expect(gate.calls.filter(x => x === 'status').length).toBe(reads);
  });

  it('an OpenRig daemon action through openrig.act also reads the gate again', async () => {
    const { c, gate } = await serve({ pollMs: 60_000 });
    c.send({ type: 'openrig.board', requestId: 'b1' });
    await until(() => of(c.got, 'openrig.boardChanged').length > 0);
    gate.setStatus({ state: 'unreachable', isDefault: true, appAnswers: true });
    c.send({ type: 'openrig.act', requestId: 'a1', action: { kind: 'daemon.stop' } });
    await until(() => of(c.got, 'openrig.boardChanged').some(m => m.gate.state === 'unreachable'));
    expect(gate.calls.filter(x => x === 'status')).toHaveLength(2);
  });

  it('openrig.card answers the detail and marks the card\'s updates seen, kept across a restart', async () => {
    const { c, bindSeen, srv } = await serve();
    let seen: ((id: string) => string | undefined) | undefined;
    bindSeen(id => seen?.(id));
    c.send({ type: 'openrig.card', requestId: 'c1', id: 'a' });
    await until(() => of(c.got, 'openrig.cardDetail').length > 0);
    expect(of(c.got, 'openrig.cardDetail')[0]).toEqual({ type: 'openrig.cardDetail', requestId: 'c1', id: 'a', thread: [], proofs: [], history: [] });
    expect(srv.boardSeen?.('a')).toMatch(/^\d{4}-/);
    expect(srv.boardSeen?.('b')).toBeUndefined();
    // A daemon started later on the same home reads it back.
    await until(() => existsSync(join(paths().dir, 'openrig', 'board-seen.json')));
    const again = await serve();
    expect(again.srv.boardSeen?.('a')).toMatch(/^\d{4}-/);
  });

  it('a card\'s detail that fails is answered with its requestId, as OpenRig not answering, never left without an answer', async () => {
    const { c } = await serve();
    c.send({ type: 'openrig.card', requestId: 'c9', id: 'boom' });
    await until(() => of(c.got, 'openrig.cardDetail').length > 0);
    expect(of(c.got, 'openrig.cardDetail')[0]).toEqual({ type: 'openrig.cardDetail', requestId: 'c9', id: 'boom', thread: [], proofs: [], history: [], error: 'unreachable' });
  });

  it('any request that fails gives its requestId back with the error, so the front waiting on it stops waiting', async () => {
    const { c } = await serve();
    c.send({ type: 'openrig.archive', requestId: 'a9', before: 'boom' });
    await until(() => of(c.got, 'error').length > 0);
    expect(of(c.got, 'error')[0]).toMatchObject({ request: 'openrig.archive', requestId: 'a9', message: 'OpenRig went away' });
  });

  it('the « Livré » delay: 1 day by default and on the board; a value not offered is refused; a new one is kept, pushed with the board, and read back after a restart', async () => {
    const { c } = await serve();
    expect(of(c.got, 'snapshot')[0]!.daemon?.openrigArchive).toBe(true);
    c.send({ type: 'openrig.board', requestId: 'b1' });
    await until(() => of(c.got, 'openrig.boardChanged').length > 0);
    expect(of(c.got, 'openrig.boardChanged')[0]!.archiveAfterMs).toBe(86_400_000);
    c.send({ type: 'openrig.archiveAfter', requestId: 'a1', ms: 60_000 });
    await until(() => of(c.got, 'openrig.archiveAfterSet').length > 0);
    expect(of(c.got, 'openrig.archiveAfterSet')[0]).toEqual({ type: 'openrig.archiveAfterSet', requestId: 'a1', ok: false, archiveAfterMs: 86_400_000, error: 'invalid' });
    c.send({ type: 'openrig.archiveAfter', requestId: 'a2', ms: 259_200_000 });
    await until(() => of(c.got, 'openrig.archiveAfterSet').length > 1);
    expect(of(c.got, 'openrig.archiveAfterSet')[1]).toEqual({ type: 'openrig.archiveAfterSet', requestId: 'a2', ok: true, archiveAfterMs: 259_200_000 });
    // « Livré » is cut again: the board comes back to the fronts that show it, with the new delay.
    await until(() => of(c.got, 'openrig.boardChanged').some(m => m.archiveAfterMs === 259_200_000 && m.requestId === undefined));
    const again = await serve();
    again.c.send({ type: 'openrig.board', requestId: 'b2' });
    await until(() => of(again.c.got, 'openrig.boardChanged').length > 0);
    expect(of(again.c.got, 'openrig.boardChanged')[0]!.archiveAfterMs).toBe(259_200_000);
  });

  it('openrig.archive asks the board for the page after `before` and answers the asker', async () => {
    const { c, archives } = await serve();
    c.send({ type: 'openrig.archive', requestId: 'r1' });
    c.send({ type: 'openrig.archive', requestId: 'r2', before: `${T0}|x`, limit: 10, showing: 'row-1' });
    await until(() => of(c.got, 'openrig.archived').length > 1);
    expect(archives).toEqual([{}, { before: `${T0}|x`, limit: 10, showing: 'row-1' }]);
    expect(of(c.got, 'openrig.archived')[0]).toMatchObject({ requestId: 'r1', cards: [{ id: 'old', column: 'delivered' }], total: 51, next: `${T0}|old` });
  });

  it('request and note go through the person\'s requests and answer the asker', async () => {
    const r = fakeRun();
    const requests = createRequests({ state: async () => WITH_COORD, run: r.run, http: fakeRig({ rows: [] }).http });
    const { c } = await serve({ requests });
    c.send(req({ requestId: 'q1' }));
    await until(() => of(c.got, 'openrig.requested').length > 0);
    expect(of(c.got, 'openrig.requested')[0]).toMatchObject({ requestId: 'q1', ok: true, qitemId: 'qitem-ledge-req-abcd1234', wake: 'verified' });
    c.send({ type: 'openrig.note', requestId: 'n1', qitemId: 'x', mode: 'say_now', text: 'hé' });
    await until(() => of(c.got, 'openrig.noted').length > 0);
    expect(of(c.got, 'openrig.noted')[0]).toMatchObject({ requestId: 'n1', ok: false, error: 'not_found' });
  });

  it('the board read on its timer: a card turning « lâchée » rings the phone once; an update rings nothing', async () => {
    const { mobile, pushes } = fakeMobile();
    const { set, c, reads } = await serve({ pollMs: 30, mobile });
    set([card('a'), card('b')]);
    // A front asks for the board: it is read on the timer from then on; the first read is the baseline.
    c.send({ type: 'openrig.board', requestId: 'b1' });
    await until(() => reads.length >= 2);
    set([card('a', { kind: 'stalled', column: 'waiting', stalledSince: T0 }), card('b', { updates: 4 })]);
    await until(() => pushes.some(p => p.topic === 'board-a'));
    await new Promise(r => setTimeout(r, 150));
    expect(pushes.filter(p => p.topic === 'board-a')).toHaveLength(1);
    expect(pushes.some(p => p.topic === 'board-b')).toBe(false);
  });

  it('no phone that takes pushes: the board notices are not marked said, they stay pending until one can hear them (I2)', async () => {
    const reads: number[] = [];
    const watch: BoardWatch = { read: async () => { reads.push(1); return []; }, evening: async () => { reads.push(2); return null; } };
    const quiet = async (mobile?: MobileService) => {
      const { set, c, reads: boardReads } = await serve({ pollMs: 30, boardWatch: watch, ...(mobile ? { mobile } : {}) });
      set([card('a', { kind: 'stalled', column: 'waiting', stalledSince: T0 })]);
      c.send({ type: 'openrig.board', requestId: 'b1' });
      await until(() => boardReads.length >= 3);
    };
    await quiet();
    await quiet(fakeMobile({ push: false }).mobile);
    expect(reads).toEqual([]);
    // With a phone that takes pushes, the watch reads the board.
    await quiet(fakeMobile().mobile);
    expect(reads.length).toBeGreaterThan(0);
  });
});

describe('#217 what the person sent is told to the board once it succeeded', () => {
  it('an answer: a permission\'s choice, a choice, words; not a refusal, a part, a repeat nor news marked seen', async () => {
    let answer: Record<string, unknown> = { ok: true, outcome: 'answered' };
    const { c, sent, reads } = await serve({ human: { ...human, async answer(q: string) { return { qitemId: q, ...answer }; } } as unknown as HumanChannelService });
    c.send({ type: 'openrig.board', requestId: 'b' });
    await until(() => reads.length > 0);
    const send = async (qitemId: string, a: Record<string, unknown>) => {
      const n = of(c.got, 'openrig.answered').length;
      c.send({ type: 'openrig.answer', requestId: `r${n}`, qitemId, answer: a });
      await until(() => of(c.got, 'openrig.answered').length > n);
      return sent.splice(0);
    };
    const choice = (questionId: string, optionId: string) => ({ kind: 'choice', questionId, optionId });
    expect(await send('p1', choice('permission', 'oui'))).toEqual([['p1', 'allowed']]);
    expect(await send('p1', choice('permission', 'allow'))).toEqual([['p1', 'allowed']]);
    expect(await send('p1', choice('permission', 'deny'))).toEqual([['p1', 'refused']]);
    // The agent's own option ids, as OpenRig 0.8.1 passes them on (ACP's kinds are the usual ones).
    for (const id of ['allow_once', 'allow-once', 'proceed_once']) expect(await send('p1', choice('permission', id))).toEqual([['p1', 'allowed']]);
    for (const id of ['reject', 'reject_once', 'reject-once', 'reject_always']) expect(await send('p1', choice('permission', id))).toEqual([['p1', 'refused']]);
    // Given for good is not « once ».
    expect(await send('p1', choice('permission', 'allow_always'))).toEqual([['p1', 'answered']]);
    expect(await send('p1', choice('permission', 'non'))).toEqual([['p1', 'refused']]);
    expect(await send('p1', choice('permission', 'plus-tard'))).toEqual([['p1', 'answered']]);
    expect(await send('q1', choice('q', 'oui'))).toEqual([['q1', 'answered']]);
    expect(await send('q1', { kind: 'words', text: 'Oui' })).toEqual([['q1', 'answered']]);
    expect(await send('n1', { kind: 'seen' })).toEqual([]);
    for (const no of [{ ok: false, error: 'refused' }, { ok: true, outcome: 'already' }, { ok: true, outcome: 'recorded' }]) {
      answer = no;
      expect(await send('p1', choice('permission', 'oui'))).toEqual([]);
    }
  });

  it('a wake and a lifted wait, on the row they acted on; not a refusal nor another gesture', async () => {
    let ok = true;
    const requests = { async unblock() { return ok ? { ok } : { ok, error: 'refused' }; } } as unknown as ReturnType<typeof createRequests>;
    const { c, sent, board } = await serve({ requests });
    const send = async (m: Record<string, unknown>) => {
      const n = of(c.got, 'openrig.unblocked').length;
      c.send({ type: 'openrig.unblock', requestId: `u${n}`, qitemId: 'card', ...m });
      await until(() => of(c.got, 'openrig.unblocked').length > n);
      return sent.splice(0);
    };
    expect(await send({ gesture: 'wake' })).toEqual([['card', 'woken']]);
    expect(await send({ gesture: 'resume', row: 'task-1' })).toEqual([['task-1', 'lifted']]);
    expect(await send({ gesture: 'cancel', reason: 'plus utile' })).toEqual([]);
    // Topologie names the row itself, with its seat: the card of the same id may have its work on another row.
    board.lastRow = id => (id === 'card' ? 'task-2' : undefined);
    expect(await send({ gesture: 'wake' })).toEqual([['task-2', 'woken']]);
    expect(await send({ gesture: 'wake', seat: BACK })).toEqual([['card', 'woken']]);
    expect(await send({ gesture: 'wake', seat: BACK, row: 'task-1' })).toEqual([['task-1', 'woken']]);
    ok = false;
    expect(await send({ gesture: 'wake' })).toEqual([]);
  });

  it('a decision taken in a seat\'s session, once the terminal took it; not in a session of no rig, nor one it did not take', async () => {
    const PROMPT = `x\n${'─'.repeat(40)}\n Bash command\n\n Do you want to proceed?\n ❯ 1. Yes\n   2. No\n\n Esc to cancel · Tab to amend`;
    const store = new Store();
    const mk = (id: string, seat?: string) => store.upsert({ id, name: id, tool: 'claude', cwd: '/w/x', project: 'x', title: id, tmuxSession: `ledge-${id}`, state: 'waiting_permission',
      pending: { kind: 'permission', text: 'npm test', source: 'hook' }, helpers: [], startedAt: T0, lastActivityAt: T0, source: 'launcher',
      ...(seat ? { rig: { id: 'r1', name: 'ledge-dev', seat } } : {}) } as Session);
    const panes: Record<string, string[]> = { 'ledge-yes': [PROMPT, PROMPT, 'Running…'], 'ledge-no': [PROMPT, PROMPT, 'Running…'], 'ledge-alone': [PROMPT, PROMPT, 'Running…'], 'ledge-stuck': [PROMPT] };
    const tmux = { ...fakeTmux(), async capture(n: string) { const q = panes[n] ?? ['']; return q.length > 1 ? q.shift()! : q[0]!; }, async hasSession() { return true; } } as Tmux;
    const { c, sent } = await serve({ store, tmux });
    mk('yes', LEAD); mk('no', BACK); mk('alone'); mk('stuck', LEAD);
    c.send({ type: 'session.decide', id: 'alone', decision: 'accept' });
    await until(() => store.get('alone')?.state === 'working');
    c.send({ type: 'session.decide', id: 'stuck', decision: 'accept' });
    await until(() => store.get('stuck')?.state === 'error', 5000);
    expect(sent).toEqual([]);
    c.send({ type: 'session.decide', id: 'yes', decision: 'accept' });
    await until(() => sent.length === 1);
    c.send({ type: 'session.decide', id: 'no', decision: 'deny' });
    await until(() => sent.length === 2);
    expect(sent).toEqual([[LEAD, 'allowed'], [BACK, 'refused']]);
  });

  it('a refusal the terminal took, its note not typed: refused all the same', async () => {
    const pane = readFileSync(new URL('./fixtures/panes/claude2-permission-bash.txt', import.meta.url), 'utf8');
    const store = new Store(), panes = [pane, '● Bash(mkdir zz-ledge-probe)\n  ⎿  Interrupted by user'];
    const tmux = { ...fakeTmux(), async capture() { return panes.length > 1 ? panes.shift()! : panes[0]!; }, async hasSession() { return true; } } as Tmux;
    const { c, sent } = await serve({ store, tmux, untilMs: 300 });
    store.upsert({ id: 'a', name: 'a', tool: 'claude', cwd: '/w/x', project: 'x', title: 'a', tmuxSession: 'ledge-a', state: 'waiting_permission', rig: { id: 'r1', name: 'ledge-dev', seat: BACK },
      pending: { kind: 'permission', text: 'mkdir zz-ledge-probe', tool: 'Bash', source: 'hook' }, helpers: [], startedAt: T0, lastActivityAt: T0, source: 'launcher' } as Session);
    c.send({ type: 'session.decide', id: 'a', decision: 'deny', note: 'Use pnpm' });
    await until(() => of(c.got, 'error').length > 0, 5000);
    expect(of(c.got, 'error')[0]).toMatchObject({ code: 'note_not_typed' });
    expect(sent).toEqual([[BACK, 'refused']]);
  });
});

describe('#217 the state of a request a row names, from what the daemon already read of it', () => {
  const pr = (repo: string, number: number, state: string, host = 'github.com') => ({ id: `${host}/${repo}#${number}`, host, repo, number, ref: `#${number}`, url: `https://${host}/${repo}/pull/${number}`, state });
  const forge = (prs: unknown[], mine: unknown[] = [], status = 'ok') => ({ type: 'forge.state', prs, mine, forges: [{ host: 'github.com', status }] }) as unknown as ForgeStateMessage;
  const at = (repoId: string, seat = BACK) => ({ id: repoId, state: 'working', repoId, rig: { id: 'r1', name: 'ledge-dev', seat } }) as unknown as Session;

  it('a number is one of the repository its seat works in; an address is its own', () => {
    const f = forge([pr('o/a', 12, 'review'), pr('o/b', 12, 'merged')], [pr('o/a', 13, 'closed'), pr('o/a', 14, 'draft')]);
    const known = (ref: string, sessions: Session[] = [at('github.com/o/a')]) => knownRequest(f, sessions, ref, BACK);
    expect([known('12'), known('#13'), known('14')].map(k => [k?.id, k?.state])).toEqual([['github.com/o/a#12', 'open'], ['github.com/o/a#13', 'closed'], ['github.com/o/a#14', 'open']]);
    // Its repository is known, the request is not.
    expect(known('99')).toEqual({ id: 'github.com/o/a#99' });
    expect(known('https://github.com/o/b/pull/12', [])).toEqual({ id: 'github.com/o/b#12', state: 'merged' });
    // No session says the repository, another seat's says nothing of this one, or it has two, whether or not both have the number.
    expect(known('12', [])).toBeUndefined();
    expect(known('12', [at('github.com/o/a', LEAD)])).toBeUndefined();
    expect(known('12', [at('github.com/o/a'), at('github.com/o/b')])).toBeUndefined();
    expect(known('13', [at('github.com/o/a'), at('github.com/o/b')])).toBeUndefined();
  });

  it('nothing read, or an open one on a forge no longer readable: unknown', () => {
    expect(knownRequest(undefined, [], 'https://github.com/o/a/pull/12', BACK)).toBeUndefined();
    const f = forge([pr('o/a', 12, 'open'), pr('o/a', 13, 'merged')], [], 'error');
    expect(knownRequest(f, [], 'https://github.com/o/a/pull/12', BACK)).toEqual({ id: 'github.com/o/a#12' });
    expect(knownRequest(f, [], 'https://github.com/o/a/pull/13', BACK)?.state).toBe('merged');
  });
});

describe('Suivi des demandes 2A/3A over the socket', () => {
  it('2A: openrig.newsSeen answers « Vu » on the card\'s news only, through « À toi »\'s answer', async () => {
    const answered: unknown[] = [];
    const h = { ...human, async answer(q: string, a: unknown) { answered.push([q, a]); return { qitemId: q, ok: true, outcome: 'answered' }; } } as unknown as HumanChannelService;
    const { c } = await serve({ human: h });
    c.send({ type: 'openrig.newsSeen', requestId: 'r1', card: 'req', ids: ['n1', 'n9'] });
    await until(() => of(c.got, 'openrig.newsSeenDone').length > 0);
    expect(of(c.got, 'openrig.newsSeenDone')[0]).toMatchObject({ card: 'req', ok: false, seen: ['n1'], refused: ['n9'], already: [], failed: [] });
    expect(answered).toEqual([['n1', { kind: 'seen' }]]);
  });

  it('3A: a request delivered after the first read is in operator.state\'s results once, until openrig.resultSeen', async () => {
    const { c, set } = await serve({});
    c.send({ type: 'openrig.board', requestId: 'b1' });
    await until(() => of(c.got, 'openrig.boardChanged').length > 0);
    set([{ id: 'qitem-ledge-req-1', column: 'delivered', kind: 'delivered', since: '2026-12-23T10:00:00.000Z', title: 'Aide', asks: [], updates: 0, fact: 'Page à jour.' }]);
    c.send({ type: 'openrig.board', requestId: 'b2' });
    await until(() => of(c.got, 'operator.state').some(m => m.results?.length));
    expect(of(c.got, 'operator.state').at(-1)!.results).toEqual([{ id: 'result:qitem-ledge-req-1', card: 'qitem-ledge-req-1', title: 'Aide', text: 'Page à jour.', at: '2026-12-23T10:00:00.000Z' }]);
    c.send({ type: 'openrig.resultSeen', requestId: 'x', card: 'qitem-ledge-req-1' });
    await until(() => of(c.got, 'openrig.resultSeenDone').length > 0 && !of(c.got, 'operator.state').at(-1)!.results);
    c.send({ type: 'openrig.board', requestId: 'b3' });
    await until(() => of(c.got, 'openrig.boardChanged').length >= 2);
    expect(of(c.got, 'operator.state').at(-1)!.results).toBeUndefined();
  });
});
