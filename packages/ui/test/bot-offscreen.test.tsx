import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act, cleanup } from '@testing-library/react';
import { Bot } from '../src/bots/Bot';

// jsdom has no IntersectionObserver: a stand-in that lets the test say which bots the window shows (#126).
let report: ((entries: Array<{ target: Element; isIntersecting: boolean }>) => void) | null = null;
const observed = new Set<Element>();
class FakeObserver {
  constructor(cb: (entries: Array<{ target: Element; isIntersecting: boolean }>) => void) { report = cb; }
  observe(el: Element) { observed.add(el); }
  unobserve(el: Element) { observed.delete(el); }
  disconnect() { observed.clear(); }
}
vi.stubGlobal('IntersectionObserver', FakeObserver);

const shown = (el: Element, isIntersecting: boolean) => act(() => { report!([{ target: el, isIntersecting }]); });
const mount = () => render(<Bot tool="claude" state="working" pose={1} size={32} theme="dark" seed="session-a" reducedMotion={false} />).container.querySelector('svg')!;

describe('A bot off screen', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(0); });
  afterEach(() => { cleanup(); vi.useRealTimers(); });

  it('plays as before until the observer has spoken', () => {
    const svg = mount();
    expect(svg.getAttribute('data-suspended')).toBe('false');
    expect(vi.getTimerCount()).toBeGreaterThan(0);
  });

  it('holds its loops and microgestures while scrolled out, and takes them up again in view', () => {
    const svg = mount();
    shown(svg, false);
    expect(svg.getAttribute('data-suspended')).toBe('true');
    expect(vi.getTimerCount()).toBe(0);
    shown(svg, true);
    expect(svg.getAttribute('data-suspended')).toBe('false');
    expect(vi.getTimerCount()).toBeGreaterThan(0);
  });

  it('leaves the other bots alone', () => {
    const a = mount(), b = mount();
    shown(a, false);
    expect(b.getAttribute('data-suspended')).toBe('false');
  });

  it('is no longer watched once unmounted', () => {
    const svg = mount();
    expect(observed.has(svg)).toBe(true);
    cleanup();
    expect(observed.has(svg)).toBe(false);
  });
});
