import type { Locator, Page } from '@playwright/test';
import { record, type Crop } from './zz-rec';

// The « What's up ? » camera (#195). The page shows a clip in a 16:10 stage at most 708 px wide, so a film of the whole 1440×900
// window arrives at 0.49 and the app's 11 to 13 px text at about 6 px. A clip films an 864×540 frame instead (708 / 864 = 0.82,
// as agent-mode in 0.81.1), which follows the story from one place to the next, and carries its captions inside it.
// Master copy: recording copies it to apps/desktop/e2e/zz-frame.ts next to zz-rec.ts (docs/whats-up/README.md, « Recording »).

/** The filmed frame, in CSS pixels: the stage's 16:10, and the clip's size. */
export const FRAME = { w: 864, h: 540 } as const;
/** The captions' size in the frame: 18 px arrive at about 15 px in the stage. */
const CAPTION_PX = 18;
/** Room kept between what a frame shows and its edge. */
const MARGIN = 16;

/** What a frame must show: elements (all of them) or a rectangle of the page. */
export type Target = Locator | Locator[] | { x: number; y: number; width: number; height: number };

export type Shot = {
  /** Glides the frame (and its caption) onto `at` in `ms`, and returns once it is there. A target larger than the frame is cut
   *  around its centre, with a warning in the run's output. */
  look(at: Target, ms?: number): Promise<void>;
  /** The step's caption, inside the frame at its bottom (or its top, where the bottom holds what it explains); '' clears it. */
  caption(text: string, o?: { top?: boolean }): Promise<void>;
  /** The frame now, in page pixels: where the pointer may go. */
  area(): { x: number; y: number; w: number; h: number };
  /** The poster is the frame on screen now. */
  poster(): void;
  /** Stops the screencast and writes `<name>.mp4` (864×540) and `<name>-poster.png`. */
  stop(): Promise<void>;
};

/** Starts filming the 864×540 frame centred on `at`. */
export async function shoot(page: Page, name: string, at: Target, o: { crf?: number } = {}): Promise<Shot> {
  const view = page.viewportSize()!;
  let frame = place(await box(at), view);
  let top = false;
  const rec = await record(page, name, { crf: o.crf ?? 20, camera: { ...frame, w: FRAME.w, h: FRAME.h } });

  const draw = (text: string | null, ms: number) => page.evaluate(([t, f, onTop, px, vh, dur]) => {
    let el = document.getElementById('zz-caption');
    if (!el) {
      el = Object.assign(document.createElement('div'), { id: 'zz-caption' });
      el.style.cssText = 'position:fixed;transform:translateX(-50%);z-index:2147483646;box-sizing:border-box;' +
        `padding:8px 16px;border-radius:10px;background:rgba(20,18,16,.86);color:#fff;font:500 ${px}px/1.35 system-ui,sans-serif;` +
        'text-align:center;pointer-events:none;box-shadow:0 4px 16px rgba(0,0,0,.35)';
      document.body.append(el);
    }
    el.style.transition = `opacity .2s, left ${dur}ms cubic-bezier(.45,0,.55,1), top ${dur}ms cubic-bezier(.45,0,.55,1), bottom ${dur}ms cubic-bezier(.45,0,.55,1)`;
    el.style.maxWidth = `${f.w - 64}px`;
    el.style.left = `${f.x + f.w / 2}px`;
    if (onTop) { el.style.bottom = ''; el.style.top = `${f.y + 14}px`; } else { el.style.top = ''; el.style.bottom = `${vh - (f.y + f.h) + 14}px`; }
    if (t !== null) { el.textContent = t; el.style.opacity = t ? '1' : '0'; }
  }, [text, { ...frame, ...FRAME }, top, CAPTION_PX, view.height, ms] as const);

  return {
    async look(target, ms = 900) {
      const next = place(await box(target), view);
      if (next.x === frame.x && next.y === frame.y) return;
      frame = next;
      rec.move(frame.x, frame.y, ms);
      await draw(null, ms);
      await page.waitForTimeout(ms + 60);
    },
    async caption(text, c = {}) {
      top = !!c.top;
      await draw(text, 0);
    },
    area: () => ({ ...frame, ...FRAME }),
    poster: () => rec.poster(),
    stop: () => rec(),
  };
}

/** Where the pointer waits before the clip starts: in the lower right part of the first frame around `at`, out of its centre. */
export async function restPoint(page: Page, at: Target): Promise<{ x: number; y: number }> {
  const f = place(await box(at), page.viewportSize()!);
  return { x: f.x + Math.round(FRAME.w * 0.8), y: f.y + Math.round(FRAME.h * 0.72) };
}

/** The smallest rectangle holding every target. */
async function box(at: Target): Promise<{ x: number; y: number; width: number; height: number }> {
  if (!('boundingBox' in at) && !Array.isArray(at)) return at;
  const boxes = await Promise.all((Array.isArray(at) ? at : [at]).map(l => l.boundingBox()));
  if (boxes.some(b => !b)) throw new Error('frame: a target is not on screen');
  const x = Math.min(...boxes.map(b => b!.x)), y = Math.min(...boxes.map(b => b!.y));
  return { x, y, width: Math.max(...boxes.map(b => b!.x + b!.width)) - x, height: Math.max(...boxes.map(b => b!.y + b!.height)) - y };
}

/** The frame's top left corner, centred on `b` and kept inside the page. A target the frame cannot hold is cut, and the run says so:
 *  the clip is then watched for what that cut hides (a wide reply field is fine, half a dialog is not). */
export function place(b: { x: number; y: number; width: number; height: number }, view: { width: number; height: number }): Pick<Crop, 'x' | 'y'> {
  if (b.width > FRAME.w - 2 * MARGIN || b.height > FRAME.h - 2 * MARGIN) {
    console.warn(`frame: ${Math.round(b.width)}×${Math.round(b.height)} at ${Math.round(b.x)},${Math.round(b.y)} is cut by the ${FRAME.w}×${FRAME.h} frame`);
  }
  const clamp = (v: number, max: number) => Math.round(Math.min(Math.max(v, 0), max));
  return { x: clamp(b.x + b.width / 2 - FRAME.w / 2, view.width - FRAME.w), y: clamp(b.y + b.height / 2 - FRAME.h / 2, view.height - FRAME.h) };
}
