import { useId, useMemo, useState, type JSX } from 'react';
import type { DaemonClient } from '@ledge/fleet';
import type { OpenRigView } from '@ledge/fleet/openrig';
import { readOpenRigSpec } from '@ledge/fleet/openrigSpecs';
import { launchCommands, showRigCommand, type OpenRigLaunched, type Projects, type RigLaunch, type SpecDetail } from '@ledge/protocol';
import { Button } from '@ledge/ui/ui/Button';
import { useI18n } from '../../../i18n/lang';
import { emptyForm, folderChoices, isRunning, rolesOf, seatTotal, type LaunchForm } from '../../../openrig/model';
import { tilde } from '../../../openrig/roles/model';
import { launchProblem, newLaunch } from '../../launch-rig/model';
import { RoleOptions, SeatSteppers } from '../../launch-rig/options';
import { PermSegment } from '../../PermSegment';
import type { PermLevel } from '../../rig/model';
import { runtimeName } from '../sections/Coordination';
import { askLaunch, freeName, rigSpecOf, shownFile } from './acting';
import { cwdOf, foldWarnings } from './model';
import { Refused, useAlive, useSay, Window, type WindowProps } from './window';
import '../../../styles/openrig.css';
import '../../../styles/ide-launch-rig.css';

export interface LaunchProps extends WindowProps {
  client: DaemonClient; machine: string; label: string; view: OpenRigView; projects: Projects | null; detail: SpecDetail;
  /** Opens a rig's tab. */ onRig(rig: string): void;
}

/** What `rig up --plan` answered, in the words of the « Vérifier » tab. */
function Planned({ check }: { check: OpenRigLaunched['check'] }): JSX.Element {
  const { t } = useI18n();
  const k = t.ide.openrigPage.specs.check, errors = check?.errors ?? [], warnings = foldWarnings(check?.warnings ?? []);
  const lines = [...errors, ...(warnings.noPolicy > 0 ? [t.openrig.launch.noPolicy(warnings.noPolicy)] : []), ...warnings.others];
  return (
    <div className={errors.length ? 'spd-plan bad' : 'spd-plan'} role="status">
      <b>{errors.length ? `${k.refused} ${k.errors(errors.length)}` : k.ready}</b>
      {lines.length > 0 && <ul>{lines.map((x, i) => <li key={i}>{x}</li>)}</ul>}
    </div>
  );
}

/** « Lancer » (#164, `#spec-lancer`): the launch window opened on one spec, which goes by its file. A team of its name is never launched
 *  over: one that runs is opened, a stopped one resumed, or a copy goes under another name. */
export function Launch(p: LaunchProps): JSX.Element {
  const { client, machine, label, view, projects, onRig, onClose } = p;
  const { t } = useI18n();
  const c = t.ide.openrigPage.specActions, k = c.start, L = t.ide.launchRig, l = t.openrig.launch;
  const id = useId();
  const say = useSay(l.errors), alive = useAlive();
  // Read again by « Vérifier »: the file may have changed since the window opened.
  const [detail, setDetail] = useState(p.detail);
  const { entry } = detail, spec = useMemo(() => rigSpecOf(detail), [detail]);
  const state = view.state, team = state?.rigs.find(r => r.name === entry.name);
  const [form, setForm] = useState<LaunchForm>(() => ({ ...emptyForm(spec, tilde(cwdOf(detail)) === '~' ? '~' : cwdOf(detail)), name: team ? freeName(entry.name, state!.rigs.map(r => r.name)) : entry.name }));
  // The spec's own access, not the usual one of a new rig: launched otherwise, the team would differ from its spec at once.
  const [level, setLevel] = useState<PermLevel>('spec');
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState<'check' | 'launch' | 'resume' | null>(null);
  const [checked, setChecked] = useState<OpenRigLaunched | null>(null);
  const [failed, setFailed] = useState<{ code: string; text: string } | null>(null);
  const set = (patch: Partial<LaunchForm>) => { setForm(f => ({ ...f, ...patch })); setChecked(null); setFailed(f => (f?.code === 'spec_changed' ? f : null)); };

  const up = state?.daemon.state === 'running';
  const problem = state ? launchProblem(form, state, spec) : null;
  const stale = failed?.code === 'spec_changed', refused = (checked?.check?.errors.length ?? 0) > 0;
  const held = busy !== null || !up || problem !== null, off = held || stale || refused;
  const launchOf = (d: SpecDetail, plan: boolean): RigLaunch => ({ ...newLaunch(rigSpecOf(d), form, level, plan), specId: d.entry.id, ...(d.entry.mtime !== undefined ? { mtime: d.entry.mtime } : {}) });
  const fail = (code: string | undefined) => { setBusy(null); setFailed({ code: code ?? '', text: say(code) }); };

  const run = async () => {
    if (off) return;
    const name = form.name.trim();
    setBusy('launch'); setFailed(null);
    const r = await askLaunch(client, machine, launchOf(detail, false));
    view.refresh();
    if (!alive.current) { p.notify(r.ok ? l.launched(name) : say(r.error)); return; }
    if (!r.ok) { fail(r.error); return; }
    onRig(name); onClose();
  };
  const check = async () => {
    if (held) return;
    setBusy('check'); setChecked(null); setFailed(null);
    const read = await readOpenRigSpec(client, machine, entry.id);
    if (!alive.current) return;
    if (!read.detail || read.detail.entry.unreadable) { fail(read.detail ? 'spec_changed' : read.error); return; }
    setDetail(read.detail);
    const r = await askLaunch(client, machine, launchOf(read.detail, true));
    if (!alive.current) return;
    // What `rig` concluded is told by its errors, when it gave some.
    if (!r.ok && !r.check?.errors.length) { fail(r.error); return; }
    setBusy(null);
    setChecked(r);
  };
  const resume = async () => {
    setBusy('resume'); setFailed(null);
    const d = await view.act({ kind: 'rig.resumeTeam', rig: entry.name });
    if (!alive.current) { if (!d.ok) p.notify(say(d.error)); return; }
    if (!d.ok) { fail(d.error); return; }
    onRig(entry.name); onClose();
  };

  const total = seatTotal(spec, form);
  const kinds = new Map<string, number>();
  for (const r of rolesOf(spec)) { const n = form.seats[r.role] ?? 1, kind = runtimeName(form.runtimes[r.role] ?? r.runtime); if (n > 0) kinds.set(kind, (kinds.get(kind) ?? 0) + n); }
  const command = launchCommands(launchOf(detail, false), spec, { rigsDir: '~/.ledge/rigs', name: true })
    .map(a => showRigCommand(a[0] === 'up' && a[1] === spec.name ? ['up', shownFile(entry), ...a.slice(2)] : a)).join(' && ');
  const folders = folderChoices(projects, machine);
  const alert = failed?.text ?? (!up ? c.needsOpenrig : problem === 'exists' ? L.problems.exists(label) : problem ? L.problems[problem] : null);
  return (
    <Window title={k.title(entry.name)} frame={p} onGo={() => void run()} foot={<>
      <Button variant="primary" disabled={off} onClick={() => void run()}>{busy === 'launch' ? l.launching : l.go(total)}</Button>
      <Button disabled={held} onClick={() => void check()}>{busy === 'check' ? l.checking : stale ? k.checkAgain : l.check}</Button>
      <Button onClick={onClose}>{busy === 'launch' || busy === 'resume' ? t.close : c.cancel}</Button>
    </>}>
      {team && (
        <div className="spd-conf">
          <b>{isRunning(team) ? k.running(team.name, label) : k.stopped(team.name, label)}</b>
          <div>{isRunning(team) ? <Button onClick={() => { onRig(team.name); onClose(); }}>{k.see}</Button>
            : <Button disabled={busy !== null || !up} onClick={() => void resume()}>{busy === 'resume' ? k.resuming : k.resume}</Button>}</div>
        </div>
      )}
      <fieldset className="spd-all" disabled={busy !== null}>
        <div className="spd-f">
          <label htmlFor={`${id}-name`}>{team ? k.copyName : k.name}</label>
          <input id={`${id}-name`} value={form.name} autoFocus spellCheck={false} aria-invalid={problem === 'name' || problem === 'exists'} onChange={e => set({ name: e.target.value })} />
        </div>
        <div className="spd-f">
          <label htmlFor={`${id}-cwd`}>{k.folder}</label>
          <input id={`${id}-cwd`} value={form.cwd} list={`${id}-folders`} spellCheck={false} aria-invalid={problem === 'cwd'} onChange={e => set({ cwd: e.target.value })} />
          <datalist id={`${id}-folders`}>{folders.map(f => <option key={f.path} value={f.path}>{f.label}</option>)}</datalist>
          {detail.folders.length > 1 && <small>{k.folders(detail.folders.length)}</small>}
        </div>
        <p>{k.seats(total, [...kinds].map(([kind, n]) => `${n} ${kind}`).join(', '))}</p>
        <code className="spd-cmd">{command}</code>
        <details className="ide-rl-more" open={more}>
          <summary onClick={e => { e.preventDefault(); setMore(m => !m); }}>{L.more}</summary>
          {more && <div className="ide-rl spd-more">
            <SeatSteppers spec={spec} form={form} set={set} />
            <PermSegment value={level} label={L.permissions} onChange={x => { setLevel(x); set({}); }} />
            <RoleOptions spec={spec} form={form} level={level} set={set} />
          </div>}
        </details>
      </fieldset>
      {checked && <Planned check={checked.check} />}
      {alert !== null && <Refused>{alert}</Refused>}
    </Window>
  );
}
