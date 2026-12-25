import { splitId } from '@ledge/fleet/machines';
import type { Mockup } from '@ledge/protocol';
import type { Messages } from '../i18n/messages';

/** Where a list of mockups comes from: a session (`mockups.list`), or a mission card (its detail's `mockups`) on a machine. */
export type MockupOrigin = { kind: 'session'; id: string } | { kind: 'card'; machine: string; card: string };

/** The preview tab's ref: its origin and the mockup's path, so the tab can read its list again after a restart or a 404. */
export function mockupRef(origin: MockupOrigin, path: string): string {
  return JSON.stringify(origin.kind === 'session' ? { s: origin.id, p: path } : { m: origin.machine, c: origin.card, p: path });
}

/** A preview tab's ref read back; null for anything else (a layout saved by another version, edited by hand). */
export function parseMockupRef(ref: string): { origin: MockupOrigin; path: string } | null {
  let v: unknown;
  try { v = JSON.parse(ref); } catch { return null; }
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  if (typeof o.p !== 'string' || !o.p) return null;
  if (typeof o.s === 'string' && o.s) return { origin: { kind: 'session', id: o.s }, path: o.p };
  if (typeof o.m === 'string' && o.m && typeof o.c === 'string' && o.c) return { origin: { kind: 'card', machine: o.m, card: o.c }, path: o.p };
  return null;
}

/** Whether an origin's files are on another machine than this PC's own daemon. */
export const remoteOrigin = (o: MockupOrigin): boolean => (o.kind === 'card' ? o.machine : splitId(o.id)?.machine ?? 'local') !== 'local';

/** Whether the preview can show the page itself: a served html or png (a canvas, a missing file, another machine's file cannot). */
export const showable = (m: Mockup): boolean => !!m.url && !m.missing && m.kind !== 'canvas';

/** A page that exists but has no URL: another machine's (the fleet strips its 127.0.0.1 URLs). Nothing opens it here. */
export const away = (m: Mockup): boolean => !m.url && !m.missing && m.kind !== 'canvas';

type When = Messages['mockups']['when'];
const dayStart = (d: Date): number => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/** The row's date (card 2): « à l'instant », « il y a 12 min » within the hour, « aujourd'hui, 09:28 », « hier, 17:40 », else
 *  « 22 déc., 17:40 ». Null when the daemon gave none or an unreadable one. */
export function whenText(iso: string | undefined, c: When, lang: 'fr' | 'en', now = Date.now()): string | null {
  if (!iso) return null;
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  const mins = Math.floor((now - at.getTime()) / 60_000);
  if (mins < 1 && mins > -2) return c.now;
  if (mins >= 1 && mins < 60) return c.minutes(mins);
  const locale = lang === 'fr' ? 'fr-FR' : 'en-GB';
  const time = at.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  const today = dayStart(new Date(now));
  if (dayStart(at) === today) return c.today(time);
  if (dayStart(at) === today - 86_400_000 || dayStart(at) === dayStart(new Date(today - 43_200_000))) return c.yesterday(time);
  return c.day(at.toLocaleDateString(locale, { day: 'numeric', month: 'short' }), time);
}

/** The row's second line: « {date} · {origine} », then « · {n} captures », then « · ne s'ouvre pas seule » for a canvas. A missing
 *  file says only « Introuvable · déplacée ou supprimée » (card 6). */
export interface MetaPart { text: string; tone?: 'warn' | 'bad'; /** Said after the text, greyed: a seat's rig (« preuve de dev ledge-dev »). */ dim?: string; /** The part's tooltip: a seat's full address. */ title?: string }

/** A seat as the board names it (design-ux 19:56Z): its short name, then its rig, greyed; `dev@ledge-dev` → dev, ledge-dev. */
export function seatParts(seat: string): { name: string; rig: string | null } {
  const at = seat.indexOf('@');
  return at > 0 ? { name: seat.slice(0, at), rig: seat.slice(at + 1) || null } : { name: seat, rig: null };
}

export function metaParts(m: Mockup, c: Messages['mockups'], lang: 'fr' | 'en', now = Date.now()): MetaPart[] {
  if (m.missing) return [{ text: c.missing, tone: 'bad' }, { text: c.missingWhy }];
  const parts: MetaPart[] = [];
  const when = whenText(m.at, c.when, lang, now);
  if (when) parts.push({ text: when });
  if (m.source === 'evidence') {
    const seat = seatParts(m.seat ?? '?');
    parts.push({ text: c.source.evidence(seat.name), ...(seat.rig ? { dim: seat.rig, title: m.seat } : {}) });
  } else parts.push({ text: m.source === 'session' ? c.source.session : c.source.project });
  if (m.shots?.length) parts.push({ text: c.shots(m.shots.length) });
  if (m.kind === 'canvas') parts.push({ text: c.notAlone, tone: 'warn' });
  return parts;
}

/** The mockup before or after `path` in `list` (‹ ›), round the ends; null when the list has no other. */
export function stepIn(list: readonly Mockup[], path: string, by: 1 | -1): Mockup | null {
  if (list.length < 2) return null;
  const at = list.findIndex(m => m.path === path);
  // From a path not in the list: › goes to the first, ‹ to the last.
  if (at < 0) return list[by === 1 ? 0 : list.length - 1] ?? null;
  return list[(at + by + list.length) % list.length] ?? null;
}
