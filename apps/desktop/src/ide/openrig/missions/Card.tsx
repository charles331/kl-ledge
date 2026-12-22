import type { JSX, ReactNode } from 'react';
import type { BoardCard } from '@ledge/protocol';
import { useI18n } from '../../../i18n/lang';
import { spanOf } from '../../../list/time';
import { DeniedMark, DeniedWaits, deniedOnCard } from './Denied';
import { seatName } from './model';

/** « 3 min », « 2 h », « à l'instant »: how long ago `iso` was. */
export function useAge(): (iso: string | undefined) => string {
  const { t } = useI18n();
  return iso => {
    const span = spanOf(Date.now() - (iso ? Date.parse(iso) || Date.now() : Date.now()));
    return span === 'now' ? t.list.when.now : `${span.n} ${t.list.when.units[span.unit]}`;
  };
}

/** The holder's live dot (mockup .act-*): it waits on the person, it works (pulses), or it sits at its prompt. */
export const actOf = (c: BoardCard): 'n' | 'w' | 'i' => (c.column === 'mine' ? 'n' : c.holder?.activity === 'running' ? 'w' : 'i');

/** The card's label: its kind, or its step while it moves. */
export function useKindLabel(): (c: BoardCard) => string {
  const { t } = useI18n();
  const m = t.ide.openrigPage.missions;
  return c => (c.kind === 'working' && c.holder?.step ? m.step(c.holder.step) : m.kinds[c.kind]);
}

/**
 * One card of the board (docs/mockups/ledge-openrig-gate-board-flow.html §3): its kind and age with the coloured edge, its title on two
 * lines, what it waits on only when it waits, who holds it and what they do, « Détails › » on hover, and the badge of updates not seen.
 */
export function Card({ card, selected, onOpen }: { card: BoardCard; selected: boolean; onOpen(): void }): JSX.Element {
  const { t, lang } = useI18n();
  const m = t.ide.openrigPage.missions;
  const age = useAge(), label = useKindLabel();
  const ended = card.column === 'delivered';
  const waiting = card.column === 'mine' || card.column === 'waiting';
  const waits = ((): ReactNode => {
    if (!waiting) return null;
    if (card.kind === 'stalled') return <><b>{m.nobody.charAt(0).toUpperCase() + m.nobody.slice(1)}</b> {m.nobodySince(age(card.stalledSince ?? card.since))}</>;
    const w = card.waitsOn;
    if (!w) return null;
    if (w.kind === 'question') return <b>{w.text}</b>;
    if (w.kind === 'nobody') return <b>{m.nobody.charAt(0).toUpperCase() + m.nobody.slice(1)}</b>;
    if (w.kind === 'wake') return <>{m.waitsRow} <b>{w.text}</b>{w.at && <> · {m.wakeAt(new Date(w.at).toLocaleTimeString(lang === 'fr' ? 'fr-FR' : 'en-GB', { hour: '2-digit', minute: '2-digit' }))}</>}</>;
    return <>{m.waitsRow} <b>{w.text}</b></>;
  })();
  // #196: an « Autorisation » Ledge raised from an auto-mode refusal shows the refused action and its reason in place of its question.
  const denied = deniedOnCard(card);
  const who = card.holder ? seatName(card.holder.seat) : null;
  const act = actOf(card);
  // No word when OpenRig did not say what the seat does.
  const doing = act === 'n' ? m.acts.waits : act === 'w' ? m.acts.works : card.holder?.activity ? m.acts.prompt : null;
  return (
    <button type="button" className={`kc ${card.kind}${denied ? ' dn' : ''} col-${card.column}${selected ? ' sel' : ''}`} onClick={onOpen} aria-pressed={selected} data-card={card.id}>
      <span className="kc-sl">
        {label(card)}
        {denied && <DeniedMark />}
        {card.updates > 0 && <span className="kc-upd" title={m.updates(card.updates)}>{card.updates}</span>}
        <time dateTime={card.since}>{age(card.since)}</time>
      </span>
      <span className="kc-t">{card.title}</span>
      {ended && card.waitsOn && card.kind !== 'delivered' && <span className="kc-w">{card.waitsOn.text}</span>}
      {!ended && (denied ? <DeniedWaits d={denied} /> : waits && <span className="kc-w">{waits}</span>)}
      {!ended && who && (
        <span className="kc-who">
          <span className="kc-av" aria-hidden="true">{who.charAt(0).toUpperCase()}</span>
          <span className={`kc-act act-${act}`} aria-hidden="true" />
          <span className="kc-what"><b>{who}</b>{doing && <> · {doing}</>}</span>
          <span className="kc-more" aria-hidden="true">{m.details}</span>
        </span>
      )}
    </button>
  );
}
