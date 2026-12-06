import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { createTokenSource, type TokenRead, type TokenSource } from '@ledge/fleet';

// One source per test, shared by the fleet and the notice like the real module singleton.
const holder = vi.hoisted(() => ({ source: undefined as TokenSource | undefined }));
vi.mock('../src/tauri/bridge', async (orig) => ({ ...(await orig<typeof import('../src/tauri/bridge')>()), daemonTokenSource: () => holder.source }));
import { createDesktopFleet } from '../src/fleet/useFleet';
import { App } from '../src/App';
import { loadIde } from '../src/ide/lazy';
import { seedAtelier } from './helpers';

class DeadSocket { static protocols: unknown[] = []; onopen = null; onmessage: unknown = null; onclose: ((e: unknown) => void) | null = null; onerror: ((e: unknown) => void) | null = null; readyState = 3;
  constructor(public url: string, protocols?: unknown) { DeadSocket.protocols.push(protocols); setTimeout(() => { this.onerror?.({}); this.onclose?.({ code: 1006 }); }, 0); } send() {} close() {} }

let answer: TokenRead;
// The IDE (lot 12b: the only interface) shows the notice over its editor: its chunk is there before the first render.
beforeEach(async () => { localStorage.clear(); seedAtelier(); await loadIde(); DeadSocket.protocols = []; holder.source = createTokenSource(async () => answer); });
afterEach(() => cleanup());
const NPM = 'npm i -g @paradow/ledge && systemctl --user restart ledge-daemon';
const GIT = 'cd <your Ledge clone> && git pull && pnpm install && pnpm --filter @paradow/ledge build && systemctl --user restart ledge-daemon';
const TITLE = 'Ledge Desktop cannot find the daemon in WSL';
const ROOT = 'Ledge Desktop opens WSL as root';
const mount = () => render(<App client={createDesktopFleet({ WebSocketImpl: DeadSocket })} />);
const text = (el: Element) => el.textContent ?? '';

describe('the daemon-not-found notice', () => {
  it('read as root (an imported distro): the wsl.conf fix and wsl --terminate on that distro, no update command', async () => {
    answer = { kind: 'absent', user: 'root', distro: 'unbuntu' };
    mount();
    const notice = (await screen.findByText(ROOT)).parentElement!;
    expect(text(notice)).toContain('It looks for the daemon in the unbuntu distribution, as the root user, and finds no token there.');
    expect(screen.getByText('[user] default=<your user>', { normalizer: s => s.replace(/\s+/g, ' ') }).tagName).toBe('CODE');
    expect(screen.getByText('wsl --terminate unbuntu').tagName).toBe('CODE');
    expect(screen.getByText('/etc/wsl.conf').tagName).toBe('CODE');
    expect(screen.queryByText(NPM)).toBeNull();
    expect(screen.queryByText(TITLE)).toBeNull();
    expect(DeadSocket.protocols).toEqual([]); // strict client: no socket without a token
  });

  it('read as an ordinary user: names the distro and the user, sends to ledge setup, keeps both update commands', async () => {
    answer = { kind: 'absent', user: 'jo', distro: 'Ubuntu' };
    mount();
    const notice = (await screen.findByText(TITLE)).parentElement!;
    expect(text(notice)).toContain('It looks for it in the default distribution, Ubuntu, as the jo user, and finds no token there. Run ledge setup in the distribution where Ledge is installed');
    expect(screen.getByText('ledge setup').tagName).toBe('CODE');
    expect(screen.getByText('Daemon older than this Ledge Desktop? Update it. Installed with npm')).toBeVisible();
    expect(screen.getByText('Installed from a git clone')).toBeVisible();
    expect(screen.getByText(NPM).tagName).toBe('CODE');
    expect(screen.getByText(GIT).tagName).toBe('CODE');
    expect(screen.queryByText(ROOT)).toBeNull();
  });

  it('an older shell that does not say who looked: the same notice without names', async () => {
    answer = { kind: 'absent' };
    mount();
    const notice = (await screen.findByText(TITLE)).parentElement!;
    expect(text(notice)).toContain('It looks for it in the default WSL distribution and finds no token there.');
  });

  it('hides once the token appears', async () => {
    answer = { kind: 'absent' };
    mount();
    await screen.findByText(TITLE);
    answer = { kind: 'token', token: 'a'.repeat(64) };
    await act(async () => { await holder.source!.get(true); });
    expect(screen.queryByText(TITLE)).toBeNull();
  });

  it('says nothing while WSL is unavailable', async () => {
    answer = { kind: 'unavailable' };
    mount();
    await act(async () => { await holder.source!.get(true); });
    expect(screen.queryByText(TITLE)).toBeNull();
  });

  it('the desktop fleet hands its token source to the client: the socket presents ledge.<token>', async () => {
    const token = 'b'.repeat(64);
    answer = { kind: 'token', token };
    mount();
    await vi.waitFor(() => expect(DeadSocket.protocols.length).toBeGreaterThan(0));
    expect(DeadSocket.protocols[0]).toEqual([`ledge.${token}`]);
  });
});
