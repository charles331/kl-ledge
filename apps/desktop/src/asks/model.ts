import type { HumanAsk, OpenRigAnswered, Session } from '@ledge/protocol';

/** The machine of an ask that does not say its own: this computer's (an ask of the fleet's view of every machine says it, `machineId`). */
export const ASKS_MACHINE = 'local';
/** The machine whose OpenRig holds an ask: its seat is a seat of that machine, and an answer goes back there. */
export const askMachine = (a: HumanAsk & { machineId?: string }): string => a.machineId ?? ASKS_MACHINE;
/** Whether a session is the asking seat on the asks' machine: the same rig and seat on another machine is another seat (review). */
export const isAskSeat = (s: Session, seat: string, machine = ASKS_MACHINE): boolean =>
  s.rig?.seat === seat && s.state !== 'exited' && (s.machineId ?? 'local') === machine;
/** How an answer ended, for its card: done (sent, or settled elsewhere), recorded (other questions wait), or not sent (why, retry). */
export type AnswerEnd =
  | { kind: 'sent' } | { kind: 'already' }
  | { kind: 'recorded'; remaining: readonly string[] }
  | { kind: 'failed'; error: string; message?: string };

export function endOf(r: OpenRigAnswered): AnswerEnd {
  if (r.ok) return r.outcome === 'recorded' ? { kind: 'recorded', remaining: r.remaining ?? [] } : r.outcome === 'already' ? { kind: 'already' } : { kind: 'sent' };
  // A closed or vanished row is no error: it was settled elsewhere (the block says so).
  if (r.error === 'closed' || r.error === 'not_found') return { kind: 'already' };
  return { kind: 'failed', error: r.error ?? 'unreachable', ...(r.message ? { message: r.message } : {}) };
}

/** The Rigs icon's amber badge (#40 D7): OpenRig's open requests, without the updates, which only wait for « Vu ». */
export const openRequests = (view: { asks: readonly Pick<HumanAsk, 'kind'>[] } | undefined): number => (view?.asks ?? []).filter(a => a.kind !== 'update').length;
