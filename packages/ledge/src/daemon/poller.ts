import { createHash } from 'node:crypto';
import { HELPER_STALE_MS, hiddenLines, type Session } from '@ledge/protocol';
import type { Store } from './store.js';
import type { Tmux } from '../tmux.js';
import { adapterFor as defaultAdapterFor, buildPreview, PREVIEW_CAPTURE_LINES } from '../adapters/index.js';
import { heldCommand, truncatedEditMatches, type HeldCommand } from '../adapters/types.js';
import { log } from '../log.js';
import type { AgentWaits } from './agentWaits.js';
import { gitInfo as defaultGitInfo } from './git.js';
import { claudePlan } from './transcript.js';
import { isOmpSeat } from './omp/seats.js';

export { PREVIEW_LINES } from '../adapters/index.js';
/** Prompt detection reads the pane's last lines: a dialog with a long diff or many options is taller than 30 lines. */
export const DETECT_LINES = 60;
/** How long the pane must stay at rest before the session is called idle: a turn starting has time to show itself. */
export const REST_MS = 2000;
/** Finished helpers leave the live session after five minutes; their thread stays in history. */
export const HELPER_RETENTION_MS = 5 * 60 * 1000;

/** agy's banner at its start, its logo then its version: `▄▀▀▄        Antigravity CLI 1.5.17`. */
const AGY_BANNER = /^\s*[▄▀]+\s+Antigravity CLI (\d+(?:\.\d+)+)\s*$/m;

export function startPoller(opts: {
  store: Store; tmux: Tmux; adapterFor?: typeof defaultAdapterFor;
  intervalMs?: number; deadCheckMs?: number; retireMs?: number; now?: () => string;
  broadcastPreview?: (id: string, lines: string[]) => void;
  gitInfo?: typeof defaultGitInfo;
  /** Retries the resume labels that waited for a Claude process to end. */
  labelExited?: () => void;
  /** Full edit diffs captured from agy `PreToolUse` hooks, used when the pane's edit dialog was truncated. */
  hookEdits?: (id: string) => ReadonlyArray<{ path: string; body: string; tool: string }>;
  /** The commands agy announced and has not finished, used when its dialog hides lines of one. */
  hookCommands?: (id: string) => readonly HeldCommand[];
  /** Told what each look at an agy session read, to say when it waits on a window that is not read. */
  waits?: Pick<AgentWaits, 'step' | 'forget' | 'announced'>;
  /** A mode change Ledge is making (issue #64 lot 3): the modes it passes through are not read meanwhile. */
  modeBusy?: (id: string) => boolean;
}) {
  const { store, tmux } = opts;
  const adapterFor = opts.adapterFor ?? defaultAdapterFor;
  const git = opts.gitInfo ?? defaultGitInfo;
  const now = opts.now ?? (() => new Date().toISOString());
  const deadCheckMs = opts.deadCheckMs ?? 5000;
  const retireMs = opts.retireMs ?? 10 * 60 * 1000;
  const hashes = new Map<string, string>();
  /** The last preview sent per session, so an unchanged one is not sent again. */
  const previews = new Map<string, string>();
  const matches = new Map<string, NonNullable<ReturnType<ReturnType<typeof defaultAdapterFor>['detectPrompt']>>>();
  /** Truncated pane prompts waiting for a matching PreToolUse hook diff that may arrive after the first sighting. */
  const unresolved = new Map<string, NonNullable<ReturnType<ReturnType<typeof defaultAdapterFor>['detectPrompt']>>>();
  /** The last pane title emitted per session, so each distinct title is sent once. */
  const titles = new Map<string, string>();
  /** Since when each pane has been at rest (the agent waiting for a prompt), as read on its last change. */
  const restSince = new Map<string, number>();
  /** Sessions whose repository has been read once; later refreshes ride the dead check. */
  /** Per session, the folder its repository fields were last read in. */
  const gitSeen = new Map<string, string>();
  /** Codex sessions whose last capture failed (#302): their hook's requests wait at once until a capture works again. */
  const unreadable = new Set<string>();
  /** The window on screen the adapter does not read, per session, and how many polls saw it: logged at the second, once. */
  const unread = new Map<string, { what: string; seen: number }>();
  /** The version agy's banner gave, per session: it is gone from the screen by the time a window opens. */
  const agyVersions = new Map<string, string>();
  /** Sessions whose request is seen but not read whole, with nothing to say of it (a subagent's, two heads in one box). */
  const halfRead = new Set<string>();
  const forget = (id: string) => { opts.waits?.forget(id); halfRead.delete(id); unread.delete(id); agyVersions.delete(id); unreadable.delete(id); hashes.delete(id); matches.delete(id); unresolved.delete(id); previews.delete(id); restSince.delete(id); titles.delete(id); gitSeen.delete(id); };
  let lastDeadCheck = 0;
  let running = false;

  async function tick(): Promise<void> {
    if (running) return; running = true;
    try {
      const t = Date.parse(now());
      const deadCheck = t - lastDeadCheck >= deadCheckMs;
      if (deadCheck) lastDeadCheck = t;
      for (const id of previews.keys()) if (!store.get(id)) previews.delete(id);
      try { opts.labelExited?.(); } catch (e) { log(`resume labels failed: ${(e as Error).message}`); }
      for (const snapshot of store.all()) {
        // Earlier sessions yield while reading Git/the terminal. Hooks and removals may have
        // changed this one meanwhile: never clean up or republish the stale snapshot.
        const s = store.get(snapshot.id);
        if (!s) continue;
        try { if (await pollOne(s, t, deadCheck)) waiting(s, t); }
        catch (e) { log(`poll failed for ${s.id}: ${(e as Error).message}`); }
      }
    } finally { running = false; }
  }

  /** Tells whether agy waits, from what this look at its pane read. */
  function waiting(s: Session, t: number): void {
    if (s.tool !== 'agy' || !opts.waits) return;
    const since = restSince.get(s.id);
    opts.waits.step(s.id, { read: matches.has(s.id), rest: since !== undefined && t - since >= REST_MS, ...(halfRead.has(s.id) ? { window: 'sure' as const } : unread.has(s.id) ? { window: 'maybe' as const } : {}) });
  }

  /** True once the pane was read. */
  async function pollOne(s: Session, t: number, deadCheck: boolean): Promise<boolean> {
    // Also clean up archived and hook-only sessions. Old journals have no helper finish date: the
    // parent's last recorded activity is a conservative fallback, persisted on this first pass.
    const helpers = s.helpers.flatMap(h => {
      // A helper at work with no event for HELPER_STALE_MS has finished unheard (its SubagentStop lost to a crash or an Esc, issue #1).
      // Its last event dates it, else (from an older daemon) the parent's last hook. One waiting on a request of its own waits on the
      // person, never stale.
      if (h.state === 'working' && s.state !== 'exited' && s.pending?.helperId !== h.id && t - Date.parse(h.lastAt ?? s.lastHookAt ?? s.lastActivityAt) >= HELPER_STALE_MS) {
        return [{ ...h, state: 'exited' as const, finishedAt: new Date(t).toISOString() }];
      }
      if (s.pending?.helperId === h.id || (h.state !== 'exited' && s.state !== 'exited')) return [h];
      const finishedAt = h.finishedAt ?? s.exitedAt ?? s.lastActivityAt;
      if (t - Date.parse(finishedAt) >= HELPER_RETENTION_MS) return [];
      return h.finishedAt && h.state === 'exited' ? [h] : [{ ...h, state: 'exited' as const, finishedAt }];
    });
    if (helpers.length !== s.helpers.length || helpers.some((h, i) => h !== s.helpers[i])) {
      s = { ...s, helpers };
      store.upsert(s);
    }
    if (s.state === 'exited') {
      forget(s.id);
      // A restore restarts the clock: the later of the exit and the restore counts. An OMP seat of OpenRig stays, stopped under
      // its rig, as long as OpenRig lists it: the seat discovery archives it once it is gone (server.ts).
      if (!s.archivedAt && s.exitedAt && !isOmpSeat(s)) {
        const since = Math.max(Date.parse(s.exitedAt), s.restoredAt ? Date.parse(s.restoredAt) : -Infinity);
        if (t - since > retireMs) store.archive(s.id, now());
      }
      return false;
    }
    // The repository can change under the agent (checkout, new worktree): first sight, then every dead check.
    // Read in the folder the agent works in now (`workdir`, a worktree it entered), not only where it started (R10).
    const dir = s.workdir || s.cwd;
    if ((deadCheck || gitSeen.get(s.id) !== dir) && dir) { gitSeen.set(s.id, dir); const g = await git(dir); if (g) store.patch(s.id, { ...g, repoId: g.repoId }); }
    if (!s.tmuxSession) return false;
    if (deadCheck && !(await tmux.hasSession(s.tmuxSession))) {
      // A ConPTY pane (Windows) knows the code its agent exited with; a tmux pane does not, and is only gone.
      const code = await tmux.exitCode?.(s.tmuxSession).catch(() => undefined);
      store.apply(s.id, code === undefined ? { name: 'PaneGone', at: now(), source: 'daemon' } : { name: 'SessionEnd', at: now(), source: 'daemon', exitCode: code });
      forget(s.id);
      return false;
    }
    // An OMP seat of OpenRig: its pane only says whether it is still there; its state comes from OMP's journal (omp/seats.ts).
    if (isOmpSeat(s)) return false;
    // One capture serves both: the preview reads the whole screen and some scrollback, prompt
    // detection reads only its last DETECT_LINES (what a DETECT_LINES capture would have returned).
    const full = await tmux.capture(s.tmuxSession, PREVIEW_CAPTURE_LINES);
    if (full === null) { // capture failed: not a content change
      if (s.tool === 'codex' && !unreadable.has(s.id)) { unreadable.add(s.id); store.apply(s.id, { name: 'PaneUnreadable', at: now(), source: 'daemon' }); }
      return false;
    }
    if (unreadable.delete(s.id)) store.apply(s.id, { name: 'PaneReadable', at: now(), source: 'daemon' });
    const pane = full.split('\n').slice(-DETECT_LINES).join('\n');
    const h = createHash('sha1').update(full).digest('hex');
    const prev = hashes.get(s.id);
    // Asked after the capture, on which its proof rests.
    const announced = async () => {
      const alert = store.get(s.id)?.pending?.terminal?.why === 'unread' ? await opts.waits?.announced(s.id) : undefined;
      return alert ? { announced: alert } : {};
    };
    const promptEvent = async (m: NonNullable<ReturnType<ReturnType<typeof defaultAdapterFor>['detectPrompt']>>) => ({
      name: 'PanePrompt' as const, at: now(), source: 'pane' as const, kind: m.kind, text: m.text,
      ...(m.tool ? { tool: m.tool } : {}), options: m.options,
      ...(m.optionDetails ? { optionDetails: m.optionDetails } : {}),
      ...(m.noAlways ? { noAlways: true as const } : {}), ...(m.noNote ? { noNote: true as const } : {}),
      ...(m.autoMode ? { autoMode: true as const } : {}),
      ...(m.terminal ? { terminal: m.terminal } : {}), ...await announced(),
      ...withBody(s, m)
    });
    if (prev === h) {
      // Unchanged pane: a truncated dialog is resolved again against the edits held now (a PreToolUse that came late,
      // another edit that makes it ambiguous, a finished one), then a remembered prompt is re-applied only if nothing is
      // pending (a hook may have shadowed it inside the priority window).
      const waiting = unresolved.get(s.id);
      if (waiting) {
        const resolved = resolveTruncated(s, waiting);
        const was = matches.get(s.id);
        if (!resolved) matches.delete(s.id);
        else if (!was || was.text !== resolved.text || was.body !== resolved.body) {
          matches.set(s.id, resolved);
          store.apply(s.id, await promptEvent(resolved));
        }
      }
      const m = matches.get(s.id);
      if (m && !store.get(s.id)?.pending) store.apply(s.id, await promptEvent(m));
      traceUnread(s, unread.get(s.id)?.what ?? null);
      rested(s.id, t);
      return true;
    }
    hashes.set(s.id, h);
    if (prev !== undefined) store.apply(s.id, { name: 'PaneChanged', at: now(), source: 'pane' });
    let adapter; try { adapter = adapterFor(s.tool); } catch { adapter = null; }
    // Sent on the first sighting too, so a client has a preview before the agent writes again.
    const lines = buildPreview(full, adapter);
    const key = lines.join('\n');
    if (previews.get(s.id) !== key) { previews.set(s.id, key); opts.broadcastPreview?.(s.id, lines); }
    if (!adapter) return false;
    const title = adapter.paneTitle?.(pane) ?? null;
    if (title && title !== titles.get(s.id)) { titles.set(s.id, title); store.apply(s.id, { name: 'PaneTitle', at: now(), source: 'pane', text: title }); }
    // A Shift+Tab in the terminal fires no hook: the mode line says it at once (issue #64).
    const mode = adapter.paneMode?.(pane) ?? null;
    if (mode && mode !== store.get(s.id)?.permissionMode && !opts.modeBusy?.(s.id)) store.apply(s.id, { name: 'PaneMode', at: now(), source: 'pane', permissionMode: mode });
    if (adapter.atRest?.(pane)) { if (!restSince.has(s.id)) restSince.set(s.id, t); }
    else restSince.delete(s.id);
    if (s.tool === 'agy') { const v = AGY_BANNER.exec(full)?.[1]; if (v) agyVersions.set(s.id, v); }
    traceUnread(s, adapter.unreadWindow?.(pane) ?? null);
    const raw = adapter.detectPrompt(pane);
    const m = raw ? resolveTruncated(s, raw) : null;
    // A truncated dialog is kept as read, resolved or not, so an unchanged pane resolves it again as held edits change.
    if (raw?.truncated) unresolved.set(s.id, raw);
    else { unresolved.delete(s.id); halfRead.delete(s.id); }
    if (!m) {
      matches.delete(s.id);
      rested(s.id, t);
      return true;
    }
    matches.set(s.id, m);
    store.apply(s.id, await promptEvent(m));
    return true;
  }

  /**
   * A truncated edit dialog is never offered for blind approval from the pane alone: if `PreToolUse` captured a unique
   * full edit under the safety cap whose path, counts, and lines match the visible pane diff, substitute it; otherwise
   * drop it so the user verifies in the terminal. A command agy hides lines of is given whole the same way; without its
   * hook it stays a request as drawn, which the daemon does not approve (server.ts, `hiddenLinesAllow`).
   */
  function resolveTruncated(s: Session, m: NonNullable<ReturnType<ReturnType<typeof defaultAdapterFor>['detectPrompt']>>): typeof m | null {
    halfRead.delete(s.id);
    if (!m.truncated) return m;
    if (s.tool === 'agy' && m.kind === 'permission') {
      const { truncated: _cut, ...drawn } = m;
      const whole = heldCommand(m.text, opts.hookCommands?.(s.id) ?? []);
      if (whole !== undefined) return { ...drawn, text: whole };
      const hidden = hiddenLines(m);
      if (hidden > 0) return { ...drawn, noAlways: true, noNote: true, terminal: { why: 'cut', asks: 'permission', hidden } };
      if (!opts.waits) return drawn;
      halfRead.add(s.id);
      return null;
    }
    if (s.tool !== 'agy' || m.kind !== 'diff') return null;
    const candidates = opts.hookEdits?.(s.id) ?? [];
    const matched = candidates.filter(e => truncatedEditMatches(m, { text: `Edit ${e.path}`, body: e.body, tool: e.tool }));
    if (matched.length === 0) return null;
    const first = matched[0]!;
    if (matched.some(e => e.path !== first.path || e.body !== first.body || e.tool !== first.tool)) return null;
    // The tool stays off the request, which every screen shows: the daemon takes it from the held edit when answering.
    return { kind: 'diff', text: `Edit ${first.path}`, body: first.body };
  }

  /** Logs a window the adapter does not read (`what`, never its content), once while it stays: a frame half drawn is not one. */
  function traceUnread(s: Session, what: string | null): void {
    if (!what) { unread.delete(s.id); return; }
    const was = unread.get(s.id);
    const seen = was?.what === what ? was.seen + 1 : 1;
    unread.set(s.id, { what, seen });
    if (seen === 2) log(`${s.tool} window not read in session ${s.id}: ${s.tool} ${agyVersions.get(s.id) ?? 'version unknown'}, ${what}`);
  }

  /** A plan read in the pane carries its text when the pane shows it (Cursor); Claude Code's is read from its transcript. */
  function withBody(s: Session, m: NonNullable<ReturnType<ReturnType<typeof defaultAdapterFor>['detectPrompt']>>): { body?: string } {
    const body = m.body ?? (m.kind === 'plan' && s.tool === 'claude' && s.transcriptPath ? claudePlan(s.transcriptPath) : undefined);
    return body ? { body } : {};
  }

  /** A pane at rest for REST_MS reports it; the reducer decides what that ends (and keeps no-ops identical). */
  function rested(id: string, t: number): void {
    const since = restSince.get(id);
    if (since !== undefined && t - since >= REST_MS) store.apply(id, { name: 'PaneIdle', at: now(), source: 'pane' });
  }

  const timer = setInterval(() => { void tick(); }, opts.intervalMs ?? 1000);
  return { stop: () => clearInterval(timer), tick };
}
