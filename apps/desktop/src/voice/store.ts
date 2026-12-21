import { useEffect, useSyncExternalStore } from 'react';
import { onVoice, voiceDownload, voiceStatus } from '../tauri/bridge';
import type { VoiceDownload, VoiceError, VoicePhase, VoiceStatus } from './types';

export interface VoiceSnapshot {
  status: VoiceStatus | null;
  phase: VoicePhase;
  error?: VoiceError;
  level: number;
  download: VoiceDownload | null;
  /** True from a download's `done` until the status read that follows it lands: the shell may be switching models meanwhile. */
  settling: boolean;
  /** Counts the status reads that followed a finished download; VoiceSync adopts the shell's loaded model once per count. */
  settled: number;
}

const INITIAL: VoiceSnapshot = { status: null, phase: 'idle', level: 0, download: null, settling: false, settled: 0 };
let snap: VoiceSnapshot = INITIAL;
const listeners = new Set<() => void>();
const set = (patch: Partial<VoiceSnapshot>) => { snap = { ...snap, ...patch }; listeners.forEach(l => l()); };

/** Reads the shell's truth (model files, loaded model, download). A failed read keeps what the page already knows. */
export async function refreshVoice(): Promise<void> {
  const status = await voiceStatus();
  set({ status, download: status?.download ?? null });
}

/** A finished download ends in a status read: the shell loads a switched-to model and drops the old one by itself, and a cancel emits nothing at all. */
async function refreshAfterDownload(): Promise<void> {
  await refreshVoice();
  set({ settling: false, settled: snap.settled + 1 });
}

/** Cancels the running download, then reads the status, as the shell emits no event for a cancel. Resolves to the shell's refusal text, if any. */
export async function cancelVoiceDownload(): Promise<string | null> {
  const refusal = await voiceDownload('cancel');
  await refreshVoice();
  return refusal;
}

let users = 0;
let stop: (() => void) | null = null;

function start(): void {
  const offs = [
    onVoice('state', e => {
      const wasLoading = snap.phase === 'loading';
      set({ phase: e.phase, ...(e.error ? { error: e.error } : { error: undefined }) });
      // The model finished loading (or failed to): the shell's loaded model changed with it.
      if (wasLoading && e.phase !== 'loading') void refreshVoice();
    }),
    onVoice('level', e => set({ level: e.rms })),
    onVoice('download', d => {
      set({ download: d, ...(d.state === 'done' ? { settling: true } : {}) });
      if (d.state === 'done') void refreshAfterDownload();
      else if (d.state === 'error') void refreshVoice();
    }),
  ];
  stop = () => offs.forEach(off => off());
  void refreshVoice();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => { listeners.delete(l); };
};

/** The dictation status of this window: one shell subscription however many components read it. */
export function useVoice(): { status: VoiceStatus | null; phase: VoicePhase; error?: VoiceError; level: number; download: VoiceDownload | null; refresh(): void } {
  useEffect(() => {
    if (users++ === 0) start();
    return () => { if (--users === 0) { stop?.(); stop = null; } };
  }, []);
  const s = useSyncExternalStore(subscribe, () => snap, () => snap);
  return { status: s.status, phase: s.phase, ...(s.error ? { error: s.error } : {}), level: s.level, download: s.download, refresh: () => { void refreshVoice(); } };
}

/** What VoiceSync needs beyond `useVoice`: the settling marks around a finished download. */
export function useVoiceSettling(): { settling: boolean; settled: number } {
  const s = useSyncExternalStore(subscribe, () => snap, () => snap);
  return { settling: s.settling, settled: s.settled };
}

/** Test hook: back to the state of a fresh window. */
export function resetVoiceStoreForTests(): void {
  stop?.(); stop = null; users = 0; snap = INITIAL;
}
