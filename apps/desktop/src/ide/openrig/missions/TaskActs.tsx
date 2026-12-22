import { useEffect, useRef, useState, type JSX, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import type { DaemonClient } from '@ledge/fleet';
import { sendUnblock } from '@ledge/fleet/openrigBoard';
import type { BoardCard, CardTask } from '@ledge/protocol';
import { useI18n } from '../../../i18n/lang';
import { useErrorText } from './errorText';
import { gesturesOf, othersThan, seatLabels, type Act } from './model';
import { waits } from './Need';
import { useLostFocus } from './useLostFocus';

/** What the person is doing on one task: the open form, what it holds, and how its last send ended. */
interface Form { open: boolean; act: Act | null; to: string; reason: string; busy: boolean; said: { ok: boolean; text: string } | null }
const CLOSED: Form = { open: false, act: null, to: '', reason: '', busy: false, said: null };

export interface TaskForms {
  of(id: string): Form;
  toggle(id: string): void;
  close(id: string): void;
  choose(id: string, act: Act, to: string): void;
  type(id: string, x: Partial<Pick<Form, 'to' | 'reason'>>): void;
  /** Sends the open form's gesture: on the row `id`, or on the whole card for a daemon that does not know its tasks. */ send(id: string): void;
}

/** The forms of a card's gestures, by task. The panel holds them: they survive a push, a task that changes group and a closed list, and
 *  the reason typed for one task is never another's. */
export function useTaskForms({ client, machine, card, perTask, onSent }: { client: DaemonClient; machine: string; card: BoardCard; perTask: boolean; onSent(): void }): TaskForms {
  const { t } = useI18n();
  const m = t.ide.openrigPage.missions;
  const errorText = useErrorText();
  const [forms, setForms] = useState<ReadonlyMap<string, Form>>(new Map());
  // Two clicks in the same frame see the first send before React renders again.
  const flying = useRef(new Set<string>());
  const of = (id: string): Form => forms.get(id) ?? CLOSED;
  const patch = (id: string, x: Partial<Form>) => setForms(was => new Map(was).set(id, { ...was.get(id) ?? CLOSED, ...x }));
  const send = async (id: string) => {
    const f = of(id);
    if (!f.act || flying.current.has(id)) return;
    flying.current.add(id);
    patch(id, { busy: true, said: null });
    const reason = f.reason.trim();
    const r = await sendUnblock(client, machine, { qitemId: card.id, gesture: f.act, ...(perTask ? { row: id } : {}), ...(f.act === 'reassign' ? { to: f.to } : {}), ...(reason ? { reason } : {}) });
    flying.current.delete(id);
    if (!r.ok) { patch(id, { busy: false, said: { ok: false, text: m.failed(errorText(r.error)) } }); return; }
    patch(id, { ...CLOSED, said: { ok: true, text: m.sent } });
    onSent();
  };
  return {
    of, send: id => void send(id),
    toggle: id => patch(id, of(id).open ? { open: false, act: null } : { open: true, act: null, said: null }),
    close: id => patch(id, { open: false, act: null }),
    // The same gesture chosen again keeps the agent picked for it.
    choose: (id, act, to) => { if (of(id).act !== act) patch(id, { act, to: act === 'reassign' ? to : '', said: null }); },
    type: patch
  };
}

/** The form of the chosen gesture (docs/mockups/ledge-missions-answer.html, .formline): the new agent, a reason, then the gesture itself. */
function ActForm({ id, seat, acts, forms, seats }: { id: string; seat: string; /** What the task still takes. */ acts: readonly Act[]; forms: TaskForms; /** The running seats. */ seats: readonly string[] }): JSX.Element | null {
  const { t } = useI18n();
  const m = t.ide.openrigPage.missions;
  const f = forms.of(id);
  if (!f.act) return null;
  const act = f.act, able = acts.includes(act);
  const others = othersThan(seat, seats), known = others.includes(f.to), label = seatLabels([...others, f.to]);
  return (
    <form className="orb-formline" onSubmit={e => { e.preventDefault(); if (!f.busy && able && (act !== 'reassign' || known)) forms.send(id); }}>
      {f.act === 'reassign' && (
        <select data-f="to" aria-label={m.newAgent} value={f.to} disabled={others.length === 0} {...waits(f.busy)} onChange={e => { if (!f.busy) forms.type(id, { to: e.target.value }); }}>
          {/* An agent that stopped meanwhile stays the one chosen: another never takes its place unseen. */}
          {!known && <option value={f.to} disabled>{f.to ? label(f.to) : m.dialog.noSeat}</option>}
          {others.map(s => <option key={s} value={s} title={s}>{label(s)}</option>)}
        </select>
      )}
      <input data-f="reason" type="text" value={f.reason} maxLength={2000} placeholder={m.reason} aria-label={m.reasonLabel} readOnly={f.busy} onChange={e => forms.type(id, { reason: e.target.value })} />
      <button type="submit" data-f="go" {...waits(f.busy || !able || (act === 'reassign' && !known))}>{m.doActs[act]}</button>
    </form>
  );
}

/** How the last gesture on a task ended. */
function ActSaid({ said }: { said: Form['said'] }): JSX.Element {
  // The region is there before its text, so that a screen reader says it.
  return <><p className="orb-ok" role="status">{said?.ok ? said.text : ''}</p>{said && !said.ok && <p className="orb-err" role="alert">{said.text}</p>}</>;
}

/** Focuses the control named `data-f` in `box` after the render that shows it: only what the person just pressed moves the focus. */
function useNextFocus(box: RefObject<HTMLElement | null>): (control: string) => void {
  const want = useRef<string | null>(null);
  useEffect(() => {
    if (want.current === null) return;
    box.current?.querySelector<HTMLElement>(`[data-f="${want.current}"]`)?.focus();
    want.current = null;
  });
  return control => { want.current = control; };
}
/** The first field of a gesture's form. */
const firstField = (act: Act): string => (act === 'reassign' ? 'to' : 'reason');

/** « ⋯ » on a live task (mockup .more-menu): its gestures (`acts`, none left when it ended while a reason was being typed), each with a form
 *  before it goes. Escape closes it before the panel. */
export function TaskMenu({ task, acts, forms, seats, onGone }: {
  task: CardTask; acts: readonly Act[]; forms: TaskForms; seats: readonly string[]; /** It went away with the focus on `control`. */ onGone(control: string | undefined): void;
}): JSX.Element {
  const { t } = useI18n();
  const m = t.ide.openrigPage.missions;
  const box = useRef<HTMLDivElement>(null), more = useRef<HTMLButtonElement>(null);
  const focusNext = useNextFocus(box);
  useLostFocus(box, onGone);
  const f = forms.of(task.id);
  const keys = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== 'Escape' || !f.open || e.nativeEvent.isComposing) return;
    e.preventDefault(); e.stopPropagation();
    more.current?.focus();
    forms.close(task.id);
  };
  const move = (e: KeyboardEvent<HTMLElement>) => {
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>('[role=menuitem]')], i = items.indexOf(document.activeElement as HTMLElement), n = items.length;
    const to = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? (i + 1) % n : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? (i + n - 1) % n : e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : -1;
    if (to < 0) return;
    e.preventDefault();
    items[to]?.focus();
  };
  return (
    <div ref={box} className="orb-more" onKeyDown={keys}>
      <button ref={more} type="button" data-f="more" className="orb-more-b" aria-haspopup="menu" aria-expanded={f.open} aria-label={m.taskActions} title={m.taskActions}
        onClick={() => { if (!f.open && acts[0]) focusNext(acts[0]); forms.toggle(task.id); }}>⋯</button>
      {f.open && (
        <Leaving onGone={() => more.current?.focus()}>
          <div role="menu" aria-label={m.taskActions} aria-orientation="horizontal" className="orb-task-acts" onKeyDown={move}>
            {acts.map((a, i) => (
              <button key={a} type="button" role="menuitem" data-f={a} tabIndex={(f.act && acts.includes(f.act) ? a === f.act : i === 0) ? 0 : -1} {...waits(f.busy)}
                onClick={() => { if (f.busy) return; focusNext(firstField(a)); forms.choose(task.id, a, othersThan(task.seat, seats)[0] ?? ''); }}>{m.taskActs[a]}</button>
            ))}
          </div>
          <ActForm id={task.id} seat={task.seat} acts={acts} forms={forms} seats={seats} />
        </Leaving>
      )}
      <ActSaid said={f.said} />
    </div>
  );
}

/** The gestures of a whole card, for a daemon that does not know its tasks: the same words and the same forms, without a menu. */
export function CardActs({ card, forms, seats }: { card: BoardCard; forms: TaskForms; seats: readonly string[] }): JSX.Element {
  const { t } = useI18n();
  const m = t.ide.openrigPage.missions;
  const box = useRef<HTMLDivElement>(null);
  const focusNext = useNextFocus(box);
  const f = forms.of(card.id), seat = card.holder?.seat ?? '';
  const acts = gesturesOf(card).filter((g): g is Act => g !== 'wake');
  const back = () => box.current?.querySelector<HTMLElement>('[data-f]')?.focus();
  return (
    <div ref={box} className="orb-card-acts" onKeyDown={e => {
      if (e.key !== 'Escape' || !f.act || e.nativeEvent.isComposing) return;
      e.preventDefault(); e.stopPropagation();
      box.current?.querySelector<HTMLElement>(`[data-f="${f.act}"]`)?.focus();
      forms.close(card.id);
    }}>
      <div className="orb-task-acts">
        {acts.map(a => (
          <button key={a} type="button" data-f={a} aria-expanded={f.act === a} {...waits(f.busy)} onClick={() => { if (f.busy) return; focusNext(firstField(a)); forms.choose(card.id, a, othersThan(seat, seats)[0] ?? ''); }}>{m.taskActs[a]}</button>
        ))}
      </div>
      {f.act && <Leaving onGone={back}><ActForm id={card.id} seat={seat} acts={acts} forms={forms} seats={seats} /></Leaving>}
      <ActSaid said={f.said} />
    </div>
  );
}

/** What a gesture opened, giving the focus back when it closes with the focus in it. */
function Leaving({ onGone, children }: { onGone(): void; children: ReactNode }): JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  useLostFocus(box, onGone);
  return <div ref={box}>{children}</div>;
}
