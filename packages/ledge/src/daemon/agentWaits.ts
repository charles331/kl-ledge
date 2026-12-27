// Says that an agy waits on the person when its window is not read (docs/mockups/ledge-agy-waiting.html). agy's own signal starts and
// ends it; the screen, read by the poller, takes over as soon as it can. Nothing here types into a terminal.
import { randomBytes } from 'node:crypto';
import type { Session } from '@ledge/protocol';
import { openControl, spawnControl, type ControlClient, type SpawnControl } from '../mobile/terminal.js';
import { log } from '../log.js';
import type { AgentPane } from '../tmux.js';
import type { Store } from './store.js';
import { signalScanner, type AgySignal } from './agySignal.js';

/** How long a request stays unread before it is shown: agy says it waits for a moment at its start (antigravity-cli#2227). */
export const UNREAD_MS = 2000;
/** The pause before a lost control client is opened again. */
const REOPEN_MS = 5000;
/** The signals kept until agy's pane is known. */
const EARLY_MAX = 50;
/** How long tmux may take to say that nothing agy wrote is still on its way. */
const ORDER_MS = 500;
/** agy says this of a report it wrote, with its turn over and its prompt back (antigravity-cli#1765). */
const PLAN_READY = 'Approve plan';

/** What the poller read of the session's screen. */
export interface PaneView {
  /** A request is read on it. */ read: boolean;
  /** The agent has been at its prompt for a while. */ rest: boolean;
  /** Something is asked on it that the adapter does not read; `sure` when it can only be a request. */ window?: 'maybe' | 'sure';
}
interface Wait { alert: string; asks: 'permission' | 'question'; text: string; since: number; read?: true; hidden?: true }
interface Watched {
  /** agy has said its state since the daemon started. */ told: boolean;
  /** The request agy says it waits on. */ said?: Wait;
  /** The one only the screen shows. */ seen?: Wait;
  /** When agy went on from a request the screen showed: its card closes once the screen moved on too. */ ended?: number;
  /** When this daemon first looked at it. */ from: number;
  /** The pane agy runs in, once tmux said it. */ pane?: string;
  /** When its control client was lost: agy may have gone on since, unheard. */ lost?: number;
  /** Its window was already there then: a request the last daemon may not have seen come. */ early?: true;
  client?: ControlClient; retryAt: number; view?: PaneView;
}

export interface AgentWaits {
  /** Called by the poller after each look at an agy session. */
  step(id: string, view: PaneView): void;
  /** « Masquer cette alerte »: false when it is not the alert shown. */
  hide(id: string, alert: string): boolean;
  signal(id: string, s: AgySignal): void;
  /** The alert shown, when what was just read on the screen is sure to be that request: agy says so before it draws the next one, and
   *  tmux answers a question only after all agy wrote before it. Undefined at the least doubt: the request then counts as a new one. */
  announced(id: string): Promise<string | undefined>;
  forget(id: string): void;
  stop(): void;
}

export function createAgentWaits(deps: { store: Store; now?: () => string; controlArgs?: (name: string) => string[] | null; spawn?: SpawnControl;
  /** The pane agy runs in: the user may open others in its session. */ agentPane?: (name: string) => Promise<AgentPane | null | undefined>;
  /** An answer typed from Ledge is being confirmed: it settles its request itself. */ busy?: (id: string) => boolean }): AgentWaits {
  const { store } = deps;
  const now = deps.now ?? (() => new Date().toISOString());
  const time = () => Date.parse(now());
  const bootAt = time();
  const watched = new Map<string, Watched>();
  let stopped = false;
  const of = (id: string): Watched => {
    let w = watched.get(id);
    if (!w) watched.set(id, w = { told: false, from: time(), retryAt: 0 });
    return w;
  };
  const shown = (s: Session | undefined) => (s?.pending?.terminal?.why === 'unread' ? s.pending : undefined);
  const fresh = (asks: Wait['asks'], text: string): Wait => ({ alert: randomBytes(8).toString('hex'), asks, text, since: time() });

  function listen(s: Session, w: Watched): void {
    if (w.client || stopped || !s.tmuxSession || time() < w.retryAt) return;
    w.retryAt = time() + REOPEN_MS;
    const argv = deps.controlArgs?.(s.tmuxSession) ?? null;
    if (!argv) return;
    const scans = new Map<string, ReturnType<typeof signalScanner>>();
    let gone = false, known = false;
    const lost = () => { gone = true; w.client = undefined; w.lost = time(); };
    const hear = (pane: string, sig: AgySignal) => { if (w.pane === undefined || pane === w.pane) try { signal(s.id, sig); } catch (err) { log(`agy signal failed for ${s.id}: ${(err as Error).message}`); } };
    /** What was said before agy's pane is known. */
    const early: Array<[string, AgySignal]> = [];
    const client = openControl(argv, deps.spawn ?? spawnControl, e => {
      if (gone || watched.get(s.id) !== w) return;
      if (e.kind === 'exit') { lost(); return; }
      if (e.kind !== 'output') return;
      let scan = scans.get(e.pane);
      if (!scan) scans.set(e.pane, scan = signalScanner());
      for (const sig of scan(e.data)) if (known) hear(e.pane, sig); else if (early.push([e.pane, sig]) > EARLY_MAX) early.shift();
    });
    if (gone) return;
    w.client = client;
    // Without a way to ask (a tmux with one pane per session), every pane is agy's.
    void Promise.resolve(deps.agentPane ? deps.agentPane(s.tmuxSession) : undefined).catch(() => null).then(found => {
      if (gone || watched.get(s.id) !== w) return;
      if (found === null) { lost(); client.kill(); return; }
      w.pane = found?.pane;
      known = true;
      for (const [pane, sig] of early.splice(0)) hear(pane, sig);
    });
  }

  function signal(id: string, sig: AgySignal): void {
    const w = of(id);
    w.told = true;
    delete w.early; delete w.seen; delete w.lost;
    if (sig.state !== 'blocked') { if (!w.said || w.said.read) w.ended = time(); delete w.said; settle(id, w); return; }
    delete w.ended;
    const asks = sig.kind === 'permission' ? 'permission' : 'question';
    if (w.said?.text === sig.msg && w.said.asks === asks) return;
    const old = shown(store.get(id));
    w.said = fresh(asks, sig.msg);
    // agy writes on a change only: the alert shown was for the request before, this daemon's or the last one's.
    if (old) over(id, false);
  }

  /** Shows the request agy waits on, or ends the one shown. */
  function settle(id: string, w: Watched): void {
    const s = store.get(id), v = w.view;
    if (!s || s.state === 'exited') return;
    const mine = shown(s);
    const signOf = (from: number) => v?.rest || (s.lastHookAt !== undefined && Date.parse(s.lastHookAt) > from);
    if (w.said && w.lost !== undefined && signOf(w.lost)) { delete w.said; if (mine) { over(id, v?.rest === true); return; } }
    const wait = w.said ?? w.seen;
    if (wait) {
      if (v?.read) { wait.read = true; return; }
      if (wait.text === PLAN_READY && v?.rest) { if (mine) over(id, true); return; }
      if (wait.hidden || time() - wait.since < UNREAD_MS || mine?.terminal?.alert === wait.alert) return;
      // A request read on screen keeps its card while it lasts; one left from the request before gives way.
      if (s.pending && !mine && (s.pending.source !== 'pane' || wait.read)) return;
      store.apply(id, { name: 'AgentWaits', at: now(), source: 'daemon', text: wait.text, terminal: { why: 'unread', asks: wait.asks, alert: wait.alert } });
      return;
    }
    if (w.ended !== undefined && !mine) {
      if (!s.pending) delete w.ended;
      else if (!v?.read && time() > w.ended && s.pending.source === 'pane' && !deps.busy?.(id)) { delete w.ended; over(id, v?.rest === true); }
      return;
    }
    if (!mine) return;
    // Without a word from agy, an alert the last daemon left ends on a sign of the agent: its prompt, or a hook.
    if (w.told || !w.early && v?.window !== 'sure' && signOf(w.from)) over(id, v?.rest === true);
  }
  const over = (id: string, rest: boolean) => store.apply(id, { name: 'AgentWaitOver', at: now(), source: 'daemon', ...(rest ? { atRest: true as const } : {}) });

  const forget = (id: string) => { const w = watched.get(id); if (!w) return; watched.delete(id); w.client?.kill(); };
  const unsubscribe = store.onChange(c => { if (c.type === 'removed') forget(c.id); });
  return {
    signal,
    announced(id) {
      const w = watched.get(id), client = w?.client;
      const same = () => {
        const alert = shown(store.get(id))?.terminal?.alert;
        return w?.said && w.lost === undefined && w.client === client && w.said.alert === alert ? alert : undefined;
      };
      if (!client || !same()) return Promise.resolve(undefined);
      return new Promise(res => {
        const late = setTimeout(() => res(undefined), ORDER_MS);
        void client.command("display-message -p ''", r => { clearTimeout(late); res(r.ok ? same() : undefined); });
      });
    },
    step(id, view) {
      const s = store.get(id);
      if (!s || s.tool !== 'agy') return;
      const first = !watched.has(id), w = of(id);
      w.view = view;
      if (first && view.window && Date.parse(s.startedAt) < bootAt) w.early = true;
      listen(s, w);
      // The screen alone is believed when it can only be a request, or for the window found at the daemon's start: agy may have asked
      // while no daemon listened, and does not say it again. Any other may be a panel the person opened.
      if (view.window === 'sure' || (view.window && w.early && !w.told)) {
        const old = shown(s)?.terminal;
        w.seen ??= old?.alert ? { ...fresh(old.asks, s.pending!.text), alert: old.alert } : fresh('permission', '');
      } else if (w.seen) { delete w.seen; delete w.early; if (!w.said && shown(s)) { over(id, view.rest); return; } }
      settle(id, w);
    },
    hide(id, alert) {
      const w = of(id), s = store.get(id);
      if (!s || shown(s)?.terminal?.alert !== alert) return false;
      for (const x of [w.said, w.seen]) if (x?.alert === alert) x.hidden = true;
      over(id, w.view?.rest === true);
      return true;
    },
    forget,
    stop() { stopped = true; unsubscribe(); for (const id of [...watched.keys()]) forget(id); }
  };
}
