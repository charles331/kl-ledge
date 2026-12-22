import { readFile } from 'node:fs/promises';
import { run } from '../tmux.js';
import { SERVICE } from '../cli/setup.js';
import { openrigInService } from '../daemon/openrigService.js';
import { log } from '../log.js';

export { SERVICE };

/** A `/proc/<pid>/cgroup` text: true when the process belongs to the daemon's unit (killed with it on restart). */
export const inDaemonService = (cgroup: string): boolean => cgroup.split('\n').some(l => l.split('/').includes(SERVICE));

/**
 * Whether restarting the daemon would kill the tmux server, hence every agent. A server started before the scope fix
 * still lives in the service. An unreadable cgroup counts as at risk: refusing an update costs less than losing sessions.
 */
export async function tmuxServerAtRisk(opts: { socket?: string; runTmux?: typeof run; readCgroup?: (pid: string) => Promise<string> } = {}): Promise<boolean> {
  const runTmux = opts.runTmux ?? run;
  const readCgroup = opts.readCgroup ?? (pid => readFile(`/proc/${pid}/cgroup`, 'utf8'));
  const r = await runTmux(['-L', opts.socket ?? 'ledge', 'list-sessions', '-F', '#{pid}']);
  if (r.code !== 0) return false;
  const pid = r.stdout.split('\n').map(s => s.trim()).find(Boolean);
  if (!pid) return false;
  try { return inDaemonService(await readCgroup(pid)); } catch { return true; }
}

/**
 * #161: whether restarting the daemon would kill OpenRig's daemon, started by an older Ledge as its child and so living in
 * its unit (`KillMode=control-group`): every team would lose its daemon. Logged with the pids; the restart is refused
 * like one that would kill the tmux server.
 */
export async function openrigAtRisk(io: Parameters<typeof openrigInService>[1] = {}): Promise<boolean> {
  const pids = await openrigInService(inDaemonService, io).catch(() => []);
  if (pids.length) log(`update: OpenRig's daemon (pid ${pids.join(', ')}) runs inside ${SERVICE}: restarting would stop it, restart refused. Stop OpenRig from Ledge and start it again (it then runs in openrig-daemon.service), then retry`);
  return pids.length > 0;
}

/** Whether a restart of the daemon would end what runs inside its unit: the tmux server of Ledge's agents, or OpenRig's daemon. */
export async function restartAtRisk(): Promise<boolean> {
  const [tmux, openrig] = await Promise.all([tmuxServerAtRisk(), openrigAtRisk()]);
  return tmux || openrig;
}
