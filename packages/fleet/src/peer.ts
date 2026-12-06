import { useEffect, useState } from 'react';
import type { PeerStatus } from '@ledge/protocol';
import type { DaemonClient } from './client';

/** What the local daemon says of the machines it links to (cross-machine sessions, spec 2026-12-02): the name in force, which other
 *  machines write to it as, the hostname it falls back to, and each other machine's link. */
export interface PeerView { name: string; hostname?: string; machines: readonly PeerStatus[] }

/** How long a `peer.name.set` waits for its answer before saying the daemon did not answer. */
export const PEER_ANSWER_MS = 10_000;
let next = 0;

/** The local daemon's peer view: asked once (`peer.status`), then kept current by its `peer.state` broadcasts. Null until it answers,
 *  and while `enabled` is false (a daemon without the `peer` capability, which would not answer). */
export function usePeer(client: DaemonClient, enabled = true): PeerView | null {
  const [view, setView] = useState<PeerView | null>(null);
  useEffect(() => {
    if (!enabled) return;
    const requestId = `peer-${++next}`;
    const off = client.onMessage(m => {
      if (m.type === 'peer.status.result' && m.requestId === requestId) setView({ name: m.name, ...(m.hostname ? { hostname: m.hostname } : {}), machines: m.machines });
      else if (m.type === 'peer.state') setView({ name: m.name, hostname: m.hostname, machines: m.machines });
    });
    // A send on a closed socket is dropped: ask again each time it opens.
    const ask = () => client.send({ type: 'peer.status', requestId });
    if (client.status() === 'open') ask();
    const offStatus = client.onStatus(s => { if (s === 'open') ask(); });
    return () => { off(); offStatus(); };
  }, [client, enabled]);
  return enabled ? view : null;
}

/** The daemon's answer to a new name: `ok` with the name now in force, or why not (`name_invalid`, `unavailable`, `offline` when the
 *  local daemon is not connected, or `timeout` when no answer came within `PEER_ANSWER_MS`). */
export interface PeerNameResult { ok: boolean; name?: string; code?: string }

/** « Nom de cette machine »: asks the local daemon to take `name` (null: back to the hostname). */
export function setPeerName(client: DaemonClient, name: string | null, waitMs = PEER_ANSWER_MS): Promise<PeerNameResult> {
  const requestId = `peer-name-${++next}`;
  if (client.status() !== 'open') return Promise.resolve({ ok: false, code: 'offline' });
  return new Promise(resolve => {
    const timer = setTimeout(() => { off(); resolve({ ok: false, code: 'timeout' }); }, waitMs);
    const off = client.onMessage(m => {
      if (m.type !== 'peer.name.result' || m.requestId !== requestId) return;
      clearTimeout(timer); off();
      resolve({ ok: m.ok, name: m.name, ...(m.code ? { code: m.code } : {}) });
    });
    client.send({ type: 'peer.name.set', requestId, name });
  });
}

/** The daemon's answer to an accepted identity: how many waiting items left for the new daemon (`sent`) or were dropped, or why
 *  not (`identity_none`, `machine_unknown`, `offline` when the local daemon is not connected, `timeout` with no answer). */
export interface PeerIdentityResult { ok: boolean; sent: number; dropped: number; code?: string }

/** « Accepter et envoyer / jeter » (#81, an identity change in Settings › Machines): asks the local daemon to take `address`'s new
 *  identity, sending what waits for it (`send`) or dropping it (`drop`). */
export function acceptPeerIdentity(client: DaemonClient, address: string, mode: 'send' | 'drop', waitMs = PEER_ANSWER_MS): Promise<PeerIdentityResult> {
  const requestId = `peer-identity-${++next}`;
  if (client.status() !== 'open') return Promise.resolve({ ok: false, sent: 0, dropped: 0, code: 'offline' });
  return new Promise(resolve => {
    const timer = setTimeout(() => { off(); resolve({ ok: false, sent: 0, dropped: 0, code: 'timeout' }); }, waitMs);
    const off = client.onMessage(m => {
      if (m.type !== 'peer.identity.result' || m.requestId !== requestId) return;
      clearTimeout(timer); off();
      resolve({ ok: m.ok, sent: m.sent, dropped: m.dropped, ...(m.code ? { code: m.code } : {}) });
    });
    client.send({ type: 'peer.identity.accept', requestId, address, mode });
  });
}
