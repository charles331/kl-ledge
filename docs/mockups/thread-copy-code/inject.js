// Issue #71 mockup: the copy button on a code block of an agent's message, drawn into the real Desktop thread of
// ledge-thread-cowork.html (Desktop's IDE under its Atelier skin, built from the app's own components and sheets).
// shots.mjs runs this in that page: it adds two fenced blocks, as react-markdown renders them (<pre><code class="language-…">),
// to the agent's message « Le scénario est écrit… » (its times follow the clock), wraps each in the proposed frame and styles it. The CSS below is the proposal for
// packages/ui/src/documents/markdown.css; the icon is CopyIcon from apps/desktop/src/openrig/roles/bits.tsx.
// Called as inject({ lang: 'fr' | 'en', state: 'hover' | 'copied' }).
window.ledgeCopyCodeMockup = ({ lang = 'fr', state = 'hover' } = {}) => {
  const T = { fr: { copy: 'Copier le code', copied: 'Copié', lead: 'Pour relancer seulement ce scénario :', after: 'Et la sortie du dernier passage, pour comparer :' },
              en: { copy: 'Copy the code', copied: 'Copied', lead: 'To run only this scenario again:', after: 'And the last run’s output, to compare:' } }[lang];
  const css = `
  .ledge-thread-md .md-code{position:relative;margin:8px 0 0}
  .ledge-thread-md .md-code>pre{margin:0}
  .md-code-copy{position:absolute;top:5px;right:5px;display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;padding:0;
    border:1px solid var(--border);border-radius:6px;background:var(--well);color:var(--muted-foreground);cursor:pointer;opacity:0;transition:opacity .12s}
  .md-code:hover .md-code-copy,.md-code.hover .md-code-copy,.md-code-copy:focus-visible,.md-code-copy.done{opacity:1}
  .md-code-copy:hover,.md-code-copy.hot{color:var(--foreground);background:var(--muted)}
  .md-code-copy.done{color:var(--success)}
  .md-code-copy svg{width:14px;height:14px}
  .md-code-tip{position:absolute;top:-24px;right:0;padding:2px 7px;border-radius:5px;background:var(--foreground);color:var(--background);font:11px/16px var(--font-sans, inherit);white-space:nowrap;pointer-events:none}`;
  if (!document.getElementById('md-code-css')) { const s = document.createElement('style'); s.id = 'md-code-css'; s.textContent = css; document.head.append(s); }
  const icon = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M10.5 5.5V3.8A1.3 1.3 0 0 0 9.2 2.5H3.8A1.3 1.3 0 0 0 2.5 3.8v5.4a1.3 1.3 0 0 0 1.3 1.3h1.7"/></svg>';
  const check = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7"/></svg>';
  const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const short = 'pnpm --filter desktop test:e2e -- e2e/workspace.spec.ts';
  const long = [
    'Running 6 tests using 2 workers',
    '',
    '  ✓  1 [chromium] › workspace.spec.ts:14:3 › restores the groups after a reload (1.9s)',
    '  ✓  2 [chromium] › workspace.spec.ts:31:3 › keeps the active tab of each group (2.4s)',
    '  ✘  3 [chromium] › workspace.spec.ts:52:3 › restores the active tab before reading it (3.1s)',
    '  ✓  4 [chromium] › workspace.spec.ts:77:3 › reopens a detached window at its place (2.2s)',
    '  ✓  5 [chromium] › workspace.spec.ts:96:3 › drops a session that no longer exists (1.4s)',
    '  ✓  6 [chromium] › workspace.spec.ts:118:3 › keeps the layout when the daemon reconnects (2.7s)',
    '',
    '  1) [chromium] › workspace.spec.ts:52:3 › restores the active tab before reading it ───────────────────',
    '',
    '    Error: expect(locator).toHaveAttribute(expected)',
    '',
    '    Locator: getByRole(\'tab\', { name: \'Nova\' })',
    '    Expected: "true"',
    '    Received: "false"',
    '',
    '      58 |     await page.reload();',
    '      59 |     await expect(page.getByRole(\'tab\', { name: \'Nova\' }))',
    '    > 60 |       .toHaveAttribute(\'aria-selected\', \'true\');',
    '',
    '  1 failed',
    '  5 passed (14.2s)'
  ].join('\n');
  const block = (code, language) => `<div class="md-code"><pre><code class="language-${language}">${esc(code)}\n</code></pre>` +
    `<button type="button" class="md-code-copy" aria-label="${T.copy}" title="${T.copy}">${icon}</button></div>`;
  const msg = [...document.querySelectorAll('.cw-say.agent-message')].find(m => m.textContent.includes('relancé le test après le correctif'));
  const md = msg.querySelector('.ledge-thread-md');
  md.querySelectorAll('.mk-added').forEach(n => n.remove());
  md.insertAdjacentHTML('beforeend', `<p class="mk-added">${T.lead}</p><div class="mk-added">${block(short, 'sh')}</div><p class="mk-added">${T.after}</p><div class="mk-added">${block(long, 'text')}</div>`);
  const [a, b] = md.querySelectorAll('.md-code');
  if (state === 'hover') { a.classList.add('hover'); a.querySelector('button').classList.add('hot'); a.insertAdjacentHTML('beforeend', `<span class="md-code-tip">${T.copy}</span>`); }
  if (state === 'copied') {
    const pre = b.querySelector('pre'); pre.scrollTop = 120;
    const btn = b.querySelector('button'); b.classList.add('hover'); btn.classList.add('done', 'hot'); btn.innerHTML = check; btn.title = T.copied;
    b.insertAdjacentHTML('beforeend', `<span class="md-code-tip">${T.copied}</span>`);
  }
  // The thread scrolls so the message starts under the work plan's band, both blocks in sight.
  let box = msg.parentElement;
  while (box && !(box.scrollHeight > box.clientHeight + 50 && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
  if (box) box.scrollTop += msg.getBoundingClientRect().top - box.getBoundingClientRect().top - 70;
  return [a.getBoundingClientRect().toJSON(), b.getBoundingClientRect().toJSON()];
};
