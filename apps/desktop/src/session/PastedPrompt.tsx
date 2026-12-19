// The person's bubble in the thread, with what they pasted drawn as blocks of its own (docs/mockups/ledge-pasted-text.md §1):
// the typed words stay plain text; a prompt with no paste is the plain paragraph it always was.
import { useState, type JSX } from 'react';
import { hasPaste, pastedParts, pasteFolds, type PromptPart } from '@ledge/protocol';
import { useI18n } from '../i18n/lang';

/** A clipboard, drawn as Desktop's icons are (24-unit box, 1.8 stroke). */
const Clip = () => (
  <svg className="pa-ico" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M9 4h6v3H9z" /><path d="M9 5.5H6.5v15h11v-15H15" />
  </svg>
);
const Chevron = () => (
  <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
);

/** One paste: mono, under its « Collé · N lignes »; past 8 lines or 800 characters it shows its first 5 until unfolded. A prompt
 *  that is only a blank paste keeps the label alone, « Collé · vide » (docs/mockups/ledge-pasted-text.md §5 bis). */
function Pasted({ p }: { p: Extract<PromptPart, { kind: 'pasted' }> }): JSX.Element {
  const w = useI18n().t.session.thread.pasted;
  const long = pasteFolds(p);
  const [open, setOpen] = useState(false);
  return (
    <section className="pa-block" aria-label={p.lines ? w.aria(p.lines) : p.cut ? w.ariaCut : w.ariaEmpty}>
      <span className={p.lines ? 'pa-label' : 'pa-label pa-empty'}><Clip />{p.lines ? w.label(p.lines) : p.cut ? w.labelCut : w.empty}</span>
      {p.lines > 0 && <pre className={long && !open ? 'pa-text folded' : 'pa-text'}>{p.text}</pre>}
      {long && (
        <button type="button" className="pa-more" aria-expanded={open} onClick={() => setOpen(o => !o)}>
          <Chevron />{open ? w.fold : w.showAll}
        </button>
      )}
    </section>
  );
}

export function PromptBubble({ text }: { text: string }): JSX.Element {
  // A prompt with a paste's tags is drawn from its parts, even when a blank paste left none: its tags never show.
  if (!hasPaste(text)) return <p className="cw-bubble">{text}</p>;
  const parts = pastedParts(text);
  return (
    <div className="cw-bubble pa-bubble">
      {parts.map((p, i) => p.kind === 'typed' ? <p key={i} className="pa-typed">{p.text}</p> : <Pasted key={i} p={p} />)}
    </div>
  );
}
