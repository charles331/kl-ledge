import type { JSX, ReactNode } from 'react';
import type { SpecCheck, SpecDetail } from '@ledge/protocol';
import { useI18n } from '../../../i18n/lang';
import { tilde } from '../../../openrig/roles/model';
import { cls } from '../../../shell/cls';
import { rigErrorText } from '../../rig/errors';
import { useWhen } from '../infra/text';
import { cwdOf, foldWarnings, isStale, repoFile, verdictOf, type Checked, type Team } from './model';

export interface CheckProps {
  detail: SpecDetail; team: Team | null; /** OpenRig runs: it must, to check. */ ready: boolean;
  /** `rig spec validate` on the file as it is now. */ valid?: SpecCheck; /** Why there is none (a code). */ unchecked?: string; /** The last `rig up --plan`. */ done: Checked | null; running: boolean; onRun(): void;
}

/** « Vérifier »: whether OpenRig would launch the spec. Only what it reported is listed, and only its plan says « Prête à lancer ». */
export function Check({ detail, team, ready, valid, unchecked, done, running, onRun }: CheckProps): JSX.Element {
  const { t } = useI18n();
  const c = t.ide.openrigPage.specs, k = c.check;
  const when = useWhen();
  const at = done ? when(new Date(done.at).toISOString()) : '';
  const stale = !!done && isStale(done, detail.entry), plan = done && !stale ? done.plan : null;
  const invalid = valid && !valid.ok;
  const refused = verdictOf(detail.entry, valid, done) === 'refused';
  const errors = [...new Set([...(plan?.verdict === 'refused' ? plan.errors : []), ...(invalid ? valid.errors : [])])];
  const warnings = foldWarnings([...new Set([...(plan?.warnings ?? []), ...(valid?.warnings ?? [])])]);
  const stageName = (s: string): string => k.stages[s] ?? s;

  const why = (code: string): string => (Object.hasOwn(k.why, code) ? k.why[code]! : rigErrorText(t, code));
  const [tone, title, text]: [string, string, string] = running ? ['quiet', k.running, '']
    : refused ? ['bad', k.refused, errors.length ? k.errors(errors.length) : '']
    : stale ? ['', k.stale, k.staleText(at)]
    : plan?.verdict === 'ready' ? ['quiet', k.ready, k.at(at)]
    : plan ? ['', k.failed, why(plan.error ?? 'failed')]
    : ['quiet', k.never, ready ? '' : k.off];

  const line = (key: string, mark: '✓' | '✕' | '○', what: ReactNode) => (
    <li key={key} className={mark === '✓' ? 'ok' : mark === '✕' ? 'bad' : 'info'}><i aria-hidden="true">{mark}</i><span><span className="visually-hidden">{mark === '✓' ? k.ok : mark === '✕' ? k.bad : k.info}</span>{what}</span></li>
  );
  const lines = [
    ...errors.map((e, i) => line(`e${i}`, '✕', e)),
    // The stage that failed is told by its errors, when it has some.
    ...(errors.length ? [] : plan?.stages ?? []).filter(s => !s.ok).map(s => line(`f${s.stage}`, '✕', stageName(s.stage))),
    ...(valid?.ok ? [line('valid', '✓', k.valid)] : []),
    ...(plan?.stages ?? []).filter(s => s.ok).map(s => line(`s${s.stage}`, '✓', stageName(s.stage))),
    ...(warnings.noPolicy > 0 ? [line('policy', '○', t.openrig.launch.noPolicy(warnings.noPolicy))] : []),
    ...warnings.others.map((w, i) => line(`w${i}`, '○', w))
  ];

  const { entry, pods, folders } = detail;
  const know = [...(team?.rig || team?.other ? [k.runs] : []), ...(folders.length > 1 ? [k.folders(folders.length)] : [])];
  const file = entry.group === 'repo' ? repoFile(entry.path) : tilde(entry.path);
  return (
    <>
      <div className={cls('inf-bar', tone)} role="status">
        <span><b>{title}</b>{text && ` ${text}`}</span>
        <button type="button" className="ide-orp-btn" disabled={running || !ready} title={ready ? undefined : k.off} onClick={onRun}>{done || running ? k.again : k.run}</button>
      </div>
      {unchecked && ready && <p className="spc-note">{k.unchecked(why(unchecked))}</p>}
      <div className={cls('spc-check', refused && 'one')}>
        {lines.length > 0 && <section className="inf-card">{!refused && <header><h4>{k.title}</h4></header>}<ul className="spc-steps">{lines}</ul></section>}
        {!refused && (
          <section className="inf-card">
            <header><h4>{k.what}</h4></header>
            <dl className="inf-dl">
              <div><dt>{k.seats}</dt><dd>{pods.reduce((n, p) => n + p.members.length, 0)}</dd></div>
              <div><dt>{k.groups}</dt><dd>{pods.length}</dd></div>
              <div><dt>{k.folder}</dt><dd><span className="mono">{tilde(cwdOf(detail))}</span></dd></div>
              {know.length > 0 && <div><dt>{k.know}</dt><dd>{know.join(c.join)}</dd></div>}
            </dl>
            <code className="spc-cmd">{`rig up ${file} --plan`}</code>
          </section>
        )}
      </div>
    </>
  );
}
