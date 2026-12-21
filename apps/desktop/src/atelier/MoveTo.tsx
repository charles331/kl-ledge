import { Fragment, type JSX } from 'react';
import type { Project, Session } from '@ledge/protocol';
import { Button } from '@ledge/ui/ui/Button';
import { Icon, ICONS } from '@ledge/ui/ui/icons';
import { useI18n } from '../i18n/lang';
import type { NavAction } from '../nav/state';
import { Menu, MenuItem } from '../shell/Menu';
import { folderOf, type Filing } from './filing';
import { ProjectMark } from '../fleet/ProjectMark';

/** « Ranger dans… » (assign-wrap): the projects, each with its repositories' folder names and a « …avec son dossier » line (#127), then « Nouveau projet… » from this
 *  session's folder. A choice goes to `filing.file`. Shared by the atelier's « Sans projet » cards and the List's rows. */
export function MoveTo({ session: s, projects, filing, dispatch, open, onOpenChange, className, flip }: { session: Session; projects: readonly Project[]; filing: Filing; dispatch: (a: NavAction) => void; open: boolean; onOpenChange(open: boolean): void; className: string; flip?: boolean }): JSX.Element {
  const { t } = useI18n();
  return (
    <Menu open={open} onOpenChange={onOpenChange} label={t.filing.moveTo} className={className} menuClassName="assign-menu" flip={flip}
      trigger={tr => (
        <Button variant="outline" size="sm" {...tr}>
          <Icon d={ICONS.folder.d} size={13} />{t.filing.moveTo}
        </Button>
      )}>
      {/* Issue #127: a project takes this session alone; its second line takes the session's folder too (a rule). */}
      {/* #160 follow-up: another machine's project takes only its own sessions, with its mark; « …avec son dossier » only where a
          rule of this PC's can file the session (canFileWithFolder). */}
      {projects.filter(p => filing.canFile(s, p.id)).map(p => (
        <Fragment key={p.id}>
          <MenuItem onSelect={() => filing.file(s, p.id)}>
            {p.name}<ProjectMark id={p.id} /><small>{p.repos.map(r => folderOf(r.path)).join(' · ')}</small>
          </MenuItem>
          {filing.canFileWithFolder(s, p.id) && <MenuItem className="with-folder" aria-label={t.filing.withFolder(p.name)} title={t.filing.withFolderHint} onSelect={() => filing.file(s, p.id, { folder: true })}>
            {t.filing.withFolderShort}
          </MenuItem>}
        </Fragment>
      ))}
      <MenuItem className="assign-new" onSelect={() => dispatch({ type: 'modal', modal: { kind: 'project', file: s.id } })}>
        <span><Icon d={ICONS.plus.d} size={12} />{t.filing.newProject}</span>
        <small>{t.filing.from(s.cwd)}</small>
      </MenuItem>
    </Menu>
  );
}
