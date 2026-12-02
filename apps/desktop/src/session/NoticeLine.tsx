import type { JSX, ReactNode } from 'react';
import type { NoticeItem, Session } from '@ledge/protocol';
import { Icon, ICONS } from '@ledge/ui/ui/icons';
import { useI18n } from '../i18n/lang';
import { cls } from '../shell/cls';
import { SHELL_ICONS } from '../shell/icons';
import { sayWho, whoText } from './remote';

/** The notices that tell of something gone wrong: said in a warning tone. */
const WARN = new Set(['held', 'denied', 'expired', 'refused', 'dropped']);

export interface NoticeLineProps {
  item: NoticeItem;
  /** The session the notice is about, when Ledge knows it; null: its quoted name only. */
  peer: Session | null;
  /** « Ouvrir Nova »: that session's page. */
  onOpenPeer(): void;
  /** « Voir la tâche »: the task, in Ledge's « Tâches » tab. */
  onOpenTask?(id: string): void;
}

/** A notice of the agent's harness about messages between sessions (Claude Code's `[Cross-session idle notice]`,
 *  `[Cross-session delivery notice]`): a quiet system line — who finished and when, with what its harness reported, or
 *  what became of a message — never a prompt nor a message. Its original text is the line's tooltip. */
export function NoticeLine({ item, peer, onOpenPeer, onOpenTask }: NoticeLineProps): JSX.Element {
  const { t } = useI18n();
  const tn = t.session.notice;
  const name = peer?.name ?? item.name ?? tn.anotherSession;
  // A message given up before it reached another machine, or a task whose result expired there (#81). A task given up for
  // another cause is not drawn by the mockup: today's task notice. Nor is an expired send whose wait an older daemon did not
  // say: today's notice keeps its reason, which does, rather than a number made up here.
  const dropped = item.notice === 'other' && item.dropped && (item.task ? item.dropped.code === 'task_expired' : item.dropped.code !== 'task_expired')
    && (item.dropped.code !== 'expired' || item.dropped.days !== undefined) ? item.dropped : undefined;
  let title: ReactNode;
  switch (item.notice) {
    case 'idle': title = sayWho(n => tn.idle(n, item.time), name); break;
    case 'exited': title = sayWho(n => tn.exited(n, item.time), name); break;
    case 'unavailable': title = sayWho(tn.unavailable, name); break;
    case 'expired': title = sayWho(tn.expired, name); break;
    case 'delivery': {
      const count = item.count ?? 1;
      const to = item.recipients?.length ? item.recipients.join(', ') : tn.anotherSession;
      title = `${tn.messages(count, to)} ${tn.status[item.status ?? 'unknown'](count > 1)}`;
      break;
    }
    // A send to another machine given up before it arrived (#81), said by why; a task whose result expired there.
    default: title = dropped ? (dropped.code === 'task_expired' ? tn.taskExpired(item.task ?? '', dropped.machine) : tn.dropped[dropped.code](whoText(dropped.address), dropped.machine, dropped.days ?? 0))
      // A task: given to this session, or (issue #92) one it handed over, said by what it did.
      : item.task ? sayWho(item.outgoing && item.taskOp ? tn.taskOut[item.taskOp] : tn.taskFrom, name) : tn.other;
  }
  // A task Ledge or another session gave (roles spec §3.5): « TÂCHE » instead of « Avis automatique ».
  const kicker = item.task ? tn.task : tn.kicker;
  const warn = item.notice === 'unavailable' || item.notice === 'expired' || (item.notice === 'delivery' && WARN.has(item.status ?? '')) || dropped !== undefined;
  return (
    <div className={cls('notice-line', warn && 'warn', item.task && 'notice-task')} data-notice={item.id} role="note" title={item.text}>
      <div className="notice-head">
        <span className="notice-kicker"><Icon d={SHELL_ICONS.mail} size={12} />{kicker}</span>
        <span className="notice-title">{title}</span>
        {((peer && item.notice !== 'delivery') || (item.task && onOpenTask)) && <span className="spacer" />}
        {item.task && onOpenTask && <button type="button" className="message-link" onClick={() => onOpenTask(item.task!)}>{tn.seeTask}<Icon d={ICONS.chevronRight.d} size={12} /></button>}
        {peer && item.notice !== 'delivery' && <button type="button" className="message-link" onClick={onOpenPeer}>{tn.open(peer.name)}<Icon d={ICONS.chevronRight.d} size={12} /></button>}
      </div>
      {/* A drop the mockup's line cannot say exactly (an older daemon's, with no wait told) quotes the daemon's own reason. */}
      {(item.summary ?? (item.dropped && !dropped ? item.reason : undefined)) && !dropped && <blockquote className="notice-summary">{item.summary ?? item.reason}</blockquote>}
    </div>
  );
}
