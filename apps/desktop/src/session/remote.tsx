import { createContext, Fragment, type JSX, type ReactNode } from 'react';
import { remoteAddress, type PeerStatus } from '@ledge/protocol';
import { useI18n } from '../i18n/lang';

/** A session on another machine, from the address the daemon gives its messages (`PC:Nova`, spec #81 §5.2). */
export const remoteOf = remoteAddress;

/** What Desktop knows of the names daemons give machines (#81, « voir son fil » on a sender from another machine): this
 *  machine's own name, as the others write it, and the address the local daemon writes for each machine it declares (its
 *  label, or its id when the label cannot serve), with the Desktop machine behind it. */
export interface MachineNames { self: string | null; out: ReadonlyMap<string, string> }
export const MachineNames = createContext<MachineNames>({ self: null, out: new Map() });
export function machineNames(peer: { name: string; machines: readonly PeerStatus[] } | null | undefined, machines: readonly { id: string; label: string }[]): MachineNames {
  const out = new Map<string, string>();
  for (const p of peer?.machines ?? []) {
    if (p.direction !== 'out') continue;
    // The daemon writes the id when the label clashes or cannot be an address, so an id match is the machine; a label is
    // used only when it names one machine alone, and anything else stays unresolved rather than guessed.
    const byId = machines.filter(m => m.id === p.address);
    const hit = byId.length > 0 ? byId : machines.filter(m => m.id !== 'local' && m.label === p.address);
    if (hit.length === 1) out.set(p.address, hit[0]!.id);
  }
  return { self: peer?.name ?? null, out };
}
/** The Desktop machine an address's machine part names, in the thread of a session on `on`. In a local thread the local daemon
 *  wrote it; in another machine's thread that daemon did, and Desktop knows only how it writes this machine: its own name. */
export function machineNamed(part: string, on: string, names: MachineNames): string | undefined {
  if (on === 'local') return names.out.get(part);
  return names.self !== null && part === names.self ? 'local' : undefined;
}

/** A sender or a receiver as every front shows one from another machine (mockup ledge-cross-machine, point 1): « Nova (PC) », the
 *  machine muted, the address to type as the tooltip. A local one keeps its bare name. */
export function Who({ name, title }: { name: string; /** A local name's tooltip (its whole name, where it may be cut). */ title?: string }): JSX.Element {
  const { t } = useI18n();
  const remote = remoteOf(name);
  if (!remote) return <strong title={title}>{name}</strong>;
  return <strong className="remote-who" title={t.session.message.address(name)}>{remote.name}<span className="remote-machine"> ({remote.machine})</span></strong>;
}

/** The same as plain text, where only a string goes (a tab's title, a tooltip): « Nova (PC) »; a local name as it is. */
export function whoText(name: string): string {
  const remote = remoteOf(name);
  return remote ? `${remote.name} (${remote.machine})` : name;
}

/** A sentence of the catalogue that names a session (`make(name)`), with that name shown as `Who` shows it: « Tâche de Nova (PC) ».
 *  A local name gives the plain sentence. */
export function sayWho(make: (name: string) => string, name: string): ReactNode {
  return sayWhos(make as (...names: string[]) => string, [name]);
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** The same for a sentence that names several sessions (`make(giver, owner)`): « de Nova (PC) à VM-test ». */
export function sayWhos(make: (...names: string[]) => string, names: readonly string[]): ReactNode {
  const byMark = new Map<string, string>();
  // Each mark starts with the session's name, so that the catalogue's elisions (« d’Echo ») read the name it shows.
  const args = names.map(name => {
    const remote = remoteOf(name);
    if (!remote) return name;
    const mark = `${remote.name}\u0000${remote.machine}\u0000`;
    byMark.set(mark, name);
    return mark;
  });
  if (byMark.size === 0) return make(...names);
  const parts = make(...args).split(new RegExp(`(${[...byMark.keys()].map(escape).join('|')})`));
  return <>{parts.map((part, i) => { const name = byMark.get(part); return name !== undefined ? <Who key={i} name={name} /> : <Fragment key={i}>{part}</Fragment>; })}</>;
}
