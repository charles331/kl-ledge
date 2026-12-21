import { vi } from 'vitest';
import type { NativeUpdate, UpdateBridge } from '../src/update/bridge';

/** A stand-in for the Rust updater (src-tauri/src/update.rs): it holds a state, tells listeners as Rust's event would, and
 *  records what the view sends. `emit` plays a state change coming from Rust. */
export function fakeNative(initial: Partial<NativeUpdate> = {}) {
  let state = { state: 'idle', auto: true, checkedAt: null, ...initial } as NativeUpdate;
  const listeners = new Set<(s: NativeUpdate) => void>();
  const emit = (patch: Partial<NativeUpdate>) => {
    state = { ...state, ...patch } as NativeUpdate;
    for (const fn of [...listeners]) fn(state);
  };
  const bridge: UpdateBridge = {
    state: vi.fn(async () => state),
    listen: vi.fn(async (fn: (s: NativeUpdate) => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; }),
    check: vi.fn(async () => {}),
    install: vi.fn(async () => {}),
    setAuto: vi.fn(async (on: boolean) => { state = { ...state, auto: on }; })
  };
  return { bridge, emit, get: () => state };
}
