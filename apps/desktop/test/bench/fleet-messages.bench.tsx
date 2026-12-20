import { afterEach, describe, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import WebSocket from 'ws';
import { Profiler, createElement, type ComponentType } from 'react';
import { daemonStore, type DaemonClient } from '@ledge/fleet';
import type { ServerMessage, Session, ThreadItem } from '@ledge/protocol';
import { createMockDaemon, fakeSession } from '@ledge/fleet/test/mockDaemon';
import { createDesktopFleet } from '../../src/fleet/useFleet';
import { App } from '../../src/App';
import { PROJECTS, preloadChunks, seedAtelier } from '../helpers';

// Issue #126: what one daemon message costs the whole app, on BENCH_SESSIONS sessions (40 by default). Not part of the suite:
// `pnpm -C apps/desktop exec vitest run --config vitest.bench.config.ts`. jsdom is slower than WebView2: compare runs, not
// absolute times. The shell calls useFleet once per render, which counts its renders.
const shell = vi.hoisted(() => ({ n: 0 }));
vi.mock('../../src/fleet/useFleet', async importOriginal => {
  const real = await importOriginal<typeof import('../../src/fleet/useFleet')>();
  return { ...real, useFleet: (...a: Parameters<typeof real.useFleet>) => { shell.n++; return real.useFleet(...a); } };
});

const N = Number(process.env.BENCH_SESSIONS ?? 40);
const DIRS = ['/w/ledge', '/w/pay', '/tmp', '/w/harness-assistant'];
const sessions: Session[] = Array.from({ length: N }, (_, i) => fakeSession(`s${i}`, { name: `S${i}`, cwd: DIRS[i % DIRS.length]!, state: i % 3 === 0 ? 'working' : 'idle', startedAt: new Date(Date.UTC(2026, 11, 1, 0, i)).toISOString() }));
const at = (n: number) => new Date(Date.UTC(2026, 11, 2, 0, 0, 0, n * 1000)).toISOString();
const prompt = (id: string): ThreadItem => ({ kind: 'prompt', id, at: at(0), turn: 1, text: 'go' }) as ThreadItem;

let d: Awaited<ReturnType<typeof createMockDaemon>> | null = null;
afterEach(async () => { cleanup(); localStorage.clear(); await d?.close(); d = null; });
const pause = (ms: number) => act(() => new Promise<void>(r => setTimeout(r, ms)));

describe('daemon messages (#126)', () => {
  it('measures the renders and the time of one message', async () => {
    await preloadChunks(); seedAtelier();
    d = await createMockDaemon(); d.machines([{ id: 'local', label: 'Local' }]); d.projects(PROJECTS);
    for (const s of sessions) d.upsert(s);
    d.thread('s0', [prompt('p1')]); d.thread('s6', [prompt('q1')]);
    const client = createDesktopFleet({ url: d.url, WebSocketImpl: WebSocket });
    let commits = 0, actual = 0;
    render(createElement(Profiler, { id: 'app', onRender: (_id, _phase, ms) => { commits++; actual += ms; } }, createElement(App as ComponentType<{ client?: DaemonClient }>, { client })));
    await screen.findByRole('button', { name: /^S0,/ }, { timeout: 10_000 });
    for (let i = 0; i < 20; i++) await pause(100);
    const run = (label: string, make: (i: number) => ServerMessage, k = 50) => {
      commits = 0; actual = 0; shell.n = 0;
      const t0 = performance.now();
      for (let i = 0; i < k; i++) act(() => { daemonStore.apply(make(i)); });
      const wall = performance.now() - t0;
      console.log(`[bench] ${label}: ${(commits / k).toFixed(1)} commits, ${(shell.n / k).toFixed(1)} shell renders, React ${(actual / k).toFixed(1)} ms, wall ${(wall / k).toFixed(1)} ms (per message)`);
    };
    const updated = (id: string, hour: number) => (i: number): ServerMessage => ({ type: 'session.updated', session: { ...sessions[Number(id.slice(1))]!, id: `local:${id}`, lastActivityAt: new Date(Date.UTC(2026, 11, 3, hour, 0, i)).toISOString() } });
    run('atelier · session.preview', i => ({ type: 'session.preview', id: 'local:s0', lines: [`l${i}`] }));
    for (let r = 0; r < 3; r++) run(`atelier · session.updated #${r}`, updated('s0', r));
    // A session's page open (its thread), the others' messages.
    await userEvent.setup().click(screen.getByRole('button', { name: /^S0,/ }));
    for (let i = 0; i < 20; i++) await pause(100);
    run('S0 open · session.preview of S5', i => ({ type: 'session.preview', id: 'local:s5', lines: [`o${i}`] }));
    run('S0 open · session.thread.item of S6', i => ({ type: 'session.thread.item', id: 'local:s6', item: prompt(`z${i}`) }));
    for (let r = 0; r < 3; r++) run(`S0 open · session.updated of S5 #${r}`, updated('s5', 10 + r));
    // The store alone.
    const t0 = performance.now();
    for (let i = 0; i < 2000; i++) daemonStore.apply({ type: 'session.preview', id: 'local:s0', lines: [`x${i}`] });
    console.log(`[bench] store.apply(session.preview) on ${N} sessions: ${((performance.now() - t0) / 2).toFixed(1)} µs`);
  }, 180_000);
});
