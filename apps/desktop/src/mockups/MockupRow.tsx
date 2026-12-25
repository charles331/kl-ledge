import type { JSX, KeyboardEvent } from 'react';
import type { Mockup } from '@ledge/protocol';
import { useI18n } from '../i18n/lang';
import { cls } from '../shell/cls';
import { away, metaParts } from './model';

export interface MockupRowProps {
  mockup: Mockup;
  /** The row chosen (its gestures stay shown, as on hover): the one the preview shows, a row reached by the keyboard. */
  selected?: boolean;
  /** A click on the row: the preview (card 4). A missing file opens nothing. */
  onOpen(): void;
  /** « Navigateur »: shown on hover when given and the mockup is served (a canvas, a missing file, another machine's file are not). */
  onBrowser?(): void;
  /** « Ouvrir dans Ledge » in place of « Navigateur » (a mission card): the row's own click, said on a button. The preview's bar keeps the
   *  way to the Windows browser. */
  openInLedge?: boolean;
  /** « Copier le chemin »: shown on hover when given; always shown on a missing file (card 6). */
  onCopy?(): void;
  /** The machine the list comes from, said (« · sur {machine} ») when the mockup is there without a URL: the row opens nothing. */
  machine?: string;
}

/** One mockup in a list (card 2, the same row in a mission card's Livrables, card 3): its kind's tile, its name, « {date} · {origine} »
 *  (« · {n} captures », « · ne s'ouvre pas seule »), and on hover « Navigateur » and « Copier le chemin ». A missing file is struck
 *  through with « Introuvable · déplacée ou supprimée » and only « Copier le chemin » (card 6). */
export function MockupRow({ mockup: m, selected, onOpen, onBrowser, openInLedge, onCopy, machine }: MockupRowProps): JSX.Element {
  const { t, lang } = useI18n();
  const c = t.mockups;
  const parts = metaParts(m, c, lang);
  const far = away(m) && machine ? machine : null;
  const open = () => { if (!m.missing && !far) onOpen(); };
  const key = (e: KeyboardEvent) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); open(); } };
  const browser = onBrowser && m.url && !m.missing && m.kind !== 'canvas';
  const inLedge = openInLedge && !m.missing && !far;
  return (
    <div className={cls('mk-row', selected && 'on', m.missing && 'gone', far && 'away')} {...(far ? {} : { role: 'button', tabIndex: 0 })} aria-disabled={m.missing || undefined}
      onClick={open} onKeyDown={key} title={m.path} data-kind={m.kind}>
      <span className={cls('mk-ic', m.kind)} aria-hidden="true">{c.kind[m.kind]}</span>
      <span className="mk-txt">
        <span className="mk-nm">{m.name}</span>
        <span className="mk-mt">{parts.map((p, i) => (
          <span key={i}>{i > 0 && ' · '}<span className={p.tone ? `mk-${p.tone}` : undefined} title={p.title}>{p.text}{p.dim && <> <span className="mk-dim">{p.dim}</span></>}</span></span>
        ))}{far && <> · <span className="mk-dim" title={c.elsewhere(far)}>{c.on(far)}</span></>}</span>
      </span>
      {(browser || inLedge || onCopy) && (
        <span className={cls('mk-acts', (m.missing || far) && 'always')}>
          {inLedge && <button type="button" onClick={e => { e.stopPropagation(); open(); }}>{c.openLedge}</button>}
          {browser && !m.missing && <button type="button" onClick={e => { e.stopPropagation(); onBrowser(); }}>{c.browser}</button>}
          {onCopy && <button type="button" onClick={e => { e.stopPropagation(); onCopy(); }}>{c.copy}</button>}
        </span>
      )}
    </div>
  );
}
