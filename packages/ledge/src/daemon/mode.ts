import type { DecidedBy } from '@ledge/protocol';

/**
 * Issue #64 lot 3: a Claude Code session's permission mode switched from Ledge. Claude Code has no command for it; Shift+Tab
 * cycles its modes and the line under its input box shows the one on. Ledge presses it once at a time and reads that line
 * again after each press, until it shows the mode asked: never a count of presses worked out in advance, since the cycle
 * depends on the version and the settings (auto mode is in it only where it is enabled).
 */
export interface ModeKeys {
  /** The pane as it is now, or null when it cannot be read. */
  capture(): Promise<string | null>;
  shiftTab(): Promise<void>;
  /** The mode the pane's mode line shows, or null (a dialog over the input box, no mode line). */
  read(pane: string): string | null;
  sleep(ms: number): Promise<void>;
  /** False once a request waits for an answer (the session's or a helper's), or a decision is being typed: in Claude Code's
   *  dialogs Shift+Tab is an answer (« Yes, and switch to accept edits », « approve with this feedback »), so no press then. */
  safe(): boolean;
}

/** A failure's `mode` is the mode last read on screen; left out after a press whose effect could not be read (a request came
 *  up), `pressed` then says the terminal may show another mode than the session's. */
export type CycleResult = { ok: true; mode: string } | { ok: false; refused: 'busy' | 'not_changed'; mode?: string; pressed?: true };

/** One press waits this long for the mode line to change, read every `stepMs`. */
export const MODE_STEP_MS = 100;
export const MODE_WAIT_MS = 1500;
/** More presses than any cycle has modes: past it, the asked mode is not in the cycle. */
const MAX_PRESSES = 6;

export async function cycleTo(keys: ModeKeys, target: string, o: { stepMs?: number; waitMs?: number } = {}): Promise<CycleResult> {
  const stepMs = o.stepMs ?? MODE_STEP_MS, waitMs = o.waitMs ?? MODE_WAIT_MS;
  const readNow = async () => { const p = await keys.capture(); return p === null ? null : keys.read(p); };
  if (!keys.safe()) return { ok: false, refused: 'busy' };
  const first = await readNow();
  // No mode line: a dialog is open (a key would answer it) or the pane is not Claude Code's input.
  if (!first) return { ok: false, refused: 'busy' };
  if (first === target) return { ok: true, mode: first };
  let cur = first;
  for (let i = 0; i < MAX_PRESSES; i++) {
    // Read again right before each press: a dialog drawn since, or a request its hook announced, stops it there.
    const shown = keys.safe() ? await readNow() : null;
    if (!shown || !keys.safe()) return { ok: false, refused: 'busy', mode: shown ?? cur };
    if (shown === target) return { ok: true, mode: shown };
    cur = shown;
    await keys.shiftTab();
    let next: string | null = null;
    for (let t = 0; t < waitMs && !next; t += stepMs) {
      await keys.sleep(stepMs);
      if (!keys.safe()) return { ok: false, refused: 'busy', pressed: true };
      const m = await readNow();
      if (m && m !== cur) next = m;
    }
    // The terminal did not follow the press.
    if (!next) return { ok: false, refused: 'not_changed', mode: cur };
    cur = next;
    if (cur === target) return { ok: true, mode: cur };
    // Back where it started: the asked mode is not in this session's cycle.
    if (cur === first) return { ok: false, refused: 'not_changed', mode: cur };
  }
  return { ok: false, refused: 'not_changed', mode: cur };
}

/** How long after a decision from Ledge a mode change is still its doing. */
export const DECISION_MODE_MS = 60_000;

/**
 * Who changed a session's mode, for its line in the thread. A change Ledge made itself carries its `by`; a change that
 * follows a decision taken in Ledge is that decision's (« Autoriser et passer en mode auto » to auto, a plan approved out of
 * plan mode); any other change was made in the terminal (left out).
 */
export class ModeOrigins {
  private readonly expected = new Map<string, { from?: string; to?: string; by: DecidedBy; until: number }>();

  /** A decision from Ledge: `toAuto` switches to auto; a plan allowed leaves plan mode. */
  decided(id: string, d: { toAuto?: boolean; plan?: boolean; by?: DecidedBy }, at: string): void {
    const by = d.by ?? { kind: 'pc' as const };
    const until = Date.parse(at) + DECISION_MODE_MS;
    if (d.toAuto) this.expected.set(id, { to: 'auto', by, until });
    else if (d.plan) this.expected.set(id, { from: 'plan', by, until });
  }

  /** The origin of a change from `from` to `to` at `at`, taking the expectation it meets. */
  originOf(id: string, from: string, to: string, at: string): DecidedBy | undefined {
    const e = this.expected.get(id);
    if (!e) return undefined;
    if (Date.parse(at) > e.until) { this.expected.delete(id); return undefined; }
    if ((e.to !== undefined && e.to !== to) || (e.from !== undefined && e.from !== from)) return undefined;
    this.expected.delete(id);
    return e.by;
  }

  forget(id: string): void { this.expected.delete(id); }
}

/** A mode's name in the thread's fallback text, read by a front that does not know the notice's `mode`. */
export function modeLabel(mode: string): string {
  return ({ default: 'Manuel', acceptEdits: 'Modifications auto', plan: 'Plan', auto: 'Auto' } as Record<string, string>)[mode] ?? mode;
}
