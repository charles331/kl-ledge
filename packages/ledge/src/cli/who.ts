import type { Projects, Session } from '@ledge/protocol';
import { isArchived, isStoppedOmpSeat, projectOf, recipientOf, seatOf, type OpenRigState } from '@ledge/protocol';
import { basename } from 'node:path';
import { connect, type Client } from '../client.js';

/** The directory of the sessions an agent can reach (#20): the live ones, not archived, and the stopped OMP seats of OpenRig
 *  (`exited`), so an agent sees that one will not answer; `self` (LEDGE_SESSION) marked `*`. Its project is the daemon's project (`projects`, the name `@projet:` takes) when the session is in one, else the
 *  repository, with the worktree folder when it is one. */
export function formatWho(sessions: readonly Session[], self?: string, projects?: Projects): string {
  const live = sessions.filter(s => (s.state !== 'exited' && !isArchived(s)) || isStoppedOmpSeat(s));
  if (live.length === 0) return 'aucune autre session';
  const rows = live.map(s => [
    s.id === self ? '*' : ' ', s.name, s.tool, s.state,
    registryName(s, projects) ?? `${s.repo ?? s.project}${s.worktree ? ` (${basename(s.cwd)})` : ''}`, s.branch ?? '-',
    `${s.topic ?? '-'}${s.source === 'hook_only' ? ' · lecture seule' : ''}`
  ]);
  const head = [' ', 'NOM', 'OUTIL', 'ÉTAT', 'PROJET', 'BRANCHE', 'SUJET'];
  const widths = head.map((h, i) => Math.max(h.length, ...rows.map(r => r[i]!.length)));
  return [head, ...rows].map(r => r.map((c, i) => (i === r.length - 1 ? c : c.padEnd(widths[i]!))).join(' ')).join('\n');
}

function registryName(s: Session, projects: Projects | undefined): string | undefined {
  if (!projects) return undefined;
  const id = projectOf(s, projects);
  return id ? projects.projects.find(p => p.id === id)?.name : undefined;
}

/** The directory from a connected client: its snapshot, then the projects the daemon sends after it (none from an older one). */
export async function whoOnClient(client: Client, self: string | undefined, timeoutMs = 1500): Promise<string> {
  const sessions = (await client.next('snapshot', timeoutMs)).sessions;
  const projects = await client.next('projects', Math.min(timeoutMs, 500)).then(m => m.projects, () => undefined);
  return formatWho(sessions, self, projects);
}

/** How long `ledge who --json` waits for OpenRig's state: a cold read runs `rig`. Past it, the seats Ledge follows only. */
const OPENRIG_MS = 5000;
async function openrigState(client: Client): Promise<OpenRigState | undefined> {
  const requestId = `who-${Date.now()}`;
  const deadline = Date.now() + OPENRIG_MS;
  try {
    client.send({ type: 'openrig.status', requestId });
    for (;;) {
      const m = await client.next('openrig.state', Math.max(1, deadline - Date.now()));
      if (m.requestId === requestId) return m.state;
    }
  } catch { return undefined; }
}

/** A seat OpenRig runs that Ledge does not follow, as `ledge who --json` lists it: its OpenRig name is its address. */
export interface SeatOnlyRow { id: string; name: string; tool: string; state: string; rig: string; via: 'openrig'; reachable: boolean; seat: string; reason?: string }
export function seatRows(state: OpenRigState | undefined, known: ReadonlySet<string>): SeatOnlyRow[] {
  if (!state) return [];
  return state.rigs.flatMap(r => r.nodes.filter(n => !known.has(n.session)).map(n => ({
    id: n.session, name: n.session, tool: n.runtime, state: n.stopped ? 'stopped' : n.activity, rig: r.name, via: 'openrig' as const,
    ...(n.stopped ? { reachable: false, seat: n.session, reason: `${n.session} est arrêté dans OpenRig` } : { reachable: true, seat: n.session })
  })));
}

/** `ledge who`: the directory, read from the daemon; `json`, the same sessions as `ledge status --json` gives them, each
 *  with whether `ledge send` reaches it and how (`reachable`, `via`, `seat`, `reason`), for a script picking a recipient. */
export async function printWho(opts: { port?: number; self?: string; json?: boolean } = {}): Promise<string> {
  let client;
  try { client = await connect({ port: opts.port, timeoutMs: 800 }); }
  catch { return 'daemon not running (start a session with `ledge claude`, or run `ledge daemon`)'; }
  try {
    if (!opts.json) return await whoOnClient(client, opts.self ?? process.env.LEDGE_SESSION);
    const { reachable, sessionRow, sessionsOnClient } = await import('./sessions.js');
    const { sessions, projects } = await sessionsOnClient(client);
    const listed = reachable(sessions);
    const rows: object[] = listed.map(s => ({ ...sessionRow(s, projects), ...recipientOf(s) }));
    // The seats only OpenRig knows: `ledge send` reaches them through it too (by their `member@rig` name). Only a listed
    // session covers its seat: an ended or archived one left behind must not hide the seat running again in OpenRig.
    const known = new Set(listed.flatMap(s => { const seat = seatOf(s); return seat ? [seat] : []; }));
    return JSON.stringify([...rows, ...seatRows(await openrigState(client), known)]);
  }
  finally { await client.close(); }
}
