import type { HumanAsk, OpenRigAction, OpenRigState, Rig, RigSeat, Session } from '@ledge/protocol';
import type { MachineState } from '@ledge/fleet';
import { ASKS_MACHINE, askMachine, isAskSeat } from '../../asks/model';
import { restingWithWork } from '../../session/background';
import { commandsOf, coordinationOf, coordinatorRig, isRunning, kernelLeft, kernelRig, listedRigs, workingSeats } from '../../openrig/model';

/** The IDE's Rigs view (docs/mockups/ledge-ide-rigs.html) as pure functions: one machine's rows, the machine menu, a confirmation. */

/** `bg` (issue #1): available, with work in the background (subagents at work, a background command). */
export type RigDot = 'perm' | 'ask' | 'work' | 'bg' | 'idle' | 'off';
/** `role`: the seat's role (its logicalId, « dev.agent »), shown beside the session's name; none when the name is already it. */
export interface SeatLine { logicalId: string; name: string; role?: string; dot: RigDot; session?: Session; ctx?: number }
/** `background` (issue #1): its seats available with work in the background. */
export interface RigLine { name: string; running: boolean; dot: RigDot; count: number; background: number; seats: SeatLine[] }
/** `kernel`: the system rig's line, the coordinator's once it receives (`coordinator` true, #163), else the kernel's. `leftKernel`: the
 *  kernel's line while it still runs beside a receiving coordinator (a half switch, `kernelLeft`). */
export interface RigsView { status: 'loading' | 'offline' | 'absent' | 'stopped' | 'running'; version?: string; kernel: RigLine | null; coordinator?: boolean; leftKernel?: RigLine; rigs: RigLine[] }

/** Worst first. */
const ORDER: readonly RigDot[] = ['perm', 'ask', 'work', 'bg', 'idle', 'off'];
const worst = (dots: readonly RigDot[]): RigDot => ORDER.find(d => dots.includes(d)) ?? 'idle';

/** A seat's dot. Joined to a Ledge session: its state (and the asks it has raised). Not joined: what OpenRig says of the seat (`activity` running → work, `stopped` → off). */
export function seatDot(session: Session | undefined, node: { activity: string; stopped?: boolean }, asks: readonly HumanAsk[] = [], machine?: string): RigDot {
  if (!session) return node.activity === 'running' ? 'work' : node.stopped ? 'off' : 'idle';
  // An ask held by another machine is another seat's, even with the same name.
  const on = machine ?? ASKS_MACHINE;
  const asking = asks.some(a => askMachine(a) === on && isAskSeat(session, a.from.seat, on));
  return session.state === 'waiting_permission' || session.state === 'error' ? 'perm'
    : session.state === 'waiting_input' || asking ? 'ask'
    : session.state === 'working' || session.state === 'starting' ? 'work' : restingWithWork(session) ? 'bg' : 'idle';
}

export function seatLine(node: RigSeat, machine: string, sessions: readonly Session[], asks: readonly HumanAsk[]): SeatLine {
  const session = sessions.find(s => isAskSeat(s, node.session, machine));
  const dot = seatDot(session, node, asks, machine);
  if (!session) return { logicalId: node.logicalId, name: node.logicalId, dot };
  return { logicalId: node.logicalId, name: session.name, ...(session.name !== node.logicalId ? { role: node.logicalId } : {}), dot, session, ...(session.context ? { ctx: Math.round(session.context.used / session.context.window * 100) } : {}) };
}

function rigLine(r: Rig, machine: string, sessions: readonly Session[], asks: readonly HumanAsk[]): RigLine {
  if (!isRunning(r)) return { name: r.name, running: false, dot: 'off', count: 0, background: 0, seats: [] };
  const seats = r.nodes.map(n => seatLine(n, machine, sessions, asks));
  // The rig's own dot is as before (a seat in the background counts as available); its count says how many are (issue #1).
  return { name: r.name, running: true, dot: worst(seats.map(s => (s.dot === 'bg' ? 'idle' : s.dot))), count: r.nodes.length, background: seats.filter(s => s.dot === 'bg').length, seats };
}

export function rigsViewOf(input: { state: OpenRigState | undefined; error?: string; machine: string; sessions: readonly Session[]; asks: readonly HumanAsk[] }): RigsView {
  const { state, error, machine, sessions, asks } = input;
  if (error) return { status: 'offline', kernel: null, rigs: [] };
  if (!state) return { status: 'loading', kernel: null, rigs: [] };
  const version = state.version ? { version: state.version } : {};
  if (!state.installed) return { status: 'absent', ...version, kernel: null, rigs: [] };
  if (state.daemon.state !== 'running') return { status: 'stopped', ...version, kernel: null, rigs: [] };
  const coordinator = coordinationOf(state).mode === 'coordinator';
  const k = coordinator ? coordinatorRig(state) : kernelRig(state);
  const left = kernelLeft(state);
  return { status: 'running', ...version, kernel: k ? rigLine(k, machine, sessions, asks) : null, ...(coordinator ? { coordinator } : {}), ...(left ? { leftKernel: rigLine(left, machine, sessions, asks) } : {}), rigs: listedRigs(state).map(r => rigLine(r, machine, sessions, asks)) };
}

export interface MachineEntry { id: string; label: string; kind: 'local' | 'ssh'; status: 'running' | 'stopped' | 'absent' | 'offline' | 'loading'; running: number }

export function machineEntries(machines: readonly MachineState[], states: ReadonlyMap<string, OpenRigState>, errors: ReadonlySet<string>): MachineEntry[] {
  return machines.map(m => {
    const base = { id: m.id, label: m.label, kind: m.ssh ? 'ssh' as const : 'local' as const };
    const st = states.get(m.id);
    if (errors.has(m.id) || !m.ready) return { ...base, status: 'offline', running: 0 };
    if (!st) return { ...base, status: 'loading', running: 0 };
    if (!st.installed) return { ...base, status: 'absent', running: 0 };
    if (st.daemon.state !== 'running') return { ...base, status: 'stopped', running: 0 };
    return { ...base, status: 'running', running: listedRigs(st).filter(isRunning).length };
  });
}

/** The saved machine when it still exists, else this computer. */
export const displayedMachine = (saved: string | null, machines: readonly MachineState[]): string =>
  saved !== null && machines.some(m => m.id === saved) ? saved : 'local';

export const powerOf = (running: boolean): readonly ('start' | 'restart' | 'stop')[] => (running ? ['restart', 'stop'] : ['start']);

/** What a stop or restart would interrupt (Ledge session names, else the seat's id) and the commands it runs. */
export function confirmOf(state: OpenRigState, action: OpenRigAction, sessions: readonly Session[], machine: string): { working: string[]; commands: string[]; restart: boolean } {
  const working = workingSeats(state, action).map(({ seat }) => sessions.find(s => isAskSeat(s, seat.session, machine))?.name ?? seat.logicalId);
  return { working, commands: commandsOf(action), restart: action.kind.endsWith('.restart') };
}

