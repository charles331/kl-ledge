import { describe, expect, it } from 'vitest';
import { close, closeGroup, columns, deserialize, empty, find, focusNth, keyOf, MAIN, moveActive, moveActiveVertical, moveTo, open, place, serialize, split, type Tab, type Workspace } from '../../src/workspace/model';

// « Diviser en bas » (docs/mockups/ledge-split-down.md): one level, a column splits down, never right inside itself.
const S = (id: string): Tab => ({ kind: 'session', ref: id });
const shape = (w: Workspace) => columns(w).map(c => c.map(g => g.id));
const keys = (w: Workspace, groupId: string) => w.groups.find(g => g.id === groupId)!.tabs.map(keyOf);

/** Rex above Mila, Ivo in a column on their right: [[g1, g2], [g3]]. */
function stacked(): Workspace {
  let w = open(empty(), S('rex'));
  w = split(w, 'g1', true);
  w = open(w, S('mila'));
  w = split(w, 'g1');
  return open(w, S('ivo'));
}

describe('split down', () => {
  it('makes an empty group under the focused one, focused, offering the session left', () => {
    const w = split(open(empty(), S('rex')), 'g1', true);
    expect(shape(w)).toEqual([['g1', 'g2']]);
    expect(w.focus).toBe('g2');
    expect(w.groups[1]).toMatchObject({ tabs: [], below: true, from: 'rex' });
  });

  it('under a lower group adds one more group to the same column', () => {
    let w = split(open(empty(), S('rex')), 'g1', true);
    w = split(w, 'g2', true);
    expect(shape(w)).toEqual([['g1', 'g2', 'g3']]);
  });

  it('« Diviser à droite » from a stacked group adds a column right of that column', () => {
    const w = stacked();
    expect(shape(w)).toEqual([['g1', 'g2'], ['g3']]);
    expect(keys(w, 'g3')).toEqual(['session:ivo']);
    // From the upper group too: the new column goes after the whole column, never between Rex and Mila.
    expect(shape(split(w, 'g1'))).toEqual([['g1', 'g2'], ['g4'], ['g3']]);
  });

  it('is refused in a detached window', () => {
    const w = open(open(empty(), S('rex')), S('mila'), 'window');
    const win = find(w, 'session:mila')!.group;
    expect(split(w, win.id, true)).toBe(w);
  });
});

describe('closing in a column', () => {
  it('the lower group emptied goes, the one above takes its space', () => {
    const w = close(stacked(), 'session:mila');
    expect(shape(w)).toEqual([['g1'], ['g3']]);
  });

  it('the upper group emptied goes, the one under it heads the column (never joins the column on its left)', () => {
    let w = stacked();
    w = split(w, 'g3', true);
    w = open(w, S('pim'));
    expect(shape(w)).toEqual([['g1', 'g2'], ['g3', 'g4']]);
    w = close(w, 'session:ivo');
    expect(shape(w)).toEqual([['g1', 'g2'], ['g4']]);
    expect(w.groups.find(g => g.id === 'g4')!.below).toBeUndefined();
  });

  it('« Fermer le groupe » on an empty stacked group does the same', () => {
    let w = split(stacked(), 'g3', true);
    expect(shape(w)).toEqual([['g1', 'g2'], ['g3', 'g4']]);
    w = closeGroup(w, 'g4');
    expect(shape(w)).toEqual([['g1', 'g2'], ['g3']]);
    expect(w.focus).toBe('g3');
  });
});

describe('keys', () => {
  it('Ctrl 1…9 counts in reading order: columns left to right, top to bottom inside one', () => {
    const w = stacked();
    expect(focusNth(w, 1).focus).toBe('g1');
    expect(focusNth(w, 2).focus).toBe('g2');
    expect(focusNth(w, 3).focus).toBe('g3');
  });

  it('Ctrl Alt → from a lower group goes to the next column, Ctrl Alt ← back to the column on the left', () => {
    let w: Workspace = { ...stacked(), focus: 'g2' };
    w = moveActive(w, 1);
    expect(keys(w, 'g3')).toEqual(['session:ivo', 'session:mila']);
    expect(shape(w)).toEqual([['g1'], ['g3']]);
    w = moveActive(w, -1);
    expect(keys(w, 'g1')).toEqual(['session:rex', 'session:mila']);
  });

  it('Ctrl Alt ↓ / ↑ move the tab to the group below / above in its column', () => {
    let w = open({ ...stacked(), focus: 'g1' }, S('nova'));
    w = moveActiveVertical(w, 1);
    expect(keys(w, 'g2')).toEqual(['session:mila', 'session:nova']);
    expect(w.focus).toBe('g2');
    w = moveActiveVertical(w, -1);
    expect(keys(w, 'g1')).toEqual(['session:rex', 'session:nova']);
  });

  it('Ctrl Alt ↓ at the bottom of a column opens a group below with the tab, unless it is its group’s only tab', () => {
    let w = open(open(empty(), S('rex')), S('mila'));
    w = moveActiveVertical(w, 1);
    expect(shape(w)).toEqual([['g1', 'g2']]);
    expect(keys(w, 'g2')).toEqual(['session:mila']);
    expect(moveActiveVertical(w, 1)).toBe(w);
  });

  it('Ctrl Alt ↑ on a column’s top group does nothing', () => {
    const w = open(open(empty(), S('rex')), S('mila'));
    expect(moveActiveVertical(w, -1)).toBe(w);
  });
});

describe('dropping on a group’s bottom part', () => {
  it('opens a group below holding the tab, focused', () => {
    let w = open(open(empty(), S('rex')), S('mila'));
    w = moveTo(w, 'session:mila', { below: 'g1' });
    expect(shape(w)).toEqual([['g1', 'g2']]);
    expect(keys(w, 'g2')).toEqual(['session:mila']);
    expect(w.focus).toBe('g2');
  });

  it('on a lower group adds one more group to the same column', () => {
    let w = open(stacked(), S('nova'));
    w = moveTo(w, 'session:nova', { below: 'g2' });
    expect(shape(w)).toEqual([['g1', 'g2', 'g4'], ['g3']]);
  });

  it('on a stacked group’s right part opens a column right of that column', () => {
    let w = open(stacked(), S('nova'));
    w = moveTo(w, 'session:nova', { rightOf: 'g1' });
    expect(shape(w)).toEqual([['g1', 'g2'], ['g4'], ['g3']]);
  });

  it('a bottom-panel terminal placed below a group', () => {
    const w = place(open(empty(), S('rex')), { kind: 'terminal', ref: 'shell:1' }, { below: 'g1' });
    expect(shape(w)).toEqual([['g1', 'g2']]);
    expect(keys(w, 'g2')).toEqual(['terminal:shell:1']);
  });
});

describe('saved layouts', () => {
  it('stay version 1, the groups in reading order', () => {
    const json = JSON.parse(serialize(stacked())) as Workspace;
    expect(json.version).toBe(1);
    expect(json.groups.map(g => [g.id, g.below ?? false])).toEqual([['g1', false], ['g2', true], ['g3', false]]);
    expect(shape(deserialize(serialize(stacked()))!)).toEqual([['g1', 'g2'], ['g3']]);
  });

  it('an older Desktop, which knows no `below`, reads them as one row, nothing lost', () => {
    const old = JSON.parse(serialize(stacked()), (k, v) => (k === 'below' ? undefined : v)) as unknown;
    const w = deserialize(JSON.stringify(old))!;
    expect(shape(w)).toEqual([['g1'], ['g2'], ['g3']]);
    expect(w.groups.flatMap(g => g.tabs).map(keyOf)).toEqual(['session:rex', 'session:mila', 'session:ivo']);
  });

  it('a `below` with nothing above it, or in a detached window, is read as a column’s top', () => {
    const base = open(open(empty(), S('rex')), S('mila'), 'window');
    const json = JSON.parse(serialize(base)) as Workspace;
    json.groups = json.groups.map(g => ({ ...g, below: true as const }));
    const w = deserialize(JSON.stringify(json))!;
    expect(w.groups.every(g => g.below === undefined)).toBe(true);
    expect(columns(w, MAIN)).toHaveLength(1);
  });
});
