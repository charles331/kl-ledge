import { statSync } from 'node:fs';
import type { Session, Tool } from '@ledge/protocol';
import { tailLines } from './transcript.js';

/**
 * The commands the person ran in the harness's shell mode (a prompt starting with `!`, docs/mockups/ledge-shell-mode.md).
 * No hook sees them: they are read from the transcript. Both harnesses write a command only once it has ended (Claude Code
 * 2.1.351 writes `<bash-input>` with its start time next to its output; Codex 0.178 writes one `item_completed`), so a run
 * read here is always over; « running » comes only from Ledge typing the command (History.recordShellTyped).
 */
export type ShellRun = {
  /** The harness's own id of the run: the `<bash-input>` entry's uuid (Claude), the item's id (Codex). */
  key: string;
  /** When it started. */
  at: string;
  command: string;
  output?: string;
  stderr?: string;
  /** Codex only: Claude Code tells no exit code. */
  exitCode?: number;
  durationMs?: number;
};

/** The tools whose shell mode is read. */
export const SHELL_TOOLS: ReadonlySet<Tool> = new Set<Tool>(['claude', 'codex']);

const between = (text: string, tag: string): string | undefined => {
  const m = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(text);
  return m ? m[1] : undefined;
};
/** An output as the card shows it: without its trailing line breaks, absent when empty. */
const shown = (s: string | undefined): string | undefined => { const t = s?.replace(/\s+$/, ''); return t ? t : undefined; };

/** A user entry's text: Claude Code writes a string, an array of text parts is read the same. */
function userText(content: unknown): string | undefined {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    const parts = content.flatMap(p => (p && typeof p === 'object' && (p as { type?: unknown }).type === 'text' && typeof (p as { text?: unknown }).text === 'string' ? [(p as { text: string }).text] : []));
    return parts.length ? parts.join('') : undefined;
  }
  return undefined;
}

/**
 * Claude Code's runs: a user entry `<bash-input>cmd</bash-input>`, then one `<bash-stdout>…</bash-stdout><bash-stderr>…
 * </bash-stderr>` whose parent is that input (else the next output after it). A helper's lines are not the person's.
 */
export function claudeShellRuns(lines: readonly string[]): ShellRun[] {
  const runs: ShellRun[] = []; const byUuid = new Map<string, ShellRun>(); let open: ShellRun | undefined;
  for (const line of lines) {
    if (!line.includes('<bash-')) continue;
    let e: { type?: unknown; uuid?: unknown; parentUuid?: unknown; timestamp?: unknown; isSidechain?: unknown; message?: { content?: unknown } };
    try { e = JSON.parse(line); } catch { continue; }
    if (e.type !== 'user' || e.isSidechain === true || typeof e.timestamp !== 'string') continue;
    const text = userText(e.message?.content);
    if (!text) continue;
    const input = text.startsWith('<bash-input>') ? between(text, 'bash-input') : undefined;
    if (input !== undefined && typeof e.uuid === 'string') {
      const run: ShellRun = { key: e.uuid, at: e.timestamp, command: input.trim() };
      runs.push(run); byUuid.set(e.uuid, run); open = run;
      continue;
    }
    if (!text.startsWith('<bash-stdout>') && !text.startsWith('<bash-stderr>')) continue;
    const run = (typeof e.parentUuid === 'string' ? byUuid.get(e.parentUuid) : undefined) ?? open;
    if (!run || run.durationMs !== undefined) continue;
    const output = shown(between(text, 'bash-stdout')), stderr = shown(between(text, 'bash-stderr'));
    if (output !== undefined) run.output = output;
    if (stderr !== undefined) run.stderr = stderr;
    run.durationMs = Math.max(0, Date.parse(e.timestamp) - Date.parse(run.at));
    if (open === run) open = undefined;
  }
  return runs;
}

/** The command line Codex ran: the script of `<shell> -lc <script>`, else its words joined. */
function codexCommand(command: unknown): string | undefined {
  if (typeof command === 'string') return command;
  if (!Array.isArray(command) || !command.every(c => typeof c === 'string')) return undefined;
  const words = command as string[];
  if (words.length === 3 && /^-l?c$/.test(words[1]!)) return words[2];
  return words.join(' ');
}

/** Codex's runs: an `event_msg` `item_completed` whose item is a `CommandExecution` from `user_shell`. */
export function codexShellRuns(lines: readonly string[]): ShellRun[] {
  const runs: ShellRun[] = [];
  for (const line of lines) {
    if (!line.includes('"user_shell"')) continue;
    let e: { type?: unknown; timestamp?: unknown; payload?: { type?: unknown; item?: Record<string, unknown>; started_at_ms?: unknown } };
    try { e = JSON.parse(line); } catch { continue; }
    const p = e.payload, item = p?.item;
    if (e.type !== 'event_msg' || p?.type !== 'item_completed' || !item || item.type !== 'CommandExecution' || item.source !== 'user_shell') continue;
    const command = codexCommand(item.command);
    if (typeof item.id !== 'string' || command === undefined) continue;
    const at = typeof p.started_at_ms === 'number' ? new Date(p.started_at_ms).toISOString() : typeof e.timestamp === 'string' ? e.timestamp : undefined;
    if (!at) continue;
    const d = item.duration as { secs?: unknown; nanos?: unknown } | undefined;
    const durationMs = d && typeof d.secs === 'number' ? Math.round(d.secs * 1000 + (typeof d.nanos === 'number' ? d.nanos / 1e6 : 0)) : undefined;
    const output = shown(typeof item.aggregated_output === 'string' ? item.aggregated_output : undefined);
    runs.push({ key: item.id, at, command: command.trim(), ...(output !== undefined ? { output } : {}),
      ...(typeof item.exit_code === 'number' ? { exitCode: item.exit_code } : {}), ...(durationMs !== undefined ? { durationMs } : {}) });
  }
  return runs;
}

/** The runs of a transcript that are whole: a Claude input whose output line is not written yet waits for the next read. */
export function shellRuns(tool: Tool, lines: readonly string[]): ShellRun[] {
  return tool === 'codex' ? codexShellRuns(lines) : tool === 'claude' ? claudeShellRuns(lines).filter(r => r.durationMs !== undefined) : [];
}

/** What the watch records a run with (History.recordShell): `since` is the oldest start it takes as new. */
export type ShellSink = (id: string, run: ShellRun, how: { since: string; midTurn: boolean }) => void;

/**
 * Re-reads the transcript of each live Claude Code and Codex session when it grew, and hands its runs to `sink`. A run that
 * started before the watch first saw the session is old (the daemon started, or the session came under Ledge, after it):
 * only an item already in the thread is updated with it. `read` reads one session now (before its `Stop` is recorded, so
 * the card comes before Claude's reply on it).
 */
export function startShellWatch(opts: {
  sessions: () => readonly Session[]; get: (id: string) => Session | undefined; sink: ShellSink;
  intervalMs?: number; now?: () => string; size?: (path: string) => number | undefined; lines?: (path: string) => string[];
}): { read(id: string): void; stop(): void } {
  const now = opts.now ?? (() => new Date().toISOString());
  const size = opts.size ?? ((path: string) => { try { return statSync(path).size; } catch { return undefined; } });
  const lines = opts.lines ?? ((path: string) => tailLines(path, 256 * 1024));
  const seen = new Map<string, { since: string; path?: string; size?: number }>();

  function read(id: string): void {
    const s = opts.get(id);
    if (!s || !SHELL_TOOLS.has(s.tool) || s.state === 'exited' || s.archivedAt) { seen.delete(id); return; }
    let w = seen.get(id);
    if (!w) { w = { since: now() }; seen.set(id, w); }
    const path = s.transcriptPath;
    if (!path) return;
    const n = size(path);
    if (n === undefined || (path === w.path && n === w.size)) return;
    w.path = path; w.size = n;
    // Codex runs a `!` at once, mid-turn too: its card then belongs to the running exchange. Claude Code queues it until
    // its turn has ended (trials of 2026-12-17).
    const midTurn = s.tool === 'codex' && s.state === 'working';
    for (const run of shellRuns(s.tool, lines(path))) opts.sink(id, run, { since: w.since, midTurn });
  }

  const tick = () => {
    const live = new Set<string>();
    for (const s of opts.sessions()) {
      live.add(s.id);
      try { read(s.id); } catch { /* a transcript that cannot be read now is read at the next tick */ }
    }
    for (const id of seen.keys()) if (!live.has(id)) seen.delete(id);
  };
  const timer = setInterval(tick, opts.intervalMs ?? 1000); timer.unref?.();
  return { read, stop: () => clearInterval(timer) };
}
