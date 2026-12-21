import { isTauri } from '../tauri/bridge';

/** Ledge Desktop's update as Rust holds it (src-tauri/src/update.rs, `UpdateSnapshot`). The view never calls the updater
 *  plugin: it reads this state and sends check, install and the automatic-check switch. */
export type NativeUpdate = (
  | { state: 'idle' } | { state: 'checking' } | { state: 'upToDate' }
  | { state: 'downloading'; version: string }
  | { state: 'ready'; version: string; notes: string }
  | { state: 'installing'; version: string }
  | { state: 'failed'; during: 'check' | 'install' }
) & { auto: boolean; checkedAt: number | null };

/** The native side of the updater; `null` outside the app (browser, tests), where nothing is ever found. */
export interface UpdateBridge {
  state(): Promise<NativeUpdate>;
  listen(fn: (s: NativeUpdate) => void): Promise<() => void>;
  check(): Promise<void>;
  install(): Promise<void>;
  setAuto(on: boolean): Promise<void>;
}

export async function nativeUpdates(): Promise<UpdateBridge | null> {
  if (!isTauri()) return null;
  const { invoke } = await import('@tauri-apps/api/core');
  const { listen } = await import('@tauri-apps/api/event');
  return {
    state: () => invoke<NativeUpdate>('update_state'),
    async listen(fn) { return listen<NativeUpdate>('update://state', e => fn(e.payload)); },
    check: () => invoke('update_check'),
    install: () => invoke('update_install'),
    setAuto: on => invoke('update_set_auto', { on })
  };
}

export async function appVersion(): Promise<string | null> {
  // The e2e build only (VITE_LEDGE_E2E): Playwright stands in for the app's version, so the daemons' update (#48) runs in the browser.
  if (import.meta.env.VITE_LEDGE_E2E) { const v = (window as unknown as { __ledgeAppVersion?: string }).__ledgeAppVersion; if (v) return v; }
  if (!isTauri()) return null;
  const { getVersion } = await import('@tauri-apps/api/app');
  return getVersion();
}
