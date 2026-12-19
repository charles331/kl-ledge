// Issue #71: takes the mockup's screenshots. A Playwright function (page) => …, run by the Playwright MCP's run_code, with
// docs/mockups served at http://127.0.0.1:8762 (python3 -m http.server 8762 --bind 127.0.0.1, from docs/mockups).
// Desktop: the real IDE of ledge-thread-cowork.html (« Cowork » thread) with ./inject.js; phone: the real phone frames of
// ledge-shell-mode-phone-tui.html with ./phone-inject.js. Writes the PNGs to .playwright-mcp/ in the checkout the MCP runs
// from; copy them to docs/mockups/.
async (page) => {
  const base = 'http://127.0.0.1:8762';
  const out = [];
  const desktop = async (theme, s, before) => {
    await page.setViewportSize({ width: 1280, height: 1000 });
    await page.goto(`${base}/ledge-thread-cowork.html?fil=cowork&theme=${theme}${s ? `&s=${s}` : ''}`);
    await page.waitForFunction(() => document.querySelectorAll('.cw-say.agent-message').length > 0, null, { timeout: 15000 });
    await page.waitForTimeout(600);
    if (before) await before();
    await page.addScriptTag({ url: `${base}/thread-copy-code/inject.js?${Date.now()}` });
  };
  const shot = async (name, clip) => { await page.waitForTimeout(400); await page.screenshot({ path: `.playwright-mcp/${name}.png`, scale: 'css', ...(clip ? { clip } : {}) }); out.push(name); };
  for (const theme of ['dark', 'light']) {
    for (const state of ['rest', 'hover', 'copied']) {
      await desktop(theme);
      await page.evaluate(st => window.ledgeCopyCodeMockup({ scene: 'thread', state: st }), state);
      await shot(`ledge-thread-copy-code-${state}-${theme}`);
    }
    await desktop(theme, null, async () => { await page.getByRole('button', { name: 'Rigs OpenRig' }).click(); await page.waitForTimeout(600); });
    await page.evaluate(() => window.ledgeCopyCodeMockup({ scene: 'ask' }));
    await shot(`ledge-thread-copy-code-ask-${theme}`);
    await desktop(theme, 'ida', async () => { await page.getByRole('button', { name: /Lire le plan/ }).first().click(); await page.waitForTimeout(800); });
    await page.evaluate(() => window.ledgeCopyCodeMockup({ scene: 'plan' }));
    await shot(`ledge-thread-copy-code-plan-${theme}`);
    for (const state of ['rest', 'copied']) {
      await page.setViewportSize({ width: 1280, height: 1000 });
      await page.goto(`${base}/ledge-shell-mode-phone-tui.html?theme=${theme}`);
      await page.waitForTimeout(1200);
      await page.addScriptTag({ url: `${base}/thread-copy-code/phone-inject.js?${Date.now()}` });
      const r = await page.evaluate(st => window.ledgeCopyCodePhone({ state: st }), state);
      await shot(`ledge-phone-copy-code-${state}-${theme}`, { x: r.x - 14, y: r.y - 50, width: r.width + 28, height: r.height + 64 });
    }
  }
  return out;
}
