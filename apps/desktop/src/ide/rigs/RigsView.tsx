import { useEffect, type JSX } from 'react';
import type { DaemonClient, MachineState } from '@ledge/fleet';
import type { HumanAsk, Session } from '@ledge/protocol';
import type { NavAction, OpenRigSection } from '../../nav/state';
import type { RigOutputEntry } from '../../openrig/rigOutput';
import type { Tab } from '../../workspace/model';
import { useRigsMachine } from '../../workspace/prefs';
import { OpenRigRail } from '../openrig/OpenRigRail';

/**
 * The OpenRig view of the sidebar (#194; docs/mockups/ledge-openrig-new-request.html §2): the OpenRig window's menu. It follows the
 * machine of the OpenRig tab in front, and keeps the last machine shown otherwise; only that tab's section is ringed.
 */
export interface RigsViewProps {
  client: DaemonClient; machines: readonly MachineState[]; sessions: readonly Session[]; asks: readonly HumanAsk[]; output: readonly RigOutputEntry[];
  activeTab: Tab | null;
  /** The section the OpenRig tab in front shows (the place's, `missions` by default). */
  section: OpenRigSection;
  dispatch(a: NavAction): void; onLaunch(machine: string): void;
}

export function RigsView({ client, machines, sessions, asks, output, activeTab, section, dispatch, onLaunch }: RigsViewProps): JSX.Element {
  const [saved, save] = useRigsMachine(machines);
  const front = activeTab?.kind === 'openrig' ? activeTab.ref : null;
  // The machine in front becomes the one kept, so the menu stays on it once another tab comes forward.
  useEffect(() => { if (front !== null && front !== saved) save(front); }, [front]); // eslint-disable-line react-hooks/exhaustive-deps
  const machine = front ?? saved;
  return <OpenRigRail client={client} machines={machines} machine={machine} section={front !== null ? section : null}
    sessions={sessions} asks={asks} output={output} dispatch={dispatch} onLaunch={onLaunch} />;
}
