import type { JSX } from 'react';
import { useI18n } from '../../../i18n/lang';
import { TaskItem, useNames, useSpan, type PanelProps } from './words';

/** What the teams ask the person (mockup, « Toi »). */
export function YouPanel({ p }: { p: PanelProps }): JSX.Element {
  const c = useI18n().t.ide.openrigPage.topology;
  const names = useNames(p.scene), span = useSpan();
  const from = (seat: string): string => { const s = p.scene.seats.get(seat); return !s || seat === p.scene.coordinator?.seat.seat ? names.seat(seat) : `${s.name}, ${s.rig}`; };
  return (
    <>
      <div className="topo-head"><h4>{c.you}</h4><p className="mono">ledge@external</p></div>
      <p className="topo-mut">{c.youText(p.label)}</p>
      {p.scene.asks.length > 0 ? <div className="topo-its">{p.scene.asks.map(a => <TaskItem key={a.key} p={p} title={a.title ?? c.seat.said.attention(names.seat(a.seat))} kind={a.kind} card={a.card} row={a.task} note={a.since === undefined ? from(a.seat) : `${from(a.seat)} · ${c.ago(span(a.since))}`} />)}</div>
        : p.live && p.known && <p className="topo-mut">{c.nothing}</p>}
      <div className="topo-row"><button type="button" className="ide-orp-btn pri" onClick={() => p.dispatch({ type: 'openrig', machine: p.machine, section: 'missions' })}>{c.openMine}</button></div>
    </>
  );
}
