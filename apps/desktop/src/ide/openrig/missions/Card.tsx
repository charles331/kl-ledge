import { useEffect, useRef, type JSX, type ReactNode } from 'react';
import type { BoardCard } from '@ledge/protocol';
import { useI18n } from '../../../i18n/lang';
import { spanOf } from '../../../list/time';
import { AttachForm } from './AttachForm';
import { seatName, type Attaching } from './model';

/** « 3 min », « 2 h », « à l'instant »: how long ago `iso` was. */
export function useAge(): (iso: string | undefined) => string {
  const { t } = useI18n();
  return iso => {
    const span = spanOf(Date.now() - (iso ? Date.parse(iso) || Date.now() : Date.now()));
    return span === 'now' ? t.list.when.now : `${span.n} ${t.list.when.units[span.unit]}`;
  };
}

/** The holder's live dot (mockup .act-*): it waits on the person, it works on this card (pulses), or nothing moves here. */
export const actOf = (c: BoardCard): 'n' | 'w' | 'i' => (c.column === 'mine' ? 'n' : c.column === 'running' && c.holder?.activity === 'running' ? 'w' : 'i');

/** The card's label: what the person last sent while the agent has not resumed, else its kind, or its step while it moves. */
export function useKindLabel(): (c: BoardCard) => string {
  const { t } = useI18n();
  const m = t.ide.openrigPage.missions;
  return c => (c.sent ? m.sentLabels[c.sent.what] : c.kind === 'working' && c.holder?.step ? m.step(c.holder.step) : m.kinds[c.kind]);
}

/** The attach choice as the board gives it to the card of a task without a mission. `form` is set in the one card where it is open. */
export interface CardAttach {
  form: Attaching | null; /** An attach is being sent, from this card or another. */ busy: boolean;
  missions: ReadonlyArray<{ id: string; title: string }>; toggle(): void; choose(choice: string): void; submit(): void;
}

/**
 * One card of the board (docs/mockups/ledge-missions-answer.html): its state and age with the coloured edge, its title, one fact about
 * what it waits on, who holds it and what they do, « Détails › » on hover, and the badge of updates not seen. The card is a container: a
 * button stretched under its text opens the panel, and its own controls (the agent's name, « Sans mission ») sit above that button.
 * `openSeat` opens the holder's session, when Ledge knows it. `attach` absent: this machine cannot attach a task.
 */
export function Card({ card, selected, onOpen, openSeat, attach }: {
  card: BoardCard; selected: boolean; onOpen(): void; openSeat?: (() => void) | undefined; attach?: CardAttach | undefined;
}): JSX.Element {
  const { t, lang } = useI18n();
  const m = t.ide.openrigPage.missions;
  const age = useAge(), label = useKindLabel();
  const ended = card.column === 'delivered';
  const waiting = card.column === 'mine' || card.column === 'waiting';
  const who = card.holder ? seatName(card.holder.seat) : null;
  const nobody = `${m.nobody.charAt(0).toUpperCase()}${m.nobody.slice(1)}`;
  const fact = ((): ReactNode => {
    const w = card.waitsOn;
    if (ended) return card.kind === 'delivered' ? null : w?.text;
    if (!waiting) return null;
    if (card.sent) return m.resuming(seatName(card.sent.seat));
    if (card.kind === 'stalled') return who ? m.silentLine(who) : nobody;
    if (card.kind === 'unclaimed') return who ? m.notStarted(who) : nobody;
    if (!w) return null;
    if (w.kind === 'question') return w.text;
    if (w.kind === 'nobody') return nobody;
    if (w.kind === 'wake') return <>{m.waitsRow} <b>{w.text}</b>{w.at && <> · {m.wakeAt(new Date(w.at).toLocaleTimeString(lang === 'fr' ? 'fr-FR' : 'en-GB', { hour: '2-digit', minute: '2-digit' }))}</>}</>;
    return <>{m.waitsRow} <b>{w.text}</b></>;
  })();
  const act = actOf(card);
  // No word on a card that moves when OpenRig did not say what the seat does, nor on one refused or canceled.
  const doing = act === 'n' ? m.acts.waits : act === 'w' ? m.acts.works
    : card.column === 'waiting' ? (card.kind === 'stalled' && !card.sent ? m.acts.silent : m.acts.waiting)
    : ended ? (card.kind === 'delivered' ? m.acts.ended : null)
    : card.holder?.activity ? m.acts.prompt : null;
  // The agent is named below: the state says no role.
  const state = card.kind === 'working' && !card.sent ? m.kinds.working : label(card);
  const since = card.sent?.at ?? card.stalledSince ?? card.since;

  const badge = useRef<HTMLButtonElement>(null), form = attach?.form ?? null, was = useRef(false);
  // The form closed with the focus in it: the badge that opened it takes it back, unless something else already has it.
  useEffect(() => {
    if (was.current && !form && document.activeElement === document.body) badge.current?.focus();
    was.current = form !== null;
  }, [form]);
  return (
    <div className={`kc ${card.sent ? 'held-back' : card.kind} col-${card.column}${selected ? ' sel' : ''}`} data-card={card.id}
      onKeyDown={e => { if (form && e.key === 'Escape') { e.stopPropagation(); if (!form.busy) attach?.toggle(); } }}>
      <button type="button" className="kc-hit" aria-label={m.openCard(card.title)} aria-pressed={selected} aria-description={card.updates > 0 ? m.updates(card.updates) : undefined} onClick={onOpen} />
      <span className="kc-sl">
        <span className="kc-state">
          <span>{state}</span>
          {/* Above the stretched button for its tooltip's sake, so it opens the card itself; the keyboard has that button. */}
          {card.updates > 0 && <span role="img" className="kc-upd" title={m.updates(card.updates)} aria-label={m.updates(card.updates)} onClick={onOpen}>{card.updates}</span>}
          {card.loose && (attach
            ? <button ref={badge} type="button" className="kc-loose" aria-expanded={form !== null} title={m.attach.tip} disabled={attach.busy} onClick={attach.toggle}>{m.attach.badge} <span aria-hidden="true">▾</span></button>
            : <span className="kc-loose">{m.attach.badge}</span>)}
        </span>
        <time dateTime={since}>{age(since)}</time>
      </span>
      <span className="kc-t">{card.title}</span>
      {fact && <span className="kc-w">{fact}</span>}
      {who && (
        <span className="kc-who">
          <span className="kc-av" aria-hidden="true">{who.charAt(0).toUpperCase()}</span>
          <span className={`kc-act act-${act}`} aria-hidden="true" />
          <span className="kc-what">
            {waiting && openSeat
              ? <button type="button" className="kc-jump" title={m.openSession(who)} aria-label={m.openSession(who)} onClick={openSeat}><span>{who}</span><svg aria-hidden="true" viewBox="0 0 16 16"><path d="M4 12 12 4M5 4h7v7" /></svg></button>
              : <b>{who}</b>}
            {doing && <> · {doing}</>}
          </span>
          <span className="kc-more" aria-hidden="true">{m.details}</span>
        </span>
      )}
      {attach && form && <AttachForm form={form} missions={attach.missions} onChoose={attach.choose} onSubmit={attach.submit} onCancel={attach.toggle} />}
    </div>
  );
}
