import { Fragment, type JSX, type MouseEvent } from 'react';
import { useI18n } from '../../../i18n/lang';
import { cls } from '../../../shell/cls';
import type { Box, MapLayout } from './layout';
import type { Act, MapLine, Scene, SceneLink, SceneSeat } from './mapModel';
import { useNames } from './words';

/** What a panel is about. */
export type Subject = { kind: 'seat' | 'rig' | 'link'; id: string } | { kind: 'you' };
export const same = (a: Subject | null, b: Subject): boolean => a !== null && a.kind === b.kind && (a as { id?: string }).id === (b as { id?: string }).id;

/** Where the map draws it; null for what has no box, or none now. */
export function boxOf(l: MapLayout, s: Subject, coordinator: string | undefined): Box | null {
  if (s.kind === 'you') return l.you;
  if (s.kind === 'rig') return l.frames.find(f => f.rig === s.id)?.box ?? null;
  return s.id === coordinator ? l.coordinator : l.frames.flatMap(f => f.seats).find(x => x.seat === s.id)?.box ?? null;
}

export const Dot = ({ act }: { act: Act }): JSX.Element => <i className={`topo-dot ${act}`} aria-hidden="true" />;

const at = (b: Box) => ({ left: b.x, top: b.y, width: b.w, height: b.h });
const MARKS: Record<string, string> = { 'claude-code': 'CC', codex: 'CX' };

/** Two rows of dots, as high as a folded frame has room for. */
const DOTS = 42;
/** Who needs someone comes first. */
const ALARMS: readonly Act[] = ['ask', 'parked'];

/** A folded team's agents; when they are too many, a number stands for the calm ones left out. */
function Dots({ seats }: { seats: readonly SceneSeat[] }): JSX.Element {
  const sorted = [...ALARMS.flatMap(a => seats.filter(s => s.act === a)), ...seats.filter(s => !ALARMS.includes(s.act))];
  const shown = sorted.length > DOTS ? sorted.slice(0, DOTS - 3) : sorted;
  return <div className="topo-dots">{shown.map(s => <Dot key={s.seat} act={s.act} />)}{sorted.length > shown.length && <span aria-hidden="true">+{sorted.length - shown.length}</span>}</div>;
}

export interface TeamMapProps {
  scene: Scene; layout: MapLayout; lines: readonly MapLine[]; label: string; scale: number; selected: Subject | null;
  /** The machine answers and its OpenRig runs. */ up: boolean; /** What the dot of « Toi » says. */ you: Act; onPick(s: Subject, e: MouseEvent<HTMLElement>): void;
}

/** The map (mockup `topoMap`): the coordinator, the teams' frames with their agents, the person, and the lines between them. Everything one
 *  can open is a button, in reading order. */
export function TeamMap({ scene, layout, lines, label, scale, selected, up, you, onPick }: TeamMapProps): JSX.Element {
  const { t } = useI18n();
  const page = t.ide.openrigPage, c = page.topology;
  const names = useNames(scene);
  const node = (o: { box: Box; subject: Subject; act: Act; name: string; under: string; said: (string | false)[]; mark?: string | undefined; count: number; coral: boolean; sys?: boolean }) => (
    <button type="button" className={cls('topo-seat', o.sys && 'sys', same(selected, o.subject) && 'on')} style={at(o.box)} aria-pressed={same(selected, o.subject)}
      aria-label={[o.name, ...o.said, o.count > 0 && c.tasks(o.count)].filter(Boolean).join(', ')} onClick={e => onPick(o.subject, e)}>
      <Dot act={o.act} /><b title={o.name}>{o.name}</b><span>{o.mark}</span><small title={o.under}>{o.under}</small>{o.count > 0 && <em className={o.coral ? 'c' : ''}>{o.count}</em>}
    </button>
  );
  const seat = (s: SceneSeat, box: Box) => node({ box, subject: { kind: 'seat', id: s.seat }, act: s.act, name: s.name, under: s.role, said: [c.act[s.act]], mark: MARKS[s.runtime], count: up && s.act !== 'off' ? s.tasks.length : 0, coral: s.act === 'ask' });
  const linkName = (l: SceneLink) => `${names.link(l)}, ${c.tasks(l.tasks.length)}`;
  const co = scene.coordinator;
  return (
    <div className="topo-size" style={{ width: layout.width * scale, height: layout.height * scale }}>
      <div className="topo-map" role="group" aria-label={c.map} style={{ width: layout.width, height: layout.height, transform: `scale(${scale})` }}>
        <div className="topo-zone" style={at(layout.zone)}><span><i className={up ? 'topo-dot work' : 'topo-dot off'} aria-hidden="true" />{label}</span></div>
        {co && node({ box: layout.coordinator, subject: { kind: 'seat', id: co.seat.seat }, act: co.seat.act, name: co.kernel ? c.kernel : c.ledge, under: co.kernel ? c.kernelSeats(co.count) : c.coordinator,
          said: [co.kernel ? c.kernelSeats(co.count) : c.coordinator, c.act[co.seat.act]], mark: MARKS[co.seat.runtime], count: up && co.seat.act !== 'off' ? co.seat.tasks.length : 0, coral: co.seat.act === 'ask', sys: true })}
        {layout.frames.map((f, i) => {
          const team = scene.teams[i]!, subject: Subject = { kind: 'rig', id: f.rig };
          const text = team.stopped ? page.stopped : f.folded ? `${page.seats(f.folded)} · ${c.folded}` : page.seats(team.seats.length);
          const alarms = f.folded ? ALARMS.map(a => ({ a, n: team.seats.filter(s => s.act === a).length })).filter(x => x.n).map(({ a, n }) => (a === 'ask' ? c.waiting(n) : c.letGoCount(n))) : [];
          return (
            <Fragment key={f.rig}>
              <div className={cls('topo-rig', team.stopped && 'off', same(selected, subject) && 'on')} style={at(f.box)}>
                <button type="button" aria-pressed={same(selected, subject)} aria-expanded={f.folded === 0} aria-label={[team.rig, text, ...alarms].join(', ')} onClick={e => onPick(subject, e)}><b title={team.rig}>{team.rig}</b><span>{text}</span></button>
                {f.folded > 0 && <Dots seats={team.seats} />}
              </div>
              {f.seats.map(s => <Fragment key={s.seat}>{seat(team.seats.find(x => x.seat === s.seat)!, s.box)}</Fragment>)}
            </Fragment>
          );
        })}
        <svg width={layout.width} height={layout.height} aria-hidden="true">{lines.map(l => <path key={l.key} className={`topo-${l.kind}`} d={l.d} strokeWidth={l.width} />)}</svg>
        {lines.map(l => l.link && l.at && (
          <button key={l.key} type="button" className={cls('topo-lk', same(selected, { kind: 'link', id: l.link.key }) && 'on')} style={{ left: l.at.x, top: l.at.y }} title={c.tasks(l.link.tasks.length)}
            aria-pressed={same(selected, { kind: 'link', id: l.link.key })} aria-label={linkName(l.link)} onClick={e => onPick({ kind: 'link', id: l.link!.key }, e)}>{l.link.tasks.length}</button>
        ))}
        {node({ box: layout.you, subject: { kind: 'you' }, act: you, name: c.you, under: 'ledge@external', said: [(you === 'ask' || you === 'unknown') && c.act[you]], count: scene.asks.length, coral: true })}
      </div>
    </div>
  );
}
