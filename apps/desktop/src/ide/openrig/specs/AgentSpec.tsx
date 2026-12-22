import { useState, type JSX } from 'react';
import type { DaemonClient } from '@ledge/fleet';
import { useOpenRigRole } from '@ledge/fleet/openrig';
import type { RoleSummary } from '@ledge/protocol';
import { useI18n } from '../../../i18n/lang';
import { RolePage } from './SpecRoles';

export interface AgentSpecProps {
  client: DaemonClient; machine: string; role: RoleSummary; openrigVersion?: string;
  /** Opened on the role's whole page, seen from that seat when there is one. */ opened?: { seat?: string };
  /** Shows the spec of a team; null when the list has none of that name. */ specOf(rig: string): (() => void) | null;
}

/** An agent of the library: its role, its files, and the teams that use it. Keyed by the role. */
export function AgentSpec({ client, machine, role, openrigVersion, opened, specOf }: AgentSpecProps): JSX.Element {
  const c = useI18n().t.ide.openrigPage.specs;
  const [whole, setWhole] = useState(!!opened);
  const { role: d } = useOpenRigRole(client, machine, role.id);
  if (whole) return <RolePage client={client} machine={machine} summary={role} onBack={() => setWhole(false)} {...(opened?.seat ? { seat: opened.seat } : {})} {...(openrigVersion ? { openrigVersion } : {})} />;
  // Its own files only: what it takes from the agents it imports is in the role's page.
  const skills = (d?.resources ?? []).filter(x => x.category === 'skill' && x.origin.kind === 'here').map(x => x.path ?? x.id);
  const files = [...new Set([...role.startupFiles, ...skills])];
  const teams = new Map<string, string[]>();
  for (const s of role.seatRefs) teams.set(s.rig, [...teams.get(s.rig) ?? [], s.logicalId]);
  return (
    <div className="spc-agent">
      <section role="region" aria-label={c.role} className="inf-card">
        <header><h4>{c.role}</h4></header>
        {role.description && <p>{role.description}</p>}
        {role.importOnly && <p>{c.roles.shared}</p>}
        {files.length > 0 && <pre className="inf-code">{files.join('\n')}</pre>}
        <div className="inf-acts"><button type="button" className="ide-orp-btn" onClick={() => setWhole(true)}>{c.agent.open}</button></div>
      </section>
      <section role="region" aria-label={c.agent.where} className="inf-card">
        <header><h4>{c.agent.where}</h4></header>
        {teams.size === 0 && <p>{c.agent.nowhere}</p>}
        {[...teams].map(([rig, seats]) => {
          const go = specOf(rig), body = <>{rig}<small>{seats.join(', ')}</small></>;
          return go ? <button key={rig} type="button" className="inf-it" onClick={go}>{body}</button> : <div key={rig} className="inf-it">{body}</div>;
        })}
      </section>
    </div>
  );
}
