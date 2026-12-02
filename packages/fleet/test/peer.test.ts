import { describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { ClientMessage, ServerMessage } from '@ledge/protocol';
import type { DaemonClient, DaemonStatus } from '../src/client';
import { acceptPeerIdentity, setPeerName, usePeer } from '../src/peer';

/** A client stand-in: what it sent, its status, and a way to make the daemon speak. */
function fakeClient(status: DaemonStatus = 'open') {
  const sent: ClientMessage[] = [];
  const msgFns = new Set<(m: ServerMessage) => void>(), statusFns = new Set<(s: DaemonStatus) => void>();
  let now = status;
  const client = {
    connect() {}, close() {}, send: (m: ClientMessage) => { if (now === 'open') sent.push(m); }, status: () => now,
    onMessage: (f: (m: ServerMessage) => void) => { msgFns.add(f); return () => { msgFns.delete(f); }; },
    onStatus: (f: (s: DaemonStatus) => void) => { statusFns.add(f); return () => { statusFns.delete(f); }; }
  } as DaemonClient;
  return {
    client, sent,
    say: (m: ServerMessage) => msgFns.forEach(f => f(m)),
    become: (s: DaemonStatus) => { now = s; statusFns.forEach(f => f(s)); }
  };
}

describe('the peer view (#81)', () => {
  it('asks peer.status, takes its answer, then each peer.state', () => {
    const f = fakeClient();
    const { result } = renderHook(() => usePeer(f.client));
    const ask = f.sent[0] as Extract<ClientMessage, { type: 'peer.status' }>;
    expect(ask.type).toBe('peer.status');
    act(() => f.say({ type: 'peer.status.result', requestId: ask.requestId, name: 'PC', hostname: 'GCH-LAPTOP', machines: [] }));
    expect(result.current).toEqual({ name: 'PC', hostname: 'GCH-LAPTOP', machines: [] });
    act(() => f.say({ type: 'peer.state', name: 'Bureau', hostname: 'GCH-LAPTOP', machines: [] }));
    expect(result.current?.name).toBe('Bureau');
  });

  it('asks again when the socket opens, since a send on a closed one is dropped', () => {
    const f = fakeClient('connecting');
    renderHook(() => usePeer(f.client));
    expect(f.sent).toEqual([]);
    act(() => f.become('open'));
    expect(f.sent.map(m => m.type)).toEqual(['peer.status']);
  });

  it('asks nothing when the daemon has no peer link', () => {
    const f = fakeClient();
    const { result } = renderHook(() => usePeer(f.client, false));
    expect(f.sent).toEqual([]);
    expect(result.current).toBeNull();
  });

  it('a new name: the daemon’s answer, offline at once when not connected, or a timeout', async () => {
    const f = fakeClient();
    const asked = setPeerName(f.client, 'Bureau');
    const m = f.sent[0] as Extract<ClientMessage, { type: 'peer.name.set' }>;
    expect(m).toMatchObject({ type: 'peer.name.set', name: 'Bureau' });
    f.say({ type: 'peer.name.result', requestId: m.requestId, ok: true, name: 'Bureau' });
    await expect(asked).resolves.toEqual({ ok: true, name: 'Bureau' });
    await expect(setPeerName(fakeClient('unreachable').client, 'X')).resolves.toEqual({ ok: false, code: 'offline' });
    vi.useFakeTimers();
    try {
      const late = setPeerName(f.client, null, 1000);
      vi.advanceTimersByTime(1000);
      await expect(late).resolves.toEqual({ ok: false, code: 'timeout' });
    } finally { vi.useRealTimers(); }
  });

  it('accepts a new identity: the daemon\'s counts, offline at once, a timeout with no answer', async () => {
    const f = fakeClient();
    const asked = acceptPeerIdentity(f.client, 'VM', 'send');
    const ask = f.sent[0] as Extract<ClientMessage, { type: 'peer.identity.accept' }>;
    expect(ask).toMatchObject({ type: 'peer.identity.accept', address: 'VM', mode: 'send' });
    f.say({ type: 'peer.identity.result', requestId: 'other', ok: true, sent: 9, dropped: 0 });
    f.say({ type: 'peer.identity.result', requestId: ask.requestId, ok: true, sent: 3, dropped: 0 });
    await expect(asked).resolves.toEqual({ ok: true, sent: 3, dropped: 0 });
    await expect(acceptPeerIdentity(fakeClient('connecting').client, 'VM', 'drop')).resolves.toEqual({ ok: false, sent: 0, dropped: 0, code: 'offline' });
    vi.useFakeTimers();
    try {
      const late = acceptPeerIdentity(f.client, 'VM', 'drop', 50);
      vi.advanceTimersByTime(60);
      await expect(late).resolves.toEqual({ ok: false, sent: 0, dropped: 0, code: 'timeout' });
    } finally { vi.useRealTimers(); }
  });
});
