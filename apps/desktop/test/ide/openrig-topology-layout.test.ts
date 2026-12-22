import { describe, expect, it } from 'vitest';
import { flowOf, headOf, layoutMap, type Box, type LayoutTeam } from '../../src/ide/openrig/topology/layout';

const team = (rig: string, n: number, delegates: LayoutTeam['delegates'] = []): LayoutTeam =>
  ({ rig, seats: Array.from({ length: n }, (_, i) => ({ seat: `s${i}@${rig}`, name: `s${i}` })), delegates });
const wide = { width: 900, fold: 8 };
const overlap = (a: Box, b: Box): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const inside = (a: Box, b: Box): boolean => a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;
const apart = (boxes: Box[]): boolean => boxes.every((a, i) => boxes.slice(i + 1).every(b => !overlap(a, b)));

describe('layoutMap', () => {
  it('takes the mockup\'s sizes and gaps: coordinator on top, two teams side by side, the owner at the bottom', () => {
    const map = layoutMap([team('a', 5), team('b', 3)], wide);
    expect(map.coordinator).toEqual({ x: 275, y: 38, w: 112, h: 46 });
    expect(map.frames.map(f => f.box)).toEqual([{ x: 22, y: 120, w: 302, h: 205 }, { x: 338, y: 120, w: 302, h: 147 }]);
    expect(map.you).toEqual({ x: 275, y: 381, w: 112, h: 46 });
    expect({ width: map.width, height: map.height }).toEqual({ width: 664, height: 437 });
  });

  it('puts the head centred on its own line, the others in two columns under it', () => {
    const [frame] = layoutMap([team('a', 4)], wide).frames;
    expect(frame!.head).toBe('s0@a');
    expect(frame!.folded).toBe(0);
    expect(frame!.seats).toEqual([
      { seat: 's0@a', box: { x: 117, y: 150, w: 112, h: 46 } },
      { seat: 's1@a', box: { x: 33, y: 210, w: 112, h: 46 } },
      { seat: 's2@a', box: { x: 201, y: 210, w: 112, h: 46 } },
      { seat: 's3@a', box: { x: 33, y: 268, w: 112, h: 46 } }
    ]);
  });

  it('draws the delegating seat first, wherever it is listed', () => {
    const [frame] = layoutMap([team('a', 3, [{ from: 's2@a', to: 's0@a' }])], wide).frames;
    expect(frame!.head).toBe('s2@a');
    expect(frame!.seats.map(s => s.seat)).toEqual(['s2@a', 's0@a', 's1@a']);
  });

  it('closes a team of one agent under its head', () => {
    expect(layoutMap([team('a', 1)], wide).frames[0]!.box.h).toBe(87);
  });

  it('keeps two columns down to the width where they are still read, then one', () => {
    const teams = [team('a', 3), team('b', 3)];
    const narrow = layoutMap(teams, { width: 423, fold: 8 });
    expect(narrow.frames.map(f => [f.box.x, f.box.y])).toEqual([[22, 120], [22, 281]]);
    expect(narrow.width).toBe(348);
    for (const width of [424, 560]) expect(layoutMap(teams, { width, fold: 8 }).frames.map(f => f.box.y), String(width)).toEqual([120, 120]);
  });

  it('starts a row under the tallest team of the row above', () => {
    const map = layoutMap([team('a', 1), team('b', 5), team('c', 2)], wide);
    expect(map.frames[2]!.box).toMatchObject({ x: 22, y: 120 + 205 + 14 });
  });

  it('folds a team over 8 seats into one line', () => {
    const map = layoutMap([team('a', 8), team('b', 9)], wide);
    expect(map.frames[0]).toMatchObject({ folded: 0 });
    expect(map.frames[0]!.seats).toHaveLength(8);
    expect(map.frames[1]).toMatchObject({ head: 's0@b', folded: 9, seats: [], box: { h: 62 } });
  });

  it('unfolds a team named in open, and starts the next row below it', () => {
    const teams = [team('a', 9), team('b', 9), team('c', 2)];
    const map = layoutMap(teams, { ...wide, open: new Set(['a']) });
    expect(map.frames[0]).toMatchObject({ folded: 0, box: { h: 321 } });
    expect(map.frames[0]!.seats).toHaveLength(9);
    expect(map.frames[1]).toMatchObject({ folded: 9, box: { h: 62 } });
    expect(map.frames[2]!.box.y).toBe(120 + 321 + 14);
  });

  it('frames the machine\'s zone, down to 14 under the lowest team', () => {
    expect(layoutMap([team('a', 5), team('b', 3)], wide).zone).toEqual({ x: 8, y: 18, w: 646, h: 321 });
    expect(layoutMap([team('a', 5)], { width: 400, fold: 8 }).zone).toEqual({ x: 8, y: 18, w: 330, h: 321 });
  });

  it('gives a team without seats no head', () => {
    expect(layoutMap([team('a', 0)], wide).frames[0]).toMatchObject({ head: null, seats: [], folded: 0 });
  });

  it('draws the coordinator and the owner without any team', () => {
    const map = layoutMap([], wide);
    expect(map.frames).toEqual([]);
    expect(map.you.y).toBeGreaterThan(map.coordinator.y + map.coordinator.h);
  });

  it.each([400, 900])('overlaps no two boxes, at %i px, for 1 to 12 teams of 1 to 15 seats, folded or not', width => {
    const open = new Set(['t0', 't3', 't4']);
    for (const fold of [8, 15]) for (let count = 1; count <= 12; count++) for (let size = 1; size <= 15; size++) {
      const teams = Array.from({ length: count }, (_, i) => team(`t${i}`, ((size - 1 + i * 4) % 15) + 1));
      const map = layoutMap(teams, { width, fold, open });
      const outer = [map.coordinator, ...map.frames.map(f => f.box), map.you];
      expect(apart(outer)).toBe(true);
      expect(outer.every(b => inside(b, { x: 0, y: 0, w: map.width, h: map.height }))).toBe(true);
      expect(map.frames.every(f => inside(f.box, map.zone))).toBe(true);
      for (const f of map.frames) {
        expect(apart(f.seats.map(s => s.box))).toBe(true);
        expect(f.seats.every(s => inside(s.box, f.box))).toBe(true);
      }
    }
  });

  it('gives the same map for the same input, and leaves the input alone', () => {
    const teams = [team('a', 4, [{ from: 's3@a', to: 's0@a' }]), team('b', 12)];
    const before = structuredClone(teams);
    expect(layoutMap(teams, wide)).toEqual(layoutMap(teams, wide));
    expect(teams).toEqual(before);
  });
});

describe('headOf', () => {
  it('is the seat that delegates and is not delegated to', () => {
    expect(headOf(team('a', 3, [{ from: 's1@a', to: 's2@a' }, { from: 's1@a', to: 's0@a' }]))).toBe('s1@a');
  });
  it('is the first seat on a cycle or without links', () => {
    expect(headOf(team('a', 3, [{ from: 's1@a', to: 's2@a' }, { from: 's2@a', to: 's1@a' }]))).toBe('s0@a');
    expect(headOf(team('a', 3))).toBe('s0@a');
  });
  it('ignores a link that leaves the team or loops on one seat', () => {
    expect(headOf(team('a', 2, [{ from: 's1@a', to: 's0@a' }, { from: 's1@a', to: 's1@a' }]))).toBe('s1@a');
    expect(headOf(team('a', 2, [{ from: 'x@b', to: 's0@a' }, { from: 's1@a', to: 'x@b' }]))).toBe('s0@a');
  });
  it('is null without seats', () => expect(headOf(team('a', 0))).toBeNull());
});

describe('flowOf', () => {
  it('counts the tasks of each direction, thicker as they add up', () => {
    const flow = flowOf([{ from: 'a', to: 'b' }, { from: 'b', to: 'a' }, { from: 'a', to: 'b' }]);
    expect(flow.map(f => [f.from, f.to, f.count])).toEqual([['a', 'b', 2], ['b', 'a', 1]]);
    expect(flow[0]!.width).toBeCloseTo(3.6);
    expect(flow[1]!.width).toBeCloseTo(2.3);
  });
  it('has no link without tasks', () => expect(flowOf([])).toEqual([]));
  it('draws no link from a seat to itself', () => {
    expect(flowOf([{ from: 'a', to: 'a' }, { from: 'a', to: 'b' }]).map(f => [f.from, f.to, f.count])).toEqual([['a', 'b', 1]]);
  });
});
