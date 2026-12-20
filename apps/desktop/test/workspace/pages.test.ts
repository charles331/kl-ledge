import { describe, expect, it } from 'vitest';
import { deserialize, detachGroup, empty, find, keyOf, MAIN, move, moveToWindow, open, pageMoves, pages, serialize, setLink, type Tab, type Workspace } from '../../src/workspace/model';

/** #128 « Pages »: as many detached windows as wanted, made from session tabs, and tabs sent to one already open. */
const S = (id: string): Tab => ({ kind: 'session', ref: id });
const keys = (w: Workspace, groupId: string) => w.groups.find(g => g.id === groupId)!.tabs.map(keyOf);
const winOf = (w: Workspace, key: string) => find(w, key)!.group.window;
const three = () => open(open(open(empty(), S('a')), S('b')), S('c'));

describe('pages: the detached windows, in order, each with its group and front tab', () => {
  it('none at first; one per window detached, front tab named', () => {
    expect(pages(three())).toEqual([]);
    const w = move(move(three(), 'session:a', { window: 'new' }), 'session:b', { window: 'new' });
    expect(pages(w).map(p => [p.window, keyOf(p.front!)])).toEqual([[winOf(w, 'session:a'), 'session:a'], [winOf(w, 'session:b'), 'session:b']]);
  });
});

describe('moveToWindow: a tab sent to a detached window already open', () => {
  it('joins that window\'s group, active and focused; its old group keeps the rest', () => {
    let w = move(three(), 'session:a', { window: 'new' });
    const win = winOf(w, 'session:a');
    w = moveToWindow(w, 'session:c', win);
    const g = find(w, 'session:c')!.group;
    expect(g.window).toBe(win);
    expect(keys(w, g.id)).toEqual(['session:a', 'session:c']);
    expect(g.tabs[g.active]).toEqual(S('c'));
    expect(w.focus).toBe(g.id);
    expect(keys(w, 'g1')).toEqual(['session:b']);
  });

  it('the last tab of another detached window leaves it: that window closes', () => {
    let w = move(move(three(), 'session:a', { window: 'new' }), 'session:b', { window: 'new' });
    const winA = winOf(w, 'session:a'), winB = winOf(w, 'session:b');
    w = moveToWindow(w, 'session:b', winA);
    expect(w.windows).toEqual([MAIN, winA]);
    expect(w.windows).not.toContain(winB);
  });

  it('to the main window: its focused group when it is there, else its first', () => {
    let w = move(three(), 'session:a', { window: 'new' });
    w = moveToWindow(w, 'session:a', MAIN);
    expect(winOf(w, 'session:a')).toBe(MAIN);
    expect(w.windows).toEqual([MAIN]);
  });

  it('unknown tab, unknown window or the tab\'s own window: no change', () => {
    const w = move(three(), 'session:a', { window: 'new' });
    expect(moveToWindow(w, 'session:zz', MAIN)).toBe(w);
    expect(moveToWindow(w, 'session:b', 'w99')).toBe(w);
    expect(moveToWindow(w, 'session:a', winOf(w, 'session:a'))).toBe(w);
  });
});

describe('detachGroup: every tab of a group into one new window', () => {
  it('a main group\'s tabs move together, in order, front tab and link kept; the main window keeps an empty group', () => {
    let w = setLink(open(three(), S('b')), 'g1', 'teal');
    w = detachGroup(w, 'g1');
    expect(w.windows).toHaveLength(2);
    const g = find(w, 'session:a')!.group;
    expect(g.window).not.toBe(MAIN);
    expect(g.tabs.map(keyOf)).toEqual(['session:a', 'session:b', 'session:c']);
    expect(keyOf(g.tabs[g.active]!)).toBe('session:b');
    expect(g.link).toBe('teal');
    expect(w.focus).toBe(g.id);
    expect(w.groups.filter(x => x.window === MAIN)).toHaveLength(1);
    expect(keys(w, 'g1')).toEqual([]);
  });

  it('a main group beside others goes away', () => {
    let w = open(three(), S('d'), 'right');
    const right = find(w, 'session:d')!.group.id;
    w = open(w, S('e'));
    w = detachGroup(w, right);
    expect(w.groups.some(g => g.id === right)).toBe(false);
    expect(find(w, 'session:e')!.group.window).toBe(find(w, 'session:d')!.group.window);
  });

  it('an empty group, a detached window\'s group or an unknown group: no change', () => {
    const w = move(three(), 'session:a', { window: 'new' });
    expect(detachGroup(w, find(w, 'session:a')!.group.id)).toBe(w);
    const e = empty();
    expect(detachGroup(e, 'g1')).toBe(e);
    expect(detachGroup(w, 'g99')).toBe(w);
  });
});

describe('no limit on pages', () => {
  it('fifty detached windows, each its own; saved and read back whole', () => {
    let w = empty();
    for (let i = 0; i < 51; i++) w = open(w, S(`s${i}`));
    for (let i = 0; i < 50; i++) w = move(w, `session:s${i}`, { window: 'new' });
    expect(w.windows).toHaveLength(51);
    expect(pages(w)).toHaveLength(50);
    expect(new Set(w.windows).size).toBe(51);
    const back = deserialize(serialize(w))!;
    expect(back.windows).toEqual(w.windows);
    expect(pages(back).map(p => keyOf(p.front!))).toEqual(pages(w).map(p => keyOf(p.front!)));
  });
});

describe('pageMoves: where a tab can go, for its menu and the palette', () => {
  it('in the main window: a new window, the detached ones, its group when it has several tabs', () => {
    let w = move(move(open(three(), S('d')), 'session:a', { window: 'new' }), 'session:b', { window: 'new' });
    expect(pageMoves(w, 'session:c')).toEqual({ newWindow: true, to: [winOf(w, 'session:a'), winOf(w, 'session:b')], group: 'g1' });
    w = move(w, 'session:d', { window: 'new' });
    expect(pageMoves(w, 'session:c')!.group).toBeNull();
  });

  it('alone in a detached window: no new window; the main window first, then the other detached ones', () => {
    const w = move(move(three(), 'session:a', { window: 'new' }), 'session:b', { window: 'new' });
    expect(pageMoves(w, 'session:a')).toEqual({ newWindow: false, to: [MAIN, winOf(w, 'session:b')], group: null });
    expect(pageMoves(w, 'session:zz')).toBeNull();
  });

  it('beside others in a detached window: a new window is offered', () => {
    const w = moveToWindow(move(three(), 'session:a', { window: 'new' }), 'session:b', winOf(move(three(), 'session:a', { window: 'new' }), 'session:a'));
    expect(pageMoves(w, 'session:a')).toEqual({ newWindow: true, to: [MAIN], group: null });
  });
});
