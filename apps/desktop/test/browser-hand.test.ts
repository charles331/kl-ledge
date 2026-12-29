import { describe, expect, it } from 'vitest';
import { SPLIT_MAX } from '../src/session/prefs';
import { actedSince, buttonOf, HAND_SPLIT, handSplit, hostOf, keyAction, keyInput, modifiersOf, pagePoint, type KeyLike } from '../src/session/browserHandInput';
import type { BrowserAction } from '../src/session/browserLive';

const key = (k: Partial<KeyLike> & { key: string }): KeyLike => ({ code: '', keyCode: 0, location: 0, repeat: false, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...k });

describe('pagePoint: the image drawn contain, a click lands in the page CSS px', () => {
  const page = { width: 1280, height: 800 };
  it('maps the image corners and centre when it fills the box', () => {
    const box = { left: 100, top: 50, width: 640, height: 400 };
    expect(pagePoint(100, 50, box, page)).toEqual({ x: 0, y: 0 });
    expect(pagePoint(740, 450, box, page)).toEqual({ x: 1280, y: 800 });
    expect(pagePoint(420, 250, box, page)).toEqual({ x: 640, y: 400 });
  });
  it('accounts for the bands of a box taller than the image, and refuses a click in them', () => {
    // 640 wide → scale 0.5, the image 400 high, centred in 600: bands of 100 above and below.
    const box = { left: 0, top: 0, width: 640, height: 600 };
    expect(pagePoint(320, 300, box, page)).toEqual({ x: 640, y: 400 });
    expect(pagePoint(320, 99, box, page)).toBeNull();
    expect(pagePoint(320, 501, box, page)).toBeNull();
  });
  it('accounts for side bands of a box wider than the image', () => {
    const box = { left: 0, top: 0, width: 1000, height: 400 };
    // scale 0.5, image 640 wide, left band 180.
    expect(pagePoint(180, 0, box, page)).toEqual({ x: 0, y: 0 });
    expect(pagePoint(179, 200, box, page)).toBeNull();
  });
  it('has nothing to map onto without a size', () => {
    expect(pagePoint(10, 10, { left: 0, top: 0, width: 100, height: 100 }, null)).toBeNull();
    expect(pagePoint(10, 10, { left: 0, top: 0, width: 0, height: 100 }, page)).toBeNull();
  });
});

describe('keys', () => {
  it('Shift Escape gives the hand back; a lone Escape goes to the page', () => {
    expect(keyAction(key({ key: 'Escape', shiftKey: true }))).toBe('give');
    expect(keyAction(key({ key: 'Escape' }))).toBe('page');
    expect(keyAction(key({ key: 'Escape', shiftKey: true, ctrlKey: true }))).toBe('page');
  });
  it('Ctrl V and Shift Insert are pasted from this machine, other chords go to the page', () => {
    expect(keyAction(key({ key: 'v', ctrlKey: true }))).toBe('paste');
    expect(keyAction(key({ key: 'V', metaKey: true }))).toBe('paste');
    expect(keyAction(key({ key: 'Insert', shiftKey: true }))).toBe('paste');
    expect(keyAction(key({ key: 'a', ctrlKey: true }))).toBe('page');
    expect(keyAction(key({ key: 'v', ctrlKey: true, shiftKey: true }))).toBe('page');
  });
  it('a composition is left to the IME (its text comes as one insert)', () => {
    expect(keyAction(key({ key: 'Process' }))).toBe('ignore');
    expect(keyAction(key({ key: 'Dead' }))).toBe('ignore');
    expect(keyAction(key({ key: 'a', isComposing: true }))).toBe('ignore');
  });
  it('a typing key carries its text, Enter a carriage return, the others none', () => {
    expect(keyInput('keydown', key({ key: 'é', code: 'Digit2', keyCode: 50 }))).toMatchObject({ type: 'keyDown', text: 'é', unmodifiedText: 'é', windowsVirtualKeyCode: 50 });
    expect(keyInput('keydown', key({ key: 'Enter', code: 'Enter', keyCode: 13 }))).toMatchObject({ type: 'keyDown', text: '\r' });
    const tab = keyInput('keydown', key({ key: 'Tab', code: 'Tab', keyCode: 9 }));
    expect(tab).toMatchObject({ type: 'rawKeyDown', key: 'Tab' });
    expect(tab).not.toHaveProperty('text');
    expect(keyInput('keydown', key({ key: 'a', ctrlKey: true }))).toMatchObject({ type: 'rawKeyDown', modifiers: 2 });
    expect(keyInput('keyup', key({ key: 'a', code: 'KeyA', keyCode: 65 }))).toEqual({ kind: 'key', type: 'keyUp', key: 'a', code: 'KeyA', modifiers: 0, windowsVirtualKeyCode: 65, location: 0, autoRepeat: false });
  });
  it('AltGr types its character (« @ » on a French keyboard, reported as Ctrl Alt), without Ctrl and Alt, which Chrome on Linux refuses to type', () => {
    expect(keyInput('keydown', key({ key: '@', ctrlKey: true, altKey: true }))).toMatchObject({ type: 'keyDown', text: '@', modifiers: 0 });
    expect(keyInput('keyup', key({ key: '@', ctrlKey: true, altKey: true }))).toMatchObject({ type: 'keyUp', modifiers: 0 });
    expect(keyInput('keydown', key({ key: '€', ctrlKey: true, altGraph: true }))).toMatchObject({ type: 'keyDown', text: '€', modifiers: 0 });
    // Shift stays; a real Ctrl Alt shortcut on a named key keeps its modifiers.
    expect(keyInput('keydown', key({ key: '|', ctrlKey: true, altKey: true, shiftKey: true }))).toMatchObject({ text: '|', modifiers: 8 });
    expect(keyInput('keydown', key({ key: 'Delete', code: 'Delete', ctrlKey: true, altKey: true }))).toMatchObject({ type: 'rawKeyDown', modifiers: 3 });
  });
  it('modifiers and buttons as CDP names them', () => {
    expect(modifiersOf({ altKey: true, ctrlKey: true, metaKey: true, shiftKey: true })).toBe(15);
    expect(modifiersOf({ altKey: false, ctrlKey: false, metaKey: false, shiftKey: true })).toBe(8);
    expect([0, 1, 2, 3, 4, 9].map(buttonOf)).toEqual(['left', 'middle', 'right', 'back', 'forward', 'none']);
  });
});

describe('the orange band, the dialog title, the pane', () => {
  const act = (at: string): BrowserAction => ({ toolId: 't', short: 'browser_click', at, objects: ['Se connecter'] });
  it('shows the agent action only when it came after the hand was taken', () => {
    const since = Date.parse('2026-12-29T10:00:00Z');
    expect(actedSince(act('2026-12-29T09:59:59Z'), since)).toBeNull();
    expect(actedSince(act('2026-12-29T10:00:01Z'), since)?.objects).toEqual(['Se connecter']);
    expect(actedSince(act('2026-12-29T10:00:01Z'), null)).toBeNull();
    expect(actedSince(null, since)).toBeNull();
  });
  it('names the page host', () => {
    expect(hostOf('https://intranet.exemple.be/connexion?x=1')).toBe('intranet.exemple.be');
    expect(hostOf('about:blank')).toBeNull();
    expect(hostOf(undefined)).toBeNull();
  });
  it('enlarges the pane, never shrinks a wider one', () => {
    expect(HAND_SPLIT).toBe(Math.min(0.74, SPLIT_MAX));
    expect(handSplit(0.5)).toBe(HAND_SPLIT);
    expect(handSplit(0.99)).toBe(0.99);
  });
});
