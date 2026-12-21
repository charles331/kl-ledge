import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen } from '@testing-library/react';
import { boot, closeDaemons, listSessions } from './helpers';

// Issue #126: a daemon push used to draw every row of the sidebar again, whichever session it was about. AutoMark is drawn by
// the tree's rows alone, once per principal: its renders, by session, count the rows drawn.
const drawn = vi.hoisted(() => new Map<string, number>());
vi.mock('../src/shell/SessionBot', async importOriginal => {
  const real = await importOriginal<typeof import('../src/shell/SessionBot')>();
  return {
    ...real,
    AutoMark: (p: Parameters<typeof real.AutoMark>[0]) => {
      const id = (p.session as unknown as { id: string }).id;
      drawn.set(id, (drawn.get(id) ?? 0) + 1);
      return real.AutoMark(p);
    }
  };
});

afterEach(async () => { cleanup(); localStorage.clear(); await closeDaemons(); });

const pause = (ms: number) => act(() => new Promise<void>(r => setTimeout(r, ms)));

describe('the sidebar draws only the rows a push changes (#126)', () => {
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
});
