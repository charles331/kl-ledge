import { useEffect, useMemo, useRef, useState, type JSX, type KeyboardEvent, type ReactNode } from 'react';
import type { DaemonClient } from '@ledge/fleet';
import { sendUnblock } from '@ledge/fleet/openrigBoard';
import { pendingKey, type BoardCard, type HumanAnswer, type HumanAsk, type OpenRigAnswered, type Session } from '@ledge/protocol';
import { ThreadMarkdown } from '@ledge/ui/documents/markdown';
import { Icon, ICONS } from '@ledge/ui/ui/icons';
import { endOf } from '../../../asks/model';
import { useI18n } from '../../../i18n/lang';
import { cls } from '../../../shell/cls';
import { useAge } from './Card';
import { useErrorText } from './errorText';
import { decidable, exactAction, isPermissionAsk, permissionOptions, seatName } from './model';
import { useLostFocus } from './useLostFocus';
import { usePrompt, type Prompt } from './usePrompt';

/** The person's own words for an ask, and whether their field is unfolded. */
interface Draft { open: boolean; text: string }
const NO_DRAFT: Draft = { open: false, text: '' };
type OpenSeat = (seat: string) => (() => void) | undefined;

/** Whether the panel's head has a block that asks something: the summary is then the agent's last word, and the question is said once. */
export const asksYou = (card: BoardCard, asks: readonly HumanAsk[]): boolean =>
  (card.column === 'mine' && (card.kind === 'permission' || card.asks.some(id => asks.some(a => a.id === id)))) || (card.kind === 'stalled' && !card.sent);

/**
 * What a mission needs from the person, on top of its panel (#217; docs/mockups/ledge-missions-answer.html, .notice): a question with its
 * choices, a permission with its exact command, an agent gone silent, or what was sent while the agent has not resumed. One thing at a
 * time: the oldest question first, and the one being answered stays until it is settled. The state after an answer is the board's
 * (`card.sent`); until it says it, only « Envoyé. ». Nothing on a delivered card.
 */
export function Need({ client, machine, card, asks, session, perTask, answer, openSeat, onSent }: {
  client: DaemonClient; machine: string; card: BoardCard; asks: readonly HumanAsk[];
  /** The session of the card's holder, when Ledge follows it. */ session: Session | undefined;
  /** The daemon acts on one row of a card. */ perTask: boolean;
  answer(qitemId: string, a: HumanAnswer): Promise<OpenRigAnswered>; openSeat: OpenSeat; onSent(): void;
}): JSX.Element | null {
  const { t } = useI18n();
  const m = t.ide.openrigPage.missions;
  const box = useRef<HTMLDivElement>(null);
  const [drafts, setDrafts] = useState<ReadonlyMap<string, Draft>>(new Map());
  const [ended, setEnded] = useState<ReadonlyMap<string, 'sent' | 'already'>>(new Map());
  const [flying, setFlying] = useState<string | null>(null);
  const prompt = usePrompt(client, session, card);
  // OpenRig lists open asks only: one settled elsewhere (the TUI, another screen) leaves the list, while the person may be writing its
  // answer. The panel keeps every ask it has shown.
  const seen = useRef(new Map<string, HumanAsk>()), current = useRef<string | null>(null);
  const refocus = () => box.current?.querySelector<HTMLElement>('.orb-need')?.focus();

  if (card.column === 'delivered') return null;
  const listed = card.asks.map(id => asks.find(a => a.id === id)).filter((a): a is HumanAsk => a !== undefined);
  for (const a of listed) seen.current.set(a.id, a);
  const open = listed.filter(a => !ended.has(a.id) && !(a.questions.length > 0 && a.questions.every(q => q.answer))).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const now = (flying ? seen.current.get(flying) : undefined) ?? open.find(a => a.id === current.current) ?? open[0];
  if (now) current.current = now.id;
  const draftOf = (id: string) => drafts.get(id) ?? NO_DRAFT;
  // The ask leaves the list before the card moves: until then, the card still names it.
  const justSent = !now && !card.sent && card.asks.some(id => ended.get(id) === 'sent');
  const prompted = !now && !justSent && card.column === 'mine' && card.kind === 'permission' && !card.sent && listed.length === 0;
  const silent = !now && card.kind === 'stalled' && !card.sent;
  // Settled elsewhere: it stays while it holds words of the person's, or while there is nothing else to say.
  const lone = !now && !prompted && !silent && !justSent && !card.sent;
  const gone = [...seen.current.values()].filter(a => a !== now && !open.includes(a) && ended.get(a.id) !== 'sent' && (!!draftOf(a.id).text.trim() || (lone && a.id === current.current)));

  return (
    <div ref={box} className="orb-needs">
      {[...gone, ...(now ? [now] : [])].map(a => (
        <AskNeed key={a.id} ask={a} permission={isPermissionAsk(a, card)} gone={a !== now} draft={draftOf(a.id)} openSeat={openSeat} refocus={refocus}
          onDraft={d => setDrafts(was => new Map(was).set(a.id, d))}
          answer={async x => { setFlying(a.id); try { return await answer(a.id, x); } finally { setFlying(null); } }}
          onEnd={end => {
            setEnded(was => new Map(was).set(a.id, end));
            if (end === 'sent') setDrafts(was => { const next = new Map(was); next.delete(a.id); return next; });
          }} />
      ))}
      {justSent && <Sent refocus={refocus} />}
      {prompted && (prompt.sent ? <Sent refocus={refocus} />
        : <PromptNeed key={session?.pending ? pendingKey(session.pending) : 'none'} card={card} session={session} prompt={prompt} openSeat={openSeat} refocus={refocus} />)}
      {silent && <SilentNeed client={client} machine={machine} card={card} perTask={perTask} openSeat={openSeat} refocus={refocus} onSent={onSent} />}
      {!now && card.sent && (
        <Notice className="sent" refocus={refocus} status>
          <b>{m.sentLabels[card.sent.what]}</b> · <span title={card.sent.seat}>{seatName(card.sent.seat)}</span><span className="orb-note">{m.notResumed}</span>
        </Notice>
      )}
    </div>
  );
}

/** One block with its coloured edge. When it goes away with the focus in it, the block that takes its place has it. */
function Notice({ className, status, refocus, children }: { className?: string; status?: boolean; refocus(): void; children: ReactNode }): JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  useLostFocus(box, refocus);
  return <div ref={box} className={cls('orb-need', className)} tabIndex={-1} role={status ? 'status' : 'group'}>{children}</div>;
}

/** What was sent, before the board says what became of it. */
function Sent({ refocus }: { refocus(): void }): JSX.Element {
  const { t } = useI18n();
  return <Notice className="sent" refocus={refocus} status><b>{t.ide.openrigPage.missions.sent}</b></Notice>;
}

/** The agent of a block: its name opens its session, when Ledge follows it. */
function Agent({ seat, openSeat }: { seat: string; openSeat: OpenSeat }): JSX.Element {
  const { t } = useI18n();
  const m = t.ide.openrigPage.missions, who = seatName(seat), go = openSeat(seat);
  return go
    ? <button type="button" className="kc-jump" title={m.openSession(who)} aria-label={m.openSession(who)} onClick={go}><span>{who}</span><svg aria-hidden="true" viewBox="0 0 16 16"><path d="M4 12 12 4M5 4h7v7" /></svg></button>
    : <span title={seat}>{who}</span>;
}

/** A command, whole: it wraps and scrolls, and is never cut. */
const Command = ({ text }: { text: string }): JSX.Element => <pre tabIndex={0}>{text}</pre>;

/** A question or a permission OpenRig keeps for the person, answered with `openrig.answer`. */
function AskNeed({ ask, permission, gone, draft, openSeat, refocus, onDraft, answer, onEnd }: {
  ask: HumanAsk; permission: boolean; /** Settled elsewhere: nothing can be sent any more. */ gone: boolean; draft: Draft; openSeat: OpenSeat; refocus(): void;
  onDraft(d: Draft): void; answer(a: HumanAnswer): Promise<OpenRigAnswered>; onEnd(end: 'sent' | 'already'): void;
}): JSX.Element {
  const { t } = useI18n();
  const m = t.ide.openrigPage.missions, a = t.asks;
  const errorText = useErrorText();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<{ text: string; uncertain: boolean } | null>(null);
  // Choices kept while other questions of the same ask wait, before the next push says so.
  const [recorded, setRecorded] = useState<ReadonlySet<string>>(new Set());
  // Two clicks in the same frame see the first send before React renders again.
  const flying = useRef(false);
  const field = useRef<HTMLTextAreaElement>(null), other = useRef<HTMLButtonElement>(null), focusField = useRef(false);
  useEffect(() => { if (focusField.current) { focusField.current = false; field.current?.focus(); } });

  const several = ask.questions.length > 1;
  const left = ask.questions.filter(q => !q.answer && !recorded.has(q.id));
  const q = left[0] ?? ask.questions[0];
  const action = useMemo(() => (permission ? exactAction(ask.body) : null), [permission, ask.body]);
  // What a permission is about must be in view: with no action to show apart, or one OpenRig cut, all that it says of it is.
  const [details, setDetails] = useState(permission && (!action || action.cut));
  const text = q?.question ?? ask.summary;
  const body = ask.body === ask.summary || ask.body === text ? '' : ask.body;
  // The question is what the block says; what the summary adds to it is with the rest.
  const about = ask.summary === text ? '' : ask.summary;

  const send = async (x: HumanAnswer) => {
    if (flying.current || gone) return;
    const again = failed?.uncertain === true;
    flying.current = true;
    setBusy(true); setFailed(null);
    const end = endOf(await answer(x));
    flying.current = false;
    setBusy(false);
    // After an answer that may have gone, « already » is that very answer.
    if (end.kind === 'sent' || end.kind === 'already') { onEnd(end.kind === 'already' && again ? 'sent' : end.kind); return; }
    if (end.kind === 'recorded') { if (x.kind === 'choice') setRecorded(was => new Set(was).add(x.questionId)); return; }
    const uncertain = end.error === 'uncertain';
    setFailed({ uncertain, text: uncertain ? a.uncertain : a.notSent(end.message ?? errorText(end.error)) });
  };
  const words = draft.text.trim();
  const sendWords = () => { if (words) void send(ask.kind === 'parked' ? { kind: 'resolve', text: words } : { kind: 'words', text: words }); };
  const options = !q || gone ? [] : permission ? permissionOptions(q.options).map(o => ({ ...o, title: undefined })) : q.options.map(o => ({ id: o.id, label: o.label, as: null, title: o.recommended ? a.recommendedBy(seatName(ask.from.seat)) : undefined }));
  const first = permission ? options.find(o => o.as === 'allow')?.id : (q?.options.find(o => o.recommended) ?? q?.options[0])?.id;
  // With no choice to press, the field is the answer.
  const free = !permission && !q?.options.length;
  const off = busy || gone;
  const keys = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); sendWords(); }
    else if (e.key === 'Escape' && !free && !gone && !e.nativeEvent.isComposing) { e.preventDefault(); e.stopPropagation(); other.current?.focus(); onDraft({ ...draft, open: false }); }
  };
  return (
    <Notice className={cls('orb-ask', gone && 'sent')} refocus={refocus}>
      <b>{permission ? m.permissionNeeded : ask.goalId ? m.kinds.team_choice : m.kinds.question}</b> · <Agent seat={ask.from.seat} openSeat={openSeat} />
      <div className="orb-q">{text}</div>
      {action && <Command text={action.text} />}
      {gone && <span className="orb-note" role="status">{a.already}</span>}
      {!gone && !free && (
        <div className="orb-do">
          {options.map(o => (
            <button key={`${q!.id}:${o.id}`} type="button" className={o.id === first ? 'p' : ''} title={o.title} disabled={off} onClick={() => void send({ kind: 'choice', questionId: q!.id, optionId: o.id })}>
              {o.as === 'allow' ? m.allowOnce : o.as === 'refuse' ? m.refuse : o.label}
            </button>
          ))}
          {!permission && <button ref={other} type="button" aria-expanded={draft.open} disabled={off} onClick={() => { focusField.current = !draft.open; onDraft({ ...draft, open: !draft.open }); }}>{a.answerOther}</button>}
        </div>
      )}
      {!permission && (gone ? words : free || draft.open) && (
        <div className="orb-other">
          <textarea ref={field} rows={2} value={draft.text} maxLength={8000} aria-label={m.yourWords} placeholder={m.answerTo(seatName(ask.from.seat))} readOnly={off}
            onChange={e => onDraft({ ...draft, text: e.target.value })} onKeyDown={keys} />
          {/* Words settle the whole ask, its unanswered questions too. */}
          {several && !gone && <span className="orb-note">{a.settlesAll}</span>}
          <button type="button" className="p" disabled={off || !words} onClick={sendWords}>{m.send}</button>
        </div>
      )}
      {several && !gone && <span className="orb-note">{a.progress(ask.questions.length - left.length, ask.questions.length)}</span>}
      {failed && !gone && <p className="orb-err" role="alert">{failed.text}</p>}
      {(about || body || ask.detail || ask.evidenceRef) && (
        <>
          <button type="button" className="ask-fold" aria-expanded={details} onClick={() => setDetails(d => !d)}><span className={cls('ask-chev', details && 'open')}><Icon d={ICONS.chevronRight.d} size={11} /></span>{a.details}</button>
          {details && (
            <div className="orb-said-with">
              {about && <p className="ask-body">{about}</p>}
              {body && <div className="ask-body ask-md"><ThreadMarkdown text={body} copyCode /></div>}
              {ask.detail && <div className="ask-body ask-md"><ThreadMarkdown text={ask.detail} copyCode /></div>}
              {ask.evidenceRef && <span className="ask-src ask-src-inert" title={ask.evidenceRef}>{ask.evidenceRef}</span>}
            </div>
          )}
        </>
      )}
    </Notice>
  );
}

/** A permission still on the screen of the agent's session: its exact command as the session holds it, answered with `session.decide`.
 *  When Ledge does not have that command, it is read and answered in the session, and nothing here gives an answer. */
function PromptNeed({ card, session, prompt, openSeat, refocus }: { card: BoardCard; session: Session | undefined; prompt: Prompt; openSeat: OpenSeat; refocus(): void }): JSX.Element {
  const { t } = useI18n();
  const m = t.ide.openrigPage.missions;
  const pending = decidable(session);
  return (
    <Notice refocus={refocus}>
      <b>{m.permissionNeeded}</b>{card.holder && <> · <Agent seat={card.holder.seat} openSeat={openSeat} /></>}
      {pending ? (
        <>
          <Command text={pending.body ? `${pending.text}\n\n${pending.body}` : pending.text} />
          <div className="orb-do">
            <button type="button" className="p" disabled={prompt.busy} onClick={() => prompt.decide('accept')}>{m.allowOnce}</button>
            <button type="button" disabled={prompt.busy} onClick={() => prompt.decide('deny')}>{m.refuse}</button>
          </div>
        </>
      ) : (
        <>
          {card.waitsOn?.text && <div className="orb-q">{card.waitsOn.text}</div>}
          <span className="orb-note">{m.unknownCommand}</span>
        </>
      )}
      {prompt.failed && <p className="orb-err" role="alert">{prompt.failed}</p>}
    </Notice>
  );
}

/** Wakes the agent of a card, on its row when the daemon knows rows. `sent` holds until the card says something else. */
export function useWake({ client, machine, card, perTask, onSent }: { client: DaemonClient; machine: string; card: BoardCard; perTask: boolean; onSent(): void }) {
  const { t } = useI18n();
  const m = t.ide.openrigPage.missions;
  const errorText = useErrorText();
  const [state, setState] = useState<{ busy: boolean; sent: boolean; failed: string | null }>({ busy: false, sent: false, failed: null });
  const flying = useRef(false);
  useEffect(() => { if (!flying.current) setState({ busy: false, sent: false, failed: null }); }, [card.kind, card.since, card.sent?.at]);
  const wake = async () => {
    if (flying.current) return;
    flying.current = true;
    setState({ busy: true, sent: false, failed: null });
    const r = await sendUnblock(client, machine, { qitemId: card.id, gesture: 'wake', ...(perTask && card.row ? { row: card.row } : {}) });
    flying.current = false;
    setState({ busy: false, sent: r.ok, failed: r.ok ? null : m.failed(errorText(r.error)) });
    if (r.ok) onSent();
  };
  return { ...state, wake: () => void wake() };
}

/** An agent gone silent, and the one gesture for it. */
function SilentNeed({ client, machine, card, perTask, openSeat, refocus, onSent }: {
  client: DaemonClient; machine: string; card: BoardCard; perTask: boolean; openSeat: OpenSeat; refocus(): void; onSent(): void;
}): JSX.Element {
  const { t } = useI18n();
  const m = t.ide.openrigPage.missions;
  const age = useAge();
  const w = useWake({ client, machine, card, perTask, onSent });
  if (w.sent) return <Sent refocus={refocus} />;
  return (
    <Notice className="stall" refocus={refocus}>
      <b>{card.stalledSince ? m.silentSince(age(card.stalledSince)) : m.kinds.stalled}</b>{card.holder && <> · <Agent seat={card.holder.seat} openSeat={openSeat} /></>}
      {card.holder && <div className="orb-do"><button type="button" className="p" disabled={w.busy} onClick={w.wake}>{m.wake(seatName(card.holder.seat))}</button></div>}
      {w.failed && <p className="orb-err" role="alert">{w.failed}</p>}
    </Notice>
  );
}
