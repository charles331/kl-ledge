// Issue #64 in Desktop's reply field: the agent's mode after the model and the gauge, its list, and the confirmation before
// auto mode (docs/mockups/ledge-decision-mode.md §3). The build puts it into SessionBar.tsx.
import { useLayoutEffect, useRef, useState, type JSX } from 'react';
import { createPortal } from 'react-dom';
import type { Session } from '@ledge/protocol';
import { W, lang, type Mode } from './words';
import { MODE_MARK } from './Decision';

/** What the daemon would say of the session's mode (in the app: a field on the session); `changeable`: Ledge can change it. */
export type ModeInfo = { mode: Mode; changeable: boolean };
const modes = (): Record<string, ModeInfo> => (window as unknown as { __mockModes?: Record<string, ModeInfo> }).__mockModes ?? {};
const ORDER: Mode[] = ['manual', 'edits', 'plan', 'auto'];
const TOOL: Record<string, string> = { claude: 'Claude Code', codex: 'Codex', cursor: 'Cursor Agent', agy: 'Antigravity', omp: 'OMP' };

export function ModeChip({ session }: { session: Session }): JSX.Element | null {
  // The fleet qualifies a session's id with its machine (`local:mila`).
  const own = session.id.replace(/^.*:/, '');
  // `mode=bypass|dontAsk` in the URL shows a mode Ledge only reads (complement of 2026-12-21).
  const forced = new URLSearchParams(location.search).get('mode') as Mode | null;
  const info = forced && new URLSearchParams(location.search).get('s') === own ? { mode: forced, changeable: false } : modes()[own];
  const L = W[lang()];
  const ui = new URLSearchParams(location.search).get('ui');
  const mine = new URLSearchParams(location.search).get('s') === own;
  const [mode, setMode] = useState<Mode | undefined>(info?.mode);
  const [menu, setMenu] = useState(mine && ui === 'menu');
  const [confirm, setConfirm] = useState(mine && ui === 'confirm');
  const chip = useRef<HTMLButtonElement>(null);
  const [at, setAt] = useState<{ left: number; bottom: number } | null>(null);
  useLayoutEffect(() => {
    if (!menu || !chip.current) return;
    const r = chip.current.getBoundingClientRect();
    setAt({ left: r.left, bottom: window.innerHeight - r.top + 6 });
  }, [menu]);
  // A harness whose mode Ledge cannot read shows nothing: no mode made up.
  if (!info || !mode) return null;
  const name = L.mode.name[mode];
  if (!info.changeable) {
    return <span className="dm-chip ro" title={mode === 'bypass' || mode === 'dontAsk' ? `${L.mode.line[mode]} ${L.mode.readOnly(TOOL[session.tool] ?? session.tool)}` : L.mode.readOnly(TOOL[session.tool] ?? session.tool)}>{MODE_MARK[mode](13)}<span>{name}</span></span>;
  }
  const pick = (m: Mode) => { setMenu(false); if (m === mode) return; if (m === 'auto') setConfirm(true); else setMode(m); };
  return (
    <>
      <button ref={chip} type="button" className="dm-chip" aria-haspopup="listbox" aria-expanded={menu} title={L.mode.chipTitle(session.name)} onClick={() => setMenu(!menu)}>
        {MODE_MARK[mode](13)}<span>{name}</span>
        <svg viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden><path d="M7 14l5-5 5 5" /></svg>
      </button>
      {menu && at && createPortal(
        <div className="dm-menu" role="listbox" aria-label={L.mode.listLabel} style={{ left: at.left, bottom: at.bottom }}>
          {ORDER.map(m => (
            <button key={m} type="button" role="option" aria-selected={m === mode} className="dm-opt" onClick={() => pick(m)}>
              <span className="dm-opt-mark">{MODE_MARK[m](16)}</span>
              <span className="dm-opt-text"><b>{L.mode.name[m]}</b><small>{L.mode.line[m]}</small></span>
              <span className="dm-opt-check">{m === mode ? '✓' : ''}</span>
            </button>
          ))}
        </div>, document.body)}
      {confirm && createPortal(
        <div className="dm-scrim" role="presentation">
          <div className="dm-dialog" role="alertdialog" aria-labelledby="dm-confirm-title">
            <div className="dm-dialog-mark">{MODE_MARK.auto(20)}</div>
            <h2 id="dm-confirm-title">{L.mode.confirmTitle(session.name)}</h2>
            <p>{L.mode.confirmBody(session.name)}</p>
            <div className="dm-dialog-actions">
              <button type="button" className="ledge-btn dm-btn ghost" onClick={() => setConfirm(false)}>{L.mode.cancel}</button>
              <button type="button" className="ledge-btn dm-btn primary" onClick={() => { setConfirm(false); setMode('auto'); }}>{L.mode.confirm}</button>
            </div>
          </div>
        </div>, document.body)}
    </>
  );
}
