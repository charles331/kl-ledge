import { useEffect, useRef, useState, type JSX, type KeyboardEvent, type ReactNode } from 'react';
import type { DaemonClient, MachineState } from '@ledge/fleet';
import { useRigPermissions, type OpenRigView } from '@ledge/fleet/openrig';
import type { RoleSummary, Session, SpecDetail, SpecEntry } from '@ledge/protocol';
import { useI18n } from '../../../i18n/lang';
import { OPENRIG_INSTALL_URL } from '../../../openrig/OpenRigPage';
import { tilde } from '../../../openrig/roles/model';
import { openUrl } from '../../../tauri/bridge';
import { cls } from '../../../shell/cls';
import { useOnScreen } from '../onScreen';
import { DAEMON, prefAction, type DaemonPrefs } from '../prefs';
import { Check } from './Check';
import { Composition } from './Composition';
import { groupSpecs, recordedPlan, isShipped, repoFile, sourceDir, teamOf, verdictOf, type Gap, type Verdict } from './model';
import { usePlan, useSpecList, useSpecReading } from './reading';
import { SpecList } from './SpecList';
import { Broken, Yaml } from './Yaml';
import '../../../styles/ide-openrig-infra.css';
import '../../../styles/ide-openrig-specs.css';

type TabId = 'composition' | 'yaml' | 'roles' | 'check';

/** What the next tasks put in the screen, with what OpenRig says of the file as it is now (`checked`): its buttons, « Rôles », an agent's own page, and what an older Ledge shows instead. */
export interface SpecSlots {
  /** Beside « Specs » (« + Nouvelle »). */ list?: ReactNode;
  /** Beside the spec's name (« Dupliquer… », « Lancer… »); no detail when it was not read. */ head?(entry: SpecEntry, detail: SpecDetail | null, checked: Verdict): ReactNode;
  /** In the bar of the gaps (« Aligner… »). */ align?(detail: SpecDetail, gaps: Gap[], checked: Verdict): ReactNode;
  roles?(detail: SpecDetail): ReactNode;
  agent?(detail: SpecDetail): ReactNode;
  outdated?: ReactNode;
}

export interface SpecsViewProps {
  client: DaemonClient; machines: readonly MachineState[]; machine: string; view: OpenRigView; prefs: DaemonPrefs; sessions: readonly Session[];
  /** The machine's roles, when they were read: a member's card says what its role does. */ roles?: readonly RoleSummary[];
  slots?: SpecSlots;
}

const NO_ROLES: readonly RoleSummary[] = [];

/** « Spécifications » (#164; docs/mockups/ledge-openrig-screens-complete.html `spec`): the machine's team specs, and what one holds
 *  beside the team that runs from it. */
export function SpecsView({ client, machines, machine, view, prefs, sessions, roles = NO_ROLES, slots = {} }: SpecsViewProps): JSX.Element {
  const { t } = useI18n();
  const page = t.ide.openrigPage, c = page.specs;
  const shown = machines.find(m => m.id === machine), label = shown?.label ?? machine;
  const root = useRef<HTMLElement>(null);
  const onScreen = useOnScreen(root);

  const daemon = view.state?.daemon.state;
  const running = daemon === undefined ? null : daemon === 'running';
  const { list, error, reload } = useSpecList(client, shown ? machine : null, onScreen, running);
  const offline = error === 'offline' || view.error === 'offline';
  // What a machine that no longer answers was running is not what it runs.
  const state = offline ? null : view.state;
  const installed = state?.installed !== false, ready = !!state && installed && running === true;

  // The spec on show stays when the list grows; when its file is gone, the first one takes its place.
  const [picked, setPicked] = useState<{ machine: string; id: string } | null>(null);
  const [tab, setTab] = useState<TabId>('composition');
  const listed = list?.specs ?? [];
  const entry = (picked?.machine === machine ? listed.find(s => s.id === picked.id) : undefined) ?? groupSpecs(listed)[0]?.specs[0] ?? null;
  const id = entry?.id ?? null;
  useEffect(() => { if (id !== null) setPicked(p => (p?.machine === machine && p.id === id ? p : { machine, id })); }, [machine, id]);

  const asking = onScreen && !offline && error !== 'outdated';
  const read = useSpecReading(client, machine, entry, asking, ready);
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
  const plan = usePlan(client, machine, detail);
  const done = detail ? plan.done ?? recordedPlan(detail) : null, checked: Verdict = detail ? verdictOf(detail.entry, read.valid, done) : 'unknown';

  const pending = view.pending !== null && view.pending !== undefined;
  const start = <button type="button" className="ide-orp-btn pri" disabled={pending} onClick={() => view.act(prefAction(DAEMON, 'start', prefs))}>{c.start}</button>;
  const retry = () => { if (shown?.ready !== true) client.fleet?.retry(machine); view.refresh(); reload(); };
  const retryButton = <button type="button" className="ide-orp-btn" onClick={retry}>{c.retry}</button>;

  const empty = (title: string, text: ReactNode, action?: ReactNode) => <div className="spc-pane"><div className="inf-empty"><b>{title}</b>{text && <p>{text}</p>}{action}</div></div>;
  const frame = (body: ReactNode) => <section ref={root} className="ide-orp-body s-specs" role="region" aria-label={c.title}>{body}</section>;

  if (!shown) return frame(<p className="ide-orp-note" role="status">{page.unknownMachine}</p>);
  if (error === 'outdated') return frame(
    <><div className="inf-bar" role="status"><span><b>{page.infra.outdatedTitle(label)}</b> {c.outdatedText}</span></div>{slots.outdated && <div className="spc-old">{slots.outdated}</div>}</>
  );
  const bar = offline ? <div className="inf-bar" role="status"><i className="ide-orp-dot off" aria-hidden="true" /><span><b>{page.infra.offlineTitle(label)}</b> {list ? c.offlineText : c.offlineUnread}</span>{retryButton}</div>
    : error === 'failed' ? <div className="inf-bar" role="status"><span><b>{c.failedTitle(label)}</b>{list && ` ${c.offlineText}`}</span>{retryButton}</div> : null;
  if (!list) return frame(bar ?? <p className="ide-orp-note" role="status">{c.loading}</p>);

  const whole = list.library === 'ok' && !list.unread?.length;
  const stopped = !!state && installed && running === false;
  return frame(
    <>
      {bar}
      <div className="spc">
        <SpecList list={list} current={id} onPick={s => setPicked({ machine, id: s.id })} runs={s => !!teamOf(s, state)?.rig} installed={installed} action={slots.list} />
        {entry ? <section className="spc-pane spc-main" role="region" aria-label={entry.name}>{main(entry)}</section>
          : whole ? empty(c.emptyTitle, c.emptyText) : empty(c.nothingTitle, '', stopped ? start : undefined)}
      </div>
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
        <div className="spc-head"><h3 title={about.name}>{about.name}</h3><span className="inf-pill spc-src" title={about.path}>{source}</span><span className="ide-orp-sp" />{slots.head?.(about, detail, checked)}</div>
        {detail && !about.unreadable && about.group !== 'agent' ? tabs(detail, lost)
          : <div className="spc-body">{lost}{!detail ? !lost && !offline && <p className="spc-note" role="status">{c.reading}</p>
            : about.unreadable ? <Broken entry={about} yaml={detail.yaml} /> : slots.agent?.(detail) ?? <Yaml text={detail.yaml} />}</div>}
      </>
    );
  }

  function tabs(detail: SpecDetail, lost: ReactNode): JSX.Element {
    const ids: TabId[] = slots.roles ? ['composition', 'yaml', 'roles', 'check'] : ['composition', 'yaml', 'check'];
    const on = ids.includes(tab) ? tab : 'composition';
    const keys = (e: KeyboardEvent<HTMLElement>) => {
      const i = ids.indexOf(on), to = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? ids.length - 1 : null;
      if (to === null) return;
      e.preventDefault();
      const next = ids[(to + ids.length) % ids.length]!;
      setTab(next);
      e.currentTarget.querySelector<HTMLElement>(`[data-tab=${next}]`)?.focus();
    };
    return (
      <>
        <div className="spc-tabs" role="tablist" aria-label={c.tabsLabel} onKeyDown={keys}>
          {ids.map(x => <button key={x} type="button" role="tab" data-tab={x} aria-selected={x === on} tabIndex={x === on ? 0 : -1} onClick={() => setTab(x)}>{c.tabs[x]}</button>)}
        </div>
        <div className="spc-body" role="tabpanel" aria-label={c.tabs[on]}>
          {lost}
          {on === 'composition' ? <>
            {stopped && <div className="inf-bar"><i className="ide-orp-dot off" aria-hidden="true" /><span>{c.stopped}</span>{start}</div>}
            {!installed && <div className="inf-bar"><span>{c.absent}</span><button type="button" className="ide-orp-btn" onClick={() => openUrl(OPENRIG_INSTALL_URL)}>{t.openrig.howToInstall}</button></div>}
            <Composition detail={detail} machine={machine} team={team} sessions={sessions} roles={roles} perms={perms.status === 'ready' && !perms.error ? perms.seats : null} permsFailed={perms.error ? 'all' : perms.seats.some(s => s.error) ? 'some' : null}
              {...(slots.align ? { align: (gaps: Gap[]) => slots.align!(detail, gaps, checked) } : {})} />
          </> : on === 'yaml' ? <Yaml text={detail.yaml} />
            : on === 'roles' ? slots.roles?.(detail)
            : <Check detail={detail} team={team} ready={ready} {...(read.valid ? { valid: read.valid } : {})} {...(read.unchecked ? { unchecked: read.unchecked } : {})} done={done} running={plan.running} onRun={plan.run} />}
        </div>
      </>
    );
  }
}
