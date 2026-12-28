import { useEffect, useRef, type JSX, type ReactNode } from 'react';
import type { BoardCard, HumanAsk } from '@ledge/protocol';
import { useI18n } from '../../../i18n/lang';
import { spanOf } from '../../../list/time';
import { AttachForm } from './AttachForm';
import { DeniedMark, DeniedWaits, deniedOnCard } from './Denied';
import { isLate, seatShown, type Attaching } from './model';
import { asksOf, shownAsk, useShownAsks } from './shownAsk';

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

/** The time of an event as the panel writes it: « 10:05 », with its day (« 21/12 10:05 ») when that is not today. */
export function useClock(): (iso: string) => string {
  const { lang } = useI18n();
  const locale = lang === 'fr' ? 'fr-FR' : 'en-GB';
  return iso => {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const time = d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
    return d.toDateString() === new Date().toDateString() ? time : `${d.toLocaleDateString(locale, { day: '2-digit', month: '2-digit' })} ${time}`;
  };
}

/** A time of day as the board says when it was read: « 07:42 », or « 07:42:15 » with its seconds (docs/mockups/ledge-openrig-board-asks.md, 5). */
export function useTimeOfDay(): (iso: string, seconds?: boolean) => string {
  const { lang } = useI18n();
  const locale = lang === 'fr' ? 'fr-FR' : 'en-GB';
  return (iso, seconds = false) => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', ...(seconds ? { second: '2-digit' } : {}) });
  };
}

/** The card's label: what the person last sent while the agent has not resumed, else its kind. The agent's step is not said (#217). */
export function useKindLabel(): (c: BoardCard) => string {
  const { t } = useI18n();
  const m = t.ide.openrigPage.missions;
  return c => (c.sent ? m.sentLabels[c.sent.what] : m.kinds[c.kind]);
}

/** The one fact a card says about what it waits on, what was last said of its work, or why it ended; null when it has none. Its panel says the same. */
export function useFact(): (c: BoardCard) => ReactNode {
  const { t, lang } = useI18n();
  const m = t.ide.openrigPage.missions;
  const nobody = `${m.nobody.charAt(0).toUpperCase()}${m.nobody.slice(1)}`;
  return card => {
    const name = (seat: string) => seatShown(seat, m.coordinatorName).name;
    const w = card.waitsOn, who = card.holder ? name(card.holder.seat) : null;
    if (card.column === 'delivered') return card.kind === 'delivered' ? card.fact : w?.text;
    if (card.column === 'running') return card.fact;
    if (card.sent) return m.resuming(name(card.sent.seat));
    if (card.kind === 'stalled') return who ? m.silentLine(who) : nobody;
    if (card.kind === 'unclaimed') return who ? m.notStarted(who) : nobody;
    if (!w) return null;
    if (w.kind === 'question') return w.text;
    if (w.kind === 'nobody') return nobody;
    if (w.kind === 'wake') return <>{m.waitsRow} <b>{w.text}</b>{w.at && <> · {m.wakeAt(new Date(w.at).toLocaleTimeString(lang === 'fr' ? 'fr-FR' : 'en-GB', { hour: '2-digit', minute: '2-digit' }))}</>}</>;
    return <>{m.waitsRow} <b>{w.text}</b></>;
  };
}

/** The attach choice as the board gives it to the card of a task without a mission. `form` is set in the one card where it is open. */
export interface CardAttach {
  form: Attaching | null; /** An attach is being sent, from this card or another. */ busy: boolean;
  missions: ReadonlyArray<{ id: string; title: string }>; toggle(): void; choose(choice: string): void; submit(): void;
}

/**
 * One card of the board (docs/mockups/ledge-missions-answer.html): its state and age with the coloured edge, its title, one fact,
 * who holds it (with its rig) and what they do, « Détails › » on hover, and the badge of updates not seen. The person's request that
 * nobody took for LATE_MS turns amber and says since when; a delivered one says its result (docs/mockups/ledge-suivi-demandes.html). The card is a container: a button stretched under its text opens the panel, and its own controls (the agent's name, « Sans mission ») sit above that button.
 * `openSeat` opens the holder's session, when Ledge knows it. `attach` absent: this machine cannot attach a task.
 */
export function Card({ card, selected, onOpen, openSeat, attach, machine = 'local', asks = [] }: {
  card: BoardCard; selected: boolean; onOpen(): void;
  /** The machine of the board, and the asks it knows: a card with several asks says which one it shows. */ machine?: string; asks?: readonly HumanAsk[];
  openSeat?: (() => void) | undefined; attach?: CardAttach | undefined;
}): JSX.Element {
  const { t } = useI18n();
  const m = t.ide.openrigPage.missions;
  const age = useAge(), label = useKindLabel(), factOf = useFact();
  // Several asks on the mission: the card shows the one its panel shows, and which of how many (docs/mockups/ledge-openrig-board-asks.md, 2–3).
  useShownAsks();
  const open = card.column === 'mine' ? asksOf(machine, card, asks) : [];
  const showing = open.length > 1 ? shownAsk(machine, card.id, open) : undefined;
  // 6. The ask it shows may already be settled: the last full read saw it, the partial ones since did not.
  const kept = shownAsk(machine, card.id, open)?.keptSince;
  const timeOf = useTimeOfDay();
  const ended = card.column === 'delivered';
  const waiting = card.column === 'mine' || card.column === 'waiting';
  // #196: an « Autorisation » Ledge raised from an auto-mode refusal shows the refused action and its reason in place of its question.
  const denied = deniedOnCard(card);
  const shown = card.holder ? seatShown(card.holder.seat, m.coordinatorName) : null, who = shown?.name ?? null;
  const late = isLate(card);
  // The latest news not seen yet (card 2), with its blue dot: in place of the fact, but never of what waits on the person nor of a late take.
  const news = card.news && card.column !== 'mine' && !late && !denied ? card.news : undefined;
  const fact: ReactNode = showing ? showing.summary
    : late && who ? m.follow.late(who, age(card.since))
    : news ? <><b title={news.by}>{seatShown(news.by, m.coordinatorName).name}</b>{m.follow.colon}{news.title}</>
    : card.column === 'delivered' && card.kind === 'delivered' && card.fact ? <><span className="orb-result-ok">{m.follow.result}</span> · {card.fact}</>
    : factOf(card);
  const act = actOf(card);
  // No word on a card that moves when OpenRig did not say what the seat does, nor on one refused or canceled.
  const doing = act === 'n' ? m.acts.waits : act === 'w' ? m.acts.works
    : card.column === 'waiting' ? (card.kind === 'stalled' && !card.sent ? m.acts.silent : m.acts.waiting)
    : ended ? (card.kind === 'delivered' ? m.acts.ended : null)
    : card.holder?.activity ? m.acts.prompt : null;
  const since = card.sent?.at ?? card.stalledSince ?? card.since;

  const badge = useRef<HTMLButtonElement>(null), form = attach?.form ?? null, was = useRef(false);
  // The form closed with the focus in it: the badge that opened it takes it back, unless something else already has it.
  useEffect(() => {
    if (was.current && !form && document.activeElement === document.body) badge.current?.focus();
    was.current = form !== null;
  }, [form]);
  return (
    <div className={`kc ${card.sent ? 'held-back' : card.kind}${late ? ' late' : ''}${denied ? ' dn' : ''} col-${card.column}${selected ? ' sel' : ''}`} data-card={card.id}
      onKeyDown={e => { if (form && e.key === 'Escape') { e.stopPropagation(); if (!form.busy) attach?.toggle(); } }}>
      <button type="button" className="kc-hit" aria-label={m.openCard(card.title)} aria-pressed={selected} aria-description={card.updates > 0 ? m.updates(card.updates) : undefined} onClick={onOpen} />
      <span className="kc-sl">
        <span className="kc-state">
          <span>{label(card)}</span>
          {showing && <span className="kc-count" title={m.many.countTitle(open.length)}>{m.many.count(open.indexOf(showing) + 1, open.length)}</span>}
          {kept && <span className="kc-maybe" title={m.maybe.title(timeOf(kept))}>{m.maybe.label}</span>}
          {denied && <DeniedMark />}
          {/* Above the stretched button for its tooltip's sake, so it opens the card itself; the keyboard has that button. */}
          {card.updates > 0 && <span role="img" className="kc-upd" title={m.updates(card.updates)} aria-label={m.updates(card.updates)} onClick={onOpen}>{card.updates}</span>}
          {card.loose && (attach
            ? <button ref={badge} type="button" className="kc-loose" aria-expanded={form !== null} title={m.attach.tip} disabled={attach.busy} onClick={attach.toggle}>{m.attach.badge} <span aria-hidden="true">▾</span></button>
            : <span className="kc-loose">{m.attach.badge}</span>)}
        </span>
        <time dateTime={since}>{age(since)}</time>
      </span>
      <span className="kc-t">{card.title}</span>
      {denied ? <DeniedWaits d={denied} /> : fact && <span className={`kc-w${news ? ' news' : ''}`}>{fact}</span>}
      {who && (
        <span className="kc-who">
          <span className="kc-av" aria-hidden="true">{who.charAt(0).toUpperCase()}</span>
          <span className={`kc-act act-${act}`} aria-hidden="true" />
          <span className="kc-what">
            {waiting && openSeat
              ? <button type="button" className="kc-jump" title={m.openSession(who)} aria-label={m.openSession(who)} onClick={openSeat}><span>{who}</span><svg aria-hidden="true" viewBox="0 0 16 16"><path d="M4 12 12 4M5 4h7v7" /></svg></button>
              : <b>{who}</b>}
            {shown?.rig && <> <span className="kc-team">{shown.rig}</span></>}
            {doing && <> · {doing}</>}
          </span>
          <span className="kc-more" aria-hidden="true">{m.details}</span>
        </span>
      )}
      {attach && form && <AttachForm form={form} missions={attach.missions} onChoose={attach.choose} onSubmit={attach.submit} onCancel={attach.toggle} />}
    </div>
  );
}
