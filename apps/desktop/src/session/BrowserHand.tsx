import { useEffect, useRef, useState, type FormEvent, type JSX, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import type { DaemonClient } from '@ledge/fleet';
import type { BrowserDialog, Session } from '@ledge/protocol';
import { Button } from '@ledge/ui/ui/Button';
import { Icon, ICONS } from '@ledge/ui/ui/icons';
import { useI18n } from '../i18n/lang';
import { SHELL_ICONS } from '../shell/icons';
import { buttonOf, buttonsOf, hostOf, keyAction, keyInput, modifiersOf, pagePoint, type Box, type KeyLike, type MouseButton, type PageSize } from './browserHandInput';
import type { BrowserAction, Frame } from './browserLive';

/**
 * The person has the hand on the agent's page (docs/mockups/ledge-browser-take-control.html): blue instead of red, and what
 * they do on the image goes to the agent's Chrome as CDP input (the daemon holds the list and refuses any other front). Nothing
 * typed is kept: keys and pasted text go straight to the socket, never into a state, a log or an error.
 */

/** Two presses this close in time and space make a double (then a triple) click, as the page expects. */
const MULTI_CLICK_MS = 500, MULTI_CLICK_PX = 5;
/** The most text one paste sends (the protocol's limit). */
const PASTE_MAX = 100_000;
/** A wheel's lines and pages, in CSS px (CDP's mouseWheel takes pixels). */
const LINE_PX = 16;

export interface HandSideProps {
  session: Session; client: DaemonClient;
  /** The image to show (the same choice as the live side), and the page's CSS size as the last frame said. */
  frame: Frame | null; size: PageSize | null;
  address: ReactNode;
  /** The agent's own browser action since the hand was taken: the orange band. */
  agent: BrowserAction | null;
  dialog: BrowserDialog | undefined;
  /** Gives the hand back; `offer`: the button or Maj Échap, which offer the message to the agent. */
  onGive(offer: boolean): void;
}

const keyOf = (e: KeyboardEvent): KeyLike => ({
  key: e.key, code: e.code, keyCode: e.keyCode, location: e.location, repeat: e.repeat,
  altKey: e.altKey, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey,
  altGraph: e.getModifierState?.('AltGraph') ?? false, isComposing: e.isComposing
});

type Spot = { x: number; y: number; box: Box };

export function HandSide(p: HandSideProps): JSX.Element {
  const { t } = useI18n();
  const tb = t.session.browser;
  const { session, client } = p;
  const screen = useRef<HTMLDivElement>(null);
  const img = useRef<HTMLImageElement>(null);
  const size = useRef(p.size);
  if (p.size) size.current = p.size;
  const send = (input: unknown) => client.send({ type: 'browser.input', id: session.id, input } as never);
  // The frames say the page's CSS size only once the hand is held: what the person does before the first of them waits,
  // in order, and goes with it (a click is placed then, with the image's place at the time of the click; null: nothing).
  const waiting = useRef<Array<() => unknown>>([]);
  const queue = (make: () => unknown) => {
    if (!size.current) { waiting.current.push(make); return; }
    const input = make();
    if (input) send(input);
  };
  useEffect(() => {
    if (!size.current || !waiting.current.length) return;
    for (const make of waiting.current.splice(0)) { const input = make(); if (input) send(input); }
  }, [p.size]); // eslint-disable-line react-hooks/exhaustive-deps

  // The hand taken: the image has the focus, so the keys go to the page at once.
  useEffect(() => { screen.current?.focus({ preventScroll: true }); }, []);
  // The tab hidden (another session's tab, another view): the hand goes back, without the message.
  const give = useRef(p.onGive);
  give.current = p.onGive;
  useEffect(() => {
    const el = screen.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([e]) => { if (e && !e.isIntersecting) give.current(false); });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  // The keys pressed in the page, so that each gets its key-up, and none stays held when the focus leaves.
  const pressed = useRef(new Map<string, KeyLike>());
  const releaseAll = () => { for (const k of pressed.current.values()) queue(() => keyInput('keyup', k)); pressed.current.clear(); };
  useEffect(() => () => releaseAll(), []); // eslint-disable-line react-hooks/exhaustive-deps
  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.target !== screen.current) return;
    const k = keyOf(e.nativeEvent);
    const action = keyAction(k);
    e.stopPropagation();
    if (action === 'give') { e.preventDefault(); releaseAll(); p.onGive(true); return; }
    // Ctrl V: the browser's own paste event brings this machine's clipboard (onPaste).
    if (action === 'paste' || action === 'ignore') return;
    e.preventDefault();
    pressed.current.set(k.code || k.key, k);
    queue(() => keyInput('keydown', k));
  };
  const onKeyUp = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.target !== screen.current) return;
    e.stopPropagation(); e.preventDefault();
    const k = keyOf(e.nativeEvent), at = k.code || k.key;
    if (!pressed.current.has(at)) return;
    pressed.current.delete(at);
    queue(() => keyInput('keyup', k));
  };
  const onPaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
    if (e.target !== screen.current) return;
    e.preventDefault(); e.stopPropagation();
    const text = e.clipboardData.getData('text/plain');
    if (text) queue(() => ({ kind: 'text', text: text.slice(0, PASTE_MAX) }));
  };

  // The mouse, in the page's CSS px; a press outside the image (the bands beside it) does nothing.
  const point = (x: number, y: number) => (img.current ? pagePoint(x, y, img.current.getBoundingClientRect(), size.current) : null);
  /** Where a pointer event fell on the image, kept as on screen: placed in the page when it is sent. */
  const spot = (x: number, y: number): Spot | null => (img.current ? { x, y, box: img.current.getBoundingClientRect() } : null);
  const place = (s: Spot) => pagePoint(s.x, s.y, s.box, size.current);
  const last = useRef<{ at: number; x: number; y: number; button: MouseButton; count: number } | null>(null);
  const down = useRef<{ button: MouseButton; count: number; at: Spot } | null>(null);
  const moving = useRef<number | null>(null);
  const inDialog = (e: { target: EventTarget }) => e.target instanceof Element && e.target.closest('.browser-dialog, .browser-dim') !== null;
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (inDialog(e)) return;
    e.preventDefault();
    screen.current?.focus({ preventScroll: true });
    const at = spot(e.clientX, e.clientY);
    // Beside the image (its bands), once the page's size is known: nothing. Before, the press waits and is placed then.
    if (!at || (size.current && !place(at))) return;
    // Double and triple clicks are counted on screen: the page's scale does not change between two clicks.
    const button = buttonOf(e.button), now = performance.now(), l = last.current;
    const count = l && l.button === button && now - l.at < MULTI_CLICK_MS && Math.hypot(l.x - at.x, l.y - at.y) < MULTI_CLICK_PX ? Math.min(3, l.count + 1) : 1;
    last.current = { at: now, x: at.x, y: at.y, button, count };
    down.current = { button, count, at };
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const buttons = buttonsOf(e.buttons), modifiers = modifiersOf(e);
    queue(() => { const pt = place(at); return pt && { kind: 'mouse', type: 'mousePressed', ...pt, button, buttons, clickCount: count, modifiers }; });
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (inDialog(e) || moving.current !== null) return;
    const { clientX, clientY, buttons } = e, modifiers = modifiersOf(e);
    // One move per frame at most: the page needs the hover, not every pixel.
    moving.current = requestAnimationFrame(() => {
      moving.current = null;
      // A hover before the page's size is known is not kept: the next one says where the mouse is.
      const pt = point(clientX, clientY);
      if (pt) send({ kind: 'mouse', type: 'mouseMoved', ...pt, button: down.current?.button ?? 'none', buttons: buttonsOf(buttons), modifiers });
    });
  };
  useEffect(() => () => { if (moving.current !== null) cancelAnimationFrame(moving.current); }, []);
  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = down.current;
    if (!d) return;
    down.current = null;
    // Released past the image's edge: where it was pressed, so the page still gets its release.
    const up = spot(e.clientX, e.clientY), buttons = buttonsOf(e.buttons), modifiers = modifiersOf(e);
    queue(() => { const pt = (up && place(up)) ?? place(d.at); return pt && { kind: 'mouse', type: 'mouseReleased', ...pt, button: d.button, buttons, clickCount: d.count, modifiers }; });
  };
  const onWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (inDialog(e)) return;
    const at = spot(e.clientX, e.clientY);
    if (!at) return;
    const k = e.deltaMode === 1 ? LINE_PX : e.deltaMode === 2 ? (img.current?.clientHeight ?? 600) : 1;
    const deltaX = e.deltaX * k, deltaY = e.deltaY * k, modifiers = modifiersOf(e);
    queue(() => { const pt = place(at); return pt && { kind: 'mouse', type: 'mouseWheel', ...pt, deltaX, deltaY, modifiers }; });
  };

  const what = p.agent ? agentText(p.agent, tb) : null;
  return (
    <>
      <div className="browser-live-head">
        <span className="browser-hand-badge"><Icon d={SHELL_ICONS.hand} size={12} />{tb.youHave}</span>
        <span className="spacer" />
        <Button variant="primary" size="sm" onClick={() => p.onGive(true)}>{tb.giveBack}</Button>
      </div>
      {p.address}
      {what !== null
        ? <div className="browser-band warn" role="status"><Icon d={ICONS.warning.d} size={14} /><span>{tb.agentToo(session.name, what)}</span></div>
        : <div className="browser-band"><span>{tb.handBand.lead(session.name)}<kbd>{tb.handBand.key}</kbd>{tb.handBand.rest}</span></div>}
      <div ref={screen} className="browser-screen hand" data-testid="browser-screen" tabIndex={0} role="application" aria-label={tb.youHave}
        onKeyDown={onKeyDown} onKeyUp={onKeyUp} onPaste={onPaste} onBlur={releaseAll}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} onWheel={onWheel}
        onContextMenu={e => e.preventDefault()}>
        {p.frame && <img ref={img} src={p.frame.src} alt={tb.live} draggable={false} />}
        {p.dialog && !p.dialog.closed && <><span className="browser-dim" /><PageDialog key={`${p.dialog.kind}\n${p.dialog.message ?? ''}\n${p.dialog.defaultPrompt ?? ''}`} dialog={p.dialog} onAnswer={(accept, text) => client.send({ type: 'browser.dialog.answer', id: session.id, accept, ...(text !== undefined ? { text } : {}) })} /></>}
      </div>
    </>
  );
}

/** « clique « Se connecter » »: the live view's verb, lower case, and its objects in « ». */
function agentText(a: BrowserAction, tb: ReturnType<typeof useI18n>['t']['session']['browser']): string {
  const verb = (tb.verbs[a.short] ?? a.short).toLowerCase();
  const head = a.fields !== undefined ? `${verb} ${tb.fields(a.fields)}` : a.seconds !== undefined ? `${tb.waitTime.toLowerCase()} ${tb.seconds(a.seconds)}` : verb;
  return [head, ...a.objects.map((o, i) => `${i > 0 ? `${tb.selectIn} ` : ''}« ${o} »`)].join(' ');
}

/** The page's own dialog, which the image does not show (design-ux 12-29: an alert has OK only, a prompt a field). */
function PageDialog({ dialog, onAnswer }: { dialog: BrowserDialog; onAnswer(accept: boolean, text?: string): void }): JSX.Element {
  const { t } = useI18n();
  const tb = t.session.browser;
  const prompt = dialog.kind === 'prompt', leave = dialog.kind === 'beforeunload';
  const [text, setText] = useState(dialog.defaultPrompt ?? '');
  const ok = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => { (prompt ? field.current : ok.current)?.focus({ preventScroll: true }); }, [prompt]);
  const host = hostOf(dialog.url);
  const accept = (e?: FormEvent) => { e?.preventDefault(); onAnswer(true, prompt ? text : undefined); };
  const cancel = () => onAnswer(dialog.kind === 'alert');
  return (
    <form className="browser-dialog" role="alertdialog" aria-label={tb.dialogPage} onSubmit={accept}
      onKeyDown={e => { e.stopPropagation(); if (e.key === 'Escape' && !e.shiftKey) { e.preventDefault(); cancel(); } }} onKeyUp={e => e.stopPropagation()}>
      <strong>{host ? tb.dialogAsks(host) : tb.dialogPage}</strong>
      {leave ? <p>{tb.dialogLeave.body}</p> : dialog.message && <p>{dialog.message}</p>}
      {prompt && <input ref={field} value={text} onChange={e => setText(e.target.value)} aria-label={tb.dialogPage} />}
      <div className="browser-dialog-btns">
        {dialog.kind !== 'alert' && <Button variant="outline" size="sm" onClick={cancel}>{leave ? tb.dialogLeave.stay : tb.dialogCancel}</Button>}
        <Button ref={ok} variant="primary" size="sm" type="submit">{leave ? tb.dialogLeave.leave : tb.dialogOk}</Button>
      </div>
    </form>
  );
}

/** « Main rendue. Prévenir Otto ? »: a message ready to send, which the person can change, by the reply field's path. */
export function TellBox({ session, initial, onSend, onSkip }: { session: Session; initial: string; onSend(text: string): void; onSkip(): void }): JSX.Element {
  const { t } = useI18n();
  const tb = t.session.browser;
  const [text, setText] = useState(initial);
  const submit = (e: FormEvent) => { e.preventDefault(); if (text.trim()) onSend(text.trim()); };
  return (
    <form className="browser-tell" onSubmit={submit}>
      <strong>{tb.tellTitle(session.name)}</strong>
      <div className="browser-tell-row">
        <input value={text} onChange={e => setText(e.target.value)} aria-label={tb.tellLabel(session.name)} />
        <Button variant="ghost" size="sm" onClick={onSkip}>{tb.tellSkip}</Button>
        <Button variant="primary" size="sm" type="submit" disabled={!text.trim()}><Icon d={ICONS.send.d} size={13} />{tb.tellSend}</Button>
      </div>
    </form>
  );
}
