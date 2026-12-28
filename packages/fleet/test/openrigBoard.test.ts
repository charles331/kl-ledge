// @vitest-environment jsdom
// #162: the Missions board through the fleet — its messages routed to their machine, an older daemon refused here, and the board
// hook keeping its last read, marked stale, when the machine cannot give a fresh one.
import { describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { BoardCard, ClientMessage, OpenRigBoardChanged, ServerMessage } from '@ledge/protocol';
import type { DaemonClient, DaemonStatus } from '../src/client';
import { createFleetClient } from '../src/fleet';
import { LOCAL_MACHINE } from '../src/machines';
import { fakeSession } from './mockDaemon';
import { CARD_DETAIL_MS, sendAttach, sendNote, sendRequest, sendUnblock, setArchiveAfter, setupGate, useCardDetail, useOpenRigArchive, useOpenRigBoard } from '../src/openrigBoard';

const remote = { id: 'server', label: 'dev-server', url: 'ws://127.0.0.1:47832', ssh: 'dev-server' };
function peer() {
  let status: DaemonStatus = 'connecting';
  const messages = new Set<(m: ServerMessage) => void>(), statuses = new Set<(s: DaemonStatus) => void>();
  const sent: ClientMessage[] = [];
  const set = (s: DaemonStatus) => { status = s; statuses.forEach(f => f(s)); };
  const client: DaemonClient = { connect: () => set('open'), close: () => set('unreachable'), status: () => status, send: m => { sent.push(m); }, onMessage: f => { messages.add(f); return () => { messages.delete(f); }; }, onStatus: f => { statuses.add(f); return () => { statuses.delete(f); }; } };
  return { client, sent, set, emit: (m: ServerMessage) => act(() => { messages.forEach(f => f(m)); }) };
}
const daemon = (board: boolean, archive = board, tasks = board) => ({ version: '0.81.0', install: 'npm' as const, systemd: true, openrig: true, openrigRig: true, ...(board ? { openrigBoard: true } : {}), ...(archive ? { openrigArchive: true } : {}), ...(tasks ? { openrigTasks: true } : {}) });
function setup(board = { local: true, server: true }, archive = board, tasks = board) {
  const local = peer(), server = peer(), extra = peer();
  const client = createFleetClient([LOCAL_MACHINE, remote], o => o.url === LOCAL_MACHINE.url ? local.client : o.url.endsWith('/ssh/dev-server') ? server.client : extra.client);
  const got: ServerMessage[] = []; client.onMessage(m => got.push(m)); client.connect();
  local.emit({ type: 'snapshot', sessions: [fakeSession('l')], daemon: daemon(board.local, archive.local, tasks.local) });
  server.emit({ type: 'snapshot', sessions: [fakeSession('s')], daemon: daemon(board.server, archive.server, tasks.server), sshAlias: remote.ssh } as ServerMessage);
  return { client, local, server, got };
}
const GATE = { state: 'ready' as const, isDefault: true, appAnswers: true };
const card = (id: string, over: Partial<BoardCard> = {}): BoardCard => ({ id, column: 'running', kind: 'working', since: '2026-12-21T10:00:00.000Z', title: id, asks: [], updates: 0, ...over });
const changed = (cards: unknown[], over: Partial<OpenRigBoardChanged> = {}): OpenRigBoardChanged =>
  ({ type: 'openrig.boardChanged', openrig: 'ok', gate: GATE, missions: [], cards, ...over });
const rid = (m: ClientMessage | undefined) => (m as { requestId: string }).requestId;

describe('#162 fleet routing', () => {
  it('routes openrig.board to its machine; the answer and the pushes come back tagged with it, never from another machine', () => {
    const { client, server, local, got } = setup();
    const boards = () => got.filter(m => m.type === 'openrig.boardChanged');
    client.send({ type: 'openrig.board', requestId: 'b1', machineId: 'server' });
    expect(server.sent.at(-1)).toEqual({ type: 'openrig.board', requestId: 'b1' });
    expect(local.sent.some(m => m.type === 'openrig.board')).toBe(false);
    server.emit(changed([card('a')], { requestId: 'b1' }));
    local.emit(changed([card('x')], { requestId: 'b1' })); // not the machine asked
    server.emit(changed([card('a'), card('b')])); // a push
    expect(boards()).toEqual([
      { ...changed([card('a')], { requestId: 'b1' }), machineId: 'server' },
      { ...changed([card('a'), card('b')]), machineId: 'server' }
    ]);
  });

  it('every board message of a daemon without daemon.openrigBoard is refused here, outdated, nothing sent', () => {
    const { client, server, got } = setup({ local: true, server: false });
    client.send({ type: 'openrig.board', requestId: 'b1', machineId: 'server' });
    client.send({ type: 'openrig.card', requestId: 'c1', machineId: 'server', id: 'a' });
    client.send({ type: 'openrig.request', requestId: 'r1', machineId: 'server', id: 'abcd1234', text: 'x', target: { kind: 'coordinator' }, urgency: 'routine', askBeforeTeam: true });
    client.send({ type: 'openrig.unblock', requestId: 'u1', machineId: 'server', qitemId: 'a', gesture: 'wake' });
    client.send({ type: 'openrig.note', requestId: 'n1', machineId: 'server', qitemId: 'a', mode: 'comment', text: 'x' });
    client.send({ type: 'openrig.attach', requestId: 't1', machineId: 'server', qitemId: 'a', mission: null });
    client.send({ type: 'openrig.gate.setup', requestId: 'g1', machineId: 'server', step: 'connect' });
    expect(server.sent.filter(m => m.type.startsWith('openrig.'))).toEqual([]);
    expect(got.filter(m => 'requestId' in m && ['b1', 'c1', 'r1', 'u1', 'n1', 't1', 'g1'].includes(String(m.requestId)))).toEqual([
      { type: 'openrig.boardChanged', requestId: 'b1', machineId: 'server', openrig: 'unreachable', gate: { state: 'unreachable', isDefault: false, appAnswers: false }, missions: [], cards: [], error: 'outdated' },
      { type: 'openrig.cardDetail', requestId: 'c1', machineId: 'server', id: 'a', thread: [], proofs: [], history: [], error: 'outdated' },
      { type: 'openrig.requested', requestId: 'r1', machineId: 'server', ok: false, error: 'outdated' },
      { type: 'openrig.unblocked', requestId: 'u1', machineId: 'server', ok: false, error: 'outdated' },
      { type: 'openrig.noted', requestId: 'n1', machineId: 'server', ok: false, error: 'outdated' },
      { type: 'openrig.attached', requestId: 't1', machineId: 'server', ok: false, error: 'outdated' },
      { type: 'openrig.gate.setupDone', requestId: 'g1', machineId: 'server', ok: false, error: 'outdated' }
    ]);
  });

  it('a board daemon without daemon.openrigTasks gets no attach, nor a gesture naming a row or a seat, which it would apply to the whole card (#217)', () => {
    const board = { local: true, server: true };
    const { client, server, got } = setup(board, board, { local: true, server: false });
    client.send({ type: 'openrig.attach', requestId: 't1', machineId: 'server', qitemId: 'a', mission: 'M1' });
    client.send({ type: 'openrig.unblock', requestId: 'u1', machineId: 'server', qitemId: 'a', gesture: 'cancel', row: 'b' });
    client.send({ type: 'openrig.note', requestId: 'n1', machineId: 'server', qitemId: 'a', mode: 'comment', text: 'x', row: 'b' });
    client.send({ type: 'openrig.note', requestId: 'n2', machineId: 'server', qitemId: 'a', mode: 'say_now', text: 'x', to: 'dev@rig' });
    expect(server.sent.filter(m => m.type.startsWith('openrig.'))).toEqual([]);
    expect(got.filter(m => 'error' in m && m.error === 'outdated').map(m => (m as { requestId: string }).requestId)).toEqual(['t1', 'u1', 'n1', 'n2']);
    // The gestures that daemon knows still reach it.
    client.send({ type: 'openrig.unblock', requestId: 'u2', machineId: 'server', qitemId: 'a', gesture: 'cancel' });
    expect(server.sent.at(-1)).toEqual({ type: 'openrig.unblock', requestId: 'u2', qitemId: 'a', gesture: 'cancel' });
  });

  it('a relaunch reaches its machine with the id that a retry keeps (#217)', () => {
    const { client, server } = setup();
    void sendNote(client, 'server', { qitemId: 'a', mode: 'relaunch', text: 'x', relaunchId: 'abcdef-12' });
    expect(server.sent.at(-1)).toEqual({ type: 'openrig.note', requestId: rid(server.sent.at(-1)), qitemId: 'a', mode: 'relaunch', text: 'x', relaunchId: 'abcdef-12' });
  });
  it('openrig.attach goes to its machine; its answer comes back tagged, and a drop after it left is uncertain (#217)', async () => {
    const { client, server, got } = setup();
    const sent = sendAttach(client, 'server', { qitemId: 'a', mission: null });
    const requestId = rid(server.sent.at(-1));
    expect(server.sent.at(-1)).toEqual({ type: 'openrig.attach', requestId, qitemId: 'a', mission: null });
    server.emit({ type: 'openrig.attached', requestId, ok: true, mission: 'M1' });
    expect(await sent).toEqual({ type: 'openrig.attached', requestId, machineId: 'server', ok: true, mission: 'M1' });
    client.send({ type: 'openrig.attach', requestId: 't2', machineId: 'server', qitemId: 'a', mission: 'M1' });
    act(() => server.set('unreachable'));
    expect(got.find(m => m.type === 'openrig.attached' && m.requestId === 't2')).toMatchObject({ ok: false, error: 'uncertain' });
  });

  it('a gesture sent whose machine drops is uncertain; a board read stays offline; a refusal by name fails only the board\'s asks', () => {
    const { client, server, got } = setup();
    client.send({ type: 'openrig.asks', requestId: 'a1', machineId: 'server' });
    client.send({ type: 'openrig.board', requestId: 'b1', machineId: 'server' });
    server.emit({ type: 'error', message: 'invalid message', request: 'openrig.board' });
    expect(got.at(-1)).toMatchObject({ type: 'openrig.boardChanged', requestId: 'b1', error: 'outdated' });
    expect(got.some(m => m.type === 'openrig.asksChanged')).toBe(false); // still pending
    client.send({ type: 'openrig.request', requestId: 'r1', machineId: 'server', id: 'abcd1234', text: 'x', target: { kind: 'coordinator' }, urgency: 'routine', askBeforeTeam: true });
    client.send({ type: 'openrig.board', requestId: 'b2', machineId: 'server' });
    act(() => server.set('unreachable'));
    expect(got.find(m => m.type === 'openrig.requested')).toMatchObject({ requestId: 'r1', ok: false, error: 'uncertain' });
    expect(got.find(m => m.type === 'openrig.boardChanged' && m.requestId === 'b2')).toMatchObject({ error: 'offline' });
  });
});

/** A client whose messages the test answers (one machine, `local`). */
function fake() {
  const listeners = new Set<(m: ServerMessage) => void>(), statuses = new Set<(s: DaemonStatus) => void>(), sent: ClientMessage[] = [];
  let status: DaemonStatus = 'open';
  const client = {
    send: (m: ClientMessage) => { sent.push(m); }, status: () => status,
    onMessage: (f: (m: ServerMessage) => void) => { listeners.add(f); return () => { listeners.delete(f); }; },
    onStatus: (f: (s: DaemonStatus) => void) => { statuses.add(f); return () => { statuses.delete(f); }; }
  } as unknown as DaemonClient;
  return { client, sent, emit: (m: ServerMessage) => act(() => listeners.forEach(f => f(m))), set: (s: DaemonStatus) => act(() => { status = s; statuses.forEach(f => f(s)); }) };
}

describe('#162 useOpenRigBoard', () => {
  it('asks once, takes its answer and every push of its machine, cards read leniently', () => {
    const { client, sent, emit } = fake();
    const { result } = renderHook(() => useOpenRigBoard(client, 'local'));
    expect(sent).toEqual([{ type: 'openrig.board', requestId: rid(sent[0]), machineId: 'local' }]);
    expect(result.current).toEqual({ stale: false });
    emit({ ...changed([card('a'), { id: 'z', kind: 'from-the-future' }], { requestId: rid(sent[0]) }), machineId: 'local' });
    expect(result.current.stale).toBe(false);
    expect(result.current.read?.cards.map(c => c.id)).toEqual(['a']);
    expect(result.current.read?.gate).toEqual(GATE);
    emit({ ...changed([card('a'), card('b')]), machineId: 'other' });
    expect(result.current.read?.cards).toHaveLength(1);
    emit({ ...changed([card('a'), card('b')]), machineId: 'local' });
    expect(result.current.read?.cards).toHaveLength(2);
  });

  it('an older daemon (no daemon.openrigBoard): no board, stale, error outdated', () => {
    const { client, sent, emit } = fake();
    const { result } = renderHook(() => useOpenRigBoard(client, 'local'));
    emit({ ...changed([], { requestId: rid(sent[0]), openrig: 'unreachable', error: 'outdated' }), machineId: 'local' });
    expect(result.current).toEqual({ error: 'outdated', stale: true });
  });

  it('OpenRig unreachable or the machine offline: the last board stays, marked stale; a fresh one clears it', () => {
    const { client, sent, emit, set } = fake();
    const { result } = renderHook(() => useOpenRigBoard(client, 'local'));
    emit({ ...changed([card('a')], { requestId: rid(sent[0]) }), machineId: 'local' });
    emit({ ...changed([], { openrig: 'unreachable', error: 'offline' }), machineId: 'local' });
    expect(result.current).toMatchObject({ stale: true, read: { cards: [{ id: 'a' }] } });
    emit({ ...changed([card('b')]), machineId: 'local' });
    expect(result.current).toMatchObject({ stale: false, read: { cards: [{ id: 'b' }] } });
    set('unreachable');
    expect(result.current).toMatchObject({ stale: true, read: { cards: [{ id: 'b' }] } });
    set('open'); // asked again when the machine comes back
    expect(sent.filter(m => m.type === 'openrig.board')).toHaveLength(2);
  });

  it('OpenRig stopped by its owner: the last board stays, marked stale, not emptied', () => {
    const { client, sent, emit } = fake();
    const { result } = renderHook(() => useOpenRigBoard(client, 'local'));
    emit({ ...changed([card('a')], { requestId: rid(sent[0]) }), machineId: 'local' });
    emit({ ...changed([], { openrig: 'stopped' }), machineId: 'local' });
    expect(result.current).toMatchObject({ stale: true, error: 'stopped', read: { cards: [{ id: 'a' }] } });
    emit({ ...changed([card('b')]), machineId: 'local' });
    expect(result.current).toMatchObject({ stale: false, read: { cards: [{ id: 'b' }] } });
  });
});

describe('#162 card detail and senders', () => {
  it('useCardDetail asks for one card and keeps its own answer', () => {
    const { client, sent, emit } = fake();
    const { result, rerender } = renderHook(({ id }) => useCardDetail(client, 'local', id), { initialProps: { id: 'a' as string | null } });
    expect(sent).toEqual([{ type: 'openrig.card', requestId: rid(sent[0]), machineId: 'local', id: 'a' }]);
    emit({ type: 'openrig.cardDetail', requestId: 'other', id: 'a', thread: [], proofs: [], history: [], error: 'x' });
    expect(result.current).toEqual({ loading: true });
    emit({ type: 'openrig.cardDetail', requestId: rid(sent[0]), machineId: 'local', id: 'a', thread: [{ at: 't', by: 'b', text: 'x', kind: 'note' }], proofs: [], history: [] });
    expect(result.current).toMatchObject({ loading: false, detail: { id: 'a', thread: [{ text: 'x' }] } });
    rerender({ id: null });
    expect(result.current).toEqual({ loading: false });
  });

  it('useCardDetail reads the card again when asked to, keeping what it had meanwhile and on a failure', () => {
    const { client, sent, emit } = fake();
    const { result, rerender } = renderHook(({ rev }) => useCardDetail(client, 'local', 'a', rev), { initialProps: { rev: 0 } });
    const detail = (text: string, error?: string) => emit({ type: 'openrig.cardDetail', requestId: rid(sent.at(-1)), machineId: 'local', id: 'a', thread: error && !text ? [] : [{ at: 't', by: 'b', text, kind: 'note' }], proofs: [], history: [], ...(error ? { error } : {}) });
    detail('one');
    rerender({ rev: 1 });
    expect(sent).toHaveLength(2);
    expect(result.current).toMatchObject({ loading: false, detail: { thread: [{ text: 'one' }] } });
    detail('', 'offline');
    expect(result.current.detail).toMatchObject({ thread: [{ text: 'one' }], error: 'offline' });
    rerender({ rev: 2 });
    detail('two', 'partial');
    expect(result.current.detail).toMatchObject({ thread: [{ text: 'two' }], error: 'partial' });
    rerender({ rev: 3 });
    detail('three');
    expect(result.current.detail!.error).toBeUndefined();
  });

  it('useCardDetail takes the first answer though a second one was asked meanwhile, and never an older one after a newer', () => {
    const { client, sent, emit } = fake();
    const { result, rerender } = renderHook(({ rev, id = 'a' }: { rev: number; id?: string }) => useCardDetail(client, 'local', id, rev), { initialProps: { rev: 0 } as { rev: number; id?: string } });
    const answer = (n: number, text: string) => emit({ type: 'openrig.cardDetail', requestId: rid(sent[n]), machineId: 'local', id: 'a', thread: [{ at: 't', by: 'b', text, kind: 'note' }], proofs: [], history: [] });
    rerender({ rev: 1 });
    answer(0, 'one');
    expect(result.current).toMatchObject({ loading: false, detail: { thread: [{ text: 'one' }] } });
    rerender({ rev: 2 });
    answer(2, 'three');
    answer(1, 'two');
    expect(result.current.detail).toMatchObject({ thread: [{ text: 'three' }] });
    // Another card and back, before the other one answered: the new answer is taken.
    rerender({ rev: 2, id: 'b' });
    rerender({ rev: 2, id: 'a' });
    answer(4, 'four');
    expect(result.current.detail).toMatchObject({ thread: [{ text: 'four' }] });
  });

  it('useCardDetail gives up on a detail that never comes, says OpenRig did not answer, and still takes a late answer', () => {
    vi.useFakeTimers();
    try {
      const { client, sent, emit } = fake();
      const { result, rerender } = renderHook(({ rev }) => useCardDetail(client, 'local', 'a', rev), { initialProps: { rev: 0 } });
      act(() => { vi.advanceTimersByTime(CARD_DETAIL_MS - 1); });
      expect(result.current).toEqual({ loading: true });
      act(() => { vi.advanceTimersByTime(1); });
      expect(result.current).toEqual({ loading: false, detail: { id: 'a', thread: [], proofs: [], history: [], error: 'unreachable' } });
      emit({ type: 'openrig.cardDetail', requestId: rid(sent[0]), machineId: 'local', id: 'a', thread: [{ at: 't', by: 'b', text: 'late', kind: 'note' }], proofs: [], history: [] });
      expect(result.current.detail).toMatchObject({ thread: [{ text: 'late' }] });
      expect(result.current.detail!.error).toBeUndefined();
      // A read again that never comes keeps what was read, with the error added.
      rerender({ rev: 1 });
      act(() => { vi.advanceTimersByTime(CARD_DETAIL_MS); });
      expect(result.current.detail).toMatchObject({ thread: [{ text: 'late' }], error: 'unreachable' });
      // An answer in time stops its timer.
      rerender({ rev: 2 });
      emit({ type: 'openrig.cardDetail', requestId: rid(sent[2]), machineId: 'local', id: 'a', thread: [{ at: 't', by: 'b', text: 'now', kind: 'note' }], proofs: [], history: [] });
      act(() => { vi.advanceTimersByTime(CARD_DETAIL_MS); });
      expect(result.current.detail).toMatchObject({ thread: [{ text: 'now' }] });
      expect(result.current.detail!.error).toBeUndefined();
    } finally { vi.useRealTimers(); }
  });

  it('each sender sends its message to one machine and resolves with its own answer only', async () => {
    const { client, sent, emit } = fake();
    const r = sendRequest(client, 'server', { id: 'abcd1234', text: 'x', target: { kind: 'coordinator' }, urgency: 'routine', askBeforeTeam: true });
    expect(sent.at(-1)).toMatchObject({ type: 'openrig.request', machineId: 'server', id: 'abcd1234' });
    emit({ type: 'openrig.requested', requestId: 'other', ok: false });
    emit({ type: 'openrig.requested', requestId: rid(sent.at(-1)), ok: true, qitemId: 'qitem-ledge-req-abcd1234' });
    await expect(r).resolves.toMatchObject({ ok: true, qitemId: 'qitem-ledge-req-abcd1234' });
    const u = sendUnblock(client, 'server', { qitemId: 'a', gesture: 'reassign', to: 'x@y' });
    expect(sent.at(-1)).toMatchObject({ type: 'openrig.unblock', qitemId: 'a', gesture: 'reassign', to: 'x@y' });
    emit({ type: 'openrig.unblocked', requestId: rid(sent.at(-1)), ok: true });
    await expect(u).resolves.toMatchObject({ ok: true });
    const n = sendNote(client, 'server', { qitemId: 'a', mode: 'comment', text: 'x' });
    emit({ type: 'openrig.noted', requestId: rid(sent.at(-1)), ok: true });
    await expect(n).resolves.toMatchObject({ ok: true });
    const g = setupGate(client, 'server', 'restart');
    expect(sent.at(-1)).toMatchObject({ type: 'openrig.gate.setup', step: 'restart' });
    emit({ type: 'openrig.gate.setupDone', requestId: rid(sent.at(-1)), ok: false, failed: 'restart' });
    await expect(g).resolves.toMatchObject({ ok: false, failed: 'restart' });
  });
});

// The board's archive and its « Livré » delay (docs/mockups/ledge-openrig-board-archive.md), behind daemon.openrigArchive.
describe('board archive through the fleet', () => {
  const archived = (requestId: string, cards: unknown[], over: Record<string, unknown> = {}): ServerMessage =>
    ({ type: 'openrig.archived', requestId, cards, missions: [], ...over }) as ServerMessage;

  it('routes openrig.archive and openrig.archiveAfter to their machine; a board daemon without the archive is refused here, outdated', () => {
    const { client, server, got } = setup({ local: true, server: true }, { local: true, server: false });
    client.send({ type: 'openrig.archive', requestId: 'a1', machineId: 'server' });
    client.send({ type: 'openrig.archiveAfter', requestId: 's1', machineId: 'server', ms: 259_200_000 });
    expect(server.sent.some(m => m.type === 'openrig.archive' || m.type === 'openrig.archiveAfter')).toBe(false);
    expect(got.filter(m => m.type === 'openrig.archived' || m.type === 'openrig.archiveAfterSet')).toEqual([
      { type: 'openrig.archived', requestId: 'a1', machineId: 'server', cards: [], error: 'outdated' },
      { type: 'openrig.archiveAfterSet', requestId: 's1', machineId: 'server', ok: false, error: 'outdated' }
    ]);
    const { client: c2, server: s2, got: g2 } = setup();
    c2.send({ type: 'openrig.archive', requestId: 'a2', machineId: 'server', before: 'x|y' });
    expect(s2.sent.at(-1)).toEqual({ type: 'openrig.archive', requestId: 'a2', before: 'x|y' });
    s2.emit(archived('a2', [card('old', { column: 'delivered', kind: 'delivered' })], { total: 1 }));
    expect(g2.filter(m => m.type === 'openrig.archived')).toEqual([{ ...archived('a2', [card('old', { column: 'delivered', kind: 'delivered' })], { total: 1 }), machineId: 'server' }]);
  });

  it('a delay sent when the machine drops before its answer is uncertain', async () => {
    const { client, server } = setup();
    const p = setArchiveAfter(client, 'server', 259_200_000);
    expect(rid(server.sent.at(-1))).toBeTruthy();
    act(() => server.set('unreachable'));
    expect(await p).toMatchObject({ type: 'openrig.archiveAfterSet', ok: false, error: 'uncertain' });
  });

  it('useOpenRigArchive: asks with the first page which card shows a row, and keeps the answer through the next ones', () => {
    const { client, server } = setup();
    const { result } = renderHook(() => useOpenRigArchive(client, 'server', true, 'row-1'));
    const first = server.sent.at(-1)!;
    expect(first).toMatchObject({ type: 'openrig.archive', showing: 'row-1' });
    server.emit(archived(rid(first), [], { total: 2, next: 'c1', shows: 'mission' }));
    act(() => result.current.more());
    expect(server.sent.at(-1)!).not.toHaveProperty('showing');
    server.emit(archived(rid(server.sent.at(-1)!), [], { total: 2 }));
    expect(result.current).toMatchObject({ shows: 'mission', hasMore: false });
  });

  it('useOpenRigArchive: reads the newest page when active, the next on more(), nothing when closed; an error is said', () => {
    const { client, server } = setup();
    const { result, rerender } = renderHook(({ on }) => useOpenRigArchive(client, 'server', on), { initialProps: { on: false } });
    expect(server.sent.some(m => m.type === 'openrig.archive')).toBe(false);
    rerender({ on: true });
    const first = server.sent.at(-1)!;
    expect(first).toMatchObject({ type: 'openrig.archive' });
    expect(first).not.toHaveProperty('before');
    expect(result.current.loading).toBe(true);
    server.emit(archived(rid(first), [card('a', { column: 'delivered', kind: 'delivered', mission: 'm1' })], { total: 2, next: 'c1', missions: [{ id: 'm1', title: 'm1' }] }));
    expect(result.current).toMatchObject({ cards: [{ id: 'a' }], missions: [{ id: 'm1' }], total: 2, hasMore: true, loading: false, partial: false });
    act(() => result.current.more());
    const second = server.sent.at(-1)!;
    expect(second).toMatchObject({ type: 'openrig.archive', before: 'c1' });
    server.emit(archived(rid(second), [card('b', { column: 'delivered', kind: 'canceled' }), card('a', { column: 'delivered', kind: 'delivered' })], { total: 2 }));
    expect(result.current.cards.map(c => c.id)).toEqual(['a', 'b']);
    expect(result.current.hasMore).toBe(false);
    act(() => result.current.reload());
    const third = server.sent.at(-1)!;
    expect(third).not.toHaveProperty('before');
    server.emit(archived(rid(third), [], { error: 'unreachable' }));
    expect(result.current).toMatchObject({ cards: [], error: 'unreachable', hasMore: false });
  });
});
