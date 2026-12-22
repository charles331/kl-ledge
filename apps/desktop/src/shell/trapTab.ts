import type { KeyboardEvent } from 'react';

/** Tab stays in the dialog: the page behind it is not reachable while it is open (aria-modal). `box` is the dialog's element.
 *  Its limit: the ends are found among buttons, fields, links and elements given a tab stop, in document order; a positive
 *  `tabIndex`, a `summary` or an editable element at either end would not be seen. */
export function trapTab(e: KeyboardEvent, box: HTMLElement | null): void {
  if (e.key !== 'Tab' || !box) return;
  const all = [...box.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])')]
    .filter(el => !(el instanceof HTMLInputElement && el.type === 'radio' && !el.checked));
  const first = all[0], last = all.at(-1);
  if (!first || !last) return;
  const at = box.ownerDocument.activeElement;
  if (e.shiftKey && (at === first || at === box)) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && at === last) { e.preventDefault(); first.focus(); }
}
