import { useEffect, useRef, useState, type JSX } from 'react';
import type { SeatReason, SeatTask } from '@ledge/protocol';
import { Button } from '@ledge/ui/ui/Button';
import { useI18n } from '../../../i18n/lang';
import { saidOf, type SeatResult } from './said';
import { Choice, GestureFoot, keyOf, SeatDialog, useGesture, useSeatAsk, type SeatProps } from './seat';

type Props = SeatProps & {
  /** The coordinator's full session name, when it runs. */ coordinator: string | null;
  /** The other seats that run, on this machine; the coordinator and this seat are left out if they are in it. */ others: readonly { seat: string; name: string }[];
};
/** Answers that leave the list shown as good as it was: nothing was tried. */
const UNTRIED: readonly (SeatReason | undefined)[] = ['busy', 'protected', 'adopted', 'too_old'];

/** « Arrêter le siège » (mockup `topo-arreter`): its tasks are listed first, with who takes them; the stop moves that very list. */
export function StopDialog(p: Props): JSX.Element { return <Body key={keyOf(p)} {...p} />; }

function Body(p: Props): JSX.Element {
  const { t } = useI18n();
  const page = t.ide.openrigPage, c = page.topology.seat, s = c.stop;
  const { seat } = p;
  const coordinator = p.coordinator === seat.seat ? null : p.coordinator;
  const others = p.others.filter(o => o.seat !== seat.seat && o.seat !== coordinator);
  const ask = useSeatAsk(p);
  const [picked, setWay] = useState<'coordinator' | 'other' | 'leave' | null>(null);
  const [other, setOther] = useState('');
  const [plan, setPlan] = useState<{ to: string; answer: SeatResult } | null>(null);
  // The map's until OpenRig has listed them for a move.
  const [listed, setTasks] = useState<readonly SeatTask[] | null>(null);
  const tasks: readonly (Pick<SeatTask, 'id' | 'title'> & { skipped?: string | undefined })[] = listed ?? seat.held;
  // With no coordinator the person says who takes its tasks; there is no one to choose for none.
  const way = picked ?? (coordinator ? 'coordinator' : others.length && tasks.length ? 'other' : 'leave');
  const [reading, setReading] = useState(false);
  const g = useGesture(p, tasks.length);
  const to = way === 'coordinator' ? coordinator : way === 'other' ? other || null : null;

  // OpenRig does one thing at a time, a list included: a new choice waits for the read in progress, whose answer is then dropped.
  const wanted = useRef<string | null>(null), busy = useRef(false);
  const read = async (dest: string | null) => {
    wanted.current = dest;
    setPlan(null);
    if (busy.current || dest === null) return;
    busy.current = true;
    setReading(true);
    for (;;) {
      const asked: string | null = wanted.current;
      const answer = asked === null ? null : await ask({ kind: 'plan', to: asked });
      if (asked !== null && !answer) { busy.current = false; return; }
      if (wanted.current !== asked) continue;
      if (asked !== null && answer) { setPlan({ to: asked, answer }); if (answer.ok && answer.tasks) setTasks(answer.tasks); }
      break;
    }
    busy.current = false;
    setReading(false);
  };
  const latest = useRef(read);
  latest.current = read;
  const adopted = g.adopted;
  useEffect(() => { if (!adopted) void latest.current(to); }, [to, adopted]);

  const stop = async () => {
    const a = await g.go({ kind: 'stop', tasks: to === null ? 'leave' : { to, plan: plan!.answer.plan! } });
    if (a && !a.ok && a.stopped !== true && !a.error && (a.tasks?.length || !UNTRIED.includes(a.reason))) void latest.current(to);
  };
  const planned = plan && plan.to === to && plan.answer.ok && plan.answer.plan !== undefined && !plan.answer.tasks?.some(x => x.skipped !== undefined);
  const failure = plan && !plan.answer.ok ? saidOf(page, { name: seat.name, label: p.label, held: tasks.length }, { kind: 'plan', to: plan.to }, plan.answer) : null;
  const reminders = plan?.answer.reminders?.length ?? 0;
  const { over } = g, still = adopted || g.running !== null || over;
  const rigOf = (session: string) => session.slice(session.lastIndexOf('@') + 1);

  return (
    <SeatDialog title={s.title(seat.name)} doc={p.doc} onClose={p.onClose}>
      {!over && <>
        <p className="topo-ink">{s.closes} {tasks.length ? s.holds : s.holdsNone}</p>
        {tasks.length > 0 && <ul>{tasks.map(x => <li key={x.id}>{x.skipped === undefined || way === 'leave' ? x.title : s.stuck(x.title, x.skipped)}</li>)}</ul>}
        <fieldset className="topo-os" disabled={still} aria-label={s.who}>
          <Choice name="topo-tasks" checked={way === 'coordinator'} disabled={!coordinator} title={s.coordinator} note={coordinator ? s.coordinatorNote : s.noCoordinator} onChoose={() => setWay('coordinator')} />
          <Choice name="topo-tasks" checked={way === 'other'} disabled={!others.length} title={s.other} note={others.length ? undefined : s.noOther} onChoose={() => setWay('other')}>
            {way === 'other' && <select aria-label={s.pick} value={other} onChange={e => setOther(e.target.value)}>
              <option value="" disabled>{s.choose}</option>
              {others.map(o => <option key={o.seat} value={o.seat}>{o.name} · {rigOf(o.seat)}</option>)}
            </select>}
          </Choice>
          <Choice name="topo-tasks" checked={way === 'leave'} title={s.leave} note={s.leaveNote} onChoose={() => setWay('leave')} />
        </fieldset>
        {reminders > 0 && way !== 'leave' && <p>{c.said.reminders(reminders)}</p>}
        {adopted && <p className="topo-why">{c.said.adopted}</p>}
        {reading && !g.running && <p role="status">{s.reading}</p>}
      </>}
      <GestureFoot p={p} g={g} also={g.said?.relist && plan?.answer.ok ? c.said.listed : undefined}
        more={failure && !over && <p>{failure.lines.join(' ')} <button type="button" className="topo-link" onClick={() => void read(to)}>{page.infra.retry}</button></p>}
        action={<Button className="topo-stop" disabled={still || reading || (way !== 'leave' && !planned)} onClick={() => void stop()}>{s.go}</Button>} />
    </SeatDialog>
  );
}
