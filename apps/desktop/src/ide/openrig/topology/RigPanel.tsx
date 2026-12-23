import { useEffect, useRef, type JSX } from 'react';
import type { DaemonClient } from '@ledge/fleet';
import { useRigPermissions } from '@ledge/fleet/openrig';
import { KERNEL_RIG } from '@ledge/protocol';
import { useI18n } from '../../../i18n/lang';
import { rigTab } from '../../../workspace/store';
import { rigErrorText } from '../../rig/errors';
import { permLevelOf } from '../../rig/model';
import { RigConfirm } from '../../rigs/RigConfirm';
import { isAbout, prefAction, type PowerTarget } from '../prefs';
import type { SceneTeam } from './mapModel';
import { Facts, type PanelProps } from './words';

const targetOf = (rig: string): PowerTarget => (rig === KERNEL_RIG ? { kind: 'kernel' } : { kind: 'rig', name: rig });

/** The teams of that name: a stopped rig may have left its name to another. */
const twinsOf = (p: PanelProps, rig: string): SceneTeam[] => p.scene.teams.filter(x => x.rig === rig);

/** The power of a team: its buttons, then the question they ask, what runs, or why it failed. `labels` names the ones offered. */
export function RigPower({ p, rig, labels }: { p: PanelProps; rig: string; labels: readonly (readonly ['start' | 'restart' | 'stop', string])[] }): JSX.Element {
  const { t } = useI18n();
  const { view, conf } = p, target = targetOf(rig);
  const root = useRef<HTMLDivElement>(null), latest = useRef(conf);
  latest.current = conf;
  // A question not answered does not wait behind another panel.
  useEffect(() => () => { const { confirm, reset } = latest.current; if (confirm && isAbout(confirm, targetOf(rig))) reset(); }, [rig]);
  const mine = view.pending && isAbout(view.pending, target) ? view.pending : null;
  const asked = conf.confirm && isAbout(conf.confirm, target) ? conf.confirm : null;
  const failed = !mine && view.last && !view.last.ok && conf.lastAction && isAbout(conf.lastAction, target) ? view.last.error ?? '' : null;
  const c = t.ide.openrigPage.topology, running = c.seat.running;
  // OpenRig starts a rig by its name.
  const twins = twinsOf(p, rig).length > 1, starts = labels.some(([verb]) => verb !== 'stop');
  return (
    <div ref={root} className="topo-power">
      {!asked && <div className="topo-row">{labels.map(([verb, text]) => (
        <button key={verb} type="button" data-verb={verb} className={`ide-orp-btn${verb === 'stop' ? ' topo-stop' : ''}`} disabled={!p.live || !view.state || view.pending !== null || (twins && verb !== 'stop')}
          onClick={e => conf.ask(prefAction(target, verb, p.prefs), e.currentTarget, () => root.current?.querySelector<HTMLElement>(`[data-verb=${verb}]`))}>{text}</button>
      ))}</div>}
      {twins && starts && <p className="topo-warn">{c.sameName}</p>}
      {asked && view.state && <RigConfirm action={asked} state={view.state} sessions={p.sessions} machine={p.machine} label={p.label} onConfirm={() => conf.run(asked)} onCancel={conf.close} />}
      {mine && <p className="topo-mut" role="status">{mine.kind.endsWith('.stop') ? running.stop : mine.kind.endsWith('.start') ? t.openrig.rigStatus('starting') : running.launch}</p>}
      {failed !== null && <p className="topo-bad" role="alert">{rigErrorText(t, failed)}</p>}
    </div>
  );
}

/** The permission level of a team, read when its panel opens; null until then, or when it cannot be read. */
function usePermissions(client: DaemonClient, machine: string, rig: string | null): string | null {
  const { t } = useI18n();
  const read = useRigPermissions(client, machine, rig);
  const level = read.status === 'ready' && !read.error ? permLevelOf(read.seats) : null;
  return level === null ? null : level === 'mixed' ? t.ide.rigTab.mixed : t.ide.rigTab.level[level] ?? null;
}

/** A team's panel (mockup `topo-rig`). */
export function RigPanel({ p, team }: { p: PanelProps; team: SceneTeam }): JSX.Element {
  const { t } = useI18n();
  const page = t.ide.openrigPage, c = page.topology;
  const kernel = team.rig === KERNEL_RIG;
  const twins = twinsOf(p, team.rig);
  // Read by name too: they could be the other's.
  const perm = usePermissions(p.client, p.machine, p.live && !kernel && twins.length < 2 ? team.rig : null);
  // The map lists the rigs in the order of OpenRig's state.
  const rig = p.view.state?.rigs.filter(r => r.name === team.rig)[twins.findIndex(x => x.id === team.id)];
  const tasks = team.seats.flatMap(s => s.tasks);
  return (
    <>
      <div className="topo-head"><h4>{team.rig}</h4><p>{[p.label, page.seats(team.seats.length), team.stopped ? page.stopped : p.live ? page.running : page.infra.unknown].join(' · ')}</p></div>
      <RigPower key={team.rig} p={p} rig={team.rig} labels={team.stopped ? [['start', c.start]] : [['restart', c.restartRig], ['stop', c.stopRig]]} />
      <Facts rows={[
        ...(rig?.specPath ? [[c.spec, <span key="s" className="mono">{rig.specPath}</span>] as const] : []), ...(kernel ? [] : [[c.permissions, perm ?? '—'] as const]), [c.snapshot, rig?.snapshot ?? '—'],
        [c.tasksHeld, !p.known ? page.infra.unknown : tasks.length ? c.open(tasks.length, tasks.filter(x => x.kind === 'stalled').length) : c.noneOpen]
      ]} />
      <div className="topo-row">
        <button type="button" className="ide-orp-btn" onClick={() => p.dispatch({ type: 'openrig', machine: p.machine, section: 'specs', team: { rig: team.rig, ...(rig ? { id: rig.id } : {}) } })}>{c.viewSpec}</button>
        <button type="button" className="ide-orp-btn" onClick={() => p.onTab(rigTab(p.machine, team.rig))}>{c.openRig}</button>
      </div>
      <p className="topo-mut">{c.rigNote}</p>
    </>
  );
}
