// #217: every request from « Nouvelle demande » carries a mission, so that all the work it starts can be followed. `rig` and
// OpenRig's API are fakes: nothing here starts OpenRig or writes to a seat.
import { describe, expect, it } from 'vitest';
import type { OpenRigRequest, OpenRigState } from '@ledge/protocol';
import { createRequests, missionIdOf, missionLine, requestBody, type RequestsDeps } from '../src/daemon/openrigRequests.js';
import { BASE, fakeRig, node, rig, row, RUNNING, LEAD, BACK, PERSON, type Row } from './openrig-fixtures.js';

const COORD = 'coord-agent@ledge';
const WITH_COORD: OpenRigState = { ...RUNNING, receiver: COORD, rigs: [...RUNNING.rigs, rig('ledge', [node('coord.agent', COORD)])] };
/** The format OpenRig accepts for a mission id. */
const MISSION_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

describe('#217 the mission id of a request', () => {
  it('is made from the first line without accents and the request id', () => {
    expect(missionIdOf('Vérifier l’export CSV !\nsuite', '3F2a9c1e-77aa')).toBe('ledge-verifier-l-export-csv-3f2a9c1e');
  });

  it('has no slug when the first line has no letter or digit', () => {
    expect(missionIdOf('🎉', 'abcd1234-x')).toBe('ledge-abcd1234');
  });

  it('keeps a long first line in a short slug with no trailing dash, in OpenRig\'s format', () => {
    expect(missionIdOf('x'.repeat(300), 'abcd1234')).toMatch(MISSION_ID);
    expect(missionIdOf('x'.repeat(300), 'abcd1234')).toBe(`ledge-${'x'.repeat(40)}-abcd1234`);
    expect(missionIdOf(`${'x'.repeat(39)} suite`, 'abcd1234')).toBe(`ledge-${'x'.repeat(39)}-abcd1234`);
  });

  it('spells the French ligatures out', () => {
    expect(missionIdOf('Mettre en œuvre', 'abcd1234')).toBe('ledge-mettre-en-oeuvre-abcd1234');
    expect(missionIdOf('Ægis, ŒUVRE', 'abcd1234')).toBe('ledge-aegis-oeuvre-abcd1234');
  });

  it('tells apart two rows OpenRig made the same day, past the date in their ids', () => {
    expect(missionIdOf('a', 'qitem-20261222101500-24ab613f277eee13')).toBe('ledge-a-24ab613f');
    expect(missionIdOf('a', 'qitem-20261222101500-700da132fff1d32e')).toBe('ledge-a-700da132');
  });

  it('is the same on a retry, and skips the prefix of a row id', () => {
    expect(missionIdOf('a', 'abcd1234')).toBe(missionIdOf('a', 'abcd1234'));
    expect(missionIdOf('a', 'qitem-ledge-req-abcd1234-99')).toBe('ledge-a-abcd1234');
    expect(missionIdOf('a', 'qitem-01HZX3ABCDEF')).toBe('ledge-a-01hzx3ab');
  });
});

describe('#217 every request carries its mission', () => {
  const text = 'Vérifier l’export CSV\nAvec le filtre de dates.';
  const ID = '3f2a9c1e-77aa';
  const OWN = 'ledge-verifier-l-export-csv-3f2a9c1e';
  const req = (over: Partial<OpenRigRequest> = {}): OpenRigRequest => ({
    type: 'openrig.request', requestId: 'r1', id: ID, text, target: { kind: 'coordinator' }, urgency: 'routine', askBeforeTeam: false, ...over
  });
  /** The argv of the one `rig queue create` the request runs. */
  const argv = async (over: Partial<OpenRigRequest>): Promise<string[]> => {
    const calls: string[][] = [];
    const run = async (args: string[]) => { calls.push(args); return { code: 0, stdout: JSON.stringify({ qitemId: `qitem-ledge-req-${ID}`, persisted: true }), stderr: '' }; };
    const f = fakeRig({ rows: [row('m-new', LEAD, BACK, 'pending', '11:00', { tags: ['mission:site'] })] });
    expect(await createRequests({ state: async () => WITH_COORD, run, http: f.http }).request(req(over))).toMatchObject({ ok: true });
    expect(calls).toHaveLength(1);
    return calls[0]!;
  };
  const arg = (a: string[], flag: string) => (a.includes(flag) ? a[a.indexOf(flag) + 1] : undefined);

  it('says in one line to keep the mission on every row', () => {
    expect(missionLine('m-1')).toBe('Mission : m-1 — garde-la sur toute ligne créée pour cette demande, questions à la personne comprises (`rig queue create … --mission m-1`) ; pour découper le travail, ajoute `--slice <partie>` ; ne remplace pas les étiquettes d\'une ligne que tu transmets.');
    expect(requestBody({ text: ' hi ' }, 'm-1')).toBe(`hi\n\n${missionLine('m-1')}`);
  });

  it.each([
    ['the coordinator', { kind: 'coordinator' }],
    ['a seat', { kind: 'seat', seat: LEAD }]
  ] as const)('to %s without a mission: a new one, on the row and at the end of the body', async (_, target) => {
    const a = await argv({ target, mission: null });
    expect(arg(a, '--mission')).toBe(OWN);
    expect(arg(a, '--body')).toBe(`${text}\n\n${missionLine(OWN)}`);
  });

  it.each([
    ['chosen in the form', { mission: 'hold-lot-1' }],
    ['chosen in the form, for a seat', { mission: 'hold-lot-1', target: { kind: 'seat', seat: LEAD } }],
    ['that is the target', { mission: null, target: { kind: 'mission', id: 'site' } }]
  ] as const)('with a mission %s: that one, never replaced', async (_, over) => {
    const a = await argv(over);
    const id = over.mission ?? 'site';
    expect(arg(a, '--mission')).toBe(id);
    expect(arg(a, '--body')).toBe(`${text}\n\n${missionLine(id)}`);
  });
});

/** The person's gestures over fake rows: what was posted to OpenRig and what `rig` was asked to run. */
function gestures(rows: Row[], o: Partial<RequestsDeps> = {}) {
  const calls: string[][] = [];
  const posts: { url: string; body: unknown }[] = [];
  const run = async (args: string[]) => {
    calls.push(args);
    return { code: 0, stdout: JSON.stringify({ qitemId: args[args.indexOf('--id') + 1], persisted: true }), stderr: '' };
  };
  const f = fakeRig({ rows });
  const http: typeof f.http = async (m, url, body) => { if (m === 'POST') posts.push({ url, body }); return m === 'POST' && url.endsWith('/action') ? { status: 200, json: {} } : f.http(m, url, body); };
  return { calls, posts, svc: createRequests({ state: async () => WITH_COORD, run, http, ...o }) };
}
const tagsUrl = (id: string) => `${BASE}/api/queue/${id}/tags`;

describe('#217 attaching a task to a mission', () => {
  const rows = () => [
    row('w1', LEAD, BACK, 'in-progress', '10:00', { summary: 'Mettre en œuvre', tags: ['pr:3'] }),
    row('root-1', LEAD, BACK, 'done', '09:00'),
    row('tagged', LEAD, BACK, 'pending', '10:00', { tags: ['mission:other'] }),
    row('ended', LEAD, BACK, 'done', '10:00')
  ];
  const attach = (qitemId: string, mission: string | null) => ({ type: 'openrig.attach' as const, requestId: 'a1', qitemId, mission });

  it('adds the tag to the open row the card stands on, as the person', async () => {
    const g = gestures(rows(), { ownRow: id => (id === 'root-1' ? 'w1' : undefined) });
    expect(await g.svc.attach(attach('root-1', 'M1'))).toEqual({ ok: true, mission: 'M1' });
    expect(g.posts).toEqual([{ url: tagsUrl('w1'), body: { add: ['mission:M1'], actorSession: PERSON } }]);
    expect(g.calls).toEqual([]);
  });

  it('names a new mission from the task and its row', async () => {
    const g = gestures(rows());
    expect(await g.svc.attach(attach('w1', null))).toEqual({ ok: true, mission: 'ledge-mettre-en-oeuvre-w1' });
    expect(g.posts).toEqual([{ url: tagsUrl('w1'), body: { add: ['mission:ledge-mettre-en-oeuvre-w1'], actorSession: PERSON } }]);
  });

  it('writes nothing on a row that has a mission, by its own tag or on the board', async () => {
    const g = gestures(rows(), { missionOf: id => (id === 'w1' ? 'linked' : undefined) });
    expect(await g.svc.attach(attach('tagged', 'M1'))).toEqual({ ok: false, error: 'already' });
    expect(await g.svc.attach(attach('w1', 'M1'))).toEqual({ ok: false, error: 'already' });
    expect(g.posts).toEqual([]);
  });

  it('reads the row again for each attach, so two clicks in a row write one tag', async () => {
    const g = gestures(rows());
    const out = await Promise.all([g.svc.attach(attach('w1', 'M1')), g.svc.attach(attach('w1', 'M2'))]);
    expect(out).toEqual([{ ok: true, mission: 'M1' }, { ok: false, error: 'already' }]);
    expect(g.posts).toHaveLength(1);
  });

  it('writes nothing on a closed or unknown row, nor for an id that is not a mission\'s', async () => {
    const g = gestures(rows());
    expect(await g.svc.attach(attach('ended', 'M1'))).toEqual({ ok: false, error: 'not_found' });
    expect(await g.svc.attach(attach('gone', 'M1'))).toEqual({ ok: false, error: 'not_found' });
    for (const bad of ['', '-x', 'a b', 'a,b', 'x'.repeat(129)]) expect(await g.svc.attach(attach('w1', bad))).toEqual({ ok: false, error: 'invalid' });
    expect(await g.svc.attach(attach('--help', 'M1'))).toEqual({ ok: false, error: 'invalid' });
    expect(g.posts).toEqual([]);
  });

  it('says when OpenRig refuses, cannot be reached or is stopped', async () => {
    const answering = (status: number) => {
      const f = fakeRig({ rows: rows() });
      const http: typeof f.http = async (m, url, body) => (m === 'POST' ? { status, json: {} } : f.http(m, url, body));
      return createRequests({ state: async () => WITH_COORD, run: async () => ({ code: 0, stdout: '', stderr: '' }), http });
    };
    expect(await answering(409).attach(attach('w1', 'M1'))).toEqual({ ok: false, error: 'refused' });
    expect(await answering(503).attach(attach('w1', 'M1'))).toEqual({ ok: false, error: 'uncertain' });
    const stopped = createRequests({ state: async () => ({ ...WITH_COORD, daemon: { state: 'stopped' } }), run: async () => ({ code: 0, stdout: '', stderr: '' }), http: fakeRig({ rows: rows() }).http });
    expect(await stopped.attach(attach('w1', 'M1'))).toEqual({ ok: false, error: 'openrig_stopped' });
  });
});

describe('#217 the gestures while OpenRig is updated (#164)', () => {
  /** What the update makes of OpenRig: at work while it downloads, stopped from the backup to the start. */
  const during = (state: 'running' | 'stopped') => gestures([row('lead', PERSON, LEAD, 'in-progress', '09:00')], { state: async () => ({ ...WITH_COORD, daemon: state === 'running' ? WITH_COORD.daemon : { state } }) });
  const all = (svc: ReturnType<typeof gestures>['svc']): Array<[string, () => Promise<{ ok: boolean; error?: string }>]> => {
    const at = { requestId: 'q', qitemId: 'lead' }, gesture = { type: 'openrig.unblock' as const, ...at }, note = { type: 'openrig.note' as const, ...at, text: 'hé' };
    return [
      ['request', () => svc.request({ type: 'openrig.request', requestId: 'q', id: 'abcd1234-x', text: 'Exporter', target: { kind: 'coordinator' }, mission: null, urgency: 'routine', askBeforeTeam: false })],
      ['wake', () => svc.unblock({ ...gesture, gesture: 'wake' })], ['reassign', () => svc.unblock({ ...gesture, gesture: 'reassign', to: BACK })],
      ['resume', () => svc.unblock({ ...gesture, gesture: 'resume' })], ['cancel', () => svc.unblock({ ...gesture, gesture: 'cancel' })],
      ['comment', () => svc.note({ ...note, mode: 'comment' })], ['say now', () => svc.note({ ...note, mode: 'say_now' })], ['relaunch', () => svc.note({ ...note, mode: 'relaunch' })],
      ['attach', () => svc.attach({ type: 'openrig.attach', ...at, mission: 'M1' })]
    ];
  };

  it('are refused as with any stopped OpenRig, and nothing leaves: a `rig` command must not meet a database being copied', async () => {
    const g = during('stopped');
    for (const [name, go] of all(g.svc)) expect(await go(), name).toEqual({ ok: false, error: 'openrig_stopped' });
    expect([g.calls, g.posts]).toEqual([[], []]);
  });

  it('go through while OpenRig still works, and none of them starts or stops it', async () => {
    const g = during('running');
    for (const [name, go] of all(g.svc)) await expect(go(), name).resolves.not.toMatchObject({ error: 'busy' });
    expect(new Set(g.calls.map(a => a[0]))).toEqual(new Set(['queue', 'send']));
    expect(g.posts.length).toBeGreaterThan(0);
  });
});

describe('#217 a gesture on one task of a mission', () => {
  const rows = [row('lead', PERSON, LEAD, 'blocked', '09:00'), row('ops', LEAD, BACK, 'in-progress', '10:00'), row('else', LEAD, BACK, 'in-progress', '10:00')];
  const cards: Partial<RequestsDeps> = {
    lastRow: () => 'ops', openRows: () => ['lead', 'ops'], cardOf: r => (r === 'else' ? 'other' : 'req'), missionOf: id => (id === 'req' ? 'M1' : undefined)
  };
  const unblock = { type: 'openrig.unblock' as const, requestId: 'u', qitemId: 'req' };
  const note = { type: 'openrig.note' as const, requestId: 'n', qitemId: 'req' };

  it('cancels that row alone, and without a row the whole delegation as before', async () => {
    const g = gestures(rows, cards);
    const dropped = () => g.posts.map(p => (p.body as { qitemId: string }).qitemId);
    expect(await g.svc.unblock({ ...unblock, gesture: 'cancel', row: 'lead' })).toEqual({ ok: true });
    expect(dropped()).toEqual(['lead']);
    g.posts.length = 0;
    expect(await g.svc.unblock({ ...unblock, gesture: 'cancel' })).toEqual({ ok: true });
    expect(dropped()).toEqual(['lead', 'ops']);
  });

  it('with the row and the seat the person saw, both must hold: the row on that card, and still that seat\'s', async () => {
    const g = gestures(rows, cards);
    const ask = (row: string, seat: string, gesture: 'wake' | 'resume' | 'cancel' = 'wake') => g.svc.unblock({ ...unblock, gesture, row, seat });
    for (const gesture of ['wake', 'resume', 'cancel'] as const) {
      // `else` is that seat's, but on another card; `lead` is on the card, but another seat's.
      expect(await ask('else', BACK, gesture)).toEqual({ ok: false, error: 'not_found' });
      expect(await ask('lead', BACK, gesture)).toEqual({ ok: false, error: 'row_moved' });
    }
    expect([g.calls, g.posts]).toEqual([[], []]);
    expect(await ask('lead', LEAD)).toEqual({ ok: true });
    expect(g.calls).toEqual([['send', '--', LEAD, 'Ledge : la ligne lead attend ton travail.']]);
    expect(await ask('lead', LEAD, 'cancel')).toEqual({ ok: true });
    expect(g.posts.map(p => (p.body as { qitemId: string }).qitemId)).toEqual(['lead']);
  });

  it('reassigns with the row and the seat the person saw, under the same two checks', async () => {
    const g = gestures(rows, cards), ask = (row: string, seat: string) => g.svc.unblock({ ...unblock, gesture: 'reassign', to: COORD, row, seat });
    expect(await ask('else', BACK)).toEqual({ ok: false, error: 'not_found' });
    expect(await ask('lead', BACK)).toEqual({ ok: false, error: 'row_moved' });
    expect(g.calls).toEqual([]);
    expect(await ask('lead', LEAD)).toEqual({ ok: true });
    expect(g.calls).toEqual([['queue', 'fallback', '--destination', COORD, '--reason', expect.any(String), '--json', '--', 'lead']]);
  });

  it('wakes the seat the person saw, never one the row went to between two reads', async () => {
    // Each read of the row gives it to someone else.
    let reads = 0;
    const f = fakeRig({ rows }), http: typeof f.http = async (m, url, body) => {
      const r = await f.http(m, url, body);
      return m === 'GET' && url.endsWith('/lead') && ++reads > 1 ? { ...r, json: { ...(r.json as Row), destinationSession: BACK } } : r;
    };
    const g = gestures(rows, { ...cards, http });
    expect(await g.svc.unblock({ ...unblock, gesture: 'wake', row: 'lead', seat: LEAD })).toEqual({ ok: true });
    expect(g.calls.map(a => a[2])).toEqual([LEAD]);
  });

  it('never acts on a row of another card', async () => {
    const g = gestures(rows, cards);
    for (const gesture of ['wake', 'resume', 'cancel'] as const)
      expect(await g.svc.unblock({ ...unblock, gesture, row: 'else' })).toEqual({ ok: false, error: 'not_found' });
    expect(await g.svc.note({ ...note, mode: 'say_now', text: 'hé', row: 'else' })).toEqual({ ok: false, error: 'not_found' });
    expect(await g.svc.note({ ...note, mode: 'comment', text: 'hé', row: '-x' })).toEqual({ ok: false, error: 'invalid' });
    expect([g.calls, g.posts]).toEqual([[], []]);
  });

  it('notes the row it names', async () => {
    const g = gestures(rows, cards);
    expect(await g.svc.note({ ...note, mode: 'say_now', text: 'hé', row: 'lead' })).toEqual({ ok: true, qitemId: 'lead' });
    expect(g.calls).toEqual([['send', '--', LEAD, 'hé']]);
  });

  it('says it to the seat named by `to`, only for « say now » and only a seat address', async () => {
    const g = gestures(rows, cards);
    expect(await g.svc.note({ ...note, mode: 'say_now', text: 'hé', to: LEAD })).toEqual({ ok: true, qitemId: 'ops' });
    expect(g.calls).toEqual([['send', '--', LEAD, 'hé']]);
    expect(await g.svc.note({ ...note, mode: 'say_now', text: 'hé', to: '-x' })).toEqual({ ok: false, error: 'invalid' });
    for (const mode of ['comment', 'relaunch'] as const) expect(await g.svc.note({ ...note, mode, text: 'hé', to: LEAD })).toEqual({ ok: false, error: 'invalid' });
    expect(g.calls).toHaveLength(1);
    expect(g.posts).toEqual([]);
  });

  it('relaunches within the mission of the board\'s card, and as before without one', async () => {
    const g = gestures(rows, cards);
    expect(await g.svc.note({ ...note, mode: 'relaunch', text: 'Reprends' })).toEqual({ ok: true, qitemId: expect.stringMatching(/^qitem-ledge-req-relaunch-[0-9a-f-]{36}$/) });
    const a = g.calls[0]!;
    expect(a[a.indexOf('--mission') + 1]).toBe('M1');
    expect(a[a.indexOf('--body') + 1]).toBe(`Reprends\n\nRelance de ops, par la personne via Ledge.\n${missionLine('M1')}`);
    // The front's id names the row, the same for a retry, whatever its message's id.
    expect(await g.svc.note({ ...note, mode: 'relaunch', text: 'Reprends', relaunchId: 'abcdef-12' })).toEqual({ ok: true, qitemId: 'qitem-ledge-req-relaunch-abcdef-12' });
    const alone = gestures(rows, { ...cards, missionOf: () => undefined });
    await alone.svc.note({ ...note, mode: 'relaunch', text: 'Reprends' });
    expect(alone.calls[0]).not.toContain('--mission');
    expect(alone.calls[0]![alone.calls[0]!.indexOf('--body') + 1]).toBe('Reprends\n\nRelance de ops, par la personne via Ledge.');
  });

  it('a relaunch with no id of its own is always new work: an older Desktop counts its messages from one again at each launch', async () => {
    const old = 'qitem-ledge-req-relaunch-openrig-note-1';
    const m = { ...note, requestId: 'openrig-note-1', mode: 'relaunch' as const, text: 'Reprends' };
    const g = gestures([...rows, row(old, PERSON, BACK, 'in-progress', '10:00')], cards);
    const made = [await g.svc.note(m), await g.svc.note(m)];
    expect(made.every(r => r.ok)).toBe(true);
    expect(g.calls.map(a => a.slice(0, 2))).toEqual([['queue', 'create'], ['queue', 'create']]);
    const ids = g.calls.map(a => a[a.indexOf('--id') + 1]);
    expect(ids).toEqual(made.map(r => r.qitemId));
    expect(new Set([old, ...ids]).size).toBe(3);
  });

  it('a relaunch sent again whose row is there already creates nothing, even when that row went to another agent since', async () => {
    const id = 'qitem-ledge-req-relaunch-abcdef-12';
    const m = { ...note, mode: 'relaunch' as const, text: 'Reprends', relaunchId: 'abcdef-12' };
    const g = gestures([...rows, row(id, PERSON, LEAD, 'handed-off', '10:00', { handedOffTo: BACK })], cards);
    expect(await g.svc.note(m)).toEqual({ ok: true, qitemId: id });
    expect([g.calls, g.posts]).toEqual([[], []]);
    // When OpenRig does not say whether it is there, nothing is created either.
    const f = fakeRig({ rows, fail: p => p.endsWith(id) });
    const mute = gestures(rows, { ...cards, http: f.http });
    expect(await mute.svc.note(m)).toEqual({ ok: false, error: 'unreachable' });
    expect(mute.calls).toEqual([]);
  });
});
