import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { DaemonIdSchema, PeerNameSchema, peerNameOf } from '@ledge/protocol';
import { jsonJournal, type Journal } from '../journal.js';
import { IN_TTL_MS } from './outbox.js';

/** What a daemon said of itself at a link's start: kept so a later link to the same entry can tell it is the same daemon. */
export interface Pin { daemonId: string; name: string; version: string; at: string }
/** A machine this one declares, by its entry id: the daemon first met there, and a different one met since (`changed`),
 *  which blocks sends until the user accepts it (lot 3) or removes the entry. */
export type OutboundPin = Pin & { changed?: Pin };
/** A session as a contact knows it: its name, and its id when known. An address may use either (§5.2), so a contact made
 *  through `VM:o1` still matches the answer of `Otto`, whose id is o1. */
export interface Party { name: string; id?: string }
/** A session of this machine (`here`) written to by a session of the declaring machine `peer` (`there`), `at` the time of
 *  that session's last message (spec D4): it may answer within CONTACT_MS of it. */
export interface Contact { peer: string; here: Party; there: Party; at: string; rid?: string }
export interface PeersFile { name?: string; outbound: Record<string, OutboundPin>; inbound: Record<string, Pin>; contacts: Contact[] }
export type PeersJournal = Journal<PeersFile>;

/** How long a message contact lasts after the declaring session's last message (D4 = D3's message retention). */
export const CONTACT_MS = 30 * 24 * 3600 * 1000;
/** How long a contact is kept: its window, then as long as an answer written within it may wait for its machine (D3). An
 *  answer written on day 29 to a PC that comes back on day 31 is still checked against it. */
export const CONTACT_KEEP_MS = CONTACT_MS + IN_TTL_MS;
const partyOf = (p: string | Party): Party => typeof p === 'string' ? { name: p } : p;
const namesOf = (p: Party): string[] => p.id && p.id !== p.name ? [p.name, p.id] : [p.name];
/** Two descriptions of one session: the same id when both know it (two sessions sharing a name are not one), else a name
 *  or an id in common (an address may be either). */
const same = (a: Party, b: Party): boolean => {
  if (a.id && b.id) return a.id === b.id;
  const n = namesOf(b); return namesOf(a).some(x => n.includes(x));
};
const CONTACTS_MAX = 5000;

export interface PeerState {
  readonly daemonId: string;
  /** This machine's name, the `PC` of `PC:Nova`: set by the user (« Nom de cette machine »), else the hostname reduced. */
  name(): string;
  /** The name it takes without one set. */
  hostname(): string;
  /** Sets the name (`null`: back to the hostname); false when it is not a name an address can hold. */
  setName(name: string | null): boolean;
  /** A declared machine's welcome on entry `entry`: `pinned` the first time, `same` when it is the pinned daemon (its name and
   *  version refreshed), `changed` when another daemon answers there (kept aside, the pin unchanged). */
  welcome(entry: string, who: Pin): 'pinned' | 'same' | 'changed';
  pin(entry: string): OutboundPin | undefined;
  /** The user accepted the other daemon met on that entry: it is pinned now. */
  acceptChanged(entry: string): void;
  /** The entry was removed from the machines list: its pin goes with it. */
  forget(entry: string): void;
  /** A machine that declared this one said hello. */
  hello(who: Pin): void;
  inbound(): Pin[];
  /** A session of `peer` (a declaring machine) wrote at `at` to `here`, a session of this machine. */
  contact(peer: string, here: string | Party, there: string | Party, at: string, rid?: string): void;
  /** The contact that lets `here` write to `there` on `peer` at `writtenAt`, if any. */
  contactFor(peer: string, here: string | Party, there: string | Party, writtenAt: string): Contact | undefined;
  /** `here` may write to `there` on `peer` at `writtenAt`: `there` wrote to it within CONTACT_MS before. */
  inContact(peer: string, here: string | Party, there: string | Party, writtenAt: string): boolean;
  /** The contacts with `peer` still within their window, newest first. */
  contactsOf(peer: string): Contact[];
  flush(): Promise<void>;
}

/** The daemon's identity: made once, then read from its file. */
export function daemonIdAt(file: string): string {
  try { const id = readFileSync(file, 'utf8').trim(); if (DaemonIdSchema.safeParse(id).success) return id; } catch { /* made below */ }
  const id = randomBytes(16).toString('hex');
  writeFileSync(file, `${id}\n`);
  return id;
}

export function createPeerState(o: { idFile: string; hostname: string; journal?: PeersJournal; now?: () => string }): PeerState {
  const now = o.now ?? (() => new Date().toISOString());
  const daemonId = daemonIdAt(o.idFile);
  const file: PeersFile = o.journal?.load() ?? { outbound: {}, inbound: {}, contacts: [] };
  /** Past what they may still be needed for, contacts go; past the bound, the oldest. */
  const save = () => {
    const oldest = Date.parse(now()) - CONTACT_KEEP_MS;
    file.contacts = file.contacts.filter(c => Date.parse(c.at) >= oldest).sort((a, b) => a.at.localeCompare(b.at)).slice(-CONTACTS_MAX);
    o.journal?.save(structuredClone(file));
  };
  return {
    daemonId,
    name: () => file.name ?? peerNameOf(o.hostname),
    hostname: () => peerNameOf(o.hostname),
    setName(name) {
      if (name !== null && !PeerNameSchema.safeParse(name).success) return false;
      if (name === null || name === peerNameOf(o.hostname)) delete file.name; else file.name = name;
      save();
      return true;
    },
    welcome(entry, who) {
      const pinned = file.outbound[entry];
      if (!pinned) { file.outbound[entry] = { ...who }; save(); return 'pinned'; }
      if (pinned.daemonId === who.daemonId) { file.outbound[entry] = { ...who }; save(); return 'same'; }
      file.outbound[entry] = { ...pinned, changed: { ...who } }; save();
      return 'changed';
    },
    pin: entry => file.outbound[entry],
    acceptChanged(entry) { const p = file.outbound[entry]; if (p?.changed) { file.outbound[entry] = { ...p.changed }; save(); } },
    forget(entry) { if (file.outbound[entry]) { delete file.outbound[entry]; save(); } },
    hello(who) { file.inbound[who.daemonId] = { ...who }; save(); },
    inbound: () => Object.values(file.inbound),
    contact(peer, hereIn, thereIn, at, rid) {
      const here = partyOf(hereIn), there = partyOf(thereIn);
      const c = file.contacts.find(x => x.peer === peer && same(x.here, here) && same(x.there, there));
      if (c) {
        // The latest description wins, so a session renamed since is shown by its new name.
        if (at >= c.at) { c.at = at; c.here = { ...c.here, ...here }; c.there = { ...c.there, ...there }; if (rid) c.rid = rid; }
      } else file.contacts.push({ peer, here: { ...here }, there: { ...there }, at, ...(rid ? { rid } : {}) });
      save();
    },
    contactFor(peer, hereIn, thereIn, writtenAt) {
      const here = partyOf(hereIn), there = partyOf(thereIn); const t = Date.parse(writtenAt);
      return file.contacts.find(c => c.peer === peer && same(c.here, here) && same(c.there, there) && t <= Date.parse(c.at) + CONTACT_MS);
    },
    inContact(peer, hereIn, thereIn, writtenAt) { return !!this.contactFor(peer, hereIn, thereIn, writtenAt); },
    contactsOf(peer) {
      const oldest = Date.parse(now()) - CONTACT_MS;
      return file.contacts.filter(c => c.peer === peer && Date.parse(c.at) >= oldest).sort((a, b) => b.at.localeCompare(a.at));
    },
    flush: async () => { await o.journal?.flush?.(); }
  };
}

const pinOf = (x: unknown): Pin | undefined => {
  const p = x as Partial<Pin> | null;
  return p && DaemonIdSchema.safeParse(p.daemonId).success && typeof p.name === 'string' && typeof p.version === 'string' && typeof p.at === 'string'
    ? { daemonId: p.daemonId!, name: p.name, version: p.version, at: p.at } : undefined;
};

const readParty = (x: unknown): Party | undefined => {
  if (typeof x === 'string') return { name: x };
  const p = x as Partial<Party> | null;
  return p && typeof p.name === 'string' ? { name: p.name, ...(typeof p.id === 'string' ? { id: p.id } : {}) } : undefined;
};

/** peers.json: unreadable parts are left out rather than failing the whole state. */
export function peersJournal(path: string): PeersJournal & { flush(): Promise<void> } {
  return jsonJournal<PeersFile>(path, 'peers', raw => {
    const r = raw as Partial<PeersFile> | null;
    if (!r || typeof r !== 'object') return undefined;
    const outbound: Record<string, OutboundPin> = {}; const inbound: Record<string, Pin> = {};
    for (const [k, v] of Object.entries(r.outbound ?? {})) {
      const p = pinOf(v); if (!p) continue;
      const changed = pinOf((v as OutboundPin).changed);
      outbound[k] = changed ? { ...p, changed } : p;
    }
    for (const v of Object.values(r.inbound ?? {})) { const p = pinOf(v); if (p) inbound[p.daemonId] = p; }
    const contacts = (Array.isArray(r.contacts) ? r.contacts : []).flatMap((c): Contact[] => {
      const here = readParty(c?.here), there = readParty(c?.there);
      return c && typeof c.peer === 'string' && here && there && typeof c.at === 'string' ? [{ peer: c.peer, here, there, at: c.at, ...(typeof c.rid === 'string' ? { rid: c.rid } : {}) }] : [];
    });
    return { ...(PeerNameSchema.safeParse(r.name).success ? { name: r.name! } : {}), outbound, inbound, contacts };
  });
}
