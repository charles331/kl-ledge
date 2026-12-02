import { describe, it, expect, vi, afterEach } from 'vitest';
import type { ShortcutsStatus } from '@ledge/ui/globalShortcuts';
import { createGlobalShortcuts, type Register } from '../src/shortcuts';

/** A Windows stand-in: what is held, by accelerator; `taken` holds keys another application has. Every call is logged in order. */
function windows(taken: string[] = []) {
  const held = new Map<string, () => void>();
  const log: string[] = [];
  const register: Register = async (accel, fn) => {
    log.push(`+${accel}`);
    if (taken.includes(accel) || held.has(accel)) throw new Error('HotKey already registered');
    held.set(accel, fn);
    return () => { log.push(`-${accel}`); held.delete(accel); };
  };
  return { held, log, register, press: (accel: string) => held.get(accel)?.() };
}
const handlers = () => ({ reopen: vi.fn(), newSession: vi.fn(), theme: vi.fn() });

afterEach(() => { vi.useRealTimers(); });

describe('the island’s global shortcuts', () => {
  it('registers Ctrl Alt N, Ctrl Alt T and the reopen shortcut at startup, each to its action, and says all are active', async () => {
    const w = windows(); const h = handlers(); const said: ShortcutsStatus[] = [];
    const c = createGlobalShortcuts(w.register, h, s => said.push(s));
    await c.start('Ctrl Alt L');
    expect([...w.held.keys()].sort()).toEqual(['Ctrl+Alt+L', 'Ctrl+Alt+N', 'Ctrl+Alt+T']);
    w.press('Ctrl+Alt+L'); w.press('Ctrl+Alt+N'); w.press('Ctrl+Alt+T');
    expect(h.reopen).toHaveBeenCalledOnce(); expect(h.newSession).toHaveBeenCalledOnce(); expect(h.theme).toHaveBeenCalledOnce();
    expect(said.at(-1)).toEqual({ reopen: { keys: 'Ctrl Alt L', active: true }, newSession: { keys: 'Ctrl Alt N', active: true }, theme: { keys: 'Ctrl Alt T', active: true } });
  });

  it('a combination Windows or another app holds at startup is said not active, and the others work', async () => {
    const w = windows(['Ctrl+Alt+L', 'Ctrl+Alt+T']); const said: ShortcutsStatus[] = [];
    const c = createGlobalShortcuts(w.register, handlers(), s => said.push(s));
    await c.start('Ctrl Alt L');
    expect([...w.held.keys()]).toEqual(['Ctrl+Alt+N']);
    expect(said.at(-1)).toEqual({ reopen: { keys: 'Ctrl Alt L', active: false }, newSession: { keys: 'Ctrl Alt N', active: true }, theme: { keys: 'Ctrl Alt T', active: false } });
  });

  it('a new reopen shortcut is registered first, and only then is the old one released', async () => {
    const w = windows(); const h = handlers();
    const c = createGlobalShortcuts(w.register, h, () => {});
    await c.start('Ctrl Alt L');
    w.log.length = 0;
    await c.setReopen('Ctrl Alt K');
    expect(w.log).toEqual(['+Ctrl+Alt+K', '-Ctrl+Alt+L']);
    w.press('Ctrl+Alt+K');
    expect(h.reopen).toHaveBeenCalledOnce();
    expect(c.status().reopen).toEqual({ keys: 'Ctrl Alt K', active: true });
  });

  it('a setting Windows refuses keeps the old combination working, and says the new one is not active', async () => {
    const w = windows(['Ctrl+Alt+K']);
    const c = createGlobalShortcuts(w.register, handlers(), () => {});
    await c.start('Ctrl Alt L');
    await c.setReopen('Ctrl Alt K');
    expect(w.held.has('Ctrl+Alt+L')).toBe(true);
    expect(c.status().reopen).toEqual({ keys: 'Ctrl Alt K', active: false });
  });

  it('a try holds the new keys beside the old ones; the setting that follows only swaps them, with no second registration', async () => {
    const w = windows();
    const c = createGlobalShortcuts(w.register, handlers(), () => {});
    await c.start('Ctrl Alt L');
    expect(await c.tryReopen('Ctrl Alt K')).toBe(true);
    expect([...w.held.keys()]).toContain('Ctrl+Alt+K');
    expect([...w.held.keys()]).toContain('Ctrl+Alt+L');
    w.log.length = 0;
    await c.setReopen('Ctrl Alt K');
    expect(w.log).toEqual(['-Ctrl+Alt+L']);
  });

  it('a try Windows refuses answers false and changes nothing; keys Windows cannot take are refused without asking it', async () => {
    const w = windows(['Ctrl+Alt+K']);
    const c = createGlobalShortcuts(w.register, handlers(), () => {});
    await c.start('Ctrl Alt L');
    expect(await c.tryReopen('Ctrl Alt K')).toBe(false);
    expect(await c.tryReopen('Ctrl Alt €')).toBe(false);
    expect(w.log.filter(x => x.includes('€'))).toEqual([]);
    expect(c.status().reopen).toEqual({ keys: 'Ctrl Alt L', active: true });
  });

  it('keys tried and never saved are released after the hold; the current ones stay', async () => {
    vi.useFakeTimers();
    const w = windows();
    const c = createGlobalShortcuts(w.register, handlers(), () => {}, 1000);
    await c.start('Ctrl Alt L');
    await c.tryReopen('Ctrl Alt K');
    await vi.advanceTimersByTimeAsync(1000);
    expect([...w.held.keys()].sort()).toEqual(['Ctrl+Alt+L', 'Ctrl+Alt+N', 'Ctrl+Alt+T']);
  });

  it('the last setting stays in effect when Windows answers out of order, and the overtaken one is released', async () => {
    const answer = new Map<string, () => void>(); const held = new Set<string>();
    const register: Register = accel => new Promise(res => {
      answer.set(accel, () => { held.add(accel); res(() => { held.delete(accel); }); });
      if (accel !== 'Ctrl+Alt+K') answer.get(accel)!();
    });
    const said: ShortcutsStatus[] = [];
    const c = createGlobalShortcuts(register, handlers(), s => said.push(s));
    await c.start('Ctrl Alt L');
    const k = c.setReopen('Ctrl Alt K');
    // K is asked of Windows, and J is set before Windows answers K.
    await vi.waitFor(() => expect(answer.has('Ctrl+Alt+K')).toBe(true));
    const j = c.setReopen('Ctrl Alt J');
    await new Promise(r => setTimeout(r, 0));
    answer.get('Ctrl+Alt+K')!();
    await Promise.all([k, j]);
    expect(c.status().reopen).toEqual({ keys: 'Ctrl Alt J', active: true });
    expect(said.at(-1)!.reopen).toEqual({ keys: 'Ctrl Alt J', active: true });
    expect([...held].sort()).toEqual(['Ctrl+Alt+J', 'Ctrl+Alt+N', 'Ctrl+Alt+T']);
  });

  it('after a refused setting, the next one Windows gives releases the combination that was still in effect', async () => {
    const w = windows(['Ctrl+Alt+K']);
    const c = createGlobalShortcuts(w.register, handlers(), () => {});
    await c.start('Ctrl Alt L');
    await c.setReopen('Ctrl Alt K');
    expect(c.status().reopen).toEqual({ keys: 'Ctrl Alt K', active: false });
    expect(w.held.has('Ctrl+Alt+L')).toBe(true);
    await c.setReopen('Ctrl Alt J');
    expect([...w.held.keys()].sort()).toEqual(['Ctrl+Alt+J', 'Ctrl+Alt+N', 'Ctrl+Alt+T']);
    expect(c.status().reopen).toEqual({ keys: 'Ctrl Alt J', active: true });
  });

  it('a try and a setting never overlap: the setting that follows a try swaps in the tried keys', async () => {
    const w = windows();
    const c = createGlobalShortcuts(w.register, handlers(), () => {});
    await c.start('Ctrl Alt L');
    const tried = c.tryReopen('Ctrl Alt K');
    const set = c.setReopen('Ctrl Alt K');
    expect(await tried).toBe(true);
    await set;
    expect(w.log.filter(x => x === '+Ctrl+Alt+K')).toHaveLength(1);
    expect([...w.held.keys()].sort()).toEqual(['Ctrl+Alt+K', 'Ctrl+Alt+N', 'Ctrl+Alt+T']);
  });

  it('coming back to a combination while Windows is still letting it go waits for that, and holds it active', async () => {
    // Windows keeps L until its release is let through: the plugin's unregister settles later.
    const native = new Set<string>(); const finish = new Map<string, () => void>();
    const register: Register = async accel => {
      if (native.has(accel)) throw new Error('HotKey already registered');
      native.add(accel);
      return () => new Promise<void>(res => { finish.set(accel, () => { native.delete(accel); res(); }); });
    };
    const c = createGlobalShortcuts(register, handlers(), () => {});
    await c.start('Ctrl Alt L');
    const k = c.setReopen('Ctrl Alt K');
    await vi.waitFor(() => expect(finish.has('Ctrl+Alt+L')).toBe(true));
    const l = c.setReopen('Ctrl Alt L');
    await new Promise(r => setTimeout(r, 0));
    finish.get('Ctrl+Alt+L')!();
    await vi.waitFor(() => expect(finish.has('Ctrl+Alt+K')).toBe(true));
    finish.get('Ctrl+Alt+K')!();
    await Promise.all([k, l]);
    expect(c.status().reopen).toEqual({ keys: 'Ctrl Alt L', active: true });
    expect([...native].sort()).toEqual(['Ctrl+Alt+L', 'Ctrl+Alt+N', 'Ctrl+Alt+T']);
  });

  it('keys Windows failed to let go stay held, and asking for them again finds them', async () => {
    const native = new Set<string>();
    const register: Register = async accel => {
      if (native.has(accel)) throw new Error('HotKey already registered');
      native.add(accel);
      return async () => { if (accel === 'Ctrl+Alt+L') throw new Error('unregister failed'); native.delete(accel); };
    };
    const c = createGlobalShortcuts(register, handlers(), () => {});
    await c.start('Ctrl Alt L');
    await c.setReopen('Ctrl Alt K');
    await c.setReopen('Ctrl Alt L');
    expect(c.status().reopen).toEqual({ keys: 'Ctrl Alt L', active: true });
  });

  it('dispose releases everything it holds', async () => {
    const w = windows();
    const c = createGlobalShortcuts(w.register, handlers(), () => {});
    await c.start('Ctrl Win Shift F5');
    expect(w.held.has('Ctrl+Super+Shift+F5')).toBe(true);
    c.dispose();
    expect(w.held.size).toBe(0);
  });

  it('dispose waits for Windows to let every shortcut go, and a release that fails leaves no unhandled rejection', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (e: unknown) => { unhandled.push(e); };
    process.on('unhandledRejection', onUnhandled);
    try {
      const let_: Array<() => void> = [];
      // Windows answers every release late, and refuses them all.
      const register: Register = async () => () => new Promise<void>((_, reject) => { let_.push(() => reject(new Error('UnregisterHotKey failed'))); });
      const c = createGlobalShortcuts(register, handlers(), () => {});
      await c.start('Ctrl Alt L');
      let done = false;
      const closing = Promise.resolve(c.dispose()).then(() => { done = true; });
      await new Promise(r => setTimeout(r, 0));
      expect(let_).toHaveLength(3);
      expect(done).toBe(false);
      let_.forEach(fail => fail());
      await closing;
      await new Promise(r => setTimeout(r, 0));
      expect(unhandled).toEqual([]);
    } finally { process.off('unhandledRejection', onUnhandled); }
  });

  it('a controller closed before it started asks Windows for nothing', async () => {
    const w = windows();
    const c = createGlobalShortcuts(w.register, handlers(), () => {});
    await c.dispose();
    await c.start('Ctrl Alt L');
    expect(w.log).toEqual([]);
  });

  it('dispose waits for a release already under way when the island closes during a setting change', async () => {
    let finishL!: () => void;
    const gate = new Promise<void>(resolve => { finishL = resolve; });
    let releasingL = false;
    const register: Register = async accel => async () => { if (accel === 'Ctrl+Alt+L') { releasingL = true; await gate; } };
    const c = createGlobalShortcuts(register, handlers(), () => {});
    await c.start('Ctrl Alt L');
    const change = c.setReopen('Ctrl Alt K');
    await vi.waitFor(() => expect(releasingL).toBe(true));
    let done = false;
    const closing = c.dispose().then(() => { done = true; });
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(done).toBe(false);
    finishL();
    await Promise.all([change, closing]);
    expect(done).toBe(true);
  });

  it('a shortcut Windows gives after the island closed is let go, and its failed release is not left unhandled', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (e: unknown) => { unhandled.push(e); };
    process.on('unhandledRejection', onUnhandled);
    try {
      let give: Array<() => void> = [];
      let released = 0;
      const register: Register = accel => new Promise(resolve => { give.push(() => resolve(async () => { released++; throw new Error(`UnregisterHotKey ${accel} failed`); })); });
      const c = createGlobalShortcuts(register, handlers(), () => {});
      const started = c.start('Ctrl Alt L');
      let done = false;
      const closing = c.dispose().then(() => { done = true; });
      await new Promise(r => setTimeout(r, 0));
      // Closing waits for the registrations Windows has not answered yet.
      expect(done).toBe(false);
      give.forEach(g => g()); give = [];
      await closing;
      expect(released).toBe(3);
      await started;
      await new Promise(r => setTimeout(r, 0));
      expect(unhandled).toEqual([]);
    } finally { process.off('unhandledRejection', onUnhandled); }
  });
});
