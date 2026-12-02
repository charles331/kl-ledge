import { randomBytes } from 'node:crypto';
import { backendOf, externalLabel, externalNameOf, givenByLedge, isExternalId, type TaskRoutine, type BrainChoice, type BrainProposal, type ReportRequest, isArchived, LEDGE_GIVER, taskClosed, type ClientMessage, type ServerMessage, type Session, type Task, type TaskLogEntry } from '@ledge/protocol';
import { proposalTask } from '../brain/write.js';
import type { Store } from './store.js';
import { ambiguity, isAmbiguous, recipientNamed, type Mailbox } from './mailbox.js';
import { formatLedgeTask } from './crossSession.js';
import { keyReused } from './external.js';
import { jsonJournal, type Journal } from './journal.js';
import { log } from '../log.js';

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
}
export interface Tasks {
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
    const oldest = Date.parse(now()) - CLOSED_TTL_MS;
    const closed = [...tasks.values()].filter(taskClosed);
    for (const t of closed) if (Date.parse(t.updatedAt) < oldest) tasks.delete(t.id);
    const left = closed.filter(t => tasks.has(t.id));
    for (const t of left.slice(0, Math.max(0, left.length - CLOSED_MAX))) tasks.delete(t.id);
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
    return next;
  };
  /** The owner's pointer: what the task is, and the commands that read and close it. */
  const tellOwner = (t: Task, from: string, lead: string) => d.mailbox.notify(t.owner, formatLedgeTask({ id: t.id, from,
    text: `${lead} « ${t.title} ». Lis-la : ledge task show ${t.id} ; prends-la : ledge task take ${t.id} ; à la fin : ledge task done ${t.id} "résultat" (ou ledge task refuse ${t.id} "raison").` }), `${t.id}:${t.log.length}`);
  /** The giver's pointer: how its task ended. Ledge's own tasks are told to the fronts by `put`, never typed; a program
   *  outside Ledge has no terminal, and reads the outcome with `ledge task show`. */
  const tellGiver = (t: Task, from: string, what: string) => { if (!givenByLedge(t) && !isExternalId(t.giver)) d.mailbox.notify(t.giver, formatLedgeTask({ id: t.id, from,
    text: `Tâche « ${t.title} » ${what} (ledge task show ${t.id})` }), `${t.id}:${t.log.length}`); };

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
    // Ledge's own items (a routine's) have no session to end: they wait for the user.
    if (id === LEDGE_GIVER) continue;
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

  return { run, raise, settle, amend, all: () => [...tasks.values()].sort((a, b) => a.at.localeCompare(b.at)), close: () => { unsubscribe(); for (const timer of timers.values()) clearTimeout(timer); timers.clear(); } };
}

export function tasksJournal(path: string): TasksJournal & { flush(): Promise<void> } {
  return jsonJournal<Task[]>(path, 'tasks', raw => (Array.isArray(raw) ? raw as Task[] : undefined));
}
