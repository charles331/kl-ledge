import { useRef, useState, type JSX } from 'react';
import type { DaemonClient } from '@ledge/fleet';
import { sendRequest } from '@ledge/fleet/openrigBoard';
import type { OpenRigRequest } from '@ledge/protocol';
import { useI18n } from '../../../i18n/lang';
import { useErrorText } from './ReplyField';

/** The person whose requests these are: never the coordinator agent (`coord-agent@ledge`), which only receives them. */
export const PERSON = 'ledge@external';
const newId = (): string => (globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`);

type Target = { kind: 'coordinator' } | { kind: 'mission'; id: string } | { kind: 'seat' };

/**
 * « Nouvelle demande » (board-flow §5, step 1): what the person wants, project, starting branch, mission, for whom (by default « Ledge
 * choisit l'équipe »), done when, urgency, and « Me demander avant de lancer une équipe » ticked. Its id is made once per dialog, so a
 * retry after an uncertain end never creates a second row.
 */
export function NewRequest({ client, machine, machineLabel, coordinator, missions, onClose }: {
  client: DaemonClient; machine: string; machineLabel: string; coordinator: string | null;
  missions: ReadonlyArray<{ id: string; title: string }>; onClose(): void;
}): JSX.Element {
  const { t } = useI18n();
  const m = t.ide.openrigPage.missions, d = m.dialog;
  const errorText = useErrorText();
  const id = useRef(newId());
  const [text, setText] = useState(''), [project, setProject] = useState(''), [branch, setBranch] = useState('');
  const [mission, setMission] = useState<string>(''), [target, setTarget] = useState<Target>({ kind: 'coordinator' }), [seat, setSeat] = useState('');
  const [doneWhen, setDoneWhen] = useState(''), [urgency, setUrgency] = useState<'routine' | 'urgent'>('routine'), [askBeforeTeam, setAskBeforeTeam] = useState(true);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);

  const dest = target.kind === 'coordinator' ? coordinator ?? 'coord-agent@ledge'
    : target.kind === 'mission' ? missions.find(x => x.id === target.id)?.title ?? target.id : seat.trim() || '…';
  /** Something typed: a stray click or a drag ending on the backdrop must not throw it away (Escape and « Annuler » still close). */
  const typed = [text, project, branch, seat, doneWhen].some(v => v.trim() !== '');
  const ready = text.trim() !== '' && (target.kind !== 'seat' || seat.trim() !== '');
  const send = async () => {
    if (!ready || busy) return;
    setBusy(true); setError(null);
    const to: OpenRigRequest['target'] = target.kind === 'seat' ? { kind: 'seat', seat: seat.trim() } : target;
    const r = await sendRequest(client, machine, {
      id: id.current, text: text.trim(), target: to, urgency, askBeforeTeam,
      mission: target.kind === 'mission' ? target.id : mission || null,
      ...(project.trim() ? { project: project.trim() } : {}), ...(branch.trim() ? { branch: branch.trim() } : {}), ...(doneWhen.trim() ? { doneWhen: doneWhen.trim() } : {})
    });
    setBusy(false);
    if (r.ok) onClose(); else setError(m.failed(errorText(r.error)));
  };
  const radio = (on: boolean, label: string, pick: () => void) => (
    <button type="button" role="radio" aria-checked={on} className={on ? 'on' : ''} onClick={pick}>{label}</button>
  );

  return (
    <div className="orb-dlg-back" onMouseDown={e => { if (e.target === e.currentTarget && !typed) onClose(); }}>
      <div className="orb-dlg" role="dialog" aria-modal="true" aria-label={d.title}
        onKeyDown={e => {
          if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
          else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void send(); }
        }}>
        <div className="orb-dlg-h"><b>{d.title}</b><span className="orb-fill" /><span className="orb-pill">{machineLabel}</span></div>
        <div className="orb-dlg-b">
          <label className="orb-fld">{d.want}<textarea autoFocus value={text} aria-label={d.want} onChange={e => setText(e.target.value)} /></label>
          <div className="orb-row3">
            <label className="orb-fld">{d.project}<input type="text" value={project} aria-label={d.project} onChange={e => setProject(e.target.value)} /></label>
            <label className="orb-fld">{d.branch}<input type="text" className="mono" value={branch} aria-label={d.branch} onChange={e => setBranch(e.target.value)} /></label>
            <label className="orb-fld">{d.mission}
              <select value={mission} aria-label={d.mission} onChange={e => setMission(e.target.value)}>
                <option value="">{d.newMission}</option>
                {missions.map(x => <option key={x.id} value={x.id}>{x.title}</option>)}
              </select>
            </label>
          </div>
          <div className="orb-fld">{d.target}
            <div className="orb-seg" role="radiogroup" aria-label={d.target}>
              {radio(target.kind === 'coordinator', d.coordinator, () => setTarget({ kind: 'coordinator' }))}
              {missions.map(x => <span key={x.id}>{radio(target.kind === 'mission' && target.id === x.id, x.title, () => setTarget({ kind: 'mission', id: x.id }))}</span>)}
              {radio(target.kind === 'seat', d.seat, () => setTarget({ kind: 'seat' }))}
            </div>
            {target.kind === 'seat' && <input type="text" className="mono" value={seat} placeholder={m.toSeatPlaceholder} aria-label={m.toSeat} onChange={e => setSeat(e.target.value)} />}
          </div>
          <label className="orb-fld">{d.doneWhen}<input type="text" value={doneWhen} aria-label={d.doneWhen} onChange={e => setDoneWhen(e.target.value)} /></label>
          <div className="orb-fld">{d.urgency}
            <div className="orb-seg">
              <span role="radiogroup" aria-label={d.urgency} className="orb-seg-in">
                {radio(urgency === 'routine', d.routine, () => setUrgency('routine'))}
                {radio(urgency === 'urgent', d.urgent, () => setUrgency('urgent'))}
              </span>
              <label className={`orb-check${askBeforeTeam ? ' on' : ''}`}><input type="checkbox" checked={askBeforeTeam} onChange={e => setAskBeforeTeam(e.target.checked)} />{d.askBeforeTeam}</label>
            </div>
          </div>
          {error && <p className="orb-err" role="alert">{error}</p>}
        </div>
        <div className="orb-dlg-f">
          <span>{d.from} <span className="mono">{PERSON}</span> {d.to} <span className="mono">{dest}</span></span>
          <span className="orb-fill" />
          <button type="button" onClick={onClose}>{d.cancel}</button>
          <button type="button" className="p" disabled={!ready || busy} onClick={() => void send()}>{busy ? d.sending : d.send}</button>
        </div>
      </div>
    </div>
  );
}
