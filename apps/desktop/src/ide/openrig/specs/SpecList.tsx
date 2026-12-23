import type { JSX, ReactNode } from 'react';
import type { SpecEntry, SpecList as Specs } from '@ledge/protocol';
import { useI18n } from '../../../i18n/lang';
import { cls } from '../../../shell/cls';
import { groupSpecs } from './model';

export interface SpecListProps {
  list: Specs; /** The spec on show. */ current: string | null; onPick(entry: SpecEntry): void;
  runs(entry: SpecEntry): boolean; installed: boolean; /** « + Nouvelle ». */ action?: ReactNode;
}

/** The machine's specs by where they come from, with why some may be missing. */
export function SpecList({ list, current, onPick, runs, installed, action }: SpecListProps): JSX.Element {
  const c = useI18n().t.ide.openrigPage.specs;
  const groups = groupSpecs(list.specs);
  const kind = (s: SpecEntry): string => (s.group === 'repo' ? s.project ?? '' : s.group === 'ledge' ? c.kinds.coordinator : s.group === 'agent' ? c.kinds.agent : c.kinds.rig);
  const item = (s: SpecEntry) => {
    const on = runs(s);
    return (
      <button key={s.id} type="button" className={cls('spc-item', s.id === current && 'on')} aria-current={s.id === current ? 'true' : undefined} title={s.path} onClick={() => onPick(s)}>
        <i className={cls('ide-orp-dot', on ? 'on' : 'off')} aria-hidden="true" />
        <span className="spc-name">{s.name}{on && <span className="visually-hidden">, {c.running}</span>}</span>
        {s.unreadable ? <span className="inf-pill bad">{c.unreadable}</span> : <span className="spc-kind">{kind(s)}</span>}
      </button>
    );
  };
  const repo = groups.find(g => g.group === 'repo');
  const none = repo || list.unread?.length ? null : !list.searchRepos ? c.searchOff : c.noRepo.map((x, i) => (i % 2 ? <code key={i}>{x}</code> : x));
  const library = !installed ? c.libraryAbsent : list.library === 'stopped' ? c.libraryStopped : list.library === 'failed' ? c.libraryFailed : null;
  return (
    <nav className="spc-pane spc-side" aria-label={c.list}>
      <div className="spc-head"><h3>{c.list}</h3><span className="ide-orp-sp" />{action}</div>
      <div className="spc-list">
        <h4>{c.groups.repo}</h4>
        {!!list.unread?.length && <p className="warn" role="status">{c.unread(list.unread.join(', '))}</p>}
        {none && <p>{none}</p>}
        {repo?.specs.map(item)}
        {groups.filter(g => g !== repo).map(g => <div key={g.group}><h4>{c.groups[g.group]}</h4>{g.specs.map(item)}</div>)}
        {library && <p className={cls(installed && list.library === 'failed' && 'warn')}>{library}</p>}
      </div>
    </nav>
  );
}
