import { useState, type JSX } from 'react';
import { copy } from '../copy';
import type { ThreadItem } from '../model/thread';
import { Icon } from './icons';

/** How many of a command's last lines show before « N lignes au-dessus » unfolds the rest: the end of an output is what counts. */
export const SHELL_LINES = 8;
const linesOf = (text: string | undefined): string[] => (text ? text.replace(/\n+$/, '').split('\n') : []);

/**
 * A command run in the agent's shell mode (« ! », docs/mockups/ledge-shell-mode-phone-tui.md §1): on the person's side as an
 * instruction, read as a terminal. The command, the last lines of its output (stderr in red, after it), and under the card
 * its duration, with « code N » and a red border for a failure whose code the harness gave (Codex; Claude Code gives none).
 * This phone's own command on its way has no output yet: what is said under it is where it is.
 */
export function ShellCard({ item }: { item: Extract<ThreadItem, { kind: 'shell' }> }): JSX.Element {
  const S = copy.thread.shell, D = copy.thread.delivery;
  const [open, setOpen] = useState(false);
  const lines = [...linesOf(item.output).map(text => ({ text, err: false })), ...linesOf(item.stderr).map(text => ({ text, err: true }))];
  const hidden = open ? 0 : Math.max(0, lines.length - SHELL_LINES);
  const code = item.status === 'failed' ? item.exitCode : undefined;
  return (
    <div className={`sh-row${code !== undefined ? ' failed' : ''}`}>
      <div className="sh-card">
        <div className="sh-cmd"><b className="sh-tag">{S.tag}</b><code><span className="sh-dollar" aria-hidden>$ </span>{item.command}</code></div>
        {lines.length > SHELL_LINES && (
          <button type="button" className="sh-more" aria-expanded={open} onClick={() => setOpen(o => !o)}>
            <Icon name="chevron" />{open ? S.fold : S.above(hidden)}
          </button>
        )}
        {item.status === undefined ? null
          : lines.length > 0 ? <pre className="sh-out">{lines.slice(hidden).map((l, n) => <span key={n} className={l.err ? 'err' : undefined}>{l.text}{'\n'}</span>)}</pre>
          : item.status === 'running' ? <div className="sh-wait"><i className="sh-spin" aria-hidden />{S.running}</div>
          : <div className="sh-wait">{S.none}</div>}
      </div>
      {item.cut && <div className="text-meta text-muted">{copy.thread.cut}</div>}
      {item.delivery ? (
        <div role={item.delivery === 'sending' ? 'status' : undefined} className={`text-meta ${item.delivery === 'uncertain' ? 'text-attention' : item.delivery === 'sending' ? 'text-muted' : 'text-ok'}`}>
          {item.delivery === 'sending' ? D.sending : item.delivery === 'uncertain' ? D.uncertain : item.fresh ? D.takenNow : D.taken}
        </div>
      ) : (code !== undefined || item.durationMs !== undefined) && (
        <div className="sh-meta">
          {code !== undefined && <b className="sh-code">{S.code(code)}</b>}
          {code !== undefined && item.durationMs !== undefined && ' · '}
          {item.durationMs !== undefined && S.dur(item.durationMs)}
        </div>
      )}
    </div>
  );
}
