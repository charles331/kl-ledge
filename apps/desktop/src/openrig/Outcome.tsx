import type { OpenRigLaunched } from '@ledge/protocol';
import { Icon, ICONS } from '@ledge/ui/ui/icons';
import { useI18n } from '../i18n/lang';
import { cls } from '../shell/cls';

/** The warning OpenRig gives for each seat without a permission policy: summed up in one line. */
const NO_POLICY = /permission_policy absent/;

/** How the last check or launch ended (under the launch window's « Plus d'options »). */
export function Outcome({ result, name }: { result: OpenRigLaunched | null; name: string }) {
  const { t } = useI18n();
  const l = t.openrig.launch;
  if (!result) return null;
  if (!result.ok) return (
    <div className="or-status or-err" role="alert">
      <p>{l.errors[result.error ?? ''] ?? t.openrig.failed(result.error ?? '')}</p>
      {result.commands.length > 0 && <code>{result.commands.join(' && ')}</code>}
    </div>
  );
  const check = result.check;
  const blocked = check && check.errors.length > 0;
  const policy = check?.warnings.filter(w => NO_POLICY.test(w)).length ?? 0;
  const others = check?.warnings.filter(w => !NO_POLICY.test(w)) ?? [];
  return (
    <div className={cls('or-status', blocked ? 'or-err' : 'or-ok')} role="status">
      <p><Icon d={blocked ? ICONS.close.d : ICONS.check.d} size={13} />{blocked ? l.planBlocked(check!.status) : result.plan ? l.planOk(result.seats ?? 0) : l.launched(name)}</p>
      {check?.errors.map(e => <p key={e} className="or-line">{e}</p>)}
      {policy > 0 && <p className="or-line">{l.noPolicy(policy)}</p>}
      {others.map(w => <p key={w} className="or-line">{w}</p>)}
      <code>{result.commands.join(' && ')}</code>
    </div>
  );
}
