import { memo, useEffect, useId, useRef, useState, type JSX, type KeyboardEvent, type ReactNode } from 'react';
import type { DaemonClient } from '@ledge/fleet';
import { useCardDetail, type CardDetail } from '@ledge/fleet/openrigBoard';
import type { BoardCard, CardReport, HumanAnswer, HumanAsk, OpenRigAnswered, Session } from '@ledge/protocol';
import { ThreadMarkdown } from '@ledge/ui/documents/markdown';
import { useI18n } from '../../../i18n/lang';
import { actOf, useAge, useClock, useFact, useKindLabel } from './Card';
import { useErrorText } from './errorText';
import { cardMoved, eventsOf, gesturesOf, PERSON, recipientsOf, seatName, type CardEvent } from './model';
import { asksYou, Need } from './Need';
import { CardActs, useTaskForms } from './TaskActs';
import { Now, Tasks } from './Tasks';
import { RelaunchBar, WriteBar } from './WriteBar';

const TABS = ['activity', 'deliverables', 'request'] as const;
type Tab = (typeof TABS)[number];

/**
 * A card's panel (#217; docs/mockups/ledge-missions-answer.html): its state, title, lead and last word, then what it needs from the person
 * (`Need`) in sight above three tabs: « Activité », « Livrables » and « Demande ». Each live task has its gestures in its own row, and the
 * write bar stays below. Opening it asks the card's detail (`openrig.card`), and a push that changes the card asks it again. Keyed by the
 * card: another card starts afresh, a push on the same one keeps the tab, the opened tasks and what was being typed.
 */
export function Drawer({ client, machine, card, asks, answer, perTask, sessionOf, openSeat, seats, onClose }: {
  client: DaemonClient; machine: string; card: BoardCard; asks: readonly HumanAsk[];
  answer(qitemId: string, a: HumanAnswer): Promise<OpenRigAnswered>;
  /** The daemon acts on one task and speaks to a chosen agent (`daemon.openrigTasks`); an older one only on the card, to its holder. */ perTask: boolean;
  sessionOf(seat: string): Session | undefined;
  /** Opens a seat's session, when Ledge follows it. */ openSeat(seat: string): (() => void) | undefined;
  /** The machine's running seats. */ seats: readonly string[]; onClose(): void;
}): JSX.Element {
  const { t } = useI18n();
  const m = t.ide.openrigPage.missions;
  const age = useAge(), label = useKindLabel(), factOf = useFact(), errorText = useErrorText();
  const live = card.column !== 'delivered';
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
  const holder = card.holder ? seatName(card.holder.seat) : '';
  const forms = useTaskForms({ client, machine, card, perTask, onSent: reread });
  const waiting = card.asks.map(id => asks.find(a => a.id === id)).filter((a): a is HumanAsk => a !== undefined);
  const recipients = !live ? [] : recipientsOf({ card, tasks: detail?.tasks ?? [], asks: waiting, pending: seat => sessionOf(seat)?.pending, perTask });

  // What the card says it waits on, or why it ended; else the last word of its agent. What the block below asks is not said twice: the
  // agent's word then comes first, and the fact only for a silent agent that never said one.
  const word = detail?.thread.filter(e => e.kind === 'note' && e.by === card.holder?.seat).at(-1)?.text;
  const fact = factOf(card);
  const summary = asksYou(card, asks) ? word ?? (card.kind === 'stalled' ? fact : undefined) : fact ?? word;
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
        <Tasks tasks={detail.tasks ?? []} all={allTasks} onAll={() => setAllTasks(x => !x)} opened={openTasks} onToggle={toggleTask}
          live={live} forms={perTask ? forms : undefined} seats={seats} />
      </>
    ),
    deliverables: detail && (
      <>
        {tab === 'deliverables' && !!detail.reports?.length && <Reports reports={detail.reports} />}
        {detail.proofs.length > 0 ? <Deliverables detail={detail} /> : whole && !detail.reports?.length && <p>{m.noOuts}</p>}
      </>
    ),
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
        <Need client={client} machine={machine} card={card} asks={asks} sessionOf={sessionOf} perTask={perTask} answer={answer} openSeat={openSeat} onSent={reread} />
        {!perTask && ((live && !card.sent && gesturesOf(card).some(g => g !== 'wake')) || !!forms.of(card.id).reason.trim()) && <CardActs card={card} forms={forms} seats={seats} />}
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
      {/* Without anyone left to write to, it stays only while it holds what the person was typing. */}
      <WriteBar client={client} machine={machine} cardId={card.id} recipients={perTask ? recipients : recipients.filter(x => x === card.holder?.seat)} perSeat={perTask} onSent={reread} />
      {!live && card.holder && <RelaunchBar client={client} machine={machine} card={card} onSent={reread} />}
    </aside>
  );
}

/** What the person answered, in words: a permission given once or refused says so, any other answer is quoted. */
function useAnswered(): (a: { text: string; permission?: 'allowed' | 'refused' | undefined }) => string {
  const w = useI18n().t.ide.openrigPage.missions.events;
  return a => (a.permission ? w[a.permission] : w.answered(a.text));
}

/** « Historique »: what was said, asked, answered, handed on, moved to another seat and attached, newest first, in the words of the rows. */
function History({ detail, root, empty }: { detail: CardDetail; /** The first row's title. */ root: string | undefined; empty: string | null }): JSX.Element | null {
  const { t } = useI18n();
  const m = t.ide.openrigPage.missions, w = m.events;
  const clock = useClock(), answered = useAnswered();
  const events = eventsOf(detail, root);
  if (events.length === 0) return empty === null ? null : <><h4>{m.history}</h4><p>{empty}</p></>;
  const name = (seat: string) => (seat === PERSON ? m.you : seatName(seat));
  const line = (e: CardEvent): string => {
    if (e.kind === 'moved') return w.moved(e.title, name(e.from), name(e.to), e.reason);
    if (e.kind === 'attached') return e.as === 'new' ? w.attachedNew : w.attached(e.title);
    const me = e.by === PERSON, who = name(e.by);
    if (e.kind !== 'handoff') {
      return e.kind === 'ask' ? w.asks(who, e.text) : e.kind === 'answer' ? answered(e) : w.said(me ? `${who.charAt(0).toUpperCase()}${who.slice(1)}` : who, e.text);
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
            {e.kind === 'answer' && e.action && <code className="orb-action">{e.action}</code>}
            {/* With no tasks to say it, the row's own state. */}
            {!detail.tasks && e.kind === 'handoff' && e.state && <span className="orb-mut"> · {e.state}</span>}
          </span>
        </div>
      ))}
    </>
  );
}

/** « Compte rendu »: what the agents reported to the person, whole, the newest first, in the Markdown of the session's thread. */
const Reports = memo(function Reports({ reports }: { reports: readonly CardReport[] }): JSX.Element {
  const { t } = useI18n();
  const m = t.ide.openrigPage.missions;
  const clock = useClock();
  return (
    <section aria-label={m.report}>
      <h4>{m.report}</h4>
      {reports.map(r => (
        <article key={r.id} className="orb-report">
          <div className="orb-live"><b title={r.by}>{seatName(r.by)}</b><time dateTime={r.at}>{clock(r.at)}</time></div>
          <ThreadMarkdown text={r.text} copyCode />
          {r.cut && <span className="orb-note">{m.reportCut}</span>}
        </article>
      ))}
    </section>
  );
});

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
  const clock = useClock(), answered = useAnswered();
  return (
    <>
      <h4>{m.firstRequest}</h4>
      <p>{request.text}</p>
      {request.followups.length > 0 && <h4>{m.followups}</h4>}
      {request.followups.map((f, i) => <div key={i} className="orb-event"><time dateTime={f.at}>{clock(f.at)}</time><span>{f.text}</span></div>)}
      {request.answers.map((a, i) => (
        <section key={i}>
          <h4>{m.yourAnswer(clock(a.at))}</h4>
          {/* Once or refused, the action itself says what was asked. */}
          {!(a.permission && a.action) && <p className="orb-mut">{a.question}</p>}
          <p>{answered(a)}</p>
          {a.action && <code className="orb-action">{a.action}</code>}
        </section>
      ))}
    </>
  );
}
