import { useEffect, useLayoutEffect, useRef, useState, type JSX, type ReactNode } from 'react';
import type { DaemonClient } from '@ledge/fleet';
import { readOpenRigLog } from '@ledge/fleet/openrigInfra';
import type { OpenRigLogText } from '@ledge/protocol';
import { Button } from '@ledge/ui/ui/Button';
import { useI18n } from '../../../i18n/lang';
import type { RigOutputEntry } from '../../../openrig/rigOutput';
import { cls } from '../../../shell/cls';
import { Modal } from '../../../shell/Modal';
import { trapTab } from '../../../shell/trapTab';
import { Seg } from '../../../openrig/roles/bits';
import { OutputView } from '../../OutputView';
import '../../../styles/openrig-roles.css';

/** « Journal » and « Copier le rapport » (#164; docs/mockups/ledge-openrig-screens-complete.html `infra-journal`, `infra-rapport`). */

/** Where a dialog opens. */
export interface Frame {
  /** The document it opens in (a detached window has its own). */ doc: Document;
  /** Its screen is no longer on show: closing leaves the focus to what came in front. */ keepFocus(): boolean;
}

/** The dialog with its keys kept to itself: Escape closes it, Tab stays in it, and no key reaches the window's shortcuts, which do
 *  not know this dialog and would act on the page behind. A key stops at the window, before React hands it down: an `onKeyDown`
 *  inside the dialog never runs (nothing needs one). `onGo`: what Ctrl Enter does. */
export function Dialog({ title, doc, keepFocus, className, onClose, onEscape = onClose, face, onGo, children }: Frame & {
  title: string; className?: string; onClose(): void; onGo?: (() => void) | null;
  /** What Escape does, when it is not to close. */ onEscape?(): void;
  /** What the dialog shows; when that changes under the focus, the button that had it is gone, and the dialog takes it. */ face?: string;
  children: ReactNode;
}): JSX.Element {
  const root = useRef<HTMLDivElement>(null);
  const escape = useRef(onEscape);
  escape.current = onEscape;
  const go = useRef(onGo);
  go.current = onGo;
  useEffect(() => { if (doc.activeElement === doc.body) root.current?.querySelector<HTMLElement>('[role=dialog]')?.focus(); }, [doc, face]);
  // On the window, before anything below it: the focus can leave the dialog (a right click on the backdrop) and the keys still are its.
  useLayoutEffect(() => {
    const view = doc.defaultView!;
    const onKey = (e: KeyboardEvent) => {
      e.stopPropagation();
      trapTab(e, root.current!.querySelector<HTMLElement>('[role=dialog]'));
      // Ctrl W would close the WebView2 window; every other key keeps what the browser does with it (copy, select all).
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'w') e.preventDefault();
      if (e.key === 'Escape') { e.preventDefault(); escape.current(); }
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && go.current) { e.preventDefault(); go.current(); }
    };
    view.addEventListener('keydown', onKey, true);
    return () => view.removeEventListener('keydown', onKey, true);
  }, [doc]);
  return <div ref={root}><Modal title={title} doc={doc} keepFocus={keepFocus} onClose={onClose} wide className={cls('inf-dialog', className)}>{children}</Modal></div>;
}

/** « Copier »: `text()` is what the dialog shows, read at the click; a new `shown` offers the copy again. */
export function Copy({ shown, text, primary = false, onRefused }: { shown: unknown; text(): string; primary?: boolean; onRefused(refused: boolean): void }): JSX.Element {
  const c = useI18n().t.ide.openrigPage.infra;
  const [copied, setCopied] = useState<{ shown: unknown } | null>(null);
  // The clipboard of the button's own window: the main one's is refused while a detached window has the focus.
  const copy = async (view: Window) => {
    onRefused(false);
    try { await view.navigator.clipboard.writeText(text()); setCopied({ shown }); } catch { setCopied(null); onRefused(true); }
  };
  return <Button variant={primary ? 'primary' : undefined} disabled={shown === null} onClick={e => void copy(e.currentTarget.ownerDocument.defaultView!)}>{copied && copied.shown === shown ? c.copied : c.copy}</Button>;
}

export function ReportDialog({ text, doc, keepFocus, onClose }: Frame & { text: string; onClose(): void }): JSX.Element {
  const { t } = useI18n();
  const c = t.ide.openrigPage.infra;
  const [refused, setRefused] = useState(false);
  return (
    <Dialog title={c.report.title} doc={doc} keepFocus={keepFocus} onClose={onClose}>
      <div className="inf-dlg">
        <pre className="inf-code" tabIndex={0}>{text}</pre>
        <p>{c.report.note}</p>
        {refused && <p className="inf-refused" role="alert">{c.refused}</p>}
        <div className="inf-dlg-f"><Copy primary shown={text} text={() => text} onRefused={setRefused} /><Button onClick={onClose}>{t.close}</Button></div>
      </div>
    </Dialog>
  );
}

export function LogDialog({ client, machine, label, output, unreadable, tab: first, doc, keepFocus, onClose }: Frame & {
  client: DaemonClient; machine: string; label: string;
  /** The commands this Ledge ran, on any machine. */ output: readonly RigOutputEntry[];
  /** The machine's log cannot be read now: the dialog opens on those commands, which this Ledge keeps itself. */ unreadable: boolean;
  /** The tab asked for. */ tab?: 'openrig' | 'commands' | undefined;
  onClose(): void;
}): JSX.Element {
  const { t } = useI18n();
  const c = t.ide.openrigPage.infra, j = c.journal;
  const [tab, setTab] = useState<'openrig' | 'commands'>(unreadable ? 'commands' : first ?? 'openrig');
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
    // An answer that carries neither a text nor an error read nothing: that is not an empty log.
    : answer.error || answer.text === undefined ? c.failedTitle(label) : j.empty;
  // The log opens at its end, where the latest lines are.
  useLayoutEffect(() => { const el = log.current; if (el) el.scrollTop = el.scrollHeight; }, [text, tab]);
  const commands = output.filter(e => e.machine === machine);
  const shown = tab === 'openrig' ? text : commands.length > 0 ? commands[commands.length - 1]! : null;
  const choose = (to: typeof tab) => { setTab(to); setRefused(false); };
  return (
    <Dialog title={j.title} doc={doc} keepFocus={keepFocus} onClose={onClose}>
      <div className="inf-dlg">
        <Seg label={j.tabs} value={tab} options={[{ value: 'openrig', label: j.openrig }, { value: 'commands', label: j.commands }]} onChange={choose} />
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
