import { useState, type JSX } from 'react';
import type { BoardCard, BoardDenied, BoardDeniedAction } from '@ledge/protocol';
import { useI18n } from '../../../i18n/lang';
import { useAge } from './Card';
import { seatName } from './model';

/**
 * The auto-mode refusal a card shows itself (#196, docs/mockups/ledge-openrig-auto-denied.md): the one Ledge raised alone. When the seat
 * also asked the person something, its ask leads the card, which looks like any seat-raised « Autorisation », and the refusal is the
 * panel's only. A question of another task of the mission, behind it, changes nothing.
 */
export const deniedOnCard = (card: BoardCard): BoardDenied | undefined => (card.denied && !card.asks.includes(card.waitsOn?.qitemId ?? '') ? card.denied : undefined);

/** The small mark beside « Autorisation »: this one was raised by Ledge from a refusal, not asked by the seat. */
export function DeniedMark(): JSX.Element {
  const { t } = useI18n();
  const w = t.ide.openrigPage.missions.denied;
  return <span className="dn-mark" title={w.markTitle}><span aria-hidden="true">⊘</span>{w.mark}</span>;
}

/** The card's lines: the refused action on one line, cut at its end (the whole of it on hover and in the drawer), then the reason. */
export function DeniedWaits({ d }: { d: BoardDenied }): JSX.Element {
  const { t } = useI18n();
  const w = t.ide.openrigPage.missions.denied;
  return (
    <>
      <span className="kc-w dn-cmd" title={`${d.tool} · ${d.text}`}><span className="dn-tool">{d.tool}</span><code>{d.text}</code></span>
      {d.reason && <span className="dn-why">{w.reason(d.reason)}</span>}
    </>
  );
}

function RefusalLine({ r }: { r: BoardDeniedAction }): JSX.Element {
  const { t } = useI18n();
  const w = t.ide.openrigPage.missions.denied;
  const age = useAge();
  return (
    <div className="dn-ref">
      <div className="dn-ref-h">
        <span className="dn-icon" aria-hidden="true">⊘</span>
        <b>{w.refused}</b><span className="dn-tool">{r.tool}</span>
        <time dateTime={r.at}>{age(r.at)}</time>
      </div>
      <pre className="dn-code" tabIndex={0}>{r.text}</pre>
      {r.reason && <p className="dn-reason">{w.reason(r.reason)}</p>}
    </div>
  );
}

/**
 * What the panel's block says of the refusal (`Need`): the action in full, the earlier ones of the same turn folded, that the seat asked
 * nothing (when it didn't), and the way to the seat: its session on this machine, or why there is none (then the write bar types into its
 * terminal). Nothing here gives an agreement (the owner's decision): it is given in the session.
 */
export function DeniedNeed({ d, seat, asked, open }: { d: BoardDenied; seat: string; /** The seat also asked the person something. */ asked: boolean; open: (() => void) | undefined }): JSX.Element {
  const { t } = useI18n();
  const m = t.ide.openrigPage.missions;
  const w = m.denied;
  const [more, setMore] = useState(false);
  const who = seatName(seat), earlier = d.earlier ?? [];
  return (
    <>
      <RefusalLine r={d} />
      {earlier.length > 0 && (
        <>
          <button type="button" className="dn-more" aria-expanded={more} onClick={() => setMore(x => !x)}>{more ? w.less : w.more(earlier.length)}</button>
          {more && <div className="dn-earlier">{earlier.map((r, i) => <RefusalLine key={`${r.at}-${i}`} r={r} />)}</div>}
        </>
      )}
      {!asked && <p className="dn-note">{w.noAsk(who)}</p>}
      <div className="orb-do"><button type="button" className="p" disabled={!open} onClick={open}>{w.open(who)}</button></div>
      <span className="orb-note">{open ? w.openNote : w.noSession(who, m.send)}</span>
    </>
  );
}
