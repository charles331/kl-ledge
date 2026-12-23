import { useCallback, useEffect, useRef, useState, type JSX, type ReactNode } from 'react';
import type { DaemonClient } from '@ledge/fleet';
import { askSeat } from '@ledge/fleet/openrigSeat';
import type { SeatAsk } from '@ledge/protocol';
import { Button } from '@ledge/ui/ui/Button';
import { useI18n } from '../../../i18n/lang';
import { useTabPlace } from '../../../workspace/tabPlace';
import { Dialog } from '../infra/dialogs';
import { saidOf, type Said, type SeatResult } from './said';
import '../../../styles/ide-openrig-infra.css';
import '../../../styles/ide-openrig-topology.css';

/** What the five gestures on an agent share (#164; docs/mockups/ledge-openrig-screens-complete.html `topo-*`): the seat, the window around
 *  them, the question asked and what came of it. */

export interface TopoSeat {
  /** The map's `id` for it, when another rig of the same name has this seat too. */ id?: string;
  /** The full session name (`dev-back@ledge-dev`): two teams may have a seat of the same short name. */ seat: string;
  /** As the map shows it. */ name: string;
  runtime: string;
  /** The model OpenRig has saved for its next start, when it says one. */ model: string | null;
  /** The one its spec gives. */ specModel?: string | null;
  /** OpenRig did not start this agent, and refuses to stop it. */ adopted?: boolean;
  /** Its open tasks as the map read them; a stop reads them again. */ held: readonly { id: string; title: string }[];
}

export interface SeatProps {
  client: DaemonClient;
  machine: string;
  /** The machine's name. */ label: string;
  seat: TopoSeat;
  /** The document of the button that opened it: a detached window has its own. */ doc?: Document;
  onClose(): void;
  /** A gesture was answered, whatever the answer: the map is to be read again. Followed by `onClose` when there is nothing more to say. */
  onDone(answer: SeatResult): void;
  /** « Ouvrir son terminal ». */ onTerminal(): void;
  /** Opens the window « Relancer à neuf » in place of this one. */ onFresh?(): void;
}

/** What makes a window another one: its state never passes from one machine or one seat to the next. */
export const keyOf = (p: SeatProps): string => `${p.machine} ${p.seat.id ?? p.seat.seat}`;

/** Asks something of the seat. Null once what asked is gone (closed, another machine): a late answer is dropped. */
export function useSeatAsk({ client, machine, seat: { seat } }: SeatProps): (ask: SeatAsk) => Promise<SeatResult | null> {
  const here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  return useCallback(async ask => {
    const answer = await askSeat(client, machine, seat, ask);
    return here.current ? answer : null;
  }, [client, machine, seat]);
}

export interface Gesture {
  /** What runs now. */ running: SeatAsk | null;
  said: (Said & { ok: boolean }) | null;
  /** It was done, or may have been: from then on the window offers what follows from it, never the gesture again. */ over: boolean;
  /** Known from the map, or from OpenRig's refusal. */ adopted: boolean;
  /** Resolves with the answer, or null when it came too late. */ go(ask: SeatAsk): Promise<SeatResult | null>;
}

/** One gesture at a time, and what came of the last one. It closes the window when everything went as announced. */
export function useGesture(p: SeatProps, held = p.seat.held.length): Gesture {
  const { t } = useI18n();
  const ask = useSeatAsk(p);
  const [running, setRunning] = useState<SeatAsk | null>(null);
  const [last, setLast] = useState<{ ask: SeatAsk; answer: SeatResult; held: number; down: boolean } | null>(null);
  const [refused, setRefused] = useState(false);
  const [over, setOver] = useState(false);
  /** Known to be stopped, until something may have started it. */
  const down = useRef(false);
  const busy = useRef(false);
  const words = (what: SeatAsk, answer: SeatResult, o: { held: number; down: boolean }) => saidOf(t.ide.openrigPage, { name: p.seat.name, label: p.label, ...o }, what, answer);
  const go = async (what: SeatAsk) => {
    if (busy.current) return null;
    busy.current = true;
    setRunning(what); setLast(null);
    const answer = await ask(what);
    busy.current = false;
    if (!answer) return null;
    setRunning(null);
    // Its reason is then beside what is greyed.
    if (answer.reason === 'adopted' && !over) setRefused(true); else setLast({ ask: what, answer, held, down: down.current });
    const came = words(what, answer, { held, down: down.current });
    down.current = came?.restart === true;
    if (came?.over) setOver(true);
    p.onDone(answer);
    if (answer.ok && !came) p.onClose();
    return answer;
  };
  const said = last && words(last.ask, last.answer, last);
  return { running, said: said && { ...said, ok: last.answer.ok }, over, adopted: refused || p.seat.adopted === true, go };
}

/** The window of a gesture: its keys kept to itself, closed when its tab leaves the front. */
export function SeatDialog({ title, doc = document, onClose, children }: { title: string; doc?: Document | undefined; onClose(): void; children: ReactNode }): JSX.Element | null {
  const inFront = useTabPlace()?.visible !== false;
  const front = useRef(inFront), close = useRef(onClose), body = useRef<HTMLDivElement>(null);
  front.current = inFront;
  close.current = onClose;
  // Unseen, it would keep the window's keys.
  useEffect(() => { if (!inFront) close.current(); }, [inFront]);
  // The button just pressed may be gone, and the focus with it: the window takes it back.
  useEffect(() => { if (doc.activeElement === doc.body) body.current?.closest<HTMLElement>('[role=dialog]')?.focus(); });
  const keepFocus = useCallback(() => !front.current, []);
  if (!inFront) return null;
  return <Dialog title={title} doc={doc} keepFocus={keepFocus} className="topo-dialog" onClose={onClose}><div ref={body} className="inf-dlg topo-dlg">{children}</div></Dialog>;
}

const runningKey = (a: SeatAsk) => (a.kind === 'model' ? a.when : a.kind === 'fresh' || a.kind === 'stop' || a.kind === 'launch' ? a.kind : 'write');

/** The end of a gesture's window: what runs or what came of it, then the buttons. `action` is the gesture's own button; it leaves once
 *  the gesture is over. */
export function GestureFoot({ p, g, action, also, more }: { p: SeatProps; g: Gesture; action: ReactNode; /** A last sentence for what came of it. */ also?: string | undefined; /** Another failure to say with this one. */ more?: ReactNode }): JSX.Element {
  const { t } = useI18n();
  const page = t.ide.openrigPage.topology, c = page.seat;
  return (
    <>
      {g.running && <p role="status">{c.running[runningKey(g.running)]}</p>}
      {(g.said || more) && <div className={g.said?.ok ? 'topo-said ok' : 'topo-said'} role={g.said?.ok ? 'status' : 'alert'}>{g.said && <p>{[...g.said.lines, also].filter(Boolean).join(' ')}</p>}{more}</div>}
      <div className="inf-dlg-f">
        {g.said?.terminal && <Button variant="primary" onClick={p.onTerminal}>{c.terminal}</Button>}
        {g.said?.restart && <Button variant="primary" onClick={() => void g.go({ kind: 'launch' })}>{c.restart}</Button>}
        {g.said?.fresh && p.onFresh && <Button variant="primary" onClick={p.onFresh}>{page.fresh}</Button>}
        {!g.over && action}
        {/* Closing does not take back what runs. */}
        <Button onClick={p.onClose}>{g.over || g.running ? t.close : c.cancel}</Button>
      </div>
    </>
  );
}

/** A choice of the mockup (`.o`): a round button, its title, what it does. */
export function Choice({ name, checked, disabled, title, note, onChoose, children }: { name: string; checked: boolean; disabled?: boolean; title: string; note?: string | undefined; onChoose(): void; children?: ReactNode }): JSX.Element {
  return (
    <div className="topo-o">
      <label><input type="radio" name={name} checked={checked} disabled={disabled} onChange={onChoose} /><span>{title}</span>{note && <small>{note}</small>}</label>
      {children}
    </div>
  );
}
