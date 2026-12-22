import { useRef, useState, type JSX } from 'react';
import type { DaemonClient } from '@ledge/fleet';
import { sendUnblock, useCardDetail } from '@ledge/fleet/openrigBoard';
import type { BoardCard, HumanAnswer, HumanAsk, OpenRigAnswered, OpenRigUnblock } from '@ledge/protocol';
import { AskCard, AskDone } from '../../../asks/AskCard';
import { useI18n } from '../../../i18n/lang';
import { actOf, useAge, useKindLabel } from './Card';
import { DeniedBlock } from './Denied';
import { cardOfRow, gesturesOf, seatName, type Gesture } from './model';
import { ReplyField, useErrorText } from './ReplyField';

type Tab = 'thread' | 'proofs' | 'history';
/** A gesture waiting for its form (the seat of a reassign, a reason) before it goes. */
type Pending = Exclude<Gesture, 'goto' | 'wake'>;

/**
 * A card's drawer (board-flow §1, §7, §8): its thread with the ask's options (`AskCard`), its proofs and its history of handoffs, the
 * unblock gestures the card offers (each with what it will do written under it), and the reply field. Opening it asks the card's
 * detail (`openrig.card`): the daemon counts its updates seen from then. Keyed by the card: another card starts afresh.
 */
export function Drawer({ client, machine, card, cards, asks, laneTitle, answer, onOpen, onClose, sessionOf, onOpenSession }: {
  client: DaemonClient; machine: string; card: BoardCard; cards: readonly BoardCard[]; asks: readonly HumanAsk[]; laneTitle: string;
  /** #196: the id of a seat's session as Ledge sees it on this machine, if it does; `onOpenSession` opens it in a tab. */
  sessionOf?(seat: string): string | undefined; onOpenSession?(id: string): void;
  answer(qitemId: string, a: HumanAnswer): Promise<OpenRigAnswered>;
  onOpen(id: string): void; onClose(): void;
}): JSX.Element {
  const { t } = useI18n();
  const m = t.ide.openrigPage.missions;
  const age = useAge(), label = useKindLabel(), errorText = useErrorText();
  const { loading, detail } = useCardDetail(client, machine, card.id);
  const [tab, setTab] = useState<Tab>('thread');
  const [pending, setPending] = useState<Pending | null>(null);
  const [to, setTo] = useState(''), [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  const [ended, setEnded] = useState<ReadonlyMap<string, 'sent' | 'already'>>(new Map());

  // OpenRig lists open asks only: one settled elsewhere (the TUI, another screen) leaves `asks`, and its card may leave « À toi ».
  // The drawer keeps every ask it has shown, so a settled one stays in the thread, greyed, instead of vanishing.
  const seen = useRef(new Map<string, HumanAsk>());
  const listed = card.asks.map(id => asks.find(a => a.id === id)).filter((a): a is HumanAsk => a !== undefined);
  for (const a of listed) seen.current.set(a.id, a);
  const mine = [...seen.current.values()];
  const endOf = (a: HumanAsk): 'sent' | 'already' | undefined => ended.get(a.id)
    ?? (!listed.includes(a) || (a.questions.length > 0 && a.questions.every(q => q.answer)) ? 'already' : undefined);
  const open = mine.find(a => !endOf(a));
  // What « Répondre » aims at: the open ask, or once none is left, the one it was aimed at, settled.
  const target = open ?? mine[0];
  const holder = card.holder ? seatName(card.holder.seat) : '';
  const gestures = gesturesOf(card, cards);
  const act = actOf(card);

  const run = async (g: Exclude<Gesture, 'goto'>) => {
    setBusy(true); setSaid(null);
    const u: Omit<OpenRigUnblock, 'type' | 'requestId' | 'machineId'> = { qitemId: card.id, gesture: g, ...(g === 'reassign' ? { to: to.trim() } : {}), ...(reason.trim() ? { reason: reason.trim() } : {}) };
    const r = await sendUnblock(client, machine, u);
    setBusy(false);
    if (r.ok) { setPending(null); setTo(''); setReason(''); setSaid({ ok: true, text: m.done }); } else setSaid({ ok: false, text: m.failed(errorText(r.error)) });
  };
  const gestureButton = (g: Gesture, i: number) => {
    const name = g === 'wake' ? m.gestures.wake(holder) : m.gestures[g];
    const go = () => {
      if (g === 'goto') { const target = cardOfRow(cards, card.waitsOn?.qitemId); if (target) onOpen(target.id); return; }
      if (g === 'wake') { void run('wake'); return; }
      setPending(g); setSaid(null);
    };
    return (
      <div key={g} className="orb-gesture">
        <button type="button" className={i === 0 ? 'p' : ''} disabled={busy} aria-pressed={pending === g} onClick={go}>{name}</button>
        <p>{m.gestureNotes[g]}</p>
      </div>
    );
  };

  const thread = (
    <div className="orb-scroll">
      <div className="orb-thread">
        {loading && <p className="orb-mut" role="status">{m.loading}</p>}
        {detail?.error && <p className="orb-err" role="status">{errorText(detail.error)}</p>}
        {detail && !detail.error && detail.thread.length === 0 && mine.length === 0 && <p className="orb-mut">{m.noThread}</p>}
        {detail?.thread.map((e, i) => {
          const me = e.by === 'ledge@external';
          return (
            <div key={`${e.at}-${i}`} className={`orb-ev ${e.kind}`}>
              <span className={`orb-av${me ? ' me' : ''}`} aria-hidden="true">{(me ? m.you : seatName(e.by)).charAt(0).toUpperCase()}</span>
              <div>
                <div className="orb-ev-h"><strong>{me ? m.you : seatName(e.by)}</strong>{!me && <span className="mono">{e.by}</span>}<time dateTime={e.at}>{age(e.at)}</time></div>
                <p>{e.text}</p>
              </div>
            </div>
          );
        })}
        {/* #196: the auto-mode refusal closes the thread, above the seat's own ask when it asked one too. */}
        <DeniedBlock card={card} session={card.holder ? sessionOf?.(card.holder.seat) : undefined} onOpenSession={id => onOpenSession?.(id)} />
        {mine.map(a => {
          // Answered here, or settled elsewhere: no button left to press twice.
          const end = endOf(a);
          return (
            <div key={a.id} className="ask-col orb-ask">
              {end ? <AskDone end={end} name={seatName(a.from.seat)} role={a.from.role} />
                : <AskCard ask={a} session={undefined} answer={answer} onDone={e => setEnded(x => new Map(x).set(a.id, e))} />}
            </div>
          );
        })}
        {gestures.length > 0 && (
          <div className="orb-unblock">
            <div className="orb-gestures">{gestures.map(gestureButton)}</div>
            {pending && (
              <div className="orb-form">
                {pending === 'reassign' && <label>{m.toSeat}<input type="text" value={to} placeholder={m.toSeatPlaceholder} aria-label={m.toSeat} onChange={e => setTo(e.target.value)} /></label>}
                <label>{m.reason}<input type="text" value={reason} aria-label={m.reason} onChange={e => setReason(e.target.value)} /></label>
                <div className="orb-form-go">
                  <button type="button" className="p" disabled={busy || (pending === 'reassign' && !to.trim())} onClick={() => void run(pending)}>{m.confirm}</button>
                  <button type="button" disabled={busy} onClick={() => setPending(null)}>{m.cancelForm}</button>
                </div>
              </div>
            )}
            {said && <p className={said.ok ? 'orb-ok' : 'orb-err'} role="status">{said.text}</p>}
          </div>
        )}
      </div>
    </div>
  );
  const proofs = (
    <div className="orb-scroll">
      <div className="orb-proofs">
        {loading && <p className="orb-mut" role="status">{m.loading}</p>}
        {detail && detail.proofs.length === 0 && <p className="orb-mut">{m.noProofs}</p>}
        {detail?.proofs.map((p, i) => <div key={`${p.kind}-${i}`}><span>{m.proofKinds[p.kind]}</span><span className="mono" title={p.ref}>{p.label}</span></div>)}
      </div>
    </div>
  );
  const history = (
    <div className="orb-scroll">
      <div className="orb-lin">
        {loading && <p className="orb-mut" role="status">{m.loading}</p>}
        {detail && detail.history.length === 0 && <p className="orb-mut">{m.noHistory}</p>}
        {detail?.history.map((h, i, all) => (
          <div key={`${h.at}-${i}`} className={`orb-lstep${i === all.length - 1 && card.column !== 'delivered' ? ' now' : ''}`}>
            <i aria-hidden="true" />
            <div><b>{seatName(h.to)}</b> <span className="mono">{h.to}</span><p>{seatName(h.from)} → {seatName(h.to)} · {h.state}</p></div>
            <time dateTime={h.at}>{age(h.at)}</time>
          </div>
        ))}
      </div>
    </div>
  );

  return (
    <aside className="orb-drawer" aria-label={m.drawer(card.title)} onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}>
      <button type="button" className="orb-x" aria-label={m.close} title={m.close} onClick={onClose}>✕</button>
      <div className="orb-task-h">
        <div className="orb-crumb">{laneTitle}<span>›</span>{m.columns[card.column]}<span>›</span>{label(card)}</div>
        <h3>{card.title}</h3>
        {card.holder && (
          <div className="orb-live">
            <span className="kc-av" aria-hidden="true">{holder.charAt(0).toUpperCase()}</span><span className={`kc-act act-${act}`} aria-hidden="true" />
            <span className="orb-what"><b>{holder}</b> · <span className="mono">{card.holder.seat}</span></span>
            <time dateTime={card.since}>{age(card.since)}</time>
          </div>
        )}
      </div>
      <div className="orb-dtabs" role="tablist">
        {(['thread', 'proofs', 'history'] as const).map(k => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{m.tabs[k]}</button>
        ))}
      </div>
      {tab === 'thread' ? thread : tab === 'proofs' ? proofs : history}
      {tab === 'thread' && <ReplyField client={client} machine={machine} card={card} ask={target} settled={target ? endOf(target) : undefined} answer={answer}
        onSettled={(id, e) => setEnded(x => new Map(x).set(id, e))} />}
    </aside>
  );
}
