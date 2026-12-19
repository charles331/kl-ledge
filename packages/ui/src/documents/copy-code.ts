import { useEffect, useState } from 'react';

/** A code block's copy (#71, ledge-thread-copy-code.html), shared by Desktop's Markdown and the phone's reply: `copy` writes the
 *  text to the clipboard, failing silently, and `done` stays true for 1.5 s after the last successful copy. Kept apart from
 *  markdown.tsx so the phone takes it without the Markdown renderer and its sheet. */
export function useCodeCopy(text: string): { done: boolean; copy: () => void } {
  // Each successful copy bumps the count, so a second copy within 1.5 s restarts the « Copié » delay instead of sharing the first one's.
  const [copies, setCopies] = useState(0);
  useEffect(() => { if (!copies) return; const id = setTimeout(() => setCopies(0), 1500); return () => clearTimeout(id); }, [copies]);
  const copy = () => { void navigator.clipboard?.writeText(text).then(() => setCopies(n => n + 1), () => {}); };
  return { done: copies > 0, copy };
}
