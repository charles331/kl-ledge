import { useCallback, useEffect, useRef, useState, type JSX, type KeyboardEvent, type ReactNode } from 'react';
import type { DaemonClient, MachineState } from '@ledge/fleet';
import { useRigPermissions, type OpenRigView, type RolesView as RolesData } from '@ledge/fleet/openrig';
import type { RoleSummary, Session, SpecDetail, SpecEntry } from '@ledge/protocol';
import { Button } from '@ledge/ui/ui/Button';
import { useI18n } from '../../../i18n/lang';
import { OPENRIG_INSTALL_URL } from '../../../openrig/install';
import { tilde } from '../../../openrig/roles/model';
import { forgetRoleFiles } from '../../../openrig/roles/bits';
import type { RoleDirt, RolePart } from '../../../openrig/roles/RoleDetailView';
import { RolesView } from '../../../openrig/roles/RolesView';
import { onWindows } from '../../../native/agents';
import type { NavAction, TeamRef } from '../../../nav/state';
import { openUrl } from '../../../tauri/bridge';
import { cls } from '../../../shell/cls';
import { Dialog } from '../infra/dialogs';
import { useOnScreen } from '../onScreen';
import { DAEMON, prefAction, type DaemonPrefs } from '../prefs';
import { AgentSpec } from './AgentSpec';
import { Check } from './Check';
import { Composition } from './Composition';
import { agentRoles, groupSpecs, recordedPlan, isShipped, repoFile, rolesLeft, sourceDir, specOfRig, teamOf, verdictOf, type Gap, type Verdict } from './model';
import { usePlan, useSpecList, useSpecReading } from './reading';
import { SpecList } from './SpecList';
import { RolePage, RolesUnread, SpecRoles } from './SpecRoles';
import { Broken, Yaml } from './Yaml';
import '../../../styles/ide-openrig-infra.css';
import '../../../styles/ide-openrig-specs.css';

type TabId = 'composition' | 'yaml' | 'roles' | 'check';

/** What the next tasks put in the screen, with what OpenRig says of the file as it is now (`checked`): its buttons. */
export interface SpecSlots {
  /** Beside « Specs » (« + Nouvelle »). */ list?: ReactNode;
  /** Beside the spec's name (« Dupliquer… », « Lancer… »); no detail when it was not read. `role`: an agent's, when the machine's roles have
   *  it; that is what is duplicated (`duplicateRole`), an agent's `entry` may not be one the machine knows. */ head?(entry: SpecEntry, detail: SpecDetail | null, checked: Verdict, role?: RoleSummary): ReactNode;
  /** In the bar of the gaps (« Aligner… »). */ align?(detail: SpecDetail, gaps: Gap[], checked: Verdict): ReactNode;
}

export interface SpecsViewProps {
  client: DaemonClient; machines: readonly MachineState[]; machine: string; view: OpenRigView; prefs: DaemonPrefs; sessions: readonly Session[];
  /** The machine's roles: « Rôles », the agents' pages, and what a member's card says of its role. */ roles?: RolesData;
  /** A role to open, seen from a seat (`rig/logicalId`) when there is one: a link to it from elsewhere. */ link?: { role: string; seat?: string };
  /** The team whose spec to show: a link to it from « Topologie ». */ team?: TeamRef;
  /** The link was followed: whoever gave it forgets it, so that the same one works again. */ onLinked?(): void;
  /** Where an older Ledge's roles send to. */ dispatch?(action: NavAction): void;
  slots?: SpecSlots;
  /** Something was changed from here (a spec, the team): each new `n` reads it all again, and `id` is the spec to show once it is listed. */
  show?: { id?: string; n: number };
}

const NO_ROLES: readonly RoleSummary[] = [];
/** `entry`: the spec it was opened from, kept with it. */
interface OpenRole { machine: string; from: 'agent' | 'roles'; entry: SpecEntry; role: RoleSummary; part?: RolePart; seat?: string }

/** « Spécifications » (#164; docs/mockups/ledge-openrig-screens-complete.html `spec`): the machine's team specs, and what one holds
 *  beside the team that runs from it. */
export function SpecsView({ client, machines, machine, view, prefs, sessions, roles: library, link, team: linkedTeam, onLinked, dispatch, slots = {}, show }: SpecsViewProps): JSX.Element {
  const { t } = useI18n();
  const page = t.ide.openrigPage, c = page.specs;
  const shown = machines.find(m => m.id === machine), label = shown?.label ?? machine;
  // Native Windows has no OpenRig: nothing is asked of it.
  const windows = onWindows(shown?.daemon);
  const root = useRef<HTMLElement>(null);
  const onScreen = useOnScreen(root);

  const daemon = view.state?.daemon.state;
  const running = daemon === undefined ? null : daemon === 'running';
  const { list, error, reload } = useSpecList(client, shown && !windows ? machine : null, onScreen, running);
  const offline = error === 'offline' || view.error === 'offline';
  // What a machine that no longer answers was running is not what it runs.
  const state = offline ? null : view.state;
  const installed = state?.installed !== false, ready = !!state && installed && running === true;

  // The spec on show stays when the list grows; when its file is gone, the first one takes its place.
  const [picked, setPicked] = useState<{ machine: string; id: string } | null>(null);
  const [tab, setTab] = useState<TabId>('composition');
  const roles = library && library.status === 'ready' && !library.error ? library.roles : NO_ROLES;
  // A role the list of specs does not have is listed too, under an id of the screen's own.
  const listed: SpecEntry[] = [...list?.specs ?? [], ...(list ? rolesLeft(list.specs, roles) : []).map((r): SpecEntry => ({ id: `role:${r.id}`, name: r.name, group: 'agent', path: r.path }))];
  // A role's whole page, and the spec « Retour » goes to: it stays while it is open, whatever the list or the roles become meanwhile.
  const [open, setOpen] = useState<OpenRole | null>(null);
  const onRole = open?.machine === machine ? open : null;
  const entry = (picked?.machine === machine ? listed.find(s => s.id === picked.id) : undefined) ?? onRole?.entry ?? groupSpecs(listed)[0]?.specs[0] ?? null;
  const id = entry?.id ?? null;
  useEffect(() => { if (id !== null) setPicked(p => (p?.machine === machine && p.id === id ? p : { machine, id })); }, [machine, id]);

  const maybe = entry?.group === 'agent' ? agentRoles(entry, listed, roles) : [], lone = !!id?.startsWith('role:');
  // Of several roles of one name, the one the person says it is.
  const [chosen, setChosen] = useState<{ at: string; role: string } | null>(null), [member, setMember] = useState<{ at: string; id: string } | null>(null);
  const at = `${machine} ${id}`, role = maybe.length === 1 ? maybe[0] : maybe.find(r => chosen?.at === at && r.id === chosen.role);

  // A changed role.md is asked about before anything here leaves its page.
  const dirt = useRef<RoleDirt | null>(null), [leaving, setLeaving] = useState<{ then(): void } | null>(null);
  const onDirt = useCallback((d: RoleDirt | null) => { dirt.current = d; }, []);
  const leave = (then: () => void) => { const go = () => { setOpen(null); then(); }; if (onRole && dirt.current) setLeaving({ then: go }); else go(); };
  const pick = (next: string) => { setAwaited(null); setMissing(null); if (next !== id || onRole) leave(() => setPicked({ machine, id: next })); };
  const showRole = (from: OpenRole['from'], of: RoleSummary, part?: RolePart, seat?: string) => { if (entry) setOpen({ machine, from, entry, role: of, ...(part ? { part } : {}), ...(seat ? { seat } : {}) }); };

  // A link opens its role once, when both the list and the roles are there.
  const target = link && list ? roles.find(r => r.id === link.role) : undefined;
  const to = target && listed.find(s => s.group === 'agent' && agentRoles(s, listed, roles).includes(target));
  const linked = to && target ? `${machine} ${to.id} ${target.id} ${link?.seat ?? ''}` : null, followed = useRef<string | null>(null);
  useEffect(() => {
    if (!link) followed.current = null;
    if (!link || !to || !target || linked === followed.current) return;
    followed.current = linked;
    const { seat } = link;
    leave(() => { setPicked({ machine, id: to.id }); setChosen({ at: `${machine} ${to.id}`, role: target.id }); setOpen({ machine, from: 'agent', entry: to, role: target, ...(seat ? { seat } : {}) }); });
    onLinked?.();
  }, [link, linked]); // eslint-disable-line react-hooks/exhaustive-deps

  // A link to a team's spec likewise, when both the list and what OpenRig says of the team's file are there. An older Ledge has no list to
  // look in, and its own bar says so.
  const [missing, setMissing] = useState<{ machine: string; rig: string } | null>(null), sought = useRef<TeamRef | null>(null);
  const teamKnown = error === 'outdated' || (list !== null && (view.state !== null || view.error !== undefined));
  useEffect(() => {
    if (!linkedTeam || !teamKnown || sought.current === linkedTeam) return;
    sought.current = linkedTeam;
    const spec = specOfRig(list?.specs ?? [], view.state, linkedTeam.rig, linkedTeam.id);
    if (spec) leave(() => { setAwaited(null); setMissing(null); setPicked({ machine, id: spec.id }); setTab('composition'); });
    else if (list) setMissing({ machine, rig: linkedTeam.rig });
    onLinked?.();
  }, [linkedTeam, teamKnown]); // eslint-disable-line react-hooks/exhaustive-deps

  // The roles and their files are read once: again with the screen back on show, « Réessayer », OpenRig back, or an agent they do not
  // have (one just added).
  const [refreshed, setRefreshed] = useState(0), reloadRoles = library?.reload;
  const readRoles = useCallback(() => { forgetRoleFiles(); reloadRoles?.(); setRefreshed(n => n + 1); }, [reloadRoles]);
  const shownBefore = useRef(onScreen);
  useEffect(() => { if (onScreen && !shownBefore.current) readRoles(); shownBefore.current = onScreen; }, [onScreen, readRoles]);
  const stoppedRoles = library?.error === 'daemon_stopped', unknownAgent = library?.status === 'ready' && !library.error && entry?.group === 'agent' && maybe.length === 0 ? id : null;
  useEffect(() => { if (stoppedRoles && running === true) reloadRoles?.(); }, [stoppedRoles, running, reloadRoles]);
  useEffect(() => { if (unknownAgent !== null) reloadRoles?.(); }, [unknownAgent, reloadRoles]);

  const asking = onScreen && !offline && error !== 'outdated';
  const read = useSpecReading(client, machine, lone ? null : entry, asking, ready, show?.n);
  const { detail } = read;
  // The list says what the file was when it was listed: it is read again once the file is gone, or is now named, broken or mended.
  const gone = read.error === 'unknown_spec';
  const now = detail ? `${detail.entry.name} ${detail.entry.unreadable ? 'broken' : ''}` : null;
  const then = entry ? `${entry.name} ${entry.unreadable ? 'broken' : ''}` : null;
  const listedAs = useRef(then);
  useEffect(() => { listedAs.current = then; });
  useEffect(() => { if (gone || (now !== null && now !== listedAs.current)) reload(); }, [gone, now, id, reload]);

  const team = entry ? teamOf(entry, state) : null;
  const perms = useRigPermissions(client, shown && detail && team?.rig ? machine : null, team?.rig?.name ?? null);
  const reloadPerms = perms.reload, seen = useRef(onScreen);
  useEffect(() => { if (onScreen && !seen.current) reloadPerms(); seen.current = onScreen; }, [onScreen, reloadPerms]);

  // What was changed from here is read again. The new spec waits to be listed; another one picked meanwhile is what is wanted.
  const lastShow = useRef(show?.n), [awaited, setAwaited] = useState<{ machine: string; id: string } | null>(null);
  useEffect(() => {
    if (!show || show.n === lastShow.current) return;
    lastShow.current = show.n;
    if (show.id !== undefined) setAwaited({ machine, id: show.id });
    reload(); readRoles(); reloadPerms();
  }, [show, machine, reload, readRoles, reloadPerms]);
  const arrived = awaited?.machine === machine && listed.some(s => s.id === awaited.id) ? awaited.id : null;
  useEffect(() => {
    if (arrived === null) return;
    setAwaited(null);
    leave(() => { setPicked({ machine, id: arrived }); setTab('composition'); });
  }, [arrived]); // eslint-disable-line react-hooks/exhaustive-deps
  const plan = usePlan(client, machine, detail);
  const done = detail ? plan.done ?? recordedPlan(detail) : null, checked: Verdict = detail ? verdictOf(detail.entry, read.valid, done) : 'unknown';

  const pending = view.pending !== null && view.pending !== undefined;
  const start = <button type="button" className="ide-orp-btn pri" disabled={pending} onClick={() => view.act(prefAction(DAEMON, 'start', prefs))}>{c.start}</button>;
  const retry = () => { if (shown?.ready !== true) client.fleet?.retry(machine); view.refresh(); reload(); readRoles(); };
  const retryButton = <button type="button" className="ide-orp-btn" onClick={retry}>{c.retry}</button>;

  const empty = (title: string, text: ReactNode, action?: ReactNode) => <div className="spc-pane"><div className="inf-empty"><b>{title}</b>{text && <p>{text}</p>}{action}</div></div>;
  const frame = (body: ReactNode) => <section ref={root} className="ide-orp-body s-specs" role="region" aria-label={c.title}>{body}</section>;

  if (!shown) return frame(<p className="ide-orp-note" role="status">{page.unknownMachine}</p>);
  if (windows) return frame(empty(page.infra.absentTitle(label), page.infra.absentText));
  // The roles alone, as the former page showed them: what there is to show when the specs cannot be.
  const oldRoles = library && <div className="spc-old or-page ide-orp-roles"><OldRoles key={machine} client={client} machine={machine} label={label} roles={library} refreshed={refreshed} {...(link ? { link } : {})} {...(onLinked ? { onLinked } : {})} {...(dispatch ? { dispatch } : {})} /></div>;
  if (error === 'outdated') return frame(<><div className="inf-bar" role="status"><span><b>{page.infra.outdatedTitle(label)}</b> {c.outdatedText}</span></div>{oldRoles}</>);
  const bar = offline ? <div className="inf-bar" role="status"><i className="ide-orp-dot off" aria-hidden="true" /><span><b>{page.infra.offlineTitle(label)}</b> {list ? c.offlineText : c.offlineUnread}</span>{retryButton}</div>
    : error === 'failed' ? <div className="inf-bar" role="status"><span><b>{c.failedTitle(label)}</b>{list && ` ${c.offlineText}`}</span>{retryButton}</div> : null;
  if (!list) return frame(bar ? <>{bar}{error === 'failed' && !offline && oldRoles}</> : <p className="ide-orp-note" role="status">{c.loading}</p>);

  const whole = list.library === 'ok' && !list.unread?.length;
  const stopped = !!state && installed && running === false;
  return frame(
    <>
      {bar}
      {missing?.machine === machine && <div className="inf-bar" role="status"><span>{c.noTeamSpec(missing.rig)}</span></div>}
      <div className="spc">
        <SpecList list={{ ...list, specs: listed }} current={id} onPick={s => pick(s.id)} runs={s => !!teamOf(s, state)?.rig} installed={installed} action={slots.list} />
        {entry ? <section className="spc-pane spc-main" role="region" aria-label={entry.name}>{main(entry)}</section>
          : whole ? empty(c.emptyTitle, c.emptyText) : empty(c.nothingTitle, '', stopped ? start : undefined)}
      </div>
      {leaving && <Dialog title={`${t.routines.dirty} · role.md`} doc={root.current?.ownerDocument ?? document} keepFocus={() => false} onClose={() => setLeaving(null)}>
        <div className="inf-dlg"><div className="inf-dlg-f">
          <Button variant="primary" onClick={() => { setLeaving(null); void dirt.current?.save().then(ok => { if (ok) leaving.then(); }); }}>{t.routines.closeSave}</Button>
          <Button onClick={() => { dirt.current?.discard(); setLeaving(null); leaving.then(); }}>{t.routines.closeDiscard}</Button>
          <Button autoFocus onClick={() => setLeaving(null)}>{t.routines.cancel}</Button>
        </div></div>
      </Dialog>}
    </>
  );

  function main(entry: SpecEntry): JSX.Element {
    const about = detail?.entry ?? entry;
    const source = about.group === 'repo' ? c.source.repo(about.project ?? '', repoFile(about.path)) : about.group === 'builtin' ? c.source.builtin
      : about.group === 'ledge' ? c.source.ledge : about.group === 'agent' ? isShipped(about.path) ? c.source.agentShipped : c.source.agent(tilde(about.path)) : sourceDir(about.path);
    const lost = gone ? <div className="inf-bar" role="status"><span>{c.gone}</span></div>
      : read.error && read.error !== 'offline' ? <div className={cls('inf-bar', !detail && 'bad')} role="status"><span><b>{c.readFailed}</b> {detail ? c.readOld : c.readAgain}</span></div> : null;
    return (
      <>
        <div className="spc-head"><h3 title={about.name}>{about.name}</h3><span className="inf-pill spc-src" title={about.path}>{source}</span><span className="ide-orp-sp" />{slots.head?.(about, detail, checked, role)}</div>
        {onRole ? onRole.from === 'roles' && detail && tabBar('roles')
          : detail && !about.unreadable && about.group !== 'agent' ? tabs(detail, lost)
          : role && !about.unreadable ? <div className="spc-body">{lost}{agent(role)}</div>
          : <div className="spc-body">{lost}{!detail ? !lost && !offline && <p className="spc-note" role="status">{c.reading}</p>
            : about.unreadable ? <Broken entry={about} yaml={detail.yaml} /> : <>
              {library && <RolesUnread roles={library} />}
              {maybe.length > 1 && <div className="spc-note">{c.agent.several}<div className="spc-several">{maybe.map(r => <button key={r.id} type="button" className="ide-orp-btn" onClick={() => setChosen({ at, role: r.id })}>{tilde(r.path)}</button>)}</div></div>}
              <Yaml text={detail.yaml} />
            </>}</div>}
        {onRole && <div key="role" className="spc-body"><RolePage key={`${machine} ${onRole.role.id}`} client={client} machine={machine} summary={onRole.role} refreshed={refreshed} onDirt={onDirt} onBack={() => leave(() => {})}
          {...(onRole.part ? { part: onRole.part } : {})} {...(onRole.seat ? { seat: onRole.seat } : {})} {...(library?.openrigVersion ? { openrigVersion: library.openrigVersion } : {})} /></div>}
      </>
    );
  }

  function agent(role: RoleSummary): JSX.Element {
    return <AgentSpec key={`${machine} ${role.id}`} client={client} machine={machine} role={role} refreshed={refreshed} onOpen={() => showRole('agent', role)} specOf={rig => {
      const spec = specOfRig(listed, state, rig);
      return spec ? () => { pick(spec.id); setTab('composition'); } : null;
    }} />;
  }

  function tabBar(on: TabId): JSX.Element {
    const ids: TabId[] = library ? ['composition', 'yaml', 'roles', 'check'] : ['composition', 'yaml', 'check'];
    const go = (x: TabId) => { if (x !== on || onRole) leave(() => setTab(x)); };
    const keys = (e: KeyboardEvent<HTMLElement>) => {
      const i = ids.indexOf(on), to = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? ids.length - 1 : null;
      if (to === null) return;
      e.preventDefault();
      const next = ids[(to + ids.length) % ids.length]!;
      go(next);
      e.currentTarget.querySelector<HTMLElement>(`[data-tab=${next}]`)?.focus();
    };
    return (
      <div className="spc-tabs" role="tablist" aria-label={c.tabsLabel} onKeyDown={keys}>
        {ids.map(x => <button key={x} type="button" role="tab" data-tab={x} aria-selected={x === on} tabIndex={x === on ? 0 : -1} onClick={() => go(x)}>{c.tabs[x]}</button>)}
      </div>
    );
  }

  function tabs(detail: SpecDetail, lost: ReactNode): JSX.Element {
    const on = tab === 'roles' && !library ? 'composition' : tab;
    return (
      <>
        {tabBar(on)}
        <div className="spc-body" role="tabpanel" aria-label={c.tabs[on]}>
          {lost}
          {on === 'composition' ? <>
            {stopped && <div className="inf-bar"><i className="ide-orp-dot off" aria-hidden="true" /><span>{c.stopped}</span>{start}</div>}
            {!installed && <div className="inf-bar"><span>{c.absent}</span><button type="button" className="ide-orp-btn" onClick={() => openUrl(OPENRIG_INSTALL_URL)}>{t.openrig.howToInstall}</button></div>}
            <Composition detail={detail} machine={machine} team={team} sessions={sessions} roles={roles} perms={perms.status === 'ready' && !perms.error ? perms.seats : null} permsFailed={perms.error ? 'all' : perms.seats.some(s => s.error) ? 'some' : null}
              {...(slots.align ? { align: (gaps: Gap[]) => slots.align!(detail, gaps, checked) } : {})} />
          </> : on === 'yaml' ? <Yaml text={detail.yaml} />
            : on === 'roles' ? library && <SpecRoles client={client} machine={machine} detail={detail} team={team} sessions={sessions} roles={library} specs={listed} refreshed={refreshed}
              member={member?.at === at ? member.id : null} onMember={x => setMember({ at, id: x })} onOpen={(r, part, seat) => showRole('roles', r, part, seat)} />
            : <Check detail={detail} team={team} ready={ready} {...(read.valid ? { valid: read.valid } : {})} {...(read.unchecked ? { unchecked: read.unchecked } : {})} done={done} running={plan.running} onRun={plan.run} />}
        </div>
      </>
    );
  }
}

/** The roles of a machine whose Ledge does not know the specs, as the former page showed them. */
function OldRoles({ client, machine, label, roles, refreshed, link, onLinked, dispatch }: { client: DaemonClient; machine: string; label: string; roles: RolesData; refreshed: number; onLinked?(): void; link?: { role: string; seat?: string }; dispatch?(action: NavAction): void }): JSX.Element {
  const [at, setAt] = useState<{ role?: string; seat?: string }>(link ?? {});
  useEffect(() => { if (link) { setAt(link); onLinked?.(); } }, [link?.role, link?.seat]); // eslint-disable-line react-hooks/exhaustive-deps
  return <RolesView client={client} machine={machine} machineLabel={label} roles={roles} refreshed={refreshed} {...(at.role !== undefined ? { roleId: at.role } : {})} {...(at.seat !== undefined ? { seat: at.seat } : {})}
    dispatch={a => { if (a.type === 'openrig' && a.section === 'specs') setAt({ ...(a.role ? { role: a.role } : {}), ...(a.seat ? { seat: a.seat } : {}) }); else dispatch?.(a); }} />;
}
