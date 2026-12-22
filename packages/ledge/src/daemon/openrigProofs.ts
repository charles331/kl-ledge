import { isArchived, type ForgeStateMessage, type OpenRigCardDetail, type ProofState, type PullRequest, type Session } from '@ledge/protocol';
import { str, type Json } from './openrigMissions.js';
import { tagsOf } from './openrigRowState.js';

/**
 * A card's deliverables (#162) and their state (#217): what a row's tags say, and what the daemon already read of a pull or merge
 * request. A state nothing says is `unverified`, never deduced from a title, a note or the row being done.
 */

type Proof = OpenRigCardDetail['proofs'][number];
/** The tags whose value is a proof (`pr:12`, `branch:fix/x`, `review:approved`, `ci:green`). */
const PROOF_TAGS = ['pr', 'branch', 'review', 'ci'] as const;
const PASSED = new Set(['green', 'passed', 'pass', 'ok', 'success', 'approved']);
const FAILED = new Set(['red', 'failed', 'fail', 'failure', 'rejected', 'changes-requested', 'changes_requested']);
/** What the daemon knows of the request a row names (`12`, or its address), for the seat that holds the row. */
export type ProofStateOf = (ref: string, seat: string) => ProofState | undefined;

/** Two rows on one deliverable: a known state beats none, an end beats « open », and two ends that disagree say nothing. */
function agree(a: ProofState | undefined, b: ProofState | undefined): ProofState | undefined {
  const rank = (s: ProofState | undefined): number => (s === undefined ? 0 : s === 'unverified' ? 1 : s === 'open' ? 2 : 3);
  return a === b || rank(a) > rank(b) ? a : rank(b) > rank(a) ? b : 'unverified';
}

export function proofsOf(rows: readonly Json[], known: ProofStateOf = () => undefined): Proof[] {
  const out = new Map<string, Proof>();
  const add = (p: Proof) => {
    const key = `${p.kind}\n${p.label}`, had = out.get(key);
    const state = had ? agree(had.state, p.state) : p.state;
    out.set(key, { ...(had ?? p), ...(state ? { state } : {}) });
  };
  for (const r of rows) {
    const seat = str(r.destinationSession) ?? '', ev = str(r.evidenceRef);
    if (ev) { const state = /^https?:\/\//.test(ev) ? known(ev, seat) : undefined; add({ kind: 'evidence', label: ev, ref: ev, ...(state ? { state } : {}) }); }
    for (const tag of tagsOf(r)) {
      const kind = PROOF_TAGS.find(p => tag.startsWith(`${p}:`) && tag.length > p.length + 1);
      if (!kind) continue;
      const value = tag.slice(kind.length + 1);
      if (kind === 'branch') { add({ kind, label: value, ref: tag }); continue; }
      if (kind === 'pr') {
        // A tag may say the state itself: `pr:12:merged`.
        const said = /^(.+):(open|merged|closed)$/.exec(value), label = said?.[1] ?? value;
        add({ kind, label, ref: tag, state: known(label, seat) ?? (said?.[2] as ProofState | undefined) ?? 'unverified' });
        continue;
      }
      const v = value.toLowerCase();
      add({ kind, label: value, ref: tag, state: PASSED.has(v) ? 'passed' : FAILED.has(v) ? 'failed' : 'unverified' });
    }
  }
  return [...out.values()];
}

/**
 * The state of a request the daemon already reads (`forge.state`: the sessions' and the account's own), never asking a forge. An
 * address names one request; a number alone is one of the repository the row's seat works in, as its sessions say. One not found, or
 * found in two repositories, is unknown, and so is one last seen open on a forge that can no longer be read.
 */
export function requestState(forge: ForgeStateMessage | undefined, sessions: readonly Session[], ref: string, seat: string): ProofState | undefined {
  if (!forge) return undefined;
  const all = [...forge.prs, ...(forge.mine ?? [])];
  let found: PullRequest[];
  const number = /^[#!]?(\d+)$/.exec(ref)?.[1];
  if (number) {
    const repos = new Set(sessions.flatMap(s => (s.rig?.seat === seat && !isArchived(s) && s.repoId ? [s.repoId.toLowerCase()] : [])));
    found = all.filter(p => p.number === Number(number) && repos.has(`${p.host}/${p.repo}`.toLowerCase()));
  } else {
    const url = ref.replace(/[?#].*$/, '').replace(/\/$/, '');
    found = all.filter(p => p.url === url || p.id === ref || `${p.repo}${p.ref}` === ref);
  }
  const pr = found[0];
  if (!pr || new Set(found.map(p => p.id)).size > 1) return undefined;
  if (pr.state === 'merged' || pr.state === 'closed') return pr.state;
  return forge.forges.some(f => f.host === pr.host && f.status !== 'ok') ? undefined : 'open';
}
