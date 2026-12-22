import { useMemo, type JSX, type ReactNode } from 'react';
import type { DaemonClient, MachineState } from '@ledge/fleet';
import { useOpenRig, useOpenRigRoles } from '@ledge/fleet/openrig';
import { useOpenRigBoard } from '@ledge/fleet/openrigBoard';
import type { HumanAsk, OpenRigAction, OpenRigDone, Session } from '@ledge/protocol';
import { Icon, ICONS } from '@ledge/ui/ui/icons';
import { useI18n } from '../../i18n/lang';
import { OPENRIG_SECTIONS, type NavAction, type OpenRigSection } from '../../nav/state';
import { coordinatorOffered, isRunning, kernelRig, listedRigs, targetOf } from '../../openrig/model';
import { SIDEBAR_POLL_MS } from '../../openrig/sidebarState';
import { rigErrorText } from '../rig/errors';
import { RigConfirm, useRigConfirm } from '../rigs/RigConfirm';
import { powerOf } from '../rigs/model';
import { POWER_GLYPH } from './glyphs';
import { navCounts } from './model';
import { DAEMON, isAbout, prefAction, useDaemonPrefs } from './prefs';
import '../../styles/ide-openrig.css';

export interface OpenRigRailProps {
  client: DaemonClient; machines: readonly MachineState[]; machine: string;
  /** The section the active OpenRig tab shows on this machine, ringed; null when no OpenRig tab is in front. */
  section: OpenRigSection | null;
  sessions: readonly Session[]; asks: readonly HumanAsk[];
  dispatch(a: NavAction): void; onLaunch(machine: string): void;
}

/** The « mine » count of a board that has one: mounted only for a daemon that has the board, so an older one is never asked. */
function MineCount({ client, machine, children }: { client: DaemonClient; machine: string; children(mine: number | null): ReactNode }): ReactNode {
  const b = useOpenRigBoard(client, machine);
  return children(b.read ? b.read.cards.filter(c => c.column === 'mine').length : null);
}

/**
 * The OpenRig menu of the sidebar (#194; docs/mockups/ledge-openrig-new-request.html §2): the daemon's state and power buttons, the
 * window's sections with their counts, « Réglages OpenRig » (#164) and « Lancer un rig… ». It was the OpenRig window's own rail; a section opens that window on it.
 */
export function OpenRigRail(props: OpenRigRailProps): JSX.Element {
  const shown = props.machines.find(m => m.id === props.machine);
  return shown?.daemon?.openrigBoard === true && shown.ready
    ? <MineCount key={props.machine} client={props.client} machine={props.machine}>{mine => <Rail {...props} mine={mine} />}</MineCount>
    : <Rail {...props} mine={null} />;
}

function Rail({ client, machines, machine, section, sessions, asks, dispatch, onLaunch, mine }: OpenRigRailProps & { mine: number | null }): JSX.Element {
  const { t } = useI18n();
  const v = t.ide.rigsView, p = t.ide.openrigPage;
  const shown = machines.find(m => m.id === machine);
  const label = shown?.label ?? machine;
  const ready = shown?.ready === true;
  const view = useOpenRig(client, ready ? machine : null, SIDEBAR_POLL_MS);
  const roles = useOpenRigRoles(client, ready ? machine : null);
  const [prefs] = useDaemonPrefs(machine);
  const state = view.state;
  const installed = state?.installed === true;
  const up = installed && state.daemon.state === 'running';

  // The daemon's confirmation lives while the daemon still runs, as it did in the window's rail; the kernel's and the rigs' are the
  // Rigs section's own.
  const offered = (a: OpenRigAction): boolean => {
    if (!up || !state) return false;
    const co = coordinatorOffered(state, a);
    if (co !== undefined) return co;
    const target = targetOf(a);
    if (target === 'daemon') return true;
    const r = target === 'kernel' ? kernelRig(state) : listedRigs(state).find(x => x.name === target);
    return !!r && isRunning(r);
  };
  const conf = useRigConfirm(view, offered, { prefs, state, sessions, asks, machine });
  const pending = view.pending !== null && targetOf(view.pending) === 'daemon';
  const counts = useMemo(() => navCounts(state, roles.status === 'ready' && !roles.error ? roles.roles.length : null, mine),
    [state, roles.status, roles.error, roles.roles, mine]);

  const d: OpenRigDone | null = view.last;
  const failed = d && !d.ok && conf.lastAction && isAbout(conf.lastAction, DAEMON) ? rigErrorText(t, d.error ?? '') : null;

  return (
    <aside className="ide-orp-side" aria-label={p.rail(label)}>
      <div className="ide-orp-rail">
        <div className="ide-orp-status">
          <i className={`ide-orp-dot ${up ? 'on' : 'off'}`} aria-hidden="true" /><b>OpenRig</b><span className="ide-orp-machname">{label}</span>
          {installed && (
            <span className="ide-orp-pw">
              {powerOf(up).map(verb => {
                const name = v[verb](v.whatDaemon);
                // The decision (confirm or send) is made at the click, from the latest state of useOpenRig.
                return <button key={verb} type="button" className={`ide-orp-ib ${verb}`} title={name} aria-label={name} disabled={pending}
                  onClick={e => conf.ask(prefAction(DAEMON, verb, prefs), e.currentTarget)}><Icon d={POWER_GLYPH[verb]} size={13} />{t.ide.rigTab[verb]}</button>;
              })}
            </span>
          )}
        </div>
        {conf.confirm && isAbout(conf.confirm, DAEMON) && state && <RigConfirm action={conf.confirm} state={state} sessions={sessions} machine={machine} label={label} cuts={p.infra.cuts(null)} onConfirm={() => conf.run(conf.confirm!)} onCancel={conf.close} />}
        {failed && <div className="ide-orp-err" role="alert">{failed}</div>}
        <nav aria-label={p.nav}>
          {OPENRIG_SECTIONS.map(k => (
            <button key={k} type="button" className={section === k ? 'on' : ''} aria-current={section === k ? 'page' : undefined}
              onClick={() => dispatch({ type: 'openrig', machine, section: k })}>
              {p.sections[k]}{counts[k] !== undefined && <span className="ide-orp-n">{counts[k]}</span>}
            </button>
          ))}
        </nav>
        <button type="button" className="ide-orp-prefs" onClick={() => dispatch({ type: 'settings', section: 'openrig' })}>{p.settings}</button>
        <button type="button" className="ide-orp-launch" title={v.launchTitle} onClick={() => onLaunch(machine)}><Icon d={ICONS.plus.d} size={13} /><span>{v.launchTitle}</span></button>
      </div>
    </aside>
  );
}
