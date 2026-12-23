import { useEffect, useRef, useState } from 'react';
import type { DaemonClient } from '@ledge/fleet';
import type { RolesView as RolesData } from '@ledge/fleet/openrig';
import type { RoleSummary } from '@ledge/protocol';
import { useI18n } from '../../i18n/lang';
import type { NavAction } from '../../nav/state';
import { cls } from '../../shell/cls';
import { Seg } from './bits';
import { groupRoles, ROLE_FILTERS, type RoleFilter } from './model';
import { Loading, RoleDetailView } from './RoleDetailView';

/**
 * OpenRig › Rôles (docs/mockups/ledge-openrig-roles.html): the machine's roles on the left, the one chosen on the right,
 * seen from its spec or from one of its seats. Read-only: copying is the only action, but for the coordinator's role (#163), whose
 * role.md the person edits here (the daemon writes it, at the one path it allows).
 */
export function RolesView({ client, machine, machineLabel, roles, roleId, seat, refreshed = 0, dispatch }: { client: DaemonClient; machine: string; machineLabel: string; roles: RolesData; roleId?: string; seat?: string; /** Bumped by « Actualiser »: the open role is read again. */ refreshed?: number; dispatch: (a: NavAction) => void }) {
  const { t } = useI18n();
  const r = t.openrig.roles;
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<RoleFilter>('all');
  // « Livrés avec OpenRig »: folded unless the open role is one of them or the filter is OpenRig, until the person chooses.
  // A search unfolds it (its results would hide), and clearing the search brings back that choice.
  const [fold, setFold] = useState<boolean | null>(null);
  const [searchFold, setSearchFold] = useState<boolean | null>(null);
  useEffect(() => { if (!query.trim()) setSearchFold(null); }, [query]);
  const search = useRef<HTMLInputElement>(null);
  // Ctrl F searches the roles while the view is shown.
  useEffect(() => {
    const on = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') { e.preventDefault(); search.current?.focus(); search.current?.select(); } };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, []);
  const error = roles.error;
  if (roles.status === 'loading' || roles.status === 'idle') return <Loading label={r.loading} />;
  if (error === 'daemon_stopped') return (
    <div className="orr-state"><h4><span className="or-dot" />{r.daemonStoppedT(machineLabel)}</h4><p>{r.daemonStopped}</p><div className="orr-acts"><button type="button" className="orr-btn" onClick={() => dispatch({ type: 'openrig', section: 'topology' })}>{r.goTopology}</button></div></div>
  );
  if (error === 'outdated') return <div className="orr-state"><p>{r.outdated}</p></div>;
  if (error === 'offline') return <div className="orr-state"><p>{t.openrig.offline}</p></div>;
  if (error === 'not_installed') return <div className="orr-state"><p>{t.openrig.notInstalled}</p></div>;
  if (error) return <div className="orr-state"><p>{r.failed(error)}</p></div>;

  const { mine, builtin } = groupRoles(roles.roles, filter, query);
  const shown = [...mine, ...builtin];
  const current = roles.roles.find(x => x.id === roleId) ?? mine[0] ?? builtin[0] ?? roles.roles[0];
  const searching = query.trim() !== '';
  const biOpen = searching ? searchFold ?? true : fold ?? (filter === 'builtin' || current?.source === 'builtin');
  const open = (x: RoleSummary) => dispatch({ type: 'openrig', section: 'specs', role: x.id });
  const listKeys = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const opts = [...e.currentTarget.querySelectorAll<HTMLElement>('[role=option]')];
    const i = opts.indexOf(document.activeElement as HTMLElement);
    const n = opts[Math.max(0, Math.min(opts.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))];
    if (n) { n.focus(); e.preventDefault(); }
  };
  const item = (x: RoleSummary) => (
    <button key={x.id} type="button" role="option" aria-selected={x.id === current?.id} className={cls('orr-item', x.importOnly && 'orr-res')} onClick={() => open(x)}>
      <span className="orr-nm">{x.name}</span>
      <span className="orr-ct">{x.importOnly ? r.importOnly : x.seats > 0 ? <><span className={cls('or-dot', x.running > 0 && 'or-ok')} />{r.seats(x.seats)}</> : x.runtime === 'codex' ? 'Codex' : x.runtime === 'claude-code' ? 'Claude Code' : x.runtime ?? ''}</span>
      {x.description && <span className="orr-sm">{x.description}</span>}
    </button>
  );
  return (
    <div className="orr-rp">
      <div className="orr-list">
        <div className="orr-lhead">
          <label className="orr-search"><span aria-hidden>⌕</span><input ref={search} value={query} onChange={e => setQuery(e.target.value)} placeholder={r.searchPh} aria-label={r.searchLabel} onKeyDown={e => { if (e.key === 'Escape' && query) { e.stopPropagation(); setQuery(''); } }} /><kbd>Ctrl F</kbd></label>
          <Seg label={r.filterLabel} value={filter} options={ROLE_FILTERS.map(f => ({ value: f, label: r.filters[f] }))} onChange={setFilter} />
        </div>
        <div className="orr-lbody" role="listbox" aria-label={r.listLabel} onKeyDown={listKeys}>
          {shown.length === 0 && query.trim() ? (
            <div className="orr-noresult" role="status"><h4>{r.noResultsT(query.trim())}</h4><p>{r.noResults}</p><button type="button" className="orr-btn" onClick={() => setQuery('')}>{r.clear}</button></div>
          ) : roles.roles.length === 0 ? <div className="orr-noresult" role="status"><h4>{r.noneT}</h4><p>{r.none}</p></div> : null}
          {mine.length > 0 && <>
            <div className="orr-grp"><b>{r.groupMine}</b>{mine.length}<span className="mono">{commonDir(mine)}</span></div>
            {mine.map(item)}
          </>}
          {builtin.length > 0 && <>
            <button type="button" className="orr-grp orr-grpbtn" aria-expanded={biOpen} onClick={() => (searching ? setSearchFold(!biOpen) : setFold(!biOpen))}><span className="orr-chev" aria-hidden>{biOpen ? '▾' : '▸'}</span><b>{r.groupBuiltin}</b>{builtin.length}{roles.openrigVersion && <span className="mono">@openrig/cli {roles.openrigVersion}</span>}</button>
            {biOpen && builtin.map(item)}
          </>}
        </div>
      </div>
      <div className="orr-detail">
        {current ? <RoleDetailView key={`${machine}\u0000${current.id}`} client={client} machine={machine} summary={current} seat={seat} refreshed={refreshed} openrigVersion={roles.openrigVersion}
          onSeat={s => dispatch({ type: 'openrig', section: 'specs', role: current.id, ...(s ? { seat: s } : {}) })} /> : null}
      </div>
    </div>
  );
}

/** The library folder its roles share, shown as `~/.openrig/specs`. */
function commonDir(roles: readonly RoleSummary[]): string {
  const dirs = roles.map(x => x.path.replace(/\/agents\/.*$/, ''));
  const d = dirs.every(x => x === dirs[0]) ? dirs[0]! : '';
  return d.replace(/^\/home\/[^/]+/, '~').replace(/\/openrig$/, '');
}
