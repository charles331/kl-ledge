import type { JSX } from 'react';
import { cutParts, hiddenLines } from '@ledge/protocol';
import { copy } from '../copy';
import type { InboxItem } from '../model/requests';

/** Where agy hides lines of its command. */
export const Gap = ({ n }: { n: number }): JSX.Element => <span className="inline-block rounded-[5px] border border-dashed border-attention px-1.5 leading-5 text-attention">{copy.detail.terminal.hidden(n)}</span>;

/** A cut command's lines as read, each gap where the agent hides some. */
export const CutCommand = ({ text }: { text: string }): JSX.Element => (
  <>{cutParts(text).map((x, i) => (typeof x === 'string' ? <span key={i} className="block">{x}</span> : <span key={i} className="block"><Gap n={x.hidden} /></span>))}</>
);

/** Why a request the PC did not read whole is answered in the terminal (docs/mockups/ledge-agy-waiting.html). */
export function whyTerminal(item: InboxItem): string {
  const T = copy.detail.terminal;
  if (item.terminal?.why === 'cut') {
    const n = hiddenLines(item);
    return n > 0 ? T.cut(n) : T.permission;
  }
  return item.kind !== 'question' ? T.permission : item.text.trim() ? T.question : T.unsaid;
}
