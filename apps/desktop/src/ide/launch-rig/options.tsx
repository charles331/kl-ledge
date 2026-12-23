import type { JSX } from 'react';
import { RIG_POLICIES, type RigPolicy, type RigSpec } from '@ledge/protocol';
import { useI18n } from '../../i18n/lang';
import { builtinOf, bypasses, multiplies, rolesOf, type LaunchForm } from '../../openrig/model';
import { cls } from '../../shell/cls';
import type { PermLevel } from '../rig/model';
import { RuntimeLogo } from './parts';

/** What a new rig can change from its spec, shared by « Lancer un rig » and by a spec's own launch window (#164). */

type Set = (patch: Partial<LaunchForm>) => void;

/** How many seats of each role. */
export function SeatSteppers({ spec, form, set, empty = false }: { spec: RigSpec; form: LaunchForm; set: Set; /** The empty rig says which roles are to be filled. */ empty?: boolean }): JSX.Element {
  const { t } = useI18n();
  const L = t.ide.launchRig, l = t.openrig.launch;
  const stepper = (role: string, n: number) => (
    <span className="ide-rl-step">
      <button type="button" aria-label={l.fewer(role)} disabled={n <= 0} onClick={() => set({ seats: { ...form.seats, [role]: n - 1 } })}>−</button>
      <span aria-live="polite">{n}</span>
      <button type="button" aria-label={l.more(role)} disabled={n >= 9} onClick={() => set({ seats: { ...form.seats, [role]: n + 1 } })}>+</button>
    </span>
  );
  return (
    <div className="ide-rl-seats">
      {rolesOf(spec).map(r => {
        const n = form.seats[r.role] ?? 1;
        return <div key={r.role} className="ide-rl-seat"><RuntimeLogo runtime={form.runtimes[r.role] ?? r.runtime} /><span className="mono">{r.role}</span>{empty && n === 0 && <span className="ide-rl-mut">{L.toFill}</span>}{stepper(r.role, n)}</div>;
      })}
    </div>
  );
}

/** Each role's harness, model and permissions, how added seats delegate, and whether the result is kept. */
export function RoleOptions({ spec, form, level, set }: { spec: RigSpec; form: LaunchForm; level: PermLevel; set: Set }): JSX.Element {
  const { t } = useI18n();
  const l = t.openrig.launch;
  const withLevel: LaunchForm = { ...form, policy: level === 'spec' ? null : level as RigPolicy };
  return <>
    <div className="ide-rl-roles">
      <div className="ide-rl-role ide-rl-role-head" aria-hidden="true"><span>{l.role}</span><span>{l.runtime}</span><span>{l.model}</span><span>{l.permsColumn}</span></div>
      {rolesOf(spec).map(r => {
        const runtime = form.runtimes[r.role] ?? r.runtime;
        const own = builtinOf(spec.pods.find(p => p.id === r.pod)?.members.find(m => m.id === r.id)?.policy);
        return (
          <div key={r.role} className="ide-rl-role">
            <span className="mono">{r.role}</span>
            <select aria-label={`${l.runtime} · ${r.role}`} value={runtime} onChange={e => set({ runtimes: { ...form.runtimes, [r.role]: e.target.value as 'claude-code' | 'codex' } })}>
              {[...new Set(['claude-code', 'codex', r.runtime])].map(x => <option key={x} value={x}>{x}</option>)}
            </select>
            <input className="mono" aria-label={`${l.model} · ${r.role}`} value={form.models[r.role] ?? (runtime === r.runtime ? r.model ?? '' : '')} placeholder={l.modelPlaceholder} spellCheck={false}
              onChange={e => set({ models: { ...form.models, [r.role]: e.target.value } })} />
            <select aria-label={`${l.permsColumn} · ${r.role}`} value={form.policies[r.role] ?? ''}
              onChange={e => { const { [r.role]: _drop, ...rest } = form.policies; set({ policies: e.target.value ? { ...rest, [r.role]: e.target.value as RigPolicy } : rest }); }}>
              <option value="">{l.permsRole}{own ? ` · ${l.policy[own]}` : ''}</option>
              {RIG_POLICIES.map(x => <option key={x} value={x}>{l.policy[x]}</option>)}
            </select>
          </div>
        );
      })}
    </div>
    {multiplies(form) && (
      <div className="ide-rl-seg" role="radiogroup" aria-label={l.delegation}>
        {(['pairs', 'all'] as const).map(d => <button key={d} type="button" role="radio" aria-checked={form.delegation === d} className={cls(form.delegation === d && 'on')} onClick={() => set({ delegation: d })}>{l[d]}</button>)}
      </div>
    )}
    {bypasses(withLevel) && <label className="ide-rl-check"><input type="checkbox" checked={form.nonInterruptive} onChange={e => set({ nonInterruptive: e.target.checked })} />{l.nonInterruptive}<code>--non-interruptive</code></label>}
    <label className="ide-rl-check"><input type="checkbox" checked={form.save} onChange={e => set({ save: e.target.checked })} />{l.save(form.name.trim() || spec.name)}</label>
  </>;
}
