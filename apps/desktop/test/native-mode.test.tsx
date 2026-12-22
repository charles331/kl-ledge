import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AgentStatus, ClientMessage, ServerMessage } from '@ledge/protocol';
import type { DaemonClient, DaemonStatus, MachineState } from '@ledge/fleet';
import { isNoWslBuild, localUrl, needsNoWslBuild, parseNativeDaemonState, parseNativeInfo, setNativeInfo, WSL_MODE } from '../src/native/state';
import { lastLines, AgentsCard } from '../src/native/AgentsCard';
import { missingOnThisPc, npmOnly, toolsFor, useLocalAgents, type LocalAgents } from '../src/native/agents';
import { NativeNotice, NO_WSL_SETUP, NoWslNotice, useNativeDaemon } from '../src/native/NativeNotice';
import { MESSAGES, onWindows } from '../src/i18n/messages';
import { daemonOffer } from '../src/update/daemon';
import { machineLabel } from '../src/native/machine';
import { documentsOpenFor } from '../src/native/documents';
import { useEffect } from 'react';

// Windows without WSL (docs/mockups/ledge-windows-native.md, approved 2026-12-22): Desktop's native mode.
afterEach(() => {
  setNativeInfo(WSL_MODE);
  const w = window as unknown as Record<string, unknown>;
  for (const k of ['__ledgeNative', '__ledgeNativeDaemon', '__ledgeNativeEmit', '__ledgeNativeRestarts']) delete w[k];
  vi.useRealTimers();
});

describe('the shell\'s answers, checked', () => {
  it('native_info: native only when said so, its port when valid, WSL mode on the usual port otherwise', () => {
    expect(parseNativeInfo({ mode: 'native', port: 47900 })).toEqual({ mode: 'native', port: 47900 });
    expect(parseNativeInfo({ mode: 'native', port: 70000 })).toEqual({ mode: 'native', port: WSL_MODE.port });
    expect(parseNativeInfo({ mode: 'wsl', port: 47900 })).toEqual({ mode: 'wsl', port: 47900 });
    expect(parseNativeInfo(null)).toEqual(WSL_MODE);
    expect(parseNativeInfo('native')).toEqual(WSL_MODE);
  });
  it('the local daemon is reached on the mode\'s port', () => {
    setNativeInfo({ mode: 'native', port: 47900 });
    expect(localUrl()).toBe('ws://127.0.0.1:47900');
  });
  it('native_daemon_state: starting, running, or stopped with a time; anything else is no state', () => {
    expect(parseNativeDaemonState({ state: 'starting' })).toEqual({ state: 'starting' });
    expect(parseNativeDaemonState({ state: 'running', extra: 1 })).toEqual({ state: 'running' });
    expect(parseNativeDaemonState({ state: 'stopped', retryAt: 1_766_400_000_000 })).toEqual({ state: 'stopped', retryAt: 1_766_400_000_000 });
    expect(parseNativeDaemonState({ state: 'stopped' })).toBeNull();
    expect(parseNativeDaemonState({ state: 'adopting' })).toBeNull();
    expect(parseNativeDaemonState(null)).toBeNull();
  });
});

describe('the notice above the editor (mockup scenes 1 and 8)', () => {
  it('says Ledge is starting, then nothing once it runs', () => {
    const { rerender } = render(<NativeNotice state={{ state: 'starting' }} />);
    expect(screen.getByRole('status')).toHaveTextContent('Ledge is starting on this PC');
    rerender(<NativeNotice state={{ state: 'running' }} />);
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });
  it('stopped: counts down to the next start, names the log, and « Restart now » asks the supervisor', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(1_766_400_000_000);
    render(<NativeNotice state={{ state: 'stopped', retryAt: 1_766_400_008_000 }} />);
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Ledge stopped on this PC');
    expect(alert).toHaveTextContent('restarts it in 8 s');
    expect(alert).toHaveTextContent('%USERPROFILE%\\.ledge\\desktop.log');
    await act(async () => { vi.advanceTimersByTime(3000); });
    expect(alert).toHaveTextContent('restarts it in 5 s');
    await userEvent.setup({ advanceTimers: vi.advanceTimersByTime }).click(screen.getByRole('button', { name: 'Restart now' }));
    expect((window as unknown as { __ledgeNativeRestarts?: number }).__ledgeNativeRestarts).toBe(1);
  });
  it('« Ledge restarted » comes once the daemon runs again after a stop, not at the first start', () => {
    setNativeInfo({ mode: 'native', port: 47831 });
    const w = window as unknown as { __ledgeNativeDaemon?: unknown; __ledgeNativeEmit?: (raw: unknown) => void };
    w.__ledgeNativeDaemon = { state: 'starting' };
    const restarted = vi.fn();
    function Probe() { const s = useNativeDaemon(restarted); return <span data-testid="s">{s?.state ?? 'none'}</span>; }
    render(<Probe />);
    expect(screen.getByTestId('s')).toHaveTextContent('starting');
    act(() => w.__ledgeNativeEmit?.({ state: 'running' }));
    expect(restarted).not.toHaveBeenCalled();
    act(() => w.__ledgeNativeEmit?.({ state: 'stopped', retryAt: Date.now() + 2000 }));
    act(() => w.__ledgeNativeEmit?.({ state: 'starting' }));
    act(() => w.__ledgeNativeEmit?.({ state: 'running' }));
    expect(restarted).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('s')).toHaveTextContent('running');
  });
  it('WSL mode watches nothing', () => {
    const restarted = vi.fn();
    function Probe() { const s = useNativeDaemon(restarted); return <span data-testid="s">{s?.state ?? 'none'}</span>; }
    render(<Probe />);
    expect(screen.getByTestId('s')).toHaveTextContent('none');
    expect((window as unknown as { __ledgeNativeEmit?: unknown }).__ledgeNativeEmit).toBeUndefined();
  });
});

const agents = (over: Partial<LocalAgents> = {}): LocalAgents => ({
  status: { claude: { tool: 'claude', found: true, version: '2.1.318' }, codex: { tool: 'codex', found: false } },
  installing: null, ended: {}, install: vi.fn(), ...over
});

describe('the Agents card (mockup §4)', () => {
  it('an installed agent shows its version; a missing one offers « Install »', async () => {
    const a = agents();
    render(<AgentsCard agents={a} />);
    expect(screen.getByText('Installed · 2.1.318')).toBeInTheDocument();
    expect(screen.getByText('Not installed')).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Install' }));
    expect(a.install).toHaveBeenCalledWith('codex');
  });
  it('while one installs, its button spins disabled', () => {
    render(<AgentsCard agents={agents({ installing: 'codex' })} />);
    expect(screen.getByRole('button', { name: 'Installing…' })).toBeDisabled();
  });
  it('a failed install shows its code, the output\'s tail and the publisher\'s command, and « Try again »', () => {
    const output = ['line 1', 'line 2', 'line 3', 'line 4', 'line 5', 'line 6', 'line 7', 'npm ERR! network'].join('\r\n');
    render(<AgentsCard agents={agents({ ended: { codex: { type: 'agents.installed', requestId: 'r', tool: 'codex', ok: false, code: 3, output, error: 'failed' } } })} />);
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Installing Codex failed (code 3).');
    expect(alert).toHaveTextContent('npm ERR! network');
    expect(alert).not.toHaveTextContent('line 2');
    expect(alert.querySelector('code')?.textContent).toMatch(/\S/);
    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled();
  });
  it('a finished install says to sign in from the session\'s terminal', () => {
    render(<AgentsCard agents={agents({ status: { claude: { tool: 'claude', found: true, version: '2.1.318' }, codex: { tool: 'codex', found: true, version: '0.80.0' } }, ended: { codex: { type: 'agents.installed', requestId: 'r', tool: 'codex', ok: true, code: 0 } } })} />);
    expect(screen.getByText('Codex is installed. On first launch, sign in from the session’s terminal.')).toBeInTheDocument();
  });
  it('an npm Codex (only its .cmd shim): « npm version », why Ledge cannot launch it, and « Install » (sheet §4 bis)', () => {
    const npmCodex = { tool: 'codex', found: false, shim: 'npm' } as AgentStatus;
    render(<AgentsCard agents={agents({ status: { claude: { tool: 'claude', found: true, version: '2' }, codex: npmCodex } })} />);
    expect(screen.getByText('npm version')).toBeInTheDocument();
    expect(screen.queryByText('Not installed')).toBeNull();
    expect(screen.getByText('Ledge cannot launch the Codex installed with npm. « Install » adds the official version, leaving npm’s in place.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Install' })).toBeEnabled();
    expect(npmOnly(npmCodex)).toBe(true);
    expect(npmOnly({ tool: 'codex', found: false })).toBe(false);
    expect(npmOnly({ tool: 'codex', found: true, shim: 'npm' } as AgentStatus)).toBe(false);
  });
  it('keeps the installer\'s last lines only', () => {
    expect(lastLines('a\nb\nc\n\n', 2)).toBe('b\nc');
  });
});

/** A client that answers `agents.status` and `agents.install` as a native daemon would. */
function fakeClient(answer: (m: ClientMessage) => ServerMessage[]): DaemonClient & { sent: ClientMessage[] } {
  const fns = new Set<(m: ServerMessage) => void>();
  const sent: ClientMessage[] = [];
  return {
    sent, connect() {}, close() {}, status: () => 'open' as DaemonStatus, onStatus: () => () => {},
    onMessage(fn) { fns.add(fn); return () => fns.delete(fn); },
    send(m) { sent.push(m); queueMicrotask(() => answer(m).forEach(r => fns.forEach(f => f(r)))); }
  };
}

describe('this PC\'s agents, asked of its daemon', () => {
  it('lists them, installs one and lists again; a busy answer ends nothing', async () => {
    let codex = false;
    const client = fakeClient(m => {
      if (m.type === 'agents.status') return [{ type: 'agents.listing', requestId: m.requestId, agents: [{ tool: 'claude', found: true, version: '2' }, { tool: 'codex', found: codex }] }];
      if (m.type === 'agents.install') { codex = true; return [{ type: 'agents.installed', requestId: m.requestId, tool: m.tool, ok: true, code: 0 }]; }
      return [];
    });
    let seen: LocalAgents | null = null;
    function Probe() { const a = useLocalAgents(client, true); useEffect(() => { seen = a; }); return null; }
    render(<Probe />);
    await vi.waitFor(() => expect(seen?.status?.codex?.found).toBe(false));
    act(() => seen!.install('codex'));
    await vi.waitFor(() => expect(seen?.status?.codex?.found).toBe(true));
    expect(seen!.ended.codex?.ok).toBe(true);
    expect(seen!.installing).toBeNull();
  });
  it('asks nothing when not native', () => {
    const client = fakeClient(() => []);
    function Probe() { useLocalAgents(client, false); return null; }
    render(<Probe />);
    expect(client.sent).toEqual([]);
  });
});

describe('what a Windows daemon is offered', () => {
  const win = { platform: 'win32' };
  it('Claude Code and Codex only; any other machine keeps every agent', () => {
    expect(toolsFor(['claude', 'codex', 'cursor', 'omp', 'agy'], win)).toEqual(['claude', 'codex']);
    expect(toolsFor(['claude', 'codex', 'cursor'], { platform: 'linux' })).toEqual(['claude', 'codex', 'cursor']);
    expect(toolsFor(['claude', 'cursor'], undefined)).toEqual(['claude', 'cursor']);
  });
  it('the launch form says an agent is missing only once the daemon has answered', () => {
    expect(missingOnThisPc(agents({ status: null }), 'codex')).toBeNull();
    expect(missingOnThisPc(agents(), 'codex')).toBe('codex');
    expect(missingOnThisPc(agents(), 'claude')).toBeNull();
    expect(missingOnThisPc(agents(), 'cursor')).toBeNull();
  });
  it('no daemon update in About: Ledge Desktop carries this PC\'s Ledge', () => {
    const machine = { id: 'local', daemon: { version: '0.82.0', install: 'unknown', systemd: false, platform: 'win32' } } as unknown as MachineState;
    expect(daemonOffer(machine, '0.83.0')).toBe('none');
    const wsl = { id: 'local', daemon: { version: '0.82.0', install: 'git', systemd: false } } as unknown as MachineState;
    expect(daemonOffer(wsl, '0.83.0')).toBe('manual');
  });
});

describe('the wording on Windows without WSL (mockup §6)', () => {
  it('names this PC where WSL was named, in both languages', () => {
    for (const lang of ['fr', 'en'] as const) {
      const m = onWindows(MESSAGES[lang]);
      const mm = m.settings.machines;
      for (const text of [mm.noteLead, mm.localKind, mm.aliasHint, mm.checklist[0], mm.problem.alias, mm.problem.key, mm.problem.hostKey, m.session.terminal.local, m.session.terminal.shellTarget()])
        expect(text).not.toMatch(/wsl/i);
      expect(mm.aliasHint).toContain('%USERPROFILE%\\.ssh\\config');
      expect(m.session.terminal.shellTarget('gpu', 'bash')).toBe('ssh gpu · bash');
      expect(m.session.terminal.shellTarget(undefined, 'pwsh')).toBe('windows · pwsh');
      expect(mm.checklist.slice(1)).toEqual(MESSAGES[lang].settings.machines.checklist.slice(1));
    }
  });
  it('is the catalogue itself only in native mode', () => {
    expect(MESSAGES.fr.settings.machines.localKind).toBe('Local · WSL');
    setNativeInfo({ mode: 'native', port: 47831 });
    expect(MESSAGES.fr.settings.machines.localKind).toBe('Local · Windows');
    expect(MESSAGES.en.session.terminal.local).toBe('windows');
  });
});

describe('this PC\'s name and documents (review of lot 3)', () => {
  it('the untouched « Local » reads « Ce PC » in native mode only; a given name stays', () => {
    expect(machineLabel('local', 'Local', 'Ce PC')).toBe('Local');
    setNativeInfo({ mode: 'native', port: 47831 });
    expect(machineLabel('local', 'Local', 'Ce PC')).toBe('Ce PC');
    expect(machineLabel('local', 'Atelier', 'Ce PC')).toBe('Atelier');
    expect(machineLabel('ec2', 'Local', 'Ce PC')).toBe('Local');
  });
  it('documents open everywhere but on this PC in native mode (mockup §7)', () => {
    expect(documentsOpenFor(undefined)).toBe(true);
    setNativeInfo({ mode: 'native', port: 47831 });
    expect(documentsOpenFor(undefined)).toBe(false);
    expect(documentsOpenFor('local')).toBe(false);
    expect(documentsOpenFor('ec2')).toBe(true);
  });
});

describe('two installers (mockup §9)', () => {
  it('reads the build kind in both modes; anything else is unknown', () => {
    expect(parseNativeInfo({ mode: 'native', port: 47831, kind: 'standard' })).toEqual({ mode: 'native', port: 47831, kind: 'standard' });
    expect(parseNativeInfo({ mode: 'wsl', port: 47831, kind: 'no-wsl' })).toEqual({ mode: 'wsl', port: 47831, kind: 'no-wsl' });
    expect(parseNativeInfo({ mode: 'native', port: 47831, kind: 'portable' })).toEqual({ mode: 'native', port: 47831 });
  });
  it('only the normal build without WSL needs the other one; « sans WSL » follows the build, whatever the mode', () => {
    setNativeInfo({ mode: 'native', port: 47831, kind: 'standard' });
    expect(needsNoWslBuild()).toBe(true);
    expect(isNoWslBuild()).toBe(false);
    setNativeInfo({ mode: 'native', port: 47831, kind: 'no-wsl' });
    expect(needsNoWslBuild()).toBe(false);
    setNativeInfo({ mode: 'wsl', port: 47831, kind: 'no-wsl' });
    expect(isNoWslBuild()).toBe(true);
    setNativeInfo({ mode: 'native', port: 47831 });
    expect(needsNoWslBuild()).toBe(false);
    expect(isNoWslBuild()).toBe(false);
  });
  it('the notice says why and its button opens the « sans WSL » installer', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    render(<NoWslNotice />);
    expect(screen.getByRole('alert')).toHaveTextContent('This PC has no WSL');
    await userEvent.click(screen.getByRole('button', { name: 'Download the version without WSL' }));
    expect(open).toHaveBeenCalledWith(NO_WSL_SETUP, '_blank', 'noopener');
    open.mockRestore();
  });
});
