import { describe, it, expect, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import type { Register } from '../src/shortcuts';
import { useGlobalShortcuts } from '../src/useGlobalShortcuts';

const handlers = { reopen: vi.fn(), newSession: vi.fn(), theme: vi.fn() };

/** The island's hook around its shortcuts: React cannot await a cleanup, so a controller started again waits for the last one's closing. */
describe('useGlobalShortcuts', () => {
  it('asks for the keys at once when nothing is closing, and a controller started again waits for the last one to let its keys go', async () => {
    let letGo!: () => void;
    const gate = new Promise<void>(resolve => { letGo = resolve; });
    const first = vi.fn<Register>(async () => () => gate);
    const second = vi.fn<Register>(async () => () => {});
    const view = renderHook(({ register }) => useGlobalShortcuts('Ctrl Alt L', handlers, register), { initialProps: { register: first } });
    // The island's first registration is asked in the very turn it mounts.
    expect(first).toHaveBeenCalledTimes(3);
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
    view.rerender({ register: second });
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
    expect(second).not.toHaveBeenCalled();
    await act(async () => { letGo(); await new Promise(r => setTimeout(r, 0)); });
    expect(second).toHaveBeenCalledTimes(3);
    view.unmount();
  });
});
