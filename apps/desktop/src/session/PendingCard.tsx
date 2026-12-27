import { useContext, type JSX } from 'react';
import { askedKind, cutParts, hiddenLines, type AlwaysScope, type McpAsk, type Pending } from '@ledge/protocol';
import { MarkdownLinks } from '@ledge/ui/documents/links';
import { Badge } from '@ledge/ui/ui/Badge';
import { Button } from '@ledge/ui/ui/Button';
import { Icon } from '@ledge/ui/ui/icons';
import { Kbd } from '@ledge/ui/ui/Kbd';
import { SHELL_ICONS } from '../shell/icons';
import { useI18n } from '../i18n/lang';
import { planTitle, stepsOf } from './exchanges';
import { AskForm } from './AskForm';

/** The mockup's three sorts of request: a permission or a diff is an « approval ». */
export type Sort = 'approval' | 'plan' | 'question';
export const sortOf = (p: Pending): Sort => { const kind = askedKind(p); return kind === 'question' ? 'question' : kind === 'plan' ? 'plan' : 'approval'; };

/** Tools whose request is a command to run. */
const COMMANDS = new Set(['Bash', 'shell', 'exec_command']);

/** Claude Code's own free-text row in a question's dialog (adapters/claude.ts FREE_ROW): its digit only moves the cursor
 *  there, so it is no answer to pick; « Write your own answer » takes its place. */
export const isFreeRow = (label: string) => /^Type something(?: else)?\.?$/.test(label);

/** An MCP server's form or link (docs/mockups/ledge-claude-mcp-forms.html, 1A and 2): what it asks, read only; the terminal
 *  answers it. A link is shown whole and opens in the browser. */
function McpCard({ mcp, text, onTerminal }: { mcp: McpAsk; text: string; onTerminal?: () => void }): JSX.Element {
  const { t } = useI18n();
  const tm = t.session.pending.mcp;
  const openUrl = useContext(MarkdownLinks);
  const url = mcp.mode === 'url' ? mcp.url : undefined;
  return <>
    <p className="pending-question">{text}</p>
    {mcp.mode === 'form' && (mcp.fields?.length ?? 0) > 0 && (
      <div className="mcp-fields">
        {mcp.fields!.map(f => (
          <label key={f.name} className="mcp-field">
            <span>{f.title ?? f.name}{f.required && <span className="mcp-required" aria-hidden="true"> *</span>}</span>
            <input readOnly tabIndex={-1} aria-required={f.required ?? false} />
          </label>
        ))}
      </div>
    )}
    {url && <code className="mcp-url">{url}</code>}
    {mcp.mode === 'form' && <p className="pending-relay muted">{tm.inTerminal}</p>}
    <div className="pending-actions">
      {url && <Button variant="primary" size="sm" onClick={() => openUrl(url)}>{tm.openPage}</Button>}
      {onTerminal && <Button variant={url ? 'ghost' : 'primary'} size="sm" onClick={onTerminal}>{tm.openTerminal}</Button>}
    </div>
  </>;
}

/** A request Ledge did not read whole (docs/mockups/ledge-agy-waiting.html): what the agent announced, or the lines of its command it
 *  shows and how many it hides, why it is not answered here, and the way to the terminal that answers it. It is never allowed from
 *  here; a cut command can be refused, an unread alert hidden. */
function TerminalAsk({ pending, sort, actions, relay, onTerminal }: { pending: Pending; sort: Sort; actions: PendingActions | null; relay: string | null; onTerminal?: () => void }): JSX.Element {
  const { t } = useI18n();
  const tp = t.session.pending, tt = tp.terminal;
  const cut = pending.terminal!.why === 'cut', hidden = cut ? hiddenLines(pending) : 0;
  const busy = actions?.busy ?? false;
  return <>
    {cut ? (
      <div className="pending-command cut">
        {pending.tool && <span className="tool-tag">{pending.tool}</span>}
        <code>{cutParts(pending.text).map((x, i) => (typeof x === 'string' ? <span key={i} className="pending-shown">{x}</span> : <span key={i} className="pending-gap">{tt.hidden(x.hidden)}</span>))}</code>
      </div>
    ) : !pending.text ? null
      : sort === 'question' ? <p className="pending-question">{pending.text}</p>
      : <div className="pending-command"><span className="tool-tag">{tt.says}</span><code>{pending.text}</code></div>}
    <p className="pending-why">{hidden > 0 ? tt.cut(hidden) : sort !== 'question' ? tt.permission : pending.text ? tt.question : tt.unsaid}</p>
    {relay === null && (
      <div className="pending-actions">
        {onTerminal && <Button variant="primary" size="sm" onClick={onTerminal}>{tt.open}</Button>}
        {cut && actions && <Button variant="outline" size="sm" disabled={busy} onClick={() => actions.decide('deny')}>{tp.deny}<Kbd>N</Kbd></Button>}
        {actions?.hide && <Button variant="ghost" size="sm" title={tt.hideTitle} onClick={actions.hide}>{tt.hide}</Button>}
      </div>
    )}
  </>;
}

/** The pinned plan sums up this many steps, then « … ». */
const SUMMED_STEPS = 4;

export type Scope = AlwaysScope;

export interface PendingActions {
  busy: boolean;
  /** offers(tool, kind, 'always'), and what it grants: `project` names the project on the button, the title says it all. */
  always: boolean; alwaysScope: Scope;
  decide(decision: 'accept' | 'deny' | 'always'): void;
  /** « Autoriser et passer en mode auto »: present only where the dialog on screen offers it (offersAutoMode). */
  toAuto?(): void;
  /** « Continuer à planifier » : sends the draft back as the note, else asks for one (a plain deny where no note is taken). */
  keepPlanning(): void;
  choose(i: number): void;
  /** A question that takes a free answer: the reply field takes the focus. */
  writeOwn?(): void;
  /** « Masquer cette alerte »: present only on an unread request the daemon can hide (`terminal.alert`). */
  hide?(): void;
  /** OMP's `ask`: all the answers at once, or declining the dialog. */
  answer?(answers: ReadonlyArray<{ id: string; selected: string[]; text?: string }>, cancel?: boolean): void;
}

/** The request pinned above the reply field (session.tsx `pendingCard`): who asks what, since when, and its answers;
 *  without `actions` (a subagent's page, a read-only session) the answers are only shown, and `relay` says who passes them on. */
export function PendingCard({ pending, asker, since, actions, relay, onReadPlan, onTerminal }: {
  pending: Pending; asker: string; since: string; actions: PendingActions | null; relay: string | null;
  /** « Lire le plan »: the plan in the side pane (its card's, else the request's own). */
  onReadPlan(): void;
  /** « Ouvrir le terminal » of an MCP server's form or link, or of a request Ledge did not read whole: the session's Terminal view; left out where there is none. */
  onTerminal?: () => void;
}): JSX.Element {
  const { t } = useI18n();
  const tp = t.session.pending;
  const sort = sortOf(pending);
  // A plan is read from its markdown (body), else from its summary line.
  const plan = sort === 'plan' ? pending.body ?? pending.text : '';
  const steps = sort === 'plan' ? stepsOf(plan) : [];
  const mcp = pending.mcp;
  const terminal = pending.terminal;
  const title = sort === 'plan' ? tp.plan(asker, planTitle(plan))
    : mcp ? tp.mcp[mcp.mode](asker, mcp.server)
    : sort === 'question' ? tp.question(asker)
    : COMMANDS.has(pending.tool ?? '') || terminal?.why === 'cut' ? tp.command(asker) : pending.kind === 'diff' ? tp.edit(asker) : tp.approval(asker);
  const busy = actions?.busy ?? false;
  return (
    <div className={`pending-card ${sort}`} role="region" aria-label={tp.regions[sort]}>
      <div className="pending-head">
        <Badge state={sort === 'question' ? 'question' : 'approval'} label={sort === 'plan' ? tp.planBadge : undefined} />
        <strong>{title}</strong><span className="spacer" /><span className="muted pending-since">{since}</span>
      </div>
      {sort === 'plan' && (
        <p className="pending-summary">
          {steps.length > 0 && <>{t.session.plan.summary(steps.length, steps.slice(0, SUMMED_STEPS).join(' · ') + (steps.length > SUMMED_STEPS ? ' …' : ''))} </>}
          {/* Narrow, an action link shows its data-short (session.css): the same words here. */}
          <button type="button" className="action-link" data-short={t.session.plan.readPlan} onClick={onReadPlan}>{t.session.plan.readPlan}</button>
        </p>
      )}
      {terminal && <TerminalAsk pending={pending} sort={sort} actions={actions} relay={relay} onTerminal={onTerminal} />}
      {sort === 'approval' && !terminal && (
        <div className="pending-command">{pending.tool && <span className="tool-tag">{pending.tool}</span>}<code>{pending.text}</code></div>
      )}
      {mcp && <McpCard mcp={mcp} text={pending.text} onTerminal={onTerminal} />}
      {sort === 'question' && !mcp && !terminal && pending.questions && actions?.answer && <AskForm key={pending.requestId} questions={pending.questions} busy={busy} onSend={actions.answer} />}
      {sort === 'question' && !mcp && !terminal && !(pending.questions && actions?.answer) && <>
        <p className="pending-question">{pending.text}</p>
        {((pending.options?.length ?? 0) > 0 || actions?.writeOwn) && (
          <ol className="pending-choices">
            {(pending.options ?? []).map((label, i) => isFreeRow(label) ? null : (
              <li key={`${i}:${label}`}>
                <button type="button" disabled={!actions || busy} onClick={() => actions?.choose(i)}>
                  <Kbd>{i + 1}</Kbd><span><strong>{label}</strong>{pending.optionDetails?.[i] ? <small>{pending.optionDetails[i]}</small> : null}</span>
                </button>
              </li>
            ))}
            {actions?.writeOwn && (
              <li className="pending-own">
                <button type="button" disabled={busy} onClick={actions.writeOwn}>
                  <Kbd>R</Kbd><span><strong>{tp.writeOwn}</strong><small>{tp.writeOwnHint}</small></span>
                </button>
              </li>
            )}
          </ol>
        )}
      </>}
      {relay !== null ? <p className="pending-relay muted">{sort === 'question' ? tp.relayAnswer(relay) : tp.relay(relay)}</p>
        : terminal ? null
        : actions && sort === 'approval' ? (
          <div className="pending-actions">
            <Button variant="primary" size="sm" disabled={busy} onClick={() => actions.decide('accept')}>{tp.allow}<Kbd accent>Y</Kbd></Button>
            <Button variant="outline" size="sm" disabled={busy} onClick={() => actions.decide('deny')}>{tp.deny}<Kbd>N</Kbd></Button>
            {actions.always && <Button variant="ghost" size="sm" disabled={busy} title={tp.alwaysScope[actions.alwaysScope]} onClick={() => actions.decide('always')}>{actions.alwaysScope === 'project' ? tp.alwaysProject : tp.always}</Button>}
            {actions.toAuto && <>
              <Button variant="ghost" size="sm" className="auto-mode-btn" disabled={busy} title={tp.toAuto.title(asker)} onClick={actions.toAuto}><Icon d={SHELL_ICONS.gauge} size={13} />{tp.toAuto.button}</Button>
              {/* It changes the whole session, not this request: said under the buttons, never only in a title. */}
              <p className="auto-mode-note muted"><Icon d={SHELL_ICONS.gauge} size={13} />{tp.toAuto.note(asker)}</p>
            </>}
          </div>
        ) : actions && sort === 'plan' ? (
          <div className="pending-actions">
            <Button variant="primary" size="sm" disabled={busy} onClick={() => actions.decide('accept')}>{tp.approvePlan}<Kbd accent>Y</Kbd></Button>
            <Button variant="outline" size="sm" disabled={busy} onClick={actions.keepPlanning}>{tp.keepPlanning}<Kbd>N</Kbd></Button>
            {actions.always && <Button variant="ghost" size="sm" disabled={busy} title={tp.alwaysScope[actions.alwaysScope]} onClick={() => actions.decide('always')}>{tp.approveAuto}</Button>}
          </div>
        ) : null}
    </div>
  );
}
