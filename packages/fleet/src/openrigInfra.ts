import type { OpenRigInfra, OpenRigLogText } from '@ledge/protocol';
import type { DaemonClient } from './client';
import { polledRead, type PolledError } from './polledRead';

export { longestGap, up } from './polledRead';

/** How long the log is waited for before the read is told `timeout`. */
export const OPENRIG_LOG_WAIT_MS = 15_000;

let next = 0;

type InfraError = PolledError<never>;
const useInfra = polledRead<OpenRigInfra>({
  name: 'openrig-infra', at: infra => Date.parse(infra.at),
  ask: (requestId, machineId) => ({ type: 'openrig.infra', requestId, machineId }),
  answer: m => (m.type === 'openrig.infraState' ? { requestId: m.requestId, machineId: m.machineId, value: m.infra, error: m.error } : null)
});

/** One machine's infrastructure, asked every `pollMs` (`polledRead`): the last reading stays beside an `error`. */
export function useOpenRigInfra(client: DaemonClient, machine: string | null, pollMs: number):
  { infra: OpenRigInfra | null; error?: InfraError; reload(): void } {
  const { value: infra, ...rest } = useInfra(client, machine, pollMs);
  return { infra, ...rest };
}

/** The end of the machine's OpenRig log, once. Always settles: with the daemon's (or the fleet's) answer, `offline` when the
 *  connection is not open or drops, `timeout` after `waitMs`. */
export function readOpenRigLog(client: DaemonClient, machine: string, waitMs = OPENRIG_LOG_WAIT_MS): Promise<OpenRigLogText> {
  const requestId = `openrig-log-${++next}`;
  const failed = (error: 'offline' | 'timeout'): OpenRigLogText => ({ type: 'openrig.logText', requestId, machineId: machine, error });
  if (client.status() !== 'open') return Promise.resolve(failed('offline'));
  return new Promise(resolve => {
    const end = (m: OpenRigLogText) => { clearTimeout(timer); off(); offStatus(); resolve(m); };
    const timer = setTimeout(() => end(failed('timeout')), waitMs);
    const off = client.onMessage(m => { if (m.type === 'openrig.logText' && m.requestId === requestId) end(m); });
    const offStatus = client.onStatus(s => { if (s !== 'open') end(failed('offline')); });
    client.send({ type: 'openrig.log', requestId, machineId: machine });
  });
}
