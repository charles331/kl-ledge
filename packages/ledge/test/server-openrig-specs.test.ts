// #164 « OpenRig › Spécifications » in the daemon: the spec messages answer the asker only, never a phone, and an id is all they take.
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { parseServerMessage, type ServerMessage, type SpecDetail, type SpecList } from '@ledge/protocol';
import type { OpenRigSpecs } from '../src/daemon/openrigSpecs.js';
import { startServer } from '../src/daemon/server.js';
import { Store } from '../src/daemon/store.js';
import type { Tmux } from '../src/tmux.js';
import { authHeaders, until } from './helpers.js';
import { flush, setup, stopAll } from './helpers/gateway.js';

const id = '0123456789abcdef', other = 'f'.repeat(16);
const entry = { id, name: 'team', group: 'repo' as const, path: '/p/openrig/rig.yaml' };
const LIST: SpecList = { specs: [entry], library: 'ok', searchRepos: true };
const DETAIL: SpecDetail = { entry, yaml: 'name: team', pods: [], folders: [] };
const CHECK = { kind: 'validate' as const, at: 1, ok: true, stages: [], errors: [], warnings: [] };
const fake = (over: Partial<OpenRigSpecs> = {}): OpenRigSpecs => ({
  async list() { return LIST; }, async resolve(x) { return x === id ? entry : null; }, async detail(x) { return x === id ? DETAIL : null; },
  async validate(x) { return x === id ? CHECK : null; }, async setSearch() {}, async duplicate(x, name) { return x === id ? { ok: true, specId: other, path: `/l/${name}`, depends: ['/p/shared'] } : { ok: false, error: 'unknown_spec' }; }, async remove(x) { return x === id ? { ok: true, kept: '/l/rig.yaml.removed' } : { ok: false, error: 'not_yours' }; }, ...over
});

const tmux: Tmux = {
  async newSession() {}, async sendText() {}, async sendKeys() {}, async capture() { return ''; }, async hasSession() { return false; }, async listSessions() { return []; },
  async setOption() {}, async killSession() {}, attachArgs: n => ['attach', n]
};
const openrig = { async state() { return { installed: false, daemon: { state: 'unknown' }, rigs: [] }; }, peek: () => undefined } as never;

function open(port: number): Promise<{ ws: WebSocket; got: ServerMessage[]; send: (m: unknown) => void }> {
  return new Promise((res, rej) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`, { headers: authHeaders() });
    const got: ServerMessage[] = [];
    ws.on('message', d => got.push(parseServerMessage(JSON.parse(String(d)))));
    ws.once('open', () => res({ ws, got, send: m => ws.send(JSON.stringify(m)) })); ws.once('error', rej);
  });
}
const close: Array<() => Promise<void>> = [];
afterEach(async () => { for (const c of close.splice(0).reverse()) await c(); });
afterEach(stopAll);
async function serve(specs = fake(), rig = openrig, platform?: NodeJS.Platform) {
  const srv = await startServer({ store: new Store(), tmux, port: 0, ...(platform ? { platform } : {}), openrig: rig, specs, daemon: { version: '0.0.0', install: 'npm', systemd: false } as never });
  close.push(() => srv.close());
  const front = async () => {
    const c = await open(srv.port);
    close.push(async () => { c.ws.close(); });
    await until(() => c.got.some(m => m.type === 'snapshot'));
    return c;
  };
  return { asker: await front(), other: await front() };
}
const TYPES = ['openrig.specListed', 'openrig.specDetailed', 'openrig.specValidated', 'openrig.specSearched', 'openrig.specDuplicated', 'openrig.specRemoved'];
const answers = (got: ServerMessage[]) => got.filter(m => TYPES.includes(m.type));

describe('#164 the daemon answers for OpenRig › Spécifications', () => {
  it.each([
    [{ type: 'openrig.specList' }, { type: 'openrig.specListed', list: LIST }],
    [{ type: 'openrig.specDetail', id }, { type: 'openrig.specDetailed', detail: DETAIL }],
    [{ type: 'openrig.specDetail', id: other }, { type: 'openrig.specDetailed', error: 'unknown_spec' }],
    [{ type: 'openrig.specValidate', id }, { type: 'openrig.specValidated', check: CHECK }],
    [{ type: 'openrig.specValidate', id: other }, { type: 'openrig.specValidated', error: 'unknown_spec' }],
    [{ type: 'openrig.specSearch', on: false }, { type: 'openrig.specSearched', ok: true, searchRepos: false }],
    [{ type: 'openrig.specDuplicate', id, name: 'copy' }, { type: 'openrig.specDuplicated', ok: true, specId: other, path: '/l/copy', depends: ['/p/shared'] }],
    [{ type: 'openrig.specRemove', id }, { type: 'openrig.specRemoved', ok: true, kept: '/l/rig.yaml.removed' }],
    [{ type: 'openrig.specRemove', id: other }, { type: 'openrig.specRemoved', ok: false, error: 'not_yours' }]
  ])('%j answers the asker only', async (msg, answer) => {
    const s = await serve();
    s.asker.send({ ...msg, requestId: 'r' });
    await until(() => answers(s.asker.got).length > 0);
    expect(answers(s.asker.got)).toEqual([{ ...answer, requestId: 'r' }]);
    await new Promise(r => setTimeout(r, 100));
    expect(answers(s.other.got)).toEqual([]);
  });

  it('a failure says its code, and nothing of a path', async () => {
    const boom = async (): Promise<never> => { throw new Error('EACCES /home/someone/.ledge/openrig/specs.json'); };
    const { asker } = await serve(fake({ list: boom, detail: boom, validate: async x => { throw new Error(x === id ? 'not_installed' : 'EACCES /home/someone'); }, setSearch: boom, duplicate: boom, remove: boom }));
    asker.send({ type: 'openrig.specDuplicate', requestId: 'c', id, name: 'copy' }); asker.send({ type: 'openrig.specRemove', requestId: 'x', id });
    asker.send({ type: 'openrig.specList', requestId: 'l' }); asker.send({ type: 'openrig.specDetail', requestId: 'd', id });
    asker.send({ type: 'openrig.specValidate', requestId: 'v', id }); asker.send({ type: 'openrig.specValidate', requestId: 'w', id: other }); asker.send({ type: 'openrig.specSearch', requestId: 's', on: true });
    await until(() => answers(asker.got).length > 6);
    expect(answers(asker.got)).toEqual(expect.arrayContaining([
      { type: 'openrig.specListed', requestId: 'l', error: 'failed' }, { type: 'openrig.specDetailed', requestId: 'd', error: 'failed' },
      { type: 'openrig.specValidated', requestId: 'v', error: 'not_installed' }, { type: 'openrig.specValidated', requestId: 'w', error: 'failed' },
      { type: 'openrig.specSearched', requestId: 's', ok: false, error: 'failed' },
      { type: 'openrig.specDuplicated', requestId: 'c', ok: false, error: 'failed' }, { type: 'openrig.specRemoved', requestId: 'x', ok: false, error: 'failed' }
    ]));
  });

  it('the snapshot says openrigSpecs, never on Windows, where there is no OpenRig', async () => {
    for (const [platform, said] of [['linux', true], ['win32', undefined]] as const) {
      const snapshot = (await serve(fake(), openrig, platform)).asker.got.find(m => m.type === 'snapshot');
      expect(snapshot?.type === 'snapshot' && snapshot.daemon?.openrigSpecs).toBe(said);
    }
  });

  it('the phone\'s gateway refuses all their messages', async () => {
    const g = setup(), types = ['openrig.specList', 'openrig.specDetail', 'openrig.specValidate', 'openrig.specSearch', 'openrig.specDuplicate', 'openrig.specRemove'];
    for (const type of types) g.send('dev1', { type, requestId: 'r', id, on: true, name: 'copy' });
    await flush();
    // The gateway repeats a refused type only when it is all lower case.
    expect(g.got('dev1')).toEqual(types.map(() => ({ type: 'error', code: 'invalid' })));
    expect(g.dispatched).toEqual([]);
  });
});

it('#164 a launch keeps its spec id, a change of seats the seat that takes the tasks', async () => {
  const asked: unknown[] = [], state = async () => ({ installed: false, daemon: { state: 'unknown' }, kernel: { state: 'unknown' }, rigs: [], at: '' });
  const { asker } = await serve(fake(), { state, peek: () => undefined,
    async launch(l: unknown) { asked.push(l); return { ok: false, plan: false, commands: [], error: 'rig_exists_stopped' }; },
    async reseat(...a: unknown[]) { asked.push(a[3]); return { ok: false, commands: [], added: [], removed: [], error: 'no_fallback' }; } } as never);
  const launch = { spec: 'team', name: 'team', cwd: '/w', specId: id };
  asker.send({ type: 'openrig.launch', requestId: 'l', launch });
  asker.send({ type: 'openrig.seats', requestId: 's', rig: 'team', seats: { 'dev.build': 1 }, fallback: 'dev-qa@team' });
  asker.send({ type: 'openrig.seats', requestId: 't', rig: 'team', seats: { 'dev.build': 1 } });
  asker.send({ type: 'openrig.seats', requestId: 'u', rig: 'team', seats: { 'dev.build': 1 }, remove: ['dev.build-2'], add: [] });
  await until(() => asker.got.filter(m => m.type === 'openrig.reseated').length === 3);
  expect(asked).toEqual([launch, { noRemove: false, noPaths: false, fallback: 'dev-qa@team' }, { noRemove: false, noPaths: false }, { noRemove: false, noPaths: false, remove: ['dev.build-2'], add: [] }]);
  expect(asker.got).toContainEqual(expect.objectContaining({ type: 'openrig.launched', error: 'rig_exists_stopped' }));
  expect(asker.got).toContainEqual(expect.objectContaining({ type: 'openrig.reseated', requestId: 's', error: 'no_fallback' }));
});
