import { describe, it, expect, afterEach, vi } from 'vitest';
import { countedLog } from '../src/log.js';

type Counted = { ev: 'refused'; reason: string; count: number };

describe('countedLog', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('emits one event per reason at each interval, with how many came, then the rest on stop', () => {
    vi.useFakeTimers();
    const events: Counted[] = [];
    const log = countedLog<Counted>((e) => events.push(e), 50);
    for (let i = 0; i < 3; i++) log.add({ ev: 'refused', reason: 'bad_path' });
    log.add({ ev: 'refused', reason: 'bad_token' });
    expect(events).toEqual([]);
    vi.advanceTimersByTime(50);
    expect(events).toEqual([{ ev: 'refused', reason: 'bad_path', count: 3 }, { ev: 'refused', reason: 'bad_token', count: 1 }]);
    // An interval with nothing to say says nothing.
    vi.advanceTimersByTime(50);
    expect(events).toHaveLength(2);
    log.add({ ev: 'refused', reason: 'bad_path' });
    log.stop();
    expect(events.at(-1)).toEqual({ ev: 'refused', reason: 'bad_path', count: 1 });
    // Stopped: no interval flushes any more.
    log.add({ ev: 'refused', reason: 'bad_path' });
    vi.advanceTimersByTime(500);
    expect(events).toHaveLength(3);
  });
});
