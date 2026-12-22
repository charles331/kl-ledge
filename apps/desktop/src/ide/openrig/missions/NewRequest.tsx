import { useEffect, useRef, useState, type JSX } from 'react';
import type { DaemonClient } from '@ledge/fleet';
import { sendRequest } from '@ledge/fleet/openrigBoard';
import type { OpenRigRequest } from '@ledge/protocol';
import { useI18n } from '../../../i18n/lang';
import { useErrorText } from './ReplyField';

/** The person whose requests these are: never the coordinator agent (`coord-agent@ledge`), which only receives them. */
export const PERSON = 'ledge@external';
const newId = (): string => (globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`);

type To = 'coordinator' | 'team' | 'seat';

/**
 * « Nouvelle demande » (#194; docs/mockups/ledge-openrig-new-request.html §1): the request, its expected result, the mission (by default
 * « Ledge choisit », which sends none and lets the coordinator attach it), and who gets it: Ledge, the chosen mission's team, or one of
 * the machine's started seats. No project nor branch: Ledge reads the project in the request. Its id is made once per dialog, so a retry
 * after an uncertain end never creates a second row.
 */
export function NewRequest({ client, machine, machineLabel, coordinator, missions, seats, onClose }: {
  client: DaemonClient; machine: string; machineLabel: string; coordinator: string | null;
  missions: ReadonlyArray<{ id: string; title: string }>; seats: readonly string[]; onClose(): void;
}): JSX.Element {
  const { t } = useI18n();
  const m = t.ide.openrigPage.missions, d = m.dialog;
  const errorText = useErrorText();
  const id = useRef(newId());
  const [text, setText] = useState(''), [doneWhen, setDoneWhen] = useState('');
  const [mission, setMission] = useState(''), [picked, setPicked] = useState<To>('coordinator'), [seatPicked, setSeat] = useState('');
  const [urgency, setUrgency] = useState<'routine' | 'urgent'>('routine'), [askBeforeTeam, setAskBeforeTeam] = useState(true);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);

  const missionTitle = missions.find(x => x.id === mission)?.title ?? mission;
  // « L'équipe de la mission » needs an existing mission: with « Ledge choisit » back in the field, the request goes to Ledge again.
  // « Un agent précis » likewise needs a started seat; one that stopped since it was picked gives way to the first still running.
  const to: To = (picked === 'team' && !mission) || (picked === 'seat' && seats.length === 0) ? 'coordinator' : picked;
  // The fallback becomes the choice (mockup `sync()`): the team or the agent coming back must not re-check itself unseen.
  useEffect(() => { if (to !== picked) setPicked(to); }, [to, picked]);
  const seat = seats.includes(seatPicked) ? seatPicked : seats[0] ?? '';
  /** Something typed: a stray click or a drag ending on the backdrop must not throw it away (Escape and « Annuler » still close). */
  const typed = [text, doneWhen].some(v => v.trim() !== '');
  const ready = text.trim() !== '' && (to !== 'seat' || seat !== '');
  const send = async () => {
    if (!ready || busy) return;
    setBusy(true); setError(null);
    const target: OpenRigRequest['target'] = to === 'seat' ? { kind: 'seat', seat } : to === 'team' ? { kind: 'mission', id: mission } : { kind: 'coordinator' };
    const r = await sendRequest(client, machine, {
      id: id.current, text: text.trim(), target, urgency, askBeforeTeam: to === 'coordinator' && askBeforeTeam, mission: mission || null,
      ...(doneWhen.trim() ? { doneWhen: doneWhen.trim() } : {})
    });
    setBusy(false);
    if (r.ok) onClose(); else setError(m.failed(errorText(r.error)));
  };
  const seg = (on: boolean, label: string, pick: () => void) => (
    <button type="button" role="radio" aria-checked={on} className={on ? 'on' : ''} onClick={pick}>{label}</button>
  );
  const opt = (value: To, label: string, hint: string, sub?: JSX.Element) => {
    const disabled = (value === 'team' && !mission) || (value === 'seat' && seats.length === 0);
    return (
      <label className={`orb-opt${to === value ? ' on' : ''}${disabled ? ' off' : ''}`}>
        <input type="radio" name="orb-to" value={value} checked={to === value} disabled={disabled} onChange={() => setPicked(value)} />
        <b>{label}</b>
        <span className="orb-hint">{hint}</span>
        {/* A seat list with no seat stays in sight, disabled, so « Aucun agent démarré » says why the option is off. */}
        {(to === value || (disabled && value === 'seat')) && sub && <span className="orb-sub">{sub}</span>}
      </label>
    );
  };

  return (
    <div className="orb-dlg-back" onMouseDown={e => { if (e.target === e.currentTarget && !typed) onClose(); }}>
      <div className="orb-dlg" role="dialog" aria-modal="true" aria-label={d.title}
        onKeyDown={e => {
          if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
          else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void send(); }
        }}>
        <div className="orb-dlg-h"><b>{d.title}</b><span className="orb-fill" /><span className="orb-pill">{machineLabel}</span></div>
        <div className="orb-dlg-b">
          <label className="orb-fld"><span className="orb-lab">{d.want}</span>
            <textarea autoFocus value={text} aria-label={d.want} placeholder={d.wantPlaceholder} onChange={e => setText(e.target.value)} /></label>
          <label className="orb-fld"><span className="orb-lab">{d.doneWhen}<small>{d.optional}</small></span>
            <input type="text" value={doneWhen} aria-label={d.doneWhen} placeholder={d.doneWhenPlaceholder} onChange={e => setDoneWhen(e.target.value)} /></label>
          <label className="orb-fld"><span className="orb-lab">{d.mission}</span>
            <select value={mission} aria-label={d.mission} onChange={e => setMission(e.target.value)}>
              <option value="">{d.missionAuto}</option>
              {missions.map(x => <option key={x.id} value={x.id}>{x.title}</option>)}
            </select>
            <span className="orb-hint">{d.missionHint}</span></label>
          <div className="orb-fld" role="radiogroup" aria-label={d.target}><span className="orb-lab">{d.target}</span>
            <div className="orb-opts">
              {opt('coordinator', d.coordinator, d.coordinatorHint,
                <label className="orb-chk"><input type="checkbox" checked={askBeforeTeam} onChange={e => setAskBeforeTeam(e.target.checked)} />{d.askBeforeTeam}</label>)}
              {opt('team', d.team, mission ? d.teamHint(missionTitle) : d.teamFirst)}
              {opt('seat', d.seat, d.seatHint,
                <select className="mono" value={seat} aria-label={d.seatLabel} disabled={seats.length === 0} onChange={e => setSeat(e.target.value)}>
                  {seats.length === 0 ? <option value="">{d.noSeat}</option> : seats.map(s => <option key={s} value={s}>{s}</option>)}
                </select>)}
            </div>
          </div>
          <div className="orb-fld"><span className="orb-lab">{d.urgency}</span>
            <div className="orb-seg" role="radiogroup" aria-label={d.urgency}>
              {seg(urgency === 'routine', d.routine, () => setUrgency('routine'))}
              {seg(urgency === 'urgent', d.urgent, () => setUrgency('urgent'))}
            </div>
          </div>
          {error && <p className="orb-err" role="alert">{error}</p>}
        </div>
        <div className="orb-dlg-f">
          {/* The Desktop does not know a mission's lead (the daemon finds it on sending): the footer names the mission, as its hint does. */}
          <span>{to === 'team' ? d.sentToLead(missionTitle) : <>{d.sentTo} <span className="mono">{to === 'seat' ? seat : coordinator ?? 'coord-agent@ledge'}</span></>}</span>
          <span className="orb-fill" />
          <button type="button" onClick={onClose}>{d.cancel}</button>
          <button type="button" className="p" disabled={!ready || busy} onClick={() => void send()}>{busy ? d.sending : d.send}</button>
        </div>
      </div>
    </div>
  );
}
