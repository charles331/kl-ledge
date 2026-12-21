import { useState, type JSX, type ReactNode } from 'react';
import { decisionScope, type ThreadItem, type Tool } from '@ledge/protocol';
import { useI18n } from '../i18n/lang';
import { planTitle } from './exchanges';

type Permission = Extract<ThreadItem, { kind: 'permission' }>;
/** What the card's head says: the decision, or that nobody answered from Ledge. */
type Verdict = 'accept' | 'always' | 'deny' | 'denyByClose' | 'unknown' | 'toAuto';

/** The file tools whose request reads « une modification »; Bash reads « une commande », the rest « une action ». */
const EDITS: ReadonlySet<string> = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
/** Past two lines (or this many characters on one), the request folds behind « Tout voir ». */
const FOLD_CHARS = 110;

const svg = (d: ReactNode) => (
  <svg viewBox="0 0 24 24" width={14} height={14} fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>
);
const GAUGE = svg(<><path d="M4 15a8 8 0 0 1 16 0" /><path d="M12 15l4-5" /></>);
const MARK: Record<Verdict | 'plan', ReactNode> = {
  accept: svg(<path d="M5 12.5l4.5 4.5L19 7.5" />),
  always: svg(<><path d="M2.5 12.5L7 17l9.5-9.5" /><path d="M11.5 16l1 1L22 7.5" /></>),
  deny: svg(<><path d="M6 6l12 12" /><path d="M18 6L6 18" /></>),
  denyByClose: svg(<><rect x="4" y="4" width="16" height="16" rx="3" /><path d="M9 9l6 6M15 9l-6 6" /></>),
  unknown: svg(<><path d="M4 7l5 5-5 5" /><path d="M12 18h8" /></>),
  toAuto: GAUGE,
  plan: svg(<><path d="M9 6h11M9 12h11M9 18h11" /><path d="M4 6h.01M4 12h.01M4 18h.01" /></>)
};

/** A request answered in the terminal (`terminal`, or an older daemon's `unknown`) has no decision from Ledge. */
export const verdictOf = (it: Permission): Verdict =>
  it.toAuto ? 'toAuto' : it.byClose ? 'denyByClose' : it.terminal || !it.decision ? 'unknown' : it.decision;

/**
 * A decision on the person's side of the thread (issue #64, docs/mockups/ledge-decision-mode.md §1): what was decided, on
 * what and from where, the request itself, a refusal's note, and how far it reaches. Green allowed, red denied, grey answered
 * in the terminal. `who` is the agent's name, `tool` the session's agent; `onPlan` reads the plan this answers (absent: none in
 * the thread), `onResult` brings the action that ran into view (absent: the daemon could not tell which, or it is not loaded).
 */
export function DecisionCard({ item, who, tool, at, onPlan, onResult }: {
  item: Permission; who: string; tool: Tool; at: string; onPlan?: () => void; onResult?: () => void;
}): JSX.Element {
  const { t } = useI18n();
  const th = t.session.thread, c = th.card;
  const [open, setOpen] = useState(false);
  const v = verdictOf(item);
  const plan = item.tool === 'ExitPlanMode';
  const denied = v === 'deny' || v === 'denyByClose';
  // An answer from Ledge names where it came from; an older decision (no `by`) and the terminal's name nothing.
  const from = v === 'unknown' ? null : item.by?.kind === 'pc' ? c.fromPc : item.by?.kind === 'device' ? c.fromDevice(item.by.name) : null;
  const what = EDITS.has(item.tool) ? c.what.edit : item.tool === 'Bash' ? c.what.command : c.what.action;
  const head = plan
    ? (denied ? t.session.plan.toRevise : v === 'unknown' ? th.planDecided.unknown : item.decision === 'always' ? t.session.plan.approvedAuto : t.session.plan.approved)
    : th.decided[v];
  const text = plan ? planTitle(item.text) : item.text;
  const long = !plan && (text.length > FOLD_CHARS || text.includes('\n'));
  const scope = plan ? undefined : decisionScope(tool, item);
  const scopeText = scope === 'once' ? c.scope.once : scope === 'auto' ? c.scope.auto(who) : scope === 'project' ? c.scope.project
    : scope === 'edits' ? c.scope.edits(who) : scope === 'session' ? c.scope.session(who) : null;
  const result = !plan && !denied && onResult ? onResult : undefined;
  const readPlan = plan ? onPlan : undefined;
  const tone = plan ? (denied ? 'bad' : v === 'unknown' ? 'none' : 'ok') : denied ? 'bad' : v === 'unknown' ? 'none' : 'ok';
  return (
    <li className={`cw-decision decision-row dc-row ${plan ? 'plan' : ''} ${v}`} data-permission={item.id}>
      <div className="dc-card" data-tone={tone}>
        <div className="dc-head">
          <span className="dc-mark">{plan ? MARK.plan : MARK[v]}</span>
          <b>{head}</b>
          {!plan && <span className="dc-dim">· {what}</span>}
          {from && <span className="dc-dim">· {from}</span>}
        </div>
        {plan ? <p className="dc-plan">{th.quote(text)}</p>
          : <div className="dc-textbox"><code className={`dc-text mono ${long && !open ? 'folded' : ''}`}>{text}</code></div>}
        {long && <button type="button" className="dc-link dc-more" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? c.fold : c.showAll}</button>}
        {item.note && <div className="dc-note"><small>{c.note(who)}</small><p>{item.note}</p></div>}
        {(scopeText || result || readPlan) && (
          <div className="dc-foot">
            {scopeText && <span className="dc-scope">{scope === 'auto' && <span className="dc-gauge">{GAUGE}</span>}{scopeText}</span>}
            <span className="dc-sp" />
            {readPlan && <button type="button" className="dc-link" onClick={readPlan}>{t.session.plan.readPlan}</button>}
            {result && <button type="button" className="dc-link" onClick={result}>{c.result}</button>}
          </div>
        )}
      </div>
      <span className="cw-time mono">{at}</span>
    </li>
  );
}
