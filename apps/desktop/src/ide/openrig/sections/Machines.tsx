import { useMemo, type JSX } from 'react';
import type { DaemonClient, MachineState } from '@ledge/fleet';
import { useOpenRigStates } from '@ledge/fleet/openrig';
import type { HumanAsk, OpenRigState } from '@ledge/protocol';
import { askMachine } from '../../../asks/model';
import { useI18n } from '../../../i18n/lang';
import { SIDEBAR_POLL_MS } from '../../../openrig/sidebarState';
import { machineEntries, type MachineEntry } from '../../rigs/model';

export interface MachinesProps {
  client: DaemonClient; machines: readonly MachineState[]; /** The machine the screen shows. */ machine: string; /** Its OpenRig is being started. */ starting: boolean;
  /** Every machine's asks: each row counts its own (#194), since the board shows one machine at a time. */
  asks: readonly HumanAsk[];
  onShow(machine: string): void; onAdd(): void;
}

/** Infrastructure's « Machines » card (#164): Ledge's machines with their OpenRig, their rigs and their requests; one opens its infrastructure. */
export function Machines({ client, machines, machine, starting, asks, onShow, onAdd }: MachinesProps): JSX.Element {
  const { t } = useI18n();
  const p = t.ide.openrigPage, c = p.infra.machines;
  const seen = useOpenRigStates(client, useMemo(() => machines.filter(m => m.ready).map(m => m.id), [machines]), SIDEBAR_POLL_MS);
  const { entries, states } = useMemo(() => {
    const states = new Map<string, OpenRigState>(), errors = new Set<string>();
    for (const [id, s] of seen) { if (s.state) states.set(id, s.state); if (s.error) errors.add(id); }
    return { entries: machineEntries(machines, states, errors), states };
  }, [machines, seen]);
  const byId = useMemo(() => new Map(machines.map(m => [m.id, m])), [machines]);
  const waiting = useMemo(() => {
    const n = new Map<string, number>();
    for (const a of asks) { const id = askMachine(a); n.set(id, (n.get(id) ?? 0) + 1); }
    return n;
  }, [asks]);

  // A daemon that announces itself without this screen's read is an older Ledge.
  const outdated = (id: string): boolean => {
    const m = byId.get(id);
    return m?.ready === true && (seen.get(id)?.error === 'outdated' || (m.daemon != null && m.daemon.openrigInfra !== true));
  };
  const what = (e: MachineEntry): Array<string | undefined> => {
    if (outdated(e.id)) return [c.outdated];
    const v = states.get(e.id)?.version, version = v ? t.openrig.version(v) : undefined;
    switch (e.status) {
      case 'offline': return [c.offline];
      case 'loading': return ['…'];
      case 'absent': return [p.notInstalled];
      case 'stopped': return [version, starting && e.id === machine ? p.infra.starting : p.stopped];
      case 'running': return [version, p.rigs(e.running)];
    }
  };
  const reachable = entries.filter(e => e.status !== 'offline' || outdated(e.id)).length;

  return (
    <section className="inf-card" aria-label={c.title} data-card="machines">
      <header><h4>{c.title}</h4><span className="inf-pill quiet">{c.reachable(reachable, entries.length)}</span></header>
      <ul className="inf-list ide-orp-machs">
        {entries.map(e => {
          const n = waiting.get(e.id) ?? 0;
          return (
            <li key={e.id} className="ide-orp-mach" aria-label={e.label}>
              <button type="button" className="inf-it" aria-current={e.id === machine ? 'true' : undefined} onClick={() => onShow(e.id)}>
                <b>{e.label}</b>{e.id === machine && ` · ${c.shown}`}
                <small>{[...what(e), n > 0 ? p.asksCount(n) : undefined].filter(Boolean).join(' · ')}</small>
              </button>
            </li>
          );
        })}
      </ul>
      <div className="inf-acts"><button type="button" className="ide-orp-btn" onClick={onAdd}>{c.add}</button></div>
    </section>
  );
}
