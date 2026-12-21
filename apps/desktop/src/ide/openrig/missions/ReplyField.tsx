import { useState, type JSX } from 'react';
import type { DaemonClient } from '@ledge/fleet';
import { sendNote } from '@ledge/fleet/openrigBoard';
import type { BoardCard, HumanAnswer, HumanAsk, OpenRigAnswered } from '@ledge/protocol';
import { useI18n } from '../../../i18n/lang';
import { replyModes, seatName, type ReplyMode } from './model';

/** The words of an error code as the board says them (`errors`), the code itself when it has none. */
export function useErrorText(): (code: string | undefined) => string {
  const { t } = useI18n();
  const e = t.ide.openrigPage.missions.errors;
  return code => (code ? e[code] ?? code : '');
}

/**
 * The drawer's reply field (board-flow §8 c): « Répondre » (the card's open ask, as `openrig.answer`: it unblocks and wakes),
 * « Commenter », « Dire maintenant » and « Relancer » (`openrig.note`). Only the modes `replyModes` gives the card are offered.
 */
export function ReplyField({ client, machine, card, ask, answer }: {
  client: DaemonClient; machine: string; card: BoardCard;
  /** The open ask « Répondre » answers (the card's first one this screen knows). */
  ask: HumanAsk | undefined;
  answer(qitemId: string, a: HumanAnswer): Promise<OpenRigAnswered>;
}): JSX.Element {
  const { t } = useI18n();
  const m = t.ide.openrigPage.missions;
  const errorText = useErrorText();
  const modes = replyModes(card).filter(x => x !== 'answer' || ask !== undefined);
  const [mode, setMode] = useState<ReplyMode>(modes[0]!);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  const shown: ReplyMode = modes.includes(mode) ? mode : modes[0]!;
  const who = card.holder ? seatName(card.holder.seat) : ask ? seatName(ask.from.seat) : '';
  const placeholder = shown === 'answer' ? m.placeholders.answer(who) : shown === 'say_now' ? m.placeholders.say_now(who) : m.placeholders[shown];

  const send = async () => {
    const words = text.trim();
    if (!words || busy) return;
    setBusy(true); setSaid(null);
    let ok: boolean, why: string | undefined;
    if (shown === 'answer' && ask) {
      const r = await answer(ask.id, ask.kind === 'parked' ? { kind: 'resolve', text: words } : { kind: 'words', text: words });
      // Answered elsewhere meanwhile: nothing new went, and the field says so (no second answer).
      if (r.ok && r.outcome === 'already') { setBusy(false); setSaid({ ok: true, text: t.asks.already }); setText(''); return; }
      ok = r.ok; why = r.error === 'refused' ? r.message ?? r.error : r.error;
    } else {
      const r = await sendNote(client, machine, { qitemId: card.id, mode: shown as Exclude<ReplyMode, 'answer'>, text: words });
      ok = r.ok; why = r.error;
    }
    setBusy(false);
    if (ok) { setText(''); setSaid({ ok: true, text: m.sent }); } else setSaid({ ok: false, text: m.failed(errorText(why)) });
  };

  return (
    <div className="orb-composer">
      <div className="orb-modes" role="group" aria-label={m.modes.answer}>
        {modes.map(k => (
          <button key={k} type="button" role="radio" aria-checked={k === shown} className={k === shown ? 'on' : ''} onClick={() => { setMode(k); setSaid(null); }}>{m.modes[k]}</button>
        ))}
      </div>
      <textarea value={text} placeholder={placeholder} aria-label={placeholder} disabled={busy} onChange={e => setText(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void send(); } }} />
      <div className="orb-foot">
        <span>{m.foot[shown]}</span>
        {said && <span className={said.ok ? 'orb-ok' : 'orb-err'} role="status">{said.text}</span>}
        <span className="orb-fill" />
        <button type="button" className={shown === 'answer' ? 'orb-send' : 'orb-send sec'} disabled={busy || !text.trim()} onClick={() => void send()}>{m.send}</button>
      </div>
    </div>
  );
}
