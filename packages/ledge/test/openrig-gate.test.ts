import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mkdtempSync, readFileSync, statSync, existsSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { OpenRigAction, OpenRigState } from '@ledge/protocol';
import { createGate, realGateFs, RELAY_HANDLE, type GateFs, type GateHttp } from '../src/daemon/openrigGate.js';
import type { ActResult, RigRun } from '../src/daemon/openrig.js';
import { linuxOnlySuite } from './platform.js';

// Shapes read from OpenRig 0.8.1's sources (dist/commands/gateway.js, daemon/dist/routes/gateway.js, core-app.js) on 2026-12-21.
const RUNNING: OpenRigState = { installed: true, version: '0.8.1', daemon: { state: 'running', port: 7433 }, kernel: { state: 'ready' }, rigs: [], at: '' };
const APP_TOKEN = 'orapp_secret_value_for_the_test_0123456789';

type Call = { kind: 'rig'; args: string[] } | { kind: 'http'; method: string; path: string; body?: unknown; bearer?: string } | { kind: 'fs'; op: string; path: string };

function setup(over: {
  state?: OpenRigState;
  /** The person's delivery class as `human show` reads it; null: none in the record. */ deliveryClass?: string | null;
  rig?: (args: string[]) => { code: number | null; stdout: string; stderr: string } | undefined;
  http?: (method: string, path: string, body: unknown, bearer: string | undefined) => { status: number; json: unknown } | undefined;
  act?: (a: OpenRigAction) => ActResult;
  dir?: string;
  /** A file the gate cannot read for another reason than its absence (EACCES). */ unreadable?: string;
} = {}) {
  const dir = over.dir ?? join(mkdtempSync(join(tmpdir(), 'ledge-gate-')), 'openrig');
  const calls: Call[] = [], removed: string[] = [];
  // The person as the owner's machine may have it: registered earlier with a Slack binding, which the relay replaces (D7: no Slack).
  const bindings: Array<Record<string, string>> = [{ kind: 'slack', connectorRef: 'openrig-personal', secretsRef: 'file:/home/x/slack.env', role: 'primary', handle: 'U0LEDGE' }];
  let defaultPerson: string | null = null;
  const run: RigRun = async args => {
    calls.push({ kind: 'rig', args });
    const r = over.rig?.(args);
    if (r) return r;
    if (args.join(' ') === `gateway human show ${RELAY_HANDLE} --json`) return { code: 0, stdout: JSON.stringify({ ok: true, record: { entityId: 'ledge', displayName: 'Ledge', connectorBindings: bindings, prefs: { ...(over.deliveryClass === null ? {} : { deliveryClass: { value: over.deliveryClass ?? 'B' } }), away: { value: false } } } }), stderr: '' };
    if (args.join(' ') === `gateway human set ${RELAY_HANDLE} delivery-class B`) return { code: 0, stdout: '{"ok":true}', stderr: '' };
    if (args[0] === 'gateway' && args[1] === 'human' && args[2] === 'set') {
      const [kind, connectorRef, , path, role, handle] = args[5]!.split(':');
      bindings[Number(args[4]!.slice('binding.'.length))] = { kind: kind!, connectorRef: connectorRef!, secretsRef: `file:${path}`, role: role!, handle: handle!.slice('handle='.length) };
      return { code: 0, stdout: '{"ok":true}', stderr: '' };
    }
    if (args.join(' ') === 'gateway default ledge') { defaultPerson = 'ledge'; return { code: 0, stdout: '{"ok":true,"default":"ledge"}', stderr: '' }; }
    if (args.join(' ') === 'gateway default') return { code: 0, stdout: JSON.stringify({ ok: true, default: defaultPerson }), stderr: '' };
    return { code: 1, stdout: '', stderr: 'unexpected' };
  };
  const http: GateHttp = async (method, path, opts) => {
    calls.push({ kind: 'http', method, path, ...(opts?.body !== undefined ? { body: opts.body } : {}), ...(opts?.bearer ? { bearer: opts.bearer } : {}) });
    const r = over.http?.(method, path, opts?.body, opts?.bearer);
    if (r) return r;
    if (method === 'POST' && path === '/api/apps/v1/credentials') return { status: 201, json: { credentialId: 'cred-1', appId: 'ledge', token: APP_TOKEN } };
    if (method === 'GET' && path.startsWith('/api/gateway/relay/outbox')) return { status: 200, json: { ok: true, connectorRef: 'ledge', deliveries: [] } };
    return { status: 404, json: {} };
  };
  const acts: OpenRigAction[] = [];
  const act = async (a: OpenRigAction): Promise<ActResult> => { acts.push(a); return over.act?.(a) ?? { ok: true, commands: [] }; };
  const fs: GateFs = {
    ...realGateFs,
    read: async p => {
      if (over.unreadable && p.endsWith(over.unreadable)) throw Object.assign(new Error(`EACCES: permission denied, open '${p}'`), { code: 'EACCES' });
      return realGateFs.read(p);
    },
    remove: async p => { removed.push(p); await realGateFs.remove(p); },
    append: async (p, text) => { calls.push({ kind: 'fs', op: 'append', path: p }); await realGateFs.append(p, text); },
    createExclusive: async (p, text) => { calls.push({ kind: 'fs', op: 'create', path: p }); return realGateFs.createExclusive(p, text); }
  };
  const gate = createGate({ state: async () => over.state ?? RUNNING, run, http, act, dir, fs, now: () => Date.parse('2026-12-21T10:00:00.000Z') });
  return { gate, calls, acts, dir, bindings, removed };
}

const inboundToken = (dir: string): string => /OPENRIG_RELAY_INBOUND_TOKEN=(.+)/.exec(readFileSync(join(dir, 'relay.env'), 'utf8'))![1]!.trim();
const mode = (p: string) => statSync(p).mode & 0o777;

const DELIVERY = (id: string) => ({ deliveryId: id, qitemId: `q-${id}`, notificationKey: 'k', intent: 'decision', outcome: 'interrupt', summary: `Question ${id}`, body: `Body ${id}`, replyRef: `ref-${id}` });

const logged: string[] = [];
vi.mock('../src/log.js', () => ({ log: (l: string) => { logged.push(l); } }));
beforeEach(() => { logged.length = 0; });

// OpenRig on the Windows PC itself is outside native Windows' first round (spec §1): the gateway waits for it.
linuxOnlySuite('hidden-in-native')('gate setup', () => {
  it('connect writes relay.env 0600, binds ledge, makes it default, saves the app token, in that order', async () => {
    const { gate, calls, dir } = setup();
    const done = await gate.setup('connect');
    expect(done).toEqual({ ok: true });

    expect(mode(dir)).toBe(0o700);
    expect(mode(join(dir, 'relay.env'))).toBe(0o600);
    expect(mode(join(dir, 'app-token'))).toBe(0o600);
    const env = readFileSync(join(dir, 'relay.env'), 'utf8');
    expect(env).toMatch(/^OPENRIG_RELAY_MODE=pull\nOPENRIG_RELAY_INBOUND_TOKEN=[A-Za-z0-9_-]{43}\n$/);
    expect(readFileSync(join(dir, 'app-token'), 'utf8')).toBe(APP_TOKEN);

    const steps = calls.filter(c => c.kind !== 'http' || c.method === 'POST').map(c => c.kind === 'rig' ? `rig ${c.args.join(' ')}` : c.kind === 'http' ? `${c.method} ${c.path}` : `${c.op} ${c.path}`);
    expect(steps).toEqual([
      `create ${join(dir, 'relay.env')}`,
      `rig gateway human show ledge --json`,
      `rig gateway human set ledge binding.0 relay:ledge:file:${join(dir, 'relay.env')}:primary:handle=ledge`,
      'rig gateway default ledge',
      'POST /api/apps/v1/credentials',
      `create ${join(dir, 'app-token')}`
    ]);
    const cred = calls.find(c => c.kind === 'http' && c.path === '/api/apps/v1/credentials');
    expect(cred).toMatchObject({ body: { appId: 'ledge', actors: ['ledge@external'], job: 'human-answer', attribution: 'app-attributed' } });

    // Neither secret leaves its file: not in a rig argument, an HTTP call, a log line or the gate's status.
    const secrets = [inboundToken(dir), APP_TOKEN];
    const status = await gate.status();
    const seen = JSON.stringify(calls.map(c => (c.kind === 'http' ? { ...c, bearer: undefined } : c))) + JSON.stringify(logged) + JSON.stringify(status) + JSON.stringify(done);
    for (const s of secrets) expect(seen).not.toContain(s);
  });

  it('connect stops at the binding when rig refuses, and names it', async () => {
    const { gate, calls } = setup({ rig: args => args[2] === 'set' ? { code: 1, stdout: '', stderr: 'refused: something' } : undefined });
    const done = await gate.setup('connect');
    expect(done.ok).toBe(false);
    expect(done.failed).toBe('binding');
    expect(calls.some(c => c.kind === 'rig' && c.args[1] === 'default')).toBe(false);
    expect(calls.some(c => c.kind === 'http')).toBe(false);
  });

  it('a person with no binding yet is added with the relay binding, keeping their name and delivery class', async () => {
    const { gate, calls, dir } = setup({
      rig: args => args.join(' ') === 'gateway human show ledge --json'
        ? { code: 0, stdout: JSON.stringify({ ok: true, record: { entityId: 'ledge', displayName: 'Moi', connectorBindings: [], prefs: { deliveryClass: { value: 'A' }, away: { value: true } } } }), stderr: '' }
        : args[2] === 'add' ? { code: 0, stdout: '{"ok":true}', stderr: '' } : undefined
    });
    expect((await gate.setup('connect')).ok).toBe(true);
    const add = calls.find(c => c.kind === 'rig' && c.args[2] === 'add');
    expect(add).toEqual({ kind: 'rig', args: ['gateway', 'human', 'add', 'ledge', '--replace', '--display-name', 'Moi', '--delivery-class', 'A', '--away', '--binding', `relay:ledge:file:${join(dir, 'relay.env')}:primary:handle=ledge`] });
  });

  it('a person not registered at all is added', async () => {
    const { gate, calls } = setup({
      rig: args => args.join(' ') === 'gateway human show ledge --json' ? { code: 1, stdout: '', stderr: 'refused: no human "ledge" is registered' }
        : args[2] === 'add' ? { code: 0, stdout: '{"ok":true}', stderr: '' } : undefined
    });
    expect((await gate.setup('connect')).ok).toBe(true);
    const add = calls.find(c => c.kind === 'rig' && c.args[2] === 'add');
    expect(add && add.kind === 'rig' && add.args.slice(0, 8)).toEqual(['gateway', 'human', 'add', 'ledge', '--display-name', 'Ledge', '--delivery-class', 'B']);
  });

  it('a second connect keeps the relay token and the app token, and rebinds the same slot', async () => {
    const { gate, dir, calls } = setup();
    await gate.setup('connect');
    const token = inboundToken(dir);
    calls.length = 0;
    expect(await gate.setup('connect')).toEqual({ ok: true });
    expect(inboundToken(dir)).toBe(token);
    expect(readFileSync(join(dir, 'app-token'), 'utf8')).toBe(APP_TOKEN);
    expect(calls.some(c => c.kind === 'http' && c.path === '/api/apps/v1/credentials')).toBe(false);
    expect(calls.some(c => c.kind === 'rig' && c.args[4] === 'binding.0')).toBe(true);
  });

  it('a 404 on credentials leaves the relay set up and reports openrig_too_old', async () => {
    const { gate, dir, calls } = setup({ http: (m, p) => m === 'POST' && p === '/api/apps/v1/credentials' ? { status: 404, json: { error: 'not_found' } } : undefined });
    const done = await gate.setup('connect');
    expect(done).toMatchObject({ ok: false, failed: 'credential', error: 'openrig_too_old' });
    expect(existsSync(join(dir, 'relay.env'))).toBe(true);
    expect(existsSync(join(dir, 'app-token'))).toBe(false);
    expect(calls.some(c => c.kind === 'rig' && c.args.join(' ') === 'gateway default ledge')).toBe(true);
    expect((await gate.status()).state).toBe('openrig_too_old');
  });

  it('restart runs daemon.restart through openrig.act and names a failure', async () => {
    const ok = setup();
    expect(await ok.gate.setup('restart')).toEqual({ ok: true });
    expect(ok.acts).toEqual([{ kind: 'daemon.restart' }]);
    const ko = setup({ act: () => ({ ok: false, commands: [], error: 'busy' }) });
    expect(await ko.gate.setup('restart')).toEqual({ ok: false, failed: 'restart', error: 'busy' });
  });
});

linuxOnlySuite('hidden-in-native')('gate outbox', () => {
  function outbox(deliveries: unknown[], ack?: (id: string) => { status: number; json: unknown }) {
    return (method: string, path: string, body: unknown) => {
      if (method === 'GET' && path === '/api/gateway/relay/outbox?limit=200') return { status: 200, json: { ok: true, connectorRef: 'ledge', deliveries } };
      if (method === 'POST' && path === '/api/gateway/relay/outbox/ack') return ack?.((body as { deliveryId: string }).deliveryId) ?? { status: 200, json: { ok: true, alreadyAccepted: false } };
      return undefined;
    };
  }

  it('pull journals before it acks', async () => {
    const s = setup({ http: outbox([DELIVERY('d1'), DELIVERY('d2')]) });
    await s.gate.setup('connect');
    s.calls.length = 0;
    const fresh = await s.gate.pull();
    expect(fresh.map(e => e.deliveryId)).toEqual(['d1', 'd2']);
    // #162 Task 4: the row a single-item envelope comes from is kept, so the board can count a chain's updates.
    expect(fresh[0]).toEqual({ deliveryId: 'd1', intent: 'decision', outcome: 'interrupt', summary: 'Question d1', body: 'Body d1', replyRef: 'ref-d1', qitemId: 'q-d1', receivedAt: '2026-12-21T10:00:00.000Z' });
    const order = s.calls.map(c => c.kind === 'fs' ? `${c.op}` : c.kind === 'http' ? `${c.method} ${c.path} ${JSON.stringify(c.body ?? '')}` : 'rig');
    expect(order).toEqual([
      'GET /api/gateway/relay/outbox?limit=200 ""',
      'append', 'POST /api/gateway/relay/outbox/ack {"deliveryId":"d1"}',
      'append', 'POST /api/gateway/relay/outbox/ack {"deliveryId":"d2"}'
    ]);
    // The connector authenticates with the relay's inbound token, sent as a bearer only.
    const token = inboundToken(s.dir);
    expect(s.calls.filter(c => c.kind === 'http').every(c => c.kind === 'http' && c.bearer === token)).toBe(true);
    expect(mode(join(s.dir, 'gate.jsonl'))).toBe(0o600);
    expect((await s.gate.journal()).map(e => e.deliveryId)).toEqual(['d1', 'd2']);
    expect(JSON.stringify(logged)).not.toContain(token);
  });

  it('a delivery already journaled is acked again but not returned as new', async () => {
    let lost = true;
    const s = setup({ http: outbox([DELIVERY('d1')], () => lost ? { status: 0, json: undefined } : { status: 200, json: { ok: true, alreadyAccepted: false } }) });
    await s.gate.setup('connect');
    expect((await s.gate.pull()).map(e => e.deliveryId)).toEqual(['d1']);
    lost = false;
    s.calls.length = 0;
    // A fresh gate (Ledge restarted) reads the journal back from disk.
    const again = createGate({ state: async () => RUNNING, run: async () => ({ code: 1, stdout: '', stderr: '' }), act: async () => ({ ok: true, commands: [] }), http: async (m, p, o) => { s.calls.push({ kind: 'http', method: m, path: p, body: o?.body }); return outbox([DELIVERY('d1')])(m, p, o?.body)!; }, dir: s.dir });
    expect(await again.pull()).toEqual([]);
    expect(s.calls.map(c => c.kind === 'http' && `${c.method} ${c.path}`)).toEqual(['GET /api/gateway/relay/outbox?limit=200', 'POST /api/gateway/relay/outbox/ack']);
    expect((await again.journal()).length).toBe(1);
  });

  it('an ack answering alreadyAccepted or 404 unknown_delivery is done', async () => {
    const s = setup({ http: outbox([DELIVERY('d1'), DELIVERY('d2')], id => id === 'd1' ? { status: 200, json: { ok: true, alreadyAccepted: true } } : { status: 404, json: { error: 'unknown_delivery' } }) });
    await s.gate.setup('connect');
    expect((await s.gate.pull()).length).toBe(2);
    expect(logged.some(l => /ack/.test(l))).toBe(false);
  });

  it('a 503 ack keeps the envelope pending for the next pull', async () => {
    let busy = true;
    const s = setup({ http: outbox([DELIVERY('d1')], () => busy ? { status: 503, json: { error: 'receipt_write_failed' } } : { status: 200, json: { ok: true } }) });
    await s.gate.setup('connect');
    expect((await s.gate.pull()).map(e => e.deliveryId)).toEqual(['d1']);
    busy = false;
    s.calls.length = 0;
    expect(await s.gate.pull()).toEqual([]);
    expect(s.calls.filter(c => c.kind === 'http' && c.method === 'POST').length).toBe(1);
    expect(s.calls.filter(c => c.kind === 'fs').length).toBe(0);
  });

  it('a digest keeps its items; a delivery Ledge cannot read is neither journaled nor acked', async () => {
    const digest = { deliveryId: 'g1', intent: 'update', outcome: 'digest', summary: '2 notices', body: 'all', replyRef: null, items: [{ qitemId: 'q1', notificationKey: 'k', summary: 'one', replyRef: null }, { qitemId: 'q2', notificationKey: 'k', summary: 'two', body: 'b', replyRef: 'r2' }] };
    const s = setup({ http: outbox([digest, { deliveryId: 'bad', intent: 'what' }]) });
    await s.gate.setup('connect');
    s.calls.length = 0;
    const fresh = await s.gate.pull();
    expect(fresh).toEqual([{ deliveryId: 'g1', intent: 'update', outcome: 'digest', summary: '2 notices', body: 'all', replyRef: null, items: [{ qitemId: 'q1', summary: 'one', replyRef: null }, { qitemId: 'q2', summary: 'two', replyRef: 'r2' }], receivedAt: '2026-12-21T10:00:00.000Z' }]);
    expect(s.calls.filter(c => c.kind === 'http' && c.method === 'POST').length).toBe(1);
  });

  it('nothing is pulled before setup or while the daemon is down', async () => {
    const before = setup();
    expect(await before.gate.pull()).toEqual([]);
    expect(before.calls).toEqual([]);
    const down = setup({ state: { ...RUNNING, daemon: { state: 'stopped' } } });
    await down.gate.setup('connect');
    down.calls.length = 0;
    expect(await down.gate.pull()).toEqual([]);
    expect(down.calls.filter(c => c.kind === 'http')).toEqual([]);
  });
});

linuxOnlySuite('hidden-in-native')('gate status', () => {
  it('not_set_up before connect, ready after, with isDefault and appAnswers', async () => {
    const s = setup();
    expect(await s.gate.status()).toEqual({ state: 'not_set_up', isDefault: false, appAnswers: false, person: { id: 'ledge', deliveryClass: 'B', default: false } });
    await s.gate.setup('connect');
    expect(await s.gate.status()).toEqual({ state: 'ready', isDefault: true, appAnswers: true, person: { id: 'ledge', deliveryClass: 'B', default: true } });
  });

  it('not_set_up when relay.env is there but ledge has no relay binding on it', async () => {
    const s = setup();
    await s.gate.setup('connect');
    s.bindings.length = 0;
    expect((await s.gate.status()).state).toBe('not_set_up');
  });

  it('needs_restart while the outbox refuses the token or the registry is stale', async () => {
    for (const answer of [{ status: 401, json: { error: 'unauthorized' } }, { status: 503, json: { error: 'human_registry_unavailable' } }]) {
      const s = setup({ http: (m, p) => m === 'GET' && p.startsWith('/api/gateway/relay/outbox') ? answer : undefined });
      await s.gate.setup('connect');
      expect((await s.gate.status()).state).toBe('needs_restart');
    }
  });

  it('unreachable when the daemon is down or does not answer', async () => {
    const down = setup({ state: { ...RUNNING, daemon: { state: 'stopped' } } });
    await down.gate.setup('connect');
    expect((await down.gate.status()).state).toBe('unreachable');
    const silent = setup({ http: (m, p) => m === 'GET' && p.startsWith('/api/gateway/relay/outbox') ? { status: 0, json: undefined } : undefined });
    await silent.gate.setup('connect');
    expect((await silent.gate.status()).state).toBe('unreachable');
  });

  it('person: the delivery class as OpenRig has it (8B), absent when unknown or unreadable', async () => {
    for (const cls of ['B', 'C', 'D'] as const) {
      const s = setup({ deliveryClass: cls });
      await s.gate.setup('connect');
      expect((await s.gate.status()).person).toEqual({ id: 'ledge', deliveryClass: cls, default: true });
    }
    for (const cls of [null, 'Z']) {
      const s = setup({ deliveryClass: cls });
      await s.gate.setup('connect');
      expect((await s.gate.status()).person).toBeUndefined();
    }
    const gone = setup({ rig: a => (a[2] === 'show' ? { code: 1, stdout: '', stderr: 'unknown person' } : undefined) });
    expect((await gone.gate.status()).person).toBeUndefined();
    const absent = setup({ rig: a => (a[2] === 'show' ? { code: null, stdout: '', stderr: '' } : undefined) });
    expect((await absent.gate.status()).person).toBeUndefined();
  });

  it('openrig_too_old below 0.8.1', async () => {
    const s = setup({ state: { ...RUNNING, version: '0.7.9' } });
    expect((await s.gate.status()).state).toBe('openrig_too_old');
  });

  it('lastEventAt is the last envelope received', async () => {
    const s = setup({ http: (m, p) => m === 'GET' && p === '/api/gateway/relay/outbox?limit=200' ? { status: 200, json: { ok: true, deliveries: [DELIVERY('d1')] } } : undefined });
    await s.gate.setup('connect');
    await s.gate.pull();
    expect((await s.gate.status()).lastEventAt).toBe('2026-12-21T10:00:00.000Z');
  });

  it('appToken reads the saved token, null before', async () => {
    const s = setup();
    expect(await s.gate.appToken()).toBeNull();
    await s.gate.setup('connect');
    expect(await s.gate.appToken()).toBe(APP_TOKEN);
  });
});

linuxOnlySuite('hidden-in-native')('gate files', () => {
  it('an existing app-token is never overwritten', async () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'ledge-gate-')), 'openrig');
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(join(dir, 'app-token'), 'orapp_previous', { mode: 0o600 });
    const s = setup({ dir });
    expect((await s.gate.setup('connect')).ok).toBe(true);
    expect(readFileSync(join(dir, 'app-token'), 'utf8')).toBe('orapp_previous');
    expect(s.calls.some(c => c.kind === 'http' && c.path === '/api/apps/v1/credentials')).toBe(false);
    rmSync(dir, { recursive: true, force: true });
  });
});

linuxOnlySuite('hidden-in-native')('localRequest', () => {
  it('sends the JSON body and the bearer over node:http, and answers any status', async () => {
    const { createServer } = await import('node:http');
    const { localPost, localRequest } = await import('../src/daemon/openrig.js');
    const seen: Array<{ method?: string; url?: string; auth?: string; body: string }> = [];
    const server = createServer((req, res) => {
      let body = '';
      req.on('data', c => { body += c; });
      req.on('end', () => {
        seen.push({ method: req.method, url: req.url, auth: req.headers.authorization, body });
        res.writeHead(req.method === 'POST' ? 404 : 200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'unknown_delivery' }));
      });
    });
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as { port: number }).port;
    try {
      expect(await localPost(port, '/api/gateway/relay/outbox/ack', { deliveryId: 'd1' }, { authorization: 'Bearer t' })).toEqual({ status: 404, json: { error: 'unknown_delivery' } });
      expect(await localRequest(port, 'GET', '/x?limit=1', undefined, {}, 1000)).toEqual({ status: 200, json: { error: 'unknown_delivery' } });
      expect(seen).toEqual([
        { method: 'POST', url: '/api/gateway/relay/outbox/ack', auth: 'Bearer t', body: '{"deliveryId":"d1"}' },
        { method: 'GET', url: '/x?limit=1', auth: undefined, body: '' }
      ]);
    } finally { server.close(); }
    expect(await localRequest(port, 'GET', '/', undefined, {}, 500)).toEqual({ status: 0, json: undefined });
  });
});

linuxOnlySuite('hidden-in-native')('gate custody fixes', () => {
  it('a torn last line in the journal does not hide the next record', async () => {
    const s = setup({ http: (m, p) => m === 'GET' && p === '/api/gateway/relay/outbox?limit=200' ? { status: 200, json: { ok: true, deliveries: [DELIVERY('d1')] } } : undefined });
    await s.gate.setup('connect');
    // A crash in the middle of an earlier append left half a record, without its newline.
    writeFileSync(join(s.dir, 'gate.jsonl'), '{"deliveryId":"d0","intent":"deci', { mode: 0o600 });
    const fresh = createGate({ state: async () => RUNNING, run: async () => ({ code: 1, stdout: '', stderr: '' }), act: async () => ({ ok: true, commands: [] }), http: async (m, p) => (m === 'GET' ? { status: 200, json: { ok: true, deliveries: [DELIVERY('d1')] } } : { status: 200, json: { ok: true } }), dir: s.dir });
    expect((await fresh.pull()).map(e => e.deliveryId)).toEqual(['d1']);
    const reread = createGate({ state: async () => RUNNING, run: async () => ({ code: 1, stdout: '', stderr: '' }), act: async () => ({ ok: true, commands: [] }), http: async () => ({ status: 0, json: undefined }), dir: s.dir });
    expect((await reread.journal()).map(e => e.deliveryId)).toEqual(['d1']);
    expect(readFileSync(join(s.dir, 'gate.jsonl'), 'utf8').split('\n')[1]).toMatch(/^\{"deliveryId":"d1"/);
  });

  it('two overlapping pulls return each new delivery once', async () => {
    let listed = [DELIVERY('d1')];
    const s = setup({ http: (m, p) => m === 'GET' && p === '/api/gateway/relay/outbox?limit=200' ? { status: 200, json: { ok: true, deliveries: listed } } : undefined });
    await s.gate.setup('connect');
    const [a, b, c] = await Promise.all([s.gate.pull(), s.gate.pull(), s.gate.pull()]);
    expect([...a, ...b, ...c].map(e => e.deliveryId)).toEqual(['d1']);
    listed = [DELIVERY('d1'), DELIVERY('d2')];
    const first = s.gate.pull();
    await new Promise(r => setTimeout(r, 0));
    const second = s.gate.pull();
    expect([...await first, ...await second].map(e => e.deliveryId)).toEqual(['d2']);
  });

  it('an empty relay.env or app-token left by a failed write is written again', async () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'ledge-gate-')), 'openrig');
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(join(dir, 'relay.env'), '', { mode: 0o600 });
    writeFileSync(join(dir, 'app-token'), '', { mode: 0o600 });
    const s = setup({ dir });
    expect(await s.gate.status()).toMatchObject({ state: 'not_set_up', appAnswers: false });
    expect(await s.gate.appToken()).toBeNull();
    expect(await s.gate.setup('connect')).toEqual({ ok: true });
    expect(inboundToken(dir)).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(readFileSync(join(dir, 'app-token'), 'utf8')).toBe(APP_TOKEN);
    expect(mode(join(dir, 'relay.env'))).toBe(0o600);
    expect(mode(join(dir, 'app-token'))).toBe(0o600);
  });

  it('an app-token that cannot be read is neither removed nor replaced, and no credential is asked for', async () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'ledge-gate-')), 'openrig');
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(join(dir, 'relay.env'), 'OPENRIG_RELAY_MODE=pull\nOPENRIG_RELAY_INBOUND_TOKEN=kept-inbound\n', { mode: 0o600 });
    writeFileSync(join(dir, 'app-token'), APP_TOKEN, { mode: 0o600 });
    const s = setup({ dir, unreadable: 'app-token' });
    const done = await s.gate.setup('connect');
    expect(done).toEqual({ ok: false, failed: 'credential', error: 'EACCES' });
    expect(readFileSync(join(dir, 'app-token'), 'utf8')).toBe(APP_TOKEN);
    // Only relay.env's exclusive create is tried (it exists, so it is kept); nothing is removed, no app-token is created.
    expect(s.calls.filter(c => c.kind === 'fs' && c.op !== 'append').map(c => c.kind === 'fs' ? `${c.op} ${c.path}` : '')).toEqual([`create ${join(dir, 'relay.env')}`]);
    expect(inboundToken(dir)).toBe('kept-inbound');
    expect(s.removed).toEqual([]);
    expect(s.calls.some(c => c.kind === 'http' && c.method !== 'GET')).toBe(false);
    expect(JSON.stringify(done)).not.toContain(APP_TOKEN);
    expect(logged.join('\n')).not.toContain(APP_TOKEN);
    // A read-only look still works: no token is offered, nothing is changed.
    expect(await s.gate.appToken()).toBeNull();
    expect(await s.gate.status()).toMatchObject({ appAnswers: false });
  });

  it('a relay.env that cannot be read fails the env step and keeps the inbound token', async () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'ledge-gate-')), 'openrig');
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const env = 'OPENRIG_RELAY_MODE=pull\nOPENRIG_RELAY_INBOUND_TOKEN=kept-inbound\n';
    writeFileSync(join(dir, 'relay.env'), env, { mode: 0o600 });
    const s = setup({ dir, unreadable: 'relay.env' });
    expect(await s.gate.setup('connect')).toEqual({ ok: false, failed: 'env', error: 'EACCES' });
    expect(readFileSync(join(dir, 'relay.env'), 'utf8')).toBe(env);
    expect(s.removed).toEqual([]);
    expect(s.calls.filter(c => c.kind !== 'fs' || c.op !== 'append')).toEqual([]);
    expect(await s.gate.pull()).toEqual([]);
  });

  it('realGateFs.read answers null only for a missing file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ledge-gate-'));
    expect(await realGateFs.read(join(dir, 'absent'))).toBeNull();
    await expect(realGateFs.read(dir)).rejects.toMatchObject({ code: 'EISDIR' });
  });
});

linuxOnlySuite('hidden-in-native')('gate person class (8B)', () => {
  it('runs rig gateway human set ledge delivery-class B for the default person', async () => {
    const s = setup({ deliveryClass: 'D' });
    await s.gate.setup('connect');
    s.calls.length = 0;
    expect(await s.gate.setPersonClass('ledge', 'B')).toEqual({ ok: true });
    expect(s.calls.filter(c => c.kind === 'rig').map(c => (c as { args: string[] }).args)).toEqual([['gateway', 'default'], ['gateway', 'human', 'set', 'ledge', 'delivery-class', 'B']]);
  });

  it('refuses another target, another person, or ledge while it is not the default, without running set', async () => {
    const s = setup();
    expect(await s.gate.setPersonClass('ledge', 'B')).toEqual({ ok: false, error: 'not_default_person' });
    await s.gate.setup('connect');
    expect(await s.gate.setPersonClass('ledge', 'C')).toEqual({ ok: false, error: 'invalid' });
    expect(await s.gate.setPersonClass('ledge', 'A')).toEqual({ ok: false, error: 'invalid' });
    expect(await s.gate.setPersonClass('alex', 'B')).toEqual({ ok: false, error: 'not_default_person' });
    expect(s.calls.some(c => c.kind === 'rig' && c.args.includes('delivery-class'))).toBe(false);
  });

  it('passes what rig said on a refusal, and not_installed when rig did not run', async () => {
    const refused = setup({ rig: a => (a.includes('delivery-class') ? { code: 1, stdout: JSON.stringify({ ok: false, error: 'registry is read-only' }), stderr: '' } : undefined) });
    await refused.gate.setup('connect');
    expect(await refused.gate.setPersonClass('ledge', 'B')).toEqual({ ok: false, error: 'refused', message: 'registry is read-only' });
    const absent = setup({ rig: a => (a.includes('delivery-class') ? { code: null, stdout: '', stderr: '' } : undefined) });
    await absent.gate.setup('connect');
    expect(await absent.gate.setPersonClass('ledge', 'B')).toEqual({ ok: false, error: 'not_installed' });
  });
});
