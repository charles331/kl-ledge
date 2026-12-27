import type { ReactNode } from 'react';
import { copy } from '../copy';
import { headline, type InboxItem } from '../model/requests';
import { href } from '../router';
import { useMobile, type MobileStore } from '../state/store';
import { BackHeader, linkView } from '../ui/Header';
import { MobileBot } from '../ui/MobileBot';
import { Notice } from '../ui/Notice';
import { buttonClass } from '../ui/Button';
import { Icon } from '../ui/icons';

/**
 * The closing screen of a request (board « Demande traitée »): what the phone can honestly say, with the request it
 * concerns. `final` says a decision sent from here cannot be taken back; a request handled elsewhere has none.
 */
export function Result({ store, title, body, item, final = false, handled = true, after, children }: {
  store: MobileStore; title: string; body: string; item?: InboxItem | undefined; final?: boolean;
  /** False: nothing says the request was handled, so neither the head nor a check mark does. */
  handled?: boolean;
  /** A line under the body: what the decision changed beyond the request (auto mode). */
  after?: ReactNode; children?: ReactNode;
}) {
  const link = linkView(useMobile(store));
  const back = href({ name: 'sessions' });
  const backRoute = { name: 'sessions' } as const;
  return (
    <>
      <BackHeader title={handled ? copy.result.header : copy.gone.header} fallback={backRoute} label={copy.detail.back} link={link} />
      <main className="min-h-0 flex-1 overflow-y-auto pb-[22px]">
        <div className="flex flex-col items-start gap-4 pt-7">
          {handled && <div className="grid size-14 place-items-center rounded-full border border-ok/20 bg-ok/10 text-ok">
            <Icon name="check" className="size-[26px]" />
          </div>}
          {item && (
            <span className="flex items-center gap-2 text-meta font-medium tracking-[0.4px] text-muted">
              <MobileBot tool={item.tool} seed={item.sessionId} state="idle" />
              <span className="[overflow-wrap:anywhere]">{item.botName} · {item.task}</span>
            </span>
          )}
          <h1 className="text-display leading-[1.25] font-semibold tracking-[-1px] [overflow-wrap:anywhere]">{title}</h1>
          <p className="text-body text-muted">{body}</p>
          {after}
          {item && (
            <div className="w-full">
              <Notice title={item.terminal && !item.text.trim() ? undefined : headline(item)}>
                <p className="text-muted [overflow-wrap:anywhere]">{item.repo}{item.branch && <> · <code className="font-mono text-[.9em]">{item.branch}</code></>}</p>
              </Notice>
            </div>
          )}
          {final && <p className="text-body text-muted">{copy.result.final}</p>}
          {children}
          <a href={back} className={buttonClass({ variant: 'primary', block: true })}>{copy.result.back}</a>
          {item && <a href={href({ name: 'thread', sessionId: item.sessionId })} className={buttonClass({ block: true })}>{copy.result.thread(item.botName)}</a>}
        </div>
      </main>
    </>
  );
}
