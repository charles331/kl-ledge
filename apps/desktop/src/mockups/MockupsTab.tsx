import type { JSX } from 'react';
import type { DaemonClient } from '@ledge/fleet';
import type { Tab } from '../workspace/model';
import { MockupsList } from './MockupsList';
import { useSessionMockups } from './useMockups';

export interface MockupsTabProps { tab: Tab; client: DaemonClient; /** The session's machine, when it is not this PC. */ machine?: string }

/** « ▣ Maquettes · {session} » (card 9, A): in the IDE, the session's mockups in a tab of their own, beside the session in a linked group.
 *  A row opens the preview in this same group (`from`). The tab is opened only by « ▣ n », shown only to a daemon that serves mockups. */
export function MockupsTab({ tab, client, machine }: MockupsTabProps): JSX.Element {
  const mk = useSessionMockups(client, tab.ref, true);
  return (
    <div className="mk-tab">
      <MockupsList origin={{ kind: 'session', id: tab.ref }} items={mk.items} more={mk.more} onAll={() => void mk.reload(true)} from={tab} {...(machine ? { machine } : {})} />
    </div>
  );
}
