// An MCP server's form and link on the phone's full request (docs/mockups/ledge-claude-mcp-forms.html, approved 2026-12-20:
// 1A and 2): what it asks, read only, and the way to the terminal. SHOTS=<dir> saves a capture of each.
import { devices, expect, test, type Page } from '@playwright/test';
import type { PhoneSession } from '@ledge/protocol';
import { copy } from '../src/copy';
import { startHarness, waiting, type Harness } from './harness';
import { hasWebkit } from './webkit';

const { defaultBrowserType: _webkit, ...iPhone13 } = devices['iPhone 13'];
test.use(iPhone13);
test.skip(({ browserName }) => browserName === 'webkit' && !hasWebkit, 'WebKit is not installed');

let h: Harness;
test.beforeAll(async () => { h = await startHarness(); });
test.afterAll(async () => { await h?.close(); });

const URL = 'https://docs.example.test/oauth/authorize?client=claude-code';
const asking = (id: string, name: string, key: string, mcp: NonNullable<PhoneSession['pending']>['mcp']): PhoneSession => ({
  ...waiting(), id, name, state: 'waiting_input',
  pending: { key, kind: 'question', text: 'Sign in so I can read the internal documentation.', tool: 'docs', source: 'hook', risk: 'low', riskReason: 'question', mcp }
});

async function shot(page: Page, name: string, browser: string) {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${browser}-${name}.png`, fullPage: true });
}

test('an MCP server\'s form and link: read only, with the way to the terminal', async ({ page, browserName }) => {
  h.daemon.sessions = [
    asking('s1', 'Otto', 'm1', { server: 'docs', mode: 'form', fields: [{ name: 'token', title: 'Access token', required: true }, { name: 'space', title: 'Space' }] }),
    asking('s2', 'Pim', 'm2', { server: 'docs', mode: 'url', url: URL })
  ];
  await page.goto(h.url);
  await page.getByRole('link', { name: copy.login.github }).click();
  await page.getByRole('button', { name: copy.recover.code }).click();
  await h.pc.code();
  await page.getByRole('button', { name: copy.compare.same }).click();
  h.pc.ok();
  await page.getByRole('link', { name: copy.compare.seePending }).click();
  await expect(page.getByRole('link', { name: /Otto/ })).toBeVisible();

  await page.evaluate(() => { location.hash = '#/request/s1/m1'; });
  await expect(page.getByText(copy.detail.mcp.inTerminal)).toBeVisible();
  await expect(page.getByRole('link', { name: copy.detail.mcp.openTerminal })).toBeVisible();
  await shot(page, 'mcp-form', browserName);

  await page.evaluate(() => { location.hash = '#/request/s2/m2'; });
  await expect(page.getByText(URL)).toBeVisible();
  await expect(page.getByRole('link', { name: copy.detail.mcp.openPage })).toHaveAttribute('href', URL);
  await shot(page, 'mcp-url', browserName);
});
