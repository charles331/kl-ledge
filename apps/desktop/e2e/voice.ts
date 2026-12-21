import type { Page } from '@playwright/test';
import type { DeviceInfo, DownloadState, VoiceDownload, VoicePartial, VoiceProbe, VoiceStatus } from '../src/voice/types';

/** A dictation the fake engine plays by itself: on `voice_start` it listens and sends `partials`, one every `everyMs` with a
 *  level, and on `voice_stop` it transcribes and sends `final`. `voice_cancel` ends it with no text. */
export interface FakeDictation { partials: VoicePartial[]; final: string; everyMs: number }
/** A model download the fake engine plays by itself on `voice_download_start`: `steps` progress events `everyMs` apart, a
 *  check, then `done` with the model file present. */
export interface FakeDownload { steps: number; everyMs: number; bps: number }

export interface FakeVoice {
  status: VoiceStatus;
  probe?: VoiceProbe | null;
  devices?: DeviceInfo[];
  /** Set to play the engine's side by itself (the full-flow e2e and the « What's up ? » clip); left out, the test emits the
   *  shell's events with `emitVoice`. */
  engine?: { download?: FakeDownload; dictation?: FakeDictation };
}

/** Model sizes the shell reports, as pinned in `crates/ledge-voice`. */
const BYTES = { turbo: 1_624_555_275, small: 487_601_967 } as const;

/**
 * The Tauri shell's stand-in for the dictation specs: event listeners by name, the voice commands answered from `window.__voice`
 * (the calls listed in `__voice.calls`), quiet answers for every other command, and `window.__voiceEmit` to send a
 * `ledge://voice-*` event as the shell does.
 */
export async function fakeVoice(page: Page, o: FakeVoice): Promise<void> {
  await page.addInitScript(([initial, probe, devices, engine, bytes]) => {
    const w = window as unknown as Record<string, unknown>;
    const callbacks = new Map<number, (data: unknown) => void>();
    const listeners = new Map<string, number[]>();
    let next = 1;
    const voice = { status: initial, probe, calls: [] as string[] };
    w.__voice = voice;
    const emit = (event: string, payload: unknown) => {
      for (const id of listeners.get(`ledge://voice-${event}`) ?? []) callbacks.get(id)?.({ event: `ledge://voice-${event}`, id, payload });
    };
    w.__voiceEmit = emit;
    const later = (ms: number, f: () => void) => window.setTimeout(f, ms);
    let listening: number | undefined;
    const stopListening = () => { window.clearInterval(listening); listening = undefined; };

    const download = (model: 'turbo' | 'small') => {
      const d = engine?.download;
      if (!d) return;
      const total = bytes[model];
      const at = (done: number, state: DownloadState): VoiceDownload => ({ model, done, total, bps: state === 'running' ? d.bps : 0, state });
      for (let i = 1; i <= d.steps; i++) {
        later(i * d.everyMs, () => {
          const ev = at(Math.round((total * i) / d.steps), i < d.steps ? 'running' : 'verifying');
          voice.status = { ...voice.status, download: ev };
          emit('download', ev);
        });
      }
      later((d.steps + 1) * d.everyMs, () => {
        voice.status = { ...voice.status, models: { ...voice.status.models, [model]: true }, download: null };
        emit('download', at(total, 'done'));
      });
    };

    const commands: Record<string, (args: Record<string, unknown>) => unknown> = {
      voice_status: () => voice.status,
      voice_probe: args => {
        if (!voice.probe) throw 'unavailable';
        return { ...voice.probe, needBytes: bytes[args.model as 'turbo' | 'small'] + 2 ** 30 };
      },
      voice_devices: () => devices,
      voice_download_start: args => { download(args.model as 'turbo' | 'small'); return null; },
      voice_load: () => {
        if (engine) voice.status = { ...voice.status, loaded: 'turbo', accel: 'gpu' };
        return null;
      },
      voice_start: () => {
        const d = engine?.dictation;
        if (!d) return null;
        later(60, () => emit('state', { phase: 'listening' }));
        let i = 0;
        listening = window.setInterval(() => {
          emit('level', { rms: 0.04 + 0.06 * Math.abs(Math.sin(i)) });
          if (i < d.partials.length) emit('partial', d.partials[i]);
          i++;
        }, d.everyMs);
        return null;
      },
      voice_stop: () => {
        const d = engine?.dictation;
        if (!d) return null;
        stopListening();
        later(60, () => emit('state', { phase: 'transcribing' }));
        later(260, () => { emit('final', { text: d.final }); emit('state', { phase: 'idle' }); });
        return null;
      },
      voice_cancel: () => {
        if (!engine?.dictation) return null;
        stopListening();
        later(30, () => emit('state', { phase: 'idle' }));
        return null;
      },
      daemon_token: () => ({ kind: 'token', token: 'e2e' }),
    };

    w.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
      unregisterListener: (event: string, id: number) => { listeners.set(event, (listeners.get(event) ?? []).filter(x => x !== id)); },
    };
    w.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
      transformCallback: (cb: (data: unknown) => void) => { const id = next++; callbacks.set(id, cb); return id; },
      unregisterCallback: (id: number) => { callbacks.delete(id); },
      convertFileSrc: (s: string) => s,
      invoke: async (cmd: string, args: Record<string, unknown> = {}) => {
        if (cmd === 'plugin:event|listen') {
          const event = args.event as string;
          listeners.set(event, [...(listeners.get(event) ?? []), args.handler as number]);
          return args.handler;
        }
        if (cmd.startsWith('voice_') || cmd === 'open_mic_privacy') voice.calls.push(cmd);
        return commands[cmd]?.(args) ?? null;
      },
    };
  }, [o.status, o.probe ?? null, o.devices ?? [], o.engine ?? null, BYTES] as const);
}

/** Sends a `ledge://voice-<event>` event as the shell does. */
export const emitVoice = (page: Page, event: string, payload: unknown) =>
  page.evaluate(([e, p]) => (window as unknown as { __voiceEmit(e: string, p: unknown): void }).__voiceEmit(e as string, p), [event, payload] as const);

/** The voice commands the page has sent so far. */
export const voiceCalls = (page: Page) => page.evaluate(() => (window as unknown as { __voice: { calls: string[] } }).__voice.calls);

/** Replaces what `voice_status` answers from now on. */
export const setVoiceStatus = (page: Page, s: VoiceStatus) =>
  page.evaluate(v => { (window as unknown as { __voice: { status: unknown } }).__voice.status = v; }, s);
