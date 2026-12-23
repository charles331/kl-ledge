import { useRef, useState, type JSX } from 'react';
import type { DaemonClient } from '@ledge/fleet';
import { sendNote } from '@ledge/fleet/openrigBoard';
import type { BoardCard } from '@ledge/protocol';
import { useI18n } from '../../../i18n/lang';
import { useErrorText } from './errorText';
import { newId, seatLabels, seatName } from './model';
import { waits } from './Need';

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
          <select aria-label={m.recipient} title={to} value={to} {...waits(busy)} onChange={e => { if (busy) return; setChosen(e.target.value); setSaid(null); }}>
            {!able && <option value={to} disabled>{label(to)}</option>}
            {recipients.map(s => <option key={s} value={s} title={s}>{label(s)}</option>)}
          </select>
        )}
        <input type="text" value={text} maxLength={8000} aria-label={m.writeTo} placeholder={m.writeToPlaceholder} readOnly={busy}
          onChange={e => { setChosen(to); setSaid(null); setDrafts(was => new Map(was).set(to, e.target.value)); }} />
        <button type="submit" {...waits(busy || !able || !text.trim())}>{m.send}</button>
      </form>
      <Told said={said} />
    </>
  );
}

/** How the last send ended. The region is there before its text, so that a screen reader says it. */
function Told({ said }: { said: { ok: boolean; text: string } | null }): JSX.Element {
  return <><p className={said?.ok ? 'orb-told orb-ok' : 'orb-quiet'} role="status">{said?.ok ? said.text : ''}</p>{said && !said.ok && <p className="orb-told orb-err" role="alert">{said.text}</p>}</>;
}

/** The relaunches that may have gone, by their delivery and words: sent again, even from a panel opened anew, one keeps its id and makes no
 *  second row. The same words after the card was live again, or long after, are new work: with the old id OpenRig would create nothing. */
const unsure = new Map<string, { id: string; at: number }>();
/** How long after it was first sent an uncertain relaunch may be sent again as the same one. A relaunch outside a mission is a card of its
 *  own, and never makes the first one live again. */
const RETRY_MS = 10 * 60_000;

/** « Relancer » on a delivered or archived card (docs/mockups/ledge-openrig-board-archive.md): a new request linked to this one, in the
 *  look of the write bar. */
export function RelaunchBar({ client, machine, card, onSent }: { client: DaemonClient; machine: string; card: Pick<BoardCard, 'id' | 'since'>; onSent(): void }): JSX.Element {
  const { t } = useI18n();
  const m = t.ide.openrigPage.missions;
  const errorText = useErrorText();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  const flying = useRef(false);
  const send = async () => {
    const words = text.trim();
    if (!words || flying.current) return;
    flying.current = true;
    setBusy(true); setSaid(null);
    const key = JSON.stringify([machine, card.id, card.since, words]), was = unsure.get(key), now = Date.now();
    const { id } = was && now - was.at < RETRY_MS ? was : { id: newId() };
    if (id !== was?.id) unsure.set(key, { id, at: now });
    const r = await sendNote(client, machine, { qitemId: card.id, mode: 'relaunch', text: words, relaunchId: id });
    // OpenRig refuses the id of a row that went to another agent since: the next click is a new relaunch.
    if (r.ok || r.error === 'refused') unsure.delete(key);
    flying.current = false;
    setBusy(false);
    setSaid(r.ok ? { ok: true, text: m.sent } : { ok: false, text: m.failed(errorText(r.error)) });
    if (r.ok) { setText(''); onSent(); }
  };
  return (
    <>
      <form className="orb-write" onSubmit={e => { e.preventDefault(); void send(); }}>
        <input type="text" value={text} maxLength={8000} aria-label={m.relaunchPlaceholder} placeholder={m.relaunchPlaceholder} readOnly={busy} onChange={e => { setText(e.target.value); setSaid(null); }} />
        <button type="submit" title={m.relaunchFoot} {...waits(busy || !text.trim())}>{m.relaunch}</button>
      </form>
      <Told said={said} />
    </>
  );
}
