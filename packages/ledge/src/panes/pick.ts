import type { Tmux } from '../tmux.js';
import { readDaemonToken } from '../auth.js';
import { paths } from '../paths.js';
import { conptyPanes } from './conpty.js';
import { paneHostClient, startDetachedHost } from './client.js';
import { panehostPath } from './protocol.js';

/**
 * The panes the daemon drives agents in: on Windows (no tmux there) the pane host, which outlives the daemon
 * (`LEDGE_PANES=panehost` anywhere, for tests); ConPTY panes inside this process with `LEDGE_PANES=conpty` (tests); else
 * `tmux()`, today's tmux servers, untouched. Nothing here loads node-pty: only a ConPTY pane that starts does.
 */
export function pickTmux(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, tmux: () => Tmux): Tmux {
  if (env.LEDGE_PANES === 'conpty') return conptyPanes();
  if (usesPaneHost(platform, env)) return paneHostClient({ path: () => panehostPath(platform, paths().dir, readDaemonToken() ?? ''), token: readDaemonToken, start: () => startDetachedHost(paths().dir) });
  return tmux();
}

/** Agents run in the pane host (`ledge panehost`): on Windows, where there is no tmux, or anywhere with
 *  `LEDGE_PANES=panehost` (tests). */
export function usesPaneHost(platform: NodeJS.Platform, env: NodeJS.ProcessEnv): boolean {
  return platform === 'win32' || env.LEDGE_PANES === 'panehost';
}
