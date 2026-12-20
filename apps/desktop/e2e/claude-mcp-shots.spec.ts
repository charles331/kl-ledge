// An MCP server's form and link on the request card, and a call auto mode refused in the thread (docs/mockups/
// ledge-claude-mcp-forms.html, approved 2026-12-20: 1A, 2, 3). Real app; zoomed captures in e2e/.results/claude-mcp/ (or SHOTS=<dir>).
import type { Page } from '@playwright/test';
import type { Session, ThreadItem } from '@ledge/protocol';
import { test, expect } from './fixtures';
import { fakeDaemon, session } from './daemon';
import { ideReady, pane, tabOf } from './ide';

test.use({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', deviceScaleFactor: 2 });
const OUT = process.env.SHOTS ?? 'e2e/.results/claude-mcp';
const MESSAGE = 'Sign in so I can read the internal documentation.';
const URL = 'https://docs.example.test/oauth/authorize?client=claude-code';
const asking = (id: string, name: string, mcp: NonNullable<Session['pending']>['mcp']): Session =>
  session(id, { name, tool: 'claude', cwd: '/w/ledge', project: 'ledge', state: 'waiting_input', pending: { kind: 'question', text: MESSAGE, tool: 'docs', source: 'hook', mcp } } as Partial<Session>);
const SESSIONS: Session[] = [
  asking('quill', 'Quill', { server: 'docs', mode: 'form', fields: [{ name: 'token', title: 'Access token', required: true }, { name: 'space', title: 'Space' }] }),
  asking('pim', 'Pim', { server: 'docs', mode: 'url', url: URL }),
  session('rex', { name: 'Rex', tool: 'claude', cwd: '/w/ledge', project: 'ledge', state: 'idle' } as Partial<Session>)
];
const at = new Date().toISOString();
const THREADS: Record<string, ThreadItem[]> = { rex: [
  { kind: 'prompt', id: 'p1', at, turn: 1, text: 'Nettoie le dossier de build.' },
  { kind: 'message', id: 'm1', at, turn: 1, text: 'Je nettoie le dossier de build.' },
  { kind: 'permission', id: 'denied-toolu_9', at, turn: 1, tool: 'Bash', text: 'rm -rf build', decision: 'deny', auto: true, reason: 'destructive command' },
  { kind: 'reply', id: 'r1', at, turn: 1, text: 'Le mode auto a refusé la suppression : je ne l’ai pas faite.' }
] };

async function open(page: Page, theme: 'dark' | 'light', lang: 'fr' | 'en', name: string) {
  await page.addInitScript(([t, l]) => { try { localStorage.setItem('desktop.lang', l!); localStorage.setItem('desktop.theme', t!); } catch { /* ignore */ } }, [theme, lang]);
  await fakeDaemon(page, SESSIONS, { daemon: { version: '0.77.0', install: 'npm', systemd: true }, threads: THREADS });
  await page.goto('/');
  await ideReady(page);
  await page.evaluate(() => document.fonts.ready);
  const projects = page.getByRole('navigation', { name: lang === 'fr' ? /activité/i : 'Activity bar' }).getByRole('button', { name: lang === 'fr' ? 'Projets' : 'Projects', exact: true });
  if (!(await projects.getAttribute('class'))?.includes('on')) await projects.click();
  const row = page.locator('.ide-explorer').getByRole('button', { name: new RegExp(`^${name}`) }).first();
  await expect(row).toBeVisible({ timeout: 20_000 });
  await row.dblclick({ force: true });
  await expect(tabOf(page, name)).toHaveClass(/dv-active-tab/);
  await expect(pane(page, name).locator('.session-page')).toBeVisible({ timeout: 20_000 });
}

for (const lang of ['fr', 'en'] as const) for (const theme of ['dark', 'light'] as const) {
  test(`an MCP server's form, read only, ${theme}, ${lang}`, async ({ page }) => {
    await open(page, theme, lang, 'Quill');
    const card = page.locator('.pending-card');
    await expect(card.getByText(lang === 'fr' ? 'Ce formulaire se remplit dans le terminal.' : 'This form is filled in the terminal.')).toBeVisible();
    await expect(async () => { await card.screenshot({ path: `${OUT}/form-${theme}-${lang}.png` }); }).toPass({ timeout: 10_000 });
    await page.locator('.session-reply').screenshot({ path: `${OUT}/form-reply-${theme}-${lang}.png` });
  });
  test(`an MCP server's link, ${theme}, ${lang}`, async ({ page }) => {
    await open(page, theme, lang, 'Pim');
    const card = page.locator('.pending-card');
    await expect(card.getByText(URL)).toBeVisible();
    await expect(async () => { await card.screenshot({ path: `${OUT}/url-${theme}-${lang}.png` }); }).toPass({ timeout: 10_000 });
  });
  test(`a call auto mode refused, in the thread, ${theme}, ${lang}`, async ({ page }) => {
    await open(page, theme, lang, 'Rex');
    const line = page.locator('.cw-decision.auto-denied');
    await expect(line).toBeVisible();
    await expect(async () => { await line.locator('xpath=..').screenshot({ path: `${OUT}/denied-${theme}-${lang}.png` }); }).toPass({ timeout: 10_000 });
  });
}
