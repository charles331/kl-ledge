import { useContext, type JSX } from 'react';
import type { Mockup } from '@ledge/protocol';
import { useI18n } from '../i18n/lang';
import type { Tab } from '../workspace/model';
import { MockupsContext, useMockupActions } from './actions';
import type { MockupOrigin } from './model';
import { MockupRow } from './MockupRow';
import { openMockup } from './open';

export interface MockupsListProps {
  origin: MockupOrigin; items: readonly Mockup[]; more: number;
  /** « Voir toutes »: the project's mockups, all of them. */
  onAll(): void;
  /** The tab the list is in (the IDE's list tab): the preview opens in its group. */
  from?: Tab;
  /** The mockup the preview shows, lit. */
  current?: string;
  /** The machine the list comes from, when it is not this PC: its mockups have no URL and say « sur {machine} ». */
  machine?: string;
}

/** A session's mockups (card 2): « De cette session », then « Du projet · docs/mockups/ · les plus récentes » with « Voir toutes ». A click
 *  opens the preview; on hover, « Navigateur » and « Copier le chemin ». */
export function MockupsList({ origin, items, more, onAll, from, current, machine }: MockupsListProps): JSX.Element {
  const c = useI18n().t.mockups;
  const { store } = useContext(MockupsContext);
  const act = useMockupActions(machine !== undefined);
  const mine = items.filter(m => m.source === 'session'), project = items.filter(m => m.source !== 'session');
  const row = (m: Mockup) => (
    <MockupRow key={m.path} mockup={m} selected={m.path === current} onOpen={() => { if (store) openMockup(store, origin, m, items, from); }}
      onBrowser={() => void act.browser(m)} onCopy={() => act.copy(m)} {...(machine ? { machine } : {})} />
  );
  return (
    <div className="mk-list" role="list" aria-label={c.tab}>
      {mine.length > 0 && <><div className="mk-h">{c.fromSession}</div>{mine.map(row)}</>}
      {project.length > 0 && <><div className="mk-h">{c.fromProject} <span className="mk-h-note">· {c.recent}</span></div>{project.map(row)}</>}
      {more > 0 && <button type="button" className="mk-all" onClick={onAll}>{c.seeAll}</button>}
    </div>
  );
}
