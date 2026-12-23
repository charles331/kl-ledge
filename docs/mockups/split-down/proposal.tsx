import type { JSX } from 'react';
import type { DockviewApi, DockviewGroupPanel } from 'dockview';
import { Icon } from '@ledge/ui/ui/icons';
import { SHELL_ICONS } from '../../../apps/desktop/src/shell/icons';

/* « Diviser en bas »'s proposal: what build.mjs swaps into the real Desktop. The address's `layout` places the groups:
   `row` (today: side by side), `down` (the second group below the first), `grid` (two side by side, a third below both),
   `cols` (a column of two, a third group right of it). */

const q = new URLSearchParams(location.search);
const fr = q.get('lang') !== 'en';
export const W = fr
  ? { down: 'Diviser en bas', downTip: 'Diviser en bas', downKey: 'Ctrl ⇧ \\', palette: 'Diviser le groupe en bas', help: 'Diviser en bas' }
  : { down: 'Split down', downTip: 'Split down', downKey: 'Ctrl ⇧ \\', palette: 'Split the group down', help: 'Split down' };

/** The split icon turned a quarter: its line across, the new group below. */
export function DownIcon({ size = 14 }: { size?: number }): JSX.Element {
  return <span style={{ display: 'inline-flex', transform: 'rotate(90deg)' }}><Icon d={SHELL_ICONS.split} size={size} /></span>;
}

/** Where group `gi` (from the second on) goes, after `left` (the one drawn before it). */
export function place(api: DockviewApi, left: DockviewGroupPanel, gi: number, first: DockviewGroupPanel | undefined): DockviewGroupPanel {
  const layout = q.get('layout') ?? 'row';
  if (layout === 'down') return api.addGroup({ referenceGroup: left, direction: 'below' });
  if (layout === 'grid') return gi === 1 ? api.addGroup({ referenceGroup: left, direction: 'right' }) : api.addGroup({ direction: 'below' });
  if (layout === 'cols') return gi === 1 ? api.addGroup({ referenceGroup: left, direction: 'below' }) : api.addGroup({ direction: 'right' });
  void first;
  return api.addGroup({ referenceGroup: left, direction: 'right' });
}

/** A tab dropped on a group's bottom part, in the mockup: the scene's result (`drag` → `dropped`, `drag2` → `dropped2`). */
export const dropDown = () => {
  const p = new URLSearchParams(location.search);
  p.set('scene', p.get('scene') === 'drag2' ? 'dropped2' : 'dropped'); p.set('layout', 'down');
  location.search = p.toString();
};

/** A click on « Diviser en bas » in the mockup: the same page, the focused group's split drawn below it. */
export const splitDown = () => { const p = new URLSearchParams(location.search); p.set('scene', 'down'); p.set('layout', 'down'); location.search = p.toString(); };
