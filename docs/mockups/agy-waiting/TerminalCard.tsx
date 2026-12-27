// Desktop's request card when only the terminal can answer (the build puts it in PendingCard for `pending.terminal`):
// the same card, badge and buttons as every request, without « Autoriser ».
import type { JSX } from 'react';
import { Badge } from '@ledge/ui/ui/Badge';
import { Button } from '@ledge/ui/ui/Button';
import { Kbd } from '@ledge/ui/ui/Kbd';
import { useI18n } from '../../../apps/desktop/src/i18n/lang';
import { W } from './words';

type P = { kind: string; text: string; tool?: string; terminal?: { why: 'unread' | 'cut'; hidden?: number } };
export function TerminalCard({ pending, asker, since, onTerminal, onDeny }: { pending: P; asker: string; since: string; onTerminal?: () => void; onDeny?: () => void }): JSX.Element {
  const { t, lang } = useI18n() as unknown as { t: { session: { pending: Record<string, any> } }; lang: 'fr' | 'en' };
  const tp = t.session.pending, w = W[lang === 'en' ? 'en' : 'fr'], d = w.desktop;
  const cut = pending.terminal!.why === 'cut', ask = pending.kind === 'question';
  const n = pending.terminal!.hidden ?? 0;
  const sort = ask ? 'question' : 'approval';
  return (
    <div className={`pending-card ${sort}`} role="region" aria-label={tp.regions[sort]}>
      <div className="pending-head"><Badge state={sort} /><strong>{ask ? tp.question(asker) : cut ? tp.command(asker) : tp.approval(asker)}</strong><span className="spacer" /><span className="muted pending-since">{since}</span></div>
      {!pending.text ? null : ask ? <p className="pending-question">{pending.text}</p>
        : <div className={`pending-command ${cut ? 'tc-cut' : ''}`}><span className="tool-tag">{cut ? pending.tool : w.says}</span><code>{pending.text}{cut && <span className="tc-gap">{w.hidden(n)}</span>}</code></div>}
      <p className="tc-note">{cut ? d.cut(n) : ask ? (pending.text ? d.question : d.unsaid) : d.permission}</p>
      <div className="pending-actions">
        <Button variant="primary" size="sm" onClick={onTerminal}>{w.openTerminal}</Button>
        {cut ? <Button variant="outline" size="sm" onClick={onDeny}>{w.deny}<Kbd>N</Kbd></Button>
          : <Button variant="ghost" size="sm" title={d.hideTitle} onClick={() => window.dispatchEvent(new CustomEvent('mk-hide'))}>{d.hide}</Button>}
      </div>
    </div>
  );
}
