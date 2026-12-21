import type { WhatsUpItem, WhatsUpRelease } from './manifest';

/**
 * The « What's up ? » page's playback, without a DOM (mockup docs/mockups/ledge-whats-up.html, states 1 to 5): which clip is in
 * front, whether it plays, which ones were seen (their green check) and which ones do not play (state 5). The page plays the video
 * the state says and sends back what the video did (`ended`, `error`).
 */

/** One clip of the page, its release's version beside it: the releases come newest first, each in its own order (D4). */
export interface Clip { version: string; item: WhatsUpItem }
export const clipsOf = (releases: readonly WhatsUpRelease[]): Clip[] => releases.flatMap(r => r.items.map(item => ({ version: r.version, item })));

export interface PlayerState {
  index: number;
  count: number;
  playing: boolean;
  /** The clip in front played to its end and stays on its last frame: the play button replays it. */
  ended: boolean;
  /** The clips left for another (the list's green check), the one in front aside. */
  seen: readonly number[];
  /** The clips whose video did not play (missing, codec refused): their poster or the message, and no play button. */
  broken: readonly number[];
}

export type PlayerEvent =
  | { type: 'go'; index: number }
  | { type: 'next' }
  | { type: 'prev' }
  | { type: 'toggle' }
  | { type: 'pause' }
  /** The video reached its end: the next clip follows (D3); the last one stays on its last frame. */
  | { type: 'ended' }
  | { type: 'error' };

/** The first clip plays on its own, muted (state 1). */
export const startPlayer = (count: number): PlayerState => ({ index: 0, count, playing: count > 0, ended: false, seen: [], broken: [] });

const add = (xs: readonly number[], x: number) => (xs.includes(x) ? xs : [...xs, x]);

export function stepPlayer(s: PlayerState, e: PlayerEvent): PlayerState {
  const go = (k: number): PlayerState => (k < 0 || k >= s.count || k === s.index ? s
    : { ...s, seen: add(s.seen, s.index), index: k, playing: !s.broken.includes(k), ended: false });
  switch (e.type) {
    case 'go': return go(e.index);
    case 'next': return go(s.index + 1);
    case 'prev': return go(s.index - 1);
    case 'toggle':
      if (s.broken.includes(s.index)) return s;
      return s.ended ? { ...s, playing: true, ended: false } : { ...s, playing: !s.playing };
    case 'pause': return s.playing ? { ...s, playing: false } : s;
    case 'ended':
      if (s.index < s.count - 1) return go(s.index + 1);
      return { ...s, playing: false, ended: true };
    case 'error': return { ...s, playing: false, ended: false, broken: add(s.broken, s.index) };
  }
}

/** The footer's buttons (states 1 to 3): one clip, « Fermer » alone; the last, « Terminer » and no « Passer »; otherwise
 *  « Passer » and « Suivant », with « Précédente » from the second on. */
export interface PlayerFooter { single: boolean; prev: boolean; skip: boolean; primary: 'next' | 'finish' | 'close' }
export function footerOf(s: PlayerState): PlayerFooter {
  if (s.count <= 1) return { single: true, prev: false, skip: false, primary: 'close' };
  const last = s.index === s.count - 1;
  return { single: false, prev: s.index > 0, skip: !last, primary: last ? 'finish' : 'next' };
}

/** m:ss, as the list and the time under the clip show a duration. */
export const clock = (seconds: number): string => {
  const s = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/** D7: the manifest's English when the app is in English and it has some, its French otherwise. */
export const itemText = (item: WhatsUpItem, lang: string): { title: string; text: string } =>
  lang === 'en' && item.en ? item.en : { title: item.title, text: item.text };
