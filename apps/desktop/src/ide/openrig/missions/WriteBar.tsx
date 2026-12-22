import { useRef, useState, type JSX } from 'react';
import type { DaemonClient } from '@ledge/fleet';
import { sendNote } from '@ledge/fleet/openrigBoard';
import { useI18n } from '../../../i18n/lang';
import { useErrorText } from './errorText';
import { seatLabels, seatName } from './model';

/**
 * The panel's write bar (docs/mockups/ledge-missions-answer.html, .write): a message to one agent of the mission, said now in its terminal
 * (`openrig.note`). Each agent has its own draft. The words stay with the agent they were written to: while there are some, a push neither
 * changes the recipient nor sends them to another, and an agent that can take none meanwhile stays shown with nothing to send.
 */
export function WriteBar({ client, machine, cardId, recipients, perSeat, onSent }: {
  client: DaemonClient; machine: string; cardId: string;
  /** The seats it can speak to, the first one by default. */ recipients: readonly string[];
  /** The daemon takes a recipient; without it, the note goes to the card's holder, the only one offered. */ perSeat: boolean;
  onSent(): void;
}): JSX.Element | null {
  const { t } = useI18n();
  const m = t.ide.openrigPage.missions;
  const errorText = useErrorText();
  const [chosen, setChosen] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<ReadonlyMap<string, string>>(new Map());
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  const flying = useRef(false);
  const written = (s: string | null): boolean => !!s && !!drafts.get(s)?.trim();
  const to = chosen !== null && (recipients.includes(chosen) || written(chosen)) ? chosen : recipients[0];
  if (to === undefined) return null;
  const able = recipients.includes(to), text = drafts.get(to) ?? '', label = seatLabels([...recipients, to]);
  const send = async () => {
    const words = text.trim();
    if (!words || !able || flying.current) return;
    flying.current = true;
    setBusy(true); setSaid(null); setChosen(to);
    const r = await sendNote(client, machine, { qitemId: cardId, mode: 'say_now', text: words, ...(perSeat ? { to } : {}) });
    flying.current = false;
    setBusy(false);
    if (!r.ok) { setSaid({ ok: false, text: m.failed(errorText(r.error)) }); return; }
    setDrafts(was => { const now = new Map(was); now.delete(to); return now; });
    setSaid({ ok: true, text: m.toldTo(seatName(to)) });
    onSent();
  };
  return (
    <>
      <form className="orb-write" onSubmit={e => { e.preventDefault(); void send(); }}>
        {perSeat && (
          <select aria-label={m.recipient} title={to} value={to} disabled={busy} onChange={e => { setChosen(e.target.value); setSaid(null); }}>
            {!able && <option value={to} disabled>{label(to)}</option>}
            {recipients.map(s => <option key={s} value={s} title={s}>{label(s)}</option>)}
          </select>
        )}
        <input type="text" value={text} maxLength={8000} aria-label={m.writeTo} placeholder={m.writeToPlaceholder} readOnly={busy}
          onChange={e => { setChosen(to); setSaid(null); setDrafts(was => new Map(was).set(to, e.target.value)); }} />
        <button type="submit" disabled={busy || !able || !text.trim()}>{m.send}</button>
      </form>
      {said && <p className={`orb-told ${said.ok ? 'orb-ok' : 'orb-err'}`} role={said.ok ? 'status' : 'alert'}>{said.text}</p>}
    </>
  );
}
