import { useState, type JSX } from 'react';
import type { DaemonClient } from '@ledge/fleet';
import { removeOpenRigSpec } from '@ledge/fleet/openrigSpecs';
import type { SpecEntry } from '@ledge/protocol';
import { Button } from '@ledge/ui/ui/Button';
import { useI18n } from '../../../i18n/lang';
import { tilde } from '../../../openrig/roles/model';
import type { Team } from './model';
import { Refused, useAlive, useSay, Window, type WindowProps } from './window';

/** « Retirer » (#164, `#spec-retirer`): one of the owner's own specs leaves OpenRig's library. OpenRig deletes its YAML and nothing else;
 *  Ledge keeps that text beside it first. */
export function Remove(p: WindowProps & { client: DaemonClient; machine: string; entry: SpecEntry; team: Team | null; up: boolean; onChanged(): void }): JSX.Element {
  const { client, machine, entry, team, up, onClose } = p;
  const { t } = useI18n();
  const c = t.ide.openrigPage.specActions, k = c.removal;
  const say = useSay(k.errors), alive = useAlive();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [end, setEnd] = useState<{ text: string; kept: string } | null>(null);
  const planned = `${tilde(entry.path)}.removed`, off = busy || !up;
  const folder = entry.path.split('/').at(-2) ?? entry.name;
  const run = async () => {
    if (off) return;
    setBusy(true); setFailed(null);
    const r = await removeOpenRigSpec(client, machine, entry.id);
    if (r.ok || r.error === 'uncertain') p.onChanged();
    const kept = r.kept === undefined ? undefined : tilde(r.kept);
    const said = kept !== undefined && (r.ok || r.error === 'uncertain') ? { text: r.ok ? k.done : k.mayStill, kept } : null;
    if (!alive.current) { p.notify(said ? `${said.text} ${said.kept}.` : r.ok ? k.gone : say(r.error)); return; }
    setBusy(false);
    // Kept where the window said it would be: nothing more to read.
    if (r.ok && (!said || kept === planned)) onClose(); else if (said) setEnd(said); else setFailed(say(r.error));
  };
  if (end) return <Window title={k.title(entry.name)} frame={p} foot={<Button variant="primary" onClick={onClose}>{t.close}</Button>}><p role="status">{end.text} <code>{end.kept}</code>.</p></Window>;
  return (
    <Window title={k.title(entry.name)} frame={p} foot={<>
      <Button className="spd-stop" disabled={off} onClick={() => void run()}>{busy ? k.going : k.go}</Button>
      <Button onClick={onClose}>{busy ? t.close : c.cancel}</Button>
    </>}>
      <p>{k.leaves} <code>{planned}</code>.</p>
      <p>{k.stays} <code>{folder}</code>.</p>
      {team && <p>{team.rig ? (team.known ? k.runs : k.sameName)(team.rig.name) : k.noRig}</p>}
      {failed !== null ? <Refused>{failed}</Refused> : !up && <Refused>{c.needsOpenrig}</Refused>}
    </Window>
  );
}
