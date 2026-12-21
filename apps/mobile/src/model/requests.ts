import { copy } from '../copy';
import type { AskQuestion, McpAsk, PhonePending, PhoneSession, RiskReason, Tool } from '@ledge/protocol';

/** One request waiting on the PC, as the inbox and the detail show it. */
export interface InboxItem {
  sessionId: string;
  /** The request's key: it covers its whole content, and goes back to the PC as `expect`. */
  key: string;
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
    items.push({
      sessionId: s.id, key: p.key, kind: p.kind,
      filter: p.kind === 'question' ? 'question' : 'permission',
      task: s.topic ?? s.project, botName: s.name, tool: s.tool, repo: s.repo ?? s.project,
      ...(s.branch ? { branch: s.branch } : {}), ...(s.worktree ? { worktree: true } : {}),
      since: s.lastActivityAt, text: p.text, ...(p.tool ? { pendingTool: p.tool } : {}),
      ...(p.noAlways ? { noAlways: true as const } : {}), ...(p.noNote ? { noNote: true as const } : {}), ...(p.autoMode ? { autoMode: true as const } : {}),
      ...(p.body !== undefined ? { body: p.body } : {}), ...(p.cut ? { cut: true as const } : {}),
      ...(p.options ? { options: p.options } : {}), ...(p.optionDetails ? { optionDetails: p.optionDetails } : {}),
      source: p.source, ...(p.questions ? { questions: p.questions } : {}), ...(p.requestId ? { requestId: p.requestId } : {}), ...(p.mcp ? { mcp: p.mcp } : {}),
      risk: p.risk, riskReason: p.riskReason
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
  switch (item.kind) {
    case 'question': return item.text;
    case 'plan': return copy.cards.plan;
    case 'diff': return copy.cards.diff(firstLine(item.text)).trim();
    default: return firstLine(item.text);
  }
}
