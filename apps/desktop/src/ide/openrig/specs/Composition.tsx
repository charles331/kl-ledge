import type { JSX, ReactNode } from 'react';
import type { RigSeatPermission, RoleSummary, Session, SpecDetail } from '@ledge/protocol';
import { useI18n } from '../../../i18n/lang';
import { sessionOfSeat } from '../../../openrig/model';
import { tilde } from '../../../openrig/roles/model';
import { cls } from '../../../shell/cls';
import { runtimeName } from '../sections/Coordination';
import { accessOfSpec, gapsOf, liveOf, seatsOf, seatsRead, shortModel, summaryOf, wider, type Access, type Gap, type Team } from './model';

const SHORT: Record<string, string> = { 'claude-code': 'CC', codex: 'CX' };

export interface CompositionProps {
  detail: SpecDetail; machine: string; team: Team | null; sessions: readonly Session[]; roles: readonly RoleSummary[];
  /** The seats' access as OpenRig accounts for it; null until read, `permsFailed` when it was not. */ perms: readonly RigSeatPermission[] | null; permsFailed: 'all' | 'some' | null;
  /** « Aligner… ». */ align?: (gaps: Gap[]) => ReactNode;
}

/** Who the spec makes a team of, beside the team that runs from it. */
export function Composition({ detail, machine, team, sessions, roles, perms, permsFailed, align }: CompositionProps): JSX.Element {
  const { t } = useI18n();
  const c = t.ide.openrigPage.specs, policy = t.openrig.launch.policy;
  const rig = team?.rig ?? null;
  const gaps = gapsOf(detail, rig, perms, liveOf(sessions, machine)), told = gaps.filter(g => !g.pending);
  const seats = rig ? seatsOf(detail, rig).seats : null;
  const nameOf = (member: string): string => {
    const seat = seats?.get(member);
    return (seat && sessionOfSeat(sessions, seat.session, machine)?.name) || member.slice(member.indexOf('.') + 1);
  };
  const extraName = (logicalId: string): string => {
    const seat = rig?.nodes.find(n => n.logicalId === logicalId);
    return (seat && sessionOfSeat(sessions, seat.session, machine)?.name) || logicalId;
  };
  const access = (a: string): string => (a === 'none' ? c.defaultAccess : policy[a] ?? a);
  const phrase = (g: Gap): string => {
    if (g.kind === 'extra') return c.gap.extra(extraName(g.seat!));
    const who = nameOf(g.member!);
    return g.kind === 'missing' ? c.gap.missing(who) : g.kind === 'model' ? c.gap.model(who) : wider(g.spec as Access, g.running as Access) ? c.gap.wider(who) : c.gap.access(who);
  };
  /** What the running seat has instead, under the spec's own value. */
  const instead = (g: Gap | undefined): ReactNode => {
    if (!g) return null;
    const runs = g.kind === 'model' ? c.runsOn(shortModel(g.running!)) : c.runsIn(access(g.running!));
    return g.pending ? <small>{c.nextResume}{c.join}{runs}</small> : <small className="warn">{runs}</small>;
  };

  return (
    <>
      {told.length > 0 && <div className="inf-bar"><span><b>{c.gaps(told.length)}</b> {told.map(phrase).join(c.join)}.</span>{align?.(gaps)}</div>}
      {team?.rig && !team.known && <p className="spc-note">{c.unknownOrigin(team.rig.name)}<code>{tilde(detail.entry.path)}</code></p>}
      {team && !team.rig && team.other && <p className="spc-note">{c.otherFile(team.other.name)}<code>{tilde(team.other.origin ?? team.other.specPath ?? '')}</code></p>}
      {!!rig?.chosen?.length && <p className="spc-note">{c.chosen(rig.chosen.map(k => c.choices[k]).join(', '))}</p>}
      {rig && seatsRead(rig) !== 'all' && <p className="spc-note">{seatsRead(rig) === 'none' ? c.noSeats : c.someSeats}</p>}
      {rig && permsFailed && <p className="spc-note">{permsFailed === 'all' ? c.noAccess : c.someAccess}</p>}
      {detail.pods.length === 0 && <p className="spc-note">{c.noMember}</p>}
      {detail.pods.map(pod => (
        <section key={pod.id} className="spc-pod">
          <b>{pod.label ?? pod.id}</b> <span className="ide-orp-mut">{c.members(pod.members.length)}</span>
          <div>
            {pod.members.map(m => {
              const id = `${pod.id}.${m.id}`, mine = gaps.filter(g => g.member === id), name = nameOf(id);
              const written = m.policy ?? detail.policy, level = accessOfSpec(written);
              const summary = summaryOf(detail.entry, m.ref, roles);
              return (
                <section key={m.id} role="region" aria-label={name} className={cls('inf-card spc-member', mine.some(g => !g.pending) && 'warn')}>
                  <header><h4>{name}</h4><span className="inf-pill" title={runtimeName(m.runtime)}>{SHORT[m.runtime] ?? m.runtime}</span></header>
                  <dl className="inf-dl">
                    <div><dt>{c.role}</dt><dd><span className="mono">{id}</span>{mine.some(g => g.kind === 'missing') && <small className="warn">{c.notRunning}</small>}</dd></div>
                    <div><dt>{c.model}</dt><dd>{m.model ? shortModel(m.model) : c.byDefault}{instead(mine.find(g => g.kind === 'model'))}</dd></div>
                    <div><dt>{c.access}</dt><dd>{!written || level === 'none' ? c.byDefault : level ? policy[level] : <span className="mono">{written}</span>}{instead(mine.find(g => g.kind === 'access'))}</dd></div>
                  </dl>
                  {summary && <p>{summary}</p>}
                </section>
              );
            })}
          </div>
        </section>
      ))}
    </>
  );
}
