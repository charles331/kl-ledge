// Issue #71: takes the mockup's screenshots. A Playwright function (page) => …, run by the Playwright MCP's run_code, with
// docs/mockups served at http://127.0.0.1:8762 (python3 -m http.server 8762 --bind 127.0.0.1, from docs/mockups).
// It opens the real Desktop thread (ledge-thread-cowork.html, « Cowork »), draws the code blocks with ./inject.js, and writes
// the PNGs and a close-up of each button to .playwright-mcp/ in the checkout the MCP runs from; copy the four full shots to docs/mockups/.
async (page) => {
  const base = 'http://127.0.0.1:8762';
  await page.setViewportSize({ width: 1280, height: 1000 });
  const out = [];
  for (const theme of ['dark', 'light']) {
    for (const state of ['hover', 'copied']) {
      await page.goto(`${base}/ledge-thread-cowork.html?fil=cowork&theme=${theme}`);
      await page.waitForFunction(() => [...document.querySelectorAll('.cw-say.agent-message')].some(m => m.textContent.includes('relancé le test après le correctif')), null, { timeout: 15000 });
      await page.waitForTimeout(500);
      await page.addScriptTag({ url: `${base}/thread-copy-code/inject.js?${Date.now()}` });
      await page.evaluate(s => window.ledgeCopyCodeMockup({ lang: 'fr', state: s }), state);
      await page.waitForTimeout(400);
      const name = `ledge-thread-copy-code-${state}-${theme}`;
      await page.screenshot({ path: `.playwright-mcp/${name}.png`, scale: 'css' });
      const bb = await page.locator('.md-code').nth(state === 'hover' ? 0 : 1).boundingBox();
      await page.screenshot({ path: `.playwright-mcp/${name}-zoom.png`, clip: { x: bb.x + bb.width - 300, y: bb.y - 32, width: 310, height: 120 }, scale: 'device' });
      out.push(name);
    }
  }
  return out;
}
