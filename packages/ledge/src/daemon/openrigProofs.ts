import { isArchived, type ForgeStateMessage, type OpenRigCardDetail, type ProofState, type PullRequest, type Session } from '@ledge/protocol';
import { str, type Json } from './openrigMissions.js';
import { idOf, tagsOf } from './openrigRowState.js';

/**
 * A card's deliverables (#162) and their state (#217): what a row's tags say, and what the daemon already read of a pull or merge
 * request. A state nothing says is `unverified`, never deduced from a title, a note or the row being done.
 */

type Proof = OpenRigCardDetail['proofs'][number];
/** The tags whose value is a proof (`pr:12`, `branch:fix/x`, `review:approved`, `ci:green`). */
const PROOF_TAGS = ['pr', 'branch', 'review', 'ci'] as const;
const PASSED = new Set(['green', 'passed', 'pass', 'ok', 'success', 'approved']);
const FAILED = new Set(['red', 'failed', 'fail', 'failure', 'rejected', 'changes-requested', 'changes_requested']);
/** What the daemon knows of the request a row names (`12`, or its address), for the seat that holds the row: which one it is
 *  (`host/repo#12`), and its state when it was read. Undefined when nothing says which. */
export type ProofStateOf = (ref: string, seat: string) => { id: string; state?: ProofState } | undefined;

/** The state several rows give one deliverable: a known one beats none. For one request (`same`) an end beats « open »; otherwise, or
 *  between two ends, rows that disagree say nothing. */
function agree(states: ReadonlySet<ProofState>, same: boolean): ProofState | undefined {
  const said = [...states].filter(s => s !== 'unverified'), ends = same ? said.filter(s => s !== 'open') : said;
  const left = ends.length ? ends : said;
  return left.length === 1 ? left[0] : states.size ? 'unverified' : undefined;
}

export function proofsOf(rows: readonly Json[], known: ProofStateOf = () => undefined): Proof[] {
  const out = new Map<string, { proof: Proof; id?: string; states: Set<ProofState> }>();
  /** `id`: the request itself, when it is known which: one number in two repositories is two deliverables. */
  const add = ({ state, ...proof }: Proof, id?: string) => {
    const key = `${proof.kind}\n${id?.toLowerCase() ?? proof.label}`, had = out.get(key) ?? { proof, ...(id ? { id } : {}), states: new Set<ProofState>() };
    if (state) had.states.add(state);
    out.set(key, had);
  };
  const byId = new Map(rows.map(r => [idOf(r), r] as const));
  const prIn = (tag: string) => { const said = /^pr:(.+?)(?::(open|merged|closed))?$/.exec(tag); return said ? { label: said[1]!, state: said[2] as ProofState | undefined } : null; };
  /** The request a row's tag names: by its own seat, else by the row that handed it on, as long as each carried the same tag. */
  const requestOn = (from: Json, label: string): ReturnType<ProofStateOf> => {
    const met = new Set<Json>();
    for (let r: Json | undefined = from; r && !met.has(r) && tagsOf(r).some(t => prIn(t)?.label === label); r = byId.get(str(r.handedOffFrom) ?? '')) {
      met.add(r);
      const request = known(label, str(r.destinationSession) ?? '');
      if (request) return request;
    }
    return undefined;
  };
  for (const r of rows) {
    const seat = str(r.destinationSession) ?? '', ev = str(r.evidenceRef);
    if (ev) { const state = /^https?:\/\//.test(ev) ? known(ev, seat)?.state : undefined; add({ kind: 'evidence', label: ev, ref: ev, ...(state ? { state } : {}) }); }
    for (const tag of tagsOf(r)) {
      const kind = PROOF_TAGS.find(p => tag.startsWith(`${p}:`) && tag.length > p.length + 1);
      if (!kind) continue;
      const value = tag.slice(kind.length + 1);
      if (kind === 'branch') { add({ kind, label: value, ref: tag }); continue; }
      if (kind === 'pr') {
        // A tag may say the state itself: `pr:12:merged`.
        const said = prIn(tag);
        // One of several lines names no request.
        if (!said) continue;
        const { label, state } = said, request = requestOn(r, label);
        add({ kind, label, ref: tag, state: request?.state ?? state ?? 'unverified' }, request?.id);
        continue;
      }
      const v = value.toLowerCase();
      add({ kind, label: value, ref: tag, state: PASSED.has(v) ? 'passed' : FAILED.has(v) ? 'failed' : 'unverified' });
    }
  }
  // Two requests of the same number are told apart by their repository.
  const all = [...out.values()], shared = (p: Proof): boolean => all.filter(o => o.proof.kind === p.kind && o.proof.label === p.label).length > 1;
  return all.map(({ proof, id, states }) => {
    const state = agree(states, !!id);
    return { ...proof, ...(id && shared(proof) ? { label: id.slice(id.indexOf('/') + 1) } : {}), ...(state ? { state } : {}) };
  });
}

/**
 * The request a row names, among those the daemon already reads (`forge.state`: the sessions' and the account's own), never asking a
 * forge. An address names one request; a number alone is one of the repository its seat works in, when that seat's sessions have
 * exactly one. Its state is missing when it was not read, or was last seen open on a forge that can no longer be read.
 */
export function knownRequest(forge: ForgeStateMessage | undefined, sessions: readonly Session[], ref: string, seat: string): ReturnType<ProofStateOf> {
  const all = forge ? [...forge.prs, ...(forge.mine ?? [])] : [];
  const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
  const number = /^[#!]?(\d+)$/.exec(ref)?.[1];
  let id: string | undefined, pr: PullRequest | undefined;
  if (number) {
    const repos = new Map(sessions.flatMap(s => (s.rig?.seat === seat && !isArchived(s) && s.repoId ? [[s.repoId.toLowerCase(), s.repoId] as const] : [])));
    if (repos.size !== 1) return undefined;
    id = `${[...repos.values()][0]}#${Number(number)}`;
    pr = all.find(p => same(p.id, id!));
  } else {
    const url = ref.replace(/[?#].*$/, '').replace(/\/$/, '');
    const found = all.filter(p => same(p.url, url) || same(p.id, ref) || same(`${p.repo}${p.ref}`, ref));
    if (new Set(found.map(p => p.id)).size !== 1) return undefined;
    pr = found[0]; id = pr!.id;
  }
  if (!pr) return { id };
  if (pr.state === 'merged' || pr.state === 'closed') return { id, state: pr.state };
  return { id, ...(forge!.forges.some(f => f.host === pr!.host && f.status !== 'ok') ? {} : { state: 'open' as const }) };
}
