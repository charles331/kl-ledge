import { describe, expect, it } from 'vitest';
import { revealOffset } from '../src/ide/tabReveal';

// #167, decision D4: the strip scrolls so its tab in front is whole, and by as little as it can.
describe('revealOffset', () => {
  it('leaves a strip alone when its tab in front is already whole', () => {
    expect(revealOffset(100, 80, 0, 400)).toBe(0);
    expect(revealOffset(100, 80, 100, 400)).toBe(100);
    expect(revealOffset(100, 80, 20, 180)).toBe(20);
  });
  it('brings a tab cut at the right edge in by its end, not by its start', () => {
    // The Luna case: 109 px wide, cut 30 px past a 460 px strip; it ends flush with the edge.
    expect(revealOffset(380, 109, 0, 460)).toBe(29);
    expect(revealOffset(700, 100, 200, 400)).toBe(400);
  });
  it('brings a tab cut at the left edge in by its start', () => {
    expect(revealOffset(50, 80, 90, 400)).toBe(50);
    expect(revealOffset(0, 80, 10, 400)).toBe(0);
  });
  it('shows a tab wider than its strip from its start', () => {
    expect(revealOffset(300, 500, 0, 400)).toBe(300);
  });
});
