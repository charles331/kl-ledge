import { describe, expect, it } from 'vitest';
import { cameraAt, cameraExpr } from '../apps/site/capture/zz-rec';

// The « What's up ? » camera (docs/whats-up/frame.ts, #195): ffmpeg crops each frame where cameraExpr says, and the poster where
// cameraAt says. Both must agree, or a poster would show another place than its clip.
const clip = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
/** The expression as ffmpeg reads it: numbers, `t`, `clip()` and arithmetic. */
const run = (expr: string, t: number): number => new Function('t', 'clip', `return ${expr}`)(t, clip) as number;

describe('the What\'s up camera', () => {
  const moves = [{ t: 2, to: 300, ms: 1000 }, { t: 5, to: 300, ms: 800 }, { t: 8, to: 40, ms: 500 }];

  it('holds still, glides, and rests where each move ends', () => {
    expect(run(cameraExpr(120, moves), 0)).toBe(120);
    expect(run(cameraExpr(120, moves), 2)).toBe(120);
    expect(run(cameraExpr(120, moves), 2.5)).toBeCloseTo(210);
    expect(run(cameraExpr(120, moves), 3)).toBe(300);
    expect(run(cameraExpr(120, moves), 7)).toBe(300);
    expect(run(cameraExpr(120, moves), 9)).toBe(40);
  });

  it('crops the poster where the clip is at that time', () => {
    for (const t of [0, 1.9, 2.2, 2.5, 2.8, 4, 8.1, 8.3, 20]) expect(cameraAt(120, moves, t)).toBe(Math.round(run(cameraExpr(120, moves), t)));
  });

  it('leaves a still camera as a number', () => {
    expect(cameraExpr(96.4, [])).toBe('96');
    expect(cameraExpr(96, [{ t: 1, to: 96, ms: 900 }])).toBe('96');
  });
});
