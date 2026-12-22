import { useMemo, type JSX, type ReactNode } from 'react';
import type { DaemonClient, MachineState } from '@ledge/fleet';
import { useOpenRig, useOpenRigActivity, useOpenRigRoles } from '@ledge/fleet/openrig';
import { useOpenRigBoard, type OpenRigBoardState } from '@ledge/fleet/openrigBoard';
import { useOpenRigInfra } from '@ledge/fleet/openrigInfra';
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
import { MENU_POLL_MS, useInfraInput, useReadAgain, useUpdateRead } from './infra/input';
import { dotOf } from './infra/model';
import { holdsOpenRig } from './infra/updateModel';
import { navCounts } from './model';
import { DAEMON, isAbout, prefAction, prefsMachines, useDaemonPrefs } from './prefs';
import '../../styles/ide-openrig.css';

export interface OpenRigRailProps {
  client: DaemonClient; machines: readonly MachineState[]; machine: string;
  /** The section the active OpenRig tab shows on this machine, ringed; null when no OpenRig tab is in front. */
  section: OpenRigSection | null;
  sessions: readonly Session[]; asks: readonly HumanAsk[];
  dispatch(a: NavAction): void; onLaunch(machine: string): void;
}

/** The machine's board, for its « mine » count and the gateway's dot: mounted only for a daemon that has it, so an older one is never asked. */
function WithBoard({ client, machine, children }: { client: DaemonClient; machine: string; children(board: OpenRigBoardState): ReactNode }): ReactNode {
  return children(useOpenRigBoard(client, machine));
}

/**
 * The OpenRig menu of the sidebar (#194; docs/mockups/ledge-openrig-new-request.html §2): the daemon's state and power buttons, the
 * window's sections with their counts and Infrastructure's dot (#164), « Réglages OpenRig » (#164) and « Lancer un rig… ». It was the OpenRig window's own rail; a section opens that window on it.
 */
export function OpenRigRail(props: OpenRigRailProps): JSX.Element {
  const shown = props.machines.find(m => m.id === props.machine);
  return shown?.daemon?.openrigBoard === true && shown.ready
    ? <WithBoard key={props.machine} client={props.client} machine={props.machine}>{board => <Rail {...props} board={board} />}</WithBoard>
    : <Rail {...props} board={null} />;
}

function Rail({ client, machines, machine, section, sessions, asks, dispatch, onLaunch, board }: OpenRigRailProps & { board: OpenRigBoardState | null }): JSX.Element {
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

  // An older daemon is not asked: its screen draws only what it can fill, and the dot follows.
  const canRead = shown?.daemon?.openrigInfra === true;
  const asking = ready && canRead && state?.installed !== false ? machine : null;
  const infra = useOpenRigInfra(client, asking, MENU_POLL_MS);
  useReadAgain({ client, machine, state, asks: asking !== null, reload: infra.reload });
  const { update } = useUpdateRead({ client, machine, shown, refresh: view.refresh, reload: infra.reload });
  const input = useInfraInput({ client, machine, shown, view, board, read: canRead ? infra : { infra: null, error: 'outdated' }, update });
  const dot = input.state?.installed === false ? null : dotOf(input);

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
  // Also the one asked from the Infrastructure screen.
  const { running } = useOpenRigActivity(client, machine);
  const pending = holdsOpenRig(update?.view) || [view.pending, running].some(a => a !== null && targetOf(a) === 'daemon');
  const mine = board?.read ? board.read.cards.filter(c => c.column === 'mine').length : null;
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
          {OPENRIG_SECTIONS.map(k => {
            const marked = k === 'infrastructure' ? dot : null;
            return (
              <button key={k} type="button" className={section === k ? 'on' : ''} aria-current={section === k ? 'page' : undefined}
                aria-label={marked ? `${p.sections[k]}, ${marked === 'off' ? p.infra.daemon.stoppedTitle : p.infra.toSettle}` : undefined}
                onClick={() => dispatch({ type: 'openrig', machine, section: k })}>
                {p.sections[k]}{counts[k] !== undefined && <span className="ide-orp-n">{counts[k]}</span>}
                {marked && <i className={`ide-orp-dot ide-orp-nd ${marked}`} aria-hidden="true" />}
              </button>
            );
          })}
        </nav>
        {prefsMachines(machines).length > 0 && <button type="button" className="ide-orp-prefs" onClick={() => dispatch({ type: 'settings', section: 'openrig' })}>{p.settings}</button>}
        <button type="button" className="ide-orp-launch" title={v.launchTitle} onClick={() => onLaunch(machine)}><Icon d={ICONS.plus.d} size={13} /><span>{v.launchTitle}</span></button>
      </div>
    </aside>
  );
}
