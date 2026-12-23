import { describe, expect, it } from 'vitest';
import type { DockviewGroupDropLocation, DockviewGroupPanel, PanelTransfer, Position } from 'dockview-react';
import { arrivalOf } from '../../src/ide/DockHost';
import type { Group } from '../../src/workspace/model';

// Where a tab dropped on a group lands (docs/mockups/ledge-split-down.md §7): its right part opens a column, its bottom part a
// group under it; its top and left parts are refused.
const VIEW = 'dock';
const rex: Group = { id: 'g1', window: 'main', tabs: [{ kind: 'session', ref: 'rex' }, { kind: 'session', ref: 'mila' }], active: 0, link: null };
const solo: Group = { id: 'g2', window: 'main', tabs: [{ kind: 'session', ref: 'ivo' }], active: 0, link: null };
const dg = (type: 'grid' | 'popout') => ({ api: { location: { type } } }) as unknown as DockviewGroupPanel;
const groups = new Map<DockviewGroupPanel, Group>();
const grid1 = dg('grid'); groups.set(grid1, rex);
const grid2 = dg('grid'); groups.set(grid2, solo);
const pop = dg('popout'); groups.set(pop, { ...solo, id: 'g3', window: 'w4' });
const modelOf = (d: DockviewGroupPanel) => groups.get(d);
const spot = (group: DockviewGroupPanel, position: Position, panelId: string, kind: DockviewGroupDropLocation = 'content') =>
  ({ kind, position, group, getData: () => ({ viewId: VIEW, panelId, groupId: '' }) as unknown as PanelTransfer });

describe('arrivalOf, a group’s parts', () => {
  it('the bottom part opens a group under it', () => {
    expect(arrivalOf(spot(grid1, 'bottom', 'session:ivo'), VIEW, modelOf)).toEqual({ key: 'session:ivo', to: { below: 'g1' } });
  });

  it('the bottom part of its own group moves a tab of several under it', () => {
    expect(arrivalOf(spot(grid1, 'bottom', 'session:mila'), VIEW, modelOf)).toEqual({ key: 'session:mila', to: { below: 'g1' } });
  });

  it('refuses a group’s only tab on its own bottom part, as on its right part', () => {
    expect(arrivalOf(spot(grid2, 'bottom', 'session:ivo'), VIEW, modelOf)).toBeNull();
    expect(arrivalOf(spot(grid2, 'right', 'session:ivo'), VIEW, modelOf)).toBeNull();
  });

  it('refuses the bottom part in a detached window', () => {
    expect(arrivalOf(spot(pop, 'bottom', 'session:rex'), VIEW, modelOf)).toBeNull();
  });

  it('keeps the right part a new column and refuses the top and left parts', () => {
    expect(arrivalOf(spot(grid1, 'right', 'session:ivo'), VIEW, modelOf)).toEqual({ key: 'session:ivo', to: { rightOf: 'g1' } });
    expect(arrivalOf(spot(grid1, 'top', 'session:ivo'), VIEW, modelOf)).toBeNull();
    expect(arrivalOf(spot(grid1, 'left', 'session:ivo'), VIEW, modelOf)).toBeNull();
  });

  it('a bottom-panel tile follows the same rule', () => {
    const tile = { kind: 'content' as const, position: 'bottom' as const, group: grid2, getData: () => undefined };
    expect(arrivalOf(tile, VIEW, modelOf, 'terminal:shell:1')).toEqual({ key: 'terminal:shell:1', to: { below: 'g2' } });
  });

  it('refuses the dock’s outer edges', () => {
    expect(arrivalOf({ ...spot(grid1, 'bottom', 'session:ivo'), edge: true }, VIEW, modelOf)).toBeNull();
  });
});
