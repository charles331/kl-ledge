import { roleOf } from '@ledge/protocol';
import type { OpenRigLaunched, OpenRigState, Rig, RigChoice, RigPolicy, RigSeat, RigSeatPermission, RoleSummary, Session, SpecCheck, SpecDetail, SpecEntry, SpecGroup } from '@ledge/protocol';
import { builtinOf, isRunning } from '../../../openrig/model';
import { tilde } from '../../../openrig/roles/model';

/** « OpenRig › Spécifications » as pure functions (#164): the list, a spec beside the team that runs from it, what a check said.
 *  What is not known is never a gap, and never a success. */

// ── The list ──

export const SPEC_GROUPS: readonly SpecGroup[] = ['repo', 'user', 'ledge', 'builtin', 'agent'];

/** The groups that have specs, in the mockup's order, each by name. */
export function groupSpecs(specs: readonly SpecEntry[]): { group: SpecGroup; specs: SpecEntry[] }[] {
  return SPEC_GROUPS.map(group => ({ group, specs: specs.filter(s => s.group === group).sort((a, b) => a.name.localeCompare(b.name) || a.path.localeCompare(b.path)) })).filter(g => g.specs.length > 0);
}

const fileOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1);
const dirOf = (path: string): string => path.slice(0, path.lastIndexOf('/')) || '/';

/** Where a spec lives: its folder when its file is that folder's `rig.yaml`, else the file. */
export const sourceDir = (path: string): string => tilde(/^rig\.ya?ml$/.test(fileOf(path)) ? dirOf(path) : path);
/** Whether a file is one of those OpenRig ships, in its own package. */
export const isShipped = (path: string): boolean => /\/@openrig\/cli\/(.+\/)?specs\//.test(path);
/** A repository's spec from its project's folder: only that folder's `openrig/` is looked in. */
export const repoFile = (path: string): string => `openrig/${fileOf(path)}`;

/** The folder a check starts in: the one every member names, else the repository a project's spec is in, else the person's home. */
export function cwdOf(d: SpecDetail): string {
  const only = d.folders.length === 1 ? d.folders[0]! : '';
  if (only && !only.includes('$')) return only;
  return d.entry.group === 'repo' ? dirOf(dirOf(d.entry.path)) : '~';
}

/** The lines around the one an error names (two before, one after), numbered; empty when the text has no such line. */
export function excerptOf(yaml: string, line: number): string {
  const lines = yaml.split('\n');
  if (line < 1 || line > lines.length) return '';
  const from = Math.max(1, line - 2);
  return lines.slice(from - 1, line + 1).map((text, i) => `${from + i}    ${text}`).join('\n');
}

type SpecMember = SpecDetail['pods'][number]['members'][number];
const parts = (path: string): string => {
  const out: string[] = [];
  for (const p of path.split('/')) if (p === '..') out.pop(); else if (p && p !== '.') out.push(p);
  return `/${out.join('/')}`;
};
/** The folder an `agent_ref` names, from the spec's own; null for one that names none. */
function roleDir(entry: SpecEntry, ref: string | undefined): string | null {
  const at = /^(?:local|path):(.+)$/.exec(ref ?? '')?.[1];
  if (!at) return null;
  // `~` is the home the spec itself is in.
  const home = /^\/(?:home\/[^/]+|root)(?=\/)/.exec(entry.path)?.[0];
  return parts(at.startsWith('/') ? at : at.startsWith('~/') && home ? home + at.slice(1) : `${dirOf(entry.path)}/${at}`);
}
const holds = (dir: string, r: RoleSummary): boolean => r.path === dir || dirOf(r.path) === dir;
/** What a member's role says of itself, when the machine's roles hold the very one its `agent_ref` names. */
export function summaryOf(entry: SpecEntry, ref: string | undefined, roles: readonly RoleSummary[]): string | undefined {
  const dir = roleDir(entry, ref);
  return dir === null ? undefined : roles.find(r => holds(dir, r))?.description;
}

/** A member's role in the machine's library. `copy`: only the library's own copy of that folder was found, which may differ. */
export interface FoundRole { role: RoleSummary; copy?: true }
/** The role a member's `agent_ref` names; else the one its running seat has, when the team is known to come from this spec; else the
 *  one beside the library's own spec of this name: a spec added to the library is copied there with its agents. Never by the folder's
 *  name alone: every repository keeps its spec in `openrig/`. */
export function roleFor(entry: SpecEntry, id: string, member: SpecMember, team: Team | null, roles: readonly RoleSummary[], specs: readonly SpecEntry[]): FoundRole | null {
  const dir = roleDir(entry, member.ref);
  const own = dir === null ? undefined : roles.find(r => holds(dir, r));
  if (own) return { role: own };
  const rig = team?.rig && team.known ? team.rig.name : null;
  const run = rig === null ? undefined : roles.find(r => r.seatRefs.some(s => s.rig === rig && s.logicalId === id));
  if (run) return { role: run };
  const folder = dirOf(entry.path);
  if (dir === null || !dir.startsWith(`${folder}/`)) return null;
  const copies = specs.filter(s => s.id !== entry.id && s.name === entry.name && s.group !== 'repo' && s.group !== 'agent')
    .flatMap(s => roles.filter(r => holds(dirOf(s.path) + dir.slice(folder.length), r)));
  return copies.length === 1 ? { role: copies[0]!, copy: true } : null;
}

/** The roles an agent of the list may be: the one at its path, else those of its name that no other agent has by path (one of the
 *  two paths may go through a link). More than one: which it is is not known. */
export function agentRoles(entry: SpecEntry, specs: readonly SpecEntry[], roles: readonly RoleSummary[]): RoleSummary[] {
  const own = roles.find(r => r.path === entry.path);
  if (own) return [own];
  const taken = new Set(specs.filter(s => s.group === 'agent').map(s => s.path));
  return roles.filter(r => r.name === entry.name && !taken.has(r.path));
}
/** The roles that no agent of the list stands for: the list of specs does not have them, and they are shown all the same. */
export function rolesLeft(specs: readonly SpecEntry[], roles: readonly RoleSummary[]): RoleSummary[] {
  const shown = new Set(specs.filter(s => s.group === 'agent').flatMap(s => agentRoles(s, specs, roles)));
  return roles.filter(r => !shown.has(r));
}

// ── The team ──

/** The team that runs from a spec. `known`: Ledge launched it from this very file, or from one it composed of it; otherwise it only bears the spec's name and
 *  nothing says which file it came from. `other`: the running team of that name comes from another file, so it is not compared.
 *  Null: what runs is not known. */
export type Team = { rig: Rig; known: boolean } | { rig: null; other?: Rig };
export function teamOf(entry: SpecEntry, state: OpenRigState | null): Team | null {
  if (entry.group === 'agent') return { rig: null };
  if (!state || state.daemon.state !== 'running') return null;
  const rigs = state.rigs.filter(isRunning), named = rigs.find(r => r.name === entry.name);
  const from = (r: Rig) => r.specPath === entry.path || r.origin === entry.path;
  const own = named && from(named) ? named : rigs.find(from);
  if (own) return { rig: own, known: true };
  if (!named) return { rig: null };
  return named.specPath === undefined ? { rig: named, known: false } : { rig: null, other: named };
}

/** The spec a team comes from (`id`: its rig's, when two have its name); else, when its file is not known, the only spec of its name. Never a namesake from another file. */
export function specOfRig(specs: readonly SpecEntry[], state: OpenRigState | null, name: string, id?: string): SpecEntry | undefined {
  const rig = state?.rigs.find(r => (id === undefined ? r.name === name : r.id === id)), teams = specs.filter(s => s.group !== 'agent');
  if (rig?.specPath !== undefined || rig?.origin !== undefined) return teams.find(s => s.path === rig.origin) ?? teams.find(s => s.path === rig.specPath);
  const named = teams.filter(s => s.name === name);
  return named.length === 1 ? named[0] : undefined;
}

/** What Ledge sees of the agents in the seats, by seat address: the model and the mode they run in now. */
export type Live = ReadonlyMap<string, { model?: string; mode?: string }>;
export const liveOf = (sessions: readonly Session[], machine: string): Live => new Map(sessions
  .filter(s => s.rig?.seat && s.state !== 'exited' && (s.machineId ?? 'local') === machine)
  .map(s => [s.rig!.seat, { ...(s.model ? { model: s.model } : {}), ...(s.permissionMode ? { mode: s.permissionMode } : {}) }]));

// ── The gaps ──

/** An access as it compares: a built-in policy, or `none`, OpenRig's own default. */
export type Access = RigPolicy | 'none';

/** One difference between a spec and its running team. `member`: the spec's `pod.member`; `seat`: the seat's logical id; `spec` and
 *  `running`: the two models, or the two `Access`. `pending`: the seat is already set as the spec says and its agent still runs
 *  with the former value until its next resume: nothing is left to align. */
export interface Gap { kind: 'model' | 'access' | 'missing' | 'extra'; seat?: string; member?: string; spec?: string; running?: string; pending?: true }

/** `claude-opus-5-5` reads `opus-5-5`. */
export const shortModel = (model: string): string => model.replace(/^claude-/, '').replace(/-\d{8}(?=$|\[)/, '');
const ALIAS = /^(opus|sonnet|haiku|fable)$/;
/** Whether two models are known to differ: an alias (`opus`) may be any version of its family, `default` anything. */
function differ(a: string, b: string): boolean {
  const [x, y] = [shortModel(a.trim().toLowerCase()), shortModel(b.trim().toLowerCase())];
  if (x === y) return false;
  const [p, q] = [x, y].map(m => m.replace(/\[.*\]$/, '')) as [string, string];
  if ([p, q].some(m => m === 'default' || m === 'best' || m === 'opusplan')) return false;
  if (ALIAS.test(p) || ALIAS.test(q)) return p.split('-')[0] !== q.split('-')[0];
  return true;
}
/** The context size (`[1m]`) is a setting: an agent's transcript names its model without it. */
const bare = (model: string): string => model.replace(/\[.*\]$/, '');

/** What a spec gives a member, null when nothing says it or it is a file of the person's own. */
export function accessOfSpec(policy: string | undefined): Access | null {
  return policy === 'none' ? 'none' : builtinOf(policy);
}
/** What a seat is set to, for its next launch too, as OpenRig accounts for it; null when it cannot be told. */
export function accessOfSeat(p: RigSeatPermission | undefined): Access | null {
  if (!p || p.error) return null;
  switch (p.policySource) {
    case 'member_policy': return accessOfSpec(p.policy);
    // Named in OpenRig's sentence only, as the member's is.
    case 'rig_policy': return accessOfSpec(/from the rig's policy (builtin:[a-z]+|none)\b/.exec(p.summary ?? '')?.[1]);
    case 'explicit': return p.mode === 'full_bypass' || p.mode === 'bypassPermissions' ? 'yolo' : p.mode === 'auto' ? 'auto' : p.mode === 'floor' ? 'none' : null;
    // Another mode than OpenRig's floor (Claude's own auto mode…) is not known to differ from a policy.
    case 'team_default': case 'floor': return p.mode === 'floor' ? 'none' : null;
    default: return null;
  }
}
/** Whether `running` allows more than `spec`, for the levels that compare. */
export function wider(spec: Access, running: Access): boolean {
  if (spec === running) return false;
  return running === 'yolo' || (spec === 'locked') || (spec === 'standard' && running === 'open');
}

/** Whether the agent's mode shows it still runs with another access than `set`: only bypassing every prompt tells it. */
function formerAccess(set: Access, mode: string | undefined): Access | null {
  return mode === 'bypassPermissions' && set !== 'yolo' ? 'yolo' : null;
}

/** Whether every seat of a rig came with it: the rig is listed all the same when OpenRig did not give its seats, or not all. */
export const seatsRead = (rig: Rig): 'all' | 'part' | 'none' =>
  rig.nodes.length === 0 && (rig.seats > 0 || rig.running > 0) ? 'none' : rig.nodes.length < rig.seats ? 'part' : 'all';

/** Which seat runs each member (`pod.member`), by its very id, then by role: `build-2` stands for `build` when that one is not there.
 *  `extra`: the seats left, one too many of a role or of a role the spec does not have. When some seats were not read, none stands
 *  for another, and only a role the spec does not have is one too many. */
export function seatsOf(detail: SpecDetail, rig: Rig): { seats: ReadonlyMap<string, RigSeat>; extra: string[] } {
  const ids = detail.pods.flatMap(p => p.members.map(m => `${p.id}.${m.id}`));
  const free = new Map(rig.nodes.map(n => [n.logicalId, n])), seats = new Map<string, RigSeat>();
  const take = (member: string, seat: RigSeat | undefined) => { if (seat) { seats.set(member, seat); free.delete(seat.logicalId); } };
  for (const id of ids) take(id, free.get(id));
  if (seatsRead(rig) !== 'all') return { seats, extra: [...free.keys()].filter(seat => !ids.some(id => roleOf(id) === roleOf(seat))) };
  for (const id of ids) if (!seats.has(id)) take(id, [...free.values()].find(n => roleOf(n.logicalId) === roleOf(id)));
  return { seats, extra: [...free.keys()] };
}

/** Whether two harnesses are known to differ; a spec or a seat that names none is read `unknown`. */
const otherRuntime = (a: string, b: string): boolean => a !== b && [a, b].every(r => r !== '' && r !== 'unknown');

/** How a spec and its running team differ; none without a team that runs. Seats are compared by role and count: a second developer
 *  is one seat too many, whatever it runs. What the person chose when they launched it is not compared, for the whole team. */
export function gapsOf(detail: SpecDetail, rig: Rig | null, perms: readonly RigSeatPermission[] | null, live: Live = new Map()): Gap[] {
  if (!rig || !isRunning(rig)) return [];
  const { seats, extra } = seatsOf(detail, rig), whole = seatsRead(rig) === 'all', gaps: Gap[] = [];
  const compared = (kind: RigChoice) => !rig.chosen?.includes(kind);
  for (const pod of detail.pods) for (const m of pod.members) {
    const id = `${pod.id}.${m.id}`, seat = seats.get(id);
    if (!seat) { if (whole && compared('seats')) gaps.push({ kind: 'missing', member: id }); continue; }
    const at = { member: id, seat: seat.logicalId }, now = live.get(seat.session);
    // The model of one harness is not one the other can be given.
    if (m.model && seat.model && compared('model') && !otherRuntime(m.runtime, seat.runtime)) {
      if (differ(m.model, seat.model)) gaps.push({ kind: 'model', ...at, spec: m.model, running: seat.model });
      else if (now?.model && differ(bare(m.model), bare(now.model))) gaps.push({ kind: 'model', ...at, spec: m.model, running: now.model, pending: true });
    }
    const want = accessOfSpec(m.policy ?? detail.policy), set = accessOfSeat(perms?.find(p => p.logicalId === seat.logicalId));
    if (want && set && compared('access')) {
      const former = formerAccess(set, now?.mode);
      if (want !== set) gaps.push({ kind: 'access', ...at, spec: want, running: set });
      else if (former) gaps.push({ kind: 'access', ...at, spec: want, running: former, pending: true });
    }
  }
  return !compared('seats') ? gaps : [...gaps, ...extra.map((seat): Gap => ({ kind: 'extra', seat }))];
}

// ── The check ──

export interface PlanStage { stage: string; ok: boolean }
/** What `rig up --plan` concluded. `unknown`: OpenRig gave no verdict, `error` says why (a code, or its own words). */
export interface Plan { verdict: 'ready' | 'refused' | 'unknown'; error?: string; stages: PlanStage[]; errors: string[]; warnings: string[] }

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? v as Json : {});
const texts = (v: unknown): string[] => (Array.isArray(v) ? v : []).map(x => (typeof x === 'string' ? x : typeof obj(x).message === 'string' ? obj(x).message as string : JSON.stringify(x)));
/** The JSON `rig` printed, alone or on a line of its own; its end only may have come, and then nothing is read. */
function printed(output: string | undefined): Json {
  for (const text of [output ?? '', ...(output ?? '').split('\n')]) {
    if (!text.startsWith('{')) continue;
    try { const j = obj(JSON.parse(text)); if (typeof j.status === 'string') return j; } catch { /* not this one */ }
  }
  return {};
}

export function planOf(r: OpenRigLaunched): Plan {
  const j = printed(r.output), check = r.check ?? (typeof j.status === 'string' ? { status: j.status, errors: texts(j.errors), warnings: texts(j.warnings) } : undefined);
  const stages = (Array.isArray(j.stages) ? j.stages : []).map(obj).flatMap(s => (typeof s.stage === 'string' && typeof s.status === 'string' && s.status !== 'skipped' ? [{ stage: s.stage, ok: s.status === 'ok' }] : []));
  const said = { stages, errors: check?.errors ?? [], warnings: check?.warnings ?? [] };
  if (check && (check.status === 'failed' || check.errors.length > 0)) return { verdict: 'refused', ...said };
  if (r.ok && check?.status === 'planned') return { verdict: stages.every(s => s.ok) ? 'ready' : 'refused', ...said };
  // The error of a command that printed JSON is the start of that JSON.
  return { verdict: 'unknown', error: r.error && !r.error.startsWith('{') ? r.error : 'failed', ...said };
}

/** OpenRig warns once per seat that has no permission policy: told once, with their number. */
export function foldWarnings(warnings: readonly string[]): { noPolicy: number; others: string[] } {
  const others = warnings.filter(w => !/permission_policy absent/.test(w));
  return { noPolicy: warnings.length - others.length, others };
}

/** A check as its tab keeps it: what it concluded, when it was asked, and the file's date then. */
export interface Checked { plan: Plan; at: number; mtime?: number }
/** What Ledge itself last recorded of a plan; a validation is not one: it says the file reads well, not that it can be launched. */
export function recordedPlan(d: SpecDetail): Checked | null {
  const c = d.checked;
  if (c?.kind !== 'plan') return null;
  const stale = d.entry.mtime !== undefined && c.at < d.entry.mtime;
  return {
    plan: { verdict: c.ok ? 'ready' : 'refused', stages: c.ok ? c.stages.map(stage => ({ stage, ok: true })) : [], errors: c.errors, warnings: c.warnings },
    at: c.at, ...(d.entry.mtime !== undefined && !stale ? { mtime: d.entry.mtime } : {})
  };
}
/** Whether the file has changed since a check: what was said is no longer said of it. */
export const isStale = (c: Checked, entry: SpecEntry): boolean => c.mtime !== entry.mtime;

/** What OpenRig says of the file as it is now: `ready` only by its plan, `refused` by its plan or its validation. */
export type Verdict = 'ready' | 'refused' | 'unknown';
export function verdictOf(entry: SpecEntry, valid: SpecCheck | undefined, done: Checked | null): Verdict {
  const plan = done && !isStale(done, entry) ? done.plan.verdict : 'unknown';
  return (valid && !valid.ok) || plan === 'refused' ? 'refused' : plan;
}
