import type { SeatAnswer, SeatAsk } from '@ledge/protocol';
import type { DaemonClient } from './client';

/** How long a seat's screen or its list of tasks is waited for. */
export const SEAT_READ_WAIT_MS = 75_000;
/** How long a gesture is waited for: a new model now is a snapshot, a stop and a launch, each with its own delay in the daemon. */
export const SEAT_WAIT_MS = 10 * 60_000;

/** Why no answer came: nothing was sent (`offline`, `outdated`: that machine's Ledge is too old), a read had none (`offline`, `timeout`),
 *  or a gesture may have been done there (`uncertain`). */
export type SeatAskError = 'offline' | 'outdated' | 'timeout' | 'uncertain';

let next = 0;

/** One gesture on an agent's seat, by its full session name. Always settles: with the daemon's answer, else `ok` false and `error`. */
export function askSeat(client: DaemonClient, machine: string, seat: string, ask: SeatAsk): Promise<SeatAnswer & { error?: SeatAskError }> {
  if (client.status() !== 'open') return Promise.resolve({ ok: false, error: 'offline' });
  const requestId = `openrig-seat-${++next}`, read = ask.kind === 'read' || ask.kind === 'capture' || ask.kind === 'plan';
  return new Promise(resolve => {
    const end = (a: SeatAnswer & { error?: SeatAskError }) => { clearTimeout(timer); off(); offStatus(); resolve(a); };
    const timer = setTimeout(() => end({ ok: false, error: read ? 'timeout' : 'uncertain' }), read ? SEAT_READ_WAIT_MS : SEAT_WAIT_MS);
    const off = client.onMessage(m => {
      if (m.type !== 'openrig.seatAnswer' || m.requestId !== requestId) return;
      if (m.answer) return end(m.answer);
      end(m.error === 'offline' || m.error === 'outdated' || m.error === 'uncertain' ? { ok: false, error: m.error } : { ok: false, reason: 'failed' });
    });
    const offStatus = client.onStatus(s => { if (s !== 'open') end({ ok: false, error: read ? 'offline' : 'uncertain' }); });
    client.send({ type: 'openrig.seatAsk', requestId, machineId: machine, seat, ask });
  });
}
