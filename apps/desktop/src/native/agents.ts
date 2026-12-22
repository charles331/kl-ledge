import { useCallback, useEffect, useState } from 'react';
import type { DaemonClient } from '@ledge/fleet';
import type { AgentsInstalled, AgentStatus, InstallableTool } from '@ledge/protocol';

/** Claude Code and Codex on this PC, as its native daemon says (`agents.status`, `agents.install`): the Agents card and the
 *  launch form read it (docs/mockups/ledge-windows-native.md §4, §5). The fleet sends both to the local daemon only. */
export interface LocalAgents {
  /** Each agent's status, or null until the first answer. */
  status: Partial<Record<InstallableTool, AgentStatus>> | null;
  /** The agent being installed now, by this window or another one. */
  installing: InstallableTool | null;
  /** The last install's end for each agent, this window's: done just now, or failed with its code and output. */
  ended: Partial<Record<InstallableTool, AgentsInstalled>>;
  install(tool: InstallableTool): void;
}

export const AGENT_NAMES: Record<InstallableTool, string> = { claude: 'Claude Code', codex: 'Codex' };
export const INSTALLABLE: readonly InstallableTool[] = ['claude', 'codex'];

let seq = 0;
const rid = (what: string) => `desktop-agents-${what}-${++seq}`;

/** Asks the local daemon for its agents while `active`, again each time it reconnects and after each install. */
export function useLocalAgents(client: DaemonClient, active: boolean): LocalAgents {
  const [status, setStatus] = useState<LocalAgents['status']>(null);
  const [installing, setInstalling] = useState<InstallableTool | null>(null);
  const [ended, setEnded] = useState<LocalAgents['ended']>({});
  const [asks, setAsks] = useState(0);
  const refresh = useCallback(() => setAsks(n => n + 1), []);

  useEffect(() => {
    if (!active) return;
    const asked = rid('status');
    const off = client.onMessage(m => {
      if (m.type !== 'agents.listing' || m.requestId !== asked) return;
      setStatus(Object.fromEntries(m.agents.map(a => [a.tool, a])));
      setInstalling(m.installing ?? null);
    });
    client.send({ type: 'agents.status', requestId: asked });
    const offStatus = client.onStatus(s => { if (s === 'open') refresh(); });
    return () => { off(); offStatus(); };
  }, [client, active, asks, refresh]);

  const install = useCallback((tool: InstallableTool) => {
    const asked = rid('install');
    setInstalling(tool);
    setEnded(e => { const { [tool]: _, ...rest } = e; return rest; });
    const off = client.onMessage(m => {
      if (m.type !== 'agents.installed' || m.requestId !== asked) return;
      off();
      setInstalling(null);
      // Another install already running: nothing ended here, the listing says which one runs.
      if (m.error !== 'busy') setEnded(e => ({ ...e, [tool]: m }));
      refresh();
    });
    client.send({ type: 'agents.install', requestId: asked, tool });
  }, [client, refresh]);

  return { status, installing, ended, install };
}

/** Only npm's `.cmd` shim of that agent is on PATH (`agents.status` shim, sheet §4 bis): it works in PowerShell, but Ledge never
 *  runs a shell, so it cannot launch it. Read loosely so a daemon without the field reads as before. */
export const npmOnly = (status: AgentStatus | undefined): boolean => !status?.found && (status as { shim?: unknown } | undefined)?.shim === 'npm';

/** Whether `tool` is one this PC installs and its daemon says it is not there: the launch form says so and disables « Lancer ». */
export function missingOnThisPc(agents: LocalAgents, tool: string): InstallableTool | null {
  const t = INSTALLABLE.find(x => x === tool);
  if (!t || agents.status === null) return null;
  return agents.status[t]?.found ? null : t;
}

/** A daemon on native Windows launches Claude Code and Codex only this round (no Cursor Agent, OMP or Antigravity: dev-back's
 *  split); any other machine keeps every agent. */
export const onWindows = (daemon: { platform?: string } | null | undefined): boolean => daemon?.platform === 'win32';
export function toolsFor<T extends string>(tools: readonly T[], daemon: { platform?: string } | null | undefined): readonly T[] {
  return onWindows(daemon) ? tools.filter(t => t === 'claude' || t === 'codex') : tools;
}
