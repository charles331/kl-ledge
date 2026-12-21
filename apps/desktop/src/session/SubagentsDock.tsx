import { memo, useEffect, useMemo, useRef, useState, type JSX } from 'react';
import type { Helper, HelperItem, Session, ThreadItem, ToolItem } from '@ledge/protocol';
import { elapsedMs, liveTool, target } from '@ledge/ui/thread/tools';
import { helperThread } from '@ledge/ui/thread/turns';
import { Icon, ICONS } from '@ledge/ui/ui/icons';
import { useI18n } from '../i18n/lang';
import { cls } from '../shell/cls';
import { SHELL_ICONS } from '../shell/icons';
import { Spin } from './ActionGroup';
import { fmtDur, verbOf } from './exchanges';

export interface SubagentsDockProps {
  session: Session;
  items: readonly ThreadItem[] | undefined;
  /** Active subagents (liveHelpers(session)), non-empty when rendered (D2). */
  helpers: readonly Helper[];
  /** True when a PendingCard sits above the composer: detaches and auto-folds to one line (D5). */
  hasPending: boolean;
  /** True when the tray cannot dock directly onto the composer (PendingCard, OMP queue, offline, read-only). */
  detached: boolean;
  /** Subagent currently open in the side pane, highlighted in the list (D6). */
  activeHelperId: string | null;
  /** Click on a row: opens (or toggles) the subagent's thread in the side pane (D6). */
  onOpenHelper(id: string): void;
  /** Clock for live elapsed durations (ticks every second while a subagent works). */
  now: number;
  offline: boolean;
}

/** Priority order (D3): approval/question first, then error, then working/starting; ties keep launch order. */
function urgency(state: Helper['state']): number {
  if (state === 'waiting_permission') return 0;
  if (state === 'waiting_input') return 1;
  if (state === 'error') return 2;
  return 3;
}

/**
 * The active subagents tray docked above the reply field (docs/mockups/ledge-subagents-dock.html, Variant A):
 * active-only (D2), urgent-first with a 4-row cap and internal scroll (D3), auto-folded to one line while a
 * PendingCard waits (D5), and still shown when the parent session is idle with background subagents (#1, D7).
 */
export const SubagentsDock = memo(function SubagentsDock({
  session, items, helpers, hasPending, detached, activeHelperId, onOpenHelper, now, offline
}: SubagentsDockProps): JSX.Element | null {
  const { t, lang } = useI18n();
  const th = t.session.thread;
  const td = t.session.subagentsDock;

  const [folded, setFolded] = useState(hasPending);
  const prevPending = useRef(hasPending);
  const openBeforePending = useRef(!hasPending);

  // D5: auto-fold to one line when a PendingCard arrives, and restore when it closes if it was open before.
  useEffect(() => {
    if (hasPending && !prevPending.current) {
      openBeforePending.current = !folded;
      setFolded(true);
    } else if (!hasPending && prevPending.current && openBeforePending.current) {
      setFolded(false);
    }
    prevPending.current = hasPending;
  }, [hasPending, folded]);

  const sorted = useMemo(
    () => [...helpers].sort((a, b) => urgency(a.state) - urgency(b.state)),
    [helpers]
  );

  // Index launch rows by helper id to compute each subagent's elapsed run duration.
  const launchedAt = useMemo(() => {
    const map = new Map<string, number>();
    if (!items) return map;
    for (const item of items) {
      if (item.kind === 'helper') map.set((item as HelperItem).id, Date.parse(item.at));
    }
    return map;
  }, [items]);

  if (sorted.length === 0) return null;

  const urgentCount = sorted.filter(h => h.state === 'waiting_permission' || h.state === 'waiting_input').length;
  const workingCount = sorted.length - urgentCount;
  // D7 (#1): parent is idle while its subagents keep running in the background.
  const background = !hasPending && session.state === 'idle';

  return (
    <div className={cls('sa-dock', folded && 'folded', detached && 'detached')} role="region" aria-label={td.label}>
      <button type="button" className="sa-head" aria-expanded={!folded} onClick={() => setFolded(f => !f)}>
        <span className="sa-ico" aria-hidden="true"><Icon d={SHELL_ICONS.subagents} size={14} /></span>
        <strong>{td.title}</strong>
        <span className="sa-summary">
          {urgentCount > 0 && <span className="sa-pill urgent">{td.waiting(urgentCount)}</span>}
          {workingCount > 0 && <span className="sa-pill working">{td.working(workingCount)}</span>}
          {background && <span className="sa-pill bg">{t.side.background}</span>}
          {folded && <span className="sa-folded-names">· {sorted.map(h => h.kind).join(', ')}</span>}
        </span>
        <span className="sa-chev" aria-hidden="true"><Icon d={SHELL_ICONS.chevronDown} size={13} /></span>
      </button>
      {!folded && (
        <ul className="sa-list">
          {sorted.map(h => {
            const own = items ? helperThread([...items], h.id).items.filter((i): i is ToolItem => i.kind === 'tool') : [];
            const doing = offline ? undefined : liveTool(own);
            const start = launchedAt.get(h.id);
            const ms = start !== undefined && !Number.isNaN(start)
              ? Math.max(0, now - start)
              : doing ? elapsedMs(doing, now) : null;
            const urgent = h.state === 'waiting_permission' || h.state === 'waiting_input';
            const pendingHere = session.pending?.helperId === h.id ? session.pending : undefined;
            const pendingDetail = pendingHere?.tool || (doing ? (target(doing) || doing.tool) : undefined);
            return (
              <li key={h.id}>
                <button
                  type="button"
                  className={cls('sa-row', urgent && 'is-urgent', activeHelperId === h.id && 'is-active')}
                  data-dock-helper={h.id}
                  aria-label={th.openThread(h.kind)}
                  aria-current={activeHelperId === h.id ? 'true' : undefined}
                  title={h.task || h.kind}
                  onClick={() => onOpenHelper(h.id)}
                >
                  <span className="sa-row-mark" aria-hidden="true">
                    {h.state === 'waiting_permission' ? <span className="sa-dot approval" />
                      : h.state === 'waiting_input' ? <span className="sa-dot question" />
                      : h.state === 'error' ? <span className="sa-dot error">✕</span>
                      : <Spin live={!offline} />}
                  </span>
                  <span className="sa-row-name">{h.kind}</span>
                  <span className="sa-row-act">
                    {h.state === 'waiting_permission' ? (
                      <>{td.waitsApproval}{pendingDetail && <> · <code className="mono">{pendingDetail}</code></>}</>
                    ) : h.state === 'waiting_input' ? (
                      td.waitsQuestion
                    ) : doing ? (
                      <><span className="sa-verb">{th.verbs[verbOf(doing)]}</span> <code className="mono">{target(doing) || doing.tool}</code></>
                    ) : h.task ? (
                      <span>{h.task}</span>
                    ) : (
                      <span className="sa-verb">{th.thinks(h.kind)}</span>
                    )}
                  </span>
                  {ms !== null && <span className="sa-row-time mono">{fmtDur(ms, lang)}</span>}
                  <span className="sa-row-go" aria-hidden="true"><Icon d={ICONS.chevronRight.d} size={13} /></span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
});
