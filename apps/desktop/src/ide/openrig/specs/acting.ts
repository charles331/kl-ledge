import type { DaemonClient } from '@ledge/fleet';
import { duplicateRole, launchRig } from '@ledge/fleet/openrig';
import { up } from '@ledge/fleet/openrigInfra';
import { COORDINATOR_SEAT, RigNameSchema, roleOf, seatPlan, seatsByRole } from '@ledge/protocol';
import type { OpenRigAction, OpenRigDone, OpenRigLaunched, OpenRigReseated, OpenRigRoleDuplicated, OpenRigState, Rig, RigLaunch, RigPolicy, RigSeat, RigSpec, SpecDetail, SpecEntry } from '@ledge/protocol';
import { tilde } from '../../../openrig/roles/model';
import { repoFile, type Gap } from './model';

/** What the windows of « Spécifications » send (#164), apart from their drawing. */

/** `ledge-dev-2`, the first of its kind that no one has. */
export function freeName(base: string, taken: readonly string[]): string {
  for (let n = 2; ; n++) if (!taken.includes(`${base}-${n}`)) return `${base}-${n}`;
}
/** Names that a copy cannot have, whatever the library holds: Ledge's and OpenRig's own rigs, the folders their lists never enter (those
 *  with a leading dot are no rig's name), and those Windows gives no folder. */
const RESERVED = /^(ledge|kernel|node_modules|dist|build|(con|prn|aux|nul|com\d|lpt\d)(\..*)?)$/i;
export const nameProblem = (name: string, taken: readonly string[]): 'name' | 'reserved' | 'taken' | null =>
  !RigNameSchema.safeParse(name).success ? 'name' : RESERVED.test(name) ? 'reserved' : taken.includes(name) ? 'taken' : null;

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
 *  anything else, or when a role they touch no longer has the seats of `opened`, the team as the window showed it: a missing seat may
 *  have come since, and one more would be added. */
export function countsFor(rig: Rig, opened: Rig, leaving: readonly string[], joining: readonly string[]): Record<string, number> | null {
  if (!allRead(rig)) return null;
  const by = seatsByRole(rig.nodes), was = seatsByRole(opened.nodes), counts: Record<string, number> = {};
  const move = (id: string, n: number) => { const role = roleOf(id); counts[role] = (counts[role] ?? by.get(role)?.length ?? 0) + n; };
  leaving.forEach(id => move(id, -1));
  joining.forEach(id => move(id, 1));
  const seatsOf = (roles: typeof by, role: string) => [...(roles.get(role) ?? [])].sort().join(' ');
  if (Object.keys(counts).some(role => seatsOf(by, role) !== seatsOf(was, role))) return null;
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
const LAUNCH_WAIT_MS = 320_000, ROLE_WAIT_MS = 60_000, RESEAT_WAIT_MS = 900_000, ACT_WAIT_MS = 900_000;
let next = 0;

/** An ask of the fleet that only its answer ends, ended too by a dropped connection (`dropped`) or by time (`slow`). The fleet answers
 *  `offline` for a machine that drops, whether the ask had left or not: it is kept for one that was not there to begin with. */
function ending<T extends { error?: string }>(client: DaemonClient, machine: string, ask: () => Promise<T>, ms: number, lost: (error: string) => T, { dropped = 'uncertain', slow = 'uncertain' } = {}): Promise<T> {
  if (!up(client, machine)) return Promise.resolve(lost('offline'));
  return new Promise(resolve => {
    const end = (r: T) => { clearTimeout(timer); off(); resolve(r); };
    const timer = setTimeout(() => end(lost(slow)), ms);
    const off = client.onStatus(s => { if (s !== 'open') end(lost(dropped)); });
    void ask().then(r => end(r.error === 'offline' ? lost(dropped) : r));
  });
}

/** A launch or its check, which changes nothing: only a launch may have been done without its answer (`uncertain`, `launch_slow`). */
export function askLaunch(client: DaemonClient, machine: string, launch: RigLaunch): Promise<OpenRigLaunched> {
  const lost = (error: string): OpenRigLaunched => ({ type: 'openrig.launched', requestId: '', ok: false, plan: launch.plan === true, commands: [], error });
  return ending(client, machine, () => launchRig(client, machine, launch), LAUNCH_WAIT_MS, lost, launch.plan ? { dropped: 'offline', slow: 'timeout' } : { slow: 'launch_slow' });
}

/** An action of the machine's OpenRig, through the view's own `act`. */
export const askAct = (client: DaemonClient, machine: string, act: (action: OpenRigAction) => Promise<OpenRigDone>, action: OpenRigAction): Promise<OpenRigDone> =>
  ending<OpenRigDone>(client, machine, () => act(action), ACT_WAIT_MS, error => ({ type: 'openrig.done', requestId: '', ok: false, commands: [], error }));

type RoleCopied = Pick<OpenRigRoleDuplicated, 'ok' | 'path' | 'error'>;
/** Copies an agent's role under `name`: by the role's own id, its line in the list may not be a spec that the machine knows. */
export const askRoleCopy = (client: DaemonClient, machine: string, role: string, name: string): Promise<RoleCopied> =>
  ending<RoleCopied>(client, machine, () => duplicateRole(client, machine, role, name), ROLE_WAIT_MS, error => ({ ok: false, error }));

/** Brings a team's roles to `seats`, which removes and adds exactly the seats of `shown`: the machine refuses anything else (`changed`, or
 *  `remove_unconfirmed` when none was to leave), the state here may be some seconds old. The open tasks of those that leave go to `fallback`. */
export function askReseat(client: DaemonClient, machine: string, rig: string, seats: Record<string, number>, shown: { remove: string[]; add: string[] }, fallback?: string): Promise<OpenRigReseated> {
  const requestId = `openrig-align-${++next}`;
  let off = () => {};
  const ask = () => new Promise<OpenRigReseated>(resolve => {
    off = client.onMessage(m => { if (m.type === 'openrig.reseated' && m.requestId === requestId) resolve(m); });
    client.send({ type: 'openrig.seats', requestId, machineId: machine, rig, seats, ...shown, ...(shown.remove.length ? {} : { noRemove: true as const }), ...(fallback ? { fallback } : {}) });
  });
  return ending<OpenRigReseated>(client, machine, ask, RESEAT_WAIT_MS, error => ({ type: 'openrig.reseated', requestId, ok: false, commands: [], added: [], removed: [], error })).finally(() => off());
}
/** Whether a reseat that did not succeed may have changed the team: a refusal comes before any command, and names none. */
export const mayHaveStarted = (r: OpenRigReseated): boolean => r.error === 'uncertain' || r.commands.length > 0;
