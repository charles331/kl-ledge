import type { SessionEvent } from '@ledge/protocol';
import type { HeldCommand } from '../adapters/types.js';

/** How many commands are kept per session: a turn asks for a few at once at most. */
const HELD_MAX = 10;
/** The events that end every call of a turn. */
const ENDS: ReadonlySet<SessionEvent['name']> = new Set(['Stop', 'StopFailure', 'SessionEnd', 'PaneGone', 'UserPromptSubmit']);

/**
 * The shell commands agy announced (`PreToolUse`) and has not finished, per session: agy hides lines of a long one in its
 * dialog, and the hook has them all. `inputMax`: a command that long was cut by the hook, and is never given as whole.
 */
export function agyCommands(inputMax: number) {
  const held = new Map<string, Array<HeldCommand & { toolUseId?: string }>>();
  const set = (id: string, list: Array<HeldCommand & { toolUseId?: string }>) => { if (list.length) held.set(id, list.slice(-HELD_MAX)); else held.delete(id); };
  return {
    /** An event of the session's own agent: a subagent's carry no command. */
    follow(id: string, ev: SessionEvent): void {
      if (ENDS.has(ev.name)) { held.delete(id); return; }
      if (ev.tool !== 'run_command') return;
      const list = held.get(id) ?? [];
      const text = typeof ev.toolInput?.CommandLine === 'string' ? ev.toolInput.CommandLine : undefined;
      const others = list.filter(h => !(ev.toolUseId && h.toolUseId === ev.toolUseId));
      if (ev.name === 'PreToolUse') {
        if (text !== undefined) set(id, [...others, { text, whole: text.length < inputMax, ...(ev.toolUseId ? { toolUseId: ev.toolUseId } : {}) }]);
      } else if (ev.name === 'PostToolUse' || ev.name === 'PostToolUseFailure') {
        // Without a call id, the command it names, else the oldest.
        const named = list.findIndex(h => h.text === text);
        set(id, ev.toolUseId ? others : list.filter((_, i) => i !== Math.max(named, 0)));
      }
    },
    drop: (id: string): void => { held.delete(id); },
    list: (id: string): HeldCommand[] => (held.get(id) ?? []).map(({ text, whole }) => ({ text, whole }))
  };
}
