import type { PeerStatus, Projects, Session } from '@ledge/protocol';
import { isArchived, isStoppedOmpSeat, projectOf, recipientOf, seatOf, type OpenRigState } from '@ledge/protocol';
import { basename } from 'node:path';
import { connect, type Client } from '../client.js';
import { daemonDown } from './action.js';

/** The directory of the sessions an agent can reach (#20): the live ones, not archived, and the stopped OMP seats of OpenRig
 *  (`exited`), so an agent sees that one will not answer; `self` (LEDGE_SESSION) marked `*`. Its project is the daemon's project (`projects`, the name `@projet:` takes) when the session is in one, else the
 *  repository, with the worktree folder when it is one. */
export function formatWho(sessions: readonly Session[], self?: string, projects?: Projects, peers?: Peers): string {
  const live = sessions.filter(s => (s.state !== 'exited' && !isArchived(s)) || isStoppedOmpSeat(s));
  // Other machines (cross-machine sessions): a MACHINE column, their sessions by the address that reaches them, and one
  // line for each machine whose list is not fresh.
  const machines = (peers?.machines ?? []).filter(m => m.state !== 'disabled');
  const fresh = machines.filter(m => m.state === 'linked' && m.rows.length);
  if (live.length === 0 && !fresh.length) return [`aucune autre session`, ...machines.filter(m => !fresh.includes(m)).map(machineLine)].join('\n');
  const rows = live.map(s => [
    s.id === self ? '*' : ' ', s.name, s.tool, s.state,
    registryName(s, projects) ?? `${s.repo ?? s.project}${s.worktree ? ` (${basename(s.cwd)})` : ''}`, s.branch ?? '-',
    `${s.topic ?? '-'}${s.source === 'hook_only' ? ' · lecture seule' : ''}`
  ]);
  const head = [' ', 'NOM', 'OUTIL', 'ÉTAT', 'PROJET', 'BRANCHE', 'SUJET'];
  if (machines.length) {
    head.splice(1, 0, 'MACHINE');
    for (const r of rows) r.splice(1, 0, peers!.name);
    for (const m of fresh) for (const x of m.rows) rows.push([' ', m.address, `${m.address}:${x.name}`, x.tool, x.state, x.project ?? '-', '-', x.reachable ? '-' : x.reason ?? 'injoignable']);
  }
  const widths = head.map((h, i) => Math.max(h.length, ...rows.map(r => r[i]!.length)));
  const table = [head, ...rows].map(r => r.map((c, i) => (i === r.length - 1 ? c : c.padEnd(widths[i]!))).join(' '));
  return [...table, ...machines.filter(m => !fresh.includes(m)).map(machineLine)].join('\n');
}

/** This machine's name and the other machines, as `peer.status` gives them. */
export interface Peers { name: string; machines: PeerStatus[] }
const STATE_TEXT: Record<PeerStatus['state'], (m: PeerStatus) => string> = {
  linked: () => 'reliée, aucune session',
  connecting: () => 'connexion en cours',
  unreachable: () => 'injoignable',
  old: m => `Ledge trop ancien (${m.version ?? '?'}) : mets-le à jour`,
  'daemon-old': () => 'daemon Ledge trop ancien : redémarre-le',
  'daemon-down': () => 'daemon Ledge arrêté',
  broken: () => 'Ledge ne répond pas au lien',
  identity: m => `a changé d'identité (${m.identity?.was.id6 ?? '?'} → ${m.identity?.now.id6 ?? '?'}) : envois bloqués`,
  disabled: () => 'désactivée'
};
/** A machine whose sessions are not listed: why, since when, and what waits for it. */
function machineLine(m: PeerStatus): string {
  const label = m.label !== m.address ? ` (${m.label})` : '';
  const since = m.state !== 'linked' && m.since ? ` depuis ${m.since.slice(0, 16).replace('T', ' ')}` : '';
  const waiting = m.waiting ? ` ; ${m.waiting} en attente` : '';
  const expired = m.expired ? ` ; ${m.expired} message${m.expired > 1 ? 's' : ''} expiré${m.expired > 1 ? 's' : ''}` : '';
  return `${m.address}${label} : ${STATE_TEXT[m.state](m)}${since}${waiting}${expired}`;
}

/** The other machines, from a daemon that knows them; none from an older one. */
export async function peersOnClient(client: Client, timeoutMs = 500): Promise<Peers | undefined> {
  const requestId = `who-peers-${Date.now()}`;
  const deadline = Date.now() + timeoutMs;
  try {
    client.send({ type: 'peer.status', requestId });
    for (;;) {
      const m = await client.next('peer.status.result', Math.max(1, deadline - Date.now()));
      if (m.requestId === requestId) return { name: m.name, machines: m.machines };
    }
  } catch { return undefined; }
}

function registryName(s: Session, projects: Projects | undefined): string | undefined {
  if (!projects) return undefined;
  const id = projectOf(s, projects);
  return id ? projects.projects.find(p => p.id === id)?.name : undefined;
}

/**
 * The directory from a connected client: its snapshot, then the projects the daemon sends after it (none from an older one).
 * Every wait fits in `timeoutMs` (an agy hook answers within agy's own limit): projects or peers late, they are left out.
 */
export async function whoOnClient(client: Client, self: string | undefined, timeoutMs = 1500): Promise<string> {
  const end = Date.now() + timeoutMs;
  const left = (most: number) => Math.max(1, Math.min(most, end - Date.now()));
  const sessions = (await client.next('snapshot', timeoutMs)).sessions;
  const projects = await client.next('projects', left(500)).then(m => m.projects, () => undefined);
  return formatWho(sessions, self, projects, await peersOnClient(client, left(500)));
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
export async function printWho(opts: { port?: number; self?: string; json?: boolean; allMachines?: boolean } = {}): Promise<string> {
  let client;
  try { client = await connect({ port: opts.port, timeoutMs: 800 }); }
  catch { return daemonDown(); }
  try {
    if (!opts.json) return await whoOnClient(client, opts.self ?? process.env.LEDGE_SESSION);
    const { reachable, sessionRow, sessionsOnClient } = await import('./sessions.js');
    const { sessions, projects } = await sessionsOnClient(client);
    const listed = reachable(sessions);
    const peers = await peersOnClient(client);
    // Each local row says how to address it (`address`, its bare name) and where it is (`machine`) once the daemon knows its name.
    const here = (name: string) => (peers ? { address: name, machine: peers.name } : {});
    const rows: object[] = listed.map(s => ({ ...sessionRow(s, projects), ...recipientOf(s), ...here(s.name) }));
    // The seats only OpenRig knows: `ledge send` reaches them through it too (by their `member@rig` name). Only a listed
    // session covers its seat: an ended or archived one left behind must not hide the seat running again in OpenRig.
    const known = new Set(listed.flatMap(s => { const seat = seatOf(s); return seat ? [seat] : []; }));
    const seats = seatRows(await openrigState(client), known).map(r => ({ ...r, ...here(r.name) }));
    // Other machines' sessions only when asked (D8): a script reading the local list keeps reading the local list.
    const remote = opts.allMachines ? (peers?.machines ?? []).filter(m => m.state !== 'disabled').flatMap(m => m.rows.map(x => ({
      ...x, address: `${m.address}:${x.name}`, machine: m.address, ...(m.state !== 'linked' ? { stale: true } : {})
    }))) : [];
    return JSON.stringify([...rows, ...seats, ...remote]);
  }
  finally { await client.close(); }
}
