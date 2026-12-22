import { useState, type JSX } from 'react';
import type { DaemonClient } from '@ledge/fleet';
import { useOpenRigRole, type RolesView } from '@ledge/fleet/openrig';
import type { RoleSummary, Session, SpecDetail } from '@ledge/protocol';
import { useI18n } from '../../../i18n/lang';
import { sessionOfSeat } from '../../../openrig/model';
import { FileText, useRoleFile } from '../../../openrig/roles/bits';
import { profileOf, roleDocs, seatKey, seatOf, tilde } from '../../../openrig/roles/model';
import { RoleDetailView, type RolePart } from '../../../openrig/roles/RoleDetailView';
import { cls } from '../../../shell/cls';
import { rolesOf, seatsOf, type Team } from './model';

export interface RolePageProps {
  client: DaemonClient; machine: string; summary: RoleSummary; openrigVersion?: string;
  /** Where it opens, and the seat it is first seen from (`rig/logicalId`). */ part?: RolePart; seat?: string; onBack(): void;
}

/** The whole page of a role, inside « Spécifications »: what the former « Rôles » page showed of it. */
export function RolePage({ client, machine, summary, openrigVersion, part, seat: from, onBack }: RolePageProps): JSX.Element {
  const c = useI18n().t.ide.openrigPage.specs;
  const [seat, setSeat] = useState(from);
  return (
    <div className="spc-role">
      <div className="spc-back"><button type="button" className="ide-orp-btn" onClick={onBack}>{c.roles.back}</button></div>
      <div className="or-page"><RoleDetailView key={summary.id} client={client} machine={machine} summary={summary} onSeat={setSeat}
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

export interface SpecRolesProps { client: DaemonClient; machine: string; detail: SpecDetail; team: Team | null; sessions: readonly Session[]; roles: RolesView }

/** « Rôles »: the roles this spec's members have, and what each does. Keyed by the spec. */
export function SpecRoles({ client, machine, detail, team, sessions, roles }: SpecRolesProps): JSX.Element {
  const c = useI18n().t.ide.openrigPage.specs;
  const [picked, setPicked] = useState<string | null>(null), [part, setPart] = useState<RolePart | null>(null);
  const seats = team?.rig ? seatsOf(detail, team.rig).seats : null;
  const all = rolesOf(detail, team, roles.roles), current = all.find(r => r.key === picked) ?? all[0];
  if (!current) return <p className="spc-note">{c.noMember}</p>;
  const nameOf = (id: string): string => {
    const seat = seats?.get(id);
    return (seat && sessionOfSeat(sessions, seat.session, machine)?.name) || id.slice(id.indexOf('.') + 1);
  };
  const named = (r: typeof current): string => r.members.map(nameOf).join(', ');
  const runs = (r: typeof current): boolean => r.members.some(id => seats?.get(id)?.sessionStatus === 'running');
  const role = current.found?.role, seat = current.members.map(id => seats?.get(id)).find(s => !!s);
  const from = seat && team?.rig ? seatKey({ rig: team.rig.name, logicalId: seat.logicalId }) : undefined;
  if (part && role) return <RolePage key={role.id} client={client} machine={machine} summary={role} part={part} onBack={() => setPart(null)}
    {...(from ? { seat: from } : {})} {...(roles.openrigVersion ? { openrigVersion: roles.openrigVersion } : {})} />;
  return (
    <div className="spc-roles">
      <nav aria-label={c.roles.list}>
        {all.map(r => (
          <button key={r.key} type="button" className={cls('spc-item', r === current && 'on')} aria-current={r === current ? 'true' : undefined} onClick={() => setPicked(r.key)}>
            <i className={cls('ide-orp-dot', runs(r) ? 'on' : 'off')} aria-hidden="true" /><span className="spc-name">{named(r)}{runs(r) && <span className="visually-hidden">, {c.running}</span>}</span>
          </button>
        ))}
      </nav>
      <section role="region" aria-label={named(current)} className="inf-card">
        <header><h4>{named(current)}</h4>{current.ref && <span className="inf-pill" title={current.ref}>{tilde(current.ref.replace(/^(local|path):/, ''))}</span>}</header>
        {role ? <>
          {role.description && <p>{role.description}</p>}
          {current.found?.copy && <p>{c.roles.copy}<code>{tilde(role.path)}</code></p>}
          {role.importOnly ? <p>{c.roles.shared}</p> : <>
            <b className="spc-what">{c.roles.does}</b>
            <Words key={role.id} client={client} machine={machine} role={role} {...(from ? { seat: from } : {})} />
          </>}
          <div className="inf-acts">
            {!role.importOnly && <button type="button" className="ide-orp-btn" onClick={() => setPart('context')}>{c.roles.context}</button>}
            {!role.importOnly && <button type="button" className="ide-orp-btn" onClick={() => setPart('skills')}>{c.roles.skills}</button>}
            <button type="button" className="ide-orp-btn" onClick={() => setPart('params')}>{c.roles.params}</button>
          </div>
        </> : roles.status === 'ready' && !roles.error ? <p>{c.roles.unknown}</p> : <RolesUnread roles={roles} />}
      </section>
    </div>
  );
}

/** What a role is told to do: its role.md, as its seat has it when there is one. */
function Words({ client, machine, role, seat }: { client: DaemonClient; machine: string; role: RoleSummary; seat?: string }): JSX.Element {
  const { t } = useI18n();
  const c = t.ide.openrigPage.specs, view = useOpenRigRole(client, machine, role.id), d = view.role;
  const on = d ? seatOf(d, seat) : undefined, doc = d ? roleDocs(d, profileOf(d, undefined, on), on)[0] : undefined;
  const file = useRoleFile(client, machine, role.id, doc?.absolutePath);
  if (!d) return view.status === 'ready' ? <p className="inf-warn">{c.roles.detailFailed}</p> : <p role="status">{c.roles.loading}</p>;
  if (!doc) return <p>{t.openrig.roles.noRole}</p>;
  return <div className="orr-md spc-words"><FileText state={file} raw={false} path={doc.absolutePath ?? doc.path} /></div>;
}
