import { useEffect, useId, useRef, useState, type JSX, type KeyboardEvent, type ReactNode } from 'react';
import type { DaemonClient } from '@ledge/fleet';
import { sendUnblock, useCardDetail, type CardDetail } from '@ledge/fleet/openrigBoard';
import type { BoardCard, HumanAnswer, HumanAsk, OpenRigAnswered, OpenRigUnblock } from '@ledge/protocol';
import { AskCard, AskDone } from '../../../asks/AskCard';
import { useI18n } from '../../../i18n/lang';
import { actOf, useAge, useClock, useFact, useKindLabel } from './Card';
import { useErrorText } from './errorText';
import { cardMoved, cardOfRow, eventsOf, gesturesOf, PERSON, seatName, type CardEvent, type Gesture } from './model';
import { ReplyField } from './ReplyField';
import { Now, Tasks } from './Tasks';

const TABS = ['activity', 'deliverables', 'request'] as const;
type Tab = (typeof TABS)[number];
/** A gesture waiting for its form (the seat of a reassign, a reason) before it goes. */
type Pending = Exclude<Gesture, 'goto' | 'wake'>;

/**
 * A card's panel (#217; docs/mockups/ledge-missions-answer.html): its state, title, lead and last word, then what waits on the person
 * (the ask's options, `AskCard`, and the unblock gestures) in sight above three tabs: « Activité », « Livrables » and « Demande ». The
 * reply field stays below them. Opening it asks the card's detail (`openrig.card`), and a push that changes the card asks it again.
 * Keyed by the card: another card starts afresh, a push on the same one keeps the tab, the opened tasks and the draft.
 */
export function Drawer({ client, machine, card, cards, asks, answer, onOpen, onClose }: {
  client: DaemonClient; machine: string; card: BoardCard; cards: readonly BoardCard[]; asks: readonly HumanAsk[];
  answer(qitemId: string, a: HumanAnswer): Promise<OpenRigAnswered>;
  onOpen(id: string): void; onClose(): void;
}): JSX.Element {
  const { t } = useI18n();
  const m = t.ide.openrigPage.missions;
  const age = useAge(), label = useKindLabel(), factOf = useFact(), errorText = useErrorText();
  const [rev, setRev] = useState(0);
  const reread = () => setRev(n => n + 1);
  const last = useRef(card);
  // Reading a card marks it seen: while nobody can see the panel, a push waits until it shows again.
  const owed = useRef(false);
  useEffect(() => {
    const was = last.current;
    last.current = card;
    if (cardMoved(was, card)) { if (document.hidden) owed.current = true; else setRev(n => n + 1); }
  }, [card]);
  useEffect(() => {
    const shown = () => { if (!document.hidden && owed.current) { owed.current = false; setRev(n => n + 1); } };
    document.addEventListener('visibilitychange', shown);
    return () => document.removeEventListener('visibilitychange', shown);
  }, []);
  const { loading, detail } = useCardDetail(client, machine, card.id, rev);
  const [tab, setTab] = useState<Tab>('activity');
  const [allTasks, setAllTasks] = useState(false);
  const [openTasks, setOpenTasks] = useState<ReadonlySet<string>>(new Set());
  const ids = useId();
  const [pending, setPending] = useState<Pending | null>(null);
  const [to, setTo] = useState(''), [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  const [ended, setEnded] = useState<ReadonlyMap<string, 'sent' | 'already'>>(new Map());

  // OpenRig lists open asks only: one settled elsewhere (the TUI, another screen) leaves `asks`, and its card may leave « À toi ».
  // The drawer keeps every ask it has shown, so a settled one stays, greyed, instead of vanishing.
  const seen = useRef(new Map<string, HumanAsk>());
  const listed = card.asks.map(id => asks.find(a => a.id === id)).filter((a): a is HumanAsk => a !== undefined);
  for (const a of listed) seen.current.set(a.id, a);
  const mine = [...seen.current.values()];
  const endOf = (a: HumanAsk): 'sent' | 'already' | undefined => ended.get(a.id)
    ?? (!listed.includes(a) || (a.questions.length > 0 && a.questions.every(q => q.answer)) ? 'already' : undefined);
  const open = mine.find(a => !endOf(a));
  // What « Répondre » aims at: the open ask, or once none is left, the one it was aimed at, settled.
  const target = open ?? mine[0];
  const holder = card.holder ? seatName(card.holder.seat) : '';
  const gestures = gesturesOf(card, cards);

  const run = async (g: Exclude<Gesture, 'goto'>) => {
    setBusy(true); setSaid(null);
    const u: Omit<OpenRigUnblock, 'type' | 'requestId' | 'machineId'> = { qitemId: card.id, gesture: g, ...(g === 'reassign' ? { to: to.trim() } : {}), ...(reason.trim() ? { reason: reason.trim() } : {}) };
    const r = await sendUnblock(client, machine, u);
    setBusy(false);
    if (r.ok) { reread(); setPending(null); setTo(''); setReason(''); setSaid({ ok: true, text: m.done }); } else setSaid({ ok: false, text: m.failed(errorText(r.error)) });
  };
  const gestureButton = (g: Gesture, i: number) => {
    const name = g === 'wake' ? m.gestures.wake(holder) : m.gestures[g];
    const go = () => {
      if (g === 'goto') { const target = cardOfRow(cards, card.waitsOn?.qitemId); if (target) onOpen(target.id); return; }
      if (g === 'wake') { void run('wake'); return; }
      setPending(g); setSaid(null);
    };
    return (
      <div key={g} className="orb-gesture">
        <button type="button" className={i === 0 ? 'p' : ''} disabled={busy} aria-pressed={pending === g} onClick={go}>{name}</button>
        <p>{m.gestureNotes[g]}</p>
      </div>
    );
  };

  // What the card says it waits on, or why it ended; else the last word of its agent. A question is in the ask's own block, so the summary
  // says it only while that block is not there. An agent gone silent said something before: that word comes first.
  const word = detail?.thread.filter(e => e.kind === 'note' && e.by === card.holder?.seat).at(-1)?.text;
  const fact = factOf(card);
  const summary = (card.column === 'mine' && listed.length > 0) || (card.kind === 'stalled' && !card.sent && word) ? word : fact ?? word;
  // A loose task's first row says which seat made it.
  const maker = card.loose ? detail?.history[0]?.from : undefined;
  const tabKeys = (e: KeyboardEvent<HTMLElement>) => {
    const i = TABS.indexOf(tab), n = TABS.length;
    const next = e.key === 'ArrowRight' ? TABS[(i + 1) % n] : e.key === 'ArrowLeft' ? TABS[(i + n - 1) % n] : e.key === 'Home' ? TABS[0] : e.key === 'End' ? TABS[n - 1] : undefined;
    if (!next) return;
    e.preventDefault();
    setTab(next);
    e.currentTarget.querySelector<HTMLElement>(`[data-tab=${next}]`)?.focus();
  };
  const toggleTask = (id: string) => setOpenTasks(was => { const now = new Set(was); if (!now.delete(id)) now.add(id); return now; });

  // Said on each tab. Nothing is called empty before it was read, nor when the read failed or is partial.
  const notice = loading ? <p className="orb-mut" role="status">{m.loading}</p>
    : detail?.error === 'partial' ? <p className="orb-mut" role="status">{m.partial}</p>
    : detail?.error ? <p className="orb-err" role="status">{errorText(detail.error)}</p> : null;
  const whole = detail && !detail.error;
  const pages: Record<Tab, ReactNode> = {
    activity: detail && (
      <>
        <Now tasks={detail.tasks ?? []} />
        <History detail={detail} root={card.loose || card.id.startsWith('mission:') ? undefined : card.title} empty={whole ? m.noHistory : null} />
        <Tasks tasks={detail.tasks ?? []} all={allTasks} onAll={() => setAllTasks(x => !x)} opened={openTasks} onToggle={toggleTask} />
      </>
    ),
    deliverables: detail && (detail.proofs.length > 0 ? <Deliverables detail={detail} /> : whole && <p>{m.noOuts}</p>),
    // A daemon older than the tasks does not say what was asked: that is not « no request ».
    request: detail && (detail.request ? <Request request={detail.request} /> : whole && <><h4>{m.firstRequest}</h4><p>{!detail.tasks ? errorText('outdated') : card.loose ? m.noRequestLoose : m.noRequest}</p></>)
  };

  return (
    <aside className="orb-drawer" aria-label={m.drawer(card.title)}>
      <button type="button" className="orb-x" aria-label={m.close} title={m.close} onClick={onClose}>✕</button>
      <div className="orb-task-h">
        <div className="orb-crumb">{t.ide.openrigPage.sections.missions}<span>›</span>{label(card)}</div>
        <h3>{card.title}</h3>
        {card.loose ? <div className="orb-live" title={maker}>{maker ? m.looseBy(seatName(maker)) : m.attach.badge}</div>
          : card.lead ? <div className="orb-live" title={card.lead}>{m.lead(seatName(card.lead))}</div>
          // No request of the person's, or an older daemon: no lead is known, so the panel says who holds the card.
          : card.holder && (
            <div className="orb-live">
              <span className="kc-av" aria-hidden="true">{holder.charAt(0).toUpperCase()}</span><span className={`kc-act act-${actOf(card)}`} aria-hidden="true" />
              <span className="orb-what"><b>{holder}</b> · <span className="mono">{card.holder.seat}</span></span>
              <time dateTime={card.since}>{age(card.since)}</time>
            </div>
          )}
        {summary && <p className="orb-sum">{summary}</p>}
        {mine.map(a => {
          // Answered here, or settled elsewhere: no button left to press twice.
          const end = endOf(a);
          return (
            <div key={a.id} className="ask-col orb-ask">
              {end ? <AskDone end={end} name={seatName(a.from.seat)} role={a.from.role} />
                : <AskCard ask={a} session={undefined} answer={answer} onDone={e => setEnded(x => new Map(x).set(a.id, e))} />}
            </div>
          );
        })}
        {gestures.length > 0 && (
          <div className="orb-unblock">
            <div className="orb-gestures">{gestures.map(gestureButton)}</div>
            {pending && (
              <div className="orb-form">
                {pending === 'reassign' && <label>{m.toSeat}<input type="text" value={to} placeholder={m.toSeatPlaceholder} aria-label={m.toSeat} onChange={e => setTo(e.target.value)} /></label>}
                <label>{m.reason}<input type="text" value={reason} aria-label={m.reason} onChange={e => setReason(e.target.value)} /></label>
                <div className="orb-form-go">
                  <button type="button" className="p" disabled={busy || (pending === 'reassign' && !to.trim())} onClick={() => void run(pending)}>{m.confirm}</button>
                  <button type="button" disabled={busy} onClick={() => setPending(null)}>{m.cancelForm}</button>
                </div>
              </div>
            )}
            {said && <p className={said.ok ? 'orb-ok' : 'orb-err'} role="status">{said.text}</p>}
          </div>
        )}
      </div>
      <div className="orb-dtabs" role="tablist" aria-label={m.tabsLabel} onKeyDown={tabKeys}>
        {TABS.map(k => (
          <button key={k} type="button" role="tab" id={`${ids}${k}`} data-tab={k} aria-selected={tab === k} aria-controls={`${ids}${k}-page`} tabIndex={tab === k ? 0 : -1}
            className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{m.tabs[k]}</button>
        ))}
      </div>
      {TABS.map(k => (
        <div key={k} role="tabpanel" id={`${ids}${k}-page`} aria-labelledby={`${ids}${k}`} tabIndex={0} hidden={tab !== k} className="orb-scroll orb-page">{notice}{pages[k]}</div>
      ))}
      <ReplyField client={client} machine={machine} card={card} ask={target} settled={target ? endOf(target) : undefined} answer={answer}
        onNoted={reread} onSettled={(id, e) => setEnded(x => new Map(x).set(id, e))} />
    </aside>
  );
}

/** « Historique »: what was said, asked, answered, handed on and moved to another seat, newest first, in the words of the rows. */
function History({ detail, root, empty }: { detail: CardDetail; /** The first row's title. */ root: string | undefined; empty: string | null }): JSX.Element | null {
  const { t } = useI18n();
  const m = t.ide.openrigPage.missions, w = m.events;
  const clock = useClock();
  const events = eventsOf(detail, root);
  if (events.length === 0) return empty === null ? null : <><h4>{m.history}</h4><p>{empty}</p></>;
  const name = (seat: string) => (seat === PERSON ? m.you : seatName(seat));
  const line = (e: CardEvent): string => {
    if (e.kind === 'moved') return w.moved(e.title, name(e.from), name(e.to), e.reason);
    const me = e.by === PERSON, who = name(e.by);
    if (e.kind !== 'handoff') {
      return e.kind === 'ask' ? w.asks(who, e.text) : e.kind === 'answer' ? w.answered(e.text) : w.said(me ? `${who.charAt(0).toUpperCase()}${who.slice(1)}` : who, e.text);
    }
    if (e.title === undefined) return me ? w.youMade(name(e.to ?? '')) : w.made(who, name(e.to ?? ''));
    if (e.to === e.by) return w.created(who, e.title);
    if (e.to === undefined) return me ? w.youHandedOn(e.title) : w.handedOn(who, e.title);
    return me ? w.youGave(e.title, name(e.to)) : w.gave(who, e.title, name(e.to));
  };
  return (
    <>
      <h4>{m.history}</h4>
      {events.map((e, i) => (
        // Counted from the oldest, a line keeps its key when a newer one comes.
        <div key={events.length - i} className="orb-event">
          <time dateTime={e.at}>{clock(e.at)}</time>
          <span title={e.kind === 'moved' ? `${e.from} → ${e.to}` : e.kind === 'handoff' && e.to ? `${e.by} → ${e.to}` : e.by}>{line(e)}
            {/* With no tasks to say it, the row's own state. */}
            {!detail.tasks && e.kind === 'handoff' && e.state && <span className="orb-mut"> · {e.state}</span>}
          </span>
        </div>
      ))}
    </>
  );
}

/** « Livrables »: the requests, the checks, the branches and the other proofs, each with its state in words when it has one. */
function Deliverables({ detail }: { detail: CardDetail }): JSX.Element {
  const { t } = useI18n();
  const m = t.ide.openrigPage.missions;
  const groups = { pr: ['pr'], checks: ['ci', 'review'], branch: ['branch'], evidence: ['evidence'] } as const;
  const text = (p: CardDetail['proofs'][number]): string => {
    // A request or a check whose state is missing, or is one this version does not know, is not verified; an older daemon gives none.
    const state = p.state ?? (detail.tasks && (p.kind === 'pr' || p.kind === 'ci' || p.kind === 'review') ? 'unverified' : undefined);
    if ((p.kind === 'ci' || p.kind === 'review') && (state === 'passed' || state === 'failed')) return m.checkStates[p.kind][state];
    const label = p.kind === 'pr' ? (/^PR\b/i.test(p.label) ? p.label : m.pr(`${/^\d+$/.test(p.label) ? '#' : ''}${p.label}`)) : p.kind === 'ci' || p.kind === 'review' ? `${m.checks[p.kind]} · ${p.label}` : p.label;
    return state ? `${label} · ${m.proofStates[state]}` : label;
  };
  return (
    <>
      {(Object.keys(groups) as Array<keyof typeof groups>).map(g => {
        const rows = detail.proofs.filter(p => (groups[g] as readonly string[]).includes(p.kind));
        return rows.length > 0 && (
          <section key={g} aria-label={m.outs[g]}>
            <h4>{m.outs[g]}</h4>
            {rows.map((p, i) => <div key={`${p.kind}-${i}`} className={`orb-out${g === 'branch' || g === 'evidence' ? ' mono' : ''}`} title={p.ref}>{text(p)}</div>)}
          </section>
        );
      })}
    </>
  );
}

/** « Demande »: what the person first asked, what they added, and their answers with the questions, as they wrote them. */
function Request({ request }: { request: NonNullable<CardDetail['request']> }): JSX.Element {
  const { t } = useI18n();
  const m = t.ide.openrigPage.missions;
  const clock = useClock();
  return (
    <>
      <h4>{m.firstRequest}</h4>
      <p>{request.text}</p>
      {request.followups.length > 0 && <h4>{m.followups}</h4>}
      {request.followups.map((f, i) => <div key={i} className="orb-event"><time dateTime={f.at}>{clock(f.at)}</time><span>{f.text}</span></div>)}
      {request.answers.map((a, i) => (
        <section key={i}>
          <h4>{m.yourAnswer(clock(a.at))}</h4>
          <p className="orb-mut">{a.question}</p>
          <p>{m.events.answered(a.text)}</p>
        </section>
      ))}
    </>
  );
}
