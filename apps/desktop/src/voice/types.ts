/** The TypeScript mirror of the shapes `src-tauri/src/voice.rs` sends and takes (Rust serde: camelCase fields, lowercase unions). */

export type ModelId = 'turbo' | 'small';
export type Accel = 'gpu' | 'cpu';
export type VoiceLang = 'auto' | 'fr' | 'en';
export type DownloadState = 'running' | 'paused' | 'verifying' | 'done' | 'error';

/** What the page mirrors to Rust whenever the dictation prefs change. */
export interface VoiceConfig {
  model: ModelId;
  accel: Accel;
  lang: VoiceLang;
  deviceId?: string | null;
  vocabulary?: string[];
  /** Session titles then project names, most recent sessions first. */
  names?: string[];
}

export interface VoiceDownload {
  model: ModelId;
  done: number;
  total: number;
  bps: number;
  state: DownloadState;
  /** Present only when `state` is `error`; `engine` when a verified model did not load (a switch keeps the current one). */
  error?: 'network' | 'checksum' | 'disk' | 'engine';
}

/** The engine's own English words for why the model runs on the CPU although the GPU was asked for. */
export type AccelReason = 'Vulkan is not available on this PC' | 'no Vulkan GPU found' | `GPU load failed: ${string}`;

export interface VoiceStatus {
  /** False when this build has no engine (any OS but Windows), or when the processor cannot run it. */
  available: boolean;
  models: Record<ModelId, boolean>;
  loaded: ModelId | null;
  accel: Accel | null;
  accelReason: AccelReason | string | null;
  download: VoiceDownload | null;
}

export interface VoiceProbe {
  gpu: string | null;
  freeBytes: number;
  needBytes: number;
  metered: boolean;
  folder: string;
}

export interface DeviceInfo { id: string; name: string }

export type VoicePhase = 'idle' | 'loading' | 'listening' | 'transcribing' | 'error';
export type VoiceError = 'engine' | 'model-missing' | 'no-device' | 'mic-blocked';

/** `session` is the id `voice_start` answered, on the events that belong to one dictation; absent on the engine's own. */
export interface VoiceStateEvent { phase: VoicePhase; error?: VoiceError; detail?: string; session?: number }
export interface VoicePartial { stable: string; tail: string; session?: number }
export interface VoiceFinal { text: string; session?: number }
