import { randomUUID } from 'node:crypto';
import { LEDGE_GIVER, TASK_TEXT_MAX, TASK_TITLE_MAX, taskClosed, type ClientMessage, type Task } from '@ledge/protocol';
import { connect, type Client } from '../client.js';
import { presentedKey } from '../auth.js';
import { bareArgs, heldLine, IN_SESSION, refusalLine, senderOf } from './from.js';

export const TASK_USAGE = `ledge task give <nom> "<titre>" ["<détail>"]   confier un travail à une session
ledge task give ledge "<question>" "<options, recommandation>"   une décision pour l'utilisateur ; sa réponse te réveille
ledge task list [--all]                         tes tâches (tenues ou confiées), ouvertes ; --all : closes aussi
ledge task show <id>                            une tâche, son détail et son historique
ledge task take <id>                            la prendre
ledge task done <id> "<résultat>"               la terminer, avec ce qui en est sorti (la session qui l'a confiée est prévenue)
ledge task refuse <id> "<raison>"               la refuser, ou l'annuler si tu l'as confiée
ledge task pass <id> <nom> ["<note>"]     la passer à une autre session
ledge task cancel <id> ["<raison>"]             l'annuler si tu l'as confiée (la session qui la tient est prévenue)
Depuis un programme hors Ledge (script, timer) : give, list, show et cancel avec --from <programme> ;
give … --from <programme> --id <clé> : la même clé ne confie la tâche qu'une fois (reprise sans doublon).`;
const ID = /^t[0-9a-f]{6}$/;

type Op = Omit<Extract<ClientMessage, { type: 'task.cmd' }>, 'type' | 'rid' | 'by' | 'key'>;

/** The arguments of `ledge task`, or `undefined` when they do not fit its usage. */
export function taskArgs(args: string[]): Op | undefined {
  const [op, ...rest] = args;
  const id = rest[0] && ID.test(rest[0]) ? rest[0] : undefined;
  const fits = (min: number, max: number) => rest.length >= min && rest.length <= max && rest.slice(0, min).every(a => a.trim() !== '');
  switch (op) {
    case 'give': return fits(2, 3) && rest[1]!.length <= TASK_TITLE_MAX && (rest[2]?.length ?? 0) <= TASK_TEXT_MAX
      ? { op, to: rest[0]!, title: rest[1]!, ...(rest[2] ? { text: rest[2] } : {}) } : undefined;
    case 'list': return rest.length === 0 ? { op } : rest.length === 1 && rest[0] === '--all' ? { op, all: true } : undefined;
    case 'show': case 'take': return fits(1, 1) && id ? { op, task: id } : undefined;
    case 'done': return fits(2, 2) && id && rest[1]!.length <= TASK_TEXT_MAX ? { op, task: id, text: rest[1]! } : undefined;
    case 'refuse': return fits(2, 2) && id && rest[1]!.length <= TASK_TEXT_MAX ? { op, task: id, text: rest[1]! } : undefined;
    case 'cancel': return fits(1, 2) && id && (rest[1]?.length ?? 0) <= TASK_TEXT_MAX ? { op, task: id, ...(rest[1] ? { text: rest[1] } : {}) } : undefined;
    case 'pass': return fits(2, 3) && id && (rest[2]?.length ?? 0) <= TASK_TEXT_MAX ? { op, task: id, to: rest[1]!, ...(rest[2] ? { text: rest[2] } : {}) } : undefined;
    default: return undefined;
  }
}

const STATE: Record<Task['state'], string> = { open: 'à prendre', taken: 'prise', done: 'terminée', refused: 'refusée', dropped: 'abandonnée' };
const time = (iso: string) => iso.slice(0, 16).replace('T', ' ');

const DAY = 24 * 3600_000;
/** A copy's state is as fresh as the daemon read it: a minute's slack covers the way to this terminal. */
const FRESH_MS = 60_000;
/** After this, an open copy's result has most likely expired on its owner's machine (D3: 90 days). */
const LOST_MS = 90 * DAY;

/** An open copy of a task given to another machine, not heard of lately (§5.6): since when, or that its result is likely
 *  lost. Nothing for a task of this machine or a copy whose machine told its state just now. */
export function copyNews(t: Task, now = Date.now()): string | undefined {
  if (!t.ownerMachine || taskClosed(t)) return undefined;
  const seen = t.seenAt ?? t.at;
  const age = now - Date.parse(seen);
  if (age < FRESH_MS) return undefined;
  if (age > LOST_MS) return `sans nouvelles de ${t.ownerMachine.name} depuis le ${time(seen)} : résultat probablement perdu`;
  return `sans nouvelles de ${t.ownerMachine.name} depuis le ${time(seen)}`;
}

/** A task whole: its head, its detail, its result, its history. */
export function formatTask(t: Task, now = Date.now()): string {
  const news = copyNews(t, now);
  return [
    `${t.id} · ${STATE[t.state]} · de ${t.giverName} à ${t.ownerName} · ${time(t.at)}`,
    ...(news ? [news] : []),
    t.title,
    ...(t.text ? ['', t.text] : []),
    ...(t.result ? ['', `${t.state === 'done' ? 'Résultat' : 'Raison'} : ${t.result}`] : []),
    '', 'Historique :',
    ...t.log.map(l => `  ${time(l.at)} ${l.by} : ${l.what}`)
  ].join('\n');
}

/** `ledge task …` over an already-connected client, as session `by`, with the key Ledge gave it (#152: without it, it only reads). */
export async function taskOnClient(client: Client, args: string[], by: string, ms: number, key?: string, external?: string, rid?: string): Promise<{ line: string; code: number }> {
  // The hook's path: an agent in its session acts in its own name.
  if (args.includes('--from') || args.includes('--id')) return { line: IN_SESSION, code: 1 };
  const op = taskArgs(args);
  if (!op) return { line: TASK_USAGE, code: 1 };
  // Only a front gives in Ledge's name: never a session, whatever its environment says.
  if (by === LEDGE_GIVER) return { line: 'refusé : seul Ledge confie une tâche en son nom', code: 1 };
  const id = rid ?? randomUUID();
  try {
    client.send({ type: 'task.cmd', rid: id, by, ...(key ? { key } : {}), ...(external ? { external } : {}), ...(op.op === 'give' ? { seatRows: true as const } : {}), ...op });
    const r = await client.next('task.result', ms);
    if (r.reason !== undefined) return { line: refusalLine(r, by, id), code: 1 };
    // A give to an OpenRig seat: a queue row, followed with rig, not a Ledge task.
    if (r.qitem !== undefined) return { line: `ligne OpenRig ${r.qitem} : suis-la avec rig queue show ${r.qitem}`, code: 0 };
    if (r.forwarded) return { line: `tâche transmise à OpenRig pour ${op.to ?? '?'} ; son id n'est pas encore connu : Ledge te prévient seulement si elle échoue`, code: 0 };
    if (op.op === 'list') {
      const list = r.tasks ?? [];
      if (!list.length) return { line: op.all ? 'aucune tâche' : 'aucune tâche ouverte', code: 0 };
      return { line: list.map(t => { const news = copyNews(t); return `${t.id}  ${STATE[t.state].padEnd(10)} ${t.giverName} → ${t.ownerName}  ${t.title}${news ? `  (${news})` : ''}`; }).join('\n'), code: 0 };
    }
    const t = r.task!;
    // A give to another machine kept in the outbox: the copy exists here, the task there once the machine answers.
    if (op.op === 'give' && r.held) {
      const held = heldLine({ code: r.held.why === 'down' ? 'held_down' : 'held_late', args: { machine: r.held.machine } });
      return { line: external ? `tâche ${t.id}\n${held}` : `tâche ${t.id} pour ${t.ownerName}, ${held}`, code: 0 };
    }
    switch (op.op) {
      // A program reads the id on the first line alone.
      case 'give': if (external) return { line: `tâche ${t.id}\nconfiée à ${t.ownerName} : suis-la avec ledge task show ${t.id} --from ${external}`, code: 0 };
        return { line: t.owner === LEDGE_GIVER ? `décision ${t.id} posée à l'utilisateur (ledge decide) : sa réponse t'arrivera comme une tâche terminée` : `tâche ${t.id} confiée à ${t.ownerName} : elle lui arrive à son prochain moment libre`, code: 0 };
      case 'take': return { line: `tâche ${t.id} prise`, code: 0 };
      case 'done': return { line: `tâche ${t.id} terminée ; Ledge prévient ${t.giverName}`, code: 0 };
      case 'refuse': return { line: t.giver === by ? `tâche ${t.id} annulée ; Ledge prévient ${t.ownerName}` : `tâche ${t.id} refusée ; Ledge prévient ${t.giverName}`, code: 0 };
      case 'pass': return { line: `tâche ${t.id} passée à ${t.ownerName}`, code: 0 };
      case 'cancel': return { line: `tâche ${t.id} annulée ; Ledge prévient ${t.ownerName}`, code: 0 };
      default: return { line: formatTask(t), code: 0 };
    }
  } catch (e) {
    return { line: `pas de réponse de Ledge : ${(e as Error).message}`, code: 1 };
  }
}

/** `ledge task …` from a session Ledge launched (its id from the environment, as `ledge send`), or from a program with `--from`. */
export async function runTask(args: string[], opts: { port?: number; env?: NodeJS.ProcessEnv; timeoutMs?: number } = {}): Promise<{ line: string; code: number }> {
  const env = opts.env ?? process.env;
  const sender = senderOf(args, env, 'ledge task');
  if (!taskArgs('line' in sender ? bareArgs(args) : sender.args)) return { line: TASK_USAGE, code: args.length ? 1 : 0 };
  if ('line' in sender) return sender;
  const { by } = sender; const external = 'external' in sender ? sender.external : undefined; const rid = 'rid' in sender ? sender.rid : undefined;
  args = sender.args;
  const deadline = Date.now() + (opts.timeoutMs ?? sender.ms);
  const left = () => Math.max(0, deadline - Date.now());
  let client;
  try { client = await connect({ port: opts.port, timeoutMs: left() }); }
  catch { return { line: 'daemon not running (start a session with `ledge claude`, or run `ledge daemon`)', code: 1 }; }
  try { return await taskOnClient(client, args, by, left(), external ? undefined : presentedKey(env), external, rid); }
  finally { await client.close(); }
}
