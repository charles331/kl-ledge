import type { BoardCard, BoardKind } from '@ledge/protocol';

/**
 * #217: one card per mission on the Missions board. The board builds one card per chain of rows (openrigBoard.ts); here the chains of
 * one mission (`card.mission`) become a single card, and a chain with no mission keeps its own. Nothing is read here: what is not
 * linked to a mission by a tag, a handoff or a delegation was already left out of it.
 */

/** One chain of rows as the board shows it on its own. */
export interface ChainCard {
  card: BoardCard;
  /** Every row the card speaks for. */ ids: Set<string>;
  /** The row that decided the chain's column. */ row?: string;
  /** Only for a chain the person started: its root row, and the seat it was given to. */ request?: { id: string; title: string; to: string; at: string; /** The first seat other than an operator's that it went on to. */ gave?: string };
  open: boolean;
  /** Open work the board shows on no card of its own (inside the operator's rigs): it keeps its mission open. */ hidden?: true;
}
export interface MissionCard { card: BoardCard; ids: Set<string>; members: ChainCard[] }

/** Why a mission waits, the most pressing reason first; a reason not named here comes last. */
const PRESSING: readonly BoardKind[] = ['stalled', 'unclaimed', 'blocked', 'held'];
const pressing = (c: ChainCard): number => { const i = PRESSING.indexOf(c.card.kind); return i < 0 ? PRESSING.length : i; };
const oldestFirst = (a: ChainCard, b: ChainCard): number => a.card.since.localeCompare(b.card.since) || a.card.id.localeCompare(b.card.id);

/** The member that speaks for the mission: what waits on the person, else the seat they last sent an answer to, else the latest work, else the most pressing wait. Only once
 *  nothing is open does the request speak (or, without it, the last member to end). */
function deciding(members: readonly ChainCard[], request: ChainCard | undefined): ChainCard {
  const sorted = [...members].sort(oldestFirst);
  const all = sorted.filter(m => m.open), visible = all.filter(m => !m.hidden);
  // Hidden work speaks only when nothing else is open.
  const open = visible.length ? visible : all;
  return open.find(m => m.card.column === 'mine')
    ?? open.filter(m => m.card.sent).sort((a, b) => a.card.sent!.at.localeCompare(b.card.sent!.at)).at(-1)
    ?? open.filter(m => m.card.column === 'running').at(-1)
    ?? [...open].sort((a, b) => pressing(a) - pressing(b))[0]
    ?? request ?? sorted.at(-1)!;
}

/** Who leads the work the person asked for: the seat they gave it to, or, when that is an operator (Ledge's coordinator, Max), the first one
 *  it gave the request to, else the one that decides the card, else any other that has a part in it. The operator only while it is alone. */
function leadOf(request: { to: string; gave?: string }, by: ChainCard, members: readonly ChainCard[], operators: ReadonlySet<string>): string {
  if (!operators.has(request.to)) return request.to;
  return request.gave ?? [by, ...[...members].sort(oldestFirst)].map(m => m.card.holder?.seat).find(s => s !== undefined && !operators.has(s)) ?? request.to;
}

/**
 * The board's cards: one per mission, in the order the missions are met, and one per chain without a mission. `titles`: the first
 * request of a mission as an earlier read found it, by mission id, so its card keeps its id and title once that request is no longer read. `tasks`: for a mission made from a task, that task's
 * title, by mission id, which stands in while the person has made no request of the mission. `operators`: the seats that take the person's requests and give them on. `updates` is the caller's to count, by card.
 */
export function groupByMission(chains: readonly ChainCard[], titles: ReadonlyMap<string, { id: string; title: string; to?: string; gave?: string }>, tasks: ReadonlyMap<string, string> = new Map(), operators: ReadonlySet<string> = new Set()): MissionCard[] {
  const groups = new Map<string, ChainCard[]>();
  for (const c of chains) {
    const key = c.card.mission ? `mission:${c.card.mission}` : `chain:${c.card.id}`;
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  return [...groups.values()].map(members => {
    const first = members[0]!, mission = first.card.mission;
    if (!mission) return { card: { ...first.card, ...(first.row ? { row: first.row } : {}), ...(first.request ? { lead: leadOf(first.request, first, members, operators) } : {}) }, ids: first.ids, members };
    const request = members.filter(m => m.request).sort((a, b) => a.request!.at.localeCompare(b.request!.at) || a.request!.id.localeCompare(b.request!.id))[0];
    const named = titles.get(mission) ?? request?.request;
    const by = deciding(members, request), partial = members.some(m => m.card.partial);
    const { since, waitsOn, holder, stalledSince, sent, denied } = by.card;
    // A mission read in part may hide a task still open: it is never announced « Livré ».
    const unsure = partial && !members.some(m => m.open);
    const card: BoardCard = {
      id: named?.id ?? `mission:${mission}`, column: unsure ? 'waiting' : by.card.column, kind: unsure ? 'blocked' : by.card.kind, since, title: named?.title ?? tasks.get(mission) ?? mission, mission,
      asks: [...new Set([...members].sort(oldestFirst).flatMap(m => m.card.asks))], updates: 0,
      ...(waitsOn ? { waitsOn } : {}), ...(holder ? { holder } : {}), ...(stalledSince ? { stalledSince } : {}),
      ...(named?.to ? { lead: leadOf({ to: named.to, ...(named.gave ? { gave: named.gave } : {}) }, by, members, operators) } : {}), ...(by.row ? { row: by.row } : {}), ...(partial ? { partial: true } : {}), ...(sent ? { sent } : {}),
      // #196: a refusal is its own chain's, so it is shown once that chain speaks, with its holder.
      ...(denied ? { denied } : {})
    };
    return { card, ids: new Set(members.flatMap(m => [...m.ids])), members };
  });
}
