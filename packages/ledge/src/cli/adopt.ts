import type { AdoptStep, ServerMessage } from '@ledge/protocol';
import { connect } from '../client.js';
import { sessionOf } from '../daemon/actions.js';

/** What each step prints, once (spec 2026-12-01 rattacher §3.2). */
const STEP: Record<AdoptStep, (name: string) => string> = {
  attaching: n => `attaching ${n} in its tmux pane…`,
  waiting: n => `waiting for ${n} to rest (Ctrl-C cancels)…`,
  stopping: n => `stopping ${n} in its terminal…`,
  resuming: n => `resuming ${n} in Ledge…`
};
/** A day: the wait for rest has no limit of its own; Ctrl-C ends it. */
const WAIT_MS = 24 * 60 * 60 * 1000;

export interface AdoptCliOptions {
  port?: number;
  /** Where the steps go as they come (stderr by default); the final line is the result's. */
  progress?: (line: string) => void;
  /** Hands over the cancel, called on Ctrl-C by default; returns what undoes the hook. */
  onInterrupt?: (cancel: () => void) => () => void;
}

/** `ledge adopt <session>`: « Rattacher à Ledge » from a terminal, its steps printed, done when the session is Ledge's or could not be. */
export async function runAdopt(args: string[], opts: AdoptCliOptions = {}): Promise<{ line: string; code: number }> {
  const ref = args.find(a => !a.startsWith('--'));
  if (!ref || args.length !== 1) return { line: 'usage: ledge adopt <session>', code: 1 };
  const progress = opts.progress ?? (l => console.error(l));
  let client: Awaited<ReturnType<typeof connect>>;
  try { client = await connect({ port: opts.port }); } catch (e) { return { line: `ledge adopt: daemon unreachable (${(e as Error).message})`, code: 1 }; }
  const onInterrupt = opts.onInterrupt ?? (cancel => { process.on('SIGINT', cancel); return () => process.off('SIGINT', cancel); });
  let unhook = () => {};
  try {
    const snap = await client.next('snapshot');
    const s = sessionOf(ref, { sessions: snap.sessions });
    if ('refused' in s) return { line: `ledge adopt: ${s.refused}`, code: 1 };
    const { id, name } = s;
    let shown: AdoptStep | undefined; let cancelled = false;
    unhook = onInterrupt(() => { cancelled = true; client.send({ type: 'session.adopt', id, cancel: true }); });
    client.send({ type: 'session.adopt', id });
    for (;;) {
      const m: ServerMessage = await client.nextOf(['session.updated', 'session.adopted', 'error'], WAIT_MS);
      if (m.type === 'session.updated' && m.session.id === id) {
        const step = m.session.adopting?.step;
        if (step && step !== shown) { shown = step; progress(STEP[step](name)); }
      } else if (m.type === 'session.adopted' && m.id === id) {
        return { line: m.path === 'pane' ? `${name} is driven by Ledge in its tmux pane` : `${name} runs in Ledge now: ledge attach ${id}`, code: 0 };
      } else if (m.type === 'error' && m.id === id && cancelled && m.code === 'busy') {
        // The cancel came once the agent was being stopped: the adoption goes on.
        cancelled = false; progress('too late to cancel: the agent is already being stopped');
      } else if (m.type === 'error' && m.id === id && (m.request === 'session.adopt' || m.request === undefined)) {
        return { line: `ledge adopt: ${m.code ?? 'failed'}: ${m.message}`, code: 1 };
      }
    }
  } catch (e) {
    return { line: `ledge adopt: ${(e as Error).message}`, code: 1 };
  } finally {
    unhook();
    await Promise.race([client.close(), new Promise(r => setTimeout(r, 500))]);
  }
}
