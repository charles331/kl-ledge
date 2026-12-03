import { useState, type JSX } from 'react';
import type { PeerStatus } from '@ledge/protocol';
import { acceptPeerIdentity } from '@ledge/fleet';
import { Button } from '@ledge/ui/ui/Button';
import { Icon, ICONS } from '@ledge/ui/ui/icons';
import { useI18n } from '../i18n/lang';
import type { SettingsContext } from './SettingsPage';

/** A machine of « Vos machines » whose daemon changed identity (mockup ledge-cross-machine, scenarios 14-17): the old and the new
 *  identity, what waits to be sent there, and the choice, which unblocks the link. Choosing nothing leaves everything blocked,
 *  so there is no « later »: the well stays until the user chooses, and the daemon's `peer.state` takes it away. */
export function IdentityChange({ ctx, status, label }: { ctx: SettingsContext; status: PeerStatus & { identity: NonNullable<PeerStatus['identity']> }; label: string }): JSX.Element {
  const { t } = useI18n();
  const c = t.settings.machines;
  const ci = c.identity;
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const waiting = status.waiting ?? 0;
  const { was, now } = status.identity;

  const accept = async (mode: 'send' | 'drop') => {
    setBusy(true); setFailure(null);
    const r = await acceptPeerIdentity(ctx.client, status.address, mode);
    setBusy(false);
    // The counts are the daemon's: an item may have expired since the well counted it.
    if (r.ok) { ctx.notify(mode === 'send' ? ci.sent(label, r.sent) : ci.dropped(label, r.dropped), 'ok'); return; }
    // Nothing to accept any more, or the machine removed meanwhile: its `peer.state` takes the well or the row away.
    if (r.code === 'offline') setFailure(c.errors.offline);
    else if (r.code === 'timeout') setFailure(c.errors.timeout);
  };

  const side = (s: typeof was) => <><b>{s.name}</b> · {c.version(s.version)} · <code>{s.id6}</code></>;
  return (
    <div role="alert" className="set-well warn machine-identity">
      <span><strong>{ci.title(label)}</strong></span>
      <dl className="machine-ids">
        <dt>{ci.before}</dt><dd>{side(was)}</dd>
        <dt>{ci.now}</dt><dd>{side(now)}</dd>
      </dl>
      <span className="machine-why">{ci.pending(waiting, label)} {ci.why}</span>
      <div className="set-actions">
        {waiting === 0
          ? <Button size="sm" variant="primary" disabled={busy} onClick={() => void accept('send')}>{ci.only}</Button>
          : <>
            <Button size="sm" variant="primary" disabled={busy} onClick={() => void accept('send')}>{ci.send(waiting)}</Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void accept('drop')}>{ci.drop(waiting)}</Button>
          </>}
      </div>
      {failure && <div role="alert" className="set-well bad"><Icon d={ICONS.close.d} size={14} /><span>{failure}</span></div>}
    </div>
  );
}
