/**
 * The IDE workspace (docs/ide-workspace/ide-workspace.md, « Onglets et groupes »): windows, tab groups, tabs, colour links.
 * Pure and serialisable: no DOM, no React. The panel library (dockview) draws it; Ledge's own rules live here:
 * - a tab is never duplicated: opening one already open brings it forward, in whichever window;
 * - a group emptied disappears, except the last one of the main window; a secondary window without groups closes;
 * - colour-linked groups follow the session chosen in any group of the same colour, across windows: their Changes
 *   and Terminal tabs switch to that session;
 * - a main-window group sits in a column: a window's groups read left to right, column by column, top to bottom inside one
 *   (docs/mockups/ledge-split-down.md, one level: a column splits down, never right inside itself);
 * - a group holds at most one preview tab (docs/superpowers/specs/2026-11-26-preview-tabs-design.md): a single click shows
 *   a thing in it, the next single click replaces it in place, and acting in it (or moving it) keeps it.
 * Every function returns a new state, or the same object when nothing changed.
 */

export type TabKind = 'session' | 'seat' | 'changes' | 'terminal' | 'pr' | 'rig' | 'openrig' | 'atelier' | 'settings' | 'routine' | 'mockup' | 'mockups';
/** Every tab kind, as the Ledge guide (docs/guides/ledge-guide.md) describes the screens: a Record, so a new kind fails to compile until it is listed. */
const TAB_KIND: Record<TabKind, true> = { session: true, seat: true, changes: true, terminal: true, pr: true, rig: true, openrig: true, atelier: true, settings: true, routine: true, mockup: true, mockups: true };
export const TAB_KINDS = Object.keys(TAB_KIND) as TabKind[];
export type View = 'thread' | 'terminal' | 'role';
export interface Tab { kind: TabKind; ref: string; /** session and seat tabs: the view in front. */ view?: View }
/** The link colours (the user, 2026-11-09: more than two), none of them a state colour nor Ledge's coral. */
export type Link = 'violet' | 'teal' | 'rose' | 'lime' | 'fuchsia' | 'sand';
export interface Group {
  id: string; window: string; tabs: Tab[]; active: number; link: Link | null; /** split from: the session the user left. */ from?: string;
  /** The key of the group's preview tab, the one the next preview opened here replaces; absent when every tab is kept. */
  preview?: string;
  /** « Diviser en bas »: this group sits under the main-window group listed before it, in the same column. Absent, it heads a
   *  column. Optional, so the workspace stays version 1: a Desktop that does not know it draws its groups as one row. */
  below?: true;
}
export interface Workspace { version: 1; windows: string[]; groups: Group[]; focus: string; next: number }
export type Where = 'active' | 'right' | 'window';

export const MAIN = 'main';
export const LINKS: readonly Link[] = ['violet', 'teal', 'rose', 'lime', 'fuchsia', 'sand'];

/** The identity of a tab: two tabs with the same key are the same tab. The view is not part of it. */
export const keyOf = (t: Tab): string => `${t.kind}:${t.ref}`;
const isAgent = (t: Tab | undefined): boolean => !!t && (t.kind === 'session' || t.kind === 'seat');
/** The session a tab is about: an agent tab, its changes, its attached terminal (`terminal:agent:<id>`). */
export function sessionOf(t: Tab | undefined): string | null {
  if (!t) return null;
  if (isAgent(t) || t.kind === 'changes' || t.kind === 'mockups') return t.ref;
  if (t.kind === 'terminal' && t.ref.startsWith('agent:')) return t.ref.slice(6);
  return null;
}
export const changesTab = (session: string): Tab => ({ kind: 'changes', ref: session });
/** A session's « ▣ Maquettes » list in the IDE (ouvrir les maquettes, design-ux 19:42Z): beside it, in a linked group, as its Changes. */
export const mockupsTab = (session: string): Tab => ({ kind: 'mockups', ref: session });
export const agentTerminalTab = (session: string): Tab => ({ kind: 'terminal', ref: `agent:${session}` });

export function empty(): Workspace {
  return { version: 1, windows: [MAIN], groups: [{ id: 'g1', window: MAIN, tabs: [], active: 0, link: null }], focus: 'g1', next: 2 };
}

const groupById = (w: Workspace, id: string) => w.groups.find(g => g.id === id);
export const focused = (w: Workspace): Group => groupById(w, w.focus) ?? w.groups[0]!;
export function find(w: Workspace, key: string): { group: Group; index: number } | null {
  for (const group of w.groups) { const index = group.tabs.findIndex(t => keyOf(t) === key); if (index >= 0) return { group, index }; }
  return null;
}

function replaceGroup(w: Workspace, g: Group): Workspace { return { ...w, groups: w.groups.map(x => (x.id === g.id ? g : x)) }; }

/** A window's columns, left to right: each the group heading it, then the groups under it, top to bottom. */
export function columns(w: Workspace, win: string = MAIN): Group[][] {
  const cols: Group[][] = [];
  for (const g of w.groups) {
    if (g.window !== win) continue;
    const last = cols.at(-1);
    if (g.below && last) last.push(g); else cols.push([g]);
  }
  return cols;
}
const columnOf = (w: Workspace, g: Group): Group[] => columns(w, g.window).find(c => c.includes(g)) ?? [g];
const unstacked = (g: Group): Group => { if (!g.below) return g; const { below: _, ...rest } = g; return rest; };

/** The groups without `id`. When it headed a column, the group under it heads that column now, so it never joins the column
 *  on its left. */
function withoutGroup(groups: readonly Group[], id: string): Group[] {
  const gone = groups.find(g => g.id === id);
  if (!gone) return [...groups];
  const at = groups.indexOf(gone);
  const under = groups.slice(at + 1).find(g => g.window === gone.window);
  return groups.filter(g => g !== gone).map(g => (g === under && !gone.below ? unstacked(g) : g));
}

/** The group with tab `key` kept: no longer its preview. The field is removed rather than emptied, so a group without a
 *  preview serialises as it did before previews existed. */
function kept(g: Group, key?: string): Group {
  if (g.preview === undefined || (key !== undefined && g.preview !== key)) return g;
  const { preview: _, ...rest } = g;
  return rest;
}

/** A new empty group: a column right of `after`'s column, right under `below` in its column, or at the end of a new window.
 *  A detached window holds one group (lot 9, option A): a group asked beside one of its groups opens in the main window,
 *  after its last (v27). */
function addGroup(w: Workspace, place: { after: Group } | { below: Group } | { window: 'new' }): { w: Workspace; group: Group } {
  const id = `g${w.next}`;
  if ('below' in place && place.below.window === MAIN) {
    const group: Group = { id, window: MAIN, tabs: [], active: 0, link: null, below: true };
    const i = w.groups.indexOf(place.below);
    return { w: { ...w, next: w.next + 1, groups: [...w.groups.slice(0, i + 1), group, ...w.groups.slice(i + 1)] }, group };
  }
  if ('after' in place || 'below' in place) {
    const ref = 'after' in place ? place.after : place.below;
    const after = ref.window === MAIN ? columnOf(w, ref).at(-1)! : w.groups.filter(g => g.window === MAIN).at(-1)!;
    const group: Group = { id, window: MAIN, tabs: [], active: 0, link: null };
    const i = w.groups.indexOf(after);
    return { w: { ...w, next: w.next + 1, groups: [...w.groups.slice(0, i + 1), group, ...w.groups.slice(i + 1)] }, group };
  }
  const win = `w${w.next}`;
  const group: Group = { id, window: win, tabs: [], active: 0, link: null };
  return { w: { ...w, next: w.next + 1, windows: [...w.windows, win], groups: [...w.groups, group] }, group };
}

/** The group just emptied disappears, unless it is the main window's last; a secondary window left without groups
 *  closes. Other empty groups (a split waiting for a tab) stay. */
function dropIfEmpty(w: Workspace, groupId: string): Workspace {
  const g = groupById(w, groupId);
  if (!g || g.tabs.length > 0) return w;
  if (g.window === MAIN && w.groups.filter(x => x.window === MAIN).length === 1) return w;
  const groups = withoutGroup(w.groups, groupId);
  const windows = w.windows.filter(win => win === MAIN || groups.some(x => x.window === win));
  const focus = w.focus !== groupId ? w.focus : (groups.find(x => x.window === g.window) ?? groups.find(x => x.window === MAIN)!).id;
  return { ...w, groups, windows, focus };
}

/** Repairs a layout read back: the main window keeps one group at least, secondary windows without groups go. */
function repair(w: Workspace): Workspace {
  let out = w;
  if (!out.groups.some(g => g.window === MAIN)) out = { ...out, next: out.next + 1, groups: [{ id: `g${out.next}`, window: MAIN, tabs: [], active: 0, link: null }, ...out.groups] };
  const windows = out.windows.filter(win => win === MAIN || out.groups.some(g => g.window === win));
  // A group under nothing (the first of its window) or outside the main window heads its column.
  const seen = new Set<string>();
  const groups = out.groups.map(g => {
    const first = !seen.has(g.window);
    seen.add(g.window);
    const fixed = g.below && (first || g.window !== MAIN || g.below !== true) ? unstacked(g) : g;
    return { ...fixed, active: Math.max(0, Math.min(g.active, g.tabs.length - 1)) };
  });
  const focus = groups.some(g => g.id === out.focus) ? out.focus : groups.find(g => g.window === MAIN)!.id;
  return { ...out, windows, groups, focus };
}

/** Makes `index` the active tab of group `groupId`, focuses it, and lets the groups linked to it follow its session. */
export function activate(w: Workspace, groupId: string, index: number): Workspace {
  const g = groupById(w, groupId);
  if (!g || index < 0 || index >= g.tabs.length) return w;
  let out = g.active === index && w.focus === groupId ? w : replaceGroup({ ...w, focus: groupId }, { ...g, active: index });
  const tab = g.tabs[index];
  if (g.link && tab && isAgent(tab)) out = follow(out, g.id, g.link, tab.ref);
  return out;
}

/** Linked groups of colour `link` (other than `source`) whose front tab is Changes or Terminal switch to `session`. */
function follow(w: Workspace, source: string, link: Link, session: string): Workspace {
  let out = w;
  for (const h of w.groups) {
    if (h.id === source || h.link !== link) continue;
    const front = h.tabs[h.active];
    if (!front || (front.kind !== 'changes' && !(front.kind === 'terminal' && front.ref.startsWith('agent:')))) continue;
    const want = front.kind === 'changes' ? changesTab(session) : agentTerminalTab(session);
    const at = h.tabs.findIndex(t => keyOf(t) === keyOf(want));
    const tabs = at >= 0 ? h.tabs : h.tabs.map((t, i) => (i === h.active ? want : t));
    // A preview switched to another session stays the preview, under its new key.
    const preview = at < 0 && h.preview === keyOf(front) ? { preview: keyOf(want) } : {};
    out = replaceGroup(out, { ...h, tabs, active: at >= 0 ? at : h.active, ...preview });
  }
  return out;
}

export interface OpenOptions { /** A single click: the tab opens as its group's preview, replacing the one there. */ preview?: boolean }

/** Opens `tab`: brought forward if already open anywhere, else added where asked (the setting « Ouvrir une session »).
 *  A tab already open keeps its state, except that opening it kept (a double click) keeps a preview. A preview takes the
 *  place of its group's preview, else it is appended; « à droite », it goes to the group right of the focused one when
 *  there is one (that group's preview replaced), else to a new group. */
export function open(w: Workspace, tab: Tab, where: Where = 'active', opts: OpenOptions = {}): Workspace {
  const key = keyOf(tab);
  const hit = find(w, key);
  if (hit) return activate(opts.preview ? w : pin(w, key), hit.group.id, hit.index);
  const base = focused(w);
  const cols = columns(w);
  const right = opts.preview && where === 'right' && base.window === MAIN ? cols[cols.findIndex(c => c.includes(base)) + 1]?.[0] : undefined;
  const { w: w1, group } = where === 'active' ? { w, group: base } : right ? { w, group: right } : where === 'right' ? addGroup(w, { after: base }) : addGroup(w, { window: 'new' });
  const { group: g, index } = addTab(groupById(w1, group.id)!, tab, opts);
  return activate(replaceGroup(w1, g), g.id, index);
}

/** `tab` (not open) added to `g`: kept, at the end; a preview, in the place of `g`'s preview, else at the end. */
function addTab(g: Group, tab: Tab, opts: OpenOptions): { group: Group; index: number } {
  if (!opts.preview) return { group: { ...g, tabs: [...g.tabs, tab] }, index: g.tabs.length };
  const at = g.tabs.findIndex(t => keyOf(t) === g.preview);
  const tabs = at >= 0 ? g.tabs.map((t, i) => (i === at ? tab : t)) : [...g.tabs, tab];
  return { group: { ...g, tabs, preview: keyOf(tab) }, index: at >= 0 ? at : tabs.length - 1 };
}

/** Keeps tab `key`: it stops being its group's preview (a double click on it, or an action in it). Else the same object. */
export function pin(w: Workspace, key: string): Workspace {
  const hit = find(w, key);
  return hit && hit.group.preview === key ? replaceGroup(w, kept(hit.group)) : w;
}

/** Whether tab `key` is its group's preview (its title in italic). */
export function isPreview(w: Workspace, key: string): boolean { return find(w, key)?.group.preview === key; }

export function close(w: Workspace, key: string): Workspace {
  const hit = find(w, key);
  if (!hit) return w;
  const g = hit.group;
  const tabs = g.tabs.filter((_, i) => i !== hit.index);
  const active = Math.max(0, Math.min(hit.index <= g.active ? g.active - (hit.index < g.active ? 1 : 0) : g.active, tabs.length - 1));
  return dropIfEmpty(replaceGroup(w, { ...kept(g, key), tabs, active }), g.id);
}

/** « Fermer les autres »: the other tabs of `key`'s group close, it stays, alone and active; the group itself stays. */
export function closeOthers(w: Workspace, key: string): Workspace {
  const hit = find(w, key);
  if (!hit) return w;
  const tab = hit.group.tabs[hit.index]!;
  if (hit.group.tabs.length === 1) return w;
  // The preview, if another tab, closes with the others.
  const g = hit.group.preview === key ? hit.group : kept(hit.group);
  return replaceGroup(w, { ...g, tabs: [tab], active: 0 });
}

/** The colour of the linked group whose front tab is the Changes of the session `key` names, null when there is none:
 *  what lights the « +N −N » of a session tab. */
export function changesBeside(w: Workspace, key: string, kind: 'changes' | 'mockups' = 'changes'): Link | null {
  const hit = find(w, key);
  const session = sessionOf(hit?.group.tabs[hit.index]);
  if (!session) return null;
  const want = keyOf(kind === 'mockups' ? mockupsTab(session) : changesTab(session));
  const peer = w.groups.find(g => g.link && g.tabs[g.active] && keyOf(g.tabs[g.active]!) === want);
  return peer?.link ?? null;
}

/** Moves tab `key` to a group, to a new group right of one, or to a new window (a tab torn out of the window). A preview
 *  moved is kept (leaving its group goes through `close`). */
export function move(w: Workspace, key: string, to: { group: string } | { rightOf: string } | { below: string } | { window: 'new' }): Workspace {
  const hit = find(w, key);
  if (!hit) return w;
  const tab = hit.group.tabs[hit.index]!;
  if ('group' in to && to.group === hit.group.id) return w;
  let out = close(w, key);
  let target: Group | undefined;
  if ('group' in to) target = groupById(out, to.group);
  else if ('rightOf' in to) { const ref = groupById(out, to.rightOf); if (ref) { const r = addGroup(out, { after: ref }); out = r.w; target = r.group; } }
  else if ('below' in to) { const ref = groupById(out, to.below); if (ref) { const r = addGroup(out, { below: ref }); out = r.w; target = r.group; } }
  else { const r = addGroup(out, { window: 'new' }); out = r.w; target = r.group; }
  if (!target) return w;
  const g = groupById(out, target.id)!;
  const tabs = [...g.tabs, tab];
  return activate(replaceGroup(out, { ...g, tabs }), g.id, tabs.length - 1);
}

/** `move` with the arrival position: inserted at `index` (clamped) in a group, else at the end. The tab becomes active
 *  and its group focused. Within its own group it is a reorder. */
export function moveTo(w: Workspace, key: string, to: { group: string; index?: number } | { rightOf: string } | { below: string }): Workspace {
  if ('group' in to) {
    // Same group: a reorder, which `move` leaves alone.
    const here = find(w, key);
    if (here && here.group.id === to.group) {
      if (to.index === undefined) return w;
      const tab = here.group.tabs[here.index]!;
      const tabs = here.group.tabs.filter((_, i) => i !== here.index);
      const at = Math.max(0, Math.min(to.index, tabs.length));
      tabs.splice(at, 0, tab);
      // Dragged within its group: a preview is kept.
      return activate(replaceGroup(w, { ...kept(here.group, key), tabs }), here.group.id, at);
    }
  }
  const moved = move(w, key, to);
  if (moved === w || !('group' in to) || to.index === undefined) return moved;
  const hit = find(moved, key);
  if (!hit) return moved;
  const tabs = hit.group.tabs.filter((_, i) => i !== hit.index);
  tabs.splice(Math.max(0, Math.min(to.index, tabs.length)), 0, hit.group.tabs[hit.index]!);
  return activate(replaceGroup(moved, { ...hit.group, tabs }), hit.group.id, tabs.indexOf(hit.group.tabs[hit.index]!));
}

/** `tab` put at a place of the dock: `moveTo` when it is already open; else added in group `to.group` (at `index`, clamped,
 *  else at the end), in a new group right of `to.rightOf`, or in a new window (a bottom-panel terminal torn out of the
 *  window). It becomes active, its group focused. A missing group: no change.
 *  (A terminal brought from the bottom panel: no other group is touched, an empty focused one stays.) */
export function place(w: Workspace, tab: Tab, to: { group: string; index?: number } | { rightOf: string } | { below: string } | { window: 'new' }): Workspace {
  if (find(w, keyOf(tab))) return 'window' in to ? move(w, keyOf(tab), to) : moveTo(w, keyOf(tab), to);
  let out = w;
  let target: Group | undefined;
  if ('group' in to) target = groupById(w, to.group);
  else if ('window' in to) { const r = addGroup(w, { window: 'new' }); out = r.w; target = r.group; }
  else { const ref = groupById(w, 'rightOf' in to ? to.rightOf : to.below); if (ref) { const r = addGroup(w, 'rightOf' in to ? { after: ref } : { below: ref }); out = r.w; target = r.group; } }
  if (!target) return w;
  const g = groupById(out, target.id)!;
  const at = 'group' in to && to.index !== undefined ? Math.max(0, Math.min(to.index, g.tabs.length)) : g.tabs.length;
  const tabs = [...g.tabs.slice(0, at), tab, ...g.tabs.slice(at)];
  return activate(replaceGroup(out, { ...g, tabs }), g.id, at);
}

/** A detached window (#128 « Pages »): its id, its group (one per window, v27) and the tab in front, which names it. */
export interface Page { window: string; group: Group; front: Tab | undefined }

/** The detached windows, in the order they were opened. There is no cap on how many: each gets the next `w<n>`. */
export function pages(w: Workspace): Page[] {
  return w.windows.filter(win => win !== MAIN).flatMap(win => {
    const group = w.groups.find(g => g.window === win);
    return group ? [{ window: win, group, front: group.tabs[group.active] }] : [];
  });
}

/** « Déplacer vers… » (#128): tab `key` sent to window `win`, already open: into its group (a detached window has one), or
 *  for the main window into its focused group when that is there, else its first. A tab already in `win`: no change. */
export function moveToWindow(w: Workspace, key: string, win: string): Workspace {
  const hit = find(w, key);
  if (!hit || hit.group.window === win || !w.windows.includes(win)) return w;
  const f = focused(w);
  const target = win === MAIN && f.window === MAIN ? f : w.groups.find(g => g.window === win);
  return target ? move(w, key, { group: target.id }) : w;
}

/** « Regrouper dans une nouvelle fenêtre » (#128): every tab of a main-window group moved together into one new window,
 *  in their order, its front tab and link colour kept, the new window focused. The group then goes like any emptied group
 *  (the main window's last stays, empty). A detached window's group, already alone in its window: no change. */
export function detachGroup(w: Workspace, groupId: string): Workspace {
  const g = groupById(w, groupId);
  if (!g || g.window !== MAIN || g.tabs.length === 0) return w;
  const front = g.tabs[g.active] ?? g.tabs[0]!;
  const [first, ...rest] = g.tabs.map(keyOf);
  let out = move(w, first!, { window: 'new' });
  const target = find(out, first!)!.group.id;
  for (const k of rest) out = move(out, k, { group: target });
  const moved = groupById(out, target)!;
  // Moved, a preview is kept, as `move` keeps it.
  out = replaceGroup(out, { ...moved, link: g.link });
  return activate(out, target, moved.tabs.findIndex(t => keyOf(t) === keyOf(front)));
}

/** Where tab `key` can go (#128), for its menu and the palette: a new window (not for the only tab of a detached window,
 *  which is one already), each other window already open (the main window first, when the tab is out of it), and its whole
 *  group into a new window (a main-window group of several tabs). Null when the tab is not open. */
export function pageMoves(w: Workspace, key: string): { newWindow: boolean; to: string[]; group: string | null } | null {
  const hit = find(w, key);
  if (!hit) return null;
  const own = hit.group.window;
  const to = [...(own === MAIN ? [] : [MAIN]), ...pages(w).map(p => p.window).filter(win => win !== own)];
  return { newWindow: own === MAIN || hit.group.tabs.length > 1, to, group: own === MAIN && hit.group.tabs.length > 1 ? hit.group.id : null };
}

/** The window a tab is in (MAIN or a secondary window's id), null when it is not open. */
export function windowOf(w: Workspace, key: string): string | null { return find(w, key)?.group.window ?? null; }

/** A secondary window closed by the user (its ×, Alt+F4): its tabs come back to the main window in one group right of
 *  its last, keeping the window's link colour, the front tab kept; the group focused. Nothing else is closed. The main
 *  window is never closed this way (v27, validated by jde on 2026-11-09). */
export function closeWindow(w: Workspace, win: string): Workspace {
  if (win === MAIN || !w.windows.includes(win)) return w;
  const leaving = w.groups.filter(g => g.window === win);
  const tabs = leaving.flatMap(g => g.tabs);
  const rest: Workspace = { ...w, windows: w.windows.filter(x => x !== win), groups: w.groups.filter(g => g.window !== win) };
  const last = rest.groups.filter(g => g.window === MAIN).at(-1)!;
  if (!tabs.length) return { ...rest, focus: rest.groups.some(g => g.id === w.focus) ? w.focus : last.id };
  const { w: out, group } = addGroup(rest, { after: last });
  const from = leaving[0]!;
  const front = from.tabs[from.active] ?? tabs[0]!;
  return { ...replaceGroup(out, { ...group, tabs, active: tabs.indexOf(front), link: from.link }), focus: group.id };
}

/** What an empty group offers:the Terminal of the session it was split from (the UI checks that session still exists).
 *  Split from the atelier or any non-session tab, nothing is proposed. */
export function emptyProposals(w: Workspace, groupId: string): { terminalOf: string | null } {
  const g = groupById(w, groupId);
  return { terminalOf: g && g.tabs.length === 0 ? (g.from ?? null) : null };
}

/** Focuses a group, an empty one included (clicked, or one of its proposals chosen): a tab then opened « active » lands in it. */
export function focusGroup(w: Workspace, groupId: string): Workspace {
  return w.focus === groupId || !groupById(w, groupId) ? w : { ...w, focus: groupId };
}

/** « Fermer le groupe » (×, Ctrl+W on an empty group): an EMPTY group goes, unless it is the main window's last. Focused,
 *  the focus goes to its left neighbour in its window, else its right one, else (a secondary window closing) the main
 *  window's first group. */
export function closeGroup(w: Workspace, groupId: string): Workspace {
  const g = groupById(w, groupId);
  if (!g || g.tabs.length > 0) return w;
  const siblings = w.groups.filter(x => x.window === g.window);
  if (g.window === MAIN && siblings.length === 1) return w;
  const at = siblings.indexOf(g);
  const groups = withoutGroup(w.groups, groupId);
  const windows = w.windows.filter(win => win === MAIN || groups.some(x => x.window === win));
  const focus = w.focus !== groupId ? w.focus : (siblings[at - 1] ?? siblings[at + 1] ?? groups.find(x => x.window === MAIN)!).id;
  return { ...w, groups, windows, focus };
}

/** Ctrl+Tab / Ctrl+Shift+Tab (Ctrl+PageDown / PageUp): the next or previous tab of the group, wrapping. */
export function cycleTab(w: Workspace, groupId: string, step: 1 | -1): Workspace {
  const g = groupById(w, groupId);
  if (!g || g.tabs.length < 2) return w;
  return activate(w, groupId, (g.active + step + g.tabs.length) % g.tabs.length);
}

/** Ctrl+1…9: the Nth group (from 1) of the main window in reading order (columns left to right, top to bottom inside one),
 *  focused if there is one. */
export function focusNth(w: Workspace, n: number): Workspace {
  const g = w.groups.filter(x => x.window === MAIN)[n - 1];
  return g ? focusGroup(w, g.id) : w;
}

/** Ctrl+Alt+→ / ←: the focused group's active tab into the column on its right / left (its top group). No column on the
 *  right: a new one (unless the tab is its group's only one: nothing would change); none on the left: nothing. */
export function moveActive(w: Workspace, step: 1 | -1): Workspace {
  const g = focused(w);
  const tab = g.tabs[g.active];
  // A detached window has one group: nothing on its left or right (v27).
  if (!tab || g.window !== MAIN) return w;
  const cols = columns(w);
  const next = cols[cols.findIndex(c => c.includes(g)) + step]?.[0];
  if (next) return moveTo(w, keyOf(tab), { group: next.id });
  if (step === -1 || g.tabs.length === 1) return w;
  return moveTo(w, keyOf(tab), { rightOf: g.id });
}

/** Ctrl+Alt+↓ / ↑: the focused group's active tab into the group under / above it in its column. Nothing under: a new group
 *  there (unless the tab is its group's only one); nothing above: nothing. */
export function moveActiveVertical(w: Workspace, step: 1 | -1): Workspace {
  const g = focused(w);
  const tab = g.tabs[g.active];
  if (!tab || g.window !== MAIN) return w;
  const col = columnOf(w, g);
  const next = col[col.indexOf(g) + step];
  if (next) return moveTo(w, keyOf(tab), { group: next.id });
  if (step === -1 || g.tabs.length === 1) return w;
  return moveTo(w, keyOf(tab), { below: g.id });
}

/** A tab closed by the user, where it was: what Ctrl+Shift+T brings back. */
export interface Closed { tab: Tab; group: string; index: number }
export const CLOSED_MAX = 20;
/** Notes tab `key` (still open in `w`) on top of the closed tabs, keeping the CLOSED_MAX last. Unknown: the same stack. */
export function remember(stack: readonly Closed[], w: Workspace, key: string): readonly Closed[] {
  const hit = find(w, key);
  if (!hit) return stack;
  return [...stack, { tab: hit.group.tabs[hit.index]!, group: hit.group.id, index: hit.index }].slice(-CLOSED_MAX);
}
/** Ctrl+Shift+T: the last closed tab back where it was (its group if it still exists, at its place; else the focused
 *  group), active and focused. Entries open again since, or that `keep` refuses (their session gone), are discarded. */
export function reopenLast(w: Workspace, stack: readonly Closed[], keep: (t: Tab) => boolean = () => true): { w: Workspace; stack: readonly Closed[] } {
  const rest = [...stack];
  for (let c = rest.pop(); c; c = rest.pop()) {
    if (find(w, keyOf(c.tab)) || !keep(c.tab)) continue;
    const g = groupById(w, c.group) ?? focused(w);
    const tabs = [...g.tabs];
    const at = g.id === c.group ? Math.min(c.index, tabs.length) : tabs.length;
    tabs.splice(at, 0, c.tab);
    return { w: activate(replaceGroup(w, { ...g, tabs }), g.id, at), stack: rest };
  }
  return { w, stack: rest };
}

/** Ctrl+\ (« Diviser à droite »): an empty column right of `groupId`'s column; « Diviser en bas » (`down`): an empty group
 *  right under it in its column. Either remembers the session left (its Changes and Terminal are offered). Not in a detached
 *  window (v27: one group there). */
export function split(w: Workspace, groupId: string, down = false): Workspace {
  const g = groupById(w, groupId);
  if (!g || g.window !== MAIN) return w;
  // Splitting with the front tab keeps it, should it be the preview (addGroup finds the group by identity: the group as pinned).
  const front = g.tabs[g.active];
  const base = front ? pin(w, keyOf(front)) : w;
  const ref = groupById(base, groupId)!;
  const { w: w1, group } = addGroup(base, down ? { below: ref } : { after: ref });
  const from = sessionOf(g.tabs[g.active]);
  return { ...replaceGroup(w1, from ? { ...group, from } : group), focus: group.id };
}

/** The next link colour after `link`, then none: no link → violet → teal → … → sand → no link. */
const nextLink = (link: Link | null): Link | null => (link === null ? LINKS[0]! : LINKS[LINKS.indexOf(link) + 1] ?? null);

/** The square left of the tabs, from the keyboard: the next colour. */
export function cycleLink(w: Workspace, groupId: string): Workspace {
  const g = groupById(w, groupId);
  return g ? setLink(w, groupId, nextLink(g.link)) : w;
}

/** The colour chosen in the square's menu (or none): a linked group follows the session in front of its peers at once. */
export function setLink(w: Workspace, groupId: string, link: Link | null): Workspace {
  const g = groupById(w, groupId);
  if (!g || g.link === link) return w;
  const out = replaceGroup(w, { ...g, link });
  const front = g.tabs[g.active];
  return link && front && isAgent(front) ? follow(out, g.id, link, front.ref) : out;
}

/** « +N −N » of a session tab: its Changes (or its attached terminal) beside it, in a group of the same colour. The
 *  group is linked first if it was not (the colour no other group uses, violet when both are taken). */
export function beside(w: Workspace, groupId: string, kind: 'changes' | 'terminal' | 'mockups', session: string, opts: OpenOptions = {}): Workspace {
  let g = groupById(w, groupId);
  if (!g) return w;
  let out = w;
  if (!g.link) {
    const used = new Set(w.groups.filter(x => x.id !== g!.id && x.link).map(x => x.link));
    g = { ...g, link: LINKS.find(l => !used.has(l)) ?? 'violet' };
    out = replaceGroup(out, g);
  }
  const want = kind === 'changes' ? changesTab(session) : kind === 'mockups' ? mockupsTab(session) : agentTerminalTab(session);
  const hit = find(out, keyOf(want));
  if (hit && hit.group.link === g.link) return { ...activate(out, hit.group.id, hit.index), focus: g.id };
  if (hit) out = close(out, keyOf(want));
  g = groupById(out, g.id)!;
  // The linked group is looked for in every window (v27); none, it opens right of this one, in the main window when this
  // one is detached (addGroup).
  let peer = out.groups.find(x => x.id !== g!.id && x.link === g!.link);
  if (!peer) { const r = addGroup(out, { after: g }); out = replaceGroup(r.w, { ...r.group, link: g.link }); peer = groupById(out, r.group.id)!; }
  // Asked by a single click (the session bar's « +N −N »), it is the linked group's preview (spec 2026-11-26-preview-tabs §5.4).
  const { group: added, index } = addTab(peer, want, opts);
  out = replaceGroup(out, { ...added, active: index });
  return { ...out, focus: g.id };
}

/** Sets the view of a session or seat tab (Ctrl+`: thread ⇄ terminal; role.md for a seat). */
export function setView(w: Workspace, key: string, view: View): Workspace {
  const hit = find(w, key);
  const tab = hit?.group.tabs[hit.index];
  if (!hit || !tab || !isAgent(tab) || tab.view === view) return w;
  const tabs = hit.group.tabs.map((t, i) => (i === hit.index ? { ...t, view } : t));
  return replaceGroup(w, { ...hit.group, tabs });
}

/** Drops the tabs whose subject is gone (a session removed, a rig deleted). */
export function reconcile(w: Workspace, exists: (t: Tab) => boolean): Workspace {
  let out = w;
  for (const g of w.groups) for (const t of g.tabs) if (!exists(t)) out = close(out, keyOf(t));
  return out;
}

/** A saved layout (« Dispositions »): the JSON a setting keeps. */
export function serialize(w: Workspace): string { return JSON.stringify(w); }

/** Tab kinds Ledge had and no longer has: a saved layout still holding one loses that tab only (« À toi », #40 PR 3). */
const RETIRED_KINDS: readonly string[] = ['atoi'];

/** Reads a saved layout back; anything malformed gives `null` (the caller falls back to `empty()`). Every tab read back is
 *  kept: a preview is a passing look, not part of a layout restored or applied. */
export function deserialize(json: string): Workspace | null {
  let v: unknown;
  try { v = JSON.parse(json); } catch { return null; }
  if (!v || typeof v !== 'object') return null;
  const o = v as Partial<Workspace>;
  if (o.version !== 1 || !Array.isArray(o.windows) || !Array.isArray(o.groups) || typeof o.focus !== 'string' || typeof o.next !== 'number') return null;
  if (!o.windows.includes(MAIN)) return null;
  const kinds: readonly string[] = TAB_KINDS;
  const groups: Group[] = [];
  for (const g of o.groups) {
    if (!g || typeof g.id !== 'string' || !o.windows.includes(g.window) || !Array.isArray(g.tabs) || typeof g.active !== 'number') return null;
    if (g.link !== null && !LINKS.includes(g.link)) return null;
    if (!g.tabs.every(t => t && (kinds.includes(t.kind) || RETIRED_KINDS.includes(t.kind)) && typeof t.ref === 'string')) return null;
    // A tab of a kind Ledge no longer has (« À toi », #40 PR 3) is dropped, never the whole layout. The active index counts the
    // tabs kept before it: the same tab when it is kept, else the one that took its place (repair keeps it in range).
    const tabs = g.tabs.filter(t => !RETIRED_KINDS.includes(t.kind));
    const active = g.tabs.slice(0, g.active).filter(t => !RETIRED_KINDS.includes(t.kind)).length;
    groups.push({ ...g, tabs, active });
  }
  return repair({ ...(o as Workspace), groups: groups.map(g => kept(g)) });
}

/** A tab's ref: `machine:rig` (machine ids carry no `:`). */
export const rigTabRef = (machine: string, rig: string): string => `${machine}:${rig}`;

export function parseRigRef(ref: string): { machine: string; rig: string } | null {
  const i = ref.indexOf(':');
  return i < 0 ? null : { machine: ref.slice(0, i), rig: ref.slice(i + 1) };
}
