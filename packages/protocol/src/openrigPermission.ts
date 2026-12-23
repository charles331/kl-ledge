import type { HumanAsk } from './openrig.js';

/** What OpenRig's permission asks say of the action, read from the bodies runner-permissions.js (0.8.1) writes. The daemon reads them for
 *  a card's history, the front for the answer it offers. */

/** The tool whose text is a shell command: any other is named beside what it would do. */
export const SHELL = 'Bash';
/** A permission an agent asked through OpenRig's runner (ACP), as the agent described it: no exact action is known, no terminal shows it, and
 *  only its ask on the queue takes the answer. The first line says it, before any text of the agent's. */
export function runnerRequest(ask: Pick<HumanAsk, 'body' | 'summary'>): string | null {
  if (!/^[^\n]*'s agent asks permission for one tool call\b/.test(ask.body)) return null;
  return /^- \*\*Tool call:\*\* ([\s\S]+?), as the agent described it\.$/m.exec(ask.body)?.[1] ?? ask.summary;
}
/** The exact action OpenRig quotes in the body of a harness's permission prompt, with its tool. `whole` only when nothing of it was cut,
 *  by OpenRig or on its way here, nor masked: what the person cannot read is not theirs to allow. */
export function exactAction(ask: Pick<HumanAsk, 'body' | 'bodyTruncated'>): { text: string; tool?: string | undefined; whole: boolean; masked: boolean } | null {
  const m = /\*\*The exact action:\*\*\s*\n(`{3,}|~{3,})[^\n]*\n([\s\S]*?)\n\1(?:\n|$)/.exec(ask.body);
  if (!m) return null;
  const after = ask.body.slice(m.index + m[0].length), masked = m[2]!.includes('[REDACTED]') || after.includes('shown as [REDACTED]');
  return { text: m[2]!, tool: /^- \*\*Tool:\*\* (.+?)(?:, described by .*)?$/m.exec(ask.body.slice(0, m.index))?.[1], masked, whole: !masked && !ask.bodyTruncated && !/, cut at \d+ characters\b/.test(after) };
}
