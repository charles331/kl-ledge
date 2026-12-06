import type { JSX, ReactNode } from 'react';
import type { DaemonClient } from '@ledge/fleet';
import type { Session } from '@ledge/protocol';
import { Button } from '@ledge/ui/ui/Button';
import { Icon, ICONS } from '@ledge/ui/ui/icons';
import { useI18n } from '../i18n/lang';
import { cls } from '../shell/cls';
import { SHELL_ICONS } from '../shell/icons';
import { cancelAdopt, dropAdoptFailure, offersAdopt, requestAdopt, resumeCommand, useAdoptLocal, useAdoptPlan } from './adopt';

/** Whether the reply area shows the adoption's note rather than its field: a read-only session, or one whose adoption failed here. */
export function useAdoptNoteShown(session: Session): boolean {
  const { failure } = useAdoptLocal(session);
  return session.source === 'hook_only' || failure !== null;
}

/**
 * The reply area's note on a session started outside Ledge (docs/mockups/ledge-rattacher.html, s1, s4, s5, s7): what
 * « Rattacher à Ledge » would do and its button, then its steps, then a failure with what stays true and the one useful action.
 * Without the daemon's `adopt` (an older one), or for a tool it cannot take, the note is the read-only one it always was.
 */
export function AdoptNote({ client, session, notify }: { client: DaemonClient; session: Session; notify(text: string): void }): JSX.Element {
  const { t } = useI18n();
  const ta = t.session.adopt;
  const plan = useAdoptPlan(client, session);
  const { sending, failure } = useAdoptLocal(session);
  const n = session.name;
  const step = session.adopting?.step;
  const adopt = () => requestAdopt(client, session.id);

  if (step === 'attaching' || (sending && plan === 'pane' && !step)) {
    return <Note icon={<Icon d={SHELL_ICONS.lock} size={14} />} strong={ta.readOnly} body={ta.hintPane}
      acts={<Button variant="primary" size="sm" disabled><span className="adopt-spin" aria-hidden="true" />{ta.attaching}</Button>} />;
  }
  if (step === 'waiting' || step === 'stopping' || step === 'resuming') {
    const at = step === 'waiting' ? 0 : step === 'stopping' ? 1 : 2;
    const strong = step === 'waiting' ? ta.waiting(n) : step === 'stopping' ? ta.stopping(n) : ta.resuming(n);
    const body = step === 'waiting' ? ta.waitingBody : step === 'stopping' ? ta.stoppingBody : ta.resumingBody;
    return <Note tone="wait" icon={<span className="adopt-spin" aria-hidden="true" />} strong={strong} body={body} extra={<Steps at={at} labels={ta.steps} />}
      acts={step === 'waiting' ? <Button variant="outline" size="sm" onClick={() => cancelAdopt(client, session.id)}>{ta.cancel}</Button> : undefined} />;
  }
  if (failure) {
    const warn = <Icon d={ICONS.warning.d} size={14} />;
    const retry = <Button variant="outline" size="sm" onClick={adopt}>{ta.retry}</Button>;
    switch (failure.code) {
      case 'process_gone': return <Note tone="amber" icon={warn} strong={ta.gone(n)} body={ta.goneBody} />;
      case 'stop_failed': return <Note tone="amber" icon={warn} strong={ta.stopFailed(n)} body={ta.stopFailedBody} acts={retry} />;
      case 'pane_not_found': return <Note tone="amber" icon={warn} strong={ta.paneNotFound(n)} body={ta.paneNotFoundBody(n)} acts={retry} />;
      case 'not_located': return <Note icon={<Icon d={SHELL_ICONS.lock} size={14} />} strong={ta.notLocated(n)} body={ta.notLocatedBody} />;
      case 'no_conversation': return <Note icon={<Icon d={SHELL_ICONS.lock} size={14} />} strong={ta.noConversation(n)} body={ta.noConversationBody} />;
      case 'resume_failed': {
        const cmd = resumeCommand(session);
        const copy = () => { if (cmd) void navigator.clipboard?.writeText(cmd).then(() => notify(ta.copied), () => {}); };
        const resume = () => { dropAdoptFailure(session.id); client.send({ type: 'session.resume', id: session.id }); };
        return <Note tone="fail" icon={warn} strong={ta.resumeFailed(n, failure.message)} body={ta.resumeFailedBody} extra={cmd ? <pre>{cmd}</pre> : undefined}
          acts={<><Button variant="primary" size="sm" onClick={resume}>{ta.resumeHere}</Button>{cmd && <Button variant="outline" size="sm" onClick={copy}>{ta.copy}</Button>}</>} />;
      }
      default: return <Note icon={<Icon d={SHELL_ICONS.lock} size={14} />} strong={ta.readOnly} body={failure.message} />;
    }
  }
  if (plan === 'not_located') return <Note icon={<Icon d={SHELL_ICONS.lock} size={14} />} strong={ta.notLocated(n)} body={ta.notLocatedBody} />;
  if (!offersAdopt(plan)) return <div className="reply-note"><span>{t.session.reply.readOnly}</span></div>;
  const ended = session.state === 'exited';
  const dropped = plan === 'resume' && !ended && session.pending
    ? <span className="adopt-drop"><Icon d={ICONS.warning.d} size={14} /><span>{ta.pendingDropped(n)}</span></span> : undefined;
  return <Note icon={<Icon d={SHELL_ICONS.lock} size={14} />} strong={ta.readOnly} body={ended ? ta.hintEnded : plan === 'pane' ? ta.hintPane : ta.hintResume} extra={dropped}
    acts={<Button variant="primary" size="sm" disabled={sending} onClick={adopt}>{ta.action}</Button>} />;
}

/** The mockup's `.rn`: an icon, the bold line, the sentence, what follows it, and its buttons under the text. */
function Note({ tone, icon, strong, body, extra, acts }: { tone?: 'wait' | 'fail' | 'amber'; icon: ReactNode; strong: string; body?: string; extra?: ReactNode; acts?: ReactNode }): JSX.Element {
  return (
    <div className={cls('reply-note adopt-note', tone)} role="status">
      <span className="adopt-ic">{icon}</span>
      <div className="adopt-tx">
        <strong>{strong}</strong>
        {body && <span>{body}</span>}
        {extra}
        {acts && <div className="adopt-acts">{acts}</div>}
      </div>
    </div>
  );
}

/** The resume's three steps (Pause, Arrêt, Reprise dans Ledge): those done, the one under way, those to come. */
function Steps({ at, labels }: { at: number; labels: readonly string[] }): JSX.Element {
  return (
    <div className="adopt-steps">
      {labels.map((label, i) => (
        <span key={label} className="adopt-step-wrap">
          {i > 0 && <span className="adopt-sep" aria-hidden="true" />}
          <span className={cls('adopt-step', i < at && 'done', i === at && 'now')} {...(i === at ? { 'aria-current': 'step' as const } : {})}><span className="adopt-dot" aria-hidden="true" />{label}</span>
        </span>
      ))}
    </div>
  );
}
