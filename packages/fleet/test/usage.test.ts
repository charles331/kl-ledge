import { describe, expect, it } from 'vitest';
import type { HarnessUsage, UsageStateMessage } from '@ledge/protocol';
import { isUnread, shownWindows, usageGroups } from '../src/usage.js';

const NOW = Date.parse('2026-12-28T20:00:00.000Z');
const R = '2026-12-29T01:00:00.000Z';
const state = (harnesses: HarnessUsage[]): UsageStateMessage => ({ type: 'usage.state', harnesses, alerts: [], prefs: { alert: 0.8 } });
const h = (harness: HarnessUsage['harness'], extra: Partial<HarnessUsage> = {}): HarnessUsage => ({
  harness, account: harness === 'claude' || harness === 'cursor' ? 'a1b2c3d4e5f6' : null, status: 'ok', readAt: new Date(NOW - 30_000).toISOString(),
  windows: [{ kind: 'five_hour', pct: 10, resetsAt: R }], ...extra
});

describe('fleet usage: agy ordering, multi-machine and pools', () => {
  it('orders harnesses deterministically: claude < codex < cursor < agy', () => {
    const states = new Map([['local', state([h('agy'), h('cursor'), h('codex'), h('claude')])]]);
    const g = usageGroups(states, () => true, NOW);
    expect(g.map(x => x.harness)).toEqual(['claude', 'codex', 'cursor', 'agy']);
  });

  it('keeps one agy group per machine (account: null), local first', () => {
    const states = new Map([
      ['devbox', state([h('agy', { windows: [{ kind: 'five_hour', pct: 20, resetsAt: R }] })])],
      ['local', state([h('agy', { windows: [{ kind: 'five_hour', pct: 5, resetsAt: R }] })])]
    ]);
    const g = usageGroups(states, () => true, NOW);
    expect(g.map(x => [x.key, x.machines, x.windows[0]?.pct])).toEqual([
      ['agy|@local', ['local'], 5],
      ['agy|@devbox', ['devbox'], 20]
    ]);
  });

  it('sorts pools deterministically (cursor, other, third_party_5h, third_party_week) and surfaces hot third-party pools', () => {
    const agy = usageGroups(new Map([['local', state([h('agy', {
      windows: [
        { kind: 'pool', pool: 'third_party_week', pct: 12, resetsAt: R },
        { kind: 'pool', pool: 'other', pct: 5, resetsAt: R },
        { kind: 'pool', pool: 'third_party_5h', pct: 84, resetsAt: R },
        { kind: 'pool', pool: 'cursor', pct: 2, resetsAt: R },
        { kind: 'five_hour', pct: 7, resetsAt: R },
        { kind: 'seven_day', pct: 2, resetsAt: R }
      ]
    })])]]), () => true, NOW)[0]!;

    const s = shownWindows(agy, 0.8);
    expect(s.five?.pct).toBe(7);
    expect(s.week?.pct).toBe(2);
    expect(s.pools.map(w => w.pool)).toEqual(['cursor', 'other', 'third_party_5h', 'third_party_week']);
    expect(s.hot.map(w => [w.kind, w.pool, w.pct])).toEqual([['pool', 'third_party_5h', 84]]);
  });

  it('marks agy PAYG (ok + fresh readAt + empty windows) as unread', () => {
    const g = usageGroups(new Map([['local', state([h('agy', { windows: [] })])]]), () => true, NOW)[0]!;
    expect(isUnread(g, NOW)).toBe(true);
  });
});
