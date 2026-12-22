import type { JSX } from 'react';
import { useI18n } from '../../../i18n/lang';
import type { SceneLink } from './mapModel';
import { TaskList, useNames, type PanelProps } from './words';

/** The tasks of a link (mockup `topo-lien`). */
export function LinkPanel({ p, link }: { p: PanelProps; link: SceneLink }): JSX.Element {
  const c = useI18n().t.ide.openrigPage.topology;
  const names = useNames(p.scene);
  const count = c.inFlight(link.tasks.length);
  return (
    <>
      <div className="topo-head"><h4>{names.link(link)}</h4><p>{link.outer ? count : `${p.scene.seats.get(link.from)!.rig} · ${count}`}</p></div>
      <TaskList p={p} tasks={link.tasks} handed {...(link.outer ? { before: t => c.arrow(names.seat(t.from), names.seat(t.to)) } : {})} />
      {link.tasks.some(t => t.card) && <p className="topo-mut">{c.opensCard}</p>}
    </>
  );
}
