import { useEffect, useLayoutEffect, useRef, useState, type JSX, type KeyboardEvent, type ReactNode } from 'react';
import type { DaemonClient } from '@ledge/fleet';
import { readOpenRigLog } from '@ledge/fleet/openrigInfra';
import type { OpenRigLogText } from '@ledge/protocol';
import { Button } from '@ledge/ui/ui/Button';
import { useI18n } from '../../../i18n/lang';
import type { RigOutputEntry } from '../../../openrig/rigOutput';
import { Modal } from '../../../shell/Modal';
import { trapTab } from '../../../shell/trapTab';
import { OutputView } from '../../OutputView';

/** « Journal » and « Copier le rapport » (#164; docs/mockups/ledge-openrig-screens-complete.html `infra-journal`, `infra-rapport`). */

/** The dialog with its keys kept to itself: Escape closes it and nothing behind hears it, Tab stays in it. */
function Dialog({ title, onClose, children }: { title: string; onClose(): void; children: ReactNode }): JSX.Element {
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    trapTab(e, e.currentTarget.querySelector<HTMLElement>('[role=dialog]'));
    // The window's Ctrl shortcuts still pass: Ctrl W must keep being refused to the WebView.
    if (e.ctrlKey || e.metaKey) return;
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); onClose(); }
  };
  return <div onKeyDown={onKeyDown}><Modal title={title} onClose={onClose} wide className="inf-dialog">{children}</Modal></div>;
}

/** « Copier »: `text()` is what the dialog shows, read at the click; a new `shown` offers the copy again. */
function Copy({ shown, text, primary = false, onRefused }: { shown: unknown; text(): string; primary?: boolean; onRefused(refused: boolean): void }): JSX.Element {
  const c = useI18n().t.ide.openrigPage.infra;
  const [copied, setCopied] = useState<{ shown: unknown } | null>(null);
  const copy = async () => {
    onRefused(false);
    try { await navigator.clipboard.writeText(text()); setCopied({ shown }); } catch { setCopied(null); onRefused(true); }
  };
  return <Button variant={primary ? 'primary' : undefined} disabled={shown === null} onClick={() => void copy()}>{copied && copied.shown === shown ? c.copied : c.copy}</Button>;
}

export function ReportDialog({ text, onClose }: { text: string; onClose(): void }): JSX.Element {
  const { t } = useI18n();
  const c = t.ide.openrigPage.infra;
  const [refused, setRefused] = useState(false);
  return (
    <Dialog title={c.report.title} onClose={onClose}>
      <div className="inf-dlg">
        <pre className="inf-code" tabIndex={0}>{text}</pre>
        <p>{c.report.note}</p>
        {refused && <p className="inf-refused" role="alert">{c.refused}</p>}
        <div className="inf-dlg-f"><Copy primary shown={text} text={() => text} onRefused={setRefused} /><Button onClick={onClose}>{t.close}</Button></div>
      </div>
    </Dialog>
  );
}

export function LogDialog({ client, machine, label, output, onClose }: {
  client: DaemonClient; machine: string; label: string;
  /** The commands this Ledge ran, on any machine. */ output: readonly RigOutputEntry[];
  onClose(): void;
}): JSX.Element {
  const { t } = useI18n();
  const c = t.ide.openrigPage.infra, j = c.journal;
  const [tab, setTab] = useState<'openrig' | 'commands'>('openrig');
  const [asked, setAsked] = useState(0);
  const [read, setRead] = useState<{ asked: number; answer: OpenRigLogText } | null>(null);
  const [refused, setRefused] = useState(false);
  const log = useRef<HTMLPreElement>(null);
  const commandsBox = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // An answer to a read the dialog no longer waits for (closed, read again, another machine) is dropped.
    let wanted = true;
    void readOpenRigLog(client, machine).then(answer => { if (wanted) setRead({ asked, answer }); });
    return () => { wanted = false; };
  }, [client, machine, asked]);
  const answer = read?.asked === asked ? read.answer : null;
  const text = answer && !answer.error && answer.text ? answer.text : null;
  const said = !answer ? c.reading
    : answer.error === 'missing' ? j.missing
    : answer.error === 'offline' ? c.offlineTitle(label)
    : answer.error === 'outdated' ? c.outdatedTitle(label)
    : answer.error ? c.failedTitle(label) : j.empty;
  // The log opens at its end, where the latest lines are.
  useLayoutEffect(() => { const el = log.current; if (el) el.scrollTop = el.scrollHeight; }, [text, tab]);
  const commands = output.filter(e => e.machine === machine);
  const shown = tab === 'openrig' ? text : commands.length > 0 ? commands[commands.length - 1]! : null;
  const choose = (to: typeof tab) => { setTab(to); setRefused(false); };
  return (
    <Dialog title={j.title} onClose={onClose}>
      <div className="inf-dlg">
        <div className="inf-seg" role="radiogroup" aria-label={j.tabs}>
          {(['openrig', 'commands'] as const).map(k => <button key={k} type="button" role="radio" aria-checked={tab === k} onClick={() => choose(k)}>{j[k]}</button>)}
        </div>
        {tab === 'commands' ? <div ref={commandsBox} className="inf-commands"><OutputView entries={commands} /></div>
          : text !== null ? <pre ref={log} className="inf-code inf-log" tabIndex={0}>{text}</pre>
          : <p role="status">{said}</p>}
        {refused && <p className="inf-refused" role="alert">{c.refused}</p>}
        <div className="inf-dlg-f">
          <Copy key={tab} shown={shown} text={() => (tab === 'openrig' ? text ?? '' : commandsBox.current?.querySelector('pre')?.textContent ?? '')} onRefused={setRefused} />
          <Button onClick={onClose}>{t.close}</Button>
          <span className="inf-dlg-fill" />
          {tab === 'openrig' && <Button onClick={() => { setRefused(false); setAsked(n => n + 1); }}>{j.refresh}</Button>}
        </div>
      </div>
    </Dialog>
  );
}
