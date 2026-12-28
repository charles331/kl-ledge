import { describe, it, expect, vi } from 'vitest';
import { OpenRigAnsweredSchema, OpenRigAsksChangedSchema, parseClientMessage, type OpenRigState } from '@ledge/protocol';
import { answerError, answerOf, attentionRef, createHumanChannel, samePerson, seatParts, toAsk, type HumanList, type RigHttp, type RigSse } from '../src/daemon/openrigHuman.js';
import type { RigRun } from '../src/daemon/openrig.js';

// Shapes read from OpenRig 0.7.7 on 2026-11-02 (GET /api/attention, GET /api/queue/<id>), trimmed to what Ledge reads.
const RUNNING: OpenRigState = { installed: true, daemon: { state: 'running', port: 7433 }, kernel: { state: 'ready' }, rigs: [], at: '' };
const BASE = 'http://127.0.0.1:7433';
const ASK = {
  qitemId: 'qitem-1', sourceSession: 'dev-review@starter', destinationSession: 'ledge@external', state: 'pending', priority: 'routine',
  tags: ['human-alert'], body: 'Question de test.\nDeuxième ligne.', summary: 'Choisir une couleur', humanIntent: 'decision', humanDetail: null,
  evidenceRef: '/tmp/evidence.md', tsCreated: '2026-11-02T19:00:00.000Z', tsUpdated: '2026-11-02T19:01:00.000Z',
  humanQuestions: [
    { id: 'couleur', question: 'Quelle couleur ?', options: [{ id: 'bleu', label: 'Bleu', recommended: true }, { id: 'vert', label: 'Vert' }] },
    { id: 'taille', question: 'Quelle taille ?', options: [{ id: 's', label: 'S' }, { id: 'm', label: 'M' }] }
  ],
  humanAnswers: { couleur: 'bleu' }
};
const NEWS = { qitemId: 'qitem-2', sourceSession: 'design-ux@ledge-dev', destinationSession: 'ledge@external', state: 'pending', priority: 'urgent', tags: null,
  body: 'La maquette est prête.', summary: null, humanIntent: 'update', tsCreated: '2026-11-02T18:00:00.000Z', tsUpdated: '2026-11-02T18:00:00.000Z' };
const PARKED = { qitemId: 'qitem-3', sourceSession: 'pilot-lead@ledge-dev', destinationSession: 'dev-back@ledge-dev', state: 'blocked', blockedOn: 'ledge@external',
  priority: 'routine', body: 'Push autorisé ?', summary: 'Push de feat/x', tsCreated: '2026-11-02T17:00:00.000Z', tsUpdated: '2026-11-02T19:30:00.000Z' };
const ATTENTION = {
  perspective: { actingAs: { person: 'ledge@external', authority: 'primary-user' } },
  items: [
    { id: 'queue:qitem-1', kind: 'action', answer: { verb: 'answer', actorSession: 'ledge@external' }, at: ASK.tsUpdated },
    { id: 'queue-update:qitem-2', kind: 'update', at: NEWS.tsUpdated },
    { id: 'queue:qitem-3', kind: 'action', answer: { verb: 'resolve', actorSession: 'ledge@external' }, at: PARKED.tsUpdated },
    { id: 'proof:something', kind: 'action' }
  ]
};
const HUMANS = { ok: true, humans: [{ entityId: 'ledge', displayName: 'Ledge', address: 'ledge@external', deliveryReadiness: { ready: false } }] };

function fake(over: { rows?: Record<string, unknown>; attention?: unknown; detail?: (id: string) => { status: number; json: unknown } | undefined; post?: (body: Record<string, unknown>) => { status: number; json: unknown } } = {}) {
  const rows: Record<string, unknown> = over.rows ?? { 'qitem-1': ASK, 'qitem-2': NEWS, 'qitem-3': PARKED };
  const calls: Array<{ method: string; url: string; body?: unknown }> = [];
  const http: RigHttp = async (method, url, body) => {
    calls.push({ method, url, body });
    if (method === 'POST') return over.post?.(body as Record<string, unknown>) ?? { status: 200, json: {} };
    if (url === `${BASE}/api/attention?view=default`) return { status: 200, json: over.attention ?? ATTENTION };
    if (url.startsWith(`${BASE}/api/attention`)) return { status: 400, json: { error: 'this test serves the default view only' } };
    const id = decodeURIComponent(url.slice(`${BASE}/api/queue/`.length));
    const d = over.detail?.(id);
    if (d) return d;
    return rows[id] ? { status: 200, json: rows[id] } : { status: 404, json: { error: 'qitem_not_found' } };
  };
  const run: RigRun = async () => ({ code: 0, stdout: JSON.stringify(HUMANS), stderr: '' });
  return { http, run, calls, rows };
}

describe('« À toi » reading', () => {
  it('reads asks, news and rows parked on the person, with the channel, the pressing first then the most recent', async () => {
    const f = fake();
    const h = createHumanChannel({ state: async () => RUNNING, run: f.run, http: f.http });
    const l = await h.list();
    expect(OpenRigAsksChangedSchema.parse({ type: 'openrig.asksChanged', ...l })).toBeTruthy();
    expect(l.channel).toEqual({ state: 'ready', person: { address: 'ledge@external', name: 'Ledge' }, slack: false });
    // qitem-2 is urgent (and the oldest): it comes first.
    expect(l.asks.map(a => [a.id, a.kind])).toEqual([['qitem-2', 'update'], ['qitem-3', 'parked'], ['qitem-1', 'decision']]);
    const ask = l.asks.find(a => a.id === 'qitem-1')!;
    expect(ask).toMatchObject({ alert: true, from: { seat: 'dev-review@starter', rig: 'starter', role: 'dev.review' }, summary: 'Choisir une couleur', evidenceRef: '/tmp/evidence.md', bodyTruncated: false });
    expect(ask.questions).toEqual([
      { id: 'couleur', question: 'Quelle couleur ?', options: [{ id: 'bleu', label: 'Bleu', recommended: true }, { id: 'vert', label: 'Vert', recommended: false }], answer: { kind: 'option', id: 'bleu' } },
      { id: 'taille', question: 'Quelle taille ?', options: [{ id: 's', label: 'S', recommended: false }, { id: 'm', label: 'M', recommended: false }], answer: null }
    ]);
    // A piece of news without a summary takes its first line; a parked row comes from its owner.
    expect(l.asks.find(a => a.id === 'qitem-2')).toMatchObject({ summary: 'La maquette est prête.', priority: 'urgent', alert: false });
    expect(l.asks.find(a => a.id === 'qitem-3')!.from.seat).toBe('dev-back@ledge-dev');
  });

  it('a row OpenRig cannot read stays open, from what was known or from the attention item, and the list says it is partial', async () => {
    let failing = false;
    const f = fake({ detail: id => (failing && id === 'qitem-1' ? { status: 503, json: {} } : undefined) });
    const h = createHumanChannel({ state: async () => RUNNING, run: f.run, http: f.http });
    expect((await h.list()).partial).toBeUndefined();
    failing = true;
    ATTENTION.items[0]!.at = '2026-11-02T19:59:00.000Z'; // the row changed, so it is read again, and that read fails
    try {
      const l = await h.list();
      expect(l.partial).toBe(true);
      expect(l.channel.state).toBe('ready');
      expect(l.asks.find(a => a.id === 'qitem-1')).toMatchObject({ body: ASK.body, bodyTruncated: false });
      // Never read before: built from the attention item.
      const g = fake({ detail: id => (id === 'qitem-1' ? { status: 503, json: {} } : undefined),
        attention: { ...ATTENTION, items: [{ ...ATTENTION.items[0], asker: 'dev-review@starter', summary: 'Choisir une couleur', urgency: 'urgent', humanQuestions: ASK.humanQuestions, humanAnswers: {} }] } });
      const fresh = await createHumanChannel({ state: async () => RUNNING, run: g.run, http: g.http }).list();
      expect(fresh.partial).toBe(true);
      expect(fresh.asks[0]).toMatchObject({ id: 'qitem-1', summary: 'Choisir une couleur', body: 'Choisir une couleur', bodyTruncated: true, priority: 'urgent', from: { seat: 'dev-review@starter' } });
      expect(fresh.asks[0]!.questions.map(q => q.id)).toEqual(['couleur', 'taille']);
    } finally { ATTENTION.items[0]!.at = ASK.tsUpdated; }
  });

  it('a row OpenRig no longer has is settled; one a partial source leaves out is kept', async () => {
    const f = fake();
    const without1 = { ...ATTENTION, items: ATTENTION.items.filter(i => i.id !== 'queue:qitem-1') };
    // OpenRig could not read its queue fully: a row it leaves out is not settled.
    let calls = 0;
    const both = createHumanChannel({ state: async () => RUNNING, run: f.run, http: async (m, u, b) => {
      if (u.endsWith('/api/attention?view=default')) return { status: 200, json: calls++ === 0 ? ATTENTION : { ...without1, sources: [{ source: 'queue', state: 'partial' }] } };
      return f.http(m, u, b);
    } });
    await both.list();
    const kept = await both.list();
    expect(kept.partial).toBe(true);
    expect(kept.asks.map(a => a.id)).toContain('qitem-1');
    // A complete read without it: settled.
    let calls2 = 0;
    const settled = createHumanChannel({ state: async () => RUNNING, run: f.run, http: async (m, u, b) =>
      (u.endsWith('/api/attention?view=default') ? { status: 200, json: calls2++ === 0 ? ATTENTION : without1 } : f.http(m, u, b)) });
    await settled.list();
    expect((await settled.list()).asks.map(a => a.id)).not.toContain('qitem-1');
    // Listed but gone from the queue (404): settled too.
    const gone = fake({ detail: id => (id === 'qitem-1' ? { status: 404, json: { error: 'qitem_not_found' } } : undefined) });
    const g = await createHumanChannel({ state: async () => RUNNING, run: gone.run, http: gone.http }).list();
    expect(g.asks.map(a => a.id)).not.toContain('qitem-1');
    expect(g.partial).toBeUndefined();
  });

  it('an ask kept from the last full read, not brought back since, says since when (« peut-être réglée »); a full read clears it', async () => {
    const f = fake();
    const without1 = { ...ATTENTION, items: ATTENTION.items.filter(i => i.id !== 'queue:qitem-1') };
    let t = Date.parse('2026-12-28T07:12:00.000Z'), attention: unknown = ATTENTION, up = true;
    const h = createHumanChannel({ state: async () => RUNNING, run: f.run, now: () => t, http: async (m, u, b) => {
      if (!up) return { status: 0, json: undefined };
      if (u.endsWith('/api/attention?view=default')) return { status: 200, json: attention };
      return f.http(m, u, b);
    } });
    const first = await h.list();
    expect(first.asks.find(a => a.id === 'qitem-1')?.keptSince).toBeUndefined();
    // A partial read leaves qitem-1 out: kept, marked with the full read's time; the asks it listed are not marked.
    t += 30 * 60_000; attention = { ...without1, sources: [{ source: 'queue', state: 'partial' }] };
    const partial = await h.list();
    expect(partial.asks.find(a => a.id === 'qitem-1')?.keptSince).toBe('2026-12-28T07:12:00.000Z');
    expect(partial.asks.filter(a => a.id !== 'qitem-1').every(a => a.keptSince === undefined)).toBe(true);
    // OpenRig not answering at all: every ask known is kept, each since the last read that listed it.
    up = false; t += 60_000;
    const down = await h.list();
    expect(down.asks.length).toBeGreaterThan(1);
    for (const a of down.asks) expect(a.keptSince, a.id).toBe(a.id === 'qitem-1' ? '2026-12-28T07:12:00.000Z' : '2026-12-28T07:42:00.000Z');
    // Listed again by a full read: no mark.
    up = true; attention = ATTENTION; t += 60_000;
    const again = await h.list();
    expect(again.partial).toBeUndefined();
    expect(again.asks.every(a => a.keptSince === undefined)).toBe(true);
  });

  it('« pas revue depuis » is when a read last listed the ask, a partial one included; one listed whose row cannot be read is not marked', async () => {
    const without1 = { ...ATTENTION, items: ATTENTION.items.filter(i => i.id !== 'queue:qitem-1') };
    // Each listing moves qitem-1's time, so its row is read again (a row unchanged is taken from the cache, never re-read).
    const listing = (at: string, partial: boolean) => ({ ...ATTENTION, items: ATTENTION.items.map(i => (i.id === 'queue:qitem-1' ? { ...i, at } : i)),
      ...(partial ? { sources: [{ source: 'queue', state: 'partial' }] } : {}) });
    const PARTIAL_WITHOUT1 = { ...without1, sources: [{ source: 'queue', state: 'partial' }] };
    let t = Date.parse('2026-12-28T07:12:00.000Z'), attention: unknown = without1, rowDown = false, rowReads = 0;
    const f = fake({ detail: id => { if (id !== 'qitem-1') return undefined; rowReads++; return rowDown ? { status: 500, json: {} } : undefined; } });
    const h = createHumanChannel({ state: async () => RUNNING, run: f.run, now: () => t, http: async (m, u, b) =>
      (u.endsWith('/api/attention?view=default') ? { status: 200, json: attention } : f.http(m, u, b)) });
    const one = async () => (await h.list()).asks.find(a => a.id === 'qitem-1');
    // A full read without qitem-1, then a partial one that lists it: listed, no mark.
    await h.list();
    t = Date.parse('2026-12-28T07:30:00.000Z'); attention = listing('2026-12-28T07:30:00.000Z', true);
    expect((await one())?.keptSince).toBeUndefined();
    // A partial read leaves it out: not seen since 07:30, the last read that listed it, not since the older full read (07:12).
    t = Date.parse('2026-12-28T07:42:00.000Z'); attention = PARTIAL_WITHOUT1;
    expect((await one())?.keptSince).toBe('2026-12-28T07:30:00.000Z');
    // Listed again with its row unreadable: OpenRig says it is open, so the mark goes although the row was not read.
    t = Date.parse('2026-12-28T07:50:00.000Z'); rowDown = true; attention = listing('2026-12-28T07:50:00.000Z', false);
    const before = rowReads;
    const unread = await h.list();
    expect(rowReads).toBeGreaterThan(before);
    expect(unread.partial).toBe(true);
    expect(unread.asks.find(a => a.id === 'qitem-1')?.keptSince).toBeUndefined();
  });

  it('OpenRig unreachable keeps the asks known, partial; stopped clears them', async () => {
    let up = true, running = true;
    const f = fake();
    const h = createHumanChannel({ state: async () => (running ? RUNNING : { ...RUNNING, daemon: { state: 'stopped' } }), run: f.run,
      http: async (m, u, b) => (up ? f.http(m, u, b) : { status: 0, json: undefined }) });
    await h.list();
    up = false;
    const l = await h.list();
    expect(l).toMatchObject({ channel: { state: 'unreachable' }, partial: true });
    expect(l.asks).toHaveLength(3);
    running = false;
    expect(await h.list()).toEqual({ channel: { state: 'openrig_stopped', person: null, slack: false }, asks: [] });
  });

  it('reads the default person\'s view only; several people and no default show nothing and say so', async () => {
    const f = fake();
    await createHumanChannel({ state: async () => RUNNING, run: f.run, http: f.http }).list();
    expect(f.calls.filter(c => c.url.includes('/api/attention')).map(c => c.url)).toEqual([`${BASE}/api/attention?view=default`]);
    const g = fake({ attention: { perspective: { viewing: null, basis: 'all', defaultSource: 'none', actingAs: { person: null, authority: 'primary-user' } }, items: ATTENTION.items } });
    const l = await createHumanChannel({ state: async () => RUNNING, run: g.run, http: g.http }).list();
    expect(l.channel.state).toBe('no_default');
    expect(l.asks).toEqual([]);
  });

  it('a change of default person forgets the asks known for the previous one, even on a partial read', async () => {
    const f = fake();
    let bob = false;
    const h = createHumanChannel({ state: async () => RUNNING, run: f.run, http: async (m, u, b) => {
      if (!u.endsWith('/api/attention?view=default')) return f.http(m, u, b);
      return bob
        ? { status: 200, json: { perspective: { viewing: 'bob@external', basis: 'default', actingAs: { person: 'bob@external', authority: 'primary-user' } }, items: [], sources: [{ source: 'queue', state: 'unavailable' }] } }
        : { status: 200, json: ATTENTION };
    } });
    expect((await h.list()).asks).toHaveLength(3);
    bob = true;
    const l = await h.list();
    expect(l.channel.person?.address).toBe('bob@external');
    expect(l.asks).toEqual([]);
    expect(l.partial).toBe(true);
  });

  it('reads one at a time: a second read starts once the first has ended', async () => {
    const f = fake();
    let inFlight = 0, most = 0;
    const h = createHumanChannel({ state: async () => RUNNING, run: f.run, http: async (m, u, b) => {
      if (!u.endsWith('/api/attention?view=default')) return f.http(m, u, b);
      inFlight++; most = Math.max(most, inFlight);
      await new Promise(r => setTimeout(r, 20));
      inFlight--;
      return f.http(m, u, b);
    } });
    const [a, b] = await Promise.all([h.list(), h.list()]);
    expect(most).toBe(1);
    expect(a.asks).toHaveLength(3);
    expect(b.asks).toHaveLength(3);
  });

  it('reads a typed reply as the person\'s words, apart from an option, and never an inherited key', () => {
    expect(answerOf({ couleur: 'bleu' }, 'couleur')).toEqual({ kind: 'option', id: 'bleu' });
    expect(answerOf({ couleur: { kind: 'typed-reply', text: 'Plutôt vert', unansweredCount: 1 } }, 'couleur')).toEqual({ kind: 'words', text: 'Plutôt vert' });
    expect(answerOf({}, 'constructor')).toBeNull();
    expect(answerOf({ couleur: { kind: 'other' } }, 'couleur')).toBeNull();
    const a = toAsk({ ...ASK, humanAnswers: { couleur: { kind: 'typed-reply', text: 'Plutôt vert', unansweredCount: 1 } } }, 'decision')!;
    expect(a.questions.map(q => q.answer)).toEqual([{ kind: 'words', text: 'Plutôt vert' }, null]);
  });

  it('an OpenRig state Ledge could not read is not a stop: the asks known stay, partial, and nothing is answered', async () => {
    const f = fake();
    let st: OpenRigState = RUNNING;
    const h = createHumanChannel({ state: async () => st, run: f.run, http: f.http });
    await h.list();
    st = { ...RUNNING, daemon: { state: 'unknown' } };
    const l = await h.list();
    expect(l).toMatchObject({ channel: { state: 'unreachable', message: "OpenRig's state is unknown" }, partial: true });
    expect(l.asks).toHaveLength(3);
    expect(await h.answer('qitem-1', { kind: 'words', text: 'x' })).toMatchObject({ ok: false, error: 'unreachable' });
    expect(f.calls.some(c => c.method === 'POST')).toBe(false);
    st = { ...RUNNING, daemon: { state: 'stopped' } };
    expect((await h.list()).asks).toEqual([]);
  });

  it('a 200 Ledge cannot read keeps what was known, partial: attention and a row alike', async () => {
    const f = fake();
    let garbled: 'none' | 'attention' | 'row' = 'none';
    const h = createHumanChannel({ state: async () => RUNNING, run: f.run, http: async (m, u, b) => {
      if (garbled === 'attention' && u.includes('/api/attention')) return { status: 200, json: { items: 'nope' } };
      if (garbled === 'row' && u.endsWith('/api/queue/qitem-1')) return { status: 200, json: { qitemId: 'qitem-1' } };
      return f.http(m, u, b);
    } });
    await h.list();
    garbled = 'attention';
    expect(await h.list()).toMatchObject({ channel: { state: 'unreachable', message: 'attention answered something Ledge cannot read' }, partial: true });
    garbled = 'row';
    ATTENTION.items[0]!.at = '2026-11-02T19:59:00.000Z';
    try {
      const l = await h.list();
      expect(l.partial).toBe(true);
      expect(l.asks.find(a => a.id === 'qitem-1')!.body).toBe(ASK.body);
    } finally { ATTENTION.items[0]!.at = ASK.tsUpdated; }
  });

  it('a choice OpenRig records without moving the row\'s time is read: attention\'s answers are part of the cache key', async () => {
    const f = fake();
    const item = ATTENTION.items[0] as Record<string, unknown>;
    item.humanAnswers = { couleur: 'bleu' };
    try {
      const h = createHumanChannel({ state: async () => RUNNING, run: f.run, http: f.http });
      const first = await h.list();
      expect(first.asks.find(a => a.id === 'qitem-1')!.questions[1]!.answer).toBeNull();
      // OpenRig records « taille » (from Slack, another window, the TUI): humanAnswers changes, tsUpdated does not.
      f.rows['qitem-1'] = { ...ASK, humanAnswers: { couleur: 'bleu', taille: 'm' } };
      item.humanAnswers = { couleur: 'bleu', taille: 'm' };
      const second = await h.list();
      expect(second.asks.find(a => a.id === 'qitem-1')!.questions[1]!.answer).toEqual({ kind: 'option', id: 'm' });
      // A fresh reader (another window asking, a remount) gets the same, from the same daemon.
      expect((await h.list()).asks.find(a => a.id === 'qitem-1')!.questions[1]!.answer).toEqual({ kind: 'option', id: 'm' });
    } finally { delete item.humanAnswers; f.rows['qitem-1'] = ASK; }
  });

  it('after answering from here the row is read afresh, even if attention showed nothing new yet', async () => {
    const f = fake({ post: () => ({ status: 200, json: { verb: 'answer', qitemId: 'qitem-1', answer: { outcome: 'recorded', unanswered: ['Quelle taille ?'] } } }) });
    const h = createHumanChannel({ state: async () => RUNNING, run: f.run, http: f.http });
    await h.list();
    await h.answer('qitem-1', { kind: 'choice', questionId: 'couleur', optionId: 'vert' });
    f.rows['qitem-1'] = { ...ASK, humanAnswers: { couleur: 'vert' } };
    try {
      expect((await h.list()).asks.find(a => a.id === 'qitem-1')!.questions[0]!.answer).toEqual({ kind: 'option', id: 'vert' });
    } finally { f.rows['qitem-1'] = ASK; }
  });

  it('reads a row again only when it changed', async () => {
    const f = fake();
    const h = createHumanChannel({ state: async () => RUNNING, run: f.run, http: f.http });
    await h.list(); await h.list();
    expect(f.calls.filter(c => c.url.endsWith('/api/queue/qitem-1'))).toHaveLength(1);
  });

  it('says why nothing can reach the person', async () => {
    const f = fake({ attention: { items: [] } });
    const stopped = createHumanChannel({ state: async () => ({ ...RUNNING, daemon: { state: 'stopped' } }), run: f.run, http: f.http });
    expect((await stopped.list()).channel.state).toBe('openrig_stopped');
    // `stale` is OpenRig's own confirmed stop: its daemon record names a PID that no longer runs (« Daemon not running. »).
    const stale = createHumanChannel({ state: async () => ({ ...RUNNING, daemon: { state: 'stale', message: 'Daemon not running.' } }), run: f.run, http: f.http });
    expect((await stale.list()).channel).toEqual({ state: 'openrig_stopped', person: null, slack: false });
    const absent = createHumanChannel({ state: async () => ({ ...RUNNING, installed: false }), run: f.run, http: f.http });
    expect((await absent.list()).channel.state).toBe('not_installed');
    // No person registered: OpenRig's Feed has no perspective at all.
    expect((await createHumanChannel({ state: async () => RUNNING, run: f.run, http: f.http }).list()).channel).toEqual({ state: 'no_person', person: null, slack: false });
    const down = createHumanChannel({ state: async () => RUNNING, run: f.run, http: async () => ({ status: 0, json: undefined }) });
    expect((await down.list()).channel).toMatchObject({ state: 'unreachable', person: null });
  });

  it('cuts a long text and says so', () => {
    const a = toAsk({ ...ASK, body: 'x'.repeat(20_000) }, 'decision')!;
    expect(a.body).toHaveLength(16_000);
    expect(a.bodyTruncated).toBe(true);
  });

  it('names a seat by rig and role', () => {
    expect(seatParts('pilot-lead@ledge-dev')).toEqual({ rig: 'ledge-dev', role: 'pilot.lead' });
    expect(seatParts('dev-build-2@starter')).toEqual({ rig: 'starter', role: 'dev.build-2' });
    expect(seatParts('ledge@external')).toEqual({ rig: 'external', role: null });
    expect(attentionRef({ id: 'mission:x' })).toBeNull();
  });

  it('pushes the list when an OpenRig queue event comes, not on activity noise', async () => {
    vi.useFakeTimers();
    try {
      const f = fake();
      let emit: ((id: string | null, data: unknown) => void) | null = null;
      const urls: Array<[string, string | null]> = [];
      const sse: RigSse = (url, last, onEvent, signal) => { urls.push([url, last]); emit = onEvent; return new Promise(res => signal.addEventListener('abort', () => res())); };
      const h = createHumanChannel({ state: async () => RUNNING, run: f.run, http: f.http, sse, debounceMs: 100, pollMs: 1e9 });
      const seen: HumanList[] = [];
      h.start(l => seen.push(l));
      await vi.advanceTimersByTimeAsync(50);
      expect(seen).toHaveLength(1);
      expect(urls[0]).toEqual([`${BASE}/api/events?replay=0`, null]);
      f.rows['qitem-1'] = { ...ASK, tsUpdated: '2026-11-02T19:59:00.000Z', humanAnswers: { couleur: 'bleu', taille: 'm' } };
      emit!('41', { type: 'agent.activity' });
      await vi.advanceTimersByTimeAsync(500);
      expect(seen).toHaveLength(1);
      // The attention feed's own time moves with the row.
      ATTENTION.items[0]!.at = '2026-11-02T19:59:00.000Z';
      emit!('42', { type: 'queue.updated' });
      emit!('43', { type: 'mission_control.action_executed' });
      await vi.advanceTimersByTimeAsync(500);
      expect(seen).toHaveLength(2);
      expect(seen[1]!.asks.find(a => a.id === 'qitem-1')!.questions[1]!.answer).toEqual({ kind: 'option', id: 'm' });
      h.stop();
    } finally { ATTENTION.items[0]!.at = ASK.tsUpdated; vi.useRealTimers(); }
  });
});

describe('« À toi » answering', () => {
  const answering = (post: (body: Record<string, unknown>) => { status: number; json: unknown }) => {
    const f = fake({ post });
    return { f, h: createHumanChannel({ state: async () => RUNNING, run: f.run, http: f.http }) };
  };

  it('a button is OpenRig\'s answer verb, as the primary user, and says what still waits', async () => {
    const { f, h } = answering(() => ({ status: 200, json: { verb: 'answer', qitemId: 'qitem-1', answer: { outcome: 'recorded', unanswered: ['Quelle taille ?'] }, createdQitemId: null } }));
    const r = await h.answer('qitem-1', { kind: 'choice', questionId: 'couleur', optionId: 'bleu' });
    expect(OpenRigAnsweredSchema.parse({ type: 'openrig.answered', requestId: 'r', ...r })).toBeTruthy();
    expect(r).toEqual({ qitemId: 'qitem-1', ok: true, outcome: 'recorded', remaining: ['taille'] });
    expect(f.calls.find(c => c.method === 'POST')).toEqual({ method: 'POST', url: `${BASE}/api/mission-control/action`,
      body: { verb: 'answer', questionId: 'couleur', optionId: 'bleu', qitemId: 'qitem-1', actorSession: 'ledge@external', authority: 'primary-user', auditNotes: { client: 'ledge' } } });
  });

  it('what still waits comes from OpenRig\'s answer and the row read before, never from a second read; unknown stays unknown', async () => {
    let after = false;
    const f = fake({ detail: id => (after && id === 'qitem-1' ? { status: 503, json: {} } : undefined),
      post: () => { after = true; return { status: 200, json: { verb: 'answer', qitemId: 'qitem-1', answer: { outcome: 'recorded', unanswered: ['Quelle taille ?'] } } }; } });
    const h = createHumanChannel({ state: async () => RUNNING, run: f.run, http: f.http });
    expect(await h.answer('qitem-1', { kind: 'choice', questionId: 'couleur', optionId: 'bleu' })).toEqual({ qitemId: 'qitem-1', ok: true, outcome: 'recorded', remaining: ['taille'] });
    // Nothing is read after the answer went (the reads before it check the row and who the person is).
    expect(f.calls.slice(f.calls.findIndex(c => c.method === 'POST') + 1)).toEqual([]);
    const g = fake({ post: () => ({ status: 200, json: { verb: 'answer', qitemId: 'qitem-1', answer: { outcome: 'recorded', unanswered: ['Une question que la ligne ne porte pas'] } } }) });
    const r = await createHumanChannel({ state: async () => RUNNING, run: g.run, http: g.http }).answer('qitem-1', { kind: 'choice', questionId: 'couleur', optionId: 'bleu' });
    expect(r).toEqual({ qitemId: 'qitem-1', ok: true, outcome: 'recorded' });
  });

  it('the last answer goes back to the seat: answered, with the reply row', async () => {
    const { f, h } = answering(() => ({ status: 200, json: { verb: 'answer', qitemId: 'qitem-1', answer: { outcome: 'answered', unanswered: [] }, createdQitemId: 'qitem-reply' } }));
    expect(await h.answer('qitem-1', { kind: 'words', text: 'Plutôt vert' })).toEqual({ qitemId: 'qitem-1', ok: true, outcome: 'answered', replyId: 'qitem-reply' });
    expect(f.calls.find(c => c.method === 'POST')!.body).toMatchObject({ verb: 'answer', decision: 'Plutôt vert' });
  });

  it('a second send is « already », nothing new', async () => {
    const { h } = answering(() => ({ status: 200, json: { verb: 'answer', qitemId: 'qitem-1', answer: { outcome: 'answered', unanswered: [], message: 'Already answered; the original answer went to dev-review@starter as qitem-reply. No new reply was sent.' }, createdQitemId: 'qitem-reply' } }));
    expect(await h.answer('qitem-1', { kind: 'words', text: 'Plutôt vert' })).toMatchObject({ ok: true, outcome: 'already' });
  });

  it('« Vu » approves a piece of news; a parked row is resolved with words', async () => {
    const { f, h } = answering(b => ({ status: 200, json: { actionId: 'a', verb: b.verb, qitemId: b.qitemId, closedQitem: {}, createdQitemId: null } }));
    expect(await h.answer('qitem-2', { kind: 'seen' })).toEqual({ qitemId: 'qitem-2', ok: true, outcome: 'answered' });
    expect(await h.answer('qitem-3', { kind: 'resolve', text: 'Oui, pousse' })).toEqual({ qitemId: 'qitem-3', ok: true, outcome: 'answered' });
    expect(f.calls.filter(c => c.method === 'POST').map(c => [(c.body as { verb: string }).verb, (c.body as { actorSession: string }).actorSession])).toEqual([['approve', 'ledge@external'], ['resolve', 'ledge@external']]);
  });

  it('refuses an answer that does not fit the row, without asking OpenRig', async () => {
    const { f, h } = answering(() => ({ status: 200, json: {} }));
    expect(await h.answer('qitem-2', { kind: 'words', text: 'x' })).toMatchObject({ ok: false, error: 'refused' });
    expect(await h.answer('qitem-1', { kind: 'seen' })).toMatchObject({ ok: false, error: 'refused' });
    expect(await h.answer('qitem-1', { kind: 'resolve', text: 'x' })).toMatchObject({ ok: false, error: 'refused' });
    expect(f.calls.some(c => c.method === 'POST')).toBe(false);
  });

  it('refuses to answer a row addressed to another person', async () => {
    const f = fake({ rows: { 'qitem-1': ASK, 'qitem-2': NEWS, 'qitem-3': PARKED, 'qitem-bob': { ...ASK, qitemId: 'qitem-bob', destinationSession: 'bob@external' } } });
    const h = createHumanChannel({ state: async () => RUNNING, run: f.run, http: f.http });
    expect(await h.answer('qitem-bob', { kind: 'words', text: 'x' })).toMatchObject({ ok: false, error: 'refused', message: 'this row is not addressed to ledge@external' });
    expect(f.calls.some(c => c.method === 'POST')).toBe(false);
  });

  it('sends nothing when the default person cannot be checked now, nor to the previous one once it changed', async () => {
    const f = fake();
    let attention: 'ok' | 'down' | 'bob' = 'ok';
    const h = createHumanChannel({ state: async () => RUNNING, run: f.run, http: async (m, u, b) => {
      if (!u.endsWith('/api/attention?view=default')) return f.http(m, u, b);
      if (attention === 'down') return { status: 503, json: {} };
      if (attention === 'bob') return { status: 200, json: { perspective: { viewing: 'bob@external', basis: 'default', actingAs: { person: 'bob@external', authority: 'primary-user' } }, items: [] } };
      return { status: 200, json: ATTENTION };
    } });
    await h.list();
    attention = 'down';
    expect(await h.answer('qitem-1', { kind: 'words', text: 'x' })).toMatchObject({ ok: false, error: 'unreachable' });
    attention = 'bob';
    expect(await h.answer('qitem-1', { kind: 'words', text: 'x' })).toMatchObject({ ok: false, error: 'refused', message: 'this row is not addressed to bob@external' });
    expect(f.calls.some(c => c.method === 'POST')).toBe(false);
  });

  it('answers an ask or a park addressed to the person by one of their seats, as OpenRig resolves it', async () => {
    const f = fake({ rows: {
      'q-seat': { ...ASK, qitemId: 'q-seat', destinationSession: 'ledge@some-rig' },
      'q-park': { ...PARKED, qitemId: 'q-park', blockedOn: 'ledge@other-rig' },
      'q-bob': { ...ASK, qitemId: 'q-bob', destinationSession: 'bob@some-rig' }
    }, post: b => ({ status: 200, json: { verb: b.verb, qitemId: b.qitemId, answer: { outcome: 'answered', unanswered: [] }, createdQitemId: 'r' } }) });
    const h = createHumanChannel({ state: async () => RUNNING, run: f.run, http: f.http });
    expect(await h.answer('q-seat', { kind: 'words', text: 'Oui' })).toMatchObject({ ok: true, outcome: 'answered' });
    expect(await h.answer('q-park', { kind: 'resolve', text: 'Oui' })).toMatchObject({ ok: true, outcome: 'answered' });
    expect(await h.answer('q-bob', { kind: 'words', text: 'Oui' })).toMatchObject({ ok: false, error: 'refused' });
    expect(f.calls.filter(c => c.method === 'POST').map(c => (c.body as { actorSession: string }).actorSession)).toEqual(['ledge@some-rig', 'ledge@other-rig']);
    expect(samePerson('ledge@external', 'ledge')).toBe(true);
    expect(samePerson('ledge-dev@x', 'ledge')).toBe(false);
    expect(samePerson('ledge', 'ledge')).toBe(false);
    expect(samePerson('ledge@', 'ledge')).toBe(false);
  });

  it('an unreadable or failed answer from OpenRig after sending is uncertain, never answered nor « not sent »', async () => {
    for (const reply of [{ status: 200, json: { nope: true } }, { status: 200, json: undefined }, { status: 500, json: { error: 'internal_error', message: 'boom' } }, { status: 502, json: undefined }]) {
      expect(await answering(() => reply).h.answer('qitem-1', { kind: 'words', text: 'x' })).toMatchObject({ ok: false, error: 'uncertain' });
      expect(await answering(() => reply).h.answer('qitem-2', { kind: 'seen' })).toMatchObject({ ok: false, error: 'uncertain' });
    }
    // An action on another row than asked is not this answer's proof either.
    expect(await answering(() => ({ status: 200, json: { verb: 'approve', qitemId: 'other' } })).h.answer('qitem-2', { kind: 'seen' })).toMatchObject({ error: 'uncertain' });
  });

  it('an answer from OpenRig about another row or another action, or without its row, is uncertain, never this one\'s success', async () => {
    const ok = { verb: 'answer', qitemId: 'qitem-1', answer: { outcome: 'answered', unanswered: [] }, createdQitemId: 'reply-of-1' };
    for (const json of [{ ...ok, qitemId: 'qitem-B', createdQitemId: 'reply-of-B' }, { ...ok, verb: 'approve' }, (({ qitemId: _q, ...rest }) => rest)(ok)]) {
      expect(await answering(() => ({ status: 200, json })).h.answer('qitem-1', { kind: 'words', text: 'x' })).toMatchObject({ ok: false, error: 'uncertain' });
    }
    for (const json of [{ verb: 'resolve', qitemId: 'qitem-2' }, { verb: 'approve' }, { verb: 'approve', qitemId: 'qitem-B' }]) {
      expect(await answering(() => ({ status: 200, json })).h.answer('qitem-2', { kind: 'seen' })).toMatchObject({ ok: false, error: 'uncertain' });
    }
    expect(await answering(() => ({ status: 200, json: ok })).h.answer('qitem-1', { kind: 'words', text: 'x' })).toMatchObject({ ok: true, outcome: 'answered', replyId: 'reply-of-1' });
  });

  it('a read that brings back another row never stands in for the one asked', async () => {
    const other = { ...ASK, qitemId: 'qitem-B', body: 'Texte de B', summary: 'Demande de B' };
    let swap = false;
    const f = fake({ detail: id => (swap && id === 'qitem-1' ? { status: 200, json: other } : undefined), post: () => ({ status: 200, json: {} }) });
    const h = createHumanChannel({ state: async () => RUNNING, run: f.run, http: f.http });
    await h.list();
    swap = true;
    ATTENTION.items[0]!.at = '2026-11-02T19:59:00.000Z';
    try {
      const l = await h.list();
      expect(l.partial).toBe(true);
      expect(l.asks.find(a => a.id === 'qitem-1')).toMatchObject({ body: ASK.body, summary: ASK.summary });
      expect(l.asks.some(a => a.id === 'qitem-B')).toBe(false);
      // Before answering, the same: nothing is sent on the strength of another row.
      expect(await h.answer('qitem-1', { kind: 'words', text: 'x' })).toMatchObject({ ok: false, error: 'unreachable' });
      expect(f.calls.some(c => c.method === 'POST')).toBe(false);
    } finally { ATTENTION.items[0]!.at = ASK.tsUpdated; }
  });

  it('several questions of the same text leave what still waits unknown rather than guessed', async () => {
    const twins = { ...ASK, humanAnswers: {}, humanQuestions: [
      { id: 'a', question: 'Laquelle ?', options: [{ id: 'x', label: 'X' }, { id: 'y', label: 'Y' }] },
      { id: 'b', question: 'Laquelle ?', options: [{ id: 'x', label: 'X' }, { id: 'y', label: 'Y' }] },
      { id: 'c', question: 'Autre ?', options: [{ id: 'x', label: 'X' }, { id: 'y', label: 'Y' }] }] };
    const f = fake({ rows: { 'qitem-1': twins }, post: () => ({ status: 200, json: { verb: 'answer', qitemId: 'qitem-1', answer: { outcome: 'recorded', unanswered: ['Laquelle ?'] } } }) });
    const r = await createHumanChannel({ state: async () => RUNNING, run: f.run, http: f.http }).answer('qitem-1', { kind: 'choice', questionId: 'a', optionId: 'x' });
    expect(r).toEqual({ qitemId: 'qitem-1', ok: true, outcome: 'recorded' });
    const g = fake({ rows: { 'qitem-1': twins }, post: () => ({ status: 200, json: { verb: 'answer', qitemId: 'qitem-1', answer: { outcome: 'recorded', unanswered: ['Autre ?'] } } }) });
    expect(await createHumanChannel({ state: async () => RUNNING, run: g.run, http: g.http }).answer('qitem-1', { kind: 'choice', questionId: 'a', optionId: 'x' })).toMatchObject({ remaining: ['c'] });
  });

  it('sent again after uncertain, each answer ends as nothing left to do: choice and words already, « Vu » and resolve closed', async () => {
    const f = fake({ rows: {
      'qitem-1': ASK,
      'qitem-2': { ...NEWS, state: 'done' },                          // the news « Vu » closed
      'qitem-3': { ...PARKED, state: 'in-progress', blockedOn: null }  // the park the resolve lifted
    }, post: b => ({ status: 200, json: { verb: b.verb, qitemId: b.qitemId, answer: { outcome: 'answered', unanswered: [], message: 'Already answered; the original answer went to dev-review@starter as qitem-reply. No new reply was sent.' }, createdQitemId: 'qitem-reply' } }) });
    const h = createHumanChannel({ state: async () => RUNNING, run: f.run, http: f.http });
    expect(await h.answer('qitem-1', { kind: 'words', text: 'x' })).toMatchObject({ ok: true, outcome: 'already' });
    expect(await h.answer('qitem-2', { kind: 'seen' })).toMatchObject({ ok: false, error: 'closed' });
    expect(await h.answer('qitem-3', { kind: 'resolve', text: 'Oui' })).toMatchObject({ ok: false, error: 'closed', message: 'the row is no longer parked on the person (in-progress)' });
    expect(f.calls.filter(c => c.method === 'POST')).toHaveLength(1);
  });

  it('maps OpenRig\'s refusals', async () => {
    expect(await answering(() => ({ status: 200, json: {} })).h.answer('nope', { kind: 'seen' })).toMatchObject({ ok: false, error: 'not_found' });
    expect(answerError(409, { error: 'qitem_already_terminal', message: 'already terminal' })).toEqual({ error: 'closed', message: 'already terminal' });
    expect(answerError(409, { error: 'answer_not_closed' }).error).toBe('not_closed');
    expect(answerError(400, { error: 'answer_not_recorded', message: 'not an ask' })).toEqual({ error: 'refused', message: 'not an ask' });
    expect(answerError(500, {}).error).toBe('unreachable');
    expect(answerError(0, undefined).error).toBe('unreachable');
    // Refused before it left: not sent. Lost after it may have left: uncertain, never « not sent ».
    expect(await answering(() => ({ status: 0, json: undefined, unsent: true })).h.answer('qitem-1', { kind: 'words', text: 'x' })).toMatchObject({ ok: false, error: 'unreachable' });
    expect(await answering(() => ({ status: 0, json: undefined })).h.answer('qitem-1', { kind: 'words', text: 'x' })).toMatchObject({ ok: false, error: 'uncertain' });
  });

  it('says « not sent » when OpenRig is stopped', async () => {
    const f = fake();
    const h = createHumanChannel({ state: async () => ({ ...RUNNING, daemon: { state: 'stopped' } }), run: f.run, http: f.http });
    expect(await h.answer('qitem-1', { kind: 'words', text: 'x' })).toMatchObject({ ok: false, error: 'openrig_stopped' });
  });

  it('the protocol takes the answer messages and refuses an empty text', () => {
    expect(parseClientMessage(({ type: 'openrig.answer', requestId: 'r', qitemId: 'q', answer: { kind: 'choice', questionId: 'a', optionId: 'b' } }))).toBeTruthy();
    expect(() => parseClientMessage(({ type: 'openrig.answer', requestId: 'r', qitemId: 'q', answer: { kind: 'words', text: '   ' } }))).toThrow();
    expect(parseClientMessage(({ type: 'openrig.asks', requestId: 'r' }))).toBeTruthy();
  });
});

describe('« À toi » answering as the app « ledge » (#162)', () => {
  // Shapes read from OpenRig 0.8.1's Core app API (daemon/dist/domain/core-app-job.js, routes/core-app.js).
  const TOKEN = 'orapp_secret_token_value';
  const REQUEST = { requestId: 'qitem-1', state: 'pending', decisionRevision: 'dr1-abc', episodeKey: null, body: ASK.body, humanDetail: null,
    questions: ASK.humanQuestions, humanAnswers: ASK.humanAnswers, answer: { job: 'human-answer', forms: ['option', 'typed-reply'] } };
  const receipt = (over: Record<string, unknown> = {}) => ({ answerId: 'x', appId: 'ledge', requestId: 'qitem-1', replayed: false,
    submission: { state: 'committed', actionId: 'a1', recordedAt: '', outcome: 'recorded', decisionRevisionAfter: 'dr2', unanswered: ['Quelle taille ?'], replyQitemId: null, ...over } });
  type Reply = { status: number; json: unknown };
  function core(over: { token?: string | null; request?: () => Reply; post?: (path: string, body: unknown, n: number) => Reply; read?: (path: string) => Reply } = {}) {
    const f = fake({ post: () => ({ status: 200, json: { verb: 'answer', qitemId: 'qitem-1', answer: { outcome: 'answered', unanswered: [] }, createdQitemId: 'qitem-mc' } }) });
    const log: string[] = [];
    const files = new Map<string, string>();
    const calls: Array<{ method: string; path: string; body?: unknown; bearer?: string }> = [];
    let posts = 0;
    const fs = {
      read: async (p: string) => files.get(p) ?? null,
      append: async (p: string, text: string) => { log.push('append'); files.set(p, (files.get(p) ?? '') + text); }
    };
    const http = async (method: 'GET' | 'POST' | 'DELETE', path: string, opts?: { body?: unknown; bearer?: string }) => {
      calls.push({ method, path, ...(opts?.body === undefined ? {} : { body: opts.body }), ...(opts?.bearer ? { bearer: opts.bearer } : {}) });
      if (method === 'POST') { log.push('post'); return over.post?.(path, opts?.body, posts++) ?? { status: 200, json: receipt() }; }
      if (path.startsWith('/api/apps/v1/requests/')) return over.request?.() ?? { status: 200, json: REQUEST };
      return over.read?.(path) ?? { status: 404, json: { error: 'answer_not_found' } };
    };
    const h = createHumanChannel({ state: async () => RUNNING, run: f.run, http: f.http,
      gate: { appToken: async () => (over.token === undefined ? TOKEN : over.token), answersPath: '/ledge/openrig/answers.jsonl', http, fs } });
    const saved = () => (files.get('/ledge/openrig/answers.jsonl') ?? '').split('\n').filter(Boolean).map(l => JSON.parse(l) as Record<string, unknown>);
    return { f, h, calls, log, saved, files };
  }

  it('with an app token, a choice goes to /api/apps/v1/answers with the request\'s revision', async () => {
    const c = core();
    const r = await c.h.answer('qitem-1', { kind: 'choice', questionId: 'taille', optionId: 'm' });
    expect(r).toEqual({ qitemId: 'qitem-1', ok: true, outcome: 'recorded', remaining: ['taille'] });
    expect(c.calls[0]).toEqual({ method: 'GET', path: '/api/apps/v1/requests/qitem-1?actor=ledge%40external', bearer: TOKEN });
    const post = c.calls.find(x => x.method === 'POST')!;
    const payload = { job: 'human-answer', actor: 'ledge@external', requestId: 'qitem-1', questionId: 'taille', episodeKey: null, expectedRevision: 'dr1-abc', answer: { kind: 'option', optionId: 'm' } };
    expect(post).toMatchObject({ bearer: TOKEN, body: payload });
    expect(post.path).toMatch(/^\/api\/apps\/v1\/answers\/[A-Za-z0-9_-]{8,128}$/);
    // Saved before the POST, with the id it used.
    expect(c.log.slice(0, 2)).toEqual(['append', 'post']);
    expect(c.saved()[0]).toEqual({ answerId: post.path.slice('/api/apps/v1/answers/'.length), payload });
    // Mission control is not used, and the token is nowhere but in the bearer.
    expect(c.f.calls.some(x => x.method === 'POST')).toBe(false);
    expect(JSON.stringify(r) + [...c.files.values()].join('')).not.toContain(TOKEN);
  });

  it('words answer the first unanswered question as a typed reply; the last answer goes back to the seat', async () => {
    const c = core({ post: () => ({ status: 200, json: receipt({ outcome: 'answered', unanswered: [], replyQitemId: 'qitem-reply' }) }) });
    expect(await c.h.answer('qitem-1', { kind: 'words', text: 'Plutôt M' })).toEqual({ qitemId: 'qitem-1', ok: true, outcome: 'answered', replyId: 'qitem-reply' });
    expect(c.calls.find(x => x.method === 'POST')!.body).toMatchObject({ questionId: 'taille', answer: { kind: 'typed-reply', text: 'Plutôt M' } });
  });

  it('a retry after a lost reply reuses the saved answerId', async () => {
    const c = core({ post: (_p, _b, n) => (n === 0 ? { status: 0, json: undefined } : { status: 200, json: { ...receipt(), replayed: true } }) });
    expect(await c.h.answer('qitem-1', { kind: 'choice', questionId: 'taille', optionId: 'm' })).toMatchObject({ ok: false, error: 'uncertain' });
    expect(await c.h.answer('qitem-1', { kind: 'choice', questionId: 'taille', optionId: 'm' })).toMatchObject({ ok: true, outcome: 'recorded' });
    const posts = c.calls.filter(x => x.method === 'POST');
    expect(posts).toHaveLength(2);
    expect(posts[1]!.path).toBe(posts[0]!.path);
    expect(posts[1]!.body).toEqual(posts[0]!.body);
    expect(c.saved().filter(e => e.payload)).toHaveLength(1);
    // Settled: the same choice later is a new submission.
    await c.h.answer('qitem-1', { kind: 'choice', questionId: 'taille', optionId: 'm' });
    expect(c.calls.filter(x => x.method === 'POST')[2]!.path).not.toBe(posts[0]!.path);
  });

  it('a retry finds the saved answerId on disk, after a restart', async () => {
    const c = core({ post: () => ({ status: 0, json: undefined }) });
    await c.h.answer('qitem-1', { kind: 'words', text: 'Plutôt M' });
    const first = c.calls.find(x => x.method === 'POST')!.path;
    const d = core();
    for (const [k, v] of c.files) d.files.set(k, v);
    await d.h.answer('qitem-1', { kind: 'words', text: 'Plutôt M' });
    expect(d.calls.find(x => x.method === 'POST')!.path).toBe(first);
  });

  it('submission_incomplete → GET /answers/<id> then retry; outcome mapping recorded|answered unchanged', async () => {
    const c = core({
      post: (_p, _b, n) => (n === 0 ? { status: 503, json: { error: 'submission_incomplete', submission: { state: 'incomplete' }, retrySameSubmission: true } } : { status: 200, json: receipt({ outcome: 'answered', unanswered: [], replyQitemId: 'qitem-reply' }) }),
      read: () => ({ status: 200, json: { answerId: 'x', submission: { state: 'incomplete' }, retrySameSubmission: true } })
    });
    expect(await c.h.answer('qitem-1', { kind: 'choice', questionId: 'taille', optionId: 'm' })).toEqual({ qitemId: 'qitem-1', ok: true, outcome: 'answered', replyId: 'qitem-reply' });
    const posts = c.calls.filter(x => x.method === 'POST');
    const read = c.calls.find(x => x.method === 'GET' && x.path.startsWith('/api/apps/v1/answers/'))!;
    expect(read).toEqual({ method: 'GET', path: `${posts[0]!.path}?actor=ledge%40external`, bearer: TOKEN });
    expect(posts.map(p => p.path)).toEqual([posts[0]!.path, posts[0]!.path]);
    // A committed receipt read back is the answer: no second POST.
    const d = core({ post: () => ({ status: 503, json: { error: 'submission_incomplete', submission: { state: 'incomplete' } } }), read: () => ({ status: 200, json: { ...receipt(), replayed: true } }) });
    expect(await d.h.answer('qitem-1', { kind: 'choice', questionId: 'taille', optionId: 'm' })).toEqual({ qitemId: 'qitem-1', ok: true, outcome: 'recorded', remaining: ['taille'] });
    expect(d.calls.filter(x => x.method === 'POST')).toHaveLength(1);
  });

  it('« Already answered » in the receipt is « already »', async () => {
    const c = core({ post: () => ({ status: 200, json: receipt({ outcome: 'answered', unanswered: [], message: 'Already answered; the original answer went to dev-review@starter as qitem-reply. No new reply was sent.', replyQitemId: 'qitem-reply' }) }) });
    expect(await c.h.answer('qitem-1', { kind: 'words', text: 'x' })).toMatchObject({ ok: true, outcome: 'already' });
  });

  it('409 stale revision → error \'already\' (answered elsewhere)', async () => {
    for (const error of ['answer_already_returned', 'answer_already_finalized']) {
      const c = core({ post: () => ({ status: 409, json: { error, retrySameSubmission: false, replyQitemId: null, currentRevision: 'dr9' } }) });
      expect(await c.h.answer('qitem-1', { kind: 'choice', questionId: 'taille', optionId: 'm' })).toEqual({ qitemId: 'qitem-1', ok: true, outcome: 'already' });
      expect(c.saved().some(e => e.settled === true)).toBe(true);
    }
    // The question changed since it was read: refused, the id settled, never a new id minted on its own.
    const c = core({ post: () => ({ status: 409, json: { error: 'decision_revision_changed' } }) });
    expect(await c.h.answer('qitem-1', { kind: 'choice', questionId: 'taille', optionId: 'm' })).toMatchObject({ ok: false, error: 'refused' });
    expect(c.calls.filter(x => x.method === 'POST')).toHaveLength(1);
    const s = core({ post: () => ({ status: 409, json: { error: 'request_stale' } }) });
    expect(await s.h.answer('qitem-1', { kind: 'choice', questionId: 'taille', optionId: 'm' })).toMatchObject({ ok: false, error: 'closed' });
  });

  it('two quick sends of the same answer make one submission: the second waits and is « already »', async () => {
    const c = core({ post: () => ({ status: 200, json: receipt({ outcome: 'answered', unanswered: [], replyQitemId: 'qitem-reply' }) }) });
    const calls = c.calls;
    // Both calls start before either has finished.
    const first = c.h.answer('qitem-1', { kind: 'choice', questionId: 'taille', optionId: 'm' });
    const second = c.h.answer('qitem-1', { kind: 'choice', questionId: 'taille', optionId: 'm' });
    expect(await first).toEqual({ qitemId: 'qitem-1', ok: true, outcome: 'answered', replyId: 'qitem-reply' });
    expect(await second).toEqual({ qitemId: 'qitem-1', ok: true, outcome: 'already', replyId: 'qitem-reply' });
    expect(calls.filter(x => x.method === 'POST')).toHaveLength(1);
    expect(c.saved().filter(e => e.payload)).toHaveLength(1);
  });

  it('409 decision_revision_changed with the question now answered is « already »', async () => {
    let posted = false;
    const c = core({
      post: () => { posted = true; return { status: 409, json: { error: 'decision_revision_changed' } }; },
      request: () => ({ status: 200, json: posted ? { ...REQUEST, decisionRevision: 'dr2', humanAnswers: { couleur: 'bleu', taille: 'm' } } : REQUEST })
    });
    expect(await c.h.answer('qitem-1', { kind: 'choice', questionId: 'taille', optionId: 'm' })).toEqual({ qitemId: 'qitem-1', ok: true, outcome: 'already' });
    expect(c.calls.filter(x => x.method === 'POST')).toHaveLength(1);
    expect(c.calls.filter(x => x.path.startsWith('/api/apps/v1/requests/'))).toHaveLength(2);
  });

  it('without an app token, or on 404 from /api/apps/v1, the answer goes through mission-control as today', async () => {
    for (const c of [core({ token: null }), core({ request: () => ({ status: 404, json: { error: 'unsupported_contract_version', supportedVersions: [1] } }) }), core({ request: () => ({ status: 404, json: undefined }) })]) {
      expect(await c.h.answer('qitem-1', { kind: 'words', text: 'Plutôt vert' })).toEqual({ qitemId: 'qitem-1', ok: true, outcome: 'answered', replyId: 'qitem-mc' });
      expect(c.calls.filter(x => x.method === 'POST')).toHaveLength(0);
      expect(c.saved()).toEqual([]);
      expect(c.f.calls.find(x => x.method === 'POST')!.url).toBe(`${BASE}/api/mission-control/action`);
    }
  });

  it('« Vu » and resolve keep mission control; so does a request Core does not take', async () => {
    const c = core();
    await c.h.answer('qitem-2', { kind: 'seen' });
    await c.h.answer('qitem-3', { kind: 'resolve', text: 'Oui' });
    expect(c.calls).toEqual([]);
    const u = core({ request: () => ({ status: 200, json: { requestId: 'qitem-1', answer: null, unsupportedReason: 'unsupported_request_kind' } }) });
    await u.h.answer('qitem-1', { kind: 'words', text: 'x' });
    expect(u.calls.filter(x => x.method === 'POST')).toHaveLength(0);
    expect(u.f.calls.some(x => x.method === 'POST')).toBe(true);
  });

  it('nothing saved when the answers file cannot be written: nothing is sent', async () => {
    const c = core();
    const h = createHumanChannel({ state: async () => RUNNING, run: c.f.run, http: c.f.http,
      gate: { appToken: async () => TOKEN, answersPath: '/x/answers.jsonl', http: async () => ({ status: 200, json: REQUEST }), fs: { read: async () => null, append: async () => { throw Object.assign(new Error('nope'), { code: 'EACCES' }); } } } });
    expect(await h.answer('qitem-1', { kind: 'choice', questionId: 'taille', optionId: 'm' })).toMatchObject({ ok: false, error: 'unreachable' });
    expect(c.f.calls.some(x => x.method === 'POST')).toBe(false);
  });

  it('an answers file that cannot be read sends nothing, and is read again on the next answer', async () => {
    const c = core();
    let reads = 0;
    const posts: string[] = [];
    const h = createHumanChannel({ state: async () => RUNNING, run: c.f.run, http: c.f.http,
      gate: { appToken: async () => TOKEN, answersPath: '/x/answers.jsonl',
        http: async (method, path) => { if (method === 'POST') { posts.push(path); return { status: 200, json: receipt() }; } return { status: 200, json: REQUEST }; },
        fs: { read: async () => { if (reads++ === 0) throw Object.assign(new Error('busy'), { code: 'EMFILE' }); return null; }, append: async () => {} } } });
    expect(await h.answer('qitem-1', { kind: 'choice', questionId: 'taille', optionId: 'm' })).toMatchObject({ ok: false, error: 'unreachable' });
    expect(posts).toEqual([]);
    expect(c.f.calls.some(x => x.method === 'POST')).toBe(false);
    expect(await h.answer('qitem-1', { kind: 'choice', questionId: 'taille', optionId: 'l' })).toMatchObject({ ok: true, outcome: 'recorded' });
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatch(/^\/api\/apps\/v1\/answers\//);
  });
});
