import { useEffect, useId, useRef, useState, type JSX, type ReactNode } from 'react';
import type { DaemonClient, MachineState } from '@ledge/fleet';
import { setOpenRigSpecSearch, useOpenRigSpecs } from '@ledge/fleet/openrigSpecs';
import { setPersonClassB, useOpenRigBoard } from '@ledge/fleet/openrigBoard';
import { useI18n } from '../i18n/lang';
import { useUpdateRead } from '../ide/openrig/infra/input';
import { useUpdateActs } from '../ide/openrig/infra/updates';
import { prefsMachines, useDaemonPrefs } from '../ide/openrig/prefs';
import { PermSegment } from '../ide/PermSegment';
import { useRigsMachine } from '../workspace/prefs';
import { Card, Row } from './controls';
// The permission segment's look lives with the launch modal's, scoped to each screen that draws it.
import '../styles/ide-launch-rig.css';

/** `on` null: not known, neither one nor the other. */
function Check({ label, on, disabled = false, onChange }: { label: ReactNode; on: boolean | null; disabled?: boolean; onChange(on: boolean): void }): JSX.Element {
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => { if (box.current) box.current.indeterminate = on === null; }, [on]);
  return <label className="set-check"><input ref={box} type="checkbox" checked={on === true} disabled={disabled} onChange={e => onChange(e.currentTarget.checked)} /><span>{label}</span></label>;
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

/** Whether the machine's Ledge looks for specs in the projects' folders (#164): kept by that Ledge, not by this app. */
function RepoSpecs({ client, machine }: { client: DaemonClient; machine: string }): JSX.Element {
  const p = useI18n().t.ide.openrigPage;
  const { list, error, reload } = useOpenRigSpecs(client, machine);
  const [kept, setKept] = useState<boolean | null>(null), [sending, setSending] = useState(false), [failed, setFailed] = useState(false);
  // The last list read is the machine's word, over what was last sent.
  useEffect(() => { setKept(list?.searchRepos ?? null); }, [list]);
  const known = error ? null : kept;
  const send = async (on: boolean) => {
    setSending(true); setFailed(false);
    const r = await setOpenRigSpecSearch(client, machine, on);
    setSending(false);
    if (r.ok) setKept(r.searchRepos ?? on); else { setFailed(true); reload(); }
  };
  return (
    <Row label={p.repoSpecs}>
      <div className="set-checks" role="group" aria-label={p.repoSpecs}>
        <Check label={p.repoSearch.map((x, i) => (i % 2 ? <code key={i}>{x}</code> : x))} on={known} disabled={known === null || sending} onChange={on => { void send(on); }} />
        {failed ? <span className="set-hint" role="alert">{p.repoUnsaved}</span> : error && <span className="set-hint" role="status">{p.repoUnread}</span>}
      </div>
    </Row>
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

/** 8B (docs/mockups/ledge-suivi-demandes.html, card 8 · B, and design-ux's states): the machine's OpenRig person, read from its gate. In
 *  class C or D, OpenRig holds news back for a digest: said in amber, with a help line and « Recevoir tout de suite (B) », which Ledge sets
 *  itself (`openrig.personClass`), for the default person only. Only from a daemon that says `openrigPersonClass` and knows the class. */
function PersonCard({ client, machine }: { client: DaemonClient; machine: string }): JSX.Element | null {
  const { t } = useI18n();
  const p = t.ide.openrigPage.person;
  const person = useOpenRigBoard(client, machine).read?.gate.person;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setError(null); }, [machine, person?.deliveryClass]);
  if (!person) return null;
  const held = person.deliveryClass === 'C' || person.deliveryClass === 'D';
  const label = { A: p.classA, B: p.classB, C: p.classC, D: p.classD }[person.deliveryClass];
  const say = (code: string | undefined, message: string | undefined): string =>
    code === 'refused' ? p.failed.refused(message ?? '') : code && code in p.failed && code !== 'refused' ? p.failed[code as 'offline' | 'uncertain' | 'not_default_person'] : message ?? code ?? '';
  const toB = async () => {
    setBusy(true); setError(null);
    try {
      const r = await setPersonClassB(client, machine, person.id);
      if (!r.ok) setError(say(r.error, r.message));
    } catch (e) { const f = e as { code?: string; error?: string; message?: string }; setError(say(f.code ?? f.error, f.message)); }
    finally { setBusy(false); }
  };
  return (
    <Card title={p.title}>
      <Row label={p.who}><span>{person.default ? `${person.id} · ${p.isDefault}` : person.id}</span></Row>
      <Row label={p.delivery} hint={held ? p.hint : undefined} error={error}>
        <span className="set-person-class">
          {held ? <b>● {label}</b> : label}
          {held && person.default && <> · <button type="button" className="set-link" disabled={busy} onClick={() => { void toB(); }}>{busy ? p.sending : p.toB}</button></>}
        </span>
      </Row>
    </Card>
  );
}

/** Settings › OpenRig (docs/mockups/ledge-openrig-screens-complete.html `#set-page`): Ledge's preferences for OpenRig's daemon, per
 *  machine (R9), each written at once, and where its Ledge finds the specs. The machine chosen is the sidebar's. */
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
        {machines.find(m => m.id === machine)?.daemon?.openrigSpecs === true && <RepoSpecs key={machine} client={client} machine={machine} />}
      </Card>
      {machines.find(m => m.id === machine)?.daemon?.openrigPersonClass === true && <PersonCard key={machine} client={client} machine={machine} />}
    </div>
  );
}
