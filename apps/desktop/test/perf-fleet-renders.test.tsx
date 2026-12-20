import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup } from '@testing-library/react';
import { daemonStore } from '@ledge/fleet';
import { boot, closeDaemons, listSessions } from './helpers';

// Issue #126: how many times the whole shell renders for one daemon message. The shell calls useFleet once per render.
const shell = vi.hoisted(() => ({ n: 0 }));
vi.mock('../src/fleet/useFleet', async importOriginal => {
  const real = await importOriginal<typeof import('../src/fleet/useFleet')>();
  return { ...real, useFleet: (...a: Parameters<typeof real.useFleet>) => { shell.n++; return real.useFleet(...a); } };
});

afterEach(async () => { cleanup(); localStorage.clear(); await closeDaemons(); });

const pause = (ms: number) => act(() => new Promise<void>(r => setTimeout(r, ms)));
async function settle() { for (let seen = -1; seen !== shell.n;) { seen = shell.n; await pause(100); } }

describe('the shell renders only for what it shows (#126)', () => {
  it('previews and browser states of a session leave the shell alone; its update does not', async () => {
    const { d } = await boot({ sessions: listSessions() });
    await settle();
    const id = listSessions()[0]!.id;
    const before = shell.n;
    for (let i = 0; i < 10; i++) {
      d.preview(id, [`line ${i}`]);
      d.browser({ id, state: 'live', tabs: 1, url: `http://localhost/${i}` } as never);
      await pause(20);
    }
    await settle();
    expect(daemonStore.getState().previews.get(`local:${id}`)).toEqual(['line 9']);
    expect(daemonStore.getState().browsers.get(`local:${id}`)?.url).toBe('http://localhost/9');
    expect(shell.n - before).toBe(0);
    d.upsert({ ...listSessions()[0]!, topic: 'Autre chose' });
    await settle();
    expect(shell.n - before).toBeGreaterThan(0);
  });
});
