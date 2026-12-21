// Issue #64 in Desktop's thread (docs/mockups/ledge-decision-mode.md): the decision card that replaces the chip, and the
// dated line a change of mode leaves. The build swaps them into Thread.tsx and exchanges.ts.
import { useState, type JSX, type ReactNode } from 'react';
import type { ThreadItem } from '@ledge/protocol';
import { planTitle } from '../../../apps/desktop/src/session/exchanges';
import { W, lang, type Mode, type Verdict } from './words';

type Permission = Extract<ThreadItem, { kind: 'permission' }>;
type Notice = Extract<ThreadItem, { kind: 'notice' }>;
const EDITS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
/** The mockup's marker for a refusal's note (in the app: the note the person typed, which Ledge sent as the next prompt). */
const NOTE = '__note:';

const svg = (d: ReactNode, size = 14) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{d}</svg>
);
const MARK: Record<Verdict, ReactNode> = {
  accept: svg(<path d="M5 12.5l4.5 4.5L19 7.5" />),
  always: svg(<><path d="M2.5 12.5L7 17l9.5-9.5" /><path d="M11.5 16l1 1L22 7.5" /></>),
  deny: svg(<><path d="M6 6l12 12" /><path d="M18 6L6 18" /></>),
  denyByClose: svg(<><rect x="4" y="4" width="16" height="16" rx="3" /><path d="M9 9l6 6M15 9l-6 6" /></>),
  unknown: svg(<><path d="M4 7l5 5-5 5" /><path d="M12 18h8" /></>),
  toAuto: svg(<><path d="M4 15a8 8 0 0 1 16 0" /><path d="M12 15l4-5" /></>)
};

/** The four modes' marks: the mark, not a colour, tells them apart. */
export const MODE_MARK: Record<Mode, (size?: number) => ReactNode> = {
  manual: size => svg(<><path d="M5 5h14v10H10l-4 4v-4H5z" /><path d="M10.5 8.5a1.6 1.6 0 1 1 2.2 1.5c-.5.2-.7.6-.7 1.1" /><path d="M12 13.2v.1" /></>, size),
  edits: size => svg(<><path d="M14.5 5.5l4 4L9 19H5v-4z" /><path d="M12.5 7.5l4 4" /></>, size),
  plan: size => svg(<><path d="M9 6h11M9 12h11M9 18h11" /><path d="M4 6h.01M4 12h.01M4 18h.01" /></>, size),
  auto: size => svg(<><path d="M4 15a8 8 0 0 1 16 0" /><path d="M12 15l4-5" /></>, size),
  bypass: size => svg(<><path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z" /><path d="M4 4l16 16" /></>, size),
  dontAsk: size => svg(<><path d="M5 5h14v10H10l-4 4v-4H5z" /><path d="M4 4l16 16" /></>, size)
};

const verdictOf = (it: Permission): Verdict => it.toAuto ? 'toAuto' : it.byClose ? 'denyByClose' : it.decision ?? 'unknown';
const tone = (v: Verdict) => v === 'deny' || v === 'denyByClose' ? 'bad' : v === 'unknown' ? 'none' : 'ok';

/** A decision on the person's side of the thread: what was decided, on what, from where; the request; how far it reaches. */
export function DecisionCard({ item, who, at, harness }: { item: Permission; who: string; at: string; harness: string }): JSX.Element {
  const L = W[lang()];
  const [open, setOpen] = useState(false);
  const v = verdictOf(item);
  const plan = item.tool === 'ExitPlanMode';
  const note = item.reason?.startsWith(NOTE) ? item.reason.slice(NOTE.length) : null;
  const from = v === 'unknown' ? null : item.by?.kind === 'pc' ? L.fromPc : item.by?.kind === 'device' ? L.fromDevice(item.by.name) : null;
  const what = EDITS.has(item.tool) ? L.what.edit : item.tool === 'Bash' ? L.what.command : L.what.action;
  const head = plan ? (item.decision === 'deny' ? L.plan.revise : item.decision === 'always' ? L.plan.approvedAuto : L.plan.approved) : L.verdict[v];
  const text = plan ? planTitle(item.text) : item.text;
  const long = !plan && (text.length > 110 || text.includes('\n'));
  const scope = plan || v === 'deny' || v === 'denyByClose' || v === 'unknown' ? null
    : v === 'toAuto' ? L.scope.toAuto(who) : v === 'always' ? (harness !== 'claude' ? L.scope.session(who) : EDITS.has(item.tool) ? L.scope.edits(who) : L.scope.project) : L.scope.once;
  const result = !plan && v !== 'deny' && v !== 'denyByClose';
  return (
    <li className="cw-decision dm-row">
      <div className="dm-card" data-tone={plan && item.decision === 'deny' ? 'bad' : plan ? 'ok' : tone(v)}>
        <div className="dm-head">
          <span className="dm-mark">{plan ? MODE_MARK.plan(14) : MARK[v]}</span>
          <b>{head}</b>
          {!plan && <span className="dm-what">· {what}</span>}
          {from && <span className="dm-from">· {from}</span>}
        </div>
        {plan ? <p className="dm-plan">« {text} »</p>
          : <div className="dm-textbox"><code className={`dm-text mono ${long && !open ? 'folded' : ''}`}>{text}</code></div>}
        {long && <button type="button" className="dm-link dm-more" onClick={() => setOpen(!open)}>{open ? L.fold : L.showAll}</button>}
        {note && <div className="dm-note"><small>{L.note(who)}</small><p>{note}</p></div>}
        {(scope || result || plan) && (
          <div className="dm-foot">
            {scope && <span className="dm-scope">{v === 'toAuto' && <span className="dm-gauge">{MARK.toAuto}</span>}{scope}</span>}
            <span className="dm-sp" />
            {plan ? <button type="button" className="dm-link">{L.plan.read}</button> : result && <button type="button" className="dm-link">{L.result} →</button>}
          </div>
        )}
      </div>
      <span className="cw-time mono">{at}</span>
    </li>
  );
}

/** The mockup's marker for a change of mode: `__mode:<mode>:<pc | terminal | device name>`. */
export const isModeLine = (it: Notice): boolean => it.text.startsWith('__mode:');

/** A change of mode: a dated line across the thread, as « Rattacher à Ledge » leaves one. */
export function ModeLine({ item, at }: { item: Notice; at: string }): JSX.Element {
  const L = W[lang()];
  const [, mode, by] = item.text.split(':') as [string, Mode, string];
  const from = by === 'pc' ? L.fromPc : by === 'terminal' ? L.inTerminal : L.fromDevice(by);
  return (
    <li className="r adopt-mark dm-mode-line" role="note">
      <span><span className="dm-mode-mark">{MODE_MARK[mode](13)}</span><b>{L.mode.changed(L.mode.name[mode])}</b> · {from} · {at}</span>
    </li>
  );
}
