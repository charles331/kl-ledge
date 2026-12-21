import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen } from '@testing-library/react';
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
