import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { DaemonClient, MachineState } from '@ledge/fleet';
import type { OpenRigView } from '@ledge/fleet/openrig';
import { KERNEL_RIG, RigNameSchema, type Projects, type RoleSummary, type Session, type SpecDetail, type SpecEntry } from '@ledge/protocol';
import { useI18n } from '../../../i18n/lang';
import { onWindows } from '../../../native/agents';
import { isNative } from '../../../native/state';
import { coordinationOf, coordinatorRig, isRunning, operatorOf } from '../../../openrig/model';
import { Menu, MenuItem } from '../../../shell/Menu';
import { openInEditor } from '../../../tauri/bridge';
import type { Tab } from '../../../workspace/model';
import { rigTab } from '../../../workspace/store';
import { useTabPlace } from '../../../workspace/tabPlace';
import { EDITOR_NAMES, noticeFor, useEditor } from '../../openIn';
import { folderOf } from './acting';
import { Align } from './Align';
import { Duplicate, type SpecEditor } from './Duplicate';
import { Launch } from './Launch';
import { teamOf, type Gap, type Verdict } from './model';
import { NewSpec } from './NewSpec';
import { Remove } from './Remove';
import type { SpecSlots } from './SpecsView';
import '../../../styles/ide-openrig-specs-actions.css';

export interface SpecActionsProps {
  client: DaemonClient; machines: readonly MachineState[]; machine: string; view: OpenRigView; sessions: readonly Session[]; projects: Projects | null;
  /** A toast; `settings`: with the button that opens the editor's setting. */ notify(text: string, settings?: boolean): void;
  onTab(tab: Tab): void; /** Opens a session's thread. */ onSession(id: string): void;
  /** The specs or the running team have changed: the list, the spec and the accesses are to be read again; `specId`: a new spec, to show. */
  onChanged(specId?: string): void;
}

type What =
  | { kind: 'new' } | { kind: 'copy'; entry: SpecEntry; role?: RoleSummary } | { kind: 'remove'; entry: SpecEntry } | { kind: 'launch'; detail: SpecDetail }
  | { kind: 'align'; entry: SpecEntry; gaps: Gap[]; rig: string; known: boolean };
type Opened = What & { machine: string; doc: Document };

/** Only a spec of the person's own OpenRig folder can leave the library. */
const isOwn = (e: SpecEntry): boolean => e.group === 'user' && /\/\.openrig\/specs\//.test(e.path);

function MoreMenu({ entry, onRemove }: { entry: SpecEntry; onRemove(doc: Document): void }): ReactNode {
  const c = useI18n().t.ide.openrigPage.specActions;
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLSpanElement>(null);
  return (
    <span ref={wrap}>
      <Menu open={open} onOpenChange={setOpen} label={`${c.more} · ${entry.name}`} className="session-menu-wrap spd-more" menuClassName="session-menu spd-menu"
        trigger={b => <button type="button" className="ide-orp-btn" aria-label={c.more} title={c.more} {...b}>⋯</button>}>
        <MenuItem className="danger" onSelect={() => onRemove(wrap.current!.ownerDocument)}>{c.remove}</MenuItem>
      </Menu>
    </span>
  );
}

/** The gestures of « Spécifications » (#164): the buttons `SpecsView` puts in its slots, and the window one of them opened. A machine
 *  whose Ledge does not have them gets neither. */
export function useSpecActions({ client, machines, machine, view, sessions, projects, notify, onTab, onSession, onChanged }: SpecActionsProps): { slots: Pick<SpecSlots, 'list' | 'head' | 'align'>; dialog: ReactNode } {
  const { t } = useI18n();
  const c = t.ide.openrigPage.specActions;
  const shown = machines.find(m => m.id === machine), label = shown?.label ?? machine;
  const state = view.error === 'offline' ? null : view.state;
  const up = state?.installed === true && state.daemon.state === 'running';

  // A window is about the machine it was opened on, and does not outlive its tab leaving the front: unseen, it would keep the window's keys.
  const [opened, setOpened] = useState<Opened | null>(null);
  const inFront = useTabPlace()?.visible !== false;
  const front = useRef(inFront);
  front.current = inFront;
  const keepFocus = useCallback(() => !front.current, []);
  useEffect(() => { if (!inFront) setOpened(null); }, [inFront]);
  useEffect(() => { setOpened(null); }, [machine]);
  const current = inFront && opened?.machine === machine ? opened : null;

  const [chosen] = useEditor();
  const ssh = shown?.ssh, name = EDITOR_NAMES[chosen];
  // Zed cannot open a WSL folder, nor any editor a machine that has no SSH alias; without WSL there is no spec's folder to open.
  const reaches = machine === 'local' ? chosen !== 'zed' && !isNative() : ssh !== undefined;
  const editor: SpecEditor | null = reaches ? {
    name, open: path => { void openInEditor(chosen, path, machine === 'local' ? undefined : ssh).then(r => { const n = noticeFor(r, chosen, t.ide.openIn); if (n) notify(n.text, n.settings); }); }
  } : null;

  // Native Windows has no OpenRig, whatever its Ledge says.
  if (shown?.daemon?.openrigSpecs !== true || onWindows(shown.daemon)) return { slots: {}, dialog: null };

  const open = (what: What, doc: Document) => setOpened({ ...what, machine, doc });
  const receives = up && coordinationOf(state!).mode === 'coordinator' && (state!.coordinator?.state === 'ready' || isRunning(coordinatorRig(state!)));

  const head = (entry: SpecEntry, detail: SpecDetail | null, checked: Verdict, role?: RoleSummary): ReactNode => {
    // An agent's line may be one that only this screen knows: its role is what is copied.
    if (entry.group === 'agent') return role && !role.error && shown.daemon?.openrigRig ? <button type="button" className="ide-orp-btn" onClick={e => open({ kind: 'copy', entry, role }, e.currentTarget.ownerDocument)}>{c.duplicate}</button> : null;
    const mine = entry.group === 'repo' || entry.group === 'user';
    const edit = mine && editor && <button type="button" className={entry.unreadable ? 'ide-orp-btn pri' : 'ide-orp-btn'} onClick={() => editor.open(folderOf(entry.path))}>{t.ide.openIn.menu(name)}</button>;
    if (entry.unreadable) return edit;
    // The coordinator and the kernel are started from Infrastructure.
    const launches = entry.group !== 'ledge' && entry.name !== KERNEL_RIG;
    const why = !up ? c.needsOpenrig : checked === 'refused' ? c.refusedSpec : !RigNameSchema.safeParse(entry.name).success ? t.ide.openrigPage.specs.check.why.bad_name : undefined;
    return <>
      <button type="button" className="ide-orp-btn" onClick={e => open({ kind: 'copy', entry }, e.currentTarget.ownerDocument)}>{c.duplicate}</button>
      {edit}
      {launches && <button type="button" className="ide-orp-btn pri" disabled={!detail || why !== undefined} title={why} onClick={e => detail && open({ kind: 'launch', detail }, e.currentTarget.ownerDocument)}>{c.launch}</button>}
      {isOwn(entry) && <MoreMenu key={entry.id} entry={entry} onRemove={doc => open({ kind: 'remove', entry }, doc)} />}
    </>;
  };
  const align = (detail: SpecDetail, gaps: Gap[]): ReactNode => {
    const team = teamOf(detail.entry, state);
    // Seats that were not read are not known to differ.
    if (!team?.rig || team.rig.nodes.length === 0 || gaps.every(g => g.pending)) return null;
    const { rig, known } = team;
    return <button type="button" className="ide-orp-btn" onClick={e => open({ kind: 'align', entry: detail.entry, gaps, rig: rig.name, known }, e.currentTarget.ownerDocument)}>{c.align}</button>;
  };

  const windowOf = (o: Opened): ReactNode => {
    const frame = { doc: o.doc, keepFocus, notify, onClose: () => setOpened(null) };
    const copies = { ...frame, client, machine, editor, up, onChanged };
    switch (o.kind) {
      case 'new': return <NewSpec {...copies} receives={receives} onSent={() => { const s = operatorOf(state, sessions, machine); if (s) onSession(s.id); else notify(c.fresh.sent); }} />;
      case 'copy': return <Duplicate {...copies} entry={o.entry} {...(o.role ? { role: o.role } : {})} />;
      case 'remove': return <Remove {...frame} client={client} machine={machine} entry={o.entry} team={teamOf(o.entry, state)} up={up} onChanged={() => onChanged()} />;
      case 'align': return <Align {...frame} client={client} machine={machine} view={view} sessions={sessions} entry={o.entry} rig={o.rig} known={o.known} gaps={o.gaps} onChanged={() => { view.refresh(); onChanged(); }} />;
      case 'launch': return <Launch {...frame} client={client} machine={machine} label={label} view={view} projects={projects} detail={o.detail} onRig={rig => onTab(rigTab(machine, rig))} />;
    }
  };
  return {
    slots: { ...(up ? { list: <button type="button" className="ide-orp-btn" onClick={e => open({ kind: 'new' }, e.currentTarget.ownerDocument)}>{c.add}</button> } : {}), head, align },
    dialog: current && windowOf(current)
  };
}
