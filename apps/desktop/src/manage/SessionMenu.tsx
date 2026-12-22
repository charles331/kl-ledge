import { Fragment, useState, type JSX, type ReactNode } from 'react';
import type { Project, Session } from '@ledge/protocol';
import { Icon, ICONS } from '@ledge/ui/ui/icons';
import { Kbd } from '@ledge/ui/ui/Kbd';
import type { Filing } from '../atelier/filing';
import { useI18n } from '../i18n/lang';
import { machineOf } from '../nav/agents';
import { Menu, MenuItem } from '../shell/Menu';
import { SHELL_ICONS } from '../shell/icons';
import type { SessionActions } from './useSessionActions';
import type { ContextMenuState } from './useContextMenu';
import { useReorderCtl } from '../shell/sidebar/useReorder';
import { SessionName } from '@ledge/ui/ui/SessionName';
import { ProjectMachineTag } from '../shell/sidebar/Tree';
import { isNative } from '../native/state';

/** A session still runs when its machine answers and it has not exited. */
export const isLiveSession = (s: Session): boolean => !s.offline && s.state !== 'exited';
/** A session Ledge can relieve (context handover spec §3.3): one it launched, live, in a pane, not already handing over. */
export const canHandOver = (s: Session): boolean => isStoppable(s) && s.source === 'launcher' && s.tool !== 'omp' && !!s.tmuxSession && !s.archivedAt
  && (!s.handover || s.handover.state === 'failed');
/** Ledge can stop a session only when it launched it and it still runs: one launched outside Ledge (hook_only) is read only, and an
 *  OpenRig seat (`rig`) is stopped by OpenRig. */
export const isStoppable = (s: Session): boolean => isLiveSession(s) && s.source === 'launcher';

/** The IDE's head of the menu (mockup menuHtml() `ctx`): where to open the session, its terminal tab, a seat's message. */
export interface SessionMenuIde {
  openRight(s: Session): void;
  /** The agent's terminal tab beside the focused group (a seat's: its read-only capture, R3). */
  terminal(s: Session): void;
  /** Whether the session has an agent screen to show (a stopped OMP seat has none). */
  hasTerminal(s: Session): boolean;
  /** A seat: its tab, the reply focused (R4). */
  message(s: Session): void;
  /** « Ouvrir dans {éditeur} » (lot 11): the editor the setting names, and opening the session's worktree in it. */
  editor?: { name: string; open(s: Session): void };
}

export interface SessionMenuProps {
  session: Session;
  /** Where the pointer was (a right click), or under the seat's « … »: the menu is fixed there. */
  at: { x: number; y: number };
  actions: SessionActions;
  filing: Filing;
  /** Another machine's project: that machine's label (its mark); null for this PC's. */
  projectMachine?(projectId: string): string | null;
  /** « Ranger dans… » offers these, but the session's own project. */
  projects: readonly Project[];
  current: string | null;
  onOpen(s: Session): void;
  onTerminal(s: Session): void;
  onRename(s: Session): void;
  /** « Passer le relais » (context handover spec §3.3): offered for a session Ledge can ask for its brief. */
  onHandover?(s: Session): void;
  /** The menu closed (a choice, Escape, a click outside): the caller gives the focus back where it came from. */
  onClose(): void;
  /** The IDE switched on: its entries replace « Ouvrir la session » and « Terminal »; switched off, the menu is today's. */
  ide?: SessionMenuIde;
}

/** The menu of one session (manage.tsx's `SessionMenu`), opened from a seat or a card of the atelier: open, terminal, rename, file, end or resume,
 *  archive, delete. A machine whose daemon cannot archive keeps Archiver, Supprimer and Reprendre disabled, with the reason. */
export function SessionMenu({ session: s, at, actions, filing, projects, projectMachine, current, onOpen, onTerminal, onRename, onHandover, onClose, ide }: SessionMenuProps): JSX.Element {
  const { t } = useI18n();
  const m = t.manage.menu;
  const [filingOpen, setFilingOpen] = useState(false);
  const stoppable = isStoppable(s);
  const exited = s.state === 'exited';
  const machine = machineOf(s);
  const outdated = actions.allowed(s.id) ? undefined : t.manage.outdated(machine);
  const item = (label: string, icon: readonly string[], onSelect: () => void, o: { hint?: string; key?: string; danger?: boolean; disabled?: string | true } = {}): JSX.Element => (
    <MenuItem aria-label={label} aria-keyshortcuts={o.key} className={o.danger ? 'danger' : undefined} disabled={o.disabled !== undefined} title={typeof o.disabled === 'string' ? o.disabled : undefined} onSelect={onSelect}>
      <span><Icon d={icon} size={14} />{label}</span>{o.hint && <small aria-hidden="true"><Kbd>{o.hint}</Kbd></small>}
    </MenuItem>
  );
  // Issue #16: the order of the sessions in their group (the tree's), greyed when it would not move.
  const ro = useReorderCtl();
  const note: ReactNode = s.helpers.length > 0 ? <p className="session-menu-note">{m.kids(s.helpers.length, s.name)}</p> : null;
  return (
    <Menu open onOpenChange={o => { if (!o) onClose(); }} label={m.label(s.name)} className="session-menu-wrap" menuClassName="session-menu" at={at} trigger={() => null}>
      <div className="session-menu-head"><strong><SessionName session={s} /></strong><small>{s.topic ?? s.title}</small></div>
      {ide ? (<>
        {item(t.ide.menu.open, ICONS.external.d, () => onOpen(s), { hint: t.ide.menu.openKey })}
        {item(t.ide.menu.openRight, SHELL_ICONS.split, () => ide.openRight(s), { hint: t.ide.menu.openRightKey })}
        <hr />
        {ide.hasTerminal(s) && item(s.rig ? t.ide.menu.capture : t.ide.menu.terminal, SHELL_ICONS.terminal, () => ide.terminal(s))}
        {s.rig && item(t.ide.menu.message, SHELL_ICONS.mail, () => ide.message(s))}
        {/* « Ouvrir dans… » assumes a WSL distribution: absent on Windows without WSL (§7). */}
        {ide.editor && !isNative() && item(t.ide.openIn.menu(ide.editor.name), SHELL_ICONS.detach, () => ide.editor!.open(s))}
      </>) : item(m.open, ICONS.external.d, () => onOpen(s), { hint: '↵' })}
      {/* The IDE has one terminal entry, as in the mockup: « Son terminal » above stands for lot 2's « Terminal ». */}
      {!ide && item(m.terminal, SHELL_ICONS.terminal, () => onTerminal(s), { hint: 'T', key: 't' })}
      {item(m.rename, SHELL_ICONS.pencil, () => onRename(s), { hint: 'F2', key: 'F2', disabled: exited || s.offline || undefined })}
      <button type="button" role="menuitem" aria-label={t.filing.moveTo} aria-haspopup="menu" aria-expanded={filingOpen} onClick={() => setFilingOpen(o => !o)}>
        <span><Icon d={ICONS.folder.d} size={14} />{m.moveTo}</span><Icon d={ICONS.chevronRight.d} size={12} />
      </button>
      {filingOpen && (
        <div className="session-menu-sub" role="group" aria-label={m.moveTo}>
          {/* Issue #127: a project takes this session alone; its second line takes the session's folder too (a rule). */}
          {/* #160 follow-up (design-ux, qitem-20261221194014): another machine's projects take only its sessions, with its mark,
              and always as a placement (no « …avec son dossier »). */}
          {projects.filter(p => p.id !== current && filing.canFile(s, p.id)).map(p => !filing.canFileWithFolder(s, p.id) ? (
            <MenuItem key={p.id} onSelect={() => filing.file(s, p.id)}><span>{p.name}{projectMachine?.(p.id) && <ProjectMachineTag label={projectMachine(p.id)!} />}</span></MenuItem>
          ) : (
            <Fragment key={p.id}>
              <MenuItem onSelect={() => filing.file(s, p.id)}><span>{p.name}</span></MenuItem>
              <MenuItem className="with-folder" aria-label={t.filing.withFolder(p.name)} title={t.filing.withFolderHint} onSelect={() => filing.file(s, p.id, { folder: true })}>
                <span>{t.filing.withFolderShort}</span>
              </MenuItem>
            </Fragment>
          ))}
        </div>
      )}
      {ro && (<>
        <hr />
        {item(m.up, [], () => ro.move('session', s.id, 'up'), { hint: m.upKey, key: 'Alt+ArrowUp', ...(ro.can('session', s.id, 'up') ? {} : { disabled: true as const }) })}
        {item(m.down, [], () => ro.move('session', s.id, 'down'), { hint: m.downKey, key: 'Alt+ArrowDown', ...(ro.can('session', s.id, 'down') ? {} : { disabled: true as const }) })}
        {item(m.top, [], () => ro.move('session', s.id, 'top'), { hint: m.topKey, key: 'Alt+Home', ...(ro.can('session', s.id, 'top') ? {} : { disabled: true as const }) })}
      </>)}
      {/* « Rattacher à Ledge » in a block of its own (docs/mockups/ledge-rattacher.html, s2). */}
      {actions.adoptable?.(s) && actions.adopt && <><hr />{item(t.session.adopt.action, SHELL_ICONS.link, () => actions.adopt!(s.id))}</>}
      {onHandover && canHandOver(s) && item(s.handover?.state === 'failed' ? t.handover.retry : t.handover.pass, SHELL_ICONS.resume, () => onHandover(s),
        { ...(s.context ? { hint: t.handover.gauge(Math.round((s.context.used / s.context.window) * 100)) } : {}) })}
      <hr />
      {exited
        ? item(m.resume, SHELL_ICONS.resume, () => actions.resume(s.id), { disabled: s.source === 'rig' ? m.rigOwned(s.rig?.name ?? '') : outdated })
        : item(m.end, SHELL_ICONS.stop, () => actions.request('end', [s.id]), { disabled: s.offline ? m.cannotEnd(machine) : s.source === 'hook_only' ? m.outsideLedge : s.source === 'rig' ? m.rigOwned(s.rig?.name ?? '') : undefined })}
      {/* « Rattacher à Ledge » (docs/mockups/ledge-rattacher-complement.md, 3): this one reason is a visible line, pointing to the action. */}
      {!exited && !s.offline && s.source === 'hook_only' && <p className="session-menu-note">{m.outsideLedge}</p>}
      {item(stoppable ? m.endAndArchive : m.archive, SHELL_ICONS.archive, () => actions.request('archive', [s.id]), { hint: 'E', key: 'e', disabled: outdated })}
      {note}
      <hr />
      {item(m.delete, SHELL_ICONS.trash, () => actions.request('delete', [s.id]), { hint: m.deleteKey, key: 'Delete', danger: true, disabled: outdated })}
    </Menu>
  );
}

/** The session menu of a `useContextMenu`, once for the page that owns it: only for a session target. */
export function SessionMenuHost({ state, actions, filing, projects, projectMachine, currentOf, onOpen, onHandover, ide }: {
  state: ContextMenuState; actions: SessionActions; filing: Filing; projects: readonly Project[];
  /** Another machine's project: that machine's label, its mark in « Ranger dans… » (#160 follow-up); null for this PC's. */
  projectMachine?(projectId: string): string | null; currentOf(s: Session): string | null; onOpen(s: Session): void; onHandover?(s: Session): void;
  ide?: SessionMenuIde;
}): JSX.Element {
  const { menu, session } = state;
  return (<>
    {menu && session && (
      <SessionMenu session={session} at={menu.at} actions={actions} filing={filing} projects={projects} {...(projectMachine ? { projectMachine } : {})} current={currentOf(session)}
        onOpen={onOpen} onTerminal={state.terminal} onRename={state.rename} {...(onHandover ? { onHandover } : {})} {...(ide ? { ide } : {})} onClose={state.close} />
    )}
  </>);
}
