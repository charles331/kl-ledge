import { useState, type JSX } from 'react';
import type { DaemonClient } from '@ledge/fleet';
import { setupGate } from '@ledge/fleet/openrigBoard';
import type { GateStatus, OpenRigAction, OpenRigState, Session } from '@ledge/protocol';
import { useI18n } from '../../../i18n/lang';
import { RigConfirm } from '../../rigs/RigConfirm';
import { useErrorText } from './ReplyField';

/** The restart the confirmation describes: OpenRig's daemon, as the gate's `restart` step runs it (what it cuts, the commands). */
const RESTART: OpenRigAction = { kind: 'daemon.restart' };

/**
 * « Ledge comme passerelle » (ledge-openrig-gate-missions.html §2), above the board while the gate is not ready: what is missing, then
 * the owner's click. « Connecter Ledge à OpenRig » (`connect`) says that `ledge` becomes the default person; « Redémarrer OpenRig »
 * (`restart`) asks first with the daemon's confirmation, which lists what it cuts. Nothing changes OpenRig without that click.
 */
export function GateCard({ client, machine, label, gate, state, sessions }: {
  client: DaemonClient; machine: string; label: string; gate: GateStatus; state: OpenRigState | null; sessions: readonly Session[];
}): JSX.Element {
  const { t } = useI18n();
  const g = t.ide.openrigPage.missions.gate;
  const errorText = useErrorText();
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const shownState = gate.state === 'ready' ? 'not_set_up' : gate.state;

  const step = async (s: 'connect' | 'restart') => {
    setConfirm(false); setBusy(true); setFailed(null);
    const r = await setupGate(client, machine, s);
    setBusy(false);
    if (!r.ok) setFailed(g.failed(r.failed ? g.steps[r.failed] : s, errorText(r.error)));
  };

  return (
    <section className="orb-gate" role="region" aria-label={g.title}>
      <div className="orb-gate-h"><b>{g.title}</b><span className="orb-fill" /><span className="orb-pill">{g.state[shownState]}</span></div>
      <div className="orb-gate-b">
        {gate.state === 'openrig_too_old' ? <p>{g.tooOld}</p> : gate.state === 'unreachable' ? <p>{gate.message ?? g.unreachableNote}</p> : <>
          <p>{g.intro}</p>
          <div className="orb-flow">
            <div><b>{g.inbound}</b><span>{g.inboundWhat}</span></div>
            <div><b>{g.outbound}</b><span>{g.outboundWhat}</span></div>
          </div>
          <dl className="orb-kv">
            <dt>{g.person}</dt>
            <dd>{g.personValue} <span className={`orb-pill${gate.isDefault ? ' ok' : ''}`}>{gate.isDefault ? g.isDefault : g.becomesDefault}</span></dd>
          </dl>
          {gate.state === 'not_set_up' && <p className="orb-warn">{g.connectNote}</p>}
          {gate.state === 'needs_restart' && <p className="orb-warn">{g.restartNote}</p>}
          {confirm && state && <RigConfirm action={RESTART} state={state} sessions={sessions} machine={machine} label={label} onConfirm={() => void step('restart')} onCancel={() => setConfirm(false)} />}
          {failed && <p className="orb-err" role="alert">{failed}</p>}
          <div className="orb-acts">
            {gate.state === 'not_set_up' && <button type="button" className="p" disabled={busy} onClick={() => void step('connect')}>{busy ? g.working : g.connect}</button>}
            {gate.state === 'needs_restart' && !confirm && <button type="button" className="p" disabled={busy || !state} onClick={() => setConfirm(true)}>{busy ? g.working : g.restart}</button>}
          </div>
        </>}
      </div>
    </section>
  );
}
