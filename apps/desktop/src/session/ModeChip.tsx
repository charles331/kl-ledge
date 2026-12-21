// Issue #64 lot 2: the agent's mode in the reply field's footer, after the model and the context gauge
// (docs/mockups/ledge-decision-mode.md §2). Lot 3 makes it the button that opens the list of modes.
import type { JSX, ReactNode } from 'react';
import type { Session } from '@ledge/protocol';
import { useI18n } from '../i18n/lang';
import { toolName } from '../nav/agents';

export type AgentModeName = 'manual' | 'edits' | 'plan' | 'auto' | 'bypass' | 'dontAsk';

/** The `permissionMode` values Ledge knows, per harness, in the hooks' words. Anything else, or a harness absent here, shows no
 *  mode: none is made up. */
const KNOWN: Partial<Record<Session['tool'], Record<string, AgentModeName>>> = {
  claude: { default: 'manual', acceptEdits: 'edits', plan: 'plan', auto: 'auto', bypassPermissions: 'bypass', dontAsk: 'dontAsk' },
  codex: { default: 'manual', bypassPermissions: 'bypass' }
};

/** The session's mode as the footer names it, undefined when Ledge cannot name it. */
export function modeOf(session: Pick<Session, 'tool' | 'permissionMode'>): AgentModeName | undefined {
  const m = session.permissionMode;
  return m === undefined ? undefined : KNOWN[session.tool]?.[m];
}

const svg = (body: ReactNode, size: number) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{body}</svg>
);

/** Each mode's sign: a bubble with a question mark, a pencil, a list, the gauge of #159's auto mode; struck through for the two
 *  modes without checks or without asking. */
export const MODE_MARK: Record<AgentModeName, (size: number) => JSX.Element> = {
  manual: size => svg(<><path d="M5 5h14v10H10l-4 4v-4H5z" /><path d="M10.5 8.5a1.6 1.6 0 1 1 2.2 1.5c-.5.2-.7.6-.7 1.1" /><path d="M12 13.2v.1" /></>, size),
  edits: size => svg(<><path d="M14.5 5.5l4 4L9 19H5v-4z" /><path d="M12.5 7.5l4 4" /></>, size),
  plan: size => svg(<><path d="M9 6h11M9 12h11M9 18h11" /><path d="M4 6h.01M4 12h.01M4 18h.01" /></>, size),
  auto: size => svg(<><path d="M4 15a8 8 0 0 1 16 0" /><path d="M12 15l4-5" /></>, size),
  // A shield struck through, a bubble struck through (§2 bis): the two modes Ledge never offers.
  bypass: size => svg(<><path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z" /><path d="M4 4l16 16" /></>, size),
  dontAsk: size => svg(<><path d="M5 5h14v10H10l-4 4v-4H5z" /><path d="M4 4l16 16" /></>, size)
};

/** The hover of a read-only mode: what a mode without checks or without asking does, then where the mode is changed. */
export function modeTitle(tm: { readOnly(tool: string): string; about: Record<'bypass' | 'dontAsk', string> }, mode: AgentModeName, tool: string): string {
  return mode === 'bypass' || mode === 'dontAsk' ? `${tm.about[mode]} ${tm.readOnly(tool)}` : tm.readOnly(tool);
}

/** The mode's sign and name, no colour. Read-only until lot 3: the hover says where the mode is changed. */
export function ModeChip({ session }: { session: Pick<Session, 'tool' | 'permissionMode'> }): JSX.Element | null {
  const { t } = useI18n();
  const mode = modeOf(session);
  if (!mode) return null;
  return (
    <span className="ide-bar-mode" title={modeTitle(t.session.mode, mode, toolName(session.tool))}>
      {MODE_MARK[mode](13)}<span>{t.session.mode.name[mode]}</span>
    </span>
  );
}
