import type { DaemonClient } from '@ledge/fleet';
import { duplicateRole, launchRig } from '@ledge/fleet/openrig';
import { COORDINATOR_SEAT, RigNameSchema, roleOf, seatPlan, seatsByRole } from '@ledge/protocol';
import type { OpenRigAction, OpenRigLaunched, OpenRigReseated, OpenRigRoleDuplicated, OpenRigState, Rig, RigLaunch, RigPolicy, RigSeat, RigSpec, SpecDetail, SpecEntry } from '@ledge/protocol';
import { tilde } from '../../../openrig/roles/model';
import { repoFile, type Gap } from './model';

/** What the windows of « Spécifications » send (#164), apart from their drawing. */

/** `ledge-dev-2`, the first of its kind that no one has. */
export function freeName(base: string, taken: readonly string[]): string {
  for (let n = 2; ; n++) if (!taken.includes(`${base}-${n}`)) return `${base}-${n}`;
}
/** Names that a copy cannot have, whatever the library holds. */
const RESERVED = ['ledge', 'kernel'];
export const nameProblem = (name: string, taken: readonly string[]): 'name' | 'reserved' | 'taken' | null =>
  !RigNameSchema.safeParse(name).success ? 'name' : RESERVED.includes(name) ? 'reserved' : taken.includes(name) ? 'taken' : null;

/** The folder a spec's file is in: what an editor opens. */
export const folderOf = (path: string): string => path.slice(0, path.lastIndexOf('/')) || '/';
/** Its file, as a command names it on screen. */
export const shownFile = (entry: SpecEntry): string => (entry.group === 'repo' ? repoFile(entry.path) : tilde(entry.path));
/** A spec by its file, as the launch form takes one of the library. */
export const rigSpecOf = ({ entry, pods, policy }: SpecDetail): RigSpec =>
  ({ name: entry.name, source: entry.group, path: entry.path, pods, edges: 0, ...(policy ? { policy } : {}) });

const isLive = (n: RigSeat): boolean => n.sessionStatus === 'running' && !n.stopped;
/** Whether every seat of a team was read: a count made on a part of them would remove others. */
export const allRead = (rig: Rig): boolean => rig.nodes.length > 0 && rig.nodes.length >= Math.max(rig.seats, rig.running);

// ── Aligning ──

/** A gap's line. `from`: the seat a missing one is copied from, undefined when the team has none of its role. */
export interface AlignRow { key: string; gap: Gap; from?: string }
/** The gaps that aligning can close: one already set waits for its agent's next resume. */
export const alignRows = (gaps: readonly Gap[], rig: Rig): AlignRow[] => gaps.filter(g => !g.pending).map(gap => {
  const from = gap.kind === 'missing' ? seatsByRole(rig.nodes).get(roleOf(gap.member!))?.[0] : undefined;
  return { key: `${gap.kind}:${gap.seat ?? gap.member}`, gap, ...(from ? { from } : {}) };
});

/** The seat that OpenRig would remove in place of `seat`: a role loses its last seat first. Null when `seat` is next, those after it leaving too. */
export function leavesFirst(rig: Rig, seat: string, leaving: readonly string[]): string | null {
  const ids = seatsByRole(rig.nodes).get(roleOf(seat)) ?? [];
  return ids.slice(ids.indexOf(seat) + 1).reverse().find(id => !leaving.includes(id)) ?? null;
}

/** The counts that remove exactly `leaving` and add a seat per member of `joining`, on the team as it is now; null when they would do
 *  anything else, the team having changed since the window opened. */
export function countsFor(rig: Rig, leaving: readonly string[], joining: readonly string[]): Record<string, number> | null {
  if (!allRead(rig)) return null;
  const by = seatsByRole(rig.nodes), counts: Record<string, number> = {};
  const move = (id: string, n: number) => { const role = roleOf(id); counts[role] = (counts[role] ?? by.get(role)?.length ?? 0) + n; };
  leaving.forEach(id => move(id, -1));
  joining.forEach(id => move(id, 1));
  const plan = seatPlan(rig.nodes, counts);
  const same = plan.remove.length === leaving.length && plan.remove.every(id => leaving.includes(id)) && plan.add.length === joining.length;
  return same ? counts : null;
}

/** What sets a seat as its spec says. The policy is named, never « the spec's »: the machine's Ledge may know another file for that team. */
export function setAction(gap: Gap, rig: Rig): OpenRigAction | null {
  const seat = rig.nodes.find(n => n.logicalId === gap.seat)?.session;
  if (!seat || !gap.spec) return null;
  if (gap.kind === 'model') return { kind: 'seat.set', seat, model: gap.spec };
  if (gap.kind !== 'access') return null;
  return gap.spec === 'none' ? { kind: 'seat.set', seat, permissions: 'floor' } : { kind: 'rig.policy', rig: rig.name, policy: gap.spec as RigPolicy, seats: [seat] };
}

/** Who can take the open tasks of the seats that leave: every running seat that stays, the team's own first. */
export function takers(state: OpenRigState, rig: Rig, leaving: readonly string[]): RigSeat[] {
  const mine = rig.nodes.filter(n => !leaving.includes(n.logicalId));
  return [...mine, ...state.rigs.filter(r => r.name !== rig.name).flatMap(r => r.nodes)].filter(isLive);
}
export const coordinatorLives = (seats: readonly RigSeat[]): boolean => seats.some(s => s.session === COORDINATOR_SEAT);

// ── Asks that always end ──

/** Longer than the machine gives `rig` for a launch, or for a few seats added one after the other. */
const LAUNCH_WAIT_MS = 320_000, ROLE_WAIT_MS = 60_000, RESEAT_WAIT_MS = 900_000;
let next = 0;

/** An ask of the fleet that only its answer ends, ended too by a dropped connection (`uncertain`) or by time (`slow`). */
function ending<T>(client: DaemonClient, ask: () => Promise<T>, ms: number, lost: (error: string) => T, slow = 'uncertain'): Promise<T> {
  if (client.status() !== 'open') return Promise.resolve(lost('offline'));
  return new Promise(resolve => {
    const end = (r: T) => { clearTimeout(timer); off(); resolve(r); };
    const timer = setTimeout(() => end(lost(slow)), ms);
    const off = client.onStatus(s => { if (s !== 'open') end(lost('uncertain')); });
    void ask().then(end);
  });
}

/** A launch or its check. `uncertain`: the connection dropped once it was asked. */
export function askLaunch(client: DaemonClient, machine: string, launch: RigLaunch): Promise<OpenRigLaunched> {
  const lost = (error: string): OpenRigLaunched => ({ type: 'openrig.launched', requestId: '', ok: false, plan: launch.plan === true, commands: [], error });
  return ending(client, () => launchRig(client, machine, launch), LAUNCH_WAIT_MS, lost, launch.plan ? 'uncertain' : 'launch_slow');
}

type RoleCopied = Pick<OpenRigRoleDuplicated, 'ok' | 'path' | 'error'>;
/** Copies an agent's role under `name`: by the role's own id, its line in the list may not be a spec that the machine knows. */
export const askRoleCopy = (client: DaemonClient, machine: string, role: string, name: string): Promise<RoleCopied> =>
  ending<RoleCopied>(client, () => duplicateRole(client, machine, role, name), ROLE_WAIT_MS, error => ({ ok: false, error }));

/** Brings a team's roles to `seats`; the open tasks of those that leave go to `fallback`. */
export function askReseat(client: DaemonClient, machine: string, rig: string, seats: Record<string, number>, fallback?: string): Promise<OpenRigReseated> {
  const requestId = `openrig-align-${++next}`;
  const lost = (error: string): OpenRigReseated => ({ type: 'openrig.reseated', requestId, ok: false, commands: [], added: [], removed: [], error });
  if (client.status() !== 'open') return Promise.resolve(lost('offline'));
  return new Promise(resolve => {
    const end = (r: OpenRigReseated) => { clearTimeout(timer); off(); offStatus(); resolve(r); };
    const timer = setTimeout(() => end(lost('uncertain')), RESEAT_WAIT_MS);
    const off = client.onMessage(m => { if (m.type === 'openrig.reseated' && m.requestId === requestId) end(m); });
    const offStatus = client.onStatus(s => { if (s !== 'open') end(lost('uncertain')); });
    client.send({ type: 'openrig.seats', requestId, machineId: machine, rig, seats, ...(fallback ? { fallback } : {}) });
  });
}
