import { useEffect, useMemo, useRef } from 'react';
import type { Projects, Session } from '@ledge/protocol';
import { voiceConfigure, voiceLoad, voiceUnload } from '../tauri/bridge';
import { useDictationPrefs } from './prefs';
import { useVoice, useVoiceSettling } from './store';
import type { Accel, ModelId } from './types';

/** How many names the engine is told about: its prompt has little room, and the newest sessions are the ones spoken of. */
export const NAMES_MAX = 50;

/**
 * Sessions' nicknames and names (most recent first), then project names, each once, so the engine spells them as the person does.
 * A session's title or topic is left out: it is a whole sentence, and Whisper borrows the words of its prompt, writing
 * « Assure-toi que la scène rigue » for « Ajoute un test pour la file OpenRig » when a title began « Assure-toi que ».
 */
export function dictationNames(sessions: readonly Session[], projects: Projects | null): string[] {
  const names = sessions
    .filter(s => !s.archivedAt)
    .sort((a, b) => Date.parse(b.lastActivityAt) - Date.parse(a.lastActivityAt))
    .flatMap(s => [s.label ?? '', s.name].map(n => n.trim()));
  const all = [...names, ...(projects?.projects ?? []).map(p => p.name.trim())];
  return [...new Set(all.filter(Boolean))].slice(0, NAMES_MAX);
}

/**
 * Keeps the Rust engine's config in step with the prefs: nothing runs while dictation is off. Renders nothing; mounted once.
 *
 * The shell switches models by itself when the download of the other one ends (it loads it, deletes the old file and rewrites its
 * own config), so the prefs follow what the shell loaded rather than fight it, and no reload is asked for what is already loaded.
 */
export function VoiceSync({ sessions, projects }: { sessions: readonly Session[]; projects: Projects | null }): null {
  const { prefs, setPrefs } = useDictationPrefs();
  const { status } = useVoice();
  const { settling, settled } = useVoiceSettling();
  const { enabled, model, accel, lang, deviceId, vocabulary } = prefs;
  // A string key: the lists are rebuilt on every render of the app, and only a change of content is worth sending.
  const namesKey = useMemo(() => JSON.stringify(dictationNames(sessions, projects)), [sessions, projects]);
  const vocabularyKey = JSON.stringify(vocabulary);
  const loadedAs = useRef<{ model: ModelId; accel: Accel } | null>(null);
  // After a stop the page's last status still says « loaded », which no longer holds.
  const statusStale = useRef(false);
  const handledSettle = useRef(settled);

  // A finished download ends in a status read: if the shell loaded another model meanwhile, that is the model now.
  useEffect(() => {
    if (settled === handledSettle.current) return;
    handledSettle.current = settled;
    if (status?.loaded && status.loaded !== model) setPrefs({ model: status.loaded });
  }, [settled, status, model, setPrefs]);

  // The render between the status read and the prefs following it must not send the old model back to the shell.
  const adopting = settled !== handledSettle.current && !!status?.loaded && status.loaded !== model;
  useEffect(() => {
    if (!enabled || settling || adopting) return;
    voiceConfigure({ model, accel, lang, deviceId, vocabulary: JSON.parse(vocabularyKey) as string[], names: JSON.parse(namesKey) as string[] });
  }, [enabled, settling, adopting, model, accel, lang, deviceId, vocabularyKey, namesKey]);

  const hasModel = status?.models[model] === true;
  const loaded = status?.loaded ?? null;
  const available = status?.available === true;
  useEffect(() => {
    if (!enabled) {
      if (loadedAs.current) { void voiceUnload(); statusStale.current = true; }
      loadedAs.current = null;
      return;
    }
    // The model file may not be there yet: Settings downloads it, and the status read after `done` brings us back here.
    if (!available || !hasModel || settling) return;
    const prev = loadedAs.current;
    if (prev && prev.model === model && prev.accel === accel) return;
    // What the shell already holds is not reloaded: its own switch, or an engine loaded before this window mounted.
    const alreadyThere = !statusStale.current && loaded === model && (!prev || prev.accel === accel);
    loadedAs.current = { model, accel };
    if (alreadyThere) return;
    statusStale.current = false;
    voiceLoad();
  }, [enabled, available, hasModel, settling, model, accel, loaded]);

  return null;
}
