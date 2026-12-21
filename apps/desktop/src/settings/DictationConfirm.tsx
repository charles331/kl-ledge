import { useEffect, useId, useRef, useState, type JSX, type KeyboardEvent } from 'react';
import { Button } from '@ledge/ui/ui/Button';
import { Icon } from '@ledge/ui/ui/icons';
import { useI18n } from '../i18n/lang';
import { voiceProbe } from '../tauri/bridge';
import { MIC } from '../voice/MicButton';
import type { ModelId, VoiceProbe } from '../voice/types';
import { useEscapeLayer } from './escape';
import { cpuFallback, driveOf, formatSize, freeAfter, shortGpu } from './dictationFormat';
import { useDictationPrefs } from '../voice/prefs';
import { useVoice } from '../voice/store';

export const DOWNLOAD_ICON = ['M12 4v12', 'M6 11l6 6 6-6', 'M5 20h14'];
const WARN = ['M12 3l10 18H2z', 'M12 10v5', 'M12 18h.01'];
const MODELS: readonly ModelId[] = ['turbo', 'small'];

/**
 * Board 2: before a model is downloaded, the choice of model with what it costs on this PC (space left on the drive, the
 * folder, the acceleration) and a warning on a metered connection. Without room for the model and its 1 GB margin, the
 * download button is disabled and the dialog says how much is missing. « Changer » (board 4b) opens it on the other model.
 */
export function DictationConfirm({ initial, onCancel, onConfirm }: { initial: ModelId; onCancel(): void; onConfirm(model: ModelId): void }): JSX.Element {
  const { t } = useI18n();
  const c = t.settings.dictation;
  const [model, setModel] = useState<ModelId>(initial);
  const [probe, setProbe] = useState<VoiceProbe | null | undefined>(undefined);
  const { prefs } = useDictationPrefs();
  const { status } = useVoice();
  // The card is named only while the engine has not fallen back to the CPU on this PC (a switch, with a model loaded).
  const gpu = cpuFallback(status, prefs.accel) ? null : probe?.gpu ?? null;
  const titleId = useId();
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    let live = true;
    void voiceProbe(model).then(p => { if (live) setProbe(p); });
    return () => { live = false; };
  }, [model]);
  // Captured during render, as shell/Modal does: the focus goes back there (the switch, « Changer ») when the dialog closes.
  const [before] = useState(() => document.activeElement as HTMLElement | null);
  useEffect(() => {
    box.current?.focus();
    return () => { if (before?.isConnected) before.focus(); };
  }, [before]);
  // Tab stays in the dialog: the page behind it is not reachable while it is open (aria-modal).
  const trapTab = (e: KeyboardEvent) => {
    if (e.key !== 'Tab' || !box.current) return;
    const all = [...box.current.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled)')]
      .filter(el => !(el instanceof HTMLInputElement && el.type === 'radio' && !el.checked));
    const first = all[0], last = all.at(-1);
    if (!first || !last) return;
    const at = document.activeElement;
    if (e.shiftKey && (at === first || at === box.current)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && at === last) { e.preventDefault(); first.focus(); }
  };
  useEscapeLayer(() => { onCancel(); return true; });
  const missing = probe ? probe.needBytes - probe.freeBytes : 0;
  const tooFull = missing > 0;

  return (
    <div className="modal-backdrop">
      <section ref={box} className="modal dict-confirm" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} onKeyDown={trapTab}>
        <div className="dict-confirm-head"><span className="dict-confirm-icon"><Icon d={MIC} size={18} /></span><h2 id={titleId}>{c.confirmTitle}</h2></div>
        <p className="dict-confirm-intro">{c.confirmIntro}</p>
        <div className="dict-models" role="radiogroup" aria-label={c.model}>
          <span className="dict-models-label" aria-hidden="true">{c.model}</span>
          {MODELS.map(m => (
            <label key={m} className={m === model ? 'dict-model on' : 'dict-model'}>
              <input type="radio" name={`${titleId}-m`} value={m} checked={m === model} onChange={() => setModel(m)} />
              <span className="dict-model-copy">
                <span className="dict-model-name">{c.models[m]} · {c.sizes[m]}{m === 'turbo' && <span className="dict-recommended"> {c.recommended}</span>}</span>
                <span className="dict-model-desc">{c.modelDesc[m]}</span>
              </span>
            </label>
          ))}
        </div>
        <dl className="dict-details">
          {probe && <div><dt>{c.freeAfter(driveOf(probe))}</dt><dd>{formatSize(freeAfter(probe), t)}</dd></div>}
          <div><dt>{c.storedIn}</dt><dd><code>{c.folder}</code></dd></div>
          {probe && <div><dt>{c.accel}</dt><dd>{gpu ? c.vulkan(shortGpu(gpu)) : c.accelCpu}</dd></div>}
        </dl>
        {probe?.metered && <p className="dict-confirm-warn"><Icon d={WARN} size={15} /><span>{c.metered}</span></p>}
        {tooFull && <p className="dict-confirm-warn bad" role="alert"><Icon d={WARN} size={15} /><span>{c.missing(formatSize(missing, t))}</span></p>}
        <div className="dict-confirm-actions">
          <Button size="sm" variant="ghost" onClick={onCancel}>{c.cancel}</Button>
          <Button size="sm" variant="primary" disabled={tooFull || probe === undefined} onClick={() => onConfirm(model)}><Icon d={DOWNLOAD_ICON} size={14} />{c.download}</Button>
        </div>
      </section>
    </div>
  );
}
