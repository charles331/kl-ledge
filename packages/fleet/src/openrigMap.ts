import type { OpenRigMap } from '@ledge/protocol';
import type { DaemonClient } from './client';
import { polledRead, type PolledError } from './polledRead';

/** Why there is no fresh map: the machine has no OpenRig (`absent`), it is `stopped` and no last map was kept, or it does not answer
 *  (`unreachable`); or the machine is `offline`, its Ledge too old (`outdated`), the read `failed`. */
export type MapError = PolledError<'absent' | 'stopped' | 'unreachable'>;

const useMap = polledRead<OpenRigMap, 'absent' | 'stopped' | 'unreachable'>({
  name: 'openrig-map', errors: ['absent', 'stopped', 'unreachable'], at: map => map.at,
  ask: (requestId, machineId) => ({ type: 'openrig.map', requestId, machineId }),
  answer: m => (m.type === 'openrig.mapState' ? { requestId: m.requestId, machineId: m.machineId, value: m.map, error: m.error } : null)
});

/** One machine's map, asked every `pollMs`: `map.stale` once OpenRig is stopped. The last one read stays beside an `error`. */
export function useOpenRigMap(client: DaemonClient, machine: string | null, pollMs: number):
  { map: OpenRigMap | null; error?: MapError; reload(): void } {
  const { value: map, ...rest } = useMap(client, machine, pollMs);
  return { map, ...rest };
}
