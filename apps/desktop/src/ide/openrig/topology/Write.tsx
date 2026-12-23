import { useLayoutEffect, useRef, useState, type JSX } from 'react';
import { SEAT_TEXT_MAX } from '@ledge/protocol';
import { Button } from '@ledge/ui/ui/Button';
import { useI18n } from '../../../i18n/lang';
import { keyOf, useGesture, type SeatProps } from './seat';

type Props = SeatProps & { /** « Nouvelle demande ». */ onRequest(): void };

/** « Écrire » (mockup `topo-ecrire`): a field of the seat's panel, not a window. The text goes to the seat's terminal and creates no task. */
export function WriteField(p: Props): JSX.Element { return <Field key={keyOf(p)} {...p} />; }

function Field(p: Props): JSX.Element {
  const { t } = useI18n();
  const c = t.ide.openrigPage.topology.seat, w = c.write;
  const g = useGesture({ ...p, onClose: () => { /* the field stays, and says the text arrived */ } });
  const root = useRef<HTMLDivElement>(null);
  const [text, setText] = useState('');
  const [sent, setSent] = useState(false);
  /** The text that perhaps arrived: not to be sent again as it is. */
  const [maybe, setMaybe] = useState<string | null>(null);
  const [before] = useState(() => (p.doc ?? document).activeElement as HTMLElement | null);
  useLayoutEffect(() => {
    const box = root.current!;
    box.querySelector('textarea')!.focus();
    return () => { if (box.contains(box.ownerDocument.activeElement) && before?.isConnected) before.focus(); };
  }, [before]);
  const can = !g.running && text.trim() !== '' && text !== maybe;
  const send = async () => {
    if (!can) return;
    setSent(false);
    const a = await g.go({ kind: 'write', text });
    if (a?.ok) { setText(''); setSent(true); }
    setMaybe(a && !a.ok && (a.reason === 'unconfirmed' || a.error === 'uncertain') ? text : null);
  };
  return (
    <div ref={root} className="topo-f" onKeyDown={e => {
      if (e.nativeEvent.isComposing) return;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); p.onClose(); }
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void send(); }
    }}>
      <label><span>{w.label(p.seat.name)}</span>
        <textarea rows={3} maxLength={SEAT_TEXT_MAX} value={text} readOnly={g.running !== null} onChange={e => { setText(e.target.value); setSent(false); }} />
      </label>
      <small>{w.note}</small>
      {g.running ? <small role="status">{c.running.write}</small> : sent && <small className="topo-ok" role="status">{w.sent}</small>}
      {g.said && <small className="topo-bad" role="alert">{g.said.lines.join(' ')}</small>}
      <div className="topo-row">
        <Button variant="primary" disabled={!can} onClick={() => void send()}>{w.send}</Button>
        {g.said?.terminal && <Button onClick={p.onTerminal}>{c.terminal}</Button>}
        <Button onClick={p.onClose}>{sent || g.running ? t.close : c.cancel}</Button>
      </div>
      <small>{w.request[0]}<span className="topo-nowrap">{w.request[1]}<button type="button" className="topo-link" onClick={p.onRequest}>{w.request[2]}</button>{w.request[3]}</span></small>
    </div>
  );
}
