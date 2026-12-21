// « Autoriser et passer en mode auto » on the phone (docs/mockups/ledge-claude-auto-mode.md §2.3). The build puts the button
// after DecisionFooter's « Toujours… » and the line after what « Toujours » grants, only where the dialog offers the row.
import type { JSX } from 'react';
import { buttonClass } from '../../../apps/mobile/src/ui/Button';
import { lang } from '../../../apps/mobile/src/copy';
import type { InboxItem } from '../../../apps/mobile/src/model/requests';
import { AUTO } from '../claude-auto-mode/words';

const W = () => AUTO[lang === 'en' ? 'en' : 'fr'];

/** In the app: a field the PC sets from the dialog it reads; here, the fixture's. */
export const offersAuto = (item: InboxItem): boolean => (item as InboxItem & { autoMode?: true }).autoMode === true;

export const Gauge = ({ className = 'auto-gauge' }: { className?: string }) => (
  <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M4 15a8 8 0 0 1 16 0" /><path d="M12 15l4-5" />
  </svg>
);

/** `wide`: the wide screen's row (m1-a-toi.html §12), else the phone's full-width button. */
export function AutoButton({ enabled, wide = false }: { enabled: boolean; wide?: boolean }): JSX.Element {
  return (
    <button type="button" disabled={!enabled} className={buttonClass(wide ? { variant: 'ghost' } : { variant: 'ghost', block: true, className: 'phone-side:w-auto phone-side:flex-1' })}>
      <Gauge />{W().button}
    </button>
  );
}

export const AutoLine = ({ item }: { item: InboxItem }): JSX.Element => (
  <p className="auto-line text-small text-muted phone-side:text-[12px] phone-side:leading-4"><Gauge />{W().grantsPhone(item.botName)}</p>
);
