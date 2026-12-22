import { useSyncExternalStore } from 'react';
import type { Accel, ModelId, VoiceLang } from './types';

export interface DictationPrefs {
  enabled: boolean;
  model: ModelId;
  accel: Accel;
  holdKey: string;
  clickMode: 'toggle' | 'hold';
  lang: VoiceLang;
  deviceId: string | null;
  sendOnRelease: boolean;
  vocabulary: string[];
  /** The « Dictée » first-run card was shown, so it does not come back. */
  seen: boolean;
}

export const DEFAULT_DICTATION: DictationPrefs = {
  enabled: false, model: 'turbo', accel: 'gpu', holdKey: 'Ctrl+Space', clickMode: 'toggle', lang: 'auto',
  deviceId: null, sendOnRelease: false, vocabulary: [], seen: false,
};

const KEY = 'ledge.dictation';

const isOneOf = <T extends string>(v: unknown, all: readonly T[]): v is T => typeof v === 'string' && (all as readonly string[]).includes(v);

/** Reads the stored prefs field by field: a missing, unknown or wrongly typed value falls back to its default, so an old or hand-edited file never breaks dictation. */
export function loadDictationPrefs(): DictationPrefs {
  let raw: unknown;
  try { raw = JSON.parse(localStorage.getItem(KEY) ?? 'null'); } catch { raw = null; }
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_DICTATION;
  return {
    enabled: typeof o.enabled === 'boolean' ? o.enabled : d.enabled,
    model: isOneOf(o.model, ['turbo', 'small']) ? o.model : d.model,
    accel: isOneOf(o.accel, ['gpu', 'cpu']) ? o.accel : d.accel,
    holdKey: typeof o.holdKey === 'string' && o.holdKey ? o.holdKey : d.holdKey,
    clickMode: isOneOf(o.clickMode, ['toggle', 'hold']) ? o.clickMode : d.clickMode,
    lang: isOneOf(o.lang, ['auto', 'fr', 'en']) ? o.lang : d.lang,
    deviceId: typeof o.deviceId === 'string' ? o.deviceId : d.deviceId,
    sendOnRelease: typeof o.sendOnRelease === 'boolean' ? o.sendOnRelease : d.sendOnRelease,
    vocabulary: Array.isArray(o.vocabulary) ? o.vocabulary.filter((w): w is string => typeof w === 'string') : [],
    seen: typeof o.seen === 'boolean' ? o.seen : d.seen,
  };
}

// One snapshot object shared by every hook in the window: useSyncExternalStore needs a stable reference between changes.
let current = loadDictationPrefs();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach(l => l());
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const snapshot = () => current;

export function setDictationPrefs(patch: Partial<DictationPrefs>): void {
  current = { ...current, ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(current)); } catch { /* storage unavailable: the in-memory value still applies */ }
  emit();
}

export function useDictationPrefs(): { prefs: DictationPrefs; setPrefs(patch: Partial<DictationPrefs>): void } {
  return { prefs: useSyncExternalStore(subscribe, snapshot, snapshot), setPrefs: setDictationPrefs };
}

/** Another window (the notch) writing the same key only reaches this one as a `storage` event. */
if (typeof window !== 'undefined') {
  window.addEventListener('storage', e => {
    if (e.key !== KEY) return;
    current = loadDictationPrefs();
    emit();
  });
}

/** Test hook: the next read reloads from storage. */
export function resetDictationPrefsForTests(): void { current = loadDictationPrefs(); emit(); }
