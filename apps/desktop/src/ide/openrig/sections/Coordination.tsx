import { useState, type JSX, type ReactNode } from 'react';
import type { DaemonClient } from '@ledge/fleet';
import { useRigQueue, type OpenRigView } from '@ledge/fleet/openrig';
import { KERNEL_OPERATOR, KERNEL_RIG, type OpenRigAction, type OpenRigDone, type OpenRigState, type Rig, type Session } from '@ledge/protocol';
import { Icon } from '@ledge/ui/ui/icons';
import { useI18n } from '../../../i18n/lang';
import { isAskSeat } from '../../../asks/model';
import { coordinationOf, isRunning, kernelRig } from '../../../openrig/model';
import { cls } from '../../../shell/cls';
import { SHELL_ICONS } from '../../../shell/icons';
import { rigErrorText } from '../../rig/errors';
import type { RigConfirmControl } from '../../rigs/RigConfirm';
import { switchSteps, type SwitchStep } from '../model';
import { saveDaemonPrefs, type DaemonPrefs } from '../prefs';

/**
 * #163 (docs/mockups/ledge-openrig-gate-board-flow.html §11, « Page OpenRig · Coordination »): the card that replaces the kernel by
 * the coordinator, and the coordinator's own card once it receives. Owner decisions: D10 runtime and model are fields (Claude Code and
 * `claude-opus-5-5` by default).
 */

const DEFAULT_MODEL = 'claude-opus-5-5';
type Runtime = 'claude-code' | 'codex';
const RUNTIMES: readonly Runtime[] = ['claude-code', 'codex'];
export const runtimeName = (r: string): string => (r === 'codex' ? 'Codex' : r === 'claude-code' ? 'Claude Code' : r);

/** Text and code alternating, as the catalogue writes a step (odd parts are code). */
const withCode = (parts: readonly string[]): ReactNode => parts.map((p, i) => (i % 2 ? <code key={i}>{p}</code> : p));

/** A seat as the confirmation names it: its Ledge session's name, else its logical id. */
const seatNames = (rig: Rig | undefined, sessions: readonly Session[], machine: string): string =>
  (rig?.nodes ?? []).map(n => sessions.find(s => isAskSeat(s, n.session, machine))?.name ?? n.logicalId).join(', ');

/** Whether the offer to replace the kernel shows (`offer`), only its link (`later`, « Plus tard »), or nothing. Only a Ledge daemon from
 *  #163 can switch: it reports the coordinator (`absent` at least) while OpenRig runs. Before the coordinator receives, the offer shows
 *  while the kernel runs, and stays in view while the switch runs and when it failed; after, its own card owns the slot. */
export function switchOffer(state: OpenRigState, view: OpenRigView, conf: RigConfirmControl, prefs: DaemonPrefs): 'offer' | 'later' | null {
  if (state.daemon.state !== 'running' || state.coordinator === undefined || coordinationOf(state).mode === 'coordinator') return null;
  const kernel = kernelRig(state), runs = !!kernel && isRunning(kernel);
  const failed = conf.lastAction?.kind === 'coordinator.enable' && view.last !== null && !view.last.ok;
  if (view.pending?.kind === 'coordinator.enable' || failed || conf.confirm?.kind === 'coordinator.enable' || (runs && !prefs.coordinatorLater)) return 'offer';
  return runs ? 'later' : null;
}

export interface SwitchCardProps {
  client: DaemonClient; view: OpenRigView; conf: RigConfirmControl; state: OpenRigState; kernel: Rig | undefined;
  machine: string; label: string; sessions: readonly Session[];
}

/** The offer to replace the kernel, the switch's steps while it runs, and where it failed. */
export function SwitchCard({ client, view, conf, state, kernel, machine, label, sessions }: SwitchCardProps): JSX.Element {
  const { t } = useI18n();
  const c = t.ide.openrigPage.coord;
  const [runtime, setRuntime] = useState<Runtime>('claude-code');
  const [model, setModel] = useState(DEFAULT_MODEL);
  const [folder, setFolder] = useState('');

  const switching = view.pending?.kind === 'coordinator.enable';
  const ended: OpenRigDone | null = !switching && conf.lastAction?.kind === 'coordinator.enable' ? view.last : null;
  const steps = switchSteps(switching, ended);
  const tooOld = ended?.error === 'openrig_too_old';
  const failedStep = !!ended && !ended.ok && !!ended.check?.failed;
  // A failure that stopped nothing (busy, unreadable queue…) says why and leaves the offer as it was.
  const plainError = ended && !ended.ok && !failedStep && !tooOld ? rigErrorText(t, ended.error ?? '') : null;
  const backing = view.pending?.kind === 'coordinator.disable';

  // Max's open rows, which the switch hands over (the daemon lists them again at the switch: this is the count shown before).
  const queue = useRigQueue(client, kernel ? machine : null, kernel ? KERNEL_RIG : null);
  const max = state.rigs.find(r => r.name === KERNEL_RIG)?.nodes.find(n => n.logicalId === 'operator.agent')?.session ?? KERNEL_OPERATOR;
  const rows = queue.status === 'ready' && !queue.error ? queue.rows.filter(r => r.to === max).length : null;

  const cwd = folder.trim();
  const folderOk = cwd === '' || cwd.startsWith('/');
  const action: OpenRigAction = { kind: 'coordinator.enable', runtime, ...(model.trim() ? { model: model.trim() } : {}), ...(cwd ? { cwd } : {}) };
  const locked = switching || failedStep || backing;

  const confirmEnable = conf.confirm?.kind === 'coordinator.enable';
  const confirmBack = conf.confirm?.kind === 'coordinator.disable';
  const seatCount = kernel ? (kernel.nodes.length > 0 ? kernel.nodes.length : kernel.seats) : 0;

  return (
    <section className="ide-orp-coord" aria-label={c.title}>
      <div className="ide-orp-coord-h"><Icon d={SHELL_ICONS.rig} size={14} /><b>{c.title}</b><span className="ide-orp-sp" />{switching && <span className="ide-orp-pill">{c.switching}</span>}</div>
      <div className="ide-orp-coord-b">
        <p className="ide-orp-coord-lead"><span><b>{c.kernelRuns(seatCount)}</b> {c.offer}</span></p>
        <table className="ide-orp-coord-steps">
          <thead><tr><th scope="col">{c.step}</th><th scope="col">{c.what}</th>{steps && <th scope="col">{c.state}</th>}</tr></thead>
          <tbody>
            {c.steps.map((s, i) => {
              const st: SwitchStep | undefined = steps?.[i];
              return (
                <tr key={s.name} className={cls(st)}>
                  <td>{s.name}</td>
                  <td>{withCode(s.what)}{st === 'failed' && ended && <pre className="ide-orp-coord-out">{[rigErrorText(t, ended.error ?? ''), ended.output].filter(Boolean).join('\n')}</pre>}</td>
                  {steps && <td data-state={st}>{st ? c.states[st] : ''}</td>}
                </tr>
              );
            })}
          </tbody>
        </table>
        <dl className="ide-orp-coord-kv">
          <dt><label htmlFor={`coord-rt-${machine}`}>{c.runtime}</label></dt>
          <dd><select id={`coord-rt-${machine}`} className="ledge-field" value={runtime} disabled={locked}
            onChange={e => { const r = e.target.value as Runtime; setRuntime(r); setModel(r === 'claude-code' ? DEFAULT_MODEL : ''); }}>
            {RUNTIMES.map(r => <option key={r} value={r}>{runtimeName(r)}</option>)}
          </select></dd>
          <dt><label htmlFor={`coord-model-${machine}`}>{c.model}</label></dt>
          <dd><input id={`coord-model-${machine}`} className="ledge-field mono" value={model} placeholder={c.modelPlaceholder} spellCheck={false} disabled={locked} onChange={e => setModel(e.target.value)} /></dd>
          <dt><label htmlFor={`coord-cwd-${machine}`}>{c.folder}</label></dt>
          <dd><input id={`coord-cwd-${machine}`} className="ledge-field mono" value={folder} placeholder={c.folderPlaceholder} spellCheck={false} disabled={locked} onChange={e => setFolder(e.target.value)} />
            {!folderOk && <span className="ide-orp-coord-hint">{c.folderHint}</span>}</dd>
        </dl>
        {tooOld ? <p className="ide-orp-coord-warn" role="status">{c.tooOld}</p> : <p className="ide-orp-coord-warn">{withCode(c.warn)}</p>}
        {plainError && <div className="ide-orp-err" role="alert">{plainError}</div>}
        {confirmEnable && (
          <ConfirmBox title={c.confirmReplace(label)} ok={c.replace} cancel={c.cancel} onConfirm={() => conf.run(conf.confirm!)} onCancel={conf.close}>
            <span className="ide-rigs-seats">{c.stopping(seatNames(kernel, sessions, machine))}</span>
          </ConfirmBox>
        )}
        {confirmBack && <BackConfirm label={label} conf={conf} />}
      </div>
      <div className="ide-orp-coord-f">
        <span>{!failedStep && !tooOld && rows !== null ? c.rows(rows) : ''}</span>
        <span className="ide-orp-sp" />
        {failedStep ? (
          <button type="button" className="ide-orp-btn" disabled={backing} onClick={e => conf.ask({ kind: 'coordinator.disable' }, e.currentTarget)}>{c.back}</button>
        ) : !switching && <>
          <button type="button" className="ide-orp-btn" onClick={() => saveDaemonPrefs(machine, { coordinatorLater: true })}>{c.later}</button>
          {!tooOld && <button type="button" className="ide-orp-btn pri" disabled={!folderOk || view.pending !== null} onClick={e => conf.ask(action, e.currentTarget)}>{c.replace}</button>}
        </>}
      </div>
    </section>
  );
}

/** A confirmation in the coordination's cards, shaped as the rigs' (`RigConfirm`): Escape closes it and goes no further. */
function ConfirmBox({ title, ok, cancel, children, onConfirm, onCancel }: { title: string; ok: string; cancel: string; children: ReactNode; onConfirm(): void; onCancel(): void }): JSX.Element {
  return (
    <div className="ide-rigs-conf" role="group" aria-label={title} onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCancel(); } }}>
      <b>{title}</b>
      {children}
      <div className="ide-rigs-go">
        <button type="button" className="pri" onClick={onConfirm}>{ok}</button>
        <button type="button" autoFocus onClick={onCancel}>{cancel}</button>
      </div>
    </div>
  );
}

export function BackConfirm({ label, conf }: { label: string; conf: RigConfirmControl }): JSX.Element {
  const { t } = useI18n();
  const c = t.ide.openrigPage.coord;
  return (
    <ConfirmBox title={c.confirmBack(label)} ok={c.back} cancel={c.cancel} onConfirm={() => conf.run(conf.confirm!)} onCancel={conf.close}>
      <p>{withCode(c.backNote)}</p>
    </ConfirmBox>
  );
}
