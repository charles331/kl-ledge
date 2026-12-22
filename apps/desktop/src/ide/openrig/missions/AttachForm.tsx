import { useEffect, useRef, type JSX } from 'react';
import { useI18n } from '../../../i18n/lang';
import { NEW_MISSION, type Attaching } from './model';
import { useErrorText } from './errorText';

/**
 * The attach choice, inside the card of a task without a mission (#217; docs/mockups/ledge-missions-answer.html): one of the missions
 * under way or a new one, nothing chosen beforehand, as the tag can never be removed. Its state is the board's, so a board pushed
 * meanwhile, which may draw the card in another column, loses nothing.
 */
export function AttachForm({ form, missions, onChoose, onSubmit, onCancel }: {
  form: Attaching; missions: ReadonlyArray<{ id: string; title: string }>; onChoose(choice: string): void; onSubmit(): void; onCancel(): void;
}): JSX.Element {
  const { t } = useI18n();
  const m = t.ide.openrigPage.missions, a = m.attach;
  const errorText = useErrorText();
  const root = useRef<HTMLFormElement>(null), select = useRef<HTMLSelectElement>(null), send = useRef<HTMLButtonElement>(null);
  // The field takes the focus when the form opens, or when its card moved with it; never from a field elsewhere on the page.
  useEffect(() => {
    const at = document.activeElement;
    if (!at || at === document.body || root.current?.closest('.kc')?.contains(at)) select.current?.focus();
  }, []);
  // A button turned off while sending loses the focus: a refusal gives it back.
  useEffect(() => { if (form.error && document.activeElement === document.body) send.current?.focus(); }, [form.error, form.busy]);
  const why = !form.error ? null : form.error === 'already' ? a.already : m.failed(form.error === 'invalid' ? a.invalid : errorText(form.error));
  return (
    <form ref={root} className="kc-attach" onSubmit={e => { e.preventDefault(); onSubmit(); }}>
      <select ref={select} required aria-label={a.mission} value={form.choice} disabled={form.busy} onChange={e => onChoose(e.target.value)}>
        <option value="">{a.choose}</option>
        {missions.map(x => <option key={x.id} value={x.id}>{x.title}</option>)}
        <option value={NEW_MISSION}>{a.fresh}</option>
      </select>
      <span className="kc-note">{a.forGood}</span>
      {why && <p className="orb-err" role="alert">{why}</p>}
      <div className="kc-attach-go">
        <button ref={send} type="submit" className="p" disabled={form.busy}>{a.submit}</button>
        <button type="button" disabled={form.busy} onClick={onCancel}>{m.attach.cancel}</button>
      </div>
    </form>
  );
}
