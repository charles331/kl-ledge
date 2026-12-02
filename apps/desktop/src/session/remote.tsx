import type { JSX, ReactNode } from 'react';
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

/** A sentence of the catalogue that names a session (`make(name)`), with that name shown as `Who` shows it: « Tâche de Nova (PC) ».
 *  A local name gives the plain sentence. */
export function sayWho(make: (name: string) => string, name: string): ReactNode {
  if (!remoteOf(name)) return make(name);
  const mark = '\u0000';
  const [before, after = ''] = make(mark).split(mark);
  return <>{before}<Who name={name} />{after}</>;
}
