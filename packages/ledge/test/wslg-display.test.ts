import { describe, it, expect, beforeEach } from 'vitest';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ensureLedgeDir } from '../src/paths.js';
import { realTmux, wslgDisplayEnv, WSLG_DIR, WSLG_WAYLAND, WSLG_X11, type runFile } from '../src/tmux.js';
import { killTestServer, until } from './helpers.js';
import { linuxOnly } from './platform.js';

beforeEach(async () => {
  process.env.LEDGE_HOME = mkdtempSync(join(tmpdir(), 'ledge-'));
  await ensureLedgeDir();
});

const ME = 1000;
/** WSLg as seen live: /mnt/wslg is root's, both sockets the user's. */
const owners = (over: Record<string, number | null> = {}) => (p: string): number | null =>
  p in over ? over[p]! : p === WSLG_DIR ? 0 : p === WSLG_X11 || p === WSLG_WAYLAND ? ME : null;
const both = owners();

/** #137: under WSLg the daemon (systemd) has no display, so its agents could not read the clipboard to paste an image. */
describe('WSLg display for the panes', () => {
  it('gives the sockets WSLg has, by full path for Wayland, and never touches XDG_RUNTIME_DIR', () => {
    expect(wslgDisplayEnv({ XDG_RUNTIME_DIR: '/run/user/1000' }, both, ME)).toEqual({ DISPLAY: ':0', WAYLAND_DISPLAY: WSLG_WAYLAND });
    expect(wslgDisplayEnv({}, owners({ [WSLG_WAYLAND]: null }), ME)).toEqual({ DISPLAY: ':0' });
    expect(wslgDisplayEnv({}, owners({ [WSLG_X11]: 0 }), ME)).toEqual({ DISPLAY: ':0', WAYLAND_DISPLAY: WSLG_WAYLAND });
    // Not WSLg (a plain Linux with an X server, a WSL without graphics): nothing.
    expect(wslgDisplayEnv({}, owners({ [WSLG_DIR]: null }), ME)).toEqual({});
  });

  it('refuses a socket another user owns: in a shared /tmp it would read the clipboard and feed the paste', () => {
    expect(wslgDisplayEnv({}, owners({ [WSLG_X11]: 1001 }), ME)).toEqual({ WAYLAND_DISPLAY: WSLG_WAYLAND });
    expect(wslgDisplayEnv({}, owners({ [WSLG_X11]: 1001, [WSLG_WAYLAND]: 1001 }), ME)).toEqual({});
  });

  it('keeps a display the pane already has', () => {
    expect(wslgDisplayEnv({ DISPLAY: 'host:1', WAYLAND_DISPLAY: 'wayland-1' }, both, ME)).toEqual({});
    expect(wslgDisplayEnv({ DISPLAY: ':2' }, both, ME)).toEqual({ WAYLAND_DISPLAY: WSLG_WAYLAND });
  });

  it('writes the display into the pane\'s environment, never on a command line', async () => {
    const calls: Array<{ file: string; args: string[] }> = [];
    const exec: typeof runFile = async (file, args) => {
      calls.push({ file, args });
      return args.includes('list-sessions') ? { code: 1, stdout: '', stderr: 'no server running' } : { code: 0, stdout: '', stderr: '' };
    };
    const tmux = realTmux('ledge-x', { scope: async () => false, runFile: exec, display: env => wslgDisplayEnv(env, both, ME) });
    await tmux.newSession({ name: 'ledge-ab12', cwd: '/tmp', env: { PATH: '/usr/bin' }, command: ['claude'] });
    const start = calls.find(c => c.args.includes('new-session'))!;
    expect(start.args.join('\n')).not.toContain('DISPLAY');
    const script = readFileSync(start.args[start.args.indexOf('/bin/sh') + 3]!, 'utf8');
    expect(script).toContain("export DISPLAY=':0'");
    expect(script).toContain(`export WAYLAND_DISPLAY='${WSLG_WAYLAND}'`);
    expect(script).not.toContain('XDG_RUNTIME_DIR');
  });

  linuxOnly('tmux')('a pane started on a real tmux server has it, though the server itself has none', async () => {
    const socket = `ledge-wslg-${process.pid}`;
    const out = join(mkdtempSync(join(tmpdir(), 'ledge-wslg-')), 'env');
    const tmux = realTmux(socket, { scope: async () => false, display: env => wslgDisplayEnv(env, both, ME) });
    try {
      const env = Object.fromEntries(Object.entries(process.env).filter(([k, v]) => v !== undefined && k !== 'DISPLAY' && k !== 'WAYLAND_DISPLAY')) as Record<string, string>;
      await tmux.newSession({ name: 'ledge-wslg', cwd: tmpdir(), env, command: ['/bin/sh', '-c', `printf '%s|%s' "$DISPLAY" "$WAYLAND_DISPLAY" > ${out}; sleep 30`] });
      await until(() => { try { return readFileSync(out, 'utf8').length > 0; } catch { return false; } }, 3000);
      expect(readFileSync(out, 'utf8')).toBe(`:0|${WSLG_WAYLAND}`);
    } finally { await killTestServer(socket); }
  });
});
