import { useLayoutEffect, useMemo, useRef, type JSX, type ReactNode } from 'react';
import type { DaemonClient } from '@ledge/fleet';
import type { Session, ThreadItem } from '@ledge/protocol';
import { Icon } from '@ledge/ui/ui/icons';
import { useI18n } from '../i18n/lang';
import { helperState } from '../atelier/layout';
import type { NavAction } from '../nav/state';
import { SHELL_ICONS } from '../shell/icons';
import { StateBadge } from '../shell/SessionBot';
import { atEnd, exchanges, subagentOf } from './exchanges';
import { Thread, type Waiting } from './Thread';

export interface HelperPaneProps {
  client: DaemonClient;
  session: Session;
  helperId: string;
  items: readonly ThreadItem[] | undefined;
  now: number;
  since: string;
  dispatch(a: NavAction): void;
  /** The pane's « Agrandir » / « Fermer » buttons. */
  buttons: ReactNode;
  onChange(path: string): void;
  onCapture?(toolId: string, index: number): void;
  onDocument(path: string): void;
  planOpen: string | null;
  onPlan(key: string): void;
}

/**
 * A subagent's thread shown beside its parent in the side pane (docs/mockups/ledge-subagents-dock.html, D6).
 * Follows the end while the reader stays at the bottom, and remains readable after the subagent finishes.
 */
export function HelperPane({
  client, session, helperId, items, now, since, dispatch, buttons, onChange, onCapture, onDocument, planOpen, onPlan
}: HelperPaneProps): JSX.Element {
  const { t } = useI18n();
  const offline = session.offline === true;
  const helper = useMemo(() => subagentOf(session, items, helperId, t.session.subagent), [session, items, helperId, t.session.subagent]);
  const xs = useMemo(() => (items ? exchanges(items, helper.id) : []), [items, helper.id]);
  const waiting: Waiting | null = useMemo(() => {
    if (offline || session.pending?.helperId !== helper.id) return null;
    return { kind: session.pending.kind, asker: helper.kind };
  }, [offline, session.pending, helper.id, helper.kind]);

  const scroller = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && follow.current) el.scrollTop = el.scrollHeight;
  }, [items, helperId]);

  const onScroll = () => {
    const el = scroller.current;
    if (el) follow.current = atEnd(el);
  };

  return (
    <>
      <div className="side-head helper-pane-head">
        <span className="side-title helper-pane-title">
          <span className="helper-pane-ico" aria-hidden="true"><Icon d={SHELL_ICONS.subagents} size={14} /></span>
          <strong>{helper.kind}</strong>
          <StateBadge state={helperState(helper)} offline={offline} />
        </span>
        <button
          type="button"
          className="lnk message-link helper-pane-full"
          onClick={() => dispatch({ type: 'open', id: session.id, helper: helper.id })}
        >
          {t.session.subagentsDock.openPage}
        </button>
        {buttons}
      </div>
      <div className="side-body helper-pane-body" ref={scroller} onScroll={onScroll}>
        {items === undefined ? (
          <p className="thread-note muted">{offline ? t.session.thread.notLoaded : t.session.thread.loading}</p>
        ) : xs.length === 0 ? (
          <p className="thread-note muted">{t.session.thread.empty}</p>
        ) : (
          <Thread
            client={client}
            session={session}
            helper={helper}
            items={items}
            xs={xs}
            now={now}
            unread={null}
            since={since}
            dispatch={dispatch}
            flash={null}
            onChange={onChange}
            onCapture={onCapture}
            onDocument={onDocument}
            planOpen={planOpen}
            onPlan={onPlan}
            convOpen={null}
            waiting={waiting}
          />
        )}
      </div>
      <div className="helper-pane-foot">
        <span>{t.session.reply.viaParent(helper.kind, session.name)}</span>
      </div>
    </>
  );
}
