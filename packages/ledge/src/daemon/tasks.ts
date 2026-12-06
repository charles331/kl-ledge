import { randomBytes } from 'node:crypto';
import { backendOf, externalLabel, externalNameOf, givenByLedge, isExternalId, PEER_TEXT, splitAddress, type GiverMachine, type OwnerMachine, type PeerDropped, type PeerTaskState, type TaskRoutine, type BrainChoice, type BrainProposal, type ReportRequest, isArchived, LEDGE_GIVER, taskClosed, type ClientMessage, type ServerMessage, type Session, type Task, type TaskLogEntry } from '@ledge/protocol';
import { proposalTask } from '../brain/write.js';
import type { Store } from './store.js';
import { ambiguity, isAmbiguous, recipientNamed, type Mailbox } from './mailbox.js';
import { formatLedgeTask } from './crossSession.js';
import { keyReused } from './external.js';
import { jsonJournal, type Journal } from './journal.js';
import { log } from '../log.js';
import { isRemoteId } from './mailbox.js';

type TaskCmd = Extract<ClientMessage, { type: 'task.cmd' }>;
type TaskResult = Extract<ServerMessage, { type: 'task.result' }>;
export type TasksJournal = Journal<Task[]>;

export interface TasksDeps {
  store: Pick<Store, 'get' | 'all' | 'onChange'>;
  /** The mailbox's own lines: each pointer is typed at its target's next free moment. */
  mailbox: Pick<Mailbox, 'notify'>;
  journal?: TasksJournal;
  /** Every change of every task, with the log entry it wrote (none for `seen`): the fronts show it (§3.7, issue #92). */
  onTask?: (t: Task, entry?: TaskLogEntry) => void;
  now?: () => string;
  /** How long a session sits idle holding tasks before Ledge reminds it of them; PARKED_MS by default. */
  parkedMs?: number;
  /** Writes the user's notes once a brain proposal is answered (brain spec §3.6): what its proposer is told. */
  brain?: (p: BrainProposal, answer: string | BrainChoice, by: string, at: string) => string;
  /** The other machines' side (spec 2026-12-02-cross-machine-sessions §5.6), set once the hub exists: a change made here to
   *  a task given from another machine goes back there, and a copy's cancel goes to its owner's machine. */
  wire?: { current?: TaskWire };
}
export interface TaskWire {
  change(t: Task, entry: TaskLogEntry): void;
  cancel(copy: Task, by: Pick<Session, 'id' | 'name'>, reason?: string): void;
}
/** A task given here from another machine: its giver there (`remote:<daemonId>:<sid>`, `PC:Nova`), whom it goes to here. */
export interface ReceivedTask { giver: string; giverName: string; giverMachine: GiverMachine; to: string; title: string; text?: string }
/** A change the owner's machine sent for a copy: its state, its owner's name there, the log line written. */
export interface CopyChange { task: string; state: Task['state']; ownerName: string; ownerId?: string; result?: string; entry: TaskLogEntry }
/** The other machines' side of the tasks (§5.6): the owner's machine for a task given from another one, and the giver's
 *  copy of a task given to another one. */
export interface RemoteTasks {
  receive(g: ReceivedTask): { task: Task } | { reason: string };
  /** The giver's copy of a give to another machine, made before it leaves; the same program key gives the same copy. */
  copy(c: { giver: Pick<Session, 'id' | 'name'>; key?: string; title: string; text?: string; ownerName: string; ownerMachine: OwnerMachine }): Task;
  /** The owner's machine took the give: who holds it there. */
  copyTaken(id: string, owner: { id: string; name: string }): Task | undefined;
  /** It refused the give: the copy closes, and its giver is told when `tell`. */
  copyRefused(id: string, reason: string, tell: boolean): Task | undefined;
  /** A change from the owner's machine on `link`, for a copy given there; undefined when no such copy was given there. */
  applyChange(link: string, c: CopyChange): Task | undefined;
  /** The copies still open that went by `link`: what a resync asks. */
  openCopies(link: string): string[];
  /** The owner's machine no longer has it (past its 90 days), or the give never left (`why`): the copy closes, dropped,
   *  its giver told. */
  lost(link: string, id: string, why?: string, code?: PeerDropped['code'], days?: number): Task | undefined;
  get(id: string): Task | undefined;
  /** The owner's machine answered on `link`: the copies' state is fresh now. */
  seen(link: string): void;
  /** On the owner's machine: the tasks a giver's machine asks about, by its copies' ids. */
  statesFor(daemonId: string, ids: string[]): { tasks: PeerTaskState[]; unknown: string[] };
  /** On the owner's machine: the giver cancels; `closed` when the task had already ended, `unknown` when it is not here. */
  cancelFrom(daemonId: string, copy: string, byName: string, reason?: string): 'ok' | 'closed' | 'unknown';
  /** A task that links `local` here and `remote` on that machine (D4: a contact for as long as it exists). */
  contact(link: string, daemonId: string | undefined, local: string, remote: { name: string; id?: string }): Task | undefined;
}
export interface Tasks extends RemoteTasks {
  run(cmd: TaskCmd): TaskResult; all(): Task[];
  /** An item of « À toi » the daemon itself raises (a routine's activation request or failure): Ledge's, to Ledge, open. */
  raise(item: { title: string; text?: string; routine: TaskRoutine }): Task;
  /** Closes such an item once it is answered or moot, with what came of it; undefined when it is not open. */
  settle(id: string, result: string): Task | undefined;
  /** Rewords such an item while it is open (a routine joins a session's waiting request); undefined when it is not open. */
  amend(id: string, item: { title: string; text?: string; routine: TaskRoutine }): Task | undefined;
  close(): void;
}

/** Closed tasks kept for `list --all` and `show`: a week, 300 at most. */
const CLOSED_TTL_MS = 7 * 24 * 3600 * 1000;
const CLOSED_MAX = 300;
/** D3: a closed task given from another machine is kept 90 days, so a giver's machine off for weeks still learns its result
 *  at its next link (§5.6); 1000 at most, apart from the local ones. */
const REMOTE_CLOSED_TTL_MS = 90 * 24 * 3600 * 1000;
const REMOTE_CLOSED_MAX = 1000;
/** The part of an address after its machine (`Nova` of `PC:Nova`). */
const nameIn = (address: string): string => splitAddress(address)?.name ?? address;
/** A session idle this long with tasks it holds is « parked » (OpenRig's word): Ledge reminds it once per set of tasks. */
export const PARKED_MS = 15 * 60_000;
/** How much of a result or a reason the giver's pointer (and the sender's card) quotes. */
const QUOTE = 200;
export const quote = (s: string) => { const flat = s.trim().replace(/\s+/g, ' '); return flat.length > QUOTE ? `${flat.slice(0, QUOTE)}…` : flat; };

/** An agent's report as the user reads it in « À toi » (issue #9): its kind and title, its detail and where it comes from. */
export function reportTask(r: ReportRequest): { title: string; text: string } {
  const from = [r.session && `session ${r.session}`, r.project && `projet ${r.project}`].filter(Boolean).join(' · ');
  return { title: `${r.kind === 'bug' ? 'Bug' : 'Idée'} : ${r.title}`, text: from ? `${r.detail}\n\n(${from})` : r.detail };
}

/** What a program outside Ledge may do with tasks: give one, follow its own, withdraw it. */
const EXTERNAL_OPS: ReadonlySet<string> = new Set(['give', 'list', 'show', 'cancel']);

/** A session Ledge launched and can type into, live. */
const reachable = (s: Session | undefined): boolean =>
  !!s && s.source === 'launcher' && s.state !== 'exited' && !isArchived(s) && (!!s.tmuxSession || backendOf(s) === 'omp-rpc');

/**
 * Tasks between sessions (spec 2026-10-25 session tasks): given to a live session, taken, passed and closed by their
 * owner, each change the other side must know typed to it as a one-line `<ledge-task>` pointer. An owner that ends with
 * an open task drops it, and the giver is told. With a journal, tasks outlive the daemon.
 */
export function createTasks(d: TasksDeps): Tasks {
  const now = d.now ?? (() => new Date().toISOString());
  const tasks = new Map<string, Task>();
  for (const t of d.journal?.load() ?? []) tasks.set(t.id, t);

  const save = () => {
    const at = Date.parse(now());
    for (const [ttl, max, remote] of [[CLOSED_TTL_MS, CLOSED_MAX, false], [REMOTE_CLOSED_TTL_MS, REMOTE_CLOSED_MAX, true]] as const) {
      const closed = [...tasks.values()].filter(t => taskClosed(t) && !!t.giverMachine === remote);
      for (const t of closed) if (Date.parse(t.updatedAt) < at - ttl) tasks.delete(t.id);
      const left = closed.filter(t => tasks.has(t.id));
      for (const t of left.slice(0, Math.max(0, left.length - max))) tasks.delete(t.id);
    }
    d.journal?.save([...tasks.values()]);
  };
  const newId = (): string => { for (;;) { const id = `t${randomBytes(3).toString('hex')}`; if (!tasks.has(id)) return id; } };
  const live = (s: Session) => s.state !== 'exited' && !isArchived(s);
  /** The session `to` names: a session id (the chat's cards), or a Ledge name two live sessions do not share. */
  const target = (to: string): Session | string => {
    const found = recipientNamed(d.store, to);
    if (isAmbiguous(found)) return ambiguity(to, found.ambiguous);
    return found && live(found) ? found : `aucune session Ledge nommée ${to}`;
  };
  /** Who handed the task to whom: two sessions (or Ledge), as ids and as their names then. */
  const sides = (op: 'give' | 'pass' | 'done' | 'refuse' | 'cancel', from: Pick<Session, 'id' | 'name'>, to: Pick<Session, 'id' | 'name'>) =>
    ({ op, from: from.id, to: to.id, fromName: from.name, toName: to.name });
  const giverOf = (t: Task) => ({ id: t.giver, name: t.giverName });
  const ownerOf = (t: Task) => ({ id: t.owner, name: t.ownerName });
  type Transmission = Pick<TaskLogEntry, 'op' | 'from' | 'to' | 'fromName' | 'toName' | 'note'>;
  const put = (t: Task, by: string, what: string, tr: Transmission = {}): Task => {
    const entry: TaskLogEntry = { at: now(), by, what, ...tr };
    const next = { ...t, updatedAt: entry.at, log: [...t.log, entry] };
    tasks.set(t.id, next); save();
    d.onTask?.(next, entry);
    // Given from another machine: the change goes back there, its giver is not typed to here.
    if (next.giverMachine) d.wire?.current?.change(next, entry);
    return next;
  };
  /** The owner's pointer: what the task is, and the commands that read and close it. */
  const tellOwner = (t: Task, from: string, lead: string) => d.mailbox.notify(t.owner, formatLedgeTask({ id: t.id, from,
    text: `${lead} « ${t.title} ». Lis-la : ledge task show ${t.id} ; prends-la : ledge task take ${t.id} ; à la fin : ledge task done ${t.id} "résultat" (ou ledge task refuse ${t.id} "raison").` }), `${t.id}:${t.log.length}`);
  /** The giver's pointer: how its task ended. Ledge's own tasks are told to the fronts by `put`, never typed; a program
   *  outside Ledge has no terminal, and reads the outcome with `ledge task show`. */
  const tellGiver = (t: Task, from: string, what: string, dropped?: PeerDropped) => { if (!givenByLedge(t) && !isExternalId(t.giver) && !isRemoteId(t.giver)) d.mailbox.notify(t.giver, formatLedgeTask({ id: t.id, from,
    text: `Tâche « ${t.title} » ${what} (ledge task show ${t.id})`, ...(dropped ? { dropped } : {}) }), `${t.id}:${t.log.length}`); };

  /** An owner that ends, or is removed, drops its open tasks: its giver can give them again. A decision it asked the user drops too. */
  const dropFor = (id: string) => {
    for (const t of [...tasks.values()]) {
      if (taskClosed(t)) continue;
      if (t.owner === LEDGE_GIVER && t.giver === id) { put({ ...t, state: 'dropped' }, 'Ledge', `${t.giverName} s'est terminée avant la réponse`, { op: 'drop' }); continue; }
      if (t.owner !== id) continue;
      const dropped = put({ ...t, state: 'dropped' }, 'Ledge', `${t.ownerName} s'est terminée sans la finir`, { op: 'drop' });
      log(`task ${t.id} dropped: ${t.ownerName} ended`);
      tellGiver(dropped, 'Ledge', `abandonnée : ${t.ownerName} s'est terminée sans la finir`);
    }
  };
  // What the last daemon left: an owner that ended meanwhile drops its tasks now.
  // A decision's owner is the user (Ledge): it waits for its asker instead.
  for (const id of new Set([...tasks.values()].filter(t => !taskClosed(t)).map(t => (t.owner === LEDGE_GIVER ? t.giver : t.owner)))) {
    // Ledge's own items (a routine's) have no session to end: they wait for the user. A copy's owner is on another machine.
    if (id === LEDGE_GIVER || isRemoteId(id)) continue;
    const s = d.store.get(id);
    if (!s || s.state === 'exited') dropFor(id);
  }

  // Parked: a session idle with tasks it holds. Reminded once per set of tasks, so a session waiting on others is not woken each time it rests.
  const parkedMs = d.parkedMs ?? PARKED_MS;
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const remindedFor = new Map<string, string>();
  const heldBy = (id: string) => [...tasks.values()].filter(t => t.owner === id && !taskClosed(t));
  const setOf = (held: Task[]) => held.map(t => t.id).sort().join(',');
  const unpark = (id: string) => { const timer = timers.get(id); if (timer) { clearTimeout(timer); timers.delete(id); } };
  const park = (id: string) => {
    const s = d.store.get(id);
    if (!s || s.state !== 'idle' || timers.has(id) || !reachable(s)) return;
    const held = heldBy(id);
    if (!held.length || remindedFor.get(id) === setOf(held)) return;
    timers.set(id, setTimeout(() => {
      timers.delete(id);
      const now_ = heldBy(id);
      if (d.store.get(id)?.state !== 'idle' || !now_.length || remindedFor.get(id) === setOf(now_)) return;
      remindedFor.set(id, setOf(now_));
      const list = now_.map(t => `${t.id} « ${t.title} » (${t.state === 'open' ? 'à prendre' : 'prise'})`).join(', ');
      d.mailbox.notify(id, formatLedgeTask({ id: now_[0]!.id, from: 'Ledge', text: `Tu es au repos et tu tiens encore ${list}. Prends ce qui est à prendre, termine (ledge task done <id> "<résultat>"), passe (ledge task pass) ou refuse ce que tu ne feras pas ; si tu attends quelqu'un, ne fais rien.` }), `park:${id}:${setOf(now_)}`);
    }, parkedMs));
  };
  for (const s of d.store.all()) park(s.id);
  const unsubscribe = d.store.onChange(c => {
    if (c.type === 'recents') return;
    if (c.type === 'removed') { unpark(c.id); return dropFor(c.id); }
    if (c.session.state === 'exited') { unpark(c.session.id); return dropFor(c.session.id); }
    if (c.session.state === 'idle') park(c.session.id); else unpark(c.session.id);
  });

  function run(cmd: TaskCmd): TaskResult {
    const refuse = (reason: string): TaskResult => ({ type: 'task.result', rid: cmd.rid, reason });
    const ok = (task: Task): TaskResult => ({ type: 'task.result', rid: cmd.rid, task });
    // Ledge (the user, through a front) gives as `ledge`; a session gives as itself.
    const ledge = cmd.by === LEDGE_GIVER;
    // A program outside Ledge (`--from`, checked by the server) gives, follows and withdraws in its own name; it holds nothing.
    const program = externalNameOf(cmd.by);
    if (program !== undefined && !EXTERNAL_OPS.has(cmd.op)) return refuse('un programme hors Ledge confie, suit ou annule ; il ne tient pas de tâche');
    const me: Pick<Session, 'id' | 'name'> | undefined = ledge ? { id: LEDGE_GIVER, name: 'Ledge' } : program !== undefined ? { id: cmd.by, name: externalLabel(program) } : d.store.get(cmd.by);
    if (!me) return refuse('session inconnue');
    if (cmd.op === 'list') {
      // Ledge sees every task (the fronts show the sessions' too, issue #92); a session its own.
      const mine = [...tasks.values()].filter(t => (ledge || t.owner === me.id || t.giver === me.id) && (cmd.all || !taskClosed(t)));
      return { type: 'task.result', rid: cmd.rid, tasks: mine.sort((a, b) => a.at.localeCompare(b.at)) };
    }
    if (cmd.op === 'give') {
      if (!cmd.to || (!cmd.title && !cmd.brain && !cmd.report)) return refuse('il faut un destinataire et un titre');
      if ((cmd.brain || cmd.report) && cmd.to.trim().toLowerCase() !== LEDGE_GIVER) return refuse('une proposition de note ou un signalement va à Ledge');
      // A decision for the user: Ledge holds it, nobody is typed to, the fronts show it; its answer (done) wakes the asker.
      if (cmd.to.trim().toLowerCase() === LEDGE_GIVER) {
        if (ledge) return refuse('tu ne peux pas te confier une tâche');
        // The user's decisions come from the agents and Ledge's fronts only.
        if (program !== undefined) return refuse("un programme hors Ledge n'écrit pas à l'utilisateur");
        const at = now();
        // A proposal about the user's notes: its title and detail are the daemon's, so the user reads what « oui » writes.
        const asked = cmd.brain ? proposalTask(cmd.brain) : cmd.report ? reportTask(cmd.report) : { title: cmd.title!.trim(), text: cmd.text?.trim() };
        const task: Task = { id: newId(), title: asked.title, ...(asked.text ? { text: asked.text } : {}), giver: me.id, giverName: me.name,
          owner: LEDGE_GIVER, ownerName: 'Ledge', state: 'open', at, updatedAt: at,
          log: [{ at, by: me.name, what: 'confiée à Ledge (décision)', ...sides('give', me, { id: LEDGE_GIVER, name: 'Ledge' }) }], ...(cmd.brain ? { brain: cmd.brain } : {}), ...(cmd.report ? { report: cmd.report } : {}) };
        tasks.set(task.id, task); save();
        d.onTask?.(task, task.log[0]);
        return ok(task);
      }
      // A program's give resent with the same key (`--id`): the task it made, never a second one. Another recipient, title
      // or detail under that key is another send: refused, the first stands.
      const key = program !== undefined && cmd.rid.startsWith(`${cmd.by}:`) ? cmd.rid : undefined;
      const made = key ? [...tasks.values()].find(x => x.giver === me.id && x.key === key) : undefined;
      const t = target(cmd.to);
      if (made) {
        // The recipient it was first given to: the same session when the address resolves, else the same address (an id or a
        // name it had then), so a retry still finds its task once that session is gone, and another address is refused.
        const first = made.log.find(e => e.op === 'give');
        const addressed = (cmd.to ?? '').trim().toLowerCase();
        const sameTo = typeof t === 'string' ? !!first && [first.to, first.toName].some(a => a?.toLowerCase() === addressed) : t.id === (first?.to ?? made.owner);
        const same = sameTo && made.title === cmd.title?.trim() && (made.text ?? '') === (cmd.text?.trim() ?? '');
        return same ? ok(made) : { type: 'task.result', rid: cmd.rid, ...keyReused(cmd.by, cmd.rid) };
      }
      if (typeof t === 'string') return refuse(t);
      if (!cmd.title) return refuse('il faut un titre');
      if (t.id === me.id) return refuse('tu ne peux pas te confier une tâche');
      if (!reachable(t)) return refuse(`${t.name} n'a pas été lancée par Ledge : impossible de lui confier une tâche`);
      const at = now();
      const task: Task = { id: newId(), title: cmd.title.trim(), ...(cmd.text?.trim() ? { text: cmd.text.trim() } : {}), ...(key ? { key } : {}), giver: me.id, giverName: me.name,
        owner: t.id, ownerName: t.name, state: 'open', at, updatedAt: at,
        log: [{ at, by: me.name, what: `confiée à ${t.name}`, ...sides('give', me, t) }] };
      tasks.set(task.id, task); save();
      d.onTask?.(task, task.log[0]);
      tellOwner(task, me.name, `Tâche de ${me.name} :`);
      park(t.id);
      return ok(task);
    }
    if (!cmd.task) return refuse("il faut l'id de la tâche");
    const t = tasks.get(cmd.task);
    if (!t) return refuse(`aucune tâche ${cmd.task}`);
    // A copy of a task given to another machine: read here, cancelled by its giver; the rest happens on its owner's machine.
    if (t.ownerMachine && !taskClosed(t) && (cmd.op === 'cancel' || (cmd.op === 'refuse' && t.giver === me.id))) {
      if (t.giver !== me.id && !ledge) return refuse(`seul celui qui l'a confiée (${t.giverName}) peut l'annuler`);
      const reason = cmd.text?.trim();
      if (cmd.op === 'refuse' && !reason) return refuse('il faut une raison');
      const cancelled = put({ ...t, state: 'refused', ...(reason ? { result: reason } : {}) }, me.name, `annulée${reason ? ` : ${reason}` : ''}`, sides('cancel', giverOf(t), ownerOf(t)));
      d.wire?.current?.cancel(cancelled, me, reason);
      return ok(cancelled);
    }
    if (cmd.op === 'pass' && (t.ownerMachine || (cmd.to && splitAddress(cmd.to) && splitAddress(cmd.to)!.machine.toLowerCase() !== 'local'))) return refuse(PEER_TEXT.task_pass_remote.fr());
    const owner = t.owner === me.id; const giver = t.giver === me.id;
    // Ledge reads any task: it follows the tasks the sessions gave each other too.
    if (cmd.op === 'show') return owner || giver || ledge ? ok(t) : refuse(`la tâche ${t.id} n'est ni à toi ni de toi`);
    if (cmd.op === 'seen') {
      if (!ledge || !giver) return refuse('seul Ledge range ses propres tâches');
      if (!taskClosed(t)) return refuse(`la tâche ${t.id} est encore ouverte`);
      if (t.seen) return ok(t);
      const seen = { ...t, seen: true }; tasks.set(t.id, seen); save(); d.onTask?.(seen);
      return ok(seen);
    }
    if (taskClosed(t)) return refuse(`la tâche ${t.id} est déjà close (${t.state})`);
    switch (cmd.op) {
      case 'take':
        if (!owner) return refuse(`la tâche ${t.id} est à ${t.ownerName}, pas à toi`);
        return ok(t.state === 'taken' ? t : put({ ...t, state: 'taken' }, me.name, 'prise', { op: 'take' }));
      case 'done': {
        if (!owner) return refuse(`seule la session qui la tient (${t.ownerName}) peut la terminer`);
        // A routine's item is answered by its own buttons (routine.cmd): closing it here would leave its routine waiting with no item.
        if (t.routine) return refuse(t.routine.kind === 'approve' ? `réponds avec ledge routine approve|refuse ${t.routine.id}` : `relance avec ledge routine run ${t.routine.id}, ou supprime la routine`);
        const result = cmd.text?.trim();
        // OpenRig's closure reason: a giver must learn what came of its task.
        if (!result) return refuse('il faut un résultat : ledge task done <id> "<ce qui est fait, où, tests>"');
        // The user answered a proposal about the notes: written (or not) now, and its proposer is told what came of it.
        const written = t.brain && d.brain ? d.brain(t.brain, ledge && cmd.choice ? cmd.choice : result, t.giverName, now()) : undefined;
        const done = put({ ...t, state: 'done', result: written ?? result }, me.name, `terminée : ${result}`, sides('done', ownerOf(t), giverOf(t)));
        tellGiver(done, me.name, `terminée par ${me.name} : ${quote(written ?? result)}`);
        return ok(done);
      }
      case 'refuse': {
        if (!owner && !giver) return refuse(`la tâche ${t.id} n'est ni à toi ni de toi`);
        const reason = cmd.text?.trim();
        if (!reason) return refuse('il faut une raison');
        const refused = put({ ...t, state: 'refused', result: reason }, me.name, `${owner ? 'refusée' : 'annulée'} : ${reason}`,
          owner ? sides('refuse', ownerOf(t), giverOf(t)) : sides('cancel', giverOf(t), ownerOf(t)));
        // The other side is told: the giver when its owner refuses, the owner when its giver cancels.
        if (owner) tellGiver(refused, me.name, `refusée par ${me.name} : ${quote(reason)}`);
        if (giver && !owner && t.owner !== LEDGE_GIVER) d.mailbox.notify(t.owner, formatLedgeTask({ id: t.id, from: me.name, text: `Tâche « ${t.title} » annulée par ${me.name} : ${quote(reason)}. Arrête d'y travailler.` }), `${t.id}:${refused.log.length}`);
        return ok(refused);
      }
      case 'cancel': {
        // Its giver, or Ledge for any task (the user is the operator, action registry spec §6.3): closed as a giver's refusal is.
        if (!giver && !ledge) return refuse(`seul celui qui l'a confiée (${t.giverName}) peut l'annuler`);
        const reason = cmd.text?.trim();
        // Handed back from its giver to its owner, whoever cancels it: `by` keeps who did (as for a pass by Ledge).
        const cancelled = put({ ...t, state: 'refused', ...(reason ? { result: reason } : {}) }, me.name, `annulée${reason ? ` : ${reason}` : ''}`,
          sides('cancel', giverOf(t), ownerOf(t)));
        // A decision put to the user has nobody typing it: Ledge is not a session.
        if (t.owner !== LEDGE_GIVER) d.mailbox.notify(t.owner, formatLedgeTask({ id: t.id, from: me.name, text: `Tâche « ${t.title} » annulée par ${me.name}${reason ? ` : ${quote(reason)}` : ''}. Arrête d'y travailler.` }), `${t.id}:${cancelled.log.length}`);
        // A task a session gave another, cancelled by Ledge: its giver learns it too.
        if (!giver) tellGiver(cancelled, me.name, `annulée par ${me.name}${reason ? ` : ${quote(reason)}` : ''}`);
        return ok(cancelled);
      }
      case 'pass': {
        // Its giver too (moving work between sessions), without the cancel-and-give-again that loses its history; and Ledge.
        if (!owner && !giver && !ledge) return refuse(`seule la session qui la tient (${t.ownerName}) ou celle qui l'a confiée (${t.giverName}) peut la passer`);
        if (!cmd.to) return refuse('il faut le nom de la session à qui la passer');
        const next = target(cmd.to);
        if (typeof next === 'string') return refuse(next);
        if (next.id === t.owner) return refuse(owner ? 'elle est déjà à toi' : `elle est déjà à ${t.ownerName}`);
        if (!reachable(next)) return refuse(`${next.name} n'a pas été lancée par Ledge : impossible de lui passer une tâche`);
        const note = cmd.text?.trim();
        // The giver stays: a task Ledge gave still comes back to Ledge, however it was passed on (§3.7).
        const passed = put({ ...t, owner: next.id, ownerName: next.name, state: 'open' }, me.name, `passée à ${next.name}${note ? ` : ${note}` : ''}`,
          { ...sides('pass', ownerOf(t), next), ...(note ? { note } : {}) });
        tellOwner(passed, me.name, `Tâche passée par ${me.name}${note ? ` (${quote(note)})` : ''}, confiée par ${t.giverName} :`);
        park(next.id);
        // Passed over its owner's head (by its giver or by Ledge): the one who held it stops.
        if (!owner) d.mailbox.notify(t.owner, formatLedgeTask({ id: t.id, from: me.name, text: `Tâche « ${t.title} » passée à ${next.name} par ${me.name}. Arrête d'y travailler.` }), `${t.id}:${passed.log.length}:from`);
        return ok(passed);
      }
    }
    return refuse('opération inconnue');
  }

  const ledgeSide = { id: LEDGE_GIVER, name: 'Ledge' };
  function raise(item: { title: string; text?: string; routine: TaskRoutine }): Task {
    const at = now();
    const task: Task = { id: newId(), title: item.title, ...(item.text ? { text: item.text } : {}), giver: LEDGE_GIVER, giverName: 'Ledge',
      owner: LEDGE_GIVER, ownerName: 'Ledge', state: 'open', at, updatedAt: at, routine: item.routine,
      log: [{ at, by: 'Ledge', what: 'confiée à Ledge (décision)', ...sides('give', ledgeSide, ledgeSide) }] };
    tasks.set(task.id, task); save();
    d.onTask?.(task, task.log[0]);
    return task;
  }
  function settle(id: string, result: string): Task | undefined {
    const t = tasks.get(id);
    if (!t || taskClosed(t)) return undefined;
    return put({ ...t, state: 'done', result }, 'Ledge', `terminée : ${result}`, sides('done', ledgeSide, ledgeSide));
  }

  function amend(id: string, item: { title: string; text?: string; routine: TaskRoutine }): Task | undefined {
    const t = tasks.get(id);
    if (!t || taskClosed(t)) return undefined;
    const { text: _t, ...rest } = t;
    const next: Task = { ...rest, title: item.title, ...(item.text ? { text: item.text } : {}), routine: item.routine, updatedAt: now() };
    tasks.set(id, next); save();
    d.onTask?.(next);
    return next;
  }

  // The other machines' side (§5.6).
  const copiesOf = (link: string) => [...tasks.values()].filter(t => t.ownerMachine?.link === link);
  /** What the giver is told of a change its copy received, as for a local one; nothing for a take, a pass or its own cancel. */
  const tellCopy = (t: Task, c: { state: Task['state']; result?: string; entry: TaskLogEntry }, from: string) => {
    if (c.state === 'done') tellGiver(t, from, `terminée par ${from} : ${quote(c.result ?? '')}`);
    else if (c.state === 'refused' && c.entry.op === 'refuse') tellGiver(t, from, `refusée par ${from} : ${quote(c.result ?? '')}`);
    else if (c.state === 'dropped') tellGiver(t, from, `abandonnée : ${c.entry.what}`);
    else if (c.state === 'refused' && c.entry.op === 'cancel' && c.entry.by !== t.giverName) tellGiver(t, from, `annulée par ${from}${c.result ? ` : ${quote(c.result)}` : ''}`);
  };
  const keep = (next: Task, entry?: TaskLogEntry): Task => { tasks.set(next.id, next); save(); d.onTask?.(next, entry); return next; };
  const remote: RemoteTasks = {
    receive(g) {
      const t = target(g.to);
      if (typeof t === 'string') return { reason: t };
      if (!reachable(t)) return { reason: `${t.name} n'a pas été lancée par Ledge : impossible de lui confier une tâche` };
      const at = now(); const giver = { id: g.giver, name: g.giverName };
      const task: Task = { id: newId(), title: g.title.trim(), ...(g.text?.trim() ? { text: g.text.trim() } : {}), giver: g.giver, giverName: g.giverName,
        owner: t.id, ownerName: t.name, state: 'open', at, updatedAt: at, giverMachine: g.giverMachine,
        log: [{ at, by: g.giverName, what: `confiée à ${t.name}`, ...sides('give', giver, t) }] };
      keep(task, task.log[0]);
      tellOwner(task, g.giverName, `Tâche de ${g.giverName} :`);
      park(t.id);
      return { task };
    },
    copy(c) {
      const made = c.key ? [...tasks.values()].find(x => x.giver === c.giver.id && x.key === c.key) : undefined;
      if (made) return made;
      const at = now(); const owner = { id: `remote:${c.ownerMachine.link}:${nameIn(c.ownerName)}`, name: c.ownerName };
      const task: Task = { id: newId(), title: c.title.trim(), ...(c.text?.trim() ? { text: c.text.trim() } : {}), ...(c.key ? { key: c.key } : {}),
        giver: c.giver.id, giverName: c.giver.name, owner: owner.id, ownerName: owner.name, state: 'open', at, updatedAt: at, ownerMachine: c.ownerMachine,
        log: [{ at, by: c.giver.name, what: `confiée à ${c.ownerName}`, ...sides('give', c.giver, owner) }] };
      return keep(task, task.log[0]);
    },
    copyTaken(id, owner) {
      const t = tasks.get(id);
      if (!t?.ownerMachine) return undefined;
      // A change from there may come before the give's ack (the ack waits for the disk, a change does not): its owner is the
      // later one, so the ack only names the owner of a copy nothing changed yet.
      if (t.log.slice(1).some(e => e.by !== t.giverName)) return keep({ ...t, seenAt: now() });
      return keep({ ...t, owner: `remote:${t.ownerMachine.link}:${owner.id}`, ownerName: `${t.ownerMachine.name}:${owner.name}`, seenAt: now() });
    },
    copyRefused(id, reason, tell) {
      const t = tasks.get(id);
      if (!t?.ownerMachine || taskClosed(t)) return undefined;
      const refused = put({ ...t, state: 'refused', result: reason, seenAt: now() }, t.ownerMachine.name, `refusée : ${reason}`, sides('refuse', ownerOf(t), giverOf(t)));
      if (tell) tellGiver(refused, t.ownerName, `refusée : ${quote(reason)}`);
      return refused;
    },
    applyChange(link, c) {
      const t = tasks.get(c.task);
      if (!t?.ownerMachine || t.ownerMachine.link !== link) return undefined;
      const ownerName = `${t.ownerMachine.name}:${c.ownerName}`;
      // Who holds it there, by id (a pass there changes it): the contact back to its giver is checked by that id (D4).
      const owner = c.ownerId ? `remote:${link}:${c.ownerId}` : t.owner;
      // The owner's machine holds the task: its state wins over this copy's, a cancel sent from here included.
      const entry: TaskLogEntry = { ...c.entry, by: c.entry.by === c.ownerName ? ownerName : c.entry.by };
      // The same change again (its item resent, or a resync after it): nothing new.
      if (t.log.some(e => e.at === entry.at && e.what === entry.what) && t.state === c.state && t.owner === owner) return { ...t, seenAt: now() };
      const next = keep({ ...t, state: c.state, owner, ownerName, ...(c.result !== undefined ? { result: c.result } : {}), seenAt: now(), updatedAt: entry.at, log: [...t.log, entry].slice(-200) }, entry);
      if (t.state !== c.state) tellCopy(next, c, ownerName);
      return next;
    },
    openCopies: link => copiesOf(link).filter(t => !taskClosed(t)).map(t => t.id),
    get: id => tasks.get(id),
    lost(link, id, given, code = 'task_expired', days) {
      const t = tasks.get(id);
      if (!t?.ownerMachine || t.ownerMachine.link !== link || taskClosed(t)) return undefined;
      const why = given ?? PEER_TEXT.task_expired.fr({ machine: t.ownerMachine.name });
      const dropped = put({ ...t, state: 'dropped', seenAt: now() }, 'Ledge', why, { op: 'drop' });
      // Why, for the fronts to say in their language (lot 3): the notice's code, the address it went to and its machine.
      tellGiver(dropped, 'Ledge', `abandonnée : ${why}`, { code, address: t.ownerName, machine: t.ownerMachine.name, ...(days ? { days } : {}) });
      return dropped;
    },
    seen(link) { const at = now(); for (const t of copiesOf(link)) if (!taskClosed(t)) tasks.set(t.id, { ...t, seenAt: at }); save(); },
    statesFor(daemonId, ids) {
      const here = [...tasks.values()].filter(t => t.giverMachine?.daemonId === daemonId && ids.includes(t.giverMachine.task));
      const known = new Set(here.map(t => t.giverMachine!.task));
      return { tasks: here.map(t => ({ task: t.giverMachine!.task, state: t.state, ownerName: t.ownerName, ownerId: t.owner, ...(t.result !== undefined ? { result: t.result } : {}), log: t.log.slice(-200) })),
        unknown: ids.filter(i => !known.has(i)) };
    },
    cancelFrom(daemonId, copy, byName, reason) {
      const t = [...tasks.values()].find(x => x.giverMachine?.daemonId === daemonId && x.giverMachine.task === copy);
      if (!t) return 'unknown';
      if (taskClosed(t)) return 'closed';
      const cancelled = put({ ...t, state: 'refused', ...(reason ? { result: reason } : {}) }, byName, `annulée${reason ? ` : ${reason}` : ''}`, sides('cancel', giverOf(t), ownerOf(t)));
      d.mailbox.notify(t.owner, formatLedgeTask({ id: t.id, from: byName, text: `Tâche « ${t.title} » annulée par ${byName}${reason ? ` : ${quote(reason)}` : ''}. Arrête d'y travailler.` }), `${t.id}:${cancelled.log.length}`);
      return 'ok';
    },
    contact(link, daemonId, local, other) {
      const named = (address: string, id: string) => (other.id ? id.endsWith(`:${other.id}`) : nameIn(address) === other.name);
      return [...tasks.values()].find(t =>
        (daemonId !== undefined && t.giverMachine?.daemonId === daemonId && t.owner === local && named(t.giverName, t.giver)) ||
        (t.ownerMachine?.link === link && t.giver === local && named(t.ownerName, t.owner)));
    }
  };

  return { ...remote, run, raise, settle, amend, all: () => [...tasks.values()].sort((a, b) => a.at.localeCompare(b.at)), close: () => { unsubscribe(); for (const timer of timers.values()) clearTimeout(timer); timers.clear(); } };
}

export function tasksJournal(path: string): TasksJournal & { flush(): Promise<void> } {
  return jsonJournal<Task[]>(path, 'tasks', raw => (Array.isArray(raw) ? raw as Task[] : undefined));
}
