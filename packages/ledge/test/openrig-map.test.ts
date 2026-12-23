// #164 lot 3: the map's one read, over a fake OpenRig: teams, links, every open task, and the last map kept once it is stopped.
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { OpenRigMapSchema, type BoardDenied, type OpenRigMap, type OpenRigState } from '@ledge/protocol';
import { createMap, type MapRead } from '../src/daemon/openrigMap.js';
import type { RigHttp } from '../src/daemon/openrigHuman.js';
import { BACK, fakeRig, FRONT, LEAD, node, NOW, QA, rig, row, RUNNING, step, t, type Row } from './openrig-fixtures.js';
import { isWindows } from './platform.js';

const PERSON = 'ledge@external';
const STOPPED: OpenRigState = { ...RUNNING, daemon: { state: 'stopped' }, rigs: [] };
const hang = () => new Promise<never>(() => {});
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const file = () => { const d = mkdtempSync(join(tmpdir(), 'ledge-map-')); dirs.push(d); return join(d, 'openrig', 'last-map.json'); };

/** OpenRig's graph of a rig: its seats by node id, and its links. */
const graph = (seats: Record<string, string>, edges: [string, string, string][]) => ({
  nodes: Object.entries(seats).map(([id, logicalId]) => ({ id, type: 'rigNode', data: { logicalId, resumeToken: 'secret-token' } })),
  edges: edges.map(([source, target, label]) => ({ source, target, label }))
});
const DEV_GRAPH = graph({ n1: 'pilot.lead', n2: 'dev.back' }, [['n1', 'n2', 'delegates_to'], ['n2', 'n1', 'escalates_to']]);

function setup(o: { rows?: Row[]; steps?: Record<string, unknown[]>; graphs?: Record<string, unknown>; state?: OpenRigState; path?: string; now?: number;
  answer?: (path: string) => Promise<{ status: number; json: unknown }> | undefined; cardOf?: (id: string) => string | undefined; denied?: (seat: string) => BoardDenied | undefined; background?: (seat: string) => boolean } = {}) {
  const f = fakeRig({ rows: o.rows ?? [], steps: o.steps });
  const at = { state: o.state ?? RUNNING, now: o.now ?? NOW, graphs: o.graphs ?? { 'ledge-dev': DEV_GRAPH, kernel: graph({}, []) }, answer: o.answer, stateRead: undefined as (() => Promise<OpenRigState>) | undefined };
  const http: RigHttp = async (m, url) => {
    const u = new URL(url), path = `${u.pathname}${u.search}`, special = at.answer?.(path);
    if (special) { f.calls.push(path); return special; }
    const g = /^\/api\/rigs\/([^/]+)\/graph$/.exec(u.pathname);
    if (!g) return f.http(m, url);
    f.calls.push(path);
    const json = at.graphs[decodeURIComponent(g[1]!)];
    return json ? { status: 200, json } : { status: 500, json: {} };
  };
  const path = o.path ?? file();
  const service = createMap({ state: () => at.stateRead?.() ?? Promise.resolve(at.state), http, path, home: '/home/someone', cardOf: o.cardOf ?? (() => undefined), now: () => at.now, deadlineMs: 60,
    ...(o.denied ? { denied: o.denied } : {}), ...(o.background ? { background: o.background } : {}) });
  return { ...f, at, path, service };
}
const mapOf = (r: MapRead): OpenRigMap => { if (!('map' in r)) throw new Error(`no map: ${r.error}`); return OpenRigMapSchema.parse(r.map); };
const read = async (s: ReturnType<typeof setup>) => mapOf(await s.service.read());
const task = (m: OpenRigMap, id: string) => m.tasks.find(x => x.id === id);

describe('#164 the map: teams and links', () => {
  it('names seats and link ends by their full session, with what the state says of them', async () => {
    const st = { ...RUNNING, rigs: [rig('ledge-dev', [node('pilot.lead', LEAD, { activity: 'running' }), { ...node('dev.back', BACK, { stopped: true }), model: 'claude-opus-5-6', attention: true } as never])] };
    const m = await read(setup({ state: st }));
    expect(m).toEqual({ at: NOW, tasks: [], teams: [{
      rig: 'ledge-dev', status: 'running',
      seats: [{ seat: LEAD, name: 'pilot.lead', runtime: 'claude-code', status: 'running', activity: 'running', stopped: false },
        { seat: BACK, name: 'dev.back', runtime: 'claude-code', model: 'claude-opus-5-6', status: 'running', activity: 'idle', stopped: true, attention: true }],
      links: [{ from: LEAD, to: BACK, kind: 'delegates_to' }, { from: BACK, to: LEAD, kind: 'escalates_to' }]
    }] });
  });

  it('the model an agent runs on, and beside it the saved one only when it is another', async () => {
    const nodes = [{ ...node('dev.back', BACK), model: 'claude-sonnet-5-6', runningModel: 'claude-opus-5-6' }, { ...node('dev.front', FRONT), model: 'claude-opus-5-6' }];
    const m = await read(setup({ state: { ...RUNNING, rigs: [rig('ledge-dev', nodes as never)] } }));
    expect(m.teams[0]!.seats.map(s => [s.model, s.savedModel])).toEqual([['claude-opus-5-6', 'claude-sonnet-5-6'], ['claude-opus-5-6', undefined]]);
  });

  it.each([
    ['fails', undefined], ['is not a graph', async () => ({ status: 200, json: { oops: true } })], ['hangs', hang], ['throws', async () => { throw new Error('reset'); }]
  ])('a graph that %s and was never read leaves its team without links, and the others whole', async (_n, answer) => {
    const m = await read(setup({ graphs: { 'ledge-dev': DEV_GRAPH }, answer: p => (p === '/api/rigs/kernel/graph' ? answer?.() : undefined), rows: [row('q1', LEAD, BACK, 'pending', '19:00')] }));
    expect(m.teams.map(x => [x.rig, x.seats.length, x.links.length])).toEqual([['kernel', 1, 0], ['ledge-dev', 4, 2]]);
    expect(m.tasks).toHaveLength(1);
  });
});

describe('#164 the map: the open tasks', () => {
  it('every open task of the machine, whatever its teams, and no ended one', async () => {
    const rows = [row('a', LEAD, BACK, 'pending', '19:00'), row('b', BACK, 'dev@gone', 'in-progress', '19:01'), row('c', PERSON, LEAD, 'blocked', '19:02', { blockedOn: 'a' }),
      row('d', LEAD, BACK, 'done', '19:03'), row('e', LEAD, BACK, 'handed-off', '19:03')];
    const m = await read(setup({ rows }));
    expect(m.tasks).toEqual([
      { id: 'a', title: 'titre a', from: LEAD, to: BACK, state: 'pending', since: Date.parse(t('19:00')) },
      { id: 'b', title: 'titre b', from: BACK, to: 'dev@gone', state: 'in-progress', since: Date.parse(t('19:01')) },
      { id: 'c', title: 'titre c', from: PERSON, to: LEAD, state: 'blocked', since: Date.parse(t('19:02')) }
    ]);
  });

  it('more tasks than OpenRig\'s own page', async () => {
    const m = await read(setup({ rows: Array.from({ length: 2500 }, (_, i) => row(`q${i}`, LEAD, BACK, 'pending', '19:00')) }));
    expect(m.tasks).toHaveLength(2500);
    expect(m.partial).toBeUndefined();
  });

  it('never a message\'s text, a path of the person\'s home nor a secret, on the wire or on disk', async () => {
    const s = setup({ rows: [row('q1', LEAD, BACK, 'pending', '19:00', { summary: null, body: 'BODY first line\nand more' }),
      row('q2', LEAD, BACK, 'pending', '19:00', { summary: 'Read /home/someone/notes with token=ghp_abcdefghijklmnopqrstuvwxyz0123456789', body: 'BODY', resolution: 'BODY', evidenceRef: '/home/someone/x' })] });
    const m = await read(s);
    expect(task(m, 'q1')!.title).toBe('q1');
    await s.service.settled();
    for (const said of [JSON.stringify(m), readFileSync(s.path, 'utf8')]) {
      expect(said).toContain('Read ~/notes');
      expect(said).not.toMatch(/BODY|someone|ghp_|secret-token/);
    }
  });

  it('hides a secret that the cut of a long title would have split', async () => {
    const m = await read(setup({ rows: [row('q1', LEAD, BACK, 'pending', '19:00', { summary: `${'word '.repeat(58)}ghp_abcdefghijklmnopqrstuvwxyz0123456789` })] }));
    expect(m.tasks[0]!.title).not.toContain('ghp_');
    expect(m.tasks[0]!.title.length).toBeLessThanOrEqual(300);
  });

  it('OpenRig\'s notice that a team is up is no task of its agents; another row it writes is', async () => {
    const rows = [row('qitem-roster-ready-0123456789abcdef0123', 'daemon@kernel', BACK, 'pending', '19:00', { tags: ['roster-ready', 'rig:rig1'] }), row('qitem-1', 'daemon@kernel', BACK, 'pending', '19:00', { tags: ['seat-move-work'] }),
      row('q1', LEAD, BACK, 'pending', '19:00', { tags: ['roster-ready'] })];
    expect((await read(setup({ rows }))).tasks.map(x => x.id)).toEqual(['qitem-1', 'q1']);
  });

  it('a card when the board has one; a sweep or a notice without a card is listed all the same', async () => {
    const rows = [row('q1', LEAD, BACK, 'pending', '19:00'), row('qitem-recovery-1', LEAD, BACK, 'in-progress', '10:00'), row('n1', LEAD, PERSON, 'pending', '19:00', { humanIntent: 'update' })];
    const m = await read(setup({ rows, cardOf: id => (id === 'q1' ? 'root' : undefined) }));
    expect(m.tasks.map(x => [x.id, x.card, x.kind])).toEqual([['q1', 'root', undefined], ['qitem-recovery-1', undefined, undefined], ['n1', undefined, undefined]]);
  });

  it('since when a task is in its state comes from its journal, read again only when the task moved', async () => {
    const q1 = row('q1', LEAD, BACK, 'blocked', '18:00', { tsUpdated: t('19:59'), blockedOn: 'other' });
    const s = setup({ rows: [q1], steps: { q1: [step('pending', '18:00', LEAD, 'created'), step('blocked', '18:30', BACK, 'waits'), step('blocked', '19:59', BACK, 'nudged')] } });
    expect(task(await read(s), 'q1')!.since).toBe(Date.parse(t('18:30')));
    await read(s);
    const journals = () => s.calls.filter(c => c.endsWith('/transitions')).length;
    expect(journals()).toBe(1);
    q1.tsUpdated = t('20:00');
    await read(s);
    expect(journals()).toBe(2);
  });

  it('journals that hang do not hold the map: the task\'s own date is given', async () => {
    const s = setup({ rows: Array.from({ length: 40 }, (_, i) => row(`q${i}`, LEAD, BACK, 'pending', '19:00')), answer: p => (p.endsWith('/transitions') ? hang() : undefined) });
    const from = Date.now(), m = await read(s);
    expect(Date.now() - from).toBeLessThan(1000);
    expect(m.tasks).toHaveLength(40);
    expect(m.tasks[39]!.since).toBe(Date.parse(t('19:00')));
    expect(s.calls.filter(c => c.endsWith('/transitions')).length).toBeLessThan(40);
  });
});

describe('#164 the map: what holds a task', () => {
  const kinds = (m: OpenRigMap) => Object.fromEntries(m.tasks.map(x => [x.id, x.kind]));

  it('held on something outside OpenRig, until its next look', async () => {
    const rows = [row('h1', LEAD, BACK, 'blocked', '19:00', { blockedOn: 'external:CI', waiting: { nextBackstop: { dueAt: t('21:00') } } }), row('h2', LEAD, BACK, 'blocked', '19:00', { blockedOn: 'auth:push' })];
    const m = await read(setup({ rows }));
    expect(task(m, 'h1')).toMatchObject({ kind: 'held', until: Date.parse(t('21:00')) });
    expect(task(m, 'h2')!.kind).toBe('held');
    expect(task(m, 'h2')!.until).toBeUndefined();
  });

  it('a question to the person: the ask itself, the task that waits on it since it was asked, and one parked on the person', async () => {
    const rows = [row('ask', LEAD, PERSON, 'pending', '19:30', { humanIntent: 'decision' }), row('w1', PERSON, LEAD, 'blocked', '18:00', { blockedOn: 'ask' }), row('w2', LEAD, BACK, 'blocked', '18:00', { blockedOn: PERSON }),
      row('news', LEAD, PERSON, 'pending', '19:00', { humanIntent: 'update' }), row('w3', LEAD, QA, 'blocked', '18:00', { blockedOn: 'news' })];
    const m = await read(setup({ rows }));
    expect(kinds(m)).toEqual({ ask: 'question', w1: 'question', w2: 'question', news: undefined, w3: undefined });
    expect(task(m, 'w1')!.since).toBe(Date.parse(t('19:30')));
  });

  it('a permission: the prompt OpenRig tells, its escalation with the task the seat works on, and a refusal of the auto mode', async () => {
    const rows = [
      row('p1', LEAD, QA, 'in-progress', '19:50', { waiting: { liveness: { needsInput: { count: 1, reason: 'permission prompt' } } } }),
      row('esc', BACK, PERSON, 'pending', '19:55', { humanIntent: 'decision', tags: ['runner-permission'] }),
      row('old', LEAD, BACK, 'in-progress', '19:00'), row('work', LEAD, BACK, 'in-progress', '19:52'), row('wait', LEAD, BACK, 'pending', '19:53'),
      row('d1', LEAD, FRONT, 'in-progress', '19:40')
    ];
    const denied = (seat: string) => (seat === FRONT ? { tool: 'Bash', text: 'rm', at: t('19:45') } : undefined);
    const m = await read(setup({ rows, denied }));
    expect(kinds(m)).toEqual({ p1: 'permission', esc: 'permission', old: 'stalled', work: 'permission', wait: undefined, d1: 'permission' });
    expect(task(m, 'd1')!.since).toBe(Date.parse(t('19:45')));
    expect(kinds(await read(setup({ rows: [row('d1', LEAD, FRONT, 'in-progress', '19:50')], denied })))).toEqual({ d1: undefined }); // it moved on since
  });

  it('a permission asked by an agent whose last task is on hold is on that task', async () => {
    const rows = [row('esc', BACK, PERSON, 'pending', '19:55', { humanIntent: 'decision', tags: ['runner-permission'] }),
      row('work', LEAD, BACK, 'in-progress', '19:40'), row('held', LEAD, BACK, 'blocked', '19:50', { claimedAt: t('19:45'), blockedOn: 'external:CI' })];
    expect(kinds(await read(setup({ rows })))).toEqual({ esc: 'permission', work: 'stalled', held: 'permission' });
    // A refusal of the auto mode is never on a task put on hold.
    const denied = (seat: string) => (seat === BACK ? { at: t('19:58') } : undefined);
    expect(kinds(await read(setup({ rows: rows.slice(1), denied: denied as never })))).toEqual({ work: 'permission', held: 'held' });
  });

  it('let go: begun, its agent at rest and nothing moved for 15 min; not while it works, in the background too, nor just after', async () => {
    const rows = [row('q1', LEAD, BACK, 'in-progress', '19:00', { waiting: { lastMeaningfulChange: { at: t('19:20') } } }), row('q2', LEAD, BACK, 'pending', '19:00', { claimedAt: t('19:00') }),
      row('q3', LEAD, BACK, 'pending', '19:00'), row('q4', LEAD, 'dev@gone', 'in-progress', '19:00')];
    const first = await read(setup({ rows }));
    expect(kinds(first)).toEqual({ q1: 'stalled', q2: 'stalled', q3: undefined, q4: undefined });
    expect(task(first, 'q1')!.since).toBe(Date.parse(t('19:20')));
    expect(kinds(await read(setup({ rows, background: seat => seat === BACK })))).toMatchObject({ q1: undefined });
    // Seen at work between two reads of the map, by whoever else read the state.
    const s = setup({ rows });
    s.at.now = NOW - 60_000;
    s.service.saw({ ...RUNNING, rigs: [rig('ledge-dev', [node('dev.back', BACK, { activity: 'running' })])] });
    s.at.now = NOW;
    expect(kinds(await read(s))).toMatchObject({ q1: undefined });
    s.at.now = NOW + 15 * 60_000;
    expect(kinds(await read(s))).toMatchObject({ q1: 'stalled' });
  });
});

describe('#164 the last map', () => {
  const rows = [row('q1', LEAD, BACK, 'pending', '19:00')];

  it('is kept 0600 and given back, dated and stale, once OpenRig is stopped, by a later Ledge too', async () => {
    const s = setup({ rows });
    const live = await read(s);
    expect(live.stale).toBeUndefined();
    await s.service.settled();
    if (!isWindows) expect(statSync(s.path).mode & 0o777).toBe(0o600);
    s.at.state = STOPPED; s.at.now = NOW + 60_000;
    expect(await read(s)).toEqual({ ...live, stale: true });
    s.at.state = { ...STOPPED, daemon: { state: 'stale' } };
    expect(await read(s)).toEqual({ ...live, stale: true });
    expect(await read(setup({ path: s.path, state: STOPPED }))).toEqual({ ...live, stale: true });
  });

  it('is never given when OpenRig is merely unreadable: the answer says so', async () => {
    const s = setup({ rows });
    await read(s);
    s.at.state = { ...RUNNING, daemon: { state: 'unknown' } };
    expect(await s.service.read()).toEqual({ error: 'unreachable' });
    s.at.state = RUNNING;
    for (const answer of [async () => ({ status: 503, json: {} }), hang]) {
      s.at.answer = p => (p.startsWith('/api/queue/list') ? answer() : undefined);
      expect(await s.service.read()).toEqual({ error: 'unreachable' });
    }
    s.at.answer = undefined;
    for (const read of [hang, async () => { throw new Error('rig'); }]) {
      s.at.stateRead = read;
      expect(await s.service.read()).toEqual({ error: 'unreachable' });
    }
    s.at.stateRead = undefined; s.at.state = STOPPED;
    expect((await read(s)).tasks).toHaveLength(1);
  });

  it('without a kept map says stopped, an unreadable file included; without OpenRig says absent', async () => {
    const s = setup({ state: STOPPED });
    expect(await s.service.read()).toEqual({ error: 'stopped' });
    const path = join(mkdtempSync(join(tmpdir(), 'ledge-map-')), 'last-map.json');
    dirs.push(join(path, '..'));
    for (const text of ['{ half', '{"at":"yesterday"}']) { writeFileSync(path, text); expect(await setup({ path, state: STOPPED }).service.read()).toEqual({ error: 'stopped' }); }
    expect(await setup({ state: { ...STOPPED, installed: false } }).service.read()).toEqual({ error: 'absent' });
  });

  it('keeps a team\'s links when its graph alone could not be read', async () => {
    const s = setup({ rows });
    const live = await read(s);
    s.at.graphs = {};
    expect((await read(s)).teams).toEqual(live.teams);
    s.at.answer = p => (p.endsWith('/graph') ? hang() : undefined);
    expect((await read(s)).teams).toEqual(live.teams);
    s.at.state = STOPPED;
    expect((await read(s)).teams).toEqual(live.teams);
  });

  it('seats that could not be read are not teams without agents: unreachable, unless OpenRig says none was ever launched', async () => {
    const nodes = (json: unknown, status = 200) => (p: string) => (p.startsWith('/api/rigs/ledge-dev/nodes') ? Promise.resolve({ status, json }) : undefined);
    const s = setup({ rows });
    const live = await read(s);
    s.at.state = { ...RUNNING, rigs: RUNNING.rigs.map(r => (r.name === 'ledge-dev' ? { ...r, nodes: [] } : r)) };
    for (const answer of [nodes([{ logicalId: 'dev.back', canonicalSessionName: BACK }]), nodes({}, 503), nodes([])]) { s.at.answer = answer; expect(await s.service.read()).toEqual({ error: 'unreachable' }); }
    s.at.state = STOPPED;
    expect(await read(s)).toEqual({ ...live, stale: true });
    const fresh = setup({ rows, state: { ...RUNNING, rigs: [{ ...rig('ledge-dev', []), seats: 1 }] }, answer: nodes([{ logicalId: 'dev.back', canonicalSessionName: null }]) });
    expect((await read(fresh)).teams).toMatchObject([{ rig: 'ledge-dev', seats: [] }]);
  });

  it('no team is an empty map only when OpenRig says it has none', async () => {
    const none = { ...RUNNING, rigs: [] };
    const ps = (json: unknown, status = 200) => (p: string) => (p === '/api/ps' ? Promise.resolve({ status, json }) : undefined);
    const s = setup({ rows });
    await read(s);
    s.at.state = none;
    for (const answer of [ps([{ name: 'ledge-dev' }]), ps({}, 503)]) { s.at.answer = answer; expect(await s.service.read()).toEqual({ error: 'unreachable' }); }
    s.at.answer = ps([{ name: 'old', isArchived: true }]);
    expect((await read(s)).teams).toEqual([]);
  });

  it('is written again only when something changed', async () => {
    const s = setup({ rows });
    await read(s); await s.service.settled();
    const first = readFileSync(s.path, 'utf8');
    s.at.now = NOW + 4_000; await read(s); await s.service.settled();
    expect(readFileSync(s.path, 'utf8')).toBe(first);
    s.at.now = NOW + 90_000; await read(s); await s.service.settled();
    expect(JSON.parse(readFileSync(s.path, 'utf8')).at).toBe(NOW + 90_000);
  });

  it('a disk that cannot be written does not hold the map back', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ledge-map-')); dirs.push(dir);
    writeFileSync(join(dir, 'file'), '');
    const s = setup({ rows, path: join(dir, 'file', 'last-map.json') });
    expect((await read(s)).tasks).toHaveLength(1);
    await s.service.settled();
    s.at.state = STOPPED;
    expect((await read(s)).stale).toBe(true);
  });
});

describe('#164 the map: a cheap read', () => {
  it('simultaneous asks share one read, and the next one is new', async () => {
    const s = setup({ rows: [row('q1', LEAD, BACK, 'pending', '19:00')] });
    const [a, b] = await Promise.all([s.service.read(), s.service.read()]);
    expect(a).toBe(b);
    const lists = () => s.calls.filter(c => c.startsWith('/api/queue/list')).length;
    expect(lists()).toBe(1);
    await s.service.read();
    expect(lists()).toBe(2);
  });
});
