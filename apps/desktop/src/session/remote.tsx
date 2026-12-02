import { Fragment, type JSX, type ReactNode } from 'react';
import { remoteAddress } from '@ledge/protocol';
import { useI18n } from '../i18n/lang';

/** A session on another machine, from the address the daemon gives its messages (`PC:Nova`, spec #81 §5.2). */
export const remoteOf = remoteAddress;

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
  const remote = remoteOf(name);
  if (!remote) return make(name);
  // The mark starts with the session's name, so that the catalogue's elisions (« d’Echo ») read the name it shows.
  const mark = `${remote.name}\u0000${remote.machine}`;
  const parts = make(mark).split(mark);
  return <>{parts.map((part, i) => <Fragment key={i}>{i > 0 && <Who name={name} />}{part}</Fragment>)}</>;
}
