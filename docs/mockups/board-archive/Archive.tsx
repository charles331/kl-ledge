import type { JSX } from 'react';
import type { BoardCard } from '@ledge/protocol';
import { useI18n } from '../../../apps/desktop/src/i18n/lang';
import { useKindLabel } from '../../../apps/desktop/src/ide/openrig/missions/Card';
import { seatName } from '../../../apps/desktop/src/ide/openrig/missions/model';
import { DELAYS, WORDS, type Delay } from './words';

/** The day a card was delivered, as a heading: « Aujourd'hui », « Hier », then « samedi 20 décembre ». */
function dayOf(iso: string, lang: 'fr' | 'en'): string {
  const w = WORDS[lang], d = new Date(iso), now = new Date();
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((start(now) - start(d)) / 86_400_000);
  if (days === 0) return w.today;
  if (days === 1) return w.yesterday;
  const s = d.toLocaleDateString(lang === 'fr' ? 'fr-FR' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/**
 * The archive (proposal): in place of the board's grid, the cards that left « Livré », newest first, by day of delivery. A row opens
 * the card's drawer, as on the board. The delay is set in its head; the strip's search filters it.
 */
export function Archive({ cards, total, query, titleOf, open, onOpen, delay, onDelay, onBack }: {
  cards: readonly BoardCard[]; total: number; query: string; titleOf(id: string | null): string; open: string | null; onOpen(id: string): void;
  delay: Delay; onDelay(d: Delay): void; onBack(): void;
}): JSX.Element {
  const { lang } = useI18n();
  const l = lang === 'en' ? 'en' : 'fr';
  const w = WORDS[l];
  const label = useKindLabel();
  const days: { day: string; cards: BoardCard[] }[] = [];
  for (const c of cards) {
    const day = dayOf(c.since, l);
    const last = days[days.length - 1];
    if (last?.day === day) last.cards.push(c); else days.push({ day, cards: [c] });
  }
  return (
    <div className="orb-arch">
      <div className="orb-arch-h">
        <button type="button" className="orb-chip" onClick={onBack}>{w.back}</button>
        <b>{w.title}</b>
        <span className="orb-mut">{w.sub(total)}</span>
        <span className="orb-fill" />
        <label className="orb-arch-delay">
          <span>{w.after}</span>
          <select value={delay} onChange={e => onDelay(e.target.value as Delay)}>
            {DELAYS.map(d => <option key={d} value={d}>{w.delays[d]}</option>)}
          </select>
        </label>
      </div>
      <p className="orb-arch-hint">{w.afterHint}</p>
      {cards.length === 0 ? <p className="orb-arch-empty" role="status">{query.trim() ? w.noMatch : w.empty}</p> : (
        <div className="orb-arch-list" role="list" aria-label={w.listLabel}>
          {days.map(d => (
            <section key={d.day} className="orb-arch-day">
              <h4>{d.day}<span className="orb-n">{d.cards.length}</span></h4>
              {d.cards.map(c => (
                <button key={c.id} type="button" role="listitem" className={`orb-arch-row ${c.kind}${open === c.id ? ' sel' : ''}`} aria-pressed={open === c.id} onClick={() => onOpen(c.id)}>
                  <span className="orb-arch-k">{label(c)}</span>
                  <span className="orb-arch-t"><span>{c.title}</span>{c.waitsOn && c.kind !== 'delivered' && <small> · {c.waitsOn.text}</small>}</span>
                  <span className="orb-arch-m">{titleOf(c.mission ?? null)}</span>
                  <span className="orb-arch-w mono">{c.holder ? seatName(c.holder.seat) : ''}</span>
                  <time dateTime={c.since}>{new Date(c.since).toLocaleTimeString(l === 'fr' ? 'fr-FR' : 'en-GB', { hour: '2-digit', minute: '2-digit' })}</time>
                </button>
              ))}
            </section>
          ))}
          <button type="button" className="orb-chip orb-arch-more">{w.older}</button>
        </div>
      )}
    </div>
  );
}
