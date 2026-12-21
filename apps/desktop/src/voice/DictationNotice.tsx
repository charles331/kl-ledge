import type { JSX } from 'react';
import { Icon } from '@ledge/ui/ui/icons';
import { useI18n } from '../i18n/lang';
import type { VoiceError } from './types';

const WARN = ['M12 3l10 18H2z', 'M12 10v5', 'M12 18h.01'];

/**
 * What stopped a dictation, above the field (spec §5.2, board 5 state 06): Windows refusing desktop apps the microphone, with
 * the button to its privacy page; or no microphone, a model that failed or a model file gone, whose « Réglages › Dictée » opens
 * the section where that is put right. A failure is never silent (spec §5.4).
 */
export function DictationNotice({ error, onOpenWindowsSettings, onOpenSettings }: { error: VoiceError | undefined; onOpenWindowsSettings(): void; onOpenSettings(): void }): JSX.Element | null {
  const { t } = useI18n();
  const tr = t.session.reply;
  if (!error) return null;
  const nd = error === 'engine' ? tr.dictateEngine : error === 'model-missing' ? tr.dictateModelMissing : tr.dictateNoDevice;
  return (
    <div className="cw-notice" role="status">
      <span className="cw-notice-icon"><Icon d={WARN} size={15} /></span>
      {error === 'mic-blocked' ? (
        <>
          <span className="cw-notice-text">{tr.dictateBlocked}</span>
          <button type="button" className="cw-notice-btn" onClick={onOpenWindowsSettings}>{tr.dictateOpenWindows}</button>
        </>
      ) : (
        <span className="cw-notice-text">
          {nd.text}<button type="button" className="cw-tip-link" onClick={onOpenSettings}>{nd.where}</button>{nd.end}
        </span>
      )}
    </div>
  );
}
