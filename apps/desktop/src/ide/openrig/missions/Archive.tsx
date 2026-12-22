import type { JSX } from 'react';
import type { BoardCard } from '@ledge/protocol';
import { useI18n } from '../../../i18n/lang';
import { useKindLabel } from './Card';
import { ARCHIVE_DELAYS, delayOf, seatName, type ArchiveDelay } from './model';

/** The day a card was delivered, as a heading: « Aujourd'hui », « Hier », then « Dimanche 20 décembre ». */
function dayOf(iso: string, locale: string, today: string, yesterday: string, now: Date): string {
  const d = new Date(iso);
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((start(now) - start(d)) / 86_400_000);
  if (days === 0) return today;
  if (days === 1) return yesterday;
  const s = d.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' });
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/**
 * The archive (docs/mockups/ledge-openrig-board-archive.md §2): in place of the board's grid, the tasks that left « Livré », newest
 * first, by day of delivery. A row opens the card's drawer, as on the board. The delay is set in its head, for the whole machine; the
 * strip's search filters what is loaded. `total` null: the first page is still being read (« Chargement… »). `notSaved`: the daemon refused or failed to keep the last choice. `delay` null: the machine's daemon cannot set it, so the control is not offered.
 */
export function Archive({ cards, total, partial, query, missionOf, open, onOpen, delay, onDelay, notSaved, onBack, more, onMore }: {
  cards: readonly BoardCard[]; total: number | null; partial: boolean; notSaved: boolean; query: string; /** The title of a card's mission. */ missionOf(c: BoardCard): string; open: string | null; onOpen(id: string): void;
  delay: number | null; onDelay(ms: number): void; onBack(): void; more: boolean; onMore(): void;
}): JSX.Element {
  const { t, lang } = useI18n();
  const w = t.ide.openrigPage.missions.archive;
  const locale = lang === 'en' ? 'en-GB' : 'fr-FR';
  const label = useKindLabel();
  const now = new Date();
  const days: { day: string; cards: BoardCard[] }[] = [];
  for (const c of cards) {
    const day = dayOf(c.since, locale, w.today, w.yesterday, now);
    const last = days[days.length - 1];
    if (last?.day === day) last.cards.push(c); else days.push({ day, cards: [c] });
  }
  const chosen: ArchiveDelay | null = delay === null ? null : delayOf(delay);
  return (
    <div className="orb-arch">
      <div className="orb-arch-h">
        <button type="button" className="orb-chip" onClick={onBack}>{w.back}</button>
        <b>{w.title}</b>
        {total !== null && <span className="orb-mut">{partial ? w.subPartial(total) : w.sub(total)}</span>}
        <span className="orb-fill" />
        {chosen !== null && (
          <label className="orb-arch-delay">
            <span>{w.after}</span>
            <select value={chosen.id} onChange={e => { const d = ARCHIVE_DELAYS.find(x => x.id === e.target.value); if (d) onDelay(d.ms); }}>
              {ARCHIVE_DELAYS.map(d => <option key={d.id} value={d.id}>{w.delays[d.id]}</option>)}
            </select>
          </label>
        )}
      </div>
      {notSaved && <p className="orb-err orb-arch-err" role="alert">{w.notSaved}</p>}
      <p className="orb-arch-hint">{w.afterHint}</p>
      {cards.length === 0 ? <p className="orb-arch-empty" role="status">{total === null ? t.ide.openrigPage.missions.loading : query.trim() ? w.noMatch : w.empty}</p> : (
        <div className="orb-arch-list" role="list" aria-label={w.listLabel}>
          {days.map(d => (
            <section key={d.day} className="orb-arch-day">
              <h4>{d.day}<span className="orb-n">{d.cards.length}</span></h4>
              {d.cards.map(c => (
                <button key={c.id} type="button" role="listitem" data-card={c.id} className={`orb-arch-row ${c.kind}${open === c.id ? ' sel' : ''}`} aria-pressed={open === c.id} onClick={() => onOpen(c.id)}>
                  <span className="orb-arch-k">{label(c)}</span>
                  <span className="orb-arch-t"><span>{c.title}</span>{c.waitsOn && c.kind !== 'delivered' && <small> · {c.waitsOn.text}</small>}</span>
                  {/* A mission's card has its mission's title: said once. */}
                  <span className="orb-arch-m">{missionOf(c) === c.title ? '' : missionOf(c)}</span>
                  <span className="orb-arch-w mono">{c.holder ? seatName(c.holder.seat) : ''}</span>
                  <time dateTime={c.since}>{new Date(c.since).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}</time>
                </button>
              ))}
            </section>
          ))}
          {more && <button type="button" className="orb-chip orb-arch-more" onClick={onMore}>{w.older}</button>}
        </div>
      )}
    </div>
  );
}
