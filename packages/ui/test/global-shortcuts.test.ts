import { describe, expect, it } from 'vitest';
import { parseShortcutsStatus, parseShortcutTried, parseShortcutTry, registrableKey, toAccelerator } from '../src/globalShortcuts';

describe('global shortcuts', () => {
  it('a stored shortcut becomes the accelerator the plugin registers, ⊞ as Super, in the stored order', () => {
    expect(toAccelerator('Ctrl Alt L')).toBe('Ctrl+Alt+L');
    expect(toAccelerator('Ctrl Win Alt Shift K')).toBe('Ctrl+Super+Alt+Shift+K');
    expect(toAccelerator('Ctrl Alt ArrowLeft')).toBe('Ctrl+Alt+ArrowLeft');
    expect(toAccelerator('Win F12')).toBe('Super+F12');
    expect(toAccelerator('Ctrl Alt ,')).toBe('Ctrl+Alt+,');
  });

  it('a shortcut without a modifier, or with a key Windows cannot take, has no accelerator', () => {
    expect(toAccelerator('K')).toBeNull();
    expect(toAccelerator('Ctrl Alt É')).toBeNull();
    expect(toAccelerator('Ctrl Alt €')).toBeNull();
    expect(toAccelerator('Ctrl Alt F25')).toBeNull();
    expect(toAccelerator('Meta K')).toBeNull();
    expect(toAccelerator('')).toBeNull();
  });

  it('the keys Windows takes: letters, digits, F1 to F24, the named keys and plain punctuation', () => {
    for (const k of ['A', 'Z', '0', '9', 'F1', 'F24', 'Space', 'Tab', 'Enter', 'Home', 'PageDown', 'ArrowUp', '`', '\\', '/', ';']) expect(registrableKey(k), k).toBe(true);
    for (const k of ['É', '²', '€', '<', 'Escape', 'Dead', 'F0']) expect(registrableKey(k), k).toBe(false);
  });

  it('reads what the windows write, and nothing else', () => {
    const status = { reopen: { keys: 'Ctrl Alt L', active: false }, newSession: { keys: 'Ctrl Alt N', active: true }, theme: { keys: 'Ctrl Alt T', active: true } };
    expect(parseShortcutsStatus(JSON.stringify(status))).toEqual(status);
    expect(parseShortcutsStatus(JSON.stringify({ reopen: status.reopen }))).toBeNull();
    expect(parseShortcutsStatus('not json')).toBeNull();
    expect(parseShortcutsStatus(null)).toBeNull();
    expect(parseShortcutTry(JSON.stringify({ id: 'a', keys: 'Ctrl Alt K' }))).toEqual({ id: 'a', keys: 'Ctrl Alt K' });
    expect(parseShortcutTried(JSON.stringify({ id: 'a', keys: 'Ctrl Alt K' }))).toBeNull();
    expect(parseShortcutTried(JSON.stringify({ id: 'a', keys: 'Ctrl Alt K', ok: false }))).toEqual({ id: 'a', keys: 'Ctrl Alt K', ok: false });
  });
});
