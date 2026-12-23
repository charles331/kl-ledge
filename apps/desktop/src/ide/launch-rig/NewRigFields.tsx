import { useId, useState, type JSX, type ReactNode } from 'react';
import type { DaemonClient } from '@ledge/fleet';
import { launchRig } from '@ledge/fleet/openrig';
import type { OpenRigAction, OpenRigLaunched, OpenRigState, RigSpec } from '@ledge/protocol';
import { Button } from '@ledge/ui/ui/Button';
import { useI18n } from '../../i18n/lang';
import { emptyForm, seatTotal, type LaunchForm } from '../../openrig/model';
import { Outcome } from '../../openrig/Outcome';
import { PermSegment } from '../PermSegment';
import { rigErrorText } from '../rig/errors';
import type { PermLevel } from '../rig/model';
import { emptySeats, launchProblem, liveCommand, newLaunch } from './model';
import { RoleOptions, SeatSteppers } from './options';
import { Command, GoRow, Row, useBusy, useGo, type GoRef } from './parts';

export interface NewRigFieldsProps {
  client: DaemonClient; machine: string; machineLabel: string; state: OpenRigState;
  /** The spec the rig is made from; `empty`: the empty rig (R4), made from `factory`. */ spec: RigSpec; empty: boolean;
  folders: ReadonlyArray<{ label: string; path: string }>; level: PermLevel; startAction: OpenRigAction;
  machineRow: ReactNode; go: GoRef; onBusy(busy: boolean): void; onLaunched(machine: string, rig: string): void; onClose(): void;
}

/** A new rig (R3): from a library spec or the empty rig. The command follows the form live; « Lancer » launches it, « Vérifier » (under
 *  « Plus d'options ») runs its plan. Mounted per machine and card, so nothing of another machine's form is ever sent (Review Focus 1). */
export function NewRigFields({ client, machine, machineLabel, state, spec, empty, folders, level: start, startAction, machineRow, go, onBusy, onLaunched, onClose }: NewRigFieldsProps): JSX.Element {
  const { t } = useI18n();
  const L = t.ide.launchRig, l = t.openrig.launch;
  const id = useId();
  const [form, setForm] = useState<LaunchForm>(() => ({ ...emptyForm(spec, folders[0]?.path ?? ''), name: empty ? 'nouveau-rig' : spec.name, ...(empty ? { seats: emptySeats(spec) } : {}) }));
  const [level, setLevel] = useState<PermLevel>(start);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState<'check' | 'launch' | null>(null);
  const [checked, setChecked] = useState<OpenRigLaunched | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const set = (patch: Partial<LaunchForm>) => { setForm(f => ({ ...f, ...patch })); setChecked(null); setFailed(null); };

  const problem = launchProblem(form, state, spec);
  const launch = newLaunch(spec, form, level, false);
  const total = seatTotal(spec, form);
  const send = async (plan: boolean) => {
    if (problem || busy) return;
    setBusy(plan ? 'check' : 'launch'); setChecked(null); setFailed(null);
    const r = await launchRig(client, machine, newLaunch(spec, form, level, plan));
    setBusy(null);
    if (plan) setChecked(r);
    else if (r.ok) onLaunched(machine, launch.name);
    else setFailed(r.error ?? '');
  };
  useGo(go, problem || busy ? null : () => void send(false));
  useBusy(onBusy, busy !== null);

  const problemText = problem === 'exists' ? L.problems.exists(machineLabel) : problem === 'reserved' ? t.ide.openrigPage.specActions.reserved : problem ? L.problems[problem] : null;

  return <>
    <Row label={L.name} htmlFor={`${id}-name`}>
      <input id={`${id}-name`} className="ide-rl-input mono" value={form.name} spellCheck={false} aria-invalid={problem === 'name' || problem === 'reserved' || problem === 'exists'} onChange={e => set({ name: e.target.value })} />
    </Row>
    {machineRow}
    <Row label={L.folder} htmlFor={`${id}-cwd`}>
      <span className="ide-rl-cwd">
        <input id={`${id}-cwd`} className="ide-rl-input mono" list={`${id}-folders`} value={form.cwd} placeholder="~/Workspace/mon-projet" spellCheck={false} aria-invalid={problem === 'cwd'} onChange={e => set({ cwd: e.target.value })} />
        <datalist id={`${id}-folders`}>{folders.map(f => <option key={f.path} value={f.path}>{f.label}</option>)}</datalist>
      </span>
    </Row>
    <Row label={<>{L.seats} <span className="mono">{total}</span></>}>
      <SeatSteppers spec={spec} form={form} set={set} empty={empty} />
    </Row>
    <Row label={L.permissions}><PermSegment value={level} label={L.permissions} onChange={l2 => { setLevel(l2); setChecked(null); setFailed(null); }} /></Row>
    <Command text={liveCommand({ daemonUp: true, startAction, launch, spec })} />
    <span />
    <details className="ide-rl-more" open={more}>
      <summary onClick={e => { e.preventDefault(); setMore(m => !m); }}>{L.more}</summary>
      {more && <div className="ide-rl-more-body">
        <RoleOptions spec={spec} form={form} level={level} set={set} />
        <div className="ide-rl-go">
          <Button variant="outline" disabled={problem !== null || busy !== null} onClick={() => void send(true)}>{busy === 'check' ? l.checking : l.check}</Button>
        </div>
        <Outcome result={checked} name={form.name.trim()} />
        {checked?.yaml && <pre className="ide-rl-yaml">{checked.yaml}</pre>}
      </div>}
    </details>
    <GoRow text={busy === 'launch' ? l.launching : L.go} disabled={problem !== null || busy !== null} onGo={() => void send(false)} onClose={onClose}
      alert={failed !== null ? l.errors[failed] ?? rigErrorText(t, failed) : problemText} note={L.opensTab(form.name.trim())} />
  </>;
}
