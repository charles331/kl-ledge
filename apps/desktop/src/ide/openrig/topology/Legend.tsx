import type { JSX } from 'react';
import { useI18n } from '../../../i18n/lang';

/** What the map's lines say, for the view shown. */
export function Legend({ flows }: { flows: boolean }): JSX.Element {
  const c = useI18n().t.ide.openrigPage.topology.legend;
  const line = (kind: string, width: number, dash?: string) => <svg width="20" height="6" aria-hidden="true"><path className={kind} d="M0 3H20" strokeWidth={width} strokeDasharray={dash} /></svg>;
  return (
    <div className="topo-legend">
      <span>{flows ? line('topo-flow', 3) : line('topo-key', 1.5)}{flows ? c.flows : c.leads}</span>
      <span>{line('topo-ask', 1.5, '4 3')}{c.asks}</span>
    </div>
  );
}
