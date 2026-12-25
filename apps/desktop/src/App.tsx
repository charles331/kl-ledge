import { createPortal } from 'react-dom';
import { useCallback, useEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { ReportDialog } from './report/ReportDialog';
import { appVersion } from './update/bridge';
import { VoiceSync } from './voice/VoiceSync';
import { canBroadcast, daemonStore, qualify, prOfSession, prsFailing, sessionForge, projectOf, splitId, withProjectOrder, type BroadcastTo, type FleetPullRequest, useIsland, useMobile, useMobileError, useProjects, useTokenAbsence, usePeer, type DaemonClient } from '@ledge/fleet';
import { isOmpSeat, labelledName, remoteProjectKey, sortSessions, type Project, type Projects, type Session } from '@ledge/protocol';
import { LangProvider, loadLang, messagesFor, saveLang, useI18n, type Lang } from './i18n/lang';
import { loadMessages } from './i18n/messages';
import { useFleet } from './fleet/useFleet';
import { fleetProjectIdOf, fleetProjects, orderAfterMove, useRemoteProjects } from './fleet/remoteProjects';
import { useRemoteProjectActions, type RemoteProjectInfo } from './fleet/useRemoteProjectActions';
import { ProjectMachines } from './fleet/ProjectMark';
import { useDecisions, type Decisions } from './fleet/decisions';
import { useWaits } from './fleet/waits';
import { useAlerts, usePairingAlerts, useUsageNotify } from './notify/useAlerts';
import { watchedTab } from './notify/watching';
import { getDnd, setDnd, useDnd } from './notify/prefs';
import { MarkdownLinks } from '@ledge/ui/documents/links';
// The reader's styles stay in the first bundle, before app.css (as when the reader itself was there): session.css overrides them.
import '@ledge/ui/documents/markdown.css';
import { DaemonNotFound } from './shell/DaemonNotFound';
import { NativeNotice, NoWslNotice, useNativeDaemon } from './native/NativeNotice';
import { isNative, needsNoWslBuild } from './native/state';

/** Whether a session id names one on this PC (an unqualified id is this PC's). */
const onThisPc = (id: string): boolean => (splitId(id)?.machine ?? 'local') === 'local';
import { daemonTokenSource, onOpenTarget, shellsAvailable, onTrayAction, openUrl, setTrayLabels, whenWindowShown } from './tauri/bridge';
import { parseTarget, targetAction } from './open/target';
import { useAppearance } from './shell/theme';
import { usePacksLink } from './packs/store';
import { initialNav, navReducer, reconcile, type NavAction, type NavState, type OpenRigSection, type SectionId } from './nav/state';
import { ASKS_MACHINE, askMachine, openRequests } from './asks/model';
import { loadOverview, saveOverview } from './nav/overview';
import { ScreenKeysContext, type ScreenKeys } from './nav/screenKeys';
import { dotOf, mainOrder } from './nav/agents';
import { focusFrontTab, focusThread, useKeys, type IdeKeys } from './nav/useKeys';
import { Sidebar } from './shell/Sidebar';
import { waitingSessions } from './shell/waiting';
import { Footer } from './shell/Footer';
import { UsageFooter } from './usage/UsageFooter';
import { useUsageView } from './usage/useUsageView';
import { resetIsDate, resetLong, resetShort } from './usage/model';
import { useUsageTold } from './ide/usageTold';
import { alertWindowName } from './usage/alertName';
import { LaunchModalPlace } from './launch/lazy';
import type { LaunchWhere } from './launch/LaunchModal';
import { openWhere } from './launch/modalModel';
import { SettingsPlace } from './settings/lazy';
import type { SettingsContext } from './settings/SettingsPage';
import { daemonTarget, useDaemonUpdates } from './update/daemon';
import { useUpdate } from './update/store';
import { installedNotes, takeWhatsNew } from './update/notes';
import { openWhatsNew, useWhatsNew, type WhatsNewView } from './update/whatsNewView';
import { WhatsNew } from './update/WhatsNew';
import { WHATS_UP_RELEASES } from './whats-up/releases';
import { installedWhatsUp, takeWhatsUp } from './whats-up/seen';
import { WhatsUp } from './whats-up/WhatsUp';
import { openWhatsUp, useWhatsUp } from './whats-up/whatsUpView';
import { useLaunch } from './launch/useLaunch';
import { useTasksApi } from './tasks/useTasksApi';
import { Atelier } from './atelier/Atelier';
import { useOpenRigAsksAll } from '@ledge/fleet/openrigAsks';
import { readOpenRigOnce, rigGone } from '@ledge/fleet/openrig';
import { createRigOutput, useRigOutput } from './openrig/rigOutput';
import { useSidebarOpenRig } from './openrig/sidebarState';
import { offersRigs, setGrouping, useGrouping } from './openrig/grouping';
import { Modal } from './shell/Modal';
import { ShortcutsHelp } from './shell/ShortcutsHelp';
import { Toast, useToast } from './shell/Toast';
import { MockupsContext } from './mockups/actions';
import { MockupPreview } from './mockups/MockupPreview';
import { MockupsTab } from './mockups/MockupsTab';
import { preloadPlaces } from './shell/preload';
import { useFiling, type FileResult } from './atelier/filing';
import { useSessionActions, type SessionActions } from './manage/useSessionActions';
import { useContextMenu } from './manage/useContextMenu';
import { SessionMenuHost, type SessionMenuIde } from './manage/SessionMenu';
import type { OrderWriter } from './shell/sidebar/useReorder';
import { ConfirmDialog } from './manage/ConfirmDialog';
import { BroadcastDialog } from './broadcast/BroadcastDialog';
import { AgentTerminalPlace, ChangesPlace, FreeShellPlace, loadedWorkspace, loadWorkspace, SessionPlace } from './session/lazy';
import { createSessionMemory } from './session/memory';
import { machineNames, MachineNames } from './session/remote';
import { loadSessionPrefs, saveSessionPrefs, viewShown, type SessionPrefs, type SessionView } from './session/prefs';
import { getDefaultView, startViewOf, useDefaultView } from './session/defaultView';
import { useStored } from './state/useStored';
import { ptyBackend } from './term/backend';
import { paintScreen } from './term/paint';
import { TermStore } from './term/store';
import { agentRoute, createAgentStream, createShellStream } from './term/stream';
import { focusAgentView } from './session/agentFocus';
import { termTheme } from './term/theme';
import { TermStoreContext } from './term/useTerms';
import { defaultShell, loadLastShell, menuDir, saveLastShell, sessionShell, shellLaunch, shellMenu, type ShellKind, type ShellsAvailable } from './term/shells';
import { dirLabel } from './term/shellMarks';
import { ProjectDialog } from './projects/ProjectDialog';
import { PairingDialog, usePairingDialogState } from './settings/PairingDialog';
import { requestDeviceView, useRecoveryToast } from './settings/recovery';
import { useResumeOnStart, useRigsMachine, useShowUsage, useTabColour } from './workspace/prefs';
import { liveTabs, loadLiveTabs, machineOf, nextMemo, saveLiveTabs, toResume } from './workspace/resume';
import { useOpenSession } from './workspace/openPrefs';
import { useWebglMax } from './term/webglPrefs';
import { openMockup } from './mockups/open';
import { ATELIER_TAB, SETTINGS_TAB, createWorkspaceStore, loadWorkspace as loadIdeWorkspace, openrigTab, rigTab, useWorkspace } from './workspace/store';
import { bootWorkspace, capture, loadBoot, loadDispositions, plan, saveCurrent, saveDispositions, signature, upsert, useCurrentDisposition, useDispositions } from './workspace/dispositions';
import { layoutFor, loadLayout, saveLayout, type LayoutAction, type SideView } from './workspace/layout';
import { TasksView, tasksBadge, type ReportHandlers } from './tasks/TasksView';
import { agentTerminalTab, beside, changesBeside, close as dropTab, closeGroup, cycleTab, detachGroup, emptyProposals, find as findTab, focusGroup, focusNth, focused, keyOf, MAIN, move as moveTab, moveActive, moveActiveVertical, moveTo as moveTabTo, moveToWindow, open as openTab, pageMoves, pages, parseRigRef, pin, rigTabRef, sessionOf, reconcile as reconcileTabs, setView, split as splitGroup, windowOf, type Tab } from './workspace/model';
import { hasTerminal, projectLabel, providerOf, tabAlert, tabView } from './workspace/sessionTab';
import { ChangesTabLabel, SessionTabLabel, tabProjectColour } from './ide/SessionTabLabel';
import { TabMenu } from './ide/TabMenu';
import { EDITOR_NAMES, openSessionInEditor, useEditor } from './ide/openIn';
import { createTabExtras, TabExtrasContext, useTabExtras } from './ide/tabExtras';
import { openSessionTerminal } from './session/terminal';
import { useAdoptEvents, type AdoptEventDeps } from './session/adopt';
import { IdeWelcome, recentSessions, type EmptyPick } from './ide/IdeWelcome';
import { routeNav, tabNav } from './workspace/route';
import { asPreview, clickIntent, openAs } from './workspace/intent';
import { tabTitle, type TabBody } from './ide/tabs';
import { IdeAtelierBar, IdeBottom, IdeDock, IdeOutput, IdePaletteHost, IdePlace, IdeOpenRig, IdePr, IdePrs, IdePrsStatus, IdePrTabLabel, IdeRigLaunch, IdeRigs, IdeRigView, IdeRoutine, IdeRoutines } from './ide/lazy';
import { useRoutines } from './routines/useRoutines';
import { useRoutineActions } from './routines/useRoutineActions';
import { RoutineTabLabel } from './routines/icons';
import type { PageDirt } from './routines/RoutinePage';
import { findRoutine, TASKS_MACHINE, homeLabel, NEW_ROUTINE_REF, proposalsOf, routineRef, routinesBadge, routinesOfSession, sessionOfRoutine, type SpecDraft } from './routines/model';
import { whenLabel } from './routines/schedule';
import type { FleetRoutine } from '@ledge/fleet';
import { useForge } from './forge/useForge';
import { forgeLines, NO_PRS_FILTER, noForgeReadable, reachOf, type PrsFilter } from './forge/states';
import type { PaletteCommand, PaletteSession } from './ide/palette/model';
import { tileToDock } from './ide/termDrag';
import { addTerm, besideTerm, joinTerm, createPanelStore, isTerminalRef, openTerm, panelViewer, removeTerm, stackTerm, usePanel } from './workspace/panel';

const NO_PROJECTS: readonly Project[] = [];
const NO_SHELLS: ShellsAvailable = { wsl: null, powershell: false, cmd: false, gitBash: false };

/** Ledge's terminal colours as the root's tokens give them now. */
const rootTermTheme = () => termTheme(getComputedStyle(document.documentElement));

/** One log of the `rig` commands this Desktop ran per client, made once and disposed on unmount (the bottom panel's Output reads it). */
/** How long applying a disposition waits for a machine's OpenRig to say which rigs it still has. */
const RIG_READ_MS = 3_000;

function useRigOutputLog(client: DaemonClient) {
  const [log] = useState(() => createRigOutput(client));
  useEffect(() => () => log.dispose(), [log]);
  return log;
}

/** The IDE's keys typed inside an xterm (set by Shell once the layout is known): whether the IDE is on, Ctrl+J, Ctrl+1…9. */
type TermIdeKeys = { on(): boolean; toggle(): void; group(n: number): void };

/** Ctrl+Shift+² inside a terminal: the keyboard goes to its group's front tab, no view changing; with no tab to take it (an
 *  empty group), the terminal only lets it go. */
function leaveTerminal(from: HTMLElement): void {
  if (focusFrontTab(from)) return;
  const at = from.ownerDocument.activeElement;
  if (at instanceof HTMLElement && from.contains(at)) at.blur();
}

/** The app's one terminal store: its shells and the agent's screen live as long as the window, whatever the place. Its xterms
 *  follow the theme once the root has taken it (`data-theme`, set by useAppearance after this component's own effects). */
function useTermStore(client: DaemonClient, onThread: () => void, avail: ShellsAvailable | null, panel: TermIdeKeys): TermStore {
  const { t } = useI18n();
  // The store is made once: it reads the menu's inputs as they are when a shell opens.
  const titling = useRef({ avail, t });
  titling.current = { avail, t };
  const [store] = useState(() => new TermStore({
    backend: ptyBackend(),
    freeLaunch: (kind, dir, nonce) => shellLaunch(kind, { dir, machines: client.fleet?.machines() ?? [], ...(nonce ? { nonce } : {}) }),
    freeTitle: (kind, n) => {
      const { avail: a, t: msgs } = titling.current;
      const row = a ? shellMenu(a, client.fleet?.machines() ?? [], kind, msgs).find(r => r.kind === kind) : undefined;
      const sh = msgs.ide.panel.shells;
      const machine = kind.startsWith('ssh:') ? client.fleet?.machines().find(m => `ssh:${m.id}` === kind) : undefined;
      const fallback = { wsl: sh.wsl, powershell: sh.powershell, cmd: sh.cmd, gitbash: sh.gitBash, ledge: sh.ledge }[kind as 'wsl'] ?? `${sh.ssh} · ${machine?.label ?? kind.slice(4)}`;
      const label = row?.label ?? fallback;
      return `${label} ${n}`;
    },
    // xterm comes with the session page's chunk (out of the first bundle): only its pane and Workspace make the store draw, so
    // the chunk is there by then. Its Ctrl + ² gives the keyboard back to the session's left view (App's termThread).
    surface: () => {
      const chunk = loadedWorkspace();
      if (!chunk) throw new Error('a terminal is drawn only once the session page has loaded');
      // The callbacks are read when the key arrives: a surface outlives the render that drew it, and the IDE switch can change after that.
      return chunk.createSurface({ theme: rootTermTheme(), onThread, openUrl, panelKey: () => panel.on(), onPanel: () => panel.toggle(), onLeave: from => leaveTerminal(from), onGroup: n => panel.group(n) });
    },
    // Windows without WSL: this PC's agents and shells come over the daemon's stream only, never a local pseudo-terminal (its
    // commands are WSL's); a machine reached over SSH still opens one (lot 3, agreed with dev-back).
    agentArgv: (id, readOnly) => (isNative() && onThisPc(id) ? null : client.fleet?.terminal(id, { readOnly }) ?? null),
    // The harness pane, once the machine says it can stream it. Until the snapshot arrives, nothing attaches.
    agentRoute: id => {
      const { sessions, archived } = daemonStore.getState();
      const s = sessions.find(x => x.id === id) ?? archived.find(x => x.id === id);
      return agentRoute(s, client.fleet?.machines().find(m => m.id === (s?.machineId ?? 'local')));
    },
    stream: createAgentStream(client, paintScreen),
    shellStream: createShellStream(client, paintScreen),
    shellArgv: id => (isNative() && onThisPc(id) ? null : client.fleet?.shell(id) ?? null),
    // A first shell opens where the session works (its worktree, else its folder), over ssh when its machine is reached that way.
    shellPlace: id => {
      const { sessions, archived } = daemonStore.getState();
      const s = sessions.find(x => x.id === id) ?? archived.find(x => x.id === id);
      const machine = client.fleet?.machines().find(m => m.id === s?.machineId);
      return { dir: s ? s.workdir ?? s.cwd : '~', remote: !!machine?.ssh };
    }
  }));
  useEffect(() => {
    const root = document.documentElement;
    const mo = new MutationObserver(() => store.setTheme(rootTermTheme()));
    // The skin's tokens are inline (`style`): a palette or an accent changed repaints the terminals too (issue #28).
    mo.observe(root, { attributes: true, attributeFilter: ['data-theme', 'data-skin', 'style'] });
    return () => mo.disconnect();
  }, [store]);
  useEffect(() => client.fleet?.subscribe(() => store.refreshAgent()), [client, store]);
  // The WebGL budget: the setting (Settings › Workspace), app-wide.
  const [webglMax] = useWebglMax();
  useEffect(() => { store.setWebglMax(webglMax); }, [store, webglMax]);
  return store;
}

/** The navigation reducer, plus the fleet's corrections: a place naming a session or a project that is gone falls back. */
type ShellAction = NavAction | { type: 'reconcile'; sessions: readonly Session[]; projects: Projects | null };
const shellReducer = (s: NavState, a: ShellAction): NavState => (a.type === 'reconcile' ? reconcile(s, a.sessions, a.projects) : navReducer(s, a));

/** The Atelier's shell: sidebar, top bar, the current place (the atelier, a session, Settings), footer, chat and dialogs;
 *  the real fleet, toasts and sounds, and the tray. */
function Shell({ client, setLang }: { client?: DaemonClient; setLang(l: Lang): Promise<'ok' | 'failed'> }) {
  const fleetView = useFleet(client);
  const { sessions, machines, status, localDown, fleet, client: fleetClient, errors } = fleetView;
  // Ctrl + ² inside an xterm, set below once the place is known (the store's surfaces are made once).
  const termThread = useRef<() => void>(focusThread);
  // The shells this computer has (the bottom panel's « + ▾ », its shells' titles), asked once.
  const [avail, setAvail] = useState<ShellsAvailable | null>(null);
  useEffect(() => { void shellsAvailable().then(setAvail, () => setAvail(NO_SHELLS)); }, []);
  // Ctrl + J inside an xterm toggles the bottom panel while the IDE is on (set below, with the layout).
  const termPanel = useRef<TermIdeKeys>({ on: () => false, toggle: () => {}, group: () => {} });
  const termStore = useTermStore(fleetClient, () => termThread.current(), avail, termPanel.current);
  // The bottom panel's Sortie: the rig commands this Desktop ran.
  const rigOutput = useRigOutputLog(fleetClient);
  const projects = useProjects(fleetClient);
  // Projects of other machines (#160 follow-up, option A): the tree shows them with this PC's, by their key (`machine:id`).
  const remoteProjects = useRemoteProjects(fleet);
  const fleetProj = useMemo(() => fleetProjects(projects, remoteProjects), [projects, remoteProjects]);
  const treeProjects = fleetProj.view;
  const tasksApi = useTasksApi(fleetClient);
  // Issue #9: the Desktop's version goes with a report (the daemon does not know it).
  const [desktopVersion, setDesktopVersion] = useState<string | null>(null);
  useEffect(() => { void appVersion().then(setDesktopVersion, () => {}); }, []);
  usePacksLink(fleetClient, machines.find(m => m.id === 'local')?.daemon?.packs === true);
  // What OpenRig's rigs ask the person (the Rigs view's « Demandes »), on every machine whose daemon reads them
  // (docs/mockups/ledge-requests-all-machines.html). A machine that drops stays followed: its asks are kept, marked partial.
  const localMachine = machines.find(m => m.id === 'local');
  const asksKey = machines.filter(m => m.daemon?.openrigAsks).map(m => m.id).join('\n');
  const asksMachines = useMemo(() => (asksKey ? asksKey.split('\n') : []), [asksKey]);
  const asks = useOpenRigAsksAll(fleetClient, asksMachines);
  // The local daemon's links to other machines (#81): whether a task given to one of them has news, in « Tâches ».
  const peer = usePeer(fleetClient, localMachine?.daemon?.peer === true);
  // The machines a sender's address may name, so its « voir son fil » finds the session there (#81).
  const namesKey = JSON.stringify([peer?.name, peer?.machines.map(p => [p.direction, p.address]), machines.map(m => [m.id, m.label])]);
  const names = useMemo(() => machineNames(peer, machines), [namesKey]);   // namesKey says all it depends on
  // The asks as last read, for the island's « Voir » on one: it opens the Missions board of the ask's machine (#194).
  const asksNow = useRef(asks.asks);
  asksNow.current = asks.asks;
  const island = useIsland(fleetClient);
  const usage = useUsageView(fleetClient, machines);
  const footMachines = useMemo(() => machines.map(m => ({ id: m.id, label: m.label, offline: m.status === 'unreachable', count: sessions.filter(s => (s.machineId ?? 'local') === m.id).length })), [machines, sessions]);
  const mobile = useMobile(fleetClient);
  const mobileError = useMobileError(fleetClient);
  const sidebarOpenRig = useSidebarOpenRig(fleetClient, machines);
  const grouping = useGrouping();
  const tokenAbsence = useTokenAbsence(daemonTokenSource());
  const { t, lang } = useI18n();
  const [nav, navDispatch] = useReducer(shellReducer, undefined, () => initialNav(loadOverview()));
  // The machine the Rigs view shows (the rig launch modal opens on it). No « ! » on Rigs any more (the user, 2026-11-09).
  const [rigsMachine, setRigsMachine] = useRigsMachine(machines);
  // Read (and re-rendered on) only while the IDE shows the panel's Sortie.
  const rigEntries = useRigOutput(rigOutput, true);
  // « Au démarrage » (Settings › Workspace): the last workspace, a fixed disposition (its panels too; App applies it below, which
  // opens its shells again), or the atelier alone.
  const [boot] = useState(() => bootWorkspace(loadBoot(), loadIdeWorkspace(), loadDispositions(), ATELIER_TAB));
  // A bottom-panel shell's tab closed by the user (its ×, middle click, Ctrl+W, the menu) kills the shell (R9); a tab the model
  // drops by itself (reconcile, a move, a disposition applied) does not.
  // A routine's page with unsaved changes asks before its tab closes (routines mockup, card 4): App sets this once it knows.
  const closeGuard = useRef<(key: string) => boolean>(() => false);
  const [wsStore] = useState(() => createWorkspaceStore(boot.ws, { closed: key => { if (key.startsWith('terminal:shell:')) termStore.closeFree(key.slice('terminal:'.length)); }, guard: key => closeGuard.current(key) }));
  const ws = useWorkspace(wsStore);
  const [layout, setLayout] = useStored(() => ({ ...loadLayout(), ...boot.panels }), saveLayout);
  // « Dispositions »: the status bar's menu, the palette, Settings › Workspace (applied and saved below, once the panel is known).
  const dispositions = useDispositions();
  const [saveAsk, setSaveAsk] = useState(0);
  const currentDisposition = useCurrentDisposition();
  // Asking for the right panel folds the sidebar when that is what gives it room (layoutFor).
  const onLayout = useCallback((a: LayoutAction) => setLayout(l => layoutFor(l, a, window.innerWidth)), [setLayout]);
  termPanel.current.on = () => true;
  termPanel.current.toggle = () => onLayout({ type: 'toggle', panel: 'bottom' });
  const [openSession] = useOpenSession();
  const ideNow = useRef({ nav, openSession });
  ideNow.current = { nav, openSession };
  // The Tasks view (#40 D3): the task whose detail replaces the list, and `seen`, which counts the « Voir dans Tâches » that brought
  // one (the filters go back to All / Anyone).
  const [tasksView, setTasksView] = useState<{ task: string | null; seen: number }>({ task: null, seen: 0 });
  // What every child dispatches: the action routed (routeNav) to the navigation, the tabs and the panels. Stable, as the
  // reducer's own dispatch.
  // The section the Settings tab was last left on (set below, as the place changes): where Ctrl+, and the tab bring it back.
  const lastSettings = useRef<SectionId>('general');
  const dispatch = useCallback((a: NavAction) => {
    const r = routeNav(a, { isSeat: id => knownNow.current.find(s => s.id === id)?.rig != null, modalOpen: ideNow.current.nav.modal !== null, openSession: ideNow.current.openSession, lastSettings: lastSettings.current,
      // A new session tab starts on « Vue par défaut d'une session » (#300) when that is the Terminal and the session has a live
      // screen (startViewOf): the tab's view, OMP's rule and « no terminal → Fil » keep their priority, and changing the setting
      // leaves open tabs alone.
      startView: id => { const s = knownNow.current.find(x => x.id === id); return s && startViewOf(s, getDefaultView(), canShowScreen(s)) === 'terminal' ? 'terminal' : undefined; },
      // A single click in the explorer, the activity bar, the status bar or a tab asks for a preview (spec 2026-11-26-preview-tabs).
      how: clickIntent() });
    if (r.nav) navDispatch(r.nav);
    if (r.ws) wsStore.update(r.ws);
    // A « Voir dans Tâches » that shows the Tasks view remembers the view it replaces, so Ctrl / goes back there (review-qa2, 2a).
    if (r.layout?.type === 'showView' && r.layout.view === 'tasks') { const l = layoutNow.current; if (!(l.sideOpen && l.sideView === 'tasks')) beforeTasks.current = l.sideOpen ? l.sideView : null; }
    if (r.layout) onLayout(r.layout);
    if (r.tasks) { const task = r.tasks.task; setTasksView(x => ({ task, seen: x.seen + 1 })); }
  }, [wsStore, onLayout]);
  // The bottom panel: its terminals and its tab, for this run only (R15).
  const [panelStore] = useState(() => createPanelStore());
  const panel = usePanel(panelStore);
  // « par défaut » (R7): the shell last chosen in « + ▾ », while the menu still offers it.
  const [lastShell, setLastShell] = useState(loadLastShell);
  const shellRows = useMemo(() => shellMenu(avail ?? NO_SHELLS, machines, lastShell, t), [avail, machines, lastShell, t]);
  // Archives unfold and scroll on each change of this (0 never counts): nothing in the IDE asks for it yet.
  // The session page's « N sous-agents » bumps this; the tree unfolds that session and scrolls to it (0 never counts).
  const [revealCurrent, setRevealCurrent] = useState(0);
  // « Toutes les modifications »: the file each session's Changes tab is asked to show (its `n` grows at each ask).
  const [changesWant, setChangesWant] = useState<Record<string, { path: string; n: number }>>({});
  // The IDE's tab right-click menu: which tab, and where.
  const [tabMenu, setTabMenu] = useState<{ tab: Tab; at: { x: number; y: number }; doc: Document } | null>(null);
  // Its tab gone (closed, its session deleted), the menu goes, and does not come back with a new tab of the same key.
  useEffect(() => { if (tabMenu && !findTab(ws, keyOf(tabMenu.tab))) setTabMenu(null); }, [ws, tabMenu]);
  // What a session tab's page publishes for its menu (it has no heading row): the external terminal, the Story / Objectif.
  const [tabExtras] = useState(createTabExtras);
  const menuExtras = useTabExtras(tabExtras, tabMenu ? keyOf(tabMenu.tab) : null);
  // Every machine's daemon follows Desktop on its own, or from Settings › About (#48); while one updates, its restart is expected and silent.
  const update = useUpdate();
  const daemonUpdates = useDaemonUpdates(fleet, machines, daemonTarget(update), update.app);
  // The first launch on a new version shows its notes, once (#26). A version that brings clips shows « What's up ? » instead, its
  // notes one click away (D1 of docs/mockups/ledge-whats-up.html), and only once the window is on screen (D8).
  useEffect(() => {
    const app = update.app;
    const up = takeWhatsUp(app, WHATS_UP_RELEASES);
    const w = takeWhatsNew(app);
    if (up && app) {
      const notes: WhatsNewView = w ? { mode: 'updated', ...w } : { mode: 'installed', version: app, notes: installedNotes(app) };
      return whenWindowShown(() => openWhatsUp({ show: up, startup: true, notes }));
    }
    if (w) openWhatsNew({ mode: 'updated', ...w });
  }, [update.app]);
  const whatsNewShown = useWhatsNew() !== null;
  const whatsUpShown = useWhatsUp() !== null;
  const whatsNew = whatsNewShown || whatsUpShown;
  // Toasts and sounds from session changes (spec 2026-10-14 §10); `test()` is the Sounds section's Test.
  // Read at the moment an alert fires, never captured: set below once the place and the prefs are known.
  const watching = useRef<() => string | null>(() => null);
  const alerts = useAlerts({ sessions, machines, status, daemonUpdating: daemonUpdates.updating.has('local'), tasks: tasksApi.tasks }, { watching: () => watching.current() });
  // A device asking to be linked: the dialog below opens on any screen, the notification only while Desktop is behind.
  usePairingAlerts(mobile);
  useUsageNotify(usage.alerts, a => {
    const u = t.usage;
    const w = a.window;
    const window = alertWindowName(u, a.harness, w);
    return { title: u.notifyTitle(u.harness[a.harness] ?? a.harness), body: u.notifyBody(window, w.resetsAt ? resetLong(w.resetsAt, Date.now(), lang) : null, !!w.resetsAt && resetIsDate(w.resetsAt, Date.now())) };
  });
  // Decided here, at render: the dialog and the `inert` below change in one commit, so the Modal's focus return is not refused.
  const pairing = usePairingDialogState(mobile);
  // The tray's « Nouvelle session » opens its dialog; « Ne pas déranger » switches without showing the window.
  useEffect(() => onTrayAction(action => {
    if (action === 'dnd') setDnd(!getDnd());
    else if (action === 'new') dispatch({ type: 'modal', modal: { kind: 'launch' } });
  }), []);
  // Whether the terminal shows beside a session: it follows from one agent to the next and survives a restart.
  const [sessionPrefs, setSessionPrefs] = useStored(loadSessionPrefs, saveSessionPrefs);
  // The sessions as last rendered: whether a « Terminal » asked by id is an OMP seat's.
  const knownNow = useRef<readonly Session[]>([]);
  /** A terminal backend for `s`'s machine (AgentView's useHasBackend, read when a tab opens): a pseudo-terminal here, or its daemon
   *  streams panes. Without one « Vue par défaut : Terminal » opens on the Fil (#300 review). */
  const canShowScreen = (s: Pick<Session, 'machineId'>) => ptyBackend() !== null || machinesNow.current.find(m => m.id === (s.machineId ?? 'local'))?.daemon?.terminalStream === true;
  // The view an OMP seat's visit chose (viewShown): « Fil » holds while its page stays open, the preference left alone.
  const [seatView, setSeatView] = useState<{ id: string; view: SessionView } | null>(null);
  // Every « Terminal » (the session menu, a chat card, the island) opens the session's page on its Terminal view, the agent's screen.
  // An OMP seat opens on it anyway, the preference left alone. In the IDE, the tab just opened turns to its terminal view (if it
  // has one: a stopped OMP seat does not), the preference left alone too.
  const showTerminal = useCallback((id: string) => {
    dispatch({ type: 'open', id });
    const s = knownNow.current.find(x => x.id === id);
    const tab: Tab = { kind: s?.rig != null ? 'seat' : 'session', ref: id };
    if (hasTerminal(tab, s)) wsStore.update(w => setView(w, keyOf(tab), 'terminal'));
  }, [wsStore]);
  // « Open in Ledge » from the island: the shell has already brought the window forward; this shows what was asked.
  // Its « Voir » opens a preview, as a single click does (spec 2026-11-26-preview-tabs §5.2).
  useEffect(() => onOpenTarget(raw => asPreview(() => {
    const target = parseTarget(raw);
    if (target?.kind === 'terminal') showTerminal(target.id);
    else if (target?.kind === 'ask' || target?.kind === 'requests') {
      // A rig's question from the island: the sidebar's OpenRig menu, and the Missions board, whose « À toi » holds the requests
      // (#194), on the ask's machine (the local one for « requests »).
      const ask = target.kind === 'ask' ? asksNow.current.find(a => a.id === target.id) : undefined;
      setLayout(l => (l.sideOpen && l.sideView === 'rigs' ? l : layoutFor(l, { type: 'view', view: 'rigs' }, window.innerWidth)));
      dispatch({ type: 'openrig', machine: ask ? askMachine(ask) : ASKS_MACHINE, section: 'missions' });
    }
    else if (target?.kind === 'card') {
      // The island's « Voir le résultat » (suivi des demandes 3A): the sidebar's OpenRig menu, and the Missions board on that card.
      setLayout(l => (l.sideOpen && l.sideView === 'rigs' ? l : layoutFor(l, { type: 'view', view: 'rigs' }, window.innerWidth)));
      dispatch({ type: 'openrig', machine: target.machine, section: 'missions', card: target.id });
    }
    else if (target?.kind === 'routine') {
      // The island's « Voir » on a routine's item: the sidebar on Routines, the routine's page in front.
      setLayout(l => (l.sideOpen && l.sideView === 'routines' ? l : layoutFor(l, { type: 'view', view: 'routines' }, window.innerWidth)));
      wsStore.update(w => openAs(w, { kind: 'routine', ref: `${target.machine}:${target.id}` }));
    }
    else if (target) dispatch(targetAction(target));
  })), [showTerminal, wsStore]);
  // The Atelier in its own window (#21): what it opens shows here, this window brought forward; its closing gives it back.
  // The tray speaks the app's language and names the way back from do not disturb.
  const [dnd] = useDnd();
  useEffect(() => {
    setTrayLabels({ open: t.tray.open, newSession: t.tray.newSession, dnd: dnd ? t.tray.dndOff : t.tray.dnd, quit: t.tray.quit });
  }, [t, dnd]);

  const { place } = nav;
  const view = place.kind === 'settings' ? place.back.view : place.view;
  // Only the overview preferences survive a restart, never the place.
  useEffect(() => { saveOverview({ view, helpers: nav.helpers, paused: nav.paused }); }, [view, nav.helpers, nav.paused]);
  // A session or a project that went away takes the place back to what still exists (only a fleet change can make it
  // stale, hence the dependencies); reconcile returns the same state when nothing changes, and then nothing is dispatched.
  // An archived session keeps its page (it reads, read-only): only a session the daemon no longer lists at all takes the place away.
  const known = useMemo(() => [...sessions, ...fleetView.archived], [sessions, fleetView.archived]);
  knownNow.current = known;
  // The IDE's tabs follow (Review Focus 1): a session tab goes with its session, an archived one stays. Only a machine that has
  // said what it holds (`ready`) can close one: a tab kept from the last run stays while its machine connects, or while it is offline.
  const readyMachines = machines.filter(m => m.ready).map(m => m.id).join('\n');
  // Whether a tab may stay (or come back with Ctrl+Shift+T): a session's tab, its Changes and its Terminal go with it.
  const keepTab = useCallback((tab: Tab): boolean => {
    // A bottom-panel shell's tab: while its shell is there (none survives a restart).
    if (tab.kind === 'terminal' && tab.ref.startsWith('shell:')) return termStore.free(tab.ref) !== undefined;
    const sid = sessionOf(tab);
    if (sid === null) return true;
    const machine = splitId(sid)?.machine;
    return !machine || !readyMachines.split('\n').includes(machine) || known.some(s => s.id === sid);
  }, [known, readyMachines, termStore]);
  const keepTabNow = useRef(keepTab);
  keepTabNow.current = keepTab;
  useEffect(() => {
    if (reconcile(nav, known, projects) !== nav) navDispatch({ type: 'reconcile', sessions: known, projects });
    wsStore.update(w => reconcileTabs(w, keepTab));
  }, [known, projects, keepTab]);
  // The sessions whose tab was open, alive (ledge.ide.liveTabs): the memo follows the run; the one read at start says what a stop
  // killed. Once a session's machine is ready, each one now ended is resumed in its tab, once per run (the setting can turn it off).
  const [resumeOnStart] = useResumeOnStart();
  // Settings › Workspace › « Limites d’usage des comptes »: the IDE's status bar only (the old interface and New session keep theirs).
  const [showUsage] = useShowUsage();
  // Settings › Workspace › « Couleur du projet sur les onglets » (issue #124): the project's line on top of each session tab.
  const [tabColour] = useTabColour();
  const bootMemo = useRef<readonly string[] | null>(null);
  if (bootMemo.current === null) bootMemo.current = loadLiveTabs();
  const resumeSeen = useRef(new Set<string>());
  const resumeNow = useRef({ actions: null as SessionActions | null, notify: (_: string) => {} });
  useEffect(() => {
    const ready = new Set(readyMachines ? readyMachines.split('\n') : []);
    const before = loadLiveTabs();
    const memo = nextMemo(before, liveTabs(ws, known), ready);
    if (memo.join('\n') !== before.join('\n')) saveLiveTabs(memo);
    const { actions: acts, notify: say } = resumeNow.current;
    if (!acts) return;
    const due = bootMemo.current!.filter(id => ready.has(machineOf(id)) && !resumeSeen.current.has(id));
    const go = resumeOnStart ? toResume(due, known, acts.allowed) : [];
    // An ended session its machine cannot resume yet (its daemon's info not in) waits for it; every other one is settled.
    const later = resumeOnStart ? toResume(due, known, () => true).filter(id => !go.includes(id)) : [];
    for (const id of due) if (!later.includes(id)) resumeSeen.current.add(id);
    for (const id of go) acts.resume(id);
    if (go.length > 0) say(t.ide.resumed(go.length));
  }, [ws, known, machines, readyMachines, resumeOnStart, t]);
  // The tab in front is the NavState's place, so what reads the place (the shell's session state, N, Alt + ←/→, the sidebar's
  // highlight, the interface the switch falls back to) follows the tab: a session's page, the atelier (the overview, its filter
  // kept), Settings and the OpenRig page on the section and sub-place they were last left on.
  const front: Tab | undefined = focused(ws).tabs[focused(ws).active];
  // Issue #9: the session in front, on this machine, whose tool a report attaches.
  const reportSession = (() => { if (front?.kind !== 'session' && front?.kind !== 'seat') return undefined; const o = splitId(front.ref); return o?.machine === 'local' ? o.id : undefined; })();
  const reportCreated = (n: number, url: string | undefined) => notify(t.report.created(n), url ? { label: t.report.open, run: () => openUrl(url), tone: 'ok', undo: false } : undefined);
  const frontKey = front ? keyOf(front) : null;
  const lastOpenRig = useRef(new Map<string, { section?: OpenRigSection; role?: string; seat?: string }>());
  if (place.kind === 'settings') lastSettings.current = place.section;
  if (place.kind === 'openrig') lastOpenRig.current.set(place.machine ?? 'local', { ...(place.section ? { section: place.section } : {}), ...(place.role !== undefined ? { role: place.role } : {}), ...(place.seat !== undefined ? { seat: place.seat } : {}) });
  /** The NavAction that shows a non-agent tab where it was left. */
  const tabAction = useCallback((tab: Tab): NavAction | null => tab.kind === 'atelier' ? { type: 'home' }
    : tab.kind === 'settings' ? { type: 'settings', section: lastSettings.current }
    : tab.kind === 'openrig' ? { type: 'openrig', machine: tab.ref, section: 'missions', ...lastOpenRig.current.get(tab.ref) } : null, []);
  useEffect(() => {
    if (!front) return;
    const p = ideNow.current.nav.place;
    // Following the front tab never closes a dialog: a group's « + » focuses that group (its front tab changes) and opens
    // New session in the same click.
    const modal = ideNow.current.nav.modal;
    const go = (a: NavAction) => { navDispatch(a); if (modal) navDispatch({ type: 'modal', modal }); };
    if (front.kind === 'session' || front.kind === 'seat') {
      if (known.some(s => s.id === front.ref) && (p.kind !== 'session' || p.id !== front.ref)) go({ type: 'open', id: front.ref });
    } else if (front.kind === 'atelier') {
      if (p.kind !== 'overview') go({ type: 'home', project: (p.kind === 'settings' ? p.back : p).project });
    } else if (front.kind === 'settings') {
      if (p.kind !== 'settings') go(tabAction(front)!);
    } else if (front.kind === 'openrig') {
      if (p.kind !== 'openrig' || (p.machine ?? 'local') !== front.ref) go(tabAction(front)!);
    }
  }, [frontKey, known, place, tabAction]);

  const projectIdOf = useCallback((s: Session) => fleetProjectIdOf(s, projects, fleetProj.remotes), [projects, fleetProj.remotes]);
  const projectName = useCallback((s: Session) => {
    const id = projectIdOf(s);
    return (id && treeProjects?.projects.find(p => p.id === id)?.name) || t.side.unassigned;
  }, [projectIdOf, treeProjects, t]);
  const waits = useWaits(sessions);
  // Issue #16: the order the person chose, kept by the daemon (orderedSessions, shared with the phone and the TUI).
  const order = useMemo(() => (treeProjects ? sortSessions(sessions, { projectIds: treeProjects.projects.map(p => p.id), order: treeProjects.order, projectOf: projectIdOf }) : mainOrder(sessions, null)),
    [sessions, treeProjects, projectIdOf]);
  // Putting an agent away: drag and drop or « Ranger dans… » write a folder rule; the toast says how it went.
  const { notice, action: noticeAction, mark: noticeMark, notify, act: toastAct, undo } = useToast();
  // The mockup gestures' toast and workspace (ouvrir les maquettes), for the session's tab, the preview and the mission card.
  const mockupsEnv = useMemo(() => ({ notify, store: wsStore }), [notify, wsStore]);
  // Windows without WSL: the daemon Desktop runs on this PC, its notice above the editor and « Ledge a redémarré » when it is back.
  const nativeDaemon = useNativeDaemon(() => notify(t.native.restarted, undefined, 'ok'));
  // A device back with its passkey, or an attempt refused (docs/mockups/ledge-mobile-passkey, 5): « Voir » opens its row in Settings.
  useRecoveryToast(fleet, notify, id => { dispatch({ type: 'settings', section: 'mobile' }); requestDeviceView(id); });
  // « Rattacher à Ledge » (docs/mockups/ledge-rattacher.html): its answers become toasts, and a resume this window asked for opens
  // the session's terminal in a new tab, as « Son terminal » does.
  const adoptDeps = useMemo<AdoptEventDeps>(() => ({
    session: id => { const { sessions: live, archived } = daemonStore.getState(); return live.find(s => s.id === id) ?? archived.find(s => s.id === id); },
    notify: (text, mark) => notify(text, undefined, mark),
    openTerminal: s => { void openSessionTerminal(fleetClient, s, { fresh: true }).then(ok => { if (!ok) notify(t.session.terminal.openFailed(s.name)); }); },
    ready: machine => fleetClient.fleet?.machines().find(m => m.id === machine)?.ready ?? false,
    texts: t.session.adopt
  }), [fleetClient, notify, t]);
  useAdoptEvents(fleetClient, adoptDeps);
  // Applying a disposition (docs/mockups/ledge-ide-layouts-palette.html, « Appliquer »): its tabs whose session, rig or machine is
  // gone are left out and counted, its shells gone open again (same type, same folder), the shells open that it does not hold go
  // to the bottom panel (none is killed). Its name is shown from then on, with a « • » once the workspace changes.
  const machinesNow = useRef(machines);
  machinesNow.current = machines;
  const applyDisposition = useCallback(async (name: string): Promise<number | null> => {
    const d = loadDispositions().find(x => x.name === name);
    if (!d) return null;
    // A shell needs the terminals' chunk (openShell waits for it the same way).
    if (!loadedWorkspace()) { try { await loadWorkspace(); } catch { /* No shell then: ChunkBoundary says so where it is drawn. */ } }
    const machineIds = machinesNow.current.map(m => m.id);
    // A rig deleted on a machine still there is gone too (the board): each machine with a rig tab is read once, a few seconds at
    // most; one that does not answer, or whose OpenRig is stopped, keeps its tabs (nobody knows).
    const rigMachines = [...new Set(d.ws.groups.flatMap(g => g.tabs).filter(t => t.kind === 'rig').map(t => parseRigRef(t.ref)?.machine).filter((m): m is string => m !== undefined && machineIds.includes(m)))];
    const rigsSeen = new Map(await Promise.all(rigMachines.map(async m => [m, await readOpenRigOnce(fleetClient, m, RIG_READ_MS)] as const)));
    const keep = (tab: Tab) => {
      if (!keepTabNow.current(tab)) return false;
      // A rig or OpenRig tab of a machine removed (the machines known, it is not among them): gone.
      const rig = tab.kind === 'rig' ? parseRigRef(tab.ref) : null;
      const machine = rig ? rig.machine : tab.kind === 'openrig' ? tab.ref : undefined;
      if (machine !== undefined && machineIds.length > 0 && !machineIds.includes(machine)) return false;
      const seen = rig && rigsSeen.get(rig.machine);
      return !(rig && seen && rigGone(seen, rig.rig));
    };
    const r = plan(d, { keep, live: ref => { const f = termStore.free(ref); return f && { kind: f.kind, dir: f.dir }; }, spawn: spec => termStore.openFree(spec.kind, spec.dir), open: termStore.freeIds() });
    wsStore.update(() => r.ws);
    panelStore.update(p => ({ tab: p.tab, terms: r.panel }));
    const panels = { bottom: d.bottom, right: d.right };
    setLayout(l => ({ ...l, ...panels }));
    saveCurrent({ name: d.name, sig: signature(r.ws, panels) });
    return r.dropped;
  }, [wsStore, panelStore, termStore, setLayout, fleetClient]);
  const applyAndTell = useCallback((name: string) => {
    void applyDisposition(name).then(n => { if (n !== null) notify(n > 0 ? t.ide.dispositions.gone(name, n) : t.ide.dispositions.applied(name)); });
  }, [applyDisposition, notify, t]);
  // A fixed disposition at start: applied once, quietly (its shells open again).
  const bootApplied = useRef(false);
  useEffect(() => {
    if (bootApplied.current) return;
    bootApplied.current = true;
    if (boot.current === null) saveCurrent(null);
    else if (boot.current !== undefined) void applyDisposition(boot.current);
  }, [boot, applyDisposition]);
  const saveDisposition = useCallback((name: string) => {
    const list = loadDispositions();
    const panels = { bottom: layout.bottom, right: layout.right };
    const shellOf = (ref: string) => { const f = termStore.free(ref); return f && { kind: f.kind, dir: f.dir }; };
    saveDispositions(upsert(list, capture(name, wsStore.get(), panels, panelStore.get().terms, shellOf)));
    saveCurrent({ name, sig: signature(wsStore.get(), panels) });
    notify(list.some(x => x.name === name) ? t.ide.dispositions.replaced(name) : t.ide.dispositions.saved(name));
  }, [wsStore, panelStore, termStore, layout.bottom, layout.right, notify, t]);
  // Each usage alert is told once, in a toast (the user, 2026-11-09).
  useUsageTold(true, usage.alerts, notify, a => {
    const u = t.usage, w = a.window;
    const at = w.resetsAt ? resetShort(w.resetsAt, Date.now(), lang) : null;
    const line = a.level === 'full' ? u.alertFull(at, !!w.resetsAt && resetIsDate(w.resetsAt, Date.now())) : u.alertThreshold(w.pct, at);
    return t.ide.usageOnce(u.harness[a.harness] ?? a.harness, alertWindowName(u, a.harness, w), line);
  });
  // « Ranger dans… » and a drop: a session of another machine, or into one of its projects, is a placement (remoteSessionPlaced).
  const remoteFiling = useMemo(() => ({ remotes: fleetProj.remotes, setRemote: (machine: string, next: Projects) => fleet.setRemoteProjects(machine, next) }), [fleetProj.remotes, fleet]);
  const filing = useFiling({ fleet, projects, sessions, projectIdOf, notify, remote: remoteFiling, view: treeProjects });
  // A project taken over is ringed 1.5 s in the tree (design-ux, qitem-20261221185830-ca4b0717750e13ff).
  const [freshProject, setFreshProject] = useState<string | null>(null);
  useEffect(() => { if (!freshProject) return; const id = setTimeout(() => setFreshProject(null), 1500); return () => clearTimeout(id); }, [freshProject]);
  const remoteActions = useRemoteProjectActions({ fleet, projects: fleetProj, machines, notify, onTakenOver: setFreshProject });
  const sideRemote = useMemo(() => ({ actions: remoteActions, hidden: fleetProj.hidden, ready: !localDown && !!projects, fresh: freshProject,
    notes: fleetProj.notes.map(n => ({ ...n, label: machines.find(m => m.id === n.machine)?.label ?? n.machine })) }), [remoteActions, fleetProj, machines, localDown, projects, freshProject]);
  // The other machine's project open in its editor. Kept while that machine is away (#185 follow-up, docs/mockups/
  // ledge-remote-projects-ssh-texts.md §3): the tree drops its projects, but the editor stays open with the edit until it comes back.
  const openRemote = useRef<{ key: string; info: RemoteProjectInfo } | null>(null);
  const remoteEdited = ((): RemoteProjectInfo | null => {
    const key = nav.modal?.kind === 'project' ? nav.modal.edit : undefined;
    if (key === undefined) { openRemote.current = null; return null; }
    const now = remoteActions.of(key);
    if (now) { openRemote.current = { key, info: now }; return now; }
    const kept = openRemote.current;
    return kept?.key === key && remoteProjects.get(kept.info.machine)?.status !== 'online' ? kept.info : null;
  })();
  // Another machine's project, by its key: that machine's label (its mark in the atelier and « Ranger dans… »).
  const projectMachine = useCallback((id: string) => remoteActions.of(id)?.label ?? null, [remoteActions, fleetProj]);
  const remotesNow = useRef(fleetProj.remotes);
  remotesNow.current = fleetProj.remotes;
  // Issue #16: the order of projects and sessions, written to the local daemon (sessions.order, projects.set); a refusal is said.
  const orderWriter = useMemo<OrderWriter | undefined>(() => {
    if (!fleet) return undefined;
    const run = (send: () => void): FileResult => {
      if (!fleet.projects()) return 'outdated';
      try { send(); return 'sent'; } catch (e) { const name = e instanceof Error ? e.name : ''; return name === 'DaemonOffline' ? 'offline' : name === 'DaemonOutdated' ? 'outdated' : 'invalid'; }
    };
    return {
      sessions: (project, ids) => run(() => fleet.orderSessions(project, ids)),
      // The tree's projects, other machines' included (by key): this PC keeps their order (projectOrder), nothing goes to them.
      projects: next => run(() => {
        const pc = fleet.projects();
        if (pc) fleet.setProjects(withProjectOrder(pc, orderAfterMove(pc, remotesNow.current, next.projects.map(p => p.id))));
      }),
      onRefused: fn => fleet.onMachineMessage((machine, m) => {
        if (machine === 'local' && m.type === 'error' && m.request === 'sessions.order') fn(m.code ?? '');
      })
    };
  }, [fleet]);
  // Allow / Deny from the session (and the sidebar): one send per request; a refusal or a silence is said in the toast.
  // End, archive, resume, restore, delete (lot 8): the confirmation below; the atelier and the session page hand it their menus.
  const actions = useSessionActions({ client: fleetClient, sessions, archived: fleetView.archived, machines, errors, notify });
  resumeNow.current = { actions, notify };
  // The session menu, from the atelier's seats and the session page's header « … » (one at a time).
  // A rename asked from the session page or the atelier happens in the sidebar's tree: it is brought into view first.
  const sessionMenu = useContextMenu({ client: fleetClient, sessions, archived: fleetView.archived, projects: treeProjects?.projects ?? NO_PROJECTS, onShowTerminal: showTerminal,
    onRenameStart: () => { if (!(layout.sideOpen && layout.sideView === 'projects')) onLayout({ type: 'view', view: 'projects' }); } });
  const shared = useDecisions({ client: fleetClient, sessions, errors, notify });
  // Answering a request or sending a message keeps the session's tab, should it be a preview, from wherever it is done (spec
  // 2026-11-26-preview-tabs §5.4): its tab, the status bar.
  const decisions = useMemo((): Decisions => {
    const keep = (s: Session) => wsStore.update(w => pin(pin(w, keyOf({ kind: 'session', ref: s.id })), keyOf({ kind: 'seat', ref: s.id })));
    return { ...shared, decide: (s, ...a) => { keep(s); return shared.decide(s, ...a); }, reply: (s, ...a) => { keep(s); return shared.reply(s, ...a); }, answer: (s, ...a) => { keep(s); return shared.answer(s, ...a); } };
  }, [shared, wsStore]);
  // The sidebar's Ask Ledge, the same send as the chat panel: nothing goes out while the local daemon is offline (the chat still opens).
  const screenKeys = useRef<ScreenKeys>({ current: null }).current;
  // Drafts, reading positions and the last item seen, per session and subagent: they survive navigation, not a restart.
  const memory = useRef(createSessionMemory()).current;
  const session = place.kind === 'session' ? known.find(s => s.id === place.id) ?? null : null;
  // Ledge shows the agent's screen (focused window, pane open, agent tab active): that is the terminal in front, no sound.
  // In the IDE, the front tab of the focused group on its own view, never the stored preference.
  watching.current = () => watchedTab({ focused: document.hasFocus(), front, session: front && known.find(s => s.id === front.ref), helper: place.kind === 'session' && place.id === front?.ref ? place.helper : undefined });
  useEffect(preloadPlaces, []);
  // The view a session's page opens on (#300): « Vue par défaut d'une session » (Settings › General), which replaces the memory
  // of the last view. A view changed on the page lasts for that visit (`seatView`), for every session now. An OMP seat of OpenRig
  // (design-ux, 2026-11-03 12:23Z) keeps its rule: running, its Terminal view, « Fil » for the visit only; stopped, « Fil ».
  const defaultView = useDefaultView();
  const sessionView = seatView && session && seatView.id === session.id ? viewShown(session, seatView.view, seatView) : session ? startViewOf(session, defaultView, canShowScreen(session)) : defaultView;
  const placeId = place.kind === 'session' ? place.id : null;
  useEffect(() => { setSeatView(v => (v && v.id !== placeId ? null : v)); }, [placeId]);
  // Stable across renders: the page renders only for what it shows.
  const shownPrefs = useMemo(() => (sessionView === sessionPrefs.view ? sessionPrefs : { ...sessionPrefs, view: sessionView }), [sessionPrefs, sessionView]);
  const shown = useRef({ prefs: shownPrefs, seat: null as string | null });
  shown.current = { prefs: shownPrefs, seat: session?.id ?? null };
  const setShownPrefs = useCallback((fn: (p: SessionPrefs) => SessionPrefs) => {
    const { prefs, seat } = shown.current;
    const { view, ...rest } = fn(prefs);
    // The view is this visit's, never stored (#300: the setting replaces the memory of the last view).
    if (view !== prefs.view && seat !== null) setSeatView({ id: seat, view });
    if ((Object.keys(rest) as (keyof typeof rest)[]).some(k => rest[k] !== prefs[k])) setSessionPrefs(x => ({ ...x, ...rest }));
  }, [setSessionPrefs]);
  // An IDE session tab's prefs (R6): its own view, from the model (a change goes there, never to desktop.session), no right
  // panel, the rest shared. Kept per tab key, the same objects while nothing they hold changes, so what depends on their
  // identity (the Workspace's callbacks and effects on setPrefs) does not start over at each render. The page itself still
  // renders with the Shell (no memo boundary). A closed tab's entry goes with it.
  const tabPrefs = useRef(new Map<string, { base: SessionPrefs; prefs: SessionPrefs; set(fn: (p: SessionPrefs) => SessionPrefs): void }>());
  useEffect(() => {
    const open = new Set(ws.groups.flatMap(g => g.tabs.map(keyOf)));
    for (const k of tabPrefs.current.keys()) if (!open.has(k)) tabPrefs.current.delete(k);
  }, [ws]);
  const prefsOfTab = (tab: Tab, s: Session) => {
    const key = keyOf(tab);
    const view = tabView(tab, s);
    let e = tabPrefs.current.get(key);
    if (!e) {
      const set = (fn: (p: SessionPrefs) => SessionPrefs) => {
        const cur = tabPrefs.current.get(key)?.prefs;
        if (!cur) return;
        const { view: v, terminal: _, ...rest } = fn(cur);
        if (v !== cur.view) wsStore.update(w => setView(w, key, v));
        if ((Object.keys(rest) as (keyof typeof rest)[]).some(k => rest[k] !== cur[k])) setSessionPrefs(x => ({ ...x, ...rest }));
      };
      e = { base: sessionPrefs, prefs: { ...sessionPrefs, view, terminal: false }, set };
      tabPrefs.current.set(key, e);
    } else if (e.base !== sessionPrefs || e.prefs.view !== view) {
      e.base = sessionPrefs;
      e.prefs = { ...sessionPrefs, view, terminal: false };
    }
    return e;
  };
  // Ctrl + ² from outside a terminal (the thread, the reply, the panel's Modifications): the Terminal view, and the keyboard
  // into the agent's screen (or its banner's button when it cannot be typed into). A view just asked for draws its xterm in
  // the renders this key starts, so the focus waits for the next frame.
  const toTerminal = () => {
    // The tab in front of the focused group, if it has a terminal view (else the key is not taken).
    const s = front && known.find(x => x.id === front.ref);
    if (!front || !s || !hasTerminal(front, s)) return false;
    // A flip, as the tab menu's: on the terminal already (the focus is outside it), back to the thread.
    const toThread = tabView(front, s) === 'terminal';
    wsStore.update(w => setView(w, keyOf(front), toThread ? 'thread' : 'terminal'));
    requestAnimationFrame(() => (toThread ? focusThread() : focusAgentView(termStore, s.id)));
    return true;
  };
  // Ctrl + ² inside a terminal. From the agent's screen: back to the thread, where the keyboard was left. From a shell of the
  // panel: the keyboard goes back to the left view, which does not change.
  termThread.current = () => {
    const fromAgent = document.activeElement?.closest('.agent-view') !== null;
    if (front && (front.kind === 'session' || front.kind === 'seat')) {
      // The IDE: the view is the front tab's own; from the agent's screen it goes back to the thread, else the focus returns to the left view.
      const s = known.find(x => x.id === front.ref);
      if (fromAgent && s && tabView(front, s) === 'terminal') {
        wsStore.update(w => setView(w, keyOf(front), 'thread'));
        requestAnimationFrame(focusThread);
      } else if (s && tabView(front, s) === 'terminal') focusAgentView(termStore, s.id);
      else focusThread();
      return;
    }
    if (fromAgent && sessionView === 'terminal') {
      setShownPrefs(p => ({ ...p, view: 'thread' }));
      requestAnimationFrame(focusThread);
    } else if (sessionView === 'terminal' && session) focusAgentView(termStore, session.id);
    else focusThread();
  };
  // A bottom-panel shell (IDE lot 5), in `dir` (R6: see shellDir). Its xterm comes with the session page's chunk: the shell opens
  // once the chunk is there. The shell opened takes the keyboard once its view is in (`focusShell`, claimed by FreeShellView).
  const shellsNow = useRef({ rows: shellRows, avail, notify });
  shellsNow.current = { rows: shellRows, avail, notify };
  const opening = useRef(0);
  const layoutNow = useRef(layout);
  /** The sidebar's view before Ctrl / showed Tasks, null when it was closed (#40 D3). */
  const beforeTasks = useRef<SideView | null>(null);
  layoutNow.current = layout;
  const focusShell = useRef<string | null>(null);
  const claimFocus = useCallback((id: string) => { if (focusShell.current !== id) return false; focusShell.current = null; return true; }, []);
  /** R6: a WSL shell starts where the session of the focused group's front tab works, else at home. */
  const shellDir = useCallback((sid: string | null = sessionOf(focused(wsStore.get()).tabs[focused(wsStore.get()).active])) => {
    const s = sid === null ? undefined : knownNow.current.find(x => x.id === sid);
    return s ? s.workdir ?? s.cwd : '';
  }, [wsStore]);
  const openShell = useCallback((kind: ShellKind, dir: string, then: (id: string) => void, intro?: string) => {
    const run = () => {
      const id = termStore.openFree(kind, dir);
      if (intro && termStore.free(id)?.status === 'running') termStore.surface(id)?.write(`${intro}\r\n`);
      focusShell.current = id;
      then(id);
    };
    if (loadedWorkspace()) { run(); return; }
    opening.current += 1;
    // A chunk that fails to load: no shell (the places that need the chunk say so themselves, ChunkBoundary).
    void loadWorkspace().then(run).catch(() => {}).finally(() => { opening.current -= 1; });
  }, [termStore]);
  /** « par défaut » (R7): the shell last chosen while the menu offers it, else WSL; before the shells are known, the last chosen. */
  const pickDefault = useCallback((): ShellKind => (shellsNow.current.avail === null ? loadLastShell() : defaultShell(shellsNow.current.rows, loadLastShell())), []);
  /** A shell into the panel, on Terminaux, the panel shown. The default shell of a panel shown empty (`auto`) does not show it
   *  again if it was hidden while the shell opened. */
  const panelShell = useCallback((kind: ShellKind, auto = false, at?: { dir: string; intro: string }) => openShell(kind, at?.dir ?? menuDir(kind, shellDir()), id => {
    panelStore.update(p => openTerm(p, id));
    if (!auto || layoutNow.current.bottom) onLayout({ type: 'show', panel: 'bottom', on: true });
  }, at?.intro), [openShell, shellDir, panelStore, onLayout]);
  // The panel shown with no terminal (Ctrl+J, its button, a restart with it shown) opens the default shell (R7): once per showing,
  // and only once the shells are known (before, the default could not be told).
  const bottomWas = useRef(false);
  const wantDefault = useRef(false);
  const bottomOn = layout.bottom;
  useEffect(() => {
    const was = bottomWas.current;
    bottomWas.current = bottomOn;
    if (!bottomOn) { wantDefault.current = false; return; }
    if (!was) wantDefault.current = true;
    if (!wantDefault.current || avail === null) return;
    wantDefault.current = false;
    if (panelStore.get().terms.length > 0 || opening.current > 0) return;
    panelShell(pickDefault(), true);
  }, [bottomOn, avail, panelStore, panelShell, pickDefault]);
  const panelClose = useCallback((ref: string) => {
    if (ref.startsWith('shell:')) termStore.closeFree(ref);
    panelStore.update(p => removeTerm(p, ref));
    if (panelStore.get().terms.length > 0) return;
    onLayout({ type: 'show', panel: 'bottom', on: false });
    shellsNow.current.notify(t.ide.panel.lastClosed);
  }, [termStore, panelStore, onLayout, t]);
  // A tile dragged into the dock: its terminal tab where it was dropped, the same shell or agent screen (its view moves the
  // xterm, nothing is relaunched). The panel emptied so hides, without « Dernier terminal fermé » (nothing was closed).
  const panelToDock = useCallback((ref: string, to: { group: string; index?: number } | { rightOf: string } | { below: string } | { window: 'new' }) => {
    const r = tileToDock({ ws: wsStore, panel: panelStore, terms: termStore }, ref, to);
    if (r.moved && r.empty) onLayout({ type: 'show', panel: 'bottom', on: false });
  }, [termStore, panelStore, wsStore, onLayout]);
  // A dock tab dropped on the panel: a terminal leaves the model by `update`, not the store's `close` (no kill, R9; not
  // remembered for Ctrl+Shift+T), and comes back as a tile (BottomPanel refuses any other tab).
  const dockToPanel = useCallback((key: string, onto?: string, where?: 'beside' | 'end') => {
    if (!isTerminalRef(key)) return;
    const ref = key.slice('terminal:'.length);
    if (ref.startsWith('agent:')) termStore.handOver(ref.slice('agent:'.length), key, panelViewer(ref));
    wsStore.update(w => dropTab(w, key));
    panelStore.update(p => onto ? (where === 'beside' ? besideTerm(p, ref, onto) : where === 'end' ? joinTerm(p, ref, onto) : stackTerm(p, ref, onto)) : addTerm(p, ref));
    shellsNow.current.notify(t.ide.panel.broughtBack);
  }, [termStore, wsStore, panelStore, t]);
  // The pairing dialog, like a confirmation, owns the keyboard while it shows (it takes Escape itself, before this listener).
  // The tab keys (VS Code's): Ctrl W closes the focused group's active tab (remembered for Ctrl Shift T), or the group when empty.
  // Ctrl+B and Ctrl+J toggle the sidebar and the bottom panel; Ctrl+/ shows the Tasks view (#40 D3).
  const ideKeys = useMemo((): IdeKeys => ({ tasks: () => {
    // Ctrl / (#40 D3): the Tasks view; on it, back to the view shown before (the sidebar closed again if it was).
    const l = layoutNow.current;
    if (l.sideOpen && l.sideView === 'tasks') { const back = beforeTasks.current; onLayout(back ? { type: 'showView', view: back } : { type: 'show', panel: 'side', on: false }); return; }
    beforeTasks.current = l.sideOpen ? l.sideView : null;
    onLayout({ type: 'showView', view: 'tasks' });
  }, toggle: (panel: 'side' | 'bottom') => { onLayout({ type: 'toggle', panel }); }, split: () => wsStore.update(w => splitGroup(w, w.focus)), newSessionAnywhere: true as const,
    closeTab: () => { const g = focused(wsStore.get()); const tab = g.tabs[g.active]; if (tab) wsStore.close(keyOf(tab)); else wsStore.update(w => closeGroup(w, g.id)); },
    reopenTab: () => wsStore.reopen(t => keepTabNow.current(t)),
    cycleTab: step => wsStore.update(w => cycleTab(w, w.focus, step)),
    // Ctrl+Shift+² outside a terminal: back into the front tab's terminal, if it shows one (Ctrl+Shift+² inside left it).
    enterTerminal: () => {
      const g = focused(wsStore.get());
      const tab = g.tabs[g.active];
      const s = tab && knownNow.current.find(x => x.id === tab.ref);
      if (!tab || !s || !hasTerminal(tab, s) || tabView(tab, s) !== 'terminal') return false;
      focusAgentView(termStore, s.id);
      return true;
    },
    // The keyboard follows, onto the group's front tab: out of a terminal too (Ctrl+1…9 typed in one, `termPanel.group`).
    focusGroup: n => {
      if (!wsStore.get().groups.filter(g => g.window === MAIN)[n - 1]) return;
      wsStore.update(w => focusNth(w, n));
      requestAnimationFrame(() => focusFrontTab());
    },
    moveTab: step => wsStore.update(w => moveActive(w, step)), moveTabVertical: step => wsStore.update(w => moveActiveVertical(w, step)) }), [onLayout, wsStore, termStore, dispatch]);
  termPanel.current.group = n => ideKeys.focusGroup?.(n);
  useKeys(dispatch, { state: nav, order, screen: screenKeys, undo, confirming: actions.pending ? { cancel: actions.cancel } : pairing ? { cancel: pairing.dismiss } : null, toTerminal, ide: ideKeys });
  const close = () => dispatch({ type: 'modal', modal: null });
  // Bumped by each broadcast that reached someone: the sidebar's selection, kept until then, is emptied.
  const [broadcastSent, setBroadcastSent] = useState(0);
  // Whom a broadcast dialog writes to, as its title names them: the project's name, or the picked sessions' names.
  const addressees = (to: BroadcastTo) => ('project' in to ? projects?.projects.find(x => x.id === to.project)?.name ?? to.project
    : to.sessions.map(id => sessions.find(s => s.id === id)?.name ?? id).join(', '));
  // The New session form starts on the overview's project filter (a project id, not « all » nor « none »).
  const base = place.kind === 'settings' ? place.back : place;
  const filter = base.project !== 'all' && base.project !== 'none' ? base.project : undefined;
  // Launching from the form: one at a time, nothing optimistic. Once the daemon says launched, the form closes, the filter
  // shows the launch's table, the seat lights and the notice names who starts where.
  // `where`: the IDE modal's « Ouvrir » (the old form has none).
  const launched = useRef<{ name: string; project: string; projectId: string; where?: LaunchWhere } | null>(null);
  const launcher = useLaunch(fleetView, id => {
    const preview = launched.current;
    // The table is the launched session's own, once listed (the daemon lists it before answering), or none (« Sans projet »: the
    // form's project is no table then, as for a chat card); the preview's until then.
    const s = sessions.find(x => x.id === id);
    const ownId = s ? projectIdOf(s) : null;
    const own = ownId ? projects?.projects.find(p => p.id === ownId) : undefined;
    const table = own ? { id: own.id, name: own.name } : s ? { id: 'none', name: null } : preview ? { id: preview.projectId, name: preview.project } : null;
    dispatch({ type: 'modal', modal: null });
    // In the IDE the session opens where the modal's « Ouvrir » said, and the overview's filter stays. No `where` in the preview
    // (`?? openSession`): a launch sent from the old form, answered after the IDE switch was turned on.
    dispatch({ type: 'open', id, where: preview?.where ?? ideNow.current.openSession });
    filing.markSeated(id);
    const name = s?.name ?? preview?.name ?? '';
    if (table) notify(table.name !== null ? t.launch.started(name, table.name) : t.launch.startedNoTable(name));
  });
  // The form closed (Escape, Cancel, another dialog): nothing is waited for any more; a late answer is not announced.
  const { reset: resetLaunch } = launcher;
  useEffect(() => { if (nav.modal?.kind !== 'launch') resetLaunch(); }, [nav.modal?.kind, resetLaunch]);
  // A chat card's project proposal (lot 11): the editor opens on it, as Settings › Projects' « Review » does; nothing is written before its button.
  const openProposal = useCallback((pid: string) => dispatch({ type: 'modal', modal: { kind: 'project', proposal: pid } }), []);
  // A project the daemon confirmed: the editor closes and the notice says what happened (with the agents filed, for a new one).
  const projectSaved = (id: string, created: boolean, filed: Session[]) => {
    dispatch({ type: 'modal', modal: null });
    const name = treeProjects?.projects.find(p => p.id === id)?.name ?? projects?.projects.find(p => p.id === id)?.name ?? id;
    notify(!created ? t.projects.saved(name)
      : filed.length > 0 ? t.projects.createdWith(name, filed.map(s => s.name))
      : t.projects.created(name));
  };

  // A deletion the daemon confirmed: the editor closes; a filter on the deleted project goes back to All, wherever we are
  // (a session page stays open, its agent now elsewhere); the notice says where its agents went.
  const projectDeleted = (id: string, name: string, moveTo: string | null, agents: number) => {
    dispatch({ type: 'modal', modal: null });
    if (base.project === id) dispatch({ type: 'filter', project: 'all' });
    const d = t.projects.delete;
    const to = moveTo === null ? null : treeProjects?.projects.find(p => p.id === moveTo)?.name ?? projects?.projects.find(p => p.id === moveTo)?.name ?? moveTo;
    notify(d.done(name) + (agents === 0 ? '' : to === null ? d.doneNone(agents) : d.doneMoved(agents, to)));
  };

  // What the Settings page's sections receive; « Setting saved · … » goes through the app's toast, once per accepted change
  // (in the language just chosen, for the language itself: the render that speaks it has not happened yet).
  const settings: SettingsContext = {
    notify: (text, mark) => notify(text, undefined, mark), saved: (what, l) => notify((l ? messagesFor(l) : t).settings.saved(what)), fleet, client: fleetClient, machines, projects, island, mobile, mobileError, projectIdOf, remote: { fleet: fleetProj, actions: remoteActions, ready: !localDown && !!projects }, sessions, dispatch, alerts, daemonUpdates,
    lang, setLang, paused: nav.paused, applyDisposition: applyAndTell
  };

  // A dialog over the application (a modal, a confirmation, the rename dialog): what lies behind it, the title bar's controls
  // included, takes neither clicks nor the focus.
  // The rename is a field in the tree now (docs/mockups/ledge-sidebar-names.html, card 2), no dialog: it leaves the shell live.
  const blocked = nav.modal !== null || actions.pending !== null || whatsNew || pairing !== null;

  // The explorer's session menu in the IDE: open to the right, the agent's terminal tab beside the group that holds the session's
  // tab (linked; R3 for a seat; the session opened first where the setting says if it is not), a seat's message (the reply focused, R4).
  // « Ouvrir dans… » (lot 11, docs/mockups/ledge-ide-open-in.html): success shows nothing; the editor missing and Zed on a WSL
  // folder say so with a « Réglages » button (not an undo: no Ctrl Z); a failed launch says why.
  const [editor] = useEditor();
  const tell = (text: string, settings?: boolean) => notify(text, settings ? { label: t.ide.openIn.settings, run: () => dispatch({ type: 'settings', section: 'workspace' }), undo: false } : undefined);
  const openInEditor = (s: Session) => {
    void openSessionInEditor(s, machines, editor, t.ide.openIn).then(n => {
      if (n) tell(n.text, n.settings);
    });
  };
  const editorEntry = { name: EDITOR_NAMES[editor], open: openInEditor };
  const ideSessionMenu: SessionMenuIde = {
    openRight: s => dispatch({ type: 'open', id: s.id, where: 'right' }),
    terminal: s => {
      const key = keyOf({ kind: s.rig != null ? 'seat' : 'session', ref: s.id });
      if (!findTab(wsStore.get(), key)) dispatch({ type: 'open', id: s.id });
      wsStore.update(w => { const hit = findTab(w, key); return hit ? beside(w, hit.group.id, 'terminal', s.id) : w; });
    },
    hasTerminal: s => hasTerminal({ kind: s.rig != null ? 'seat' : 'session', ref: s.id }, s),
    message: s => dispatch({ type: 'open', id: s.id, focus: 'reply' }),
    editor: editorEntry
  };
  // Lot 8b: every machine's pull and merge requests.
  // A machine down keeps its last read, dimmed; a reachable one shows what it sends (review P2, useForge).
  const forge = useForge(fleet);
  // Issue #3: a request's tab reads in the whole list (followed and the account's own); the filter of « MR et PR » lives with the window.
  const prOf = (id: string) => forge.listed.find(p => p.id === id);
  // Routines (docs/mockups/ledge-routines.html): every machine's, their requests (tasks given to Ledge that carry
  // `routine`), the session each wakes, and what its page tells the app (unsaved changes, the close question).
  const routines = useRoutines(fleet);
  const routineProposals = useMemo(() => proposalsOf(tasksApi.tasks), [tasksApi.tasks]);
  // An agent's report (issue #9), answered from the Tasks view (#40 D5).
  const reportHandlers: ReportHandlers = { client: fleetClient, desktop: desktopVersion, onEdit: task => dispatch({ type: 'modal', modal: { kind: 'report', task } }), onCreated: reportCreated, onOpenUrl: url => { void openUrl(url); } };
  const homeOf = (m: string) => machines.find(x => x.id === m)?.daemon?.home;
  const routineSession = (r: FleetRoutine) => sessionOfRoutine(r, known, homeOf(r.machineId));
  const routineTab = (ref: string): Tab => ({ kind: 'routine', ref });
  const openRoutineRef = (ref: string, where?: 'right') => wsStore.update(w => openAs(w, routineTab(ref), where));
  const showRoutinesView = () => { if (!(layout.sideOpen && layout.sideView === 'routines')) onLayout({ type: 'view', view: 'routines' }); };
  const routineActions = useRoutineActions(fleet, t.routines, notify, ref => { showRoutinesView(); openRoutineRef(ref); }, routines, (r, path) => homeLabel(path, homeOf(r.machineId)));
  const runRoutine = (r: FleetRoutine) => { const s = routineSession(r); routineActions.run(r, r.target.name, !!s && !s.offline && s.state !== 'exited'); };
  const openRoutineSession = (r: FleetRoutine) => { const s = routineSession(r); if (s) dispatch({ type: 'open', id: s.id }); };
  // « Supprimer… » from the sidebar opens the page on its question; « Programmer à nouveau… » a prefilled « Nouvelle routine ».
  const [routineDelete, setRoutineDelete] = useState<{ ref: string; n: number } | null>(null);
  const [newPrefill, setNewPrefill] = useState<{ draft: SpecDraft | null; n: number }>({ draft: null, n: 0 });
  const showNewRoutine = (draft: SpecDraft | null) => { setNewPrefill(x => ({ draft, n: x.n + 1 })); openRoutineRef(NEW_ROUTINE_REF); };
  // « Programmer à nouveau… » replaces an open « Nouvelle routine », asking first when it has changes (design-ux point 9).
  const openNewRoutine = (draft: SpecDraft | null = null) => {
    const key = `routine:${NEW_ROUTINE_REF}`;
    if (draft && routineDirt.current.get(key)?.dirty && findTab(wsStore.get(), key)) setCloseAsk({ key, then: () => showNewRoutine(draft) });
    else showNewRoutine(draft);
  };
  // The clock asks to light a session's routines in the sidebar when it has several (card 12).
  const [routinesLit, setRoutinesLit] = useState<ReadonlySet<string>>(new Set());
  const routineDirt = useRef(new Map<string, PageDirt>());
  const [dirtyRoutines, setDirtyRoutines] = useState<ReadonlySet<string>>(new Set());
  const [closeAsk, setCloseAsk] = useState<{ key: string; then?: () => void } | null>(null);
  const closePass = useRef<string | null>(null);
  closeGuard.current = key => {
    if (!key.startsWith('routine:') || closePass.current === key || !routineDirt.current.get(key)?.dirty) return false;
    setCloseAsk({ key });
    return true;
  };
  const closeNow = (key: string) => { closePass.current = key; wsStore.close(key); closePass.current = null; routineDirt.current.delete(key); setDirtyRoutines(s => { const n = new Set(s); n.delete(key); return n; }); };
  const onRoutineDirt = (key: string) => (d: PageDirt) => {
    routineDirt.current.set(key, d);
    setDirtyRoutines(s => (s.has(key) === d.dirty ? s : (() => { const n = new Set(s); if (d.dirty) n.add(key); else n.delete(key); return n; })()));
  };
  const routinesConnecting = !machines.find(m => m.id === 'local')?.daemon && !localDown;
  // The machines that keep routines (card 28): with more than one, a title per machine and the Machine field.
  const routineMachines = machines.filter(m => m.daemon?.routines || routines.some(r => r.machineId === m.id))
    .map(m => ({ id: m.id, label: m.label ?? m.id, up: m.ready && m.status !== 'unreachable', agy: !m.daemon || !!m.daemon.agy }));
  const [newMachine, setNewMachine] = useState('local');
  // A routine's tab whose routine went (card 28): known gone once it was seen this run, or once its machine has answered a while.
  const seenRoutines = useRef(new Set<string>());
  for (const r of routines) seenRoutines.current.add(routineRef(r));
  const [routinesSettled, setRoutinesSettled] = useState(false);
  useEffect(() => { const timer = setTimeout(() => setRoutinesSettled(true), 4000); return () => clearTimeout(timer); }, []);
  const routineGone = (ref: string) => !findRoutine(routines, ref) && (seenRoutines.current.has(ref)
    || (routinesSettled && !!routineMachines.find(m => m.id === ref.slice(0, ref.indexOf(':')))?.up));
  const routineClock = (s: Session) => {
    const rs = routinesOfSession(s, routines, homeOf(s.machineId ?? 'local'));
    if (!rs.length) return null;
    const next = rs.map(r => r.nextRuns?.[0] ?? r.nextRun).find((x): x is string => !!x);
    const when = next ? whenLabel(next, new Date(), lang, t.routines) : '—';
    return {
      tip: rs.length > 1 ? t.routines.clockTipN(rs.length, when) : t.routines.clockTip(rs[0]!.name, when),
      onClick: () => {
        showRoutinesView();
        if (rs.length === 1) { setRoutinesLit(new Set()); openRoutineRef(routineRef(rs[0]!)); } else setRoutinesLit(new Set(rs.map(routineRef)));
      }
    };
  };
  const [prsFilter, setPrsFilter] = useState<PrsFilter>(NO_PRS_FILTER);
  const machineLabel = (id: string) => machines.find(m => m.id === id)?.label ?? id;
  /** A request's agent: the session or seat on its branch (the most recently active). */
  const prAgentOf = (p: FleetPullRequest) => p.sessions.map(id => known.find(s => s.id === id)).find((s): s is Session => !!s);
  // #299: a free shell's tab follows its folder (P;Cwd, design-ux qitem-20261113103231): « WSL · Ubuntu 1 · ledge ».
  useSyncExternalStore(useCallback((fn: () => void) => termStore.subscribe(fn), [termStore]), () => termStore.freeIds().map(id => termStore.free(id)?.cwd ?? '').join('\n'));
  const shellName = (id: string) => {
    const f = termStore.free(id);
    if (!f?.cwd) return f?.title;
    const m = f.kind === 'wsl' || f.kind === 'ledge' ? machines.find(x => x.id === 'local') : f.kind.startsWith('ssh:') ? machines.find(x => x.id === f.kind.slice(4)) : undefined;
    return `${f.title} · ${dirLabel(f.cwd, f.startCwd ?? null, m?.daemon?.home)}`;
  };
  const title = (tab: Tab) => tabTitle(tab, { session: id => known.find(s => s.id === id), t, machine: id => machines.find(m => m.id === id)?.label, shell: shellName, pr: id => prOf(id)?.ref, routine: ref => findRoutine(routines, ref)?.name });
  /** The whole title and the whole path, a free shell's tab's tooltip (#299). */
  const shellTip = (tab: Tab) => { const f = tab.kind === 'terminal' && tab.ref.startsWith('shell:') ? termStore.free(tab.ref) : undefined; return f?.cwd ? `${f.title} — ${f.cwd}` : undefined; };
  // The main window's active group, kept while the focus is in a detached window: where « Ramener » gives the atelier back.
  const mainFocus = useRef<string | null>(null);
  if (ws.groups.some(g => g.id === ws.focus && g.window === MAIN)) mainFocus.current = ws.focus;
  // « Détacher » (v27): the atelier tab, alone, in a new window; « Ramener », back to the main window's active group.
  const detachAtelier = () => wsStore.update(w => moveTab(w, keyOf(ATELIER_TAB), { window: 'new' }));
  const attachAtelier = () => wsStore.update(w => {
    const main = w.groups.find(g => g.id === mainFocus.current && g.window === MAIN) ?? w.groups.find(g => g.window === MAIN)!;
    return moveTabTo(w, keyOf(ATELIER_TAB), { group: main.id });
  });
  // A detached window's name (lot 9, v27): « Pim · ledge » for a session, « dev-front · ledge-dev » for a seat, else the tab's title.
  const windowTitle = (tab: Tab) => {
    const s = tab.kind === 'session' || tab.kind === 'seat' ? known.find(x => x.id === tab.ref) : undefined;
    return s ? `${labelledName(s)} · ${s.rig ? s.rig.name : projectName(s)}` : title(tab);
  };
  /** #128 « Pages »: where tab `key` can go, named: a new window, the windows already open (a detached one under its
   *  front tab's name, a second one of the same name numbered; the main window as null), its group into a new window. */
  const tabMoves = (key: string) => {
    const m = pageMoves(ws, key);
    if (!m) return null;
    const seen = new Map<string, number>();
    const names = new Map(pages(ws).map(p => {
      const base = p.front ? windowTitle(p.front) : '';
      const n = (seen.get(base) ?? 0) + 1;
      seen.set(base, n);
      return [p.window, n > 1 ? `${base} (${n})` : base] as const;
    }));
    return {
      newWindow: m.newWindow ? () => wsStore.update(w => moveTab(w, key, { window: 'new' })) : undefined,
      to: m.to.map(win => ({ id: win, name: win === MAIN ? null : names.get(win) ?? win, onSelect: () => wsStore.update(w => moveToWindow(w, key, win)) })),
      group: m.group ? () => wsStore.update(w => detachGroup(w, m.group!)) : undefined
    };
  };
  // The IDE shell: the pieces, in tabs and panels.
  const ideShell = (() => {
    const waiting = waitingSessions(sessions, waits);
    // Projects' badge (#40 D7): the sessions waiting, red for an approval, else amber for a question; the routines have their own.
    const badge = { perm: waiting.filter(s => dotOf(s) === 'approval').length, ask: waiting.filter(s => dotOf(s) === 'question').length };
    const label = (tab: Tab): ReactNode => (tab.kind === 'session' || tab.kind === 'seat'
      ? <SessionTabLabel session={known.find(s => s.id === tab.ref)} tab={tab} title={title(tab)} client={fleetClient}
        colour={tabProjectColour(known.find(s => s.id === tab.ref), projects, tabColour)}
        helper={nav.place.kind === 'session' && nav.place.id === tab.ref && nav.place.helper ? { id: nav.place.helper } : null} />
      : tab.kind === 'changes' || (tab.kind === 'terminal' && sessionOf(tab) !== null) ? <ChangesTabLabel session={known.find(s => s.id === sessionOf(tab))} title={title(tab)} />
      : tab.kind === 'pr' ? <IdePrTabLabel pr={prOf(tab.ref)} title={title(tab)} />
      : tab.kind === 'routine' ? <RoutineTabLabel title={title(tab)} dirty={dirtyRoutines.has(keyOf(tab))} />
      // The title in `.tab-name`, as every other label: what a preview's italic applies to.
      : <span className="tab-name" {...(shellTip(tab) ? { title: shellTip(tab) } : {})}>{title(tab)}</span>);
    const alert = (tab: Tab) => (tab.kind === 'session' || tab.kind === 'seat' ? tabAlert(known.find(s => s.id === tab.ref)) : null);
    const body: TabBody = tab => {
      const tnav = tabNav(nav, tab, lastSettings.current);
      if (tab.kind === 'session' || tab.kind === 'seat') {
        const s = known.find(x => x.id === tab.ref);
        if (!s) return null;
        const tp = prefsOfTab(tab, s);
        return <SessionPlace client={fleetClient} session={s} nav={tnav} dispatch={dispatch} decisions={decisions} waits={waits} memory={memory} notify={notify} actions={actions} tasksApi={tasksApi} onRename={sessionMenu.rename}
          prefs={tp.prefs} setPrefs={tp.set} onRevealCurrent={() => setRevealCurrent(n => n + 1)} ide onShell={(s, intro) => { const at = sessionShell(s, machines); panelShell(at.kind, false, { dir: at.dir, intro: intro(at) }); }}
          project={projectLabel(s, projectName)} besideLink={changesBeside(ws, keyOf(tab))}
          mockupsLink={changesBeside(ws, keyOf(tab), 'mockups')}
          onMockups={() => wsStore.update(w => { const hit = findTab(w, keyOf(tab)); const how = clickIntent(); return hit ? beside(how?.from ? pin(w, how.from) : w, hit.group.id, 'mockups', s.id, how?.preview ? { preview: true } : {}) : w; })}
          pr={prOfSession(forge.prs, s.id) ?? null} onPr={() => { const p = prOfSession(forge.prs, s.id); if (p) onTab({ kind: 'pr', ref: p.id }); }}
          prUnknown={sessionForge(forge.prs, forge.forges, forge.followed, s.id) ?? null} prMachine={machineLabel(s.machineId ?? 'local')}
          onPrUnknown={() => { if (!(layout.sideOpen && layout.sideView === 'prs')) onLayout({ type: 'view', view: 'prs' }); }}
          onChanges={path => {
            if (path) setChangesWant(m => ({ ...m, [s.id]: { path, n: (m[s.id]?.n ?? 0) + 1 } }));
            wsStore.update(w => { const hit = findTab(w, keyOf(tab)); const how = clickIntent(); return hit ? beside(how?.from ? pin(w, how.from) : w, hit.group.id, 'changes', s.id, how?.preview ? { preview: true } : {}) : w; });
          }} />;
      }
      // « +N −N »'s tab: an action clicked there brings the session's tab forward (R10).
      if (tab.kind === 'changes') {
        const s = known.find(x => x.id === tab.ref);
        return s ? <ChangesPlace client={fleetClient} session={s} notify={notify} onTouch={() => dispatch({ type: 'open', id: s.id })} want={changesWant[s.id] ?? null} /> : null;
      }
      // A bottom-panel shell in a tab: the kind row (`shell`), then its xterm; closing the tab kills it (R9, wsStore's `closed`).
      if (tab.kind === 'terminal' && tab.ref.startsWith('shell:')) {
        return termStore.free(tab.ref) ? (
          <div className="ide-term"><div className="ide-term-kind"><span className="chip-k">{t.ide.panel.shellKind}</span></div><FreeShellPlace id={tab.ref} claimFocus={claimFocus} /></div>
        ) : null;
      }
      // An agent's terminal in a tab of its own; a seat's is a read-only capture (R3).
      if (tab.kind === 'terminal') {
        const s = known.find(x => x.id === sessionOf(tab));
        return s ? <AgentTerminalPlace client={fleetClient} session={s} notify={notify} readOnly={s.rig != null} onOpenSession={() => dispatch({ type: 'open', id: s.id })} /> : null;
      }
      // The atelier as it is, under the bar the old top bar gave it (lot 6): its filter, « Projets | Rigs », the subagents, the
      // animations, « Détacher ». Detached, the tab says where it went (no bar).
      if (tab.kind === 'atelier') {
        const pf = tnav.place.kind === 'settings' ? tnav.place.back.project : tnav.place.project;
        const fp = pf === 'all' || pf === 'none' ? null : projects?.projects.find(x => x.id === pf);
        return (
          <div className="ide-atelier">
            <IdeAtelierBar filter={pf === 'all' ? null : { name: fp?.name ?? t.side.unassigned, color: fp?.color ?? null }} onClearFilter={() => dispatch({ type: 'home', project: 'all' })}
              grouping={offersRigs(sessions, sidebarOpenRig?.installed) ? grouping : null} onGrouping={setGrouping}
              helpers={nav.helpers} onHelpers={() => dispatch({ type: 'helpers' })} paused={nav.paused} onPaused={() => dispatch({ type: 'paused' })}
              {...(windowOf(ws, keyOf(ATELIER_TAB)) === MAIN ? { onDetach: detachAtelier } : { onAttach: attachAtelier })} />
            <Atelier nav={tnav} dispatch={dispatch} sessions={sessions} projects={treeProjects} order={order} projectIdOf={projectIdOf} filing={filing} actions={actions} menu={sessionMenu}
              tasks={tasksApi.tasks} broadcast={canBroadcast(machines)} requests={openRequests(asks)}
              onRequests={() => onLayout({ type: 'showView', view: 'rigs' })} />
          </div>
        );
      }
      if (tab.kind === 'settings') return tnav.place.kind === 'settings' ? <SettingsPlace section={tnav.place.section} ctx={settings} noBack /> : null;
      if (tab.kind === 'pr') {
        const p = prOf(tab.ref);
        if (!p) return null;
        const a = prAgentOf(p);
        return <IdePr pr={p} fleet={fleet} notify={notify} onOpenUrl={openUrl}
          reach={reachOf(machines.find(m => m.id === p.machineId))} machine={machineLabel(p.machineId)} readAt={forge.readAt(p.machineId)}
          agent={a ? { name: a.name, provider: providerOf(a.tool) } : null}
          onAskAgent={text => (a ? decisions.reply(a, text) : false)}
          onOpenAgent={() => { if (a) dispatch({ type: 'open', id: a.id, where: 'right' }); }} />;
      }
      if (tab.kind === 'routine') {
        const key = keyOf(tab);
        const x = tab.ref === NEW_ROUTINE_REF ? null : findRoutine(routines, tab.ref);
        if (tab.ref !== NEW_ROUTINE_REF && !x) {
          return routineGone(tab.ref) ? <IdeRoutine routine={null} gone machine={tab.ref.slice(0, tab.ref.indexOf(':'))} others={[]} sessions={[]} dirLabel={d => d}
            fleet={fleet} actions={routineActions} onDirt={() => {}} onOpenSession={() => {}} onOpenRoutine={() => {}} onCreated={() => {}} onAgain={() => {}}
            offline={localDown} onClose={() => closeNow(key)} /> : null;
        }
        const machine = x?.machineId ?? (routineMachines.some(m => m.id === newMachine) ? newMachine : 'local');
        // The tasks (and so the proposals) are the local daemon's: only a local routine belongs to one.
        const group = x && x.machineId === TASKS_MACHINE ? routineProposals.find(g => g.ids.includes(x.id)) : undefined;
        return <IdeRoutine key={x ? key : `new:${newPrefill.n}`} routine={x ?? null} prefill={x ? null : newPrefill.draft} machine={machine}
          others={routines.filter(o => o.machineId === machine)} session={x ? routineSession(x) : undefined}
          sessions={known.filter(s => (s.machineId ?? 'local') === machine)} dirLabel={path => homeLabel(path, homeOf(machine))}
          group={group ? { proposal: group, routines: group.ids.map(id => routines.find(o => o.id === id && o.machineId === machine)).filter((o): o is FleetRoutine => !!o && o.state === 'pending') } : null}
          offline={localDown} askDelete={routineDelete?.ref === tab.ref ? routineDelete.n : 0}
          machines={routineMachines} onMachine={setNewMachine} client={fleetClient}
          fleet={fleet} actions={routineActions} onDirt={onRoutineDirt(key)}
          onOpenSession={() => { if (x) openRoutineSession(x); }} onOpenRoutine={o => openRoutineRef(routineRef(o))}
          onCreated={made => { closeNow(key); openRoutineRef(routineRef(made)); }}
          onClose={() => closeNow(key)} onAgain={draft => openNewRoutine(draft)} />;
      }
      if (tab.kind === 'mockup') return <MockupPreview tab={tab} client={fleetClient} />;
      // « ▣ n »'s tab (card 9): the session's mockups; a row opens the preview in this group.
      if (tab.kind === 'mockups') {
        const at = known.find(x => x.id === tab.ref)?.machineId ?? 'local';
        return <MockupsTab tab={tab} client={fleetClient} {...(at === 'local' ? {} : { machine: machineLabel(at) })} />;
      }
      if (tab.kind === 'openrig') {
        const o = place.kind === 'openrig' && (place.machine ?? 'local') === tab.ref ? place : null;
        // Another tab has the focus: this one, perhaps beside it, stays on the section it was left on. A link to a role is followed once, never again from there.
        const at = o ?? lastOpenRig.current.get(tab.ref);
        return <IdeOpenRig client={fleetClient} machines={machines} machine={tab.ref} section={at?.section ?? 'missions'} role={o?.role} seat={o?.seat} card={o?.card} row={o?.row} team={o?.team} sessions={sessions} asks={asks.asks} answer={asks.answer} output={rigEntries} projects={projects} notify={tell} dispatch={dispatch} onTab={onTab} onLaunch={m => dispatch({ type: 'modal', modal: { kind: 'rigLaunch', machine: m } })}
          openMockup={(card, m, list) => openMockup(wsStore, { kind: 'card', machine: tab.ref, card }, m, list)} />;
      }
      if (tab.kind === 'rig') {
        const r = parseRigRef(tab.ref);
        return r ? <IdeRigView client={fleetClient} machines={machines} sessions={sessions} asks={asks.asks} machine={r.machine} rig={r.rig} dispatch={dispatch} /> : <div className="ide-rigs-note" role="status">{t.ide.rigTab.badRef}</div>;
      }
      return null;
    };
    // An empty group shows the welcome; what it opens lands in that group: it is focused first, then the tab opened « active »
    // (or brought forward where it already is: a tab is never duplicated). « Terminal · X » (« Capture · X » for a seat) only
    // while X is still a known session.
    const emptyGroup = (gid: string): ReactNode => {
      const from = emptyProposals(ws, gid).terminalOf;
      const s = from === null ? undefined : known.find(x => x.id === from);
      const pick = (p: EmptyPick) => {
        wsStore.update(w => focusGroup(w, gid));
        if (p === 'terminal') { if (s) wsStore.update(w => openTab(w, agentTerminalTab(s.id), 'active')); return; }
        if (p === 'launch') { dispatch({ type: 'modal', modal: { kind: 'launch', from: 'plus' } }); return; }
        if (p === 'search') { dispatch({ type: 'modal', modal: { kind: 'search' } }); return; }
        if (p === 'next') { const first = waiting[0]; if (first) dispatch({ type: 'open', id: first.id, where: 'active' }); return; }
        // « Terminal »: the default shell (R7), in a tab of this group, in the folder of the session it was split from.
        if (p === 'shell') { const k = pickDefault(); openShell(k, menuDir(k, shellDir(from)), id => wsStore.update(w => openTab(focusGroup(w, gid), { kind: 'terminal', ref: id }, 'active'))); return; }
        dispatch(tabAction(p === 'atelier' ? ATELIER_TAB : p === 'settings' ? SETTINGS_TAB : openrigTab())!);
      };
      const where = (x: Session) => (x.rig ? projectLabel(x, projectName) : [projectName(x), x.branch].filter(Boolean).join(' · '));
      return <IdeWelcome terminal={s ? title({ kind: 'session', ref: s.id }) : null} seat={s?.rig != null} recent={recentSessions(sessions)} waiting={waiting.length > 0}
        where={where} onPick={pick} onOpen={id => { wsStore.update(w => focusGroup(w, gid)); dispatch({ type: 'open', id, where: 'active' }); }} />;
    };
    const onTab = (tab: Tab, where?: 'right') => { const a = tabAction(tab); if (a) dispatch(a); else wsStore.update(w => openAs(w, tab, where)); };
    return (
      <IdePlace layout={layout} onLayout={onLayout} blocked={blocked} readOnly={localDown} dragging={!!filing.dragging}
        onSearch={() => dispatch({ type: 'modal', modal: { kind: 'search' } })}
        onReport={() => dispatch({ type: 'modal', modal: { kind: 'report' } })}
        onTab={onTab} activeTab={front ?? null} badge={badge}
        waiting={waiting} onNextWaiting={() => { const first = waiting[0]; if (first) dispatch({ type: 'open', id: first.id }); }}
        dispositions={{ list: dispositions,
          current: currentDisposition && { name: currentDisposition.name, modified: currentDisposition.sig !== signature(ws, { bottom: layout.bottom, right: layout.right }) },
          onApply: applyAndTell, onSave: saveDisposition,
          onManage: () => dispatch({ type: 'settings', section: 'workspace' }), saveAsk }}
        notice={isNative() ? (needsNoWslBuild() ? <NoWslNotice /> : <NativeNotice state={nativeDaemon} />) : tokenAbsence && <DaemonNotFound absence={tokenAbsence} />}
        prsFailing={prsFailing(forge.prs)} prsStatus={<IdePrsStatus prs={forge.prs} onShow={() => { if (!(layout.sideOpen && layout.sideView === 'prs')) onLayout({ type: 'view', view: 'prs' }); }} />}
        routinesBadge={routinesBadge(routines)} requestsBadge={openRequests(asks)} tasksBadge={tasksBadge(tasksApi.tasks)}
        explorer={layout.sideView === 'tasks'
          ? <TasksView api={tasksApi} task={tasksView.task} seen={tasksView.seen} state={fleet.localSnapshot() === null ? 'connecting' : localDown ? 'offline' : 'ready'}
              onShow={id => setTasksView(x => ({ ...x, task: id }))} report={reportHandlers} peer={peer} />
          : layout.sideView === 'routines'
          ? <IdeRoutines routines={routines} proposals={routineProposals} sessionOf={routineSession} machines={routineMachines} dirLabel={(r, path) => homeLabel(path, homeOf(r.machineId))} current={front?.kind === 'routine' ? front.ref : null} lit={routinesLit}
              running={routineActions.running} connecting={routinesConnecting} offline={localDown}
              onOpen={r => { setRoutinesLit(new Set()); onTab(routineTab(routineRef(r))); }} onNew={() => openNewRoutine()}
              onRun={runRoutine} onPause={r => routineActions.pause(r)} onResume={r => routineActions.resume(r)}
              onOpenSession={openRoutineSession} onDelete={r => { setRoutineDelete(d => ({ ref: routineRef(r), n: (d?.n ?? 0) + 1 })); onTab(routineTab(routineRef(r))); }} />
          : layout.sideView === 'prs'
          ? <IdePrs prs={forge.listed} filter={prsFilter} onFilter={setPrsFilter} agentOf={p => prAgentOf(p)?.name ?? null} current={front?.kind === 'pr' ? front.ref : null}
              lines={forgeLines(forge.forges, machines, forge.readAt)} noneReadable={noForgeReadable(forge.forges)} machineLabel={machineLabel}
              onCopy={cmd => { void navigator.clipboard.writeText(cmd).then(() => notify(t.forge.copied), () => {}); }}
              onOpen={(p, right) => onTab({ kind: 'pr', ref: p.id }, right ? 'right' : undefined)} />
          : layout.sideView === 'rigs'
          ? <IdeRigs client={fleetClient} machines={machines} sessions={sessions} asks={asks.asks} activeTab={front ?? null}
              section={(front?.kind === 'openrig' && place.kind === 'openrig' && (place.machine ?? 'local') === front.ref ? place.section : undefined) ?? 'missions'}
              dispatch={dispatch} onLaunch={m => dispatch({ type: 'modal', modal: { kind: 'rigLaunch', machine: m } })} />
          : <Sidebar nav={nav} dispatch={dispatch} sessions={sessions} archived={fleetView.archived} projects={treeProjects} order={order} projectIdOf={projectIdOf} filing={filing}
            actions={actions} decisions={decisions} waits={waits} menu={sessionMenu} notify={notify} {...(orderWriter ? { orderWriter } : {})} remote={sideRemote}
            broadcast={canBroadcast(machines)} broadcastSent={broadcastSent}
            onTerminal={sessionMenu.terminal} revealCurrent={revealCurrent}
            tasksApi={tasksApi}
            clock={routineClock} />
        }
        bottom={
          <IdeBottom panel={panel} onTab={tab => panelStore.update(p => (p.tab === tab ? p : { ...p, tab }))}
            outputCount={rigEntries.length} output={<IdeOutput entries={rigEntries} />}
            menu={shellRows} onNewShell={k => { saveLastShell(k); setLastShell(k); panelShell(k); }}
            tile={ref => {
              if (ref.startsWith('shell:')) return <FreeShellPlace id={ref} claimFocus={claimFocus} />;
              const s = known.find(x => x.id === sessionOf({ kind: 'terminal', ref }));
              return s ? <AgentTerminalPlace client={fleetClient} session={s} notify={notify} readOnly={s.rig != null} onOpenSession={() => dispatch({ type: 'open', id: s.id })} bare /> : null;
            }}
            tileTitle={ref => title({ kind: 'terminal', ref })}
            tileKind={ref => (ref.startsWith('shell:') ? t.ide.panel.shellKind : known.find(x => x.id === sessionOf({ kind: 'terminal', ref }))?.rig != null ? t.ide.termReadOnly : t.ide.termAttached)}
            onClose={panelClose} onHide={() => onLayout({ type: 'show', panel: 'bottom', on: false })}
            onDockDrop={dockToPanel} onArrange={next => panelStore.update(() => next)} onRefused={() => notify(t.ide.panel.onlyTerms)} />
        }
        editor={<IdeDock ws={ws} store={wsStore} title={title} body={body} label={label} alert={alert} onTabMenu={(tab, at, doc) => setTabMenu({ tab, at, doc })} onNewSession={gid => { wsStore.update(w => focusGroup(w, gid)); dispatch({ type: 'modal', modal: { kind: 'launch', from: 'plus' } }); }} emptyGroup={emptyGroup} onPanelDrop={panelToDock} windowTitle={windowTitle} onWindowClosed={n => notify(t.ide.windows.closed(n))} />}
        footer={<Footer dispatch={dispatch} localDown={localDown} island={isNative() ? undefined : island} machines={footMachines} />}
        // No amber in the IDE's status bar: the alert is told once, in a toast (red stays at 100 %).
        usage={showUsage ? <UsageFooter groups={usage.groups} threshold={Infinity} alertAt={usage.threshold} label={usage.label} now={usage.now} onSettings={() => dispatch({ type: 'settings', section: 'general' })} /> : undefined} />
    );
  })();
  return (
    <ScreenKeysContext.Provider value={screenKeys}><MockupsContext.Provider value={mockupsEnv}><TermStoreContext.Provider value={termStore}><TabExtrasContext.Provider value={tabExtras}><MachineNames.Provider value={names}><ProjectMachines.Provider value={projectMachine}>
      {ideShell}
      <VoiceSync sessions={sessions} projects={projects} />
      {tabMenu && (() => {
        const key = keyOf(tabMenu.tab);
        const hit = findTab(ws, key);
        if (!hit) return null;
        // The tab as it is now (its view may have changed since the right click), not the one the click caught.
        const tab = hit.group.tabs[hit.index]!;
        const session = known.find(x => x.id === tab.ref);
        const agent = tab.kind === 'session' || tab.kind === 'seat';
        const view = agent ? tabView(tab, session) : 'thread';
        // A seat stopped has only its thread (tabView says so): nothing to switch to.
        const canSwitch = hasTerminal(tab, session);
        // Only the page's own view counts: published on Terminal, the external terminal is offered while it still shows it.
        const external = session && menuExtras?.external && view === 'terminal'
          ? () => { void openSessionTerminal(fleetClient, session).then(ok => { if (!ok) notify(t.session.terminal.openFailed(session.name)); }); }
          : undefined;
        const moves = tabMoves(key);
        const menu = <TabMenu at={tabMenu.at} tab={tab} name={title(tab)} terminal={view === 'terminal'} others={hit.group.tabs.length > 1}
          {...(session && { session, editor: { name: editorEntry.name, open: () => openInEditor(session) } })} tags={menuExtras?.tags ?? null} {...(external && { onExternal: external })} onOpenSession={id => dispatch({ type: 'open', id })}
          {...(canSwitch && { onView: () => wsStore.update(w => setView(w, key, view === 'terminal' ? 'thread' : 'terminal')) })}
          {...(hit.group.window === MAIN && { onSplit: () => wsStore.update(w => { const h = findTab(w, key); return h ? splitGroup(w, h.group.id) : w; }), onSplitDown: () => wsStore.update(w => { const h = findTab(w, key); return h ? splitGroup(w, h.group.id, true) : w; }) })}
          {...(moves?.newWindow && { onNewWindow: moves.newWindow })} {...(moves && moves.to.length > 0 && { windows: moves.to })} {...(moves?.group && { onDetachGroup: moves.group })}
          onClose={() => wsStore.close(key)} onCloseOthers={() => wsStore.closeOthers(key)} onDismiss={() => setTabMenu(null)} />;
        // In a detached window (#128) the menu is drawn in that window's document, where the right click was.
        return tabMenu.doc === document ? menu : createPortal(menu, tabMenu.doc.body);
      })()}
      {nav.modal?.kind === 'search' && (() => {
        // The IDE palette (lot 10, mockup `palItems`): the sessions and seats (`@`), the commands (`>`).
        const p = t.ide.palette.commands;
        const waitingIds = new Set(waitingSessions(sessions, waits).map(s => s.id));
        const rows = known.map((s): PaletteSession => ({ kind: 'session', id: s.id, label: labelledName(s), waiting: waitingIds.has(s.id), run: () => dispatch({ type: 'open', id: s.id }),
          hint: s.rig ? s.rig.name : fleetView.archived.includes(s) ? t.ide.palette.archived(projectName(s)) : projectName(s) }));
        const cmd = (id: string, label: string, run: () => void, hint?: string): PaletteCommand => ({ kind: 'command', id, label, run, ...(hint ? { hint } : {}) });
        // #128 « Pages »: the focused group's active tab sent to a window, or its group into a new one, as its menu offers.
        const pageCommands = (): PaletteCommand[] => {
          const g = focused(ws);
          const front = g.tabs[g.active];
          const m = front ? tabMoves(keyOf(front)) : null;
          if (!m) return [];
          const win = t.ide.windows;
          return [
            ...(m.newWindow ? [cmd('tab-new-window', win.paletteNewWindow, m.newWindow)] : []),
            ...m.to.map(x => cmd(`tab-to:${x.id}`, x.name === null ? win.paletteToMain : win.paletteMoveTo(x.name), x.onSelect)),
            ...(m.group ? [cmd('group-new-window', win.paletteDetachGroup, m.group)] : [])
          ];
        };
        // Around OpenRig's (the palette makes them): « Nouvelle session » first; the dispositions, then « Enregistrer… », last.
        const before = [cmd('new-session', p.newSession, () => dispatch({ type: 'modal', modal: { kind: 'launch' } }))];
        const after: PaletteCommand[] = [
          cmd('atelier', p.atelier, () => dispatch(tabAction(ATELIER_TAB)!)),
          cmd('settings', p.settings, () => dispatch(tabAction(SETTINGS_TAB)!)),
          // « Revoir What's up ? » (docs/mockups/ledge-whats-up.html, state 7): only when the installed version has clips.
          ...(() => {
            const again = installedWhatsUp(update.app, WHATS_UP_RELEASES);
            const n = again?.releases[0]?.items.length ?? 0;
            return again ? [cmd('whats-up', t.whatsUp.palette, () => openWhatsUp({ show: again, startup: false, notes: { mode: 'installed', version: again.app, notes: installedNotes(again.app) } }), t.whatsUp.paletteHint(again.app, n))] : [];
          })(),
          cmd('terminal', p.terminal, () => { const k = pickDefault(); openShell(k, menuDir(k, shellDir()), id => wsStore.update(w => openTab(w, { kind: 'terminal', ref: id }, 'active'))); }),
          cmd('split', p.split, () => wsStore.update(w => splitGroup(w, w.focus))),
          cmd('split-down', p.splitDown, () => wsStore.update(w => splitGroup(w, w.focus, true))),
          ...pageCommands(),
          cmd('bottom', p.bottom, () => onLayout({ type: 'toggle', panel: 'bottom' })),
          cmd('routines', p.routines, showRoutinesView),
          cmd('new-routine', p.newRoutine, () => openNewRoutine()),
          ...dispositions.map(d => cmd(`disposition:${d.name}`, p.disposition(d.name), () => applyAndTell(d.name), d.name === currentDisposition?.name ? t.ide.palette.current : undefined)),
          cmd('save-disposition', p.saveDisposition, () => setSaveAsk(n => n + 1))
        ];
        // « MR et PR » and one row per open MR or PR come with the MR/PR view (lot 8b): `prs` is where they go.
        const rigs = { client: fleetClient, machines, shown: rigsMachine, act: {
          launch: () => dispatch({ type: 'modal', modal: { kind: 'rigLaunch', machine: rigsMachine } }),
          rigView: (m: string, rig: string) => wsStore.update(w => openTab(w, rigTab(m, rig))),
          section: (section: OpenRigSection) => dispatch({ type: 'openrig', machine: rigsMachine, section }),
          // The machine the Rigs view shows: the view comes forward with it.
          showMachine: (id: string) => { setRigsMachine(id); if (!layout.sideOpen || layout.sideView !== 'rigs') onLayout({ type: 'view', view: 'rigs' }); }
        } };
        return <IdePaletteHost sessions={rows} commands={{ before, after }} rigs={rigs} prs={[]} sessionOf={id => known.find(s => s.id === id)} onClose={close} />;
      })()}
      {nav.modal?.kind === 'shortcuts' && <ShortcutsHelp onClose={close} />}
      {nav.modal?.kind === 'launch' && (
        // No `wide`: the modal's own width (ide.css, `.modal:has(> .launch-modal)`), not the old form's 640 px.
        <Modal title={t.modalTitles.launch} onClose={close}>
          <LaunchModalPlace client={fleetClient} projects={projects?.projects ?? NO_PROJECTS} machines={machines} sessions={sessions} projectIdOf={projectIdOf}
            wanted={{ ...(nav.modal.project !== undefined && { project: nav.modal.project }), ...(filter && { filter }) }}
            usage={{ groups: usage.groups, threshold: usage.threshold, now: usage.now }} where={openWhere(openSession, nav.modal.from === 'plus' ? 'plus' : 'other')}
            onNewProject={() => dispatch({ type: 'modal', modal: { kind: 'project' } })} onDictationSettings={() => dispatch({ type: 'settings', section: 'dictation' })} onAgentsSettings={() => dispatch({ type: 'settings', section: 'general' })}
            launch={launcher.state} onLaunch={(msg, preview, where) => { launched.current = { ...preview, where }; launcher.launch(msg); }} onCancel={close} />
        </Modal>
      )}
      {nav.modal?.kind === 'rigLaunch' && (
        // No `wide`: the modal's own width (ide-launch-rig.css, `.modal:has(> .ide-rl)`, 720 px). A launch closes it and opens the
        // rig's tab; the operator's request opens its session, or says where it went when Ledge does not follow that session yet (R6).
        <Modal title={t.ide.launchRig.title} onClose={close}>
          <IdeRigLaunch client={fleetClient} machines={machines} machine={nav.modal.machine ?? rigsMachine} projects={projects} sessions={sessions} onClose={close}
            onLaunched={(machine, rig) => { close(); wsStore.update(w => openTab(w, rigTab(machine, rig))); }}
            onOperator={id => { close(); if (id) dispatch({ type: 'open', id }); else notify(t.ide.launchRig.composing); }} />
        </Modal>
      )}
      {nav.modal?.kind === 'project' && nav.modal.edit !== undefined && remoteEdited && (() => {
        // A project of another machine (#160 follow-up, card 2): that machine's projects, edited there; saved through its daemon.
        const r = remoteEdited;
        const key = (id: string) => remoteProjectKey(r.machine, id);
        const own = (s: Session) => { const k = projectIdOf(s); return k?.startsWith(`${r.machine}:`) ? k.slice(r.machine.length + 1) : null; };
        return <ProjectDialog key={`${nav.modal.edit}|${nav.modal.delete ? 'delete' : ''}|${nav.modal.addFolder ? 'add' : ''}`} edit={r.id} startDeleting={nav.modal.delete} addFolder={nav.modal.addFolder}
          projects={fleetProj.remotes.get(r.machine) ?? null} paused={nav.paused} client={fleetClient}
          // Only that machine: a folder, a scan or a session of another machine has no place in its projects (review, constat 1).
          sessions={sessions.filter(s => s.machineId === r.machine)} machines={machines.filter(m => m.id === r.machine)}
          fleet={{ setProjects: (next, opts) => fleet.setRemoteProjects(r.machine, next, opts) }} projectIdOf={own} livesOn={r.label} livesOnOutdatedHere={remoteProjects.get(r.machine)?.outdated === 'local'}
          livesOnOffline={!['online', 'outdated'].includes(remoteProjects.get(r.machine)?.status ?? 'offline')}
          onMessage={fn => fleet.onMachineMessage((machine, m) => { if (machine === r.machine) fn(m); })}
          notify={notify} onClose={close} onSaved={(id, created, filed) => projectSaved(key(id), created, filed)}
          onDeleted={(id, name, moveTo, agents) => projectDeleted(key(id), name, moveTo === null ? null : key(moveTo), agents)} />;
      })()}
      {nav.modal?.kind === 'project' && !(nav.modal.edit !== undefined && remoteEdited) && (
        <ProjectDialog key={`${nav.modal.edit ?? ''}|${nav.modal.file ?? ''}|${nav.modal.delete ? 'delete' : ''}|${nav.modal.proposal ?? ''}|${nav.modal.addFolder ? 'add' : ''}`} edit={nav.modal.edit} file={nav.modal.file} startDeleting={nav.modal.delete} addFolder={nav.modal.addFolder}
          proposal={nav.modal.proposal} projects={projects} sessions={sessions} machines={machines} client={fleetClient} fleet={fleet} projectIdOf={projectIdOf} paused={nav.paused}
          notify={notify} onClose={close} onSaved={projectSaved} onDeleted={projectDeleted} />
      )}
      {nav.modal?.kind === 'report' && (() => {
        const asked = nav.modal.task;
        const task = asked ? tasksApi.tasks.find(x => x.id === asked) : undefined;
        return <ReportDialog key={asked ?? 'own'} client={fleetClient} desktop={desktopVersion} {...(reportSession ? { session: reportSession } : {})}
          {...(task?.report ? { task: { ...task, report: task.report } } : {})}
          onClose={close} onCreated={(n, url) => { close(); reportCreated(n, url); }} onOpenUrl={url => { void openUrl(url); }} />;
      })()}
      {nav.modal?.kind === 'broadcast' && (
        <BroadcastDialog to={nav.modal.to} fleet={fleet} onClose={close} onSent={report => { close(); notify(report); setBroadcastSent(n => n + 1); }}
          label={addressees(nav.modal.to)} />
      )}
      <SessionMenuHost state={sessionMenu} actions={actions} filing={filing} projects={treeProjects?.projects ?? NO_PROJECTS} projectMachine={projectMachine} currentOf={projectIdOf} onOpen={s => dispatch({ type: 'open', id: s.id })} onHandover={s => { void tasksApi.handover(s.id); }}
        ide={ideSessionMenu} />
      <WhatsUp />
      <WhatsNew />
      {actions.pending && <ConfirmDialog c={actions.pending} onConfirm={actions.confirm} onCancel={actions.cancel} />}
      <PairingDialog shown={pairing} mobile={mobile} fleet={fleet} notify={notify} />
      {closeAsk && (() => {
        // The routine page's close question (card 4): Enregistrer, Ne pas enregistrer, Annuler.
        const { key, then } = closeAsk;
        const d = routineDirt.current.get(key);
        const name = findRoutine(routines, key.slice('routine:'.length))?.name ?? t.routines.newTitle;
        const done = () => setCloseAsk(null);
        return (
          <Modal title={`${t.routines.dirty} · ${name}`} onClose={done} role="alertdialog">
            <div className="rtn-closeq">
              <button type="button" className="fg-btn pri" onClick={() => { void d?.save().then(ok => { done(); if (ok) { closeNow(key); then?.(); } }); }}>{t.routines.closeSave}</button>
              <button type="button" className="fg-btn" onClick={() => { d?.discard(); done(); closeNow(key); then?.(); }}>{t.routines.closeDiscard}</button>
              <button type="button" className="fg-btn" autoFocus onClick={done}>{t.routines.cancel}</button>
            </div>
          </Modal>
        );
      })()}
      <Toast notice={notice} action={noticeAction} mark={noticeMark} onAction={toastAct} />
    </ProjectMachines.Provider></MachineNames.Provider></TabExtrasContext.Provider></TermStoreContext.Provider></MockupsContext.Provider></ScreenKeysContext.Provider>
  );
}

/** `lang` is the language the entry point's boot settled on (French when the stored one's strings did not load); else the stored one. */
export function App({ client, lang: booted }: { client?: DaemonClient; lang?: Lang } = {}) {
  const [lang, setLangState] = useState<Lang>(() => booted ?? loadLang());
  useEffect(() => { document.documentElement.lang = lang; }, [lang]);
  useAppearance();
  // Settings › General: the language's strings load first (messages.ts serves French under a language not loaded yet); if they
  // do not, the language stays as it is. Then it is kept and the whole app, <html lang> and the tray follow.
  const setLang = useCallback(async (l: Lang): Promise<'ok' | 'failed'> => {
    try { await loadMessages(l); } catch { return 'failed'; }
    saveLang(l);
    setLangState(l);
    return 'ok';
  }, []);
  return <LangProvider lang={lang}><MarkdownLinks.Provider value={openUrl}><Shell client={client} setLang={setLang} /></MarkdownLinks.Provider></LangProvider>;
}
