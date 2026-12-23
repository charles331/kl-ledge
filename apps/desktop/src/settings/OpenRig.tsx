import { useId, type JSX } from 'react';
import type { DaemonClient, MachineState } from '@ledge/fleet';
import { useI18n } from '../i18n/lang';
import { useUpdateRead } from '../ide/openrig/infra/input';
import { useUpdateActs } from '../ide/openrig/infra/updates';
import { prefsMachines, useDaemonPrefs } from '../ide/openrig/prefs';
import { PermSegment } from '../ide/PermSegment';
import { useRigsMachine } from '../workspace/prefs';
import { Card, Row } from './controls';
// The permission segment's look lives with the launch modal's, scoped to each screen that draws it.
import '../styles/ide-launch-rig.css';

function Check({ label, on, disabled = false, onChange }: { label: string; on: boolean; disabled?: boolean; onChange(on: boolean): void }): JSX.Element {
  return <label className="set-check"><input type="checkbox" checked={on} disabled={disabled} onChange={e => onChange(e.currentTarget.checked)} /><span>{label}</span></label>;
}

/** The machine whose preferences show: the sidebar's choice, else (it is on native Windows) the first that has any. */
function usePrefsMachine(machines: readonly MachineState[]) {
  const shown = prefsMachines(machines);
  const [chosen, setMachine] = useRigsMachine(shown);
  const machine = shown.some(m => m.id === chosen) ? chosen : shown[0]?.id ?? chosen;
  return { shown, machine, setMachine };
}

/** The chooser of that machine; the Settings page draws it in its header (mockup `#set-page`). */
export function OpenRigMachine({ machines }: { machines: readonly MachineState[] }): JSX.Element {
  const { t } = useI18n();
  const { shown, machine, setMachine } = usePrefsMachine(machines);
  return (
    <select className="set-input" aria-label={t.ide.launchRig.machine} value={machine} onChange={e => setMachine(e.target.value)}>
      {shown.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
    </select>
  );
}

/** Whether the machine tells of a new OpenRig (#164): its daemon's own setting, so nothing shows as changed before it is saved. */
function NotifyRow({ client, machine, shown }: { client: DaemonClient; machine: string; shown: MachineState | undefined }): JSX.Element | null {
  const { t } = useI18n();
  const u = t.ide.openrigPage.infra.updates.setting;
  const { read, update } = useUpdateRead({ client, machine, shown, refresh: nothing, reload: nothing });
  const acts = useUpdateActs(machine, read);
  const hint = useId();
  if (!update) return null;
  return (
    <Row label={u.row}>
      <div className="set-checks" role="group" aria-label={u.row} aria-describedby={hint}>
        <Check label={u.notify} on={update.view?.notify ?? false} disabled={!update.view || update.error === 'offline' || acts.busy !== null || acts.unsure} onChange={on => void acts.act({ kind: 'notify', on })} />
        <span className="set-hint" id={hint}>{u.hint}</span>
        {acts.said && acts.said.code !== 'unsure' && <span className="set-hint" role="alert">{u.failed}</span>}
      </div>
    </Row>
  );
}
/** Settings shows no state of OpenRig's: there is none to read again here. */
const nothing = (): void => {};

/** Settings › OpenRig (docs/mockups/ledge-openrig-screens-complete.html `#set-page`): Ledge's preferences for OpenRig's daemon, per
 *  machine (R9), each written at once. The machine chosen is the sidebar's. */
export function OpenRigSettings({ client, machines }: { client: DaemonClient; machines: readonly MachineState[] }): JSX.Element {
  const { t } = useI18n();
  const p = t.ide.openrigPage;
  const { machine } = usePrefsMachine(machines);
  const hint = useId();
  const [prefs, save] = useDaemonPrefs(machine);
  return (
    <div className="set-openrig">
      <Card>
        <Row label={p.onStart}>
          <div className="set-checks" role="group" aria-label={p.onStart}>
            <Check label={p.relaunch} on={prefs.relaunch} onChange={relaunch => save({ relaunch })} />
            {/* Without « Relancer », a start brings nothing back: only then can it leave the kernel out (R9). */}
            <Check label={p.noKernel} on={prefs.noKernel} disabled={prefs.relaunch} onChange={noKernel => save({ noKernel })} />
          </div>
        </Row>
        <Row label={p.perm}>
          <div className="set-checks">
            <PermSegment value={prefs.perm} onChange={perm => save({ perm })} label={p.perm} describedBy={hint} />
            <span className="set-hint" id={hint}>{p.permHint}</span>
          </div>
        </Row>
        <Row label={p.beforeStop}>
          <div className="set-checks" role="group" aria-label={p.beforeStop}>
            <Check label={p.snapshot} on={prefs.snapshotBeforeStop} onChange={snapshotBeforeStop => save({ snapshotBeforeStop })} />
            <Check label={p.askBusy} on={prefs.askAlways} onChange={askAlways => save({ askAlways })} />
          </div>
        </Row>
        <NotifyRow client={client} machine={machine} shown={machines.find(m => m.id === machine)} />
      </Card>
    </div>
  );
}
