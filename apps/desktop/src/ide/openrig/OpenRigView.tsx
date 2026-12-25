import { useEffect, useState, type JSX, type ReactNode } from 'react';
import type { DaemonClient, MachineState } from '@ledge/fleet';
import { useOpenRig, useOpenRigRoles } from '@ledge/fleet/openrig';
import { useOpenRigBoard, type OpenRigBoardState } from '@ledge/fleet/openrigBoard';
import type { HumanAnswer, HumanAsk, OpenRigAction, OpenRigAnswered, Projects, ServerMessage, Session } from '@ledge/protocol';
import type { Mockup } from '@ledge/protocol';
import { useI18n } from '../../i18n/lang';
import { type NavAction, type OpenRigSection, type TeamRef } from '../../nav/state';
import { OPENRIG_INSTALL_URL } from '../../openrig/install';
import { coordinatorOffered, isRunning, kernelRig, listedRigs, targetOf } from '../../openrig/model';
import type { RigOutputEntry } from '../../openrig/rigOutput';
import { SIDEBAR_POLL_MS } from '../../openrig/sidebarState';
import { openUrl } from '../../tauri/bridge';
import type { Tab } from '../../workspace/model';
import { useRigConfirm } from '../rigs/RigConfirm';
import { useDaemonPrefs } from './prefs';
import { Infrastructure } from './infra/Infrastructure';
import { Board } from './missions/Board';
import { Overview } from './sections/Overview';
import { useSpecActions } from './specs/actions';
import { SpecsView } from './specs/SpecsView';
import { Topology } from './topology/Topology';
import '../../styles/ide-openrig.css';

/** The OpenRig page of the IDE (docs/mockups/ledge-ide-rigs.html `orPageB`): the section's body at full width; its menu is the sidebar's
 *  OpenRig view (#194, OpenRigRail). */
export interface OpenRigViewProps {
  client: DaemonClient; machines: readonly MachineState[]; machine: string; section: OpenRigSection; role?: string | undefined; seat?: string | undefined; /** Missions: the card to open. */ card?: string | undefined; /** The task that card is to show. */ row?: string | undefined; /** Spécifications: the team whose spec to show. */ team?: TeamRef | undefined;
  sessions: readonly Session[]; asks: readonly HumanAsk[]; output: readonly RigOutputEntry[]; projects: Projects | null;
  /** A toast; `settings`: with the button that opens the editor's setting. */ notify(text: string, settings?: boolean): void;
  dispatch(a: NavAction): void; onTab(tab: Tab): void; onLaunch(machine: string): void;
  /** Opens a card's mockup in its preview tab, with the card's list for ‹ › (ouvrir les maquettes, card 3 · A). */ openMockup?: ((card: string, m: Mockup, list: readonly Mockup[]) => void) | undefined;
  /** Sends an answer to the machine that holds the ask (the app's « À toi » answers, with their wait); a direct send when absent. */
  answer?(machineId: string, qitemId: string, answer: HumanAnswer): Promise<OpenRigAnswered>;
}

/** Reads one machine's Missions board for the page (#162): mounted only for a daemon that has it, so an older one is never asked. */
function BoardFeed({ client, machine, onBoard }: { client: DaemonClient; machine: string; onBoard(b: OpenRigBoardState): void }): null {
  const b = useOpenRigBoard(client, machine);
  useEffect(() => { onBoard(b); }, [b.read, b.error, b.stale]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

let answers = 0;
/** An answer sent straight to the machine, resolved by its own end (the fleet answers `offline` or `outdated` itself). */
const answerVia = (client: DaemonClient) => (machineId: string, qitemId: string, a: HumanAnswer): Promise<OpenRigAnswered> => new Promise(resolve => {
  const requestId = `openrig-board-answer-${++answers}`;
  const off = client.onMessage((msg: ServerMessage) => { if (msg.type === 'openrig.answered' && msg.requestId === requestId) { off(); resolve(msg); } });
  client.send({ type: 'openrig.answer', requestId, machineId, qitemId, answer: a });
});

export function OpenRigView({ client, machines, machine, section, role, seat, card, row, team, sessions, asks, output, projects, notify, dispatch, onTab, onLaunch, answer, openMockup }: OpenRigViewProps): JSX.Element {
  const { t } = useI18n();
  const o = t.openrig, v = t.ide.rigsView, p = t.ide.openrigPage;
  const shown = machines.find(m => m.id === machine);
  const label = shown?.label ?? machine;
  const ready = shown?.ready === true;
  // #162: the Missions board, for a daemon that has it; an older one shows the former Overview's tiles in its place.
  const boardable = shown?.daemon?.openrigBoard === true;
  const [board, setBoard] = useState<{ machine: string; b: OpenRigBoardState } | null>(null);
  const boardNow = board?.machine === machine ? board.b : null;
  const view = useOpenRig(client, ready ? machine : null, SIDEBAR_POLL_MS);
  const roles = useOpenRigRoles(client, ready ? machine : null);
  const [prefs] = useDaemonPrefs(machine);
  // What was changed from Spécifications is read again there (`show`); its windows stay whatever the section becomes.
  const [show, setShow] = useState<{ id?: string; n: number }>({ n: 0 });
  const specs = useSpecActions({ client, machines, machine, view, sessions, projects, notify, onTab, onSession: id => dispatch({ type: 'open', id }),
    onChanged: id => setShow(s => ({ n: s.n + 1, ...(id !== undefined ? { id } : {}) })) });
  const state = view.state;
  const error = view.error ?? (shown && !shown.ready ? 'offline' : undefined);
  const installed = state?.installed === true;
  const up = installed && state.daemon.state === 'running';

  // Topologie's and Infrastructure's confirmation (OpenRig, the rigs, the coordinator): one at a time, and the last action's failure (`view.last`) shows under its
  // own target only. It lives while its action is still offered: the rig it is about still runs. The sidebar's menu has its own (#194).
  const offered = (a: OpenRigAction): boolean => {
    if (!up || !state) return false;
    const co = coordinatorOffered(state, a);
    if (co !== undefined) return co;
    const target = targetOf(a);
    if (target === 'daemon') return true;
    const r = target === 'kernel' ? kernelRig(state) : listedRigs(state).find(x => x.name === target);
    return !!r && isRunning(r);
  };
  const conf = useRigConfirm(view, offered, { prefs, state, sessions, asks, machine });
  useEffect(() => { conf.reset(); }, [machine, section]); // eslint-disable-line react-hooks/exhaustive-deps
  const absent = (
    <section className="ide-orp-absent" aria-label={o.notInstalledTitle}>
      <b>{o.notInstalledTitle}</b><p>{o.notInstalled}</p>
      <button type="button" onClick={() => openUrl(OPENRIG_INSTALL_URL)}>{o.howToInstall}</button>
    </section>
  );
  const note = (text: string): ReactNode => <p className="ide-orp-note" role="status">{text}</p>;
  const missions = section === 'missions' && boardable;
  // An older daemon's Missions section is the former Overview's tiles.
  const tiles = section === 'missions' && !boardable;
  const needsState = tiles;
  // The board says itself why it is not fresh (it keeps the last one read, « hors ligne »).
  const unavailable: ReactNode = missions ? (shown ? null : note(p.unknownMachine))
    // A machine removed while its tab was open: nothing will ever answer for it.
    : !shown ? note(p.unknownMachine)
    : error ? note(error === 'outdated' ? o.outdated : o.offline)
    : !needsState ? null
    : !state ? note(o.loading)
    : !installed ? absent : null;
  const title = p.sections[section];
  // What the roles of an older Ledge send to stays on this tab's machine: an `openrig` action without one would land on the local machine's tab.
  const onMachine = (a: NavAction) => dispatch(a.type === 'openrig' && a.machine === undefined ? { ...a, machine } : a);

  const content = (): ReactNode => {
    if (missions) {
      const mineAsks = asks.filter(a => ((a as { machineId?: string }).machineId ?? 'local') === machine);
      const send = answer ?? answerVia(client);
      return <Board client={client} machine={machine} label={label} board={boardNow ?? { stale: false }} asks={mineAsks} answer={(q, a) => send(machine, q, a)} sessions={sessions} state={state ?? null} canAttach={shown?.daemon?.openrigTasks === true} news={shown?.daemon?.openrigNews === true} mockups={shown?.daemon?.mockups === true ? openMockup ?? (() => undefined) : undefined} card={card} row={row} dispatch={dispatch} />;
    }
    if (!state) return null;
    return <Overview state={state} machine={machine} label={label} sessions={sessions} asks={asks} output={output} dispatch={dispatch} onTab={onTab} />;
  };

  return (
    <div className="ide-orp" role="region" aria-label={p.rail(label)}>
      {boardable && shown && <BoardFeed key={machine} client={client} machine={machine} onBoard={b => setBoard({ machine, b })} />}
      <div className="ide-orp-main">
        {/* Topologie, Spécifications and Infrastructure (#164) have their own header, and draw every state of the machine themselves. */}
        {section === 'infrastructure'
          ? <Infrastructure client={client} machines={machines} machine={machine} view={view} conf={conf} board={boardNow} prefs={prefs} sessions={sessions} asks={asks} output={output} dispatch={dispatch} onTab={onTab} />
          : section === 'specs'
          ? <SpecsView client={client} machines={machines} machine={machine} view={view} prefs={prefs} sessions={sessions} roles={roles} {...(role !== undefined ? { link: { role, ...(seat !== undefined ? { seat } : {}) } } : {})} {...(team !== undefined ? { team } : {})}
              onLinked={() => dispatch({ type: 'openrig', machine, section: 'specs', role: null })} dispatch={onMachine} slots={specs.slots} show={show} />
          : section === 'topology'
          ? <Topology client={client} machines={machines} machine={machine} view={view} conf={conf} board={boardNow} prefs={prefs} sessions={sessions} asks={asks} dispatch={dispatch} onTab={onTab} onLaunch={onLaunch} />
          : <>
            <div className="ide-orp-top"><h3>{title}</h3></div>
            {unavailable ?? <section className={`ide-orp-body s-${tiles ? 'overview' : section}`} role="region" aria-label={title}>{content()}</section>}
          </>}
      </div>
      {specs.dialog}
    </div>
  );
}
