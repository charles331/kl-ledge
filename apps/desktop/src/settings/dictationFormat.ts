import type { Messages } from '../i18n/messages';
import type { Accel, VoiceDownload, VoiceProbe, VoiceStatus } from '../voice/types';

/** Rust's refusal texts the page knows, by what was asked. The shell answers in English and with free `io::Error` text: none
 *  of it reaches the screen; an unknown one shows the catalogue's generic line for what was asked. */
export function refusalText(text: string, asked: 'download' | 'delete' | 'meter', t: Messages): string {
  const c = t.settings.dictation;
  if (text === 'another download is running') return c.refusals.busy;
  if (text === 'engine unavailable' || text === 'dictation is not built into this version') return c.unavailable;
  return asked === 'delete' ? c.refusals.delete : c.refusals.other;
}

/** Whether the engine runs on the CPU although the GPU was asked for (no Vulkan, no Vulkan device, a failed GPU load): the
 *  shell gives a reason only then, so a model still loaded as the CPU was asked before a change to the GPU is not one. */
export const cpuFallback = (status: VoiceStatus | null | undefined, asked: Accel): boolean =>
  asked === 'gpu' && status?.accel === 'cpu' && status.accelReason != null;

/** Bytes as the boards write them: « 1,6 Go » under ten gigabytes, « 210 Go » above, « 684 Mo » below one (decimal units, as Windows' drives). */
export function formatSize(bytes: number, t: Messages): string {
  const u = t.settings.dictation.units;
  if (bytes >= 1e9) {
    const n = bytes / 1e9;
    return `${new Intl.NumberFormat(t.time.locale, { maximumFractionDigits: n < 10 ? 1 : 0 }).format(n)} ${u.gb}`;
  }
  return `${Math.max(0, Math.round(bytes / 1e6))} ${u.mb}`;
}

/** The drive the models folder is on (`C:`), as the facts and the dialog name it. */
export const driveOf = (probe: VoiceProbe): string => /^[A-Za-z]:/.exec(probe.folder)?.[0] ?? probe.folder;

/** The card's name in the short form the boards use beside « Carte graphique » (« RX 7900 XTX »), the vendor's brand left out. */
export const shortGpu = (name: string): string => name.replace(/^(AMD Radeon|NVIDIA GeForce|NVIDIA)\s+/i, '').trim() || name;

/** What is left on the drive once the model is there: the probe's need counts the model plus a 1 GiB margin. */
export const freeAfter = (probe: VoiceProbe): number => Math.max(0, probe.freeBytes - (probe.needBytes - 2 ** 30));

/** The download's share done, in whole percent. */
export const percentOf = (d: Pick<VoiceDownload, 'done' | 'total'> | null): number => (d && d.total > 0 ? Math.min(100, Math.floor((d.done / d.total) * 100)) : 0);

/** « 684 Mo sur 1,6 Go · 38 Mo/s · environ 25 s restantes »; paused (or with no speed known) only the first part. */
export function progressLine(d: VoiceDownload | null, totalLabel: string, t: Messages, withRate: boolean): string {
  const c = t.settings.dictation;
  const parts = [c.progress(formatSize(d?.done ?? 0, t), totalLabel)];
  if (withRate && d && d.bps > 0) {
    parts.push(c.speed(formatSize(d.bps, t)));
    const secs = Math.ceil(Math.max(0, d.total - d.done) / d.bps);
    parts.push(c.left(secs < 60 ? t.time.seconds(secs) : t.time.minutes(Math.ceil(secs / 60))));
  }
  return parts.join(' · ');
}
