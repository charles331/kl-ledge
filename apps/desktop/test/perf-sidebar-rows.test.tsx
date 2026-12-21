import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen, within } from '@testing-library/react';
import { boot, closeDaemons, listSessions } from './helpers';

// Issue #126: a daemon push used to draw every row of the sidebar and every seat of the Atelier again, whichever session it was
// about. AutoMark is drawn by the tree's rows alone, SessionBot by the Atelier: their renders, by session, count what is drawn.
const drawn = vi.hoisted(() => new Map<string, number>());
const seated = vi.hoisted(() => new Map<string, number>());
vi.mock('../src/shell/SessionBot', async importOriginal => {
  const real = await importOriginal<typeof import('../src/shell/SessionBot')>();
  return {
    ...real,
    AutoMark: (p: Parameters<typeof real.AutoMark>[0]) => {
      const id = (p.session as unknown as { id: string }).id;
      drawn.set(id, (drawn.get(id) ?? 0) + 1);
      return real.AutoMark(p);
    },
    SessionBot: (p: Parameters<typeof real.SessionBot>[0]) => {
      seated.set(p.session.id, (seated.get(p.session.id) ?? 0) + 1);
      return real.SessionBot(p);
    }
  };
});

afterEach(async () => { cleanup(); localStorage.clear(); await closeDaemons(); });

const pause = (ms: number) => act(() => new Promise<void>(r => setTimeout(r, ms)));

describe('the sidebar and the Atelier draw only what a push changes (#126)', () => {
  // Found by review-qa: a row keyed on the wall clock's minute kept « just now » after its session's own minute had passed.
  it('a row\'s « 1 min » comes as soon as its own age crosses the minute, on any update of the tree', async () => {
    const now = Math.floor(Date.now() / 60_000) * 60_000 + 10_000;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    try {
      const sessions = listSessions();
      const nova = sessions.find(s => s.name === 'Nova')!;
      nova.lastActivityAt = new Date(now - 30_000).toISOString();
      const { side, d } = await boot({ sessions });
      const tree = within(side.getByRole('tree', { name: 'Projects, branches and sessions' }));
      const time = () => tree.getByRole('treeitem', { name: /^Nova/ }).querySelector(':scope > .st-time')!;
      expect(time()).toHaveTextContent('now');
      await pause(500);
      clock.mockReturnValue(now + 40_000);
      d.upsert({ ...sessions.find(s => s.name === 'Otto')!, topic: 'An unrelated update' });
      await pause(300);
      expect(time()).toHaveTextContent('1 min');
    } finally { clock.mockRestore(); }
  });

  it('an update of one session draws its row again, not the others', async () => {
    const sessions = listSessions();
    const { d } = await boot({ sessions });
    await screen.findAllByRole('treeitem');
    await pause(300);
    expect(drawn.size).toBeGreaterThan(1);
    const [one, ...rest] = sessions;
    drawn.clear();
    d.upsert({ ...one!, topic: 'Autre chose', lastActivityAt: new Date().toISOString() });
    await pause(300);
    expect([...drawn.keys()].some(id => id.endsWith(one!.id))).toBe(true);
    for (const s of rest) expect([...drawn.keys()].filter(id => id.endsWith(s.id))).toEqual([]);
  });

  it('an update of one session draws its Atelier seat again, not the others', async () => {
    const sessions = listSessions();
    const { d } = await boot({ sessions });
    await screen.findAllByRole('treeitem');
    await pause(300);
    expect(seated.size).toBeGreaterThan(1);
    const [one, ...rest] = sessions;
    seated.clear();
    d.upsert({ ...one!, topic: 'Autre chose', lastActivityAt: new Date().toISOString() });
    await pause(300);
    expect([...seated.keys()].some(id => id.endsWith(one!.id))).toBe(true);
    for (const s of rest) expect([...seated.keys()].filter(id => id.endsWith(s.id))).toEqual([]);
  });
});
