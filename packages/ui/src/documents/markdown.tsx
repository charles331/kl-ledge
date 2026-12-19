import { useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import Markdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { useUiCopy } from '../i18n/copy';
import { MarkdownLinks } from './links';
import { remarkHighlight } from './mdast';
import { parseDocumentReference, type DocumentReference } from './references';
import './markdown.css';

export { MarkdownLinks, remarkHighlight };

export interface DocumentHeading { id: string; depth: number; text: string }
export function splitMarkdownFrontmatter(text: string): { title?: string; body: string } {
  const match = /^(?:\uFEFF)?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  if (!match) return { body: text };
  const titleLine = /^title:[ \t]*(.+)$/m.exec(match[1]!);
  const value = titleLine?.[1]?.trim();
  const title = value?.replace(/^(["'])(.*)\1$/, '$2').trim();
  return { body: text.slice(match[0].length), ...(title ? { title } : {}) };
}
type Node = { type: string; value?: string; depth?: number; children?: Node[]; data?: { hProperties?: Record<string, string> } };
const plain = (n: Node): string => n.value ?? n.children?.map(plain).join('') ?? '';
const slug = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}\s-]/gu, '').trim().replace(/\s+/g, '-') || 'section';
export function documentHeadings(root: Node): DocumentHeading[] {
  const headings: DocumentHeading[] = [], counts = new Map<string, number>(), used = new Set<string>();
  const visit = (n: Node) => {
    if (n.type === 'heading') {
      const text = plain(n), base = slug(text);
      let count = counts.get(base) ?? 0;
      let id = count ? `${base}-${count}` : base;
      while (used.has(id)) { count++; id = `${base}-${count}`; }
      counts.set(base, count + 1); used.add(id);
      n.data = { ...n.data, hProperties: { ...n.data?.hProperties, id } };
      headings.push({ id, depth: n.depth ?? 1, text });
    }
    n.children?.forEach(visit);
  };
  visit(root); return headings;
}

type Hast = { type: string; value?: string; children?: Hast[] };
const hastText = (n: Hast): string => n.value ?? n.children?.map(hastText).join('') ?? '';

/** A fenced block of the thread with its copy button (#71, ledge-thread-copy-code.html): the button sits in a frame that does
 *  not scroll, so it stays in the block's corner; it copies the code as written, without the fence's language or final newline. */
function CodeBlock({ text, children }: { text: string; children: ReactNode }) {
  const t = useUiCopy();
  // Each successful copy bumps the count, so a second copy within 1.5 s restarts the « Copié » delay instead of sharing the first one's.
  const [copies, setCopies] = useState(0);
  const done = copies > 0;
  useEffect(() => { if (!copies) return; const id = setTimeout(() => setCopies(0), 1500); return () => clearTimeout(id); }, [copies]);
  const copy = () => { void navigator.clipboard?.writeText(text).then(() => setCopies(n => n + 1), () => {}); };
  return <div className="md-code">
    {children}
    <button type="button" className={done ? 'md-code-copy done' : 'md-code-copy'} aria-label={t.copyCode} title={done ? t.copied : t.copyCode} onClick={copy}>
      {done
        ? <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" /></svg>
        : <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5" /><path d="M10.5 5.5V3.8A1.3 1.3 0 0 0 9.2 2.5H3.8A1.3 1.3 0 0 0 2.5 3.8v5.4a1.3 1.3 0 0 0 1.3 1.3h1.7" /></svg>}
    </button>
    <span className="md-code-live" aria-live="polite">{done ? t.copied : ''}</span>
  </div>;
}

/** Links open where Ledge can: a Markdown document in the reader, a web address in the browser, an anchor in place.
 *  Without a reader, a document link stays text. Images are rendered as text, so their URLs are never fetched.
 *  With `copyCode`, each fenced code block gets a copy button. */
export function markdownComponents(onDocument?: (ref: DocumentReference) => void, openUrl: (url: string) => void = () => {}, copyCode = false): Components {
  return {
    ...(copyCode ? {
      pre({ node, children, ...rest }) {
        return <CodeBlock text={node ? hastText(node as Hast).replace(/\n$/, '') : ''}><pre {...rest}>{children}</pre></CodeBlock>;
      }
    } satisfies Components : {}),
    a({ href, children }) {
      if (!href) return <span>{children}</span>;
      if (href.startsWith('#')) return <a href={href} onClick={e => { e.preventDefault(); document.getElementById(decodeURIComponent(href.slice(1)))?.scrollIntoView(); }}>{children}</a>;
      const ref = parseDocumentReference(href);
      if (ref) return onDocument ? <a href={href} onClick={e => { e.preventDefault(); onDocument(ref); }}>{children}</a> : <span>{children}</span>;
      if (/^https?:\/\//i.test(href)) return <a href={href} onClick={e => { e.preventDefault(); openUrl(href); }}>{children}</a>;
      return <span>{children}</span>;
    },
    img({ alt, src }) { return <span className="ledge-document-image">{alt || 'Image'}{src ? ` (${src})` : ''}</span>; },
    input({ type, checked }) { return type === 'checkbox' ? <input type="checkbox" checked={checked} readOnly disabled /> : null; }
  };
}

/** HTML is never parsed. */
export function MarkdownDocument({ text, onDocument, onHeadings }: { text: string; onDocument: (ref: DocumentReference) => void; onHeadings: (headings: DocumentHeading[]) => void }) {
  const { source, headings, plugin } = useMemo(() => {
    const heads: DocumentHeading[] = [];
    const plugin = () => (tree: Node) => { heads.splice(0, heads.length, ...documentHeadings(tree)); };
    const source = splitMarkdownFrontmatter(text).body;
    return { source, headings: heads, plugin };
  }, [text]);
  useEffect(() => { onHeadings(headings); }, [headings, onHeadings]);
  const openUrl = useContext(MarkdownLinks);
  const components = useMemo(() => markdownComponents(onDocument, openUrl), [onDocument, openUrl]);
  return <div className="ledge-document" data-document-body>
    <Markdown remarkPlugins={[remarkGfm, remarkHighlight, plugin]} components={components}>{source}</Markdown>
  </div>;
}

/** An agent's message inside a session's thread: the same Markdown as a document, set at the thread's size.
 *  `copyCode` puts a copy button on its fenced code blocks (the session thread passes it). */
export function ThreadMarkdown({ text, onDocument, copyCode = false }: { text: string; onDocument?: (ref: DocumentReference) => void; copyCode?: boolean }) {
  const openUrl = useContext(MarkdownLinks);
  const components = useMemo(() => markdownComponents(onDocument, openUrl, copyCode), [onDocument, openUrl, copyCode]);
  return <div className="ledge-thread-md" data-markdown>
    <Markdown remarkPlugins={[remarkGfm, remarkHighlight]} components={components}>{text}</Markdown>
  </div>;
}
