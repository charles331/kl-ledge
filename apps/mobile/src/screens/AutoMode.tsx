import { useEffect, useRef, useState } from 'react';
import { copy } from '../copy';
import { getAssertion } from '../link/webauthn';
import type { InboxItem } from '../model/requests';
import type { ConfirmChallenge, ConfirmedExpect, MobileStore } from '../state/store';
import { Notice } from '../ui/Notice';
import { Icon } from '../ui/icons';

/** Why the last tap sent nothing: the words are the device check's own (copy.confirm). */
export type AutoProblem = 'cancelled' | 'expired' | 'failed';

export interface AutoMode {
  /** The challenge is ready and nothing is under way: a tap opens the device's prompt at once. */
  ready: boolean;
  problem: AutoProblem | null;
  go(): void;
}

/**
 * « Autoriser et passer en mode auto » on the phone (docs/mockups/ledge-claude-auto-mode.md §2.3, design-ux e65743a3): the PC
 * wants the device's check for it whatever the request's risk, so the tap opens the device's prompt directly, with a challenge
 * prepared as soon as the choice is offered (a prompt opened after a round trip would lose the tap). `store` is undefined where
 * the choice is not offered; nothing is asked of the PC then.
 */
export function useAutoMode(store: MobileStore | undefined, item: InboxItem, enabled: boolean): AutoMode {
  const [challenge, setChallenge] = useState<ConfirmChallenge | null>(null);
  const [problem, setProblem] = useState<AutoProblem | null>(null);
  const [asking, setAsking] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // The request the live challenge was prepared for.
  const prepared = useRef<ConfirmedExpect | null>(null);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  useEffect(() => {
    setChallenge(null);
    if (!store || !enabled) return;
    const pending = store.getState().sessions.get(item.sessionId)?.pending;
    if (!pending?.key) return;
    let on = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expect: ConfirmedExpect = { key: pending.key, kind: pending.kind, text: pending.text };
    store.prepareConfirm({ purpose: 'decide', id: item.sessionId, expect }).then(
      c => {
        if (!on) return;
        prepared.current = expect;
        setChallenge(c);
        // A challenge is good for a minute: then it is said, and the next tap gets a new one.
        timer = setTimeout(() => { if (on) { setProblem('expired'); setAttempt(a => a + 1); } }, c.expiresInMs);
      },
      () => { if (on) setProblem('failed'); }
    );
    return () => { on = false; clearTimeout(timer); };
  }, [store, item.sessionId, item.key, enabled, attempt]);

  const go = () => {
    if (!store || !enabled || asking || !challenge) return;
    const asked = prepared.current;
    if (!challenge.credentialId || !asked) { setProblem('failed'); setAttempt(a => a + 1); return; }
    setAsking(true);
    setProblem(null);
    void getAssertion({ challenge: challenge.challenge, rpId: challenge.rpId, credentialId: challenge.credentialId }).catch(() => 'failed' as const).then(signed => {
      if (!mounted.current) return;
      setAsking(false);
      if (signed === 'cancelled') { setProblem('cancelled'); return; }
      // The challenge is spent by this attempt, whatever comes of it.
      setAttempt(a => a + 1);
      // The request changed during the gesture: the footer says so, and nothing goes.
      if (signed === 'failed' || store.getState().sessions.get(item.sessionId)?.pending?.key !== asked.key) { if (signed === 'failed') setProblem('failed'); return; }
      if (store.decide(item.sessionId, 'accept', { assertion: signed, expect: asked, toAuto: true }) === null) setProblem('failed');
    });
  };
  return { ready: enabled && challenge !== null && !asking, problem, go };
}

/** The gauge the choice and its lines carry, in the approval's colour. */
const Gauge = ({ className }: { className: string }) => <Icon name="gauge" className={`${className} text-danger-fg`} stroke={1.8} />;

export function AutoButton({ auto, className }: { auto: AutoMode; className: string }) {
  return <button type="button" disabled={!auto.ready} onClick={auto.go} className={className}><Gauge className="size-[15px]" />{copy.autoMode.button}</button>;
}

/** What the choice does to the whole session, always under the buttons (a phone has no hover). */
export const AutoLine = ({ bot }: { bot: string }) => (
  <p className="flex items-start gap-1.5 text-small text-muted phone-side:text-[12px] phone-side:leading-4"><Gauge className="mt-0.5 size-[13px]" />{copy.autoMode.line(bot)}</p>
);

export const AutoNotice = ({ problem }: { problem: AutoProblem | null }) => (problem ? <Notice title={copy.confirm[problem]} tone="warning" role="alert" /> : null);

/** The result screen's line once the session went to auto mode. */
export const AutoResult = ({ bot }: { bot: string }) => (
  <p className="flex items-start gap-1.5 text-body"><Gauge className="mt-1 size-[15px]" />{copy.autoMode.result(bot)}</p>
);
