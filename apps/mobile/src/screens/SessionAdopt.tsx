import { useEffect, useState, type ReactNode } from 'react';
import type { PhoneSession } from '@ledge/protocol';
import { copy } from '../copy';
import { currentFailure, type AdoptFailed } from '../model/adopt';
import type { MobileStore } from '../state/store';
import { useMobile } from '../state/store';
import { buttonClass } from '../ui/Button';

const A = copy.adopt;
const TOAST_MS = 4000;

/** Whether the thread's foot is the adoption's card rather than the composer or the ended card: a read-only session the PC can
 *  bring into Ledge (or one under way), or one whose adoption failed while it holds (complement §5). */
export function adoptShown(daemonAdopt: boolean, session: PhoneSession, failure: AdoptFailed | undefined): boolean {
  if (!daemonAdopt) return false;
  // A failed resume without the agent's exit code leaves the ended card, whose « Reprendre » does the same.
  const f = currentFailure(failure, session.state);
  if (f) return f.reason !== 'resume_failed' || f.exitCode !== undefined;
  return !!session.readOnly && (!!session.adopt || !!session.adopting);
}

/**
 * « Rattacher à Ledge » at the thread's foot (docs/mockups/ledge-rattacher.html s10, complement §1, §2, §8): what it would do and
 * its button where « Réponds dans le terminal » was, then its steps, then a failure with the one useful action. Started from
 * the phone, nothing opens on the PC.
 */
export function AdoptFoot({ store, session, onResume }: { store: MobileStore; session: PhoneSession; /** The ended card's « Reprendre » sheet. */ onResume(): void }) {
  const { adoptFailures, adoptLost } = useMobile(store);
  const lost = adoptLost[session.id];
  const [sending, setSending] = useState(false);
  const n = session.name;
  const step = session.adopting?.step;
  const failure = currentFailure(adoptFailures[session.id], session.state);
  const adopt = () => { setSending(true); void store.adopt(session.id).finally(() => setSending(false)); };
  const status = <p className="flex items-center gap-1.5 text-meta text-muted"><i className="inline-block size-1.5 flex-none rounded-full bg-current" />{copy.thread.composer.status.readOnly}</p>;

  let card: ReactNode;
  if (step === 'attaching' || (sending && session.adopt === 'pane' && !step)) {
    card = <Box title={A.action} body={A.bodyPane} action={<button type="button" disabled className={buttonClass({ variant: 'primary', block: true })}><Spin />{A.attaching}</button>} />;
  } else if (step === 'waiting' || step === 'stopping' || step === 'resuming') {
    const at = step === 'waiting' ? 0 : step === 'stopping' ? 1 : 2;
    card = <Box tone="wait" title={step === 'waiting' ? A.waiting(n) : step === 'stopping' ? A.stopping(n) : A.resuming(n)}
      body={step === 'waiting' ? A.waitingBody : step === 'stopping' ? A.stoppingBody : A.resumingBody}
      extra={<><Steps at={at} />{step === 'waiting' && lost?.cancel ? <LostLine kind={lost.kind} /> : null}</>}
      action={step === 'waiting' ? <button type="button" onClick={() => void store.adopt(session.id, true)} className={buttonClass({ variant: 'outline', block: true })}>{A.cancel}</button> : undefined} />;
  } else if (failure) {
    const retry = <button type="button" onClick={adopt} className={buttonClass({ variant: 'outline', block: true })}>{A.retry}</button>;
    switch (failure.reason) {
      case 'process_gone': card = <Box tone="amber" title={A.gone(n)} body={A.goneBody} />; break;
      case 'stop_failed': card = <Box tone="amber" title={A.stopFailed(n)} body={A.stopFailedBody} action={retry} />; break;
      case 'pane_not_found': card = <Box tone="amber" title={A.paneNotFound(n)} body={A.paneNotFoundBody(n)} action={retry} />; break;
      case 'no_conversation': card = <Box title={A.noConversation(n)} body={A.noConversationBody} />; break;
      case 'resume_failed':
        card = <Box tone="fail" title={A.resumeFailed(n, A.exitedOnStart(session.tool, failure.exitCode ?? 0))} body={A.resumeFailedBody}
          action={<button type="button" onClick={onResume} className={buttonClass({ variant: 'primary', block: true })}>{A.resumeHere}</button>} />;
        break;
      default: card = <Box title={A.notLocated(n)} body={A.notLocatedBody} />;
    }
  } else if (session.adopt === 'not_located') {
    card = <Box title={A.notLocated(n)} body={A.notLocatedBody} />;
  } else {
    const ended = session.state === 'exited';
    card = <Box title={A.action} body={ended ? A.bodyEnded : session.adopt === 'pane' ? A.bodyPane : A.body}
      extra={<>
        {!ended && session.adopt === 'resume' && session.pending ? <p className="text-attention">{A.pendingDropped(n)}</p> : null}
        {lost && !lost.cancel ? <LostLine kind={lost.kind} /> : null}
      </>}
      action={<button type="button" disabled={sending} onClick={adopt} className={buttonClass({ variant: 'primary', block: true })}>{A.action}</button>} />;
  }
  return (
    <footer role="status" className="flex flex-none flex-col gap-2 border-t border-line bg-bg pt-2.5 pb-3 [@media(max-height:650px)]:pb-2">
      {!(failure?.reason === 'resume_failed') && status}
      {card}
    </footer>
  );
}

/** The toast an adoption this phone asked for ends with, at the top of the thread (mockup s10 C), for `TOAST_MS`. */
export function AdoptToast({ store }: { store: MobileStore }) {
  const { adoptNotice, sessions } = useMobile(store);
  const [shown, setShown] = useState<number | null>(null);
  useEffect(() => {
    if (!adoptNotice) return;
    setShown(adoptNotice.seq);
    const t = setTimeout(() => setShown(null), TOAST_MS);
    return () => clearTimeout(t);
  }, [adoptNotice?.seq]);
  if (!adoptNotice || shown !== adoptNotice.seq) return null;
  const n = sessions.get(adoptNotice.id)?.name ?? adoptNotice.id;
  const text = adoptNotice.kind === 'done' ? A.done(n) : adoptNotice.kind === 'cancelled' ? A.cancelled(n) : adoptNotice.kind === 'busy' ? A.busy(n) : A.unsupported;
  return <span role="status" className="fixed inset-x-3.5 top-14 z-[7] rounded-[12px] border border-line bg-raised px-3 py-2 text-[12px] leading-[17px] text-fg shadow-[0_8px_24px_#0004]">{text}</span>;
}

/** A click the PC never answered (complément §11): an amber line under the sentence, the button still there. */
function LostLine({ kind }: { kind: 'failed' | 'uncertain' }) {
  return <p role="alert" className="text-attention">{kind === 'failed' ? A.notSent : A.uncertain}</p>;
}

function Box({ tone, title, body, extra, action }: { tone?: 'wait' | 'fail' | 'amber'; title: string; body: string; extra?: ReactNode; action?: ReactNode }) {
  const border = tone === 'wait' ? 'border-[color-mix(in_srgb,var(--primary)_45%,var(--border))]' : tone === 'fail' ? 'border-[color-mix(in_srgb,var(--destructive)_55%,var(--border))]'
    : tone === 'amber' ? 'border-[color-mix(in_srgb,var(--warning)_55%,var(--border))]' : 'border-line';
  return (
    <section className={`flex flex-col gap-1.5 rounded-card border ${border} bg-surface p-3 text-[12.5px] leading-[18px] text-muted`}>
      <strong className="text-body font-semibold text-fg">{title}</strong>
      <span>{body}</span>
      {extra}
      {action && <div className="mt-1">{action}</div>}
    </section>
  );
}

/** The resume's three steps: those done in green, the one under way, those to come. */
function Steps({ at }: { at: number }) {
  return (
    <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-muted">
      {A.steps.map((label, i) => (
        <span key={label} className="contents">
          {i > 0 && <span aria-hidden="true" className="h-px w-3.5 bg-line" />}
          <span className={`flex items-center gap-1 ${i === at ? 'text-fg' : ''}`} {...(i === at ? { 'aria-current': 'step' as const } : {})}>
            <span aria-hidden="true" className={`size-2 rounded-full border-[1.5px] ${i < at ? 'border-ok bg-ok' : i === at ? 'border-primary bg-[color-mix(in_srgb,var(--primary)_40%,transparent)]' : 'border-line'}`} />{label}
          </span>
        </span>
      ))}
    </div>
  );
}

function Spin() {
  return <span aria-hidden="true" className="inline-block size-3 animate-spin rounded-full border-2 border-current border-r-transparent motion-reduce:animate-none" />;
}
