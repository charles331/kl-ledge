import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { renameRetry } from '../fs-retry.js';
import { dirname } from 'node:path';
import type { BoardCard, PushPayload } from '@ledge/protocol';
import type { GateEnvelope } from './openrigGate.js';
import { cut, safeTag } from '../mobile/push/triggers.js';

/*
 * #162: what the Missions board tells the person beyond its columns (docs/mockups/ledge-openrig-gate-board-flow.html, « La suivre »;
 * D5, D6). A question or a permission is an ask: the island's notices and the push say it at once (notices.ts). Here: a card turning
 * « sans activité » is said once for its `stalledSince`, a delivered card once and quietly, and the day's updates once in the evening, only
 * when there were any. Updates and handoffs are never said one by one. What was said is kept on disk before it is said, so a daemon
 * that restarts (or an envelope OpenRig hands over again after a crash) never says it twice.
 */

/** D6: the evening summary's local hour. */
export const EVENING_HOUR = 18;
const TITLE_MAX = 80;
const BODY_MAX = 120;
/** At most this many ids are kept per list: the board holds a day of cards, far fewer. */
const KEPT_MAX = 2000;

export type BoardEvent =
  | { kind: 'stalled'; card: BoardCard }
  | { kind: 'delivered'; card: BoardCard }
  | { kind: 'evening'; day: string; cards: { id: string; title: string; updates: number }[] };

/** Whether a card may be told: a task without a mission, or a mission that only seats work on, is their own work, not the person's (#217).
 *  It is shown on the board, never told. `asked`: the missions the person asked for through the coordinator or Max; one they opened
 *  themselves has its first request's id, not `mission:<id>`. */
export const told = (c: BoardCard, asked: ReadonlySet<string>): boolean => !c.loose && (!c.id.startsWith('mission:') || asked.has(c.id));

/** What was said, by card: the `stalledSince` said for each, the delivered cards said, and the last evening summarised. */
interface Said { v: 1; stalled: Record<string, string>; delivered: string[]; evening?: string; /** Written by a daemon that has a card per mission. */ missions?: true }

export interface BoardWatchDeps {
  /** The file kept (`~/.ledge/openrig/board-notices.json`); `load`/`save` replace it in tests. */ path?: string;
  load?: () => Promise<string | null>;
  save?: (text: string) => Promise<void>;
  now?: () => number;
}
export interface BoardWatch {
  /** A whole board read (`openrig: 'ok'`): the cards that turned « sans activité » or were delivered since the last read, each once. The first
   *  read ever is a baseline: what was there before Ledge watched is not news. `merged`: the cards that took in others' chains (a
   *  delegation followed), with those chains' ids; what was said of one of them is not said again under the card that took it in. `ended`: the delivered cards
   *  of several chains (#217), with those chains' ids: when each was already said on its own, the card is not news. `asked`: see `told`.
   *  After a daemon that had no card per mission, what only the seats did is the baseline of the missions first seen. */
  read(cards: readonly BoardCard[], merged?: ReadonlyMap<string, readonly string[]>, ended?: ReadonlyMap<string, readonly string[]>, asked?: ReadonlySet<string>): Promise<BoardEvent[]>;
  /** From EVENING_HOUR on, once a local day: the day's update envelopes, by card. Null before the hour, after the summary, or when the day
   *  had none (the day is then marked done all the same). `cardOf` maps a row to its card, `titles` names the cards. */
  evening(journal: readonly GateEnvelope[], cardOf: (qitemId: string) => string | undefined, titles: ReadonlyMap<string, string>): Promise<BoardEvent | null>;
}

const localDay = (t: number): string => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const startOfLocalDay = (t: number): number => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };

function parseSaid(text: string | null): Said | null {
  if (text === null) return null;
  try {
    const j = JSON.parse(text) as Partial<Said>;
    // A stalled time that is not a date is dropped: kept, it would compare false with every later start and silence its card for good.
    const stalled = j.stalled && typeof j.stalled === 'object' ? Object.fromEntries(Object.entries(j.stalled).filter((e): e is [string, string] => typeof e[1] === 'string' && Number.isFinite(Date.parse(e[1])))) : {};
    const delivered = Array.isArray(j.delivered) ? j.delivered.filter((x): x is string => typeof x === 'string') : [];
    return { v: 1, stalled, delivered, ...(typeof j.evening === 'string' ? { evening: j.evening } : {}), ...(j.missions === true ? { missions: true } : {}) };
  } catch { return null; } // unreadable: start again from a baseline rather than say every card at once
}

/** Writes the whole file anew and renames it over the old one, so a crash leaves the old or the new, never half. */
async function saveFile(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.tmp`;
  await writeFile(tmp, text, { mode: 0o600 });
  await renameRetry(tmp, path);
}

export function createBoardWatch(deps: BoardWatchDeps): BoardWatch {
  const now = deps.now ?? Date.now;
  const load = deps.load ?? (() => (deps.path ? readFile(deps.path, 'utf8').catch(() => null) : Promise.resolve(null)));
  const save = deps.save ?? ((text: string) => (deps.path ? saveFile(deps.path, text) : Promise.resolve()));
  let said: Said | undefined;
  /** Whether a file was there: without one, the first read is the baseline. */
  let fresh = false;
  const ensure = async (): Promise<Said> => {
    if (said) return said;
    const got = parseSaid(await load());
    fresh = got === null;
    said = got ?? { v: 1, stalled: {}, delivered: [] };
    return said;
  };
  /** One change at a time, kept before it is told. */
  let tail: Promise<unknown> = Promise.resolve();
  const serial = <T>(f: () => Promise<T>): Promise<T> => { const next = tail.then(f, f); tail = next.catch(() => undefined); return next; };
  const keep = (s: Said) => save(JSON.stringify(s));

  const read: BoardWatch['read'] = (cards, merged, ended, asked = new Set()) => serial(async () => {
    const s = await ensure();
    const baseline = fresh; fresh = false;
    const before = !baseline && !s.missions;
    const events: BoardEvent[] = [];
    const ids = new Set(cards.map(c => c.id));
    const stalled: Record<string, string> = {};
    // A card no longer on the board is forgotten; one still there keeps what was said of it, stalled or not now.
    for (const [id, since] of Object.entries(s.stalled)) if (ids.has(id)) stalled[id] = since;
    // A card that took in another's chain keeps the latest episode said of it: the same holder, the same stall.
    for (const [id, from] of merged ?? []) {
      for (const f of from) {
        const since = s.stalled[f];
        if (ids.has(id) && since && (!stalled[id] || Date.parse(since) > Date.parse(stalled[id]!))) stalled[id] = since;
      }
    }
    // A card back at work is forgotten (a mission reopened by a new request, #217), so its next delivery is told.
    const over = new Set(cards.filter(c => c.column === 'delivered').map(c => c.id));
    const delivered = new Set(s.delivered.filter(id => over.has(id)));
    for (const [id, from] of ended ?? []) if (over.has(id) && (before || from.length) && from.every(f => s.delivered.includes(f))) delivered.add(id);
    for (const c of cards) {
      if (!told(c, asked)) continue;
      // A new episode only when its start is later than the one already said. After a restart the board no longer knows when the
      // holder was last seen working (kept in memory), so the same episode can come back with an earlier start: it is the same.
      const kept = stalled[c.id];
      if (c.kind === 'stalled' && c.stalledSince && (!kept || Date.parse(c.stalledSince) > Date.parse(kept))) {
        stalled[c.id] = c.stalledSince;
        if (!baseline && !(before && c.id.startsWith('mission:'))) events.push({ kind: 'stalled', card: c });
      }
      if (c.kind === 'delivered' && !delivered.has(c.id)) {
        delivered.add(c.id);
        if (!baseline) events.push({ kind: 'delivered', card: c });
      }
    }
    const next: Said = { v: 1, stalled, delivered: [...delivered].slice(-KEPT_MAX), ...(s.evening ? { evening: s.evening } : {}), missions: true };
    const changed = baseline || JSON.stringify(next) !== JSON.stringify(s);
    said = next;
    if (changed) await keep(next);
    return events;
  });

  const evening: BoardWatch['evening'] = (journal, cardOf, titles) => serial(async () => {
    const s = await ensure();
    const t = now(), day = localDay(t);
    if (new Date(t).getHours() < EVENING_HOUR || s.evening === day) return null;
    const from = startOfLocalDay(t);
    // The same news handed over twice (another delivery id after a crash) counts once: by its row and its words.
    const counted = new Set<string>();
    const byCard = new Map<string, number>();
    for (const e of journal) {
      if (e.intent !== 'update') continue;
      const at = Date.parse(e.receivedAt);
      if (!(at >= from && at <= t)) continue;
      for (const r of [e.qitemId, ...(e.items ?? []).map(i => i.qitemId)]) {
        const id = r ? cardOf(r) : undefined;
        if (!id) continue;
        const key = `${r}\n${e.summary}`;
        if (counted.has(key)) continue;
        counted.add(key);
        byCard.set(id, (byCard.get(id) ?? 0) + 1);
      }
    }
    said = { ...s, evening: day };
    await keep(said);
    if (!byCard.size) return null;
    return { kind: 'evening', day, cards: [...byCard].map(([id, updates]) => ({ id, title: titles.get(id) ?? id, updates })).sort((a, b) => b.updates - a.updates || a.title.localeCompare(b.title)) };
  });

  return { read, evening };
}

/**
 * The phone's notification for a board event (French, as the other pushes the daemon writes). « Sans activité » rings; a delivery and the
 * evening summary are quiet (`point`: no new ring over an older one). Each opens the Rigs tab.
 */
export function boardPushPayload(e: BoardEvent, badge: number): PushPayload {
  const b = Math.max(0, Math.min(999, badge));
  if (e.kind === 'stalled') {
    const seat = e.card.holder?.seat ?? 'Ledge';
    return { v: 1, kind: 'request', title: 'Ledge', name: cut(seat, 100), body: cut(`${seat} · Sans activité : ${e.card.title}`, BODY_MAX), url: '/#/rigs', badge: b, tag: safeTag(`board-${e.card.id}`) };
  }
  if (e.kind === 'delivered') {
    return { v: 1, kind: 'point', title: cut('Ledge', TITLE_MAX), body: cut(`Livré : ${e.card.title}`, BODY_MAX), url: '/#/rigs', badge: b, tag: safeTag(`board-${e.card.id}`) };
  }
  const lines = e.cards.map(c => (c.updates > 1 ? `${c.title} (${c.updates})` : c.title)).join(' · ');
  return { v: 1, kind: 'point', title: 'Ledge', body: cut(`Points d'étape du jour : ${lines}`, BODY_MAX), url: '/#/rigs', badge: b, tag: 'board-evening' };
}
