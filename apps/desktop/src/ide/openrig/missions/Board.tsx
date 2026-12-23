import { useEffect, useMemo, useState, type JSX } from 'react';
import type { DaemonClient } from '@ledge/fleet';
import { setArchiveAfter, useOpenRigArchive, type OpenRigBoardState } from '@ledge/fleet/openrigBoard';
import { COORDINATOR_SEAT, type BoardCard, type BoardColumn, type HumanAnswer, type HumanAsk, type OpenRigAnswered, type OpenRigState, type Session } from '@ledge/protocol';
import { useI18n } from '../../../i18n/lang';
import type { NavAction } from '../../../nav/state';
import { sessionOfSeat } from '../../../openrig/model';
import { Archive } from './Archive';
import { Card, useAge } from './Card';
import { Drawer } from './Drawer';
import { GateCard } from './GateCard';
import { boardColumns, lanesOf, lanesShown, runningSeats, seatName, shownColumns, urgencyFrom } from './model';
import { hiddenOn, setHiddenOn } from './prefs';
import { NewRequest } from './NewRequest';
import '../../../styles/openrig-board.css';

/**
 * The Missions section (#162; docs/mockups/ledge-openrig-gate-board-flow.html §1): the gateway's strip, the gate card while it is not
 * ready, the coordinator's bar, then four columns (À toi · En attente · En cours · Livré) with one row per mission, the
 * « Coordinateur » row first. A card opens its drawer. An unreachable or offline board keeps the last one read, « hors ligne ».
 */
export function Board({ client, machine, label, board, asks, answer, sessions, state, card, dispatch }: {
  client: DaemonClient; machine: string; label: string; board: OpenRigBoardState; asks: readonly HumanAsk[];
  answer(qitemId: string, a: HumanAnswer): Promise<OpenRigAnswered>;
  sessions: readonly Session[]; state: OpenRigState | null; /** The card the navigation names. */ card?: string | undefined; dispatch(a: NavAction): void;
}): JSX.Element {
  const { t } = useI18n();
  const m = t.ide.openrigPage.missions;
  const age = useAge();
  // « Masquer les livrées », remembered per machine (board-archive sheet §1).
  const [hidden, setHidden] = useState(() => ({ machine, on: hiddenOn(machine) }));
  const hide = hidden.machine === machine ? hidden.on : hiddenOn(machine);
  const setHide = (on: boolean) => { setHidden({ machine, on }); setHiddenOn(machine, on); };
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  // The archive in place of the grid (board-archive sheet §2), read from the machine while it is open.
  const [archiving, setArchiving] = useState(false);
  const archive = useOpenRigArchive(client, machine, archiving);
  // The delay just chosen, shown until the daemon answers; its pushed board then carries it.
  const [choosing, setChoosing] = useState<number | null>(null);
  // The daemon refused or could not keep the last delay: « Délai non enregistré. » until the next choice (sheet, 2026-12-22).
  const [notSaved, setNotSaved] = useState(false);
  // The « il y a N s » of the last event, kept current.
  const [, tick] = useState(0);
  useEffect(() => { const id = setInterval(() => tick(n => n + 1), 5000); return () => clearInterval(id); }, []);
  useEffect(() => { setOpen(null); setAsking(false); }, [machine]);
  useEffect(() => { if (card !== undefined) { setArchiving(false); setOpen(card); } }, [machine, card]);

  const read = board.read;
  const missions = useMemo(() => read?.missions ?? [], [read]);
  const titleOf = (id: string | null): string => (id === null ? m.lane : missions.find(x => x.id === id)?.title ?? archive.missions.find(x => x.id === id)?.title ?? id);
  // A new delay moves tasks between « Livré » and the archive: read the archive again.
  const after = read?.archiveAfterMs;
  const { reload } = archive;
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
  const toggleArchive = (on: boolean) => { setArchiving(on); setOpen(null); setNotSaved(false); };
  const archived = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return archive.cards;
    return archive.cards.filter(c => [c.title, c.holder?.seat ?? '', c.mission ? titleOf(c.mission) : '', c.waitsOn?.text ?? ''].some(s => s.toLowerCase().includes(q)));
  }, [archive.cards, query]); // eslint-disable-line react-hooks/exhaustive-deps
  const cards = useMemo(() => {
    const all = read?.cards ?? [];
    const q = query.trim().toLowerCase();
    if (!q) return all;
    return all.filter(c => [c.title, c.id, c.holder?.seat ?? '', c.mission ? titleOf(c.mission) : '', c.waitsOn?.text ?? ''].some(s => s.toLowerCase().includes(q)));
  }, [read, query]); // eslint-disable-line react-hooks/exhaustive-deps
  const urgency = useMemo(() => urgencyFrom(asks), [asks]);
  const lanes = lanesShown(lanesOf(cards, missions), hide);
  const all = read?.cards ?? [];
  const shown = open ? all.find(c => c.id === open) ?? archive.cards.find(c => c.id === open) : undefined;
  const coordinator = read?.coordinator;
  const coordSession = coordinator ? sessionOfSeat(sessions, coordinator.seat, machine) : undefined;
  const counts = boardColumns(cards, false, urgency);
  const columns = shownColumns(hide);

  if (!read) return <p className="ide-orp-note flat" role="status">{board.error ? (board.error === 'offline' ? t.openrig.offline : board.error === 'outdated' ? t.openrig.outdated : m.errors.unreachable) : m.loading}</p>;

  const gate = read.gate;
  const last = gate.lastEventAt ? Date.parse(gate.lastEventAt) : NaN;
  const secs = Number.isNaN(last) ? null : Math.max(0, Math.round((Date.now() - last) / 1000));
  const liveText = board.stale ? m.offline : secs === null ? m.liveNow : m.live(secs < 60 ? `${secs} s` : age(gate.lastEventAt));

  const cell = (laneCards: BoardCard[], col: BoardColumn) => {
    const inCol = boardColumns(laneCards, hide, urgency)[col];
    return (
      <div key={col} role="gridcell" className={`orb-cell c-${col}`}>
        {inCol.map(c => <Card key={c.id} card={c} selected={open === c.id} onOpen={() => setOpen(c.id)} />)}
      </div>
    );
  };

  return (
    <div className={`orb${board.stale ? ' stale' : ''}`}>
      <div className="orb-strip">
        <input className="orb-search" type="search" value={query} placeholder={m.search} aria-label={m.search} onChange={e => setQuery(e.target.value)} />
        <span className="orb-spill"><i className={`orb-dot${board.stale || read.openrig !== 'ok' || gate.state !== 'ready' ? ' off' : ''}`} aria-hidden="true" />{m.gateway(state?.version ?? '—')}</span>
        <span className={`orb-spill${board.stale ? ' off' : ''}`}>{liveText}{read.partial && ` · ${m.partial}`}</span>
        <span className="orb-fill" />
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
      <div className="orb-board">
        {archiving && (archive.error
          ? <p className="ide-orp-note flat" role="status">{archive.error === 'offline' ? t.openrig.offline : archive.error === 'outdated' ? t.openrig.outdated : m.errors.unreachable}</p>
          : <Archive cards={archived} total={archive.loading && archive.cards.length === 0 ? null : archive.total ?? archive.cards.length} partial={archive.partial} notSaved={notSaved} query={query} titleOf={titleOf} open={open} onOpen={setOpen}
              delay={after === undefined ? null : choosing ?? after} onDelay={chooseDelay} onBack={() => toggleArchive(false)} more={archive.hasMore} onMore={archive.more} />)}
        <div className={`orb-grid${hide ? ' no-delivered' : ''}`} hidden={archiving} role="grid" aria-label={t.ide.openrigPage.sections.missions}>
          <div role="row" className="orb-heads">
            {columns.map(c => (
              <div key={c} role="columnheader" className={`orb-bh c-${c}`}>{m.columns[c]}<span className="orb-n">{counts[c].length}</span><small>{m.columnSub[c]}</small></div>
            ))}
          </div>
          {lanes.map(l => {
            const n = l.cards.filter(c => c.column === 'mine').length;
            return (
              <div key={l.id ?? ''} role="row" className="orb-lanerow">
                <div role="rowheader" className="orb-lane">
                  <b>{titleOf(l.id)}</b>
                  {l.id === null && <span className="orb-mut">{m.laneSub}</span>}
                  <span className="orb-right">{n > 0 && <span className="orb-pill mine">{m.mineCount(n)}</span>}</span>
                </div>
                {columns.map(c => cell(l.cards, c))}
              </div>
            );
          })}
        </div>
      </div>
      </div>
      {shown && <Drawer key={shown.id} client={client} machine={machine} card={shown} cards={all} asks={asks} laneTitle={titleOf(shown.mission ?? null)} answer={answer} onOpen={setOpen} onClose={() => setOpen(null)}
        sessionOf={seat => sessionOfSeat(sessions, seat, machine)?.id} onOpenSession={id => dispatch({ type: 'open', id })} />}
      {asking && <NewRequest client={client} machine={machine} machineLabel={label} coordinator={coordinator?.seat ?? null} missions={missions} seats={runningSeats(state)} onClose={() => setAsking(false)} />}
    </div>
  );
}
