import { useState, type JSX } from 'react';
import type { BoardCard } from '@ledge/protocol';
import { useI18n } from '../../../apps/desktop/src/i18n/lang';
import { useAge } from '../../../apps/desktop/src/ide/openrig/missions/Card';
import { seatName } from '../../../apps/desktop/src/ide/openrig/missions/model';
import { WORDS } from './words';

/** One refusal of Claude Code's auto mode, as Ledge already receives it (PermissionDenied: the tool, what it would have done, why). */
export interface Refusal { tool: string; text: string; reason?: string; at: string }
/**
 * What the daemon would add to a card whose seat stopped on a refusal: the last refusal, the earlier ones of the same turn, whether
 * Ledge knows the seat's session on this machine, and whether the card shows it (`onCard: false`: the seat also asked the person
 * something, and its ask leads the card). The proposed wire shape is in the sheet; here it is a table beside the fake daemon.
 */
export interface Denied extends Refusal { earlier: Refusal[]; session: boolean; onCard?: boolean }

const table = (): Record<string, Denied> => (window as unknown as { __mockDenied?: Record<string, Denied> }).__mockDenied ?? {};
/** The refusal the card shows, if any. */
export const deniedOnCard = (id: string): Denied | undefined => { const d = table()[id]; return d && d.onCard !== false ? d : undefined; };
/** The refusal the drawer shows, if any (also when the seat's own ask leads the card). */
export const deniedOf = (id: string): Denied | undefined => table()[id];

const useWords = () => { const { lang } = useI18n(); return WORDS[lang === 'en' ? 'en' : 'fr']; };

/** The small mark beside « Autorisation »: this one was raised by Ledge from a refusal, not asked by the seat. */
export function DeniedMark(): JSX.Element {
  const w = useWords();
  return <span className="dn-mark" title={w.markTitle}><span aria-hidden="true">⊘</span>{w.mark}</span>;
}

/** The card's lines: the refused action on one line, cut at its end (the whole of it on hover and in the drawer), then the reason. */
export function DeniedWaits({ d }: { d: Denied }): JSX.Element {
  const w = useWords();
  return (
    <>
      <span className="kc-w dn-cmd" title={`${d.tool} · ${d.text}`}><span className="dn-tool">{d.tool}</span><code>{d.text}</code></span>
      {d.reason && <span className="dn-why">{w.reason(d.reason)}</span>}
    </>
  );
}

function RefusalLine({ r, last }: { r: Refusal; last: boolean }): JSX.Element {
  const w = useWords(), age = useAge();
  return (
    <div className={`dn-ref${last ? ' last' : ''}`}>
      <div className="dn-ref-h">
        <span className="dn-icon" aria-hidden="true">⊘</span>
        <b>{w.refused}</b><span className="dn-tool">{r.tool}</span>
        <time dateTime={r.at}>{age(r.at)}</time>
      </div>
      <pre className="dn-code">{r.text}</pre>
      {r.reason && <p className="dn-reason">{w.reason(r.reason)}</p>}
    </div>
  );
}

/** The drawer's block: the refusal in full, that the seat asked nothing, the earlier refusals folded, and the way to the seat. */
export function DeniedBlock({ card }: { card: BoardCard }): JSX.Element | null {
  const w = useWords();
  const { t } = useI18n();
  const [more, setMore] = useState(false);
  const [said, setSaid] = useState(false);
  const d = deniedOf(card.id);
  if (!d) return null;
  const who = card.holder ? seatName(card.holder.seat) : '';
  return (
    <div className="dn-block">
      <RefusalLine r={d} last />
      {d.earlier.length > 0 && (
        <>
          <button type="button" className="dn-more" aria-expanded={more} onClick={() => setMore(x => !x)}>{more ? w.less : w.more(d.earlier.length)}</button>
          {more && <div className="dn-earlier">{d.earlier.map((r, i) => <RefusalLine key={i} r={r} last={false} />)}</div>}
        </>
      )}
      {d.onCard !== false && <p className="dn-note">{w.noAsk(who)}</p>}
      <div className="orb-gesture dn-go">
        <button type="button" className="p" disabled={!d.session} onClick={() => setSaid(true)}>{w.open(who)}</button>
        <p>{d.session ? w.openNote : w.noSession(who, t.ide.openrigPage.missions.modes.say_now)}</p>
        {said && <p className="dn-mock" role="status">{w.mockOpen}</p>}
      </div>
    </div>
  );
}
