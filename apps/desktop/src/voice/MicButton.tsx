import { useId, type JSX, type ReactNode } from 'react';
import { cls } from '../shell/cls';
import { useMotionPreferences } from '../motionPreferences';
import { Icon } from '@ledge/ui/ui/icons';
import { useI18n } from '../i18n/lang';
import { useDictationPrefs } from './prefs';
import { useVoice } from './store';
import type { Dictation } from './useDictation';

export const MIC = ['M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3z', 'M5 11a7 7 0 0 0 14 0', 'M12 18v3'];

/** The progress ring's circumference (r = 14 in a 32 px box, as board 5 draws it). */
const RING = 2 * Math.PI * 14;

/**
 * The mic of a text field (spec §5.2, docs/mockups/voice-dictation board 5): idle, listening (coral, with a halo), the model
 * downloading (a ring, disabled) or dictation off (greyed; a click goes to Settings › Dictée). The button never takes the
 * focus (its mousedown is cancelled), so the field keeps its caret and its selection. Hovered or focused, a tooltip says
 * the shortcut, the download's progress or where to turn dictation on.
 *
 * A configured model that is missing with no download running is greyed too, and says so: Settings is where its download
 * starts (owner, 2026-12-21).
 */
export function MicButton({ dictation, onOpenSettings, disabled = false }: { dictation: Dictation; onOpenSettings(): void; disabled?: boolean }): JSX.Element {
  const { t } = useI18n();
  const tr = t.session.reply;
  const { prefs } = useDictationPrefs();
  const voice = useVoice();
  const tipId = useId();
  const keep = (e: { preventDefault(): void }) => e.preventDefault();
  const { state, progress } = dictation;
  const missing = state === 'preparing' && progress === undefined && !voice.status?.models[prefs.model];
  const n = progress === undefined ? 0 : Math.floor(progress * 100);
  const keys = prefs.holdKey.split('+').map(k => k.trim()).filter(Boolean);
  const toSettings = (lead: string, link: string): ReactNode =>
    <>{lead} · <button type="button" className="cw-tip-link" onMouseDown={keep} onClick={onOpenSettings}>{link}</button></>;

  // One wrapper and one button whatever the state, so a press held on the mic keeps its element when listening begins.
  const look: { cls?: string; label: string; tip?: ReactNode; off?: boolean; ring?: boolean; inert?: boolean } =
    disabled ? { label: tr.dictate, inert: true }
    : state === 'off' ? { cls: 'off', label: tr.dictateOff, tip: toSettings(tr.dictateOff, tr.dictateOffLink), off: true }
    : missing ? { cls: 'off', label: tr.dictateMissing, tip: toSettings(tr.dictateMissing, tr.dictateMissingLink), off: true }
    : state === 'preparing' && progress !== undefined ? { label: tr.dictatePreparingLabel(n), tip: tr.dictatePreparing(n), ring: true, inert: true }
    : state === 'listening' ? { cls: 'live', label: tr.dictateStop }
    // The model loading into memory (the first dictation after a start): the mic shows, disabled (owner, 2026-12-21).
    : state === 'preparing' ? { label: tr.dictate, inert: true }
    : { label: tr.dictate, tip: <>{tr.dictateHold}{keys.map(k => <span key={k}> <kbd className="cw-kbd">{tr.dictateKeys[k] ?? k}</kbd></span>)}</> };

  return (
    <span className="cw-mic-wrap">
      <button type="button" className={cls('cw-mic', look.cls)} disabled={look.inert} aria-label={look.label}
        {...(look.tip ? { 'aria-describedby': tipId } : {})} {...(state === 'listening' && !disabled ? { 'aria-pressed': true } : {})}
        onMouseDown={e => { keep(e); if (!look.off) dictation.micDown(); }} onMouseUp={dictation.micUp} onMouseLeave={dictation.micUp}
        onClick={look.off ? onOpenSettings : dictation.micClick}>
        {look.ring && (
          <svg className="cw-mic-ring" width="32" height="32" viewBox="0 0 32 32" aria-hidden="true">
            <circle cx="16" cy="16" r="14" />
            <circle cx="16" cy="16" r="14" className="done" strokeDasharray={`${((progress ?? 0) * RING).toFixed(2)} ${RING.toFixed(2)}`} transform="rotate(-90 16 16)" />
          </svg>
        )}
        <Icon d={MIC} size={look.ring ? 14 : 16} />
      </button>
      {look.tip && <span className="cw-mic-tip" role="tooltip" id={tipId}>{look.tip}</span>}
    </span>
  );
}

/** The waveform's bars as board 5 draws them (px, at full level). */
const WAVE = [4, 8, 14, 10, 16, 7, 12, 18, 9, 5, 11, 15, 6, 9, 13, 4, 7, 3];

/** m:ss, as the listening row counts. */
export function elapsed(ms: number): string {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** The microphone's level (an RMS, speech is around 0.02 to 0.2) as the share of the bars' height drawn, never flat. */
const reach = (level: number) => Math.min(1, 0.3 + Math.sqrt(Math.max(0, level)) * 2);

/**
 * The field's bottom row while listening (board 5 state 02), in the session bar's place: a red dot, the time, the live
 * level and how to finish or cancel: release what is held, or click the mic again after a click in toggle mode.
 */
export function ListenRow({ dictation }: { dictation: Dictation }): JSX.Element {
  const { t } = useI18n();
  const tr = t.session.reply;
  const { reduced } = useMotionPreferences();
  const k = reach(dictation.level);
  return (
    <span className="cw-listen">
      <i className="cw-listen-dot" aria-hidden="true" />
      <span className="cw-listen-time">{elapsed(dictation.elapsedMs)}</span>
      <span className={cls('cw-wave', reduced && 'still')} aria-hidden="true">
        {WAVE.map((h, i) => <i key={i} style={{ height: Math.max(3, Math.round(h * k)), animationDelay: `${(i % 6) * 90}ms` }} />)}
      </span>
      <span className="cw-listen-hint">{dictation.ends === 'click' ? tr.dictateClick : tr.dictateRelease} <kbd className="cw-kbd">{tr.dictateEsc}</kbd> {tr.dictateCancels}</span>
    </span>
  );
}
