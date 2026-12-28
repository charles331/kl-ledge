import { useEffect, useMemo, useRef, useState, type JSX } from 'react';
import type { DaemonClient } from '@ledge/fleet';
import { sendAttach, setArchiveAfter, useOpenRigArchive, type OpenRigBoardState } from '@ledge/fleet/openrigBoard';
import { COORDINATOR_SEAT, type BoardCard, type HumanAnswer, type HumanAsk, type OpenRigAnswered, type OpenRigState, type Session } from '@ledge/protocol';
import type { Mockup } from '@ledge/protocol';
import { useI18n } from '../../../i18n/lang';
import type { NavAction } from '../../../nav/state';
import { sessionOfSeat } from '../../../openrig/model';
import { Archive } from './Archive';
import { Card, useAge, useTimeOfDay, type CardAttach } from './Card';
import { Drawer } from './Drawer';
import { useErrorText, useReadError } from './errorText';
import { GateCard } from './GateCard';
import { boardColumns, keepAttaching, NEW_MISSION, runningSeats, seatName, shownColumns, urgencyFrom, type Attaching } from './model';
import { hiddenOn, setHiddenOn } from './prefs';
import { NewRequest } from './NewRequest';
import '../../../styles/openrig-board.css';

/** How long a card named by the navigation, which the machine says it has, is awaited here when no board is pushed at all. */
const NAMED_MS = 30_000;

/**
 * The Missions section (#162, #217; docs/mockups/ledge-missions-answer.html): the gateway's strip, the gate card while it is not ready,
 * the coordinator's bar, then four columns (À toi · En attente · En cours · Livré) with one card per mission. A card opens its drawer;
 * the card of a task without a mission also attaches it, when the machine knows a card's rows (`canAttach`), as the panel's gestures on one
 * task do. An unreachable or offline board keeps the
 * last one read, « hors ligne ».
 */
export function Board({ client, machine, label, board, asks, answer, sessions, state, canAttach, news = false, mockups, card, row, dispatch }: {
  client: DaemonClient; machine: string; label: string; board: OpenRigBoardState; asks: readonly HumanAsk[];
  answer(qitemId: string, a: HumanAnswer): Promise<OpenRigAnswered>;
  sessions: readonly Session[]; state: OpenRigState | null; canAttach: boolean; /** The daemon sees news in OpenRig (`daemon.openrigNews`). */ news?: boolean;
  /** The daemon lists mockups (`daemon.mockups`): Livrables' mockups, opened with this. */ mockups?: ((card: string, m: Mockup, list: readonly Mockup[]) => void) | undefined; /** The card the navigation names, or a row it shows. */ card?: string | undefined; /** The task it was named for: its card may have another id by now. */ row?: string | undefined; dispatch(a: NavAction): void;
}): JSX.Element {
  const { t } = useI18n();
  const m = t.ide.openrigPage.missions;
  const age = useAge(), readError = useReadError(), errorText = useErrorText(), timeOf = useTimeOfDay();
  // « Masquer les livrées », remembered per machine (board-archive sheet §1).
  const [hidden, setHidden] = useState(() => ({ machine, on: hiddenOn(machine) }));
  const hide = hidden.machine === machine ? hidden.on : hiddenOn(machine);
  const setHide = (on: boolean) => { setHidden({ machine, on }); setHiddenOn(machine, on); };
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  // Counts the panels the person opened: each takes the focus, on its cross. One that only follows its card never does.
  const [entered, setEntered] = useState(0);
  // The archive in place of the grid (board-archive sheet §2), read from the machine while it is open.
  const [archiving, setArchiving] = useState(false);
  // The card the navigation names, until it is found: on the board once read, else in the archive (`archive`: it was asked,
  // and which card shows its task). `boards` counts the boards read since the machine said that it has the card, `at` being the last one.
  // `kept`: not a click, but the card of the open panel, which the board shows no more: the panel goes on to the card that shows its task.
  const [named, setNamed] = useState<{ id: string; row?: string; archive?: true; kept?: true; boards?: number; at?: OpenRigBoardState['read'] } | null>(null);
  const archive = useOpenRigArchive(client, machine, archiving || named?.archive === true, named?.archive ? named.row ?? named.id : undefined);
  // The delay just chosen, shown until the daemon answers; its pushed board then carries it.
  const [choosing, setChoosing] = useState<number | null>(null);
  // The daemon refused or could not keep the last delay: « Délai non enregistré. » until the next choice (sheet, 2026-12-22).
  const [notSaved, setNotSaved] = useState(false);
  // The attach form open in a card, and what the strip says: of the last attach (#217), or of a card not found. Each names its machine: another's is not shown.
  const [attachState, setAttaching] = useState<Attaching | null>(null);
  const [said, setSaid] = useState<{ machine: string; text: string; refused?: true } | null>(null);
  // An attach done to the card whose panel was open: the panel goes to the mission's card.
  const [follow, setFollow] = useState<{ machine: string; from: string; mission: string } | null>(null);
  // The « il y a N s » of the last event, kept current.
  const [, tick] = useState(0);
  useEffect(() => { const id = setInterval(() => tick(n => n + 1), 5000); return () => clearInterval(id); }, []);
  useEffect(() => { setOpen(null); setAsking(false); }, [machine]);
  useEffect(() => { setNamed(card === undefined ? null : { id: card, ...(row !== undefined ? { row } : {}) }); if (card !== undefined) { setArchiving(false); setOpen(null); setSaid(null); } }, [machine, card, row]);

  const read = board.read;
  const missions = useMemo(() => read?.missions ?? [], [read]);
  /** The title of a card's mission. One no list names any more (delivered) has its card's title. */
  const missionOf = (c: BoardCard): string => (!c.mission ? (c.loose ? m.attach.badge : m.lane)
    : missions.find(x => x.id === c.mission)?.title ?? archive.missions.find(x => x.id === c.mission)?.title ?? c.title);
  // A new delay moves tasks between « Livré » and the archive: read the archive again.
  const after = read?.archiveAfterMs;
  const { reload } = archive;
  // The card named is opened once. One found nowhere is said in the strip, once the last page of the archive was read: its work may have
  // left the queue since it was named.
  const notFound = () => { if (named?.kept) setOpen(null); else setSaid({ machine, text: errorText('not_found'), refused: true }); setNamed(null); };
  // The card of the open panel as it was last shown, and the panel's own key: it stays the same panel, what the person was writing in it
  // included, while its task goes on under another card.
  const panel = useRef<{ open: string; card: BoardCard; onBoard: boolean; key: string } | null>(null);
  /** Goes on from a card to another in the same panel, when it is still the one open. */
  const goOn = (from: string, to: BoardCard) => {
    if (panel.current?.open === from) panel.current = { ...panel.current, card: to };
    setOpen(id => (id === from ? to.id : id));
  };
  const searched = archive.error !== undefined || archive.total !== undefined;
  useEffect(() => {
    if (!named || !read) return;
    const { shows, error } = archive, ids = [...(named.archive && shows ? [shows] : []), named.id, ...(named.row !== undefined ? [named.row] : [])];
    const on = ids.flatMap(id => read.cards.find(c => c.id === id) ?? [])[0] ?? read.cards.find(c => ids.some(id => c.row === id || c.asks.includes(id)));
    if (on) { if (named.kept) goOn(named.id, on); else setOpen(on.id); }
    else if (!named.archive) { reload(); setNamed({ ...named, archive: true }); return; }
    else if (!searched) return;
    // What the open panel followed ended, or is on no card: the panel closes, as its card did.
    else if (named.kept && (error || !shows)) setOpen(null);
    else {
      const past = archive.cards.find(c => ids.includes(c.id));
      if (past && !named.kept) { setArchiving(true); setOpen(past.id); }
      else if (!named.kept && !error && (archive.loading || archive.hasMore)) { archive.more(); return; }
      // The machine has its card, which the next board pushed here brings, or the one after: later, nobody expects a panel any more.
      else if (!error && shows && (named.at === read || (named.boards ?? 0) < 2)) {
        if (named.at !== read) setNamed({ ...named, boards: (named.boards ?? 0) + 1, at: read });
        return;
      }
      // A daemon with no archive has nowhere else to look.
      else if (named.kept) setOpen(null);
      else setSaid({ machine, text: errorText(error && error !== 'outdated' ? error : 'not_found'), refused: true });
    }
    setNamed(null);
  }, [named, read, searched, archive.cards.length, archive.loading, archive.hasMore, archive.error]); // eslint-disable-line react-hooks/exhaustive-deps
  // The machine pushes a board only when it changed: that wait also ends by itself, and so does an open panel's, answered or not.
  const awaiting = named?.boards !== undefined || named?.kept === true;
  useEffect(() => {
    if (!awaiting) return;
    const id = setTimeout(notFound, NAMED_MS);
    return () => clearTimeout(id);
  }, [awaiting, named?.id, named?.row]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (archiving) reload(); }, [after]); // eslint-disable-line react-hooks/exhaustive-deps
  // A saved delay stays shown until the board the daemon pushes after it carries it.
  useEffect(() => { if (choosing !== null && after === choosing) setChoosing(null); }, [after, choosing]);
  const chooseDelay = (ms: number) => {
    setChoosing(ms);
    setNotSaved(false);
    void setArchiveAfter(client, machine, ms).then(r => {
      if (r.ok) return;
      setChoosing(null);
      if (r.error === 'invalid' || r.error === 'not_saved') setNotSaved(true);
    }, () => setChoosing(null));
  };
  const toggleArchive = (on: boolean) => { setNamed(null); setArchiving(on); setOpen(null); setNotSaved(false); setSaid(null); };
  const openCard = (id: string) => { setNamed(null); setOpen(id); setSaid(null); setEntered(n => n + 1); };
  /** Closes the panel and gives the focus back to its card, when that is still shown. */
  const closeCard = () => {
    const from = [...root.current?.querySelectorAll<HTMLElement>('[data-card]') ?? []].find(e => e.dataset.card === open);
    setOpen(null);
    setNamed(n => (n?.kept ? null : n));
    (from?.querySelector<HTMLElement>('.kc-hit') ?? from)?.focus();
  };
  useEffect(() => { if (entered) root.current?.querySelector<HTMLElement>('.orb-drawer .orb-x')?.focus({ preventScroll: true }); }, [entered]);
  const archived = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return archive.cards;
    return archive.cards.filter(c => [c.title, c.holder?.seat ?? '', c.mission ? missionOf(c) : '', c.waitsOn?.text ?? ''].some(s => s.toLowerCase().includes(q)));
  }, [archive.cards, query]); // eslint-disable-line react-hooks/exhaustive-deps
  const cards = useMemo(() => {
    const all = read?.cards ?? [];
    const q = query.trim().toLowerCase();
    if (!q) return all;
    return all.filter(c => [c.title, c.id, c.holder?.seat ?? '', c.mission ? missionOf(c) : '', c.waitsOn?.text ?? ''].some(s => s.toLowerCase().includes(q)));
  }, [read, query]); // eslint-disable-line react-hooks/exhaustive-deps
  const urgency = useMemo(() => urgencyFrom(asks), [asks]);
  const all = read?.cards ?? [];
  const attaching = keepAttaching(attachState?.machine === machine ? attachState : null, all, missions);
  // What a board read closed or cleared stays so, should its card or its mission come back.
  useEffect(() => { setAttaching(a => keepAttaching(a?.machine === machine ? a : null, read?.cards ?? [], missions)); }, [read, missions, machine]);
  // Once the pushed board has filed the task, its open panel shows the mission instead, unless it was closed or changed meanwhile. The
  // follow ends with that board even when the mission's card is not on it: a later board must not open a panel by itself.
  useEffect(() => {
    if (!follow) return;
    const now = read?.cards ?? [], to = now.find(c => !c.loose && c.mission === follow.mission);
    if (follow.machine === machine && now.some(c => c.id === follow.from && c.loose)) return;
    if (to && follow.machine === machine) goOn(follow.from, to);
    setFollow(null);
  }, [read, follow, machine]);
  // A task filed by an agent goes on under another card: the one decided by the same row, else the one the machine names (`kept`), the
  // panel showing the card it had meanwhile.
  const was = open !== null && (panel.current?.open === open || panel.current?.card.id === open) ? panel.current : null;
  const onBoard = open ? all.find(c => c.id === open) ?? (was?.onBoard && was.card.row !== undefined ? all.find(c => c.row === was.card.row) : undefined) : undefined;
  const known = onBoard ?? (open ? archive.cards.find(c => c.id === open) : undefined);
  const lost = open !== null && !onBoard && was?.onBoard === true && was.card.row !== undefined;
  const shown = lost ? was.card : known;
  panel.current = open && shown ? { open, card: shown, onBoard: lost || onBoard !== undefined, key: was?.key ?? shown.id } : null;
  const shownId = shown?.id;
  useEffect(() => { if (shownId !== undefined && shownId !== open) setOpen(id => (id === open ? shownId : id)); }, [shownId, open]);
  const lostRow = lost ? was.card.row : undefined;
  useEffect(() => {
    if (lostRow !== undefined && open !== null && follow?.from !== open) setNamed({ id: open, row: lostRow, kept: true });
  }, [lostRow, open, follow]);
  const hasPanel = shown !== undefined;
  const close = useRef(closeCard);
  close.current = closeCard;
  // Escape closes the panel from the board or from nowhere, not from another view, nor from a field of the board that has its own use
  // for it. A dialog or a form that takes the key stops it before it gets here.
  useEffect(() => {
    if (!hasPanel || asking) return;
    const onKey = (e: KeyboardEvent) => {
      const at = document.activeElement;
      if (e.key !== 'Escape' || e.isComposing || e.defaultPrevented) return;
      if (at && at !== document.body && (!root.current?.contains(at) || (at.matches('input, textarea, select') && !at.closest('.orb-drawer')))) return;
      e.stopPropagation();
      close.current();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [hasPanel, asking]);
  const coordinator = read?.coordinator;
  const coordSession = coordinator ? sessionOfSeat(sessions, coordinator.seat, machine) : undefined;
  /** Opens the session of a seat of this machine, when Ledge follows it. */
  const openSeat = (seat: string | undefined): (() => void) | undefined => {
    const s = seat === undefined ? undefined : sessionOfSeat(sessions, seat, machine);
    return s && (() => dispatch({ type: 'open', id: s.id }));
  };
  const attach = async (c: BoardCard) => {
    if (!attaching || attaching.busy || !attaching.choice) return;
    const { choice } = attaching, fresh = choice === NEW_MISSION;
    const text = fresh ? m.attach.created(c.title) : m.attach.attached(missions.find(x => x.id === choice)?.title ?? choice);
    const mine = (a: Attaching | null): a is Attaching => a?.machine === machine && a.id === c.id;
    setSaid(null);
    setAttaching({ ...attaching, busy: true, error: null });
    const r = await sendAttach(client, machine, { qitemId: c.id, mission: fresh ? null : choice });
    // Done: the board the machine pushes next moves the card, nothing is guessed here.
    if (r.ok) {
      setAttaching(a => (mine(a) ? null : a));
      setSaid({ machine, text });
      const mission = r.mission ?? (fresh ? null : choice);
      if (mission) setFollow({ machine, from: c.id, mission });
      return;
    }
    setAttaching(a => (mine(a) ? { ...a, busy: false, error: r.error ?? 'refused' } : a));
    // The machine reads its board again at once, and the card with its form goes: the strip keeps the word.
    if (r.error === 'already') setSaid({ machine, text: m.attach.already, refused: true });
  };
  const attachOf = (c: BoardCard): CardAttach | undefined => (!c.loose || !canAttach ? undefined : {
    form: attaching?.id === c.id ? attaching : null, busy: attaching?.busy === true, missions,
    toggle: () => { setSaid(null); setAttaching(attaching?.id === c.id ? null : { machine, id: c.id, choice: '', busy: false, error: null }); },
    choose: choice => setAttaching(a => a && { ...a, choice }), submit: () => void attach(c)
  });
  const byColumn = boardColumns(cards, false, urgency);
  const columns = shownColumns(hide);

  if (!read) return <p className="ide-orp-note flat" role="status">{board.error ? readError(board.error) : m.loading}</p>;

  const gate = read.gate;
  const last = gate.lastEventAt ? Date.parse(gate.lastEventAt) : NaN;
  const secs = Number.isNaN(last) ? null : Math.max(0, Math.round((Date.now() - last) / 1000));
  // When the board was last read (docs/mockups/ledge-openrig-board-asks.md, 5): a daemon that says it (`readAt`, `fullReadAt`); an older one
  // keeps the gateway's last event.
  const readAt = read.readAt ?? read.fullReadAt;
  const partial = read.partial === true;
  const liveText = readAt === undefined
    ? (board.stale ? m.offline : secs === null ? m.liveNow : m.live(secs < 60 ? `${secs} s` : age(gate.lastEventAt)))
    : board.stale ? m.read.offline(timeOf(readAt))
      // Partial reads with no full read yet (a daemon restarted while OpenRig is slow): design-ux, fiche 984f22788.
      : partial ? (read.fullReadAt ? m.read.partial(timeOf(read.fullReadAt)) : m.read.partialNone)
      : m.read.at(timeOf(read.readAt ?? readAt, true));
  const liveTitle = readAt === undefined ? undefined : partial && !board.stale ? m.read.partialTitle : m.read.title;

  return (
    <div ref={root} className={`orb${board.stale ? ' stale' : ''}`}>
      <div className="orb-strip">
        <input className="orb-search" type="search" value={query} placeholder={m.search} aria-label={m.search} onChange={e => setQuery(e.target.value)} />
        <span className="orb-spill"><i className={`orb-dot${board.stale || read.openrig !== 'ok' || gate.state !== 'ready' ? ' off' : ''}`} aria-hidden="true" />{m.gateway(state?.version ?? '—')}</span>
        {readAt === undefined
          ? <span className={`orb-spill${board.stale ? ' off' : ''}`}>{liveText}{read.partial && ` · ${m.partial}`}</span>
          : <span className={`orb-spill${board.stale || partial ? ' off' : ''}`} title={liveTitle}>{liveText}</span>}
        <span className="orb-fill" />
        <span className={`orb-said${said?.refused ? ' orb-err' : ''}`} aria-live="polite">{said?.machine === machine ? said.text : ''}</span>
        {gate.isDefault && <span className="orb-spill">{m.defaultPerson}</span>}
      </div>
      {/* A low window: the gate card and the bar scroll away, the board keeps a minimum height (openrig-board.css). */}
      <div className="orb-main">
      {gate.state !== 'ready' && <GateCard client={client} machine={machine} label={label} gate={gate} state={state} sessions={sessions} />}
      <div className="orb-bar">
        {coordinator && (
          <span className="orb-coord">
            <span className="kc-av" aria-hidden="true">{(coordinator.seat === COORDINATOR_SEAT ? m.coordinatorName : seatName(coordinator.seat)).charAt(0)}</span>
            <span className={`kc-act act-${coordinator.activity === 'running' ? 'w' : 'i'}`} aria-hidden="true" />
            <b>{coordinator.seat === COORDINATOR_SEAT ? m.coordinatorName : seatName(coordinator.seat)}</b>
            <span className="orb-mut">{m.coordinator} · {m.handling(coordinator.handling)}</span>
          </span>
        )}
        <span className="orb-fill" />
        <button type="button" className="orb-chip" disabled={!coordSession} onClick={() => coordSession && dispatch({ type: 'open', id: coordSession.id })}>{m.write}</button>
        <button type="button" className={`orb-chip${hide ? ' on' : ''}`} aria-pressed={hide} onClick={() => setHide(!hide)}>{m.hideDelivered}</button>
        <button type="button" className={`orb-chip${archiving ? ' on' : ''}`} aria-pressed={archiving} onClick={() => toggleArchive(!archiving)}>{m.archive.button}</button>
        <button type="button" className="orb-btn p" onClick={() => setAsking(true)}>{m.newRequest}</button>
      </div>
      <div className={`orb-board${archiving ? '' : ' cols'}`}>
        {archiving && (archive.error
          ? <p className="ide-orp-note flat" role="status">{readError(archive.error)}</p>
          : <Archive cards={archived} total={archive.loading && archive.cards.length === 0 ? null : archive.total ?? archive.cards.length} partial={archive.partial} notSaved={notSaved} query={query} missionOf={missionOf} open={open} onOpen={openCard}
              delay={after === undefined ? null : choosing ?? after} onDelay={chooseDelay} onBack={() => toggleArchive(false)} more={archive.hasMore} onMore={archive.more} />)}
        <div className={`orb-grid${hide ? ' no-delivered' : ''}`} hidden={archiving} role="grid" aria-label={t.ide.openrigPage.sections.missions}>
          <div role="row" className="orb-heads">
            {columns.map(c => (
              <div key={c} role="columnheader" className={`orb-bh c-${c}`}>{m.columns[c]}<span className="orb-n">{byColumn[c].length}</span></div>
            ))}
          </div>
          <div role="row" className="orb-cells">
            {columns.map(c => (
              <div key={c} role="gridcell" className={`orb-cell c-${c}`}>
                {byColumn[c].map(x => <Card key={x.id} card={x} selected={open === x.id} onOpen={() => openCard(x.id)} openSeat={openSeat(x.holder?.seat)} attach={attachOf(x)} machine={machine} asks={asks} />)}
              </div>
            ))}
          </div>
        </div>
      </div>
      </div>
      {shown && <Drawer key={panel.current?.key} client={client} machine={machine} card={shown} asks={asks} answer={answer} perTask={canAttach} news={news}
        sessionOf={seat => sessionOfSeat(sessions, seat, machine)} openSeat={openSeat} seats={runningSeats(state)} machineLabel={label} openMockup={mockups && ((m, list) => mockups(shown.id, m, list))} onClose={closeCard} />}
      {asking && <NewRequest client={client} machine={machine} machineLabel={label} coordinator={coordinator?.seat ?? null} missions={missions} seats={runningSeats(state)} onClose={() => setAsking(false)} />}
    </div>
  );
}
