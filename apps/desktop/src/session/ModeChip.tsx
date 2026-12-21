// Issue #64 lot 2: the agent's mode in the reply field's footer, after the model and the context gauge
// (docs/mockups/ledge-decision-mode.md §2), and lot 3's list to change it (§3).
import { useEffect, useLayoutEffect, useRef, useState, type JSX, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { CLAUDE_SWITCH_MODES, type ClaudeSwitchMode, type Session } from '@ledge/protocol';
import type { DaemonClient } from '@ledge/fleet';
import { modeSwitchOf, setModeSwitch, useModeSwitch } from './modeSwitch';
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

/** Ledge switches this session's mode itself: a Claude Code session it launched, still running (the daemon presses Shift+Tab
 *  in its terminal). Every other one is read-only: its mode is changed in its terminal. */
export function changeable(session: Pick<Session, 'tool' | 'source' | 'state' | 'tmuxSession'>): boolean {
  return session.tool === 'claude' && session.source !== 'hook_only' && session.state !== 'exited' && !!session.tmuxSession;
}

/** The modes the list offers, in Claude Code's Shift+Tab order, with the name the footer gives each. */
const LIST: readonly { wire: ClaudeSwitchMode; mode: Exclude<AgentModeName, 'bypass' | 'dontAsk'> }[] = CLAUDE_SWITCH_MODES.map(wire => ({ wire, mode: KNOWN.claude![wire] as Exclude<AgentModeName, 'bypass' | 'dontAsk'> }));

/** The mode's sign and name, no colour. A session Ledge can switch: a button that opens the list above it, Auto after a
 *  confirmation; while the terminal follows, dimmed and closed. Otherwise, and for the two modes Ledge never offers, read-only:
 *  the hover says where it is changed. */
export function ModeChip({ client, session }: { client: DaemonClient; session: Session }): JSX.Element | null {
  const { t } = useI18n();
  const tm = t.session.mode;
  const mode = modeOf(session);
  const sid = session.id;
  const sw = useModeSwitch(sid);
  const [menu, setMenu] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const chip = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ left: number; bottom: number } | null>(null);
  // « Sans contrôle » and « Sans demande » are never offered: read-only even where Ledge switches the others (§2 bis).
  const can = changeable(session) && LIST.some(o => o.mode === mode);
  useLayoutEffect(() => {
    if (!menu || !chip.current) return;
    const r = chip.current.getBoundingClientRect();
    setAt({ left: r.left, bottom: window.innerHeight - r.top + 6 });
  }, [menu]);
  // The list closes on Escape or a click elsewhere; the confirmation on Escape.
  useEffect(() => {
    if (!menu && !confirm) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { setMenu(false); setConfirm(false); } };
    const down = (e: PointerEvent) => { if (menu && !list.current?.contains(e.target as Node) && !chip.current?.contains(e.target as Node)) setMenu(false); };
    document.addEventListener('keydown', key);
    document.addEventListener('pointerdown', down);
    return () => { document.removeEventListener('keydown', key); document.removeEventListener('pointerdown', down); };
  }, [menu, confirm]);
  // The answer to this session's switch: the new mode comes with the session, a failure leaves the sentence under the field.
  useEffect(() => client.onMessage(m => {
    if (m.type === 'session.mode.changed' && m.id === sid) setModeSwitch(sid, { pending: false, failed: null });
    else if (m.type === 'error' && m.request === 'session.mode' && m.id === sid) {
      const failed = m.code === 'not_changed' || m.code === 'busy' ? m.code : null;
      setModeSwitch(sid, { pending: false, before: modeSwitchOf(sid).before, failed });
    }
  }), [client, sid]);
  if (!mode) return null;
  const mark = MODE_MARK[mode](13);
  const name = <span>{tm.name[mode]}</span>;
  if (!can) return <span className="ide-bar-mode" title={modeTitle(tm, mode, toolName(session.tool))}>{mark}{name}</span>;
  const send = (wire: ClaudeSwitchMode) => {
    setModeSwitch(sid, { pending: true, before: session.permissionMode, failed: null });
    client.send({ type: 'session.mode', id: sid, mode: wire });
  };
  const pick = (wire: ClaudeSwitchMode) => {
    setMenu(false);
    if (wire === session.permissionMode) return;
    if (wire === 'auto') setConfirm(true);
    else send(wire);
  };
  return (
    <>
      <button ref={chip} type="button" className="ide-bar-mode btn" aria-haspopup="listbox" aria-expanded={menu} aria-busy={sw.pending || undefined}
        disabled={sw.pending} title={tm.chipTitle(session.name)} onClick={() => setMenu(!menu)}>
        {mark}{name}
        <svg viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden><path d="M7 14l5-5 5 5" /></svg>
      </button>
      {menu && at && createPortal(
        <div ref={list} className="mode-menu" role="listbox" aria-label={tm.listLabel} style={{ left: at.left, bottom: at.bottom }}>
          {LIST.map(o => (
            <button key={o.wire} type="button" role="option" aria-selected={o.mode === mode} className="mode-opt" onClick={() => pick(o.wire)}>
              <span className="mode-opt-mark">{MODE_MARK[o.mode](16)}</span>
              <span className="mode-opt-text"><b>{tm.name[o.mode]}</b><small>{tm.line[o.mode]}</small></span>
              <span className="mode-opt-check">{o.mode === mode ? '✓' : ''}</span>
            </button>
          ))}
        </div>, document.body)}
      {confirm && createPortal(
        <div className="mode-scrim" role="presentation">
          <div className="mode-dialog" role="alertdialog" aria-labelledby="mode-confirm-title" aria-describedby="mode-confirm-body">
            <div className="mode-dialog-mark">{MODE_MARK.auto(20)}</div>
            <h2 id="mode-confirm-title">{tm.confirmTitle(session.name)}</h2>
            <p id="mode-confirm-body">{tm.confirmBody(session.name)}</p>
            <div className="mode-dialog-actions">
              <button type="button" className="mode-btn ghost" onClick={() => setConfirm(false)}>{tm.cancel}</button>
              <button type="button" className="mode-btn primary" autoFocus onClick={() => { setConfirm(false); send('auto'); }}>{tm.confirm}</button>
            </div>
          </div>
        </div>, document.body)}
    </>
  );
}

/** Under the field: a switch that stopped (§3, « Un changement arrêté en route »). The mode the terminal shows now, compared
 *  with the one the switch started from, tells « stopped on » from « did not change »; the code says whether the agent asks. */
export function ModeFailed({ session }: { session: Pick<Session, 'id' | 'name' | 'tool' | 'permissionMode'> }): JSX.Element | null {
  const { t } = useI18n();
  const sw = useModeSwitch(session.id);
  const mode = modeOf(session);
  if (sw.failed === null || !mode) return null;
  const tm = t.session.mode, name = tm.name[mode];
  const moved = session.permissionMode !== sw.before;
  const text = sw.failed === 'busy' ? (moved ? tm.stoppedAsking(session.name, name) : tm.unchangedAsking(session.name))
    : moved ? tm.stopped(session.name, name) : tm.failed(session.name, name);
  return <span className="reply-hint reply-images-error mode-failed" role="alert">{text}</span>;
}
