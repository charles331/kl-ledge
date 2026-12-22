import { Fragment, type JSX, type MouseEvent } from 'react';
import { useI18n } from '../../../i18n/lang';
import { cls } from '../../../shell/cls';
import type { Box, MapLayout } from './layout';
import type { Act, MapLine, Scene, SceneLink, SceneSeat } from './mapModel';
import { useNames } from './words';

/** What a panel is about. */
export type Subject = { kind: 'seat' | 'rig' | 'link'; id: string } | { kind: 'you' };
export const same = (a: Subject | null, b: Subject): boolean => a !== null && a.kind === b.kind && (a as { id?: string }).id === (b as { id?: string }).id;

export const Dot = ({ act }: { act: Act }): JSX.Element => <i className={`topo-dot ${act}`} aria-hidden="true" />;

const at = (b: Box) => ({ left: b.x, top: b.y, width: b.w, height: b.h });
const MARKS: Record<string, string> = { 'claude-code': 'CC', codex: 'CX' };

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
      <Dot act={o.act} /><b>{o.name}</b><span>{o.mark}</span><small>{o.under}</small>{o.count > 0 && <em className={o.coral ? 'c' : ''}>{o.count}</em>}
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
        {layout.frames.map(f => {
          const team = scene.teams.find(x => x.rig === f.rig)!, subject: Subject = { kind: 'rig', id: f.rig };
          const text = team.stopped ? page.stopped : f.folded ? `${page.seats(f.folded)} · ${c.folded}` : page.seats(team.seats.length);
          return (
            <Fragment key={f.rig}>
              <div className={cls('topo-rig', team.stopped && 'off', same(selected, subject) && 'on')} style={at(f.box)}>
                <button type="button" aria-pressed={same(selected, subject)} aria-expanded={f.folded === 0} aria-label={`${f.rig}, ${text}`} onClick={e => onPick(subject, e)}><b>{f.rig}</b><span>{text}</span></button>
                {f.folded > 0 && <div className="topo-dots">{team.seats.map(s => <Dot key={s.seat} act={s.act} />)}</div>}
              </div>
              {f.seats.map(s => <Fragment key={s.seat}>{seat(scene.seats.get(s.seat)!, s.box)}</Fragment>)}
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
