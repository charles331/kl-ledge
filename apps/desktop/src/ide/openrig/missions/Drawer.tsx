import { memo, useEffect, useId, useRef, useState, type JSX, type KeyboardEvent, type ReactNode } from 'react';
import type { DaemonClient } from '@ledge/fleet';
import { useCardDetail, type CardDetail } from '@ledge/fleet/openrigBoard';
import { CARD_REPORTS_MAX, type BoardCard, type CardReport, type HumanAnswer, type HumanAsk, type OpenRigAnswered, type Session } from '@ledge/protocol';
import type { Mockup } from '@ledge/protocol';
import { MockupRow } from '../../../mockups/MockupRow';
import { useMockupActions } from '../../../mockups/actions';
import { ThreadMarkdown } from '@ledge/ui/documents/markdown';
import { useI18n } from '../../../i18n/lang';
import { actOf, useAge, useClock, useFact, useKindLabel } from './Card';
import { useErrorText } from './errorText';
import { cardMoved, eventsOf, gesturesOf, PERSON, recipientsOf, seatName, seatShown, type CardEvent } from './model';
import { asksYou, Need } from './Need';
import { CardActs, useTaskForms } from './TaskActs';
import { Now, Tasks } from './Tasks';
import { RelaunchBar, WriteBar } from './WriteBar';

const TABS = ['activity', 'deliverables', 'request'] as const;
export type Tab = (typeof TABS)[number];

/**
 * A card's panel (#217; docs/mockups/ledge-missions-answer.html): its state, title, lead and last word, then what it needs from the person
 * (`Need`) in sight above three tabs: « Activité » (the news first, docs/mockups/ledge-suivi-demandes.html card 2), « Livrables » and
 * « Demande ». A delivered request says its result in green on top. Each live task has its gestures in its own row, and the
 * write bar stays below. Opening it asks the card's detail (`openrig.card`), and a push that changes the card asks it again. Keyed by the
 * card: another card starts afresh, a push on the same one keeps the tab, the opened tasks and what was being typed.
 */
export function Drawer({ client, machine, card, asks, answer, perTask, news = false, sessionOf, openSeat, seats, openMockup, machineLabel, onClose }: {
  client: DaemonClient; machine: string; card: BoardCard; asks: readonly HumanAsk[];
  answer(qitemId: string, a: HumanAnswer): Promise<OpenRigAnswered>;
  /** The daemon acts on one task and speaks to a chosen agent (`daemon.openrigTasks`); an older one only on the card, to its holder. */ perTask: boolean;
  /** The daemon sees news in OpenRig (`daemon.openrigNews`): opening the panel sends « Vu » for the news it shows. */ news?: boolean;
  sessionOf(seat: string): Session | undefined;
  /** Opens a seat's session, when Ledge follows it. */ openSeat(seat: string): (() => void) | undefined;
  /** The machine's running seats. */ seats: readonly string[];
  /** Opens a mockup of Livrables in its preview tab (`daemon.mockups`); without it, Livrables lists none. */ openMockup?: ((m: Mockup, list: readonly Mockup[]) => void) | undefined;
  /** The machine's name, for a remote card's mockups. */ machineLabel?: string | undefined;
  onClose(): void;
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
  // 1A: what was unseen is told by the first answer of this opening; a later read (after « Vu », or a push) moves the daemon's mark and
  // would say everything seen.
  const [unseen, setUnseen] = useState<ReadonlySet<string> | null>(null);
  useEffect(() => { if (detail && !detail.error && unseen === null) setUnseen(new Set((detail.reports ?? []).filter(r => r.unseen).map(r => r.id))); }, [detail, unseen]);
  // 2A: once this opening's detail came, the news it shows and nobody saw yet are seen in OpenRig; when some were, the detail is read again
  // for its « Tu as vu » line.
  const seenSent = useRef(false);
  useEffect(() => {
    if (!news || seenSent.current || !detail || detail.error) return;
    seenSent.current = true;
    const done = new Set((detail.seen ?? []).flatMap(x => x.ids));
    const ids = (detail.reports ?? []).map(r => r.id).filter(id => !done.has(id)).slice(0, CARD_REPORTS_MAX);
    if (!ids.length) return;
    const requestId = `news-seen-${card.id}-${Date.now().toString(36)}`;
    const off = client.onMessage(m => {
      if (m.type !== 'openrig.newsSeenDone' || m.requestId !== requestId) return;
      off();
      if (m.seen.length > 0) reread();
    });
    client.send({ type: 'openrig.newsSeen', requestId, machineId: machine, card: card.id, ids });
    return undefined;
  }, [news, detail]); // eslint-disable-line react-hooks/exhaustive-deps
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
  // « ▣ n » is said here, on the tab that lists them, and never on the board's cards (the owner, 2026-12-24).
  const mockupCount = openMockup ? detail?.mockups?.length ?? 0 : 0;
  const toggleTask = (id: string) => setOpenTasks(was => { const now = new Set(was); if (!now.delete(id)) now.add(id); return now; });

  // Said on each tab. Nothing is called empty before it was read, nor when the read failed or is partial.
  const notice = loading ? <p className="orb-mut" role="status">{m.loading}</p>
    : detail?.error === 'partial' ? <p className="orb-mut" role="status">{m.partial}</p>
    : detail?.error ? <p className="orb-err" role="status">{errorText(detail.error)}</p> : null;
  const whole = detail && !detail.error;
  const pages: Record<Tab, ReactNode> = {
    activity: detail && (
      <>
        {!!detail.reports?.length && <News reports={detail.reports} unseen={r => (unseen ? unseen.has(r.id) : !!r.unseen)} />}
        <Now tasks={detail.tasks ?? []} />
        <History detail={detail} root={card.loose || card.id.startsWith('mission:') ? undefined : card.title} empty={whole ? m.noHistory : null} />
        <Tasks tasks={detail.tasks ?? []} all={allTasks} onAll={() => setAllTasks(x => !x)} opened={openTasks} onToggle={toggleTask}
          live={live} forms={perTask ? forms : undefined} seats={seats} />
      </>
    ),
    deliverables: detail && (detail.proofs.length > 0 || (openMockup && detail.mockups?.length) ? <Deliverables detail={detail} openMockup={openMockup} remote={machine !== 'local' ? machineLabel ?? machine : undefined} /> : whole && <p>{m.noOuts}</p>),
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
          : card.lead ? <div className="orb-live" title={card.lead}>{m.lead(seatShown(card.lead, m.coordinatorName).name)}</div>
          // No request of the person's, or an older daemon: no lead is known, so the panel says who holds the card.
          : card.holder && (
            <div className="orb-live">
              <span className="kc-av" aria-hidden="true">{holder.charAt(0).toUpperCase()}</span><span className={`kc-act act-${actOf(card)}`} aria-hidden="true" />
              <span className="orb-what"><b>{holder}</b> · <span className="mono">{card.holder.seat}</span></span>
              <time dateTime={card.since}>{age(card.since)}</time>
            </div>
          )}
        {/* A delivered request says what its team sent last, in green; with no report, its fact stays the summary's. */}
        {card.kind === 'delivered' && !!detail?.reports?.length && <Result report={detail.reports[0]!} />}
        {summary && <p className="orb-sum">{summary}</p>}
        <Need client={client} machine={machine} card={card} asks={asks} sessionOf={sessionOf} perTask={perTask} answer={answer} openSeat={openSeat} onSent={reread} />
        {!perTask && ((live && !card.sent && gesturesOf(card).some(g => g !== 'wake')) || !!forms.of(card.id).reason.trim()) && <CardActs card={card} forms={forms} seats={seats} />}
      </div>
      <div className="orb-dtabs" role="tablist" aria-label={m.tabsLabel} onKeyDown={tabKeys}>
        {TABS.map(k => (
          <button key={k} type="button" role="tab" id={`${ids}${k}`} data-tab={k} aria-selected={tab === k} aria-controls={`${ids}${k}-page`} tabIndex={tab === k ? 0 : -1}
            aria-description={k === 'deliverables' && mockupCount > 0 ? m.mockups(mockupCount) : undefined} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{m.tabs[k]}
            {k === 'deliverables' && mockupCount > 0 && <span className="orb-mk" aria-hidden="true" title={m.mockups(mockupCount)}>▣ {mockupCount}</span>}</button>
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
  const name = (seat: string) => (seat === PERSON ? m.you : seatShown(seat, m.coordinatorName).name);
  const line = (e: CardEvent): string => {
    if (e.kind === 'moved') return w.moved(e.title, name(e.from), name(e.to), e.reason);
    if (e.kind === 'seen') return m.follow.seen(e.n);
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
          <span title={e.kind === 'moved' ? `${e.from} → ${e.to}` : e.kind === 'handoff' && e.to ? `${e.by} → ${e.to}` : e.kind === 'seen' ? undefined : e.by}>{line(e)}
            {e.kind === 'answer' && e.action && <code className="orb-action">{e.action}</code>}
            {/* With no tasks to say it, the row's own state. */}
            {!detail.tasks && e.kind === 'handoff' && e.state && <span className="orb-mut"> · {e.state}</span>}
          </span>
        </div>
      ))}
    </>
  );
}

/** « Nouvelles » (docs/mockups/ledge-suivi-demandes.html, card 2): what the agents reported to the person, the newest first and unfolded,
 *  each whole in the Markdown of the session's thread. `unseen`: the news that came since the card was last opened (blue dot). */
const News = memo(function News({ reports, unseen }: { reports: readonly CardReport[]; unseen(r: CardReport): boolean }): JSX.Element {
  const { t } = useI18n();
  const m = t.ide.openrigPage.missions;
  const clock = useClock();
  const n = reports.filter(unseen).length;
  return (
    <section aria-label={m.follow.news} className="orb-news">
      <h4>{m.follow.news}{n > 0 && <><span className="orb-n-count">{n}</span><span className="orb-n-hint">{m.follow.newsSince}</span></>}</h4>
      {reports.map((r, i) => (
        <details key={r.id} className={`orb-nw${unseen(r) ? '' : ' seen'}`} open={i === 0}>
          <summary><i aria-hidden="true" /><time dateTime={r.at}>{clock(r.at)}</time><span><b title={r.by}>{seatShown(r.by, m.coordinatorName).name}</b> · {r.title}</span></summary>
          <div className="orb-nw-body">
            <ThreadMarkdown text={r.text} copyCode />
            {r.cut && <span className="orb-note">{m.reportCut}</span>}
          </div>
        </details>
      ))}
    </section>
  );
});

/** A delivered request's result (card 2): its last report, whole, in green, with who wrote it (« Résultat · pilot-lead ledge-dev »). */
function Result({ report }: { report: CardReport }): JSX.Element {
  const { t } = useI18n();
  const m = t.ide.openrigPage.missions;
  const by = seatShown(report.by, m.coordinatorName);
  return (
    <section className="orb-result" aria-label={m.follow.result}>
      <div className="orb-result-h"><span className="orb-result-ok">{m.follow.result}</span> · <b title={report.by}>{by.name}</b>{by.rig && <> <span className="kc-team">{by.rig}</span></>}</div>
      <ThreadMarkdown text={report.text} copyCode />
      {report.cut && <span className="orb-note">{m.reportCut}</span>}
    </section>
  );
}

/** « Livrables »: the requests, the checks, the branches and the other proofs, each with its state in words when it has one. */
function Deliverables({ detail, openMockup, remote }: { detail: CardDetail; openMockup?: ((m: Mockup, list: readonly Mockup[]) => void) | undefined;
  /** The card's machine, when it is not this one: its mockups have no URL here, and the row says « · sur {machine} » (design-ux, 20:02Z). */ remote?: string | undefined }): JSX.Element {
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
  // Ouvrir les maquettes, card 3 · A: the cited mockups come first, and their proofs leave « Preuves » so as not to show twice.
  const mockups = openMockup ? detail.mockups ?? [] : [];
  const cited = new Set(mockups.map(x => x.ref).filter((r): r is string => r !== undefined));
  const [picked, setPicked] = useState<string | null>(null);
  const act = useMockupActions(remote !== undefined);
  return (
    <>
      {mockups.length > 0 && openMockup && (
        <section aria-label={m.mockupsTitle}>
          <h4>{m.mockupsTitle}</h4>
          {mockups.map(x => (
            <MockupRow key={x.ref ?? x.path} mockup={x} machine={remote} selected={picked === x.path} onOpen={() => { setPicked(x.path); openMockup(x, mockups); }}
              openInLedge onCopy={() => { void act.copy(x); }} />
          ))}
        </section>
      )}
      {(Object.keys(groups) as Array<keyof typeof groups>).map(g => {
        const rows = detail.proofs.filter(p => (groups[g] as readonly string[]).includes(p.kind) && !(p.kind === 'evidence' && cited.has(p.ref)));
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
