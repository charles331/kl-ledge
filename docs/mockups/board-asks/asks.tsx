import { useRef, useState, useSyncExternalStore, type JSX } from 'react';
import { exactAction, type BoardCard, type HumanAsk } from '@ledge/protocol';
import { WORDS } from './words';

/* What this complement adds to the Missions board (docs/mockups/ledge-openrig-board-asks.md), swapped into the real Card, Need and Board
   by build.mjs. In Ledge the board's reader and the daemon would carry this state; here it is a small store of the page. */

const lang = new URLSearchParams(location.search).get('lang') === 'en' ? 'en' : 'fr';
const W = WORDS[lang];
const win = window as unknown as { __mockAsks(): HumanAsk[]; __mockUnsure: Set<string>; __mockRead: { partial: boolean; fullAt: string; at: string } };

/** One ask shown per mission, the same on its card and in its panel: the oldest open one, unless the person went to another with ‹ ›. */
const chosen = new Map<string, string>(), shown = new Map<string, string>();
let version = 0;
const subs = new Set<() => void>();
const emit = () => { version++; for (const f of subs) f(); };
export function useNav(): number {
  return useSyncExternalStore(f => { subs.add(f); return () => subs.delete(f); }, () => version);
}

/** The ask the panel shows: the one the person chose while it is open, else the one already shown, else the oldest. */
export function pick(cardId: string, open: readonly HumanAsk[], held: HumanAsk | undefined): HumanAsk | undefined {
  const want = chosen.get(cardId);
  const a = open.find(x => x.id === want) ?? held ?? open[0];
  if (a && shown.get(cardId) !== a.id) { shown.set(cardId, a.id); queueMicrotask(emit); }
  return a;
}
const openOf = (card: BoardCard): HumanAsk[] => {
  const all = win.__mockAsks();
  return card.asks.map(id => all.find(a => a.id === id)).filter((a): a is HumanAsk => !!a).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
};
/** The ask the card shows: the panel's, else the oldest. */
const cardAsk = (card: BoardCard): HumanAsk | undefined => { const open = openOf(card); return open.find(a => a.id === shown.get(card.id)) ?? open[0]; };

/** 2. On the card, beside « Autorisation »: which of how many, and the mark of an ask that may be settled. */
export function Count({ card }: { card: BoardCard }): JSX.Element | null {
  useNav();
  if (card.column !== 'mine') return null;
  const open = openOf(card), a = cardAsk(card);
  const i = a ? open.indexOf(a) + 1 : 0;
  return <>
    {open.length > 1 && <span className="ba-count" title={W.countTitle(open.length)}>{W.count(i, open.length)}</span>}
    {a && win.__mockUnsure.has(a.id) && <span className="ba-maybe" title={W.maybeTitle(clock(win.__mockRead.fullAt))}>{W.maybe}</span>}
  </>;
}
/** 3. The card's words are those of the ask the panel shows. */
export function cardText(card: BoardCard): string | undefined {
  if (card.column !== 'mine' || card.asks.length < 2) return undefined;
  return cardAsk(card)?.summary;
}

/** 2–3. In the panel, above the ask: « Demande 2 sur 7 », the way to the others, and what happened to the one just answered. */
export function Nav({ card, open, now }: { card: BoardCard; open: readonly HumanAsk[]; now: HumanAsk | undefined }): JSX.Element | null {
  useNav();
  const was = useRef<{ n: number; id?: string | undefined }>({ n: open.length });
  const [after, setAfter] = useState<string | null>(null);
  // One fewer, and not by the person's ‹ ›: their answer went, and the next one came.
  if (open.length < was.current.n && now && now.id !== was.current.id) queueMicrotask(() => setAfter(now.id));
  was.current = { n: open.length, id: now?.id };
  if (!now || open.length < 2) return after && now?.id === after ? <p className="ba-after" role="status">{W.afterSent(seat(now.from.seat))}</p> : null;
  const i = open.indexOf(now);
  const go = (d: number) => { const to = open[i + d]; if (!to) return; chosen.set(card.id, to.id); setAfter(null); emit(); };
  const unsure = open.filter(a => win.__mockUnsure.has(a.id)).length;
  return (
    <div className="ba-nav">
      {after === now.id && <p className="ba-after" role="status">{W.afterSent(seat(now.from.seat))}</p>}
      <div className="ba-nav-row">
        <span className="ba-nav-n"><b>{W.nav(i + 1, open.length)}</b>{i === 0 && <> · {W.oldest}</>}{unsure > 0 && <> · {W.maybeCount(unsure)}</>}</span>
        <span className="ba-nav-go">
          <button type="button" aria-label={W.prev} title={W.prev} disabled={i === 0} onClick={() => go(-1)}>‹</button>
          <button type="button" aria-label={W.next} title={W.next} disabled={i === open.length - 1} onClick={() => go(1)}>›</button>
        </span>
      </div>
    </div>
  );
}

/** 1. A permission its agent wrote itself: no exact action block at all, a body that arrived whole, and choices of its own. An OpenRig
 *  permission whose action was cut, masked or truncated is not one: what cannot be read is not to be allowed, as today. */
export function isWritten(ask: HumanAsk, permission: boolean, runner: string | null): boolean {
  return permission && runner === null && exactAction(ask) === null && !ask.bodyTruncated && ask.questions.some(q => q.options.length > 0);
}
export const Written = ({ ask }: { ask: HumanAsk }): JSX.Element => <span className="orb-note ba-written">{W.written(seat(ask.from.seat))}</span>;

/** 6. The note of an ask that may already be settled. */
export function Maybe({ ask }: { ask: HumanAsk }): JSX.Element | null {
  useNav();
  return win.__mockUnsure.has(ask.id) ? <span className="orb-note ba-maybe-note">{W.maybeNote(clock(win.__mockRead.fullAt))}</span> : null;
}

/** 4. The ask's own number, then what it cites (`evidenceRef`), each with its name. */
export function Refs({ ask }: { ask: HumanAsk }): JSX.Element {
  const [copied, setCopied] = useState(false);
  const copy = () => { void navigator.clipboard?.writeText(ask.id).catch(() => undefined); setCopied(true); setTimeout(() => setCopied(false), 1500); };
  return (
    <dl className="ba-refs">
      <dt>{W.number}</dt>
      <dd><code>{ask.id}</code><button type="button" className="ba-copy" onClick={copy}>{copied ? W.copied : W.copy}</button></dd>
      {ask.evidenceRef && <><dt>{W.cites}</dt><dd><code title={ask.evidenceRef}>{ask.evidenceRef}</code></dd></>}
    </dl>
  );
}

/** 5. When the board was last read, in place of the gateway's last event. */
export function liveText(stale: boolean): string {
  const r = win.__mockRead;
  return stale ? W.readOffline(clock(r.at)) : r.partial ? W.readPartial(clock(r.fullAt)) : W.readAt(clock(r.at, true));
}
export const liveTitle = (): string => (win.__mockRead.partial ? W.partialTitle : W.readTitle);

const seat = (s: string) => s.split('@')[0] || s;
function clock(iso: string, seconds = false): string {
  return new Date(iso).toLocaleTimeString(lang === 'fr' ? 'fr-FR' : 'en-GB', { hour: '2-digit', minute: '2-digit', ...(seconds ? { second: '2-digit' } : {}) });
}
