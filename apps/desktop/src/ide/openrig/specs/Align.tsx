import { useId, useRef, useState, type JSX, type ReactNode } from 'react';
import type { DaemonClient } from '@ledge/fleet';
import type { OpenRigView } from '@ledge/fleet/openrig';
import { COORDINATOR_SEAT, seatPlan, type RigSeat, type Session, type SpecEntry } from '@ledge/protocol';
import { Button } from '@ledge/ui/ui/Button';
import { useI18n } from '../../../i18n/lang';
import { isWorking, sessionOfSeat } from '../../../openrig/model';
import { tilde } from '../../../openrig/roles/model';
import { alignRows, allRead, askAct, askReseat, coordinatorLives, countsFor, leavesFirst, mayHaveStarted, setAction, takers, type AlignRow } from './acting';
import { shortModel, type Gap } from './model';
import { Refused, useAlive, useSay, Window, type WindowProps } from './window';

export interface AlignProps extends WindowProps {
  client: DaemonClient; machine: string; view: OpenRigView; sessions: readonly Session[]; entry: SpecEntry;
  /** The running team, by name. */ rig: string; /** Ledge launched it from this very file. */ known: boolean; gaps: readonly Gap[]; onChanged(): void;
}

/** « Aligner » (#164, `#spec-aligner`): one box per gap between a spec and its running team. A model and an access wait for the agent's
 *  next resume; a seat that comes or goes does so at once, and is never ticked in advance. */
export function Align(p: AlignProps): JSX.Element | null {
  const { client, machine, view, sessions, entry, known, gaps, onChanged } = p;
  const { t } = useI18n();
  const c = t.ide.openrigPage.specActions, k = c.alignment, policy = t.openrig.launch.policy;
  const id = useId();
  const say = useSay(k.errors), alive = useAlive();
  const now = useRef(view.state);
  now.current = view.state;
  const teamNow = () => now.current?.rigs.find(r => r.name === p.rig);
  // The lines are those of the click; what is sent is computed on the team as it is when it is sent.
  const [opened] = useState(teamNow);
  const rows = opened ? alignRows(gaps, opened) : [];
  const [ticked, setTicked] = useState<readonly string[]>(() => rows.filter(r => r.gap.kind === 'model').map(r => r.key));
  const [done, setDone] = useState<readonly string[]>([]);
  const [confirmed, setConfirmed] = useState(known);
  const [taker, setTaker] = useState('');
  const [busy, setBusy] = useState(false);
  // Seats may have come or gone without the whole being done: sent again from here, one could be added twice.
  const [over, setOver] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [end, setEnd] = useState<string | null>(null);
  if (!opened) return null;

  const chosen = rows.filter(r => ticked.includes(r.key) && !done.includes(r.key));
  const leaving = chosen.filter(r => r.gap.kind === 'extra').map(r => r.gap.seat!), joining = chosen.filter(r => r.gap.kind === 'missing').map(r => r.gap.member!);
  const free = view.state ? takers(view.state, opened, leaving) : [];
  const coordinator = coordinatorLives(free), to = coordinator ? COORDINATOR_SEAT : free.some(s => s.session === taker) ? taker : '';
  const seatName = (s: Pick<RigSeat, 'session'>): string => sessionOfSeat(sessions, s.session, machine)?.name ?? s.session;
  const nodeOf = (logicalId: string | undefined) => opened.nodes.find(n => n.logicalId === logicalId);
  const nameOf = (g: Gap): string => {
    const seat = nodeOf(g.seat), known = seat && sessionOfSeat(sessions, seat.session, machine)?.name;
    return known || (g.kind === 'extra' ? g.seat! : g.member!.slice(g.member!.indexOf('.') + 1));
  };

  const line = ({ gap, from }: AlignRow): { title: string; sub: string; off?: true } => {
    const who = nameOf(gap);
    if (gap.kind === 'model') return { title: k.model(who, shortModel(gap.spec!)), sub: k.modelWhen };
    if (gap.kind === 'access') return { title: gap.spec === 'none' ? k.accessDefault(who) : k.access(who, policy[gap.spec!] ?? gap.spec!), sub: gap.running === 'none' ? k.accessWhenDefault : k.accessWhen(policy[gap.running!] ?? gap.running!) };
    const title = gap.kind === 'missing' ? k.missing(who) : k.extra(who);
    if (!allRead(opened)) return { title, sub: k.unread, off: true };
    if (gap.kind === 'missing') return from ? { title, sub: k.missingWhen(from) } : { title, sub: k.missingCannot, off: true };
    const first = leavesFirst(opened, gap.seat!, leaving), seat = nodeOf(gap.seat);
    return first ? { title, sub: k.extraOrder(first), off: true } : { title, sub: `${k.extraWhen}${seat && isWorking(seat) && seat.activity === 'running' ? ` ${k.working}` : ''}` };
  };
  const toggle = (row: AlignRow, on: boolean) => {
    setFailed(null);
    setTicked(was => {
      const next = on ? [...was, row.key] : was.filter(x => x !== row.key);
      // Without the seat that leaves first, those before it stay too.
      const out = rows.filter(r => r.gap.kind === 'extra' && next.includes(r.key)).map(r => r.gap.seat!);
      const held = rows.filter(r => r.gap.kind === 'extra' && leavesFirst(opened, r.gap.seat!, out) !== null).map(r => r.key);
      return next.filter(x => !held.includes(x));
    });
  };

  const off = busy || over || !confirmed || chosen.length === 0 || (leaving.length > 0 && !to);
  const run = async () => {
    if (off) return;
    setBusy(true); setFailed(null);
    const ended: string[] = [...done];
    const stop = (error: string | undefined, more = '') => {
      const n = ended.length - done.length, text = [n > 0 ? k.partly(n) : '', say(error), more].filter(Boolean).join(' ');
      // Nothing was done: the screen behind reads the team again and shows its differences as they are now, not the ones of this window.
      const changed = error === 'changed' || error === 'remove_unconfirmed';
      if (n > 0 || more || changed) onChanged();
      if (changed && alive.current) setOver(true);
      if (!alive.current) { p.notify(text); return; }
      setBusy(false); setDone(ended); setFailed(text);
    };
    for (const row of chosen.filter(r => r.gap.kind === 'model' || r.gap.kind === 'access')) {
      const team = teamNow(), action = team && setAction(row.gap, team);
      if (!action) return stop('changed');
      const d = await askAct(client, machine, view.act, action);
      if (!d.ok) return stop(d.error);
      ended.push(row.key);
    }
    let moved = '';
    if (leaving.length + joining.length > 0) {
      const team = teamNow(), counts = team ? countsFor(team, opened, leaving, joining) : null;
      if (!team || !counts) return stop('changed');
      const plan = seatPlan(team.nodes, counts);
      const r = await askReseat(client, machine, p.rig, counts, { remove: plan.remove, add: plan.add.map(a => `${a.pod}.${a.id}`) }, leaving.length ? to : undefined);
      moved = (r.rerouted ?? []).filter(x => x.qitems.length).map(x => k.rerouted(x.qitems.length, seatName({ session: x.to }))).join(' ');
      if (!r.ok || (joining.length && !r.added.length)) {
        const begun = mayHaveStarted(r);
        if (begun && alive.current) setOver(true);
        return stop(r.ok ? 'not_added' : r.error, [moved, begun ? k.reopen : ''].filter(Boolean).join(' '));
      }
    }
    onChanged();
    if (!alive.current) { p.notify([k.aligned, moved].filter(Boolean).join(' ')); return; }
    if (moved) { setBusy(false); setEnd(`${k.aligned} ${moved}`); } else p.onClose();
  };

  // A window that closed half way would leave the rest running unseen.
  const frame = { ...p, onClose: () => { if (!busy) p.onClose(); } };
  const title = k.title(p.rig);
  if (end !== null) return <Window title={title} frame={p} foot={<Button variant="primary" onClick={p.onClose}>{t.close}</Button>}><p role="status">{end}</p></Window>;
  const option = (key: string, checked: boolean, disabled: boolean, name: ReactNode, sub: ReactNode, onChange: (on: boolean) => void) => (
    <div key={key} className="spd-o"><label><input type="checkbox" checked={checked} disabled={disabled} onChange={e => onChange(e.target.checked)} /><span>{name}</span>{sub && <small>{sub}</small>}</label></div>
  );
  return (
    <Window title={title} frame={frame} onGo={() => void run()} foot={<>
      <Button variant="primary" disabled={off} onClick={() => void run()}>{busy ? k.going : k.go(chosen.length)}</Button>
      <Button disabled={busy} onClick={p.onClose}>{c.cancel}</Button>
    </>}>
      <fieldset className="spd-all" disabled={busy || over}>
        {!known && <div className="spd-conf"><b>{k.origin(p.rig)}</b><label><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} /><span>{k.confirm} <code>{tilde(entry.path)}</code></span></label></div>}
        {rows.map(row => {
          const l = line(row), ended = done.includes(row.key);
          return option(row.key, ended || ticked.includes(row.key), ended || l.off === true, l.title, ended ? k.done : l.sub, on => toggle(row, on));
        })}
        {leaving.length > 0 && (coordinator ? <p className="spd-note">{k.toCoordinator}</p> : (
          <div className="spd-f">
            <label htmlFor={`${id}-to`}>{k.fallback}</label>
            {free.length ? <select id={`${id}-to`} value={to} onChange={e => setTaker(e.target.value)}><option value="">{k.choose}</option>{free.map(s => <option key={s.session} value={s.session}>{seatName(s)}</option>)}</select>
              : <small className="bad">{k.errors.no_fallback}</small>}
          </div>
        ))}
      </fieldset>
      {!rows.some(r => r.gap.kind === 'missing' || r.gap.kind === 'extra') && <p className="spd-note">{k.never}</p>}
      <p className="spd-note">{k.keep}</p>
      {failed !== null && <Refused>{failed}</Refused>}
    </Window>
  );
}
