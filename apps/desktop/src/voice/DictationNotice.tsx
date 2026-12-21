import type { JSX } from 'react';
import { Icon } from '@ledge/ui/ui/icons';
import { useI18n } from '../i18n/lang';
import type { VoiceError } from './types';

const WARN = ['M12 3l10 18H2z', 'M12 10v5', 'M12 18h.01'];

/**
 * What stopped a dictation, above the field (spec §5.2, board 5 state 06): Windows refusing desktop apps the microphone, with
 * the button to its privacy page, or no microphone at all, whose « Réglages › Dictée » opens the section where one is chosen.
 * The engine's own failures have no notice on the board and show none.
 */
export function DictationNotice({ error, onOpenWindowsSettings, onOpenSettings }: { error: VoiceError | undefined; onOpenWindowsSettings(): void; onOpenSettings(): void }): JSX.Element | null {
  const { t } = useI18n();
  const tr = t.session.reply;
  if (error !== 'mic-blocked' && error !== 'no-device') return null;
  const nd = tr.dictateNoDevice;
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
