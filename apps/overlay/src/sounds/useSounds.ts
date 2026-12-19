import { useRef } from 'react';
import { foregroundIsTerminal } from '../tauri/bridge';
import { decideSound } from './decide';
import type { SoundPlayer } from './player';
import { VOLUME_GAIN, useSoundPrefs } from './preferences';

/**
 * The island's own sounds: only the tick of an answer given on it, under Desktop's sound settings. The cues of session
 * changes and of a lost daemon are Desktop's (apps/desktop/src/notify/useAlerts.ts), which runs in the same app whether
 * the island shows or not: played here too, each would sound twice, and a hidden island would still be heard.
 */
export function useSounds(o: { player: SoundPlayer; dnd: boolean; visible: boolean; terminalInFront?: () => Promise<boolean> }) {
  const { finished, sounds } = useSoundPrefs();
  const live = useRef({ player: o.player, dnd: o.dnd, visible: o.visible, finished, sounds, check: o.terminalInFront ?? foregroundIsTerminal });
  live.current = { player: o.player, dnd: o.dnd, visible: o.visible, finished, sounds, check: o.terminalInFront ?? foregroundIsTerminal };

  const user = (cue: 'accept' | 'deny') => {
    const l = live.current;
    if (!l.visible) return;
    const d = decideSound({ cue, sounds: l.sounds, finished: l.finished, dnd: l.dnd, terminalInFront: false, lastPlayedAt: null, connectedAt: null, now: Date.now() });
    if (d.play) l.player.play(cue, d.gain);
  };
  return {
    user,
    /** The settings' Test button: the question cue, through the volume only (no DND, category or terminal cut). */
    test: () => { const l = live.current; l.player.play('question', VOLUME_GAIN[l.sounds.volume]); }
  };
}
