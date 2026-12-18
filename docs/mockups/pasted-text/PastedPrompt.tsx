// The person's bubble in Desktop's thread with its pastes drawn as blocks (docs/mockups/ledge-pasted-text.md §1). The build
// puts it in place of Thread.tsx's `<p className="cw-bubble">{promptText}</p>`; a prompt with no paste stays that paragraph.
import { useState, type JSX } from 'react';
import { folds, pastedParts, type Part } from './paste';
import { WORDS, type Lang } from './words';

const lang = (): Lang => { try { return localStorage.getItem('desktop.lang') === 'en' ? 'en' : 'fr'; } catch { return 'fr'; } };

/** A clipboard, drawn as Desktop's icons are (24-unit box, 1.8 stroke). */
const Clip = () => (
  <svg className="pa-ico" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M9 4h6v3H9z" /><path d="M9 5.5H6.5v15h11v-15H15" />
  </svg>
);
const Chevron = () => (
  <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M9 6l6 6-6 6" /></svg>
);

function Pasted({ p }: { p: Extract<Part, { kind: 'pasted' }> }): JSX.Element {
  const W = WORDS[lang()];
  const long = folds(p);
  const [open, setOpen] = useState(false);
  return (
    <section className="pa-block" aria-label={p.lines ? W.aria(p.lines) : W.ariaEmpty}>
      <span className={p.lines ? 'pa-label' : 'pa-label pa-empty'}><Clip />{p.lines ? W.label(p.lines) : W.empty}</span>
      {p.lines > 0 && <pre className={long && !open ? 'pa-text folded' : 'pa-text'}>{p.text}</pre>}
      {long && (
        <button type="button" className="pa-more" aria-expanded={open} onClick={() => setOpen(o => !o)}>
          <Chevron />{open ? W.fold : W.showAll}
        </button>
      )}
    </section>
  );
}

export function PromptBubble({ text }: { text: string }): JSX.Element {
  const parts = pastedParts(text);
  if (!parts.some(p => p.kind === 'pasted')) return <p className="cw-bubble">{text}</p>;
  return (
    <div className="cw-bubble pa-bubble">
      {parts.map((p, i) => p.kind === 'typed' ? <p key={i} className="pa-typed">{p.text}</p> : <Pasted key={i} p={p} />)}
    </div>
  );
}
