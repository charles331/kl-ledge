import { useEffect, useId, useRef, type JSX } from 'react';
import type { DaemonClient, Fleet, MachineState } from '@ledge/fleet';
import { DEFAULT_ISLAND_PREFS, type IslandPrefs, type MobileState, type Projects as ProjectsState, type Session } from '@ledge/protocol';
import { FIXED_SHORTCUTS } from '@ledge/ui/globalShortcuts';
import { Button } from '@ledge/ui/ui/Button';
import { Kbd } from '@ledge/ui/ui/Kbd';
import { Icon, ICONS } from '@ledge/ui/ui/icons';
import { useI18n, type Lang } from '../i18n/lang';
import { SECTIONS, type NavAction, type SectionId } from '../nav/state';
import { useScreenKeys } from '../nav/screenKeys';
import type { Alerts } from '../notify/useAlerts';
import type { ToastMark } from '../shell/Toast';
import type { DaemonUpdates } from '../update/daemon';
import { updateReady, useUpdate } from '../update/store';
import { General } from './General';
import { WorkspaceSection } from './WorkspaceSection';
import { Appearance } from './Appearance';
import { Island } from './Island';
import { Notifications } from './Notifications';
import { Sounds } from './Sounds';
import { Machines } from './Machines';
import { OpenRigMachine, OpenRigSettings } from './OpenRig';
import { prefsMachines } from '../ide/openrig/prefs';
import { SHELL_ICONS } from '../shell/icons';
import { Mobile, mobileAsks, mobileDown, PHONE } from './Mobile';
import { Projects } from './Projects';
import { Notes } from './Notes';
import { Shortcuts } from './Shortcuts';
import { About } from './About';
import { shownOf } from './machineDrafts';
import { usePairingDialogOpen } from './pairingRequest';
import { mobileRecovery } from './recovery';
import { EscapeLayersContext, escapeLayers, type EscapeLayers } from './escape';
import { inactive, useShortcutsStatus } from './globalShortcuts';
import { MIC } from '../voice/MicButton';
import { setDictationPrefs, useDictationPrefs } from '../voice/prefs';
import { Dictation } from './Dictation';
import type { FleetProjects } from '../fleet/remoteProjects';
import type { RemoteProjectActions } from '../fleet/useRemoteProjectActions';
import { isNative } from '../native/state';

/** What the sections receive from the shell: the app's toast (`saved` says « Setting saved · … » once a change is accepted,
 *  in `lang` when given), the fleet, its client (what a machine says of its folders) and its machines, the projects, the island's settings
 *  (undefined until the local daemon speaks of them, null while none was set), the sessions, navigation, the alerts (the Sounds' Test), the
 *  local daemon's mobile access (undefined until it speaks of it), the daemons' updates (one per machine), the language and how to change it (its strings load first: 'failed' leaves the language as it is),
 *  and whether the animations are frozen. */
export interface SettingsContext {
  notify(text: string, mark?: ToastMark): void;
  saved(what: string, lang?: Lang): void;
  fleet: Fleet;
  client: DaemonClient;
  machines: readonly MachineState[];
  projects: ProjectsState | null;
  island: IslandPrefs | null | undefined;
  mobile: MobileState | undefined;
  /** The local daemon's last refused mobile.* command, shown by Settings › Mobile access. */
  mobileError?: { request: string; message: string; code?: string };
  projectIdOf(s: Session): string | null;
  /** Projects of other machines (#160 follow-up, option A): Settings › Projects lists them by machine. */
  remote?: { fleet: FleetProjects; actions: RemoteProjectActions; /** The local daemon is connected: « Reprendre » writes to it. */ ready: boolean };
  sessions: readonly Session[];
  dispatch(a: NavAction): void;
  alerts: Alerts;
  daemonUpdates: DaemonUpdates;
  lang: Lang;
  setLang(l: Lang): Promise<'ok' | 'failed'>;
  paused: boolean;
  /** The IDE only: applies a saved disposition (Settings › Workspace › « Appliquer »). */
  applyDisposition?(name: string): void;
}

/** The sections' line icons, as the mockup draws them (settings.tsx, SECTIONS). */
const SECTION_ICONS: Record<SectionId, readonly string[]> = {
  general: ['M4 21v-7', 'M4 10V3', 'M12 21v-9', 'M12 8V3', 'M20 21v-5', 'M20 12V3', 'M1 14h6', 'M9 8h6', 'M17 16h6'],
  workspace: ['M3 4h18v16H3z', 'M12 4v16'],
  appearance: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z', 'M12 3v18'],
  island: ['M3 5h18v14H3z', 'M9 5h6v1.5a1.5 1.5 0 0 1-1.5 1.5h-3A1.5 1.5 0 0 1 9 6.5z'],
  notifications: ['M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9', 'M10.3 21a1.94 1.94 0 0 0 3.4 0'],
  sounds: ['M11 5 6 9H2v6h4l5 4V5Z', 'M15.5 8.5a5 5 0 0 1 0 7', 'M19 5a10 10 0 0 1 0 14'],
  dictation: MIC,
  machines: ['M3 4h18v12H3z', 'M12 16v4', 'M8 20h8'],
  openrig: SHELL_ICONS.rig,
  mobile: PHONE,
  projects: ICONS.folder.d,
  notes: ['M6 3h9l3 3v15H6z', 'M9 9h6', 'M9 13h6', 'M9 17h4'],
  shortcuts: ['M2 6h20v12H2z', 'M6 10h.01', 'M10 10h.01', 'M14 10h.01', 'M18 10h.01', 'M7 14h10'],
  about: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z', 'M12 16v-4', 'M12 8h.01']
};

/** A section's cards. */
function SectionBody({ section, ctx }: { section: SectionId; ctx: SettingsContext }): JSX.Element {
  if (section === 'general') return <General ctx={ctx} />;
  if (section === 'workspace') return <WorkspaceSection ctx={ctx} />;
  if (section === 'appearance') return <Appearance ctx={ctx} />;
  if (section === 'island') return <Island ctx={ctx} />;
  if (section === 'notifications') return <Notifications ctx={ctx} />;
  if (section === 'sounds') return <Sounds ctx={ctx} />;
  if (section === 'dictation') return <Dictation ctx={ctx} />;
  if (section === 'machines') return <Machines ctx={ctx} />;
  if (section === 'openrig') return <OpenRigSettings client={ctx.client} machines={ctx.machines} />;
  if (section === 'mobile') return <Mobile ctx={ctx} />;
  if (section === 'projects') return <Projects ctx={ctx} />;
  if (section === 'notes') return <Notes ctx={ctx} />;
  if (section === 'shortcuts') return <Shortcuts ctx={ctx} />;
  return <About ctx={ctx} />;
}

/** The mockup's Settings page: the sections on the left (« Back to the atelier » first, as Escape; a dot on Machines while a
 *  machine shows offline (not while it connects), on Mobile access while its link is down (and in the brand colour while a device
 *  asks for access), on About while an update of the app or of the local daemon waits), the section's title, hint and cards
 *  on the right, scrolled back to the top at each change of section. */
export function SettingsPage({ section: asked, ctx, noBack = false }: { section: SectionId; ctx: SettingsContext; /** The IDE's Settings tab: no « Retour », the tab is closed or left instead. */ noBack?: boolean }): JSX.Element {
  const { t } = useI18n();
  const s = t.settings;
  const update = useUpdate();
  const scroller = useRef<HTMLDivElement>(null);
  const titleId = useId();
  // OpenRig's preferences do nothing on native Windows: with no other machine the page is not offered, and one left open shows General.
  const noOpenRig = prefsMachines(ctx.machines).length === 0;
  const section: SectionId = asked === 'openrig' && noOpenRig ? 'general' : asked;
  useEffect(() => { if (scroller.current) scroller.current.scrollTop = 0; }, [section]);
  // Dictation wears « nouveau » until it was visited: the pill stays while the section is open (board 1) and goes once it is left.
  const dictationSeen = useDictationPrefs().prefs.seen;
  useEffect(() => { if (section === 'dictation') return () => { setDictationPrefs({ seen: true }); }; }, [section]);
  const { dispatch } = ctx;
  // As the sidebar's gear inside Settings: the chat closes, then Escape takes the place back.
  const back = () => { dispatch({ type: 'escape' }); };
  // Escape closes what a section has open first (a machine form or confirmation, an accent being edited), then goes back; a held
  // Escape closes the one thing its first press did, no more, and never leaves the page (its repeats are taken and do nothing).
  const layers = useRef<EscapeLayers>({ list: [] }).current;
  useScreenKeys(e => e.key === 'Escape' && (e.repeat || escapeLayers(layers)));
  const pairingOpen = usePairingDialogOpen();
  const recoveryPoints = mobileRecovery(ctx.mobile);
  // A shortcut Windows did not give the island at startup: a dot on Keyboard shortcuts, and on Island for the reopen one (mockup
  // ledge-shortcuts, states 2 and 8). No toast.
  const shortcuts = useShortcutsStatus();
  const reopenOff = inactive(shortcuts, 'reopen', (ctx.island ?? DEFAULT_ISLAND_PREFS).shortcut);
  const shortcutOff = reopenOff || inactive(shortcuts, 'newSession', FIXED_SHORTCUTS.newSession) || inactive(shortcuts, 'theme', FIXED_SHORTCUTS.theme);
  const alert = (id: SectionId): string | null =>
    // A machine whose daemon restarts for its update is not « offline » (#48).
    id === 'machines' && ctx.machines.some(m => shownOf(m) === 'offline' && !ctx.daemonUpdates.updating.has(m.id)) ? s.machineOffline
    : id === 'mobile' && mobileDown(ctx.mobile) ? s.mobileOffline
    : id === 'about' && (updateReady(update) || ctx.machines.some(m => ctx.daemonUpdates.of(m.id).offer !== 'none')) ? s.updateWaiting
    : (id === 'shortcuts' && shortcutOff) || (id === 'island' && reopenOff) ? s.shortcuts.navInactive
    : null;

  return (
    <div className="settings-page">
      <nav className="settings-nav" aria-label={s.nav}>
        {!noBack && <Button variant="ghost" size="sm" className="settings-back" onClick={back}><Icon d={ICONS.chevronLeft.d} size={14} />{s.back}<Kbd>{t.crumb.escape}</Kbd></Button>}
        {/* Windows without WSL: no island and no phone yet (docs/mockups/ledge-windows-native.md §7). */}
        {SECTIONS.filter(id => !(isNative() && (id === 'island' || id === 'mobile')) && !(id === 'openrig' && noOpenRig)).map(id => {
          const note = alert(id);
          return (
            <button key={id} type="button" className={id === section ? 'settings-tab active' : 'settings-tab'} aria-current={id === section ? 'page' : undefined}
              onClick={() => dispatch({ type: 'settings', section: id })}>
              <Icon d={SECTION_ICONS[id]} size={15} /><span>{t.sections[id]}</span>{id === 'dictation' && !dictationSeen && <b className="settings-new">{s.dictation.newPill}</b>}{note && <b className="side-alert" role="img" aria-label={note} />}
              {id === 'mobile' && mobileAsks(ctx.mobile, pairingOpen) && <b className="side-alert mob-ask" role="img" aria-label={s.mobileAsks} />}
              {id === 'mobile' && recoveryPoints.length > 0 && <b className="side-alert" role="img" aria-label={recoveryPoints.length === 1 ? s.mobileRecovery[recoveryPoints[0]!] : s.mobileRecovery.several(recoveryPoints.length)} />}
            </button>
          );
        })}
      </nav>
      <div className="settings-scroll" ref={scroller}>
        <section className="settings-content" key={section} aria-labelledby={titleId}>
          {/* Inside a section a header is no banner (HTML-AAM); role="none" says so to the tools that miss the rule, so the top bar stays the only one. */}
          <header className={section === 'openrig' ? 'settings-head aside' : 'settings-head'} role="none">
            <h1 id={titleId}>{t.sections[section]}</h1>{s.hints[section] && <p>{s.hints[section]}</p>}
            {section === 'openrig' && <OpenRigMachine machines={ctx.machines} />}
          </header>
          <EscapeLayersContext.Provider value={layers}><SectionBody section={section} ctx={ctx} /></EscapeLayersContext.Provider>
        </section>
      </div>
    </div>
  );
}
