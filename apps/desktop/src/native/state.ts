import { PROTOCOL_PORT } from '@ledge/protocol';

/** How this Desktop reaches its daemon (Windows without WSL, docs/mockups/ledge-windows-native.md): `native` on Windows with no
 *  WSL distribution, where Desktop runs the daemon itself on this PC, `wsl` otherwise. Set once at boot (main.tsx), before the
 *  first render, and fixed for the window's life. Kept apart from the shell's bridge so any module can read it cheaply. */
export interface NativeInfo {
  mode: 'native' | 'wsl'; port: number;
  /** Which installer this Desktop came from (lot 4, mockup §9): the normal one, which needs WSL, or the « sans WSL » one, which
   *  carries Node, Ledge and Git. Read in both modes; absent when the shell did not say (an older shell, outside Tauri). */
  kind?: 'standard' | 'no-wsl';
}

export const WSL_MODE: NativeInfo = { mode: 'wsl', port: PROTOCOL_PORT };
let current: NativeInfo = WSL_MODE;

export const nativeInfo = (): NativeInfo => current;
export const setNativeInfo = (info: NativeInfo): void => { current = info; };
export const isNative = (): boolean => current.mode === 'native';
/** The normal installer on a PC with no WSL (mockup §9, scene 9): it cannot run Ledge here; the « sans WSL » one can. */
export const needsNoWslBuild = (): boolean => current.mode === 'native' && current.kind === 'standard';
/** This Desktop is the « sans WSL » build (À propos says so, scene 10). */
export const isNoWslBuild = (): boolean => current.kind === 'no-wsl';

/** The local daemon's address: the native daemon's port on this PC, or WSL's usual one. */
export const localUrl = (): string => `ws://127.0.0.1:${current.port}`;

/** What the shell's `native_info` answered, checked: anything else is WSL mode on the usual port. */
export function parseNativeInfo(raw: unknown): NativeInfo {
  const r = raw as { mode?: unknown; port?: unknown; kind?: unknown } | null;
  const port = typeof r?.port === 'number' && Number.isInteger(r.port) && r.port > 0 && r.port < 65536 ? r.port : PROTOCOL_PORT;
  const kind: Pick<NativeInfo, 'kind'> = r?.kind === 'standard' || r?.kind === 'no-wsl' ? { kind: r.kind } : {};
  return r?.mode === 'native' ? { mode: 'native', port, ...kind } : { mode: 'wsl', port, ...kind };
}

/** The native daemon's state as the shell's supervisor reports it (`native_daemon_state`, event `ledge://native-daemon`):
 *  starting (or being adopted), running, or stopped with the time of its next start. */
export type NativeDaemonState = { state: 'starting' } | { state: 'running' } | { state: 'stopped'; retryAt: number };

export function parseNativeDaemonState(raw: unknown): NativeDaemonState | null {
  const r = raw as { state?: unknown; retryAt?: unknown } | null;
  if (r?.state === 'starting' || r?.state === 'running') return { state: r.state };
  if (r?.state === 'stopped' && typeof r.retryAt === 'number' && Number.isFinite(r.retryAt)) return { state: 'stopped', retryAt: r.retryAt };
  return null;
}
