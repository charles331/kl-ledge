import { useCallback, type JSX, type ReactNode } from 'react';
import type { DaemonClient, MachineState } from '@ledge/fleet';
import type { OpenRigView } from '@ledge/fleet/openrig';
import type { OpenRigBoardState } from '@ledge/fleet/openrigBoard';
import type { MapTask, Session } from '@ledge/protocol';
import { useI18n } from '../../../i18n/lang';
import type { NavAction } from '../../../nav/state';
import type { Tab } from '../../../workspace/model';
import type { RigConfirmControl } from '../../rigs/RigConfirm';
import { upFor } from '../infra/text';
import { seatName } from '../missions/model';
import type { DaemonPrefs } from '../prefs';
import type { Scene, SceneLink } from './mapModel';

/** What the panels of the map share: what they are given, and how they name an agent, a duration and a task. */

export interface PanelProps {
  client: DaemonClient; machine: string; label: string; shown: MachineState | undefined; scene: Scene; view: OpenRigView; conf: RigConfirmControl; prefs: DaemonPrefs;
  board: OpenRigBoardState | null; sessions: readonly Session[];
  /** The machine answers and its OpenRig runs: something can be done there. */ live: boolean;
  /** The tasks were read. */ known: boolean;
  dispatch(a: NavAction): void; onTab(tab: Tab): void; /** Reads the map again. */ reload(): void;
}

export function useNames(scene: Scene | null): { seat(seat: string): string; end(team: string): string; link(l: SceneLink): string } {
  const c = useI18n().t.ide.openrigPage.topology;
  const co = scene?.coordinator;
  const holder = co?.kernel ? c.kernel : c.ledge;
  const seat = (id: string): string => (co?.seat.id === id ? holder : scene?.seats.get(id)?.name ?? seatName(id));
  const end = (team: string): string => scene?.teams.find(x => x.id === team)?.rig ?? (team || holder);
  return { seat, end, link: l => { const [a, b] = l.outer ? [end(l.from), end(l.to)] : [seat(l.from), seat(l.to)]; return l.both ? c.both(a, b) : c.arrow(a, b); } };
}

/** « 40 min », « 1 h 10 » since a moment, by this computer's clock. */
export function useSpan(): (since: number) => string {
  const c = useI18n().t.ide.openrigPage.infra;
  return useCallback(since => upFor(new Date(since).toISOString(), new Date().toISOString(), c) ?? c.underMinute, [c]);
}

export const Facts = ({ rows }: { rows: readonly (readonly [string, ReactNode])[] }): JSX.Element => <dl className="topo-dl">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;

export const Pill = ({ tone, children }: { tone?: 'info' | 'warn' | 'bad' | 'ask'; children: ReactNode }): JSX.Element => <span className={`topo-pill ${tone ?? ''}`}>{children}</span>;

const TONES = { stalled: 'bad', held: 'warn', permission: 'ask', question: 'ask' } as const;

/** One task of a panel: a link to its card on Missions when it has one, else only read. */
export function TaskItem({ p, title, kind, sent, state, card, row, note }: { p: PanelProps; title: string; kind?: MapTask['kind']; /** What the person sent its agent, not seen back at work since. */ sent?: MapTask['sent']; state?: string; card?: string | undefined; row?: string | undefined; note: string }): JSX.Element {
  const page = useI18n().t.ide.openrigPage, c = page.topology;
  const body = <>{title} {kind ? <Pill tone={TONES[kind]}>{c.kind[kind]}</Pill> : sent ? <Pill>{page.missions.sentLabels[sent.what]}</Pill> : state && <Pill {...(state === 'in-progress' ? { tone: 'info' as const } : state in c.state ? { tone: 'warn' as const } : {})}>{c.state[state] ?? state}</Pill>}<small>{note}</small></>;
  return card ? <button type="button" className="topo-it" onClick={() => p.dispatch({ type: 'openrig', machine: p.machine, section: 'missions', card, ...(row !== undefined ? { row } : {}) })}>{body}</button> : <div className="topo-it">{body}</div>;
}

/** Tasks one under the other; `before` starts the note of each, `handed` tells how old a task is before its mission. */
export function TaskList({ p, tasks, before, handed }: { p: PanelProps; tasks: readonly MapTask[]; before?: (t: MapTask) => string; handed?: boolean }): JSX.Element {
  const c = useI18n().t.ide.openrigPage.topology;
  const span = useSpan();
  const missionOf = (t: MapTask): string | undefined => {
    const read = p.board?.read, id = read?.cards.find(x => x.id === t.card)?.mission;
    return id === undefined ? undefined : read?.missions.find(m => m.id === id)?.title;
  };
  // An agent seen at work has resumed: Ledge may see it before the machine's map does.
  return <div className="topo-its">{tasks.map((t, i) => {
    const mission = missionOf(t), waits = t.state === 'pending' && !t.kind;
    const note = waits && i > 0 && tasks.slice(0, i).some(o => o.state === 'in-progress' && o.to === t.to) ? c.afterPrevious : mission !== undefined && !handed ? c.mission(mission) : waits ? c.handedAgo(span(t.since)) : c.forNow(span(t.since));
    return <TaskItem key={t.id} p={p} title={t.title} kind={t.kind} {...(p.scene.seats.get(t.to)?.act === 'work' ? {} : { sent: t.sent })} state={t.state} card={t.card} row={t.id} note={before ? `${before(t)} · ${note}` : note} />;
  })}</div>;
}
