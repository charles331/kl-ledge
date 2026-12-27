import { copy } from '../copy';
import { askedKind, type AskQuestion, type McpAsk, type PhonePending, type PhoneSession, type RiskReason, type TerminalAsk, type Tool } from '@ledge/protocol';

/** One request waiting on the PC, as the inbox and the detail show it. */
export interface InboxItem {
  sessionId: string;
  /** The request's key: it covers its whole content, and goes back to the PC as `expect`. */
  key: string;
  /** What is asked (`askedKind`): an approval Ledge could not read is one, though the PC sends it as a question without choices. */
  kind: PhonePending['kind'];
  /** The inbox filter this request belongs to: plans and diffs count as authorisations. */
  filter: 'permission' | 'question';
  task: string;
  botName: string;
  tool: Tool;
  repo: string;
  branch?: string;
  worktree?: boolean;
  /** The session's last activity: the PC does not say when the request itself came. */
  since: string;
  text: string;
  /** The agent's own tool behind the request (`Bash`, `Edit`…): what « Toujours » grants depends on it. */
  pendingTool?: string;
  /** Per-request offer overrides when the dialog does not support « Toujours » or a refusal note. */
  noAlways?: true;
  noNote?: true;
  /** Claude's dialog offers « Yes, and switch to auto mode » (Pending `autoMode`). */
  autoMode?: true;
  body?: string;
  /** `body` was shortened; the whole one is asked with `session.pending`. */
  cut?: true;
  options?: string[];
  /** `rpc`: OMP's own protocol asked; the PC never lets the phone accept or refuse it. */
  source?: PhonePending['source'];
  /** OMP's `ask`: every question of the dialog `requestId`, answered together. */
  questions?: AskQuestion[];
  requestId?: string;
  /** An MCP server's form or link (Claude Code): shown, answered in the terminal. */
  mcp?: McpAsk;
  /** Not read whole by the PC: shown, answered in the terminal (docs/mockups/ledge-agy-waiting.html). */
  terminal?: TerminalAsk;
  optionDetails?: string[];
  /** `high` needs a device check before it can be accepted. */
  risk: 'low' | 'high';
  riskReason: RiskReason;
}

export type Filter = 'all' | 'permission' | 'question';

/** Claude Code's own free-text row in a question's dialog (« Type something. », « Type something else » since 2.1.353): its digit
 *  only moves the cursor there, so it is no answer to tap. It stays in `options`, which keeps every other option's digit. */
export const isFreeRow = (label: string) => /^Type something(?: else)?\.?$/.test(label);

/** Requests that carry a key (one without cannot be answered from here), the oldest first. */
export function requestsOf(sessions: PhoneSession[]): InboxItem[] {
  const items: InboxItem[] = [];
  for (const s of sessions) {
    const p = s.pending;
    if (!p?.key) continue;
    const kind = askedKind(p);
    items.push({
      sessionId: s.id, key: p.key, kind,
      filter: kind === 'question' ? 'question' : 'permission',
      task: s.topic ?? s.project, botName: s.name, tool: s.tool, repo: s.repo ?? s.project,
      ...(s.branch ? { branch: s.branch } : {}), ...(s.worktree ? { worktree: true } : {}),
      since: s.lastActivityAt, text: p.text, ...(p.tool ? { pendingTool: p.tool } : {}),
      ...(p.noAlways ? { noAlways: true as const } : {}), ...(p.noNote ? { noNote: true as const } : {}), ...(p.autoMode ? { autoMode: true as const } : {}),
      ...(p.body !== undefined ? { body: p.body } : {}), ...(p.cut ? { cut: true as const } : {}),
      ...(p.options ? { options: p.options } : {}), ...(p.optionDetails ? { optionDetails: p.optionDetails } : {}),
      source: p.source, ...(p.questions ? { questions: p.questions } : {}), ...(p.requestId ? { requestId: p.requestId } : {}), ...(p.mcp ? { mcp: p.mcp } : {}), ...(p.terminal ? { terminal: p.terminal } : {}),
      // The risk guards an accept, which such a request never has here.
      risk: p.terminal ? 'low' : p.risk, riskReason: p.riskReason
    });
  }
  return items.sort((a, b) => Date.parse(a.since) - Date.parse(b.since));
}

export const filterItems = (items: InboxItem[], f: Filter): InboxItem[] => f === 'all' ? items : items.filter(i => i.filter === f);

export function ageLabel(since: string, now: number): string {
  const s = Math.max(0, Math.floor((now - Date.parse(since)) / 1000));
  const A = copy.cards.age;
  if (s < 60) return A.s(s);
  if (s < 3600) return A.min(Math.floor(s / 60));
  if (s < 86_400) return A.h(Math.floor(s / 3600));
  return A.d(Math.floor(s / 86_400));
}

export const firstLine = (t: string) => t.split('\n').find(l => l.trim())?.trim() ?? '';

export function headline(item: InboxItem): string {
  // The agent may have announced nothing: then who waits, and for what.
  if (item.terminal && !item.text.trim()) return item.kind === 'question' ? copy.detail.terminal.questionTitle(item.botName) : copy.detail.terminal.permissionTitle(item.botName);
  switch (item.kind) {
    case 'question': return item.text;
    case 'plan': return copy.cards.plan;
    case 'diff': return copy.cards.diff(firstLine(item.text)).trim();
    default: return firstLine(item.text);
  }
}
