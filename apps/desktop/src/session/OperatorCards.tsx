import type { JSX, ReactNode } from 'react';
import { splitId, type DaemonClient } from '@ledge/fleet';
import { useOpenRigMissions } from '@ledge/fleet/openrigMissions';
import type { Mission, MissionChild, Session } from '@ledge/protocol';
import { useI18n, type Lang } from '../i18n/lang';
import { cls } from '../shell/cls';
import { fmtDur, timeMark } from './exchanges';
import { nameOf, seatSession } from './RigItems';
import { Card } from './SideCard';
import '../styles/operator-cards.css';

/**
 * #54: the kernel operator's thread, « Missions », in the « Résumé de la session » column (docs/mockups/ledge-operator-rigs-panel.html,
 * version C; its « Échanges » card was removed, #65). What OpenRig keeps, read by the daemon (openrig.missions).
 * The texts the mockup does not show (states, variants) are in t…q54, validated by the owner (« AA Oui »).
 */

/** The thread of the seat Ledge's requests go to carries the card: the receiver OpenRig names (the coordinator, #163), else (no
 *  receiver, as from an older daemon) the kernel's operator seat (`operator.agent`). */
export const isOperatorThread = (s: Session, receiver: string | undefined): boolean =>
  receiver !== undefined ? s.rig?.seat === receiver : s.rig?.role === 'operator.agent' && (s.rig.seat.split('@')[1] ?? '') === 'kernel';

/** A seat as the thread names it: its Ledge session's name, else its seat. */
function useSeatName(machine: string): (address: string) => string {
  return (address: string) => nameOf(address, seatSession(address, machine));
}

/** How long since `at`, in whole minutes past the first (« 34 min », « 1 h 31 »). */
const age = (at: string, now: number, lang: Lang): string => fmtDur(Math.max(60_000, Math.floor((now - Date.parse(at)) / 60_000) * 60_000), lang);

export function OperatorCards({ client, session, now }: { client: DaemonClient; session: Session; now: number }): JSX.Element | null {
  const machine = splitId(session.id)?.machine ?? 'local';
  const { read, error, stale } = useOpenRigMissions(client, machine);
  // A daemon that predates #54, or a machine gone: no card rather than an empty one that would read as « nothing ».
  if (error === 'outdated' || (!read && error === 'offline')) return null;
  if (!read) return null;
  return <MissionsCard read={read} stale={stale} machine={machine} now={now} />;
}

type Read = NonNullable<ReturnType<typeof useOpenRigMissions>['read']>;

function MissionsCard({ read, stale, machine, now }: { read: Read; stale: boolean; machine: string; now: number }): JSX.Element {
  const { t } = useI18n();
  const q = t.session.thread.q54;
  const body: ReactNode = read.openrig !== 'ok' ? <p className="oc-note">{q.openrig[read.openrig]}</p>
    : read.operator === null ? <p className="oc-note">{q.noOperator}</p>
    : read.missions.length === 0 && !read.partial && !stale ? <p className="oc-note">{q.noMission}</p>
    : read.missions.map(m => <MissionRow key={m.rootQitemId} m={m} machine={machine} now={now} />);
  return (
    <Card title={t.session.thread.missions.title} count={read.openrig === 'ok' && read.operator !== null ? String(read.missions.length) : undefined}>
      <div className="oc-body">
        {(stale || (read.openrig === 'ok' && read.partial)) && <p className="oc-warn" role="status">{q.partial}</p>}
        {body}
      </div>
    </Card>
  );
}

function MissionRow({ m, machine, now }: { m: Mission; machine: string; now: number }): JSX.Element {
  const { t, lang } = useI18n();
  const tm = t.session.thread.missions, q = t.session.thread.q54;
  const name = useSeatName(machine);
  const wait = m.waitsOn === null ? (m.state === 'in-progress' ? tm.working : null)
    : m.waitsOn.kind === 'external' ? q.waitsExternal(m.waitsOn.text)
    : m.waitsOn.title === null ? q.waitsUnreadable
    : tm.waits(m.waitsOn.title, name(m.waitsOn.holder ?? ''));
  // The mockup's colours: « en cours » green, « en attente » amber (as its #40 card), « bloquée » amber too.
  const pill = m.state === 'in-progress' ? 'oc-run' : 'oc-blk';
  return (
    <div className="oc-mis">
      <div className="oc-mm">
        <span className={cls('oc-pill', pill)}>{m.state === 'blocked' ? q.blocked : tm.state[m.state]}</span>
        <span>{tm.since(timeMark(m.since, now, lang))}</span>
        <span className="oc-rt">{m.rig}</span>
      </div>
      <div className="oc-mt">
        {m.title}
        {m.partial && <span className="oc-partial" title={q.missionPartial} aria-label={q.missionPartial}>⚠</span>}
      </div>
      <div className="oc-mm"><span><b>{name(m.from)}</b> → <b>{name(m.to)}</b>{wait && <> · {wait}</>}</span></div>
      {m.lastNote && <div className="oc-mm oc-last"><span>{timeMark(m.lastNote.at, now, lang)} · « {m.lastNote.text} »</span></div>}
      {(m.children.length > 0 || m.closed.count > 0) && (
        <div className="oc-steps">
          {m.children.map(c => <ChildRow key={c.qitemId} c={c} machine={machine} now={now} />)}
          {m.closed.count > 0 && (
            <div className="oc-stp oc-d">
              <span className="oc-m" aria-hidden="true">✓</span>
              <span className="oc-s"><b>{tm.closed(m.closed.count)}</b>{m.closed.titles.length > 0 && <> · {m.closed.titles.join(', ')}</>}</span>
              <span className="oc-tm" />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function ChildRow({ c, machine, now }: { c: MissionChild; machine: string; now: number }): JSX.Element {
  const { lang } = useI18n();
  const name = useSeatName(machine);
  return (
    <div className={cls('oc-stp', c.state === 'blocked' ? 'oc-b' : c.state === 'in-progress' ? 'oc-r' : 'oc-p')}>
      <span className="oc-m" aria-hidden="true" />
      <span className="oc-s"><b>{c.title}</b> · {name(c.holder)}</span>
      <span className="oc-tm">{age(c.since, now, lang)}</span>
    </div>
  );
}
