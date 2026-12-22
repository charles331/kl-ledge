import { describe, expect, it } from 'vitest';
import { DaemonInfoSchema, manualInstall, parseClientMessage, parseServerMessage } from '../src/index.js';

// Ledge without WSL, lot 2: what a native Windows daemon adds to the wire. Every field is optional, so a daemon or a
// front of another version reads the other's messages as before.
describe('the wire of a native Windows daemon', () => {
  const info = { version: '0.82.0', install: 'npm' as const, systemd: false };

  it('DaemonInfo says its platform and what it offers there; an older one, without them, still parses', () => {
    expect(DaemonInfoSchema.parse({ ...info, platform: 'win32', daemonStop: true, agents: true })).toMatchObject({ platform: 'win32', daemonStop: true, agents: true });
    const old = DaemonInfoSchema.parse(info);
    expect(old.platform).toBeUndefined(); expect(old.daemonStop).toBeUndefined(); expect(old.agents).toBeUndefined();
  });

  it('daemon.stop, agents.status and agents.install parse; an unknown agent is refused', () => {
    expect(parseClientMessage({ type: 'daemon.stop' })).toEqual({ type: 'daemon.stop' });
    expect(parseClientMessage({ type: 'agents.status', requestId: 'r' })).toEqual({ type: 'agents.status', requestId: 'r' });
    expect(parseClientMessage({ type: 'agents.install', requestId: 'r', tool: 'codex' })).toMatchObject({ tool: 'codex' });
    expect(() => parseClientMessage({ type: 'agents.install', requestId: 'r', tool: 'cursor' })).toThrow();
  });

  it('the answers parse, a listing without `installing` too', () => {
    expect(parseServerMessage({ type: 'agents.listing', requestId: 'r', agents: [{ tool: 'claude', found: true, path: 'C:\\Users\\po\\.local\\bin\\claude.exe', version: '2.1.0' }] })).toMatchObject({ type: 'agents.listing' });
    expect(parseServerMessage({ type: 'agents.installed', requestId: 'r', tool: 'claude', ok: false, code: 1, output: 'x', error: 'failed' })).toMatchObject({ ok: false, error: 'failed' });
  });

  it('a listing may name npm\'s shim, and a value a newer daemon sends is read, not refused', () => {
    const listing = (shim?: string) => parseServerMessage({ type: 'agents.listing', requestId: 'r', agents: [{ tool: 'codex', found: false, ...(shim ? { shim } : {}) }] });
    expect(listing('npm')).toMatchObject({ agents: [{ tool: 'codex', found: false, shim: 'npm' }] });
    expect(listing('pnpm')).toMatchObject({ agents: [{ shim: 'pnpm' }] });
    expect(listing()).toMatchObject({ agents: [{ tool: 'codex', found: false }] });
  });

  it('the manual install is the publisher\'s own command', () => {
    expect(manualInstall('claude')).toBe('irm https://claude.ai/install.ps1 | iex');
    expect(manualInstall('codex')).toContain('https://chatgpt.com/codex/install.ps1');
  });
});
