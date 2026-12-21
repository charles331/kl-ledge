import { versionBefore } from '../update/notes';
import { compareVersion, VERSION, type WhatsUpRelease } from './manifest';

/** The last version whose « What's up ? » was closed with « Ne plus afficher pour cette version » (or a first install's). */
export const SEEN_KEY = 'desktop.whatsup.seen';
/** `{ app, from }`: the version a launch of `app` came from, noted at its first launch. `desktop.update.seen` says `app` from then
 *  on, so a page left to come back (the box unchecked, D2) and « Revoir » still know where the update started. */
export const FROM_KEY = 'desktop.whatsup.from';

const get = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const set = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* in-memory only */ } };

/** What the page shows: the releases after `from` up to `app`, newest first (D4), and where the update started. */
export interface WhatsUpShow { app: string; from: string | null; releases: WhatsUpRelease[] }

function noted(app: string): { from: string | null } | null {
  try {
    const v = JSON.parse(get(FROM_KEY) ?? 'null') as { app?: unknown; from?: unknown } | null;
    return v?.app === app ? { from: typeof v.from === 'string' ? v.from : null } : null;
  } catch { return null; }
}

/** Closed with the box checked: this version's page does not come back at start-up. */
export function markWhatsUpSeen(app: string): void { set(SEEN_KEY, app); }

/**
 * At start-up, before `takeWhatsNew` (which notes `app` as seen): the page to show, or null. Null on a first install (nothing to
 * come from: `app` is noted as seen), when no embedded release falls after `from` and up to `app` (a fix without a folder: seen
 * too), and once seen. Nothing marks the page seen here: its close does, when the box is checked.
 */
export function takeWhatsUp(app: string | null, embedded: readonly WhatsUpRelease[]): WhatsUpShow | null {
  if (!app || !VERSION.test(app) || get(SEEN_KEY) === app) return null;
  let from = noted(app)?.from;
  if (from === undefined) {
    from = versionBefore(app);
    set(FROM_KEY, JSON.stringify({ app, from }));
  }
  const after = from;
  const releases = after && VERSION.test(after)
    ? embedded.filter(r => compareVersion(r.version, after) > 0 && compareVersion(r.version, app) <= 0).sort((a, b) => compareVersion(b.version, a.version))
    : [];
  if (!releases.length) { markWhatsUpSeen(app); return null; }
  return { app, from: after, releases };
}

/** « Revoir What's up ? » (Settings › About, the palette): the installed version's own release, or null when it has no clip. */
export function installedWhatsUp(app: string | null, embedded: readonly WhatsUpRelease[]): WhatsUpShow | null {
  const release = app ? embedded.find(r => r.version === app) : undefined;
  if (!app || !release) return null;
  const from = noted(app)?.from ?? null;
  return { app, from: from && VERSION.test(from) && compareVersion(from, app) < 0 ? from : null, releases: [release] };
}
