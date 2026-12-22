import { useEffect, useLayoutEffect, useRef, type JSX, type RefObject } from 'react';

const COPIED = ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'fontFamily', 'fontSize', 'fontWeight', 'fontStretch', 'fontFeatureSettings', 'fontVariationSettings',
  'lineHeight', 'letterSpacing', 'wordSpacing', 'textIndent', 'textTransform', 'tabSize'] as const;

/**
 * The field's text drawn again over it while a partial result has a revisable tail (spec §5.2, board 5 state 02): a
 * textarea has one ink, so while listening its own text is made transparent (`cw-dictating`) and this copy, laid exactly
 * over it, shows the confirmed words in normal ink and the tail in secondary ink. The field keeps its caret and selection.
 */
export function DictationTail({ field, value, start, end }: { field: RefObject<HTMLTextAreaElement | null>; value: string; start: number; end: number }): JSX.Element {
  const mirror = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = field.current, m = mirror.current;
    if (!el || !m) return;
    const cs = getComputedStyle(el);
    for (const k of COPIED) m.style[k] = cs[k];
    m.style.top = `${el.offsetTop + el.clientTop}px`;
    m.style.left = `${el.offsetLeft + el.clientLeft}px`;
    m.style.width = `${el.clientWidth}px`;
    m.style.height = `${el.clientHeight}px`;
    m.scrollTop = el.scrollTop;
  });

  useEffect(() => {
    const el = field.current;
    if (!el) return;
    const sync = () => { if (mirror.current) mirror.current.scrollTop = el.scrollTop; };
    el.addEventListener('scroll', sync);
    return () => el.removeEventListener('scroll', sync);
  }, [field]);

  return (
    <div ref={mirror} className="cw-dict-mirror" aria-hidden="true">
      {value.slice(0, start)}<span className="cw-tail">{value.slice(start, end)}</span>{value.slice(end)}
      {/* A last empty line counts in the field's height but not in a div's: this keeps both as tall, so their scrolls agree. */}
      {value.endsWith('\n') && '\u200b'}
    </div>
  );
}
