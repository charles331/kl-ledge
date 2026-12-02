/** Cross-machine sessions (spec 2026-12-02-cross-machine-sessions): what two daemons say to each other over their link
 *  (`ledge bridge --peer`), the address of a session on another machine, and the refusals a sender reads. */
import { z } from 'zod';
import { ToolSchema } from './session.js';

/** The link's version: a later one is chosen only when both sides list it. */
export const PEER_CAPS = ['peer-1'] as const;
/** A machine's own name, the `PC` of `PC:Nova`: what an address part allows, so it never holds the `:` it is split on. */
export const PeerNameSchema = z.string().regex(/^[A-Za-z0-9._-]{1,32}$/);
/** Every machine part a daemon writes in an address: a machine's name, an entry's id (`MachineIdSchema`, up to 64), or a declaring
 *  machine's name with its id's start (`Nova-3f9a2c`) when two share it. */
const MACHINE_PART = /^[A-Za-z0-9._-]{1,64}$/;
/** A session on another machine as an address names it (`PC:Nova`): its machine and its name. A machine part never holds a « : »,
 *  so the first one splits them. Null for a bare, local name, and for what `splitAddress` does not take for a machine (`ext:gw`,
 *  `uds:/…`). The fronts show it « Nova (PC) » (mockup ledge-cross-machine). */
export function remoteAddress(address: string): { machine: string; name: string } | null {
  const split = splitAddress(address);
  return split && MACHINE_PART.test(split.machine) ? split : null;
}
/** The default name: the hostname reduced to what a name allows (`DESKTOP-4F2K`), `machine` when nothing is left. */
export const peerNameOf = (hostname: string): string => hostname.replace(/[^A-Za-z0-9._-]/g, '').slice(0, 32) || 'machine';
/** `<machine>:<nom>`, split at its first `:`; undefined for what is not an address of another machine's session: a program's
 *  id (`ext:gw`), a Claude peer's socket (`uds:/…`), or a machine part no name can be. */
export function splitAddress(to: string): { machine: string; name: string } | undefined {
  const i = to.indexOf(':');
  if (i <= 0 || i === to.length - 1) return undefined;
  const machine = to.slice(0, i), name = to.slice(i + 1);
  if (machine === 'ext' || machine === 'uds' || name.startsWith('/') || /\s/.test(machine) || machine.length > 80) return undefined;
  return { machine, name };
}
/** A daemon's identity, made once on its machine (`~/.ledge/daemon-id`). */
export const DaemonIdSchema = z.string().regex(/^[0-9a-f]{32}$/);
/** The first characters of a daemon's id: what tells two machines of one name apart, and an identity change apart. */
export const shortDaemonId = (id: string): string => id.slice(0, 6);

/** The longest text an item carries: a message's (`MESSAGE_MAX` of `session.message`). */
export const PEER_TEXT_MAX = 20000;
const Name = z.string().min(1).max(200);

/** A session or a program on the machine an item comes from: `id` its session id there (never a key), `name` as typed. */
export const PeerSenderSchema = z.object({ id: Name, name: Name, tool: ToolSchema.optional(), program: z.string().max(40).optional() });
export type PeerSender = z.infer<typeof PeerSenderSchema>;

/** What travels in an outbox: a message for a session of the other machine, or a notice that one of its messages to this
 *  machine was given up on (`sender` its session id there, `about` that message's rid). `at` is when it was written. */
export const PeerItemSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('message'), rid: z.string().min(1).max(200), from: PeerSenderSchema, to: z.string().min(1).max(300),
    text: z.string().min(1).max(PEER_TEXT_MAX), summary: z.string().max(500).optional(), at: z.string().max(40) }),
  z.object({ kind: z.literal('notice'), rid: z.string().min(1).max(200), about: z.string().min(1).max(200), sender: Name, to: z.string().max(300),
    text: z.string().max(PEER_TEXT_MAX), reason: z.string().max(1000), at: z.string().max(40) })
]);
export type PeerItem = z.infer<typeof PeerItemSchema>;

/** One reachable session in a machine's directory, as `ledge who` shows it there. */
export const PeerRowSchema = z.object({ name: Name, tool: z.string().max(40), state: z.string().max(40), project: z.string().max(200).optional(),
  via: z.enum(['ledge', 'openrig']), reachable: z.boolean(), seat: z.string().max(200).optional(), reason: z.string().max(500).optional() });
export type PeerRow = z.infer<typeof PeerRowSchema>;

const Identity = { daemonId: DaemonIdSchema, name: PeerNameSchema, version: z.string().max(40), caps: z.array(z.string().max(40)).max(20) };
/**
 * The frames of a link, both ways. The declaring daemon says `peer.hello` first, the declared one answers `peer.welcome`;
 * `peer.refused` is the remote bridge saying its daemon cannot take a link (older than `/peer`, or not running).
 * An item is answered by its `peer.ack`, sent once the receiver's effect is journaled.
 */
export const PeerFrameSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('peer.hello'), ...Identity }),
  z.object({ type: z.literal('peer.welcome'), ...Identity }),
  z.object({ type: z.literal('peer.refused'), reason: z.enum(['daemon-old', 'daemon-down', 'bad-hello']), version: z.string().max(40).optional() }),
  z.object({ type: z.literal('peer.item'), item: PeerItemSchema }),
  z.object({ type: z.literal('peer.ack'), rid: z.string().min(1).max(200), outcome: z.enum(['accepted', 'queued', 'refused']), reason: z.string().max(1000).optional(),
    code: z.string().max(40).optional(), args: z.record(z.string(), z.string().max(300)).optional() }),
  z.object({ type: z.literal('peer.directory'), rows: z.array(PeerRowSchema).max(500), at: z.string().max(40) })
]);
export type PeerFrame = z.infer<typeof PeerFrameSchema>;
export const isPeerFrameType = (t: unknown): boolean => typeof t === 'string' && t.startsWith('peer.');

/** Where a machine's link stands, as `ledge who` says it. */
export const PeerStateSchema = z.enum(['linked', 'connecting', 'unreachable', 'old', 'daemon-old', 'daemon-down', 'broken', 'identity', 'disabled']);
export type PeerState = z.infer<typeof PeerStateSchema>;
/** One other machine for `ledge who`: `out` a machine this one declares, `in` one that declared this one; its sessions
 *  (`rows`, as last received at `at`, `stale` when the link is down) and how to address it. */
export const PeerStatusSchema = z.object({
  address: z.string().max(80), label: z.string().max(80), direction: z.enum(['out', 'in']), state: PeerStateSchema,
  since: z.string().max(40).optional(), version: z.string().max(40).optional(), at: z.string().max(40).optional(), stale: z.boolean().optional(),
  expired: z.number().int().min(0).optional(), waiting: z.number().int().min(0).optional(),
  identity: z.object({ was: z.string().max(10), now: z.string().max(10) }).optional(),
  rows: z.array(PeerRowSchema).max(500)
});
export type PeerStatus = z.infer<typeof PeerStatusSchema>;

/** The refusal codes a sender reads in its own language (the `code` of a `message.ack`, with its `args`). */
export const PEER_TEXT = {
  machine_unknown: {
    fr: (a: Record<string, string>) => `aucune machine nommée ${a.machine} (machines : ${a.known || 'aucune'})`,
    en: (a: Record<string, string>) => `no machine named ${a.machine} (machines: ${a.known || 'none'})`
  },
  machine_disabled: {
    fr: (a: Record<string, string>) => `${a.machine} est désactivée dans Réglages › Machines`,
    en: (a: Record<string, string>) => `${a.machine} is disabled in Settings › Machines`
  },
  machine_ambiguous: {
    fr: (a: Record<string, string>) => `plusieurs machines s'appellent ${a.machine} (${a.ids}) : écris l'adresse de l'une`,
    en: (a: Record<string, string>) => `several machines are named ${a.machine} (${a.ids}): write one's address`
  },
  address_ambiguous: {
    fr: (a: Record<string, string>) => `${a.to} désigne une session d'ici et une session de ${a.machine} : écris local:${a.to} ou ${a.remote}`,
    en: (a: Record<string, string>) => `${a.to} names a session here and a session on ${a.machine}: write local:${a.to} or ${a.remote}`
  },
  name_elsewhere: {
    fr: (a: Record<string, string>) => `aucune session Ledge nommée ${a.to} ici ; sur ${a.machine} : ledge send ${a.remote}`,
    en: (a: Record<string, string>) => `no Ledge session named ${a.to} here; on ${a.machine}: ledge send ${a.remote}`
  },
  machine_self: {
    fr: (a: Record<string, string>) => `${a.machine} est cette machine-ci`,
    en: (a: Record<string, string>) => `${a.machine} is this very machine`
  },
  not_saved: {
    fr: (a: Record<string, string>) => `message non enregistré pour ${a.machine} : ${a.why}`,
    en: (a: Record<string, string>) => `message not saved for ${a.machine}: ${a.why}`
  },
  machine_old: {
    fr: (a: Record<string, string>) => `Ledge sur ${a.machine} est trop ancien (${a.version}) : mets-le à jour`,
    en: (a: Record<string, string>) => `Ledge on ${a.machine} is too old (${a.version}): update it`
  },
  machine_daemon_old: {
    fr: (a: Record<string, string>) => `le daemon Ledge de ${a.machine} est trop ancien : redémarre-le`,
    en: (a: Record<string, string>) => `the Ledge daemon on ${a.machine} is too old: restart it`
  },
  machine_identity: {
    fr: (a: Record<string, string>) => `${a.machine} a changé d'identité (${a.was} → ${a.now}) : envois bloqués jusqu'à ce que tu l'acceptes`,
    en: (a: Record<string, string>) => `${a.machine} changed identity (${a.was} → ${a.now}): sends are blocked until you accept it`
  },
  outbox_full: {
    fr: (a: Record<string, string>) => `trop de messages en attente pour ${a.machine} (${a.count}) : ${a.machine} n'est pas joignable depuis ${a.since}`,
    en: (a: Record<string, string>) => `too many messages waiting for ${a.machine} (${a.count}): ${a.machine} has been unreachable since ${a.since}`
  },
  no_contact: {
    fr: (a: Record<string, string>) => `${a.to} ne t'a pas écrit depuis plus de ${a.days} jours : réponse refusée`,
    en: (a: Record<string, string>) => `${a.to} has not written to you for more than ${a.days} days: reply refused`
  }
} as const;
export type PeerCode = keyof typeof PEER_TEXT;
export const isPeerCode = (c: unknown): c is PeerCode => typeof c === 'string' && Object.hasOwn(PEER_TEXT, c);

/** What a sender is told when its message waits in the outbox: the link down, or up but not answered in time. */
export const HELD_TEXT = {
  down: { fr: (m: string) => `${m} n'est pas joignable ; il partira dès qu'elle le sera`, en: (m: string) => `${m} is unreachable; it will leave as soon as it is reachable` },
  late: { fr: (m: string) => `transmis à ${m}, sans réponse encore`, en: (m: string) => `passed to ${m}, no answer yet` }
} as const;
