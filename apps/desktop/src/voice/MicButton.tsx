import { useId, type JSX, type ReactNode } from 'react';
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
 * A configured model that is missing with no download running reads as off: Settings is where its download starts.
 */
export function MicButton({ dictation, onOpenSettings, disabled = false }: { dictation: Dictation; onOpenSettings(): void; disabled?: boolean }): JSX.Element {
  const { t } = useI18n();
  const tr = t.session.reply;
  const { prefs } = useDictationPrefs();
  const voice = useVoice();
  const tipId = useId();
  const keep = (e: { preventDefault(): void }) => e.preventDefault();
  const mic = (size: number) => <Icon d={MIC} size={size} />;

  if (disabled) {
    return <button type="button" className="cw-mic" disabled aria-label={tr.dictate} onMouseDown={keep}>{mic(16)}</button>;
  }

  const { state, progress } = dictation;
  const missing = !voice.status?.models[prefs.model];
  const withTip = (button: JSX.Element, tip: ReactNode) => (
    <span className="cw-mic-wrap">
      {button}
      <span className="cw-mic-tip" role="tooltip" id={tipId}>{tip}</span>
    </span>
  );

  if (state === 'off' || (state === 'preparing' && progress === undefined && missing)) {
    return withTip(
      <button type="button" className="cw-mic off" aria-label={tr.dictateOff} aria-describedby={tipId} onMouseDown={keep} onClick={onOpenSettings}>{mic(16)}</button>,
      <>{tr.dictateOff} · <button type="button" className="cw-tip-link" onMouseDown={keep} onClick={onOpenSettings}>{tr.dictateOffLink}</button></>
    );
  }

  if (state === 'preparing' && progress !== undefined) {
    const n = Math.floor(progress * 100);
    return withTip(
      <button type="button" className="cw-mic" disabled aria-label={tr.dictatePreparingLabel(n)} aria-describedby={tipId} onMouseDown={keep}>
        <svg className="cw-mic-ring" width="32" height="32" viewBox="0 0 32 32" aria-hidden="true">
          <circle cx="16" cy="16" r="14" />
          <circle cx="16" cy="16" r="14" className="done" strokeDasharray={`${(progress * RING).toFixed(2)} ${RING.toFixed(2)}`} transform="rotate(-90 16 16)" />
        </svg>
        {mic(14)}
      </button>,
      tr.dictatePreparing(n)
    );
  }

  if (state === 'listening') {
    return (
      <button type="button" className="cw-mic live" aria-label={tr.dictateStop} aria-pressed="true"
        onMouseDown={e => { keep(e); dictation.micDown(); }} onMouseUp={dictation.micUp} onMouseLeave={dictation.micUp} onClick={dictation.micClick}>{mic(16)}</button>
    );
  }

  // The model loading into memory (the first dictation after a start) has no state of its own on board 5: the mic waits, disabled.
  const loading = state === 'preparing';
  const keys = prefs.holdKey.split('+').map(k => k.trim()).filter(Boolean);
  return withTip(
    <button type="button" className="cw-mic" disabled={loading} aria-label={tr.dictate} aria-describedby={tipId}
      onMouseDown={e => { keep(e); dictation.micDown(); }} onMouseUp={dictation.micUp} onMouseLeave={dictation.micUp} onClick={dictation.micClick}>{mic(16)}</button>,
    <>{tr.dictateHold}{keys.map(k => <span key={k}> <kbd className="cw-kbd">{tr.dictateKeys[k] ?? k}</kbd></span>)}</>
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
 * level and how to finish or cancel.
 */
export function ListenRow({ dictation }: { dictation: Dictation }): JSX.Element {
  const { t } = useI18n();
  const tr = t.session.reply;
  const k = reach(dictation.level);
  return (
    <span className="cw-listen">
      <i className="cw-listen-dot" aria-hidden="true" />
      <span className="cw-listen-time">{elapsed(dictation.elapsedMs)}</span>
      <span className="cw-wave" aria-hidden="true">
        {WAVE.map((h, i) => <i key={i} style={{ height: Math.max(3, Math.round(h * k)), animationDelay: `${(i % 6) * 90}ms` }} />)}
      </span>
      <span className="cw-listen-hint">{tr.dictateRelease} <kbd className="cw-kbd">{tr.dictateEsc}</kbd> {tr.dictateCancels}</span>
    </span>
  );
}
