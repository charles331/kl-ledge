// Issue #71 mockup: the copy button on the fenced code blocks of an agent's Markdown, drawn into Desktop's real IDE
// (ledge-thread-cowork.html, built from the app's own components and sheets). shots.js runs this in that page.
// Blocks are added as react-markdown renders them (<pre><code class="language-…">), each wrapped in the proposed frame;
// the CSS below is the proposal for packages/ui/src/documents/markdown.css, the icon is CopyIcon from
// apps/desktop/src/openrig/roles/bits.tsx. Owner's answers (2026-12-19): always visible, the phone too, the question card
// and the plan too.
//   ledgeCopyCodeMockup({ scene: 'thread', state: 'rest' | 'hover' | 'copied' })  the session thread (agent's message)
//   ledgeCopyCodeMockup({ scene: 'ask' })   a rig's question card (AskCard) in the Rigs view's « Demandes »
//   ledgeCopyCodeMockup({ scene: 'plan' })  the plan read beside the thread (MarkdownDocument), after « Lire le plan »
(() => {
  const T = { copy: 'Copier le code', copied: 'Copié' };
  const css = `
  .ledge-thread-md .md-code,.ledge-document .md-code{position:relative}
  .ledge-thread-md .md-code{margin:8px 0 0}
  .ledge-document .md-code{margin:0 0 16px}
  .md-code>pre{margin:0!important}
  /* The corner the button takes stays free at the end of a line: the block's padding on the right is the button and its margins. */
  .ledge-thread-md .md-code>pre{padding-right:36px!important}
  .ledge-document .md-code>pre{padding-right:38px!important}
  .md-code-copy{position:absolute;top:5px;right:5px;display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;padding:0!important;
    border:1px solid var(--border)!important;border-radius:6px;background:var(--well)!important;color:var(--muted-foreground)!important;cursor:pointer}
  .ledge-document .md-code-copy{top:7px;right:7px;background:var(--sidebar-accent)!important}
  .md-code-copy:hover,.md-code-copy.hot{color:var(--foreground)!important;background:var(--muted)!important}
  .md-code-copy.done{color:var(--success)!important}
  .md-code-copy svg{width:14px;height:14px}
  .md-code-tip{position:absolute;top:-24px;right:0;padding:2px 7px;border-radius:5px;background:var(--foreground);color:var(--background);font:11px/16px var(--font-sans, inherit);white-space:nowrap;pointer-events:none;z-index:2}`;
  const icon = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M10.5 5.5V3.8A1.3 1.3 0 0 0 9.2 2.5H3.8A1.3 1.3 0 0 0 2.5 3.8v5.4a1.3 1.3 0 0 0 1.3 1.3h1.7"/></svg>';
  const check = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7"/></svg>';
  const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const block = (code, language) => `<div class="md-code"><pre><code class="language-${language}">${esc(code)}\n</code></pre>` +
    `<button type="button" class="md-code-copy" aria-label="${T.copy}" title="${T.copy}">${icon}</button></div>`;
  const hover = (frame) => { frame.querySelector('button').classList.add('hot'); frame.insertAdjacentHTML('beforeend', `<span class="md-code-tip">${T.copy}</span>`); };
  const copied = (frame) => { const b = frame.querySelector('button'); b.classList.add('done', 'hot'); b.innerHTML = check; b.title = T.copied; frame.insertAdjacentHTML('beforeend', `<span class="md-code-tip">${T.copied}</span>`); };
  const scrollTo = (el, offset) => {
    let box = el.parentElement;
    while (box && !(box.scrollHeight > box.clientHeight + 50 && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
    if (box) box.scrollTop += el.getBoundingClientRect().top - box.getBoundingClientRect().top - offset;
  };

  const SHORT = 'pnpm --filter desktop test:e2e -- e2e/workspace.spec.ts';
  const LONG = [
    'Running 6 tests using 2 workers', '',
    '  ✓  1 [chromium] › workspace.spec.ts:14:3 › restores the groups after a reload (1.9s)',
    '  ✓  2 [chromium] › workspace.spec.ts:31:3 › keeps the active tab of each group (2.4s)',
    '  ✘  3 [chromium] › workspace.spec.ts:52:3 › restores the active tab before reading it (3.1s)',
    '  ✓  4 [chromium] › workspace.spec.ts:77:3 › reopens a detached window at its place (2.2s)',
    '  ✓  5 [chromium] › workspace.spec.ts:96:3 › drops a session that no longer exists (1.4s)',
    '  ✓  6 [chromium] › workspace.spec.ts:118:3 › keeps the layout when the daemon reconnects (2.7s)', '',
    '  1) [chromium] › workspace.spec.ts:52:3 › restores the active tab before reading it ───────────────────', '',
    '    Error: expect(locator).toHaveAttribute(expected)', '',
    '    Locator: getByRole(\'tab\', { name: \'Nova\' })', '    Expected: "true"', '    Received: "false"', '',
    '      58 |     await page.reload();', '      59 |     await expect(page.getByRole(\'tab\', { name: \'Nova\' }))',
    '    > 60 |       .toHaveAttribute(\'aria-selected\', \'true\');', '', '  1 failed', '  5 passed (14.2s)'
  ].join('\n');

  function thread(state) {
    const msg = [...document.querySelectorAll('.cw-say.agent-message')].find(m => m.textContent.includes('relancé le test après le correctif'));
    const md = msg.querySelector('.ledge-thread-md');
    md.querySelectorAll('.mk-added').forEach(n => n.remove());
    md.insertAdjacentHTML('beforeend', `<p class="mk-added">Pour relancer seulement ce scénario :</p><div class="mk-added">${block(SHORT, 'sh')}</div>` +
      `<p class="mk-added">Et la sortie du dernier passage, pour comparer :</p><div class="mk-added">${block(LONG, 'text')}</div>`);
    const [a, b] = md.querySelectorAll('.md-code');
    if (state === 'hover') hover(a);
    if (state === 'copied') { b.querySelector('pre').scrollTop = 120; copied(b); }
    scrollTo(msg, 70);
  }

  function ask() {
    const main = document.querySelector('.ide-rigs-main');
    main.querySelectorAll('.mk-added').forEach(n => n.remove());
    const hex = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M12 2l8.66 5v10L12 22l-8.66-5V7z"/></svg>';
    main.insertAdjacentHTML('afterbegin', `<section class="ide-rigs-pane ide-rigs-req open mk-added" aria-label="Demandes">
      <div class="ide-rigs-ph"><span class="ide-rigs-ptog ide-rigs-req-h">Demandes<span class="ide-rigs-n ide-rigs-req-n">1</span></span><button type="button" class="ide-rigs-req-fold" aria-expanded="true">Replier</button></div>
      <div class="ide-rigs-req-b"><div class="ask-col ide-rigs-req-card" data-ask="mk">
        <article tabindex="-1" class="ask-card" aria-label="Quel port pour le relais local ?">
          <div class="ask-who"><span class="ask-hex" aria-hidden="true">${hex}</span><strong>ledge-dev</strong><span>· dev-back</span><span class="ask-mono">build</span><span class="ask-pill ask-pill-question">question</span><span class="ask-fill"></span><time>4 min</time></div>
          <h4>Quel port pour le relais local ?</h4>
          <div class="ask-body ask-md"><div class="ledge-thread-md" data-markdown="true"><p>Le relais local écoute sur 8787, déjà pris par un autre service. Pour le déplacer :</p>${block('LEDGE_RELAY_PORT=8790 ledge relay start', 'sh')}<p>Je passe à 8790 ?</p></div></div>
          <div class="ask-acts"><button type="button" class="ask-btn pri">Passer à 8790 · recommandé</button><button type="button" class="ask-btn">Garder 8787</button><button type="button" class="ask-btn ghost">Répondre autrement…</button></div>
        </article></div></div></section>`);
  }

  function plan() {
    const doc = document.querySelector('.ledge-document');
    doc.querySelectorAll('.mk-added').forEach(n => n.remove());
    const steps = doc.querySelector('ol');
    steps.insertAdjacentHTML('afterend', `<h2 class="mk-added">Vérifier</h2><p class="mk-added">Après chaque étape, relancer les captures :</p><div class="mk-added">${block('node docs/mockups/shots.mjs workspace --theme dark,light', 'sh')}</div>`);
  }

  window.ledgeCopyCodeMockup = ({ scene = 'thread', state = 'rest' } = {}) => {
    if (!document.getElementById('md-code-css')) { const s = document.createElement('style'); s.id = 'md-code-css'; s.textContent = css; document.head.append(s); }
    if (scene === 'thread') thread(state);
    if (scene === 'ask') ask();
    if (scene === 'plan') plan();
    return [...document.querySelectorAll('.md-code')].map(f => f.getBoundingClientRect().toJSON());
  };
})();
