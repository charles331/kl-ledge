import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type JSX, type RefObject } from 'react';
import type { DaemonClient, MachineState } from '@ledge/fleet';
import type { OpenRigView } from '@ledge/fleet/openrig';
import type { OpenRigBoardState } from '@ledge/fleet/openrigBoard';
import { useOpenRigInfra } from '@ledge/fleet/openrigInfra';
import type { GateStatus, HumanAsk, OpenRigInfra, OpenRigState, Session } from '@ledge/protocol';
import { useI18n } from '../../../i18n/lang';
import type { NavAction } from '../../../nav/state';
import { OPENRIG_INSTALL_URL } from '../../../openrig/OpenRigPage';
import { sessionOfSeat } from '../../../openrig/model';
import type { RigOutputEntry } from '../../../openrig/rigOutput';
import { openUrl } from '../../../tauri/bridge';
import type { Tab } from '../../../workspace/model';
import { useRigsMachine } from '../../../workspace/prefs';
import { rigTab } from '../../../workspace/store';
import { useTabPlace } from '../../../workspace/tabPlace';
import type { RigConfirmControl } from '../../rigs/RigConfirm';
import type { DaemonPrefs } from '../prefs';
import { Machines } from '../sections/Machines';
import { CoordinatorCard, Findings, GatewayCard, HealthCard, PowerCard, TmuxCard, UsageCard, type CardsProps } from './cards';
import { LogDialog, ReportDialog } from './dialogs';
import { cardsOf, pointsOf, readingOf, reportText, tonesOf, type CardId, type InfraInput } from './model';
import { useWhen } from './text';
import '../../../styles/openrig-board.css';
import '../../../styles/ide-openrig-infra.css';

/** The screen's pace while it is in front (the daemon keeps its answer 10 s). */
const POLL_MS = 15_000;

/** The tab is the one on show in its group, in a window that is not hidden: a hidden panel stays mounted. `ref`'s own window counts, since
 *  a tab can sit in a detached one while the main window is hidden; it is looked at again on each render. */
function useOnScreen(ref: RefObject<HTMLElement | null>): boolean {
  const shown = useTabPlace()?.visible !== false;
  const [doc, setDoc] = useState(document);
  useLayoutEffect(() => { if (ref.current) setDoc(ref.current.ownerDocument); });
  const subscribe = useCallback((l: () => void) => { doc.addEventListener('visibilitychange', l); return () => doc.removeEventListener('visibilitychange', l); }, [doc]);
  return useSyncExternalStore(subscribe, () => doc.visibilityState !== 'hidden') && shown;
}

/** The last OpenRig state seen of each machine, kept while Desktop runs as the infrastructure reading is: what an offline machine shows. */
const lastStates = new WeakMap<DaemonClient, Map<string, OpenRigState>>();
function useLastState(client: DaemonClient, machine: string, state: OpenRigState | null): OpenRigState | null {
  useEffect(() => {
    if (!state) return;
    const mine = lastStates.get(client) ?? new Map<string, OpenRigState>();
    lastStates.set(client, mine.set(machine, state));
  }, [client, machine, state]);
  return state ?? lastStates.get(client)?.get(machine) ?? null;
}

/** When each reading came, by this computer's clock: its own `at` is the machine's. */
const cameAt = new WeakMap<OpenRigInfra, number>();
/** Whether the reading was left by an earlier visit: older than two rounds, and nothing has come since. */
function isOld(infra: OpenRigInfra | null): boolean {
  if (!infra) return false;
  const came = cameAt.get(infra);
  if (came === undefined) { cameAt.set(infra, Date.now()); return false; }
  return Date.now() - came > 2 * POLL_MS;
}

/** The gateway card's step (« Connecter », « Redémarrer OpenRig ») keeps its progress and its failure in the card itself, while its
 *  restart takes down the OpenRig the card is drawn from. `held` is the gate as it was when the step started, until the step succeeds or
 *  the gate is ready; `client` is the one to give to the card, so that its step is seen starting. */
function useGateStep(client: DaemonClient, machine: string, gate: GateStatus | null): { held: GateStatus | null; client: DaemonClient } {
  const [step, setStep] = useState<{ machine: string; requestId: string; gate: GateStatus } | null>(null);
  const latest = useRef(gate);
  useEffect(() => { if (gate?.state === 'not_set_up' || gate?.state === 'needs_restart') latest.current = gate; });
  const watched = useMemo<DaemonClient>(() => ({
    ...client,
    send: m => { if (m.type === 'openrig.gate.setup' && latest.current) setStep({ machine, requestId: m.requestId, gate: latest.current }); client.send(m); }
  }), [client, machine]);
  useEffect(() => client.onMessage(m => {
    if (m.type === 'openrig.gate.setupDone' && m.ok) setStep(s => (s?.requestId === m.requestId ? null : s));
  }), [client]);
  const ready = gate?.state === 'ready';
  useEffect(() => { if (ready) setStep(null); }, [ready, machine]);
  return { held: step?.machine === machine && !ready ? step.gate : null, client: watched };
}

export interface InfrastructureProps {
  client: DaemonClient; machines: readonly MachineState[]; machine: string;
  view: OpenRigView; conf: RigConfirmControl; board: OpenRigBoardState | null; prefs: DaemonPrefs;
  sessions: readonly Session[]; asks: readonly HumanAsk[]; output: readonly RigOutputEntry[];
  dispatch(a: NavAction): void; onTab(tab: Tab): void;
}

/** « Infrastructure » (#164; docs/mockups/ledge-openrig-screens-complete.html `infra`): whether OpenRig is well on a machine, what is
 *  wrong and what to press, also when it is stopped, offline or not installed. */
export function Infrastructure({ client, machines, machine, view, conf, board, prefs, sessions, asks, output, dispatch, onTab }: InfrastructureProps): JSX.Element {
  const { t } = useI18n();
  const page = t.ide.openrigPage, c = page.infra;
  const when = useWhen();
  const [, choose] = useRigsMachine(machines);
  const [asked, setAsked] = useState<'supervision' | 'daemon'>('daemon');
  const [detail, setDetail] = useState(false);
  const shown = machines.find(m => m.id === machine);
  const label = shown?.label ?? machine;
  const top = useRef<HTMLDivElement>(null);
  const onScreen = useOnScreen(top);
  const read = useOpenRigInfra(client, shown && onScreen && view.state?.installed !== false ? machine : null, POLL_MS);
  const kept = useLastState(client, machine, view.state);
  // A dialog is about the machine it was opened on: a change of machine closes it.
  const [opened, setDialog] = useState<{ kind: 'log' | 'report'; machine: string; doc: Document } | null>(null);
  // Nor does one outlive its tab leaving the front: unseen, it would keep the window's keys. A window hidden or minimised is not that.
  const inFront = useTabPlace()?.visible !== false;
  const front = useRef(inFront);
  front.current = inFront;
  const keepFocus = useCallback(() => !front.current, []);
  const dialog = inFront && opened?.machine === machine ? opened : null;
  useEffect(() => { if (!inFront) setDialog(null); }, [inFront]);
  useEffect(() => { setDetail(false); setDialog(null); }, [machine]);

  // OpenRig started or stopped: read again now rather than at the next tick.
  const power = view.state?.daemon.state;
  const [seen, setSeen] = useState({ machine, power });
  useEffect(() => {
    if (seen.machine === machine && seen.power === power) return;
    setSeen({ machine, power });
    if (seen.machine === machine && seen.power !== undefined && power !== undefined) read.reload();
  }, [machine, power]); // eslint-disable-line react-hooks/exhaustive-deps
  // A restart ends in the state it started from: its end is what tells.
  useEffect(() => { if (view.last) read.reload(); }, [view.last]); // eslint-disable-line react-hooks/exhaustive-deps

  const offline = shown?.ready !== true || view.error === 'offline' || read.error === 'offline';
  const error: InfraInput['error'] = offline ? 'offline' : view.error === 'outdated' ? 'outdated' : read.error;
  const state = offline ? (kept?.installed ? kept : null) : view.state;
  const old = isOld(read.infra);
  const fresh = !offline && board?.read && !board.stale ? board.read : null;
  const input: InfraInput = { state, infra: read.infra, board: fresh, ...(error ? { error } : {}), old };
  const step = useGateStep(client, machine, fresh?.openrig === 'ok' ? fresh.gate : null);
  const show = (id: string) => { choose(id); dispatch({ type: 'openrig', machine: id, section: 'infrastructure' }); };
  const onSeat = (seat: string) => {
    const session = sessionOfSeat(sessions, seat, machine);
    if (session) dispatch({ type: 'open', id: session.id }); else onTab(rigTab(machine, seat.slice(seat.lastIndexOf('@') + 1)));
  };
  // Reconnecting closes the connection first: only for a machine that has none.
  const retry = () => { if (shown?.ready !== true) client.fleet?.retry(machine); view.refresh(); read.reload(); };

  const cards: CardsProps = { client, input, tones: tonesOf(input), boardRead: board, view, conf, prefs, machine, label, sessions, onSeat };
  const theMachines = <Machines key="machines" client={client} machines={machines} machine={machine} asks={asks} onShow={show} onAdd={() => dispatch({ type: 'settings', section: 'machines' })} />;
  const health = readingOf(input)?.health;
  const draw = (id: CardId): JSX.Element | JSX.Element[] => {
    switch (id) {
      case 'supervision': case 'daemon': return <PowerCard key={id} which={id} asked={asked} onAsk={setAsked} {...cards} />;
      case 'coordinator': return <CoordinatorCard key={id} {...cards} />;
      case 'gateway': return <GatewayCard key={`${id} ${machine}`} held={step.held} {...cards} client={step.client} />;
      case 'tmux': return <TmuxCard key={id} {...cards} />;
      case 'machines': return theMachines;
      case 'health': return [<HealthCard key={id} open={detail} onOpen={setDetail} {...cards} />, ...(detail && health ? [<Findings key="findings" findings={health.findings} {...cards} />] : [])];
      case 'usage': return <UsageCard key={id} {...cards} />;
    }
  };

  const at = read.infra?.at ?? state?.at;
  const bar = error === 'offline' ? { title: c.offlineTitle(label), text: at ? c.offlineRead(when(at)) : c.offlineUnread, retry: true }
    : error === 'failed' ? { title: c.failedTitle(label), text: read.infra ? c.failedRead(when(read.infra.at)) : c.failedUnread, retry: true }
    : error === 'outdated' ? { title: c.outdatedTitle(label), text: c.outdatedText, retry: false }
    : old && read.infra ? { title: '', text: c.oldRead(when(read.infra.at)), retry: false } : null;
  const drawn = cardsOf(input);
  const points = shown ? pointsOf(input) : 0;

  const body = (): JSX.Element => {
    if (!shown) return <><p className="ide-orp-note flat" role="status">{page.unknownMachine}</p><div className="inf-cards">{theMachines}</div></>;
    if (!offline && view.state?.installed === false) return (
      <div className="inf-empty"><b>{c.absentTitle(label)}</b><p>{c.absentText}</p><button type="button" className="ide-orp-btn" onClick={() => openUrl(OPENRIG_INSTALL_URL)}>{t.openrig.howToInstall}</button></div>
    );
    if (!state && !error) return <><p className="ide-orp-note flat" role="status">{t.openrig.loading}</p><div className="inf-cards">{theMachines}</div></>;
    return (
      <>
        {bar && <div className="inf-bar" role="status">{offline && <i className="ide-orp-dot off" aria-hidden="true" />}<span>{bar.title && <><b>{bar.title}</b> </>}{bar.text}</span>{bar.retry && <button type="button" className="ide-orp-btn" onClick={retry}>{c.retry}</button>}</div>}
        <div className="inf-cards">{(step.held && !drawn.includes('gateway') ? [...drawn, 'gateway' as const] : drawn).map(draw)}</div>
      </>
    );
  };

  return (
    <>
      <div ref={top} className="ide-orp-top inf-top">
        <h3>{page.sections.infrastructure}</h3>
        {shown && <select className="inf-machine" aria-label={t.ide.launchRig.machine} value={machine} onChange={e => show(e.target.value)}>{machines.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}</select>}
        {points > 0 && <span className="ide-orp-mut">{c.points(points)}</span>}
        {shown && <>
          <span className="ide-orp-sp" />
          <button type="button" className="ide-orp-btn" disabled={error === 'offline' || error === 'outdated'} onClick={e => setDialog({ kind: 'log', machine, doc: e.currentTarget.ownerDocument })}>{c.journal.title}</button>
          <button type="button" className="ide-orp-btn" onClick={e => setDialog({ kind: 'report', machine, doc: e.currentTarget.ownerDocument })}>{c.report.title}</button>
        </>}
      </div>
      <section className="ide-orp-body s-infrastructure" role="region" aria-label={page.sections.infrastructure}>{body()}</section>
      {shown && dialog?.kind === 'log' && <LogDialog doc={dialog.doc} keepFocus={keepFocus} client={client} machine={machine} label={label} output={output} onClose={() => setDialog(null)} />}
      {shown && dialog?.kind === 'report' && <ReportDialog doc={dialog.doc} keepFocus={keepFocus} text={reportText({ ...input, ledge: shown.version ?? '' }, { ...c.report.lines, when })} onClose={() => setDialog(null)} />}
    </>
  );
}
