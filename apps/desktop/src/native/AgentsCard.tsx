import type { JSX } from 'react';
import { manualInstall, type InstallableTool } from '@ledge/protocol';
import { Button } from '@ledge/ui/ui/Button';
import { Icon, ICONS } from '@ledge/ui/ui/icons';
import { useI18n } from '../i18n/lang';
import { ProviderLogo } from '../ide/ProviderLogo';
import { Card, Row } from '../settings/controls';
import { AGENT_NAMES, INSTALLABLE, npmOnly, type LocalAgents } from './agents';

/** Réglages › Général, first card on this PC in native mode (docs/mockups/ledge-windows-native.md §4): whether Claude Code and
 *  Codex are there, and their install, with the publisher's own command when it fails. */
export function AgentsCard({ agents }: { agents: LocalAgents }): JSX.Element {
  const { t } = useI18n();
  const a = t.native.agents;
  const row = (tool: InstallableTool) => {
    const status = agents.status?.[tool];
    const ended = agents.ended[tool];
    const running = agents.installing === tool;
    const failed = !running && ended && !ended.ok ? ended : undefined;
    const justDone = !running && ended?.ok === true;
    const found = status?.found === true;
    const npm = npmOnly(status);
    return (
      <Row key={tool} label={AGENT_NAMES[tool]} hint={justDone ? a.installed(AGENT_NAMES[tool]) : npm && !failed ? a.npm(AGENT_NAMES[tool]) : undefined} stack={!!failed}>
        <span className="native-agent">
          <span aria-hidden="true" className="set-tool-logo"><ProviderLogo provider={tool === 'claude' ? 'anthropic' : 'openai'} size={16} /></span>
          {found
            ? <span className="set-tag ok"><Icon d={ICONS.check.d} size={12} />{a.found(status?.version ?? '')}</span>
            : <span className="set-tag">{npm ? a.npmTag : a.notInstalled}</span>}
          {!found && agents.status !== null && (running
            ? <Button size="sm" variant="primary" disabled><span className="ledge-spin" style={{ display: 'inline-flex' }}><Icon d={ICONS.refresh.d} size={14} /></span>{a.installing}</Button>
            : <Button size="sm" variant="primary" disabled={agents.installing !== null} onClick={() => agents.install(tool)}>{failed ? a.retry : a.install}</Button>)}
        </span>
        {failed && (
          <div className="set-well warn native-agent-failed" role="alert">
            <strong>{a.failed(AGENT_NAMES[tool], failed.code ?? 1)}</strong>
            {failed.output && <pre>{lastLines(failed.output)}</pre>}
            <span>{a.manual}</span>
            <code>{manualInstall(tool)}</code>
          </div>
        )}
      </Row>
    );
  };
  return <Card title={a.title} hint={a.hint}>{INSTALLABLE.map(row)}</Card>;
}

/** The installer's last lines, as the mockup shows them: enough to see why, not the whole log. */
export function lastLines(output: string, n = 6): string {
  return output.replace(/\s+$/, '').split(/\r?\n/).slice(-n).join('\n');
}
