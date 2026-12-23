import { useEffect, useRef, useState, type JSX } from 'react';
import type { DaemonClient } from '@ledge/fleet';
import { useOpenRigRole, type RolesView } from '@ledge/fleet/openrig';
import type { RoleSummary, Session, SpecDetail, SpecEntry } from '@ledge/protocol';
import { useI18n } from '../../../i18n/lang';
import { sessionOfSeat } from '../../../openrig/model';
import { FileText, useRoleFile } from '../../../openrig/roles/bits';
import { profileOf, roleDocs, seatKey, seatOf, tilde } from '../../../openrig/roles/model';
import { RoleDetailView, type RoleDirt, type RolePart } from '../../../openrig/roles/RoleDetailView';
import { cls } from '../../../shell/cls';
import { roleFor, seatsOf, type Team } from './model';

export interface RolePageProps {
  client: DaemonClient; machine: string; summary: RoleSummary; openrigVersion?: string; /** Another number: read it again. */ refreshed: number;
  /** Where it opens, and the seat it is first seen from (`rig/logicalId`). */ part?: RolePart; seat?: string; onBack(): void;
  onDirt(dirt: RoleDirt | null): void;
}

/** The whole page of a role, inside « Spécifications »: what the former « Rôles » page showed of it. */
export function RolePage({ client, machine, summary, openrigVersion, part, refreshed, seat: from, onBack, onDirt }: RolePageProps): JSX.Element {
  const c = useI18n().t.ide.openrigPage.specs;
  const [seat, setSeat] = useState(from);
  return (
    <div className="spc-role">
      <div className="spc-back"><button type="button" className="ide-orp-btn" onClick={onBack}>{c.roles.back}</button></div>
      <div className="or-page"><RoleDetailView key={`${machine} ${summary.id}`} client={client} machine={machine} summary={summary} refreshed={refreshed} onSeat={setSeat} onDirt={onDirt}
        {...(seat !== undefined ? { seat } : {})} {...(openrigVersion ? { openrigVersion } : {})} {...(part ? { part } : {})} /></div>
    </div>
  );
}

/** Why a role cannot be shown while the machine's roles are not read; null when they are. */
export function RolesUnread({ roles }: { roles: RolesView }): JSX.Element | null {
  const c = useI18n().t.ide.openrigPage.specs;
  if (roles.status !== 'ready') return <p className="spc-note" role="status">{c.roles.loading}</p>;
  if (!roles.error) return null;
  if (roles.error === 'daemon_stopped' || roles.error === 'not_installed') return <p className="spc-note">{c.roles[roles.error]}</p>;
  return <div className="inf-bar" role="status"><span>{c.roles.failed}</span><button type="button" className="ide-orp-btn" onClick={roles.reload}>{c.retry}</button></div>;
}

export interface SpecRolesProps { client: DaemonClient; machine: string; detail: SpecDetail; team: Team | null; sessions: readonly Session[]; roles: RolesView; specs: readonly SpecEntry[]; refreshed: number;
  /** The member on show (`pod.member`); null: the first. */ member: string | null; onMember(id: string): void;
  /** Opens a role's whole page on a part of it, seen from a seat. */ onOpen(role: RoleSummary, part: RolePart, seat?: string): void }

/** « Rôles »: the spec's members, and what the role of each does. */
export function SpecRoles({ client, machine, detail, team, sessions, roles, specs, refreshed, member: picked, onMember, onOpen }: SpecRolesProps): JSX.Element {
  const c = useI18n().t.ide.openrigPage.specs;
  const seats = team?.rig ? seatsOf(detail, team.rig).seats : null;
  const all = detail.pods.flatMap(p => p.members.map(m => ({ id: `${p.id}.${m.id}`, member: m }))), current = all.find(m => m.id === picked) ?? all[0];
  if (!current) return <p className="spc-note">{c.noMember}</p>;
  const nameOf = (id: string): string => {
    const seat = seats?.get(id);
    return (seat && sessionOfSeat(sessions, seat.session, machine)?.name) || id.slice(id.indexOf('.') + 1);
  };
  const runs = (id: string): boolean => seats?.get(id)?.sessionStatus === 'running';
  const found = roleFor(detail.entry, current.id, current.member, team, roles.roles, specs), role = found?.role, seat = seats?.get(current.id), ref = current.member.ref;
  const from = seat && team?.rig ? seatKey({ rig: team.rig.name, logicalId: seat.logicalId }) : undefined;
  return (
    <div className="spc-roles">
      <nav aria-label={c.roles.list}>
        {all.map(({ id }) => (
          <button key={id} type="button" className={cls('spc-item', id === current.id && 'on')} aria-current={id === current.id ? 'true' : undefined} onClick={() => onMember(id)}>
            <i className={cls('ide-orp-dot', runs(id) ? 'on' : 'off')} aria-hidden="true" /><span className="spc-name">{nameOf(id)}{runs(id) && <span className="visually-hidden">, {c.running}</span>}</span>
          </button>
        ))}
      </nav>
      <section role="region" aria-label={nameOf(current.id)} className="inf-card">
        <header><h4>{nameOf(current.id)}</h4>{ref && <span className="inf-pill" title={ref}>{tilde(ref.replace(/^(local|path):/, ''))}</span>}</header>
        {role ? <>
          {role.description && <p>{role.description}</p>}
          {found?.copy && <p>{c.roles.copy}<code>{tilde(role.path)}</code></p>}
          {role.importOnly ? <p>{c.roles.shared}</p> : <>
            <b className="spc-what">{c.roles.does}</b>
            <Words key={`${machine} ${role.id} ${current.id}`} client={client} machine={machine} role={role} refreshed={refreshed} {...(from ? { seat: from } : {})} />
          </>}
          <div className="inf-acts">
            {!role.importOnly && <button type="button" className="ide-orp-btn" onClick={() => onOpen(role, 'context', from)}>{c.roles.context}</button>}
            {!role.importOnly && <button type="button" className="ide-orp-btn" onClick={() => onOpen(role, 'skills', from)}>{c.roles.skills}</button>}
            <button type="button" className="ide-orp-btn" onClick={() => onOpen(role, 'params', from)}>{c.roles.params}</button>
          </div>
        </> : roles.status === 'ready' && !roles.error ? <p>{c.roles.unknown}</p> : <RolesUnread roles={roles} />}
      </section>
    </div>
  );
}

/** What a role is told to do: its role.md, as its seat has it when there is one. */
function Words({ client, machine, role, refreshed, seat }: { client: DaemonClient; machine: string; role: RoleSummary; refreshed: number; seat?: string }): JSX.Element {
  const { t } = useI18n();
  const c = t.ide.openrigPage.specs, view = useOpenRigRole(client, machine, role.id), d = view.role;
  const on = d ? seatOf(d, seat) : undefined, doc = d ? roleDocs(d, profileOf(d, undefined, on), on)[0] : undefined;
  const file = useRoleFile(client, machine, role.id, doc?.absolutePath);
  const { reload } = view, first = useRef(refreshed);
  useEffect(() => { if (refreshed !== first.current) reload(); }, [refreshed, reload]);
  if (!d) return view.status === 'ready' ? <p className="inf-warn">{c.roles.detailFailed}</p> : <p role="status">{c.roles.loading}</p>;
  if (!doc) return <p>{t.openrig.roles.noRole}</p>;
  return <div className="orr-md spc-words" role="group" aria-label={doc.path ?? 'role.md'} tabIndex={0}><FileText state={file} raw={false} path={doc.absolutePath ?? doc.path} /></div>;
}
