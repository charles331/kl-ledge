import { useEffect, useLayoutEffect, useState, type JSX, type ReactNode } from 'react';
import { sendUnblock } from '@ledge/fleet/openrigBoard';
import { askSeat } from '@ledge/fleet/openrigSeat';
import type { MapTask } from '@ledge/protocol';
import { useI18n } from '../../../i18n/lang';
import { newestCommand, restingWithWork } from '../../../session/background';
import { rigTab } from '../../../workspace/store';
import { useErrorText } from '../missions/errorText';
import { runtimeName } from '../sections/Coordination';
import { Dot } from './Map';
import type { SceneSeat } from './mapModel';
import { RigPower } from './RigPanel';
import type { Restarts } from './restarts';
import type { SeatProps, TopoSeat } from './seat';
import { Facts, Pill, TaskList, useNames, useSpan, type PanelProps } from './words';
import { WriteField } from './Write';

/** The windows a seat's panel opens. */
export type SeatWindow = 'capture' | 'model' | 'fresh' | 'stop';

export interface SeatPanelProps {
  p: PanelProps; seat: SceneSeat; restarts: Restarts;
  onWindow(kind: SeatWindow, seat: TopoSeat, doc: Document): void; onTerminal(seat: string): void; /** « Nouvelle demande ». */ onRequest(): void;
}

const dayOf = (d: Date): string => d.toDateString();
/** As the mockup writes a model: `opus-5-5`. */
const short = (model: string): string => model.replace(/^claude-/, '');

/** An agent's panel (mockup, `detail`): what it waits for, what one can do to it, what it holds. */
export function SeatPanel({ p, seat, restarts, onWindow, onTerminal, onRequest }: SeatPanelProps): JSX.Element {
  const { t, lang } = useI18n();
  const page = t.ide.openrigPage, c = page.topology;
  const names = useNames(p.scene), span = useSpan(), errorText = useErrorText();
  const co = p.scene.coordinator?.seat.id === seat.id ? p.scene.coordinator : null;
  const name = names.seat(seat.id), { act, session } = seat;
  const off = act === 'off', plain = seat.runtime === 'terminal';
  const [writing, setWriting] = useState(false);
  const [adopted, setAdopted] = useState<boolean>();
  /** The wake asked from this panel, its outcome until the map says what came of it. */
  const [wake, setWake] = useState<{ task?: MapTask; busy: boolean; ok?: boolean; text?: string }>({ busy: false });

  // What the map does not say, asked once for this panel. No answer leaves the gestures offered: OpenRig then refuses them itself.
  const { client, machine } = p, asks = p.live && !off && !plain && !co;
  useEffect(() => {
    if (!asks) return;
    let here = true;
    void askSeat(client, machine, seat.seat, { kind: 'read' }).then(a => { if (here && a.ok) setAdopted(a.adopted); });
    return () => { here = false; };
  }, [client, machine, seat.seat, asks]);

  const saved = seat.savedModel ?? seat.model;
  const topo: TopoSeat = { id: seat.id, seat: seat.seat, name, runtime: seat.runtime, model: saved ?? null, ...(adopted !== undefined ? { adopted } : {}), held: seat.tasks.map(x => ({ id: x.id, title: x.title })) };
  const props = (doc?: Document): SeatProps => ({ client, machine, label: p.label, seat: topo, ...(doc ? { doc } : {}), onClose: () => setWriting(false), onDone: () => { restarts.forget(seat.id); p.reload(); }, onTerminal: () => onTerminal(seat.seat) });
  const doWake = async (task: MapTask) => {
    setWake({ task, busy: true });
    const r = await sendUnblock(client, machine, { qitemId: task.id, gesture: 'wake', seat: seat.seat });
    setWake({ task, busy: false, ok: r.ok, text: r.ok ? c.woken : r.error === 'row_moved' ? c.rowMoved : page.missions.failed(errorText(r.error)) });
    p.reload();
  };

  // Let go again after a wake: what was said of that wake is over.
  const parked = act === 'parked';
  useEffect(() => { if (parked) setWake({ busy: false }); }, [parked]);

  const restart = restarts.of(topo);
  const { watch } = restarts;
  useLayoutEffect(() => watch(seat.id), [watch, seat.id]);

  const box = (tone: string, title: string, text: ReactNode, action?: ReactNode) => <div className={`topo-box ${tone}`}><b>{title}</b>{text && <span>{text}</span>}{action}</div>;
  const about = (): ReactNode => {
    if (act === 'ask') {
      const ask = p.scene.asks.find(a => a.seat === seat.seat && a.blocks);
      if (!ask || ask.since === undefined) return box('ask', c.act.ask, c.seat.said.attention(name));
      const { card, task } = ask;
      return box('ask', c.waitsSince(span(ask.since)), session?.state === 'waiting_permission' ? <code>{session.pending?.text ?? ask.title}</code> : ask.title,
        session ? <button type="button" className="ide-orp-btn pri" onClick={() => p.dispatch({ type: 'open', id: session.id })}>{c.reply}</button>
          : <button type="button" className="ide-orp-btn pri" onClick={() => p.dispatch({ type: 'openrig', machine, section: 'missions', ...(card ? { card, ...(task ? { row: task } : {}) } : {}) })}>{c.openMine}</button>);
    }
    if (act === 'parked') {
      const task = seat.tasks.find(x => x.kind === 'stalled')!, last = wake.task?.id === task.id ? wake : null;
      // A Ledge that says what was sent (`sent`) makes the next map the word on it: a task still let go there can be woken again.
      const came = last?.ok && p.shown?.daemon?.openrigTasks === true && last.task !== task ? null : last;
      // An older daemon would take a card's id for the card's last row, and wake someone else.
      const old = p.shown?.daemon?.openrigSeats !== true;
      return box('parked', c.letGo(span(task.since)), c.letGoText, <>
        {p.shown?.daemon?.openrigBoard === true && !came?.ok && <button type="button" className="ide-orp-btn pri" disabled={!p.live || old || wake.busy} onClick={() => void doWake(task)}>{c.wake}</button>}
        {old && p.live && <span className="topo-warn">{c.seat.said.outdated(p.label)}</span>}
        {came?.text && <span className={came.ok ? '' : 'topo-bad'} role={came.ok ? 'status' : 'alert'}>{came.text}</span>}
      </>);
    }
    if (act === 'held') {
      const task = seat.tasks.find(x => x.kind === 'held')!, until = task.until !== undefined && task.until > Date.now() ? new Date(task.until) : null;
      const locale = lang === 'fr' ? 'fr-FR' : 'en-GB', time = until?.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }) ?? '';
      const title = !until ? c.onHold : dayOf(until) === dayOf(new Date()) ? c.onHoldUntil(time) : c.onHoldUntilDay(until.toLocaleDateString(locale, { day: 'numeric', month: 'long' }), time);
      // A card may have gone on to someone else, or wait for something else since; a mission's speaks for the task that decides it only.
      const card = p.board?.read?.cards.find(x => x.id === task.card && x.kind === 'held' && x.holder?.seat === seat.seat && (x.row ?? task.id) === task.id);
      return box('held', title, card?.waitsOn?.text || task.title);
    }
    const work = act === 'bg' && session ? restingWithWork(session) : undefined;
    if (work) {
      const last = newestCommand(work.commands), since = work.commands.at(-1)?.since;
      return box('bg', last ? c.inBackground : c.subagents, last && since && <><code>{last.label}</code>{c.since(span(Date.parse(since)))}</>);
    }
    // Woken, or answered: it has not started again yet.
    const sent = act === 'idle' ? seat.tasks.flatMap(x => x.sent ?? []).sort((a, b) => b.at.localeCompare(a.at))[0] : undefined;
    if (sent) return <p className="topo-mut" role="status">{page.missions.sentLabels[sent.what]}.</p>;
    return null;
  };

  const running = session?.model ?? (seat.savedModel && !off ? seat.model : undefined), next = seat.savedModel && running && short(seat.savedModel) !== short(running) ? short(seat.savedModel) : null;
  const model = running ? short(running) : saved ? c.savedModel(short(saved)) : c.seat.model.unset;
  const used = session?.context ? Math.round(session.context.used / session.context.window * 100) : null;
  const gesture = (kind: SeatWindow, text: string, note: string, refused = false) => (
    <button type="button" className="topo-it" disabled={!p.live || refused} onClick={e => onWindow(kind, topo, e.currentTarget.ownerDocument)}>{text}<small>{note}</small></button>
  );
  const team = p.scene.teams.find(x => x.id === seat.team);
  return (
    <>
      <div className="topo-head"><div className="topo-name"><Dot act={act} /><h4>{name}</h4><Pill>{runtimeName(seat.runtime)}</Pill></div><p className="mono">{co?.kernel ? c.kernelRig : seat.seat}</p></div>
      {about()}
      {co?.kernel && !off && box('held', c.kernelHolds, c.kernelText, <button type="button" className="ide-orp-btn" onClick={() => p.dispatch({ type: 'openrig', machine, section: 'infrastructure' })}>{c.replaceKernel}</button>)}
      <div className="topo-tools">
        <button type="button" className="ide-orp-btn" disabled={off || !p.live} onClick={() => onTerminal(seat.seat)}>{c.terminal}</button>
        <button type="button" className="ide-orp-btn" disabled={off || !p.live || plain} aria-expanded={writing} onClick={() => setWriting(w => !w)}>{c.write}</button>
        <button type="button" className="ide-orp-btn" disabled={off || !p.live} onClick={e => onWindow('capture', topo, e.currentTarget.ownerDocument)}>{c.capture}</button>
      </div>
      {writing && !off && p.live && <WriteField {...props()} onRequest={onRequest} />}
      <Facts rows={[
        [c.activity, c.act[act]], ...(plain ? [] : [[c.model, next ? c.modelNext(model, next) : model] as const]), [c.team, seat.rig],
        [c.context, used === null || off ? '—' : <>{used} %<span className={`topo-ctx${used > 80 ? ' high' : ''}`}><i style={{ width: `${Math.min(100, used)}%` }} /></span></>]
      ]} />
      <div><h5>{c.work}</h5>{seat.tasks.length ? <TaskList p={p} tasks={seat.tasks} /> : <p className="topo-mut">{p.known ? c.noWork : page.infra.unread}</p>}</div>
      {co && <div className="topo-row"><button type="button" className="ide-orp-btn" onClick={() => p.onTab(rigTab(machine, seat.rig))}>{c.openRig}</button></div>}
      {!co && !plain && team && <div>
        <h5>{c.manage}</h5>
        {restart.running && <p className="topo-mut" role="status">{c.seat.running.launch}</p>}
        {restart.said && <p className={restart.said.ok ? 'topo-mut' : 'topo-bad'} role={restart.said.ok ? 'status' : 'alert'}>{restart.said.lines.join(' ')}</p>}
        {off && restart.said?.fresh && <button type="button" className="topo-it" disabled={!p.live} onClick={e => onWindow('fresh', topo, e.currentTarget.ownerDocument)}>{c.fresh}</button>}
        {off ? (team.stopped ? <RigPower p={p} rig={seat.rig} labels={[['start', c.startRig]]} /> : p.live && !restart.running && restart.offered && <button type="button" className="topo-it" onClick={() => restarts.go(topo)}>{c.seat.restart}</button>) : <>
          {gesture('model', c.changeModel, running || !saved ? c.today(running ? model : c.seat.model.unset) : model)}
          {gesture('fresh', c.fresh, c.freshNote, adopted)}
          {gesture('stop', c.stop, !p.known || seat.tasks.length ? c.stopNote : c.stopNone, adopted)}
          {adopted && <p className="topo-warn">{c.seat.said.adopted}</p>}
        </>}
      </div>}
    </>
  );
}
