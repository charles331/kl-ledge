import type { OpenRigInfra } from '@ledge/protocol';
import { useI18n } from '../../../i18n/lang';
import type { Messages } from '../../../i18n/messages';
import { useAge } from '../missions/Card';

/** How the Infrastructure cards write a moment, a duration, a number of tokens and what runs OpenRig. */

type Copy = Messages['ide']['openrigPage']['infra'];

const dayOf = (d: Date): number => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/** « à 15:00 », « hier à 18:40 », « le 22 décembre à 02:24 »; `ago`: « il y a 4 s ». */
export function useWhen(): ((iso: string) => string) & { ago(iso: string): string } {
  const { t, lang } = useI18n();
  const c = t.ide.openrigPage.infra;
  const age = useAge();
  const locale = lang === 'fr' ? 'fr-FR' : 'en-GB';
  const when = (iso: string): string => {
    const at = new Date(iso), now = new Date();
    if (Number.isNaN(at.getTime())) return '—';
    const time = at.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
    if (dayOf(at) === dayOf(now)) return c.at(time);
    if (dayOf(at) === dayOf(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1))) return c.yesterday(time);
    return c.onDay(at.toLocaleDateString(locale, { day: 'numeric', month: 'long' }), time);
  };
  const ago = (iso: string): string => {
    const secs = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
    return Number.isNaN(secs) ? '—' : c.ago(secs < 60 ? `${secs} s` : age(iso));
  };
  return Object.assign(when, { ago });
}

/** How long OpenRig had been up at `at`, both read from its machine's clock; undefined when they do not say. */
export function upFor(startedAt: string, at: string, c: Copy): string | undefined {
  const min = Math.floor((Date.parse(at) - Date.parse(startedAt)) / 60_000);
  if (!(min >= 0)) return undefined;
  if (min < 1) return c.underMinute;
  if (min < 60) return c.minutes(min);
  const h = Math.floor(min / 60);
  return h < 24 ? c.hours(h, String(min % 60).padStart(2, '0')) : c.days(Math.floor(h / 24), h % 24);
}

/** « 24.15 · pris en charge » for the versions OpenRig 0.8 supports (its `node-support.js`: 22 from 22.14, and 24); another one is
 *  written alone, since a later OpenRig may take it. */
export function nodeOf(version: string, supported: (v: string) => string): string {
  const m = /^v?(\d+)\.(\d+)/.exec(version);
  if (!m) return version;
  const major = Number(m[1]), text = `${m[1]}.${m[2]}`;
  return major === 24 || (major === 22 && Number(m[2]) >= 14) ? supported(text) : text;
}

export function tokensOf(n: number, lang: string, c: Copy['usage']): string {
  if (n < 1000) return String(Math.round(n));
  if (n < 99_500) return c.thousands(String(Math.round(n / 1000)));
  return c.millions((n / 1_000_000).toLocaleString(lang === 'fr' ? 'fr-FR' : 'en-GB', { minimumFractionDigits: 1, maximumFractionDigits: 1 }));
}

/** « 38 Mo », « 5,4 Mo ». */
export function sizeOf(bytes: number, locale: string, u: Pick<Copy['updates'], 'sizes'>): string {
  const [n, unit] = bytes >= 999.5e6 ? [bytes / 1e9, u.sizes.gb] : bytes >= 99.5e3 ? [bytes / 1e6, u.sizes.mb] : [bytes / 1e3, u.sizes.kb];
  return `${n.toLocaleString(locale, { maximumFractionDigits: n < 9.95 ? 1 : 0 })} ${unit}`;
}

/** How long a step took: « 6 s », « 1 min 12 ». */
export function lastedOf(ms: number, u: Pick<Copy['updates'], 'seconds' | 'minutes'>): string {
  const s = Math.max(1, Math.round(ms / 1000));
  return s < 60 ? u.seconds(s) : u.minutes(Math.floor(s / 60), String(s % 60).padStart(2, '0'));
}

const UNIT = 'openrig-daemon.service', LEDGE = 'ledge-daemon.service';

/** The drawing of the Supervision card: what runs OpenRig, its seats' tmux, and Ledge, each with the unit that holds it. Only what was
 *  read is drawn; a line says when it was not found. */
export function supervisionLines(infra: OpenRigInfra, stopped: boolean, s: Copy['supervision'], /** Said of a stopped OpenRig. */ off = s.stopped): string[] {
  const line = (where: string, what: string): string => `${where.padEnd(29)} ${what}`;
  const { supervision: sup, tmux } = infra;
  const kind = sup?.kind, pid = sup?.pid !== undefined ? s.pid(sup.pid) : '';
  const n = tmux?.sessions, inLedge = tmux?.inLedge ?? null;
  const seats = n ? s.seats(n) : s.seatsOf;
  const openrig = !sup || kind === 'ledge' ? []
    : stopped ? [line(sup.unitInstalled ? UNIT : 'OpenRig', `○ ${off}`)]
    : kind === 'none' || kind === 'unknown' ? [line('OpenRig', `? ${s.notFound}`)]
    : [line(kind === 'unit' ? UNIT : kind === 'scope' ? 'openrig-daemon-*.scope' : s.session, `✓ OpenRig${pid}`)];
  const terminals = inLedge === null || inLedge ? [] : [n === 0 ? line('tmux', `○ ${s.noSeats}`) : line(s.outside, `✓ ${seats}`)];
  if (kind === 'ledge' || inLedge) {
    const held = ['node ledge daemon', ...(kind === 'ledge' ? [`rig daemon${pid}   ${s.astray}`] : []), ...(inLedge ? [seats] : [])];
    return [LEDGE, ...held.map((x, i) => `${i === held.length - 1 ? '└─' : '├─'} ${x}`), ...openrig, ...terminals];
  }
  // « Ledge seul » only when both what runs OpenRig and its seats' tmux were seen elsewhere.
  const alone = inLedge === false && (stopped || (kind !== undefined && kind !== 'none' && kind !== 'unknown'));
  return [...openrig, ...terminals, ...(alone ? [line(LEDGE, `✓ ${s.ledgeAlone}`)] : [])];
}
