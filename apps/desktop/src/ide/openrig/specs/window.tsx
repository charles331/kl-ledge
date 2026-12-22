import { useCallback, useEffect, useRef, type JSX, type ReactNode } from 'react';
import { useI18n } from '../../../i18n/lang';
import { Dialog, type Frame } from '../infra/dialogs';
import '../../../styles/ide-openrig-specs-actions.css';

/** What every window of « Spécifications » is opened with (#164). */
export interface WindowProps extends Frame {
  onClose(): void;
  /** Says something once the window is gone: its action went on without it. */ notify(text: string): void;
}

/** A window of the mockup (`.dlg`): its title, its content, its buttons under a line. */
export function Window({ title, frame, onGo, foot, children }: { title: string; frame: Frame & { onClose(): void }; onGo?: (() => void) | null; foot: ReactNode; children: ReactNode }): JSX.Element {
  return <Dialog title={title} doc={frame.doc} keepFocus={frame.keepFocus} onClose={frame.onClose} onGo={onGo ?? null} className="spd"><div className="inf-dlg">{children}<div className="inf-dlg-f">{foot}</div></div></Dialog>;
}

/** Whether the window is still there when an answer comes. */
export function useAlive(): { readonly current: boolean } {
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  return alive;
}

/** An answer's `error` as a sentence: by the window's own words, then those shared by all; what `rig` said is shown as it is, a code
 *  that nothing knows never is. */
export function useSay(own: Record<string, string>): (error: string | undefined) => string {
  const { t } = useI18n();
  const c = t.ide.openrigPage.specActions;
  return useCallback(error => {
    const code = error ?? '';
    for (const words of [own, c.errors]) if (Object.hasOwn(words, code)) return words[code]!;
    return /^[a-z]*(_[a-z]+)*$/.test(code) || code.startsWith('{') ? c.other : t.openrig.failed(code);
  }, [own, c, t]);
}

/** Text and code alternating: the odd parts are code. */
export const Mixed = ({ parts }: { parts: readonly string[] }): JSX.Element => <>{parts.map((x, i) => (i % 2 ? <code key={i}>{x}</code> : x))}</>;
export const Refused = ({ children }: { children: ReactNode }): JSX.Element => <p className="inf-refused" role="alert">{children}</p>;
