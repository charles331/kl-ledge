import { beforeEach, describe, expect, it } from 'vitest';
import { createUpdater, phaseOf, updateReady } from '../src/update/store';
import { installedNotes } from '../src/update/notes';
import { fakeNative } from './update-helpers';

// Rust drives the updater (src-tauri/src/update.rs, kl-ledge/berth ADR 0014): the store only mirrors its state and sends
// check, install and the automatic-check switch. These tests stand in for Rust with `fakeNative`.
function setup(initial: Parameters<typeof fakeNative>[0] = {}) {
  const native = fakeNative(initial);
  const up = createUpdater({ bridge: async () => native.bridge, version: async () => '0.5.0' });
  return { native, up };
}

beforeEach(() => localStorage.clear());

describe('Rust\'s state in the views\' words', () => {
  it('a download being verified still reads as a check: « available » only once the installer is ready', () => {
    expect(phaseOf({ state: 'downloading', version: '0.6.0', auto: true, checkedAt: 1 })).toEqual({ kind: 'checking' });
    expect(phaseOf({ state: 'ready', version: '0.6.0', notes: 'Fixes', auto: true, checkedAt: 1 })).toEqual({ kind: 'available', version: '0.6.0', notes: 'Fixes' });
    expect(phaseOf({ state: 'upToDate', auto: true, checkedAt: 1 })).toEqual({ kind: 'current' });
    expect(phaseOf({ state: 'installing', version: '0.6.0', auto: true, checkedAt: 1 })).toEqual({ kind: 'installing', version: '0.6.0', percent: null });
    expect(phaseOf({ state: 'failed', during: 'install', auto: true, checkedAt: 1 })).toEqual({ kind: 'failed', during: 'install' });
    expect(phaseOf({ state: 'idle', auto: true, checkedAt: null })).toEqual({ kind: 'idle' });
  });
});

describe('the start', () => {
  it('reads Rust\'s state, hands it the saved switch and never checks by itself (Rust waits two minutes)', async () => {
    localStorage.setItem('desktop.update.auto', '0');
    localStorage.setItem('desktop.update.attempted', '0.6.0');
    const { native, up } = setup({ state: 'upToDate', checkedAt: 42 } as never);
    await up.start();
    expect(native.bridge.setAuto).toHaveBeenCalledWith(false);
    expect(native.bridge.check).not.toHaveBeenCalled();
    expect(up.get()).toMatchObject({ phase: { kind: 'current' }, auto: false, checkedAt: 42, app: '0.5.0' });
    expect(localStorage.getItem('desktop.update.checkedAt')).toBe('42');
    expect(localStorage.getItem('desktop.update.attempted')).toBeNull();
  });

  it('outside the app (no native updater) a check says up to date and nothing else happens', async () => {
    const up = createUpdater({ bridge: async () => null, version: async () => null });
    await up.start();
    expect(up.get().phase).toEqual({ kind: 'idle' });
    await up.check();
    expect(up.get().phase).toEqual({ kind: 'current' });
  });
});

describe('nothing is installed without a click', () => {
  it('a ready update shows the button; Rust installs only on install()', async () => {
    const { native, up } = setup();
    await up.start();
    native.emit({ state: 'checking' });
    expect(up.get().phase).toEqual({ kind: 'checking' });
    native.emit({ state: 'downloading', version: '0.6.0', checkedAt: 7 } as never);
    expect(updateReady(up.get())).toBe(false);
    native.emit({ state: 'ready', version: '0.6.0', notes: 'Fixes' } as never);
    expect(up.get().phase).toEqual({ kind: 'available', version: '0.6.0', notes: 'Fixes' });
    expect(updateReady(up.get())).toBe(true);
    expect(native.bridge.install).not.toHaveBeenCalled();
    await up.install();
    expect(native.bridge.install).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem('desktop.update.from')).toBe('0.5.0');
    expect(installedNotes('0.6.0')).toBe('Fixes');   // what the next launch shows once (#26)
  });

  it('install() without a ready update sends nothing', async () => {
    const { native, up } = setup({ state: 'downloading', version: '0.6.0' } as never);
    await up.start();
    await up.install();
    expect(native.bridge.install).not.toHaveBeenCalled();
  });

  it('a failed install is shown; Rust checks again later', async () => {
    const { native, up } = setup({ state: 'ready', version: '0.6.0', notes: '' } as never);
    await up.start();
    await up.install();
    native.emit({ state: 'installing', version: '0.6.0' } as never);
    expect(up.get().phase.kind).toBe('installing');
    native.emit({ state: 'failed', during: 'install' } as never);
    expect(up.get().phase).toEqual({ kind: 'failed', during: 'install' });
  });

  it('a refused install call shows the failure', async () => {
    const { native, up } = setup({ state: 'ready', version: '0.6.0', notes: '' } as never);
    native.bridge.install = async () => { throw new Error('ipc'); };
    await up.start();
    await up.install();
    expect(up.get().phase).toEqual({ kind: 'failed', during: 'install' });
  });
});

describe('the check button and the switch', () => {
  it('« Check » asks Rust, which reports through its event', async () => {
    const { native, up } = setup();
    await up.start();
    await up.check();
    expect(native.bridge.check).toHaveBeenCalledTimes(1);
  });

  it('the switch is remembered and handed to Rust', async () => {
    const { native, up } = setup();
    await up.start();
    up.setAuto(false);
    expect(localStorage.getItem('desktop.update.auto')).toBe('0');
    expect(native.bridge.setAuto).toHaveBeenLastCalledWith(false);
    up.setAuto(true);
    expect(localStorage.getItem('desktop.update.auto')).toBe('1');
    expect(native.bridge.setAuto).toHaveBeenLastCalledWith(true);
    expect(up.get().auto).toBe(true);
  });
});

describe('the notch learns of a waiting update', () => {
  it('holds the version in desktop.update.available while ready or installing, and drops it otherwise', async () => {
    const { native, up } = setup();
    await up.start();
    native.emit({ state: 'ready', version: '0.7.1', notes: '' } as never);
    expect(localStorage.getItem('desktop.update.available')).toBe('0.7.1');
    native.emit({ state: 'installing', version: '0.7.1' } as never);
    expect(localStorage.getItem('desktop.update.available')).toBe('0.7.1');
    native.emit({ state: 'failed', during: 'install' } as never);
    expect(localStorage.getItem('desktop.update.available')).toBeNull();
    native.emit({ state: 'upToDate' } as never);
    expect(localStorage.getItem('desktop.update.available')).toBeNull();
  });
});
