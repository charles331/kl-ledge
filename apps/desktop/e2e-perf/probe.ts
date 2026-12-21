// Issue #126 measuring probe, injected before the app boots (page.addInitScript). It records, in the page:
// - every message the daemon sockets deliver: its type, its size, and how long the app's handler ran on it;
// - long tasks (> 50 ms) and frame gaps (requestAnimationFrame deltas);
// - with `count`, every React commit and the components it rendered, through a stand-in for the DevTools hook
//   (a fiber rendered in a commit when React flagged it PerformedWork; a subtree whose children are the same objects
//   as before was not visited). Walking the tree costs time: timing runs leave `count` off.
export interface Probe {
  t0: number;
  msgs: { t: number; type: string; bytes: number; ms: number }[];
  long: { t: number; ms: number }[];
  frames: { t: number; d: number }[];
  commits: { t: number; n: number; names: Record<string, number> }[];
}

export function probe(count: boolean): void {
  const w = window as unknown as { __perf: Probe; __REACT_DEVTOOLS_GLOBAL_HOOK__?: unknown };
  const perf: Probe = { t0: performance.now(), msgs: [], long: [], frames: [], commits: [] };
  w.__perf = perf;

  const typeOf = (d: unknown) => (typeof d === 'string' ? /"type":"([^"]+)"/.exec(d.slice(0, 200))?.[1] ?? '?' : 'binary');
  const sizeOf = (d: unknown) => (typeof d === 'string' ? d.length : d instanceof ArrayBuffer ? d.byteLength : 0);
  // One entry per message, however many listeners the app put on the socket: their times add up.
  const seen = new WeakMap<Event, Probe['msgs'][number]>();
  const timed = (fn: (e: MessageEvent) => unknown) => function (this: WebSocket, e: MessageEvent) {
    const t = performance.now();
    try { return fn.call(this, e); } finally {
      const ms = performance.now() - t, was = seen.get(e);
      if (was) was.ms += ms; else { const m = { t, type: typeOf(e.data), bytes: sizeOf(e.data), ms }; seen.set(e, m); perf.msgs.push(m); }
    }
  };
  // Playwright's routeWebSocket puts its own WebSocket in the page after this script: whatever class lands on
  // window.WebSocket is wrapped as it is set, so the app's handlers are timed on the class it actually uses.
  const wrap = (Base: typeof WebSocket): typeof WebSocket => {
    class Timed extends Base {
      override addEventListener(type: string, fn: EventListenerOrEventListenerObject, o?: boolean | AddEventListenerOptions) {
        if (type === 'message' && typeof fn === 'function') return super.addEventListener(type, timed(fn as (e: MessageEvent) => unknown) as EventListener, o);
        return super.addEventListener(type, fn, o);
      }
      override set onmessage(fn: ((e: MessageEvent) => unknown) | null) { super.onmessage = fn ? timed(fn) : null; }
      override get onmessage() { return super.onmessage; }
    }
    return Timed as typeof WebSocket;
  };
  let current = wrap(window.WebSocket);
  Object.defineProperty(window, 'WebSocket', { configurable: true, get: () => current, set: (v: typeof WebSocket) => { current = wrap(v); } });

  try {
    new PerformanceObserver(l => { for (const e of l.getEntries()) perf.long.push({ t: e.startTime, ms: e.duration }); }).observe({ type: 'longtask', buffered: true });
  } catch { /* no longtask */ }
  let last = performance.now();
  const frame = (now: number) => { perf.frames.push({ t: now, d: now - last }); last = now; requestAnimationFrame(frame); };
  requestAnimationFrame(frame);

  if (!count) return;
  type Fiber = { tag: number; flags: number; type: unknown; elementType: unknown; child: Fiber | null; sibling: Fiber | null; alternate: Fiber | null };
  const COMPONENT = new Set([0, 1, 11, 14, 15]);
  const nameOf = (f: Fiber): string => {
    const t = (f.tag === 14 || f.tag === 15 ? (f.elementType as { type?: unknown })?.type ?? f.type : f.type) as { displayName?: string; name?: string; render?: { name?: string } } | null;
    return t?.displayName || t?.name || t?.render?.name || 'anonymous';
  };
  const walk = (f: Fiber, mounted: boolean, names: Record<string, number>) => {
    if (COMPONENT.has(f.tag) && (mounted || (f.flags & 1) === 1)) { const n = nameOf(f); names[n] = (names[n] ?? 0) + 1; }
    const prev = f.alternate;
    if (!mounted && prev && prev.child === f.child) return;
    for (let c = f.child; c; c = c.sibling) walk(c, mounted || c.alternate === null, names);
  };
  w.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    supportsFiber: true, isDisabled: false, renderers: new Map(),
    inject() { return 1; }, checkDCE() {}, onScheduleFiberRoot() {}, onCommitFiberUnmount() {}, onPostCommitFiberRoot() {},
    onCommitFiberRoot(_id: number, root: { current: Fiber }) {
      const names: Record<string, number> = {};
      walk(root.current, root.current.alternate === null, names);
      let n = 0; for (const k in names) n += names[k]!;
      perf.commits.push({ t: performance.now(), n, names });
    }
  };
}
