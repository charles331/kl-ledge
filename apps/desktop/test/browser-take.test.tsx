import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { fakeSession } from '@ledge/fleet/test/mockDaemon';
import type { BrowserLive, ClientMessage, ServerMessage, ThreadItem } from '@ledge/protocol';
import { boot, closeDaemons } from './helpers';
import { resetBrowserLive } from '../src/session/browserLive';
import { HAND_SPLIT } from '../src/session/browserHandInput';

// jsdom has no PointerEvent: a MouseEvent that carries a pointerId stands in, so a test's clicks keep their coordinates.
if (typeof window.PointerEvent === 'undefined') {
  class PointerEventStub extends MouseEvent { pointerId: number; constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerId = init.pointerId ?? 1; } }
  (window as unknown as { PointerEvent: unknown }).PointerEvent = PointerEventStub;
}

vi.mock('@ledge/fleet', async importOriginal => ({ ...(await importOriginal<object>()), useImageUrl: () => ({ url: 'blob:t', failed: false }) }));

beforeEach(() => { localStorage.clear(); resetBrowserLive(); });
afterEach(async () => { cleanup(); localStorage.clear(); vi.restoreAllMocks(); await closeDaemons(); });

/** docs/mockups/ledge-browser-take-control.html: taking the hand in the agent's page, from the Navigateur tab. */
const URL = 'https://intranet.exemple.be/connexion';
const OTTO = fakeSession('otto', { name: 'Otto', cwd: '/w/intranet', state: 'waiting_input' });
const SINCE = new Date(Date.now() - 60_000).toISOString();
const live: Omit<BrowserLive, 'type'> = { id: 'otto', state: 'live', tabs: 1, url: URL, title: 'Connexion', since: SINCE, page: 'p1' };
const THREAD: ThreadItem[] = [{ kind: 'prompt', id: 'p1', at: SINCE, turn: 1, text: 'Récupère le rapport de novembre sur l’intranet.' }];
const click = (id: string, element: string, at: string): ThreadItem =>
  ({ kind: 'tool', id, at, turn: 1, tool: 'mcp__playwright__browser_click', label: 'browser_click', input: JSON.stringify({ element, ref: 'e1' }), status: 'success', files: [] }) as ThreadItem;

const pane = () => within(screen.getByRole('complementary', { name: 'Reading pane' }));
const split = () => (document.querySelector<HTMLElement>('.session-split')?.style.getPropertyValue('--split') ?? '');
const sent = (d: Awaited<ReturnType<typeof boot>>['d'], type: string) => d.received.filter(m => m.type === type);
const inputs = (d: Awaited<ReturnType<typeof boot>>['d']) => sent(d, 'browser.input').map(m => (m as Extract<ClientMessage, { type: 'browser.input' }>).input);

/** A daemon that takes the hand: the front that asks gets it, gives it back on `give`. */
async function openOtto(o: { hand?: boolean } = {}) {
  const booted = await boot({ sessions: [OTTO], daemon: { version: '0.92.0', install: 'npm', systemd: true, browserLive: true, ...(o.hand === false ? {} : { browserHand: true }) } });
  const { d, user } = booted;
  d.thread('otto', THREAD);
  d.browser(live);
  d.onMessage(m => {
    if (m.type === 'browser.take') d.push({ type: 'browser.hand', id: 'otto', holder: 'you' });
    if (m.type === 'browser.give') d.push({ type: 'browser.hand', id: 'otto', holder: 'none', ended: 'given' });
  });
  await user.click(booted.side.getByRole('button', { name: /^Otto/ }));
  await waitFor(() => expect(document.querySelector('.session-page')).toHaveAttribute('data-session', 'local:otto'));
  await user.click(document.querySelector<HTMLElement>('.ide-bar-browser')!);
  await waitFor(() => expect(sent(d, 'browser.watch').length).toBeGreaterThan(0));
  return booted;
}
/** The film's frame, with the page's CSS size the daemon puts on it while a front holds the hand. */
const frame = (d: Awaited<ReturnType<typeof boot>>['d']) => act(() => { d.frame({ id: 'otto', data: 'RlJBTUU=', at: new Date().toISOString(), width: 1280, height: 800, page: 'p1' }); });
async function take(b: Awaited<ReturnType<typeof openOtto>>) {
  await b.user.click(pane().getByRole('button', { name: 'Take control' }));
  await waitFor(() => expect(pane().getByText('You have control')).toBeVisible());
  frame(b.d);
  await waitFor(() => expect(screen.getByTestId('browser-screen').querySelector('img')).not.toBeNull());
  return screen.getByTestId('browser-screen');
}

describe('taking the hand in the agent’s page', () => {
  it('is offered only by a daemon that takes it', async () => {
    await openOtto({ hand: false });
    await waitFor(() => expect(pane().getByText('Otto is driving · read-only')).toBeVisible());
    expect(pane().queryByRole('button', { name: 'Take control' })).toBeNull();
  });

  it('« Take control »: asks the daemon, then blue, the band, the image focused and the pane enlarged; « Give control back » restores it and offers the message', async () => {
    const b = await openOtto();
    const before = split();
    const button = pane().getByRole('button', { name: 'Take control' });
    expect(button).toHaveAttribute('title', 'Click and type in this page yourself, for example to sign in');
    const el = await take(b);
    expect(sent(b.d, 'browser.take')).toEqual([{ type: 'browser.take', id: 'otto' }]);
    expect(el).toHaveClass('hand');
    expect(document.activeElement).toBe(el);
    expect(document.querySelector('.browser-band')).toHaveTextContent('Your clicks and typing go to Otto’s page. Ledge does not keep what you type. Shift Esc gives control back.');
    expect(split()).toBe(`${HAND_SPLIT * 100}%`);
    await b.user.click(pane().getByRole('button', { name: 'Give control back' }));
    await waitFor(() => expect(pane().getByText('Control given back. Tell Otto?')).toBeVisible());
    expect(sent(b.d, 'browser.give')).toEqual([{ type: 'browser.give', id: 'otto' }]);
    expect(split()).toBe(before);
    expect(pane().getByRole('textbox', { name: 'Message for Otto' })).toHaveValue('Done, I’m signed in.');
    // « Send » goes by the reply field's path, then the box goes.
    await b.user.click(pane().getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(sent(b.d, 'session.reply')).toEqual([{ type: 'session.reply', id: 'otto', text: 'Done, I’m signed in.' }]));
    expect(pane().queryByText('Control given back. Tell Otto?')).toBeNull();
  });

  it('every key goes to the page while the image has the focus, Escape included; Shift Escape gives the hand back with the message', async () => {
    const b = await openOtto();
    const el = await take(b);
    fireEvent.keyDown(el, { key: 'é', code: 'Digit2', keyCode: 50 });
    fireEvent.keyUp(el, { key: 'é', code: 'Digit2', keyCode: 50 });
    fireEvent.keyDown(el, { key: 'Escape', code: 'Escape', keyCode: 27 });
    fireEvent.keyDown(el, { key: 'Tab', code: 'Tab', keyCode: 9 });
    expect(inputs(b.d).length).toBe(0); // in flight
    await waitFor(() => expect(inputs(b.d).map(i => `${i.kind}:${'type' in i ? i.type : ''}:${'key' in i ? i.key : ''}`)).toEqual(['key:keyDown:é', 'key:keyUp:é', 'key:rawKeyDown:Escape', 'key:rawKeyDown:Tab']));
    expect(inputs(b.d)[0]).toMatchObject({ text: 'é' });
    // Escape went to the page: the pane is still open, the hand still held.
    expect(pane().getByText('You have control')).toBeVisible();
    fireEvent.keyDown(el, { key: 'Escape', code: 'Escape', keyCode: 27, shiftKey: true });
    await waitFor(() => expect(pane().getByText('Control given back. Tell Otto?')).toBeVisible());
    expect(inputs(b.d).filter(i => 'key' in i && i.key === 'Escape' && (i.modifiers ?? 0) & 8)).toEqual([]);
    // « No message »: the box goes, nothing sent.
    await b.user.click(pane().getByRole('button', { name: 'No message' }));
    expect(pane().queryByText('Control given back. Tell Otto?')).toBeNull();
    expect(sent(b.d, 'session.reply')).toEqual([]);
  });

  it('pastes this machine’s clipboard as text; clicks land in the page’s CSS px', async () => {
    const b = await openOtto();
    const el = await take(b);
    fireEvent.paste(el, { clipboardData: { getData: (t: string) => (t === 'text/plain' ? 'code-418' : '') } });
    // The image laid out at 640×400 from (100, 50): half the page's 1280×800.
    vi.spyOn(el.querySelector('img')!, 'getBoundingClientRect').mockReturnValue({ left: 100, top: 50, width: 640, height: 400, right: 740, bottom: 450, x: 100, y: 50, toJSON: () => ({}) });
    fireEvent.pointerDown(el, { clientX: 420, clientY: 250, button: 0, buttons: 1, pointerId: 1 });
    fireEvent.pointerUp(el, { clientX: 420, clientY: 250, button: 0, buttons: 0, pointerId: 1 });
    // A press in the band beside the image does nothing.
    fireEvent.pointerDown(el, { clientX: 50, clientY: 250, button: 0, buttons: 1, pointerId: 1 });
    await waitFor(() => expect(inputs(b.d)).toEqual([
      { kind: 'text', text: 'code-418' },
      { kind: 'mouse', type: 'mousePressed', x: 640, y: 400, button: 'left', buttons: 1, clickCount: 1, modifiers: 0 },
      { kind: 'mouse', type: 'mouseReleased', x: 640, y: 400, button: 'left', buttons: 0, clickCount: 1, modifiers: 0 }
    ]));
  });

  it('a click made before the page’s size is known waits for it, then lands at the right place (the first click is not lost)', async () => {
    const b = await openOtto();
    await b.user.click(pane().getByRole('button', { name: 'Take control' }));
    await waitFor(() => expect(pane().getByText('You have control')).toBeVisible());
    // The film's frames say no size until the daemon's first still of the held page.
    act(() => { b.d.frame({ id: 'otto', data: 'RlJBTUU=', at: new Date().toISOString(), page: 'p1' }); });
    const el = screen.getByTestId('browser-screen');
    await waitFor(() => expect(el.querySelector('img')).not.toBeNull());
    vi.spyOn(el.querySelector('img')!, 'getBoundingClientRect').mockReturnValue({ left: 100, top: 50, width: 640, height: 400, right: 740, bottom: 450, x: 100, y: 50, toJSON: () => ({}) });
    fireEvent.pointerDown(el, { clientX: 420, clientY: 250, button: 0, buttons: 1, pointerId: 1 });
    fireEvent.pointerUp(el, { clientX: 420, clientY: 250, button: 0, buttons: 0, pointerId: 1 });
    fireEvent.keyDown(el, { key: 'a', code: 'KeyA', keyCode: 65 });
    await new Promise(r => setTimeout(r, 100));
    expect(inputs(b.d)).toEqual([]);
    frame(b.d);
    await waitFor(() => expect(inputs(b.d).map(i => `${i.kind}:${'type' in i ? i.type : ''}`)).toEqual(['mouse:mousePressed', 'mouse:mouseReleased', 'key:keyDown']));
    expect(inputs(b.d)[0]).toMatchObject({ x: 640, y: 400, clickCount: 1 });
  });

  it('taken by another Ledge window: back to watching, with nothing said and the pane’s size back', async () => {
    const b = await openOtto();
    await take(b);
    b.d.push({ type: 'browser.hand', id: 'otto', holder: 'other', ended: 'taken' });
    await waitFor(() => expect(pane().getByRole('button', { name: 'Take control' })).toBeVisible());
    expect(pane().queryByText('Control given back. Tell Otto?')).toBeNull();
    expect(split()).not.toBe(`${HAND_SPLIT * 100}%`);
  });

  it('closing the pane gives the hand back without the message, and the pane’s size back', async () => {
    const b = await openOtto();
    const before = split();
    await take(b);
    await b.user.click(pane().getByRole('button', { name: /^Close/ }));
    await waitFor(() => expect(sent(b.d, 'browser.give')).toEqual([{ type: 'browser.give', id: 'otto' }]));
    expect(split()).toBe(before);
  });

  it('the browser closing: the hand is lost and the closed side says it', async () => {
    const b = await openOtto();
    await take(b);
    act(() => {
      b.d.push({ type: 'browser.hand', id: 'otto', holder: 'none', ended: 'closed' });
      b.d.browser({ ...live, state: 'closed', tabs: 0, closedAt: new Date().toISOString(), closed: 'browser' });
    });
    await waitFor(() => expect(pane().getByText('Otto’s browser closed: you no longer have control.')).toBeVisible());
    expect(pane().queryByText('Control given back. Tell Otto?')).toBeNull();
  });

  it('the agent acting while the hand is held turns the band orange', async () => {
    const b = await openOtto();
    await take(b);
    act(() => { b.d.threadItem('otto', click('t9', 'Se connecter', new Date(Date.now() + 1000).toISOString())); });
    await waitFor(() => expect(document.querySelector('.browser-band.warn')).toHaveTextContent('Otto is acting on this page too: clicks « Se connecter ». Your actions may get mixed up.'));
  });

  it('shows the page’s dialog and sends the answer: confirm, alert, prompt, leaving the page', async () => {
    const b = await openOtto();
    await take(b);
    const dialog = (m: Omit<Extract<ServerMessage, { type: 'browser.dialog' }>, 'type' | 'id'>) => act(() => { b.d.push({ type: 'browser.dialog', id: 'otto', ...m }); });
    const box = () => within(screen.getByRole('alertdialog', { name: 'Message from the page' }));
    dialog({ kind: 'confirm', message: 'Une session est déjà ouverte ailleurs. La fermer et continuer ici ?', url: URL });
    await waitFor(() => expect(box().getByText('intranet.exemple.be says')).toBeVisible());
    expect(box().getByText(/Une session est déjà ouverte/)).toBeVisible();
    await b.user.click(box().getByRole('button', { name: 'OK' }));
    dialog({ closed: true });
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    dialog({ kind: 'alert', message: 'Bonjour', url: URL });
    await waitFor(() => expect(box().getByRole('button', { name: 'OK' })).toBeVisible());
    expect(box().queryByRole('button', { name: 'Cancel' })).toBeNull();
    dialog({ closed: true });
    dialog({ kind: 'prompt', message: 'Votre nom ?', defaultPrompt: 'Max', url: URL });
    await waitFor(() => expect(box().getByRole('textbox')).toHaveValue('Max'));
    await b.user.click(box().getByRole('button', { name: 'Cancel' }));
    dialog({ closed: true });
    dialog({ kind: 'beforeunload', message: '', url: URL });
    await waitFor(() => expect(box().getByText('Leave this page? What you entered there may be lost.')).toBeVisible());
    await b.user.click(box().getByRole('button', { name: 'Leave' }));
    await waitFor(() => expect(sent(b.d, 'browser.dialog.answer')).toEqual([
      { type: 'browser.dialog.answer', id: 'otto', accept: true },
      { type: 'browser.dialog.answer', id: 'otto', accept: false },
      { type: 'browser.dialog.answer', id: 'otto', accept: true }
    ]));
  });
});
