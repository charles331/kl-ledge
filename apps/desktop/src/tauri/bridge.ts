/**
 * What Desktop asks of the native shell (same command and event names as the overlay's bridge). Outside Tauri every
 * call is a no-op or a DOM fallback.
 *   focus_terminal { title }           bring the matching terminal window forward (true when found)
 *   open_terminal { title, command }   open a Windows Terminal tab running `command` in WSL (true once spawned)
 *   open_url { url }                   open a web URL in the default browser
 *   daemon_token                       the per-user daemon token read from WSL: { kind: 'token', token } | { kind: 'absent', user?, distro? } | { kind: 'unavailable' }
 *   get_autostart / set_autostart { on }   launch at login (null: not offered)
 *   foreground_is_terminal             whether a terminal window is in front (sounds: « only when the terminal is behind »)
 *   set_tray_labels { open, newSession, dnd, quit }   tray entries in the app's language
 *   voice_status / voice_probe { model } / voice_configure { config } / voice_load / voice_unload / voice_start / voice_stop / voice_cancel / voice_devices / voice_meter { on }   local dictation (Whisper, on this PC)
 *   voice_meter, voice_download_start and voice_model_delete resolve to Rust's refusal text (or null), as they emit no event for it
 *   voice_download_start { model } / voice_download_pause / voice_download_cancel / voice_model_delete { model } / open_mic_privacy   the model file and the microphone privacy page
 *   events `ledge://voice-state|level|partial|final|download`   dictation progress, level meter, partial and final text, model download
 *   plugin notification                Windows toasts (spec §10)
 *   event `ledge://tray` { action }    tray menu action
 *   take_open_target / event `ledge://open`   what the island asked to open (`--open`), taken once
 *   pty_open { argv, cols, rows, onData, onExit } → id   a pseudo-terminal running argv; bytes stream back on onData, the exit code on onExit
 *   pty_write { id, data } / pty_resize { id, cols, rows } / pty_close { id }   ids start at 0: never test one for truthiness
 *   window minimize / toggleMaximize / close / isMaximized / onResized   the title bar's buttons (decorations are off)
 *   editors_available → { cursor, vscode, zed }    the editors installed on this PC (« Ouvrir dans… », lot 11)
 *   open_in_editor { editor, path, ssh? } → EditorOutcome   opens a WSL folder, or one on the machine Windows reaches as `ssh`
 *   native_info → { mode: 'native' | 'wsl', port }   how this Desktop reaches its daemon (native: Windows without WSL)
 *   native_daemon_state / event `ledge://native-daemon` → NativeDaemonState | null   the daemon Desktop runs on this PC (native only)
 *   native_daemon_restart   start it now rather than at its next try
 *   (the interface agreed for lot 3: shared-docs windows-native/lot3-interface.md)
 */
import { listen } from '@tauri-apps/api/event';
import type { NativeShell, PtyEvents, PtyHandle } from '../term/backend';
import type { DeviceInfo, ModelId, VoiceConfig, VoiceDownload, VoiceFinal, VoicePartial, VoiceProbe, VoiceStateEvent, VoiceStatus } from '../voice/types';
import type { ShellsAvailable } from '../term/shells';
import { createTokenSource, type TokenRead, type TokenSource } from '@ledge/fleet';
import { parseNativeDaemonState, parseNativeInfo, WSL_MODE, type NativeDaemonState, type NativeInfo } from '../native/state';

export const isTauri = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
export const TRAY_EVENT = 'ledge://tray';
export const OPEN_EVENT = 'ledge://open';
export type TrayAction = 'open' | 'new' | 'dnd';

let core: Promise<typeof import('@tauri-apps/api/core')> | null = null;
const invoke = async <T>(cmd: string, args?: Record<string, unknown>): Promise<T> => {
  core ??= import('@tauri-apps/api/core');
  return (await core).invoke<T>(cmd, args);
};

/** The daemon token this window presents: one source per window, so the client and the notice share the reads. Inside Tauri
 *  it asks the shell (`daemon_token`); in a browser it is `VITE_LEDGE_TOKEN` when set, else none (tokenless, as dev, demo and e2e). */
let tokenSource: TokenSource | undefined;
export function daemonTokenSource(): TokenSource | undefined {
  if (tokenSource) return tokenSource;
  if (isTauri()) return (tokenSource = createTokenSource(() => invoke<TokenRead>('daemon_token')));
  const fixed = (import.meta.env.DEV ? import.meta.env.VITE_LEDGE_TOKEN : undefined) as string | undefined; // dev only: a release build never inlines a token
  if (fixed) return (tokenSource = createTokenSource(async () => ({ kind: 'token', token: fixed })));
  return undefined;
}

/** How this Desktop reaches its daemon, asked once at boot; WSL mode outside Tauri or when the shell cannot say. */
export async function askNativeInfo(): Promise<NativeInfo> {
  if (!isTauri()) return parseNativeInfo(fakeNative().__ledgeNative ?? null);
  return invoke<unknown>('native_info').then(parseNativeInfo, () => WSL_MODE);
}

export const NATIVE_DAEMON_EVENT = 'ledge://native-daemon';

/** The e2e build's stand-ins outside Tauri: `__ledgeNative` is native_info's answer, `__ledgeNativeDaemon` the supervisor's
 *  state, `__ledgeNativeEmit` is set to push a new one, and `__ledgeNativeRestarts` counts « Relancer maintenant ». */
type FakeNative = { __ledgeNative?: unknown; __ledgeNativeDaemon?: unknown; __ledgeNativeEmit?: (raw: unknown) => void; __ledgeNativeRestarts?: number };
const fakeNative = () => window as unknown as FakeNative;

/** The daemon Desktop runs on this PC, now and at each change; `null` in WSL mode, outside Tauri, and until the supervisor's
 *  first check. The event is listened to before the state is read, so no change falls between the two. Returns the unsubscribe. */
export function watchNativeDaemon(on: (state: NativeDaemonState | null) => void): () => void {
  if (!isTauri()) {
    const w = fakeNative();
    w.__ledgeNativeEmit = raw => on(parseNativeDaemonState(raw));
    on(parseNativeDaemonState(w.__ledgeNativeDaemon ?? null));
    return () => { if (w.__ledgeNativeEmit) delete w.__ledgeNativeEmit; };
  }
  let live = true;
  const off = listen<unknown>(NATIVE_DAEMON_EVENT, e => { if (live) on(parseNativeDaemonState(e.payload)); });
  void off.then(() => invoke<unknown>('native_daemon_state')).then(raw => { if (live) on(parseNativeDaemonState(raw)); }, () => {});
  return () => { live = false; void off.then(f => f(), () => {}); };
}

/** « Relancer maintenant »: the supervisor starts the daemon now rather than at its next try. */
export function restartNativeDaemon(): void {
  if (!isTauri()) { const w = fakeNative(); w.__ledgeNativeRestarts = (w.__ledgeNativeRestarts ?? 0) + 1; return; }
  void invoke('native_daemon_restart').catch(() => {});
}

/** Brings the terminal window whose title matches `title` forward; true when one was found (always false in the browser). */
export async function focusTerminal(title: string): Promise<boolean> {
  if (!isTauri()) return false;
  return invoke<boolean>('focus_terminal', { title }).catch(() => false);
}

/** Whether local dictation can be asked of the shell: only inside Ledge Desktop (the shell says if the build has an engine). */
export const voiceAvailable = (): boolean => isTauri();

/** Events the shell emits as `ledge://voice-<key>`. */
export interface VoiceEvents {
  state: VoiceStateEvent;
  level: { rms: number };
  partial: VoicePartial;
  final: VoiceFinal;
  download: VoiceDownload;
  /** The meter reopened by a change of microphone, once the config carrying it reached the shell: `null` when it hears, else
   *  what `voiceMeter` would have refused with. */
  meter: { refusal: string | null };
}

export async function voiceStatus(): Promise<VoiceStatus | null> {
  if (!isTauri()) return null;
  return invoke<VoiceStatus>('voice_status').catch(() => null);
}

export async function voiceProbe(model: ModelId): Promise<VoiceProbe | null> {
  if (!isTauri()) return null;
  return invoke<VoiceProbe>('voice_probe', { model }).catch(() => null);
}

/** Mirrors the dictation prefs to Rust. */
export function voiceConfigure(config: VoiceConfig): void {
  if (!isTauri()) return;
  void invoke('voice_configure', { config }).catch(() => {});
}

/** Loads the model; progress and failures come back as `state` events. */
export function voiceLoad(): void {
  if (!isTauri()) return;
  void invoke('voice_load').catch(() => {});
}

/** Unloads the model; resolves once the shell has let go of it (Settings waits for that before deleting the file). */
export async function voiceUnload(): Promise<void> {
  if (!isTauri()) return;
  await invoke('voice_unload').catch(() => {});
}

/** Starts a dictation; resolves to the session id its events carry, or null when the shell refused (an error event says why). */
export async function voiceStart(): Promise<number | null> {
  if (!isTauri()) return null;
  return invoke<number | null>('voice_start').catch(() => null);
}

export function voiceStop(): void {
  if (!isTauri()) return;
  void invoke('voice_stop').catch(() => {});
}

export function voiceCancel(): void {
  if (!isTauri()) return;
  void invoke('voice_cancel').catch(() => {});
}

export async function voiceDevices(): Promise<DeviceInfo[]> {
  if (!isTauri()) return [];
  return invoke<DeviceInfo[]>('voice_devices').catch(() => []);
}

/** The text Rust refused with (a rejected invoke arrives as a string), or `null` on success and outside Tauri. */
const refusal = (e: unknown): string => (typeof e === 'string' ? e : e instanceof Error ? e.message : String(e));

/** Turns the level meter on or off (the settings' microphone test). Resolves to why it refused (`mic-blocked`, `no-device`,
 *  `dictation is off`, `mic-error: <detail>` for a microphone that exists but did not open; no state event follows), `null` when
 *  it worked. */
export async function voiceMeter(on: boolean): Promise<string | null> {
  if (!isTauri()) return null;
  return invoke('voice_meter', { on }).then(() => null, refusal);
}

/** Opens Windows' microphone privacy settings. */
export function openMicPrivacy(): void {
  if (!isTauri()) return;
  void invoke('open_mic_privacy').catch(() => {});
}

/** Starts, pauses or cancels the model download; a cancel emits no event, so the caller refreshes `voiceStatus`. Resolves to
 *  why Rust refused (`another download is running`), `null` otherwise. */
export async function voiceDownload(action: 'start' | 'pause' | 'cancel', model?: ModelId): Promise<string | null> {
  if (!isTauri()) return null;
  if (action === 'start') return model ? invoke('voice_download_start', { model }).then(() => null, refusal) : null;
  return invoke(action === 'pause' ? 'voice_download_pause' : 'voice_download_cancel').then(() => null, refusal);
}

/** Deletes a downloaded model; resolves to why Rust refused, `null` on success. */
export async function voiceDeleteModel(model: ModelId): Promise<string | null> {
  if (!isTauri()) return null;
  return invoke('voice_model_delete', { model }).then(() => null, refusal);
}

/** A dictation event. Never fires outside Tauri; the returned function stops listening, even before the listener is ready. */
export function onVoice<K extends keyof VoiceEvents>(event: K, cb: (payload: VoiceEvents[K]) => void): () => void {
  if (!isTauri()) return () => {};
  let off = () => {}; let disposed = false;
  void listen<VoiceEvents[K]>(`ledge://voice-${event}`, e => { if (!disposed) cb(e.payload); }).then(un => {
    off = un;
    if (disposed) un();
  }).catch(() => {});
  return () => { disposed = true; off(); };
}

/** Opens a new Windows Terminal tab titled `title` running `command` inside WSL. True once the tab was spawned. */
export async function openTerminal(title: string, command: string[]): Promise<boolean> {
  if (!isTauri()) return false;
  return invoke<boolean>('open_terminal', { title, command }).catch(() => false);
}

/** Opens a web URL in the default browser (a new tab in the browser). Anything but http(s) is ignored. */
export function openUrl(url: string): void {
  if (!/^https?:\/\//i.test(url)) return;
  if (isTauri()) { void invoke('open_url', { url }).catch(() => {}); return; }
  window.open(url, '_blank', 'noopener');
}

/** `openUrl` that says how it went (ouvrir les maquettes, card 6's toast): null once the browser was asked, else Windows' reason.
 *  Out of Tauri (tests, `vite dev`), `window.__ledgeOpenUrl` answers when a test set it. */
export async function openUrlChecked(url: string): Promise<string | null> {
  if (!/^https?:\/\//i.test(url)) return 'not a web url';
  if (!isTauri()) {
    const fake = (window as unknown as { __ledgeOpenUrl?: (url: string) => string | null }).__ledgeOpenUrl;
    if (fake) return fake(url);
    window.open(url, '_blank', 'noopener');
    return null;
  }
  return invoke('open_url', { url }).then(() => null, (e: unknown) => (typeof e === 'string' && e ? e : 'failed'));
}

/** Opens a WSL folder in the Windows Explorer (« Ouvrir le dossier », card 5): null once it started, else `path`, `distro` or
 *  `spawn`. Out of Tauri, `window.__ledgeOpenFolder` answers when a test set it, else `spawn`. */
export async function openFolder(path: string): Promise<string | null> {
  if (!isTauri()) {
    const fake = (window as unknown as { __ledgeOpenFolder?: (path: string) => string | null }).__ledgeOpenFolder;
    return fake ? fake(path) : 'spawn';
  }
  return invoke('open_folder', { path }).then(() => null, (e: unknown) => (typeof e === 'string' && e ? e : 'spawn'));
}

/** A path on this PC's daemon as Windows opens it: `/home/x` → `\\wsl.localhost\<distro>\home\x`. The path itself when it has no such
 *  form (already a Windows path, a relative one), when WSL gave no distribution name, or out of Tauri (`window.__ledgeWindowsPath` answers
 *  when a test set it). */
export async function windowsPath(path: string): Promise<string> {
  if (!isTauri()) return (window as unknown as { __ledgeWindowsPath?: (path: string) => string }).__ledgeWindowsPath?.(path) ?? path;
  return invoke<string | null>('windows_path', { path }).then(p => p ?? path, () => path);
}

/** Whether Ledge launches at Windows login. `null` when it is not offered (browser, `tauri dev`). */
export async function getAutostart(): Promise<boolean | null> {
  if (!isTauri()) return null;
  return invoke<boolean | null>('get_autostart').catch(() => null);
}

/** Turns launch at login on or off; resolves to the state Windows reports afterwards (`null`: not offered or failed). */
export async function setAutostart(on: boolean): Promise<boolean | null> {
  if (!isTauri()) return null;
  return invoke<boolean | null>('set_autostart', { on }).catch(() => null);
}

/** A tray menu action. Never fires outside Tauri. */
export function onTrayAction(fn: (action: TrayAction) => void): () => void {
  if (!isTauri()) return () => {};
  let off = () => {}; let disposed = false;
  void listen<{ action: TrayAction }>(TRAY_EVENT, e => { if (!disposed) fn(e.payload.action); }).then(un => {
    off = un;
    if (disposed) un();
  }).catch(() => {});
  return () => { disposed = true; off(); };
}

/** Whether a terminal window is in front; false outside Tauri or when the shell cannot tell. */
export async function foregroundIsTerminal(): Promise<boolean> {
  if (!isTauri()) return false;
  return invoke<boolean>('foreground_is_terminal').catch(() => false);
}

/** The tray entries, in the app's language (main.rs builds them in French until the first call). */
export interface TrayLabels { open: string; newSession: string; dnd: string; quit: string }
export function setTrayLabels(labels: TrayLabels): void {
  if (!isTauri()) return;
  void invoke('set_tray_labels', { open: labels.open, newSession: labels.newSession, dnd: labels.dnd, quit: labels.quit }).catch(() => {});
}

/** A Windows toast (spec §10); permission is asked once. False when refused, failed or outside Tauri. The click is not handled. */
export async function showToast(title: string, body: string): Promise<boolean> {
  if (!isTauri()) return false;
  try {
    const n = await import('@tauri-apps/plugin-notification');
    const granted = (await n.isPermissionGranted()) || (await n.requestPermission()) === 'granted';
    if (!granted) return false;
    n.sendNotification({ title, body });
    return true;
  } catch { return false; }
}

/** What the island asks to open (« Open in Ledge »), as its raw JSON: the one waiting at start, then each one the shell
 *  receives. Never fires outside Tauri. */
export function onOpenTarget(fn: (raw: string) => void): () => void {
  if (!isTauri()) return () => {};
  let off = () => {}; let disposed = false;
  const take = () => { void invoke<string | null>('take_open_target').then(raw => { if (raw && !disposed) fn(raw); }, () => {}); };
  void listen(OPEN_EVENT, take).then(un => { if (disposed) un(); else off = un; });
  take();
  return () => { disposed = true; off(); };
}

/** A pseudo-terminal running `argv` in the shell, or null when it refuses to start or outside Tauri. After `close()` no
 *  more output reaches `on.data`. */
export async function openPty(argv: string[], size: { cols: number; rows: number }, on: PtyEvents, native?: NativeShell): Promise<PtyHandle | null> {
  if (!isTauri()) return null;
  try {
    core ??= import('@tauri-apps/api/core');
    const { Channel, invoke: call } = await core;
    let disposed = false;
    const onData = new Channel<ArrayBuffer>(); const onExit = new Channel<number | null>();
    onData.onmessage = buf => { if (!disposed) on.data(new Uint8Array(buf)); };
    onExit.onmessage = code => { if (!disposed) on.exit(code); };
    const id = await call<number>('pty_open', { argv, cols: size.cols, rows: size.rows, onData, onExit, native: native ?? null });
    const quiet = (cmd: string, args: Record<string, unknown>) => { void call(cmd, args).catch(() => {}); };
    return {
      write: data => quiet('pty_write', { id, data }),
      resize: (cols, rows) => quiet('pty_resize', { id, cols, rows }),
      close: () => { if (disposed) return; disposed = true; quiet('pty_close', { id }); },
    };
  } catch { return null; }
}

/** What the machine can open in the bottom panel: WSL's default distro ("" when wsl.exe did not answer), and the native
 *  shells found. Outside Tauri: nothing, or the e2e build's `window.__ledgeShells`. */
export async function shellsAvailable(): Promise<ShellsAvailable> {
  const none: ShellsAvailable = { wsl: null, powershell: false, cmd: false, gitBash: false };
  if (!isTauri()) return (window as unknown as { __ledgeShells?: ShellsAvailable }).__ledgeShells ?? none;
  try {
    core ??= import('@tauri-apps/api/core');
    return { ...none, ...await (await core).invoke<ShellsAvailable>('shells_available') };
  } catch { return none; }
}

/** « Ouvrir dans… » (lot 11): the editors the setting offers, as the page and the native side name them. */
export type EditorId = 'cursor' | 'vscode' | 'zed';
export type EditorsInstalled = Record<EditorId, boolean>;
/** What opening a folder in an editor did: opened (nothing to show), not installed, Zed asked for a WSL folder, or failed. */
export type EditorOutcome = { kind: 'opened' } | { kind: 'missing' } | { kind: 'zedWsl' } | { kind: 'failed'; reason: 'exe' | 'distro' | 'path' };

/** The editors installed on this PC; null until known, and outside Tauri (nothing to say then). */
export async function editorsAvailable(): Promise<EditorsInstalled | null> {
  if (!isTauri()) return (window as unknown as { __ledgeEditors?: EditorsInstalled }).__ledgeEditors ?? null;
  try {
    core ??= import('@tauri-apps/api/core');
    return await (await core).invoke<EditorsInstalled>('editors_available');
  } catch { return null; }
}

/** Opens `path` in `editor`: in WSL, or on the machine Windows reaches as `ssh` (its alias). A failed call is « the program
 *  won't start »; outside Tauri the e2e build's `window.__ledgeOpenInEditor` answers (it records the call). */
export async function openInEditor(editor: EditorId, path: string, ssh?: string): Promise<EditorOutcome> {
  const args = { editor, path, ...(ssh !== undefined && { ssh }) };
  if (!isTauri()) {
    const fake = (window as unknown as { __ledgeOpenInEditor?: (a: typeof args) => EditorOutcome }).__ledgeOpenInEditor;
    return fake ? fake(args) : { kind: 'failed', reason: 'exe' };
  }
  try {
    core ??= import('@tauri-apps/api/core');
    return await (await core).invoke<EditorOutcome>('open_in_editor', args);
  } catch { return { kind: 'failed', reason: 'exe' }; }
}

/** The title bar's window buttons (the native bar is off: `decorations: false`). Without Tauri they do nothing. `label`
 *  names another window than the page's own: a detached IDE window (lot 9), a popout of this same page, whose own
 *  `getCurrentWindow()` would be the main one. */
async function appWindow(label?: string) {
  if (label) { const w = await (await import('@tauri-apps/api/webviewWindow')).WebviewWindow.getByLabel(label); if (!w) throw new Error(`no window ${label}`); return w; }
  return (await import('@tauri-apps/api/window')).getCurrentWindow();
}
export function minimizeWindow(label?: string): void { if (isTauri()) void appWindow(label).then(w => w.minimize()).catch(() => {}); }
/** Outside Tauri, the e2e build's `window.__ledgeWindowCall` records what a window bar asked (nothing happens otherwise). */
const fakeWindowCall = (op: 'drag' | 'maximize', label: string | undefined) => (window as unknown as { __ledgeWindowCall?: (op: string, label?: string) => void }).__ledgeWindowCall?.(op, label);
export function toggleMaximizeWindow(label?: string): void { if (isTauri()) void appWindow(label).then(w => w.toggleMaximize()).catch(() => {}); else fakeWindowCall('maximize', label); }
/** Moves the window with the pointer held (a press on its bar). For a detached IDE window (`label`), called from the main page:
 *  Tauri's drag.js only ran in that window's initial about:blank document, so its `data-tauri-drag-region` does nothing there. */
export function startDraggingWindow(label: string): void { if (isTauri()) void appWindow(label).then(w => w.startDragging()).catch(() => {}); else fakeWindowCall('drag', label); }
export function closeWindow(): void { if (isTauri()) void appWindow().then(w => w.close()).catch(() => {}); }
/** A window's title in the taskbar (lot 9: a detached window's « {tab} — Ledge »). */
export function setWindowTitle(label: string, title: string): void { if (isTauri()) void appWindow(label).then(w => w.setTitle(title)).catch(() => {}); }
/** Whether the window is maximised; false outside Tauri or when the shell cannot tell. */
export async function isWindowMaximized(label?: string): Promise<boolean> {
  if (!isTauri()) return false;
  try { return await (await appWindow(label)).isMaximized(); } catch { return false; }
}
/** Calls back after each resize of the window (maximising and restoring resize it). Never fires outside Tauri; the
 *  unsubscription is safe before the subscription completes. */
export function onWindowResized(fn: () => void, label?: string): () => void {
  if (!isTauri()) return () => {};
  let off = () => {}; let disposed = false;
  void appWindow(label).then(w => w.onResized(() => { if (!disposed) fn(); })).then(un => { if (disposed) un(); else off = un; }).catch(() => {});
  return () => { disposed = true; off(); };
}

/** Calls `fn` once the main window is on screen (decision D8 of docs/mockups/ledge-whats-up.html): at once when it already is,
 *  else at its first showing, a `--minimized` start keeping it in the tray until then. Outside Tauri, the page's visibility.
 *  The returned function cancels a call still waiting. */
export function whenWindowShown(fn: () => void): () => void {
  let done = false; let offs: Array<() => void> = [];
  const fire = () => { if (done) return; done = true; for (const off of offs) off(); offs = []; fn(); };
  const cancel = () => { done = true; for (const off of offs) off(); offs = []; };
  const onVisible = () => { if (document.visibilityState === 'visible' && !isTauri()) fire(); };
  if (!isTauri()) {
    if (document.visibilityState !== 'hidden') { fire(); return cancel; }
    document.addEventListener('visibilitychange', onVisible);
    offs.push(() => document.removeEventListener('visibilitychange', onVisible));
    return cancel;
  }
  void appWindow().then(async w => {
    if (done) return;
    if (await w.isVisible().catch(() => true)) { fire(); return; }
    // The tray's « Ouvrir » and a second launch show and focus the window: its first focus is its first showing.
    const un = await w.onFocusChanged(({ payload: focused }) => { if (focused) fire(); });
    if (done) un(); else offs.push(un);
  }).catch(() => fire());
  return cancel;
}
