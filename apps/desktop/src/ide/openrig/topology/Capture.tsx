import { useEffect, useLayoutEffect, useRef, useState, type JSX } from 'react';
import { Button } from '@ledge/ui/ui/Button';
import { useI18n } from '../../../i18n/lang';
import { Copy } from '../infra/dialogs';
import { saidOf, type SeatResult } from './said';
import { keyOf, SeatDialog, useSeatAsk, type SeatProps } from './seat';

/** « Capturer » (mockup `topo-capture`): a picture of the seat's screen. It may show a secret: it is held by this window alone, and
 *  forgotten when it closes. */
export function CaptureDialog(p: SeatProps): JSX.Element { return <Body key={keyOf(p)} {...p} />; }

function Body(p: SeatProps): JSX.Element {
  const { t, lang } = useI18n();
  const page = t.ide.openrigPage, c = page.topology.seat.capture;
  const ask = useSeatAsk(p);
  const [asked, setAsked] = useState(0);
  const [shot, setShot] = useState<SeatResult | null>(null);
  const [refused, setRefused] = useState(false);
  const screen = useRef<HTMLPreElement>(null);
  useEffect(() => {
    let wanted = true;
    void ask({ kind: 'capture' }).then(a => { if (wanted && a) setShot(a); });
    return () => { wanted = false; };
  }, [ask, asked]);
  const text = shot?.ok && shot.text !== undefined ? shot.text : null;
  const failure = shot && text === null ? saidOf(page, { name: p.seat.name, label: p.label, held: 0 }, { kind: 'capture' }, { ...shot, ok: false }) : null;
  // The agent's last lines are at the end.
  useLayoutEffect(() => { const el = screen.current; if (el) el.scrollTop = el.scrollHeight; }, [text]);
  return (
    <SeatDialog title={c.title(p.seat.name)} doc={p.doc} onClose={p.onClose}>
      {!shot && <p role="status">{page.infra.reading}</p>}
      {text ? <pre ref={screen} className="inf-code inf-log" tabIndex={0}>{text}</pre> : text === '' && <p>{c.empty}</p>}
      {text !== null && shot?.at !== undefined && <p className="topo-at">{c.at(new Date(shot.at).toLocaleTimeString(lang === 'fr' ? 'fr-FR' : 'en-GB'))}</p>}
      {failure && <p className="inf-refused" role="alert">{failure.lines.join(' ')}</p>}
      {refused && <p className="inf-refused" role="alert">{page.infra.refused}</p>}
      <div className="inf-dlg-f">
        <Button disabled={!shot} onClick={() => { setShot(null); setRefused(false); setAsked(n => n + 1); }}>{c.again}</Button>
        <Copy shown={text || null} text={() => text ?? ''} onRefused={setRefused} />
        <span className="inf-dlg-fill" />
        <Button onClick={p.onClose}>{t.close}</Button>
      </div>
    </SeatDialog>
  );
}
