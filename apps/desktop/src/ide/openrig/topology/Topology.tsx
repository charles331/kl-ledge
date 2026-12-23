import { useEffect, useLayoutEffect, useMemo, useRef, useState, type JSX, type MouseEvent, type ReactNode, type RefObject } from 'react';
import type { DaemonClient, MachineState } from '@ledge/fleet';
import type { OpenRigView } from '@ledge/fleet/openrig';
import type { OpenRigBoardState } from '@ledge/fleet/openrigBoard';
import { useOpenRigMap } from '@ledge/fleet/openrigMap';
import { daemonDown, type HumanAsk, type OpenRigMap, type Session } from '@ledge/protocol';
import { useI18n } from '../../../i18n/lang';
import type { NavAction } from '../../../nav/state';
import { OPENRIG_INSTALL_URL } from '../../../openrig/install';
import { sessionOfSeat } from '../../../openrig/model';
import { Seg } from '../../../openrig/roles/bits';
import { openUrl } from '../../../tauri/bridge';
import { agentTerminalTab, type Tab } from '../../../workspace/model';
import { useRigsMachine } from '../../../workspace/prefs';
import { rigTab } from '../../../workspace/store';
import { useTabPlace } from '../../../workspace/tabPlace';
import { rigErrorText } from '../../rig/errors';
import type { RigConfirmControl } from '../../rigs/RigConfirm';
import { useOnScreen } from '../onScreen';
import { SCREEN_POLL_MS, useReadAgain } from '../infra/input';
import { useWhen } from '../infra/text';
import { NewRequest } from '../missions/NewRequest';
import { runningSeats } from '../missions/model';
import { DAEMON, isAbout, prefAction, type DaemonPrefs } from '../prefs';
import { CaptureDialog } from './Capture';
import { FreshDialog } from './Fresh';
import { layoutMap, type Box } from './layout';
import { Legend } from './Legend';
import { LinkPanel } from './LinkPanel';
import { inFlight, linesOf, mapOfState, sceneOf } from './mapModel';
import { boxOf, same, TeamMap, type Subject } from './Map';
import { ModelDialog } from './Model';
import { RigPanel } from './RigPanel';
import { useRestarts } from './restarts';
import type { SeatProps, TopoSeat } from './seat';
import { SeatPanel, type SeatWindow } from './SeatPanel';
import { StopDialog } from './Stop';
import { useNames, type PanelProps } from './words';
import { YouPanel } from './YouPanel';
import '../../../styles/openrig-board.css';
import '../../../styles/openrig-roles.css';
import '../../../styles/ide-openrig-infra.css';
import '../../../styles/ide-openrig-topology.css';

/** A team of more seats than this starts as one line. */
const FOLD = 8;
/** The map's scale. It opens within the mockup's own; « Ajuster » shows it whole, down to the smallest one by hand. */
const FIT_MIN = 0.62, FIT_MAX = 1.15, ZOOM_MIN = 0.4, ZOOM_MAX = 2, ZOOM_STEP = 1.2;
/** The room under the map that the legend and the zoom take (`.topo-canvas`), and what is left around what is brought into view. */
const LEGEND_H = 48, AROUND = 12;
/** A map older than this was left by an earlier visit. */
const OLD_MS = 2 * SCREEN_POLL_MS;
/** When each map came, by this computer's clock: its own `at` is its machine's. */
const cameAt = new WeakMap<OpenRigMap, number>();
const cameOf = (map: OpenRigMap): number => { const at = cameAt.get(map) ?? Date.now(); cameAt.set(map, at); return at; };

/** An element's size, followed; 0 until it is laid out. */
function useSize(ref: RefObject<HTMLElement | null>, on: boolean): { width: number; height: number } {
  const [width, setWidth] = useState(0), [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!on || !el) return;
    const read = () => { setWidth(el.clientWidth); setHeight(el.clientHeight); };
    read();
    const seen = new ResizeObserver(read);
    seen.observe(el);
    return () => seen.disconnect();
  }, [ref, on]);
  return { width, height };
}

/** The side panel: it closes on Escape and by its button, and gives the focus back to what opened it when it had it. */
function Side({ label, onClose, back, focus, children }: { label: string; onClose(): void; back(): HTMLElement | null; /** Changes when it was opened by the keyboard. */ focus: number; children: ReactNode }): JSX.Element {
  const c = useI18n().t.ide.openrigPage.topology;
  const root = useRef<HTMLElement>(null), latest = useRef(back);
  latest.current = back;
  useEffect(() => { if (focus) root.current?.focus(); }, [focus]);
  useLayoutEffect(() => { const el = root.current!; return () => { if (el.contains(el.ownerDocument.activeElement)) latest.current()?.focus(); }; }, []);
  return <aside ref={root} className="topo-side" aria-label={label} tabIndex={-1}><button type="button" className="ide-orp-btn topo-close" aria-label={c.close} title={c.close} onClick={onClose}>✕</button>{children}</aside>;
}

export interface TopologyProps {
  client: DaemonClient; machines: readonly MachineState[]; machine: string;
  view: OpenRigView; conf: RigConfirmControl; board: OpenRigBoardState | null; prefs: DaemonPrefs;
  sessions: readonly Session[]; asks: readonly HumanAsk[];
  dispatch(a: NavAction): void; onTab(tab: Tab): void; onLaunch(machine: string): void;
}

/** « Topologie » (#164; docs/mockups/ledge-openrig-screens-complete.html `topo`): a machine's teams, who leads whom, the tasks in flight, and
 *  what one can do to an agent. The last map read stays, dated, when OpenRig is stopped or the machine does not answer. */
export function Topology({ client, machines, machine, view, conf, board, prefs, sessions, asks, dispatch, onTab, onLaunch }: TopologyProps): JSX.Element {
  const { t } = useI18n();
  const page = t.ide.openrigPage, c = page.topology, i = page.infra;
  const when = useWhen();
  const [, choose] = useRigsMachine(machines);
  const shown = machines.find(m => m.id === machine), label = shown?.label ?? machine;
  const root = useRef<HTMLDivElement>(null), canvas = useRef<HTMLDivElement>(null), body = useRef<HTMLDivElement>(null), around = useRef<HTMLDivElement>(null);
  const onScreen = useOnScreen(root), inFront = useTabPlace()?.visible !== false;
  const absent = view.state?.installed === false && shown?.ready === true;
  const asking = shown && onScreen && !absent ? machine : null;
  const read = useOpenRigMap(client, asking, SCREEN_POLL_MS);
  useReadAgain({ client, machine, state: view.state, asks: asking !== null, reload: read.reload });

  // While the tab is hidden nothing is asked, nor given: what was shown waits for its return.
  const [kept, setKept] = useState<{ machine: string; map: OpenRigMap | null; error: typeof read.error } | null>(null);
  useEffect(() => { if (asking !== null) setKept({ machine: asking, map: read.map, error: read.error }); }, [asking, read.map, read.error]);
  const mine = asking === null && kept?.machine === machine ? kept : null;
  const said = shown && !shown.ready ? 'offline' : mine ? mine.error : read.error, last = mine ? mine.map : read.map;
  const { state } = view;
  // A Ledge too old for the map still says whether its OpenRig runs: its team list is of now only then. Running without a
  // port, it does not answer.
  const down = said === 'outdated' && state?.installed === true && (state.daemon.state !== 'running' || !state.daemon.port);
  const error = !down ? said : daemonDown(state.daemon.state) ? 'stopped' : 'unreachable';
  const map = useMemo(() => (down ? null : error === 'outdated' ? state && mapOfState(state) : last && error === 'stopped' ? { ...last, stale: true as const } : last), [down, error, state, last]);
  const away = error === 'offline' || error === 'unreachable', known = said !== 'outdated';
  const live = !away && map?.stale !== true && error !== 'stopped' && error !== 'absent';
  const scene = useMemo(() => map && sceneOf({ map, state, sessions, asks, machine, away }), [map, state, sessions, asks, machine, away]);

  const [flows, setFlows] = useState(false);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [picked, setPicked] = useState<Subject | null>(null);
  const [byKey, setByKey] = useState(0);
  const [zoom, setZoom] = useState<number | null>(null);
  /** Shown whole on request, however small. */
  const [whole, setWhole] = useState(false);
  const [win, setWin] = useState<{ kind: SeatWindow; machine: string; seat: TopoSeat; doc: Document } | null>(null);
  const [requesting, setRequesting] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  useEffect(() => { setPicked(null); setOpen(new Set()); refit(false); setWin(null); setRequesting(false); }, [machine]);
  useEffect(() => { if (!inFront) { setWin(null); setRequesting(false); } }, [inFront]);

  const there = (s: Subject | null): Subject | null => {
    if (!s || !scene) return null;
    if (s.kind === 'you') return s;
    return (s.kind === 'seat' ? scene.seats.has(s.id) : s.kind === 'rig' ? scene.teams.some(x => x.id === s.id) : flows && scene.links.some(l => l.key === s.id)) ? s : null;
  };
  const subject = there(picked);
  // Gone for good: a team that comes back does not open its panel by itself.
  useEffect(() => { if (picked && scene && !subject) setPicked(null); }, [picked, scene, subject]);

  const drawn = scene !== null && scene.teams.length > 0;
  // Not the canvas: a narrow page's panel covers a part of it, and the map keeps its scale there.
  const wide = useSize(body, drawn).width || 1000, room = useSize(around, drawn);
  const layout = useMemo(() => (scene && drawn ? layoutMap(scene.layout, { width: wide, fold: FOLD, open }) : null), [scene, drawn, wide, open]);
  const lines = useMemo(() => (scene && layout ? linesOf(scene, layout, flows) : []), [scene, layout, flows]);
  const fit = layout ? Math.min(FIT_MAX, Math.max(whole ? ZOOM_MIN : FIT_MIN, Math.min(((room.width || 1000) - 12) / layout.width, room.height ? (room.height - LEGEND_H) / layout.height : FIT_MAX))) : 1, scale = zoom ?? fit;
  /** The point of the map in the middle of the view, to be put back there once the map is drawn at its new scale. */
  const middle = useRef<{ x: number; y: number } | null>(null);
  const by = (factor: number) => {
    const el = canvas.current, size = el?.firstElementChild as HTMLElement | null | undefined;
    if (el && size) middle.current = { x: (el.scrollLeft + el.clientWidth / 2 - size.offsetLeft) / scale, y: (el.scrollTop + el.clientHeight / 2 - size.offsetTop) / scale };
    setZoom(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, scale * factor)));
  };
  useLayoutEffect(() => {
    const el = canvas.current, size = el?.firstElementChild as HTMLElement | null | undefined, at = middle.current;
    middle.current = null;
    if (!el || !size || !at) return;
    el.scrollLeft = at.x * scale + size.offsetLeft - el.clientWidth / 2;
    el.scrollTop = at.y * scale + size.offsetTop - el.clientHeight / 2;
  }, [scale]);

  const bring = (b: Box) => {
    const el = canvas.current, size = el?.firstElementChild as HTMLElement | null | undefined;
    if (!el || !size) return;
    // The start wins over the end, for a frame larger than the view.
    const along = (from: number, length: number, at: number, view: number) => Math.min(from - AROUND, Math.max(at, from + length + AROUND - view));
    el.scrollLeft = along(b.x * scale + size.offsetLeft, b.w * scale, el.scrollLeft, el.clientWidth);
    el.scrollTop = along(b.y * scale + size.offsetTop, b.h * scale, el.scrollTop, el.clientHeight - LEGEND_H);
  };
  /** Counts what puts the whole map back in the view; `toYou` until it is done, for a map that does not fit whole. */
  const [fits, setFits] = useState(0);
  const toYou = useRef(true);
  const refit = (all: boolean) => { toYou.current = true; setWhole(all); setZoom(null); setFits(n => n + 1); };
  const shownKey = subject ? `${subject.kind} ${subject.kind === 'you' ? '' : subject.id}` : '';
  // Not at each reading of the map: the person may have scrolled since. What is selected wins, a panel being about it.
  useLayoutEffect(() => {
    if (!layout || !room.height) return;
    if (toYou.current) { toYou.current = false; bring(layout.you); }
    const box = subject && boxOf(layout, subject, scene?.coordinator?.seat.id);
    if (box) bring(box);
  }, [fits, fit, shownKey, room.height > 0, drawn]);

  const pick = (s: Subject, e: MouseEvent<HTMLElement>) => {
    opener.current = e.currentTarget;
    const again = same(subject, s);
    if (s.kind === 'rig') setOpen(o => { const next = new Set(o); if (again) next.delete(s.id); else next.add(s.id); return next; });
    setPicked(again ? null : s);
    // Pressed from the keyboard: what was asked for is after the map, or over it.
    setByKey(n => (e.detail === 0 && !again ? n + 1 : 0));
  };

  const restarts = useRestarts(client, machine, label, scene, read.reload);
  const onTerminal = (seat: string) => {
    setWin(null);
    const session = sessionOfSeat(sessions, seat, machine);
    onTab(session ? agentTerminalTab(session.id) : rigTab(machine, seat.slice(seat.lastIndexOf('@') + 1)));
  };
  const show = (id: string) => { choose(id); dispatch({ type: 'openrig', machine: id, section: 'topology' }); };
  // Reconnecting closes the connection first: only for a machine that has none.
  const retry = () => { if (shown?.ready !== true) client.fleet?.retry(machine); view.refresh(); read.reload(); };

  const date = map ? when(new Date(map.at).toISOString()) : '';
  const stopped = map?.stale === true || error === 'stopped';
  const old = !stopped && !error && map !== null && onScreen && Date.now() - cameOf(map) > OLD_MS;
  const start = <button type="button" className="ide-orp-btn pri" disabled={view.pending !== null} onClick={e => conf.ask(prefAction(DAEMON, 'start', prefs), e.currentTarget)}>{i.daemon.start}</button>;
  const again = <button type="button" className="ide-orp-btn" onClick={retry}>{i.retry}</button>;
  const bar: { title: string; text: string; action?: JSX.Element } | null =
    error === 'offline' ? { title: i.offlineTitle(label), text: map ? i.offlineRead(date) : i.offlineUnread, action: again }
      : stopped ? { title: c.stopped(label), text: map ? c.lastMap : '', action: start }
      : error === 'unreachable' ? { title: c.silent(label), text: map ? i.failedRead(date) : i.failedUnread, action: again }
      : error === 'failed' ? { title: i.failedTitle(label), text: map ? i.failedRead(date) : i.failedUnread, action: again }
      : error === 'outdated' ? { title: i.outdatedTitle(label), text: c.outdated }
      : old ? { title: '', text: i.oldRead(date) } : null;
  const startFailed = stopped && view.last && !view.last.ok && conf.lastAction && isAbout(conf.lastAction, DAEMON) ? rigErrorText(t, view.last.error ?? '') : null;
  const summary = !scene ? '' : stopped ? c.readAt(date)
    : drawn ? [c.count(scene.teams.length, scene.teams.reduce((n, x) => n + x.seats.length, 0), inFlight(scene)), ...(map?.partial ? [page.missions.partial] : [])].join(' · ') : '';

  const p: PanelProps | null = scene && { client, machine, label, shown, scene, view, conf, prefs, board, sessions, live, known, dispatch, onTab, reload: read.reload };
  const panel = (): ReactNode => {
    if (!p || !subject) return null;
    if (subject.kind === 'you') return <YouPanel p={p} />;
    if (subject.kind === 'rig') return <RigPanel key={subject.id} p={p} team={p.scene.teams.find(x => x.id === subject.id)!} />;
    if (subject.kind === 'link') return <LinkPanel p={p} link={p.scene.links.find(l => l.key === subject.id)!} />;
    return <SeatPanel key={subject.id} p={p} seat={p.scene.seats.get(subject.id)!} restarts={restarts} onWindow={(kind, seat, doc) => setWin({ kind, machine, seat, doc })} onTerminal={onTerminal} onRequest={() => setRequesting(true)} />;
  };
  const names = useNames(scene);
  const sideLabel = (): string => (subject?.kind === 'you' ? c.you : subject?.kind === 'rig' ? names.end(subject.id) : subject?.kind === 'seat' ? names.seat(subject.id) : names.link(scene!.links.find(l => l.key === subject?.id)!));
  const dialog = (): ReactNode => {
    if (!win || !scene || win.machine !== machine || !inFront) return null;
    // Closed during a gesture, its answer is lost: the map says what came of it.
    const props: SeatProps = { client, machine, label, seat: win.seat, doc: win.doc, onClose: () => { setWin(null); read.reload(); }, onDone: () => { restarts.forget(win.seat.id ?? win.seat.seat); read.reload(); }, onTerminal: () => onTerminal(win.seat.seat), onFresh: () => setWin({ ...win, kind: 'fresh' }) };
    const co = scene.coordinator;
    switch (win.kind) {
      case 'capture': return <CaptureDialog {...props} />;
      case 'model': return <ModelDialog {...props} />;
      case 'fresh': return <FreshDialog {...props} />;
      case 'stop': return <StopDialog {...props} coordinator={co && co.seat.act !== 'off' ? co.seat.seat : null}
        others={scene.teams.flatMap(x => x.seats).filter(s => s.act !== 'off' && s.id === s.seat && s.runtime !== 'terminal').map(s => ({ seat: s.seat, name: s.name }))} />;
    }
  };

  const content = (): ReactNode => {
    if (!shown) return <p className="ide-orp-note" role="status">{page.unknownMachine}</p>;
    if (absent || error === 'absent') return <div className="inf-empty"><b>{i.absentTitle(label)}</b><p>{i.absentText}</p><button type="button" className="ide-orp-btn" onClick={() => openUrl(OPENRIG_INSTALL_URL)}>{t.openrig.howToInstall}</button></div>;
    return (
      <>
        {bar && <div className="inf-bar topo-bar" role="status">{(error === 'offline' || stopped) && <i className="topo-dot off" aria-hidden="true" />}<span>{bar.title && <><b>{bar.title}</b> </>}{bar.text}{startFailed && <em role="alert"> {startFailed}</em>}</span>{bar.action}</div>}
        {!scene ? !error && <p className="ide-orp-note" role="status">{t.openrig.loading}</p>
          : !drawn ? <div className="inf-empty"><b>{c.empty}</b><p>{c.emptyText}</p><div className="topo-row">
            <button type="button" className="ide-orp-btn" onClick={() => dispatch({ type: 'openrig', machine, section: 'specs' })}>{c.viewSpecs}</button>
            <button type="button" className="ide-orp-btn pri" disabled={!live} onClick={() => onLaunch(machine)}>{c.launch}</button>
          </div></div>
          : (
            <div ref={body} className={subject ? 'topo open' : 'topo'} onKeyDown={e => { if (e.key === 'Escape' && subject && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); setPicked(null); } }}>
              <div ref={around} className="topo-room">
                <div ref={canvas} className={live ? 'topo-canvas' : 'topo-canvas last'} tabIndex={-1}>
                  {layout && <TeamMap scene={scene} layout={layout} lines={lines} label={label} scale={scale} selected={subject} up={live} you={scene.asks.length ? 'ask' : stopped ? 'off' : away || !known ? 'unknown' : 'idle'} onPick={pick} />}
                </div>
                <Legend flows={flows} />
                <div className="topo-zoom">
                  <button type="button" className="ide-orp-btn" aria-label={c.zoomOut} title={c.zoomOut} disabled={scale <= ZOOM_MIN} onClick={() => by(1 / ZOOM_STEP)}>−</button>
                  <button type="button" className="ide-orp-btn" aria-label={c.zoomIn} title={c.zoomIn} disabled={scale >= ZOOM_MAX} onClick={() => by(ZOOM_STEP)}>+</button>
                  <button type="button" className="ide-orp-btn" onClick={() => refit(true)}>{c.fit}</button>
                </div>
              </div>
              {subject && <Side label={sideLabel()} focus={byKey} onClose={() => setPicked(null)} back={() => (opener.current?.isConnected ? opener.current : canvas.current)}>{panel()}</Side>}
            </div>
          )}
      </>
    );
  };

  return (
    <>
      <div ref={root} className="ide-orp-top inf-top">
        <h3>{c.title}</h3>
        {summary && <span className="ide-orp-mut">{summary}</span>}
        <span className="ide-orp-sp" />
        {drawn && <Seg<'teams' | 'flows'> label={c.show} value={flows ? 'flows' : 'teams'} onChange={v => setFlows(v === 'flows')} options={[{ value: 'teams', label: c.teams }, { value: 'flows', label: c.flows }]} />}
        {shown && <select className="inf-machine" aria-label={t.ide.launchRig.machine} value={machine} onChange={e => show(e.target.value)}>{machines.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}</select>}
      </div>
      <section className="ide-orp-body s-topology" role="region" aria-label={c.title}>{content()}</section>
      {dialog()}
      {requesting && inFront && <NewRequest client={client} machine={machine} machineLabel={label} coordinator={board?.read?.coordinator?.seat ?? null} missions={board?.read?.missions ?? []} seats={runningSeats(state)} onClose={() => setRequesting(false)} />}
    </>
  );
}
