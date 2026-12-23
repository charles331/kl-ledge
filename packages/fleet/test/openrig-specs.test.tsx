// @vitest-environment jsdom
// #164: OpenRig's specs through the fleet: each ask goes to its machine, an older daemon is refused here, and an answer never lands
// on another machine's list.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import type { ClientMessage, ServerMessage, SpecDetail, SpecList } from '@ledge/protocol';
import type { DaemonClient, DaemonStatus } from '../src/client';
import { createFleetClient } from '../src/fleet';
import { LOCAL_MACHINE } from '../src/machines';
import { fakeSession } from './mockDaemon';
import { OPENRIG_SPEC_CHECK_WAIT_MS, OPENRIG_SPEC_WAIT_MS, readOpenRigSpec, setOpenRigSpecSearch, useOpenRigSpecs, validateOpenRigSpec } from '../src/openrigSpecs';

afterEach(() => { cleanup(); vi.useRealTimers(); });

const remote = { id: 'server', label: 'dev-server', url: 'ws://127.0.0.1:47832', ssh: 'dev-server' };
function peer() {
  let status: DaemonStatus = 'connecting';
  const messages = new Set<(m: ServerMessage) => void>(), statuses = new Set<(s: DaemonStatus) => void>();
  const sent: ClientMessage[] = [];
  const set = (s: DaemonStatus) => { status = s; statuses.forEach(f => f(s)); };
  const client: DaemonClient = { connect: () => set('open'), close: () => set('unreachable'), status: () => status, send: m => { sent.push(m); }, onMessage: f => { messages.add(f); return () => { messages.delete(f); }; }, onStatus: f => { statuses.add(f); return () => { statuses.delete(f); }; } };
  return { client, sent, set, listeners: messages, emit: (m: ServerMessage) => act(() => { messages.forEach(f => f(m)); }) };
}
const daemon = (specs: boolean) => ({ version: '0.84.0', install: 'npm' as const, systemd: true, openrig: true, ...(specs ? { openrigSpecs: true } : {}) });
function setup(specs = { local: true, server: true }) {
  const local = peer(), server = peer(), extra = peer();
  const client = createFleetClient([LOCAL_MACHINE, remote], o => (o.url === LOCAL_MACHINE.url ? local : o.url.endsWith('/ssh/dev-server') ? server : extra).client);
  const got: ServerMessage[] = []; client.onMessage(m => got.push(m)); client.connect();
  const hello = () => server.emit({ type: 'snapshot', sessions: [fakeSession('s')], daemon: daemon(specs.server), sshAlias: remote.ssh } as ServerMessage);
  local.emit({ type: 'snapshot', sessions: [fakeSession('l')], daemon: daemon(specs.local) }); hello();
  return { client, local, server, got, hello };
}
const id = '0123456789abcdef';
const list = (name: string): SpecList => ({ specs: [{ id, name, group: 'repo', path: '/p/openrig/rig.yaml' }], library: 'ok', searchRepos: true });
const detail: SpecDetail = { entry: list('a').specs[0]!, yaml: 'name: a', pods: [], folders: [] };
const lists = (p: { sent: ClientMessage[] }) => p.sent.filter(m => m.type === 'openrig.specList');
const rid = (m: ClientMessage | undefined) => (m as { requestId: string }).requestId;
const ANSWERS = ['openrig.specListed', 'openrig.specDetailed', 'openrig.specValidated', 'openrig.specSearched'];
const answers = (got: ServerMessage[]) => got.filter(m => ANSWERS.includes(m.type));
const asks: ClientMessage[] = [
  { type: 'openrig.specList', requestId: 'l' }, { type: 'openrig.specDetail', requestId: 'd', id }, { type: 'openrig.specValidate', requestId: 'v', id }, { type: 'openrig.specSearch', requestId: 's', on: false }
];
const refused = (error: string, search = error) => [
  { type: 'openrig.specListed', requestId: 'l', machineId: 'server', error }, { type: 'openrig.specDetailed', requestId: 'd', machineId: 'server', error },
  { type: 'openrig.specValidated', requestId: 'v', machineId: 'server', error }, { type: 'openrig.specSearched', requestId: 's', machineId: 'server', ok: false, error: search }
];

describe('#164 fleet routing of the specs', () => {
  it('routes each ask to its machine and tags the answer', () => {
    const { client, local, server, got } = setup();
    for (const m of asks) client.send({ ...m, machineId: 'server' } as ClientMessage);
    expect(server.sent.slice(-4)).toEqual(asks);
    expect(local.sent.filter(m => m.type.startsWith('openrig.'))).toEqual([]);
    local.emit({ type: 'openrig.specListed', requestId: 'l', list: list('local') }); // not the machine asked
    server.emit({ type: 'openrig.specListed', requestId: 'l', list: list('server') });
    server.emit({ type: 'openrig.specSearched', requestId: 's', ok: true, searchRepos: false });
    expect(answers(got)).toEqual([
      { type: 'openrig.specListed', requestId: 'l', machineId: 'server', list: list('server') },
      { type: 'openrig.specSearched', requestId: 's', machineId: 'server', ok: true, searchRepos: false }
    ]);
  });
  it('a daemon without openrigSpecs answers outdated and is sent nothing', () => {
    const { client, server, got } = setup({ local: true, server: false });
    for (const m of asks) client.send({ ...m, machineId: 'server' } as ClientMessage);
    expect(server.sent.filter(m => m.type.startsWith('openrig.'))).toEqual([]);
    expect(answers(got)).toEqual(refused('outdated'));
  });
  it('a machine offline answers offline; a setting already sent is uncertain', () => {
    const { client, server, got } = setup();
    for (const m of asks) client.send({ ...m, machineId: 'server' } as ClientMessage);
    act(() => server.set('unreachable'));
    expect(answers(got)).toEqual(refused('offline', 'uncertain'));
    got.length = 0;
    for (const m of asks) client.send({ ...m, machineId: 'server' } as ClientMessage);
    expect(answers(got)).toEqual(refused('offline'));
  });
  it('a daemon that refuses one by name fails only the spec asks', () => {
    const { client, server, got } = setup();
    client.send({ type: 'openrig.asks', requestId: 'a', machineId: 'server' });
    client.send({ type: 'openrig.specDetail', requestId: 'd', id, machineId: 'server' });
    server.emit({ type: 'error', message: 'invalid message', request: 'openrig.specDetail' });
    expect(got.at(-1)).toEqual({ type: 'openrig.specDetailed', requestId: 'd', machineId: 'server', error: 'outdated' });
    expect(got.some(m => m.type === 'openrig.asksChanged')).toBe(false);
  });
});

describe('#164 useOpenRigSpecs', () => {
  it('asks when shown and on reload, and drops an answer a later ask replaced', () => {
    const { client, local } = setup();
    const { result } = renderHook(() => useOpenRigSpecs(client, 'local'));
    const first = rid(lists(local)[0]);
    act(() => result.current.reload());
    const second = rid(lists(local)[1]);
    expect(lists(local)).toHaveLength(2);
    local.emit({ type: 'openrig.specListed', requestId: second, list: list('new') });
    local.emit({ type: 'openrig.specListed', requestId: first, list: list('old') });
    expect(result.current.list).toEqual(list('new'));
    expect(result.current.error).toBeUndefined();
  });
  it('a failure keeps the last list beside it, and the next answer clears it', () => {
    const { client, local } = setup();
    const { result } = renderHook(() => useOpenRigSpecs(client, 'local'));
    local.emit({ type: 'openrig.specListed', requestId: rid(lists(local)[0]), list: list('a') });
    act(() => result.current.reload());
    local.emit({ type: 'openrig.specListed', requestId: rid(lists(local)[1]), error: 'EACCES' });
    expect(result.current).toMatchObject({ list: list('a'), error: 'failed' });
    act(() => result.current.reload());
    local.emit({ type: 'openrig.specListed', requestId: rid(lists(local)[2]), list: list('b') });
    expect(result.current.list).toEqual(list('b'));
    expect(result.current.error).toBeUndefined();
  });
  it('another machine: its own list only, the former one\'s late answer dropped', () => {
    const { client, local, server } = setup();
    const renders: (string | undefined)[] = [];
    const { result, rerender } = renderHook(({ m }) => { const r = useOpenRigSpecs(client, m); if (m === 'server') renders.push(r.list?.specs[0]?.name); return r; }, { initialProps: { m: 'local' } });
    local.emit({ type: 'openrig.specListed', requestId: rid(lists(local)[0]), list: list('local') });
    act(() => result.current.reload());
    rerender({ m: 'server' });
    expect(result.current.list).toBeNull();
    local.emit({ type: 'openrig.specListed', requestId: rid(lists(local)[1]), list: list('late') });
    expect(result.current.list).toBeNull();
    server.emit({ type: 'openrig.specListed', requestId: rid(lists(server)[0]), list: list('server') });
    expect(result.current.list).toEqual(list('server'));
    expect(renders.filter(n => n !== undefined && n !== 'server')).toEqual([]);
  });
  it('an older daemon is outdated, with no list', () => {
    const { client } = setup({ local: true, server: false });
    const { result } = renderHook(() => useOpenRigSpecs(client, 'server'));
    expect(result.current).toMatchObject({ list: null, error: 'outdated' });
  });
  it('a machine that drops is offline with its list kept, and is asked again when it is back', () => {
    const { client, server, hello } = setup();
    const { result } = renderHook(() => useOpenRigSpecs(client, 'server'));
    server.emit({ type: 'openrig.specListed', requestId: rid(lists(server)[0]), list: list('server') });
    act(() => server.set('unreachable'));
    expect(result.current).toMatchObject({ list: list('server'), error: 'offline' });
    const before = lists(server).length;
    act(() => server.set('open')); hello();
    expect(lists(server).length).toBe(before + 1);
    server.emit({ type: 'openrig.specListed', requestId: rid(lists(server).at(-1)), list: list('back') });
    expect(result.current).toMatchObject({ list: list('back') });
    expect(result.current.error).toBeUndefined();
  });
  it('no machine: nothing is asked', () => {
    const { client, local, server } = setup();
    expect(renderHook(() => useOpenRigSpecs(client, null)).result.current.list).toBeNull();
    expect([...lists(local), ...lists(server)]).toEqual([]);
  });
});

describe('#164 readOpenRigSpec', () => {
  it('gives the spec of the machine asked', async () => {
    const { client, server } = setup();
    const read = readOpenRigSpec(client, 'server', id), ask = server.sent.at(-1);
    expect(ask).toMatchObject({ type: 'openrig.specDetail', id });
    server.emit({ type: 'openrig.specDetailed', requestId: rid(ask), detail });
    expect(await read).toMatchObject({ machineId: 'server', detail });
  });
  it('settles when nothing answers', async () => {
    vi.useFakeTimers();
    const { client } = setup();
    const read = readOpenRigSpec(client, 'local', id);
    vi.advanceTimersByTime(OPENRIG_SPEC_WAIT_MS);
    expect(await read).toMatchObject({ error: 'timeout' });
  });
  it('is offline at once without a connection, and when it drops', async () => {
    const p = peer();
    expect(await readOpenRigSpec(p.client, 'local', id)).toMatchObject({ error: 'offline' });
    expect(p.sent).toEqual([]);
    p.set('open');
    const read = readOpenRigSpec(p.client, 'local', id);
    p.set('unreachable');
    expect(await read).toMatchObject({ error: 'offline' });
    expect(p.listeners.size).toBe(0);
  });
});

describe('#164 validateOpenRigSpec', () => {
  const check = { kind: 'validate' as const, at: 1, ok: false, stages: [], errors: ['pods: required'], warnings: [] };
  it('gives what OpenRig said of the spec of the machine asked', async () => {
    const { client, local, server } = setup();
    const read = validateOpenRigSpec(client, 'server', id), ask = server.sent.at(-1);
    expect(ask).toMatchObject({ type: 'openrig.specValidate', id });
    local.emit({ type: 'openrig.specValidated', requestId: rid(ask), check: { ...check, ok: true } }); // not the machine asked
    server.emit({ type: 'openrig.specValidated', requestId: rid(ask), check });
    expect(await read).toMatchObject({ machineId: 'server', check });
  });
  it('an older daemon is outdated', async () => {
    const { client } = setup({ local: true, server: false });
    expect(await validateOpenRigSpec(client, 'server', id)).toMatchObject({ error: 'outdated' });
  });
  it('without an answer it carries an error and no check: nothing is known of the spec', async () => {
    vi.useFakeTimers();
    const { client } = setup();
    const read = validateOpenRigSpec(client, 'local', id);
    vi.advanceTimersByTime(OPENRIG_SPEC_CHECK_WAIT_MS);
    const said = await read;
    expect(said).toMatchObject({ error: 'timeout' });
    expect(said.check).toBeUndefined();
    const p = peer();
    expect(await validateOpenRigSpec(p.client, 'local', id)).toMatchObject({ error: 'offline' });
    expect(p.sent).toEqual([]);
  });
});

describe('#164 setOpenRigSpecSearch', () => {
  it('sends the choice to its machine and gives what it kept', async () => {
    const { client, server } = setup();
    const set = setOpenRigSpecSearch(client, 'server', false), ask = server.sent.at(-1);
    expect(ask).toMatchObject({ type: 'openrig.specSearch', on: false });
    server.emit({ type: 'openrig.specSearched', requestId: rid(ask), ok: true, searchRepos: false });
    expect(await set).toMatchObject({ ok: true, searchRepos: false });
  });
  it('is offline when nothing was sent, uncertain when the connection drops after', async () => {
    const p = peer();
    expect(await setOpenRigSpecSearch(p.client, 'local', true)).toMatchObject({ ok: false, error: 'offline' });
    p.set('open');
    const set = setOpenRigSpecSearch(p.client, 'local', true);
    p.set('unreachable');
    expect(await set).toMatchObject({ ok: false, error: 'uncertain' });
    expect(p.listeners.size).toBe(0);
  });
});
