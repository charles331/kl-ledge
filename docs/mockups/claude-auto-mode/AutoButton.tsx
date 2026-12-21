// « Autoriser et passer en mode auto » on Desktop's request card (docs/mockups/ledge-claude-auto-mode.md §2.1). The build puts
// it after the card's « Toujours… » button, shown only when the dialog on screen offers that row (`pending.auto`).
import type { JSX } from 'react';
import type { Pending } from '@ledge/protocol';
import { Button } from '@ledge/ui/ui/Button';
import { AUTO, type Lang } from './words';

const lang = (): Lang => { try { return localStorage.getItem('desktop.lang') === 'en' ? 'en' : 'fr'; } catch { return 'fr'; } };

/** A gauge, drawn as Desktop's icons are: the mode turning to « auto ». */
const Gauge = () => (
  <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M4 15a8 8 0 0 1 16 0" /><path d="M12 15l4-5" />
  </svg>
);

/** The dialog on screen offers « Yes, and switch to auto mode » (in the app: a field the daemon sets from the dialog it reads). */
export const offersAuto = (p: Pending): boolean => (p.options ?? []).some(o => /auto mode/i.test(o));

export function AutoButton({ asker, busy }: { asker: string; busy: boolean }): JSX.Element {
  const W = AUTO[lang()];
  return <>
    <Button variant="ghost" size="sm" disabled={busy} title={W.grants(asker)} className="auto-mode-btn"><Gauge />{W.button}</Button>
    <p className="auto-mode-note muted"><Gauge />{W.note(asker)}</p>
  </>;
}

/** The decision on the person's side of the thread. */
export const autoDecided = (): string => AUTO[lang()].decided;
