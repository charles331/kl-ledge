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
export function ReplyField({ client, machine, card, ask, settled, answer, onSettled }: {
  client: DaemonClient; machine: string; card: BoardCard;
  /** The ask « Répondre » answers: the card's open one, or the one it was aimed at once settled. */
  ask: HumanAsk | undefined;
  /** Set once `ask` is settled (answered here, or elsewhere): « Répondre » stays, greyed, and sends nothing. */
  settled?: 'sent' | 'already' | undefined;
  answer(qitemId: string, a: HumanAnswer): Promise<OpenRigAnswered>;
  /** The ask was answered from this field (`sent`), or the daemon found it settled already. */
  onSettled?(qitemId: string, end: 'sent' | 'already'): void;
}): JSX.Element {
  const { t } = useI18n();
  const m = t.ide.openrigPage.missions;
  const errorText = useErrorText();
  // « Répondre » stays offered while the drawer knows its ask, even once settled: the field never moves a draft to another mode.
  const others = replyModes(card).filter(x => x !== 'answer');
  const modes: ReplyMode[] = ask ? ['answer', ...others] : others;
  // #196: a seat stopped on an auto-mode refusal asked nothing, so the field starts on « Dire maintenant », which types into its terminal.
  const [mode, setMode] = useState<ReplyMode>(() => (ask && !settled ? 'answer' : card.denied && others.includes('say_now') ? 'say_now' : others[0]!));
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  const shown: ReplyMode = modes.includes(mode) ? mode : modes[0]!;
  const who = card.holder ? seatName(card.holder.seat) : ask ? seatName(ask.from.seat) : '';
  const closed = shown === 'answer' && settled !== undefined;
  const placeholder = shown === 'answer' ? m.placeholders.answer(who) : shown === 'say_now' ? m.placeholders.say_now(who) : m.placeholders[shown];

  const send = async () => {
    const words = text.trim();
    if (!words || busy || closed) return;
    setBusy(true); setSaid(null);
    let ok: boolean, why: string | undefined;
    if (shown === 'answer') {
      if (!ask) return;
      const r = await answer(ask.id, ask.kind === 'parked' ? { kind: 'resolve', text: words } : { kind: 'words', text: words });
      // Answered elsewhere meanwhile: nothing new went, and the field says so (no second answer).
      if (r.ok && r.outcome === 'already') { setBusy(false); setSaid({ ok: true, text: t.asks.already }); setText(''); onSettled?.(ask.id, 'already'); return; }
      if (r.ok) onSettled?.(ask.id, 'sent');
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
        {closed && !said && <span className="orb-mut" role="status">{settled === 'already' ? t.asks.already : `${t.asks.sentTo} ${who}`}</span>}
        {said && <span className={said.ok ? 'orb-ok' : 'orb-err'} role="status">{said.text}</span>}
        <span className="orb-fill" />
        <button type="button" className={shown === 'answer' ? 'orb-send' : 'orb-send sec'} disabled={busy || closed || !text.trim()} onClick={() => void send()}>{m.send}</button>
      </div>
    </div>
  );
}
