import { useRef, type JSX, type ReactNode } from 'react';
import type { DaemonClient } from '@ledge/fleet';
import type { OpenRigView } from '@ledge/fleet/openrig';
import type { HumanAsk, OpenRigState, Session } from '@ledge/protocol';
import { Icon, ICONS } from '@ledge/ui/ui/icons';
import { useI18n } from '../../../i18n/lang';
import { coordinationOf, coordinatorRig, isRunning, kernelLeft, kernelRig, listedRigs } from '../../../openrig/model';
import type { Tab } from '../../../workspace/model';
import { rigTab } from '../../../workspace/store';
import { rigErrorText } from '../../rig/errors';
import { RigConfirm, type RigConfirmControl } from '../../rigs/RigConfirm';
import { powerOf, rigsViewOf } from '../../rigs/model';
import { POWER_GLYPH } from '../glyphs';
import { isAbout, prefAction, saveDaemonPrefs, type DaemonPrefs, type PowerTarget } from '../prefs';
import { RigCard } from './RigCard';
import { CoordinatorCard, SwitchCard } from './Coordination';

export interface RigsProps {
  client: DaemonClient; view: OpenRigView; /** The page's one confirmation (shared with the rail). */ conf: RigConfirmControl; state: OpenRigState; machine: string; label: string; prefs: DaemonPrefs;
  sessions: readonly Session[]; asks: readonly HumanAsk[]; onTab(tab: Tab): void; onLaunch(machine: string): void;
}

/** Rigs (R13, mockup `orPageB` « rigs »): the kernel's card first (the coordinator's once it receives, #163, with the offer to switch
 *  above while the kernel runs), then one per rig, then the dashed card that launches one. */
export function Rigs({ client, view, conf, state, machine, label, prefs, sessions, asks, onTab, onLaunch }: RigsProps): JSX.Element {
  const { t } = useI18n();
  const v = t.ide.rigsView, p = t.ide.openrigPage;
  const up = state.daemon.state === 'running';
  const co = coordinationOf(state);
  const coordinated = up && co.mode === 'coordinator';
  // A half switch (the coordinator receives, the kernel still runs) keeps the kernel's card: its seats stay in view and can be stopped.
  const left = coordinated ? kernelLeft(state) : undefined;
  const kernel = up && !coordinated ? kernelRig(state) : left;
  // Only a Ledge daemon from #163 can switch: it reports the coordinator (`absent` at least) while OpenRig runs; an older one never does,
  // and its kernel slot stays as it was. One card at a time: once the coordinator receives, its own card owns the slot (and a failed
  // switch's check). Before, the offer shows while the kernel runs, unless « Plus tard », which leaves a quiet link to bring it back;
  // the switch stays in view while it runs and when it failed.
  const canSwitch = state.coordinator !== undefined;
  const switchRan = conf.lastAction?.kind === 'coordinator.enable' && view.last !== null && !view.last.ok;
  const switching = view.pending?.kind === 'coordinator.enable';
  const kernelRuns = !!kernel && isRunning(kernel);
  const offer = up && canSwitch && !coordinated && (switching || switchRan || conf.confirm?.kind === 'coordinator.enable' || (kernelRuns && !prefs.coordinatorLater));
  const later = up && canSwitch && !coordinated && !offer && kernelRuns && prefs.coordinatorLater;
  const rigs = up ? listedRigs(state) : [];
  const lines = rigsViewOf({ state, machine, sessions, asks });
  const lineOf = (name: string) => (name === kernel?.name ? (left ? lines.leftKernel : lines.kernel) : lines.rigs.find(r => r.name === name));
  const dotOf = (name: string) => lineOf(name)?.dot ?? 'off';
  // Its seats available with work in the background (#194: the count the old sidebar view showed, now on the card).
  const bgOf = (name: string) => lineOf(name)?.background ?? 0;

  const root = useRef<HTMLDivElement>(null);
  const keyOf = (t: PowerTarget) => (t.kind === 'rig' ? t.name : t.kind);
  const coordRig = coordinated ? coordinatorRig(state) : undefined;
  const nameOf = (target: PowerTarget) => [...(root.current?.querySelectorAll<HTMLElement>('.ide-orp-card') ?? [])].find(c => c.dataset.target === keyOf(target))?.querySelector<HTMLElement>('.ide-orp-name');
  const pendingOn = (target: PowerTarget) => view.pending !== null && isAbout(view.pending, target);

  const power = (target: PowerTarget, what: string, running: boolean): ReactNode => !up ? null : (
    <span className="ide-orp-pw ide-orp-cpw">
      {powerOf(running).map(verb => {
        const name = v[verb](what);
        return <button key={verb} type="button" className={`ide-orp-ib icon ${verb}`} title={name} aria-label={name} disabled={pendingOn(target)}
          onClick={e => conf.ask(prefAction(target, verb, prefs), e.currentTarget, () => nameOf(target))}><Icon d={POWER_GLYPH[verb]} size={13} /></button>;
      })}
    </span>
  );
  const under = (target: PowerTarget): ReactNode => {
    const d = view.last;
    return (
      <>
        {conf.confirm && isAbout(conf.confirm, target) && <RigConfirm action={conf.confirm} state={state} sessions={sessions} machine={machine} label={label} onConfirm={() => conf.run(conf.confirm!)} onCancel={conf.close} />}
        {d && !d.ok && conf.lastAction && isAbout(conf.lastAction, target) && <div className="ide-orp-err" role="alert">{rigErrorText(t, d.error ?? '')}</div>}
      </>
    );
  };

  return (
    <>
      {!up && <p className="ide-orp-note flat" role="status"><b>{v.stoppedTitle}</b> {v.stoppedBody}</p>}
      {later && <p className="ide-orp-note flat"><button type="button" className="ide-orp-lnk ide-orp-coord-again" onClick={() => saveDaemonPrefs(machine, { coordinatorLater: false })}>{p.coord.again}</button></p>}
      {offer && <SwitchCard client={client} view={view} conf={conf} state={state} kernel={kernelRig(state)} machine={machine} label={label} sessions={sessions} />}
      <div ref={root} className="ide-orp-cards">
        {coordRig && <CoordinatorCard view={view} conf={conf} state={state} rig={coordRig} incomplete={!!left} dot={isRunning(coordRig) ? lines.kernel?.dot ?? 'idle' : 'off'} machine={machine} label={label} prefs={prefs}
          sessions={sessions} onOpen={() => onTab(rigTab(machine, coordRig.name))} />}
        {kernel && <RigCard client={client} machine={machine} rig={kernel} kernel running={isRunning(kernel)} dot={dotOf(kernel.name)} background={bgOf(kernel.name)}
          power={power({ kind: 'kernel' }, v.whatKernel, isRunning(kernel))} under={under({ kind: 'kernel' })} onOpen={() => onTab(rigTab(machine, kernel.name))} />}
        {rigs.map(r => (
          <RigCard key={r.name} client={client} machine={machine} rig={r} kernel={false} running={isRunning(r)} dot={dotOf(r.name)} background={bgOf(r.name)}
            power={power({ kind: 'rig', name: r.name }, r.name, isRunning(r))} under={under({ kind: 'rig', name: r.name })} onOpen={() => onTab(rigTab(machine, r.name))} />
        ))}
        <button type="button" className="ide-orp-card ide-orp-new" onClick={() => onLaunch(machine)}>
          <Icon d={ICONS.plus.d} size={14} /><b>{v.launchTitle}</b><span>{p.newSub}</span>
        </button>
      </div>
    </>
  );
}
