import { useEffect, useMemo, useRef, useState, type JSX, type KeyboardEvent, type ReactNode } from 'react';
import type { DaemonClient } from '@ledge/fleet';
import { sendUnblock } from '@ledge/fleet/openrigBoard';
import { COORDINATOR_SEAT, exactAction, pendingKey, runnerRequest, SHELL, type BoardCard, type HumanAnswer, type HumanAsk, type OpenRigAnswered, type Session } from '@ledge/protocol';
import { ThreadMarkdown } from '@ledge/ui/documents/markdown';
import { Icon, ICONS } from '@ledge/ui/ui/icons';
import { endOf } from '../../../asks/model';
import { useI18n } from '../../../i18n/lang';
import { cls } from '../../../shell/cls';
import { useAge, useTimeOfDay } from './Card';
import { DeniedNeed, deniedOnCard } from './Denied';
import { useErrorText } from './errorText';
import { decidable, isLate, isPermissionAsk, permissionOptions, QUIET_MS, seatName, seatShown, writtenOptions } from './model';
import { useLostFocus } from './useLostFocus';
import { answeredAsk, chooseAsk, chosenAsk, showAsk, useShownAsks } from './shownAsk';
import { usePrompt, type Prompt } from './usePrompt';

/** The person's own words for an ask, and whether their field is unfolded. */
interface Draft { open: boolean; text: string }
const NO_DRAFT: Draft = { open: false, text: '' };
type OpenSeat = (seat: string) => (() => void) | undefined;
/** Whether what is shown takes an answer: not while another goes, nor right after it took the place of another. */
interface Guard { off: boolean; live(): boolean; /** It took the place of another, and now takes an answer. */ ready: boolean }

/** Whether the panel's head has a block that says what the card waits on: the summary is then the agent's last word, and nothing is said twice. */
export const asksYou = (card: BoardCard, asks: readonly HumanAsk[]): boolean =>
  (card.column === 'mine' && (card.kind === 'permission' || card.asks.some(id => asks.some(a => a.id === id)))) || ((card.kind === 'stalled' || card.kind === 'unclaimed') && !card.sent);

/** A decision that comes in the place of another takes no answer for QUIET_MS. Kept above the blocks, which each have their own state:
 *  the second click of a double click lands on the next one, drawn where the first was. Its clock only goes forward, whatever the machine's
 *  own does. */
function useGuard(key: string | null): Guard {
  const last = useRef(key), until = useRef(0);
  const [, again] = useState(0);
  if (key !== last.current) { last.current = key; if (key !== null) until.current = performance.now() + QUIET_MS; }
  useEffect(() => {
    const left = until.current - performance.now();
    if (left <= 0) return;
    const timer = setTimeout(() => again(n => n + 1), left + 20);
    return () => clearTimeout(timer);
  }, [key]);
  const live = () => performance.now() >= until.current;
  return { off: !live(), live, ready: key !== null && until.current > 0 && live() };
}
/** The first question of an ask still without an answer, choices that just went included. */
const unanswered = (ask: HumanAsk, recorded: ReadonlySet<string>) => ask.questions.filter(q => !q.answer && !recorded.has(`${ask.id}:${q.id}`));

/**
 * What a mission needs from the person, on top of its panel (#217; docs/mockups/ledge-missions-answer.html, .notice): a question with its
 * choices, a permission with its exact command, an action Claude Code's auto mode refused (#196), an agent gone silent or that has not started, or what was sent while the agent has not
 * resumed. One thing at a time: the oldest first, on the queue or on the agent's screen, and the one being answered stays until it is
 * settled. The state after an answer is the board's (`card.sent`); until it says it, only « Envoyé. ». On a delivered card, only the words
 * the person was typing.
 */
export function Need({ client, machine, card, asks, sessionOf, perTask, answer, openSeat, onSent }: {
  client: DaemonClient; machine: string; card: BoardCard; asks: readonly HumanAsk[];
  /** The session of a seat, when Ledge follows it. */ sessionOf(seat: string): Session | undefined;
  /** The daemon acts on one row of a card. */ perTask: boolean;
  answer(qitemId: string, a: HumanAnswer): Promise<OpenRigAnswered>; openSeat: OpenSeat; onSent(): void;
}): JSX.Element {
  const { t } = useI18n();
  const m = t.ide.openrigPage.missions;
  const box = useRef<HTMLDivElement>(null);
  useShownAsks();
  const [drafts, setDrafts] = useState<ReadonlyMap<string, Draft>>(new Map());
  const [ended, setEnded] = useState<ReadonlyMap<string, 'sent' | 'already'>>(new Map());
  // Answers that may have gone: when their ask leaves the list, nothing says that someone else settled it.
  const [unsure, setUnsure] = useState<ReadonlySet<string>>(new Set());
  // Choices kept while other questions of the same ask wait, before the next push says so.
  const [recorded, setRecorded] = useState<ReadonlySet<string>>(new Set());
  const [flying, setFlying] = useState<string | null>(null);
  // The ask just answered, while the next one takes its place.
  const [after, setAfter] = useState<{ id: string; seat: string } | null>(null);
  const session = card.holder && sessionOf(card.holder.seat);
  const prompt = usePrompt(client, session, card);
  const wake = useWake({ client, machine, card, perTask, onSent });
  // OpenRig lists open asks only: one settled elsewhere (the TUI, another screen) leaves the list, while the person may be writing its
  // answer. The panel keeps every ask it has shown.
  const seen = useRef(new Map<string, HumanAsk>()), current = useRef<string | null>(null);
  const refocus = () => box.current?.querySelector<HTMLElement>('.orb-need')?.focus();
  // What says that an ask is a permission for a daemon that does not know the rows.
  const oldCard = perTask ? null : card;

  const listed = card.column === 'delivered' ? [] : card.asks.map(id => asks.find(a => a.id === id)).filter((a): a is HumanAsk => a !== undefined);
  for (const a of listed) seen.current.set(a.id, a);
  const open = listed.filter(a => !ended.has(a.id) && !(a.questions.length > 0 && a.questions.every(q => q.answer))).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  // The ask leaves the list before the card moves: until then, the card still names it.
  const answered = card.asks.filter(id => ended.get(id) === 'sent');
  // The agent's own prompt, unless the queue has that very request, or the card of an older daemon waits on the queue's question.
  const queued = [...listed, ...answered.map(id => seen.current.get(id)!)].some(a => a.from.seat === card.holder?.seat && (isPermissionAsk(a, oldCard) || (!perTask && card.waitsOn?.qitemId === a.id)));
  // #196: a refusal of the auto mode is no request on that screen. It is settled in the session, so like any such permission it holds
  // back nothing that waits behind it; the board gives it once it is the oldest wait, with the seat's own ask under it when there is one.
  const refused = card.column === 'mine' && card.holder ? card.denied : undefined;
  const onScreen = card.column === 'mine' && card.kind === 'permission' && !card.sent && !queued && !refused;
  const held = (flying ? seen.current.get(flying) : undefined) ?? open.find(a => a.id === current.current);
  // The ask the person went to with ‹ ›, else the one shown, else the oldest: after an answer, the oldest left
  // (docs/mockups/ledge-openrig-board-asks.md, 3). The one being answered stays.
  const want = chosenAsk(machine, card.id);
  const first = (flying ? seen.current.get(flying) : undefined) ?? open.find(a => a.id === want) ?? held ?? open[0];
  const pending = decidable(session), older = !first || Date.parse(card.since) <= Date.parse(first.createdAt);
  // One that can only be answered in its session does not hold back the question that waits behind it: both are then in view.
  const screenFirst = onScreen && !prompt.sent && (pending ? !held && (older || current.current === SCREEN) : older);
  const now = screenFirst && pending ? undefined : first;
  if (now) current.current = now.id; else if (screenFirst) current.current = SCREEN;
  // The card shows the same ask.
  useEffect(() => { if (now) showAsk(machine, card.id, now.id); }, [machine, card.id, now?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const draftOf = (id: string) => drafts.get(id) ?? NO_DRAFT;
  const idle = !now && !screenFirst && !card.sent && !refused;
  const silent = idle && !!card.holder && (card.kind === 'stalled' || card.kind === 'unclaimed');
  const justSent = idle && (silent ? wake.sent : answered.length > 0 || (onScreen && prompt.sent));
  // Settled elsewhere: it stays while it holds words of the person's, or while there is nothing else to say.
  const lone = idle && !silent && !justSent && card.column !== 'delivered';
  const gone = [...seen.current.values()].filter(a => a !== now && !open.includes(a) && ended.get(a.id) !== 'sent' && (!!draftOf(a.id).text.trim() || (lone && a.id === current.current)));
  const guard = useGuard(screenFirst && pending ? `screen:${pendingKey(pending)}` : now ? `ask:${now.id}:${unanswered(now, recorded)[0]?.id ?? ''}` : silent && !wake.sent ? 'wake' : null);
  const sent = !now && !screenFirst ? card.sent : undefined;
  // The queue shows a shell command by its text alone: the hook of the agent that asks, the holder or another, knows when that is not all
  // of the request (outside the sandbox).
  const partial = (a: HumanAsk): boolean => {
    const p = perTask ? sessionOf(a.from.seat)?.pending : undefined;
    return !!p && p.source === 'hook' && p.tool === SHELL && !p.whole && p.text === exactAction(a)?.text;
  };
  const settled = (id: string) => (unsure.has(id) ? m.maybeSent : t.asks.already);

  // A held key repeats: its repeats answer nothing, neither this decision nor the next.
  const keys = (e: KeyboardEvent) => { if (e.repeat && (e.key === 'Enter' || e.key === ' ') && e.target instanceof HTMLButtonElement) e.preventDefault(); };
  return (
    <div ref={box} className="orb-needs" onKeyDown={keys}>
      {/* It is there before its text, so that a screen reader says what the block just became. */}
      <p role="status" className="visually-hidden">{justSent ? m.sent : sent ? `${m.sentLabels[sent.what]} · ${seatName(sent.seat)}. ${m.notResumed}` : gone.length > 0 ? settled(gone[0]!.id) : ''}</p>
      <p role="status" className="visually-hidden">{guard.ready ? m.active : ''}</p>
      {refused && <Notice className="stall dn-block" refocus={refocus}><DeniedNeed d={refused} seat={card.holder!.seat} asked={!deniedOnCard(card) || open.some(a => a.from.seat === card.holder!.seat)} open={openSeat(card.holder!.seat)} /></Notice>}
      {screenFirst && <PromptNeed key={session?.pending ? pendingKey(session.pending) : 'none'} card={card} session={session} prompt={prompt} guard={guard} openSeat={openSeat} refocus={refocus} />}
      {card.column === 'mine' && now && <AskNav open={open} now={now} after={after && after.id !== now.id ? after.seat : null}
        go={id => { setAfter(null); chooseAsk(machine, card.id, id); }} />}
      {[...gone, ...(now ? [now] : [])].map(a => (
        <AskNeed key={a.id} ask={a} permission={isPermissionAsk(a, oldCard)} partial={partial(a)} second={!!refused} gone={a === now ? null : settled(a.id)} left={unanswered(a, recorded)} draft={draftOf(a.id)} guard={guard} openSeat={openSeat} refocus={refocus}
          onDraft={d => setDrafts(was => new Map(was).set(a.id, d))}
          answer={async x => { setFlying(a.id); try { return await answer(a.id, x); } finally { setFlying(null); } }}
          onRecorded={q => setRecorded(was => new Set(was).add(`${a.id}:${q}`))} onUnsure={() => setUnsure(was => new Set(was).add(a.id))}
          onEnd={end => {
            setEnded(was => new Map(was).set(a.id, end));
            if (end === 'sent') { answeredAsk(machine, a.id); setAfter({ id: a.id, seat: a.from.seat }); }
            if (end === 'sent') setDrafts(was => { const next = new Map(was); next.delete(a.id); return next; });
          }} />
      ))}
      {justSent && <Notice className="sent" refocus={refocus}><b>{m.sent}</b></Notice>}
      {silent && !wake.sent && <SilentNeed card={card} wake={wake} guard={guard} openSeat={openSeat} refocus={refocus} />}
      {sent && (
        <Notice className="sent" refocus={refocus}>
          <b>{m.sentLabels[sent.what]}</b> · <span title={sent.seat}>{seatName(sent.seat)}</span><span className="orb-note">{m.notResumed}</span>
        </Notice>
      )}
    </div>
  );
}
/** Above the ask: which of the mission's asks it is, the way to the others, and the answer that just went (docs/mockups/ledge-openrig-board-asks.md, 2–3). */
function AskNav({ open, now, after, go }: { open: readonly HumanAsk[]; now: HumanAsk; /** Whom the answer just went to. */ after: string | null; go(id: string): void }): JSX.Element | null {
  const { t } = useI18n();
  const w = t.ide.openrigPage.missions.many;
  const i = open.indexOf(now), kept = open.filter(a => a.keptSince).length;
  const sentLine = after !== null && <p className="orb-after" role="status">{w.afterSent(seatName(after))}</p>;
  if (open.length < 2 || i < 0) return sentLine ? <div className="orb-nav">{sentLine}</div> : null;
  const to = (d: number) => open[i + d];
  return (
    <div className="orb-nav">
      {sentLine}
      <div className="orb-nav-row">
        <span className="orb-nav-n"><b>{w.nav(i + 1, open.length)}</b>{i === 0 && <> · {w.oldest}</>}{kept > 0 && <> · {t.ide.openrigPage.missions.maybe.count(kept)}</>}</span>
        <span className="orb-nav-go">
          <button type="button" aria-label={w.prev} title={w.prev} disabled={!to(-1)} onClick={() => { const a = to(-1); if (a) go(a.id); }}>‹</button>
          <button type="button" aria-label={w.next} title={w.next} disabled={!to(1)} onClick={() => { const a = to(1); if (a) go(a.id); }}>›</button>
        </span>
      </div>
    </div>
  );
}
/** In `current`, the prompt on the agent's screen. */
const SCREEN = 'screen:';

/** One block with its coloured edge. When it goes away with the focus in it, the block that takes its place has it. */
function Notice({ className, refocus, children }: { className?: string; refocus(): void; children: ReactNode }): JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  useLostFocus(box, refocus);
  return <div ref={box} className={cls('orb-need', className)} tabIndex={-1} role="group">{children}</div>;
}

/** A button that takes nothing for now. It is said so, not `disabled`: Chromium drops the focus of a button that becomes disabled. */
export const waits = (off: boolean) => (off ? { 'aria-disabled': true as const } : {});

/** The choices of one question: when they go away with the focus in them, the block has it. */
function Choices({ refocus, children }: { refocus(): void; children: ReactNode }): JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  useLostFocus(box, refocus);
  return <div ref={box} className="orb-do">{children}</div>;
}

/** The agent of a block: its name opens its session, when Ledge follows it. */
function Agent({ seat, openSeat }: { seat: string; openSeat: OpenSeat }): JSX.Element {
  const { t } = useI18n();
  const m = t.ide.openrigPage.missions, who = seatName(seat), go = openSeat(seat);
  return go
    ? <button type="button" className="kc-jump" title={m.openSession(who)} aria-label={m.openSession(who)} onClick={go}><span>{who}</span><svg aria-hidden="true" viewBox="0 0 16 16"><path d="M4 12 12 4M5 4h7v7" /></svg></button>
    : <span title={seat}>{who}</span>;
}

/** What would run, whole: it wraps and scrolls, and is never cut. The tool is named when it is not a shell command. */
const Command = ({ text, tool }: { text: string; tool?: string | undefined }): JSX.Element => (
  <>{tool && tool !== SHELL && <span className="orb-note mono">{tool}</span>}<pre tabIndex={0}>{text}</pre></>
);

/** A question or a permission OpenRig keeps for the person, answered with `openrig.answer`. */
function AskNeed({ ask, permission, partial, second, gone, left, draft, guard, openSeat, refocus, onDraft, answer, onRecorded, onUnsure, onEnd }: {
  ask: HumanAsk; permission: boolean; /** Its action is not all of the request. */ partial: boolean; /** Under a refusal of the auto mode, whose button is the one that stands out. */ second: boolean; /** Why nothing can be sent any more (settled elsewhere, or an answer that may have gone); null while it waits. */ gone: string | null;
  /** Its questions without an answer. */ left: HumanAsk['questions']; draft: Draft; guard: Guard; openSeat: OpenSeat; refocus(): void;
  onDraft(d: Draft): void; answer(a: HumanAnswer): Promise<OpenRigAnswered>; onRecorded(questionId: string): void; onUnsure(): void; onEnd(end: 'sent' | 'already'): void;
}): JSX.Element {
  const { t } = useI18n();
  const m = t.ide.openrigPage.missions, a = t.asks;
  const errorText = useErrorText(), timeOf = useTimeOfDay();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<{ text: string; uncertain: boolean } | null>(null);
  // Two clicks in the same frame see the first send before React renders again.
  const flying = useRef(false);
  const field = useRef<HTMLTextAreaElement>(null), other = useRef<HTMLButtonElement>(null), focusField = useRef(false);
  useEffect(() => { if (focusField.current) { focusField.current = false; field.current?.focus(); } });

  const several = ask.questions.length > 1;
  const q = left[0] ?? ask.questions[0];
  const runner = permission ? runnerRequest(ask) : null;
  const action = useMemo(() => (permission && runner === null ? exactAction(ask) : null), [permission, runner, ask]);
  const whole = !!action?.whole && !partial;
  // A permission its agent wrote itself, in prose with choices of its own and no exact action: those choices, none standing out
  // (docs/mockups/ledge-openrig-board-asks.md, 1). An exact action that is cut, masked or in a body that came cut is no such thing: it
  // stays unread.
  const written = permission && runner === null && action === null && !ask.bodyTruncated && !!q && writtenOptions(q.options).length > 0;
  // An action that is not all there cannot be answered from here.
  const unread = permission && runner === null && !whole && !written;
  // All that is known of it is then in view; for one written by hand, its body is the action itself.
  const [details, setDetails] = useState(unread || written);
  const text = runner ?? q?.question ?? ask.summary;
  const body = ask.body === ask.summary || ask.body === text ? '' : ask.body;
  // The question is what the block says; what the summary adds to it is with the rest.
  const about = ask.summary === text ? '' : ask.summary;

  const send = async (x: HumanAnswer) => {
    if (flying.current || gone || !guard.live()) return;
    const again = failed?.uncertain === true;
    flying.current = true;
    setBusy(true); setFailed(null);
    const end = endOf(await answer(x));
    flying.current = false;
    setBusy(false);
    // After an answer that may have gone, « already » is that very answer.
    if (end.kind === 'sent' || end.kind === 'already') { onEnd(end.kind === 'already' && again ? 'sent' : end.kind); return; }
    if (end.kind === 'recorded') { if (x.kind === 'choice') onRecorded(x.questionId); return; }
    const uncertain = end.error === 'uncertain';
    if (uncertain) onUnsure();
    setFailed({ uncertain, text: uncertain ? a.uncertain : a.notSent(end.message ?? errorText(end.error)) });
  };
  const words = draft.text.trim();
  const sendWords = () => { if (words) void send(ask.kind === 'parked' ? { kind: 'resolve', text: words } : { kind: 'words', text: words }); };
  const options = !q || gone || unread ? [] : written ? writtenOptions(q.options).map(o => ({ id: o.id, label: o.label, as: null, title: undefined })) : permission ? permissionOptions(q.options).filter(o => runner === null || o.as === 'refuse').map(o => ({ ...o, label: '', title: undefined })) : q.options.map(o => ({ id: o.id, label: o.label, as: null, title: o.recommended ? a.recommendedBy(seatName(ask.from.seat)) : undefined }));
  const first = second ? undefined : permission ? options.find(o => o.as === 'allow')?.id : (q?.options.find(o => o.recommended) ?? q?.options[0])?.id;
  // With no choice to press, the field is the answer.
  const free = !permission && !q?.options.length;
  const off = busy || !!gone, idle = waits(off || guard.off);
  const keys = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); sendWords(); }
    else if (e.key === 'Escape' && !free && !gone && !e.nativeEvent.isComposing) { e.preventDefault(); e.stopPropagation(); other.current?.focus(); onDraft({ ...draft, open: false }); }
  };
  return (
    <Notice className={cls('orb-ask', gone && 'sent')} refocus={refocus}>
      <b>{permission ? m.permissionNeeded : ask.goalId ? m.kinds.team_choice : m.kinds.question}</b> · <Agent seat={ask.from.seat} openSeat={openSeat} />
      <div className="orb-q">{text}</div>
      {ask.keptSince && !gone && <span className="orb-note orb-maybe-note">{m.maybe.note(timeOf(ask.keptSince))}</span>}
      {action && whole && <Command text={action.text} tool={action.tool} />}
      {unread && !gone && <span className="orb-note">{m.unknownCommand}</span>}
      {written && !gone && <span className="orb-note orb-written">{m.written(seatName(ask.from.seat))}</span>}
      {runner !== null && !gone && <span className="orb-note">{options.length ? m.runnerCommand : m.runnerOnly}</span>}
      {action?.masked && !gone && <span className="orb-note">{m.maskedCommand}</span>}
      {gone && <span className="orb-note">{gone}</span>}
      {!gone && !free && !unread && !(permission && options.length === 0) && (
        <Choices key={q?.id} refocus={refocus}>
          {options.map(o => (
            <button key={`${q!.id}:${o.id}`} type="button" className={o.id === first ? 'p' : ''} title={o.title} {...idle} onClick={() => void send({ kind: 'choice', questionId: q!.id, optionId: o.id })}>
              {o.as === 'allow' ? m.allowOnce : o.as === 'refuse' ? m.refuse : o.label}
            </button>
          ))}
          {!permission && <button ref={other} type="button" aria-expanded={draft.open} {...idle} onClick={() => { if (off || !guard.live()) return; focusField.current = !draft.open; onDraft({ ...draft, open: !draft.open }); }}>{a.answerOther}</button>}
        </Choices>
      )}
      {!permission && (gone ? words : free || draft.open) && (
        <div className="orb-other">
          <textarea ref={field} rows={2} value={draft.text} maxLength={8000} aria-label={m.yourWords} placeholder={m.answerTo(seatName(ask.from.seat))} readOnly={off}
            onChange={e => onDraft({ ...draft, text: e.target.value })} onKeyDown={keys} />
          {/* Words settle the whole ask, its unanswered questions too. */}
          {several && !gone && <span className="orb-note">{a.settlesAll}</span>}
          <button type="button" className="p" {...waits(off || guard.off || !words)} onClick={sendWords}>{m.send}</button>
        </div>
      )}
      {several && !gone && <span className="orb-note">{a.progress(ask.questions.length - left.length, ask.questions.length)}</span>}
      {failed && !gone && <p className="orb-err" role="alert">{failed.text}</p>}
      {(
        <>
          <button type="button" className="ask-fold" aria-expanded={details} onClick={() => setDetails(d => !d)}><span className={cls('ask-chev', details && 'open')}><Icon d={ICONS.chevronRight.d} size={11} /></span>{a.details}</button>
          {details && (
            <div className="orb-said-with">
              {about && <p className="ask-body">{about}</p>}
              {body && <div className="ask-body ask-md"><ThreadMarkdown text={body} copyCode /></div>}
              {ask.detail && <div className="ask-body ask-md"><ThreadMarkdown text={ask.detail} copyCode /></div>}
              <AskRefs ask={ask} />
            </div>
          )}
        </>
      )}
    </Notice>
  );
}

/** The ask's own number, with a way to copy it, then what it cites (`evidenceRef`), each with its name: a cited row is not taken for the ask. */
function AskRefs({ ask }: { ask: HumanAsk }): JSX.Element {
  const { t } = useI18n();
  const r = t.ide.openrigPage.missions.refs;
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  const copy = () => { void navigator.clipboard?.writeText(ask.id).then(() => setCopied(true), () => {}); };
  return (
    <dl className="orb-refs">
      <dt>{r.number}</dt>
      <dd><code>{ask.id}</code><button type="button" className="orb-copy" onClick={copy}>{copied ? r.copied : r.copy}</button></dd>
      {ask.evidenceRef && <><dt>{r.cites}</dt><dd><code title={ask.evidenceRef}>{ask.evidenceRef}</code></dd></>}
    </dl>
  );
}

/** A permission still on the screen of the agent's session: its exact command as the session holds it, answered with `session.decide`.
 *  When Ledge does not have that command, it is read and answered in the session, and nothing here gives an answer. */
function PromptNeed({ card, session, prompt, guard, openSeat, refocus }: { card: BoardCard; session: Session | undefined; prompt: Prompt; guard: Guard; openSeat: OpenSeat; refocus(): void }): JSX.Element {
  const { t } = useI18n();
  const m = t.ide.openrigPage.missions;
  const pending = decidable(session), shown = session?.pending;
  const known = shown && shown.tool && (shown.kind === 'permission' || shown.kind === 'diff') ? `${shown.tool} · ${shown.text}` : card.waitsOn?.text;
  const off = waits(prompt.busy || guard.off);
  const decide = (d: 'accept' | 'deny') => { if (guard.live()) prompt.decide(d); };
  return (
    <Notice refocus={refocus}>
      <b>{m.permissionNeeded}</b>{card.holder && <> · <Agent seat={card.holder.seat} openSeat={openSeat} /></>}
      {pending ? (
        <>
          <Command text={pending.body ? `${pending.text}\n\n${pending.body}` : pending.text} tool={pending.tool} />
          <div className="orb-do">
            <button type="button" className="p" {...off} onClick={() => decide('accept')}>{m.allowOnce}</button>
            <button type="button" {...off} onClick={() => decide('deny')}>{m.refuse}</button>
          </div>
        </>
      ) : (
        <>
          {known && <div className="orb-q">{known}</div>}
          <span className="orb-note">{m.unknownCommand}</span>
        </>
      )}
      {prompt.failed && <p className="orb-err" role="alert">{prompt.failed}</p>}
    </Notice>
  );
}

/** Wakes the agent of a card, on its row when the daemon knows rows: the very agent the person read, nobody if the row moved since. `sent` holds until the card says something else. */
function useWake({ client, machine, card, perTask, onSent }: { client: DaemonClient; machine: string; card: BoardCard; perTask: boolean; onSent(): void }) {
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
    const r = await sendUnblock(client, machine, { qitemId: card.id, gesture: 'wake', ...(perTask && card.row ? { row: card.row, ...(card.holder ? { seat: card.holder.seat } : {}) } : {}) });
    flying.current = false;
    setState({ busy: false, sent: r.ok, failed: r.ok ? null : r.error === 'row_moved' ? t.ide.openrigPage.topology.rowMoved : m.failed(errorText(r.error)) });
    if (r.ok) onSent();
  };
  return { ...state, wake: () => void wake() };
}

/** An agent gone silent, or that has not started, and the one gesture for it. The person's request nobody took for LATE_MS says since
 *  when (docs/mockups/ledge-suivi-demandes.html, card 4), and that the coordinator usually takes one within a minute. */
function SilentNeed({ card, wake, guard, openSeat, refocus }: { card: BoardCard; wake: ReturnType<typeof useWake>; guard: Guard; openSeat: OpenSeat; refocus(): void }): JSX.Element {
  const { t } = useI18n();
  const m = t.ide.openrigPage.missions;
  const age = useAge();
  const seat = card.holder!.seat, who = seatShown(seat, m.coordinatorName).name;
  const late = isLate(card);
  return (
    <Notice className="stall" refocus={refocus}>
      {late ? <><b>{m.follow.lateHead(who, age(card.since))}</b>{seat === COORDINATOR_SEAT && <span className="orb-note">{m.follow.usually}</span>}</>
        : card.kind === 'unclaimed' ? <b>{m.notStarted(who)}</b>
        : <><b>{card.stalledSince ? m.silentSince(age(card.stalledSince)) : m.kinds.stalled}</b> · <Agent seat={seat} openSeat={openSeat} /></>}
      <div className="orb-do"><button type="button" className="p" {...waits(wake.busy || guard.off)} onClick={() => { if (guard.live()) wake.wake(); }}>{m.wake(who)}</button></div>
      {wake.failed && <p className="orb-err" role="alert">{wake.failed}</p>}
    </Notice>
  );
}
