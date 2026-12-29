import { describe, it, expect } from 'vitest';
import { BROWSER_FRAME_MAX, BROWSER_PASTE_MAX, BROWSER_TITLE_MAX, DaemonInfoSchema, PhoneClientMessageSchema, isBrowserMessage, parseClientMessage, parseServerMessage, withoutBrowserLive } from '../src/index.js';

const at = '2026-11-03T15:20:00.000Z';

describe('browser: the agent\'s browser, live', () => {
  it('a session\'s browser in each of its states', () => {
    expect(parseServerMessage({ type: 'browser.live', id: 's1', state: 'none', tabs: 0 })).toMatchObject({ state: 'none' });
    expect(parseServerMessage({ type: 'browser.live', id: 's1', state: 'off', tabs: 1, since: at })).toMatchObject({ state: 'off' });
    expect(parseServerMessage({ type: 'browser.live', id: 's1', state: 'live', tabs: 2, url: 'http://localhost:8733/m.html', title: 'Maquette', since: at,
      image: { at, url: 'http://localhost:8733/m.html', title: 'Maquette' } })).toMatchObject({ tabs: 2, image: { at } });
    expect(parseServerMessage({ type: 'browser.live', id: 's1', state: 'closed', tabs: 0, url: 'about:blank', closedAt: at, closed: 'tabs' })).toMatchObject({ closed: 'tabs' });
    for (const bad of [{ state: 'gone' }, { state: 'closed', closed: 'crashed' }, { state: 'live', tabs: -1 }, { state: 'live', title: 'x'.repeat(BROWSER_TITLE_MAX + 1) }])
      expect(() => parseServerMessage({ type: 'browser.live', id: 's1', tabs: 0, ...bad })).toThrow();
  });

  it('a frame of the film, or the last image kept; never more than its cap', () => {
    expect(parseServerMessage({ type: 'browser.frame', id: 's1', data: '/9j/4AAQ', at, width: 1280, height: 800, live: true })).toMatchObject({ live: true });
    expect(parseServerMessage({ type: 'browser.frame', id: 's1', data: '/9j/4AAQ', at, live: false })).toMatchObject({ live: false });
    expect(() => parseServerMessage({ type: 'browser.frame', id: 's1', data: 'x'.repeat(BROWSER_FRAME_MAX + 1), at, live: true })).toThrow();
    expect(() => parseServerMessage({ type: 'browser.frame', id: 's1', data: '', at, live: true })).toThrow();
  });

  it('each image says which page it is of, as the state says which page is shown', () => {
    expect(parseServerMessage({ type: 'browser.live', id: 's1', state: 'live', tabs: 2, page: '2.1', image: { at, page: '1.0' } })).toMatchObject({ page: '2.1', image: { page: '1.0' } });
    expect(parseServerMessage({ type: 'browser.frame', id: 's1', data: '/9j/4AAQ', at, page: '2.1', live: true })).toMatchObject({ page: '2.1' });
    expect(() => parseServerMessage({ type: 'browser.frame', id: 's1', data: '/9j/4AAQ', at, page: '', live: true })).toThrow();
  });

  it('watch, unwatch; enabling needs the person\'s confirmation', () => {
    expect(parseClientMessage({ type: 'browser.watch', id: 's1' })).toEqual({ type: 'browser.watch', id: 's1' });
    expect(parseClientMessage({ type: 'browser.unwatch', id: 's1' })).toEqual({ type: 'browser.unwatch', id: 's1' });
    expect(parseClientMessage({ type: 'browser.enable', rid: 'r1', confirmed: true })).toMatchObject({ confirmed: true });
    expect(() => parseClientMessage({ type: 'browser.enable', rid: 'r1' })).toThrow();
    expect(() => parseClientMessage({ type: 'browser.enable', rid: 'r1', confirmed: false })).toThrow();
    expect(parseServerMessage({ type: 'browser.enabled', rid: 'r1', outcome: 'refused', reason: 'not_configured' })).toMatchObject({ reason: 'not_configured' });
    expect(parseServerMessage({ type: 'browser.enabled', rid: 'r1', outcome: 'enabled', path: '/home/u/.config/playwright-mcp/config.json' })).toMatchObject({ outcome: 'enabled' });
  });
});

describe('browser: taking the hand on the agent\'s page', () => {
  it('take, give, and what the holder does: a click in the page\'s CSS px, a key, a paste', () => {
    expect(parseClientMessage({ type: 'browser.take', id: 's1' })).toEqual({ type: 'browser.take', id: 's1' });
    expect(parseClientMessage({ type: 'browser.give', id: 's1' })).toEqual({ type: 'browser.give', id: 's1' });
    expect(parseClientMessage({ type: 'browser.input', id: 's1', input: { kind: 'mouse', type: 'mousePressed', x: 120.5, y: 48, button: 'left', clickCount: 1, modifiers: 0 } })).toMatchObject({ input: { x: 120.5 } });
    expect(parseClientMessage({ type: 'browser.input', id: 's1', input: { kind: 'mouse', type: 'mouseWheel', x: 1, y: 1, deltaX: 0, deltaY: -120 } })).toMatchObject({ input: { deltaY: -120 } });
    expect(parseClientMessage({ type: 'browser.input', id: 's1', input: { kind: 'key', type: 'keyDown', key: 'é', code: 'Digit2', text: 'é' } })).toMatchObject({ input: { key: 'é' } });
    expect(parseClientMessage({ type: 'browser.input', id: 's1', input: { kind: 'key', type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 } })).toMatchObject({ input: { key: 'Escape' } });
    expect(parseClientMessage({ type: 'browser.input', id: 's1', input: { kind: 'text', text: 'motdepasse€' } })).toMatchObject({ input: { kind: 'text' } });
    expect(parseClientMessage({ type: 'browser.dialog.answer', id: 's1', accept: true })).toMatchObject({ accept: true });
  });

  it('refuses an input out of bounds: a point off any page, a key that is a sentence, an empty or huge paste, an unknown kind', () => {
    const bad = [
      { kind: 'mouse', type: 'mousePressed', x: -1, y: 0 }, { kind: 'mouse', type: 'mousePressed', x: Number.POSITIVE_INFINITY, y: 0 },
      { kind: 'mouse', type: 'mouseDown', x: 1, y: 1 }, { kind: 'mouse', type: 'mousePressed', x: 1, y: 1, clickCount: 9 },
      { kind: 'key', type: 'keyDown', text: 'x'.repeat(17) }, { kind: 'key', type: 'press' },
      { kind: 'text', text: '' }, { kind: 'text', text: 'x'.repeat(BROWSER_PASTE_MAX + 1) },
      { kind: 'script', source: 'alert(1)' }
    ];
    for (const input of bad) expect(() => parseClientMessage({ type: 'browser.input', id: 's1', input })).toThrow();
  });

  it('who has the hand, as each front sees it, why it ended, and a take refused', () => {
    expect(parseServerMessage({ type: 'browser.hand', id: 's1', holder: 'you' })).toMatchObject({ holder: 'you' });
    for (const ended of ['given', 'taken', 'closed', 'disconnected']) expect(parseServerMessage({ type: 'browser.hand', id: 's1', holder: 'none', ended })).toMatchObject({ ended });
    expect(parseServerMessage({ type: 'browser.hand', id: 's1', holder: 'none', refused: 'not_live' })).toMatchObject({ refused: 'not_live' });
    expect(() => parseServerMessage({ type: 'browser.hand', id: 's1', holder: 'me' })).toThrow();
  });

  it('the page\'s dialog, then its end', () => {
    expect(parseServerMessage({ type: 'browser.dialog', id: 's1', kind: 'confirm', message: 'Fermer la session ?', url: 'https://intranet.example/login' })).toMatchObject({ kind: 'confirm' });
    expect(parseServerMessage({ type: 'browser.dialog', id: 's1', closed: true })).toMatchObject({ closed: true });
    expect(() => parseServerMessage({ type: 'browser.dialog', id: 's1', kind: 'file' })).toThrow();
  });

  it('local only: every new message is a browser one, the capability is stripped across a link, and the phone has none of them', () => {
    for (const type of ['browser.take', 'browser.give', 'browser.input', 'browser.dialog.answer', 'browser.hand', 'browser.dialog']) expect(isBrowserMessage(type)).toBe(true);
    const daemon = DaemonInfoSchema.parse({ version: '1.0.0', install: 'npm', systemd: false, browserLive: true, browserHand: true });
    expect(withoutBrowserLive({ type: 'snapshot', daemon })).toEqual({ type: 'snapshot', daemon: { version: '1.0.0', install: 'npm', systemd: false } });
    for (const m of [{ type: 'browser.take', id: 's1' }, { type: 'browser.input', id: 's1', input: { kind: 'text', text: 'x' } }, { type: 'browser.give', id: 's1' }])
      expect(PhoneClientMessageSchema.safeParse(m).success).toBe(false);
  });

  it('an older daemon says nothing of the hand: no capability, no button', () => {
    expect(DaemonInfoSchema.parse({ version: '0.91.0', install: 'npm', systemd: false, browserLive: true }).browserHand).toBeUndefined();
  });
});
