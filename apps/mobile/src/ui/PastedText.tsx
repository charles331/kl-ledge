// The person's bubble text, with what they pasted drawn as blocks of its own (docs/mockups/ledge-pasted-text.md §2): the typed
// words stay plain text; a text with no paste is the plain bubble it always was.
import { useState, type JSX } from 'react';
import { hasPaste, pastedParts, pasteFolds, type PromptPart } from '@ledge/protocol';
import { copy } from '../copy';
import { Icon } from './icons';

const BUBBLE = 'max-w-[94%] rounded-2xl rounded-br-[4px] bg-raised p-3.5 text-body [overflow-wrap:anywhere]';

const Clip = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M9 4h6v3H9z" /><path d="M9 5.5H6.5v15h11v-15H15" />
  </svg>
);

/** One paste: mono, under « Collé · N lignes » (« Collé » alone when the PC cut it, its count unknown); past 8 lines or 800
 *  characters it shows its first 5 until unfolded. */
function Pasted({ p }: { p: Extract<PromptPart, { kind: 'pasted' }> }): JSX.Element {
  const w = copy.thread.pasted;
  const long = pasteFolds(p);
  const [open, setOpen] = useState(false);
  return (
    <section className="pa-block" aria-label={p.cut ? w.ariaCut : w.aria(p.lines)}>
      <span className="pa-label"><Clip />{p.cut ? w.labelCut : w.label(p.lines)}</span>
      <pre className={long && !open ? 'pa-text folded' : 'pa-text'}>{p.text}</pre>
      {long && <button type="button" className="pa-more" aria-expanded={open} onClick={() => setOpen(o => !o)}><Icon name="chevron" />{open ? w.fold : w.showAll}</button>}
    </section>
  );
}

export function MeText({ text }: { text: string }): JSX.Element {
  // A text with a paste's tags is drawn from its parts, even when a blank paste left none: its tags never show.
  if (!hasPaste(text)) return <div className={`${BUBBLE} whitespace-pre-wrap`}>{text}</div>;
  const parts = pastedParts(text);
  return (
    <div className={`${BUBBLE} pa-me w-[94%]`}>
      {parts.map((p, i) => p.kind === 'typed' ? <p key={i} className="pa-typed">{p.text}</p> : <Pasted key={i} p={p} />)}
    </div>
  );
}
