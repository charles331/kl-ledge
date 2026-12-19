// Issue #71 mockup, phone: the copy button on a code block of an agent's reply, drawn into the phone frames of
// ledge-shell-mode-phone-tui.html (the mobile app's real header, field and ReplyView). The block is ReplyView's own
// `code` block (apps/mobile/src/ui/ReplyView.tsx, same classes), wrapped in the proposed frame. Always visible (no hover
// on a finger); a 28 px button with a 32 px touch area; after a tap, « ✓ Copié » in the button for 1.5 s (no tooltip).
//   ledgeCopyCodePhone({ state: 'rest' | 'copied' })
(() => {
  const T = { copy: 'Copier le code', copied: 'Copié' };
  const css = `
  .mk-code{position:relative;margin:10px 0}
  .mk-code>pre{margin:0!important;padding-right:38px!important}
  .mk-code-copy{position:absolute;top:4px;right:4px;display:inline-flex;align-items:center;justify-content:center;gap:5px;min-width:28px;height:28px;padding:0 7px;
    border:1px solid var(--border);border-radius:8px;background:var(--well);color:var(--muted-foreground);font:500 12px/1 var(--font-sans, inherit)}
  .mk-code-copy::after{content:"";position:absolute;inset:-2px}
  .mk-code-copy.done{color:var(--success);background:var(--well)}
  .mk-code-copy svg{width:15px;height:15px;flex:none}`;
  const icon = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M10.5 5.5V3.8A1.3 1.3 0 0 0 9.2 2.5H3.8A1.3 1.3 0 0 0 2.5 3.8v5.4a1.3 1.3 0 0 0 1.3 1.3h1.7"/></svg>';
  const check = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7"/></svg>';
  const PRE = 'my-2.5 overflow-x-auto rounded-lg bg-well p-2.5 font-mono text-small leading-[1.6] whitespace-pre';
  window.ledgeCopyCodePhone = ({ state = 'rest' } = {}) => {
    if (!document.getElementById('mk-code-css')) { const s = document.createElement('style'); s.id = 'mk-code-css'; s.textContent = css; document.head.append(s); }
    const p = [...document.querySelectorAll('p')].filter(e => e.textContent.startsWith('Le typecheck repasse'))[1];
    const root = p.parentElement;
    root.querySelectorAll('.mk-added').forEach(n => n.remove());
    p.insertAdjacentHTML('afterend', `<p class="mk-added [&+*]:mt-2.5">Pour le relancer seul :</p><div class="mk-code mk-added"><pre class="${PRE}">pnpm --filter desktop typecheck</pre>` +
      `<button type="button" class="mk-code-copy${state === 'copied' ? ' done' : ''}" aria-label="${T.copy}">${state === 'copied' ? check + T.copied : icon}</button></div>` +
      `<p class="mk-added">Et le test qui le couvre :</p><div class="mk-code mk-added"><pre class="${PRE}">pnpm --filter desktop test -- test/reply-shell.test.tsx --reporter=verbose</pre>` +
      `<button type="button" class="mk-code-copy" aria-label="${T.copy}">${icon}</button></div>`);
    // The phone's thread shows the reply's end, as when it has just arrived.
    let box = root.parentElement;
    while (box && !(box.scrollHeight > box.clientHeight + 20 && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
    if (box) box.scrollTop += root.getBoundingClientRect().top - box.getBoundingClientRect().top - 150;
    let frame = root;
    while (frame && !(frame.getBoundingClientRect().height > 700 && frame.getBoundingClientRect().width < 480)) frame = frame.parentElement;
    return frame ? frame.getBoundingClientRect().toJSON() : null;
  };
})();
