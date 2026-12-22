import { useState, type JSX } from 'react';
import { Button } from '@ledge/ui/ui/Button';
import { useI18n } from '../../../i18n/lang';
import { GestureFoot, keyOf, SeatDialog, useGesture, type SeatProps } from './seat';

/** « Relancer à neuf » (mockup `topo-neuf`): what is lost, what is kept, and whether the agent gets its last exchanges back. */
export function FreshDialog(p: SeatProps): JSX.Element { return <Body key={keyOf(p)} {...p} />; }

function Body(p: SeatProps): JSX.Element {
  const { t } = useI18n();
  const c = t.ide.openrigPage.topology.seat, f = c.fresh;
  const g = useGesture(p);
  const [recap, setRecap] = useState(true);
  const still = g.adopted || g.running !== null || g.said?.over === true;
  return (
    <SeatDialog title={f.title(p.seat.name)} doc={p.doc} onClose={p.onClose}>
      <ul>
        <li><b>{f.lost}</b> {f.lostText}</li>
        <li><b>{f.kept}</b> {f.keptText(p.seat.held.length)}</li>
      </ul>
      <label className="topo-check"><input type="checkbox" checked={recap} disabled={still} onChange={e => setRecap(e.target.checked)} /> {f.recap}</label>
      {g.adopted && <p className="topo-why">{c.said.adopted}</p>}
      <GestureFoot p={p} g={g} action={<Button variant="primary" disabled={still} onClick={() => void g.go({ kind: 'fresh', recap })}>{f.go}</Button>} />
    </SeatDialog>
  );
}
