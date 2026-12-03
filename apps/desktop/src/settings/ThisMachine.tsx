import { useState, type JSX } from 'react';
import { setPeerName, type PeerView } from '@ledge/fleet';
import { Button } from '@ledge/ui/ui/Button';
import { useI18n } from '../i18n/lang';
import { Card, Row } from './controls';
import type { SettingsContext } from './SettingsPage';

/** What a machine's name allows, one character at a time (`PeerNameSchema`: 1 to 32 of them). */
const ALLOWED = /^[A-Za-z0-9._-]$/;
/** The first character a machine's name does not allow, null when it allows them all. */
export function badChar(name: string): string | null {
  for (const ch of name) if (!ALLOWED.test(ch)) return ch;
  return null;
}

/** « Cette machine » in Settings › Machines (mockup ledge-cross-machine, scenarios 10-13): the name other machines give this one.
 *  The hint and the local row always say the name in force (the saved one, or the hostname when none is), never the draft; an
 *  empty field goes back to the hostname. */
export function ThisMachine({ ctx, peer }: { ctx: SettingsContext; peer: PeerView }): JSX.Element {
  const { t } = useI18n();
  const c = t.settings.machines.self;
  const errors = t.settings.machines.errors;
  // A name equal to the hostname is the fallback: the field shows it empty, its placeholder saying it.
  const fallback = peer.hostname ?? peer.name;
  const saved = peer.name === fallback ? '' : peer.name;
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const value = draft ?? saved;
  const bad = badChar(value);
  const can = !saving && bad === null && value !== saved;

  const save = async () => {
    if (!can) return;
    setSaving(true); setFailure(null);
    const r = await setPeerName(ctx.client, value === '' ? null : value);
    setSaving(false);
    if (r.ok) { setDraft(null); ctx.notify(c.saved(r.name ?? (value || fallback)), 'ok'); return; }
    setFailure(r.code === 'name_invalid' ? c.refused(badChar(value) ?? value) : r.code === 'offline' ? errors.offline : errors.timeout);
  };

  const hint = (
    <>
      {c.writeTo}<code>{`${peer.name}:${c.session}`}</code>{c.rule}
      {value === '' && <>{c.empty.before}<code>{fallback}</code>{c.empty.after}</>}
    </>
  );
  return (
    <Card title={c.title} hint={c.hint}>
      <Row label={c.field} hint={hint} error={bad !== null ? c.refused(bad) : failure}>
        {describedBy => (
          <form className="set-actions machine-name" onSubmit={e => { e.preventDefault(); void save(); }}>
            <input
              className="set-input mono" aria-label={c.field} aria-describedby={describedBy} aria-invalid={bad !== null || undefined}
              value={value} placeholder={fallback} maxLength={32} spellCheck={false} autoComplete="off" disabled={saving}
              onChange={e => { setDraft(e.target.value); setFailure(null); }}
            />
            <Button size="sm" variant="outline" type="submit" disabled={!can}>{c.save}</Button>
          </form>
        )}
      </Row>
    </Card>
  );
}
