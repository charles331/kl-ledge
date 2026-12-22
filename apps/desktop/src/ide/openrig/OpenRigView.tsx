import { useEffect, useMemo, useState, type JSX, type ReactNode } from 'react';
import type { DaemonClient, MachineState } from '@ledge/fleet';
import { useOpenRig, useOpenRigRoles } from '@ledge/fleet/openrig';
import { useOpenRigBoard, type OpenRigBoardState } from '@ledge/fleet/openrigBoard';
import type { HumanAnswer, HumanAsk, OpenRigAction, OpenRigAnswered, OpenRigDone, ServerMessage, Session } from '@ledge/protocol';
import { Icon, ICONS } from '@ledge/ui/ui/icons';
import { useI18n } from '../../i18n/lang';
import { OPENRIG_SECTIONS, type NavAction, type OpenRigSection } from '../../nav/state';
import { OPENRIG_INSTALL_URL } from '../../openrig/OpenRigPage';
import { coordinatorOffered, isRunning, kernelRig, listedRigs, targetOf } from '../../openrig/model';
import type { RigOutputEntry } from '../../openrig/rigOutput';
import { RolesView } from '../../openrig/roles/RolesView';
import { SIDEBAR_POLL_MS } from '../../openrig/sidebarState';
import { openUrl } from '../../tauri/bridge';
import type { Tab } from '../../workspace/model';
import { OutputView } from '../OutputView';
import { rigErrorText } from '../rig/errors';
import { RigConfirm, useRigConfirm } from '../rigs/RigConfirm';
import { powerOf } from '../rigs/model';
import { POWER_GLYPH } from './glyphs';
import { DAEMON, isAbout, prefAction, useDaemonPrefs } from './prefs';
import { navCounts } from './model';
import { Board } from './missions/Board';
import { Daemon } from './sections/Daemon';
import { Machines } from './sections/Machines';
import { Overview } from './sections/Overview';
import { Rigs } from './sections/Rigs';
import '../../styles/ide-openrig.css';

/** The OpenRig page of the IDE (docs/mockups/ledge-ide-rigs.html `orPageB`): a rail (daemon, sections, launch) and the section's body. */
export interface OpenRigViewProps {
  client: DaemonClient; machines: readonly MachineState[]; machine: string; section: OpenRigSection; role?: string | undefined; seat?: string | undefined;
  sessions: readonly Session[]; asks: readonly HumanAsk[]; output: readonly RigOutputEntry[];
  dispatch(a: NavAction): void; onTab(tab: Tab): void; onLaunch(machine: string): void;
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

export function OpenRigView({ client, machines, machine, section, role, seat, sessions, asks, output, dispatch, onTab, onLaunch, answer }: OpenRigViewProps): JSX.Element {
  const { t } = useI18n();
  const o = t.openrig, v = t.ide.rigsView, p = t.ide.openrigPage;
  const shown = machines.find(m => m.id === machine);
  const label = shown?.label ?? machine;
  const ready = shown?.ready === true;
  // #162: the Missions board, for a daemon that has it; an older one shows today's Overview in its place.
  const boardable = shown?.daemon?.openrigBoard === true;
  const [board, setBoard] = useState<{ machine: string; b: OpenRigBoardState } | null>(null);
  const boardNow = board?.machine === machine ? board.b : null;
  const view = useOpenRig(client, ready ? machine : null, SIDEBAR_POLL_MS);
  const roles = useOpenRigRoles(client, ready ? machine : null);
  const [prefs] = useDaemonPrefs(machine);
  const state = view.state;
  const error = view.error ?? (shown && !shown.ready ? 'offline' : undefined);
  const installed = state?.installed === true;
  const up = installed && state.daemon.state === 'running';

  // ONE confirmation for the page, shared by the rail (the daemon) and the Rigs section (the kernel, the rigs): one at a time, and the
  // last action's failure (`view.last`, shared) shows under its own target only. It lives while its action is still offered: the
  // daemon, or the rig it is about, still runs.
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
  const pending = view.pending !== null && targetOf(view.pending) === 'daemon';

  const mine = boardable && boardNow?.read ? boardNow.read.cards.filter(c => c.column === 'mine').length : null;
  const counts = useMemo(() => navCounts(state, roles.status === 'ready' && !roles.error ? roles.roles.length : null, machines.length, output.length, mine), [state, roles.status, roles.error, roles.roles, machines.length, output.length, mine]);

  const power = (): ReactNode => !installed ? null : (
    <span className="ide-orp-pw">
      {powerOf(up).map(verb => {
        const name = v[verb](v.whatDaemon);
        // The decision (confirm or send) is made at the click, from the latest state of useOpenRig.
        return <button key={verb} type="button" className={`ide-orp-ib ${verb}`} title={name} aria-label={name} disabled={pending}
          onClick={e => conf.ask(prefAction(DAEMON, verb, prefs), e.currentTarget)}><Icon d={POWER_GLYPH[verb]} size={13} />{t.ide.rigTab[verb]}</button>;
      })}
    </span>
  );
  const failure = (): ReactNode => {
    const d: OpenRigDone | null = view.last;
    return !d || d.ok || !conf.lastAction || !isAbout(conf.lastAction, DAEMON) ? null : <div className="ide-orp-err" role="alert">{rigErrorText(t, d.error ?? '')}</div>;
  };

  const absent = (
    <section className="ide-orp-absent" aria-label={o.notInstalledTitle}>
      <b>{o.notInstalledTitle}</b><p>{o.notInstalled}</p>
      <button type="button" onClick={() => openUrl(OPENRIG_INSTALL_URL)}>{o.howToInstall}</button>
    </section>
  );
  // What does not depend on this machine (the machines, the output) shows whatever its state. The roles have their own read, and say
  // themselves why they cannot show (stopped, not installed…) once the machine answers.
  const note = (text: string): ReactNode => <p className="ide-orp-note" role="status">{text}</p>;
  const ofMachine = section !== 'machines' && section !== 'output';
  const missions = section === 'missions' && boardable;
  const needsState = section === 'overview' || section === 'rigs' || section === 'daemon' || (section === 'missions' && !boardable);
  // The board says itself why it is not fresh (it keeps the last one read, « hors ligne »).
  const unavailable: ReactNode = !ofMachine || missions ? (shown || !ofMachine ? null : note(p.unknownMachine))
    // A machine removed while its tab was open: nothing will ever answer for it.
    : !shown ? note(p.unknownMachine)
    : error ? note(error === 'outdated' ? o.outdated : o.offline)
    : !needsState ? null
    : !state ? note(o.loading)
    : !installed ? absent : null;
  // An older daemon's Missions section is today's Overview, titled so.
  const drawn: OpenRigSection = section === 'missions' && !boardable ? 'overview' : section;
  const title = p.sections[drawn];
  // A role picked in the Roles section stays on this tab's machine: an `openrig` action without one would land on the local machine's tab.
  const onMachine = (a: NavAction) => dispatch(a.type === 'openrig' && a.machine === undefined ? { ...a, machine } : a);

  const content = (): ReactNode => {
    if (section === 'machines') return <Machines client={client} machines={machines} dispatch={dispatch} onTab={onTab} />;
    if (section === 'output') return (
      <section className="ide-orp-blk">
        <div className="ide-orp-blk-h"><b>{p.sections.output}</b><span className="ide-orp-mut">{p.outputSub}</span></div>
        <div className="ide-orp-term"><OutputView entries={output} /></div>
      </section>
    );
    if (missions) {
      const mineAsks = asks.filter(a => ((a as { machineId?: string }).machineId ?? 'local') === machine);
      const send = answer ?? answerVia(client);
      return <Board client={client} machine={machine} label={label} board={boardNow ?? { stale: false }} asks={mineAsks} answer={(q, a) => send(machine, q, a)} sessions={sessions} state={state ?? null} dispatch={dispatch} />;
    }
    if (section === 'roles') return <div className="or-page ide-orp-roles"><RolesView client={client} machine={machine} machineLabel={label} roles={roles} {...(role !== undefined ? { roleId: role } : {})} {...(seat !== undefined ? { seat } : {})} dispatch={onMachine} /></div>;
    if (!state) return null;
    if (section === 'rigs') return <Rigs client={client} view={view} conf={conf} state={state} machine={machine} label={label} prefs={prefs} sessions={sessions} asks={asks} onTab={onTab} onLaunch={onLaunch} />;
    if (section === 'daemon') return <Daemon state={state} machine={machine} />;
    return <Overview state={state} machine={machine} label={label} sessions={sessions} asks={asks} output={output} dispatch={dispatch} onTab={onTab} />;
  };

  return (
    <div className="ide-orp" role="region" aria-label={p.rail(label)}>
      {boardable && shown && <BoardFeed key={machine} client={client} machine={machine} onBoard={b => setBoard({ machine, b })} />}
      <aside className="ide-orp-rail">
        <div className="ide-orp-status">
          <i className={`ide-orp-dot ${up ? 'on' : 'off'}`} aria-hidden="true" /><b>OpenRig</b><span className="ide-orp-mach">{label}</span>
          {power()}
        </div>
        {conf.confirm && isAbout(conf.confirm, DAEMON) && state && <RigConfirm action={conf.confirm} state={state} sessions={sessions} machine={machine} label={label} onConfirm={() => conf.run(conf.confirm!)} onCancel={conf.close} />}
        {failure()}
        <nav aria-label={p.nav}>
          {OPENRIG_SECTIONS.map(k => (
            <button key={k} type="button" className={section === k ? 'on' : ''} aria-current={section === k ? 'page' : undefined}
              onClick={() => dispatch({ type: 'openrig', machine, section: k })}>
              {p.sections[k]}{counts[k] !== undefined && <span className="ide-orp-n">{counts[k]}</span>}
            </button>
          ))}
        </nav>
        <button type="button" className="ide-orp-launch" title={v.launchTitle} onClick={() => onLaunch(machine)}><Icon d={ICONS.plus.d} size={13} /><span>{v.launchTitle}</span></button>
      </aside>
      <div className="ide-orp-main">
        <div className="ide-orp-top"><h3>{title}</h3></div>
        {unavailable ?? <section className={`ide-orp-body s-${drawn}`} role="region" aria-label={title}>{content()}</section>}
      </div>
    </div>
  );
}
