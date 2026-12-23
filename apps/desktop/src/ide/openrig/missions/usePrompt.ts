import { useEffect, useRef, useState } from 'react';
import type { DaemonClient, DaemonError } from '@ledge/fleet';
import { useDecisions as useSharedDecisions } from '@ledge/fleet/decisions';
import type { BoardCard, Session } from '@ledge/protocol';
import { useI18n } from '../../../i18n/lang';
import { decidable } from './model';

export interface Prompt {
  /** The decision is on its way: nothing more can be pressed. */ busy: boolean;
  /** It went, and its session asks nothing more: the board has not said so yet. */ sent: boolean;
  failed: string | null;
  decide(decision: 'accept' | 'deny'): void;
}

/** Answers what the session of a card's seat asks on its screen, as the thread's decision card does (`useDecisions`: once, with what was
 *  seen, so the daemon refuses another request). A refusal is heard even after the request changed under the decision. */
export function usePrompt(client: DaemonClient, session: Session | undefined, card: BoardCard): Prompt {
  const { t } = useI18n();
  const [errors, setErrors] = useState<readonly DaemonError[]>([]);
  const [failed, setFailed] = useState<string | null>(null);
  /** The session a decision went to, while nothing said that it failed. */
  const [done, setDone] = useState<string | null>(null);
  /** The session a decision was sent to from here: a refusal for another one is not this panel's. */
  const asked = useRef<string | null>(null);
  const words = useRef(t.ide.openrigPage.missions);
  words.current = t.ide.openrigPage.missions;
  useEffect(() => client.onMessage(x => {
    if (x.type !== 'error' || x.request !== 'session.decide' || x.id === undefined || x.id !== asked.current) return;
    const { id, message, request, code } = x;
    setErrors(was => [...was, { id, message, request, ...(code ? { code } : {}), seq: (was.at(-1)?.seq ?? 0) + 1 }].slice(-5));
    setDone(null);
    setFailed(code === 'stale' ? words.current.promptChanged : words.current.failed(message));
  }), [client]);
  const decisions = useSharedDecisions({
    client, sessions: session ? [session] : [], errors,
    // A refusal is said above, with its code; only « not seen landing » comes from here.
    notify: text => { if (text) { setDone(null); setFailed(text); } }, copy: { ...t.decisions, failed: () => '' }
  });
  // Another wait of the card is another matter.
  useEffect(() => { setDone(null); setFailed(null); }, [card.kind, card.since, card.sent?.at]);
  return {
    busy: !!session && decisions.busy(session.id),
    sent: done !== null && (!session?.pending || session.id !== done),
    failed,
    decide(decision) {
      if (!session || !decidable(session) || !decisions.decide(session, decision)) return;
      asked.current = session.id;
      setFailed(null);
      setDone(session.id);
    }
  };
}
